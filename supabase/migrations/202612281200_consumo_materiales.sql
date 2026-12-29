-- Consumo de materiales por período, cliente, obra o fórmula (spec docs/specs/2026-12-28-consumo-aditivos.md, fase 1)
--
-- SIN APLICAR. Se aplica solo con el OK de Bautista, junto con 202612281300_super_programacion.sql (se publican juntas
-- desde feat/super-programacion; el orden entre las dos no importa: lo de la 1300 se lee con to_jsonb).
-- Esta es la ÚNICA definición de la función (la 1300 no la toca).
--
-- Qué crea: UNA función de lectura, public.consumo_materiales(...). No crea tablas ni columnas y no cambia datos.
-- Datos ya cargados: nada cambia. Vuelta atrás:
--   DROP FUNCTION IF EXISTS public.consumo_materiales(date, date, uuid[], uuid, uuid, uuid, text[], text);
-- Si una versión anterior de esta función ya estuviera creada con otras columnas de salida, CREATE OR REPLACE no la
-- puede cambiar: por eso el DROP IF EXISTS de abajo (no hay nada que dependa de ella).
--
-- Devuelve filas YA AGRUPADAS (PostgREST corta en 1.000 filas y el "por m³" necesita los m³ del grupo): una fila por
-- grupo y material (y clase del super). Los grupos sin ese material salen igual, con material NULL, para que los m³ y
-- los camiones del grupo estén siempre.
--
-- Reglas (spec 3.3 y "Decisiones de Bautista (28/12, tarde)"):
--   * Fuente: dispatch_materials × dispatches × materials = lo que DESCONTÓ el sistema (fórmula × m³), no la balanza.
--   * Despachos: sin pruebas ni por árido (is_test_dispatch), quantity_m3 > 0. Los anulados no existen
--     (anular_despacho los BORRA con sus dispatch_materials).
--   * Filas de replanteo afuera (dispatch_materials.es_replanteo, que está en producción y no en las migraciones de
--     main: se lee por to_jsonb(dm), anda con o sin la columna).
--   * Día argentino de dispatch_date; la semana va de lunes a domingo.
--   * Super = Sikament 33S + "Superfluidificante (obra)" (o materials.es_super, si algún día existe), todo junto como
--     material 'Super (33S)' en LITROS: lo que está en kg se divide por 1,18 kg/L. Por nombre, igual que lib/super.ts:
--     '^\s*(sikament\s*33|superfluidificante)' sin importar mayúsculas.
--     clase 'super_teorico': filas de Sikament 33S de despachos ANTERIORES al 04/11/2026 (el 33S estuvo en las
--       fórmulas hasta el 03/11 y se descontaba en todos los despachos, se pidiera o no).
--     clase 'super_real': lo demás (lo cargado a mano en el Historial: lo agregado en obra).
--     Real y teórico van en filas separadas: NUNCA se suman.
--   * El 90E (y todo lo que no es super) es un material más, por nombre + unidad: junta las plantas y nunca suma kg
--     con litros.
--   * referencia (solo materiales): Σ(dosis de HOY en formula_materials × m³ del despacho) ÷ m³ del grupo.
--   * Super sugerido (spec 2026-12-28-super-programacion 2.6), de los camiones con super REAL cargado cuya fórmula tiene
--     dosis (formulas.super_sugerido_m3, L/m³): super_sugerido = Σ dosis × m³, super_real = Σ litros reales de esos
--     mismos camiones, despachos_con_real = cuántos son (así "real vs sugerido" compara los mismos camiones).
--   * despachos_pedido_con_super: camiones cuyo pedido va con super (scheduled_dispatches.con_super);
--     despachos_super_sin_cargar: de esos, los que no tienen super real cargado ni están marcados "No se le agregó"
--     (dispatches.sin_super). Las tres columnas de la 1300 se leen con to_jsonb: sin ella, salen 0 / nulas.
--
-- Permisos: como el resto de la app (anon no, salvo que la migración de seguridad B no esté aplicada).
-- Índice: ya existe idx_dispatches_date (dispatch_date): no hace falta uno nuevo. Medir con EXPLAIN ANALYZE de un
-- año y dos plantas en BEGIN … ROLLBACK antes de aplicar (si pasa de 2 s, avisar).
-- Se puede correr dos veces (DROP IF EXISTS + CREATE).

DROP FUNCTION IF EXISTS public.consumo_materiales(date, date, uuid[], uuid, uuid, uuid, text[], text);

CREATE OR REPLACE FUNCTION public.consumo_materiales(
  p_desde      date,
  p_hasta      date,
  p_plantas    uuid[] DEFAULT NULL,
  p_cliente    uuid   DEFAULT NULL,
  p_obra       uuid   DEFAULT NULL,
  p_formula    uuid   DEFAULT NULL,
  p_materiales text[] DEFAULT NULL,   -- nombres; 'Super (33S)' (o 'Superfluidificante') = el super, real y teórico; NULL = todos
  p_agrupar    text   DEFAULT 'mes')  -- dia | semana | mes | despacho | cliente | obra | formula | total
RETURNS TABLE (
  grupo text, etiqueta text, periodo date, m3 numeric, despachos int, agua_extra_l numeric,
  material text, unidad text, clase text,            -- clase: 'material' | 'super_real' | 'super_teorico'
  cantidad numeric, cantidad_seca numeric, m3_con numeric, despachos_con int,
  referencia numeric, super_sugerido numeric, super_real numeric, despachos_con_real int,
  despachos_pedido_con_super int, despachos_super_sin_cargar int)
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = public, pg_temp
SET timezone TO 'America/Argentina/Buenos_Aires'
AS $$
#variable_conflict use_column
DECLARE
  -- Densidad del super (Sikament 33S, fichas Sika AR): 1,18 kg/L. La misma que DENSIDAD_SUPER_KG_L de lib/super.ts.
  c_densidad constant numeric := 1.18;
  -- Hasta el 03/11/2026 el 33S estuvo en las fórmulas: lo de antes del 04/11 es teórico. Igual que CORTE_33S_TEORICO.
  c_corte    constant date    := DATE '2026-11-04';
  c_super    constant text    := 'Super (33S)';
  -- Nombres del super y del 33S, igual que NOMBRE_ES_SUPER y NOMBRE_33S de lib/super.ts (sin importar mayúsculas)
  c_re_super constant text    := '^\s*(sikament\s*33|superfluidificante)';
  c_re_33s   constant text    := '^\s*sikament\s*33';
  v_mats     text[];
  v_con_super boolean;
BEGIN
  IF p_desde IS NULL OR p_hasta IS NULL THEN
    RAISE EXCEPTION 'Faltan las fechas del informe (desde y hasta).';
  END IF;
  IF p_hasta < p_desde THEN
    RAISE EXCEPTION 'La fecha "hasta" (%) es anterior a "desde" (%).', p_hasta, p_desde;
  END IF;
  IF p_agrupar IS NULL OR p_agrupar NOT IN ('dia', 'semana', 'mes', 'despacho', 'cliente', 'obra', 'formula', 'total') THEN
    RAISE EXCEPTION 'No se puede agrupar por "%": tiene que ser dia, semana, mes, despacho, cliente, obra, formula o total.', p_agrupar;
  END IF;

  IF p_materiales IS NOT NULL THEN
    SELECT coalesce(array_agg(lower(btrim(x))), ARRAY[]::text[]) INTO v_mats FROM unnest(p_materiales) x;
    v_con_super := v_mats && ARRAY['super', 'super (33s)', 'superfluidificante'];
  END IF;

  RETURN QUERY
  WITH
  -- 1. Despachos del rango, con los filtros
  d0 AS (
    SELECT x.id, x.formula_id, x.client_id, x.construction_site_id, x.remito,
           x.client::text AS client_txt, x.obra::text AS obra_txt,
           x.quantity_m3::numeric AS m3,
           coalesce(x.extra_water_liters, 0)::numeric AS agua_extra,
           (x.dispatch_date AT TIME ZONE 'America/Argentina/Buenos_Aires')::date AS dia,
           -- Columnas de la migración 202612281300 (por to_jsonb: sin ella, nulas / false)
           nullif(to_jsonb(f0)->>'super_sugerido_m3', '')::numeric AS dosis,
           coalesce(nullif(to_jsonb(sd)->>'con_super', '')::boolean, false) AS ped_super,
           coalesce(nullif(to_jsonb(x)->>'sin_super', '')::boolean, false) AS sin_super
      FROM dispatches x
      LEFT JOIN formulas f0             ON f0.id = x.formula_id
      LEFT JOIN scheduled_dispatches sd ON sd.id = x.scheduled_dispatch_id
     WHERE x.dispatch_date >= (p_desde::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
       AND x.dispatch_date <  ((p_hasta + 1)::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
       AND coalesce(x.is_test_dispatch, false) = false
       AND x.quantity_m3 > 0
       AND (p_plantas IS NULL OR x.plant_id = ANY (p_plantas))
       AND (p_cliente IS NULL OR x.client_id = p_cliente)
       AND (p_obra IS NULL OR x.construction_site_id = p_obra)
       AND (p_formula IS NULL OR x.formula_id = p_formula)
  ),
  -- 1b. Super REAL de cada camión, en litros (sin replanteo; el 33S de antes del 04/11 es teórico y no cuenta)
  d AS (
    SELECT d0.*,
           coalesce((
             SELECT sum(CASE WHEN lower(btrim(m2.unit::text)) LIKE 'l%' THEN dm2.quantity ELSE dm2.quantity / c_densidad END)
               FROM dispatch_materials dm2
               JOIN materials m2 ON m2.id = dm2.material_id
              WHERE dm2.dispatch_id = d0.id
                AND coalesce(nullif(to_jsonb(dm2)->>'es_replanteo', '')::boolean, false) = false
                AND (coalesce(nullif(to_jsonb(m2)->>'es_super', '')::boolean, false) OR m2.name::text ~* c_re_super)
                AND NOT (d0.dia < c_corte AND m2.name::text ~* c_re_33s)
           ), 0)::numeric AS litros_real
      FROM d0
  ),
  -- 2. Clave del grupo (y fecha de inicio del período, si es por tiempo)
  g AS (
    SELECT d.*,
           CASE p_agrupar
             WHEN 'dia'      THEN to_char(d.dia, 'YYYY-MM-DD')
             WHEN 'semana'   THEN to_char(date_trunc('week', d.dia)::date, 'YYYY-MM-DD')
             WHEN 'mes'      THEN to_char(d.dia, 'YYYY-MM')
             WHEN 'despacho' THEN d.id::text
             WHEN 'cliente'  THEN coalesce(d.client_id::text, 'sin:' || lower(btrim(coalesce(d.client_txt, ''))))
             WHEN 'obra'     THEN coalesce(d.construction_site_id::text,
                                           'sin:' || lower(btrim(coalesce(d.client_txt, ''))) || '|' || lower(btrim(coalesce(d.obra_txt, ''))))
             WHEN 'formula'  THEN d.formula_id::text
             ELSE 'total'
           END AS gk,
           CASE p_agrupar
             WHEN 'dia'      THEN d.dia
             WHEN 'semana'   THEN date_trunc('week', d.dia)::date
             WHEN 'mes'      THEN date_trunc('month', d.dia)::date
             WHEN 'despacho' THEN d.dia
             ELSE NULL::date
           END AS gp
      FROM d
  ),
  -- 3. Totales por grupo
  t AS (
    SELECT g.gk,
           min(g.gp) AS gp,
           (CASE p_agrupar
              WHEN 'cliente'  THEN coalesce(max(c.name)::text, max(nullif(btrim(g.client_txt), '')), 'Sin cliente')
              WHEN 'obra'     THEN coalesce(max(s.name)::text, max(nullif(btrim(g.obra_txt), '')), 'Sin obra')
              WHEN 'formula'  THEN coalesce(max(f.code)::text || coalesce(' · ' || max(pl.name)::text, ''), 'Sin fórmula')
              WHEN 'despacho' THEN coalesce(max(g.remito)::text, 's/n')
              WHEN 'total'    THEN 'Total'
              ELSE min(g.gk)
            END)::text AS etiq,
           sum(g.m3) AS m3,
           count(*)::int AS n,
           sum(g.agua_extra) AS agua_extra,
           -- Sugerido contra real: los mismos camiones (con super real cargado y fórmula con dosis)
           sum(g.dosis * g.m3) FILTER (WHERE g.litros_real > 0 AND g.dosis > 0) AS sug,
           sum(g.litros_real) FILTER (WHERE g.litros_real > 0 AND g.dosis > 0) AS sreal,
           (count(*) FILTER (WHERE g.litros_real > 0 AND g.dosis > 0))::int AS n_real,
           (count(*) FILTER (WHERE g.ped_super))::int AS n_ped_super,
           (count(*) FILTER (WHERE g.ped_super AND g.litros_real <= 0 AND NOT g.sin_super))::int AS n_sin_cargar
      FROM g
      LEFT JOIN clients c            ON c.id = g.client_id
      LEFT JOIN construction_sites s ON s.id = g.construction_site_id
      LEFT JOIN formulas f           ON f.id = g.formula_id
      LEFT JOIN plants pl            ON pl.id = f.plant_id
     GROUP BY g.gk
  ),
  -- 4a. Filas de materiales de esos despachos (sin replanteo), con la marca de super
  fil AS (
    SELECT g.gk, g.id AS did, g.m3, g.dia,
           btrim(m.name::text) AS nom, btrim(m.unit::text) AS uni,
           dm.quantity::numeric AS q, coalesce(dm.dry_quantity, dm.quantity)::numeric AS qs,
           (coalesce(nullif(to_jsonb(m)->>'es_super', '')::boolean, false) OR m.name::text ~* c_re_super) AS es_super
      FROM g
      JOIN dispatch_materials dm ON dm.dispatch_id = g.id
      JOIN materials m           ON m.id = dm.material_id
     WHERE coalesce(nullif(to_jsonb(dm)->>'es_replanteo', '')::boolean, false) = false
  ),
  -- 4b. Clave del material (nombre + unidad; el super, uno solo en litros) y clase
  cls AS (
    SELECT fil.gk, fil.did, fil.m3,
           CASE WHEN fil.es_super THEN 'super' ELSE lower(fil.nom) END AS mkey,
           CASE WHEN fil.es_super THEN 'l' ELSE lower(fil.uni) END AS ukey,
           CASE WHEN fil.es_super THEN c_super ELSE fil.nom END AS mnom,
           CASE WHEN fil.es_super THEN 'L' ELSE fil.uni END AS unom,
           CASE WHEN NOT fil.es_super THEN 'material'
                WHEN fil.dia < c_corte AND fil.nom ~* c_re_33s THEN 'super_teorico'
                ELSE 'super_real'
           END AS clase,
           -- Super: kg → litros (÷ 1,18); lo que ya está en litros, igual
           CASE WHEN fil.es_super AND lower(fil.uni) NOT LIKE 'l%' THEN fil.q / c_densidad ELSE fil.q END AS q,
           CASE WHEN fil.es_super AND lower(fil.uni) NOT LIKE 'l%' THEN fil.qs / c_densidad ELSE fil.qs END AS qs
      FROM fil
  ),
  -- 4c. Primero por despacho y material (para contar camiones y m³ con ese material) …
  pd AS (
    SELECT cls.gk, cls.did, max(cls.m3) AS m3, cls.mkey, cls.ukey, cls.clase,
           min(cls.mnom) AS mnom, min(cls.unom) AS unom, sum(cls.q) AS q, sum(cls.qs) AS qs
      FROM cls
     WHERE v_mats IS NULL
        OR (cls.mkey = 'super' AND v_con_super)
        OR (cls.mkey <> 'super' AND cls.mkey = ANY (v_mats))
     GROUP BY cls.gk, cls.did, cls.mkey, cls.ukey, cls.clase
  ),
  -- 4d. … después por grupo
  pm AS (
    SELECT pd.gk, pd.mkey, pd.ukey, pd.clase, min(pd.mnom) AS mnom, min(pd.unom) AS unom,
           sum(pd.q) AS q, sum(pd.qs) AS qs,
           coalesce(sum(pd.m3) FILTER (WHERE pd.q > 0), 0) AS m3_con,
           (count(*) FILTER (WHERE pd.q > 0))::int AS n_con
      FROM pd
     GROUP BY pd.gk, pd.mkey, pd.ukey, pd.clase
  ),
  -- 5. Referencia: dosis de HOY de la fórmula de cada despacho × sus m³ (el super no: tiene su sugerido)
  ref AS (
    SELECT g.gk, lower(btrim(m.name::text)) AS mkey, lower(btrim(m.unit::text)) AS ukey,
           sum(fm.quantity * g.m3) AS dosis_por_m3
      FROM g
      JOIN formula_materials fm ON fm.formula_id = g.formula_id
      JOIN materials m          ON m.id = fm.material_id
     WHERE NOT (coalesce(nullif(to_jsonb(m)->>'es_super', '')::boolean, false) OR m.name::text ~* c_re_super)
     GROUP BY 1, 2, 3
  )
  -- 6. Totales LEFT JOIN materiales LEFT JOIN referencia
  SELECT t.gk::text, t.etiq::text, t.gp::date, t.m3::numeric, t.n::int, t.agua_extra::numeric,
         pm.mnom::text, pm.unom::text, pm.clase::text,
         round(pm.q, 3)::numeric, round(pm.qs, 3)::numeric, pm.m3_con::numeric, pm.n_con::int,
         (CASE WHEN pm.clase = 'material' AND t.m3 > 0 AND ref.dosis_por_m3 IS NOT NULL
               THEN round(ref.dosis_por_m3 / t.m3, 4) END)::numeric,
         round(t.sug, 3)::numeric, round(t.sreal, 3)::numeric, t.n_real::int,
         t.n_ped_super::int, t.n_sin_cargar::int
    FROM t
    LEFT JOIN pm  ON pm.gk = t.gk
    LEFT JOIN ref ON ref.gk = pm.gk AND ref.mkey = pm.mkey AND ref.ukey = pm.ukey AND pm.clase = 'material'
   ORDER BY t.gp NULLS LAST, t.gk, pm.mnom NULLS FIRST, pm.unom, pm.clase;
END;
$$;

COMMENT ON FUNCTION public.consumo_materiales(date, date, uuid[], uuid, uuid, uuid, text[], text) IS
  'Consumo de materiales agrupado (specs 2026-12-28-consumo-aditivos y 2026-12-28-super-programacion). Solo lectura. Super = 33S + de obra, en L (kg ÷ 1,18); 33S antes del 04/11/2026 = teórico. Sugerido = formulas.super_sugerido_m3 × m³; camiones con pedido con super y sin cargar.';

REVOKE ALL ON FUNCTION public.consumo_materiales(date, date, uuid[], uuid, uuid, uuid, text[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consumo_materiales(date, date, uuid[], uuid, uuid, uuid, text[], text) TO authenticated, service_role;

-- Sin la migración de seguridad B (sin rebucret_sesion_ok), el navegador todavía entra como anon
DO $$
BEGIN
  IF to_regprocedure('public.rebucret_sesion_ok()') IS NULL THEN
    GRANT EXECUTE ON FUNCTION public.consumo_materiales(date, date, uuid[], uuid, uuid, uuid, text[], text) TO anon;
  END IF;
END
$$;

-- Que la API (PostgREST) vea la función sin esperar
NOTIFY pgrst, 'reload schema';
