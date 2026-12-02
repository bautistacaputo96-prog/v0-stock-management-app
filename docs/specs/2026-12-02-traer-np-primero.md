# Traer NP primero: arrancar el pedido por el número de la NP

Estado: **propuesta (02/12/2026)**, rama `feat/traer-np-primero` (desde `origin/main` 421e9d9). Sin cambios de base.
Se apoya en `docs/specs/2026-11-17-traer-np-de-zomatik.md` (todo lo de esa spec sigue mandando salvo lo que cambia acá).
Se anota como sección 33 de `docs/migracion-loop/zomatik.md` (texto en la sección 10).

---

## 0. Qué hay hoy (relevado en el código)

| Pieza | Dónde | Qué hace hoy |
|---|---|---|
| Pregunta del alta «¿Qué NP?» | `components/zomatik/np-pregunta.tsx`, arriba de todo en `dispatch-scheduling.tsx` (~1504) | Ya tiene «Traer NP de Zomatik» **solo con el número** (sin cliente ni fórmula): `traerNpDeZomatik({ numero, plantId })` y `onSaldo` completa planta, cliente, fórmula, m³ (= libre) y R/X. **Pero manda siempre `form.plant_id`**, que en el alta es un valor por defecto (`selectedPlant` o `plants[0]`, línea 561), no una elección. La lista de NP con saldo también se filtra por esa planta. Solo aparece si esa planta tiene la llave prendida |
| Bloque «Nota de pedido (Zomatik)» | `components/zomatik/np-bloque.tsx` (~364-386) | Input y «Buscar» deshabilitados sin cliente **y** fórmula («Elegí el cliente y la fórmula para buscar.»). Manda siempre `plantId` |
| Servidor | `app/api/zomatik/np/traer/route.ts` + `traerNp` (`lib/zomatik/np-traer-servidor.ts`) | `client_id`/`formula_id` opcionales (en el alta los saca de la NP: `cliente_no_esta`, `sin_formula`, `elegir_formula`). **`plant_id` obligatorio** (400 si falta) |
| Control del depósito | `evaluarNpTraida` (`lib/zomatik/np.ts`) | Depósito de la NP ≠ `zomatik_np_config.deposito` de la planta → `otro_deposito`: «Es del depósito {X} y el pedido es de {planta}: corregilo en Zomatik.» |
| Depósito ↔ planta | `zomatik_np_config.deposito` (Hudson = 113 «REBUCRET», Canning = 116), leído por `plantasNp` | Es la fuente para las NP. (`lib/zomatik/cruce.ts` tiene otro `plantaDeDeposito` por nombre, para el control de producción: no se usa acá) |
| Fecha | `NpSaldo.fecha_zomatik` | La traída la guarda (`fecha_entrega` de la NP). El formulario no la usa |

**Causa probable del caso real** (NP 0001-00001218, de Canning): con la planta por defecto en Hudson,
«Buscar» de arriba responde `otro_deposito` («…corregilo en Zomatik», que además manda a corregir algo que está bien);
y el bloque de abajo ni deja escribir sin cliente y fórmula. No se puede confirmar sin ver qué mensaje vio (sección 9).

**Conclusión:** no hace falta nada nuevo. El camino «solo con el número» ya existe arriba; lo que falla es que la planta
se manda antes de saberla. Se arregla haciendo que **la planta salga del depósito de la NP** cuando todavía no hay
fórmula elegida, y se afloja el bloque de abajo para buscar **con el cliente** (sin fórmula).

## 1. Objetivo

Que quien programa pueda arrancar un pedido nuevo escribiendo el número de una NP que ya está en Zomatik (cargada a mano por el
vendedor) y que el pedido se complete solo: planta, cliente, fórmula, R/X, m³ y fecha. También que se pueda buscar con
el cliente elegido, sin fórmula.

## 2. Alcance

1. **Regla de la planta** (servidor y pantalla): la planta se manda **solo si ya hay fórmula elegida** (la fórmula es de
   una planta). Sin fórmula, el servidor deduce la planta del depósito de la NP. Con fórmula, todo como hoy.
2. `POST /api/zomatik/np/traer`: `plant_id` pasa a opcional.
3. `traerNp`: sin `plantId`, la planta sale de la fórmula (si vino) o del depósito de la NP.
4. Pregunta del alta (`np-pregunta.tsx`): busca sin planta; la lista de NP con saldo muestra todas las plantas, con el
   nombre de la planta en cada fila; al traer, completa además la fecha.
5. Bloque del pedido (`np-bloque.tsx`): «Buscar» con el número y **el cliente** (la fórmula ya no hace falta). Sin
   fórmula, completa planta y fórmula del pedido.
6. Mensajes: `otro_deposito` dice cuál es la planta de la NP cuando el depósito es de otra planta; `cliente_no_esta`
   dice cómo traer el cliente; dos motivos nuevos (`deposito_sin_planta`, `apagada` de la planta deducida).
7. Aviso en el bloque si la NP elegida dejó de servir porque cambiaron a mano cliente, fórmula o planta (solo alta).

## 3. Fuera de alcance

- Editar un pedido existente: igual que hoy (siempre tiene cliente y fórmula → se manda la planta → se controla como hoy).
- El aviso de NP con saldo al elegir cliente (`np-aviso-saldo.tsx`): no cambia su pantalla. (Su «Usar esta NP» de Zomatik
  usa `buscarNp` del bloque, así que hereda la regla de la planta y ahora también completa la fórmula: ver 5.3.)
- Crear el cliente solo desde la NP: si no está, se avisa cómo traerlo (no se escribe `clients` desde este flujo).
- NP con remitos previos (fase 2 de la spec del 17/11), sin autorizar, de otra sucursal: siguen rechazadas igual.
- Mostrar la pregunta «¿Qué NP?» cuando la planta por defecto tiene la llave apagada (hoy no aparece; con Canning y
  Hudson prendidas no pasa).
- Cambiar `evaluarNpTraida`, `npUsable`, `sincronizarPedido`, el robot, la lista cerrada (`rutaLecturaNp`) o los permisos.
- Hora de llegada, obra, camiones: los elige quien programa.

## 4. Base de datos

**Sin cambios de schema.** Ni tablas, ni columnas, ni funciones, ni datos.

- La NP traída se sigue registrando como hoy (una fila en `zomatik_np`); lo único distinto es de dónde sale su
  `plant_id`: del depósito de la NP (vía `zomatik_np_config.deposito`) en vez de la planta por defecto del formulario.
- **Datos ya cargados:** no cambia ninguno. Las traídas existentes quedan con su planta.
- Filtro por planta: `zomatik_np.plant_id` y `zomatik_np_config.plant_id` (uuid de `plants`). No hay códigos de texto.

## 5. Comportamiento

### 5.1 Servidor: `traerNp` (`lib/zomatik/np-traer-servidor.ts`)

Firma: `plantId?: string | null`. Pasos (los números son los de la cabecera del archivo):

1. Número: igual.
2. **Planta y llave:**
   - Con `plantId`: igual que hoy.
   - Sin `plantId` y con `formulaId`: la planta es `formulas.plant_id` de esa fórmula (si la fórmula no existe o no tiene
     planta → `datos`). Sigue como si hubiera venido con esa planta. (Es el caso de «¿Qué fórmula?» → se vuelve a buscar
     con la fórmula elegida.)
   - Sin `plantId` ni `formulaId`: si ninguna planta tiene la llave prendida → `apagada` (sin Zomatik). Si no, la planta
     queda **sin decidir** hasta leer la NP.
3. Cliente y fórmula: igual (la fórmula tiene que ser de la planta, si la planta ya está decidida).
4. **Ya está en el sistema:** con planta sin decidir, la planta es `fila.plant_id`. Sin `plant_id` en la fila → `revisar`.
   Con la llave de esa planta apagada → `apagada` con el texto de la planta (5.4). Después, `usarExistente` como hoy.
5. Turno del robot: igual.
6. Leer en Zomatik: igual. `fallaZomatik` / Actividad con `plantId: null` si todavía no hay planta.
   **Recién leída la NP, si la planta está sin decidir:** `plantaDelDepositoNp(plantas, leida.campos.deposito)` (5.2).
   - Ninguna → `deposito_sin_planta` (nada registrado).
   - Una, con la llave apagada → `apagada` con el texto de la planta (nada registrado).
   - Una, prendida → esa es la planta del pedido; sigue igual que hoy (el control «ya está por código/número», los
     controles, la fórmula de esa planta, el insert con ese `plant_id`).
7. Controles: igual. **Cambio de texto:** si `evaluarNpTraida` da `otro_deposito` y el depósito es de **otra planta con
   depósito configurado**, el error pasa a `MSJ_TRAER.otro_deposito_planta(plantaNp, plantaPedido)` (mismo motivo
   `otro_deposito`). Si no es de ninguna planta, el texto de hoy.
8. Registrar: igual (con la planta resuelta).

`leerYRegistrar` recibe `plantas` (lo de `plantasNp`) y `planta: {…} | null`. El resultado (`ResultadoTraer`) no cambia:
`np.plant_id` ya trae la planta.

### 5.2 Funciones puras (`lib/zomatik/np.ts`)

- `plantaDelDepositoNp(plantas: { id: string; name: string; zomatik_deposito: number | null }[], deposito: unknown)` →
  la **única** planta con `zomatik_deposito === Number(deposito)` o `null` (ninguna, depósito vacío o más de una).
- `fechaEntregaDeNp(fechaZomatik: string | null | undefined, hoy: string): string | null` → `yyyy-mm-dd` si es válida y
  `>= hoy`; si no, `null`.
- `MotivoTraer` suma `"deposito_sin_planta"`.
- `MSJ_TRAER` (textos nuevos o cambiados; sin montos):

| Clave | Texto |
|---|---|
| `deposito_sin_planta` (nuevo) | `(deposito) => "Es del depósito ${deposito}, que no es de ninguna planta: corregilo en Zomatik."` |
| `otro_deposito_planta` (nuevo) | `(np, pedido) => "La NP es de ${np} y el pedido de ${pedido}: cambiá la planta y la fórmula, o corregí la NP en Zomatik."` |
| `apagada_planta` (nuevo, motivo `apagada`) | `(planta) => "La NP es de ${planta}: ahí las NP se cargan a mano en Zomatik."` |
| `cliente_no_esta` (cambia) | `(rs) => "El cliente de la NP (${rs}) no está en el sistema: buscalo en «Cliente» y elegilo de Zomatik. Después buscá la NP de nuevo."` |

(`BuscadorCliente` ya trae de Zomatik al elegir un cliente que no está: no hace falta otro botón.)

### 5.3 Ruta y cliente

- `app/api/zomatik/np/traer/route.ts`: `plant_id` opcional (`uuidOpcional`): ausente/vacío → `null`; mal formado → 400
  como hoy. Actualizar el comentario de cabecera.
- `traerNpDeZomatik` (`lib/zomatik/np-cliente.ts`): `plantId?: string | null`; manda `plant_id: o.plantId || null`.

### 5.4 Pantalla: pregunta del alta (`np-pregunta.tsx`)

Arriba de todo, «¿Qué NP?» → «Traer NP de Zomatik» → número → «Buscar NP … en Zomatik» (como hoy).

- `traer(formulaId?)`: manda **sin `plantId`** (`{ numero, formulaId }`). Se saca el `!plantId` del `disabled`. Con
  `elegir_formula`, los botones de hoy; al tocar uno se busca de nuevo con esa fórmula (el servidor toma su planta).
- Lista de NP con saldo: **sin filtro de planta** (se saca el filtro de `listaSaldos`). Cada fila suma la planta:
  `CLIENTE X    NP 0001-00001218 · H21 (CAN) · Canning · desde el 28/11      30 m³`. Prop nueva
  `nombrePlanta: (id: string | null) => string` (de `plantNameById`).
- Si sale bien, la línea verde de hoy («Lista: NP 0001-00001218, 30 m³ libres.») más, en gris:
  - `Planta: Canning` siempre;
  - `Entrega: 05/12` si se tomó la fecha de la NP, o `Entrega de la NP: 19/11 (ya pasó), quedó la del pedido.` si la NP
    traída tiene `fecha_zomatik` anterior a hoy.
  Para eso `onSaldo` devuelve (o la pregunta calcula con `fechaEntregaDeNp`) qué pasó con la fecha.

En `dispatch-scheduling.tsx`, `onSaldo` de la pregunta (con `setForm((f) => …)`, funcional):

| Campo | Valor |
|---|---|
| `plant_id` | `x.plant_id` (si viene; hoy ya está) |
| `client_id` | `x.client_id` |
| `construction_site_id` | `x.construction_site_id` (vacío en las traídas: la elige quien programa) |
| `formula_id` | `x.formula_id` |
| `quantity_m3` | `x.libre` |
| `remito_tipo` | el de la NP si el formulario no tiene (hoy ya está) |
| `arrival_date` | **nuevo:** solo si `x.traida` y `fechaEntregaDeNp(x.fecha_zomatik, hoyAR)` no es null → esa fecha. Si no, queda la del formulario |
| hora, obra, camiones, descarga | no se tocan |

`hoyAR` = `new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" })` (como la línea 406).
Las NP del sistema elegidas de la lista (no traídas) no cambian la fecha (su `fecha` es la del pedido viejo).

### 5.5 Pantalla: bloque del pedido (`np-bloque.tsx`)

- Input habilitado si `!deshabilitado && !!clientId`; «Buscar» si además hay número y no está buscando. **La fórmula ya
  no hace falta.**
- Sin cliente (solo pasa en el alta): `Elegí el cliente para buscar, o buscala arriba solo con el número.` (gris).
- `buscarNp(numeroAviso?, formulaElegida?)`: manda `plantId: formulaId ? plantId : null` y
  `formulaId: formulaElegida || formulaId || null` (regla de la planta).
- `elegir_formula`: botones chicos con el código, como en la pregunta; al tocar uno, `buscarNp(numero, f.id)`.
- Si sale bien **y el pedido no tenía fórmula**: `onTraida?.(r.np, r.remito)` (prop nueva). En
  `dispatch-scheduling.tsx` (solo en el alta; al editar no se pasa):
  `setForm((f) => ({ ...f, plant_id: x.plant_id || f.plant_id, formula_id: f.formula_id || x.formula_id || "", remito_tipo: f.remito_tipo || r }))`.
  No toca cliente, m³ ni fecha (el modo «con el cliente» respeta lo que quien programa ya cargó; si pide más de lo libre, el aviso
  de hoy: «Toma X m³ de esa NP y Y m³ van en una NP nueva.»). La línea verde suma `Planta: Canning` si la planta cambió.
- Con fórmula: igual que hoy (manda planta; `otro_cliente`, `otro_articulo`, `otro_deposito`, `otro_remito`).
- `(?)`: `El número de la NP en Zomatik: 1195, 0001-00001195 o NP2 2086. Tiene que ser del cliente del pedido.`
- **Aviso de NP que dejó de servir** (solo alta, `!pedidoId`): si `valor.tipo === "saldo"`, hay `valor.np_id`, la lista
  `saldos` ya llegó (no `null`), no está buscando y la NP no está en la lista → en ámbar:
  `Esta NP no es de este cliente, hormigón o planta: buscala de nuevo o elegí «NP nueva».`
  (Hoy se guardaría el pedido y la NP daría error en el servidor: `npUsable` ya lo rechaza.)

### 5.6 Casos

| Caso | Qué pasa |
|---|---|
| Alta, arriba, solo el número, NP de Canning con la planta por defecto Hudson | Se trae; el formulario pasa a Canning con cliente, fórmula, R/X, m³ y fecha. «Planta: Canning» |
| Cliente de la NP no está en el sistema | `cliente_no_esta` (texto nuevo). Nada registrado. quien programa lo elige en «Cliente» (lo trae de Zomatik) y busca de nuevo |
| Más de una fórmula de la planta con ese artículo | «¿Qué fórmula?» + botones (arriba y abajo). Nada registrado hasta elegir |
| Ninguna fórmula de la planta con ese artículo | `sin_formula` (hoy) |
| NP sin m³ libres | Traída nueva: `sin_m3`. Ya en el sistema y usada: `usada` (hoy) |
| Depósito que no es de ninguna planta (PILAR) | `deposito_sin_planta` |
| Depósito de una planta con la llave apagada | `apagada` con «La NP es de {planta}: ahí las NP se cargan a mano en Zomatik.» |
| Bloque de abajo con fórmula de Hudson y NP de Canning | `otro_deposito` con «La NP es de Canning y el pedido de Hudson: cambiá la planta y la fórmula, o corregí la NP en Zomatik.» |
| Ya eligió cliente (abajo) y la NP es de otro | `otro_cliente` (hoy) |
| Después de traerla, quien programa cambia a mano cliente, planta o fórmula | El bloque muestra el aviso ámbar de 5.5. Si guarda igual, el servidor no usa la NP (como hoy) |
| La fecha de la NP ya pasó | Queda la fecha del formulario y se avisa en gris |
| Editar un pedido | Como hoy (cliente y fórmula siempre están → se manda la planta) |

## 6. Archivos

| Archivo | Qué |
|---|---|
| `lib/zomatik/np-traer-servidor.ts` | `plantId` opcional; planta de la fórmula o del depósito (5.1); texto de `otro_deposito` con otra planta |
| `app/api/zomatik/np/traer/route.ts` | `plant_id` opcional (5.3) |
| `lib/zomatik/np.ts` | `plantaDelDepositoNp`, `fechaEntregaDeNp`, motivo y textos (5.2) |
| `lib/zomatik/np-cliente.ts` | `traerNpDeZomatik` con `plantId` opcional |
| `components/zomatik/np-pregunta.tsx` | Sin planta al buscar; lista de todas las plantas con el nombre; línea de planta y fecha (5.4) |
| `components/zomatik/np-bloque.tsx` | Buscar con el cliente; regla de la planta; elegir fórmula; `onTraida`; aviso de NP que dejó de servir (5.5) |
| `components/dispatch-scheduling.tsx` | `onSaldo` suma la fecha y usa `setForm` funcional; `nombrePlanta` a la pregunta; `onTraida` al bloque solo en el alta |
| `lib/__tests__/zomatik-np-traer.test.mjs` | Pruebas de la sección 7 |
| `docs/migracion-loop/zomatik.md` | Sección 33 (texto de la sección 10) |

Patrones a copiar: los botones de «¿Qué fórmula?» de `np-pregunta.tsx`; las pruebas de `traerNp` con base y robot
simulados del mismo archivo de tests (`HUD`/`CAN` con depósitos 113/116 ya están en la base simulada). Sin dependencias
nuevas.

## 7. Pruebas (en `zomatik-np-traer.test.mjs`, ya en `npm run test:zomatik-np`)

Puras:
- `plantaDelDepositoNp`: "116" → Canning; 113 → Hudson; "104" → null; "" / null → null; dos plantas con el mismo
  depósito → null.
- `fechaEntregaDeNp`: hoy → hoy; mañana → mañana; ayer → null; null / "" / "2026-13-40" → null.
- `MSJ_TRAER`: los textos nuevos y el de `cliente_no_esta` (actualizar la prueba de textos), sin `$`.

`traerNp` (robot simulado; `leerNpParaTraer` devuelve el depósito que se pide):
1. Sin `plantId` ni fórmula, NP con depósito 116 → registra con `plant_id = CAN`, cliente y fórmula de Canning; con 113 → `HUD`.
2. Sin `plantId`, depósito 104 → `deposito_sin_planta`, nada insertado, turno suelto.
3. Sin `plantId`, depósito de una planta con la llave apagada → `apagada` con el texto de la planta, nada insertado.
4. Sin `plantId` y ninguna planta con la llave → `apagada` sin llamar al navegador.
5. Sin `plantId`, ya en el sistema → usa `fila.plant_id` sin leer Zomatik; fila sin planta → `revisar`.
6. Sin `plantId` y con `formulaId` de Canning → se controla contra Canning (una NP de Hudson da `otro_deposito`).
7. Sin `plantId`, dos fórmulas de Canning con el artículo → `elegir_formula` con las de Canning (no las de Hudson).
8. Con `plantId = HUD` y NP de Canning → `otro_deposito` con «La NP es de Canning y el pedido de Hudson: …».
9. Las pruebas que ya existen (con `plantId`) pasan sin cambios, salvo el texto de `cliente_no_esta`.

## 8. Criterios de aceptación

1. Alta con la planta por defecto en Hudson: arriba, «Traer NP de Zomatik», `1218` → «Buscar NP 0001-00001218 en
   Zomatik». Si la NP está autorizada, sin remitos y con el cliente en el sistema: en ≤ 20 s el formulario queda en
   **Canning**, con el cliente, la fórmula de Canning vinculada al artículo, R (NP) o X (NP2), m³ = libres y la fecha de
   entrega de la NP (si no pasó). Se ve «Lista: NP 0001-00001218, X m³ libres.» y «Planta: Canning». quien programa elige obra y
   hora y guarda; no se genera otra NP.
2. Con el cliente de la NP fuera del sistema: el texto nuevo de `cliente_no_esta`; después de elegirlo en «Cliente»,
   buscar de nuevo funciona.
3. La lista de NP con saldo de arriba muestra las de Canning y Hudson, cada una con su planta; elegir una pone su planta.
4. Abajo, con el cliente elegido y sin fórmula: «Buscar» está habilitado y, al traerla, el pedido toma planta y fórmula
   de la NP sin cambiar cliente, m³ ni fecha. Sin cliente: el texto gris que manda arriba.
5. Abajo, con fórmula de Hudson y NP de Canning: «La NP es de Canning y el pedido de Hudson: cambiá la planta y la
   fórmula, o corregí la NP en Zomatik.» y nada registrado.
6. Después de traerla, cambiar a mano la planta o el cliente muestra el aviso ámbar de 5.5.
7. Editar un pedido con NP: el bloque se comporta igual que hoy (mismos controles, misma planta).
8. Ninguna respuesta, pantalla ni Actividad muestra montos.
9. `npm run test:zomatik-np`, `test:zomatik-ajuste` y `test:zomatik-z1` pasan; `tsc` sin errores nuevos en los archivos
   tocados; `next build --webpack` bien (borrar `.next` después).

## 9. Dudas para Bautista

1. **Fecha:** si quien programa abrió el pedido tocando un día del calendario y la NP dice otra fecha (futura), ¿manda la de la NP?
   **Decidido por defecto: sí** (lo acordado: «fecha de entrega editable»); se ve en «Entrega: 05/12» y se cambia a mano.
   Si preferís que mande el día tocado, solo cambia `onSaldo` (no toca el servidor).
2. **Qué mensaje vio quien programa con la 1218.** Si fue «otro depósito» o el botón deshabilitado, esta spec lo resuelve. Si fue
   «sin autorizar», «ya tiene remitos» o «el cliente no está», esos rechazos siguen (son decisiones del 17/11): probar la
   1218 en el preview antes de dar el caso por cerrado.

## 10. Texto para `docs/migracion-loop/zomatik.md` (sección 33)

```markdown
## 33. Traer NP primero (02/12/2026) — cambia 28

Spec: `docs/specs/2026-12-02-traer-np-primero.md`. Motivo: quien programa no podía arrancar el pedido por la NP 0001-00001218
(de Canning): la búsqueda mandaba la planta por defecto del formulario y el bloque de abajo pedía cliente y
fórmula.

- **Regla de la planta:** la planta se manda solo si ya hay fórmula (la fórmula es de una planta). Sin fórmula, la planta
  sale del **depósito de la NP** (`zomatik_np_config.deposito`: 113 Hudson, 116 Canning). Depósito de ninguna planta →
  «corregilo en Zomatik»; de una planta con la llave apagada → «ahí las NP se cargan a mano».
- **Arriba («¿Qué NP?»), solo con el número:** completa planta, cliente, fórmula, R/X, m³ (libres) y la fecha de entrega de
  la NP si no pasó. La lista de NP con saldo muestra todas las plantas.
- **Abajo (bloque de la NP), con el cliente:** ya no pide la fórmula; si falta, toma planta y fórmula de la NP.
- Con fórmula elegida y al editar, todo como en 28. Sin cambios de base.
- Descartado: deducir la planta en el cliente reintentando con la otra planta (dos lecturas de Zomatik, y la regla
  quedaría en la pantalla y no en el servidor); y que la planta por defecto mande (es la causa del problema).
```

## 11. NP con más de un hormigón (agregado 02/12, pedido de Bautista)

«Tiene que buscar la NP y si hay 2 artículos ver cuál programar la persona que está programando.» Caso: una NP de Canning
con dos hormigones (por ejemplo 108 m³ de un H21 y 66 m³ de un H30), los m³ bombeados y la bomba. El artículo del H21
tiene dos fórmulas vinculadas en Canning y el del H30, una. Quien programa había elegido una fórmula de otro artículo y le
salía «Es de otro hormigón» sin salida.

1. **«¿Qué hormigón?» con m³.** Cuando el servidor contesta `elegir_formula`, cada item de `elegirFormula` trae además
   `articulo` y `m3` (los del renglón de la NP): `CandidataFormula = { id, code, articulo, m3 }` (`candidatasDeNp`, en
   `lib/zomatik/np.ts`, ordenadas por código). Los renglones que no son de ninguna fórmula de la planta (bombeo, bomba)
   no son candidatas (como antes). Texto (`msjElegirFormula`): «La NP tiene más de un hormigón: ¿cuál programás?» si las
   candidatas son de más de un artículo; si son todas del mismo, «¿Qué fórmula?» (como antes). Cada item trae también
   `articuloCodigo` (el código del artículo en Zomatik).
   - **En dos pasos** (cambio del 02/12 después de probar el preview: con un botón por fórmula, un artículo con dos
     fórmulas parecía un hormigón más). La pantalla agrupa `elegirFormula` por artículo (`agruparPorArticulo`) y
     `pasoElegir` decide qué mostrar (componente `components/zomatik/np-elegir-formula.tsx`, arriba en `np-pregunta.tsx`
     y abajo en `np-bloque.tsx`):
     1. Un botón por artículo de la NP con código, nombre en Zomatik y m³ (`textoArticuloNp`): «10090021 ·
        H21-620-15 B (CAN) · 108 m³». Solo artículos con alguna fórmula candidata que pasa los controles.
     2. Si el artículo elegido tiene una sola fórmula, se usa directo. Si tiene más de una: «¿Con qué fórmula?» y un
        botón por fórmula con solo su código.
     - Si la NP tiene un solo artículo con varias fórmulas, va directo a «¿Con qué fórmula?» (en `otro_articulo`, con el
       texto «La NP no tiene …»). Con `otro_articulo` y un solo artículo de una sola fórmula, igual se muestra el botón del
       artículo (la fórmula del pedido no cambia sin tocarlo).
   - Mientras hay un resultado o una pregunta de la búsqueda en pantalla, no se muestra «No hay NP con saldo…» (arriba
     ni abajo).
2. **Fórmula elegida que no está en la NP.** Si `evaluarNpTraida` da `otro_articulo` con la NP **leída de Zomatik** y la NP
   tiene renglones de otras fórmulas de la planta del pedido, el servidor contesta `otro_articulo` con `elegirFormula`
   (las mismas candidatas, sin la elegida) y el texto `MSJ_TRAER.no_tiene_formula(código de la fórmula)`: «La NP no tiene
   {fórmula}. ¿Programás alguno de estos?». Sin candidatas, el texto de siempre («Es de otro hormigón: …»).
   - En el bloque (alta y edición), el botón cambia la fórmula del pedido (prop `onCambiarFormula`; acá sí pisa la
     fórmula, porque la eligió quien programa con el botón) y vuelve a buscar con esa fórmula. Las candidatas son de la
     planta del pedido, así que la planta no cambia. La línea de la búsqueda no se borra por ese cambio.
   - No se registra nada en `zomatik_np` hasta la búsqueda con la fórmula final (como antes).
   - El orden de los controles no cambia: `otro_articulo` se evalúa antes que el depósito. Con una fórmula de Hudson y
     una NP de Canning, las candidatas serían fórmulas de Hudson con artículos de Canning (normalmente ninguna): queda el
     texto de siempre.
   - **Solo candidatas que sirven** (revisión del 02/12): se ofrecen solo las que pasan `evaluarNpTraida` con su
     artículo (depósito, R/X, remitos, m³, renglón doble). Si ninguna pasa, el error real de la NP (el de la primera),
     sin pregunta. Lo mismo en el alta sin fórmula: si una sola pasa, se usa sin preguntar; si ninguna, su error.
   - Desde «Usar esta NP» del aviso de NP con saldo, si la respuesta trae fórmulas para elegir, el bloque pasa a «Traer
     NP de Zomatik» con ese número y la pregunta va con sus botones en la línea de la búsqueda (nunca sin botones).
   - El botón cambia la fórmula solo si la búsqueda va a correr (`puedeBuscarNp`). Cambiar el número tipeado borra la
     línea de la búsqueda anterior y sus botones.
3. **Límite: NP ya registrada en el sistema.** Si la NP ya está en `zomatik_np` con otra fórmula (`usarExistente` →
   `npUsable` → `otro_articulo`), no cambia nada: una NP registrada se usa para un solo hormigón y no se ofrecen
   candidatas (no se lee Zomatik).
4. **Pruebas** (`zomatik-np-traer.test.mjs`): `candidatasDeNp`, `msjElegirFormula`, `agruparPorArticulo`,
   `textoArticuloNp`, `claveArticulo`, `pasoElegir`; `traerNp` con dos
   hormigones (pregunta, m³, sin bombeo ni bomba, elegida se registra con sus m³), `otro_articulo` con candidatas,
   `otro_articulo` sin candidatas (de otra planta, o solo bombeo y bomba) y la NP ya registrada con otra fórmula.
