# Super en la programación y super real en el historial (fase 2 simplificada, 28/12/2026)

Estado: **especificación, sin OK del dueño.** Rama aparte desde `origin/main` (sugerida: `feat/super-programacion`),
**después** de publicar la fase 1 (`docs/specs/2026-12-28-consumo-aditivos.md`). Reemplaza la sección 2 de esa spec
(«Super por camión»): esta versión **no toca `registrar_despacho` ni `editar_despacho`**.
Migración nueva **SIN APLICAR**: `supabase/migrations/202612281300_super_programacion.sql`.
Repo público: en ejemplos, «Cliente A», «Obra 1», «H30 X».

Pedido de Bautista (28/12), textual: «en la programación se ponga cuando va con super y después en el historial se pueda
cargar cuánto se agregó en obra realmente».

Decisiones de Bautista que valen acá (28/12): el super es el **Sikament 33S**; «Superfluidificante (obra)» es el mismo
producto en litros (1,18 kg/L). La dosis de la fórmula es **solo sugerencia**: la mayoría de las veces no va y, cuando
va, se agrega **en obra**. El 90E no es super.

---

## 0. Qué hay hoy (relevado en el código)

| Pieza | Dónde | Qué hace |
|---|---|---|
| Alta y edición del pedido | `components/dispatch-scheduling.tsx` (`insert` ~1236, `update` ~1164, con el reintento sin columnas nuevas `faltanColumnasBombeo`/`sinColumnasBombeo`; Actividad con `logCambio` antes → después) | Fibra en kg/m³ siempre a la vista (~2542). No hay «va con super» |
| Pedido en el Despacho | `components/despacho/columna-pedidos.tsx` (menú ⋮: Confirmar, Viajes, **Editar total**, …), `despacho-tablero.tsx` (lee `scheduled_dispatches` con `*`) | No hay edición completa del pedido: solo acciones sueltas que escriben `scheduled_dispatches` directo |
| Entrega | `components/despacho/entrega-dialog.tsx` → `registrar_despacho` | Muestra fibra del pedido. Nada de super |
| Pantalla de carga | `components/carga/usar-datos-carga.ts` + `pantalla-carga.tsx` (`FibraCarga`) | Muestra la fibra del camión. Las cargas tienen `pedido_id` |
| Super real en el historial | `components/dispatch-history.tsx` → «Superfluidificante agregado en obra» → `ajustar_material_despacho(p_material 'superfluidificante', litros, motivo)` | Fila del material «Superfluidificante (obra)» (L) de la planta del despacho; stock por diferencia; Actividad. **0 = borra la fila.** Usado en 25 remitos (sep–oct): 1–10 L por camión, típico 5 L en 8 m³ (0,63 L/m³), máx. 1,25 L/m³ |
| Material «Superfluidificante (obra)» | `materials` | La función lo busca con `tipo = 'aditivo_obra' AND name ILIKE '%superfluidificante%'` en la planta del despacho; **si la planta no lo tiene, frena** («No se encontró…»). Los consumos registrados son todos de Canning: **hay que verificar si Hudson lo tiene** |
| NP de Zomatik | Las NP que genera el sistema **no llevan super** (`lib/bombeo.ts`: solo bombeo). El renglón 10099015 lo agrega el vendedor en Zomatik y el sistema solo lo lee **en vivo**, al remitir servicios | No hay una copia guardada de los renglones de la NP: precargar «va con super» desde la NP **no es simple** |
| Remito interno (PDF) | `app/api/remito/[id]/route.ts` | Imprime observaciones; no imprime fibra |

---

## 1. Objetivo

Que el pedido diga si va con super y cuánto se sugiere (por la fórmula), que el camión lo muestre, y que el historial
pida y guarde **cuánto se agregó en obra de verdad**, sin descontar nada solo.

## 2. Alcance

### 2.1 Fórmula: dosis sugerida de super

- Columna nueva `formulas.super_sugerido_m3 numeric` (**L por m³**). Nula = «sin dosis». **Nunca** va en
  `formula_materials` y **nunca** descuenta stock: nadie la lee en `_consumo_formula`, `registrar_despacho` ni Z1.
- Se ve y se edita en **Fórmulas**: `components/edit-formula-dialog.tsx` (al lado de los datos de la fórmula, fuera de la
  lista de materiales), `components/add-formula-dialog.tsx` y `components/formulas/panel-formula.tsx` (solo lectura).
  Texto: «Super sugerido (L por m³) (?)» → «Solo sugerencia para los pedidos que van con super. No se descuenta solo.»
  Permiso `formulas.editar` (como el resto de la fórmula). Sin la columna, el campo no aparece.
- Prellenado en la migración (2.7).

### 2.2 Pedido: «Va con super»

- Columna nueva `scheduled_dispatches.con_super boolean NOT NULL DEFAULT false`.
- **Programación** (`dispatch-scheduling.tsx`), en la sección del pedido, debajo de Fibra:

```
[ ] Va con super (se agrega en obra) ?
    Sugerido: 0,80 L/m³ × 24 m³ = 19,2 L · por camión de 8 m³: 6,4 L
```
  Con la fórmula sin dosis: «La fórmula H30 X no tiene super sugerido. Se carga lo agregado en el historial.»
  - Va en `fila` (alta) y `cambiosPedido` (edición) y en `logCambio` (`super: "Sí"/"No"`, etiqueta «Super»).
  - Sin la columna: mismo patrón que el bombeo (si el `insert`/`update` falla por columna inexistente, reintenta sin
    `con_super` y la casilla se esconde).
  - La dosis se lee aparte (`cargarDosisSuper`, 2.5): la consulta de fórmulas de la pantalla no cambia.
- **Despacho** (`columna-pedidos.tsx`, menú ⋮, con el mismo permiso que «Editar total»): «Marcar: va con super» /
  «Quitar: va con super». Escribe `con_super` directo (como `confirmarPedido` en `despacho-tablero.tsx`) y deja Actividad
  («Super: no → sí», «Origen: Despacho»). En el detalle del pedido (ⓘ), como la fibra: «Super: sugerido 19,2 L (0,80 L/m³)».
- **NP de Zomatik:** **sin precarga** en esta fase (el sistema no tiene guardados los renglones de la NP; leerlos es una
  lectura del robot). Ver decisión D3.

### 2.3 Camión: hereda del pedido (solo informativo)

- El camión **hereda** `con_super` del pedido. No hay marca por camión al despachar (D2): si un camión no llevó, se
  resuelve en el historial («No se le agregó», 2.4).
- **Entrega** (`entrega-dialog.tsx`), en la línea del pedido, al lado de la fibra: «· **SUPER** en obra: sugerido 6,4 L
  (0,80 L/m³ × 8 m³)». Se recalcula con los m³ del camión. No pide nada ni cambia el payload.
- **Columna de viajes** (`columna-viajes.tsx`): «Super: 6,4 L sugerido (en obra)», como la fibra.
- **Pantalla de carga** (`usar-datos-carga.ts`, `pantalla-carga.tsx`): etiqueta **SUPER** (ámbar, chica) en la carga cuyo
  pedido va con super. Se lee `scheduled_dispatches.select("id, con_super")` de los `pedido_id` de la cola, con el
  `sinFallar` que ya existe: sin la columna, no aparece y la pantalla sigue igual.
- **Remito interno (PDF):** no se toca en esta fase (D4).

### 2.4 Historial: cargar lo agregado en obra

En `components/dispatch-history.tsx`:

- El despacho trae `con_super` del pedido (`pedido:scheduled_dispatches!…(*)` ya viene con `*`) y `sin_super` del
  despacho (`*`). Sugerido del camión = `super_sugerido_m3` de su fórmula × m³ (`cargarDosisSuper`).
- **Etiquetas** al lado del remito (donde hoy está el ícono de super):
  - con lo cargado: «Super 5 L» (como hoy) y, si el pedido iba con super, «(sug. 6,4)»;
  - pedido con super, sin cargar y sin «No se le agregó»: **«Falta cargar el super»** (ámbar);
  - con «No se le agregó»: «Sin super» (gris).
- **Filtro** nuevo al lado del de tipo R/X: «Super: Todos · Con super · Falta cargar». «Con super» = pedido con super o
  con litros cargados.
- **Diálogo** (el que existe, renombrado «Super agregado en obra»):

```
Super agregado en obra · remito 0001-…
Cliente A · Obra 1 · 8 m³ · H30 X
El pedido va con super. Sugerido: 6,4 L (0,80 L/m³ × 8 m³)
Litros agregados en obra [ 6,4 ]      ≈ 7,6 kg · 0,80 L/m³
Motivo [ Ej: el chofer avisó que agregaron 5 litros ]
[No se le agregó]                                   [Cancelar] [Guardar]
```
  - Si no hay nada cargado, el campo viene **con el sugerido** (si hay dosis; si no, vacío). Editable.
  - **Guardar** → `ajustar_material_despacho(p_material 'superfluidificante', litros, …)` como hoy (motivo como hoy).
    Si el despacho tenía `sin_super = true`, se pone en `false` (update directo de `dispatches`, permitido con
    `historial.editar`).
  - **No se le agregó** → si había litros, la misma función con 0 (borra la fila y devuelve stock); después
    `dispatches.sin_super = true` y Actividad («Super: no se le agregó», con el motivo). Solo se ve si el pedido va con
    super o si hay litros cargados.
  - **Topes** (supuestos, a confirmar, D5): más de **3 L/m³** frena («Revisá: son X L/m³. Lo habitual es menos de
    1,5»); más de **50 %** de diferencia con el sugerido avisa en ámbar y deja guardar.
  - Permiso `historial.editar`, como hoy.
- **Excel**: la columna «Superfluidificante (L)» pasa a tres: «Va con super» (Sí/No), «Super sugerido (L)»,
  «Super cargado (L)» (vacío si falta; 0 si «No se le agregó»).

### 2.5 Código común

- `lib/super.ts` (**nuevo, puro**; si la fase 1 ya lo creó, se suma ahí): `DENSIDAD_SUPER_KG_L = 1.18`,
  `SUPER_TOPE_L_M3 = 3`, `SUPER_AVISO_DIF = 0.5`, `sugeridoL(dosisM3, m3)`, `estadoSuper({ conSuper, litros,
  sinSuper })` → `"cargado" | "falta" | "sin_super" | "no_va"`, `validarLitros(litros, m3, sugerido)` → `{ frena?, aviso? }`,
  textos `MSJ_SUPER`.
- `lib/super-cliente.ts` (**nuevo**): `cargarDosisSuper(sb, formulaIds)` → `Record<id, number | null>`; si la columna no
  existe (42703/PGRST204), devuelve `{}` y todo sigue como hoy.

### 2.6 Informes de la fase 1

«Real» = lo cargado en el historial (filas de «Superfluidificante (obra)»). La función `consumo_materiales` (todavía sin
aplicar) suma **dos salidas** por grupo, leídas con `to_jsonb` para que anden con o sin esta migración:
`despachos_pedido_con_super` (`to_jsonb(sd)->>'con_super'`, por `dispatches.scheduled_dispatch_id`) y
`despachos_super_sin_cargar` (pedido con super, sin litros y `to_jsonb(d)->>'sin_super'` distinto de true). En pantalla:
«Camiones con super: 12 · sin cargar: 3». **Esto se lo tiene que pasar el coordinador al obrero de la fase 1** (va en su
migración; si ya está escrita, se agrega antes de aplicarla).

### 2.7 Base · `supabase/migrations/202612281300_super_programacion.sql` (SIN APLICAR)

```sql
ALTER TABLE public.formulas ADD COLUMN IF NOT EXISTS super_sugerido_m3 numeric
  CHECK (super_sugerido_m3 IS NULL OR (super_sugerido_m3 >= 0 AND super_sugerido_m3 <= 3));
COMMENT ON COLUMN public.formulas.super_sugerido_m3 IS
  'Super (33S) sugerido en L/m³ para pedidos con super. Solo sugerencia: no se descuenta.';

ALTER TABLE public.scheduled_dispatches ADD COLUMN IF NOT EXISTS con_super boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.scheduled_dispatches.con_super IS 'El pedido va con super (se agrega en obra).';

ALTER TABLE public.dispatches ADD COLUMN IF NOT EXISTS sin_super boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.dispatches.sin_super IS 'Pedido con super, pero a este camión no se le agregó (lo marca el historial).';

-- Prellenado: dosis histórica de 33S por fórmula (kg/m³ de los despachos hasta el 03/11/2026, ÷ 1,18, a 0,05 L)
UPDATE public.formulas f
   SET super_sugerido_m3 = round((x.kg_m3 / 1.18) / 0.05) * 0.05
  FROM (SELECT d.formula_id, sum(dm.quantity) / nullif(sum(d.quantity_m3), 0) AS kg_m3
          FROM dispatches d
          JOIN dispatch_materials dm ON dm.dispatch_id = d.id
          JOIN materials m ON m.id = dm.material_id
         WHERE lower(btrim(m.name)) LIKE 'sikament 33%'
           AND coalesce(d.is_test_dispatch, false) = false AND d.quantity_m3 > 0
           AND d.dispatch_date < ('2026-11-04'::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
         GROUP BY d.formula_id) x
 WHERE f.id = x.formula_id AND f.super_sugerido_m3 IS NULL AND x.kg_m3 > 0;
```

- **Hudson sin «Superfluidificante (obra)»:** antes de escribir la migración, el obrero mira (solo lectura) si Hudson
  tiene ese material. Si no lo tiene, la migración lo crea (mismo nombre, `tipo 'aditivo_obra'`, `unit 'lts'`, stock 0,
  `ON CONFLICT DO NOTHING` o `WHERE NOT EXISTS`). Sin eso, cargar super de un despacho de Hudson da error.
- Permisos: las tres tablas ya tienen RLS y reglas de lectura y escritura por permiso; columnas nuevas no piden nada más.
- `NOTIFY pgrst, 'reload schema'`. Se puede correr dos veces (el `UPDATE` solo toca las nulas).

**Qué pasa con los datos ya cargados:**
- **Pedidos:** todos quedan `con_super = false`. No se infiere nada de las NP ni de los 25 remitos con super cargado.
- **Despachos:** todos `sin_super = false`. Como ningún pedido viejo va con super, **ninguno** aparece «Falta cargar».
  Los 25 con litros siguen mostrando sus litros.
- **Fórmulas:** las que tuvieron 33S hasta el 03/11 quedan con su dosis histórica en L/m³ (~0,93 kg/m³ → **0,80**);
  las demás, nulas («sin dosis»). La migración lista antes qué fórmulas toca y con qué valor (se copia al Actividad del
  PR o a la consola), para que Bautista lo revise.
- **Stock, consumos, `formula_materials`, Zomatik:** no cambian. **No se recalcula nada.**
- Vuelta atrás: `ALTER TABLE … DROP COLUMN` de las tres (y borrar el material de Hudson si se creó y no tiene
  movimientos).

## 3. Fuera de alcance

- Tocar `registrar_despacho`, `editar_despacho`, `anular_despacho` o `ajustar_material_despacho`.
- Cargar el super en la Entrega (se carga después, en el historial: se agrega en obra).
- Marca por camión al despachar (D2).
- Precargar «va con super» desde la NP de Zomatik; agregar el renglón de super a la NP que genera el sistema; que el
  remito de servicios proponga super en descarga directa (D3).
- Imprimirlo en el remito interno (D4).
- Unificar «Superfluidificante (obra)» con «Sikament 33S» en un solo material (D1).
- «NP sin programar» → pedido: no lleva la casilla (se marca al programar).

## 4. Archivos

| Archivo | Qué | Patrón |
|---|---|---|
| `supabase/migrations/202612281300_super_programacion.sql` | **Nuevo**, sin aplicar (2.7) | migraciones con `IF NOT EXISTS` |
| `lib/super.ts`, `lib/super-cliente.ts` | **Nuevos** (2.5) | `lib/fibra.ts` |
| `components/edit-formula-dialog.tsx`, `components/add-formula-dialog.tsx`, `components/formulas/panel-formula.tsx` | Campo «Super sugerido (L por m³)» | — |
| `components/dispatch-scheduling.tsx` | Casilla, sugerencia, alta/edición, Actividad, reintento sin columna | Fibra + `sinColumnasBombeo` |
| `components/despacho/tipos.ts` | `con_super?: boolean \| null` en `PedidoT` | `fiber_kg_per_m3` |
| `components/despacho/columna-pedidos.tsx`, `despacho-tablero.tsx` | Menú «Marcar/Quitar: va con super» + detalle | `confirmarPedido` |
| `components/despacho/columna-viajes.tsx`, `entrega-dialog.tsx` | Texto «SUPER en obra: sugerido …» | la fibra |
| `components/carga/usar-datos-carga.ts`, `pantalla-carga.tsx` | Etiqueta SUPER | `FibraCarga`, `sinFallar` |
| `components/dispatch-history.tsx` | Etiquetas, filtro, diálogo, «No se le agregó», Excel | el diálogo actual |
| `lib/__tests__/super.test.mjs`, `package.json` (`test:super`) | Pruebas (sección 6) | `lib/__tests__/*.test.mjs` |
| `types/database.ts` | Regenerar después de aplicar | — |

## 5. Criterios de aceptación (preview)

1. Fórmulas: una que tuvo 33S muestra «Super sugerido 0,80 L/m³» (o el valor que listó la migración); una que no,
   vacío. Editarlo a 0,60 lo guarda y queda en Actividad. La lista de materiales de la fórmula no cambia.
2. Programación: alta de un pedido H30 X de 24 m³ con «Va con super» → muestra «19,2 L · por camión de 8 m³: 6,4 L»
   (con 0,80); al guardar, `con_super = true` y Actividad «Super: Sí». Editarlo a «No» queda en Actividad.
3. Despacho: ⋮ › «Marcar: va con super» en otro pedido → aparece en el detalle; sin permiso de ajustar, la opción no
   está.
4. Entrega de ese pedido con 8 m³: se lee «SUPER en obra: sugerido 6,4 L». El despacho se graba igual que antes: mismas
   filas de `dispatch_materials`, mismo stock (comparar contra un despacho sin super de la misma fórmula).
5. Pantalla de carga: la carga de ese pedido muestra «SUPER».
6. Historial: el despacho dice «Falta cargar el super»; el filtro «Falta cargar» lo muestra solo a él (y a otros en la
   misma situación). El diálogo viene con 6,4; se guarda 5 → «Super 5 L (sug. 6,4)», stock de
   «Superfluidificante (obra)» −5, Actividad con motivo.
7. «No se le agregó» en otro camión del mismo pedido → «Sin super», ya no sale en «Falta cargar»; si tenía litros, el
   stock vuelve.
8. 30 L en 8 m³ (3,75 L/m³) frena; 10 L con sugerido 6,4 avisa en ámbar y deja guardar.
9. Excel con «Va con super», «Super sugerido (L)», «Super cargado (L)».
10. Un despacho de Hudson con super se puede cargar sin error.
11. Sin la migración aplicada: Programación, Despacho, Entrega, carga e historial andan como hoy (sin casilla ni
    etiquetas).
12. Despachos viejos: ninguno aparece «Falta cargar»; los 25 con litros siguen igual.

## 6. Pruebas

`super.test.mjs`:
1. `sugeridoL`: 0,80 × 8 = 6,4; dosis nula → nulo; redondeo a 0,1 L.
2. `estadoSuper`: con litros → `cargado`; con super sin litros → `falta`; `sin_super` → `sin_super`; pedido sin super y
   sin litros → `no_va`; pedido sin super con litros → `cargado`.
3. `validarLitros`: > 3 L/m³ frena; ±50 % avisa; sin sugerido no avisa; 0 no frena.
4. `cargarDosisSuper`: error de columna inexistente → `{}`; otros errores → `{}` y no rompe.
5. Excel: las tres columnas y sus valores para los cuatro estados.

Base (el obrero, en `BEGIN … ROLLBACK`, dos corridas): la migración corre dos veces; el `UPDATE` da los mismos valores
que una consulta de control por fórmula; `con_super` y `sin_super` en false en todas las filas; Hudson queda con el
material.

Además: `test:seguridad`, `test:despacho` y los de Zomatik pasan; `tsc` sin errores nuevos en lo tocado; `next build
--webpack` (borrar `.next`).

## 7. Decisiones abiertas para Bautista

| # | Pregunta | Recomendación | Por qué |
|---|---|---|---|
| **D1** | Material donde se descuenta el super: ¿seguimos con «Superfluidificante (obra)» en L o lo pasamos a «Sikament 33S»? | **Por ahora el de obra en L** (lo que ya usa el historial). Unificar en 33S después, con recuento | No toca ninguna función del motor y lo que se carga en obra es en litros |
| **D2** | ¿Hace falta marcar por camión al despachar? | **No.** Hereda del pedido; el que no llevó se marca «No se le agregó» en el historial | Menos clics en planta; el dato real se carga igual en el historial |
| **D3** | NP de Zomatik con super (10099015) | Siguiente paso: que el sistema **agregue el renglón de super a la NP** cuando el pedido va con super (como la fibra) y que el remito de servicios lo proponga también en descarga directa (hoy solo con bomba) | Así lo cobrado sale del pedido y no hay que leer la NP para saberlo |
| **D4** | ¿«SUPER» en el remito interno? | **No por ahora** | Cambia el PDF que firma el cliente; con la Entrega y la pantalla de carga alcanza |
| **D5** | Topes | Frena > **3 L/m³**, avisa > **50 %** del sugerido (**supuestos**; lo cargado hasta hoy va de 0,13 a 1,25 L/m³) | Evita un «50» por «5,0» sin molestar |
| **D6** | Dosis prellenada | **0,80 L/m³** en las fórmulas que tenían 33S (dosis de fórmula ÷ 1,18). Lo real cargado fue ~0,63 L/m³: si preferís sugerir lo real, se cambia en Fórmulas | La fórmula es la referencia técnica; el historial muestra el real |

## 8. Riesgos

- **Que no se cargue lo agregado:** «Falta cargar» y el filtro lo dejan a la vista; nada lo obliga.
- **Pedido con super en todos los camiones aunque vaya en algunos:** el historial muestra «Falta cargar» en todos hasta
  marcar «No se le agregó». Aceptado (D2).
- **Hudson sin el material:** cubierto en la migración (2.7).
- **Columna nueva en una pantalla que lee con `select` explícito:** la dosis se lee aparte (`cargarDosisSuper`) y
  `con_super` viene con `*`; ninguna consulta existente cambia sus columnas.

## 9. Decisiones de Bautista (28/12) — mandan sobre la sección 7

- **D1:** el super cargado se descuenta de «Superfluidificante (obra)» en L (el que ya usa el historial). Unificar con
  el 33S queda para más adelante, con recuento.
- **D2:** el camión hereda «va con super» del pedido; el que no llevó se marca en el historial («No se le agregó»).
- **D3:** sin precarga desde la NP por ahora; incluir el super en la NP que genera el sistema queda como paso siguiente.
- **D4:** «SUPER» no va en el remito que firma el cliente.
- **D5:** topes aprobados: **frena** arriba de 3 L/m³; **avisa** («¿Seguro?», deja guardar) si se aparta más de 50 % de
  lo sugerido.
- **D6:** la dosis sugerida de cada fórmula es **la de 33S que tenía esa fórmula** (prellenado de la migración con la
  dosis histórica ÷ 1,18, redondeada a 0,05 L). Se corrige en Fórmulas.

## 10. Notas de la implementación (28/12, obrero)

- Se publica **junto con la fase 1** desde `feat/super-programacion`. `consumo_materiales` tiene **una sola definición**,
  en `202612281200_consumo_materiales.sql` (con `DROP FUNCTION IF EXISTS` antes, por si cambia la salida): ya no lee
  `dispatches.super_real/super_sugerido` (fase 2 vieja); devuelve `super_sugerido` = Σ `formulas.super_sugerido_m3` × m³,
  `super_real` y `despachos_con_real` de los camiones con super real cargado **y** dosis sugerida (los mismos camiones),
  más `despachos_pedido_con_super` y `despachos_super_sin_cargar`. Todo lo de la 1300 se lee con `to_jsonb`.
  La 1300 **no** redefine la función.
- «Superfluidificante (obra)» (lts) ya existe en Canning y en Hudson (verificado por el coordinador): la 1300 **no** crea
  materiales; su control final lista el material por planta.
- El prellenado se calcula primero por despacho (un despacho con dos filas de 33S no cuenta dos veces sus m³), sin
  replanteo, pasa a litros según la unidad del 33S y **no toca** las fórmulas cuya dosis quede fuera de (0, 3] (las
  frenaría el CHECK). El `SELECT` previo lista fórmula, planta, despachos, kg/m³ y L/m³ (promedio, mínimo y máximo).
- El super se reconoce por nombre igual en SQL y en JS: `^\s*(sikament\s*33|superfluidificante)` y `^\s*sikament\s*33`,
  sin importar mayúsculas.
