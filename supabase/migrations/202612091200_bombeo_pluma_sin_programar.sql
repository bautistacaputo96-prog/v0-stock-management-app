-- Zomatik · bomba pluma en la NP y bombeo en la NP sin programar — SIN APLICAR.
-- Spec: docs/specs/2026-12-09-np-sp-bombeo.md. Va DESPUÉS de 202612021200_bombeo_np.sql y 202612081500_np_sin_programar.sql.
-- Se puede correr dos veces (IF NOT EXISTS, CREATE OR REPLACE). Para probarla: cambiar el COMMIT del final por ROLLBACK.
--
-- Qué pasa con los datos ya cargados (se agrega; no se borra ni se cambia ningún dato):
--   zomatik_np_config: bomba_pluma_articulo = 10099001 en Canning y Hudson. bombeo_activo NO se toca.
--   zomatik_np: bomba_pluma_unidades NULL en todas (ninguna NP tiene pluma del sistema).
--   zomatik_np_sin_programar: bomba_tipo, bomba_unidades y bomba_m3 NULL en las filas que ya haya. Esas NP ya salieron
--     sin bombeo; al programarlas, si tenían «Rebucret la contrata», el pedido pide elegir el tipo.
--   scheduled_dispatches: sin cambios (bomba_tipo ya acepta 'pluma').
--   Funciones zomatik_np_crear_sin_programar y zomatik_np_rehacer_sin_programar: se reemplazan (misma firma) para
--     guardar y copiar las tres columnas nuevas.
-- Sin tablas nuevas ni RPC nuevas; mismos permisos (solo service_role).
-- Después de aplicarla: regenerar types/database.ts (scripts/generar-tipos.mjs).
-- Deshacer:
--   ALTER TABLE public.zomatik_np_config DROP COLUMN IF EXISTS bomba_pluma_articulo;
--   ALTER TABLE public.zomatik_np DROP COLUMN IF EXISTS bomba_pluma_unidades;
--   ALTER TABLE public.zomatik_np_sin_programar DROP COLUMN IF EXISTS bomba_tipo, DROP COLUMN IF EXISTS bomba_unidades, DROP COLUMN IF EXISTS bomba_m3;
--   y volver a correr las dos funciones de 202612081500_np_sin_programar.sql.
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

-- zomatik_np_crear_sin_programar(p jsonb): igual que en 202612081500 + bomba_tipo, bomba_unidades y bomba_m3.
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
                                        bomba_tipo, bomba_unidades, bomba_m3)
  VALUES (v_id, (p->>'plant_id')::uuid, (p->>'client_id')::uuid, nullif(p->>'construction_site_id', '')::uuid, (p->>'formula_id')::uuid,
          (p->>'m3')::numeric, p->>'remito_tipo', p->>'tipo', nullif(p->>'proyecto_codigo', '')::int,
          nullif(p->>'precio_m3', '')::numeric, nullif(p->>'lista_codigo', '')::int, nullif(p->>'precio_lista_m3', '')::numeric,
          nullif(p->>'fiber_kg_per_m3', '')::numeric, nullif(p->>'metodo_descarga', ''), nullif(p->>'bomba_la_pone', ''),
          nullif(p->>'bomba_empresa_id', '')::uuid, nullif(p->>'observations', ''), nullif(p->>'fecha_tentativa', '')::date,
          nullif(p->>'descarte_motivo', ''),
          CASE WHEN jsonb_typeof(p->'descarte_np_ids') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p->'descarte_np_ids')::uuid) END,
          p->>'created_by', nullif(p->>'created_by_id', '')::uuid,
          nullif(p->>'bomba_tipo', ''), nullif(p->>'bomba_unidades', '')::numeric, nullif(p->>'bomba_m3', '')::numeric);
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.zomatik_np_crear_sin_programar(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_np_crear_sin_programar(jsonb) TO service_role;

-- zomatik_np_rehacer_sin_programar(…): igual que en 202612081500 + copia bomba_tipo y bomba_unidades, y
-- bomba_m3 = LEAST(bomba_m3, p_m3) (la NP nueva es por lo que le quedaba libre).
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
                                        bomba_tipo, bomba_unidades, bomba_m3)
  SELECT v_id, plant_id, client_id, construction_site_id, formula_id, p_m3, remito_tipo, tipo, proyecto_codigo,
         precio_m3, lista_codigo, precio_lista_m3, fiber_kg_per_m3, metodo_descarga, bomba_la_pone,
         bomba_empresa_id, observations, fecha_tentativa, descarte_motivo, descarte_np_ids, p_usuario, created_by_id,
         bomba_tipo, bomba_unidades, LEAST(bomba_m3, p_m3)
    FROM zomatik_np_sin_programar WHERE np_id = p_vieja;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.zomatik_np_rehacer_sin_programar(uuid, uuid, text, numeric, date, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_np_rehacer_sin_programar(uuid, uuid, text, numeric, date, text, text) TO service_role;

COMMIT;
RESET lock_timeout;
RESET statement_timeout;
