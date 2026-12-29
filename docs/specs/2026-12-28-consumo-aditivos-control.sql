-- Consultas de control del informe de consumo (spec 2026-12-28-consumo-aditivos.md, fase 1). SOLO LECTURA.
-- Cambiar '<id planta>' y las fechas. Repo público: no dejar ids ni nombres reales en este archivo.
-- Mismas reglas que consumo_materiales: día argentino, sin pruebas ni por árido, quantity_m3 > 0, sin filas de replanteo.

-- ===========================================================================================================
-- 0. SUPER SUGERIDO QUE VA A QUEDAR EN CADA FÓRMULA (migración 202612281300, D6) — PARA REVISAR ANTES DE APLICAR
--    Corre sola, sin las columnas nuevas. Una fila por fórmula que llevó Sikament 33S hasta el 03/11/2026:
--    despachos con 33S, m³, kg/m³ de 33S, L/m³ (kg ÷ 1,18) promedio, mínimo y máximo, y el valor que queda
--    (L/m³ promedio redondeado a 0,05). "no se toca" = fuera de 0–3 L/m³ (queda sin dosis). Mismas reglas que la
--    migración: día argentino, sin pruebas ni por árido, sin replanteo, un despacho cuenta sus m³ una sola vez.
-- ===========================================================================================================
WITH por_despacho AS (
  SELECT d.id, d.formula_id, d.quantity_m3::numeric AS m3,
         sum(CASE WHEN lower(btrim(m.unit::text)) LIKE 'l%' THEN dm.quantity ELSE dm.quantity / 1.18 END) AS litros,
         sum(dm.quantity) FILTER (WHERE lower(btrim(m.unit::text)) NOT LIKE 'l%') AS kg
    FROM dispatches d
    JOIN dispatch_materials dm ON dm.dispatch_id = d.id
    JOIN materials m           ON m.id = dm.material_id
   WHERE m.name::text ~* '^\s*sikament\s*33'
     AND coalesce(nullif(to_jsonb(dm)->>'es_replanteo', '')::boolean, false) = false
     AND coalesce(d.is_test_dispatch, false) = false
     AND d.quantity_m3 > 0
     AND d.formula_id IS NOT NULL
     AND d.dispatch_date < ('2026-11-04'::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
   GROUP BY d.id, d.formula_id, d.quantity_m3
),
por_formula AS (
  SELECT formula_id, count(*)::int AS despachos, sum(m3) AS m3,
         sum(kg) / nullif(sum(m3), 0) AS kg_m3,
         sum(litros) / nullif(sum(m3), 0) AS l_m3,
         min(litros / m3) AS l_m3_min,
         max(litros / m3) AS l_m3_max
    FROM por_despacho
   GROUP BY formula_id
)
SELECT f.code AS formula, p.name AS planta, x.despachos, round(x.m3, 1) AS m3,
       round(x.kg_m3, 3) AS kg_m3_33s, round(x.l_m3, 3) AS l_m3_prom, round(x.l_m3_min, 3) AS l_m3_min, round(x.l_m3_max, 3) AS l_m3_max,
       CASE WHEN round(x.l_m3 / 0.05) * 0.05 > 0 AND round(x.l_m3 / 0.05) * 0.05 <= 3
            THEN round(x.l_m3 / 0.05) * 0.05 END AS queda_l_m3,
       CASE WHEN round(x.l_m3 / 0.05) * 0.05 > 0 AND round(x.l_m3 / 0.05) * 0.05 <= 3 THEN 'queda' ELSE 'no se toca' END AS que_pasa
  FROM por_formula x
  JOIN formulas f ON f.id = x.formula_id
  LEFT JOIN plants p ON p.id = f.plant_id
 ORDER BY p.name, f.code;

-- 1. Super real y teórico, en litros (kg ÷ 1,18). Teórico = Sikament 33S de despachos anteriores al 04/11/2026.
SELECT CASE WHEN m.name ~* '^\s*sikament\s*33'
             AND (d.dispatch_date AT TIME ZONE 'America/Argentina/Buenos_Aires')::date < DATE '2026-11-04'
            THEN 'super_teorico' ELSE 'super_real' END AS clase,
       round(sum(CASE WHEN m.unit ILIKE 'l%' THEN dm.quantity ELSE dm.quantity / 1.18 END), 1) AS litros,
       count(DISTINCT d.id) AS camiones
  FROM dispatches d
  JOIN dispatch_materials dm ON dm.dispatch_id = d.id
  JOIN materials m ON m.id = dm.material_id
 WHERE d.plant_id = '<id planta>'
   AND coalesce(d.is_test_dispatch, false) = false AND d.quantity_m3 > 0
   AND coalesce(nullif(to_jsonb(dm)->>'es_replanteo', '')::boolean, false) = false
   AND d.dispatch_date >= ('2026-06-01'::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
   AND d.dispatch_date <  ('2026-12-29'::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
   AND m.name ~* '^\s*(sikament\s*33|superfluidificante)'
 GROUP BY 1;

-- 2. 90E (material propio, en kg; nunca dentro del super)
SELECT round(sum(dm.quantity), 1) AS kg, count(DISTINCT d.id) AS camiones
  FROM dispatches d
  JOIN dispatch_materials dm ON dm.dispatch_id = d.id
  JOIN materials m ON m.id = dm.material_id
 WHERE d.plant_id = '<id planta>'
   AND coalesce(d.is_test_dispatch, false) = false AND d.quantity_m3 > 0
   AND coalesce(nullif(to_jsonb(dm)->>'es_replanteo', '')::boolean, false) = false
   AND d.dispatch_date >= ('2026-06-01'::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
   AND d.dispatch_date <  ('2026-12-29'::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
   AND lower(btrim(m.name)) LIKE 'sikament 90%';

-- 3. m³ y camiones (lo que tiene que dar la columna m³ del total)
SELECT round(sum(quantity_m3), 1) AS m3, count(*) AS camiones
  FROM dispatches d
 WHERE d.plant_id = '<id planta>'
   AND coalesce(d.is_test_dispatch, false) = false AND d.quantity_m3 > 0
   AND d.dispatch_date >= ('2026-06-01'::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
   AND d.dispatch_date <  ('2026-12-29'::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires');

-- 4. Lo mismo con la función (con la migración aplicada, o dentro de BEGIN … ROLLBACK después de correrla):
--    'total' tiene que dar 1, 2 y 3; la suma de los meses ('mes') tiene que dar lo mismo que 'total'.
SELECT material, unidad, clase, cantidad, m3_con, despachos_con, m3, despachos
  FROM public.consumo_materiales('2026-06-01', '2026-12-28', ARRAY['<id planta>']::uuid[], NULL, NULL, NULL,
                                 ARRAY['Super (33S)', 'Sikament 90E'], 'total');

SELECT clase, sum(cantidad) AS cantidad, sum(despachos_con) AS camiones
  FROM public.consumo_materiales('2026-06-01', '2026-12-28', ARRAY['<id planta>']::uuid[], NULL, NULL, NULL,
                                 ARRAY['Super (33S)'], 'mes')
 GROUP BY clase;

-- 5. Tiempo (antes de aplicar, dentro de BEGIN … ROLLBACK): si pasa de 2 s, avisar (ya existe idx_dispatches_date).
-- EXPLAIN ANALYZE SELECT * FROM public.consumo_materiales('2026-01-01', '2026-12-28', NULL, NULL, NULL, NULL, NULL, 'mes');
