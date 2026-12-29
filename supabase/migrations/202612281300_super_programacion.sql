-- Super en la programación y super real en el historial (spec docs/specs/2026-12-28-super-programacion.md)
--
-- SIN APLICAR. Se aplica solo con el OK de Bautista, junto con 202612281200_consumo_materiales.sql (se publican
-- juntas). El orden entre las dos no importa: consumo_materiales lee estas columnas con to_jsonb.
-- Se puede correr dos veces: todo es IF NOT EXISTS / solo las nulas.
--
-- Qué hace:
--   1. formulas.super_sugerido_m3 (L por m³; nula = sin dosis). Solo sugerencia: NADIE la lee para descontar stock
--      (_consumo_formula, registrar_despacho, editar_despacho y Z1 no cambian). No va en formula_materials.
--   2. scheduled_dispatches.con_super (false): el pedido va con super (se agrega en obra).
--   3. dispatches.sin_super (false): pedido con super, pero a este camión no se le agregó (lo marca el Historial).
--   4. Prellenado (D6): cada fórmula que tuvo Sikament 33S hasta el 03/11/2026 queda con esa dosis, en L/m³
--      (kg ÷ 1,18), redondeada a 0,05. Antes del UPDATE hay un SELECT que lista fórmula y valor, para revisarlo.
--   No crea materiales: «Superfluidificante (obra)» (lts) ya existe en Canning y en Hudson (verificado 28/12), que es
--   lo que busca ajustar_material_despacho (tipo 'aditivo_obra' AND name ILIKE '%superfluidificante%' en la planta del
--   despacho). El control del final lo lista por planta.
--
-- Qué pasa con los datos ya cargados:
--   * Pedidos: todos quedan con_super = false. No se infiere nada de las NP ni de los remitos con super cargado.
--   * Despachos: todos sin_super = false. Como ningún pedido viejo va con super, ninguno aparece «Falta cargar».
--     Los remitos que ya tienen litros de "Superfluidificante (obra)" siguen igual.
--   * Fórmulas: las que tuvieron 33S hasta el 03/11 quedan con su dosis histórica en L/m³; las demás, nulas.
--   * Stock, consumos, formula_materials, Zomatik: no cambian. No se recalcula nada.
--
-- Vuelta atrás:
--   ALTER TABLE public.formulas DROP COLUMN IF EXISTS super_sugerido_m3;
--   ALTER TABLE public.scheduled_dispatches DROP COLUMN IF EXISTS con_super;
--   ALTER TABLE public.dispatches DROP COLUMN IF EXISTS sin_super;
--   (consumo_materiales sigue andando sin ellas: las lee con to_jsonb.)

-- Todo en una transacción: en psql (autocommit) se aplica todo o nada. Para PROBARLA en BEGIN … ROLLBACK (una o dos
-- veces seguidas), correr lo que está entre este BEGIN y el COMMIT del final: si no, el COMMIT confirma la prueba.
-- La tabla temporal se borra antes de crearse, así la segunda corrida en la misma sesión no choca.
BEGIN;

-- ---------------------------------------------------------------------------
-- 1–3. Columnas
-- ---------------------------------------------------------------------------
ALTER TABLE public.formulas ADD COLUMN IF NOT EXISTS super_sugerido_m3 numeric
  CHECK (super_sugerido_m3 IS NULL OR (super_sugerido_m3 >= 0 AND super_sugerido_m3 <= 3));
COMMENT ON COLUMN public.formulas.super_sugerido_m3 IS
  'Super (33S) sugerido en L/m³ para pedidos con super. Solo sugerencia: no se descuenta.';

ALTER TABLE public.scheduled_dispatches ADD COLUMN IF NOT EXISTS con_super boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.scheduled_dispatches.con_super IS 'El pedido va con super (se agrega en obra).';

ALTER TABLE public.dispatches ADD COLUMN IF NOT EXISTS sin_super boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.dispatches.sin_super IS 'Pedido con super, pero a este camión no se le agregó (lo marca el historial).';

-- ---------------------------------------------------------------------------
-- 4. Prellenado de la dosis sugerida (D6)
-- ---------------------------------------------------------------------------
-- Litros de 33S por m³ de cada fórmula, en los despachos que lo llevaron hasta el 03/11/2026 (día argentino), sin
-- pruebas ni por árido y sin filas de replanteo (dispatch_materials.es_replanteo se lee con to_jsonb: anda con o sin la
-- columna). Primero por despacho (un despacho con dos filas de 33S no cuenta dos veces sus m³), después por fórmula.
-- El 33S en kg se pasa a litros (÷ 1,18); si estuviera en litros, queda igual. El nombre se reconoce como en
-- consumo_materiales y lib/super.ts: '^\s*sikament\s*33' sin importar mayúsculas.
DROP TABLE IF EXISTS _super_prellenado;
CREATE TEMP TABLE _super_prellenado ON COMMIT DROP AS
WITH por_despacho AS (
  SELECT d.id, d.formula_id, d.quantity_m3::numeric AS m3,
         sum(CASE WHEN lower(btrim(m.unit::text)) LIKE 'l%' THEN dm.quantity ELSE dm.quantity / 1.18 END) AS litros,
         sum(dm.quantity) FILTER (WHERE lower(btrim(m.unit::text)) NOT LIKE 'l%') AS kg
    FROM public.dispatches d
    JOIN public.dispatch_materials dm ON dm.dispatch_id = d.id
    JOIN public.materials m           ON m.id = dm.material_id
   WHERE m.name::text ~* '^\s*sikament\s*33'
     AND coalesce(nullif(to_jsonb(dm)->>'es_replanteo', '')::boolean, false) = false
     AND coalesce(d.is_test_dispatch, false) = false
     AND d.quantity_m3 > 0
     AND d.formula_id IS NOT NULL
     AND d.dispatch_date < ('2026-11-04'::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
   GROUP BY d.id, d.formula_id, d.quantity_m3
),
por_formula AS (
  SELECT formula_id,
         count(*)::int AS despachos,
         sum(m3) AS m3,
         sum(kg) / nullif(sum(m3), 0) AS kg_m3,
         sum(litros) / nullif(sum(m3), 0) AS l_m3,
         min(litros / m3) AS l_m3_min,
         max(litros / m3) AS l_m3_max
    FROM por_despacho
   GROUP BY formula_id
)
SELECT pf.*, round(pf.l_m3 / 0.05) * 0.05 AS dosis
  FROM por_formula pf;

-- La lista para que la revise Bautista ANTES de aplicar está en docs/specs/2026-12-28-consumo-aditivos-control.sql
-- (sección 0: corre sola, sin las columnas nuevas). Esta es la misma, ya con la columna.
-- Para revisar al aplicar (copiar esta salida al PR o a la consola): fórmula, planta, despachos con 33S, kg/m³ y L/m³
-- históricos (promedio, mínimo y máximo) y la dosis que queda. "queda" = lo que hace el UPDATE de abajo.
SELECT f.code AS formula, p.name AS planta, x.despachos, round(x.m3, 1) AS m3,
       round(x.kg_m3, 3) AS kg_m3_33s, round(x.l_m3, 3) AS l_m3, round(x.l_m3_min, 3) AS l_m3_min, round(x.l_m3_max, 3) AS l_m3_max,
       x.dosis AS dosis_l_m3,
       CASE WHEN f.super_sugerido_m3 IS NOT NULL THEN 'ya tenía ' || f.super_sugerido_m3 || ': no se toca'
            WHEN x.dosis IS NULL OR x.dosis <= 0 OR x.dosis > 3 THEN 'fuera de 0–3 L/m³: no se toca'
            ELSE 'queda' END AS que_pasa
  FROM _super_prellenado x
  JOIN public.formulas f ON f.id = x.formula_id
  LEFT JOIN public.plants p ON p.id = f.plant_id
 ORDER BY p.name, f.code;

-- Solo las nulas: correrla dos veces no cambia nada. Fuera de (0, 3] no se toca (lo frenaría el CHECK).
UPDATE public.formulas f
   SET super_sugerido_m3 = x.dosis
  FROM _super_prellenado x
 WHERE f.id = x.formula_id
   AND f.super_sugerido_m3 IS NULL
   AND x.dosis > 0 AND x.dosis <= 3;

-- ---------------------------------------------------------------------------
-- Control (solo informa)
-- ---------------------------------------------------------------------------
DO $$
DECLARE r record;
BEGIN
  SELECT count(*) FILTER (WHERE super_sugerido_m3 IS NOT NULL) AS con_dosis, count(*) AS total INTO r FROM public.formulas;
  RAISE NOTICE 'Fórmulas con super sugerido: % de %', r.con_dosis, r.total;
  SELECT count(*) FILTER (WHERE con_super) AS con, count(*) AS total INTO r FROM public.scheduled_dispatches;
  RAISE NOTICE 'Pedidos con super: % de % (tiene que dar 0 al aplicar)', r.con, r.total;
  SELECT count(*) FILTER (WHERE sin_super) AS sin, count(*) AS total INTO r FROM public.dispatches;
  RAISE NOTICE 'Despachos "no se le agregó": % de % (tiene que dar 0 al aplicar)', r.sin, r.total;
  FOR r IN
    SELECT p.name AS planta, string_agg(m.name || ' (' || m.unit || ')', ' · ') AS mats
      FROM public.plants p
      LEFT JOIN public.materials m ON m.plant_id = p.id AND m.tipo = 'aditivo_obra' AND m.name ILIKE '%superfluidificante%'
     GROUP BY p.name ORDER BY p.name
  LOOP
    RAISE NOTICE 'Super de obra en %: % (sin él, cargar super de esa planta da error)', r.planta, coalesce(r.mats, 'NO TIENE');
  END LOOP;
END $$;

-- Que la API (PostgREST) vea las columnas sin esperar (el aviso sale al confirmar)
NOTIFY pgrst, 'reload schema';

COMMIT;
