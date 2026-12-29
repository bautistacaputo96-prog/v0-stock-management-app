-- Consultas de control del informe de consumo (spec 2026-12-28-consumo-aditivos.md, fase 1). SOLO LECTURA.
-- Cambiar '<id planta>' y las fechas. Repo público: no dejar ids ni nombres reales en este archivo.
-- Mismas reglas que consumo_materiales: día argentino, sin pruebas ni por árido, quantity_m3 > 0, sin filas de replanteo.

-- 1. Super real y teórico, en litros (kg ÷ 1,18). Teórico = Sikament 33S de despachos anteriores al 04/11/2026.
SELECT CASE WHEN lower(btrim(m.name)) LIKE 'sikament 33%'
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
   AND lower(btrim(m.name)) ~ '^(sikament 33|superfluidificante)'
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
