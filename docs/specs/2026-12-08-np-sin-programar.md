# NP sin programar: generar la NP antes del pedido y precargarla al programar (08/12/2026)

Rama `feat/np-sin-programar` (desde origin/main dc3f7ea). Spec del arquitecto. Sin montos, clientes ni CUIT (repo público).
Estado: preguntas de la sección 11 **respondidas el 08/12** (ver «Decisiones del dueño 08/12»). Fase 1: la bomba es
solo un dato para precargar.

## Decisiones del dueño 08/12

1. **(P1) Sí:** una NP sin programar se puede repartir en varios días. Conserva el saldo hasta usarlo o devolverlo; si
   queda menos de 1 m³ se cierra como hoy. El ajuste y la edición al finalizar un pedido **no** la bajan a lo
   despachado (D11 tal cual).
2. **(P2) La generan** los gerenciales y quien tiene permiso de precios de NP (`precios_np`) (D16 tal cual).
3. **(P3) Sin aviso** de los 7 días: ni mail ni fila en rojo. Se saca D13 y todo lo que depende de él: `debeAvisar`,
   `avisarSinProgramar`, la columna `aviso_at`, los textos `mail_titulo`/`mail_lineas`, el llamado desde `pasadaNp`,
   la prueba 4 y el criterio de aceptación 5. La lista sigue mostrando «desde el … (hace N días)».

Pedido del dueño: «Una opción de generar NP sin programar la fecha. Queda pendiente y luego Titan (quien programa) puede
llamarla y se precarga toda la información de la NP que se hizo en mi sistema.»

---

## 0. Qué hay hoy (relevado en el código)

| Pieza | Dónde | Qué hace hoy | Qué importa acá |
|---|---|---|---|
| NP del sistema | `zomatik_np` (`202610222200`) | Una fila por NP. `scheduled_dispatch_id` puede ser NULL (traídas). `UNIQUE (scheduled_dispatch_id, n)`: con NULL no choca. `marca` UNIQUE | Una NP sin pedido entra sin cambiar la tabla |
| Saldo | `zomatik_np_saldo`, `saldoNp` | libre = m³ − lo que comprometen los usos | Sin usos, libre = m³: la NP sin programar **ya es una NP con saldo** |
| Uso por pedido | `zomatik_np_uso` | Un pedido toma m³ de una NP (`zomatik_np_reservar`) | Programar = un uso más, como «Usar NP con saldo» |
| Generar | `trabajarGenerar` (np-servidor 1969) | Lee el estado del pedido: **sin pedido = «cancelado» → la anula** | Hay que exceptuar la NP sin programar |
| Datos para el robot | `datosParaRobot` (1668) | Obra, fibra y R/X salen **del pedido** (`remito_tipo_para`, `fiber_kg_per_m3`, `construction_sites`) | Sin pedido, de la tabla nueva |
| Precio | `precioDeNp` / `zomatik_np_precio` | Clave = pedido. Sin pedido → `null` (lista) | Sin pedido, de la tabla nueva |
| Fecha de entrega | `generarNp` (np-robot 442/520) | `fecha_entrega` es **obligatoria** en Zomatik | Va la tentativa o la de hoy |
| Marca | `marcaNp` (np.ts 186), `tieneMarcaDelSistema` (1549), `esNpTraida` (1307) | «Sistema Rebucret - pedido X - NP n». Traer por número rechaza lo que tiene «sistema rebucret pedido» | Marca nueva y que «traer» la reconozca |
| Lista «NP con saldo» | `npsConSaldo` (1432), `components/zomatik/np-saldos.tsx` | NP ok con libre y sin pedido activo, «desde el … (hace N días)», **Reprogramar** (precarga cliente, obra, fórmula, m³) y Devolver | Ya es la lista «pendiente hasta usarse». Se suma una sección |
| Reprogramar | `reprogramarNp` (dispatch-scheduling 699) | Abre el alta con cliente, obra (del pedido viejo), fórmula, m³ libre y elección «saldo» | Es la precarga; falta el resto de los datos |
| Aviso, freno B y caja | `candidatosAvisoNp`, `frenoPorSaldo`, `np-saldo-cliente.tsx` | Con cliente: toda NP ok con libre | La NP sin programar aparece sola |
| Traer por número | `traerNp` | NP ya en el sistema → «ya_estaba» (se usa como saldo) | Igual |
| Fecha al usar | `sincronizarPedido` 1128 | Una **traída** toma la fecha del pedido si nadie más la usa | Igual para la sin programar |
| Ajuste al finalizar | `planificarAjuste` (ajuste.ts 151), decisión 16 del 13/11 | Al terminar el pedido, la NP **baja a lo despachado** y se cierra si nadie más la usa | Choca: se perdería el saldo de una NP para varios días (P1) |
| Edición al cambiar el pedido | `npEditable` (ajuste.ts 396) | Una NP del sistema editable baja en Zomatik y queda sin libre | Igual que arriba (P1) |
| Bombeo en la NP | `feat/bombeo-np` | **No está en main** | Bomba solo como dato para precargar; el renglón de bombeo, fase 2 |

**Conclusión:** una NP sin pedido, generada por el robot de siempre, ya cae en todo lo que existe (saldo, lista, aviso, freno,
caja, traer, Z1, control de eliminadas). Faltan: que el robot no la anule, de dónde saca los datos del pedido, la marca,
guardar los datos para la precarga y la regla del ajuste.

## 1. Objetivo

Que un gerencial (o quien vende) genere la NP en Zomatik apenas se cierra la venta, sin fecha ni camión, y que quien programa
la encuentre en Programación y, al usarla, el pedido se complete solo con lo que se cargó.

## 2. Alcance

- Botón **«NP sin programar»** en Programación → diálogo con: planta, cliente, obra (opcional), fórmula, m³, R/X, NP nueva o
  de un proyecto, precio (solo con `precios_np.editar`), fibra, descarga (bomba/canaleta), quién pone la bomba (y empresa),
  observaciones y entrega en Zomatik (tentativa; por defecto hoy).
- El robot de NP la genera **sin pedido** (misma cola, misma pasada, mismo turno). Se autoriza como cualquier NP del sistema.
- Sección **«NP sin programar»** arriba de «NP con saldo» en Programación: todas, en cualquier estado, hasta que se usen o se
  devuelvan, con los días que lleva y aviso a los X días (P3).
- **Programar** desde la lista: abre el alta del pedido con todo precargado. Usarla desde el aviso, la caja «Saldo a favor…»
  o «Traer NP» por número: completa los campos que nadie tocó.
- Uso parcial: el resto sigue en la lista con su saldo.
- Migración nueva (tabla + función), **sin aplicar**. Sin ella no aparece el botón y nada cambia.

## 3. Fuera de alcance

- Renglón de **bombeo** en la NP (fase 2, después de publicar `feat/bombeo-np`). Ahora la bomba es solo dato para precargar.
- Editar una NP sin programar (m³, precio, fecha): se devuelve y se genera otra.
- Varios hormigones en una misma NP sin programar (una NP por hormigón).
- Crear cliente u obra desde el diálogo (se crean como hoy).
- Generarla desde otra pantalla que no sea Programación.
- Precio del exceso: si el pedido pide más que la NP, el resto va en NP adicional **a lista de hoy** (decisión 2 del 04/12).

## 4. Decisiones

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| D1 | **Una NP sin pedido en `zomatik_np`** (`scheduled_dispatch_id` NULL, `n = 1`, `tipo` nueva/proyecto), la genera el robot de siempre | Cae sola en saldo, lista, aviso, freno, caja, Z1, autorización y control de eliminadas. No hay un segundo camino | **Pedido sin fecha** en `scheduled_dispatches`: `scheduled_arrival_time` es NOT NULL y todas las pantallas, la cola de carga y los reportes suponen un día; además no deja repartir la NP en varios días. **Robot aparte**: duplicaría marca, búsqueda, autorización y precio |
| D2 | **Datos del pedido en una tabla aparte** `zomatik_np_sin_programar` (1 fila por NP, clave `np_id`), solo `service_role` | `zomatik_np` es del robot y la lee el navegador (GRANT SELECT anon): ahí no puede ir el precio. La tabla aparte deja el robot igual y se lee solo por la API | Columnas nuevas en `zomatik_np` (precio visible al navegador; mezcla datos del formulario con estado del robot). Guardar en `zomatik_np_precio` (su clave es el pedido) |
| D3 | **Marca** `Sistema Rebucret - NP sin programar 1a2b3c4d` (8 primeros del `id` de la NP, ASCII). `esNpSinProgramar(marca)` por prefijo. `tieneMarcaDelSistema` reconoce también `sistema rebucret np sin programar` | Única (UNIQUE de `marca`), la busca el robot como siempre (`tieneMarca`), y «Traer NP» no la duplica | «… pedido sinprog-…» (mentiría y rompe la lectura de Actividad); columna `origen` en `zomatik_np` (migración en la tabla del robot) |
| D4 | **Alta atómica** con `zomatik_np_crear_sin_programar(p jsonb)`: inserta la NP (`pendiente`) y su fila de datos en una transacción. El `id` lo manda la pantalla (uno por apertura del diálogo): doble clic = misma NP (`ON CONFLICT DO NOTHING` → devuelve el id existente) | Nunca una NP sin datos ni datos sin NP; sin duplicados por doble clic | Dos inserts desde el servidor |
| D5 | **Robot sin pedido:** `trabajarGenerar` no mira el pedido si `esNpSinProgramar`. `datosParaRobot` toma obra, fibra, R/X, precio y vendedor de la fila de datos. `fecha` = entrega tentativa o hoy | Lo mínimo para no anularla | — |
| D6 | **Precio:** con `precios_np.editar`, lista o puesto a mano (misma línea y misma ruta `/api/zomatik/np/precio` **sin** `pedido_id`). Se guarda en la fila de datos; `precioDeNp` lo lee si la NP no tiene pedido. Nunca sale al navegador fuera de esa ruta | Titan no tiene `precios_np` (permisos.ts 370) | — |
| D7 | **Freno de saldo al generar:** si el cliente ya tiene NP con saldo del mismo artículo, planta y R/X (`npsConSaldo` con cliente y fórmula), no se genera sin «Generar igual» con motivo (≥ 5 letras), que queda en la fila y en Actividad | Misma regla que el freno B del 03/12: no duplicar NP | Dejar generar sin aviso |
| D8 | **Programar = usar NP con saldo** (`tipo: "saldo"`, `np_id`). Ningún cambio en `planificarNp`, `zomatik_np_reservar` ni Z1 | Es el camino que ya funciona con traídas y saldos | Ponerle el `scheduled_dispatch_id` del primer pedido (pasaría a ser «propia» y cambiaría ajuste, edición y Z1) |
| D9 | **Precarga:** desde «Programar», todos los campos (pisa el formulario vacío). Desde aviso / caja / traer, **solo los campos que nadie tocó** (patrón `precargaPedido`, origen nuevo «np», que manda sobre «habitual» y «último pedido») | Quien programa no pierde lo que ya escribió | Pisar todo siempre |
| D10 | **Fecha al usarla:** la NP toma la fecha del pedido en el sistema si nadie más la usa (como la traída, `sincronizarPedido` 1128). En Zomatik queda la tentativa (25.5: no hace falta moverla) | Si no, `planificarNp` (paso 1) la desvincularía o pediría «¿mover la fecha?» | Exigir la fecha al generarla |
| D11 | **(P1) El saldo no se baja solo:** al terminar un pedido que la usó, el ajuste **no baja el libre** de una NP sin programar (solo crece si se despachó de más, como hoy) y `npEditable` dice «no» («Es una NP sin programar: su saldo queda para otro pedido.»). Excepción: si lo que queda libre es **menos de 1 m³**, se ajusta y se cierra como hoy (decisión 16) | El dueño la quiere para repartir en varios días; con la decisión 16 el resto se perdería al terminar el primer pedido (riesgo ya anotado en la spec del 03/12, 12) | (B) igual que hoy: al terminar el primer pedido baja a lo despachado y se cierra |
| D12 | **Lista:** sección «NP sin programar» en `np-saldos.tsx`. Entran todas las NP sin programar que no estén anuladas, vaciadas ni cerradas, **aunque un pedido activo use una parte** (se ve «usada en parte»), mientras tengan libre > 0 o no estén `ok` todavía. Salen de «NP con saldo» (no se repiten) | Que nunca se pierdan, ni mientras se generan ni con error | Mezclarlas en «NP con saldo» (no se distinguen ni se ven las que fallaron) |
| D13 | **(P3) Aviso a los 7 días** sin programar, contados desde la creación o el último uso (lo más nuevo): la fila se pone roja y **un** mail a gerenciales (`avisarGerenciales`) por período (`aviso_at`). Lo manda la pasada de NP (cada 10 min, solo base) | Es lo que pidió el dueño; un mail por NP y por período, no uno cada 10 min | Mail diario |
| D14 | **Antes de salir en Zomatik:** «Anular» (pendiente o error, sin paso de Grabar: misma regla que `plan.anular`). Ya en Zomatik: «Devolver el saldo» de siempre (sin despachos la vacía el robot; con despachos, DEVOL a mano). «Generar ahora» con error: `procesarNp({ npId })` | Reusa todo | Botones nuevos de devolución |
| D15 | **Revisar → «Generar otra»** (`revisarNp`): con una NP sin programar, anula y crea otra con los mismos datos (función de D4 con `id` nuevo) | Hoy sin pedido no se rehace nada | Dejarla anulada |
| D16 | **Permiso (P2):** generar = gerencial o `precios_np.editar`. Programarla = `programacion.cargar` (como hoy). Lista = `programacion.ver` | Generar la NP es un acto comercial (precio); Titan programa | Sección nueva de permisos |
| D17 | **Sin la migración**: `haySinProgramar(sb)` (lee la tabla con `limit 0`; 42P01/PGRST205 → false, memoria 5 min, patrón `hayPasarVieja`). Sin ella: sin botón, sin sección, la ruta responde `{ sinMigracion: true }` | El código se publica antes que la migración | — |

## 5. Archivos

| Archivo | Cambio |
|---|---|
| `lib/zomatik/np.ts` | `PREFIJO_SIN_PROGRAMAR`, `marcaSinProgramar(npId)`, `esNpSinProgramar(marca)`; `tieneMarcaDelSistema` suma ` sistema rebucret np sin programar `. `esNpTraida` no cambia (sigue en false) |
| `lib/zomatik/sin-programar.ts` **(nuevo, puro)** | Tipo `DatosSinProgramar`; `validarSinProgramar(input)` (m³ > 0 y ≤ 200, R/X, fórmula de la planta, proyecto con código, fibra con `errorFibraKgM3`, observaciones ≤ 500, fecha ≥ hoy); `precargaDeNp({ datos, libre, actual, tocados, desde: "programar" \| "usar" })` → `{ cambios, campos }`; `ultimoMovimiento`, `diasSinProgramar`, `debeAvisar(fila, ahora)`; `conservaSaldo(libreQueda)` (D11, `MIN_SALDO_CONSERVA = 1`); textos `MSJ_SIN_PROGRAMAR` (§7). Patrón: `np-reservada.ts` |
| `lib/zomatik/sin-programar-servidor.ts` **(nuevo)** | `haySinProgramar`; `crearSinProgramar({ datos, id, usuario, usuarioId, puedePrecio, descarte })` (valida cliente y fórmula vinculados, llave de la planta, proyecto con `validarProyecto`, freno D7, precio con `guardarPrecio`-style contra la lista de la copia, RPC de D4, Actividad); `npsSinProgramar({ plantId })` (lista D12, **sin precio**); `datosSinProgramar(sb, npIds)` (sin precio, para `npsConSaldo`); `datosParaRobotSinProgramar(sb, npId)` (con precio, solo servidor); `anularSinProgramar`; `avisarSinProgramar(sb)` (D13); `rehacerSinProgramar` (D15) |
| `app/api/zomatik/np/sin-programar/route.ts` **(nuevo)** | `GET` lista (`programacion.ver`). `POST { accion: "crear", id, datos, precio?, descarte? }` (permiso D16; precio solo con `precios_np.editar`, si no se ignora), `{ accion: "generar", np_id }` y `{ accion: "anular", np_id }` (`programacion.cargar`). Después de crear o generar: `after(() => procesarNp({ npId }))`. Respuestas 200 / 409 (`{ saldo: [...] }` del freno) / 422 / 503 (`sinMigracion`). Patrón: `np/traer/route.ts` y `np/route.ts` |
| `lib/zomatik/np-servidor.ts` | `aTrabajar`, `sinAutorizar`, `procesarNp`: opción `npId` (como `pedidoId`, incluye `error`). `trabajarGenerar`: D5. `datosParaRobot`: sin pedido y `esNpSinProgramar` → datos de la fila. Referencia de Actividad y mails: `refNp(np)` = «Pedido abcd1234» o «NP sin programar abcd1234». `npsConSaldo`: con cliente, adjunta `sin_programar` (sin precio); sin cliente (lista), las saca (van a su sección). `sincronizarPedido` 1124–1132: la fecha también para `esNpSinProgramar`; Actividad «El pedido usa N m³ de la NP sin programar …». `revisarNp` «otra»: D15. `pasadaNp`: al final, `avisarSinProgramar` (try/catch, no corta) |
| `lib/zomatik/precio-servidor.ts` | `precioDeNp`: sin pedido y sin programar → precio de la fila si es de su fórmula (origen `manual`); si no, `null` (lista). `congelarPrecio` sin cambio (no aplica) |
| `lib/zomatik/ajuste.ts`, `lib/zomatik/ajuste-servidor.ts` | (P1) `npEditable`: «no» con el texto de D11. `planificarAjuste`: entrada `conservar: Set<np_id>`; para esas, `obj = max(piso, m³ de la NP)` salvo `!conservaSaldo(m³ − piso)` (queda < 1 m³ → `obj = piso`, como hoy). `planDelPedido` arma el set con `esNpSinProgramar(marca)` |
| `lib/zomatik/np-cliente.ts` | `NpSaldo.sin_programar: DatosSinProgramarPublico \| null`; `cargarNpSinProgramar`, `crearNpSinProgramar`, `accionNpSinProgramar` |
| `lib/permisos.ts` | `puedeGenerarNpSinProgramar(u)` (D16) |
| `components/zomatik/np-sin-programar.tsx` **(nuevo)** | El diálogo (§6.1). Patrón de la línea de precio: `np-bloque.tsx` (`leerPrecioNp`); R/X por defecto con `tipoEsperado` (`lib/remito-aviso.ts`); proyectos con `/api/zomatik/np/proyectos`; vincular con `vincular-cartel.tsx`. Inputs de ancho fijo |
| `components/zomatik/np-saldos.tsx` | Sección «NP sin programar» (§6.2), arriba de «NP con saldo» |
| `components/zomatik/np-bloque.tsx` | Prop nueva `onPrecargaNp?(np: NpSaldo)`: se llama al usar (aviso, caja, traer «ya_estaba») una NP con `sin_programar` |
| `components/dispatch-scheduling.tsx` | Botón «NP sin programar» (con permiso y alguna planta con llave). `reprogramarNp`: con `sin_programar`, precarga todo (D9) y fecha = tentativa si es futura, si no mañana 08:00. `onPrecargaNp`: `precargaDeNp(desde: "usar")` sobre los campos no tocados y los marca tocados (así «habitual» no los pisa). Línea «Datos de la NP sin programar: …» |
| `supabase/migrations/202612081500_np_sin_programar.sql` **(nuevo, SIN APLICAR)** | §8 |
| `lib/__tests__/zomatik-sin-programar.test.mjs` **(nuevo)**; ampliar `zomatik-np.test.mjs`, `zomatik-np-servidor.test.mjs`, `zomatik-ajuste.test.mjs`, `zomatik-np-traer.test.mjs` | §9. Sumar el nuevo al script `test:zomatik-np` |
| `docs/migracion-loop/zomatik.md` | Sección 37 (texto en §12) |

**No se toca:** `np-robot.ts`, `z1*.ts`, `edicion-servidor.ts`, `planificarNp`, `zomatik_np_reservar`, `entrega-dialog.tsx`,
`add-dispatch-dialog.tsx`. Sin dependencias nuevas.

## 6. Pantalla

### 6.1 Diálogo «Generar NP sin programar»

```
Generar NP sin programar
Queda en Zomatik y en Programación hasta que alguien la programe.

Planta [Hudson ▾]   Cliente [____________ ▾]   Obra [Sin obra todavía ▾]
Hormigón [H30 ▾]    m³ [ 40 ]   Remito ( R ) ( X )   ( NP nueva ) ( De un proyecto [▾] )
Precio por m³: lista $ … (sin IVA) · [Poner otro]            ← solo con «Precio en la NP»
Fibra [   ] kg/m³   Descarga ( Bomba ) ( Directo / canaleta )   Bomba: ( Rebucret la contrata ) ( La trae el cliente ) [Empresa ▾]
Observaciones [__________________________________]
Entrega en Zomatik (tentativa) [08/12/2026]   Si no sabés, dejá hoy: al programar vale la fecha del pedido.
                                                        [Cancelar] [Generar NP]
```

- Solo plantas con la llave de NP prendida. Fórmulas de la planta vinculadas con Zomatik (sin vínculo: el cartel de vincular).
- Freno D7 (409): caja ámbar «Este cliente ya tiene NP con saldo de este hormigón: NP2 0001-… (12 m³). ¿Generar otra igual?» +
  «Motivo» + [Generar igual].
- Al terminar: «Listo: la NP se está generando en Zomatik. Queda en «NP sin programar».»

### 6.2 Sección en Programación

```
NP sin programar · 3 esperando programarse
Generando  · Cliente A · Obra X · H30 · 40 m³ · desde el 08/12 (hoy)
Con error  · Cliente B · H21 · 10 m³ · «Falta vincular la fórmula»            [Generar ahora] [Anular]
Lista      NP2 0001-… · Cliente C · H30 · 15 m³ libres de 40 (usada en parte) · desde el 01/12 (hace 7 días)  ← en rojo
                                                   [Ver en Zomatik] [Programar] [Devolver el saldo]
```

«Programar» abre el alta con todo precargado y la NP elegida (`m³` = libre). Con `programacion.cargar`; los demás, solo lectura.

## 7. Textos (`MSJ_SIN_PROGRAMAR`)

| Clave | Texto |
|---|---|
| boton | NP sin programar |
| titulo | Generar NP sin programar |
| bajada | Queda en Zomatik y en Programación hasta que alguien la programe. |
| fecha_ayuda | Si no sabés, dejá hoy: al programar vale la fecha del pedido. |
| sin_obra | Sin obra todavía |
| freno | Este cliente ya tiene NP con saldo de este hormigón: {lista}. ¿Generar otra igual? |
| freno_motivo | Motivo (por qué hace falta otra) |
| listo | Listo: la NP se está generando en Zomatik. Queda en «NP sin programar». |
| seccion | NP sin programar · {n} esperando programarse |
| generando | Generando en Zomatik… |
| con_error | Con error: {mensaje} |
| parte | usada en parte |
| dias | desde el {dd/mm} (hace {n} días) |
| programar | Programar |
| anular | Anular · «¿Anular la NP? Todavía no está en Zomatik.» |
| se_genera_ya | Se está generando: esperá un minuto. |
| precarga | Datos de la NP sin programar: {campos}. |
| no_editable | Es una NP sin programar: su saldo queda para otro pedido. |
| mail_titulo | NP sin programar hace {n} días: {numero} |
| mail_lineas | {cliente} · {hormigón} · {libre} m³ libres de {m3} · generada por {quien} el {dd/mm}. · Programala o devolvé el saldo desde Programación › NP sin programar. |
| act_creada | NP sin programar: {m3} m³ de {hormigón} (pendiente de generar) |
| act_igual | Generada igual con saldo del cliente. Motivo: {motivo} |
| act_usada | El pedido usa {m3} m³ de la NP sin programar {numero} |

## 8. Base de datos — `supabase/migrations/202612081500_np_sin_programar.sql` (SIN APLICAR)

`SET lock_timeout='3s'; SET statement_timeout='60s';` Se puede correr dos veces (`IF NOT EXISTS`, `CREATE OR REPLACE`).

```
zomatik_np_sin_programar
  np_id               uuid PK REFERENCES zomatik_np(id) ON DELETE CASCADE
  plant_id            uuid NOT NULL REFERENCES plants(id)
  client_id           uuid NOT NULL REFERENCES clients(id)
  construction_site_id uuid NULL REFERENCES construction_sites(id) ON DELETE SET NULL
  formula_id          uuid NOT NULL REFERENCES formulas(id)
  m3                  numeric(10,3) NOT NULL CHECK (m3 > 0)          -- lo pedido al generarla (la NP puede cambiar después)
  remito_tipo         text NOT NULL CHECK (remito_tipo IN ('R','X'))
  tipo                text NOT NULL CHECK (tipo IN ('nueva','proyecto')), proyecto_codigo integer (CHECK como zomatik_np)
  precio_m3           numeric(14,2) NULL CHECK (precio_m3 IS NULL OR precio_m3 > 0)   -- NULL = lista
  lista_codigo        integer NULL, precio_lista_m3 numeric(14,2) NULL
  fiber_kg_per_m3     numeric(6,2) NULL CHECK (fiber_kg_per_m3 IS NULL OR fiber_kg_per_m3 >= 0)
  metodo_descarga     text NULL CHECK (metodo_descarga IN ('bomba','directo'))
  bomba_la_pone       text NULL CHECK (bomba_la_pone IN ('rebucret','cliente'))
  bomba_empresa_id    uuid NULL
  observations        text NULL CHECK (char_length(observations) <= 500)
  fecha_tentativa     date NULL
  descarte_motivo     text NULL, descarte_np_ids uuid[] NULL    -- «Generar igual» (D7)
  aviso_at            timestamptz NULL                          -- último mail de D13
  created_by text NOT NULL, created_by_id uuid NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
```

- RLS prendido, `REVOKE ALL … FROM PUBLIC, anon, authenticated`, `GRANT ALL … TO service_role` (tiene precios).
- `zomatik_np_crear_sin_programar(p jsonb) RETURNS uuid`, `LANGUAGE plpgsql`, `SET search_path = public`, sin SECURITY
  DEFINER. Inserta en `zomatik_np` (`id`, `scheduled_dispatch_id` NULL, `n` 1, `marca`, `tipo`, `proyecto_codigo`,
  `plant_id`, `client_id`, `formula_id`, `fecha`, `m3`, `estado 'pendiente'`, `proximo_intento now()`, `created_by`,
  `vendedor_usuario_id`) `ON CONFLICT DO NOTHING`; si no insertó, devuelve el `id` si ya existía con esa marca (doble clic) o
  NULL; si insertó, la fila de datos en la misma transacción. `REVOKE ALL … FROM PUBLIC, anon, authenticated`;
  `GRANT EXECUTE … TO service_role`. Nombre `zomatik_np_*` como las demás (en producción no hay `rebucret_*`).
- **Planta:** `plant_id` uuid de `plants` (Canning/Hudson), igual que `zomatik_np`.
- **Datos ya cargados:** no cambia ninguna fila. Tabla nueva vacía. Las NP existentes siguen igual (ninguna tiene la marca
  nueva). **Deshacer:** `DROP FUNCTION` + `DROP TABLE`; las NP sin programar ya generadas quedan como NP con saldo comunes
  (sin datos para precargar) en «NP con saldo».
- Sin la migración el código no cambia nada (D17).

## 9. Casos de prueba

`zomatik-sin-programar.test.mjs` (puro):
1. `marcaSinProgramar` ASCII; `esNpSinProgramar` sí/no; `tieneMarcaDelSistema` reconoce la nueva y la vieja; `esNpTraida` false.
2. `validarSinProgramar`: m³ 0, R/X vacío, fórmula de otra planta, proyecto sin código, observaciones de 501, fecha de ayer → error.
3. `precargaDeNp` «programar»: todos los campos y m³ = libre. «usar»: no pisa obra ni descarga tocadas; llena las vacías.
4. `debeAvisar`: 6 días no; 7 sí; con `aviso_at` posterior al último uso no; un uso nuevo reinicia la cuenta.
5. `conservaSaldo`: 0,8 m³ no; 1 m³ sí.

`zomatik-np-servidor.test.mjs` (base falsa):
6. Crear: NP `pendiente` sin pedido, marca nueva, fila de datos; mismo `id` dos veces → una sola NP.
7. Freno D7: con NP con saldo del mismo artículo, planta y R/X → 409; con motivo → se crea y queda el motivo en Actividad.
8. Sin `precios_np`: el precio del cuerpo se ignora (fila con NULL).
9. `trabajarGenerar` sin pedido y sin programar → llama a `generarNp` con obra, fibra, R/X, precio y fecha de la fila (no la anula). Una NP sin pedido que **no** es sin programar sigue anulándose como hoy.
10. `procesarNp({ npId })` toma solo esa NP (también en `error`).
11. Programar 25 de 40: uso 25, libre 15, la NP toma la fecha del pedido; aparece «usada en parte» en la lista; el aviso/caja del cliente la ofrece con 15.
12. Pedido de 45 con NP de 40: usa 40 y NP adicional 5 a lista.
13. `npsConSaldo` sin cliente no la devuelve; con cliente sí, con `sin_programar` y **sin precio** en el JSON.
14. `revisarNp` «otra» → anula y crea otra con los mismos datos.
15. Anular: pendiente sí; con paso `grabar` no; ok → «Devolver el saldo».
16. Sin la tabla (PGRST205): la ruta da `sinMigracion`, `npsConSaldo` igual que hoy.

`zomatik-ajuste.test.mjs` (P1):
17. NP sin programar 40, pedido despachó 25, nadie más la usa → `nada` (queda 40, libre 15, no se cierra). Despachó 39,5 → baja a 39,5 y se cierra. Despachó 27 con reserva 25 → crece como hoy si da el tope.
18. `npEditable` con la marca nueva → no editable con el texto de D11. Una NP del sistema común: igual que hoy.

`zomatik-np-traer.test.mjs`: 19. Traer por número una NP de Zomatik con la marca nueva → `del_sistema` si no está en la base; si está, `ya_estaba`.

Pasan `test:zomatik-np`, `test:zomatik-z1`, `test:zomatik-ajuste`, `test:zomatik-edicion`, `test:zomatik-np-traer`;
`tsc` sin errores nuevos en lo tocado; `next build --webpack` (borrar `.next`).

## 10. Criterios de aceptación (preview, con la migración aplicada)

1. Un gerencial genera una NP sin programar de 40 m³ H30 Hudson, R, con obra, bomba y observaciones: en ≤ 1 min aparece en
   «NP sin programar» con número de Zomatik; en Zomatik tiene la marca, la fecha tentativa y está autorizada.
2. Titan (sin `precios_np`) ve la sección, toca «Programar»: el alta sale con planta, cliente, obra, fórmula, 40 m³, R,
   descarga, bomba, fibra y observaciones, y la NP elegida. Guarda: el pedido no genera NP nueva. En la red no hay precios.
3. Programa 25: la NP sigue en la lista con «15 m³ libres de 40 (usada en parte)». Al finalizar el pedido (con el ajuste
   prendido) la NP queda en 40 con 15 libres (P1).
4. Un pedido nuevo del mismo cliente y hormigón con «NP nueva»: el aviso y el freno muestran la NP sin programar; «Usar esta
   NP» completa obra/descarga/observaciones solo si estaban vacías.
5. A los 7 días sin usar: fila en rojo y un solo mail a gerenciales.
6. «Anular» una que quedó con error: desaparece; no se tocó Zomatik.
7. Sin la migración: no hay botón ni sección y Programación se ve igual que hoy.
8. Ningún texto, fixture ni prueba tiene nombres de clientes, CUIT ni montos reales.

## 11. Preguntas para el dueño

1. **(P1) ¿Una NP sin programar se puede repartir en varios días?** (A, recomendado) Sí: al terminar un pedido el saldo que
   queda se conserva hasta usarlo o devolverlo (si queda menos de 1 m³ se cierra como hoy). (B) No: como cualquier NP,
   al terminar el primer pedido baja a lo despachado y se cierra (decisión 16).
2. **(P2) ¿Quién la genera?** (A, recomendado) Gerenciales y quien tiene «Precio en la NP». (B) También quien programa
   (Titan), sin ver el precio: sale a lista.
3. **(P3) ¿El aviso a los 7 días está bien, y solo a gerenciales?** (o otro número / también a quien la generó).

## 12. Riesgos

- **Cambio de la decisión 16 solo para estas NP (P1):** pueden quedar saldos abiertos en Zomatik que nadie devuelve. Lo
  cubren la lista, el aviso de los 7 días y el corte de 1 m³.
- **Precio:** el exceso sobre la NP va a lista de hoy (no al precio puesto al generarla). Si el pedido es más grande, la
  diferencia se ve en «Toma … + NP nueva por N».
- **Fecha en Zomatik:** queda la tentativa (o la de creación). Igual que las traídas.
- **Robot sin pedido:** si `esNpSinProgramar` falla, el robot la anularía como hoy (prueba 9 lo cubre).
- **Choques:** `feat/bombeo-np` toca `ajuste.ts`/`ajuste-servidor.ts` y `np-servidor.ts` (zonas distintas). El que publique
  segundo resuelve. No se toca `np-robot.ts` ni Z1.
- **Repo público:** el precio vive solo en la tabla `service_role` y en Actividad (gerenciales).

## 13. Texto para `docs/migracion-loop/zomatik.md` (sección 37)

```markdown
## 37. NP sin programar (08/12/2026) — se suma a 22–25 y 33

Spec: `docs/specs/2026-12-08-np-sin-programar.md`.

- Botón «NP sin programar» en Programación (gerenciales y quien tiene «Precio en la NP»): genera la NP en Zomatik sin
  pedido. Marca `Sistema Rebucret - NP sin programar <id8>`. Datos del pedido (obra, R/X, precio, fibra, descarga, bomba,
  observaciones, fecha tentativa) en `zomatik_np_sin_programar` (solo servidor).
- La genera el robot de siempre, sin pedido. La fecha de entrega en Zomatik es la tentativa (o la de hoy).
- Sección «NP sin programar» en Programación hasta que se use o se devuelva; aviso a los 7 días.
- Programarla = usar NP con saldo, con todo precargado. Toma la fecha del pedido en el sistema.
- Al terminar un pedido, su saldo NO se baja (salvo que quede menos de 1 m³): cambia la decisión 16 solo para estas NP.
```

## Desvíos (obrero, 08/12)

1. **Sin aviso de 7 días** (decisión del dueño 3): no se hizo D13. No hay `aviso_at` en la tabla, ni `debeAvisar`,
   `avisarSinProgramar` ni el llamado desde `pasadaNp`. La prueba 4 quedó para los días que muestra la lista
   (`ultimoMovimiento`, `diasSinProgramar`). La fila no se pone roja.
2. **Precio para el robot:** `datosParaRobotSinProgramar` no trae el precio; lo lee `precioDeNp` (precio-servidor.ts)
   desde la misma tabla, solo si es de la fórmula de la NP. Para generarla, `precioSinProgramar` (nuevo en
   precio-servidor.ts) lo compara con la lista de la copia como `guardarPrecio`. En una NP de proyecto el precio se ignora.
3. **Vendedor:** el de quien la genera, en `zomatik_np.vendedor_usuario_id` (como las demás NP), no en la fila de datos.
4. **Sección:** además de lo dibujado en 6.2, «Ya la devolví» (gerenciales) cuando queda para DEVOL a mano, y en una NP
   «Revisar» los botones «Generar otra» / «Dejar esta» (gerenciales, la ruta `revisada` de siempre): sin ellos D15 no
   tenía desde dónde tocarse. «Generar ahora» solo con error (como 6.2).
5. **Precarga al usar:** también al elegirla de la lista de «Traer NP de Zomatik» del bloque (no solo aviso, caja y
   traer por número). Los campos que precarga (descarga, bomba, R/X) quedan como tocados, así lo habitual no los pisa.
6. **Prueba 9:** controla obra, fecha y marca en el Grabar simulado; el precio de la fila se prueba con `precioDeNp`
   (prueba 8) y la fibra no (la llave de la fibra está apagada en las pruebas).
7. **Para el revisor (no se tocó, es como las traídas):** si un segundo pedido de OTRO día usa la NP mientras el
   primero sigue activo, la NP no toma su fecha (D10, «si nadie más la usa»). En ese pedido, `planificarNp` avisa «falta
   decidir si se mueve la NP» y, si al editarlo alguien contesta «No» a mover la fecha, se desvincula. Con varias
   entregas en días distintos puede aparecer esa pregunta.
8. **Correcciones del revisor (08/12):**
   - Ajuste «nada» de una NP sin programar: el uso del pedido terminado pasa a lo despachado SOLO en la base
     (`zomatik_np_reservar`, con la NP bloqueada; Zomatik no se toca) y, si despachó de más, se vuelven a armar los
     remitos para que entre el despacho que había quedado afuera. Así el libre del sistema es el de Zomatik (NP 40,
     reserva 25: despacha 27 → libre 13; despacha 23 → libre 17).
   - La sección saca las cerradas en la consulta y trae primero las más nuevas (tope 300).
   - La sección se vuelve a leer con «Actualizar» y sola cada 12 s mientras alguna se está generando (hasta 25 veces).
   - El freno D7 también cuenta las NP sin programar del mismo hormigón que todavía se generan.
   - «Falta la migración» solo por código (42P01, 42703, 42883, PGRST20x), nunca por el texto.
   - «Programar» marca como tocados solo los campos que la NP trae.
   - «Generar otra» va en una transacción de la base (`zomatik_np_rehacer_sin_programar`, nueva en la misma migración
     sin aplicar): anula la vieja y crea la nueva por lo que le quedaba libre. Sin libre, no se genera otra.
