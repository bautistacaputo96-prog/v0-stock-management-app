# Agregar el bombeo a una NP que ya salió sin él (15/12/2026)

Rama `feat/np-agregar-bombeo` (sale de `origin/main`). Spec del arquitecto. Repo PÚBLICO: sin clientes, CUIT ni montos
reales en código, fixtures ni pruebas. **No se implementa hasta tener la captura de la sección 3** (el formulario de
Zomatik para agregar un renglón a una NP grabada no está relevado).

Leer antes: `2026-11-18-editar-np-al-cambiar-pedido.md` (la edición), `2026-12-02-bombeo-en-np.md` (6.5 y 6.7),
`2026-12-09-np-sp-bombeo.md` (D5, D7, D11), `2026-12-11-pedido-precio-items.md` (D2, D3, D4).

Pedido del dueño (15/12): cuando a un pedido que ya tiene su NP en Zomatik **sin bomba** se le agrega la bomba (o cambia
la bomba o los m³ bombeados), el sistema edita **esa misma NP** y le agrega los renglones de bombeo con el precio puesto en
el pedido. No una NP adicional.

Caso que lo motiva: pedido cargado sin bomba → NP2 solo con el hormigón; días después se le agrega bomba de arrastre de
Rebucret con la llave del bombeo apagada; la NP quedó sin bombeo y el pedido ya despachó. Otro caso se resolvió
cancelando y recargando el pedido (lo que se quiere evitar).

---

## 0. Qué hay hoy (relevado en el código)

| Pieza | Hoy | Dónde |
|---|---|---|
| Edición de la NP por cambio del pedido | Una fila `zomatik_np_ajustes` (`origen = 'pedido'`, una sola abierta por NP), el robot pone la cantidad con `ajustarCantidadNp` en un solo Grabar. Llave `editar_activo` | `edicion-servidor.ts`, `np-servidor.ts › aplicarEdiciones` |
| Edición solo por fibra o bombeo | `edicionesPorFibra` arma la edición si la NP **ya tiene** fibra o bombeo del sistema y cambió. Sin bombeo nuestro: `continue` | `np-servidor.ts:744` |
| Renglones de bombeo en el ajuste/edición | `bombeoParaAjuste`: con bombeo nuestro, objetivo; sin bombeo nuestro, objetivo `null` (no se toca). `bombeoCambia` ignora los renglones que la NP no tiene («no se puede agregar») | `np-servidor.ts:2010`, `:2041` |
| Robot | `ajustarCantidadNp` solo cambia cantidades de renglones que **ya están**. Si falta uno con objetivo > 0: aviso «no tiene el renglón…» y el hormigón sigue (D8) | `np-robot.ts:1150`, `decidirExtra` |
| Agregar un renglón | Solo en el alta: `manage_pedidos.php?…&fparam=<renglones>&farticulo=<código sistema>&flista=…` y después cantidad y costo en todos | `np-robot.ts › nueva` (pasos `fibra`, `bombeo_m3`, `bomba_*`) |
| Lista cerrada del ajuste/edición | `rutaEscrituraAjuste`: atada a la NP; **prohíbe `farticulo`** (y `fborrar`, `faccion`, `fitems`, `fautorizar`, `borrar`) | `web.ts:269` |
| Precio de los renglones | `zomatik_np_precio.precio_bombeo_m3 / precio_bomba / precio_bomba_tipo`. Se bloquean **todos** si cualquier NP nueva del pedido salió (D3), en la base (`zomatik_np_precio_items_guardar`) y en pantalla (`itemsBloqueados`) | migración `202612111200`, `np.ts:607` |
| Pantalla | NP salida: `LineaPreciosEnNp` en gris «ya están en la NP». NP sin bombeo: `BombeoNpAviso` «agregalo a mano en Zomatik…» | `np-bloque.tsx:817-833`, `bombeo-np-aviso.tsx` |
| Lo que queda en la base | `zomatik_np.bombeo_m3`, `bomba_unidades`, `bomba_pluma_unidades` (null = no lo puso el sistema). Con eso el ajuste y la edición lo reconocen como «nuestro» | `guardarBombeoNp` |
| Remitir bombeo | Lee lo pendiente en Zomatik (PEND ENT DET): ve cualquier renglón de bombeo de la NP, lo haya puesto quien sea | `remito-servicios-servidor.ts` |

**Conclusión:** no hace falta nada paralelo. Es la misma edición de la NP (misma fila, mismo turno, mismo Grabar) con
una capacidad nueva en el robot: **agregar** un renglón de bombeo que falta. Lo nuevo es chico pero toca la lista cerrada
de Zomatik, por eso va con captura previa.

## 1. Objetivo

Que una NP propia del pedido, ya en Zomatik y sin el bombeo, reciba los renglones de bombeo (m³ BOMBEADOS + BOMBA DE
ARRASTRE o BOMBA PLUMA) con el precio puesto en el pedido, en la próxima edición de esa NP.

## 2. Alcance

1. Disparo en `sincronizarPedido` (al guardar el pedido y en la pasada) cuando la NP es «agregable» (sección 4).
2. Robot: `ajustarCantidadNp` aprende a agregar un renglón de bombeo que falta, en el mismo Grabar que el hormigón.
3. Lista cerrada: `farticulo` permitido en la edición **solo** con el código de sistema de un artículo de bombeo de la
   planta y atado a la NP.
4. Precios de bombeo del pedido: se habilitan mientras ninguna NP del pedido tenga bombeo del sistema (cambia la regla D3
   **solo para bombeo**). Migración que reemplaza una función, sin cambios de tablas.
5. Pantalla: precios del bombeo editables en ese caso; avisos y chip.

## 3. Fuera de alcance

- NP adicional para el bombeo; cambios en la NP nueva; cambios en «Remitir bombeo», Z1, OF, control cruzado.
- NP traída, de proyecto, sin programar, con saldo de otro pedido, compartida, con factura o con varias NP propias en el
  pedido: no se tocan (sección 4, D2).
- El ajuste al finalizar **no agrega** renglones (D7).
- Borrar renglones (nunca). Cambiar el tipo de bomba se resuelve agregando el nuevo y dejando el viejo en 0 (D5 de
  2026-12-09, sin cambios).
- Precio del bombeo desde la lista: solo el puesto a mano en el pedido (D4).
- Pedido ya terminado y ajustado: no se agrega (aviso; a mano + «Remitir bombeo»).

## 3bis. Captura previa (antes de implementar) — la hace una persona, el robot no

Los fixtures **no alcanzan**: tienen el alta (`zomatik-np/detalle-articulo.html`, agregar artículo en una NP nueva) y el
detalle de una NP grabada (`detalle-np-abierta.html`), pero no qué manda el navegador al **agregar un artículo a una NP
ya grabada** ni si eso queda escrito antes de Grabar. Hace falta:

| # | Qué | Cómo | Para qué |
|---|---|---|---|
| C1 | HAR de agregar el bombeo a mano a una NP grabada | En Zomatik, con DevTools → Red («Preservar registro»), abrir la NP (ideal: la del caso real, si no tiene factura), agregar m³ BOMBEADOS y la bomba con cantidad y precio, Grabar. Exportar el HAR | La URL exacta del «agregar artículo» en una NP grabada (¿`pedidos=N`? ¿`pedidos_unico` de la página? ¿`fparam` con los renglones grabados?), el detalle que devuelve y el cuerpo del Grabar |
| C2 | ¿El agregar escribe antes de Grabar? | En una NP de prueba (OBRA PROPIA REBUCRET): agregar un artículo **sin Grabar**, cerrar, volver a abrir la NP | Si el renglón quedó: el «agregar» escribe directo en la NP (cambia el diseño del corte, ver 6.3). Si quedó, sacarlo a mano |
| C3 | ¿Vuelve a «por autorizar»? | Mirar el listado después de C1 | Lo cubre el paso 5 de la edición, pero conviene saberlo |
| C4 | Total del listado | Antes y después de C1 | Que el control de proporción con subtotales cierre (mismo IVA del hormigón y del bombeo) |

El HAR trae cookies y datos del cliente: **no se sube tal cual**. El obrero arma los fixtures nuevos
(`lib/__fixtures__/zomatik-ajuste/detalle-np-agregar-*.html`) con la forma real y datos de relleno, y anota REAL/SUPUESTO
en el README como los demás.

Si C2 da «escribe directo»: el diseño sigue sirviendo (la relectura de 6.3 cae en «revisar» sin grabar), pero el obrero
lo avisa antes de seguir.

## 4. Cuándo se dispara («NP agregable»)

Lógica pura nueva `bombeoAgregable` (en `lib/bombeo.ts`, sin imports) con lo leído por el servidor. Se agrega si **todo**:

| Condición | Si no |
|---|---|
| Llaves de la planta: NP + `editar_activo` + `bombeo_activo` (y `bomba_pluma_articulo` si es pluma) | Como hoy: aviso `MSJ_NP_SIN_BOMBEO` |
| El pedido lleva bombeo (`llevaBombeo`: bomba + «Rebucret la contrata» + tipo), no cancelado ni completo | Nada |
| La NP es **propia del pedido** (`scheduled_dispatch_id` = el pedido), `tipo = 'nueva'`, marca del sistema, `editableDe(...)` (estado ok, sucursal 18, sin factura conocida, sin decisión de saldo, sin otro pedido activo) | Aviso de hoy. Traída, proyecto, sin programar, saldo ajeno: no se tocan (D2) |
| Es la **única** NP vigente del pedido (ningún otro uso activo) | Aviso de hoy (D3) |
| Ningún renglón de bombeo del sistema en la NP (`bombeo_m3`, `bomba_unidades`, `bomba_pluma_unidades` todos null) para el artículo que se agrega | Si ya tiene bombeo nuestro: la edición de siempre (cambia cantidades) |
| `zomatik_np.bombeo_aviso_at` null | Ya hubo un intento que no salió y se avisó: no se reintenta solo (corta el bucle, D6) |
| Precio a mano en el pedido para **cada** renglón que se agrega (`precio_bombeo_m3`; `precio_bomba` con `precio_bomba_tipo` = el tipo del pedido) | No hay edición. El pedido muestra «falta el precio» (sección 8) |
| Código de sistema de cada artículo en la copia (`zomatik_articulos.codigo_sistema`) | No hay edición. Aviso «Falta {código} en la copia de artículos: tocá «Actualizar desde Zomatik» en Vínculos.» |

Cantidades: las de hoy, `objetivoBombeo({ pedido, m3Objetivo: m³ objetivo de la NP, otras: [] })` → m³ bombeados =
mín(m³ de la NP, bombeados del pedido), bombas = las del pedido. Un renglón con 0 no se agrega.

**Remitos:** no frenan. Zomatik deja Grabar una NP con remito y sin factura (relevado 06/11, NP con solo RM). El bombeo
agregado queda pendiente y lo remite «Remitir bombeo». **Factura:** sí frena (sin botón Grabar): no se toca, aviso.

## 5. Decisiones

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| D1 | **Es la edición de la NP de siempre** con una capacidad más: mismo `zomatik_np_ajustes` (`origen 'pedido'`), mismo robot, mismo turno, mismo Grabar `grabar_pedidos.php?codigo=N`. `edicionesPorFibra` suma el caso «agregar bombeo» | Una sola edición abierta por NP: si a la vez cambian los m³ y se agrega la bomba, van juntos; si hay una fija, espera. Mejorar lo que existe | Robot o fila aparte «agregar» (dos caminos que escriben la misma NP, carreras) |
| D2 | Solo **NP propia, nueva, del sistema** | Traída/saldo ajeno: el bombeo es de otra venta o lo cargó el vendedor. Proyecto: lleva los renglones del proyecto con su saldo. Sin programar: su bombeo es de toda la venta (D7 de 2026-12-09) | Agregarlo a cualquier NP del pedido |
| D3 | Solo si es la **única NP vigente** del pedido | Con dos NP sin bombeo, cada una calcularía la bomba entera (las «otras» cuentan solo el bombeo ya guardado): doble cobro si una falla | Agregarlo a la última editable (P3 abajo si el dueño lo necesita) |
| D4 | **Precio: solo el puesto a mano en el pedido.** Sin precio, no hay edición | Lo pidió el dueño; los artículos de bombeo no tienen precio de lista; evita leer la lista de una NP vieja | Lista de la NP como respaldo (se suma si algún día tienen precio de lista) |
| D5 | **D3 de 2026-12-11 pasa a ser por renglón**: la fibra sigue bloqueada si salió una NP nueva; `bombeo_m3` y `bomba` (del tipo del pedido) se pueden cambiar **mientras ninguna NP nueva del pedido tenga ese renglón del sistema** y no haya una edición del pedido en `generando` | Es la única forma de poner el precio que pide el agregado (también al cambiar de arrastre a pluma). Cuando el robot agrega, `guardarBombeoNp` llena la columna y vuelve a bloquear solo | Abrir todos los precios (el de una NP que ya tiene el bombeo no cambiaría en Zomatik: engaña). Ruta de precio aparte (dos lugares que escriben la misma fila) |
| D6 | **Corte del bucle**: todo intento de agregar que no sale (factura, Zomatik dijo que no, el renglón ya estaba cargado a mano, formato, cantidad distinta) pasa por `avisarBombeoNp`, que marca `bombeo_aviso_at`; con eso la NP deja de ser agregable | Si no, la pasada de cada 10 min arma una edición nueva cada vez | Columna nueva «agregar_intentado» (migración de tabla) |
| D7 | **El ajuste al finalizar no agrega.** Si al finalizar hay una edición de agregar pendiente, se anula como hoy y va `avisarBombeoNp` «El pedido terminó antes de agregar el bombeo a la NP: cargalo a mano en Zomatik y remitilo con «Remitir bombeo».» | El ajuste es el camino que habilita el remito: no se le suma una escritura nueva. El caso real (bomba agregada días antes) lo cubre la edición en ~12 min | Que el ajuste también agregue (P2 abajo) |
| D8 | **Renglón ya en la NP sin ser del sistema** (lo cargó una persona): sin corte previo, no se agrega ni se toca, aviso. Con corte previo en Grabar (`cortado`), el que está se toma como propio y se lleva al objetivo | Sin corte, es del vendedor (D5 de 2026-12-09). Con corte, es el nuestro que llegó | Adoptar siempre (pisaría lo del vendedor) |
| D9 | **Lista cerrada mínima**: `farticulo` solo en `manage_pedidos.php` con `pedidos=N` (la NP de la edición), una vez, con un valor de la lista `agregar` que arma el servidor (códigos de sistema de los artículos de bombeo de la planta). Sigue prohibido `fborrar`, `faccion`, `fitems`, `fautorizar`, `borrar`, `codigo`. El ajuste al finalizar abre el navegador **sin** esa lista (no puede agregar aunque quiera) | Lo nuevo que escribe en Zomatik queda acotado a 3 artículos y a una NP. Es el mismo «agregar artículo» por GET que ya usa el alta (no es un link de acción `set_`/`borrar_`/`generar_`/`remitir_`/`_autorizar`) | Abrir `farticulo` sin lista |
| D10 | **Sin llave nueva.** La llave natural es el precio a mano (sin él no se agrega nada) + `editar_activo` y `bombeo_activo` | Sin migración de tabla. Al publicar no se agrega nada solo salvo pedidos con precio de bombeo ya puesto (ver 11) | Llave `agregar_activo` (columna nueva) |
| D11 | **Sin migración de tablas.** Después de agregar, `zomatik_np.bombeo_m3` / `bomba_unidades` / `bomba_pluma_unidades` = lo que quedó en Zomatik, **solo de los renglones que el sistema puso o agregó** | Con eso el ajuste, la edición, `npSinBombeo` y el bloqueo de D5 lo reconocen como nuestro. «Remitir bombeo» lee Zomatik: no necesita nada | — |

## 6. Robot (`lib/zomatik/np-robot.ts`, `web.ts`, `cliente.ts`)

### 6.1 Datos

`ServicioAjuste` suma `agregar?: { codigoSistema: number; precio: number } | null`. Solo viene en la edición, en un
renglón con `cantNp === null` y `objetivo > 0`, cuando la NP es agregable.

### 6.2 `ajustarCantidadNp`

Después de `leer_np`, `leer_factura` y la fila del listado (sin cambios), y antes de `editar_detalle`:

1. Para cada renglón con `agregar` que la NP **no** tiene (`!hayRenglon`):
   - Paso `agregar_<clave>` (`agregar_bombeo_m3`, `agregar_bomba_arrastre`, `agregar_bomba_pluma`), guardado antes de
     mandar (como todo paso).
   - `manage(nav, c, [...base, ["fparam", fparamDe(rs)], ["farticulo", codigoSistema], ["flista", c.idlista]], proyecto)`
     con los datos de la NP abierta (`pedidos=N` y su `pedidos_unico`), como el alta. La forma exacta sale de C1.
   - El detalle tiene que traer los renglones de antes + **uno** de ese artículo (`renglonesDeServicio`). Se pone su
     cantidad (`conCantidad`) y su costo (`conCosto` con el precio a mano), y se vuelven a poner cantidad y costo en todos
     (como el alta).
2. Si el renglón **ya está** y no hubo corte: no se agrega ni se toca; `serviciosAviso` «La {NP} ya tiene {artículo}
   cargado a mano: el sistema no lo agregó ni lo tocó.» (D8). Con `cortado`: se lleva al objetivo como hoy.
3. Si algo del paso 1 no es lo esperado: **no se graba ese detalle**. Se vuelve a leer la NP (`leerNpParaAjuste`, página
   nueva). Si la relectura trae renglones de más → «revisar» sin grabar (C2: el agregar escribió directo). Si no, se
   sigue **solo con el hormigón** (y lo demás que ya tenía) y `serviciosAviso` «No se pudo agregar {artículo} a la {NP}:
   cargalo a mano en Zomatik.». Nunca frena el hormigón (D8 de 2026-12-02).
4. El resto igual: un Grabar con todos los renglones, `verificar_np` con `leerNpParaAjuste` (que ahora ve el renglón
   agregado por su código), control de total por **subtotales** (`varios` = hay más de un renglón antes **o después**).
5. Verificación extra del agregado: cantidad = la mandada y costo = el mandado (±0,005). Si no: `serviciosAviso`
   «Zomatik dejó {artículo} de la {NP} con otra cantidad o precio: revisala.» (sin montos; los montos van a Actividad).
6. Resultado: `servicios` como hoy + `agregados: ClaveServicio[]` (los que quedaron agregados).

Corte después de Grabar: el reintento relee (`cortado`). Si el renglón ya está con la cantidad → `yaEstaba`, sin grabar.
Si no está → se vuelve a agregar (nunca dos: se busca antes de agregar).

### 6.3 Lista cerrada (`web.ts › rutaEscrituraAjuste`)

- Firma: `rutaEscrituraAjuste(path, metodo, codigoNp, agregar?: readonly number[])`.
- `AJUSTE_PROHIBIDO` sin `farticulo`; `farticulo` aparte: permitido solo si `agregar` tiene valores, la ruta es
  `manage_pedidos.php`, `pedidos` = `codigoNp` una vez, `pedidos_unico` numérico, sin `codigo`, **un solo** `farticulo` y
  su valor está en `agregar`. Todo lo demás, como hoy.
- `cliente.ts › navegadorAjuste(llave, codigoNp, o?: { agregar?: number[] })` → pasa la lista a `pedir` (`init.agregarArticulos`).
- Quién arma la lista: una sola función en `np-servidor.ts`, `articulosParaAgregar(sb, planta)` = los `codigo_sistema` de
  `bombeoDe(planta)` (m³, arrastre y pluma si está). La usa solo `edicion-servidor.ts`. El ajuste no la pasa.

## 7. Servidor

### 7.1 `np-servidor.ts`

- `bombeoParaAjuste(sb, np, o)` suma `o.agregar?: boolean`. Con `agregar` y la NP agregable (sección 4): objetivo con
  `objetivoBombeo` y, en cada renglón con `cantNp === null` y `q > 0`, `agregar: { codigoSistema, precio }` (precio de
  `preciosItemsDeNp` + `conPreciosManuales`). Sin `agregar` (el ajuste): exactamente como hoy.
- `bombeoAgrega(s)` (nueva, exportada): algún renglón con `agregar` y `objetivo > 0`.
- `edicionesPorFibra`: si no tiene fibra ni bombeo nuestro, en vez de `continue` mira `bombeoAgregable`; si da, arma la
  edición (`porFibra: true`, como hoy). Nunca corta.
- `guardarBombeoNp`: se llama con **solo** las claves con `objetivo !== null` (las que el sistema puso o agregó); las
  demás no se mandan (un renglón del vendedor no pasa a «nuestro»). Hoy `bombeoDeServicios` manda las tres: filtrar.
- `estadoPedidos`: por NP, `bombeo_agregar: "listo" | "falta_precio" | "falta_articulo" | "en_curso" | null` (null = no
  agregable). Sin montos.
- `articulosParaAgregar(sb, planta)` (6.3).

### 7.2 `edicion-servidor.ts`

- Paso 2 «decidir»: `bombeoParaAjuste(..., { agregar: true })`. `nada` = además `!bombeoAgrega(bombeo)`.
- `c.dep.navegador(llave, codigo, { agregar: await articulosParaAgregar(sb, planta) })` solo si `bombeoAgrega(bombeo)`.
- `ok`: `guardarBombeoNp` (7.1). Releer el precio del pedido; si cambió desde que se tomó la edición, Actividad «El
  precio del bombeo cambió mientras se agregaba: revisalo en Zomatik.» (defensa de la carrera; D5 ya bloquea en la base).
- `con_factura` o rechazo con solo agregar (los m³ no cambian): mensaje «La NP tiene factura: el bombeo no se pudo
  agregar. Cargalo a mano en Zomatik.» / «Zomatik no dejó agregar el bombeo: {texto}.» en lugar de «se ajusta al
  terminar»; **sin** NP adicional; `avisarBombeoNp` (D6).
- `serviciosAviso` → `avisarBombeoNp` (ya existe).
- Actividad ok: «Bombeo agregado a la NP {número}: 15 m³ bombeados ($ X/m³) + 1 bomba de arrastre ($ Y), puesto a mano».

### 7.3 `ajuste-servidor.ts`

- `bombeoParaAjuste` sin `agregar` (como hoy). Navegador sin lista.
- `prepararAjustes`, al anular una edición no fija del pedido: si la NP es agregable y sin bombeo nuestro,
  `avisarBombeoNp` con el texto de D7. Nada más.

### 7.4 Precios (`precio-servidor.ts`, `np.ts`, migración)

- `np.ts`: `itemsBloqueados(nps)` → `{ bombeo_m3, bomba, fibra_kg }` con la regla D5 (`nps` trae `bombeo_m3`,
  `bomba_unidades`, `bomba_pluma_unidades`; `bomba` según el tipo del pedido). `bloqueado` (todo) queda = los tres.
- `npsDelPedido`: suma esas columnas (con vuelta sin `bomba_pluma_unidades` en 42703).
- `precioParaPedido`: `items.bloqueados` por renglón (y `bloqueado` como hoy).
- `guardarPreciosItems`: la RPC devuelve `bloqueadas: string[]`; Actividad «No se cambió el precio de {renglón}: ya está
  en la NP».
- Pedido de precio en «sincronizar» (`precioAlSincronizar`): sin cambios de lógica; ya llama a la RPC.

## 8. Pantalla y textos

`np-bloque.tsx` (bloque de la NP en Programación), con la NP `bombeo_agregar` no null:

| Estado | Con «Precio en la NP» | Sin permiso |
|---|---|---|
| `falta_precio` | `BloquePreciosNp` **solo con las filas de bombeo** (m³ bombeados, bomba del tipo del pedido), título «Bombeo para agregar a la NP {número} (sin IVA)», input vacío en ámbar «Poné el precio: no está en la lista.» | «La NP no tiene el bombeo. Se agrega solo cuando alguien con permiso de precios ponga el precio.» |
| `listo` (precio puesto, esperando) / `en_curso` | Las filas con el precio puesto; abajo «Se agrega a la NP en unos minutos.» | Chip «NP: agregando bombeo» |
| `falta_articulo` | «Falta {código} en la copia de artículos: tocá «Actualizar desde Zomatik» en Vínculos.» | Igual |
| null (no agregable) | Como hoy (`MSJ_NP_SIN_BOMBEO`) | Como hoy |

- `LineaPreciosEnNp` sigue para lo bloqueado (hormigón, fibra y bombeo ya en la NP).
- Toast al guardar con precio y agregable: «NP: se agrega el bombeo» / «En unos minutos queda en Zomatik.»
- `chipNp` (`np-cliente.ts`): con una edición abierta y `bombeo_agregar = en_curso`: «NP: agregando bombeo» (ámbar).
- `BombeoNpAviso` (`bombeo-np-aviso.tsx`): recibe `bombeo_agregar` y elige el texto.
- Inputs de ancho fijo (`w-28`), como el bloque de precios de hoy.

Permisos: agregar la bomba al pedido = quien puede editar el pedido (sin cambios). Precio = `precios_np.editar`
(`puedeVerPrecioNp`, sin cambios). `GET /api/zomatik/np` y `zomatik_np.mensaje` siguen **sin montos**.

## 9. Base de datos

**Sin cambios de tablas.** Una migración que solo reemplaza una función:
`supabase/migrations/202612151200_np_precio_items_bombeo.sql` (**SIN APLICAR**). Va después de
`202612111200_np_precio_items_pedido.sql` (confirmar que esté aplicada: `SELECT 1 FROM pg_proc WHERE proname =
'zomatik_np_precio_items_guardar'`).

- `CREATE OR REPLACE FUNCTION zomatik_np_precio_items_guardar(uuid, jsonb, text)` con la misma firma y permisos
  (`REVOKE … anon, authenticated`; `GRANT EXECUTE … service_role`), regla por clave (D5):
  - `fibra_kg`: bloqueada si alguna NP nueva del pedido salió (como hoy).
  - `bombeo_m3`: bloqueada si salió alguna NP nueva **y** (alguna NP del pedido tiene `bombeo_m3` no nulo **o** hay una
    fila de `zomatik_np_ajustes` del pedido en `generando`).
  - `bomba`: igual con `bomba_unidades` (arrastre) o `bomba_pluma_unidades` (pluma), según `p_items->>'bomba_tipo'`.
  - Las claves bloqueadas no se cambian; las demás sí. Devuelve `{ ok, bloqueado (alguna pedida se bloqueó),
    bloqueadas: [...], cambio, antes }`.
  - Mismo orden de candados que hoy (NP del pedido → fila de precio). La lectura de `zomatik_np_ajustes` es sin candado.
  - Sin `bomba_pluma_unidades` (si faltara): tratarla como null (la función se escribe con la columna; confirmar que
    `202612091200` esté aplicada antes de correrla).
- **Datos ya cargados:** no se cambia ninguna fila. Lo único que cambia es qué precios de bombeo se pueden guardar desde
  ahora en pedidos cuya NP salió sin bombeo.
- Sin la migración: el código sigue andando; el precio de bombeo de una NP que ya salió queda bloqueado, entonces no hay
  agregado (sin precio no se dispara, D4). Nada se rompe.
- Plantas por `plant_id` uuid (Rebucret): no hay textos de planta.
- Deshacer: volver a correr la función de `202612111200`.

## 10. Pruebas (datos inventados)

`zomatik-bombeo.test.mjs` (puras):
1. `bombeoAgregable`: cada fila de la tabla de la sección 4, una por una (llaves, traída, proyecto, sin programar, saldo
   ajeno, dos NP, bombeo nuestro, `bombeo_aviso_at`, sin precio, sin código de sistema, pedido completo) → no; todo ok → sí
   con m³ 15 y 1 bomba.
2. `itemsBloqueados` por clave: NP salida sin bombeo → bombeo y bomba libres, fibra bloqueada; con `bombeo_m3` → m³
   bloqueado; arrastre del sistema y pedido pluma → bomba libre.

`zomatik-np.test.mjs` (lista cerrada):
3. Con `agregar = [A]`: `farticulo=A` con `pedidos=N` pasa; `farticulo=B` no; dos `farticulo` no; con `fborrar` no;
   `pedidos` de otra NP no; con `codigo=` no. Sin `agregar`: `farticulo` no (como hoy).

`zomatik-edicion.test.mjs` (navegador y base simulados, fixtures de C1):
4. NP de 15 m³ sin bombeo, pedido con arrastre 1 y precios puestos → un Grabar con 3 renglones (hormigón 15, m³ bombeados
   15, arrastre 1) con los costos mandados; `bombeo_m3 = 15`, `bomba_unidades = 1`; Actividad «Bombeo agregado…».
5. Lo mismo con un cambio de m³ 15 → 16 a la vez → un solo Grabar (hormigón 16, bombeados 16).
6. Pluma: m³ bombeados + pluma; arrastre del sistema en la NP pasa a 0 y se agrega la pluma.
7. NP con un renglón de arrastre cargado a mano (sin corte) → no se agrega ni se toca, aviso una vez, `bombeo_aviso_at`
   marcado; la próxima sincronización no arma edición.
8. El detalle del agregar trae otra cosa → relectura limpia → Grabar solo del hormigón + aviso. Relectura con renglones
   de más → «revisar» sin grabar.
9. Corte en `grabar_np` con el renglón ya agregado → `yaEstaba`, sin grabar de nuevo. Corte sin el renglón → se agrega una vez.
10. Factura → `nada`, sin NP adicional, aviso «La NP tiene factura: el bombeo no se pudo agregar…». Rechazo del Grabar →
    igual con el texto de Zomatik.
11. Costo grabado distinto del mandado → ok con aviso (sin montos en `mensaje`).
12. Sin precio → `sincronizarPedido` no crea edición; `estadoPedidos` da `falta_precio`.

`zomatik-ajuste.test.mjs`:
13. Ajuste al finalizar de una NP sin bombeo con pedido con bomba → no agrega, el navegador no recibe lista, aviso de D7
    si había una edición de agregar pendiente. NP con bombeo agregado antes → ajusta el bombeo como hoy.

`zomatik-np-servidor.test.mjs`:
14. `guardarPreciosItems` con la NP salida sin bombeo → guarda bombeo y bomba, rechaza fibra (`bloqueadas: ['fibra_kg']`).
15. `guardarBombeoNp` después de agregar con un renglón del vendedor de otro artículo → ese no se guarda.

Pasan sin cambios: `test:zomatik-np`, `test:zomatik-bombeo`, `test:zomatik-edicion`, `test:zomatik-ajuste`,
`test:zomatik-z1`, `test:zomatik-np-traer`, `test:programacion`, `test:seguridad`. Si una prueba existente de D3 espera
«todo bloqueado» con una NP salida sin bombeo, se cambia **solo** esa expectativa y se anota en el commit. `tsc` sin
errores nuevos en lo tocado; borrar `.next` y `next build --webpack`.

## 11. Criterios de aceptación (preview, migración aplicada, Canning con `editar_activo` y `bombeo_activo`)

Pedido de prueba de OBRA PROPIA REBUCRET, 1 m³, sin bomba, con su NP generada (como la prueba del 16/11; después se vacía
a mano).

1. Edito el pedido: bomba, «Rebucret la contrata», arrastre 1. Sin permiso de precios: aviso «…cuando alguien con
   permiso de precios ponga el precio». No se crea ninguna edición.
2. Con permiso: aparece «Bombeo para agregar a la NP …» con m³ bombeados y bomba de arrastre vacíos. Pongo los dos y
   guardo: toast «NP: se agrega el bombeo»; chip «NP: agregando bombeo».
3. En ≤ ~12 min: en Zomatik la **misma** NP tiene hormigón 1, m³ BOMBEADOS 1 y BOMBA DE ARRASTRE 1 con esos precios;
   ninguna NP nueva. En la base: `bombeo_m3 = 1`, `bomba_unidades = 1`. Actividad con «Bombeo agregado…».
4. Vuelvo a abrir el pedido: los precios del bombeo en gris («ya están en la NP»).
5. Cambio m³ bombeados o bombas: la edición de siempre cambia esas cantidades (no agrega otro renglón).
6. Cambio a pluma con precio de pluma: arrastre queda en 0 y se agrega BOMBA PLUMA.
7. «Remitir bombeo» del pedido muestra los renglones agregados como pendientes.
8. Finalizar con el ajuste prendido: el bombeo agregado se ajusta como el de una NP nueva.
9. NP traída, de proyecto, con saldo, con factura o pedido con dos NP: exactamente lo de hoy (aviso), sin edición.
10. Ninguna ruta fuera de la lista cerrada sale a Zomatik (`farticulo` solo con los 3 artículos de bombeo y esa NP).
11. Ningún texto, fixture ni prueba con clientes, CUIT ni montos reales.

Antes de publicar, Bautista corre (solo lectura) qué pedidos se dispararían solos al publicar (activos, con bomba de
Rebucret, NP propia ok sin bombeo y con precio de bombeo puesto). Se espera ninguno o los que se quieren arreglar.

## 12. Archivos

| Archivo | Cambio |
|---|---|
| `supabase/migrations/202612151200_np_precio_items_bombeo.sql` (nuevo, SIN APLICAR) | Sección 9 |
| `lib/bombeo.ts` | `bombeoAgregable`, textos nuevos |
| `lib/zomatik/web.ts` | `rutaEscrituraAjuste` con `agregar` (6.3) |
| `lib/zomatik/cliente.ts` | `navegadorAjuste(..., { agregar })` |
| `lib/zomatik/np-robot.ts` | `ServicioAjuste.agregar`, pasos `agregar_*`, verificación, `agregados` (6.2) |
| `lib/zomatik/np-servidor.ts` | 7.1 |
| `lib/zomatik/edicion-servidor.ts` | 7.2 (`DependenciasEdicion.navegador` con el tercer parámetro opcional) |
| `lib/zomatik/ajuste-servidor.ts` | 7.3 |
| `lib/zomatik/np.ts`, `lib/zomatik/precio-servidor.ts` | 7.4 |
| `lib/zomatik/np-cliente.ts` | Tipos `bombeo_agregar`, `items.bloqueados`; `chipNp` |
| `components/zomatik/np-bloque.tsx`, `components/zomatik/precios-np.tsx`, `components/despacho/bombeo-np-aviso.tsx` | Sección 8 (el bloque reusa `BloquePreciosNp` con filtro de filas; no copiarlo) |
| `components/dispatch-scheduling.tsx` | Toast; el envío de `precios_items` ya existe |
| `lib/__fixtures__/zomatik-ajuste/` | Fixtures de C1 (relleno) + README |
| `lib/__tests__/…` | Sección 10 |
| `docs/specs/2026-12-02-bombeo-en-np.md`, `docs/specs/2026-12-11-pedido-precio-items.md` | Nota arriba: 6.7 / D3 cambian por esta spec |
| `docs/migracion-loop/zomatik.md` | Sección corta: «Agregar el bombeo a una NP que salió sin él» |

No se tocan: `z1-*`, `remito-servicios-*`, `np-robot.ts › nueva / deProyecto`, la NP sin programar.

## 13. Riesgos

| Riesgo | Qué se hace |
|---|---|
| El «agregar» en una NP grabada escribe directo (antes de Grabar) | C2 antes de implementar; 6.2 punto 3 cae en «revisar» sin grabar |
| Abrir `farticulo` en la lista cerrada | Solo 3 códigos de sistema, una NP, sin `fborrar`; pruebas de la lista (10.3) |
| IVA distinto entre hormigón y bombeo rompe el control de total | C4; si pasa, el resultado es «revisar» con aviso (la NP quedó grabada, se mira) |
| Doble bomba con varias NP | D3: solo una NP vigente |
| Bucle de ediciones | D6 (`bombeo_aviso_at`) y D4 (sin precio no hay edición) |
| Precio cambia mientras el robot agrega | D5 bloquea con edición `generando`; relectura y aviso (7.2) |
| Al publicar se disparan pedidos viejos | La consulta de la sección 11 antes de publicar |
| El ajuste baja el bombeo por debajo de lo remitido por «Remitir bombeo» | Riesgo ya conocido (D11 de 2026-12-09), no cambia acá |

## 14. Caso real del 15/12 (mientras tanto)

Esta rama no llega a tiempo. El bombeo de ese pedido se carga **a mano** en Zomatik (si la NP2 no tiene factura): m³
BOMBEADOS = lo bombeado (12 si se bombeó todo lo despachado) y 1 BOMBA DE ARRASTRE, con el precio pactado; después
«Remitir bombeo». Con la llave del bombeo prendida, el ajuste al finalizar acepta esos renglones y no los toca (objetivo
null), así que no frena el hormigón. **Ese agregado a mano es la captura C1** si se hace con DevTools abierto.

## 15. Preguntas para el dueño

1. **(P1) Captura C1/C2.** ¿Quién agrega a mano el bombeo a la NP del caso real con el navegador grabando (DevTools →
   Red → HAR), y quién prueba en una NP de prueba agregar un artículo sin Grabar? Sin eso no se implementa.
2. **(P2) Pedido que termina antes de que se agregue el bombeo.** (A, recomendado) aviso y se carga a mano: el ajuste al
   finalizar no escribe nada nuevo. (B) El ajuste también agrega (más casos en el camino que habilita el remito).
3. **(P3) Pedido con más de una NP propia** (p. ej. original + adicional). (A, recomendado) no se agrega, aviso como hoy.
   (B) Se agrega a la última NP, con la bomba solo en una.

## Captura C1 (15/12/2026, una NP2 real editada a mano por el dueño en el navegador del panel; datos de relleno)

Lo que mandó el navegador al agregar renglones a una NP ya grabada (solo lectura de la red, sin HAR; CUIT, cliente y
códigos reales reemplazados):

1. Abrir: `GET modificar_pedidos.php?codigo=<codigoNp>`.
2. Cargar la grilla: `GET manage_pedidos.php?pedidos=<codigoNp>&fcomprobante=<15|16>&fcuit=<cuit>&pedidos_unico=<token de la página>&fdeposito=<dep>&fproyecto=0&fcliente=<idCliente>&facopio=&forigen=1&flista=<lista>&rnd=<n>`.
3. Buscar el artículo: `GET traerdatos.php?fbusca=<texto>&ftabla=articulos…` y `traerdatos.php?fcodigo=<idInternoArticulo>…`.
4. **Agregar un renglón**: el mismo `manage_pedidos.php` con `fparam=` = los renglones que ya están, cada uno
   `<idRenglon>,<precio>,<cantidad>,|||`, y `farticulo=<idInternoArticulo>` (el id interno, p. ej. 10000xxxxx; NO el
   código 10099004). Ej.: primero `fparam=<renglonHormigon>,176500.000,15.000,|||&farticulo=<idBombaArrastre>` y, para el
   segundo, `fparam=<renglonHormigon>,176500.000,15.000,|||<renglonBomba>,<precioBomba>,1,|||&farticulo=<idM3Bombeados>`.
   O sea: el agregado viaja por GET a `manage_pedidos` y devuelve la grilla con el renglón nuevo (con su `idRenglon`).
5. Después el usuario cambió cantidades/precios en la grilla (hormigón 15 → 12, m³ bombeados 12 a <precioM3Bombeado>) y tocó Grabar;
   el POST de Grabar no quedó en el buffer de la red (se perdió al navegar). Resultado en Zomatik: la NP quedó con los 3
   renglones y las cantidades nuevas.

Pendiente: C2 (¿el renglón agregado por `manage_pedidos` queda grabado aunque no se toque Grabar?) y el POST exacto de
Grabar (hay que repetir la captura mirando la red justo al grabar).

**C3 respondida (15/12):** al grabar la NP con los renglones agregados a mano, la NP **volvió a «por autorizar»**. Con la
NP sin autorizar, PEND ENT DET no la trae: el remito del hormigón y «Remitir bombeo» frenaron («Zomatik no trajo los
pendientes»). La pasada de NP la autorizó sola a los 5 min y después salió todo. → Después de agregar el bombeo, el robot
tiene que autorizar la NP en el mismo turno (como en el alta) antes de soltarla.

## Decisiones del dueño (15/12/2026)

- **P2 → A.** Si el pedido termina antes de que se agregue el bombeo: no lo agrega el ajuste al finalizar; se anula la
  edición pendiente y va el aviso para cargarlo a mano y usar «Remitir bombeo».
- **P3 → A.** Pedido con más de una NP propia: no se agrega; queda el aviso de hoy.
- **P1 / capturas.** El agregado de renglones quedó capturado (C1, arriba). El **Grabar** es el mismo POST que ya usa
  `ajustarCantidadNp` para cambiar cantidades de la NP (no hace falta capturarlo de nuevo): el agregado va por
  `manage_pedidos` con `farticulo` y después se pone cantidad y costo de cada renglón nuevo y se graba con ese Grabar.
  C2 (si el renglón agregado queda guardado sin Grabar) sigue sin confirmar: el robot lo trata como en la sección del
  robot (releer la NP antes de reintentar; si aparecen renglones de más sin grabar, «revisar», nunca duplicar).
  C3: después de grabar, autorizar la NP en el mismo turno.

## Cambios después de la revisión (15/12/2026, obrero)

- Lista cerrada (6.3): en `manage_pedidos` solo salen claves simples (letras, números y `_`); `x[]`, `x%5B%5D`, puntos o
  espacios se rechazan (PHP los toma como `x`), y un solo `pedidos`.
- Reintento después de un corte en `agregar_*` o `releer_np`: un renglón para agregar que ya aparece da «revisar» sin
  grabar (no «cargado a mano», sin `bombeo_aviso_at`).
- Si después de Grabar queda «revisar», igual se anotan en `zomatik_np` los renglones agregados que la verificación leyó.
- C3: la autorización en el turno usa un navegador atado a esa NP (`rutaAutorizarNp`: abrirla y `autorizar=<esa NP>`, más
  la lectura de siempre), no el grupo de escritura de la NP.
- Sin la migración 202612151200 la pantalla ve los tres precios bloqueados si salió una NP (como antes): el servidor le
  pregunta la versión a la función con un pedido que no existe y sin precios (no bloquea filas ni escribe).
