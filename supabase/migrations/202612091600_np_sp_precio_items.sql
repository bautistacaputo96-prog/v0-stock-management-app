-- Zomatik · NP sin programar: precio a mano por renglón (bombeo y fibra) — SIN APLICAR.
-- Spec: docs/specs/2026-12-09-np-sp-precio-items.md. Va DESPUÉS de 202612091200_bombeo_pluma_sin_programar.sql (ya
-- aplicada el 09/12/2026): se aplica sola. Se puede correr dos veces (IF NOT EXISTS, CREATE OR REPLACE). Para probarla:
-- cambiar el COMMIT del final por ROLLBACK.
--
-- Qué pasa con los datos ya cargados: no se cambia ninguna fila. Las tres columnas quedan NULL (= lista) en las NP sin
--   programar que ya haya; esas NP ya salieron (o salen) a lista en esos renglones, como hasta hoy.
-- Las dos funciones se reemplazan con la misma firma y los mismos permisos (solo service_role). La tabla sigue con RLS y
--   sin GRANT a anon/authenticated: el navegador no puede leer los precios.
-- Después de aplicarla: regenerar types/database.ts (scripts/generar-tipos.mjs).
-- Deshacer:
--   ALTER TABLE public.zomatik_np_sin_programar DROP COLUMN IF EXISTS precio_bombeo_m3, DROP COLUMN IF EXISTS precio_bomba, DROP COLUMN IF EXISTS precio_fibra_kg;
--   y volver a correr las dos funciones de 202612091200_bombeo_pluma_sin_programar.sql.
SET lock_timeout = '3s';
SET statement_timeout = '60s';
BEGIN;

ALTER TABLE public.zomatik_np_sin_programar ADD COLUMN IF NOT EXISTS precio_bombeo_m3 numeric(14,2);
ALTER TABLE public.zomatik_np_sin_programar ADD COLUMN IF NOT EXISTS precio_bomba numeric(14,2);
ALTER TABLE public.zomatik_np_sin_programar ADD COLUMN IF NOT EXISTS precio_fibra_kg numeric(14,2);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_sin_programar_precio_bombeo_m3_check' AND conrelid = 'public.zomatik_np_sin_programar'::regclass) THEN
    ALTER TABLE public.zomatik_np_sin_programar ADD CONSTRAINT zomatik_np_sin_programar_precio_bombeo_m3_check
      CHECK (precio_bombeo_m3 IS NULL OR (precio_bombeo_m3 > 0 AND bomba_tipo IS NOT NULL AND tipo = 'nueva'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_sin_programar_precio_bomba_check' AND conrelid = 'public.zomatik_np_sin_programar'::regclass) THEN
    ALTER TABLE public.zomatik_np_sin_programar ADD CONSTRAINT zomatik_np_sin_programar_precio_bomba_check
      CHECK (precio_bomba IS NULL OR (precio_bomba > 0 AND bomba_tipo IS NOT NULL AND tipo = 'nueva'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_sin_programar_precio_fibra_kg_check' AND conrelid = 'public.zomatik_np_sin_programar'::regclass) THEN
    ALTER TABLE public.zomatik_np_sin_programar ADD CONSTRAINT zomatik_np_sin_programar_precio_fibra_kg_check
      CHECK (precio_fibra_kg IS NULL OR (precio_fibra_kg > 0 AND fiber_kg_per_m3 > 0 AND tipo = 'nueva'));
  END IF;
END;
$$;
COMMENT ON COLUMN public.zomatik_np_sin_programar.precio_bombeo_m3 IS 'Precio neto por m³ bombeado puesto a mano (NULL = lista). Solo servidor (spec 2026-12-09-np-sp-precio-items).';
COMMENT ON COLUMN public.zomatik_np_sin_programar.precio_bomba IS 'Precio neto por bomba (la de bomba_tipo) puesto a mano (NULL = lista).';
COMMENT ON COLUMN public.zomatik_np_sin_programar.precio_fibra_kg IS 'Precio neto por kg de fibra puesto a mano (NULL = lista).';

-- zomatik_np_crear_sin_programar(p jsonb): igual que en 202612091200 + precio_bombeo_m3, precio_bomba, precio_fibra_kg.
-- La NP (pendiente, sin pedido, n = 1) y su fila de datos en una sola transacción. Devuelve el id de la NP: el nuevo, el
-- mismo si ya existía con ese id (doble clic) o NULL si no se pudo (la marca choca con otra NP).
CREATE OR REPLACE FUNCTION public.zomatik_np_crear_sin_programar(p jsonb)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF p IS NULL OR nullif(p->>'id', '') IS NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO zomatik_np (id, scheduled_dispatch_id, n, marca, tipo, es_adicional, proyecto_codigo, plant_id, client_id, formula_id, fecha, m3,
                          estado, proximo_intento, created_by, vendedor_usuario_id)
  VALUES ((p->>'id')::uuid, NULL, 1, p->>'marca', p->>'tipo', false, nullif(p->>'proyecto_codigo', '')::int,
          (p->>'plant_id')::uuid, (p->>'client_id')::uuid, (p->>'formula_id')::uuid, (p->>'fecha')::date, (p->>'m3')::numeric,
          'pendiente', now(), p->>'created_by', nullif(p->>'vendedor_usuario_id', '')::uuid)
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    -- Doble clic: la misma NP (mismo id). Otra NP con la misma marca: NULL
    SELECT id INTO v_id FROM zomatik_np WHERE id = (p->>'id')::uuid AND marca = p->>'marca';
    RETURN v_id;
  END IF;
  INSERT INTO zomatik_np_sin_programar (np_id, plant_id, client_id, construction_site_id, formula_id, m3, remito_tipo, tipo, proyecto_codigo,
                                        precio_m3, lista_codigo, precio_lista_m3, fiber_kg_per_m3, metodo_descarga, bomba_la_pone,
                                        bomba_empresa_id, observations, fecha_tentativa, descarte_motivo, descarte_np_ids, created_by, created_by_id,
                                        bomba_tipo, bomba_unidades, bomba_m3, precio_bombeo_m3, precio_bomba, precio_fibra_kg)
  VALUES (v_id, (p->>'plant_id')::uuid, (p->>'client_id')::uuid, nullif(p->>'construction_site_id', '')::uuid, (p->>'formula_id')::uuid,
          (p->>'m3')::numeric, p->>'remito_tipo', p->>'tipo', nullif(p->>'proyecto_codigo', '')::int,
          nullif(p->>'precio_m3', '')::numeric, nullif(p->>'lista_codigo', '')::int, nullif(p->>'precio_lista_m3', '')::numeric,
          nullif(p->>'fiber_kg_per_m3', '')::numeric, nullif(p->>'metodo_descarga', ''), nullif(p->>'bomba_la_pone', ''),
          nullif(p->>'bomba_empresa_id', '')::uuid, nullif(p->>'observations', ''), nullif(p->>'fecha_tentativa', '')::date,
          nullif(p->>'descarte_motivo', ''),
          CASE WHEN jsonb_typeof(p->'descarte_np_ids') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p->'descarte_np_ids')::uuid) END,
          p->>'created_by', nullif(p->>'created_by_id', '')::uuid,
          nullif(p->>'bomba_tipo', ''), nullif(p->>'bomba_unidades', '')::numeric, nullif(p->>'bomba_m3', '')::numeric,
          nullif(p->>'precio_bombeo_m3', '')::numeric, nullif(p->>'precio_bomba', '')::numeric, nullif(p->>'precio_fibra_kg', '')::numeric);
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.zomatik_np_crear_sin_programar(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_np_crear_sin_programar(jsonb) TO service_role;

-- zomatik_np_rehacer_sin_programar(…): igual que en 202612091200 + copia precio_bombeo_m3, precio_bomba y precio_fibra_kg.
-- «Revisar → Generar otra» de una NP sin programar (D15). Con la NP vieja bloqueada: tiene que seguir en 'revisar', sin
-- pedido y con su fila de datos. La anula y crea la nueva (pendiente, p_m3 = lo que le quedaba libre) con los mismos datos
-- y el mismo precio, todo junto. Devuelve el id nuevo o NULL si no se pudo (la NP cambió). Los usos de la vieja los suelta
-- el servidor después, como con cualquier NP anulada.
CREATE OR REPLACE FUNCTION public.zomatik_np_rehacer_sin_programar(p_vieja uuid, p_nueva uuid, p_marca text, p_m3 numeric, p_fecha date, p_mensaje text, p_usuario text)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_np zomatik_np;
  v_id uuid;
BEGIN
  IF p_vieja IS NULL OR p_nueva IS NULL OR p_marca IS NULL OR p_m3 IS NULL OR p_m3 <= 0 OR p_fecha IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_np FROM zomatik_np WHERE id = p_vieja FOR UPDATE;
  IF NOT FOUND OR v_np.estado <> 'revisar' OR v_np.scheduled_dispatch_id IS NOT NULL THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM zomatik_np_sin_programar WHERE np_id = p_vieja) THEN
    RETURN NULL;
  END IF;
  UPDATE zomatik_np SET estado = 'anulada', mensaje = p_mensaje, proximo_intento = NULL, updated_at = now() WHERE id = p_vieja;
  INSERT INTO zomatik_np (id, scheduled_dispatch_id, n, marca, tipo, es_adicional, proyecto_codigo, plant_id, client_id, formula_id, fecha, m3,
                          estado, proximo_intento, created_by, vendedor_usuario_id)
  VALUES (p_nueva, NULL, 1, p_marca, v_np.tipo, false, v_np.proyecto_codigo, v_np.plant_id, v_np.client_id, v_np.formula_id, p_fecha, p_m3,
          'pendiente', now(), p_usuario, v_np.vendedor_usuario_id)
  RETURNING id INTO v_id;
  INSERT INTO zomatik_np_sin_programar (np_id, plant_id, client_id, construction_site_id, formula_id, m3, remito_tipo, tipo, proyecto_codigo,
                                        precio_m3, lista_codigo, precio_lista_m3, fiber_kg_per_m3, metodo_descarga, bomba_la_pone,
                                        bomba_empresa_id, observations, fecha_tentativa, descarte_motivo, descarte_np_ids, created_by, created_by_id,
                                        bomba_tipo, bomba_unidades, bomba_m3, precio_bombeo_m3, precio_bomba, precio_fibra_kg)
  SELECT v_id, plant_id, client_id, construction_site_id, formula_id, p_m3, remito_tipo, tipo, proyecto_codigo,
         precio_m3, lista_codigo, precio_lista_m3, fiber_kg_per_m3, metodo_descarga, bomba_la_pone,
         bomba_empresa_id, observations, fecha_tentativa, descarte_motivo, descarte_np_ids, p_usuario, created_by_id,
         bomba_tipo, bomba_unidades, LEAST(bomba_m3, p_m3), precio_bombeo_m3, precio_bomba, precio_fibra_kg
    FROM zomatik_np_sin_programar WHERE np_id = p_vieja;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.zomatik_np_rehacer_sin_programar(uuid, uuid, text, numeric, date, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_np_rehacer_sin_programar(uuid, uuid, text, numeric, date, text, text) TO service_role;

COMMIT;
RESET lock_timeout;
RESET statement_timeout;
