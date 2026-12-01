# NP sin abiertas: adicional recién cuando hace falta, eliminar la que sobra y no frenar por factura

Estado: **spec lista para implementar (30/11/2026)**, rama `feat/np-sin-abiertas` (desde `421e9d9`). Bautista aprobó los
tres cambios (A, B y C). **Sin cambios de schema.**

Manda sobre: `2026-11-06-ajustar-np-al-finalizar.md` 15.5 (NP sin uso) y la fase 1 de "con factura" cuando se despachó de
menos (4.2, 15.8); y sobre `2026-11-17-traer-np-de-zomatik.md` / `zomatik.md` 25.2 en "lo que no entra va en una NP nueva".
Todo lo demás sigue igual.

---

## 1. Objetivo

Que un pedido no deje NP abiertas en Zomatik ni el remito frenado esperando a una persona.

**Caso (datos cambiados):** pedido de CLIENTE DEMO, 50 m³. Se vinculó la NP2 0001-00009001 (traída, 46 m³,
factura F2 9003) y el sistema creó enseguida la NP2 0001-00009002 (código 990002) por 4. Se cerró en 38,5. Quedaron: la
9002 sin uso (`np_sin_uso`) y la 9001 con 7,5 de más y factura (`devol_a_mano`), que frena la OF y el remito de 38,5.

## 2. Alcance

- **A.** Si el pedido usa una NP ajena (con saldo o traída) y no le alcanza, la NP adicional sale **cuando lo despachado la
  supera**, no al programar.
- **B.** El robot elimina en Zomatik la NP suya que quedó sin uso. Llave por planta apagada + botón para UNA NP.
- **C.** Si se despachó de menos y la NP tiene factura, la OF y el remito salen igual y el saldo queda abierto.

**Fuera de alcance**
- DEVOL automática; notas de crédito.
- NP propia del pedido que crece: sigue como hoy (se edita si `editar_activo`; si no, adicional en el momento).
- Proyecto con tope en el alta (proyecto + NP nueva): sigue como hoy, es una elección explícita.
- Eliminar NP traídas, hechas a mano, de proyecto, con remito o con factura. Eliminar las NP en $0 que ya se vaciaron.
- Eliminar sola la NP de un pedido cancelado que se dejó "pendiente" (lluvia): es una decisión tomada, no una NP que sobra.
- Exceso sobre una NP con factura (tolerancia de +0,5): sigue `adicional_a_mano`.

---

## 3. Cómo funciona hoy (leído en el código)

| Qué | Dónde |
|---|---|
| Plan de las NP | `lib/zomatik/np.ts:933-1066` (completo: `:947`; lo no grabado se rehace: `:984-999`; NP con saldo: `:1027-1034`; **crea la adicional**: `:1035-1045`) |
| Sincronizar (base): reserva, crea NP + uso | `lib/zomatik/np-servidor.ts:781-985` (reservas `:908-935`; carrera por el saldo → otra NP `:936-941`; alta `:943-955`) |
| La pasada de 10 min solo mira pedidos **activos** | `np-servidor.ts:1806-1837` |
| Vendedor de la NP nueva: el de quien guarda | `np-servidor.ts:948`, `:1241-1243` |
| Robot genera y autoriza la NP en el momento | `np-servidor.ts:1523-1609` (autoriza `:1566-1570`) |
| Remitos: parte un camión entre NP; si no alcanza, problema | `lib/zomatik/z1.ts:120-184` (`:154`); `z1-servidor.ts:126-220` |
| Plan del ajuste al finalizar | `lib/zomatik/ajuste.ts:151-191` (NP en 0 → `np_sin_uso`: `:187`) |
| `planDelPedido`, `prepararAjustes` | `ajuste-servidor.ts:110-153`, `:184-227` |
| Gate del remito (por pedido **y NP**) | `ajuste-servidor.ts:257-296`; pendiente esperado `:283-293` |
| Con factura → `revisar` (`devol_a_mano` / `adicional_a_mano`) + mail a Juan | `ajuste-servidor.ts:552-577` |
| Resolver a mano (gerencial) | `ajuste-servidor.ts:635-667`; ruta `app/api/zomatik/remito/route.ts:86-96`; diálogo `components/despacho/despacho-tablero.tsx:871-896` |
| Remito: control del pendiente y cantidad | `z1-robot.ts:663-680`, `:720-721` (renglón = m³ del día, los demás en 0) |
| Saldo: pedido cerrado compromete min(reserva, despachado) | `np.ts:789-812`; SQL `zomatik_np_saldo` (`202610231000…sql:225-245`) |
| "NP con saldo" / usable | `np-servidor.ts:525-533`, `:738-749`, `:1053-1098` |
| Vaciar (cancelado + "Sí, cancelarla") | `np-servidor.ts:1109-1139`, `:1611-1665`; `np-robot.ts:678-760`; pantalla `components/zomatik/np-cancelar.tsx` |
| Detectar NP eliminadas | `np-robot.ts:1094-1159` (`buscarNpEnZomatik`); `np-servidor.ts:1910-2025` |
| Lista cerrada | `web.ts` (`PROHIBIDO` `:24`, `rutaLecturaNp` `:299`); `cliente.ts:101-156` |
| Control del despacho (`exigir_np`) | trigger `zomatik_np_control_despacho`: pasa si **alguna** NP en uso está `ok` (`202610231000…sql:158-161`) |

Por qué pasó: `np.ts:1035-1044` crea por `quantity_m3 − reservado` sin mirar lo despachado; y
`ajuste-servidor.ts:552-577` manda a `revisar` **toda** NP con factura, también cuando se despachó de menos.

---

## 4. Diseño A — la adicional, recién cuando hace falta

### 4.1 Regla

- **NP ajena** para un pedido: la NP de un uso activo cuyo `zomatik_np.scheduled_dispatch_id` ≠ el pedido (con saldo de
  otro pedido o traída). Una NP de `plan.usar` es ajena siempre.
- **Cubierto** = Σ de lo que reservan los usos activos del pedido con NP vigente y grabada (o que pudo grabarse), después
  de aplicar `ajustar` y `usar`.
- **Despachado** = `dispatched_m3` − Σ `despachado_fijo` de los usos **inactivos** del pedido (nunca < 0).
- Se **difiere** la parte `tipo: "nueva"` si el pedido tiene alguna NP ajena y `despachado ≤ cubierto + TOL`.
- **Disparador exacto:** `despachado > cubierto + TOL` (0,001) y `quantity_m3 > cubierto + TOL`.
  - Pedido activo: se crea por **todo lo que falta** (`quantity_m3 − cubierto`): una sola adicional para el resto del día.
  - Pedido completo (por cantidad o "Finalizar"): se crea por `despachado − cubierto`, exacto.
  - Si `quantity_m3 ≤ cubierto + TOL`, es tolerancia: lo resuelve el ajuste, como hoy.
- No se difiere (todo como hoy): pedido sin ninguna NP reservada; NP propia; NP de proyecto (`tipo: "proyecto"`); lo que va a
  una NP **editable** (`ultimaEditable`, `np.ts:1040`: se edita antes de pensar en la adicional).

**¿Hay motivo fuerte para crearla antes?** No. La autorización la hace el robot al generarla. Lo que sí cambia: un dato que
falta (precio, R/X, fibra sin precio) se descubre más tarde. Se cubre con los mails de error de siempre y porque sale en la
pasada siguiente al camión que supera la NP, no al remitir.

### 4.2 Funciones puras (`lib/zomatik/np.ts`)

1. `UsoPlan.ajena?: boolean` (sin el dato, no). `PedidoNp.despachado?: number` (sin el dato, 0). `FilaNp.es_adicional?: boolean`.
2. `PlanNp.diferida: number` (m³ que faltan y salen solos; 0 si no). `planVacio()` la trae en 0.
3. `necesitaAdicional(o: { status; quantity_m3; despachado; cubierto; ajena: boolean }): number` → m³ a crear **ahora**
   (0 = nada), con la regla de 4.1 para activo, completo y cancelado (0). Es la única cuenta; la usan 4.3, 4.4 y 4.5.
4. `despachadoLibre(dispatched: number, usos: { activo: boolean; despachado_fijo?: number | null }[]): number`.
5. `msjDiferida(falta, cubierto)`: "Faltan 4 m³: la NP adicional sale sola si se despachan más de 46 m³."

Cambios en `planificarNp`:
- **Paso 3 c) (`:1037-1045`):** con `ajena` (algún `quedan` ajeno o `plan.usar` no vacío), `q.tipo === "nueva"` y sin
  `ultimaEditable`: si `necesitaAdicional` = 0 → `plan.diferida += q.m3` y `plan.avisos.push(msjDiferida(...))`; si no → crear
  como hoy.
- **Paso 2 (`:984-999`), pendientes con `quedan`:** hoy se anulan y se rehacen en cada pasada. Con alguna ajena:
  - si no hace falta (`necesitaAdicional` = 0) → se anulan (quedan diferidas);
  - si hace falta y hay **una** pendiente, `tipo nueva`, de esos m³, fórmula, planta, cliente y fecha → se deja (ni anular ni
    crear; `return plan`);
  - si no → anular y crear, como hoy.
  Sin ajena: exactamente lo de hoy.
- **Completo (`:947`):** sin ajena, `return plan` como hoy. Con ajena: no se desvincula, mueve, ajusta, usa ni edita nada;
  solo `necesitaAdicional` sobre los usos tal cual, con la misma regla de pendientes (dejar / rehacer / anular la
  `es_adicional` que ya no hace falta).

### 4.3 `sincronizarPedido` (`np-servidor.ts`)

- Guardar los usos inactivos leídos en `:789` (hoy se filtran) para `despachadoLibre`.
- `UsoPlan.ajena = np.scheduled_dispatch_id !== ped.id`; `PedidoNp.despachado`.
- **Carrera por el saldo (`:936-941`):** si después de reservar Σ usos activos ≤ TOL → crear por todo, como hoy (el pedido
  no puede quedar sin NP). Si algo quedó reservado y hay NP ajena → `necesitaAdicional` con lo reservado de verdad: 0 →
  diferida con su aviso; > 0 → crear. Sin ajena, como hoy.
- `ResultadoSync` suma `diferida?: number`.
- **Vendedor:** para una NP `es_adicional` con NP ajena: `usuarioDe(sb, ped.created_by) ?? opciones.usuarioId ?? null`, donde
  `usuarioDe` busca en `app_users` el `id` con `name` = `created_by` (sin mayúsculas, recortado, activo, **uno solo**; si
  no, null). Así la que dispara la pasada o un despachante no sale con otro vendedor. Las demás NP, como hoy.
- El texto de Actividad de la adicional con ajena: "NP adicional por 4 m³ (lo despachado pasó la NP)".

### 4.4 `asegurarNpDespachada` (nuevo, `np-servidor.ts`, solo base)

`asegurarNpDespachada(pedidoId, usuario, sb): Promise<{ espera: string | null }>`

1. Lee pedido, usos y NP. Con la llave de la NP apagada, cancelado o **sin NP ajena** → `{ espera: null }`.
2. **No-op** (`espera: null`) si el pedido ya tiene una fila de `zomatik_np_ajustes` `origen = 'finalizar'` no `anulado`
   (el ajuste ya empezó: p. ej. un `adicional_a_mano` que Juan está haciendo), o si todos sus despachos (no de prueba) ya
   están en `zomatik_remito_despachos`.
3. `necesitaAdicional` > 0, o hay una adicional sin grabar que ya no hace falta → `sincronizarPedido(pedidoId, usuario, null, sb)`.
4. Relee. `espera` = texto si a un uso activo cuya NP **no** está `ok` le toca algo despachado (`despachadoPorUso` > TOL), o
   si todavía falta NP: "Esperando la NP adicional (4 m³)." Si la NP está en `error` o `revisar`: "La NP adicional no salió:
   {mensaje}. Corregila y tocá «Generar NP ahora»."
5. Los errores de la base se tiran (el que llama decide). Nunca habla con Zomatik.

Un uso con la NP sin grabar al que no le toca nada **no** hace esperar.

### 4.5 Dónde se llama

| Momento | Qué |
|---|---|
| Guardar / editar total / pasada de 10 min (pedido activo) | `sincronizarPedido` (4.3). Es el disparador normal: en ≤ 10 min del camión que pasa la NP |
| `POST /api/zomatik/remito` "remitir" | Antes de `prepararRemitos`. **Completo con `espera`:** no arma remitos ni ajustes; responde `{ activo: true, creados: 0, problemas: [], espera }` y en `after()` corre `procesarNp({ pedidoId })` + `continuarRemitos` + `procesarZ1`. **Activo con `espera`:** arma lo que entra, y el problema dice `espera` en vez de "generá una NP adicional". Si tira, `fallaInesperada` (no se sigue) |
| `pasadaZ1` (noche), por pedido | Lo mismo, sin robot de NP. Con error: `console.error` y se saltea ese pedido |
| `planDelPedido` (`ajuste-servidor.ts`) | Pedido completo, con la llave y **con NP ajena**: si le toca despacho a una NP no `ok`, o (sin ajuste `finalizar` empezado y con despachos sin remitir) falta NP adicional → `{ aplica: false, motivo, espera }`, sin escribir |
| `prepararAjustes` | Llama primero a `asegurarNpDespachada`; con `espera` devuelve `{ aplica: false, motivo, espera }` sin crear ajustes |
| `gate` (`:277-278`) | `!p.aplica` → si trae `espera`, **`{ espera: true, mensaje: espera }`**; si no, libre (hoy siempre libre: el remito saldría sin control) |
| `trabajarAjustes` (`:505-510`) | Plan con `espera` → `pendiente`, +10 min, devuelve el intento (como `MSJ_AJUSTE_ESPERA_EDICION`) |

**`continuarRemitos`** (nuevo, `lib/zomatik/np-diferida-servidor.ts`, importa np-servidor, z1-servidor y ajuste-servidor):
recibe `proceso.hechas`; por cada NP `ok` cuyo pedido está **completo** y usa una NP ajena: `prepararRemitos` +
`prepararAjustesSeguro` (solo base). Se llama en `POST remito` (`after`), en `POST np` "generar" y en
`/api/zomatik/np/procesar` entre `procesarNp` y Z1. Después `procesarZ1` si queda tiempo; si no, la pasada siguiente. Un corte
en el medio lo cubre `pasadaZ1` (noche). Un error acá va a consola y no cambia la respuesta.

### 4.6 Lo que preguntaron

- **`exigir_np`:** no cambia nada, ni en "aviso" ni en "duro". El trigger pasa con una NP `ok` en uso (la ajena).
- **`editar_activo`:** Canning: si la última NP del pedido es editable, se edita (como hoy), no se difiere. Con NP traída o
  con factura conocida no es editable → diferida. Hudson: diferida. Si ya salió una adicional propia y el pedido crece:
  Canning la edita; Hudson, difiere otra.
- **Proyecto:** una NP de proyecto sin tope crece con su adicional de proyecto en el momento. Una NP de proyecto de otro
  pedido usada como saldo es ajena: lo que falta es NP nueva y se difiere.
- **Fibra:** la adicional la lleva por sus m³, con la regla de siempre. El aviso "la NP no tiene la fibra" no cambia.

### 4.7 Pantalla

- `np-bloque.tsx:410`: "Toma 46 m³ de esa NP. Los 4 m³ que faltan salen solos si se despachan." (?) "Cuando lo despachado
  pasa la NP, el sistema genera una NP adicional por lo que falta."
- `estadoPedidos` suma `diferida_m3` (pedido activo, con ajena, `quantity_m3 − Σ m3_uso`, sin edición abierta; si no, 0):
  leer también `quantity_m3`. En `np-bloque`, debajo de "Ya tiene:": "Faltan 4 m³: salen solos si se despachan más de 46."
  En `chipNp`, el chip no cambia; la misma línea va al final del `titulo`.
- `dispatch-scheduling.tsx:929`: con `rnp.diferida`, toast "El pedido usa la NP elegida" / "Faltan 4 m³: salen solos si
  hacen falta."
- `remitirPedido` (`z1-cliente.ts`): con `j.espera` → título "Falta una NP adicional", texto `espera` + " Después salen la OF
  y el remito solos."

---

## 5. Diseño B — eliminar en Zomatik la NP sin uso

### 5.1 Principios

Es irreversible. Por eso: todo se lee **antes** de bloquear; hay **un** paso guardado (`eliminar_enviado`) justo antes del
GET; el GET sale **una** vez por ejecución y ninguna reanudación lo manda: después de un corte solo se **lee**.

**No se usa el estado `vaciar`/`vaciando`** para esto: con un rollback el código viejo la vaciaría. Mientras se elimina, la NP
está en `estado 'revisar'`, `paso 'eliminar_enviado'` y `saldo_decision 'devolver'`: ningún robot la toma, no se ofrece en "NP
con saldo" y `zomatik_np_reservar` no la da a otro pedido. Si el código se vuelve atrás, queda en la bandeja de una persona.

### 5.2 Condiciones

**En la base** (`puedeEliminarse`, pura, en `lib/zomatik/eliminar.ts`; todas). `desde` = `"sin_uso"` (5.7) o `"vaciando"` (5.8):
1. `sucursal '18'`, número de la serie (`esSerieRebucret`) y `zomatik_codigo`. `sin_uso`: `estado 'ok'` y `paso
   'autorizada'`. `vaciando`: `estado 'vaciando'`, sin mirar el paso.
2. `tipo 'nueva'`, `!esNpTraida(marca)` y `marca === marcaNp(scheduled_dispatch_id, n)`.
3. Su pedido existe y está `completed` o `cancelled`.
4. Uso 0: ningún uso activo de un pedido activo, y `comprometidoOtros(npId, todos los usos)` ≤ 0,001 (incluye fotos
   `despachado_fijo` y usos inactivos).
5. Ninguna fila de `zomatik_remitos` con ese `np_id` (también las anuladas: si alguna existió, la mira una persona).
6. Ninguna otra fila de `zomatik_np_ajustes` de esa NP en `pendiente`, `generando`, `revisar` o `error` (sin contar una
   `esSinUso`), y ninguna con `con_factura = true`.
7. Ningún pedido activo la tiene elegida (`zomatik_np_pedido.np_id`).
8. `saldo_decision`: `sin_uso`, nulo; `vaciando`, `devolver`.
9. El cliente tiene `clients.zomatik_codigo` y la fórmula su artículo.
10. **Solo en el automático:** todos los despachos (no de prueba) del pedido están en `zomatik_remito_despachos` y sus
    `zomatik_remitos` no anulados están `ok`.

**En Zomatik**, releído en la misma ejecución (todas):
1. Listado por número exacto, `limpio`, sucursal 18, una página: **una** fila con ese número y comprobante, con el código N,
   estado `PEN`, autorizada con REMITO (`autorizacionEnListado`), y `BorrarConPregunta('borrar_pedidos.php?codigo=N','<número>')`
   con **ese** código y **ese** número (`borrarEnListado(html, N)`, pura: lee los dos argumentos; si no está exacto → null).
2. NP abierta: `pedidos` = N, action `grabar_pedidos.php?codigo=N`, mismo número y comprobante, `tieneMarca(observaciones)`,
   `idcliente` = el del cliente, estado **con opción elegida** `1` (`opcionSeleccionada(html, "estado")`, pura: null si
   ninguna trae `selected`; ojo, `camposFormulario` toma la primera).
3. Detalle: `esDetalle`, `tieneBotonGrabar`; renglones = el del artículo con `zomatik_np.m3` (±0,001) y, solo si
   `fibra_kg > 0`, uno de fibra con esos kg. Ni uno más.
4. `comprobantesDeNp`: leído (no null), 0 remitos y 0 facturas.
5. Pendiente = total: `modificar_remitos.php?pedido=N` (solo abrir) y "Continuar" (`manage_remitos.php`, GET de lectura, los
   mismos parámetros que `z1-robot.ts:664-668`, con el comprobante de remito de la NP y el depósito de la planta):
   `itemsRemito` trae los **mismos** renglones, todos con `pedido = N` y `pendiente` = cantidad (±0,001).

Algo no coincide → `no_cumple`. Algo no se entiende o no se pudo leer (red, otra sucursal, paginado, comprobantes null, sin
pendientes) → `ilegible`. En los dos casos **no se manda nada**.

### 5.3 Robot (`lib/zomatik/np-robot.ts`, al final)

- `leerParaEliminar(nav, d, o): { estado: "cumple" } | { estado: "no_cumple" | "ilegible"; motivo }`.
- `mandarEliminar(nav, d): { alerta: string | null; recorte }` → **solo** el GET, una llamada. No decide nada con la
  respuesta.
- `verificarEliminada(nav, d): { estado: "eliminada" | "sigue" | "dudosa"; motivo }`:
  - `buscarNpEnZomatik` → `no_esta` **y** al abrir la NP `opcionSeleccionada(estado)` ≠ "1" (null, "0" o no abre el form con
    status 200) → `eliminada`;
  - `esta` y abierta con estado "1", marca y mismo número → `sigue`;
  - cualquier otra combinación, `ilegible` o red → `dudosa`.

### 5.4 Motivo

`motivoEliminar(np)`: `Sistema Rebucret - NP sin uso - pedido aaaa1111 - NP 2` (cancelado: `NP de pedido cancelado` en vez de
`NP sin uso`). ASCII, `^Sistema Rebucret - [A-Za-z0-9 .-]{1,90}$`. **Sí lleva la marca** (pedido y n). En la URL con
`encodeLatin1`. Lo que escribe el gerencial no va a Zomatik: queda en Actividad.

### 5.5 Lista cerrada

`web.ts`, grupo 6, `rutaEliminarNp(path, metodo, codigoNp, borrar = false)`; solo GET, atado a N:
- `borrar = false`: lo de `rutaLecturaNp(N)` + `modificar_remitos.php?pedido=N` + `manage_remitos.php?…` con `fpedido=N` una
  sola vez, `remitos=0` y sin `fborrar|faccion|fitems|fautorizar|farticulo|borrar`.
- `borrar = true`: **únicamente** `^borrar_pedidos\.php\?codigo=N&descripcion=Sistema%20Rebucret%20-%20(?:%20|[A-Za-z0-9.\-]){1,120}$`
  (sensible a mayúsculas; ningún otro parámetro, orden ni encoding).

`cliente.ts`: `InitPedido.eliminarNp?: number` y `InitPedido.borrarNp?: boolean`; `pedir` acepta
`typeof init.eliminarNp === "number" && rutaEliminarNp(ruta, metodo, init.eliminarNp, init.borrarNp === true)`. Sacarlos de
`resto` en `:129`. `navegadorEliminarNp(llave, codigoNp)`: `redirect: "manual"`; `get(ruta, { borrarNp: true })` pasa el permiso
**solo a esa llamada** (como `ofARemitir`) y sirve **una** vez por navegador (la segunda tira `ruta_no_permitida` sin salir);
`post` sin `eliminarNp` (solo el listado). `NavegadorNp.get` suma `borrarNp?: boolean` a las opciones. Los demás navegadores
la ignoran. `PROHIBIDO` y los otros grupos no se tocan.

`LlaveEliminar = { readonly eliminar: true; readonly plantId: string; readonly npCodigo: number; readonly modo: "llave" | "manual" }`
(np-robot.ts). La arma **solo** `llaveEliminar` (5.6). El navegador exige `llave.npCodigo === codigoNp`.

### 5.6 Llave por planta, sin schema

Fila en `integraciones` (la lee y escribe solo el service role), como `np_control_eliminadas`:
clave `np_eliminar_sin_uso:<plant_id>`, valor `si`. **Sin fila = apagada.** Otro valor o error al leer = apagada.

`llaveEliminar(sb, np, modo)`: requiere `zomatik_np_activo` de la planta; modo `llave` requiere la fila; modo `manual` no (lo
controla la ruta: gerencial, motivo y número repetido). Cómo prenderla y apagarla, en la sección 8.

### 5.7 Servidor (`lib/zomatik/eliminar-servidor.ts`, nuevo)

`eliminarNp(sb, npId, o: { desde; modo; auto; usuario; motivo?; ajusteId?; inicio; renovar; dep }): Promise<{ estado: "eliminada"
| "no_cumple" | "ilegible" | "sin_tiempo" | "cambio" | "sigue" | "dudosa"; enBase?: boolean; mandado: boolean; mensaje }>`. El
turno del robot lo tiene quien llama. `enBase` = el `no_cumple` fue de la base.

1. Llave y base: `puedeEliminarse`. No → `no_cumple` (`enBase`).
2. `leerParaEliminar`. No → `no_cumple` / `ilegible`.
3. Tiempo: si quedan menos de 25 s de los 55, `sin_tiempo` (no se manda nada).
4. **Bloqueo y paso guardado**, un `update` con CAS: `estado 'revisar'`, `paso 'eliminar_enviado'`, `saldo_decision
   'devolver'`, `saldo_decision_por = usuario`, `saldo_decision_at` y `en_curso_desde = now`, `intentos = 0`, `proximo_intento`
   nulo, `mensaje = MSJ_ELIMINANDO`. Donde: `sin_uso`, `estado = 'ok'` y `paso = 'autorizada'` y `saldo_decision is null`;
   `vaciando`, `estado = 'vaciando'` y `saldo_decision = 'devolver'`. 0 filas → `cambio`, fin.
5. **Relee la base** (2 a 7, 9 y 10, con la NP ya bloqueada) y la llave. Si cambió → desbloquea y `no_cumple` (`enBase`).
6. Actividad: "Se manda a eliminar en Zomatik: NP2 …9002" (quién, motivo, marca). Si no se puede escribir, desbloquea y corta
   (insert directo con control de error, no `actividadNp`, que lo traga).
7. `mandarEliminar`, **una vez**. Cualquier excepción (timeout incluido) se anota y **sigue a 8**.
8. `verificarEliminada` (navegador de solo lectura; nunca más el de borrar):
   - **eliminada:** `desvincularDeAnulada` de sus usos (foto 0) → NP `anulada`, `paso 'eliminada'`, `saldo_decision 'cerrada'`,
     `en_curso_desde` nulo, mensaje "Eliminada en Zomatik (robot, 30/11)." → su ajuste `esSinUso`, si hay: `estado 'nada'`,
     `paso 'eliminada'`, `resuelto_por`, `resuelto_motivo`. Actividad con `action: "borrar"`. Sin mail.
   - **sigue:** NP a `ok` / `autorizada` / decisión nula (**también desde `vaciando`**: vuelve a "NP con saldo", no se vacía);
     su ajuste, si hay, a `PASO_NP_SIN_USO_FALLO`, mensaje "Zomatik no la eliminó{: alerta}. Eliminala a mano." + mail a
     Bautista. No se reintenta sola.
   - **dudosa:** queda como está. La resuelve la recuperación.

**Desbloquear** (pasos 5 y 6, sin haber mandado), con CAS en `revisar` + `eliminar_enviado`: `sin_uso` → `ok`, `autorizada`,
`saldo_decision` y `en_curso_desde` nulos; `vaciando` → `vaciando` con `en_curso_desde = now` y `saldo_decision 'devolver'`.

**Recuperación** (`recuperarEliminaciones`, en `/api/zomatik/np/procesar` antes de `procesarNp`, con el turno del robot; corre
también con la llave apagada porque **solo lee**): NP `revisar` + `eliminar_enviado` con `en_curso_desde` de hace más de 3 min
→ `verificarEliminada` y lo mismo de 8. Dudosa: `intentos + 1` y `en_curso_desde = now`; a los 6: `paso 'eliminar_dudosa'`,
`en_curso_desde` nulo y un mail a Bautista ("Se mandó a eliminar y no se pudo confirmar: miralo en Zomatik").

`desvincularDeAnulada` pasa a exportada. Exportar también lo que haga falta de np-servidor (no duplicar).

**`revisarNp` (`np-servidor.ts:2186`):** con `paso 'eliminar_enviado'` → error "Se está eliminando en Zomatik: esperá unos
minutos."; con `eliminar_dudosa` y "buena" → además `saldo_decision = null`, `paso = 'sin_autorizar'` (la pasada la confirma).

**Automático** (`eliminarSinUso`, en `/api/zomatik/np/procesar`, **al final**, después de Z1): con el turno, plantas con la
llave, ajustes `finalizar` / `revisar` / `np_sin_uso` **que pasan `puedeEliminarse` en la base**; **una NP por pasada** (la más
vieja). Las que no pasan en la base se dejan igual, sin abrir Zomatik (se miran en la próxima). Resultado:
- `no_cumple` de Zomatik → `PASO_NP_SIN_USO_FALLO` con el motivo (no vuelve a probar sola; el botón sí);
- `no_cumple` `enBase`, `sin_tiempo` o `cambio` → queda igual;
- `ilegible` → `ajuste.intentos + 1`; a los 6, `_FALLO`.
Un error acá no cambia la pasada.

**Botón:** `POST /api/zomatik/np { accion: "eliminar", np_id, ajuste_id, motivo, numero }`. Gerencial; motivo ≥ 5 letras;
`numero` = el de la NP (400 si no). El ajuste tiene que ser de esa NP, `revisar` y `np_sin_uso` o `_FALLO`. Toma el turno (sin
turno: 503 "Zomatik está ocupado. Probá en un minuto."), corre `eliminarNp` (`sin_uso`, `manual`, `auto: false`) **dentro del
request** y lo suelta en `finally`. Respuestas: eliminada 200 "NP2 …9002 eliminada en Zomatik."; no_cumple y cambio 409 "No se
eliminó: {motivo}."; ilegible y sin_tiempo 503 "No se pudo leer en Zomatik. No se tocó."; sigue 409; dudosa 202 "Se mandó pero
falta confirmar: en unos minutos aparece." **No** se reintenta nada en `after()`.

`PASO_NP_SIN_USO_FALLO = "np_sin_uso_fallo"` y `esSinUso(paso)` en `ajuste.ts`; usar `esSinUso` en `np-servidor.ts:532`,
`z1-cliente.ts:60`, `ajuste-servidor.ts:653, 659, 661`.

### 5.8 Pedidos cancelados: conviene eliminar en vez de vaciar

Vaciar deja la NP en $0 abierta. Con la **misma llave** prendida, en "Sí, cancelarla" / "Devolver el saldo" sin despachos:
`trabajarVaciar` (`np-servidor.ts:1638`), después del control de remitos y antes de `vaciarNp`, prueba `eliminarNp` con
`desde: "vaciando"`, modo `llave`, `auto: false`.
- `mandado: false` (`no_cumple`, `ilegible`, `cambio`, `sin_tiempo`): con `cambio`, termina sin tocar; con los otros, sigue con
  `vaciarNp` como hoy.
- `mandado: true`: **nunca se vacía**; devuelve el estado con que quedó.
- Una NP `vaciando` con el paso `grabar` o `verificar` de un vaciado cortado: no se prueba eliminar, sigue el vaciado.

Con la llave apagada: exactamente lo de hoy. La dejada "pendiente" por lluvia no se toca nunca sola. Import circular a nivel
función (como z1 ↔ ajuste), no en constantes de módulo.

### 5.9 Pantalla

- Diálogo `sin_uso` (`despacho-tablero.tsx:888`): tercer botón **«Eliminar en Zomatik»** (rojo). Al tocarlo, el mismo diálogo
  pide confirmar: "Se elimina la NP2 0001-00009002 en Zomatik. No se puede deshacer." + "Escribí el número: 9002" (input
  `w-28`) + «Sí, eliminar». Mientras trabaja: "Eliminando… no cierres". El resultado va en el diálogo, con «Ver en Zomatik».
  Manda `numero` completo solo si lo tipeado coincide con los últimos 4 dígitos. Timeout del fetch: 60 s ("Sin respuesta:
  mirá el pedido en unos minutos, no lo repitas").
- `chipBase` (`z1-cliente.ts:136`): si lo único en `revisar` es `esSinUso`, **no** tapa el remito: texto del remito + " · NP sin
  uso", clase aviso. `paraResolver`: `sin_uso` se ofrece aunque otro ajuste esté trabajando.
- `np-cancelar.tsx:36`: "Se cancela en Zomatik ahora." (sirve para las dos cosas).
- `np-llave.tsx`: con `paso` `eliminar_enviado`, "Eliminando" sin botones.

---

## 6. Diseño C — la NP con factura no frena

### 6.1 Robot del ajuste (`ajuste-servidor.ts:552-577`)

`con_factura`, con `sobra = cant − objetivo`:

| Caso | Qué hace |
|---|---|
| `sobra > TOL` (se despachó de menos) | Ajuste `estado 'nada'`, `tipo 'devol'`, `paso PASO_SALDO_CON_FACTURA = "saldo_con_factura"`, `con_factura true`, `ok_at`, mensaje `msjSaldoConFactura`. **No** se toca `zomatik_np.m3` ni el uso. Pedido a `out.listos` (OF y remito en la misma pasada). Mail a Juan, uno. Sin mail a Bautista |
| \|sobra\| ≤ TOL (solo cambiaba la fibra; hoy pide devolver 0 m³) | `nada`, `tipo 'nada'`, `con_factura true`, `ok_at`, mensaje "La NP tiene factura: la fibra no se tocó.", `avisarFibraNp`. A `out.listos`. Sin mail a Juan |
| `sobra < −TOL` (exceso) | Como hoy: `revisar` + `adicional_a_mano` |

Con `sobra > TOL`, si además `fibraCambia`: `avisarFibraNp`. "No se sabe", "contradice", sin marca, etc.: como hoy (frenan).

**`planificarAjuste`:** objetivo 0 con NP **traída** → `nada`, sin `np_sin_uso` (no es del sistema: queda con su saldo).
`NpAjuste` suma `marca?: string`; `planDelPedido` ya la lee. Las del sistema, como hoy.

Saldo: `libre = 46 − min(46, 38,5) = 7,5` (np.ts y SQL dan lo mismo, porque el uso queda en 46 y el pedido cerrado). Después
de guardar: si `saldosDe` da libre > 0 y sin pedido activo, `saldo_desde = now` y `saldo_mensaje = "Con factura F2 …9003: se
despacharon 38,5 de 46."` donde `estado 'ok'` y `saldo_decision is null`. `nada` no está en `AJUSTE_EN_CURSO`: entra en «NP con
saldo», en "Traer NP" y en el aviso al programar sin tocar nada más.

- Mensaje: "La NP tiene factura (F2 …): se remite lo despachado y quedan 7,5 m³ de saldo."
- Mail a Juan: "NP con factura · quedó saldo · CLIENTE DEMO · NP2 …9001". Líneas de hoy (cliente, obra, m³, factura, link,
  nota de crédito) y, en vez de "recién ahí sale el remito": "El remito por 38,5 m³ sale igual. Podés: 1) dejar los 7,5 m³
  para otro pedido (no hay que hacer nada); 2) devolverlos: «NP con saldo» › Devolver el saldo, hacé la DEVOL en Zomatik y
  tocá «Ya la devolví»."

### 6.2 Control del pendiente

- **Con el código de hoy el remito parcial contra una NP con saldo funciona.** El gate, con `nada`, espera `46 − 0 = 46`
  (`ajuste-servidor.ts:293`); "Continuar" trae 46; 38,5 ≤ 46; el renglón va con 38,5 y los demás en 0. Es el mismo camino de los
  pedidos de varios días. **No se cambia `z1-robot.ts` ni `pendienteEsperado`.**
- **Remito del pedido que sigue con ese saldo:** espera `46 − 38,5 = 7,5`. Si Juan hizo la DEVOL sin registrarla, no coincide
  y frena ("La NP no quedó ajustada"): es lo que se quiere.
- **'DEJAR':** no existe en el código ni en las capturas (`zomatik-z1/remito-*.html`: por renglón, `peso, cantidad, lote,
  hcantidad, stock, novalidarstock`). El robot manda los campos sueltos como vienen. **El obrero no inventa ningún campo.**
  Antes de remitir el caso real se confirma con la consulta de la sección 8 que ya hay NP con dos remitos del robot (parcial +
  resto) y, en el primer caso, se mira que la 9001 quede con 7,5 pendientes. Si el formulario real tiene una opción 'DEJAR'
  que no viene elegida, se frena y se agrega con su captura.

### 6.3 Los `devol_a_mano` que ya están en revisar

Diálogo `devolucion` (gerencial, con motivo), dos botones:
- **«Dejar el saldo y remitir»** → `remitir_sin_ajustar` con `dejar_saldo: true`. `remitirSinAjustar`, solo con `paso
  devol_a_mano` (si no, 409): ajuste `estado 'nada'`, `paso saldo_con_factura`, `ok_at`, `resuelto_por`, `resuelto_motivo`,
  mensaje, CAS en `revisar`/`error`; NP y uso sin tocar; `saldo_desde`/`saldo_mensaje` como 6.1; remitos a reintento;
  Actividad. Queda **con** control del pendiente (por eso `nada` y no `a_mano`).
- **«Ya hice la devolución»** → como hoy (`zomatik_ajuste_aplicar`: NP 38,5, cerrada).

Texto: "La NP tiene factura y sobran 7,5 m³. ¿Los dejás para otro pedido o ya hiciste la devolución?" (`Resolver` suma
`sobra`). Etiqueta del menú: "NP con factura: dejar el saldo / ya devolví". No se migran solos: los decide una persona.

### 6.4 `np_sin_uso` nunca frena

Ya es así: `ajusteDe` busca por pedido **y** NP. Se asegura y se corrige lo que confunde:
- `avisarTrabado` con `esSinUso`: en vez de "El remito del pedido espera…", "El remito no espera por esta NP."
- El chip (5.9). Test que lo fije (9).
- `chipBase`, ajuste `nada` con `saldo_con_factura`: al texto del remito se le suma " · quedan 7,5 m³", clase ok; en
  `lineasAjuste`, "con factura, quedan 7,5 m³" en vez de "sin cambios".
- `textoFinalizar`, cuando baja: suma " Si tiene factura, el resto queda de saldo."

---

## 7. Archivos

| Archivo | Qué | Patrón |
|---|---|---|
| `lib/zomatik/np.ts` | 4.2, `opcionSeleccionada`, `borrarEnListado` | `planificarNp`, `autorizacionEnListado` |
| `lib/zomatik/np-servidor.ts` | 4.3, 4.4, `estadoPedidos.diferida_m3`, `revisarNp`, `trabajarVaciar` (5.8), exports | — |
| `lib/zomatik/np-diferida-servidor.ts` (nuevo) | `continuarRemitos` | `edicion-servidor.ts` (imports) |
| `lib/zomatik/ajuste.ts` | pasos, `esSinUso`, mensajes, traída en 0, `textoFinalizar` | — |
| `lib/zomatik/ajuste-servidor.ts` | `espera`, 6.1, 6.3, avisos | — |
| `lib/zomatik/eliminar.ts` (nuevo, puro) | `puedeEliminarse`, `motivoEliminar`, mensajes | `npEditable` |
| `lib/zomatik/eliminar-servidor.ts` (nuevo) | 5.6 y 5.7 | `edicion-servidor.ts` |
| `lib/zomatik/np-robot.ts` | 5.3, `LlaveEliminar`, opción `borrarNp` | `leerNpParaTraer` |
| `lib/zomatik/web.ts`, `cliente.ts` | 5.5 | `rutaLecturaNp`, `navegadorLecturaNp`, `ofARemitir` |
| `lib/zomatik/z1-servidor.ts` | `pasadaZ1` (4.5) y texto del problema con `espera` | `conEdicion` |
| `lib/zomatik/z1-cliente.ts`, `np-cliente.ts` | `espera`, chips, `paraResolver`, `resolverAMano` con `dejarSaldo`, `eliminarNpSinUso`, `diferida` | — |
| `app/api/zomatik/np/route.ts`, `np/procesar/route.ts`, `remito/route.ts` | acción `eliminar`, `continuarRemitos`, recuperación y automático; `espera`, `dejar_saldo` | — |
| `components/zomatik/np-bloque.tsx`, `np-cancelar.tsx`, `np-llave.tsx`, `components/dispatch-scheduling.tsx`, `components/despacho/despacho-tablero.tsx` | Textos y diálogos | — |
| `lib/__tests__/zomatik-eliminar.test.mjs` (nuevo, script `test:zomatik-eliminar`), los demás de la 9, `lib/__fixtures__/zomatik-eliminar/` (README con REAL/ARMADO) | Sección 9 | — |
| `docs/migracion-loop/zomatik.md` | Sección nueva con el resumen de A, B y C | Sección 29 |

No se tocan: `z1.ts`, `z1-robot.ts`, `np-traer-servidor.ts`, `np-aviso-saldo.ts`, el trigger del despacho, funciones SQL.

---

## 8. Base de datos y datos ya cargados

**Sin migración.** `zomatik_np.paso`, `zomatik_np_ajustes.paso` y `mensaje` son texto libre; los estados y tipos usados ya
están en sus CHECK. La llave es una fila de `integraciones`. El código anda igual con cualquiera de las migraciones
opcionales (edición, fibra) sin correr: todo lo nuevo que lea esas columnas usa las mismas vueltas 42703.

Llave (la corre Bautista, **después** de la prueba con la 9002; la planta va por uuid, no hay `plant` de texto acá):

```sql
-- Prender
INSERT INTO integraciones (clave, valor, conectado_por, actualizado)
SELECT 'np_eliminar_sin_uso:' || id, 'si', 'Bautista', now() FROM plants WHERE code = 'HUD'
ON CONFLICT (clave) DO UPDATE SET valor = 'si', actualizado = now();
-- Apagar
DELETE FROM integraciones WHERE clave = 'np_eliminar_sin_uso:' || (SELECT id FROM plants WHERE code = 'HUD');
```

Consulta previa (solo lectura): ¿ya salieron remitos parciales del robot? Tiene que dar al menos una NP; si no da ninguna,
no remitir el caso real sin capturar antes el formulario.
```sql
SELECT n.numero, n.m3, count(*), sum(r.m3) FROM zomatik_remitos r JOIN zomatik_np n ON n.id = r.np_id
 WHERE r.remito_estado = 'ok' GROUP BY 1, 2 HAVING count(*) > 1;
```

| Dato de hoy | Qué pasa |
|---|---|
| Adicional `ok` sin usar de un pedido **activo** | Queda. Si no se usa, al finalizar es `np_sin_uso` |
| Adicional `pendiente`/`error` sin grabar, pedido activo con NP ajena y lo despachado ≤ la NP | La próxima pasada la anula (queda diferida). Una cortada en Grabar no se toca |
| `np_sin_uso` en revisar (9002) | Igual; suma el botón. Con la llave prendida la toma la pasada |
| `devol_a_mano` en revisar (9001) | Igual; el diálogo suma «Dejar el saldo y remitir» |
| `adicional_a_mano` en revisar | Igual; `asegurarNpDespachada` no actúa si el pedido ya tiene ajuste |
| Pedidos completos ya remitidos | No se tocan (4.4, punto 2) |
| NP vaciadas en $0 | No se tocan |

**Vuelta atrás:** deploy del commit anterior. No queda nada que el código viejo entienda mal: las NP `eliminar_enviado` quedan
en "revisar"; `saldo_con_factura` es un `nada` (el remito sale); las diferidas vuelven a crear su adicional en la pasada; un
`np_sin_uso_fallo` se ve como "Remitir sin ajustar". Antes de volver atrás,
`SELECT numero, estado, paso FROM zomatik_np WHERE paso IN ('eliminar_enviado', 'eliminar_dudosa')` (tiene que dar 0 filas).

### Orden de publicación

Tres commits separados, en este orden, en la misma rama: **C**, **A**, **B**.
1. Tests + `tsc` + build. Revisor. Bautista prueba en preview las pantallas (sin tocar botones que escriban: usa la base real).
2. Consulta previa de arriba.
3. Publicar. C y A quedan andando; B, apagado.
4. El caso real: «Dejar el saldo y remitir» en la 9001, mirando Zomatik (6.2). Tiene que salir el RM2 de 38,5.
5. Con Bautista mirando: «Eliminar en Zomatik» en la 9002. Guardar la respuesta (recorte de Actividad) y pasar los fixtures a
   REAL.
6. Prender la llave en Hudson; una semana después, Canning.

---

## 9. Tests

`node --test` con los scripts de siempre. Nombres con "30/11".

**A — `zomatik-np.test.mjs`:** `necesitaAdicional` (pedido/cubierto/despachado; activo: 50/46/46 → 0, 50/46/46,001 → 0,
50/46/46,5 → 4, 46/46/46,4 → 0; completo: 50/46/47,5 → 1,5, 46/46/46,4 → 0; sin ajena → 0; cancelado → 0). Plan: saldo 20 de
24 sin despachar → `usar` 20, `crear` vacío, `diferida` 4; segunda pasada con uso ajeno 46 y pedido 50 → nada nuevo;
despachado 48 → crea 4 adicional; ya con la pendiente de 4 → ni anula ni crea; pendiente y despachado baja a 40 → anula;
editable → `editar`, no difiere; ajena + propia editable → edita la propia; NP propia → crea ya (sin cambios); proyecto sin
tope → crea ya; proyecto con tope en el alta → las dos; completo con ajena: exacto, y la pendiente de 4 pasa a 1,5.
`despachadoLibre` resta las fotos. **Actualizar a propósito:** "plan: reprogramar…" (`:870`) y `VACIO` (suma `diferida: 0`).

**A — `zomatik-np-servidor.test.mjs` / `-traer`:** B1 (`:502`): el segundo queda con 2 reservados, `creadas 0`, diferida 6;
carrera con 0 reservado → NP por el total; traída 25 con pedido 30 (`-traer:863`): `creadas 0`, diferida 5, y con 26
despachados la pasada crea 5. Vendedor: sale el de `created_by`; nombre repetido → null. `asegurarNpDespachada`: no-op con
ajuste, con todo remitido y sin ajena; completo crea exacto; NP `error` → `espera` con el mensaje. `estadoPedidos.diferida_m3`.
Modo duro: el control no bloquea con la ajena `ok`.

**A — `zomatik-ajuste` / `zomatik-z1`:** completo con la adicional pendiente y despacho en ella: `POST`/pasada no arman remitos
ni ajustes; el gate **espera** (nunca libre) y no queda `revisar`; al pasar a `ok`, `continuarRemitos` arma los dos (46 + 4, el
camión partido junto) y salen. Adicional en error sin despacho encima: no hace esperar. Activo de varios días: sale lo que
entra y el resto al día siguiente, sin repetir despachos. Sin NP ajena: todo como hoy.

**B — `zomatik-eliminar.test.mjs`:**
- `puedeEliminarse`: un caso por condición (1–10), en los dos `desde`, y el de la 9002 que pasa.
- `rutaEliminarNp`: acepta la exacta; rechaza otro N, POST, sin motivo, motivo sin la marca, `&x=1`, `&` codificado, `+`,
  `?descripcion` antes que `codigo`, mayúsculas, doble `codigo`, `borrar_remitos`, `borrar_pedidosdevolucion`; con `borrar =
  false` rechaza la de borrar. **Ningún otro grupo** (`rutaPermitida`, Np, Z1, Ajuste, LecturaNp) acepta `borrar_pedidos`.
- Navegador: el permiso vale para una llamada y una vez; otra NP que la de la llave → no arranca; sin llave → no arranca.
- `borrarEnListado`: exacto, otro número, otro código, sin el ícono. `opcionSeleccionada`: 1, 0, ninguna.
- Lectura: un caso por control de 5.2 (cada uno: **0 GET de borrar**), comprobantes ilegibles, otra sucursal, pendiente menor,
  renglón de más, fibra.
- Servidor: orden exacto (lee → bloquea → relee → Actividad → GET → verifica); el GET **una** sola vez siempre; CAS perdido →
  0 GET; un pedido la reserva antes del bloqueo → 0 GET; después → `zomatik_np_reservar` da 0; Actividad falla → 0 GET y
  desbloquea; timeout del GET + `no_esta` → eliminada; timeout + sigue → `_FALLO` y mail; timeout + ilegible → `revisar`, y la
  recuperación **lee y no manda** (6 veces → `eliminar_dudosa` + un mail); corte entre bloquear y GET → la recuperación la
  devuelve a `ok` sin mandar; poco tiempo → no manda.
- Llave: sin fila, valor distinto o error → el automático no abre Zomatik; botón con la llave apagada → sí, solo esa NP;
  operario → 403; número equivocado → 400; una por pasada; con remitos sin hacer (condición 10) queda igual, sin `_FALLO`;
  `_FALLO` no se reintenta solo.
- Cancelado: llave apagada → vacía como hoy; prendida → elimina; no cumple → vacía; mandado y dudoso o sigue → **no** vacía, ni
  en la pasada siguiente; vaciado cortado → sigue el vaciado; "dejar pendiente" → no se toca.
- `revisarNp` bloqueada mientras se elimina.

**C — `zomatik-ajuste.test.mjs`:** caso demo (sección 10); de menos → `nada`, OF y remito en la misma pasada, un mail a Juan, 0 a
Bautista; `m3` y uso sin tocar; `npsConSaldo` la trae con 7,5; `pendienteEsperado` 46; pedido siguiente por 5 sobre esa NP →
pendiente 7,5 y otra vez saldo 2,5; por 7,5 → `nada`, sin saldo; solo fibra con factura → sale; exceso → `adicional_a_mano`
(sin cambios); traída en 0 → `nada`; `dejar_saldo` en `devol_a_mano` sí, en otro paso 409; «Ya hice la devolución» igual; DEVOL
hecha sin avisar + dejar saldo → frena por el pendiente. `np_sin_uso` + remito de la otra NP → sale y el chip muestra el RM2.
**Actualizar a propósito:** "con factura (12.3, fase 1)" (`:947`): pasa a C, y su parte de «Ya hice la devolución» se prueba
con la fila sembrada en `devol_a_mano`; el chip de `:1106` (la fila lleva `paso: "np_sin_uso"`); los textos de `textoFinalizar`.

Además: `test:zomatik`, `-np`, `-z1`, `-ajuste`, `-edicion`, `test:seguridad`, `test:pantallas` pasan; `tsc` sin errores nuevos
en los archivos tocados; build con `--webpack`. Un test que necesite otro cambio de expectativa: frenar y consultar.

---

## 10. Criterios de aceptación (números del caso demo)

1. **A.** Pedido de 50 vinculado a la 9001 (46): reserva 46, **0** NP nuevas, aviso "Faltan 4 m³…". Con 38,5 despachados y
   finalizado, en Zomatik **no** existe una adicional.
2. **A.** El mismo pedido con 48 despachados: en ≤ 10 min sale **una** NP2 por 4, con el vendedor de quien programó. Completo
   en 50: remitos 46 + 4 (el camión partido). Finalizado en 47,5 sin que hubiera salido: sale una por 1,5; si ya había salido
   por 4, el ajuste la deja en 1,5.
3. **A.** Pedido nuevo de 50 con "NP nueva": una NP por 50, como hoy. NP propia que crece 8 → 9: Canning edita; Hudson,
   adicional en el momento, como hoy.
4. **A.** "Finalizar" con la adicional sin salir: "Falta una NP adicional…", ningún ajuste en `revisar`, y los remitos salen
   solos cuando la NP está.
5. **B.** 9002: con la llave **apagada**, un gerencial toca «Eliminar en Zomatik», escribe 9002 y confirma. Desaparece del
   listado de Zomatik; en la base `anulada`, uso inactivo con foto 0, ajuste `nada`, y en Actividad quién, motivo y las dos
   entradas (antes y después). Un solo GET. La 9001 no cambia.
6. **B.** Con un remito, una factura, otra cantidad, sin marca, otro cliente o un comprobante ilegible: no se manda nada y
   sigue en revisar con el motivo.
7. **B.** Llave apagada: ninguna pasada pide `borrar_pedidos.php`.
8. **C.** 9001: «Dejar el saldo y remitir» → OF de 38,5 y RM2 de 38,5 contra la 9001. En la base la NP sigue en 46, aparece en
   «NP con saldo» con **7,5** y se ofrece al programar otro pedido del mismo cliente y del mismo hormigón. En Zomatik quedan 7,5
   pendientes.
9. **C.** Un caso nuevo igual no frena: sale solo, con **un** mail a Juan.
10. **C.** La 9002 en `np_sin_uso` no frena el RM2 ni tapa su número en el chip.
11. Operario: no ve ni puede usar ninguno de los botones nuevos. Ningún texto, respuesta ni `mensaje` lleva montos.

---

## 11. Riesgos

| Riesgo | Cómo se cubre |
|---|---|
| Borrar una NP que no era | Marca + número + código + cliente + cantidad + sin comprobantes + pendiente = total, releído; ruta atada a N; un GET |
| Alguien remite o factura a mano en los segundos entre leer y borrar | Ventana de segundos; no se puede cerrar desde afuera. Automático: solo con todo remitido. **No sabemos si Zomatik rechaza borrar una NP con comprobantes** (no se prueba con una real) |
| Se reabre el pedido justo al eliminar | Relectura con la NP bloqueada; si igual pasa, la NP queda `anulada` y `sincronizarPedido` genera otra |
| Borra y se corta antes de guardar | `eliminar_enviado` + recuperación de solo lectura |
| La adicional diferida sale tarde o con error y el remito completo espera | Pasada cada 10 min + mail de error; "Generar NP ahora" y sigue solo |
| Cambia la lista de precios entre programar y la adicional | Sale con la vigente, como cualquier NP nueva junto a una NP con saldo |
| Quedan saldos sin decidir | A la vista en «NP con saldo»; cada pedido nuevo del cliente avisa |
| El remito parcial cierra el pendiente en Zomatik ('DEJAR') | Consulta previa y mirar el primero; si no coincide, el siguiente remito frena |
| Turno del robot ocupado por el automático | Va al final de la pasada, una por vez y con tiempo mínimo |

## 12. Decisiones para Bautista (con recomendación)

1. **NP de proyecto sin uso:** no sabemos si al eliminarla el saldo vuelve al proyecto. **Recomendación:** no eliminarlas
   con el robot; quedan en revisar, como está en la spec.
2. **Cancelado con «Sí, cancelarla»:** con la llave, eliminar en vez de vaciar (5.8). **Recomendación:** sí, con la misma
   llave y después de probar la 9002. Las "pendientes por lluvia" no se tocan.
3. **NP propia que crece en Hudson** (sin `editar_activo`): hoy saca la adicional en el momento y se mantiene.
   **Recomendación:** dejarlo y prender `editar_activo` en Hudson, que lo resuelve mejor.

## 13. Desvíos de la implementación (mandan sobre lo de arriba)

Del obrero:
1. **`sincronizarPedido` también respeta «ajuste empezado» o «todo remitido»** en un pedido completo (4.4 lo pedía solo en
   `asegurarNpDespachada`): si no, «Generar NP ahora» en un pedido viejo con `adicional_a_mano` crearía otra NP.
2. **Cierre de la eliminada:** usos → ajuste → NP (5.7 decía usos → NP → ajuste): un corte en el medio lo termina la
   recuperación.
3. **Chip «NP sin uso»:** si el remito está en error sigue rojo (no baja a «aviso»).
4. **`manage_remitos.php` en el grupo de eliminar:** solo los 8 parámetros conocidos, cada uno una vez.
5. **Lógica de las rutas en funciones probables:** `prepararParaRemitir`, `procesarYSeguir` y `pedirEliminar`.
6. **«Zomatik no la eliminó»:** mail también cuando no hay ajuste (pedido cancelado); al texto de Zomatik se le sacan los montos.
7. **Pedido completo con la llave de remitir apagada:** no dice `espera` ni crea la adicional (se remite a mano, ver 14).
8. **Pedido completo con una NP de proyecto sin grabar:** no se toca, como antes.
9. **Números completos** en los mensajes (la spec los abrevia con «…»).
10. **NP traída en 0 m³:** tampoco se abre en Zomatik si solo cambia la fibra.

Los datos del caso son inventados. La NP sin uso es la 9002 en la spec y en las pruebas de A y C; en las de B es la 5902,
porque el robot solo toca números de la serie de REBUCRET (1000 a 5999).

Del revisor:
11. **La fila «sin uso» tiene que seguir en revisar** (`ajusteId`, también en la relectura con la NP bloqueada): si un
    gerencial la resuelve mientras se lee Zomatik, no se manda nada. Con la NP en `eliminar_enviado`, «Dejarla pendiente» y
    «Ya la eliminé» contestan «Se está eliminando…».
12. **Lo despachado** para la adicional es la suma de los despachos (no de prueba), no `dispatched_m3`.
13. **La adicional que sale por «revisada» o «sincronizar»** también sigue con los remitos (`procesarYSeguir`).
14. **Fuera de la ventana, nada solo** (`fueraDeVentana`): un pedido completo al que le falta remitir algo y NADA de eso lo va
    a remitir el sistema (llave apagada, o todo de antes de prenderla o de hace más de 7 días) se remite a mano. Ahí no se
    crea, anula, genera ni remite nada, tampoco al quedar buena su adicional. Con algo de estos días sin remitir (varios
    días) sigue: sale lo de estos días y lo viejo no. Quedan los 3 días de la noche y los 7 de `prepararRemitos` de siempre.
    «Generar NP ahora» y «Ya la vacié: generar otra» contestan qué hacer a mano (`MSJ_OTRA_A_MANO`), salvo una NP cortada en
    Grabar, que se busca por la marca. «Ya la vacié» de un pedido ya remitido o con el ajuste empezado la anula y contesta
    que no se genera otra (`MSJ_SIN_OTRA`).
15. **`eliminarSinUso`** mira primero las que hace más que no mira (`updated_at`): 20 que nunca pasan no tapan a las demás. Se
    marca al mirarla, antes de nada (también con el robot ocupado, sin tiempo, si cambió o si falla).
16. **Pedido cancelado:** si leer para eliminar se llevó el tiempo, el vaciado no arranca (`paso vaciar_directo`): lo hace la
    próxima pasada sin volver a probar. (5.8 decía que con `sin_tiempo` seguía.)
17. **`resuelto_por` y `resuelto_motivo`** en la recuperación: los de quien la mandó a eliminar.
18. **Aviso de la espera** (`avisarAdicionalesQueEsperan`, al final de la pasada de la noche): un solo mail a Bautista con hasta
    5 pedidos completos que llevan más de 2 días esperando su adicional, una vez por pedido. Solo esperas anotadas en
    Actividad con este código (`adicional_espera`): nada de pedidos de antes. Solo lee y avisa; nunca hace fallar la pasada.
