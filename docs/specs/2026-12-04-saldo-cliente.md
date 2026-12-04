# Saldo del cliente en Zomatik: traerlo entero, usarlo antes de hacer NP nueva y usar el renglón de la otra planta (04/12/2026)

Estado: **OK del dueño (04/12)**, decisiones abajo. Rama `feat/saldo-cliente`, desde `feat/np-varios-articulos` (56cc8c9,
sin publicar: hermanas, freno B, migración `202612031200_np_descarte_saldo.sql`). Se publica **después** de esa rama.
Texto para `docs/migracion-loop/zomatik.md`: sección 36.

Fases:
- **Fase 1** (esta rama, sin migración): ver el saldo del cliente, traer las que sirven, usar **todas** las del mismo
  artículo y planta antes de la NP nueva **y, después, las del mismo hormigón de la otra planta** (decisión del 04/12,
  ver «Decisiones del dueño 04/12»): cuentan como saldo; la OF la hace el robot y el remito de esos m³ va a mano.
- **Fase 1b** (esta rama, migración chica SIN APLICAR): NP con remitos previos.
- **Fase E** (otra rama, después de `feat/bombeo-np`): que Z1 remita solo el renglón de la otra planta (OF y remito con el
  artículo del renglón).
- **Fase 2** (otra rama): despacho atrasado colgado de un pedido.

## Decisiones del dueño 04/12

1. «Mismo nombre salvo (CAN)/(HUD)» es **siempre** el mismo hormigón. Los pares los confirma solo un gerencial.
2. Lo que no alcanza con el saldo va en NP nueva con **la lista de hoy** (no el precio de la NP vieja).
3. Fase E simplificada: la equivalencia sale de las **fórmulas ya cargadas en las dos plantas** (mismo código de fórmula
   salvo el sufijo de planta, cada una con su `zomatik_articulo_codigo`), **sin tabla nueva de grupos**: el par se deduce
   y se muestra. Se mantiene la prueba previa en Zomatik (E6) y la columna del artículo del renglón si sigue haciendo falta.
4. Lo prueba HOY con el caso real (un pedido de un cliente con varias NP viejas con saldo): la fase 1 tiene que andar de
   punta a punta en pantalla; el remito lo hacen a mano. La migración de 1b va como archivo (sin aplicar) y el código
   anda sin ella (las NP con remitos previos no se usan hasta correrla, con aviso).
5. (Mensaje del coordinador, 04/12) El renglón **equivalente de la otra planta cuenta como saldo ya en la fase 1**, después
   de los del mismo artículo (caso: 15 + 1 del mismo artículo + 2 del equivalente + NP nueva por 6 = 24). En la lista y el
   panel se ve «Es de Canning/Hudson (mismo hormigón)».
6. (Precisión del dueño, 04/12) Para el uso equivalente, **la OF la hace el robot por todo lo despachado** (artículo de la
   fórmula del pedido, depósito de la planta que despachó, con su materia prima), así Zomatik descuenta stock por los 24 m³.
   **Solo el remito** de esos m³ contra el renglón equivalente queda a mano: Z1 deja la fila en «revisar» con
   «Es de la NP X con el artículo de Canning (mismo hormigón): la OF … ya está hecha. Remití estos m³ a mano en Zomatik
   contra esa NP y tocá «Remitir en Zomatik»: el sistema ve el remito y lo cierra.»

---

## 0. El caso (03/12) y qué hay hoy

Cliente A, todo H30-620-10 C. Ayer salieron **24 m³ desde Hudson**. Saldo del cliente en Zomatik («PEND ENT DET»):

| NP | Fecha | Pendiente | ¿En el sistema? |
|---|---|---|---|
| X1 | abril | 15 m³ H30-620-10 C (HUD) | No |
| X2 | agosto | 2 m³ H30-620-10 C (CAN) | No |
| Y | noviembre | 1 m³ H30-620-10 C (HUD) | Sí (traída) |
| Z | — | solo bombeo: 88 m³ bombeados + 1 bomba | No |

Quien programó vio solo la Y (1 m³). Con la fase 1: X1 15 + Y 1 = 16 y NP nueva por **8**. Con la fase E (X2 equivalente):
X1 15 + Y 1 + X2 2 = 18 y NP nueva por **6**.

Relevado en el código:

| Pieza | Dónde | Qué hace hoy |
|---|---|---|
| Traer por número | `traerNp` (`np-traer-servidor.ts`), `leerNpParaTraer` (`np-robot.ts`) | Una NP por vez. Controla cliente, artículo (de una fórmula **de la planta**), depósito = planta, R/X, autorización, **remitos (`con_remitos` = no se trae)**. `m3` = cantidad del renglón. Sin montos |
| Pendientes de Zomatik | `zomatik_np_pendientes` (copia nocturna), `np-pendientes-servidor.ts`, `np-aviso-saldo.tsx` | Por razón social. Sin artículo ni m³. «Usar esta NP» = traer por número |
| Fila de la NP | `zomatik_np` | El artículo **sale de la fórmula** (`formula_id` → `formulas.zomatik_articulo_codigo`). No hay columna de artículo |
| Elección del pedido | `zomatik_np_pedido` (`tipo`, **un** `np_id`) | «Usar NP con saldo» = **una** NP |
| Plan de NP | `planificarNp` (np.ts 948) | (a) crece lo que ya usa; (b) **la** NP con saldo elegida; (c) el resto en NP nueva/adicional |
| Remito Z1 | `planificarRemitos` (z1.ts 121) | **Ya** reparte los despachos entre todas las NP del pedido, en el orden de sus usos, y parte un camión entre NP. Frena por R/X, fórmula o planta distinta |
| Artículo de la OF y del remito | `datos()` (z1-servidor 483) | El de la **fórmula** del remito |
| OF › «Composicion» | `descontarMpOf` (z1-robot 412) | Manda las filas de MP que precarga Zomatik (la composición del artículo); con la llave de la arena, las filas de arena van con lo que descontó nuestro stock (`arenaDelSistema`) |
| Remito ajeno en la NP | `remitoAManoEnNp` (z1-robot 610) | Cualquier remito que no hizo el sistema → "revisar" |
| Freno B | `frenoPorSaldo` (np-servidor 1100) | Frena «NP nueva» si hay saldo del mismo hormigón. Con «Usar esta NP» usa **una** y el resto va en adicional aunque haya otra (3.8 de la spec del 03/12: "conocido") |
| Despacho atrasado | `entrega-dialog.tsx` / `armarPayloadDespacho` | Despacho de un pedido: **solo la hora** se corrige, el día es hoy. «Carga despacho manual» (`add-dispatch-dialog.tsx`) deja elegir la fecha pero **sin pedido**: Z1 hace solo la OF (26.9), el remito va a mano |
| `registrar_despacho` (SQL) | migraciones | Acepta `dispatch_date` pasado junto con `scheduled_dispatch_id` |

**Conclusión:** el remito ya reparte entre varias NP. Faltan: **ver** el saldo entero (con artículo y m³), **traer** las
que sirven de una vez, que el plan **use todas**, y (fase E) que un renglón de la otra planta del mismo hormigón cuente.

## 1. Objetivo

Que quien programa vea todo lo pendiente del cliente en Zomatik y que el pedido use primero el saldo de **todas** las NP
que sirven (mismo hormigón o su equivalente de la otra planta, mismo R/X), y haga NP nueva solo por el resto, sin
desparejar el stock de Zomatik.

## 2. Decisiones

### 2.1 Fase 1

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| S1 | **El saldo del cliente se lee del reporte «PEND ENT DET»** (`reporte_pendientesentregadetallado.php`, POST con `idcliente`): una lectura, sesión del servidor, solo lectura, turno del robot. Ruta exacta + cuerpo controlado en la lista cerrada, como el reporte de producción | Trae todas las NP con renglones y pendientes en una lectura. La copia nocturna no tiene artículo ni m³ | Abrir cada NP (3–4 requests por NP: no entra en 50 s con más de 3); ampliar la copia nocturna (dato de ayer) |
| S2 | **El reporte solo muestra.** Para usar una NP se trae como hoy (`traerNp` por número, con todos sus controles). «Usar todo el saldo» trae de a una las que sirven (una llamada por NP) | Los controles (autorización, depósito, R/X, remitos, hermanas, carrera por marca) ya están en `traerNp`. El reporte no dice depósito ni autorización | Registrar desde el reporte (saltea controles) |
| S3 | **Una NP sirve** (fase 1) si: tiene renglón del **mismo artículo** que la fórmula del pedido (fórmula de la planta del pedido), pendiente > 0, sin entregas previas, y si el pedido tiene R/X, mismo comprobante (R ↔ NP, X ↔ NP2) | Es lo que `traerNp` acepta hoy y lo que Z1 sabe remitir | — (el equivalente de la otra planta es la fase E) |
| S4 | **El plan usa todas las NP con saldo que sirven**, no solo la elegida: con elección «saldo», primero la elegida, después las demás del cliente (mismo artículo, planta y R/X, sin descartar), **de la más vieja a la más nueva**; recién después NP nueva/adicional. Lo calcula el servidor en cada sincronización (también la pasada) | Sin guardar una lista: sin migración, la pasada hace lo mismo que la pantalla y nunca genera NP nueva habiendo saldo. Es la regla del freno B llevada al resto del pedido | Columna `np_ids uuid[]` en `zomatik_np_pedido` (otra fuente de verdad que se desincroniza con los usos); repartir en la pantalla (la pasada no lo sabe) |
| S5 | **«No usar esta»** pide motivo y va al **descarte** que ya existe (`descarte_motivo` / `descarte_np_ids`). Sin esa migración, el botón no aparece | Misma regla que «No sirve» del freno B | Columna nueva; sacar sin motivo |
| S6 | **Orden:** la elegida primero (la que tocó quien programa, o la más vieja con «Usar todo»), el resto por fecha. Z1 remite en el orden de los usos (= orden de reserva) | Es la regla que ya usa Z1 | Ordenar a mano cada NP |
| S7 | **NP con entregas previas**: fase 1 **no** las usa (se ven como «Tiene remitos de antes»). Fase 1b (sección 9) | `traerNp` las rechaza y Z1 frena cualquier remito ajeno: usarlas pide guardar qué remitos son previos | Tolerar remitos ajenos por fecha (un remito a mano de hoy pasaría como previo: doble remito) |
| S8 | **NP solo de bombeo** (Z): se muestra, no se trae ni se usa | No es hormigón. El remito del bombeo de traídas es la fase 2 de la spec del 03/12 | Traerla como fila sin fórmula |
| S9 | **Precio:** solo con `precios_np.editar`, solo si el reporte trae precio unitario (se confirma en la captura). **No se guarda** ni va a Actividad. Si no lo trae: «Precio: en Zomatik»; el precio por NP se suma después con `conPrecio` de `leerNpParaTraer` (lo agrega `feat/np-aridos`) | No tocar `np-robot.ts` (lo tocan `feat/bombeo-np` y `feat/np-aridos`) | Abrir cada NP solo por el precio; guardar precios de traídas |
| S10 | **Despacho atrasado:** fase 2 aparte. Fase 1 sí deja programar el pedido con fecha de ayer usando el saldo | Toca `add-dispatch-dialog.tsx` (lo toca `feat/np-aridos`), el estado del camión y la cola de carga | Meterlo acá |

### 2.2 Fase E — que el robot remita el renglón de la otra planta (reescrita con la decisión 3 del 04/12)

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| E1 | **Equivalencia deducida de las fórmulas** (`formulasEquivalentes`, ya en la fase 1): dos fórmulas de plantas distintas, cada una vinculada con su artículo de Zomatik (artículos distintos), con el mismo código salvo «(CAN)»/«(HUD)». Sin tabla de grupos. El par lo arma quien carga y vincula las fórmulas (vincular es de gerenciales) y se muestra en la lista y el panel («Es de Canning (mismo hormigón)») | Decisión 1 y 3 del dueño: el nombre sin el sufijo es siempre el mismo hormigón | Tabla `zomatik_articulo_grupo` con confirmación aparte (descartada el 04/12) |
| E2 | **La fila sabe su renglón**: la NP de la otra planta se registra con SU fórmula y planta (como cualquier traída) y el uso la marca como equivalente al planificar (`UsoPlan.equivalente`, `NpZ1.equivalente`). Si en la fase E hiciera falta guardar el artículo del renglón aparte, `zomatik_np.articulo_codigo` (NULL = el de la fórmula) | Así la fase 1 anda sin migración | Pasar la fila a la fórmula de la otra planta |
| E3 | **Remito con el artículo del renglón de la NP** (el CAN) en el depósito de la planta que despacha; la OF ya sale en la fase 1 con el artículo de la fórmula del pedido (decisión 6). En la fase E hay que decidir, con la prueba E6, si la OF pasa al artículo del renglón (stock del producto parejo: CAN +X −X) | OF del HUD + remito del CAN deja HUD +X y CAN −X | Pedir al vendedor que cambie el renglón |
| E4 | Si la OF pasa al artículo del renglón: **la materia prima de esa OF es la del sistema**, todas las filas (generaliza `arenaDelSistema`). Material sin fila → "revisar" sin mandar | La «Composicion» precargada sería la receta de la otra planta | Dejar la composición de Zomatik |
| E5 | **Primero el mismo artículo, después el equivalente** (cada grupo por fecha) | Ya está en la fase 1 (`npsParaUsar`) | Solo por fecha |
| E6 | **Antes de prender, una prueba real en Zomatik** (con Bautista, como la del 22/10): remito desde el depósito de la planta que despacha contra una NP cuyo depósito es el de la otra, y (si va) la OF del artículo del renglón con la «Composicion» cambiada. Si Zomatik no deja, la fase E no va y queda el remito a mano de la fase 1 | El robot nunca hizo nada de eso | Prenderlo sin probar |
| E7 | **Llave propia** `zomatik_np_config.equivalentes_activo` por planta (apagada): sin ella, el remito equivalente sigue a mano | Como `fibra_activo` y `remitir_activo` | Usar la de la NP |

## 3. Fase 1 — alcance

### 3.1 Antes de programar: la captura del reporte (obligatoria)

Bautista (o quien tenga sesión) guarda **una** página real de «PEND ENT DET» de un cliente con varias NP (una con
bombeo) y el formulario vacío. Se anonimiza (razón social, CUIT, precios → valores inventados) y va a
`lib/__fixtures__/zomatik-saldo-cliente/`. **Repo público:** nada real en los fixtures. Con eso se fija:
- el cuerpo exacto del POST (`enviado=1`, `idcliente`, ¿fechas?, ¿sucursal?), y si pagina;
- la forma: cada fila **«NP 0001-…, Fecha: …» es el encabezado** y las filas de artículo que **siguen** son suyas, hasta
  el próximo encabezado. Columnas por renglón: código, descripción, cantidad, entregados, diferencia (pendiente);
- si trae precio unitario y si distingue NP de NP2;
- si muestra NP de otras sucursales (vale solo la serie de REBUCRET, `esSerieRebucret`).

### 3.2 Leer el saldo del cliente (servidor)

- `lib/zomatik/web.ts`: `REPORTE_PEND_DET` y `cuerpoPendDetValido(cuerpo)` (regex exacta con `idcliente=<entero>`, como
  `cuerpoReporteProduccionValido`); `rutaPermitida` acepta la ruta exacta (GET y el POST de la captura). `cliente.ts`: el
  control del cuerpo, igual que el del reporte de producción. Sin export.
- `lib/zomatik/saldo-cliente.ts` (nuevo, **puro**):
  - `parsearPendDet(html)` → `{ nps: { numero, comprobante: "15"|"16"|null, fecha, renglones: { codigo, nombre, cantidad,
    entregado, pendiente, precio: number|null }[] }[] }`, o tira `formato` (renglón antes del primer encabezado,
    encabezado sin renglones, números ilegibles, paginado).
  - `clasificarSaldo({ nps, formulas, articulosServicio, grupos, pedido: { plantId, formulaId, remito }, enSistema })` →
    cada NP con `estado`: `sirve` · `en_sistema` (se muestra lo libre del sistema) · `equivalente` (fase E: solo con
    `grupos` y la llave; en fase 1 nunca) · `otro_hormigon` · `otra_planta` · `solo_bombeo` (renglones de servicio:
    `zomatik_articulos.linea` Servicios o los códigos de bombeo de `zomatik_np_config`) · `con_remitos` (entregado > 0)
    · `otro_remito` · `sin_pendiente`; con `pendiente` del renglón que sirve y `texto`.
  - Orden: `sirve` / `en_sistema` usables por fecha, después `equivalente` por fecha, después el resto.
- `lib/zomatik/saldo-cliente-servidor.ts` (nuevo): `saldoDelCliente({ clientId, plantId?, formulaId?, remito?, usuario,
  conPrecio })`: cliente vinculado → llave de alguna planta → turno del robot (patrón `traerNp`: 15 s, latido,
  `conPresupuesto`, `conLimite`, soltar en `finally`) → `navegadorLectura()` → sucursal 18 → POST → `parsearPendDet` →
  serie REBUCRET → cruce con `zomatik_np` por número (hermanas: `en_sistema` con su libre de `npsConSaldo`) →
  `clasificarSaldo`. Sin `conPrecio`, borra `precio`. No escribe en la base, salvo Actividad si falla el formato (paso y
  largo; nunca el HTML).
- `app/api/zomatik/np/saldo-cliente/route.ts` (nuevo, patrón `np/traer/route.ts`): `POST { client_id, plant_id?,
  formula_id?, remito? }`, permiso `programacion.cargar`; `conPrecio = puedeCon(u, "precios_np", "editar")`. 200 / 422 /
  503 / 409. `maxDuration = 60`.

### 3.3 Usar todas las que sirven (servidor)

- `lib/zomatik/np.ts`:
  - `PedidoNp.saldo_np` → `saldo_nps: { id; libre }[]` (en orden). `planificarNp` (b) recorre la lista tomando
    `min(falta, libre)` → `plan.usar`. Con una, idéntico a hoy.
  - `npsParaUsar({ saldos, elegida, descartadas, remito, formulaId, yaUsadas })` (pura, la usan pantalla y servidor):
    saca `formula_fija`, `devolver`/`cerrada`, libre ≤ 0,001, descartadas, ya usadas y otro comprobante; orden: elegida,
    después por `fecha_zomatik || fecha` y número (en fase E: mismo artículo antes que equivalente, E5).
- `lib/zomatik/np-servidor.ts`, `sincronizarPedido`, con `el.tipo === "saldo"`: `saldo_nps` = la elegida (si
  `validarSaldo` da ok y no está en los usos) + `npsParaUsar` sobre `npsConSaldo({ clientId, formulaId, plantId })`,
  cada una revalidada con `npUsable`. Descartadas = `descarteGuardado`. R/X = `remito_tipo_para` del pedido. El bucle de
  `plan.usar` ya hace reserva, fórmula (D4), fecha de la traída y Actividad; se suma una entrada de resumen si se usó más
  de una: «El pedido usa el saldo de 2 NP: X1 15 m³ · Y 1 m³. Resto en NP nueva: 8 m³.». `saldo_proyecto` sigue mirando
  solo la elegida. El guardado del descarte se separa de `frenoPorSaldo` (`guardarDescarte`) para que corra también con
  «saldo».
- `app/api/zomatik/np/route.ts`, `lib/zomatik/np-cliente.ts`: `descarte_saldo` también con elección «saldo»;
  `cargarSaldoCliente()`.

### 3.4 Pantalla

`components/zomatik/np-bloque.tsx`, opción «Traer NP de Zomatik»: debajo de «N.º de NP … Buscar», botón **«Ver todo el
saldo del cliente»** (con cliente; sin fórmula solo muestra). Abre el panel (nuevo `components/zomatik/np-saldo-cliente.tsx`,
patrón `np-aviso-saldo.tsx`, renglones de ancho fijo):

```
Saldo en Zomatik de Cliente A                                   leído 10:42
✔ NP X1 · 12/04 · H30-620-10 C (HUD) · 15 m³ pendientes          [$ … /m³]
✔ NP Y  · 18/11 · H30-620-10 C (HUD) · 1 m³ libre (ya en el sistema)
– NP X2 · 20/08 · H30-620-10 C (CAN) · 2 m³ · Es de Canning: no sirve para Hudson.
– NP Z  · Solo bombeo (88 m³ bombeados, 1 bomba): no es hormigón.
[Usar todo el saldo (16 m³)]
Toma 16 m³ de 2 NP y 8 m³ van en una NP nueva.
```

- `✔` = sirve, con «No usar esta» (motivo; sin la migración del descarte no aparece). Precio solo con permiso.
- «Usar todo el saldo»: trae **de a una** las `sirve` que no están en el sistema (`traerNpDeZomatik` con número, fórmula
  y planta del pedido; «Trayendo NP X1 (1 de 1)…»). Si una falla, su línea muestra el error y sigue. Al terminar:
  `onCambio({ tipo: "saldo", np_id: <la más vieja> })` y recarga la lista con saldo. Sin R/X en el pedido, el de la
  primera.
- Tocar una línea `✔` = «Usar esta primero».
- La línea de abajo de la lista con saldo cuenta **todas** (`npsParaUsar`): «Toma 16 m³ de 2 NP (X1 15, Y 1) y 8 m³ van
  en una NP nueva.» / «Alcanza con el saldo: no se hace NP nueva.». Con una sola NP, el texto de hoy.
- `np-aviso-saldo.tsx`: link «Ver todo el saldo en Zomatik» que abre el panel. «Usar esta NP» queda igual (el servidor
  suma las demás).

### 3.5 Fuera de alcance (fase 1)

Equivalentes (fase E); NP con remitos previos (1b); despacho atrasado (2); bombeo de traídas; guardar precios; saldo de
otro cliente (fideicomiso vs. obra).

## 4. Fase E — alcance (otra rama, después de publicar `feat/bombeo-np` y esta)

1. **Prueba real E6** con Bautista. Sin eso no se programa.
2. Sin pantalla de pares (E1): la lista y el panel ya muestran «Es de … (mismo hormigón)». Si un par está mal, se corrige el
   código de la fórmula o su vínculo (gerencial).
3. **Z1** (`z1-servidor.ts`): con la llave E7, la fila del uso equivalente deja de quedar «revisar» y el robot remite el
   renglón de la otra planta (`generarRemito` con el artículo del renglón y el depósito de la planta que despacha). Si E6
   dice que la OF también va con el artículo del renglón, `datos()` lo toma y la «Composicion» va con la MP del sistema (E4).
4. **Ajuste al finalizar** (`ajuste-servidor.ts`): sin cambio (el artículo del renglón es el de la fórmula de la fila).

### 4.1 Base de datos (fase E)

Solo `zomatik_np_config.equivalentes_activo boolean NOT NULL DEFAULT false` y, si E6 lo pide, `zomatik_np.articulo_codigo`.
Sin tabla de grupos. Script aparte, SIN APLICAR, en esa rama.

### 4.2 Riesgos de la fase E

- **Stock del producto en Zomatik** mientras tanto (fase 1): la OF es del artículo del pedido y el remito a mano es del
  renglón de la otra planta → hasta la fase E, el artículo del pedido queda +X y el de la otra planta −X en el depósito de
  la planta que despacha. Lo aceptó el dueño (decisión 6): el stock de MP y el total de m³ quedan bien.
- **Un par mal armado** (dos fórmulas con el mismo nombre que no son el mismo hormigón): se ve en la lista y el panel; se
  corrige el código de la fórmula.
- **Choques:** `z1-robot.ts` / `z1-servidor.ts` / `ajuste-servidor.ts` con `feat/bombeo-np` (por eso va después).

## 5. Archivos (fase 1)

| Archivo | Qué |
|---|---|
| `lib/__fixtures__/zomatik-saldo-cliente/` | **Nuevo**: captura anonimizada (3.1) |
| `lib/zomatik/web.ts`, `lib/zomatik/cliente.ts` | Ruta exacta del reporte y control del cuerpo (patrón `REPORTE_PRODUCCION`) |
| `lib/zomatik/saldo-cliente.ts` | **Nuevo**, puro: `parsearPendDet`, `clasificarSaldo`, `MSJ_SALDO` |
| `lib/zomatik/saldo-cliente-servidor.ts` | **Nuevo**: `saldoDelCliente` (patrón `traerNp`) |
| `app/api/zomatik/np/saldo-cliente/route.ts` | **Nuevo** (patrón `np/traer/route.ts`) |
| `lib/zomatik/np.ts` | `saldo_nps` en `PedidoNp` / `planificarNp`; `npsParaUsar` |
| `lib/zomatik/np-servidor.ts` | `sincronizarPedido` (lista, resumen); `guardarDescarte` |
| `lib/zomatik/np-cliente.ts`, `app/api/zomatik/np/route.ts` | `cargarSaldoCliente()`; descarte con «saldo» |
| `components/zomatik/np-saldo-cliente.tsx` | **Nuevo**: el panel |
| `components/zomatik/np-bloque.tsx`, `components/zomatik/np-aviso-saldo.tsx` | Botón, panel, línea «Toma … de N NP»; link |
| `lib/__tests__/zomatik-saldo-cliente.test.mjs` (nuevo), `zomatik-np.test.mjs`, `zomatik-np-servidor.test.mjs` | Sección 11. Script `test:zomatik-saldo-cliente` |

**No se toca en fase 1:** `np-robot.ts`, `z1*`, `ajuste*`, `edicion-servidor.ts`, `dispatch-scheduling.tsx`,
`add-dispatch-dialog.tsx`, `entrega-dialog.tsx`, migraciones. Sin dependencias nuevas.

## 6. Base de datos (fase 1)

**Sin migración.** Usa la de `feat/np-varios-articulos` (`descarte_*`) para «No usar esta»; sin ella el botón no
aparece y lo demás anda.
- Lee `zomatik_np`, `zomatik_np_uso`, `zomatik_np_pedido`, `formulas`, `zomatik_articulos`, `zomatik_np_config`,
  `clients`. Escribe lo mismo que hoy al traer y sincronizar.
- Planta: `plant_id` uuid de `plants`; la planta de un artículo, por `formulas.plant_id` de sus fórmulas vinculadas.
- **Datos ya cargados:** nada cambia en la base. Cambia el **comportamiento** de pedidos activos con «Usar NP con saldo»:
  si se agrandan (o la pasada ve que les falta), toman primero el saldo de las otras NP del cliente que sirven, antes de
  la NP adicional. Las adicionales ya generadas no cambian.

## 7. Textos (`MSJ_SALDO`; sin montos salvo el precio con permiso)

| Clave | Texto |
|---|---|
| boton | Ver todo el saldo del cliente |
| buscando | Buscando en Zomatik… |
| titulo | Saldo en Zomatik de {cliente} |
| vacio | El cliente no tiene NP pendientes en Zomatik. |
| sirve | {pendiente} m³ pendientes |
| en_sistema | {libre} m³ libres (ya en el sistema) |
| equivalente (fase E) | {pendiente} m³ de {planta}: es el mismo hormigón, sale de {planta del pedido}. |
| otro_hormigon | Es de otro hormigón: {artículo}. |
| otra_planta | Es de {planta}: no sirve para {planta del pedido}. |
| solo_bombeo | Solo bombeo ({m3} m³ bombeados, {n} bomba): no es hormigón. |
| con_remitos | Tiene remitos de antes: por ahora se usa a mano. |
| otro_remito | Es NP2 (remito X) y el pedido es R. (y al revés) |
| usar_todo | Usar todo el saldo ({m3} m³) |
| trayendo | Trayendo {numero} ({i} de {n})… |
| alcanza | Alcanza con el saldo: no se hace NP nueva. |
| resto | Toma {m3} m³ de {n} NP ({lista}) y {resto} m³ van en una NP nueva. |
| no_usar | No usar esta · Motivo: por qué no se usa esta NP |
| sin_formula | Elegí la fórmula del pedido para usar el saldo. |
| precio | $ {precio} /m³ (sin IVA) · sin precio: «Precio: en Zomatik» |
| no_se_entiende | Zomatik mostró el saldo de una forma que no se entiende. Avisale a Bautista. |
| mp_equivalente (fase E) | La OF es de {artículo} en {planta}: la materia prima va con lo que descontó el sistema. Falta vincular {material}: no se mandó. |
| vinculos (fase E) | Hormigones iguales en otra planta · Son el mismo · No son iguales · Separar |

Los errores de `traerNp` se muestran tal cual en la línea de cada NP.

## 8. Casos

| Caso | Fase 1 | Fase E |
|---|---|---|
| Sección 0: H30 Hudson 24 m³, R | Usa X1 15, Y 1; NP nueva 8. X2 «Es de Canning», Z «Solo bombeo» | Usa X1 15, Y 1, X2 2; NP nueva 6. Remito de X2: OF del H30 (CAN) en Hudson con MP del sistema, remito del renglón CAN |
| Pedido de 10 m³ | Usa X1 10; Y queda con 1 | Igual (E5: no toca X2) |
| Quien programa toca Y primero | Y 1, X1 15, NP nueva 8 | Y, X1, X2; NP nueva 6 |
| «No usar esta» en X1 | Y 1; NP nueva 23 | Y 1, X2 2; NP nueva 21 |
| X1 es NP2 y el pedido R | X1 «Es NP2…»; Y 1; NP nueva 23 | Igual con X2 |
| Pedido de Canning del cliente | X2 ✔ 2; X1, Y «Es de Hudson» | X2 primero, después X1 y Y como equivalentes |
| Par CAN/HUD sin confirmar | — | X2 «Es de Canning» (como fase 1) |
| Material de Hudson sin vínculo | — | MP de la OF "revisar" sin mandar; remito sale; mail |
| NP con remitos previos | «Tiene remitos de antes» | Igual (1b) |
| Traer X1 falla (sin autorizar) | Su línea lo dice; Y se usa; resto NP nueva | Igual |
| Otro pedido toma saldo en el medio | Lo que falta va en NP adicional (hoy) | Igual |
| Usuario sin `precios_np` | Sin precio en pantalla ni en el JSON | Igual |
| Renglón antes del primer encabezado | `no_se_entiende` | Igual |

## 9. Fase 1b — NP con remitos previos (esta rama; migración `supabase/migrations/202612041200_np_remitos_previos.sql`, SIN APLICAR)

- `zomatik_np.remitos_previos text[]` y `m3_entregado_previo numeric` (NULL en lo cargado = como hoy).
- `evaluarNpTraida`: con remitos, ok si el reporte da el pendiente del renglón; la fila va con `m3 = pendiente` y guarda
  los remitos leídos. `traerNp` lee PEND ENT DET del cliente en el mismo turno solo si la NP tiene remitos y está la
  migración; si el reporte no se entiende, "con_remitos" como siempre.
- Sin la migración: el panel dice «Tiene remitos de antes: por ahora se usa a mano.» y esas NP no se usan.
- Z1 `remitosNuestros` suma `remitos_previos`; `gateAjuste` ya cierra (m3 = pendiente).
- Ajuste al finalizar: con `m3_entregado_previo > 0`, "revisar" («La NP tenía remitos de antes de traerla: ajustala a
  mano.»). Va después de `feat/bombeo-np`.

## 10. Fase 2 — Despacho atrasado (otra rama, después de `feat/np-aridos`)

Hoy el camión de ayer se carga con «Carga despacho manual» (fecha de ayer, **sin pedido**): descuenta MP y Z1 hace solo
la OF; el remito va a mano. Propuesta: en ese diálogo, **«Pedido (opcional)»** (pedidos del cliente, obra, planta y
fórmula, fecha del despacho ±1 día, no cancelados) que manda `scheduled_dispatch_id`. Antes, leer `registrar_despacho`
de producción (`pg_get_functiondef`): qué hace con fecha pasada + pedido (viajes, camión "en ruta", pedido completo,
modo duro de la NP); sin `mixer_id` si marca el camión en ruta hoy; nunca a la cola de carga. Z1 sin cambios (la pasada
mira 3 días por `dispatch_date`: el remito sale con la fecha de ayer, contra las NP del pedido).

## 11. Pruebas (fase 1)

`zomatik-saldo-cliente.test.mjs`:
1. `parsearPendDet` con el fixture: cada renglón es de la NP del encabezado **anterior** (no de la siguiente); bombeo
   como renglones.
2. Renglón antes del primer encabezado, número ilegible, paginado → `formato`.
3. `clasificarSaldo` con el caso → X1 sirve 15, Y en_sistema 1, X2 otra_planta, Z solo_bombeo; orden X1, Y, X2, Z.
4. Entregado > 0 → `con_remitos`; NP2 con pedido R → `otro_remito`; otra serie → afuera.
5. `saldoDelCliente`: sin `conPrecio` no hay `precio` en ninguna parte; ocupado; sin vínculo; suelta el turno si falla.
6. `cuerpoPendDetValido`: solo el cuerpo exacto.

`zomatik-np.test.mjs`: 7. `planificarNp` con [X1 15, Y 1] y 24 → usar 15 y 1, crear 8 adicional; con una, igual que hoy.
8. `npsParaUsar`: elegida primero, por fecha; descartadas, formula_fija, devolver y R/X distinto afuera.

`zomatik-np-servidor.test.mjs`: 9. «saldo» con dos NP → dos reservas en orden, NP nueva por el resto, resumen.
10. Descarte con «saldo» guardado y respetado; sin la migración no rompe. 11. Pasada con pedido agrandado → usa la otra NP
antes de la adicional.

Pasan `test:zomatik-np`, `test:zomatik-z1`, `test:zomatik-ajuste`, `test:zomatik-edicion`, `test:zomatik-np-traer`;
`tsc` sin errores nuevos en lo tocado; `next build --webpack` (borrar `.next`).

Fase E suma: `sugerirEquivalentes` (sufijos, espacios, plantas distintas, no empareja dos de la misma planta);
`candidatasDeNp` con grupo; `evaluarNpTraida` depósito de la otra planta solo con equivalente y llave; `datos()` con
`articulo_codigo`; `mpDelSistema` (filas cambiadas, fila sin consumo en 0, material sin fila → revisar sin POST);
`planificarRemitos` sin cambios con una fila equivalente.

## 12. Criterios de aceptación (preview)

Fase 1:
1. «Ver todo el saldo del cliente» muestra las 4 NP del caso con estado y m³, en menos de 30 s.
2. «Usar todo el saldo» en un pedido H30 Hudson de 24 m³: «Toma 16 m³ de 2 NP (X1 15, Y 1) y 8 m³ van en una NP nueva.»;
   al guardar sale una sola NP nueva de 8 m³.
3. X2 y Z no se traen ni se usan.
4. Sin `precios_np`, ningún precio en pantalla ni en la respuesta (mirar la red).
5. Al finalizar, los remitos salen contra X1, Y y la NP nueva, en ese orden.
6. Un pedido con una sola NP con saldo funciona igual que antes.
7. Ningún texto, Actividad ni fixture tiene montos reales, nombres de clientes ni CUIT.

Fase E (después de E6): el mismo pedido usa X1, Y, X2 y la NP nueva es de 6 m³; en Zomatik la OF de X2 es del H30 (CAN)
en el depósito de Hudson, su «Composicion» tiene lo que descontó el sistema, y el remito saca el renglón CAN de la NP;
el stock del artículo CAN en Hudson vuelve a 0.

## 13. Riesgos y preguntas

Riesgos (fase 1):
- **Formato del reporte desconocido** hasta la captura: si Zomatik lo cambia, «no se entiende» (nunca datos a medias).
- **Montos en el reporte:** se descartan en el servidor salvo con permiso; nunca a la base ni a Actividad.
- **Cambio de comportamiento (S4):** pedidos «saldo» activos consumen otras NP del cliente antes de la adicional. Una NP
  que alguien pensaba devolver puede usarse: «No usar esta» con motivo o «Devolver el saldo».
- **Tiempo:** cada traer es una sesión del robot (~10–20 s); se muestran de a una.
- **Choques:** con `feat/np-aridos` en `np.ts` (zonas distintas); fase 1 no toca `np-robot.ts` ni Z1;
  `feat/aviso-remito-rx` no comparte archivos con la fase 1.

Preguntas para el dueño: respondidas el 04/12 (ver «Decisiones del dueño 04/12»). La 1b va en esta rama; la prueba E6
queda para la rama de la fase E.

## 14. Texto para `docs/migracion-loop/zomatik.md`

Va como sección 36 de `docs/migracion-loop/zomatik.md` (copiado ahí en esta rama).

## 15. Desvíos de la implementación (fases 1 y 1b, 04/12)

| # | Qué | Por qué |
|---|---|---|
| 1 | **El equivalente de la otra planta va en la fase 1** (S3 decía «en fase 1 nunca»): `clasificarSaldo` lo marca `equivalente`, `npsParaUsar` lo pone después del mismo artículo, `planificarNp` no lo desvincula (`UsoPlan.equivalente`) y Z1 lo acepta como apto (`NpZ1.equivalente`) | Decisiones 5 y 6 del 04/12 (mensaje del coordinador) |
| 2 | **Z1 sí se toca en la fase 1** (la 5 decía «no se toca: z1*, ajuste*»): `planificarRemitos` (equivalente apto), `procesarZ1` (OF + MP + remitir la OF como siempre y el remito en «revisar», paso `remito_equivalente`; con el remito a mano ya en la NP, se cierra `a_mano` sin repetir la OF), `remitosNuestros` (remitos previos de 1b) y `ajuste-servidor.ts` (1b: «revisar» con `m3_entregado_previo > 0`) | Decisión 6 y fase 1b en esta rama |
| 3 | **No hay botón «Hecho a mano»**: el camino de remito a mano que ya existe es que el robot lea los comprobantes de la NP. La fila «revisar» del equivalente vuelve a mirarse con «Remitir en Zomatik» (el paso está en `PASOS_ANTES_DE_GRABAR`): si ya está el remito a mano, la cierra (`Remito hecho a mano (renglón de la otra planta): RM …`); si no, vuelve a «revisar» sin otra OF ni otro mail | Pedido del coordinador: «usá el camino de remito a mano que ya existe» |
| 4 | **Formato del reporte (3.1)**: verificado el 04/12 (lo pasó el coordinador; no hay captura en el repo). La tabla de datos es la ÚLTIMA; las columnas se ubican por la fila de títulos de 13 celdas con vacías intercaladas («Codigo», «Descripcion», «Cantidad», «Entregados», «Diferencia», «Stock», «Espera»); el encabezado de cada NP es una fila de 2 celdas con todo el texto en la primera (incluye «Sucursal: …»: se descartan las NP que no son de REBUCRET; la 20 «REBUCRET-Planta Canning» es otra); filas vacías entre bloques; última fila con «Total:». Números con `numeroZomatik` (punto decimal). El fixture `pend-det.html` está ARMADO con esa forma y números, fechas y códigos INVENTADOS. POST con `bus_sucursal=18` y `bus_pendauto` vacío (SUPUESTO el segundo). El reporte no trae precio (S9: «Precio: en Zomatik» para quien tiene `precios_np`) | Revisión del 04/12 |
| 5 | **Sin migración de 1b, `traerNp` no lee el reporte** (`hayPrevios` mira si están las columnas). Con ella, solo lo lee si la NP tiene remitos (una lectura más en el mismo turno, dentro de los 50 s) | La 1b decía «el reporte da el pendiente», sin decir cuándo leerlo |
| 6 | El descarte con «saldo» viaja por `onBloqueoSaldo` como un descarte que se cubre solo (sin tocar `dispatch-scheduling.tsx`). «No usar» de una NP que todavía no está en el sistema solo la saca de «Usar todo» (no hay id para guardar) | La 5 dice que `dispatch-scheduling.tsx` no se toca |
| 7 | La línea «Toma … de N NP» de la pantalla se muestra solo con el pedido sin NP propia (en el alta o la primera vez); con NP propias, la cuenta la hace el servidor al guardar (primero crecen las propias) | Evitar una cuenta distinta a la del servidor |
| 8 | El panel no se vuelve a leer cuando «Usar» pone el R/X del pedido (sí con «Leer de nuevo» o si cambia cliente, fórmula o planta), y está en un solo lugar del bloque (no se relee al pasar de «NP nueva» a «Traer NP de Zomatik») | Cada lectura es una sesión del robot (10–20 s) |
| 9 | Visto en las pruebas (no cambia): con «saldo», la NP nueva/adicional que todavía no salió se anula y se rehace en cada sincronización hasta que el robot la genera (`planificarNp` paso 2 exige `!quedan.length` para dejarla). Pasaba igual con una sola NP con saldo | Comportamiento previo; queda anotado |
| 10 | Archivos que la 5 no listaba: `lib/zomatik/z1.ts`, `z1-servidor.ts`, `ajuste-servidor.ts`, `np-traer-servidor.ts`, `app/api/zomatik/np/saldos/route.ts` (`equivalentes=1`), `package.json` (script), las pruebas de traer, Z1 y ajuste | Por 1, 2 y 1b |
| 11 | **Revisión del 04/12 (rebote):** (a) el equivalente vale SOLO para NP de saldo (no propias del pedido): un pedido con NP propia que cambia de planta se desvincula como siempre; en Z1 una fila es «equivalente» solo si la NP es de saldo y su fórmula es la equivalente de la del despacho (`NpZ1.equivalentes`: las fórmulas de despacho para las que lo es). (b) Una fila equivalente NUNCA se cierra sola por ver un remito a mano: se cierra solo si lo entregado del renglón en PEND ENT DET da justo lo esperado (entregado antes de traerla + otras filas cerradas de la NP + esta fila; si la NP ya no está en el reporte de pendientes, cuenta todo el renglón); si no, «revisar» («Hay un remito a mano en la NP … pero lo remitido para esta fila da X m³ y son Y m³»). Al cerrarse, el mismo mail que un remito hecho a mano; el «revisar» avisa una vez por texto. (c) Los remitos a mano que ya cerraron OTRAS filas de esa NP cuentan como «nuestros» SOLO para las filas equivalentes; para las demás NP sigue la regla del 10/11 (cualquier remito a mano frena). (d) `evaluarNpTraida` (1b) exige que el reporte cierre con la NP leída (pendiente ≤ cantidad del renglón y entregado + pendiente = cantidad); si no, «con_remitos». (e) Menores: una NP del sistema para devolver o devuelta se muestra «cerrada» (no «sirve»); «No usar» de una NP traída desde el panel va al descarte; sin R/X en el pedido el panel no junta NP y NP2; la pasada no arma la lista de saldo si el pedido ya está cubierto | Rebote del revisor |
| 12 | **Prueba real del 04/12 (preview):** el panel decía «no se entiende». El HTML real deja `<tr>` sin cerrar (encabezado de cada NP y total), un `<tr>` vacío suelto después de cada encabezado, `<input type="hidden" name="vitems…">` sueltos entre bloques, `&nbsp;` en los números y títulos con entidades (`C&oacute;digo`). `parsearPendDet` ahora corta la tabla por cada `<tr` (no por `<tr>…</tr>`), toma la última tabla con la fila de títulos y decodifica esas entidades. El fixture copia esa estructura con datos inventados | HTML real que pasó el coordinador |
| 13 | **Pantalla (pedido del dueño 04/12):** «Ver todo el saldo del cliente» es una alerta ámbar («Ojo: este cliente tiene saldo a favor en Zomatik (N NP pendientes).» + botón), en «¿Qué NP?» y en el bloque de la NP, con «NP nueva» (si hay NP pendientes en la copia nocturna o NP del sistema con saldo) y con «Traer NP de Zomatik» (siempre). Reemplaza al botón chico y al link del aviso de NP con saldo (`components/zomatik/np-alerta-saldo.tsx`) | Pedido del dueño |
| 14 | **Una sola caja (pedido del dueño 04/12, después de probar en el preview):** la caja «Saldo a favor de CLIENTE en Zomatik» sale sola con «NP nueva» (si el cliente tiene NP con saldo en la copia nocturna o en el sistema) y con «Traer NP de Zomatik» (pedido sin NP todavía); reemplaza al aviso viejo «Este cliente tiene NP con saldo sin remitir», que queda solo si la caja no se pudo leer o no trae NP. Una fila por NP con el artículo (código y nombre), la fórmula con que se usa, los m³ y [Usar]; las que no sirven en gris con el motivo corto; pie «Sirven X m³ de Y · NP nueva por Z» + [Usar todo el saldo] + [No, hacer NP nueva] (pide motivo si hay NP del sistema del mismo hormigón: es el «No sirve» del freno B). Se sacó el «No usar» por fila. Sin fórmula en el pedido, [Usar] trae la NP con la fórmula vinculada a su artículo («¿Con qué fórmula?» si hay más de una) y completa planta y fórmula del pedido (`onTraida`, como al traer por número; al editar, solo la fórmula); [Usar todo] toma la fórmula de la NP más vieja y suma las del mismo hormigón o su equivalente. Con la caja a la vista se esconden la lista «Con saldo de este cliente» y las líneas «Toma…». «Crear proyecto…» solo con «NP de un proyecto»; «Precio por m³: el de la NP elegida» ya no sale con «Traer NP de Zomatik»; «leído hh:mm · actualizar» es un link chico. Al cambiar la fórmula con [Usar] la caja se vuelve a leer (otra lectura del robot), mostrando lo anterior mientras tanto | Pedido del dueño |
| 15 | **Prueba real del dueño (a7f9f06):** (a) la fila elegida se marca («elegida», resaltada), ✔ = el pedido toma de esa NP y el pie dice el reparto que va a hacer el servidor al guardar («Toma 15 de la NP …4101 + 1 de la …4230 + NP nueva por 8»; solo cuenta las NP del sistema, y avisa «Faltan traer N NP»). (b) Caso real: una NP de depósito Hudson con el renglón del artículo de Canning. `traerNp` ahora, si la fórmula del pedido no está en la NP pero sí su equivalente de otra planta, registra UNA fila con la fórmula equivalente y la planta del DEPÓSITO de la NP (la del pedido o la de esa fórmula, con su llave) y los controles de siempre con ese artículo y ese depósito. La caja trae con la fórmula y la planta del pedido y el servidor lo resuelve. El equivalente ya no exige otra planta en la fila (`npUsableParaPedido`, `sincronizarPedido`, `saldosParaPedido` también en la planta del pedido, Z1 `esUsoEquivalente` y `prepararRemitos`): alcanza con fórmula equivalente y NP de saldo. Los textos usan la planta del artículo (la de la fórmula). [Usar todo] sigue con las demás si una falla, y la fila muestra un motivo corto (`motivoCortoTraer`). (c) Vuelve «No usar» por fila (solo con una NP elegida): la fila queda tachada con «Cambiar»; las del sistema van al descarte del pedido con un motivo fijo («No se usa: se eligió así al programar»), porque con «Traer NP de Zomatik» no hay freno que lo pida. (d) Se sacó «Precio: en Zomatik» | Prueba del dueño |
| 16 | **Casillas en vez de [Usar] (pedido del dueño 04/12):** una casilla por NP que sirve, todas marcadas al abrir, de la más vieja a la más nueva. Destildar = «No usar» (las del sistema van al descarte del pedido, como en el 15); destildar todas = «No, hacer NP nueva». Con la NP del pedido ya en «Traer NP de Zomatik», tildar una que no está en el sistema la trae. La elegida del pedido es, por dentro, la primera marcada del sistema (la caja la pone sola); ya no se ve «elegida». El pie dice el reparto real; [Usar todo el saldo] pasa a [Usar el saldo marcado] (con «NP nueva») o «Traer las N marcadas y usarlas» (si hay marcadas sin traer); si una no se puede traer, queda destildada con su motivo corto | Pedido del dueño |
| 17 | **Remitos a mano ya anotados = conocidos, para TODAS las NP (caso real 04/12 en producción):** un pedido de 22 m³ con 3 NP; una NP cuyo único remito previo era un remito a mano que el sistema ya había anotado en otra fila (`remito_estado = 'a_mano'`, el del 30/11) cerró como «Ya estaba remitido a mano» las filas siguientes, sin OF ni remito. `remitosNuestros` ahora suma SIEMPRE (antes solo para el equivalente, punto 11 c) los números de las filas de la NP y sus hermanas con `remito_estado = 'a_mano'` y número anotado (partiendo las listas «RM a, RM b, …»). Cambia la regla del 10/11 en esto: un remito a mano que ya cerró una fila cubrió los m³ de ESA fila, no los de las demás; antes cualquier fila nueva de la NP se cerraba sin remitir. Un remito que no está anotado en ninguna fila ni en `remitos_previos` sigue frenando como antes. Se actualizó la prueba que exigía la regla vieja | Caso real en producción |
