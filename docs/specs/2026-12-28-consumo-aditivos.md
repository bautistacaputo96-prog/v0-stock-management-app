# Superfluidificante: sugerido al programar, total real por camión, y consumo por período, cliente y obra (28/12/2026)

Estado: **especificación, sin OK del dueño.** Rama `feat/consumo-aditivos` desde `origin/main` (2473fcd).

La fase 2 se reemplazó por `docs/specs/2026-12-28-super-programacion.md` (simplificada, sin tocar `registrar_despacho`).
Dos migraciones nuevas **SIN APLICAR** (secciones 2.6 y 3.4). Repo público: en ejemplos, «Cliente A», «Obra 1».

Pedidos de Bautista (28/12):
1. «¿Cómo veo el consumo de superfluidificante por período, por cliente y por obra? Lo de cliente y obra donde vemos el
   hormigón de ese cliente y esa obra; el super por período en Materia prima.»
2. «Dentro de cada obra (y en cliente y materia prima) ver la evolución en el tiempo de cada elemento», por m³, con
   tendencia y la fórmula de referencia.
3. «Es clave en la programación o el historial cuando ponen que va con super o se le agregó super: la dosificación
   sugerida es la de la fórmula; al programar tiene que aparecer la sugerencia y en el camión tienen que poner el total
   agregado.»
4. (Corrección) «El 90E no es superfluidificante: es un reductor de agua que va en todas las cargas. El super se pide
   aparte y se dosifica en obra.»

## Fases

| Fase | Qué | Toca el motor | Rama |
|---|---|---|---|
| **1 · Informes** | Consumo por período / cliente / obra y evolución por m³ (sección 3) | No (una función de lectura) | `feat/consumo-aditivos` |
| **2 · Super por camión** | Dosis sugerida por fórmula, «Va con super» en el pedido, total real en la Entrega y el Historial (sección 2) | **Sí** (`registrar_despacho`, `editar_despacho`, `ajustar_material_despacho`) | `feat/super-camion`, aparte |

Recomiendo **publicar la 1 primero** (no cambia datos) y la 2 en su rama: toca la función que registra cada despacho y
choca con otras ramas que la tocan. Los informes de la fase 1 ya leen lo que escribe la fase 2: cuando se publique, el
super real aparece solo.

---

## 0. Qué hay hoy (relevado en el código y en la base, solo lectura)

| Pieza | Dónde | Qué hace hoy |
|---|---|---|
| Consumo por despacho | `dispatch_materials` | `registrar_despacho` escribe **fórmula × m³** (`_consumo_formula`, con humedad). Aparte: fibra del pedido y lo cargado después en el Historial |
| **Sikament 90E** | `formula_materials` (56 fórmulas, 1–3,4 kg/m³) | **Reductor de agua de todas las cargas**, por fórmula, lo dosifica Indumix. **No es super**: es un material más |
| **Sikament 33S** (kg) | estuvo en `formula_materials` (~0,93 kg/m³ en H30 C, Pavimento…) **hasta el 03/11/2026**; hoy en ninguna | Mientras estuvo, se descontó en **todos** los despachos de esas fórmulas, se pidiera o no: **teórico, no real**. Stock 0, último ingreso 28/08 |
| **«Superfluidificante (obra)»** (**L**) | Historial › «Superfluidificante agregado en obra» → `ajustar_material_despacho(p_material 'superfluidificante')` | Fila aparte en `dispatch_materials`, stock por diferencia. **Es el único registro real de super.** 22 registros (sep–oct, 127,5 L), stock −134,5 L. Desde octubre no se carga |
| Pedido | `scheduled_dispatches` | **No tiene** «va con super». Sí `fiber_kg_per_m3` (fibra) |
| NP de Zomatik | renglón de servicio 10099015 «Superfluidificante (m³)» | El super **se pide y se cobra aparte**, por m³. El remito de servicios lo propone = m³ del día, **solo si el pedido es con bomba** (`propuestaServicios`, `if (bomba)`) |
| Compras | `lib/control-ingresos/cruce.ts` | Clasifica las compras en familias distintas: `sikament_90e`, `sikament_33s`, `superfluidificante` |
| Entrega | `entrega-dialog.tsx` → `armarPayloadDespacho` (`lib/despacho.ts`) → `registrar_despacho` | Switch «Fibra» que viene prendido del pedido: **patrón a copiar** |
| Anulación | `anular_despacho` | **Borra** despacho y `dispatch_materials`; `consumo` negativo en `stock_movements`. No hay «anulado» |
| Pruebas / por árido | `dispatches.is_test_dispatch` | Se excluyen con `coalesce(is_test_dispatch, false) = false` |
| Replanteo | `dispatch_materials.es_replanteo`, `dispatches.retorno_m3` | **Existen en producción** pero **no en las migraciones de `main`**: la `registrar_despacho` de producción no es la de `main` |
| MP › «Evolución por material» | `stock-evolution-chart.tsx` | Stock de un material, una planta, por día, desde `stock_movements`. No es consumo por m³ |
| Clientes y obras | `clients-management.tsx` | No muestra nada de hormigón |
| Código muerto | `materials-dashboard.tsx`, `material-detail-dialog.tsx`, `materials-table.tsx` | No se tocan |

**Para leer los informes:** `dispatch_materials` es lo que **descontó el sistema**, no la balanza. Cemento, áridos y
90E por m³ muestran **la fórmula que se usó**. El super real es solo lo cargado a mano (hoy, el de obra; con la fase 2,
el total por camión). El peso de Indumix (`cargas_materiales.real`) es una fase posterior.

---

## 1. Decisiones ya tomadas por Bautista (28/12)

| # | Decisión |
|---|---|
| B1 | **Super = Sikament 33S + «Superfluidificante (obra)»**, tratados como uno solo. **El 90E no es super**: reductor de agua de todas las cargas; en los informes es un material propio |
| B2 | L ↔ kg con **1,18 kg/L** (fichas Sika AR). Constante `DENSIDAD_SUPER_KG_L = 1.18` en `lib/super.ts` y la misma en SQL, comentada. Unidad final: decisión A1 (probablemente litros) |
| B3 | **Al programar** con «Va con super»: sugerencia = dosis sugerida de super de la fórmula × m³ del pedido / viaje. Solo sugiere |
| B4 | **En el camión**: se carga el **total de super** agregado a ese camión; eso descuenta stock y es el consumo real. Se ve sugerido contra real |
| B5 | El 33S de las fórmulas hasta el 03/11 es **dato histórico teórico**: en los informes va marcado así, no como consumo real |

---

## 2. Fase 2 · Super por camión (rama `feat/super-camion`)

### 2.1 Dónde vive la dosis sugerida (no puede estar en la fórmula)

Si el super estuviera en `formula_materials`, `registrar_despacho` lo descontaría en **todos** los despachos (pasó con
el 33S hasta el 03/11). Entonces:

- **Columna nueva `formulas.super_sugerido_m3 numeric`** (en la unidad del super, A1; nula = la fórmula no tiene
  sugerencia). **No la lee `_consumo_formula`**: nunca descuenta stock. Solo la leen el pedido y la Entrega.
- Se carga en **Fórmulas** (`components/edit-formula-dialog.tsx`, `components/add-formula-dialog.tsx`, y se ve en
  `components/formulas/panel-formula.tsx`): campo «Super sugerido (L por m³, solo si el pedido va con super)», fuera de
  la lista de materiales, con «(?): No se descuenta solo. Se usa como sugerencia cuando el pedido va con super.»
  Permiso `formulas.editar`.
- **Freno:** la lista de materiales de la fórmula **no acepta** un material de super (`materials.es_super`): «El super
  no va en la fórmula: cargalo en "Super sugerido"». Así no vuelve a pasar lo del 33S.
- Descartado: tabla aparte `formula_super` (una sola cifra por fórmula no la justifica); usar `formula_materials` con
  una marca «no descuenta» (`_consumo_formula` y Z1 leen esa tabla: cualquier olvido descuenta o manda a Zomatik).

### 2.2 La regla del consumo real

- El super de un despacho es **solo lo cargado en el camión** (`dispatches.super_real`), en **una** fila de
  `dispatch_materials` del material de super (A2). Nunca sale de la fórmula.
- `dispatches.super_sugerido` guarda la sugerencia del momento (dosis de la fórmula × m³ del camión) para comparar,
  aunque no se cargue super.
- El 90E sigue igual (por fórmula, en todas las cargas) y **no se toca**.

### 2.3 Pedido (programación)

`components/dispatch-scheduling.tsx`, al lado de «Fibra (kg por m³)»:

```
Fibra (kg por m³) [   ] ?      [ ] Va con super ?
                               Sugerido por la fórmula: 0,8 L/m³ × 24 m³ = 19,2 L (camión de 8 m³: 6,4 L)
```
- Casilla `con_super` (columna nueva). Sugerencia al vuelo (no se guarda en el pedido). Fórmula sin sugerencia: «La
  fórmula no tiene super sugerido: el total se carga en el camión.»
- Columnas del despacho (`columna-pedidos.tsx`, `columna-viajes.tsx`), como la fibra: «Super: 6,4 L (sugerido)».
- Aviso que no frena (patrón `fibra-np-aviso.tsx`), si la NP leída tiene el renglón 10099015 y el pedido no dice
  «Va con super», o al revés: «La NP tiene superfluidificante y el pedido no.»

### 2.4 Entrega (despacho)

`components/despacho/entrega-dialog.tsx`, debajo de «Fibra»:

```
Superfluidificante (se agrega en obra)                [on]
Total para este camión (L) [ 6,4 ]   Sugerido: 6,4 L (0,8 L/m³ × 8 m³)
```
- Prendido si el pedido es «Va con super». Se puede prender en cualquier camión.
- Viene **con la sugerencia del camión**; si cambian los m³ y nadie tocó el campo, se recalcula. Lo que queda es el
  **total de super** de ese camión.
- `validarEntrega`: prendido → número ≥ 0; más de `SUPER_TOPE_M3` × m³ frena («Revisá: son X L/m³»); diferencia con el
  sugerido > 30 % → aviso amarillo (A4).
- `armarPayloadDespacho` manda `super_total` solo si está prendido. Apagado = sin super (como hoy).
- «Carga despacho manual» (`add-dispatch-dialog.tsx`): el mismo campo, sugerido por la fórmula elegida.
- Como el super se pone en obra, el total puede cambiar al volver el camión: se corrige en el Historial (2.5).

### 2.5 Historial

`components/dispatch-history.tsx`: «Superfluidificante en obra» pasa a **«Super del camión»**:

```
Super del camión · remito 0001-…  ·  Cliente A · Obra 1 · 8 m³
Sugerido por la fórmula: 6,4 L     Total agregado (L) [ 8 ]   (o en kg [   ] → ÷ 1,18)
Motivo [ … ]                                              [Sin super]  [Guardar]
```
- Guarda con `ajustar_material_despacho(p_material 'super', p_cantidad)`: fija `super_real`, deja **una** fila de super
  (borra las del material de obra viejo y la del material unificado), stock por diferencia, Actividad con motivo.
  «Sin super» = 0 y saca la fila.
- Columna: «8 L (sug. 6,4)», ámbar si difiere más de 30 %. Excel: «Super sugerido», «Super real» (con la unidad en el
  título); reemplaza «Superfluidificante (L)».
- Permiso `historial.editar`, como hoy.

### 2.6 Base (fase 2) · `supabase/migrations/202612281300_super_camion.sql` (SIN APLICAR)

| Cambio | Detalle | Datos ya cargados |
|---|---|---|
| `materials.es_super boolean NOT NULL DEFAULT false` | `true` para Sikament 33S y Superfluidificante (obra) de cada planta (la migración lista antes qué filas toca). **90E y Espumígeno, no** | Solo se marca; stock y consumos no cambian |
| `formulas.super_sugerido_m3 numeric` + CHECK ≥ 0 | Nula en todas | Ninguna fórmula queda con sugerencia hasta que se cargue (A5) |
| `scheduled_dispatches.con_super boolean NOT NULL DEFAULT false` | — | Todos los pedidos quedan «sin super» |
| `dispatches.super_sugerido numeric(10,3)`, `dispatches.super_real numeric(10,3)` + CHECK ≥ 0 | En la unidad del material de super (A1) | Nulos en todo lo viejo. **No se recalcula nada**: el 33S teórico y los litros de obra quedan como están |
| Freno en `formula_materials` | Trigger `BEFORE INSERT OR UPDATE` que rechaza un material `es_super` | Hoy ninguna fórmula tiene 33S: no frena nada cargado. La migración lo controla antes y, si encuentra una, frena con el nombre de la fórmula |
| `registrar_despacho(p)` | Entrada opcional `super_total`. Guarda `super_sugerido` (`super_sugerido_m3` × m³, nulo si la fórmula no tiene) y, con `super_total > 0`, una fila del material de super de la planta (A2), stock y `consumo` | — |
| `editar_despacho` | Si cambian fórmula o m³: recalcula `super_sugerido`; **mantiene** `super_real` y su fila (no la borra al recalcular, como hoy con el de obra); si cambia la planta, pasa la fila al material de super de la planta nueva (como el arreglo del 23/11) | — |
| `ajustar_material_despacho` | `p_material = 'super'`: fija `super_real` y deja una sola fila de super; stock por diferencia. `'superfluidificante'` sigue andando para pantallas viejas | — |
| `anular_despacho` | Sin cambio | — |
| `_consumo_formula` | Sin cambio (el freno impide que entre super) | — |

**Regla dura:** las tres funciones se reemplazan **partiendo de `pg_get_functiondef` de producción** (tiene el
replanteo y las líneas `rebucret_exigir`/`rebucret_usuario`), no de `main`. `BEGIN … ROLLBACK` dos veces. Ninguna rama
que toque esas funciones (replanteo, carga sombra) va a la par.

**Zomatik:** sin cambios. La OF manda la «Composicion» del artículo; el super se cobra en la NP por m³ (A3).

---

## 3. Fase 1 · Informes (esta rama)

### 3.1 Dónde va cada cosa

Un componente (`ConsumoPanel`) y una consulta (`consumo_materiales`) en tres lugares, para que den lo mismo.

| Lugar | Bloque | Filtro fijo | Vistas |
|---|---|---|---|
| **Materias Primas** (`/materias-primas?tab=consumo`) | Pestaña nueva **«Consumo»**, después de «Proveedores» | — | «En el tiempo» · «Por cliente» |
| **Clientes y obras** (`/clientes`) | Debajo de la tabla de obras: **«Consumo de {cliente}»** | cliente | «Por obra» · «En el tiempo» |
| **Obra** | Botón «Consumo» en cada fila de obra → diálogo **«Consumo · {obra}»** | cliente + obra | «En el tiempo» (todos los materiales) · «Por fórmula» · «Por mes» |
| **Historial** | Línea de totales **que sigue al filtro** | lo filtrado | texto |

Por qué ahí: «Evolución por material» es de **stock** (otra fuente) y queda como está; Informes no tiene permiso
propio; el ranking por cliente es un análisis del período y cada fila lleva a `/clientes?cliente=<id>`.

### 3.2 Maquetas (1366 px)

**Materias Primas › Consumo › En el tiempo** (material «Superfluidificante», el de por defecto)

```
Planta [Todas ▾]  Período [Desde junio 2026 ▾]  Ver por [Mes ▾]  Material [Superfluidificante ▾]  [Excel]  (?)
Lo que descontó el sistema. Super = 33S + de obra, en L (kg ÷ 1,18). El 33S en fórmulas hasta el 03/11 es teórico.
[ En el tiempo | Por cliente ]
┌ Superfluidificante · L ───────────────────────────────────────────────────────────────────┐
│ Real: 127,5 L en 22 camiones · 0,8 L/m³ en esos camiones                                    │
│ ▇ real (cargado)   ░ teórico por fórmula (hasta 03/11)   ── L/m³   ··· sugerido               │
└───────────────────────────────────────────────────────────────────────────────────────────┘
Mes       m³ total  Camiones c/ super  m³ c/ super  Real L  L/m³  Sugerido L  Teórico L
sep/26      2.100          12              96        70    0,73       —         640
oct/26      2.300          10              80        57    0,71       —         700
nov/26      2.050           0               0         0     —         —          20
...
```
- **Real** y **teórico** son series y columnas **separadas**, nunca sumadas (B5). El teórico va en gris con «(?) El
  33S estaba en la fórmula y se descontaba en todos los despachos, se pidiera o no.»
- Material: «Superfluidificante» y después cada material por nombre con su unidad (90E es uno más), agrupados por tipo.
  Fuera del super, **nunca** se suman kg con L.
- Período: 30 días · 90 días · Este año · Desde junio 2026 · Elegir fechas. Ver por: Día · Semana · Mes.

**Materias Primas › Consumo › Por cliente**

```
Cliente ▲▼     m³ ▲▼  Camiones c/ super  m³ c/ super  Real L ▲▼  L/m³  Real vs sugerido  Teórico L
Cliente A      1.240        12               96          70     0,73       —               300   ›
Cliente B        880         0                0           0      —         —               210   ›
Total          5.270        22              176       127,5     0,72       —             1.060
```

**Clientes y obras › cliente › Consumo**: igual con «Obra», botón [Consumo] por fila.

**Diálogo «Consumo · Obra 1 (Cliente A)»** (`max-w-5xl`)

```
Período [Desde junio 2026 ▾]  Planta [Todas ▾]  Ver por [Mes ▾]                                   [Excel]
[ En el tiempo | Por fórmula | Por mes ]
(Super) (Sikament 90E) (Cemento) (Arena fina) (Arena gruesa) (Piedra 6/20) (Agua) (Fibra)
┌ Sikament 90E · kg/m³ ───────────────────────────────────────────────────────┐
│ ── kg/m³ por mes   - - tendencia   ··· fórmula de hoy                         │
└────────────────────────────────────────────────────────────────────────────┘
Material         por m³ período   Referencia          Tendencia
Super (real)       0,9 L          sugerido 0,8 L      sube 0,05 L/m³ por mes
Sikament 90E       2,1 kg         fórmula hoy 2,1     estable
Cemento CPC40      330 kg         fórmula hoy 330     estable
Agua (+ extra)     175 (+4 L)     fórmula hoy 170     estable
```
- Pastillas = materiales de la obra en el período. «Ver por: Despacho» solo acá.

**Historial**: `Lo filtrado: 40 camiones · 320 m³ · Super 12 L en 3 camiones · Fibra 96 kg`.

### 3.3 Reglas de cálculo

| Regla | Valor |
|---|---|
| Fuente | `dispatch_materials` × `dispatches` × `materials` |
| Despachos | sin pruebas ni por árido, `quantity_m3 > 0`. Anulados: ya no existen |
| Filas | sin `es_replanteo` (por `to_jsonb(dm)`: anda con o sin la columna) |
| Día | día argentino de `dispatch_date`; semana lunes–domingo |
| Planta | `dispatches.plant_id` |
| **Super real** | filas de «Superfluidificante (obra)» + (con la fase 2) las de `super_real`. Materiales por `es_super` o, sin la migración de la fase 2, por nombre |
| **Super teórico** | filas de Sikament 33S de despachos **anteriores al 04/11/2026** que no sean `super_real` (venían de la fórmula). Columna y serie aparte |
| Unidad del super | la de A1 (L por defecto: kg ÷ 1,18) |
| 90E y demás | por **nombre + unidad**; junta las dos plantas; nunca kg con L |
| Por m³ del super | sobre los **m³ de los camiones con super** (dosis real, comparable con la sugerida), con «camiones c/ super» y «m³ c/ super» al lado. Por m³ del resto: sobre todos los m³ del grupo |
| Sugerido / real | Σ `super_sugerido` y Σ `super_real` de los camiones con super cargado (por `to_jsonb(d)`) |
| Agua | agua de la fórmula y, aparte, agua extra (`extra_water_liters`) |
| Referencia | 90E y demás: Σ(dosis de **hoy** en `formula_materials` × m³) ÷ Σ m³ («Fórmula hoy»). Super: el sugerido |
| Tendencia | mínimos cuadrados sobre los puntos visibles; menos de 3, sin línea; «sube/baja X por mes» si \|pendiente × 30\| > 2 % del promedio, si no «estable» |
| Sin cliente/obra | nombre viejo (`dispatches.client` / `obra`) o «Sin cliente» / «Sin obra» |

### 3.4 Base (fase 1) · `supabase/migrations/202612281200_consumo_materiales.sql` (SIN APLICAR)

Función de lectura que devuelve filas **ya agrupadas** (PostgREST corta en 1.000 filas y el «por m³» necesita los m³ del
grupo; una vista no alcanza).

```sql
CREATE OR REPLACE FUNCTION public.consumo_materiales(
  p_desde date, p_hasta date,
  p_plantas uuid[] DEFAULT NULL, p_cliente uuid DEFAULT NULL, p_obra uuid DEFAULT NULL, p_formula uuid DEFAULT NULL,
  p_materiales text[] DEFAULT NULL,   -- nombres; 'Superfluidificante' = el super (real y teórico aparte); NULL = todos
  p_agrupar text DEFAULT 'mes')       -- dia | semana | mes | despacho | cliente | obra | formula | total
RETURNS TABLE (grupo text, etiqueta text, periodo date, m3 numeric, despachos int, agua_extra_l numeric,
               material text, unidad text, clase text,            -- clase: 'material' | 'super_real' | 'super_teorico'
               cantidad numeric, cantidad_seca numeric, m3_con numeric, despachos_con int,
               referencia numeric, super_sugerido numeric, super_real numeric, despachos_con_real int)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public, pg_temp
SET "TimeZone" = 'America/Argentina/Buenos_Aires'
AS $$ … $$;
```

Forma: (1) despachos del rango (`>= p_desde::timestamp AT TIME ZONE '…'`, `< (p_hasta + 1)::timestamp …`) con
filtros; (2) clave de grupo; (3) totales por grupo; (4) materiales por despacho y material **primero**, después por
grupo; el super separado en `super_real` y `super_teorico` (3.3) y convertido a la unidad de A1; (5) referencia;
(6) totales LEFT JOIN materiales LEFT JOIN referencia. `p_agrupar` inválido → error. La densidad 1,18 y el corte del
04/11/2026 como constantes comentadas en el SQL.

Permisos: `REVOKE ALL … FROM PUBLIC; GRANT EXECUTE … TO authenticated, service_role;` y solo si la migración de
seguridad B no está aplicada (`to_regprocedure('public.rebucret_sesion_ok()') IS NULL`), `GRANT … TO anon`.
`NOTIFY pgrst, 'reload schema'`. Se corre dos veces sin romper. `EXPLAIN ANALYZE` de un año y dos plantas en
`BEGIN … ROLLBACK`; si pasa de 2 s, índice en `dispatches(dispatch_date)` en la misma migración, avisando.

**Datos ya cargados: nada cambia** (solo crea una función). Vuelta atrás: `DROP FUNCTION`. Sin la migración, el panel
dice «Falta activar esta pantalla en la base. Avisale a Bautista.» y lo demás anda.

---

## 4. Permisos

| Lugar | Permiso |
|---|---|
| MP › Consumo | `materia_prima.ver` (ya lo da la página) |
| Cliente y obra | `clientes.ver` |
| Historial (línea y «Super del camión») | `historial.ver` / `historial.editar` |
| «Super sugerido» en la fórmula | `formulas.editar` |
| «Va con super» | `programacion.cargar` / `editar` |
| Total en la Entrega | `despacho.cargar` (`registrar_despacho` ya lo controla) |

Sin montos; sin permiso nuevo.

## 5. Archivos

**Fase 1**

| Archivo | Qué |
|---|---|
| `supabase/migrations/202612281200_consumo_materiales.sql` | Nuevo, sin aplicar |
| `lib/super.ts` | **Nuevo, puro** (las dos fases): `DENSIDAD_SUPER_KG_L`, `UNIDAD_SUPER`, `CORTE_33S_TEORICO = "2026-11-04"`, `esSuper(material)`, `aUnidadSuper(cantidad, unidad)`, `sugerenciaSuper(dosisM3, m3)` |
| `lib/consumo/consumo.ts` | **Nuevo, puro**: tipos; `materialesDisponibles`; `porM3`; `tendencia`; `tablaPorGrupo`; `seriesEnElTiempo`; `filasExcel`; `sumarFiltrado` (Historial); `MSJ_CONSUMO` |
| `lib/consumo/consumo-cliente.ts` | **Nuevo**: `cargarConsumo` → `rpc("consumo_materiales")` paginado con `todasLasFilas` (`lib/gps-viajes.ts`); PGRST202/42883 → `{ falta: true }` |
| `components/consumo/consumo-panel.tsx`, `evolucion-material.tsx`, `consumo-obra-dialog.tsx` | **Nuevos** (`ComposedChart`, patrón `stock-evolution-chart.tsx`) |
| `app/materias-primas/page.tsx` | Pestaña `consumo` |
| `components/clients-management.tsx`, `app/clientes/page.tsx` | Bloque del cliente, botón por obra, `?cliente=<id>` (`useSearchParams` + `Suspense`) |
| `components/dispatch-history.tsx` | Solo la línea «Lo filtrado» |
| `lib/__tests__/consumo.test.mjs`, `package.json` (`test:consumo`) | Pruebas |

**Fase 2**

| Archivo | Qué |
|---|---|
| `supabase/migrations/202612281300_super_camion.sql` | Nuevo, sin aplicar (2.6) |
| `components/edit-formula-dialog.tsx`, `components/add-formula-dialog.tsx`, `components/formulas/panel-formula.tsx` | «Super sugerido (por m³)»; no deja poner un material de super en la lista |
| `components/dispatch-scheduling.tsx` | «Va con super» + sugerencia |
| `components/despacho/columna-pedidos.tsx`, `columna-viajes.tsx`, `tipos.ts` | «Super: X (sugerido)» |
| `components/despacho/super-np-aviso.tsx` | **Nuevo** (patrón `fibra-np-aviso.tsx`) |
| `components/despacho/entrega-dialog.tsx`, `lib/despacho.ts` | Switch y total; `FormEntrega.superOn/superTotal`, `validarEntrega`, `armarPayloadDespacho` (`super_total`) |
| `components/add-dispatch-dialog.tsx` | El mismo campo en el despacho manual |
| `components/dispatch-history.tsx` | «Super del camión», columna y Excel |
| `lib/__tests__/super.test.mjs` | Pruebas |
| `types/database.ts` | Regenerar al aplicar cada migración |

**No se toca:** `_consumo_formula`, el 90E, `stock-evolution-chart.tsx`, `production-report.tsx`, código muerto,
Zomatik (Z1, NP, remitos).

## 6. Criterios de aceptación

Consultas de control (solo lectura; cambiar planta y fechas):

```sql
-- Super real (de obra) y teórico (33S de fórmula hasta el 03/11), en litros
SELECT CASE WHEN lower(m.name) LIKE 'superfluidificante%' THEN 'real' ELSE 'teorico' END AS clase,
       round(sum(CASE WHEN m.unit ILIKE 'l%' THEN dm.quantity ELSE dm.quantity / 1.18 END), 1) AS litros,
       count(DISTINCT d.id) AS despachos, round(sum(DISTINCT d.quantity_m3), 1) AS ojo_no_usar_para_m3
FROM dispatches d
JOIN dispatch_materials dm ON dm.dispatch_id = d.id
JOIN materials m ON m.id = dm.material_id
WHERE d.plant_id = '<id Canning>' AND coalesce(d.is_test_dispatch, false) = false AND d.quantity_m3 > 0
  AND d.dispatch_date >= ('2026-06-01'::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
  AND d.dispatch_date <  ('2026-12-29'::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
  AND lower(btrim(m.name)) ~ '^(sikament 33|superfluidificante)'
GROUP BY 1;
-- 90E: el mismo filtro con lower(btrim(m.name)) LIKE 'sikament 90%', en kg.
-- m³: SELECT round(sum(quantity_m3),1), count(*) FROM dispatches WHERE <mismos filtros de despacho>;
```

Fase 1:
1. MP › Consumo, Canning, desde junio, Superfluidificante, por mes: «Real» y «Teórico» totales = la consulta de control
   (real ≈ 127,5 L en 22 camiones al 28/12) e iguales a la suma de los meses.
2. Real y teórico **nunca** aparecen sumados; el teórico dice que es de fórmula y no sale después del 03/11.
3. 90E aparece como material propio, en kg, **nunca** dentro del super.
4. «Todas las plantas» = Canning + Hudson; m³ = Σ `quantity_m3` sin pruebas.
5. Por cliente: Σ m³ = m³ total; ordena por cualquier columna; «›» abre el cliente ya elegido.
6. En `/clientes`, Σ m³ por obra = la fila del cliente en «Por cliente».
7. Obra › Por fórmula: Σ m³ = m³ de la obra; 90E por m³ con una sola fórmula = su dosis y su referencia.
8. Tendencia: plana → «estable»; menos de 3 puntos → sin línea.
9. Historial filtrado: la línea cambia; m³ = suma de la columna sin pruebas.
10. Anulado: desaparece de todo. Por árido: no suma m³.
11. Sin la migración: aviso; nada se rompe. 1366 px: filtros en una línea, tablas sin scroll horizontal.

Fase 2 (casos en `BEGIN … ROLLBACK`; en pantalla, Bautista con un caso real):
12. Fórmula con «Super sugerido» 0,8 L/m³; pedido de 24 m³ «Va con super»: «Sugerido 19,2 L»; viaje de 8 m³: 6,4 L.
13. Entrega de 8 m³ con 8 L: **una** fila de super de 8 L; `super_sugerido` 6,4, `super_real` 8; stock de super −8;
    el 90E del despacho sale por fórmula igual que antes.
14. Entrega sin super: ninguna fila de super; `super_sugerido` guardado, `super_real` nulo.
15. Historial › Super del camión a 10: stock −2 más, una sola fila de 10, Actividad con motivo. «Sin super»: sin fila,
    stock devuelto.
16. Editar a 6 m³: `super_real` y su fila quedan; sugerido 4,8.
17. Anular: devuelve el super real.
18. Agregar Sikament 33S a la lista de materiales de una fórmula: no deja.
19. Los informes de la fase 1 muestran el real y «real vs sugerido +25 %» sin tocar nada.

## 7. Pruebas

`consumo.test.mjs`: real y teórico separados (33S antes del 04/11 = teórico; de obra = real); conversión con 1,18;
fuera del super no mezcla unidades; `porM3` con 0 m³; `tendencia` (recta conocida, plana, 2 puntos); grupo sin
material; `sumarFiltrado` sin pruebas; `cargarConsumo` con función faltante y paginado; Excel con unidades.

`super.test.mjs`: `sugerenciaSuper`; fórmula sin sugerencia → nulo; `validarEntrega` (tope, aviso 30 %, apagado no manda
`super_total`); `armarPayloadDespacho`.

Base (`BEGIN … ROLLBACK`, dos corridas): fase 1, `'total'` = consultas de control; fase 2, casos 12–18 y que un despacho
sin `super_total` deja exactamente las mismas filas que la función de producción de hoy.

Además: `test:seguridad` y los de Zomatik pasan; `tsc` sin errores nuevos; `next build --webpack`.

## 8. Fuera de alcance

Peso real de Indumix; costo en $; historia de fórmulas; arreglar «Evolución por material»; cambiar la OF o la NP de
Zomatik; inferir «Va con super» de NP viejas; recargar el super de obra que no se cargó desde octubre; borrar o
corregir el 33S teórico ya descontado (queda como está, marcado).

## 9. Decisiones abiertas para Bautista

| # | Pregunta | Recomendación | Por qué |
|---|---|---|---|
| **A1** | ¿En qué unidad se carga y se muestra el super? | **Litros.** Lo viejo en kg se muestra ÷ 1,18 | Se dosifica en obra, en litros; el registro real que hay ya está en L |
| **A2** | ¿De qué material se descuenta el super? | **Unificar en uno por planta: «Superfluidificante» en L** (el de obra, renombrado). El 33S queda como histórico (sin uso nuevo). Las compras de 33S o de super tienen que entrar a ese material (revisar el vínculo de la compra en Zomatik: hoy `cruce.ts` las separa en dos familias) | Un solo stock y un solo consumo; hoy el de obra está en −134,5 L y el 33S en 0 porque las compras y los consumos van a materiales distintos |
| **A3** | ¿Cruzamos con lo pedido/cobrado en Zomatik (renglón 10099015 por m³)? | El **aviso** pedido ↔ NP va en la fase 2. Precargar «Va con super» desde la NP y comparar m³ cobrados contra super puesto, en una **fase 3** | El super se pide aparte: la NP es la fuente de «va con super». Ojo: hoy el remito de servicios propone super solo con bomba; en descarga directa propone 0 |
| **A4** | Topes del total por camión | Frena arriba de **8 L/m³**; avisa si se aparta más de 30 % del sugerido (**supuestos**, a confirmar con la ficha) | Evita un «80» por «8,0» |
| **A5** | ¿Con qué dosis arrancan las fórmulas? | Cargarla a mano en Fórmulas solo en las que se venden con super. Como referencia, las que tenían 33S llevaban ≈ 0,93 kg/m³ = **0,79 L/m³** | Sin dato, la sugerencia dice «la fórmula no tiene super sugerido» y se carga el total igual |
| **A6** | «Por m³» del super, ¿sobre qué? | **Sobre los m³ de los camiones con super** (dosis real), con «m³ con super» y «camiones con super» al lado | El super ya no va en todas las cargas: sobre todos los m³ daría una dosis diluida que no se compara con la sugerida |

## 10. Riesgos

- **Fase 2 toca la función que registra cada despacho.** Se prueba en `BEGIN … ROLLBACK` desde la definición de
  producción y se publica un día de poco despacho.
- **Unificar materiales (A2)** mueve qué material recibe compras y consumos: se hace con el stock contado (recuento) y
  revisando el vínculo de compras, no a ciegas.
- **Sin carga, no hay dato real**: si la planta no prende «Superfluidificante» en la Entrega o no corrige en el
  Historial, el informe muestra 0. La sugerencia y el aviso de la NP ayudan.
- **`es_replanteo` y `retorno_m3` fuera de `main`**: la función de lectura los usa por `to_jsonb`; la fase 2 parte de la
  definición de producción.

## 11. Hallazgos al pasar (no se arreglan acá)

1. «Evolución por material» formatea todo como «kg»/«t» (`formatStock(…, "kg")`): el de obra en L se ve como kg.
2. Las tarjetas del Historial («Total m³», gráfico) no siguen al filtro.
3. El Historial pide `.limit(10000)` pero PostgREST corta en 1.000: rangos largos pueden quedar incompletos sin aviso.
4. El Informe de producción usa `.eq("is_test_dispatch", false)` y deja afuera los NULL.
5. `propuestaServicios` propone el super solo si el pedido es con bomba.
6. El 33S estuvo en fórmulas hasta el 03/11 y se descontó en todos esos despachos: el stock de 33S de esos meses no
   refleja lo que se usó de verdad.

## Decisiones de Bautista (28/12, tarde) — mandan sobre lo anterior

- **El super es el Sikament 33S.** «Superfluidificante (obra)» es el mismo producto cargado en litros (1,18 kg/L).
  En la fase 2 se unifica en el material «Sikament 33S» de cada planta (recuento previo); hasta entonces los
  informes los muestran juntos como «Super (33S)».
- Es un ítem de la fórmula que **no se usa siempre**: la mayoría de las veces no va y, cuando va, **se agrega en
  obra**. Por eso la dosis de 33S de la fórmula es solo **sugerencia** (formulas.super_sugerido_m3), nunca se
  descuenta sola (confirma el diseño de la fase 2).
- **Primero se programa la fase 1 (informes).** A1 (unidad), A3–A6 de la fase 2 quedan con la recomendación y se
  confirman con Bautista antes de programar la fase 2.

## Fase 1 · cómo quedó programada (28/12)

- Migración `supabase/migrations/202612281200_consumo_materiales.sql` (**sin aplicar**): solo crea la función de
  lectura `consumo_materiales`. Consultas de control en `docs/specs/2026-12-28-consumo-aditivos-control.sql`.
- El super sale en los informes como **«Super (33S)»** en L (no «Superfluidificante»); `p_materiales` acepta los dos
  nombres. La función es `plpgsql` (para frenar un `p_agrupar` inválido con un mensaje claro).
- Piezas comunes de las tres pantallas en `components/consumo/consumo-comun.tsx` (filtros, tabla, carga, Excel), así
  el panel y el diálogo de la obra no se importan entre sí.
- «Por m³» de los materiales: en seco (como la fórmula); el total es lo descontado (en arena fina, húmedo).
- Excel en formato largo: una fila por grupo y material, con la unidad y la clase (real / teórico) en columnas.
- Pruebas: `npm run test:consumo`.
