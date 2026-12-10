# Bombeo en la NP: pluma, NP sin programar y unión con `feat/bombeo-np` (09/12/2026)

Rama `feat/np-sp-bombeo` (sale de `feat/np-sin-programar` 3062034). Spec del arquitecto. Sin montos, clientes ni CUIT
(repo público). Migración nueva **sin aplicar** (sección 8). Todo lo que escribe en Zomatik sigue detrás de
`zomatik_np_config.bombeo_activo` (sección 9).

Leer antes: `docs/specs/2026-12-02-bombeo-en-np.md` (llega con el merge), `docs/specs/2026-12-08-np-sin-programar.md` y,
en la rama `feat/remitir-bombeo`, `docs/specs/2026-12-08-remitir-bombeo.md` (D4 y P2).

Pedido del dueño (09/12): «Tiene que estar la opción de agregar fibra (ya está), de m³ bombeables, de bomba de arrastre,
de bomba pluma. Todo eso generarlo en la NP.»

## 0. Qué hay hoy

| Pieza | Estado | Dónde |
|---|---|---|
| Bombeo en el pedido (tipo, bombas, m³ bombeados) y renglones m³ BOMBEADOS + BOMBA DE ARRASTRE en la NP | Hecho, **sin publicar**, rama `feat/bombeo-np` a4d8a31. La pluma se guarda pero no va a la NP | `lib/bombeo.ts`, `np-servidor.ts`, `np-robot.ts` |
| Bombeo dentro del remito de Z1 (6.6 de bombeo-np) | **Se saca** (D4 de remitir-bombeo: lo remite «Remitir bombeo», remito aparte) | `z1-robot.ts`, `z1-servidor.ts` |
| Pluma | **Decidido 08/12** (P2 de remitir-bombeo): igual que la de arrastre, por unidad, 1 por defecto, 1,5 si arma y desarma, precio de lista. Artículo 10099001 «BOMBA PLUMA» | — |
| NP sin programar | Hecho en esta rama (de `feat/np-sin-programar`). Guarda descarga, quién pone la bomba y empresa. **No** tipo, bombas ni m³ bombeados. La NP sale sin bombeo | `sin-programar*.ts`, `np-sin-programar.tsx` |
| Base de producción | `scheduled_dispatches.bomba_tipo/_unidades/_m3` ✔; `zomatik_np_config.bombeo_activo/_desde/bombeo_m3_articulo/bomba_arrastre_articulo` ✔; `zomatik_np.bombeo_m3/bomba_unidades/bombeo_aviso_at` ✔; `zomatik_remitos.bombeo_m3/bomba_unidades` ✔ (quedan sin uso). **Falta**: artículo de la pluma, unidades de pluma en la NP, campos de bomba en `zomatik_np_sin_programar` | migraciones `202612021200`, `202612081500` (aplicadas) |

## 1. Objetivo

Que el pedido y la NP sin programar digan tipo de bomba (arrastre o pluma), bombas a cobrar y m³ bombeados, y que el robot
genere la NP con esos renglones (m³ BOMBEADOS + BOMBA DE ARRASTRE **o** BOMBA PLUMA) a precio de lista, igual que la fibra.

## 2. Alcance

1. Unir `feat/bombeo-np` en esta rama, **sin** el 6.6 (sección 5).
2. Pluma en la NP por el mismo camino que la de arrastre (renglón extra generalizado, D9 de bombeo-np).
3. NP sin programar: los mismos campos de bomba que el pedido, guardados en `zomatik_np_sin_programar`, que van a la NP y
   se precargan al programarla.
4. Pedido en Programación: «Bombas a cobrar» también con pluma; la pluma va a la NP.
5. Migración nueva (sin aplicar).

## 3. Fuera de alcance

- Remitir el bombeo (lo hace `feat/remitir-bombeo`). El remito de Z1 deja los renglones de bombeo **en 0**, como hoy.
- Bomba que trae el cliente: nada a la NP (S1 de bombeo-np, sin cambio).
- SUPERFLUIDIFICANTE (10099015) en la NP.
- Agregar renglones de bombeo a una NP que ya existe sin ellos (con saldo, traída): sigue el aviso 6.7 de bombeo-np.
- Editar una NP sin programar (m³, bombas): se devuelve y se genera otra (como hoy).
- Aviso de bomba cobrada dos veces en la misma obra el mismo día.
- Borrar `zomatik_remitos.bombeo_m3/bomba_unidades` (quedan sin uso; no molestan).

## 4. Decisiones

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| D1 | **Sin el 6.6**: Z1 queda exactamente como en esta rama (lado HEAD). Se borra el código que solo servía al 6.6 | Un solo camino que remite el bombeo (D4 de remitir-bombeo): dos caminos = doble cobro | Dejar el 6.6 apagado por otra llave (código muerto que alguien prende) |
| D2 | **Pluma = un tercer renglón de servicio** (`ClaveServicio` suma `"bomba_pluma"`, paso del robot `bomba_pluma`). Un artículo, una clave, una columna. `Bombeo` pasa a `{ m3, unidades, pluma }` (`unidades` = arrastre, como la columna `bomba_unidades`) | Es la generalización de D9: todo lo que recorre las claves (NP nueva, proyecto, ajuste, edición, Actividad) anda sin bloques nuevos | `zomatik_np.bomba_tipo` + las unidades en una sola columna: un cambio de tipo obliga a casos especiales en el ajuste |
| D3 | Con pluma van **m³ BOMBEADOS + BOMBA PLUMA**; con arrastre, **m³ BOMBEADOS + BOMBA DE ARRASTRE**. Nunca los dos tipos en un pedido | El m³ bombeado se cobra igual con cualquier bomba; el pedido tiene un solo `bomba_tipo` | — |
| D4 | **Una sola llave** (`bombeo_activo`) para arrastre y pluma. Artículo nuevo `zomatik_np_config.bomba_pluma_articulo` (default 10099001) | Mismo flujo, mismo riesgo; menos llaves. Ver P3 | Llave aparte para la pluma |
| D5 | **Renglón que el sistema no puso** (cantidad en la NP nula) en el ajuste o la edición: solo se toca si el pedido pide algo de ese artículo (> 0); si no, queda como está. El que sí puso el sistema va al objetivo (0 si el pedido dejó de llevarlo) | Cambio de tipo arrastre → pluma: la arrastre baja a 0 y, si la NP no tiene pluma, aviso «no tiene el renglón». Una pluma cargada a mano en una NP de arrastre no se pisa | Tocar siempre los tres (pisaría renglones del vendedor) |
| D6 | **NP sin programar: el bombeo sale de su fila de datos** (como obra, fibra y R/X, D5 de np-sin-programar), con `bombeoParaNp` sobre los m³ de la NP y sin «otras NP» | No hay pedido | — |
| D7 | **El ajuste y la edición nunca tocan el bombeo de una NP sin programar** (objetivo nulo en los tres renglones), ni cuando se cierra por quedar < 1 m³ | Su bombeo es de toda la venta (varios días), no de un pedido; bajarlo al primer pedido lo perdería (mismo motivo que D11 de np-sin-programar). Lo que quede lo remite «Remitir bombeo» o una persona | Bajarlo a lo del pedido |
| D8 | **NP adicional de un pedido que usa una NP sin programar con bombeo**: esa NP cuenta como «otra NP» del pedido con `{ m3: mín(m³ que el pedido toma de ella, su bombeo_m3), unidades: su bomba_unidades, pluma: su bomba_pluma_unidades }` | Sin esto, un pedido de 45 sobre una NP sin programar de 40 + 1 bomba genera una adicional de 5 **con otra bomba** (doble cobro) | Contar también las NP con saldo de otros pedidos o traídas: su bombeo era de otro pedido (o no se conoce) |
| D9 | **Tope de bombas**: 3 por pedido (como bombeo-np); **10 en una NP sin programar** (`BOMBA_MAX_UNIDADES_NP = 10`) | Una NP sin programar puede ser de varios días (hasta 200 m³; un caso real: 3 bombas en una NP). Ver P1 | Mismo tope de 3 |
| D10 | **Precarga de bombas** al programar una NP sin programar: las de la NP si el pedido toma **toda** la NP; si toma una parte, **1** (0 si la NP tiene 0). m³ bombeados = mín(m³ bombeados de la NP, m³ del pedido). El tipo, siempre el de la NP | La bomba se cobra por día; una NP de varios días con 3 bombas no puede precargar 3 en cada pedido. Ver P2 | Precargar siempre las de la NP |
| D11 | **«Lo remitido» del bombeo en el ajuste = 0 en esta rama.** `bombeoParaAjuste` deja de leer `zomatik_remitos.bombeo_m3/bomba_unidades` (sin el 6.6 nadie los escribe). **Quien publique segundo** (esta rama o `feat/remitir-bombeo`) conecta `remitido` con `zomatik_remito_servicio` (renglones `ok`, o `a_mano` con número, por `np_id` y código) | No leer una tabla de otra rama sin publicar; hoy no hay remitos de bombeo del sistema | Leer `zomatik_remito_servicio` ya (acopla el schema de una rama que puede cambiar) |
| D12 | **Sin la migración nueva** nada se rompe: sin `bomba_pluma_articulo` la pluma no va a la NP (como en bombeo-np); sin las columnas en `zomatik_np_sin_programar` el diálogo no muestra tipo/bombas/m³ bombeados y la NP sale sin bombeo | El código se publica antes que la migración (mismo patrón que D17 de np-sin-programar y `hayColumnasBombeo`) | — |

## 5. Paso 1 — Unir `feat/bombeo-np` y sacar el 6.6

`git merge --no-ff feat/bombeo-np` (a4d8a31) sobre esta rama. Commits separados, para que el revisor los lea de a uno:
(a) merge con los conflictos resueltos, (b) «bombeo: sin el 6.6», (c) «bombeo: pluma», (d) «NP sin programar con bombeo».

### 5.1 Conflictos: qué lado gana

| Archivo | Resolución |
|---|---|
| `lib/zomatik/z1-servidor.ts` | **Gana HEAD entero** (esta rama). Se descarta todo lo de bombeo-np |
| `lib/__tests__/zomatik-z1.test.mjs` | **Gana HEAD entero**. De bombeo-np solo se rescata, si pasa contra el Z1 de HEAD sin tocar el robot, el caso «pedido sin bombeo y la NP con renglones de bombeo → van en 0»; si no, se escribe uno equivalente (prueba Z1 de la sección 11) |
| `lib/zomatik/np-servidor.ts` | **Se combinan.** Imports: los dos. `plantasNp`: la consulta de bombeo-np (cadena de 42703) + `bomba_pluma_articulo` como primer escalón (sección 6.3). `datosParaRobot`: el de HEAD (rama `sp` de la NP sin programar) + `servicios` de bombeo-np, con el origen de D6. `estadoPedidos`: los dos agregados (`bombeo` por planta y por NP, y lo de HEAD). `npsConSaldo`, `sincronizarPedido`, `revisarNp`, `refNp`: de HEAD. `edicionesPorFibra`: de bombeo-np |
| `lib/zomatik/ajuste-servidor.ts` | **Se combinan.** De HEAD: `conservar`, `usoALoDespachado`. De bombeo-np: `bom` (`bombeoParaAjuste`), `guardarBombeoNp`, `avisarBombeoNp`. La rama «nada» queda: `if (pl.estado === "nada" && !fibraCambia(fib) && !bombeoCambia(bom)) { if (await guardarSi(…)) await usoALoDespachado(…); … }` |
| `components/zomatik/np-bloque.tsx` | **Se combinan.** De HEAD: prop `onPrecargaNp` y sus 4 llamados. De bombeo-np: `LineaBombeo` (precio) y `BombeoNpAviso` (6.7) |
| `components/dispatch-scheduling.tsx` | **Se combinan.** De HEAD: botón y diálogo «NP sin programar», `reprogramarNp`, `precargarDeNp`, sección de la lista. De bombeo-np: campos de bomba, `hayColumnasBombeo`, `bombeoParaGuardar`, Actividad, «Repetir», `m3BombeadosAlCambiar`. El tipo `FormPrecargaNp` (HEAD) y el form con `bomba_tipo/_unidades/_m3` (bombeo-np) conviven |
| `lib/__tests__/zomatik-ajuste.test.mjs` | **Se combinan**: todos los casos de los dos lados. La base falsa tiene que soportar los dos (marca de NP sin programar y columnas de bombeo). Ningún caso existente cambia |
| `package.json` | **Unión**: `test:zomatik-np` = la lista de HEAD (con `zomatik-np-reservada` y `zomatik-sin-programar`) + `zomatik-bombeo.test.mjs`. Se queda el script `test:zomatik-bombeo` |

### 5.2 Sacar el 6.6 (commit b)

- `lib/zomatik/z1-robot.ts`: **como en HEAD** (no tuvo conflicto pero bombeo-np lo cambió: `servicios`, `serviciosAviso`,
  `serviciosSinRenglon`, `servicioDelRemito`, el helper de renglón extra del remito). Si la fibra del remito quedó usando un
  helper de bombeo-np, se vuelve a la versión de HEAD: la fibra del remito **no cambia**.
- `lib/bombeo.ts`: borrar `bombeoDelRemito`, `bombeoYaRemitido`, `bombaSinDato`, `MSJ_BOMBA_SIN_DATO`, `textoServicio`
  (si solo lo usaba el remito).
- `lib/zomatik/np-servidor.ts`: `bombeoRemitido` y su modo `conservador` se borran (D11); `avisarBombeoNp` pierde el motivo
  `"bomba_sin_dato"` (queda `"calculo"` si lo usa otro lado; si no, el parámetro se va).
- `lib/__tests__/zomatik-bombeo.test.mjs`: se borran los casos «bombeoDelRemito…» y «lo ya remitido para el próximo
  remito, conservador…».
- 6.7 de bombeo-np queda **solo** el aviso en el bloque de la NP de Programación (el mail «al primer remito» era del 6.6).
- `docs/specs/2026-12-02-bombeo-en-np.md`: arriba, nota «09/12: sin 6.6 (lo remite «Remitir bombeo», D4 de
  2026-12-08-remitir-bombeo). La pluma va a la NP: ver 2026-12-09-np-sp-bombeo». Tachar 6.6 y el punto de pluma de 7 y 12.
- `grep -n "bombeo\|servicios" lib/zomatik/z1*.ts` no da nada de bombeo-np.

## 6. Paso 2 — Pluma en la NP (commit c)

### 6.1 `lib/bombeo.ts`

| Función | Cambio |
|---|---|
| `ClaveServicio`, `CLAVES_SERVICIO` | + `"bomba_pluma"` |
| `Bombeo` | `{ m3, unidades, pluma }` (`unidades` = arrastre). En entradas `Partial` (`otras`, `remitido`), `pluma` ausente = 0 |
| `llevaBombeo(p)` | bomba + rebucret + tipo `arrastre` **o** `pluma` |
| `bombeoDelPedido(p)` | arrastre → `{ m3, unidades: u ?? 1, pluma: 0 }`; pluma → `{ m3, unidades: 0, pluma: u ?? 1 }`. `u` = `bomba_unidades` |
| `bombeoParaNp`, `objetivoBombeo` | `pluma` con la misma cuenta que `unidades` |
| `bombeoDistinto` | compara también `pluma` |
| `bombeoParaGuardar` | `bomba_unidades` se valida y guarda con **los dos** tipos (hoy solo arrastre) |
| `textoBombas(u, tipo)` | «1 bomba de arrastre» · «1,5 bombas de arrastre» · «1 bomba pluma» · «2 bombas pluma» |
| `textoBombeo(p)` | «pluma · 1 bomba · 40 m³» (las bombas con los dos tipos) |
| `textoBombeoNp(b)` | «40 m³ bombeados + 1 bomba pluma» |
| `npSinBombeo` | cuenta también `bomba_pluma_unidades > 0` |
| `errorBombaUnidades(v, max = BOMBA_MAX_UNIDADES)` | tope por parámetro (D9). `MSJ_BOMBA_UNIDADES` queda; nuevo `msjBombaUnidadesNp(10)`: «Las bombas a cobrar van de 0 a 10 en la NP (1 por día; 1,5 si arma y desarma).» |
| `errorBombaM3(v, m3, de = "del pedido")` | «…más que los m³ de la NP (40).» para la NP sin programar |

Comentario de cabecera: sacar «La pluma se guarda pero no va a la NP».

### 6.2 Robot (`lib/zomatik/np-robot.ts`, `lib/zomatik/np.ts`)

- El paso `bomba_pluma` donde hoy está `bomba_arrastre` (buscá `"bomba_arrastre"` en todo `lib/`: pasos, listas de pasos
  antes de Grabar, `unidadServicio`).
- `extrasDeNp`, `deProyecto`, `leerNpParaAjuste`, `ajustarCantidadNp`: sin cambios de lógica (recorren `servicios`).
- `msjProyectoSinBombeo(articulo, tipo, sinProgramar)`: «El proyecto no tiene {artículo} y el pedido lleva bomba {de
  arrastre|pluma} de Rebucret. Agregalo al proyecto en Zomatik (o cambiá el pedido a «La trae el cliente»).» En una NP sin
  programar, el final es «(o anulala y generala con «La trae el cliente»).»

### 6.3 Servidor (`lib/zomatik/np-servidor.ts`)

- `PlantaNpDB`, `ConfigDB`, `plantasNp`: + `bomba_pluma_articulo`. Cadena de 42703: primero con `bomba_pluma_articulo`;
  si falta, la de bombeo-np (pluma null).
- `bombeoDe(planta)` → `{ m3Articulo, arrastreArticulo, plumaArticulo: number | null }`.
- `articulosBombeo`: + `bomba_pluma` (nombre por defecto «BOMBA PLUMA»).
- `serviciosBombeoParaNp`: los tres renglones con su cantidad y precios (`preciosArticulo`). Pedido con pluma y
  `plumaArticulo` null (sin la migración) → `null` (la NP sale sin bombeo, como en bombeo-np, D12).
- `bombeoOtrasNp`: lee también `bomba_pluma_unidades` (sin la columna, 42703 → 0) y suma las NP sin programar que usa el
  pedido (D8): `zomatik_np_uso` activos del pedido → NP con `esNpSinProgramar(marca)` y bombeo propio.
- `bombeoDeLaNp`: `pluma` = `bomba_pluma_unidades`; `nuestro` = cualquiera de los tres no nulo; artículos de los tres.
- `bombeoParaAjuste`: tres `ServicioAjuste`. Regla D5 por renglón. **NP sin programar → los tres con `objetivo: null`**
  (D7). Sin `remitido` (D11).
- `guardarBombeoNp(sb, npId, { m3, unidades, pluma })`: `bomba_pluma_unidades` solo se manda si `pluma` viene definido;
  42703 → se vuelve a guardar sin esa columna.
- `bombeoDeServicios`: + `pluma: c("bomba_pluma")`.
- `detalleBombeo` (Actividad «NP generada»): «Bombeo: 40 m³ bombeados ($ X/m³) + 1 bomba pluma ($ Y), de la lista».
- `estadoPedidos`: por NP también `bomba_pluma_unidades`.

### 6.4 Precio (`lib/zomatik/precio-servidor.ts`, `app/api/zomatik/np/precio/route.ts`, `lib/zomatik/np-cliente.ts`)

`bombeoArticulos: { m3, arrastre, pluma }`; la respuesta `bombeo` suma `pluma` `{ articulo, nombre, precio }` (null sin el
artículo). `LineaBombeo` (np-bloque): «Bombeo en la NP: 40 m³ bombeados · $ X/m³ + 1 bomba pluma · $ Y (lista, sin IVA)».

### 6.5 Pedido (`components/dispatch-scheduling.tsx`)

- «Bombas a cobrar» aparece con **los dos** tipos. Al elegir cualquier tipo, si está vacío, 1. Pasar de arrastre a pluma
  (o al revés) conserva el número.
- Se borra el texto «La bomba pluma todavía no va a la NP: cargala a mano en Zomatik.»; con la llave, la línea «Va a la
  NP: …» sale con los dos tipos.
- «Repetir el último pedido»: copia `bomba_unidades` también con pluma.

## 7. Paso 3 — NP sin programar con bombeo (commit d)

### 7.1 Puro (`lib/zomatik/sin-programar.ts`)

- `DatosSinProgramar` + `bomba_tipo: "arrastre" | "pluma" | null`, `bomba_unidades: number | null`, `bomba_m3: number | null`.
- `validarSinProgramar(input, { hoy, formulaPlanta, conBombeo })`:
  - `conBombeo` false (sin las columnas): los tres en null, sin pedir nada.
  - Bomba + «Rebucret la contrata»: tipo obligatorio (`MSJ_FALTA_TIPO_BOMBA`); bombas con `errorBombaUnidades(v, 10)`
    (vacío → 1); m³ bombeados > 0 y ≤ m³ de la NP (`errorBombaM3(v, m3, "de la NP")`; vacío → los m³ de la NP).
  - Directo o «La trae el cliente»: los tres en null.
  - `bomba_m3` igual a los m³ de la NP se guarda **con el número** (no null: la NP no cambia de m³ como un pedido).
- `FormPrecargaNp` + `bomba_tipo`, `bomba_unidades`, `bomba_m3` (texto con punto: el input es `type="number"`).
  `NOMBRES`: «tipo de bomba», «bombas», «m³ bombeados».
- `precargaDeNp`: con `metodo_descarga = "bomba"` y `bomba_la_pone = "rebucret"` en la NP:
  - `bomba_tipo` = el de la NP; `bomba_unidades` = D10 (`libre` y `m3` de la NP para saber si toma toda); `bomba_m3` =
    mín(`bomba_m3` de la NP, m³ del pedido) — en «programar» el m³ del pedido es lo libre; en «usar», `actual.quantity_m3`.
  - En «usar», como los demás: solo si nadie los tocó y la bomba queda «Rebucret la contrata».
- `MSJ_SIN_PROGRAMAR` + `bomba_lista: (texto) => "Va a la NP: {texto}."` y `bomba_ayuda: "Si la obra lleva varios días de bomba, poné una por día (1,5 si arma y desarma)."`

### 7.2 Servidor (`lib/zomatik/sin-programar-servidor.ts`, `lib/zomatik/np-servidor.ts`)

- `hayBombeoSinProgramar(sb)`: `select("bomba_tipo").limit(0)` sobre la tabla; 42703/PGRST204 → false; memoria 5 min
  (patrón `haySinProgramar`).
- `COLUMNAS_PUBLICAS` + las tres solo si `hayBombeoSinProgramar` (si no, la consulta de siempre: `datosSinProgramar` nunca
  devuelve vacío por esto).
- `crearSinProgramar`: pasa `conBombeo` a `validarSinProgramar`; las tres van en `p` (las toma la función de la sección
  8). Actividad «NP sin programar»: + `Bomba: textoBombeo(...)` si lleva.
- `datosParaRobot` (np-servidor): con `sp`, `serviciosBombeoParaNp` recibe el pedido armado de la fila
  (`{ metodo_descarga, bomba_la_pone, bomba_tipo, bomba_unidades, bomba_m3, quantity_m3: fila.m3 }`), `m3Np` = m³ de la NP y
  `otras = []` (D6). NP nueva y de proyecto, igual que con pedido (6.3 y 6.4 de bombeo-np).
- `rehacerSinProgramar`: sin cambios en TS (la función de la base copia las columnas, sección 8).
- `GET /api/zomatik/np/sin-programar`: + `bombeo: { campos: boolean; plantas: string[] }` (`campos` = columnas en la
  tabla; `plantas` = las que tienen `bombeoDe(planta)`).
- `npsSinProgramar`: la fila de la lista suma «· bomba pluma (1) · 40 m³ bombeados» si lleva (sin precio).

### 7.3 Pantalla (`components/zomatik/np-sin-programar.tsx`)

Con `bombeo.campos` y «Rebucret la contrata», una fila más debajo de Descarga/Bomba/Empresa (inputs de ancho fijo):

```
Tipo de bomba * ( De arrastre ) ( Pluma )   Bombas a cobrar [ 1 ] (?)   m³ bombeados [ 40 ]
Si una parte va por canaleta, poné solo lo bombeado.
Va a la NP: 40 m³ bombeados + 1 bomba pluma.                    ← solo si la planta está en bombeo.plantas
Bombeo en la NP: 40 m³ bombeados · $ X/m³ + 1 bomba pluma · $ Y (lista, sin IVA)   ← solo con «Precio en la NP»
```

- (?) de bombas: `MSJ_SIN_PROGRAMAR.bomba_ayuda`. m³ bombeados sigue a los m³ (`m3BombeadosAlCambiar`).
- Validación en pantalla con las mismas funciones; `listo` exige tipo con «Rebucret la contrata».
- NP de proyecto: «con el precio del proyecto (el proyecto tiene que tenerlo)», como en el pedido.
- La línea de precio reusa `LineaBombeo` (exportarla de `np-bloque.tsx` o moverla a un archivo hermano; no copiarla).

### 7.4 Programar desde la lista y usarla (`components/dispatch-scheduling.tsx`)

`reprogramarNp` y `precargarDeNp` ya llaman a `precargaDeNp`: con 7.1 la precarga trae tipo, bombas y m³ bombeados.
Quedan marcados como tocados (así «habitual» y «último pedido» no los pisan). Con `hayColumnasBombeo` false no se
precargan. La línea «Datos de la NP sin programar: …» los nombra.

Esos datos del pedido son los que después propone «Remitir bombeo» (D5 de remitir-bombeo), por eso se precargan.

## 8. Base de datos — `supabase/migrations/202612091200_bombeo_pluma_sin_programar.sql` (SIN APLICAR)

Va **después** de `202612021200_bombeo_np.sql` y `202612081500_np_sin_programar.sql` (las dos ya aplicadas). Se puede
correr dos veces. Una transacción. Sin funciones `rebucret_*` ni `_rebucret_*`. Para probarla: `ROLLBACK` en vez de `COMMIT`.

```sql
-- Zomatik · bomba pluma en la NP y bombeo en la NP sin programar — SIN APLICAR.
-- Spec: docs/specs/2026-12-09-np-sp-bombeo.md. Va DESPUÉS de 202612021200_bombeo_np.sql y 202612081500_np_sin_programar.sql.
--
-- Qué pasa con los datos ya cargados (se agrega; no se borra ni se cambia ningún dato):
--   zomatik_np_config: bomba_pluma_articulo = 10099001 en Canning y Hudson. bombeo_activo NO se toca.
--   zomatik_np: bomba_pluma_unidades NULL en todas (ninguna NP tiene pluma del sistema).
--   zomatik_np_sin_programar: bomba_tipo, bomba_unidades y bomba_m3 NULL en las filas que ya haya. Esas NP ya salieron
--     sin bombeo; al programarlas, si tenían «Rebucret la contrata», el pedido pide elegir el tipo.
--   scheduled_dispatches: sin cambios (bomba_tipo ya acepta 'pluma').
--   Funciones zomatik_np_crear_sin_programar y zomatik_np_rehacer_sin_programar: se reemplazan (misma firma) para
--     guardar y copiar las tres columnas nuevas.
SET lock_timeout = '3s';
SET statement_timeout = '60s';
BEGIN;

-- Artículo de la pluma, por planta (misma llave bombeo_activo)
ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS bomba_pluma_articulo integer NOT NULL DEFAULT 10099001;
COMMENT ON COLUMN public.zomatik_np_config.bomba_pluma_articulo IS 'Zomatik: código visible de BOMBA PLUMA (spec 2026-12-09). Va con la llave bombeo_activo.';

-- Bombas pluma que el sistema grabó en la NP (nunca 0: sin renglón = NULL)
ALTER TABLE public.zomatik_np ADD COLUMN IF NOT EXISTS bomba_pluma_unidades numeric(6,2);

-- Bombeo de la NP sin programar
ALTER TABLE public.zomatik_np_sin_programar ADD COLUMN IF NOT EXISTS bomba_tipo text;
ALTER TABLE public.zomatik_np_sin_programar ADD COLUMN IF NOT EXISTS bomba_unidades numeric(4,2);
ALTER TABLE public.zomatik_np_sin_programar ADD COLUMN IF NOT EXISTS bomba_m3 numeric(10,3);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_bomba_pluma_unidades_check' AND conrelid = 'public.zomatik_np'::regclass) THEN
    ALTER TABLE public.zomatik_np ADD CONSTRAINT zomatik_np_bomba_pluma_unidades_check CHECK (bomba_pluma_unidades IS NULL OR bomba_pluma_unidades > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_sin_programar_bomba_tipo_check' AND conrelid = 'public.zomatik_np_sin_programar'::regclass) THEN
    ALTER TABLE public.zomatik_np_sin_programar ADD CONSTRAINT zomatik_np_sin_programar_bomba_tipo_check
      CHECK (bomba_tipo IS NULL OR (bomba_tipo IN ('arrastre', 'pluma') AND metodo_descarga = 'bomba' AND bomba_la_pone = 'rebucret'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_sin_programar_bomba_unidades_check' AND conrelid = 'public.zomatik_np_sin_programar'::regclass) THEN
    ALTER TABLE public.zomatik_np_sin_programar ADD CONSTRAINT zomatik_np_sin_programar_bomba_unidades_check CHECK (bomba_unidades IS NULL OR (bomba_unidades >= 0 AND bomba_unidades <= 10));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_sin_programar_bomba_m3_check' AND conrelid = 'public.zomatik_np_sin_programar'::regclass) THEN
    ALTER TABLE public.zomatik_np_sin_programar ADD CONSTRAINT zomatik_np_sin_programar_bomba_m3_check CHECK (bomba_m3 IS NULL OR bomba_m3 > 0);
  END IF;
END;
$$;
COMMENT ON COLUMN public.zomatik_np_sin_programar.bomba_tipo IS 'Tipo de bomba cuando la contrata Rebucret: arrastre o pluma (spec 2026-12-09).';
COMMENT ON COLUMN public.zomatik_np_sin_programar.bomba_unidades IS 'Bombas a cobrar en la NP (1 por día; 1,5 si arma y desarma). Tope 10.';
COMMENT ON COLUMN public.zomatik_np_sin_programar.bomba_m3 IS 'm³ bombeados de la NP. El código usa mín(bomba_m3, m³ de la NP).';
COMMENT ON COLUMN public.scheduled_dispatches.bomba_unidades IS 'Bombas (de arrastre o pluma, según bomba_tipo) a cobrar en este pedido (1 por día; 1,5 si arma y desarma; 0 si la cobra otro pedido).';

-- zomatik_np_crear_sin_programar(p jsonb): igual que en 202612081500 + bomba_tipo, bomba_unidades, bomba_m3
--   (nullif(p->>'bomba_tipo',''), nullif(p->>'bomba_unidades','')::numeric, nullif(p->>'bomba_m3','')::numeric).
-- zomatik_np_rehacer_sin_programar(...): igual + copia bomba_tipo y bomba_unidades, y bomba_m3 = LEAST(bomba_m3, p_m3).
-- Las dos: CREATE OR REPLACE, LANGUAGE plpgsql, SET search_path = public, sin SECURITY DEFINER;
-- REVOKE ALL ... FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO service_role (como en 202612081500).

COMMIT;
RESET lock_timeout;
RESET statement_timeout;
```

- Sin tablas nuevas ni RPC nuevas: las dos funciones se reemplazan con la misma firma y los mismos permisos
  (`test:seguridad` en verde).
- Sin CHECK `bomba_m3 <= m3` a propósito (`rehacer` cambia los m³ de la NP): el código usa el mínimo.
- Plantas de Rebucret por `plant_id` uuid: no hay textos de planta en esta migración.
- Después de aplicarla: regenerar `types/database.ts` (`scripts/generar-tipos.mjs`); mientras, `as never` como en el resto.
- Deshacer: `ALTER TABLE … DROP COLUMN` de las cinco columnas + volver a correr las funciones de `202612081500`.

## 9. Llave

- **Estado esperado hoy**: `bombeo_activo = false` en Canning y Hudson (default de `202612021200`; el código que la usa no
  está publicado). Confirmar antes de publicar:
  `SELECT plant_id, activo, bombeo_activo, bombeo_desde FROM zomatik_np_config;`
- Con la llave apagada: el pedido y la NP sin programar **guardan** tipo, bombas y m³ bombeados (sin llave, como 6.1 de
  bombeo-np), pero ninguna NP lleva bombeo. NP, edición, ajuste y remito, como hoy.
- **Antes de prender**, en Zomatik (con Bautista): 10099001, 10099003 y 10099004 con «Exportar en Lista de Precios: Sí» y
  precio en las listas activas de NP y NP2; «Actualizar desde Zomatik» en Vínculos (código de sistema); que BOMBA PLUMA y
  BOMBA DE ARRASTRE acepten 1,5.
- **Prender** (una planta, probar con un pedido real y una NP sin programar):
  `UPDATE zomatik_np_config SET bombeo_activo = true, bombeo_desde = now() WHERE plant_id = '<id de la planta>';`
- Recomendado: prenderla cuando esté publicado «Remitir bombeo» (P4). Si se prende antes, el bombeo de las NP del sistema
  queda pendiente en Zomatik hasta remitirlo a mano (igual que hoy con las NP del vendedor).

## 10. Textos nuevos o que cambian

| Dónde | Texto |
|---|---|
| Pedido y diálogo, con pluma | «Va a la NP: 40 m³ bombeados + 1 bomba pluma.» |
| Actividad del pedido | «Bomba: pluma · 1 bomba · 40 m³» |
| Bombas en la NP sin programar | «Las bombas a cobrar van de 0 a 10 en la NP (1 por día; 1,5 si arma y desarma).» |
| m³ bombeados en la NP sin programar | «Los m³ bombeados no pueden ser más que los m³ de la NP (40).» |
| (?) de bombas en el diálogo | «Si la obra lleva varios días de bomba, poné una por día (1,5 si arma y desarma).» |
| Proyecto sin la pluma | «El proyecto no tiene BOMBA PLUMA y el pedido lleva bomba pluma de Rebucret. Agregalo al proyecto en Zomatik (o cambiá el pedido a «La trae el cliente»).» |
| Lista «NP sin programar» | «… · 40 m³ · bomba pluma (1) · 40 m³ bombeados · desde el …» |
| Se borra | «La bomba pluma todavía no va a la NP: cargala a mano en Zomatik.» |

## 11. Pruebas

**Cambios permitidos en pruebas de bombeo-np** (código sin publicar): en `zomatik-bombeo.test.mjs`, agregar `pluma: 0` a los
objetos esperados de `bombeoDelPedido`, `bombeoParaNp` y `objetivoBombeo` **sin cambiar ningún otro número**; la línea
«pluma → null» pasa a esperar `{ m3: 40, unidades: 0, pluma: 1 }`; en `bombeoParaGuardar`, el caso pluma espera
`{ bomba_tipo: "pluma", bomba_unidades: 1 }`. Se borran los dos casos del 6.6 (5.2). Nada más. Ninguna prueba de HEAD
(fibra, NP sin programar, Z1, ajuste) cambia.

Nuevas en `zomatik-bombeo.test.mjs`:
1. `bombeoDelPedido`: pluma → `{ 40, 0, 1 }`; pluma sin bombas → 1; pluma 1,5; pluma con «La trae el cliente» → null.
2. `objetivoBombeo` con cambio de tipo (NP con arrastre 1, pedido pasa a pluma 1) → `{ m3, unidades: 0, pluma: 1 }`.
3. Textos: `textoBombeoNp({ m3: 40, unidades: 0, pluma: 1 })` = «40 m³ bombeados + 1 bomba pluma»; `textoBombeo` «pluma · 1 bomba · 40 m³».
4. `esHormigon("BOMBA PLUMA")` false.
5. Robot NP nueva: hormigón + m³ BOMBEADOS + BOMBA PLUMA con precio de la copia; con fibra → 4 renglones; sin precio de la
   pluma → error antes del número, sin grabar; nunca arrastre y pluma juntas.
6. Robot NP de proyecto: se queda la pluma del proyecto con la cantidad del pedido; proyecto sin pluma → error con el texto
   de la sección 10.
7. Ajuste/edición: NP con pluma nuestra, finaliza 32 de 40 → m³ 32 y pluma igual, un Grabar; tipo arrastre → pluma en una
   NP sin renglón pluma → arrastre a 0, hormigón ajustado y aviso «no tiene el renglón de BOMBA PLUMA» una vez; NP de
   arrastre nuestra con una pluma cargada a mano y pedido de arrastre → la pluma no se toca (D5).
8. Sin `bomba_pluma_articulo` (42703 en `plantasNp`): pedido con pluma → NP sin servicios; pedido con arrastre → igual que
   bombeo-np.
9. D8: pedido de 45 que usa 40 de una NP sin programar con 40 m³ bombeados + 1 bomba → la adicional de 5 lleva 5 m³
   bombeados y **0** bombas.

Nuevas en `zomatik-sin-programar.test.mjs` (puro):
10. `validarSinProgramar` con `conBombeo`: falta tipo → error; bombas «10» ok, «10,5» y «11» error; m³ bombeados 45 con NP
    de 40 → «…m³ de la NP (40).»; vacíos → 1 bomba y los m³ de la NP; directo o cliente → los tres null; `conBombeo` false →
    los tres null aunque vengan.
11. `precargaDeNp` «programar»: NP 40, libre 40, 1,5 bombas pluma → tipo pluma, bombas 1,5, m³ bombeados 40. Libre 15
    (usada en parte) con 3 bombas → bombas 1, m³ bombeados 15. «usar»: no pisa bombas tocadas; con «La trae el cliente» en
    el pedido, no precarga tipo.

Nuevas en `zomatik-np-servidor.test.mjs` (base falsa):
12. Crear con bombeo: la RPC recibe `bomba_tipo/_unidades/_m3`; Actividad con «Bomba: …». Sin las columnas (42703 en el
    sondeo): crea igual, sin bombeo, y `datosSinProgramar` sigue devolviendo la fila.
13. `trabajarGenerar` de una NP sin programar con pluma y la llave → `generarNp` recibe servicios m³ 40 + pluma 1; llave
    apagada → sin servicios.
14. `bombeoParaAjuste` de una NP sin programar → los tres con `objetivo: null` (D7); el ajuste sale «nada» y
    `usoALoDespachado` corre (combinación de 5.1).

`zomatik-z1.test.mjs`:
15. Llave del bombeo prendida, pedido con bombeo y NP con m³ BOMBEADOS + BOMBA PLUMA → el remito de Z1 lleva el hormigón y
    los de bombeo **en 0** (D1).

Pasan sin cambios: `test:zomatik-np`, `test:zomatik-z1`, `test:zomatik-ajuste`, `test:zomatik-edicion`,
`test:zomatik-np-traer`, `test:programacion`, `test:seguridad`. `tsc` sin errores nuevos en lo tocado; borrar `.next` y
`next build --webpack`.

## 12. Criterios de aceptación (preview; migración aplicada; llave prendida en una planta de prueba)

1. `grep` de `bombeo` en `lib/zomatik/z1-robot.ts` y `z1-servidor.ts`: nada. Un remito de Z1 contra una NP con bombeo deja
   esos renglones en 0.
2. Pedido 40 m³, bomba, «Rebucret la contrata», **Pluma**: aparece «Bombas a cobrar» = 1 y «m³ bombeados» = 40; la línea
   «Va a la NP: 40 m³ bombeados + 1 bomba pluma.». La NP sale con hormigón 40, m³ BOMBEADOS 40 y BOMBA PLUMA 1 a precio de
   lista; `zomatik_np.bombeo_m3 = 40`, `bomba_pluma_unidades = 1`, `bomba_unidades` null.
3. Mismo pedido con arrastre: como bombeo-np (BOMBA DE ARRASTRE 1). Con fibra: 4 renglones.
4. Cambio el pedido de arrastre a pluma con la NP ya en Zomatik (edición prendida): la arrastre queda en 0 y llega un
   aviso (Actividad + mail, uno) de que la NP no tiene BOMBA PLUMA.
5. «NP sin programar» de 40 m³ con pluma 1,5 y 30 m³ bombeados: la NP sale con 30 m³ BOMBEADOS + 1,5 BOMBA PLUMA; la lista
   la muestra «bomba pluma (1,5) · 30 m³ bombeados». «Programar» (toma toda) precarga Pluma, 1,5 y 30.
6. Programar 25 de una NP sin programar de 40 con 3 bombas: precarga 1 bomba y 25 m³ bombeados (si la NP tenía 40
   bombeados). Al finalizar el pedido, el bombeo de la NP **no cambia** en Zomatik.
7. Pedido de 45 sobre esa NP de 40 con bombeo: la NP adicional de 5 lleva 5 m³ bombeados y ninguna bomba.
8. Llave apagada: pedido y NP sin programar guardan los datos de bomba; ninguna NP lleva bombeo; Z1, ajuste y edición
   como hoy.
9. Sin la migración nueva (preview antes de aplicarla): el diálogo no muestra tipo/bombas/m³ bombeados; un pedido con
   pluma genera la NP sin bombeo; nada da error.
10. Ningún texto, fixture ni prueba tiene nombres de clientes, CUIT ni montos reales.

## 13. Riesgos

| Riesgo | Qué se hace |
|---|---|
| Doble cobro de bomba con «Remitir bombeo» | D1: Z1 no remite bombeo. Prueba 15 |
| El ajuste baja un renglón de bombeo por debajo de lo ya remitido por «Remitir bombeo» | Hoy no pasa (esa rama no está publicada y suele remitirse después de finalizar). D11: quien publique segundo conecta `remitido` |
| Bombeo de una NP sin programar que se cierra con saldo de bombeo pendiente | D7: queda en Zomatik; lo remite «Remitir bombeo» o una persona. Se ve en «Remitir bombeo» del pedido |
| 10099001 sin «Exportar en Lista: Sí» | La NP queda en error con el mensaje de qué hacer (D7 de bombeo-np), sin tocar Zomatik |
| Merge grande sobre dos ramas sin publicar | Commits separados (sección 5); el revisor mira el diff de cada uno contra `feat/np-sin-programar` |

## 14. Texto para `docs/migracion-loop/zomatik.md` (sección 38)

```markdown
## 38. Bombeo en la NP: arrastre, pluma y NP sin programar (09/12/2026) — se suma a 27 y 37

Specs: `docs/specs/2026-12-02-bombeo-en-np.md` (sin su 6.6) y `docs/specs/2026-12-09-np-sp-bombeo.md`.

- El pedido y la NP sin programar dicen tipo de bomba (arrastre o pluma), bombas a cobrar y m³ bombeados.
- Con la llave `bombeo_activo` de la planta, la NP sale con m³ BOMBEADOS (10099003) + BOMBA DE ARRASTRE (10099004) o
  BOMBA PLUMA (10099001), a precio de lista (en la de proyecto, los del proyecto).
- El remito de Z1 deja el bombeo en 0: lo remite «Remitir bombeo» (remito aparte).
- El ajuste y la edición no tocan el bombeo de una NP sin programar.
```

## 15. Preguntas para el dueño

1. **(P1) Tope de bombas en una NP sin programar.** (A, recomendado) 10 (puede ser de varios días). (B) 3, como un pedido.
2. **(P2) Programar una parte de una NP sin programar con bombas:** (A, recomendado) precarga 1 bomba por pedido (las de
   la NP solo si el pedido la usa entera). (B) Precarga siempre las de la NP.
3. **(P3) Llave de la pluma.** (A, recomendado) La misma que la de arrastre (`bombeo_activo`). (B) Una aparte.
4. **(P4) ¿Cuándo prender el bombeo en la NP?** (A, recomendado) Junto con «Remitir bombeo». (B) Apenas se publique esta
   rama (el bombeo queda pendiente en Zomatik hasta remitirlo a mano, como hoy).
