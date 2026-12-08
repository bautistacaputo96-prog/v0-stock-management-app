# Aviso de remito R / X distinto de lo habitual (03/12/2026)

Estado: **propuesta**. Rama `feat/aviso-remito-rx` (desde `origin/main` 6de4331). **Sin cambios de base.**
Convive con `feat/np-varios-articulos` (spec `2026-12-03-np-varios-articulos.md`, otra rama): ver sección 12.

---

## 0. El caso y qué hay hoy

Una obra del **cliente A** tenía 15 pedidos R (con factura) y un proyecto PRO (R) en Zomatik. Quien programó eligió X en un
pedido con «NP nueva»: salió NP2 de lista y remito RM2. Hubo que rehacerlo en Zomatik.

Relevado en el código:

| Dónde se elige / cambia R/X | Archivo | Qué controla hoy |
|---|---|---|
| Formulario del pedido (alta y edición), botones «R · con factura / X · sin factura» | `components/dispatch-scheduling.tsx` ~1754 | Solo que haya uno (06/11). Por defecto, `construction_sites.remito_tipo` o `clients.remito_tipo` («siempre con/sin factura»). El pedido se graba **desde el navegador** (`insert`/`update` de `scheduled_dispatches`, ~793 y ~870) |
| «¿Qué NP?» › NP con saldo / traída | `np-pregunta.tsx` → `onSaldo` (~1515) | Pone el R/X de la NP **solo si el formulario no tiene** |
| «¿Qué NP?» › de un proyecto | `onProyecto` (~1510) | **No toca el R/X** (un proyecto PRO2 queda con el R de la obra) |
| Bloque de la NP › «Buscar» (traer) | `np-bloque.tsx` → `traerNp` | Con R/X en el formulario, **rechaza** `otro_remito` («Es NP2 (remito X) y el pedido dice R.»). Sin R/X, toma el de la NP |
| Bloque › NP de la lista con saldo, «Usar esta NP» del aviso | `np-bloque.tsx` ~344 | Pone el R/X de la NP solo si no hay. **Si hay otro, no avisa** |
| Bloque › «NP de un proyecto» | robot (`np-robot.ts` ~582) | La NP sale con el comprobante **del proyecto** (PRO → NP, PRO2 → NP2), diga lo que diga el pedido |
| Servidor de la NP | `npUsable`, `planificarNp` | No miran R/X. Cambiar el R/X de un pedido con NP no cambia la NP |
| Remito a Zomatik (Z1) | `planificarRemitos` (`z1.ts` 139) | **Frena** el despacho cuyo R/X no coincide con la NP («no coincide con ninguna NP del pedido») |
| Entrega (despacho en tres columnas) | `components/despacho/entrega-dialog.tsx` | El tipo lo resuelve la base (`remito_tipo_para`: pedido > obra > cliente > día). «Cambiar solo en este remito» (solo `programacion.editar`) lo cambia **sin pedir motivo**; Actividad dice «cambiado solo en este remito» |
| Historial de despachos (corregir un despacho) | `dispatch-history.tsx` → `editar_despacho` | Cambia el R/X de un despacho ya hecho |
| Avisos aceptados en Actividad | `registrar_despacho` (`aviso_remito`, texto libre) | «Aviso de remito aceptado: salta mucho» (`TEXTO_AVISO`, `lib/despacho.ts`) |
| Patrón de «historial de la obra» | `lib/fibra-aviso.ts` + `buscarAvisoSinFibra` (~1148) + diálogo (~2041) | Pedido sin fibra: mira los últimos 5 de la obra, pregunta antes de guardar, consulta con tope de 5 s |

`zomatik_proyectos.comprobante` guarda `PRO` / `PRO2` (sale del prefijo del número, `parseo.ts` 601). La tabla no la lee
el navegador: va por `GET /api/zomatik/np/proyectos`, que hoy **no devuelve** el comprobante.

## 1. Objetivo

Que el sistema avise cuando el R/X de un pedido (o de un remito) no coincide con lo que corresponde a esa obra (proyecto,
marca de la obra o del cliente, o lo que vienen siendo sus pedidos), y que para seguir haya que escribir el motivo, que
queda en Actividad con quién lo confirmó.

## 2. Alcance

1. **Programación, al guardar** (alta y edición): control del R/X con dos niveles (sección 5.1).
2. **«¿Qué NP?» › de un proyecto**: el pedido toma el R/X del proyecto.
3. **Entrega**: «Cambiar solo en este remito» a un tipo distinto del resuelto pide motivo; si el pedido tiene NP de otro
   comprobante, lo dice.
4. El motivo y el aviso quedan en la entrada de Actividad que ya existe (alta/edición del pedido, o el despacho).

## 3. Fuera de alcance

- Control en el servidor (decisión D4).
- Despacho con «pregunta» (pedido sin R/X, ni obra ni cliente): desde el 06/11 el pedido siempre tiene R/X; quedan
  pedidos viejos. Sin cambio.
- Historial de despachos (`editar_despacho`): corrige un papel ya emitido; sin aviso.
- Fichas de cliente y obra («siempre con/sin factura»): sin cambio.
- Que el bloque de la NP ponga el R/X al elegir un proyecto o una NP de la lista (lo cubre el control al guardar).
- Cambiar la NP de un pedido cuando cambia su R/X (hoy no se hace; el aviso lo dice).
- Pantalla vieja del plantista (`plantista-view.tsx`): no deja elegir tipo.

## 4. Decisiones

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| D1 | **Tipo esperado**, de la fuente más específica que dé un tipo: (1) proyecto abierto de la obra → (2) obra «siempre R/X» → (3) historial de la obra → (4) cliente «siempre R/X» → (5) historial del cliente. Se compara solo contra la primera que da tipo | El proyecto define el comprobante de la NP; la marca de obra/cliente es una decisión explícita; el historial es costumbre | Solo historial (ignora el proyecto, que es lo que rompió el caso). Historial de **despachos** en vez de pedidos: los despachos tienen cambios manuales y los viejos tienen el tipo deducido del número |
| D2 | **Historial**: últimos 10 pedidos con `remito_tipo` cargado (no cancelados, sin el que se edita, las dos plantas), por llegada programada y después carga. Predomina un tipo si hay **≥ 4** y ese tipo es **≥ 80 %** (10 → 8, 5 → 4, 4 → 4). Obra con **menos de 4** → se pasa al cliente (todas sus obras). Obra con 4 o más **sin** predominio → no se avisa (obra mixta: no se mira el cliente). `remito_tipo` null no cuenta | El 80 % y la ventana de 10 son lo que pidió el dueño. Mínimo 4: hay obras mixtas; 2 o 3 pedidos iguales es casualidad | Mínimo 2 como la fibra (demasiados avisos). Ventana por fecha (obras con poco movimiento quedan sin historial) |
| D3 | **Dos niveles.** **Frena** (no deja guardar, sin opción de motivo) cuando la **NP** del pedido es de otro comprobante: la NP con saldo elegida, el proyecto elegido en el bloque, o (al editar) la NP vigente del pedido. **Confirmar con motivo** en los cinco casos de D1 | Con la NP de otro comprobante Zomatik no puede remitir: Z1 frena el remito siempre (`z1.ts` 139) y «Buscar» ya rechaza `otro_remito`. Dejarlo pasar con motivo es garantizar un remito a rehacer | Todo confirmable con motivo (lo literal del pedido): **a decidir por el dueño** (sección 13). Si lo prefiere, es una constante (`FRENA_NP_DISTINTA = false`) y el caso pasa al diálogo con motivo |
| D4 | **Solo en pantalla.** Sin control en el servidor | El pedido se graba desde el navegador (no hay API de guardado). El error caro (remito en Zomatik) ya tiene control en el servidor: Z1 y `otro_remito` | Trigger en `scheduled_dispatches` o API de guardado (rehace el guardado del pedido, migración, choca con `feat/np-varios-articulos`). Exigir motivo en `registrar_despacho` (migración de una función de ~400 líneas por un texto) |
| D5 | **Motivo solo en Actividad**, en la misma entrada del alta/edición del pedido (claves `Aviso de remito aceptado` y `Motivo del remito`) o en `aviso_remito` del despacho (ya existe). Quién: `user_name` de Actividad (`currentUserName()`) | Sin migración. Es lo que ya se hace con el aviso del número de remito | Columna nueva en `scheduled_dispatches` / `dispatches` (nadie la leería fuera de Actividad) |
| D6 | **Al editar**: el nivel «confirmar» corre solo si cambió el R/X efectivo; el nivel «frena» solo si cambió el R/X **o** la NP elegida | No trabar la edición de un pedido viejo (cambiar la hora) por algo que ya estaba | Controlar siempre |
| D7 | «¿Qué NP?» › de un proyecto **pone** el R/X del proyecto (PRO → R, PRO2 → X), pise lo que haya | Es la primera pregunta del alta; la NP va a salir con el comprobante del proyecto | Tocar `np-bloque.tsx` para hacer lo mismo abajo: choca con la otra rama; lo cubre el «Cambiar a …» del control |
| D8 | **Entrega**: solo «Cambiar solo en este remito» a un tipo **distinto** del resuelto pide motivo. Si elige el mismo que el resuelto, vuelve al origen resuelto (no queda «manual») | Es el único lugar donde el plantista cambia el R/X del pedido | Avisar también con «pregunta» (sección 3) |

Las fuentes del pedido miran **las dos plantas** (la obra es la misma). No hay filtro por planta: Rebucret identifica la
planta por `plant_id` (uuid de `plants`), y el R/X es de la obra/cliente, no de la planta.

## 5. Comportamiento

### 5.1 Programación, al guardar (`handleSave`)

Después de «Falta elegir R o X» y de la fibra, antes del cartel de vincular. `elegido` = el R/X efectivo
(`form.remito_tipo || selectedSite?.remito_tipo || selectedClient?.remito_tipo`).

1. Si ya se confirmó esta misma combinación (ref `remitoConfirmado`, clave
   `obra|cliente|elegido|eleccion.tipo|proyecto_codigo|np_id`), sigue.
2. Con `setSaving(true)`, en paralelo y con tope de 5 s cada una (como `buscarAvisoSinFibra`):
   - `GET /api/zomatik/np/proyectos?client_id=&site_id=` (ahora con `remito` por proyecto);
   - pedidos de la obra: `scheduled_dispatches` `select id, status, remito_tipo, scheduled_arrival_time, created_at`
     `.eq(construction_site_id).neq(status, cancelled).not(remito_tipo, is, null)` ordenado, `limit 11`;
   - pedidos del cliente: lo mismo con `.eq(client_id)` (se usa solo si la obra tiene menos de 4);
   - si la elección es «saldo»: `cargarNpSaldos({ clientId })` para el `remito` de esa NP (si no está, el de
     `npDialogo.nps` por `comprobanteDeNumero`).
   Si una consulta falla o tarda, esa fuente no cuenta (el guardado sigue). Nunca frena por un error de red.
3. `avisoRemitoPedido(...)` (pura, 6.1) devuelve `null`, `{ nivel: "frena", ... }` o `{ nivel: "confirmar", ... }`.
4. `null` → sigue. Si no → diálogo (5.2) y `return` (no guarda).
5. Al guardar con aviso aceptado:
   - alta: `logActivity` del pedido suma `"Aviso de remito aceptado": aviso.corto` y `"Motivo del remito": motivo`;
   - edición: `logCambio({ ..., extra: { mismas dos claves } })`; si devuelve `false` (sin otros cambios), un
     `logActivity({ action: "editar", entity: "pedido", ... })` con esas dos claves.
6. `remitoConfirmado` y el aviso aceptado se limpian al abrir el formulario (junto a `sinFibraConfirmada.current = null`,
   ~598 y ~643).

### 5.2 Diálogo (copiar el de «Pedido sin fibra», ~2041)

- **confirmar**: título, texto, `CampoMotivo` (`components/motivo.tsx`, `motivoValido` ≥ 5 caracteres). Botones:
  «Cambiar a {esperado}» (principal: pone `form.remito_tipo`, cierra, toast, **no guarda**) y «Guardar con {elegido}»
  (deshabilitado sin motivo: guarda el aviso y el motivo en refs, cierra y llama `handleSave()`).
- **frena**: título y texto, sin motivo. Botones «Cambiar a {de la NP}» (principal, igual que arriba) y «Volver».

### 5.3 «¿Qué NP?» › de un proyecto (D7)

`onProyecto` (~1510): además de cliente y obra, `remito_tipo: p.remito` si viene. `ProyectoAlta` suma
`remito?: "R" | "X" | null`.

### 5.4 Entrega (`entrega-dialog.tsx`)

- `elegirTipo(t)`: si `!sinDefinir && t === resuelto.tipo` → `origenTipo = resuelto.origen` (D8).
- En `despachar`, después de `validarEntrega` y **antes** del aviso del número: si `form.origenTipo === "manual"` y
  `form.tipo !== resuelto.tipo` y no se aceptó → bloque ámbar (mismo estilo que el aviso del número, ~486) con el texto
  de `avisoTipoDespacho` (6.2), `CampoMotivo` y botones «Sí, va {tipo}» (deshabilitado sin motivo) y
  «Dejar {resuelto}» (`noCambiar()`).
- Aceptado: `armarPayloadDespacho` recibe `avisoTipo` (texto corto + motivo) y arma
  `aviso_remito = [TEXTO_AVISO[aviso.clave], avisoTipo].filter(Boolean).join(" · ")`. Sin aviso del número, solo el
  del tipo. Así sale en Actividad como `Aviso de remito aceptado: …` (la base no cambia).
- El estado del aviso de tipo y el motivo se limpian al abrir, en `elegirTipo` y en `noCambiar`.
- El toast final ya dice «aviso de remito aceptado (queda en Actividad)»: que salga también con el aviso de tipo.

## 6. Funciones puras (`lib/remito-aviso.ts`, nuevo; patrón `lib/fibra-aviso.ts`)

### 6.1 Pedido

```ts
export const REMITO_AVISO_ULTIMOS = 10
export const REMITO_AVISO_MINIMO = 4
export const REMITO_AVISO_PROPORCION = 0.8
export const FRENA_NP_DISTINTA = true            // D3 (lo decide el dueño)
type Tipo = "R" | "X"

/** PRO → R, PRO2 → X (por `comprobante`; si falta, por el prefijo del número). null si no se sabe. */
export function remitoDeProyecto(p: { comprobante?: string | null; numero?: string | null }): Tipo | null

/** Tipo que predomina en los últimos pedidos (sin cancelados, sin `excluirId`, sin tipo null), o null. */
export function tipoPredominante(previos, excluirId?): { tipo: Tipo; n: number; total: number } | { tipo: null; total: number }

/** D1: la primera fuente que da tipo. `fuente`: "proyecto" | "obra" | "historial_obra" | "cliente" | "historial_cliente". */
export function tipoEsperado(o: {
  proyectosObra: { numero: string; obra: string | null; remito: Tipo | null }[]   // los `de_la_obra` abiertos
  obraTipo: Tipo | null; clienteTipo: Tipo | null
  pedidosObra: PedidoPrevio[] | null; pedidosCliente: PedidoPrevio[] | null; excluirId?: string | null
}): { tipo: Tipo; fuente: ...; detalle } | null

export function avisoRemitoPedido(o: {
  elegido: Tipo
  esperado: ReturnType<typeof tipoEsperado>
  /** NP que define el comprobante: la con saldo elegida, el proyecto elegido, o la vigente del pedido (al editar). */
  np: { tipo: Tipo; texto: string; clase: "saldo" | "proyecto" | "vigente" } | null
  /** La elección es «NP nueva» (suma la línea de «sale de lista» en el aviso del proyecto). */
  npNueva?: boolean
  edicion?: { cambioTipo: boolean; cambioNp: boolean }   // D6; ausente = alta
  clienteNombre?: string | null
}): { nivel: "frena" | "confirmar"; titulo: string; texto: string; sugerido: Tipo; corto: string } | null
```

- Proyectos de la obra con comprobantes distintos (uno PRO y otro PRO2) → esa fuente no da tipo (sigue a la siguiente).
- Proyecto sin `remito` (no se sabe) → no cuenta.
- Se evalúa primero `np` (frena) y después `esperado` (confirmar).
- `np` con `nivel: "frena"` solo si `FRENA_NP_DISTINTA`; si no, pasa como «confirmar» con el mismo texto + la línea del
  motivo.

### 6.2 Entrega

```ts
/** Texto del aviso y texto corto para `aviso_remito`. `origen`: de dónde salió el tipo resuelto. */
export function avisoTipoDespacho(o: { resuelto: Tipo; origen: "pedido" | "obra" | "cliente" | "dia"; elegido: Tipo; npNumeros: string[] }): { texto: string; corto: string }
```

`npNumeros`: los números de las NP vigentes del pedido (`np?.nps`, estados de `VIGENTES`, con número) cuyo comprobante
(`comprobanteDeNumero`) no es el elegido.

## 7. Textos exactos

`{R}` = «con factura (R)», `{X}` = «sin factura (X)»; se usa el del tipo que corresponde.

### Programación — confirmar con motivo

Título: **Remito distinto de lo habitual**

| Fuente | Texto |
|---|---|
| proyecto | `Esta obra tiene el proyecto {numero} «{obra}», que va {esperado}. Elegiste {elegido}.` Con «NP nueva» se suma: `Con NP nueva sale de lista y hay que rehacerla.` |
| obra | `Esta obra está marcada «siempre {esperado}». Elegiste {elegido}.` |
| historial_obra | `Esta obra va {esperado}: {n} de sus últimos {total} pedidos. Elegiste {elegido}.` |
| cliente | `{Cliente} está marcado «siempre {esperado}». Elegiste {elegido}.` |
| historial_cliente | `{Cliente} va {esperado}: {n} de sus últimos {total} pedidos. Elegiste {elegido}.` |

Debajo: `Si está bien, escribí por qué. Queda en Actividad.` · Motivo, ejemplo: `Ej: el cliente pidió esta entrega sin factura`.
Botones: `Cambiar a R` / `Guardar con X` (según el caso). Toast al cambiar: `Remito cambiado a R. Revisá y tocá Guardar.`
(Sin nombre de cliente: «Este cliente».)

### Programación — frena

Título: **El remito no coincide con la NP**

| Caso | Texto |
|---|---|
| saldo | `La NP {numero} es {de la NP} y el remito dice {elegido}. Cambiá el remito o elegí otra NP.` |
| proyecto | `El proyecto {numero} va {del proyecto}: su NP sale así. Cambiá el remito o elegí otra NP.` |
| vigente | `El pedido ya tiene la NP {numero}, {de la NP}. Con {elegido}, los remitos no entran en esa NP. Si de verdad cambia, avisale a un gerencial.` |

Botones: `Cambiar a {de la NP}` / `Volver`.

### Actividad (`Aviso de remito aceptado`, corto)

`proyecto {numero} es R; se eligió X` · `obra marcada siempre R; se eligió X` · `obra: 9 de 10 pedidos R; se eligió X` ·
`cliente marcado siempre R; se eligió X` · `cliente: 8 de 10 pedidos R; se eligió X`. Más la clave `Motivo del remito`.

### Entrega

| Origen | Texto |
|---|---|
| pedido | `El pedido dice {resuelto}. Este remito va {elegido}.` |
| obra | `La obra va siempre {resuelto}. Este remito va {elegido}.` |
| cliente | `El cliente va siempre {resuelto}. Este remito va {elegido}.` |
| dia | `Hoy se respondió {resuelto} para este cliente. Este remito va {elegido}.` |

Si hay NP de otro comprobante, se suma: `La NP del pedido es {numero}: este remito no va a pasar solo a Zomatik.`
Debajo: `Escribí por qué. Queda en Actividad.` · ejemplo `Ej: el cliente pidió este camión sin factura`.
Botones: `Sí, va X` / `Dejar R`.
`aviso_remito` (corto): `remito X y el pedido dice R · Motivo: {motivo}` («la obra dice», «el cliente dice», «la
respuesta del día dice»). Con el del número: `salta mucho · remito X y el pedido dice R · Motivo: …`.

Sin montos en ningún texto.

## 8. Archivos

| Archivo | Qué cambia |
|---|---|
| `lib/remito-aviso.ts` (nuevo) | 6.1 y 6.2 |
| `lib/__tests__/remito-aviso.test.mjs` (nuevo) | Sección 10 |
| `package.json` | `"test:remito-aviso"` (copia de `test:fibra-aviso`) |
| `app/api/zomatik/np/proyectos/route.ts` | Suma `comprobante` a los tres `select` y devuelve `remito: remitoDeProyecto(p)` en las dos respuestas (`todos=1` y por cliente) |
| `components/zomatik/np-pregunta.tsx` | Solo el tipo `ProyectoAlta` (`remito?`) |
| `components/dispatch-scheduling.tsx` | `buscarAvisoRemito()` (como `buscarAvisoSinFibra`); bloque en `handleSave` (5.1); refs y limpieza; diálogo (5.2) al lado del de la fibra; Actividad (5.1.5); `onProyecto` (5.3) |
| `components/despacho/entrega-dialog.tsx` | 5.4 |
| `lib/despacho.ts` | `armarPayloadDespacho` con `avisoTipo?` (compone `aviso_remito`) |
| `lib/__tests__/despacho.test.mjs` | Casos de `aviso_remito` combinado (la prueba de la línea 247 sigue igual) |

No se toca: `np-bloque.tsx`, `np-aviso-saldo.*`, `np-servidor.ts`, `np-traer-servidor.ts`, `z1*`, robots, migraciones.
Sin dependencias nuevas.

## 9. Base de datos

**Sin cambios de schema.** Ni tablas, ni columnas, ni funciones, ni datos.

- Lee: `scheduled_dispatches.remito_tipo` (desde el navegador, como la fibra), `construction_sites.remito_tipo`,
  `clients.remito_tipo` (ya en memoria), `zomatik_proyectos.comprobante`/`numero` (solo por la ruta, con
  `programacion.ver`), `zomatik_np.numero` (por `/api/zomatik/np/saldos` y el estado del pedido).
- Escribe: solo `activity_log` (entradas que ya se escriben, con dos claves más) y `aviso_remito` de `registrar_despacho`
  (campo existente).
- **Datos ya cargados:** no cambia nada. Los pedidos con `remito_tipo` null (anteriores a fase 3) no cuentan para el
  historial. Pedidos guardados antes con un R/X «raro» no se tocan ni frenan ediciones (D6).

## 10. Pruebas (`npm run test:remito-aviso`, más `test:despacho`)

1. `remitoDeProyecto`: `PRO` → R, `PRO2` → X, sin comprobante y número `PRO2 0001-…` → X, `PRO 0001-…` → R, otro → null.
2. `tipoPredominante`: 10 R → R 10/10; 8 R + 2 X → R; 7 R + 3 X → null; 3 R → null; 4 R → R 4/4; 5 con 4 R → R;
   nulls y cancelados no cuentan; `excluirId` no cuenta; con 11 se descarta el más viejo; orden por llegada y después carga.
3. `tipoEsperado`: proyecto PRO de la obra gana a historial X; dos proyectos PRO y PRO2 → sigue a la obra; obra marcada
   gana a historial; obra con 3 pedidos → usa cliente marcado y después historial del cliente; obra con 6 mixtos (3/3) →
   null (no mira el cliente); nada → null.
4. `avisoRemitoPedido`: elegido = esperado → null; cada fuente con su texto exacto (sección 7), con y sin `npNueva`; NP
   con saldo R y elegido X → frena; proyecto elegido PRO2 y elegido R → frena; vigente R y X al editar con `cambioTipo` →
   frena; vigente distinta sin cambios (`cambioTipo` y `cambioNp` false) → null; confirmar al editar sin `cambioTipo` →
   null; `FRENA_NP_DISTINTA = false` → «confirmar».
5. `avisoTipoDespacho`: los cuatro orígenes; con `npNumeros` suma la línea; `corto` exacto.
6. `armarPayloadDespacho`: solo número → `salta mucho`; solo tipo → `remito X y el pedido dice R · Motivo: …`; los dos
   → unidos con « · »; ninguno → sin `aviso_remito`.

## 11. Criterios de aceptación (preview)

1. Obra con 10 pedidos R, sin proyecto: pedido nuevo con X → «Esta obra va con factura (R): 10 de sus últimos 10
   pedidos. Elegiste sin factura (X).» «Guardar con X» no se habilita sin motivo. Con motivo guarda y Actividad del
   pedido muestra `Aviso de remito aceptado` y `Motivo del remito`, con el usuario de la sesión.
2. Mismo caso, «Cambiar a R»: el formulario queda en R, no guarda, toast.
3. Obra con proyecto PRO abierto vinculado y «NP nueva» con X: aviso de proyecto (confirmar, con la línea de «sale de
   lista»). Con «NP de un proyecto», ese proyecto y X: **frena** «El remito no coincide con la NP».
4. «¿Qué NP?» › proyecto PRO2: el formulario queda en X.
5. NP con saldo NP (R) elegida de la lista y el formulario en X: frena.
6. Obra nueva (0–3 pedidos con tipo) de un cliente con 9 de 10 X: elegir R → aviso del cliente.
7. Obra mixta (5 R, 5 X): ningún aviso.
8. Editar un pedido X de una obra R sin tocar el R/X (cambio de hora): sin aviso. Cambiar X → R o R → X contra lo
   habitual: aviso.
9. Sin red o con la ruta de proyectos caída: el pedido se guarda (sin esa fuente).
10. Entrega de un pedido R, «Cambiar solo en este remito» → X: pide motivo; despachado, Actividad del despacho dice
    `Aviso de remito aceptado: remito X y el pedido dice R · Motivo: …`. Volver a elegir R en «Cambiar» → sin aviso y
    sin «cambiado solo en este remito».
11. Ningún texto muestra montos. `npm run test:remito-aviso` y `test:despacho` pasan; `tsc` sin errores nuevos en lo
    tocado; `next build --webpack` bien (borrar `.next` después).

## 12. Riesgos y conocidos

- **D3 contradice lo literal** («no bloquea definitivamente») para la NP de otro comprobante. Si el dueño no lo acepta,
  `FRENA_NP_DISTINTA = false` y pasa a confirmar con motivo (el remito igual queda trabado en Z1).
- Avisos de más en clientes mixtos: umbral 80 % y mínimo 4. Si molesta, se ajustan las constantes.
- El control es del navegador (D4): una pestaña vieja o un cambio directo en la base lo saltean. El respaldo es Z1.
- Con «NP nueva» en una obra con proyecto se ven dos avisos: el ámbar del bloque (02/12) y el diálogo del R/X al guardar.
- Al elegir un proyecto o una NP de la lista **en el bloque**, el R/X no cambia solo: lo corrige el «Cambiar a …» al
  guardar.
- Dos a cuatro consultas más al guardar (en paralelo, tope 5 s).
- **Choque con `feat/np-varios-articulos`:** las dos ramas agregan un control en `handleSave` de
  `dispatch-scheduling.tsx`. Bloques separados, sin lógica cruzada: el que publique segundo resuelve un conflicto de
  texto. Esta rama no toca `np-bloque.tsx`, `np-aviso-saldo.*`, `np-cliente.ts` ni `np-servidor.ts`. `package.json`:
  una línea.

## 13. Para decidir el dueño

1. **D3:** ¿NP de otro comprobante (con saldo, proyecto elegido o la NP que ya tiene el pedido) **frena** o se confirma
   con motivo? Recomendado: frena (Zomatik no lo puede remitir).
2. **Umbral:** 8 de 10, mínimo 4 pedidos. ¿Va?
3. **Despacho con «pregunta»** (pedido viejo sin R/X): ¿también historial? Recomendado: no (casi no quedan).

## Desvíos (obrero, 03/12/2026)

Decisiones de la sección 13 tomadas como recomienda la spec: la NP de otro comprobante **frena**
(`FRENA_NP_DISTINTA = true`), umbral 8 de 10 con mínimo 4, y el despacho con «pregunta» no mira historial.

1. `avisoRemitoPedido` suma un parámetro opcional `frenaNpDistinta` (por defecto `FRENA_NP_DISTINTA`) para poder
   probar el caso `false` sin tocar la constante.
2. Texto corto para Actividad cuando la NP distinta pasa a «confirmar» (solo con `FRENA_NP_DISTINTA = false`; la spec
   no lo define): `NP elegida {numero} es R; se eligió X`, `proyecto elegido {numero} es R; se eligió X` y
   `NP del pedido {numero} es R; se eligió X`. El título sigue siendo «El remito no coincide con la NP».
3. Proyecto de la obra sin obra en Zomatik: el texto omite `«{obra}»` («Esta obra tiene el proyecto {numero}, que va …»).
4. NP con saldo elegida sin número: el texto dice «La NP elegida es …».
5. NP vigente al editar: se toma la primera vigente con número de otro comprobante que el elegido (si no hay, la
   primera con número). Las NP sin número todavía no cuentan (no se sabe su comprobante).
6. Entrega: elegir en «Cambiar solo en este remito» el mismo tipo que el resuelto, además de volver al origen
   resuelto (D8), cierra el selector (igual que «No cambiar»).
7. Toast al «Cambiar a …» en Programación: título `Remito cambiado a R.` y descripción `Revisá y tocá Guardar.`
8. Edición sin otros cambios (`logCambio` devuelve `false`): la entrada de Actividad lleva solo las dos claves del aviso.

## 14. Pedido distinto de lo habitual: descarga, bomba y obra (pedido del dueño, 04/12/2026)

Misma lógica de historial que el R/X (D2): últimos 10 pedidos **con el dato cargado**, sin cancelados ni el que se
edita, las dos plantas; predomina un valor con **≥ 4** pedidos y **≥ 80 %**. Obra primero; obra con menos de 4 → el
cliente (todas sus obras); obra con 4 o más sin predominio → sin aviso. El R/X sigue como está (secciones 1–13).
**Sin cambios de base.** Lee `scheduled_dispatches` (`metodo_descarga`, `bomba_la_pone`, `construction_site_id`,
`remito_tipo`) desde el navegador, como la fibra. Escribe solo claves nuevas en la entrada de Actividad que ya existe.

### 14.1 Comportamiento

- **Al elegir cliente y obra**, el formulario lee los últimos 50 pedidos de la obra y los últimos 50 del cliente (dos
  consultas, tope 5 s cada una; de ahí salen los 10 con cada dato). Si fallan, no hay avisos ni precarga.
- **Descarga** (`metodo_descarga`) y **quién pone la bomba** (`bomba_la_pone`, solo con bomba): si lo elegido no es lo
  habitual, caja ámbar chica debajo de los botones, apenas se elige. Al editar, solo si cambió respecto de lo guardado.
- **Al guardar**, después del control del R/X: si la descarga o la bomba siguen distintas, diálogo «Pedido distinto de
  lo habitual» con los textos, motivo (`CampoMotivo`, ≥ 5 letras) y botones «Cambiar a lo habitual» (pone los valores,
  no guarda, toast) / «Guardar así» (deshabilitado sin motivo). Lo aceptado se recuerda para esa combinación
  (obra|cliente|descarga|bomba) hasta cerrar el formulario. Sin historial leído, guarda sin preguntar.
- **Obra**: si los últimos 10 pedidos del cliente son ≥ 80 % de una obra (mínimo 4) y se elige otra (o una nueva),
  caja ámbar suave debajo de la obra. **No pide motivo** ni frena al guardar. Al editar, solo si cambió la obra.
- **Precarga (solo alta)**: al elegir la obra (con lo leído de la obra y del cliente), descarga, quién pone la bomba y
  R/X. Por campo: **lo habitual** si hay predominio (la misma regla del aviso: descarga y bomba, obra primero y después el cliente;
  R/X con D1, proyecto incluido), así nunca se precarga algo que avisa; si no hay predominio, el **último pedido** de
  la obra. Solo los campos que **nadie tocó**: marca por campo que ponen los botones (descarga, bomba, R/X), «¿Qué NP?»
  › proyecto o NP traída, el bloque de la NP (`onRemito`), los «Cambiar a …» de los avisos y «Repetir el último
  pedido». Al cambiar de obra, los no tocados se reemplazan (o se vacían si la obra nueva no tiene nada). El R/X: con
  la obra o el cliente marcados «siempre R/X», solo si lo habitual es distinto de la marca (por ejemplo, un proyecto
  PRO2); no se precarga si la NP elegida (saldo o proyecto) lo define. Línea chica debajo de la obra:
  `Propuesto según los últimos pedidos: descarga y R/X. Tomado del último pedido de esta obra (dd/mm): bomba.`
- **El R/X precargado no traba la NP**: mientras el R/X del formulario sea el precargado y nadie lo haya tocado,
  `NpBloque` recibe `remito = null` (no rechaza `otro_remito` y pone el de la NP por `onRemito`, como sin R/X). «Traer
  NP» de «¿Qué NP?» también lo pisa.
- **Historial del R/X** (secciones 5.1 y 6): usa las filas de 50 de la obra y del cliente que ya se leen para lo
  habitual (traen `remito_tipo`), y los proyectos leídos con la obra. Ya no hay lecturas aparte al guardar (salvo los
  proyectos, si todavía no llegaron).

### 14.2 Textos

| Caso | Texto (la caja suma « ¿Seguro?») |
|---|---|
| descarga, obra | `Esta obra suele ir con bomba (9 de 10). Elegiste directo / canaleta.` |
| descarga, cliente | `{Cliente} suele ir directo / canaleta (8 de 10). Elegiste con bomba.` (sin nombre: «Este cliente») |
| bomba, obra | `En esta obra, la bomba suele ser «La trae el cliente» (8 de 10). Elegiste «Rebucret la contrata».` |
| bomba, cliente | `Con {Cliente}, la bomba suele ser «Rebucret la contrata» (4 de 4). Elegiste «La trae el cliente».` |
| obra | `Este cliente viene pidiendo para la obra «{obra}» (9 de sus últimos 10 pedidos).` |

Actividad (alta o edición del pedido): `Aviso de descarga aceptado` (`obra: 9 de 10 con bomba; se eligió directo /
canaleta`), `Aviso de bomba aceptado` (`obra: 8 de 10 «La trae el cliente»; se eligió «Rebucret la contrata»`) y
`Motivo (distinto de lo habitual)`. Sin montos.

### 14.3 Archivos

| Archivo | Qué cambia |
|---|---|
| `lib/pedido-habitual.ts` (nuevo) | `valorPredominante`, `valorHabitual`, `avisoHabitual`, `avisoObraHabitual`, `ultimoPedido`, `precargaPedido`, `textoPrecarga` (usa las constantes de `lib/remito-aviso.ts`) |
| `lib/__tests__/pedido-habitual.test.mjs` (nuevo) | Dentro de `npm run test:remito-aviso` |
| `components/dispatch-scheduling.tsx` | Lectura de los pedidos al elegir obra/cliente, precarga, cajas ámbar, control al guardar, diálogo y Actividad |

No se tocan los archivos de NP (`np-bloque.tsx`, `np-aviso-saldo.*`, `np-saldo-cliente.tsx`).

### 14.4 Criterios de aceptación (preview)

1. Obra con 9 de 10 pedidos con bomba: elegir «Directo / canaleta» → caja ámbar al instante; Guardar → diálogo con
   motivo; con motivo guarda y Actividad muestra `Aviso de descarga aceptado` y `Motivo (distinto de lo habitual)`.
2. Mismo caso, «Cambiar a lo habitual»: queda «Con bomba», no guarda, toast. Volver a elegir «Con bomba» saca la caja.
3. Obra nueva (0–3 pedidos) de un cliente que casi siempre trae la bomba: elegir «Rebucret la contrata» → aviso del cliente.
4. Cliente con 9 de 10 pedidos en una obra: elegir otra obra o crear una → caja suave; guarda sin motivo.
5. Alta, elegir una obra con pedidos: descarga, bomba y R/X habituales (o del último pedido si no hay predominio), con
   la línea; ninguno de esos valores muestra caja ámbar. Cambiar de obra reemplaza lo precargado que no se tocó.
8. Alta con R/X precargado X y «Buscar» una NP (R) en el bloque: la trae y el R/X pasa a R (no «Es NP … y el pedido dice X»).
6. Editar un pedido sin tocar descarga/bomba/obra (cambio de hora): sin avisos.
7. Sin red: guarda sin avisos.

### 14.5 Decisiones tomadas por el obrero (a confirmar)

1. La obra es aviso **suave** (sin motivo al guardar), como dice el pedido; la descarga y la bomba piden motivo.
2. Lectura de 50 pedidos por obra y por cliente para sacar los 10 con cada dato (una consulta por cada uno en vez de
   una por dato). En una obra con muchos directos, el historial de «quién pone la bomba» puede tener menos de 10.
3. ~~El R/X no tiene caja al elegir.~~ **Cambiado a pedido del dueño (04/12):** el R/X también lleva la caja ámbar al
   elegir (debajo de los botones R/X), con el mismo texto del aviso de guardado (sección 7; «confirmar» suma
   « ¿Seguro?», «frena» va en negrita). Se recalcula al cambiar R/X, obra, cliente o la NP elegida (300 ms de espera,
   mismas consultas con tope de 5 s; si fallan, no hay caja). El motivo se pide recién al guardar, como antes.
4. La precarga no copia la empresa de bomba ni la fibra (eso lo hace «Repetir el último pedido de esta obra»).
