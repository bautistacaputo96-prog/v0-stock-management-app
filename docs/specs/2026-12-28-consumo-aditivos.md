# Superfluidificante: sugerido al programar, total real por camión, y consumo por período, cliente y obra (28/12/2026)

Estado: **especificación, sin OK del dueño.** Rama `feat/consumo-aditivos` desde `origin/main` (2473fcd).
Dos migraciones nuevas **SIN APLICAR** (sección 5). Repo público: en ejemplos, «Cliente A», «Obra 1».

Pedidos de Bautista (28/12):
1. «¿Cómo veo el consumo de superfluidificante por período, por cliente y por obra? Lo de cliente y obra donde vemos el
   hormigón de ese cliente y esa obra; el super por período en Materia prima.»
2. «Dentro de cada obra (y en cliente y materia prima) ver la evolución en el tiempo de cada elemento», por m³, con
   tendencia y la fórmula de referencia.
3. «Por ahora programá como si fueran lo mismo» (90E, 33S y el de obra). «Es clave en la programación o el historial
   cuando ponen que va con super o se le agregó super: la dosificación sugerida es la de la fórmula; al programar tiene
   que aparecer la sugerencia de la fórmula y en el camión tienen que poner el total agregado.»

## Fases

| Fase | Qué | Toca el motor | Rama |
|---|---|---|---|
| **1 · Informes** | Consumo por período / cliente / obra y evolución por m³ (secciones 3–4) | No (solo una función de lectura) | `feat/consumo-aditivos` |
| **2 · Super por camión** | «Con super» en el pedido con la sugerencia, total real en la Entrega y en el Historial (sección 2) | **Sí** (`registrar_despacho`, `editar_despacho`, `ajustar_material_despacho`) | `feat/super-camion`, aparte |

Recomiendo **publicar la 1 primero** (no cambia datos, se prueba en un día) y la 2 en su rama: cambia la función que
registra cada despacho y choca con otras ramas que la tocan. Los informes de la fase 1 ya leen lo que va a escribir la
fase 2 (mismas tablas): cuando la 2 se publique, los totales reales aparecen solos.

---

## 0. Qué hay hoy (relevado en el código y en la base, solo lectura)

| Pieza | Dónde | Qué hace hoy |
|---|---|---|
| Consumo por despacho | `dispatch_materials` | `registrar_despacho` escribe **fórmula × m³** (`_consumo_formula`, humedad incluida). Aparte: fibra del pedido (kg/m³ × m³) y lo cargado después en el Historial |
| 90E | `formula_materials` (56 fórmulas, 1–3,4 kg/m³) | Se descuenta solo, por fórmula. Lo dosifica Indumix |
| 33S | estuvo en fórmulas (~0,93 kg/m³) **hasta el 03/11/2026**; hoy en ninguna | Stock 0, último ingreso 28/08 |
| «Superfluidificante (obra)», en **L** | Historial › «Superfluidificante agregado en obra» → `ajustar_material_despacho(p_material 'superfluidificante')` | Fila aparte en `dispatch_materials`; stock por diferencia. Solo 22 registros (sep–oct), stock −134,5 L. **Desde octubre no se carga** |
| Pedido | `scheduled_dispatches` | **No tiene** «va con super». Sí tiene `fiber_kg_per_m3` (fibra) |
| NP de Zomatik | renglón de servicio 10099015 «Superfluidificante (m³)» que carga el vendedor | El remito de servicios propone super = m³ despachados del día, **solo si el pedido es con bomba** (`propuestaServicios`, `if (bomba)`) |
| Entrega | `components/despacho/entrega-dialog.tsx` → `armarPayloadDespacho` (`lib/despacho.ts`) → `registrar_despacho` | Switch «Fibra» que viene prendido del pedido: **es el patrón a copiar** |
| Anulación | `anular_despacho` | **Borra** despacho y `dispatch_materials`; deja un `consumo` negativo en `stock_movements`. No hay «anulado» |
| Pruebas / por árido | `dispatches.is_test_dispatch` | Se excluyen con `coalesce(is_test_dispatch, false) = false` |
| Replanteo | `dispatch_materials.es_replanteo`, `dispatches.retorno_m3` | **Existen en producción** (migración de la rama del replanteo) pero **no en las migraciones de `main`**: la `registrar_despacho` de producción no es la de `main` |
| MP › «Evolución por material» | `components/stock-evolution-chart.tsx` | Stock de un material en una planta, por día, desde `stock_movements`. No es consumo por m³ |
| Clientes y obras | `components/clients-management.tsx` | No muestra nada de hormigón |
| Código muerto | `materials-dashboard.tsx`, `material-detail-dialog.tsx`, `materials-table.tsx` | No se tocan |

**Advertencia para leer los informes:** `dispatch_materials` es lo que **descontó el sistema** (fórmula × m³ + lo
cargado a mano), no el peso de la balanza. La evolución por m³ del cemento o los áridos muestra **la fórmula que se
usó**; el super pasa a ser real recién con la fase 2. El peso de Indumix (`cargas_materiales.real`) es una fase
posterior.

---

## 1. Decisiones ya tomadas por Bautista (28/12)

| # | Decisión |
|---|---|
| B1 | **El super es uno solo**: Sikament 90E, Sikament 33S y «Superfluidificante (obra)» cuentan como el mismo producto en informes, sugerencia y total del camión |
| B2 | **Siempre en kg.** Los litros se pasan a kg con **1,18 kg/L** (densidad de las fichas Sika AR de los dos productos). Constante `DENSIDAD_SUPER_KG_L = 1.18` en `lib/super.ts` y la misma en SQL, con comentario. En pantalla: «en kg (los litros × 1,18)» |
| B3 | **Al programar**: sugerencia = dosis de super de la fórmula (kg/m³) × m³ del pedido / del viaje. Solo sugerencia |
| B4 | **En el camión**: se carga el **total agregado** a ese camión; eso descuenta stock y queda como consumo real. Se ve sugerido contra real |

---

## 2. Fase 2 · Super por camión (rama `feat/super-camion`)

### 2.1 Regla para no contar doble (la central)

Por despacho hay **una sola fuente** del super:
- **Sin total cargado** (`dispatches.super_real_kg` nulo): como hoy, lo que traiga la fórmula (90E por fórmula) más lo
  viejo cargado en el Historial.
- **Con total cargado**: el total **reemplaza** a todo el super del despacho. Las filas de super de la fórmula **no se
  insertan** (su kg queda como `super_sugerido_kg`) y va **una** fila con el total real. Nunca fórmula + total.

Esto supone que **el total del camión incluye lo que puso la planta por la fórmula** (decisión abierta A1).

### 2.2 Pedido (programación)

`components/dispatch-scheduling.tsx`, sección del pedido, al lado de «Fibra (kg por m³)»:

```
Fibra (kg por m³) [   ] ?      Super  [ ] Va con super ?
                               Sugerido por la fórmula: 2,1 kg/m³ × 24 m³ = 50,4 kg (camión de 8 m³: 16,8 kg)
```
- Casilla `con_super` (nueva columna). La sugerencia se calcula al vuelo (no se guarda): Σ de los materiales de super de
  la fórmula (`materials.es_super`) en kg/m³ (L × 1,18) × m³. Con la fórmula sin super: «La fórmula no tiene dosis de
  super: el total se carga en el camión.»
- En las columnas de pedidos y viajes del despacho (`columna-pedidos.tsx`, `columna-viajes.tsx`), como la fibra:
  «Super: 16,8 kg (sugerido)».
- Aviso (no frena), si la NP del pedido tiene el renglón 10099015 y el pedido no dice «Va con super» (o al revés):
  «La NP tiene superfluidificante y el pedido no.» Patrón `fibra-np-aviso.tsx`. Solo si la NP ya está leída.

### 2.3 Entrega (despacho)

`components/despacho/entrega-dialog.tsx`, debajo de «Fibra», mismo formato:

```
Superfluidificante                                    [on]
Total en el camión (kg) [ 16,8 ]   Sugerido: 16,8 kg (2,1 kg/m³ × 8 m³) · ≈ 14,2 L
```
- Prendido si el pedido es «Va con super». Se puede prender en cualquier camión («se le agregó super»).
- El campo viene **con la sugerencia del camión** (dosis × m³ del camión; si cambian los m³ y nadie tocó el campo, se
  recalcula). Lo que quede es el **total**.
- Validación (`validarEntrega`): prendido → número ≥ 0; más de `SUPER_TOPE_KG_M3` × m³ frena («Revisá: son X kg/m³»;
  tope **supuesto 15 kg/m³**, a confirmar); diferencia con el sugerido > 30 % → aviso amarillo, no frena.
- `armarPayloadDespacho` manda `super_kg` (total) solo si está prendido. Apagado = como hoy (fórmula).
- «Carga despacho manual» (`add-dispatch-dialog.tsx`): el mismo campo, sin pedido (sugerido por la fórmula elegida).

### 2.4 Historial

`components/dispatch-history.tsx`: el ítem «Superfluidificante en obra» pasa a **«Super del camión»**:

```
Super del camión · remito 0001-…  ·  Cliente A · Obra 1 · 8 m³
Sugerido por la fórmula: 16,8 kg     Total real (kg) [ 20 ]   (o en litros [   ] → × 1,18)
Motivo [ … ]                                       [Quitar el total]  [Guardar]
```
- Guarda con `ajustar_material_despacho(p_material 'super', p_cantidad kg)`: fija el total real (2.1), devuelve o
  descuenta stock por la diferencia, Actividad con motivo. «Quitar el total» vuelve a la fórmula.
- Columna de la tabla: ícono con «20 kg (sug. 16,8)»; ámbar si difiere más de 30 %. Excel: «Super sugerido (kg)»,
  «Super real (kg)» (la columna vieja «Superfluidificante (L)» se reemplaza; lo viejo en L sale convertido).
- Permiso: `historial.editar`, como hoy.

### 2.5 Qué material se descuenta

El total real se descuenta del **material de super de la fórmula** en la planta que despacha (hoy 90E). Si la fórmula no
tiene super, del material de super «por defecto» de la planta: **Sikament 90E** (decisión abierta A2). El de obra en L
queda solo para lo viejo.

### 2.6 Base (fase 2) · `supabase/migrations/202612281300_super_camion.sql` (SIN APLICAR)

| Cambio | Detalle | Datos ya cargados |
|---|---|---|
| `materials.es_super boolean NOT NULL DEFAULT false` | `UPDATE … SET es_super = true WHERE lower(btrim(name)) LIKE 'sikament 90%' OR … 'sikament 33%' OR … 'superfluidificante%'` (antes, la migración lista qué materiales toca; se esperan 5: 90E y 33S de cada planta y el de obra de Canning) | Solo se marca. Ningún stock ni consumo cambia. Espumígeno queda afuera |
| `scheduled_dispatches.con_super boolean NOT NULL DEFAULT false` | — | Todos los pedidos quedan «sin super» (no se infiere de la NP) |
| `dispatches.super_sugerido_kg numeric(10,3)`, `dispatches.super_real_kg numeric(10,3)` + CHECK ≥ 0 | Nulos = como hoy | Todos los despachos viejos quedan nulos: su super es el de la fórmula + lo de obra, como hasta ahora. **No se recalcula nada** |
| `registrar_despacho(p)` | Entrada opcional `super_kg`. Con ella: filas de super de la fórmula afuera (suman `super_sugerido_kg`), una fila con el total (2.5), stock y `consumo` de esa fila. Sin ella: igual que hoy, y `super_sugerido_kg` se guarda igual (sirve para comparar) | — |
| `editar_despacho` | Si cambia fórmula, planta o m³: recalcula `super_sugerido_kg`; con `super_real_kg` no nulo, **mantiene el total** (no vuelve a meter el de la fórmula); si cambia la planta, pasa el total al material de la planta nueva (como el arreglo del 23/11 con el de obra) | — |
| `ajustar_material_despacho` | Valor nuevo `p_material = 'super'` (kg): fija `super_real_kg` (0 = no llevó; «quitar» = nulo y vuelve la fórmula), saca las filas de super del despacho y deja una; stock por diferencia. `'superfluidificante'` (L) sigue para pantallas viejas | — |
| `anular_despacho` | Sin cambio (borra todo y devuelve stock) | — |

**Regla dura para el obrero:** las tres funciones se reemplazan **partiendo de `pg_get_functiondef` de producción**,
no de las migraciones de `main`: producción tiene el replanteo y las líneas de seguridad
(`rebucret_exigir`/`rebucret_usuario`). Probar en `BEGIN … ROLLBACK` dos veces seguidas. Choques: cualquier rama
abierta que toque esas funciones (replanteo, carga sombra) va antes o después, nunca a la par.

**Zomatik:** sin cambios. La OF manda la «Composicion» del artículo (no el super real) y el super se factura por m³ en
la NP: el cruce es la decisión abierta A4.

---

## 3. Fase 1 · Informes (esta rama)

### 3.1 Dónde va cada cosa

Un solo componente (`ConsumoPanel`) y una sola consulta (`consumo_materiales`) en tres lugares, para que den lo mismo.

| Lugar | Bloque | Filtro fijo | Vistas |
|---|---|---|---|
| **Materias Primas** (`/materias-primas?tab=consumo`) | Pestaña nueva **«Consumo»**, después de «Proveedores» | — | «En el tiempo» · «Por cliente» |
| **Clientes y obras** (`/clientes`) | Debajo de la tabla de obras: **«Consumo de {cliente}»** | cliente | «Por obra» · «En el tiempo» |
| **Obra** | Botón «Consumo» en cada fila de obra → diálogo **«Consumo · {obra}»** | cliente + obra | «En el tiempo» (todos los materiales) · «Por fórmula» · «Por mes» |
| **Historial** | Línea de totales **que sigue al filtro** | lo filtrado | texto |

Por qué ahí: «Evolución por material» es de **stock** (otra fuente: incluye retiros y anulaciones) y queda como está;
Informes no tiene permiso propio; el ranking por cliente es un análisis del período (Materia prima) y cada fila lleva a
`/clientes?cliente=<id>`, donde está el detalle por obra.

### 3.2 Maquetas (1366 px)

**Materias Primas › Consumo › En el tiempo**

```
Planta [Todas ▾]  Período [Últimos 90 días ▾]  Ver por [Semana ▾]  Material [Superfluidificante ▾]  [Excel]  (?)
Lo que descontó el sistema. Super = 90E + 33S + de obra, en kg (los litros × 1,18).
[ En el tiempo | Por cliente ]
┌ Superfluidificante · kg ───────────────────────────────────────────────────────────────────┐
│ 10.800 kg · 2,05 kg/m³ · 571 de 571 camiones · real cargado en 0 camiones                     │
│ ▇▇ ▇▇ ▇ ▇▇ ▇ ▇   barras = kg por semana  ── kg/m³  - - tendencia  ··· fórmula de hoy          │
└────────────────────────────────────────────────────────────────────────────────────────────┘
Semana     m³     Super kg   kg/m³   Sugerido kg   Real kg
05/10     642      1.350     2,10         —           —
...
Total   5.270     10.800     2,05
```
- Material: «Superfluidificante» (por defecto, B1) y después cada material por nombre con su unidad, agrupados por tipo
  (Aditivos, Cemento, Áridos, Agua, Fibra). Fuera del super, **nunca** se suman kg con L.
- Período: 30 días · 90 días · Este año · Desde junio 2026 · Elegir fechas (`DateRangeFilter` controlado). Ver por:
  Día · Semana · Mes (Día se apaga con más de 120 días).
- Sugerido/Real: solo cuentan los camiones con total cargado (fase 2); antes, «—».

**Materias Primas › Consumo › Por cliente**

```
Cliente ▲▼        m³ ▲▼  Camiones  Super kg ▲▼  kg/m³ ▲▼  Real vs sugerido
Cliente A        1.240      160       2.600      2,10      +8 % (12 camiones)   ›
Cliente B          880       98       1.700      1,93      —                    ›
Sin cliente         12        2          …
Total            5.270      571      10.800      2,05
```

**Clientes y obras › cliente › Consumo**: igual, con «Obra» en lugar de «Cliente» y botón [Consumo] por fila.

**Diálogo «Consumo · Obra 1 (Cliente A)»** (`max-w-5xl`)

```
Período [Desde junio 2026 ▾]  Planta [Todas ▾]  Ver por [Mes ▾]                                   [Excel]
[ En el tiempo | Por fórmula | Por mes ]
(Super) (Cemento) (Arena fina) (Arena gruesa) (Piedra 6/20) (Agua) (Fibra)
┌ Cemento · kg/m³ ───────────────────────────────────────────────────────────┐
│ ── kg/m³ por mes   - - tendencia   ··· fórmula de hoy                        │
└───────────────────────────────────────────────────────────────────────────┘
Material        por m³ período   Fórmula hoy   Tendencia
Super               2,4 kg          2,1        sube 0,1 kg/m³ por mes
Cemento CPC40       330 kg          330        estable
Agua (+ extra)      175 (+4 L)      170        estable
```
- Las pastillas son los materiales que tiene la obra en el período; tocar una fila = ver su gráfico. «Ver por:
  Despacho» solo acá (un punto por camión).

**Historial** (encima de la tabla): `Lo filtrado: 40 camiones · 320 m³ · Super 690 kg (2,16 kg/m³) · Fibra 96 kg`.
Se calcula con lo que ya trae la pantalla.

### 3.3 Reglas de cálculo

| Regla | Valor |
|---|---|
| Fuente | `dispatch_materials` × `dispatches` × `materials` |
| Despachos | sin pruebas ni por árido, `quantity_m3 > 0`. Anulados: ya no existen |
| Filas | sin `es_replanteo` (leído con `to_jsonb(dm)->>'es_replanteo'`: anda con o sin la columna) |
| Día | día argentino de `dispatch_date`; semana lunes–domingo |
| Planta | `dispatches.plant_id` (la que despachó) |
| Super | materiales con `es_super` (o, sin la migración de la fase 2, por nombre: 90E, 33S, «superfluidificante…»); litros × 1,18; un solo número en kg |
| Otros materiales | por **nombre + unidad** (junta las dos plantas; mismo nombre con distinta unidad = dos) |
| Por m³ | cantidad ÷ **m³ de todos los despachos del grupo** (decisión abierta A3), con «N de M camiones» |
| Sugerido / real | Σ `super_sugerido_kg` y Σ `super_real_kg` de los despachos con total cargado (leídos con `to_jsonb(d)`) |
| Agua | agua de la fórmula y, aparte, agua extra (`extra_water_liters`) |
| Fórmula de referencia | Σ(dosis de **hoy** en `formula_materials` × m³) ÷ Σ m³. Dice «Fórmula hoy» (no hay historia de fórmulas) |
| Tendencia | recta de mínimos cuadrados sobre los puntos visibles; con menos de 3, no se dibuja; «sube/baja X por mes» si \|pendiente × 30\| > 2 % del promedio, si no «estable» |
| Sin cliente/obra | nombre viejo (`dispatches.client` / `obra`) o «Sin cliente» / «Sin obra» |

### 3.4 Base (fase 1) · `supabase/migrations/202612281200_consumo_materiales.sql` (SIN APLICAR)

Una función de lectura que devuelve filas **ya agrupadas** (PostgREST corta en 1.000 filas y el «por m³» necesita los
m³ de todos los despachos del grupo; una vista no alcanza).

```sql
CREATE OR REPLACE FUNCTION public.consumo_materiales(
  p_desde date, p_hasta date,
  p_plantas uuid[] DEFAULT NULL, p_cliente uuid DEFAULT NULL, p_obra uuid DEFAULT NULL, p_formula uuid DEFAULT NULL,
  p_materiales text[] DEFAULT NULL,   -- nombres; 'Superfluidificante' = el grupo del super; NULL = todos
  p_agrupar text DEFAULT 'mes')       -- dia | semana | mes | despacho | cliente | obra | formula | total
RETURNS TABLE (grupo text, etiqueta text, periodo date, m3 numeric, despachos int, agua_extra_l numeric,
               material text, unidad text, es_super boolean, cantidad numeric, cantidad_seca numeric,
               m3_con numeric, despachos_con int, formula_cantidad numeric,
               super_sugerido_kg numeric, super_real_kg numeric, despachos_con_real int)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public, pg_temp
SET "TimeZone" = 'America/Argentina/Buenos_Aires'
AS $$ … $$;
```

Forma del cuerpo: (1) despachos del rango (`>= p_desde::timestamp AT TIME ZONE '…'`, `< (p_hasta + 1)::timestamp …`)
con filtros; (2) clave de grupo; (3) totales por grupo (m³, despachos, agua extra, sugerido/real); (4) materiales por
despacho y material **primero**, después por grupo, con el super como un material «Superfluidificante» en kg;
(5) referencia de la fórmula; (6) totales LEFT JOIN materiales LEFT JOIN referencia. `p_agrupar` inválido → error.

Permisos: `REVOKE ALL … FROM PUBLIC; GRANT EXECUTE … TO authenticated, service_role;` y, solo si la migración de
seguridad B no está aplicada (`to_regprocedure('public.rebucret_sesion_ok()') IS NULL`), `GRANT … TO anon`.
`NOTIFY pgrst, 'reload schema'`. `SECURITY INVOKER` respeta la RLS de lectura. Se puede correr dos veces.
Rendimiento: `EXPLAIN ANALYZE` de un año y dos plantas en `BEGIN … ROLLBACK`; si pasa de 2 s, índice en
`dispatches(dispatch_date)` en la misma migración, avisando.

**Datos ya cargados: nada cambia** (solo crea una función). Vuelta atrás: `DROP FUNCTION`. Sin la migración, el panel
dice «Falta activar esta pantalla en la base. Avisale a Bautista.» y lo demás anda.

---

## 4. Permisos

| Lugar | Permiso | Control |
|---|---|---|
| MP › Consumo | `materia_prima.ver` | `SeccionProtegida` de la página |
| Cliente y obra | `clientes.ver` | ídem |
| Historial (línea y «Super del camión») | `historial.ver` / `historial.editar` | ya existe |
| «Va con super» en el pedido | `programacion.cargar` / `editar` | el formulario de siempre |
| Total en la Entrega | `despacho.cargar` | `registrar_despacho` ya lo controla |

Sin montos; sin permiso nuevo.

## 5. Archivos

**Fase 1**

| Archivo | Qué |
|---|---|
| `supabase/migrations/202612281200_consumo_materiales.sql` | Nuevo, sin aplicar |
| `lib/super.ts` | **Nuevo, puro** (lo usan las dos fases): `DENSIDAD_SUPER_KG_L`, `esSuper(material)` (`es_super` o por nombre), `superKg(cantidad, unidad)`, `sugerenciaSuper(formulaMateriales, m3)` |
| `lib/consumo/consumo.ts` | **Nuevo, puro**: tipos de la fila; `materialesDisponibles`; `porM3`; `tendencia`; `tablaPorGrupo`; `seriesEnElTiempo`; `filasExcel`; `sumarFiltrado` (Historial); textos `MSJ_CONSUMO` |
| `lib/consumo/consumo-cliente.ts` | **Nuevo**: `cargarConsumo` → `rpc("consumo_materiales")` paginado con `todasLasFilas` (`lib/gps-viajes.ts`); PGRST202/42883 → `{ falta: true }` |
| `components/consumo/consumo-panel.tsx`, `evolucion-material.tsx`, `consumo-obra-dialog.tsx` | **Nuevos**. Gráfico: `ComposedChart` (patrón `stock-evolution-chart.tsx`) |
| `app/materias-primas/page.tsx` | Pestaña `consumo` |
| `components/clients-management.tsx`, `app/clientes/page.tsx` | Bloque del cliente, botón por obra, `?cliente=<id>` (`useSearchParams` + `Suspense`) |
| `components/dispatch-history.tsx` | Solo la línea «Lo filtrado» |
| `lib/__tests__/consumo.test.mjs`, `package.json` (`test:consumo`) | Pruebas |

**Fase 2**

| Archivo | Qué |
|---|---|
| `supabase/migrations/202612281300_super_camion.sql` | Nuevo, sin aplicar (2.6) |
| `components/dispatch-scheduling.tsx` | «Va con super» + sugerencia; guarda `con_super` |
| `components/despacho/columna-pedidos.tsx`, `columna-viajes.tsx`, `tipos.ts` | «Super: X kg (sugerido)» |
| `components/despacho/super-np-aviso.tsx` | **Nuevo** (patrón `fibra-np-aviso.tsx`) |
| `components/despacho/entrega-dialog.tsx`, `lib/despacho.ts` | Switch y total; `FormEntrega.superOn/superKg`, `validarEntrega`, `armarPayloadDespacho` (`super_kg`) |
| `components/add-dispatch-dialog.tsx` | El mismo campo en el despacho manual |
| `components/dispatch-history.tsx` | «Super del camión» (kg, o L × 1,18), columna y Excel |
| `lib/__tests__/super.test.mjs`, `despacho.test` existente | Pruebas |
| `types/database.ts` | Regenerar al aplicar cada migración |

**No se toca:** `stock-evolution-chart.tsx`, `production-report.tsx`, código muerto, Zomatik (Z1, NP, remitos).

## 6. Criterios de aceptación

Consulta de control (solo lectura; cambiar planta y fechas):

```sql
SELECT round(sum(CASE WHEN m.unit ILIKE 'l%' THEN dm.quantity * 1.18 ELSE dm.quantity END), 1) AS super_kg,
       count(DISTINCT d.id) AS despachos
FROM dispatches d
JOIN dispatch_materials dm ON dm.dispatch_id = d.id
JOIN materials m ON m.id = dm.material_id
WHERE d.plant_id = '<id Canning>' AND coalesce(d.is_test_dispatch, false) = false AND d.quantity_m3 > 0
  AND d.dispatch_date >= ('2026-09-30'::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
  AND d.dispatch_date <  ('2026-12-29'::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
  AND lower(btrim(m.name)) ~ '^(sikament 90|sikament 33|superfluidificante)';
-- m³: SELECT round(sum(quantity_m3),1), count(*) FROM dispatches WHERE <mismos filtros de despacho>;
```

Fase 1:
1. MP › Consumo, Canning, 30/09–28/12, Superfluidificante, por mes: el Total da lo mismo que la consulta de control y
   que la suma de los meses. Al 28/12 debería rondar 7.804 + 687 + 127,5 × 1,18 ≈ 8.641 kg (cambia con cada despacho).
2. «Todas las plantas» = Canning + Hudson; m³ = Σ `quantity_m3` sin pruebas de las dos.
3. Ningún material fuera del super suma kg con L; el super dice «kg (los litros × 1,18)».
4. Por cliente: Σ m³ = m³ total; ordena por cualquier columna; «›» abre el cliente ya elegido en `/clientes`.
5. En `/clientes`, Σ m³ por obra = la fila del cliente en «Por cliente» (mismo período).
6. Obra › Por fórmula: Σ m³ = m³ de la obra; cemento por m³ con una sola fórmula = su dosis y coincide con la referencia.
7. Tendencia: datos planos → «estable»; menos de 3 puntos → sin línea.
8. Historial filtrado por un cliente: la línea cambia; m³ = suma de la columna m³ sin pruebas.
9. Despacho anulado: desaparece de todo. Por árido: no suma m³.
10. Sin la migración: aviso en el panel; nada se rompe.
11. 1366 px: filtros en una línea, tablas sin scroll horizontal.

Fase 2 (en el preview, con un despacho de prueba que **no** escriba en producción: la prueba se hace en
`BEGIN … ROLLBACK` y en pantalla con un pedido de la base de prueba si existe; si no, Bautista prueba con un caso real):
12. Pedido H30 de 24 m³ con fórmula de 2,1 kg/m³ de 90E y «Va con super»: «Sugerido 50,4 kg»; viaje de 8 m³: 16,8 kg.
13. Entrega de 8 m³ con 20 kg: el despacho tiene **una** fila de super de 20 kg (sin la de 16,8 de la fórmula);
    `super_sugerido_kg` 16,8, `super_real_kg` 20; el stock de 90E baja 20 (no 36,8).
14. Entrega sin super: igual que hoy (16,8 por fórmula); `super_real_kg` nulo.
15. Historial › Super del camión a 18: stock +2, una fila de 18, Actividad con motivo. «Quitar el total»: vuelve la fila
    de la fórmula (16,8) y el stock se ajusta.
16. Editar el despacho a 6 m³ con total cargado: queda el total; el sugerido pasa a 12,6.
17. Anular: devuelve el total real.
18. Los informes de la fase 1 muestran 20 kg y «real vs sugerido +19 %» sin tocar nada.

## 7. Pruebas

`consumo.test.mjs`: tabla por grupo sin mezclar unidades fuera del super; super con L × 1,18; `porM3` con 0 m³;
`tendencia` (recta conocida, plana, 2 puntos); grupo sin material; `sumarFiltrado` sin pruebas; `cargarConsumo` con
función faltante y paginado; Excel con unidades en los títulos.

`super.test.mjs`: `sugerenciaSuper` (90E + 33S en kg y uno en L); fórmula sin super → nulo; `validarEntrega` (tope,
aviso de 30 %, apagado no manda `super_kg`); `armarPayloadDespacho`.

Base (`BEGIN … ROLLBACK`, dos corridas): fase 1, `'total'` = consulta de control; fase 2, casos 12–17 y que un
despacho sin `super_kg` deja exactamente las mismas filas que la función de producción de hoy.

Además: `test:seguridad`, `test:despacho` (si existe) y los de Zomatik pasan; `tsc` sin errores nuevos; `next build
--webpack`.

## 8. Fuera de alcance

Peso real de Indumix como serie; costo en $; historia de fórmulas; arreglar «Evolución por material»; cambiar la OF o la
NP de Zomatik; inferir «Va con super» de NP viejas; recargar el super de obra que no se cargó desde octubre.

## 9. Decisiones abiertas para Bautista

| # | Pregunta | Recomendación | Por qué |
|---|---|---|---|
| **A1** | El total del camión, ¿incluye el super que puso la planta por la fórmula (el 90E de Indumix)? | **Sí: es el total.** Si se carga, reemplaza a la fórmula | Es lo que dijiste («el total agregado») y es la única forma de no contar dos veces |
| **A2** | Si la fórmula no tiene super, ¿de qué material se descuenta el total? | **Sikament 90E** de la planta | Es el único que se compra hoy (33S sin stock desde agosto) |
| **A3** | «Por m³»: ¿sobre todos los m³ o solo sobre los camiones con super? | **Todos los m³**, con «N de M camiones» al lado | Es lo que cuesta cada m³ del cliente; con B1 casi todos los camiones llevan super por fórmula |
| **A4** | El super se factura en Zomatik por m³ (renglón 10099015) y hoy el remito de servicios solo lo propone **con bomba**. ¿Cruzamos lo cobrado con lo puesto? | **Fase 3, otra rama**: columna «m³ con super cobrado» por cliente/obra y aviso pedido-NP (el aviso simple va en la fase 2) | Con el total real por camión ya se puede comparar; el «solo con bomba» puede dejar super sin cobrar en descarga directa |
| **A5** | Tope del total por camión | **15 kg/m³** frena, ±30 % del sugerido avisa (supuestos) | Evita un «200» por «20,0» |

## 10. Riesgos

- **Fase 2 toca la función que registra cada despacho.** Un error frena despachos: se prueba en `BEGIN … ROLLBACK`
  partiendo de la definición de producción, y se publica un día de poco despacho.
- **Super por fórmula = super**: con B1, «consumo de super del cliente» es sobre todo 90E de fórmula; es lo pedido.
- **La planta no carga el total**: sin la casilla en el pedido, la Entrega no lo prende sola; la sugerencia y el aviso
  de la NP ayudan, pero depende de que se use.
- **`es_replanteo` y `retorno_m3` fuera de `main`**: la función de lectura los usa por `to_jsonb`; la fase 2 parte de
  la definición de producción.

## 11. Hallazgos al pasar (no se arreglan acá)

1. «Evolución por material» formatea todo como «kg»/«t» (`formatStock(…, "kg")`): el de obra en L se ve como kg.
2. Las tarjetas del Historial («Total m³», gráfico) no siguen al filtro.
3. El Historial pide `.limit(10000)` pero PostgREST corta en 1.000: rangos largos pueden quedar incompletos sin aviso.
4. El Informe de producción usa `.eq("is_test_dispatch", false)` y deja afuera los NULL.
5. `propuestaServicios` propone el super solo si el pedido es con bomba: en descarga directa con super en la NP propone 0.
