# Carga de planta · etapa B: el sistema escribe la selección en Indumix (23/12/2026)

Rama a definir (sale de `main` **después** de unir `feat/carga-sombra` y `feat/puente-lee-todo`). Spec del arquitecto.
**Estado: propuesta. Falta el OK de Bautista en la sección 19 y la captura del día de la prueba con planta parada
(sección 17).** Nada de esta spec se instala ni se prende antes de que el modo sombra pase su criterio (4.5 de la spec
del sombra) y el puente v4 termine su fase 4c.

**Repo PÚBLICO**: en el código, las pruebas y este documento, solo datos inventados (patente `AA303CC`, remito `886`,
«Fórmula F», «Cliente A», «Obra B»). Nada de clientes, patentes, remitos, CUIT, teléfonos ni coordenadas reales; en el
código, ningún nombre de persona (los avisos van por permiso, no por nombre).

Leer antes: `docs/migracion-loop/carga-planta.md` (3.2, 4, 6, 7, 19–21 y «Hecho»),
`docs/specs/2026-12-17-puente-lectura-pestana.md` (D1–D18, 6, 18), `docs/specs/2026-12-23-carga-sombra.md` (4.1–4.5 y
decisiones) y `docs/specs/2026-12-23-puente-lee-todo.md` (V1–V10, 6.1–6.4, «Intervenciones manuales y cortes»).

Reglas del dueño (23/12), obligatorias en toda la spec:
- **«No podemos fallar.»** Sin Egacom/Indumix (no se compra Command Alkon ni se les consulta).
- **Los operarios siempre pueden apretar cualquier botón y abrir cualquier compuerta.** El sistema nunca bloquea ni demora
  la planta. Cortes, ciclos interrumpidos, carga por compuerta y agua extra a mano son **intervenciones**, no errores.
- B = el sistema escribe la **selección** (receta, m³, cliente, camión, remito) y **el plantista aprieta CARGAR en
  Indumix**. C (apretar botones, agua extra en litros) queda fuera: solo se deja el camino (sección 18).

---

## 0. Qué hay hoy (relevado en el código, rama `origin/main` 2473fcd)

| Pieza | Hoy | Dónde |
|---|---|---|
| «Próxima carga» | Fila de `cargas` del puesto real, `origen='indumix'`, `estado='pendiente'`, con despacho (o viaje/pedido sin remito). Una por puesto; vence a las 2 h; **la consume la primera carga que arranca**, sea el camión que sea | `elegirProxima*`, `proximaVigente`, `procesarEventoCarga` (`lib/carga/emparejar-servidor.ts`); `/api/carga/proxima`; `components/carga/asignar-despacho.tsx` |
| Qué escribiría B | Ya calculado, campo por campo, por el sombra: `escribeDe` → `ordenDesdeDespacho`, `textoParaIndumix` (largos 20/12/20), `controlesOrden`, `controlesPlanta`, `recetaPorContenido`, `recetaFresca` | `lib/carga/sombra.ts`, `lib/carga/receta.ts` |
| Receta en unidades de Indumix | `valoresDeseados` y `fichaParaIndumix` arman, por salida, lo que tendría que tener la receta para ser igual a la fórmula | `lib/carga/receta.ts` |
| Mapa de recetas | `puesto_recetas` (número → fórmula, `fija`/`rotativa`). Canning: 19 fijas; 7 (vacía), 18 y 19 rotativas | tabla existente |
| Puente v4 | Publicado, **no instalado**. Única función que escribe: `escribirIndice` con `ESCRITURAS` congelado (`Receta.neReceta` 1..20, `Receta.neReporte` 1..10). `reposoSeguro` exige planta quieta ≥ 3 min. Índice movido guardado en `localStorage` y restaurado al volver | `public/puente/indumix-v4.js` |
| Llaves del puente | JSON en `integraciones` (`carga_puente:<puesto>`): `lee_reportes`, `lee_recetas`, independientes, apagadas | `lib/carga/puente-credencial.ts` |
| Etapa del puesto | `puestos_carga.etapa` (`lectura`/`orden`/`arranque`/`apagado`). `mandaOrdenes()` = `orden` o `arranque` | `lib/carga/datos.ts` |
| Respuesta al estado | `POST /api/carga/puente/estado` devuelve `{ok, eventos, instancias, config_cambio?}` | `app/api/carga/puente/estado/route.ts` |
| Avisos del puente | Campanita con `notificar` a `destinatariosPuente` (por permiso Carga · editar) | `lib/avisos-servidor.ts`, `lib/carga/emparejar-servidor.ts` |

### 0.1 Hallazgos que cambian el diseño

1. **Poner el puesto real en `etapa='orden'` rompe cosas que hoy andan.** `mandaOrdenes()` es la llave de la cola
   automática del **simulador**: la Entrega (`entrega-dialog.tsx`) y `/api/carga/enviar` mandarían órdenes `origen='sistema'`
   a la cola apenas se despacha (contra la decisión 1 del sombra: B toma solo lo que el plantista eligió), y
   `recalcularBloqueos` pasaría la «Próxima carga» a `bloqueada`, que `proximaVigente` ya no ve. Además el sombra
   (`emparejar-servidor.ts` l. 639) solo saca la foto con `etapa='lectura'`. **→ B en el puesto real es una llave nueva;
   la etapa sigue en `lectura`** (decisión E1).
2. **En reposo el puente manda el estado solo si algo cambió o cada 60 s.** Una orden que viaje en la respuesta del estado
   tardaría hasta un minuto. **→ con la llave de B prendida, el v5 consulta una ruta liviana cada 3 s** (E6).
3. **La «Próxima carga» se consume con la primera carga que arranca.** En B, si el plantista carga a mano otro camión, el
   sistema uniría ese camión al remito escrito. **→ en B se consume solo si lo que tenía Indumix al arrancar coincide con
   lo escrito** (sección 8).
4. **El reposo del v4 (3 min quieta) no sirve para la selección**: entre camión y camión casi nunca hay 3 min. **→ reposo
   propio para la selección, más corto pero con «selección intacta»** (6.1); para las recetas, uno intermedio (7.3).
5. **`alertas_carga.tipo` tiene un CHECK cerrado.** Tipos nuevos piden migración. **→ los avisos de B van por la
   campanita (`notificar` + `destinatariosPuente`) y por eventos**, sin tipos nuevos (sección 11).
6. **El v4 no puede escribir la selección ni el editor** (lista blanca congelada y la huella fija el archivo). **→ script
   nuevo v5**; v4 y v2 quedan de respaldo (E3).
7. **Indumix limpia Camión y Observación al terminar** (17/12, 0.2). **→ los textos se escriben después del fin de la
   carga anterior**, nunca antes.
8. **El sombra ya calcula lo que B escribiría.** Si B usara otra función, los números del sombra no dirían nada sobre B.
   **→ B usa exactamente `ordenDesdeDespacho`/`escribeDe`/`controlesOrden`** (E2).

## 1. Objetivo

Que «Cargar camión» en el sistema reemplace tipear en Indumix: el sistema escribe en Indumix receta, m³, cliente, camión
y remito, los verifica leyéndolos de vuelta y avisa «Listo, apretá CARGAR». Si la fórmula no está entre las fijas, la
escribe antes en un lugar rotativo y la verifica kilo por kilo. Ante cualquier duda, **no escribe y se carga a mano como
hoy**. Nunca toca un botón de la planta.

## 2. Decisiones de esta spec

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| E1 | **B en el puesto real = llave `escribe_seleccion`** (y `escribe_recetas` para las rotativas) en el JSON de `integraciones`, como `lee_recetas`. `puestos_carga.etapa` **sigue en `lectura`**. `mandaOrdenes()` no cambia | Hallazgo 0.1.1: la etapa `orden` prende la cola automática del simulador y apaga la foto del sombra. La llave se apaga en ≤ 3 s y no toca ningún otro camino | `etapa='orden'` y parchar cada uso de `mandaOrdenes` |
| E2 | **Lo que se escribe sale de las mismas funciones del sombra** (`ordenDesdeDespacho`, `textoParaIndumix`, `controlesOrden`, `recetaPorContenido`, `recetaFresca`). Un `no_evaluable` en B **frena** | Lo que midió el sombra es exactamente lo que se escribe; «ante la duda, a mano» | Función nueva para B |
| E3 | **Script nuevo `public/puente/indumix-v5.js`**, con lista blanca nueva (10.1) y una sola función que arma `writeVal`. v4 y v2 no se tocan y quedan en la barra como respaldo | La huella (SRI) fija el archivo; la lista blanca del v4 está congelada | Editar el v4 |
| E4 | **El pedido nace en el sistema (persona con `carga.cargar`) y el puente lo baja de la nube con su credencial**; la página nunca le pasa valores al puente | Regla 3.2.4: el puente usa la orden de la nube. B no arranca nada (no aplica el permiso firmado de C) | `postMessage` de `/carga` al puente (queda para C) |
| E5 | **Selección: nunca se vuelve atrás; se completa hacia adelante una vez, y si no, «frenado: terminá a mano»** con el detalle de qué campo quedó nuevo y cuál viejo | Lo de antes en Indumix es la selección de **otro** camión: volver atrás no deja nada seguro. El estado objetivo sí es conocido y verificado | Rollback de la selección |
| E6 | **Consulta liviana cada 3 s** (`GET /api/carga/puente/orden`) mientras la llave de B está prendida y la planta libre | Hallazgo 0.1.2 | Orden en la respuesta del estado; Realtime (el script no tiene dependencias) |
| E7 | **Rotativas: se escriben en un lugar rotativo libre, nunca en el que está en uso, con «NO USAR» de nombre mientras se escribe** (y deshabilitada, si Indumix lo permite), y se verifican kilo por kilo antes de usarlas | Una receta a medio escribir no puede quedar con cara de receta buena (el plantista la elegiría a mano) | Editar la receta en uso; corregir fijas |
| E8 | **Gana Indumix**: lo que una persona cambia después de que el sistema escribió no se pisa; se registra, y si contradice la orden, la orden no se consume | Regla 2 del dueño | Reescribir solo |
| E9 | **Sin migración** (sección 11): estados existentes de `cargas` (`pendiente` → `lista` → `preparada`), eventos, llaves en el JSON de `integraciones`, `puesto_recetas` y `recetas_planta` | Nada que deshacer; mismo criterio que el sombra (S3) y el v4 (V10) | Columnas nuevas, tipos de alerta nuevos |
| E10 | **B por alcance**: primero una obra (lista de obras en el mismo JSON), después todas | Plan del dueño (paso 3 → 4) | Todo junto |

## 3. Alcance y fuera de alcance

**Entra:**
1. «Cargar camión» en `/carga` (planta real): elegir, despachar si falta (con la Entrega de siempre), mandar a Indumix y
   ver el resultado.
2. Escritura de la selección por el puente v5, con relectura, reposo propio, topes y pendiente local.
3. Escritura de recetas rotativas (elección del lugar, escritura, verificación kilo por kilo, versión, auditoría) y su
   modo «a mano» (Carga · editar toca «Escribir receta»).
4. Consumo de la orden con la regla de coincidencia, y registro de lo que la persona cambió en Indumix.
5. Llaves, alcance, permisos, avisos, pantalla de estado en la pestaña del puente.
6. Pruebas, prueba con planta parada, criterios con números del sombra, plan de fases.

**Fuera:**
- **Cualquier botón**: `PB_*` (CARGAR, PARAR, SUSPENDER, bocina), agua extra, parámetros, reloj, `@GV.Simulacion`.
  Ninguno entra en la lista blanca del v5.
- Corregir recetas **fijas** desde el sistema (sigue la ficha para Indumix, 6.5 de carga-planta).
- Segunda tanda automática (decisión 7 del sombra: no).
- Despacho manual sin pedido programado (19.3 de carga-planta: para después). Se carga a mano como hoy.
- Stock con kilos reales (`usa_kilos_reales` sigue en `false`).
- Hudson.

## 4. Flujo de pantalla (lo mínimo, en palabras simples)

En `/carga` (planta real), el cuadro «Próxima carga» pasa a llamarse **«Cargar camión»**. Lo usa la oficina o el
plantista, con `carga.cargar`.

```
┌ Cargar camión ············································· Etapa B · Obra B ┐
│ [Elegir ▾]  AA303CC · Remito 886 · Fórmula F · 8 m³ · Cliente A               │
│ ✓ Receta 3 igual a la fórmula · ✓ Planta libre · ✓ Indumix sin tocar          │
│                                       [ Mandar a Indumix ]   Cancelar         │
└────────────────────────────────────────────────────────────────────────────────┘
```

1. **Elegir.** La lista muestra primero los despachos de hoy sin carga y después los viajes programados.
   - Viaje **sin despacho** → «Despachar y cargar»: abre la **Entrega de siempre** (`EntregaDialog`, la misma del
     despacho) con el viaje elegido. Al despachar vuelve acá con el remito ya puesto. No hay otro formulario.
   - Despacho ya hecho → se elige directo.
2. **Revisar.** Una línea con los controles en palabras (los de 6.2). Si algo frena, dice qué y **«Cargalo a mano en
   Indumix como siempre»**. No hay nada que confirmar ni mantener apretado.
3. **Mandar a Indumix.** El cuadro muestra, en orden:
   - «Esperando a la planta…» (puente tomando el pedido, ≤ 3 s);
   - si hace falta receta rotativa: «Escribiendo la receta en el lugar 18…» (≤ 60 s);
   - «Escribiendo en Indumix…» (≤ 15 s);
   - **«Listo. En Indumix: receta 3 · 8 m³ · AA 303 CC · 886. Mirá la patente y apretá CARGAR en Indumix.»**
   - o **«Frenado: <motivo>. Cargalo a mano en Indumix.»** (con el detalle si quedó algo a medio, 6.5).
4. **Cargar.** El plantista aprieta CARGAR **en Indumix**. El cuadro pasa a «Cargando · ciclo 1/4», como hoy.
5. **La pestaña del puente** (en la PC de la planta) muestra lo mismo en grande, con la **patente** bien visible, para
   que el plantista la vea al lado de Indumix.

Lo que se cargue sin pasar por acá **sigue andando igual** y queda «sin orden» (como en la etapa A).

## 5. La orden en la base (estados, sin migración)

La orden es **la misma fila de la «Próxima carga»** (D17 del 17/12: la cola de B es esa fila). Se usan estados que ya
están en el CHECK de `cargas.estado`:

| Estado | Qué quiere decir en el puesto real | Quién lo pone |
|---|---|---|
| `pendiente` | Elegida («Próxima carga»), como hoy | `elegirProxima*` |
| `lista` | **Mandada a Indumix**: el puente la tiene que escribir | `POST /api/carga/escribir` (condicional: solo desde `pendiente`) |
| `preparada` | **Escrita y verificada en Indumix** | el puente, por `POST /api/carga/puente/escritura` |
| vuelve a `pendiente` | Frenada, vencida o cambiada en Indumix (con evento y motivo) | servidor |
| `leida` | Arrancó (la consume `carga_nueva`, sección 8) | `procesarEventoCarga` |

- **Una sola orden `lista` o `preparada` por puesto.** Elegir otra «Próxima carga» con una `lista` responde «Se está
  escribiendo el remito 886 en Indumix: esperá unos segundos». Con una `preparada`, se puede reemplazar (la nueva
  selección pisa la anterior, que es nuestra: 6.1, «selección intacta»).
- **Vencimientos:** `lista` que el puente no tomó en **90 s** → `pendiente` («No llegó a la planta: cargalo a mano»).
  `preparada` sin carga en **30 min** → `pendiente` con el aviso «En Indumix puede seguir la selección del remito 886».
  La «Próxima carga» vence a las 2 h como hoy.
- `proximaVigente` pasa a tomar `pendiente`, `lista` y `preparada` (hoy solo `pendiente`): **ojo obrero**, hay ~30 usos
  de `"pendiente"` en `lib/carga`, `components/carga` y `app/api/carga`; revisarlos uno por uno (sombra incluido:
  `fotoSombra` tiene que ver la orden `lista`/`preparada` como «elegida»).
- Al pasar a `preparada` se llenan `receta_numero`, `receta_planta_id`, `m3`, `patente_planta`, `cliente_planta`,
  `observacion_planta` con **lo que quedó escrito y leído** (columnas existentes).

**Eventos nuevos** (`cargas_eventos.tipo`, texto libre; `pedido` único para no duplicar):

| Tipo | Cuándo | `detalle` |
|---|---|---|
| `escritura_pedida` | «Mandar a Indumix» | `{pedido_id, escribe:{receta,m3,cliente,camion,observacion}, rotativa?:{numero, formula_id}, vence_at}` |
| `escritura_tomada` | El puente la bajó | `{pedido_id, instancia}` |
| `escritura_ok` | Selección escrita y verificada | `{pedido_id, leido:{…}, antes:{…}, escritas, duracion_s, ciclos, m3_ciclo}` |
| `escritura_frenada` | No se escribió o quedó a medio | `{pedido_id, motivo, a_medio, campos:[{campo, objetivo, leido, quedo:"nuevo"\|"viejo"\|"?"}]}` |
| `seleccion_cambiada` | Una persona cambió en Indumix algo que escribió el sistema | `{campo, de, a, momento}` |
| `arranque_durante_escritura` | Subió el contador con la escritura en curso | `{pedido_id, escritos:[…], faltaban:[…]}` |
| `receta_escrita` | Rotativa escrita y verificada | `{numero, formula_id, antes:{huella, valores}, despues:{huella, valores}, escritas, duracion_s, por}` |
| `receta_a_medio` | Rotativa cortada a mitad | `{numero, formula_id, campos, nombre_quedo, habilitada_quedo}` |

## 6. La selección: qué escribe el puente, en qué orden y cómo verifica

### 6.1 Reposo para escribir la selección (`reposoSeleccion`, puro, antes de empezar y antes de cada escritura)

Todo tiene que dar verdadero; si no, el motivo en palabras:
1. Llave `escribe_seleccion` prendida, configuración de hace < 2 min, Indumix respondió hace < 5 s, un solo puente vivo,
   diagnóstico cerrado, sin freno por demora (7 del v4), sin barrido ni pasada de reportes en curso (turnero exclusivo).
2. **Planta libre:** `Receta.Proceso` = «Fin», `NaCiclo` = 0, detector en `libre`, y la carga anterior cerró con
   `por: proceso_fin` hace **≥ 5 s** (Indumix ya limpió los textos). Si la anterior cerró `arranco_otra` o estimada:
   frena («No vi terminar la carga anterior»).
3. Todos los `@GV.PB_*` en 0.
4. **Selección intacta**: desde el fin de la carga anterior, `@GV.nReceta` y `m3Carga` no cambiaron, y Cliente, Camión y
   Observación son rótulos o vacíos — **o** son exactamente lo que escribió el puente para una orden `preparada`
   (reemplazo). Si alguien ya tipeó algo: frena «Indumix ya tiene datos tipeados (camión AA-404): terminá a mano».
   Si el puente se recargó y no sabe qué había al fin: exige textos en rótulo y 60 s sin cambios en la selección.
5. Ninguna variable de la selección cambió en los últimos **15 s** (nadie está tocando).
6. Pantalla de Indumix en `inicio` o `cerrada` (lista blanca del v4).
7. Sin evento `manual` en los últimos 5 min (en B no hace falta 30: la selección no mueve material).

Dentro del mismo turno de cada escritura (como M1 del v4) se releen `Cont_Ciclo`, `Proceso`, `NaCiclo` y `PB_*`, y recién
ahí se escribe. **Si la planta se movió, no se escribe nada más** (ni para completar).

### 6.2 Controles del servidor (antes de pasar a `lista`)

Los de `controlesOrden` y `controlesPlanta` del sombra, con esta regla: **`freno` y `no_evaluable` frenan** (E2).
- `remito`, `camion`, `m3_rango`, `m3_pedido`, `textos` (remito o patente que no entran igual), `receta_mapa` (o el número
  «por contenido igual»), `receta_editada`, `planta_libre` (con el vivo del puesto).
- **`receta_huella` con `recetaFresca`**: leída ≤ 60 min, sin `receta_editada` después **y sin `puente_arranco` después**
  (lo que se editó con el puente cerrado no se ve). Si no está fresca, el pedido lleva `verificar_receta: true` y el
  puente hace una **lectura puntual** de ese número antes de escribir (mueve `neReceta` y lo restaura, con el protocolo
  6.4 del v4 y el reposo de 7.3); si no puede, frena «No pude confirmar la receta 3».
- `tolva_1`: **aviso**, como en el sombra (decisión 9). Se revisa con los números de la etapa «una obra» (pregunta 19.6).
- `gps`: aviso.
- Alcance: si la llave tiene lista de obras, la orden tiene que ser de una de esas obras; si no, el botón no aparece.

### 6.3 Orden de escritura (en el puente, `escribirSeleccion`)

0. Guardar en `localStorage` (`rebucret_puente_escritura`) **antes** de escribir: `{tipo:"seleccion", pedido_id, antes,
   objetivo, escritos:[]}`. Se actualiza después de cada campo.
1. `@GV.nReceta` ← receta. Primero, porque cambiar la receta podría reiniciar el m³ o los textos (a confirmar, 17.2).
2. `@GV.Registro.m3Carga` ← m³. Inmediatamente después de la receta: entre los dos queda < 1,5 s.
3. `@GV.Cliente` ← cliente (20).
4. `@GV.Camion` ← patente (12, `patenteParaPlanta`).
5. `@GV.Observacion` ← remito, **solo el número** (decisión 4 del sombra).

Por qué ese orden: si algo corta a mitad, lo que queda escrito primero es lo físico (receta y m³); los textos faltantes
solo afectan los datos, no el hormigón.

Cada campo: reposo (6.1) en el turno → escribir → esperar 400 ms (a ajustar con la latencia medida, 17.11) → **leer dos
veces con 300 ms** → tiene que dar lo pedido (números exactos; textos comparados como los devuelve Indumix,
normalizados con `textoParaIndumix`). Si da el valor de antes: «no se aplicó», un reintento. Si da otra cosa: **lo tocó
una persona** → corta sin escribir nada más.

Al final: **lectura completa doble** de los 5 campos + `NCiclo` + `m3Ciclo` + núcleo. Vale si todo coincide, el contador no
se movió y `NCiclo × m3Ciclo ≈ m³` (± 0,01; a confirmar 17.2). Recién ahí `escritura_ok` y la pantalla dice «Listo».

### 6.4 Topes (fijos en el script; la configuración solo los puede bajar)

- ≤ **12 escrituras por pedido** (5 + reintentos), ≤ **30 pedidos por hora**, una secuencia a la vez.
- Duración máxima de la selección: **20 s**. Pasado, corta y frena.
- Pasado un tope, el puente **deja de escribir hasta recargar la pestaña**, manda evento y campanita.
- Sumado a los del v4 (índices ≤ 150/h): **≤ 400 escrituras por hora en total**.

### 6.5 Si queda a medio: nunca vuelve atrás

- **Causa técnica** (Indumix no contestó, «no se aplicó» dos veces): **un** intento de completar los campos que faltan
  (hacia adelante, con el mismo reposo). Si tampoco, frena.
- **Causa humana o de planta** (una persona tocó, subió el contador, un `PB_*`): corta en el acto, **no completa**.
- Al frenar con algo escrito, el puente relee y arma el detalle por campo (`nuevo`/`viejo`/`?`). La pestaña del puente y
  `/carga` muestran en rojo: **«Indumix quedó a medio: receta 3 (nueva), m³ 6 (vieja, de la carga anterior), camión sin
  escribir. Corregí en Indumix antes de CARGAR, o tocá Reintentar.»** Campanita a Carga · editar.
- «Reintentar» (carga.cargar) es un pedido nuevo: vuelve a pasar todos los controles y la «selección intacta» acepta lo
  que escribió el puente.

## 7. Recetas rotativas

### 7.1 Cuándo hace falta

La fórmula de la orden no tiene número fijo ni «por contenido igual». Entonces:
- si ya está en una rotativa (`puesto_recetas`) con lectura fresca igual a la fórmula (`compararReceta` ok, agua
  incluida) → se usa ese número, **sin escribir**;
- si no, y la llave `escribe_recetas` está prendida → se escribe en un lugar rotativo (7.2) **antes** de la selección;
- si la llave está apagada → frena «La fórmula F no está en la planta: cargá la receta a mano (ficha)».

Modo de la primera semana (pregunta 19.4): con `escribe_recetas` en **«a mano»**, el que tiene Carga · editar toca
**«Escribir F en la receta 18»** en `/carga › Recetas de la planta` (mismo protocolo), y después se carga el camión.

### 7.2 Elección del lugar (`elegirRotativa`, puro, en el servidor; el puente vuelve a controlar)

Candidatos: números con `tipo='rotativa'` en `puesto_recetas` (hoy 7, 18, 19). Se descarta el número que:
- sea el `@GV.nReceta` actual (último vivo) — **la receta en uso nunca se edita**;
- tenga una orden `pendiente`, `lista` o `preparada`, o una carga en curso, o una carga leída en los últimos **30 min**
  (puede venir la segunda tanda);
- tenga un `receta_editada` en las últimas **2 h** (una persona la está usando: gana Indumix);
- tenga una `receta_a_medio` sin resolver… **salvo** que sea para reintentar esa misma fórmula.

Entre los que quedan, **el menos usado**: el de la última carga más vieja con ese número (o nunca). Sin candidatos:
frena «No hay lugar rotativo libre: cargá a mano».

El puente vuelve a controlar en el turno: el número está en `rotativas` de la configuración, no es `@GV.nReceta`, planta
libre.

### 7.3 Reposo para escribir una receta (`reposoReceta`)

El de la selección (6.1, puntos 1–3 y 6) más: pantalla de Indumix en `inicio` o `cerrada` (**nunca** con RECETAS
abierta), editor sin cambios en 10 min, `neReceta` sin moverlo una persona en 10 min, sin intervención manual en 30 min,
planta quieta y último fin hace **≥ 60 s** (el v4 pide 3 min para el barrido; acá se baja a 60 s porque la receta se
escribe con la planta libre y nadie en RECETAS; a confirmar en la prueba). Si no se da en **5 min** desde el pedido:
frena «No hubo una pausa para escribir la receta: cargá a mano».

### 7.4 Escritura (en el puente, `escribirRotativa`), con su orden

Objetivo: `valoresDeseados(fórmula, salidas, materiales)` pasado a campos del editor (`CAMPOS_RECETA`), **todas** las
salidas (las que no usa van en 0), `SecArido1..4` copiados de la receta **fija** más usada que pesa las mismas tolvas (si
no hay una, frena: el orden de pesaje no se inventa), `Nombre` = código de la fórmula con `textoParaIndumix` (largo a
confirmar), `Habilitado` = 1. Agua: la de la fórmula (pregunta 19.3). Sin salida para un material (p. ej. un aditivo que
Indumix no tiene): frena.

0. `localStorage` antes de escribir: `{tipo:"receta", numero:k, ne_original:o, antes (lectura de k), objetivo, escritos}`.
1. `Receta.neReceta` ← k; verificar dos lecturas; leer `Receta_Editar.*` (lo que tenía k).
2. **`Nombre` ← «NO USAR»**; verificar. Si no se puede escribir el nombre: corta acá (nada cambió) y restaura `neReceta`.
3. **`Habilitado` ← 0**, solo si la captura confirma que impide elegirla en INICIO (17.6); verificar.
4. Cada campo numérico, en orden fijo (áridos, cementos, agua, aditivos, `SecArido`): escribir → (pulso `beReceta` 1/0
   si la captura dice que hace falta para guardar, 17.6) → leer dos veces = objetivo con el redondeo de Indumix.
5. **Lectura completa doble, kilo por kilo**: cada campo = objetivo exacto (con el redondeo confirmado), y además
   `compararReceta(leída, fórmula)` ok **agua incluida**.
6. `Habilitado` ← 1 (si se usó), `Nombre` ← código; verificar.
7. Lectura completa final igual a 5; `neReceta` ← o y verificar que el editor muestre lo que mostraba (`S0`), como el v4.
8. Subir la receta leída a `/api/carga/puente/recetas` con `origen: "escritura"` y el resultado a
   `/api/carga/puente/escritura`.

Topes: ≤ **45 escrituras por receta**, ≤ **3 recetas por hora**, ≤ **10 por día**; duración máxima **60 s**.

**Si corta a mitad** (cualquier causa): no escribe más valores; si el paso 2 quedó, **el nombre sigue diciendo «NO
USAR»** (y deshabilitada si el paso 3 quedó); restaura `neReceta` como el v4 (salvo que lo haya movido una persona). Evento
`receta_a_medio`, campanita: «La receta 18 quedó a medio y dice NO USAR. Escribila a mano con la ficha o tocá
Reintentar». El control de receta de cualquier orden con ese número frena solo (el contenido no coincide con nada).

### 7.5 En la base

- `recetas_planta`: versión nueva por huella (nunca se pisa) con la lectura del paso 7, por `guardarRecetasLeidas` del v4
  (origen `escritura`). Primera lectura del v4 y esta conviven sin cambios.
- `puesto_recetas`: el número k pasa a la fórmula (`tipo` sigue `rotativa`, `asignada_por` = «Sistema · orden <id>») **solo
  después de verificar**. La fórmula que estaba en k queda sin número. Evento `receta_asignada` (historia) y Actividad.
- `receta_a_medio`: k queda con `formula_id` nulo hasta que se reescriba o la lea el puente igual a una fórmula.

## 8. Lo que pasa después de escribir (gana Indumix)

El v5 vigila la selección mientras la orden está `preparada`:

| Lo que hace la persona | Qué hace el sistema |
|---|---|
| Cambia m³ o receta antes de CARGAR | Evento `seleccion_cambiada`; la orden vuelve a `pendiente` con «Cambiaron en Indumix: m³ 8 → 7»; **no se reescribe** |
| Cambia camión u observación | Igual. Si después arranca, se aplica la regla de consumo |
| Aprieta CARGAR con todo igual | Se consume la orden: unión «por orden escrita (B)» |
| Edita la receta rotativa o fija después | `receta_editada` → la receta deja de estar fresca; la próxima orden con ese número frena o pide lectura puntual. El sistema **no la reescribe sola**: Carga · editar puede tocar «Reescribir» |
| Carga otro camión a mano | Carga «sin orden», como hoy |

**Regla de consumo de la orden** (en `procesarEventoCarga`, solo con la orden `lista` o `preparada`):
- Camión y remito de Indumix al arrancar (lo del `carga_nueva` + los `datos_carga` con `textosEfectivos`) **coinciden con
  lo escrito o están vacíos** → se consume. Si receta o m³ difieren, se marca «Cargada distinto de la orden» (bandera en la
  auditoría y campanita).
- Camión o remito **distintos** de lo escrito → **no se consume**: es otro camión. La carga sigue el camino de la etapa A
  (emparejador) y la orden queda `pendiente` con «Se cargó otro camión».
- Con la orden `pendiente` (no escrita) sigue la regla de hoy.

## 9. Cortes, en cada paso

| Paso | Corte de internet | Corte de luz / red local (Indumix no responde) | Pestaña del puente cerrada | Llave apagada |
|---|---|---|---|---|
| Pedido hecho, puente no lo tomó | No llega: a los 90 s vuelve a `pendiente`, «cargá a mano» | El puente no lo toma (Indumix sin responder) | No lo toma; vence a los 90 s | El servidor no lo entrega |
| Escribiendo la receta rotativa | Sigue (es local); el resultado se sube al volver (cola del puente) | Corta; «NO USAR» queda si ya se escribió; al volver, `receta_a_medio` | Queda a medio; al reabrir, el pendiente de `localStorage` se muestra en rojo y se informa; **no se completa solo** | Corta antes del próximo campo; queda «NO USAR» |
| Escribiendo la selección | Sigue y termina (≤ 20 s); el resultado se sube al volver | Corta; detalle por campo al volver; orden a `pendiente`; nada se completa solo | Queda a medio; al reabrir, aviso en rojo y evento; orden a `pendiente` | **Termina la secuencia en curso** (≤ 20 s: dejarla a medio es peor) y no empieza otra |
| Listo, esperando CARGAR | Nada cambia en Indumix; la carga se lee y se sube al volver | Al volver, el puente relee la selección: si no es la escrita, `seleccion_cambiada`; la orden vuelve a `pendiente` («Volvé a mandar a Indumix») | La selección queda en Indumix; la orden se consume igual al subir la carga (si coincide) | Nada que deshacer |
| Cargando | Como hoy (etapa A) | Como hoy: el PLC decide; evento `indumix_corte` | Como hoy | Como hoy |

**Corte de emergencia:** cerrar la pestaña del puente corta todo en el acto. Al reabrirlo (v5 o el v4 de respaldo), lo que
haya quedado a medio se muestra y se informa; el v4 no sabe del pendiente de selección (clave distinta) y no toca nada.

## 10. Seguridad

### 10.1 Lista blanca del v5 (en el script, congelada)

Una sola función arma `writeVal`: `escribir(variable, valor)`. Valida **antes** de armar la URL; el valor va con
`encodeURIComponent` (forma exacta a confirmar, 17.1). Una prueba controla que haya **una** aparición de `writeVal`.

| Variable | Valor aceptado | Para qué |
|---|---|---|
| `Receta.neReceta` | entero 1..20 | índice del editor (v4) |
| `Receta.neReporte` | entero 1..10 | índice del reporte (v4) |
| `@GV.nReceta` | entero 1..20 | selección: receta |
| `@GV.Registro.m3Carga` | número 0,5..12, ≤ 2 decimales | selección: m³ |
| `@GV.Cliente` | `[A-Z0-9 .,/-]{0,20}` | selección |
| `@GV.Camion` | `[A-Z0-9 -]{0,12}` | selección |
| `@GV.Observacion` | `[0-9]{1,12}` | selección: remito |
| `Receta.Receta_Editar.<campo>` | campos de `CAMPOS_RECETA` con sus máximos; `Nombre` `[A-Z0-9 .,/-]{1,20}`; `Habilitado` 0/1 | rotativas |
| `Receta.beReceta` | 0/1, solo dentro de `escribirRotativa` y solo si 17.6 lo confirma | guardar |

Además, en el script:
- Las variables de la selección solo se escriben desde `escribirSeleccion`, las del editor solo desde `escribirRotativa`
  con `neReceta` verificado en k, k en `rotativas` de la configuración y k ≠ `@GV.nReceta` leído en el mismo turno.
- **Nunca**: `@GV.PB_*`, agua extra, `@GV.Simulacion`, `Cont_Ciclo`, parámetros, humedades, reloj. No están en la lista.
- Los nombres exactos de las variables de la selección se fijan **después** de la captura (17.1); si la captura muestra
  que la pantalla escribe otras variables, se cambian en esta tabla antes de programar el v5.

### 10.2 Huella, versiones y vuelta atrás del script

- `indumix-v5.js` nuevo, `VERSION = 5`, fijado por SRI en el marcador «Puente v5». No se edita después de instalado.
- `VERSIONES_MARCADOR` = 5 (recomendada), 4 y 2 («volver atrás»). v2, v3 y v4 no se tocan (prueba de huella sha256).
- El v5 hace todo lo del v4 igual (lectura, índices, intervenciones). Con las llaves de B apagadas, **se comporta como el
  v4**.

### 10.3 Llaves y alcance (por puesto, en `integraciones`)

`escribe_seleccion` y `escribe_recetas` (`apagada` | `a_mano` | `auto`), apagadas al crear, junto a `lee_reportes` y
`lee_recetas`; y `b_obras` (lista de ids de obra; vacía = todas). Reglas del servidor:
- `escribe_recetas` no se prende sin `escribe_seleccion` y `lee_recetas` prendidas.
- Cambiarlas pide Carga · editar; va a Actividad con quién y cuándo.
- **Se aplican en ≤ 3 s**: la consulta de 3 s (E6) y la respuesta del estado traen las llaves; el servidor deja de
  entregar órdenes en el acto.

### 10.4 Permisos (en el servidor, con `exigirCarga`)

| Acción | Permiso |
|---|---|
| Elegir, «Mandar a Indumix», Cancelar, Reintentar | `carga.cargar` |
| «Despachar y cargar» | `despacho.cargar` (la Entrega de siempre) + `carga.cargar` |
| Llaves, alcance, «Escribir receta» a mano, «Reescribir», marcar `receta_a_medio` resuelta | `carga.editar` |
| Rutas del puente (`orden`, `escritura`) | credencial del puesto, CORS solo `http://192.168.0.10`, como las demás |

Con la credencial del puesto no se puede pedir una escritura: solo bajar la que pidió una persona y contar qué pasó.

## 11. Base de datos: **sin migración**

| Dato | Dónde (existente) |
|---|---|
| Orden y su estado | `cargas` (`pendiente`/`lista`/`preparada`, ya en el CHECK) y sus columnas actuales |
| Pedido, progreso, resultado, cambios de la persona | `cargas_eventos` (tipo libre, `pedido` único) |
| Llaves y alcance | `integraciones.valor` (JSON de la credencial del puesto) |
| Recetas escritas | `recetas_planta` (versión por huella) y `puesto_recetas` (asignación) |
| Avisos | campanita (`notificar` a `destinatariosPuente`); **no** se crean tipos nuevos en `alertas_carga` (CHECK cerrado) |

**Qué pasa con los datos ya cargados:** nada cambia. Las «Próxima carga» de hoy siguen `pendiente` y se consumen como
hoy mientras la llave de B esté apagada. El mapa de recetas no se toca hasta la primera rotativa escrita; la asignación que
se reemplaza queda en el evento `receta_asignada`. Las versiones de `recetas_planta` no se pisan.
**Filtro por planta:** todo por `puesto_id` (con `plant_id` de Canning); los despachos y obras, `plant_id =
puesto.plant_id`. No aplica `villa-rosa`/`villa_rosa` (eso es de Concretus).

**Costo (estimado):** la consulta de 3 s son ~14.000 pedidos chicos por día de 12 h con la llave prendida. Revisar contra
el plan de Vercel; si molesta, se pasa a 5 s (la espera sube a ≤ 5 s).

## 12. Archivos

| Archivo | Qué | Patrón |
|---|---|---|
| `public/puente/indumix-v5.js` (nuevo) | Copia del v4 + `escribir` con lista blanca 10.1, `reposoSeleccion`, `reposoReceta`, `seleccionIntacta`, `escribirSeleccion`, `escribirRotativa`, vigilancia de la selección (8), pendiente `rebucret_puente_escritura`, consulta de 3 s, cartel grande con la patente, topes 6.4 y 7.4 | `indumix-v4.js` |
| `public/puente/indumix.js`, `-v3.js`, `-v4.js` | **No se tocan** | — |
| `lib/carga/etapa-b.ts` (nuevo, puro) | `ordenParaEscribir` (llama a `ordenDesdeDespacho`), `controlesB` (freno y no evaluable frenan), `elegirRotativa`, `planRotativa` (de `valoresDeseados` a campos), `verificarSeleccion`, `verificarRotativa`, `consumeOrden` (regla de 8), vencimientos | `lib/carga/sombra.ts` |
| `lib/carga/etapa-b-servidor.ts` (nuevo) | `pedirEscritura` (update condicional `pendiente`→`lista`), `ordenParaPuente`, `registrarResultado`, `vencerOrdenes`, avisos | `lib/carga/emparejar-servidor.ts` |
| `app/api/carga/escribir/route.ts` (nuevo) | POST «Mandar a Indumix» / Cancelar / Reintentar / «Escribir receta» a mano (sesión) | `app/api/carga/proxima/route.ts` |
| `app/api/carga/puente/orden/route.ts` (nuevo) | GET liviano para el puente: llaves + orden `lista` (con `vence_en_ms`) o nada | `app/api/carga/puente/config/route.ts` |
| `app/api/carga/puente/escritura/route.ts` (nuevo) | POST del puente: tomada / ok / frenada / a medio / cambiada / receta escrita | `app/api/carga/puente/reporte/route.ts` |
| `app/api/carga/puente/estado/route.ts` | La respuesta suma `llaves_b` | — |
| `app/api/carga/puente/recetas/route.ts` | Acepta `origen: "escritura"` | — |
| `app/api/carga/puente/credencial/route.ts` + `lib/carga/puente-credencial.ts` | Llaves `escribe_seleccion`, `escribe_recetas`, `b_obras` | `lee_recetas` |
| `lib/carga/indumix.ts` | `VERSION_SCRIPT = 5`, `VERSIONES_MARCADOR`, `configPuente` (llaves, `rotativas`, topes), validación de los cuerpos nuevos y tipos de evento | lo que hay |
| `lib/carga/emparejar-servidor.ts` | `proximaVigente` con `lista`/`preparada`; `procesarEventoCarga` con `consumeOrden`; `elegirProxima*` respeta la orden `lista` | — |
| `lib/carga/sombra.ts` / `sombra-servidor.ts` | La foto toma la orden `lista`/`preparada` como «elegida»; el detalle muestra «B escribió» (del evento `escritura_ok`) | — |
| `components/carga/asignar-despacho.tsx` + `pantalla-carga.tsx` | Cuadro «Cargar camión» (4), «Despachar y cargar» con `EntregaDialog` | lo que hay |
| `components/carga/recetas-planta.tsx` | Llaves de B, alcance, rotativas (qué fórmula, cuándo, «a medio»), «Escribir receta», «Reescribir», selector de versión 5 · 4 · 2 | sección «Puente de la planta» |
| `components/carga/auditoria-carga.tsx` | Banderas «Cargada distinto de la orden», «Selección a medio», «Receta escrita por el sistema» | `banderas()` |
| `scripts/puente-falso.mjs` | `--escritura` (toma la orden, contesta ok / frenada / a medio / cambiada) | opciones actuales |
| `lib/__tests__/carga-puente-v5.test.mjs`, `lib/__tests__/carga-etapa-b.test.mjs` (nuevos) + `package.json` | Sección 13 | `carga-puente-v4.test.mjs` |
| `docs/migracion-loop/carga-planta.md` | «Hecho» al terminar | — |

**No se tocan:** `mandaOrdenes`, `/api/carga/enviar`, `recalcularBloqueos`, la Entrega por dentro, el stock, el
simulador, `puestos_carga.etapa` del puesto real.

## 13. Pruebas

### 13.1 Puras y del script (`npm run test:carga`, con el Indumix falso en memoria del v4)

1. **Lista blanca:** acepta cada variable de 10.1 en su rango; rechaza `@GV.PB_INICIO`, `@GV.PB_PARADA`,
   `@GV.Caudal_Agua_Extra`, `@GV.Simulacion`, `@GV.nReceta` 0 y 21, m³ 0, 13 y 1,234, `Camion` con «Ñ» o 13 caracteres,
   `Observacion` con letras, `"1+@GV.PB_INICIO"`, `"886&x=1"`. Una sola aparición de `writeVal`; lista congelada.
2. **Selección normal:** 5 escrituras en el orden 6.3, lectura doble, `escritura_ok`, nada más escrito; `PB_*` intactos.
3. **No intacta:** Camión con «AA-404» tipeado → cero escrituras, motivo. Receta cambiada desde el fin → cero.
4. **CARGAR en medio:** el contador sube después de la receta → corta, no escribe más, `arranque_durante_escritura`.
5. **Persona en medio:** `m3Carga` cambia a un valor que no escribió el puente → corta sin completar.
6. **No se aplicó:** el Indumix falso ignora una escritura → un reintento; si sigue, completa hacia adelante una vez y
   después frena con el detalle por campo.
7. **Recarga con pendiente:** `localStorage` con una selección a medio → al abrir, aviso en rojo y evento; cero escrituras.
8. **Llave apagada:** con la secuencia en curso, termina (≤ 5 campos); con la llave apagada, no empieza otra en ≤ 3 s.
9. **Topes:** forzar 13 escrituras en un pedido o 31 pedidos en una hora → frena hasta recargar.
10. **Rotativa normal:** NO USAR → (Habilitado 0) → valores → lectura kilo por kilo → nombre y Habilitado 1 → restaura
    `neReceta`; `@GV.nReceta` nunca cambia.
11. **Rotativa cortada** en el campo 6 (Indumix no responde): no escribe más, el nombre queda «NO USAR», `neReceta`
    restaurado, `receta_a_medio`.
12. **Rotativa en uso:** k = `@GV.nReceta` → el puente se niega aunque el servidor la mande.
13. **`elegirRotativa`:** descarta la en uso, la de una orden viva, la de una carga de hace 10 min, la editada hace 1 h;
    elige la menos usada; sin candidatos → freno.
14. **`planRotativa`:** con una fórmula de prueba da los campos de `valoresDeseados`, `SecArido` de la fija con las mismas
    tolvas, agua de la fórmula; material sin salida → freno; sin fija con las mismas tolvas → freno.
15. **`controlesB`:** cada `no_evaluable` frena; Tolva 1 solo avisa; receta no fresca → `verificar_receta`.
16. **`consumeOrden`:** camión igual y m³ distinto → consume y marca; camión distinto → no consume; textos vacíos →
    consume.
17. **Equivalencia con el sombra:** para 20 órdenes inventadas, `ordenParaEscribir(…).escribe` es idéntico a
    `ordenDesdeDespacho(…).escribe`.
18. **v2, v3 y v4 intactos** (sha256).

### 13.2 Servidor

19. `pedirEscritura`: solo desde `pendiente`; dos clics → una sola `lista`; sin `carga.cargar` → 403; obra fuera de
    `b_obras` → 409; llave apagada → 409.
20. Vencimientos: `lista` a los 90 s y `preparada` a los 30 min vuelven a `pendiente` con su evento.
21. `proximaVigente` con `preparada`: la consume `carga_nueva` con la regla 16; el resultado con la llave apagada es el
    mismo que en `main` (prueba de no regresión con la base falsa).
22. `recalcularBloqueos`, `/api/carga/enviar` y la Entrega no cambian con la llave prendida (el puesto real sigue en
    `lectura`).
23. Rotativa escrita: versión nueva en `recetas_planta`, `puesto_recetas` actualizado solo después de `ok`, evento
    `receta_asignada`; `receta_a_medio` deja el número sin fórmula.

`tsc` sin errores nuevos en los archivos tocados y `next build --webpack` bien.

### 13.3 Preview (con `scripts/puente-falso.mjs --escritura`, sin la planta)

- «Cargar camión» con un despacho de prueba → «Listo» con lo que «escribió» el falso; «Despachar y cargar» abre la Entrega
  y vuelve con el remito.
- Frenado, a medio y «cambiaron en Indumix» se ven como en 4 y 6.5.
- Con la llave apagada, `/carga` y el despacho funcionan **igual que en `main`**.

### 13.4 Prueba con planta parada (alguien de la planta en la PC; Bautista presente o por teléfono; segundo día)

Va **después** de la captura (17) porque el v5 se programa con lo que salga de ella. Planta sin cargar, Indumix en
INICIO, DevTools › Network en la pestaña del puente, fotos de cada paso. Antes y después de todo, foto de RECETAS de 7, 18
y 19 y diagnóstico de todas las variables conocidas.

| Paso | Qué se hace | Qué tiene que dar |
|---|---|---|
| B1 | Instalar «Puente v5» con las llaves de B apagadas | Igual que el v4; cero `writeVal` de selección |
| B2 | Prender `escribe_seleccion` (alcance: una obra de prueba) y «Mandar a Indumix» un despacho **de prueba** (`is_test_dispatch`), receta fija | En Network, solo las 5 escrituras de 6.3; en la pantalla INICIO de Indumix se ven receta, m³, cliente, camión y remito; «Listo» en ≤ 15 s. **No se aprieta CARGAR** |
| B3 | Tipear algo en Camión de Indumix y volver a mandar | Frena «ya tiene datos tipeados»; cero escrituras |
| B4 | Mandar y, en medio, tocar «< >» de la receta en Indumix | Corta sin completar; detalle por campo correcto |
| B5 | Mandar y cerrar la pestaña del puente en medio; reabrir | Aviso en rojo del pendiente; nada se completa solo |
| B6 | Apagar la llave desde el celular con un pedido hecho | El servidor no lo entrega; en ≤ 3 s, cero escrituras nuevas |
| B7 | Cambiar m³ en Indumix después de «Listo» | `seleccion_cambiada`; la orden vuelve a `pendiente` |
| B8 | «Escribir receta» a mano: una copia de una fórmula fija en la **19** | NO USAR → valores → nombre; la foto de RECETAS de la 19 coincide kilo por kilo; `@GV.nReceta` no cambió; `neReceta` volvió al original |
| B9 | Repetir B8 cortando la red (cable) en medio | La 19 dice «NO USAR»; `receta_a_medio`; al volver, campanita |
| B10 | Reescribir la 19 con su contenido original (de la foto inicial) | Queda como estaba al empezar el día |
| B11 | Intentar escribir la receta que está en `@GV.nReceta` | El servidor no la elige; forzada en el puente falso del día, el script se niega |
| B12 | Volver al v4 con su marcador | Anda sin pedir el código; nada queda pendiente |
| B13 | (Opcional, si Bautista quiere) una carga real chica con orden escrita | La carga se une «por orden escrita (B)»; el sombra la cuenta como medida con 0 diferencias |

Pasa si **todos** dan bien. Uno que no: se corrige en un v5.1 (archivo nuevo) y se repite la prueba completa.

## 14. Criterios de aceptación (con números del sombra)

**Para hacer la prueba con planta parada de B** (todo junto):
- Criterio 4.5 del sombra cumplido: 5 días que cuentan seguidos con **0 diferencias del sistema** y **≥ 60 cargas
  medidas**.
- Criterio del paso 3 del sombra: control de receta evaluable (recetas leídas por el v4) **≥ 5 días que cuentan**, **0
  errores de selección** con verdad verificada, y **≥ 90 % de cargas con orden** (proceso: se despacha antes de cargar).
- v4 en fase 4c sin `restaurado: false` en una semana.

**Para pasar de «una obra» a «todas»** (mínimo 5 días hábiles con B en la obra):
- ≥ 30 órdenes escritas;
- **0** escrituras «ok» con algo distinto en Indumix al arrancar sin un `seleccion_cambiada` de una persona;
- **0** selecciones a medio sin aviso;
- frenadas ≤ 20 % de los pedidos, todas con motivo conocido;
- tiempo de «Mandar» a «Listo» ≤ 15 s en el 95 % (de los eventos `escritura_pedida` → `escritura_ok`);
- el plantista no reporta nada raro (se le pregunta).

**Para prender las rotativas en «auto»** (después de una semana en «a mano»):
- ≥ 5 recetas escritas, **0** diferencias kilo por kilo en la relectura y contra la foto de RECETAS que pida Bautista;
- **0** `receta_a_medio` sin aviso; ninguna receta en uso tocada (control en los eventos).

**Siempre:** con las llaves apagadas, `/carga`, el despacho, la «Próxima carga», el sombra y la auditoría dan lo mismo que
en `main`.

## 15. Despliegue por fases y vuelta atrás

| Fase | Qué | Escribe en Indumix | Condición para pasar |
|---|---|---|---|
| B0 | Código publicado, v5 sin instalar, llaves apagadas | nada nuevo | — |
| B1 | Captura (17) en el día de la prueba del v4 (primer día en planta) | nada | Captura completa |
| B2 | Prueba con planta parada de B (13.4; segundo día en planta) | solo pruebas | B1–B12 bien + criterios 14 |
| B3 | v5 instalado, llaves de B apagadas, 2–3 días | lo del v4 | Igual que el v4 |
| B4 | `escribe_seleccion` en **una obra**, solo recetas fijas | selección | Criterio «una obra» |
| B5 | `escribe_seleccion` en todas | selección | 1 semana sin incidentes |
| B6 | `escribe_recetas` «a mano» una semana | + rotativas a mano | Criterio rotativas |
| B7 | `escribe_recetas` «auto» | + rotativas al cargar | — |

**Vuelta atrás inmediata:**
1. Apagar `escribe_seleccion` (y `escribe_recetas`) en `/carga › Recetas de la planta`: en ≤ 3 s no se escribe nada nuevo.
   Se vuelve a la etapa A: la «Próxima carga» y el sombra siguen igual.
2. Si hiciera falta más: cerrar la pestaña del puente y tocar «Puente v4» (o «v2 (respaldo)»): 1 minuto.
3. Nada que deshacer en la base. En Indumix queda lo último escrito: una selección (se pisa con la próxima carga) o
   rotativas verificadas (son recetas válidas; se ven en el mapa).

## 16. Riesgos

| Riesgo | Cómo se cubre |
|---|---|
| Se escribe la selección de un camión mientras abajo está otro | La patente queda escrita en Indumix y en grande en la pestaña del puente; «selección intacta» no pisa lo tipeado; aviso de GPS; regla de consumo (un camión distinto no se une a la orden) |
| El plantista aprieta CARGAR en medio de la escritura | Receta y m³ juntos (< 1,5 s) y primero; corte en el acto; `arranque_durante_escritura`, campanita y bandera en la auditoría |
| Indumix queda a medio (corte, pestaña cerrada) | Pendiente en `localStorage` antes de cada escritura; aviso en rojo al reabrir; nunca se completa solo después de un corte; orden a `pendiente` |
| Una rotativa a medio se usa a mano | «NO USAR» de nombre primero (y deshabilitada si se puede); el control de receta frena; campanita |
| Se pisa una receta en uso | Doble control (servidor y script): nunca `@GV.nReceta`, nunca con orden viva o carga reciente, nunca editada hace < 2 h, nunca una fija |
| El formato de escritura no es el supuesto (codificación, largo, mayúsculas) | Captura antes de programar; relectura de cada campo; prueba B2 |
| El plantista deja de mirar Indumix | Cartel «Mirá la patente»; arranque por obra; auditoría de «cargada distinto» |
| Indumix se actualiza y cambian variables | Relectura frena; llaves; vuelta al v4 |
| Saturar el controlador | Turnero del v4, topes 6.4/7.4, una secuencia a la vez |
| Servidor comprometido manda valores raros | Script fijado por huella; rangos y caracteres validados en el script; nunca botones; la persona ve lo escrito |
| Se sigue cargando antes de despachar y B no se usa | Requisito ≥ 90 % de cargas con orden (sombra) antes de B; «Despachar y cargar» en un solo lugar |
| Tolva 1 con la piedra equivocada | Aviso como en el sombra; se decide freno con los datos de la obra (19.6) |
| Sin soporte de Egacom | Fases, captura con planta parada, llaves de 3 s, v4/v2 de respaldo |
| Costo de la consulta de 3 s | Estimado ~14.000 pedidos/día; se puede pasar a 5 s |

## 17. A confirmar en la captura (primer día en planta, con la prueba del v4)

Con DevTools › Network de la **pestaña de Indumix** (no la del puente), «Preserve log», sin cargar camiones:
1. **Selección:** qué URL arma la pantalla al tocar «< >» de la receta, al tipear m³, Cliente, Camión y Observación:
   nombre exacto de la variable, codificación (`%40`, espacios, `+`), si va un campo por pedido.
2. ¿Cambiar la receta reinicia el m³ o los textos? ¿Indumix recalcula solo `NCiclo` y `m3Ciclo` con el m³?
3. Largo máximo y caracteres que acepta cada texto; ¿los pasa a mayúsculas o los corta?
4. ¿Hay un campo «remito» aparte de Observación?
5. ¿Los textos escritos **antes** de CARGAR quedan durante toda la carga y salen en el reporte (P5 del v4)?
6. **Editor de recetas:** qué escribe GUARDAR (campo por campo y `beReceta` 1/0); si escribir `Receta_Editar.X` guarda
   al instante; si se puede escribir `Nombre`; si `Habilitado = 0` impide elegirla en INICIO; el redondeo de cada campo
   (kg enteros, g enteros).
7. ¿Se puede editar una receta con la planta cargando otra? (solo se pregunta/observa; **no se prueba**: el diseño lo
   evita igual).
8. Después de apagar y prender Indumix, ¿la selección (`@GV.*`) se conserva?
9. **Para C, solo capturar y guardar fuera del repo:** qué escribe la pantalla al apretar CARGAR, SUSPENDER, PARAR, bocina
   y Agua extra, y si hay una variable de caudal o litros de agua extra.
10. Si INICIO muestra al instante lo escrito por otro (que el plantista vea la selección sin recargar).
11. Latencia de una escritura + lectura (para fijar 400 ms y el tope de 20 s).

Si 1 o 6 no se pueden capturar, B no se programa con suposiciones: se vuelve a planta.

## 18. Camino a la etapa C (no se hace; queda el lugar)

- Un **v6** con botones (`PB_*`) **solo desde la PC de la planta**: botones en la propia pestaña del puente o `postMessage`
  desde `/carga` abierta en esa PC (D16 del 17/12), con el permiso firmado de un uso de 3.2.3. Nunca desde la nube ni el
  celular. PARAR sin permiso.
- **Agua extra en litros**: escribir un valor (no mantener un botón), con tope por carga (p. ej. ≤ 15 L/m³ y ≤ 100 L por
  pedido) y confirmado con el caudalímetro de Indumix (variable a descubrir en 17.9).
- Los eventos de 5, la regla de consumo y la lista blanca por función de esta spec se reusan.

## 19. Decisiones que necesita Bautista (con recomendación)

1. **¿Desde dónde se puede «Mandar a Indumix»?** (a) Desde cualquier equipo de alguien con Carga · cargar (oficina
   incluida); (b) solo desde la PC de la planta. **Recomiendo (a)**: B no arranca nada, el plantista igual aprieta CARGAR
   mirando Indumix, y la oficina es la que despacha. Lo cubren «selección intacta», la patente en grande y la regla de
   consumo.
2. **Rotativas con «NO USAR» de nombre (y deshabilitadas) mientras se escriben.** **Recomiendo sí.** Si la captura dice
   que el nombre no se puede escribir, las rotativas quedan **solo a mano** con el plantista mirando RECETAS.
3. **Agua de la rotativa = la de la fórmula del sistema.** **Recomiendo sí** (manda el sistema; la rotativa no tiene un
   «agua de planta» que respetar). Las fijas no se tocan.
4. **Rotativas: una semana «a mano» (Carga · editar toca «Escribir receta») y después «auto»** al «Cargar camión».
   **Recomiendo sí**, con el criterio de 14.
5. **¿Con qué obra arranca B?** **Recomiendo** una con fórmula fija (no rotativa), mucho volumen y camiones propios con
   GPS. Elegila vos.
6. **Tolva 1 en B:** **recomiendo seguir con aviso** durante «una obra» y decidir si frena con lo que se vea.

Además, para planificar: **hacen falta dos días con alguien de la planta en la PC (Bautista presente o por teléfono)** (captura con la prueba
del v4, y la prueba de B con el v5), porque el v5 se programa con lo que salga de la captura.

## 20. Decisiones de Bautista (23/12/2026) — mandan sobre lo anterior

1. **«Mandar a Indumix»:** desde cualquier equipo con Carga · cargar, oficina incluida (opción a).
2. **Rotativas sin «NO USAR».** Cuando se elige una fórmula que no está entre las fijas, el sistema elige un lugar
   rotativo (7, 18, 19; nunca el seleccionado para cargar, uno con carga u orden viva, ni uno editado hace < 2 h),
   **reemplaza lo que hay escrito** (valores y nombre real) y listo. Se sacan de E7, 7.x, prueba 10–11, B8–B9 y la tabla
   de riesgos los pasos «NO USAR» / «Habilitado 0/1». Lo que **queda igual** (no es un paso para el plantista, es la
   seguridad): la relectura kilo por kilo antes de habilitar CARGAR; si queda a medio (corte), el control de receta
   frena ese número y sale `receta_a_medio` con campanita.
3. **Agua:** el sistema **nunca corrige el agua**. En la rotativa copia el agua de la fórmula tal cual; la corrección
   por humedad la sigue haciendo Indumix. Las fijas no se tocan.
4. **Rotativas automáticas desde el arranque de B** (sin la semana «a mano»): el sistema las escribe al «Mandar a
   Indumix». La llave `escribe_recetas` sigue siendo apagable aparte, para volver a «a mano» si algo no da.
5. **Obra de arranque:** la elige Bautista (fórmula fija, mucho volumen, camiones propios con GPS).
6. **Tolva 1:** **solo aviso**, no frena («la tolva 1 tiene 6/20 y esta fórmula pide 6/12»; decide el plantista).
