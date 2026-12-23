# Carga de planta · modo sombra de la etapa B (23/12/2026)

Rama `feat/carga-sombra` (sale de `main`). Spec del arquitecto. **Estado: decisiones cerradas el 23/12 (ver «Decisiones de Bautista» al final); antes faltaba el OK de Bautista en las
decisiones abiertas (sección 12).**

**Repo PÚBLICO**: en el código, las pruebas y este documento, solo datos inventados (patentes tipo `AA303CC`, remitos
`886`, «Cliente A», «Obra B»). Nada de clientes, patentes, remitos, CUIT, teléfonos ni coordenadas reales.

Leer antes: `docs/migracion-loop/carga-planta.md` (3.2 reglas de seguridad, 4 etapas, 6 control de receta, 19–21 y
«Hecho») y `docs/specs/2026-12-17-puente-lectura-pestana.md` (D9–D17, 8 detección, 9 cargas y asignación, 18 etapas
siguientes).

Plan del dueño: **1) modo sombra 2 semanas → 2) prueba con planta parada → 3) etapa B en una obra → 4) todas.** La C
no está en el plan. Regla: «no podemos fallar».

---

## 0. Qué hay hoy (relevado en el código)

| Pieza | Hoy | Dónde |
|---|---|---|
| Puente en la PC | **Script v2** (`/puente/indumix.js`, congelado; la v3 está en `/puente/indumix-v3.js` y no se instaló). Lee las 13 variables cada 3 s y manda un latido cada 15 s | `public/puente/indumix.js` |
| Carga nueva | Evento `carga_nueva` cuando sube `Cont_Ciclo`, con la **selección de ese momento** (`receta`, `m3`, `ciclos`, `m3_ciclo`, `cliente`, `camion`, `observacion`) | `detectar()` del script, línea ~179 |
| Camión y remito tipeados | Evento `datos_carga` **cada vez que cambia** el texto mientras la carga está abierta; manda el **último** valor que no es rótulo. El `fin_sospechado` también lleva el último | script ~211–217 y `datosDeFin` |
| Fin | `fin_sospechado` con `por`: `proceso_fin` (Proceso «Fin» con NaCiclo 0: fin real), `arranco_otra` (no se vio el Fin: la cerró la carga siguiente), `ciclos` (estimado) | script ~234–289 |
| Servidor | `procesarEventosEstado` → `procesarEventoCarga`: crea la carga por contador o **consume la «Próxima carga»** vigente (la fila `pendiente` pasa a ser la carga); el emparejador automático une por remito, patente o hora + m³ | `lib/carga/emparejar-servidor.ts` |
| «Próxima carga» | Fila `cargas` `pendiente` con despacho (o con viaje/pedido programado, sin remito). Una por puesto, vence a las 2 h, **la consume la primera carga que arranca después** | `elegirProxima`, `elegirProximaProgramada`, `proximaVigente` |
| Recetas de la planta real | **No se leen** (leer las 20 pide escribir `Receta.neReceta`). `recetas_planta` y `puesto_recetas` del puesto «Canning · Indumix» están **vacías**: no existe el mapa fórmula → número de receta. Solo hay eventos `receta_editada` (lo que el puente vio cambiar en el editor) | `components/carga/recetas-planta.tsx` («todavía no se leen»), `app/api/carga/recetas/route.ts` (solo simulador) |
| Control de receta | `controlReceta()` puro y probado, pero sin recetas leídas no se puede usar con la planta real | `lib/carga/receta.ts` |
| Auditoría | `/carga/auditoria`, por día, despacho ↔ carga, banderas, tiempos | `components/carga/auditoria-carga.tsx` |
| Camión alquilado | `mixers.alquilado` / `empresa` (migración del 23/12, sin aplicar): el alquilado es un `mixer` con su patente | `supabase/migrations/202612231200_camion_alquilado.sql` |
| `cargas_eventos` | `tipo text` libre, `detalle jsonb`, `pedido` único (no graba dos veces) | migración `202610211800_carga_planta.sql` |

### 0.1 Lo que eso implica para el modo sombra (hallazgos)

1. **Indumix «al arrancar» es confiable para receta y m³, no para camión y remito.** El 17/12 el camión se tipeó 3 s
   después de arrancar y el remito casi 2 min después (spec 17/12, 0.2). La receta y los m³ se eligen antes de CARGAR.
2. **El corrimiento** (los datos de una carga quedan con lo tipeado para la siguiente) pasa cuando el puente no ve el
   «Fin» con 0 ciclos: la carga queda abierta hasta que arranca la siguiente (`por: arranco_otra`) y lo que el plantista
   tipea para el próximo camión entra como `datos_carga` de la anterior. **El emparejador automático usa ese último
   texto**: hoy puede unir una carga al remito del camión siguiente (decisión 12.8).
3. **Comparar solo contra Indumix es mala vara**: Indumix tiene lo que el plantista tipeó, que es justamente lo que sale
   mal. Hay que comparar las tres cosas: **lo que el sistema hubiera escrito**, **lo que tenía Indumix** y **la verdad**
   (el remito con el que quedó unida la carga, con evidencia independiente).
4. **Circularidad**: si la carga se unió por la «Próxima carga», el remito «verdadero» es el mismo que eligió el sistema.
   Eso no prueba nada. Hace falta evidencia aparte (texto tipeado que coincide, GPS, una persona que la revisó).
5. **El control de receta (huella) no se puede evaluar con el v2.** El sombra puede medir si el sistema elige bien el
   **número** de receta, pero no si ese número tiene la dosificación de nuestra fórmula. **Sin leer las recetas, la etapa
   B no debería pasar a una obra** (decisión 12.3).
6. **Sin mapa de recetas** para la planta real, el campo receta no se puede medir: hay que armarlo (sección 7).
7. **La «Próxima carga» se consume con la primera carga que arranca**, aunque sea otro camión. En B eso escribiría en
   Indumix los datos de otro camión. El sombra lo mide («selección», 4.4).

## 1. Objetivo

Antes de escribir nada en Indumix, medir carga por carga si el sistema **hubiera escrito bien** receta, m³, cliente,
camión y remito, y si la etapa B **hubiera escrito o se hubiera frenado** (y por qué). Con eso se decide, con números, el
paso a la prueba con planta parada.

## 2. Alcance

1. **Foto de la orden** al arrancar cada carga (servidor, con lo que ya sube el v2): la cola de ese momento con lo que
   B hubiera escrito por cada orden posible y sus controles. Se guarda como evento (`cargas_eventos`, sin cambio de
   esquema).
2. **Veredicto** por carga, calculado al vuelo: sistema / Indumix / verdad, campo por campo, con la causa de cada
   diferencia (sistema, planta, proceso, selección).
3. **Mapa de recetas de la planta real** (número de Indumix → fórmula), con sugerencia desde el historial. Escribe
   `puesto_recetas` (tabla que ya existe).
4. **Pantalla**: vista «Modo sombra» dentro de `/carga/auditoria`, y el mapa dentro de «Recetas de la planta».
5. **«Explicar diferencia»** (carga.editar): una persona clasifica una diferencia que el sistema no puede atribuir solo.
6. Pruebas puras y una opción nueva del puente falso para probar en el preview.

## 3. Fuera de alcance

- **Cualquier escritura en Indumix** (ni `writeVal`, ni la selección, ni `neReceta`). Ningún cambio en `public/puente/*`
  ni en la PC de la planta.
- La etapa B en sí, la lectura de las 20 recetas (decisión 12.3) y el permiso de arranque.
- Cambiar cómo se consume la «Próxima carga» o las reglas del emparejador (el arreglo del corrimiento va aparte, 12.8).
- Reconstruir el modo sombra para las cargas anteriores al deploy (quedan «sin foto»).
- Despacho, stock, alertas, mails, Hudson.

## 4. Reglas

### 4.1 La foto (qué hubiera escrito el sistema)

**Cuándo:** al procesar en el servidor un `carga_nueva` del puesto real (`sistema='indumix'`, etapa `lectura`),
**antes** de `procesarEventoCarga` (antes de que se consuma la «Próxima carga»). Solo lecturas. Si llega más de 60 s
después de la hora del arranque (cola sin internet), la foto va marcada `tardia` y no cuenta para los porcentajes.
`visto_tarde` y `carga_terminada` no tienen foto.

**Qué guarda** (`detalle` del evento, ≤ 8 KB):

| Clave | Qué es |
|---|---|
| `v` | versión de las reglas (1) |
| `inicio_at`, `calculada_at`, `tardia` | horas (la del arranque, corregida como hoy) |
| `indumix` | la selección del `carga_nueva`: `receta`, `m3`, `cliente`, `camion`, `observacion` (sin rótulos) |
| `elegida` | la «Próxima carga» vigente al arrancar: `carga_id`, `dispatch_id` o `pedido_id`/`viaje_id`, `at` (cuándo se eligió), `por`. Nula si no había |
| `cola` | las órdenes posibles en ese momento (máx. 40), cada una con lo que B escribiría y sus controles (abajo) |
| `fifo` | la primera de la cola (lo que B tomaría solo, si se eligiera ese modo: 12.1) |
| `planta` | carga anterior (N° y `fin_at`), cómo terminó (`por` de su `fin_sospechado`), `libre_desde` y `ventana_s` (4.3) |
| `recetas_editadas` | números de receta con `receta_editada` en las últimas 24 h |

**La cola de la foto** (misma planta, `dispatches.plant_id = puesto.plant_id`):
1. Despachos no de prueba creados entre `inicio − 3 h` e `inicio`, **sin carga viva** (la fila `pendiente` de la
   «Próxima carga» no cuenta como carga viva), del más viejo al más nuevo.
2. Lo programado de hoy sin despachar (`programadosDeHoy`: viajes planificados y pedidos sin viajes con m³
   pendientes), con hora hasta `inicio + 2 h`, por hora.

**Lo que B escribiría por cada orden** (`escribe`):

| Campo de Indumix | Despacho | Programado (viaje o pedido) |
|---|---|---|
| Receta (`@GV.nReceta`) | número asignado a `dispatches.formula_id` en `puesto_recetas` **en ese momento** (null = sin número) | ídem con `scheduled_dispatches.formula_id` |
| m³ (`@GV.Registro.m3Carga`) | `dispatches.quantity_m3` | m³ del viaje; del pedido, `min(pendiente, m3_por_viaje o 8)` (como `programadoValido`) |
| Cliente (`@GV.Cliente`) | nombre del cliente, pasado por `textoParaIndumix` | ídem del pedido |
| Camión (`@GV.Camion`) | `patenteParaPlanta(mixers.license_plate)` (también el alquilado: es un `mixer` con patente) | el camión planificado del viaje (puede no haber) |
| Observación (`@GV.Observacion`) | el remito (12.4: solo el número, recomendado) | **vacío: no hay remito** |

`textoParaIndumix(t, max)`: mayúsculas, sin tildes, «ñ» → «N», solo `[A-Z0-9 .,/-]`, espacios simples, cortado a `max`.
Largos máximos provisorios (a confirmar en la prueba con planta parada): cliente 20, camión 12, observación 20. Si el
texto pierde caracteres que no son tildes o se corta, va el aviso o el freno de `textos` (4.3).

### 4.2 Lo que tenía Indumix (con el corrimiento)

- **Receta y m³: los del `carga_nueva`** (se eligen antes de CARGAR).
- **Camión y remito: los tipeados durante la carga**, con esta regla (función pura `textosEfectivos`):
  1. Se arma la secuencia de valores distintos de la carga N: el del `carga_nueva`, los de cada `datos_carga` (en orden,
     con hora) y el del `fin_sospechado`.
  2. **Corrido**: un valor de N que es igual (patente con `mismaPatente`, remito con `digitos`) al **primer** valor de la
     carga N+1 (el de su `carga_nueva` o su primer `datos_carga`) y distinto del primer valor de N, es de N+1. Se marca
     tachado y no cuenta para N.
  3. El valor de Indumix para N es el **último no corrido**. Si hubo más de uno, se anota «corregido N veces» (dato del
     proceso, no error).
  4. Sin ningún valor no corrido: «no se escribió».
- **Cliente**: casi nunca se tipea; se muestra pero no se compara.

### 4.3 Controles de la etapa B, evaluados en sombra

Por cada orden de la cola (los de la orden) y una vez por carga (los de la planta). Cada uno queda `ok`, `freno`,
`aviso` o `no_evaluable`.

| Clave | Control | Si falla | Con el v2 |
|---|---|---|---|
| `remito` | La orden es un despacho (tiene remito). Lo programado sin remito no se escribe (secuencia A: primero se despacha) | freno (proceso) | sí |
| `receta_mapa` | La fórmula tiene número en el mapa de la planta | freno | sí |
| `receta_editada` | Ese número no se editó en Indumix en las últimas 24 h (con el v2 no se puede volver a verificar) | freno | sí |
| `receta_huella` | La receta leída coincide con la fórmula (`controlReceta`, cemento/áridos/aditivo; el agua solo resalta) | freno | **no evaluable** |
| `tolva_1` | La Tolva 1 del mapa de salidas tiene la piedra que pide la fórmula | aviso (12.9) | sí, si se mantiene la Tolva 1 en `/carga` |
| `m3_rango` | 0 < m³ ≤ `mixers.capacity_m3` (sin dato: 8) | freno | sí |
| `m3_pedido` | Despacho: m³ ≤ m³ del pedido. Programado: m³ ≤ pendiente | freno | sí |
| `camion` | La orden tiene camión con patente | freno | sí |
| `textos` | Cliente, camión y remito entran en Indumix sin perder datos | freno si pierde un dígito del remito o de la patente; aviso si se acorta el cliente | sí |
| `planta_libre` | La carga anterior terminó con «Fin» y 0 ciclos (`por: proceso_fin`) antes del momento de escribir | freno: B no escribe sin ver la planta libre | sí |
| `ventana` | Segundos entre «se puede escribir» (lo último de: fin de la anterior, la elección, el alta del despacho) y el arranque ≥ 20 s | aviso: B hubiera demorado el arranque | sí |
| `gps` | El GPS ve el camión en la planta (si tiene `gps_unit_id`) | aviso | sí (alquilados: sin GPS) |

**«B habría…»** (de la orden que corresponde a la carga, 4.4): **escrito** si ningún control dio freno; **frenado**
con los motivos; **sin orden** si no había ninguna. Los `no_evaluable` no frenan en la cuenta, pero toda la pantalla
dice: «Falta el control de receta: el puente v2 no lee las recetas» (0.1.5).

### 4.4 El veredicto (al vuelo, función pura `veredictoSombra`)

**La verdad** (`V`): el despacho con el que quedó unida la carga (`cargas.dispatch_id`, con los datos actuales del
despacho). Está **verificada** si hay al menos una evidencia independiente de la «Próxima carga»:
- el remito tipeado en Indumix (4.2) tiene los mismos dígitos;
- la patente tipeada es la del camión (`mismaPatente`);
- el GPS del camión lo muestra en la planta (llegada antes del inicio + 5 min y salida entre fin − 5 min y fin + 90
  min, en `viajes_gps` de la planta);
- una persona unió o cambió la unión después del arranque (`union` con usuario que no es el puente), o la marcó
  revisada en la auditoría.

**La orden de referencia** (`S`): la orden de la cola de la foto que corresponde a `V` (por `dispatch_id`; si no, el
viaje que terminó en ese despacho; si no, el pedido). Así se mide **cómo deriva el sistema cada campo**, se haya usado
o no la «Próxima carga».

**Clasificación de cada carga**, en este orden:

| Grupo | Cuándo | Cuenta para el % |
|---|---|---|
| **Sin datos** | sin foto (antes del modo sombra, puente recargado en medio, visto tarde) o foto `tardia` | no |
| **No es de un despacho** | marcada así en `/carga` | no |
| **Partida** | 2ª tanda: carga sin despacho, misma receta que la N−1, arranca ≤ 15 min después del fin de N−1, y m³(N−1) + m³(N) = m³ del despacho de N−1 (± 0,1). La N−1 se compara con la suma | no (se lista; B tiene que poder completar: 12.7) |
| **Sin verdad** | sin despacho unido todavía | no (pendiente) |
| **Sin orden** (proceso) | `V` no estaba en la cola: se despachó **después** de arrancar | no para el sistema; sí para el % de proceso |
| **Medida** | hay `S` | sí |

**Por campo de una carga medida:** `S` (sistema) · `I` (Indumix) · `V` (verdad) → resultado:

| Campo | ✓ coincide | ✎ planta (B lo corregía) | ✕ sistema | proceso | ? |
|---|---|---|---|---|---|
| Receta | `S = I` | — (no se sabe cuál es la buena sin leer recetas) | `S ≠ I` sin explicar, o explicada «sistema» | — | `S` sin número → no es error: B frenaba (`receta_mapa`) |
| m³ | `|S − I| ≤ 0,05` (partida: con la suma) | `S = V ≠ I` con `V` verificada | `S ≠ I` sin explicar | `V` corregido después del arranque e `I = V` («despacho corregido») | — |
| Camión | `S = V` e `I` coincide o vacío | `S = V`, `I` distinto | `S` mal derivado del despacho (patente de otro `mixer`) | camión cambiado en el despacho después del arranque | `V` sin verificar |
| Remito | `I` = `S` | `I` distinto o vacío | `textos` cortó el número | — | `V` sin verificar |
| Cliente | `textos` ok | — | `textos` con freno | — | — |

**Selección** (aparte, no es del cálculo): ¿la «Próxima carga» elegida era `V`? ¿y la primera de la cola (`fifo`)?
Solo con `V` verificada.

**«Diferencias del sistema»** = ✕ de cualquier campo + diferencias sin explicar. Una diferencia de receta o de m³ que el
sistema no puede atribuir queda **«a explicar»** y cuenta como del sistema hasta que alguien con `carga.editar` la
explique (sección 6: planta, sistema, proceso u otro, con nota).

### 4.5 Criterio para pasar a la prueba con planta parada (propuesta, 12.6)

- **Día que cuenta**: ≥ 10 cargas medidas y ≤ 5 % «sin datos». Un día que no cuenta (pocas cargas, feriado) no corta la
  racha.
- **Pasa** con **5 días que cuentan seguidos con 0 diferencias del sistema** (ni ✕ ni «a explicar») y ≥ 60 cargas
  medidas en esos días.
- Además, **para el paso 3 (B en una obra)**, sin contar ahora: control de receta evaluable (recetas leídas) durante ≥ 5
  días que cuentan, 0 errores de selección con `V` verificada, y ≥ 90 % de cargas con orden (proceso).

## 5. Dónde se guarda: sin migración

- **Foto**: un evento en `cargas_eventos` por carga: `tipo='sombra'`, `carga_id`, `puesto_id`, `at` = inicio,
  `usuario` = «Puente Indumix», `pedido` = `sombra:<id del carga_nueva>` (`falso-sombra-…` con el puente falso, para que
  `--limpiar` la borre). El índice único de `pedido` evita duplicados en los reintentos.
- **Explicación**: evento `tipo='sombra_revision'` con `{causa, nota, campo}` y el usuario.
- **Mapa de recetas**: filas de `puesto_recetas` del puesto real (tabla que ya existe; PK `(puesto_id, numero)`, una
  fórmula por número). Cada cambio, además, evento `tipo='receta_asignada'` (historia, que la tabla no guarda) y
  Actividad.
- **El veredicto no se guarda**: se calcula al vuelo con la foto, la carga, sus eventos, el despacho unido y el GPS.

**Por qué guardar la foto y no calcular todo al vuelo:** lo que el sistema hubiera escrito depende del estado **en el
momento del arranque** — el mapa de recetas (que se pisa y no tiene historia), el despacho antes de que lo editen, la
cola y la «Próxima carga» antes de consumirse. Reconstruirlo después daría aciertos falsos («se corrigió el despacho
y ahora coincide»). Lo demás sí se reconstruye bien.

**Qué pasa con los datos ya cargados:** nada cambia. `cargas_eventos.tipo` es texto libre. Las cargas anteriores al
deploy salen «sin datos (antes del modo sombra)». El navegador ya puede leer `cargas_eventos` (política de lectura de la
migración de octubre): la foto tiene el mismo nivel de exposición que `cargas` (cliente y patente).

**Filtro por planta:** todo por `puesto_id`; el puesto lleva `plant_id` de Canning; despachos y programado filtran
`plant_id = puesto.plant_id` (uuid de Rebucret; no aplica el `villa-rosa`/`villa_rosa` de Concretus).

**Volumen:** 1 evento por carga (~30 por día, ≤ 8 KB cada uno).

**Seguridad del puente:** la foto va en un `try/catch` propio. Si falla, se anota en el log y la carga se procesa
igual (sin foto → «sin datos»). Nunca borra ni reintenta el evento del puente por un error de la foto.

## 6. Pantalla

### 6.1 `/carga/auditoria` › «Modo sombra»

Un selector chico arriba, al lado del título: **Auditoría · Modo sombra**. Usa la misma planta, día, puesto (real) y
buscador. Misma densidad que la auditoría (punto 26: 12 px, sin negritas, color solo en etiquetas). Entra en 1366×768.

```
┌ Auditoría de carga · Canning · 23/12 ············ [Auditoría | Modo sombra] · Buscar ┐
│ Modo sombra: el sistema no escribe en Indumix. Calcula qué hubiera escrito en la etapa B. │
│ ⚠ Falta el control de receta: el puente v2 no lee las recetas.                              │
│ 24 cargas · 18 medidas · 4 sin orden · 1 sin datos · 1 partida                              │
│ Acierto  Receta 17/18 · m³ 18/18 · Camión 15/15 (3 ?) · Remito 15/15 · Cliente 18/18        │
│ Del sistema 0 · Planta (B lo corregía) 6 · B: escribe 14, frena 4 · Selección 9/9           │
│ Prueba con planta parada: ●●●○○ 3 de 5 días seguidos sin diferencias del sistema (?)       │
├────┬──────┬───────────┬────────┬────────┬──────────────────┬──────────────┬──────────┬─────┤
│ N° │ Hora │ Orden     │ Receta │ m³     │ Camión           │ Remito       │ B        │     │
│ 34 │10:41 │ Elegida   │ 3·3 ✓  │ 8·8 ✓  │ AA303CC·AA-303 ✓ │ 886·886-2 ✎  │ Escribe  │ ✓   │
│ 35 │11:02 │ Sin orden │ —      │ —      │ —                │ —            │ —        │ proc│
│ 36 │11:25 │ Cola      │ 3·5 ?  │ 8·8 ✓  │ AA404DD·— ?      │ 887·— ✎      │ Frena: planta no libre │ a explicar │
└────┴──────┴───────────┴────────┴────────┴──────────────────┴──────────────┴──────────┴─────┘
```

- Cada celda: «sistema · Indumix» y el símbolo (✓ verde, ✎ ámbar, ✕ rojo, ? gris). Tooltip con la verdad y cómo se
  verificó.
- «Orden»: **Elegida** (la «Próxima carga» era `V`), **Elegida ✕** (era otra), **Cola** (no se eligió nada, pero el
  despacho existía), **Programado** (solo había lo programado, sin remito), **Sin orden**.
- Arriba, al tocar «Acierto», el mismo resumen de los **últimos 14 días**, por día (una fila por día con su punto de
  racha).
- **Al tocar una carga** (diálogo como `ReporteDialog`):
  - «El sistema hubiera escrito»: receta, m³, cliente, camión y observación **tal cual irían** a Indumix;
  - «Indumix tenía»: lo del arranque y la lista de textos tipeados con hora (los corridos, tachados con «era de la N°
    35»; «corregido 2 veces»);
  - «Remito final»: remito, camión, fórmula, m³, cómo se unió y con qué se verificó (texto, GPS, persona);
  - «Controles de B»: la lista de 4.3 con ok / freno / aviso / no evaluable, y la ventana en segundos;
  - **«Explicar diferencia»** (solo `carga.editar`, solo si hay algo «a explicar»): causa (Planta · Sistema · Proceso ·
    Otro) y nota corta. Muestra quién y cuándo.
- Ayuda (?) del criterio: el texto de 4.5 en tres líneas.

### 6.2 `/carga` › Recetas de la planta (planta real) › «Mapa de recetas»

Reemplaza el renglón «Las recetas de Indumix todavía no se leen» por una tabla compacta de 20 filas:

`N° · Nombre visto en Indumix (de receta_editada, si hay) · Fórmula asignada [▾] · Sugerida: H30-… (23 de 25 cargas, 30 días) [Usar]`

- La sugerencia sale de las cargas de los últimos 30 días unidas a un despacho: por cada `receta_numero`, la fórmula
  más frecuente del despacho, con cuántas. Solo sugiere; asignar es a mano.
- Asignar o sacar pide `carga.editar`. Una fórmula en un solo número (lo controla la base); si ya está en otro, lo dice.
- Debajo: «Fórmulas despachadas en Canning en 30 días sin número: H25-…, H30-…».

## 7. Archivos

| Archivo | Qué | Patrón a copiar |
|---|---|---|
| `lib/carga/sombra.ts` (nuevo, puro) | Tipos de la foto; `textoParaIndumix`; `ordenDesdeDespacho`/`ordenDesdeProgramado`; `controlesOrden` y `controlesPlanta` (4.3); `textosEfectivos` (4.2); `esSegundaTanda`; `veredictoSombra` (4.4); `resumenDia` y `criterioPrueba` (4.5); `sugerirMapa` (6.2). Constantes: `TOL_M3 = 0.05`, `VENTANA_MIN_S = 20`, `LARGOS_INDUMIX`, `TARDIA_S = 60`, `PARTIDA_MIN = 15` | `lib/carga/asignar.ts` (puro, sin React ni Supabase) |
| `lib/carga/sombra-servidor.ts` (nuevo) | `fotoSombra(sb, puesto, ev, at, ahora)` (solo lecturas, sin efectos: una versión de lectura de la «Próxima carga», no `proximaVigente`); `guardarSombra`; `cargarSombra(sb, puesto, desde, hasta)` para la ruta | `lib/carga/emparejar-servidor.ts` (recibe `sb` por parámetro) |
| `lib/carga/emparejar-servidor.ts` | En `procesarEventosEstado`, solo para `carga_nueva` del puesto real en `lectura`: foto **antes** de `procesarEventoCarga` y guardado **después**, con el `carga_id` que devuelve; las dos en `try/catch` propio. Nada más cambia | — |
| `app/api/carga/sombra/route.ts` (nuevo) | `GET ?puesto_id=&desde=&hasta=` (sesión, `carga.ver` + funciones nuevas, máx. 31 días): filas con veredicto, resumen por día y criterio | `app/api/carga/despachos-para-unir/route.ts` |
| `app/api/carga/mapa-recetas/route.ts` (nuevo) | `GET ?puesto_id=` (asignaciones + sugerencias), `POST {puesto_id, numero, formula_id \| null}` (`carga.editar`): upsert en `puesto_recetas`, evento `receta_asignada`, Actividad. Solo puesto `sistema='indumix'` | `app/api/carga/puesto/route.ts` |
| `app/api/carga/[id]/route.ts` | `accion: "sombra_explicar"` `{causa, campo, nota}` (`carga.editar`): evento `sombra_revision` y Actividad | casos `revisar`/`unir` existentes |
| `components/carga/sombra-carga.tsx` (nuevo) | Vista 6.1 y su diálogo | `components/carga/auditoria-carga.tsx`, `ReporteDialog` |
| `components/carga/auditoria-carga.tsx` | Selector «Auditoría · Modo sombra» (solo con el puesto real) | — |
| `components/carga/mapa-recetas.tsx` (nuevo) + `components/carga/recetas-planta.tsx` | Tabla 6.2 en la rama de la planta real | tarjetas de `components/carga/*` |
| `scripts/puente-falso.mjs` | `--textos`: manda `datos_carga` con una patente y un remito inventados, una corrección y un corrimiento a la carga siguiente | opciones actuales |
| `lib/__tests__/carga-sombra.test.mjs` (nuevo) + `package.json` (`test:carga` lo suma) | Sección 8 | `lib/__tests__/carga-puente.test.mjs` (base falsa en memoria) |
| `docs/migracion-loop/carga-planta.md` | «Hecho» al terminar | — |

**No se tocan:** `public/puente/*`, `procesarEventoCarga`, `emparejarAuto`, `elegirProxima*`, el despacho, el stock,
`cargarPuesto()`, el simulador.

## 8. Pruebas (`npm run test:carga`)

Todo con datos inventados.

1. **textoParaIndumix**: «Cliente Ñandú S.A.» → «CLIENTE NANDU S.A.»; corte a 20; un remito con un carácter fuera de la
   lista → freno de `textos`.
2. **Orden desde despacho**: con mapa (fórmula F → 3) da receta 3, m³ del despacho, patente «AA 303 CC», observación
   «886»; sin mapa, receta null y freno `receta_mapa`.
3. **Programado**: viaje de 8 m³ → m³ 8, observación vacía, freno `remito`; pedido con 5 pendientes y 8 por viaje → 5.
4. **Controles**: m³ 9 con capacidad 8 → freno `m3_rango`; m³ mayor que el pendiente → freno; receta editada hace 2 h →
   freno; carga anterior cerrada `por: arranco_otra` → freno `planta_libre`; ventana de 8 s → aviso.
5. **Corrimiento**: N tiene «AA-303» y después «AA404DD»; N+1 arranca con «AA404DD» → para N queda «AA-303» y el otro
   tachado. Remito «886-2» → «886 - 3» sin corrimiento → queda el último y «corregido 1 vez».
6. **Segunda tanda**: 4 + 4 m³, misma receta, 6 min entre fin y arranque, despacho de 8 → la 2ª es «Partida» y la 1ª
   compara m³ con 8 ✓.
7. **Verdad verificada**: unida por la «Próxima carga» sin texto, sin GPS ni persona → camión y remito «?»; con el
   remito tipeado igual → verificada.
8. **Veredicto**: receta S 3 / I 3 → ✓; S 3 / I 5 → «a explicar»; explicada «planta» → no cuenta como del sistema;
   explicada «sistema» → cuenta.
9. **m³ con despacho corregido**: foto con 8, despacho final 7, Indumix 7 → «proceso».
10. **Sin orden**: despacho creado 3 h después del arranque → «Sin orden», fuera del % del sistema.
11. **Selección**: la «Próxima carga» era otro despacho y la verdad está verificada por GPS → «Elegida ✕».
12. **Foto sin efectos** (base falsa): `fotoSombra` no escribe nada; la «Próxima carga» sigue `pendiente` y después
    `procesarEventoCarga` la consume igual que hoy; el resultado de `procesarEventosEstado` es el mismo con y sin foto.
13. **Foto que falla** (la base falsa tira error en una lectura de la foto): la carga se crea igual y el evento del
    puente no se borra.
14. **Idempotencia**: el mismo `carga_nueva` dos veces → una sola foto.
15. **Criterio**: 5 días que cuentan sin diferencias → pasa; un día con 6 cargas en el medio no corta; un «a explicar»
    corta.
16. **Sugerencia del mapa**: 23 cargas de la receta 3 con F y 2 con G → sugiere F (23 de 25).

Además, `tsc` sin errores nuevos en los archivos tocados y `next build --webpack` bien.

## 9. Criterios de aceptación

### 9.1 En el preview (con `scripts/puente-falso.mjs`, sin la planta)

1. Con 3 cargas falsas y `--textos`, cada carga tiene un evento `sombra` con la cola, lo que B escribiría y los
   controles. Nada se escribe en Indumix (el puente falso no habla con Indumix) y `cargas`, `alertas_carga` y la
   «Próxima carga» quedan **igual que en `main`** con las mismas entradas.
2. Eligiendo la «Próxima carga» antes de la carga falsa, la vista dice «Elegida» y muestra lo que se hubiera escrito.
3. El corrimiento sale tachado en la carga anterior, «era de la N° …».
4. Con el mapa vacío, la receta dice «sin número» y B «Frena: fórmula sin receta en la planta». Asignando el número en
   «Mapa de recetas», la carga siguiente ya lo usa (la anterior no cambia: es su foto).
5. «Explicar diferencia» solo aparece con `carga.editar`; la explicación cambia el resumen del día y queda en Actividad.
6. La vista entra en 1366×768 sin scroll horizontal, con 15 cargas en pantalla.
7. `--limpiar` borra también las fotos del puente falso.

### 9.2 En la planta (producción, nada cambia en la PC)

8. Con el v2 tal cual, la primera carga después del deploy tiene su foto en menos de 10 s.
9. En una semana, ≤ 5 % de las cargas «sin datos» con el puente andando.
10. La auditoría, «Próxima carga», «¿Qué camión es?» y el despacho funcionan igual que antes.

## 10. Decisiones de esta spec

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| S1 | Comparar contra **la verdad** (remito unido con evidencia), no solo contra Indumix | Indumix tiene lo tipeado a mano, que es lo que falla | Medir solo sistema vs Indumix |
| S2 | La orden de referencia es la de la cola que terminó siendo el remito; la «Próxima carga» y la primera de la cola se miden aparte (selección) | Separa el cálculo del sistema (tiene que ser perfecto) de la elección humana y del proceso | Medir solo lo elegido (con el proceso de hoy casi no habría nada medido) |
| S3 | Foto al arrancar, guardada como evento; veredicto al vuelo | El estado del arranque no se puede reconstruir (mapa sin historia, despachos editados); el resto sí. Sin migración | Todo al vuelo; tabla nueva |
| S4 | Receta y m³ de Indumix: los del arranque. Camión y remito: el último tipeado que no es corrido | Así se eligen en la planta (17/12) | El primero o el último sin más |
| S5 | Una diferencia que el sistema no puede atribuir cuenta como del sistema hasta que alguien la explique | «No podemos fallar»: ante la duda, en contra | Ignorar lo dudoso |
| S6 | La vista va dentro de `/carga/auditoria`; el mapa, dentro de Recetas de la planta | Mejorar lo que existe | Pantalla nueva |

## 11. Riesgos

| Riesgo | Cómo se cubre |
|---|---|
| La foto rompe el procesamiento del puente | `try/catch` propio, prueba 13 y criterio 10 |
| Aciertos falsos por circularidad | Verdad «verificada» solo con evidencia independiente (4.4) |
| Mapa de recetas mal cargado | Sugerencia desde el historial y «a explicar» ante cualquier receta distinta |
| Poco volumen medido porque se despacha tarde | Se mide igual con lo programado (receta y m³) y el proceso se muestra aparte |
| Creer que B es segura sin el control de receta | Cartel fijo y el criterio del paso 3 lo exige (12.3) |

## 12. Decisiones abiertas para Bautista

1. **¿De dónde saca B la orden?** (a) Solo de lo que el plantista eligió en `/carga` («Próxima carga» = «Preparar en
   Indumix»), o (b) sola, la primera de la cola. **Recomiendo (a)**: con 5 camiones y despachos fuera de orden, la cola
   automática puede escribir el camión de otro. El sombra mide las dos para decidir con números.
2. **¿B exige el despacho (remito) antes de escribir?** **Recomiendo sí** (es la secuencia A del 21/10). Con despachos
   cargados 3 h después, B no se puede usar: hay que cambiar el proceso antes del paso 3. El sombra muestra el % de
   cargas con orden.
3. **Lectura de las 20 recetas** (escribe `Receta.neReceta` en el editor, solo para leer; script nuevo y actualizar el
   marcador). Sin eso no hay control de receta en B. **Recomiendo programarla ya, en una rama aparte, e instalarla
   después de la primera semana de sombra; exigirla para el paso 3, no para el 2.**
4. **¿Qué va en Observación?** Solo el número («886») o con el tipo («R 886» / «X 886»). **Recomiendo solo el número**:
   el tipo ya está en nuestro sistema y no tiene por qué quedar en la pantalla ni en el reporte de Indumix.
5. **¿Qué va en Cliente?** El cliente o la obra. **Recomiendo el cliente** (es lo que dice el campo), cortado a 20.
6. **Criterio de 4.5** (5 días que cuentan seguidos, ≥ 10 cargas medidas por día, 0 diferencias del sistema).
   **Recomiendo aceptarlo**; con 2 semanas de sombra deja margen para arreglar el mapa en la primera.
7. **Cargas en dos tandas en B**: ¿se escribe la segunda tanda sola con lo que falta del despacho? **Recomiendo no por
   ahora**: el sombra cuenta cuántas hay; si son pocas, la segunda se carga a mano como hoy.
8. **Arreglar el emparejador para que no use el texto corrido** (hoy puede unir una carga al remito del camión
   siguiente, en la etapa A). **Recomiendo sí, en una rama chica aparte**, con la misma `textosEfectivos`. Mejora la
   verdad del sombra.
9. **Tolva 1 en B**: ¿frena si no coincide? Depende de que alguien la mantenga al día en `/carga`. **Recomiendo que en
   sombra sea solo aviso** y decidir con lo que se vea en 2 semanas.

## Decisiones de Bautista (23/12/2026)

Bautista aceptó todas las recomendaciones de la sección 12. Quedan cerradas así (mandan sobre lo anterior):

1. **B toma la orden solo de lo que el plantista eligió en `/carga`** («Próxima carga»). El sombra igual mide las dos
   opciones (la elegida y la primera de la cola).
2. **B exige el despacho (remito) antes de escribir.** Lo programado sin remito frena (`remito`, proceso).
3. **Leer las 20 recetas es obligatorio.** Se hace en otra rama aparte (puente v4 «lee todo»). En el sombra, el control
   de contenido de receta (`receta_huella`) queda «no evaluable» mientras el puente no suba recetas, y empieza a
   evaluarse solo cuando haya lecturas: el código no depende de que existan.
4. **Observación = solo el número del remito**, sin R/X.
5. **Cliente = nombre del cliente cortado a 20 caracteres.**
6. **Criterio de pase tal como está en 4.5.**
7. **Cargas en dos tandas: B no escribe la segunda tanda sola** (el sombra las cuenta como «Partida»).
8. **El corrimiento del emparejador de la etapa A se arregla aparte** (no en esta rama).
9. **Tolva 1: en el sombra, solo aviso.**

Además: **armar el mapa fórmula → número de receta** (con sugerencia por historial y confirmación de una persona)
**entra en esta rama** (6.2).

## Ajustes de la revisión (23/12/2026)

Reglas que se agregan o cambian después de la primera revisión de la rama (mandan sobre lo anterior):

- **El GPS solo no verifica contra lo tipeado.** El GPS ve que el camión estaba en la planta, pero puede ser el que
  esperaba en el playón. Si el camión o el remito tipeados en Indumix (sin los corridos) contradicen la verdad y la
  única evidencia es el GPS, la verdad queda **sin verificar** y el campo que contradice queda **«a explicar»** (no
  «?»). Con otra evidencia (el otro texto tipeado bien, una persona, la auditoría), vale lo de 4.4.
- **«Una persona unió»** cuenta solo con la última unión `modo = "unir"` a ESE despacho (`detalle.a` = el despacho
  unido), hecha por una persona después del arranque. «Desunir», «programado» y las uniones del puente no cuentan.
- **«Sin orden» solo si el despacho se creó después de arrancar.** Si el remito no estaba en la foto y el despacho
  existía antes del arranque (o no se sabe cuándo se creó), es **«a explicar»** (cuenta como del sistema hasta que
  alguien lo explique, en el campo Remito). Si la foto se recortó, la carga queda **«sin datos»**.
- **La foto guarda órdenes compactas** (los controles como código: «f», «a» o «n», con texto solo si lleva números o
  nombres; el id del despacho no se repite; lo que es igual para toda la foto, como «el puente no lee las recetas» o
  «sin mapa de la Tolva 1», no se guarda en cada orden). Tope: **32 KB** (entran las 40 órdenes de la cola).
- **La foto se saca antes de grabar el evento del puente**, con corte de **2 s**. Si el arranque fue hace más de 60 s
  (cola sin internet), no se calcula: se guarda solo la marca «tardía».
- **Segunda tanda**: también es «Partida» la carga unida con «completar» (`completa_carga_id`). Los m³ que se suman son
  los de la selección de Indumix, no los cargados.
- **Cliente**: nunca frena ni es «✕ sistema» solo. Si se acorta, se avisa; si cambió en el despacho después del
  arranque, es «proceso».

## Receta por contenido igual (23/12)

Caso: en Canning hay fórmulas distintas en el sistema con la misma receta (p. ej. una «Pavimento» idéntica kilo por
kilo a otra que ya tiene la receta 1). El mapa (`puesto_recetas`) no admite la misma fórmula en dos números ni dos
fórmulas en un número, y la planta la carga con la receta 1: sin esto, `receta_mapa` frenaba siempre.

- Si la fórmula **no está en el mapa**, se busca entre las recetas **fijas** del mapa (las `rotativa` no, porque cambian)
  una que sea igual. Igual = las tres cosas:
  1. la fórmula y la fórmula asignada a ese número tienen la **misma composición, kilo por kilo** (mismos materiales y
     cantidades por m³, sin tolerancia; quedan afuera el aditivo de obra y la fibra, que no pasan por Indumix);
  2. la **receta leída** de Indumix con ese número coincide con la fórmula, con la comparación y las tolerancias del
     control de receta (`compararReceta`, agua incluida y sin salidas que pesen sin material);
  3. y coincide igual con la fórmula asignada.
- **Exactamente una** → se usa ese número y queda la constancia en la orden de la foto (`igual`: el código de la
  fórmula del mapa). En el detalle: «Receta 1 · igual a …» y el control «Número de receta» en ok con ese texto.
- **Ninguna** → freno `receta_mapa` como antes («Fórmula sin receta en la planta»). **Más de una** → freno «Más de una
  receta igual (1, 5): asignala a mano».
- Sin la receta leída de ese número (o vacía), o sin la fórmula asignada, no hay coincidencia (ante la duda, freno).
  Con el puente sin leer recetas, no cambia nada.
- Función pura `recetaPorContenido` (y `mismaComposicion`) en `lib/carga/receta.ts`, para reusar en la etapa B. La foto
  lee el `tipo` del mapa y, solo si alguna fórmula de la cola no está en el mapa y hay recetas leídas, también las
  fórmulas de las recetas fijas. Sin cambio de esquema. La etapa A (`controlDeFormula`) no cambia.
- Pruebas 17a–17f en `lib/__tests__/carga-sombra.test.mjs`.
