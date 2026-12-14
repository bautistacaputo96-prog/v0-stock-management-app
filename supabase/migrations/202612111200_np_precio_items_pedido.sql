-- Zomatik · Pedido: precio a mano por renglón (bombeo y fibra) — SIN APLICAR.
-- Spec: docs/specs/2026-12-11-pedido-precio-items.md. Va DESPUÉS de 202611161600_zomatik_precio_np.sql (ya aplicada).
--   No depende de 202612091600. Se puede correr dos veces (IF NOT EXISTS, CREATE OR REPLACE). Para probarla: cambiar el
--   COMMIT del final por ROLLBACK.
-- Datos ya cargados: no se cambia ninguna fila. Las cuatro columnas quedan NULL (= lista) en todos los pedidos: las NP
--   ya generadas no se tocan y las que salgan sin precio a mano salen como hoy.
-- Tabla solo servidor (sin GRANT a anon/authenticated): el navegador no puede leer los precios.
-- ADD COLUMN sin default: solo metadatos; el candado sobre zomatik_np_precio (tabla chica, solo servidor) es corto.
-- Después de aplicarla: regenerar types/database.ts (scripts/generar-tipos.mjs).
-- Deshacer:
--   DROP FUNCTION IF EXISTS public.zomatik_np_precio_items_guardar(uuid, jsonb, text);
--   ALTER TABLE public.zomatik_np_precio
--     DROP CONSTRAINT IF EXISTS zomatik_np_precio_precio_bombeo_m3_check, DROP CONSTRAINT IF EXISTS zomatik_np_precio_precio_bomba_check,
--     DROP CONSTRAINT IF EXISTS zomatik_np_precio_precio_fibra_kg_check, DROP CONSTRAINT IF EXISTS zomatik_np_precio_bomba_tipo_check,
--     DROP CONSTRAINT IF EXISTS zomatik_np_precio_bomba_con_tipo_check,
--     DROP COLUMN IF EXISTS precio_bombeo_m3, DROP COLUMN IF EXISTS precio_bomba, DROP COLUMN IF EXISTS precio_bomba_tipo,
--     DROP COLUMN IF EXISTS precio_fibra_kg;
SET lock_timeout = '3s';
SET statement_timeout = '60s';
BEGIN;

ALTER TABLE public.zomatik_np_precio ADD COLUMN IF NOT EXISTS precio_bombeo_m3 numeric(14,2);
ALTER TABLE public.zomatik_np_precio ADD COLUMN IF NOT EXISTS precio_bomba numeric(14,2);
ALTER TABLE public.zomatik_np_precio ADD COLUMN IF NOT EXISTS precio_bomba_tipo text;
ALTER TABLE public.zomatik_np_precio ADD COLUMN IF NOT EXISTS precio_fibra_kg numeric(14,2);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_precio_precio_bombeo_m3_check' AND conrelid = 'public.zomatik_np_precio'::regclass) THEN
    ALTER TABLE public.zomatik_np_precio ADD CONSTRAINT zomatik_np_precio_precio_bombeo_m3_check
      CHECK (precio_bombeo_m3 IS NULL OR (precio_bombeo_m3 > 0 AND precio_bombeo_m3 < 100000000));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_precio_precio_bomba_check' AND conrelid = 'public.zomatik_np_precio'::regclass) THEN
    ALTER TABLE public.zomatik_np_precio ADD CONSTRAINT zomatik_np_precio_precio_bomba_check
      CHECK (precio_bomba IS NULL OR (precio_bomba > 0 AND precio_bomba < 100000000));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_precio_precio_fibra_kg_check' AND conrelid = 'public.zomatik_np_precio'::regclass) THEN
    ALTER TABLE public.zomatik_np_precio ADD CONSTRAINT zomatik_np_precio_precio_fibra_kg_check
      CHECK (precio_fibra_kg IS NULL OR (precio_fibra_kg > 0 AND precio_fibra_kg < 100000000));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_precio_bomba_tipo_check' AND conrelid = 'public.zomatik_np_precio'::regclass) THEN
    ALTER TABLE public.zomatik_np_precio ADD CONSTRAINT zomatik_np_precio_bomba_tipo_check
      CHECK (precio_bomba_tipo IS NULL OR precio_bomba_tipo IN ('arrastre', 'pluma'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_precio_bomba_con_tipo_check' AND conrelid = 'public.zomatik_np_precio'::regclass) THEN
    ALTER TABLE public.zomatik_np_precio ADD CONSTRAINT zomatik_np_precio_bomba_con_tipo_check
      CHECK ((precio_bomba IS NULL) = (precio_bomba_tipo IS NULL));
  END IF;
END;
$$;
COMMENT ON COLUMN public.zomatik_np_precio.precio_bombeo_m3 IS 'Precio neto por m³ bombeado puesto a mano en el pedido (NULL = lista). Solo servidor (spec 2026-12-11-pedido-precio-items).';
COMMENT ON COLUMN public.zomatik_np_precio.precio_bomba IS 'Precio neto por bomba puesto a mano en el pedido, para la bomba de precio_bomba_tipo (NULL = lista).';
COMMENT ON COLUMN public.zomatik_np_precio.precio_bomba_tipo IS 'Para qué bomba es precio_bomba (arrastre o pluma): si el pedido cambia de tipo, no se aplica (sale la lista).';
COMMENT ON COLUMN public.zomatik_np_precio.precio_fibra_kg IS 'Precio neto por kg de fibra puesto a mano en el pedido (NULL = lista).';

-- Guardar los precios de los renglones del pedido. p_items: claves presentes = se cambian (null = vuelve a la lista),
-- ausentes = no se tocan; bomba con bomba_tipo. Bloquea las NP del pedido: si CUALQUIER NP nueva salió o pudo salir
-- (estado NOT IN pendiente/error/anulada, o paso IN grabar/verificar/grabar_cortado/buscar_marca), no cambia nada.
-- Nunca toca precio_m3, origen ni formula_id. Devuelve {ok, bloqueado, cambio, antes:{bombeo_m3,bomba,bomba_tipo,fibra_kg}}
-- o {ok:false, error} si un valor no es > 0 y < 100.000.000 o falta el tipo de la bomba.
CREATE OR REPLACE FUNCTION public.zomatik_np_precio_items_guardar(p_pedido uuid, p_items jsonb, p_usuario text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_fila   zomatik_np_precio;
  v_clave  text;
  v_bombeo numeric;
  v_bomba  numeric;
  v_tipo   text;
  v_fibra  numeric;
  v_antes  jsonb;
BEGIN
  IF p_pedido IS NULL OR p_items IS NULL OR jsonb_typeof(p_items) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Faltan datos');
  END IF;
  -- Cada precio presente: null (= la lista) o un número > 0 y < 100.000.000 (sin castear otra cosa)
  FOREACH v_clave IN ARRAY ARRAY['bombeo_m3', 'bomba', 'fibra_kg'] LOOP
    IF p_items ? v_clave AND jsonb_typeof(p_items->v_clave) <> 'null' THEN
      IF jsonb_typeof(p_items->v_clave) <> 'number' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'El precio tiene que ser mayor a 0');
      END IF;
      IF (p_items->>v_clave)::numeric <= 0 OR (p_items->>v_clave)::numeric >= 100000000 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'El precio tiene que ser mayor a 0');
      END IF;
    END IF;
  END LOOP;
  IF p_items ? 'bomba' AND jsonb_typeof(p_items->'bomba') = 'number' AND coalesce(p_items->>'bomba_tipo', '') NOT IN ('arrastre', 'pluma') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Falta el tipo de la bomba');
  END IF;

  -- Mismo orden que zomatik_np_precio_guardar (las NP del pedido y después su fila de precio): sin deadlock
  PERFORM 1 FROM zomatik_np WHERE scheduled_dispatch_id = p_pedido FOR UPDATE;
  SELECT * INTO v_fila FROM zomatik_np_precio WHERE scheduled_dispatch_id = p_pedido FOR UPDATE;
  v_antes := jsonb_build_object('bombeo_m3', v_fila.precio_bombeo_m3, 'bomba', v_fila.precio_bomba, 'bomba_tipo', v_fila.precio_bomba_tipo, 'fibra_kg', v_fila.precio_fibra_kg);
  IF EXISTS (
    SELECT 1 FROM zomatik_np n
    WHERE n.scheduled_dispatch_id = p_pedido AND n.tipo = 'nueva'
      AND (n.estado NOT IN ('pendiente', 'error', 'anulada') OR coalesce(n.paso, '') IN ('grabar', 'verificar', 'grabar_cortado', 'buscar_marca'))
  ) THEN
    RETURN jsonb_build_object('ok', true, 'bloqueado', true, 'cambio', false, 'antes', v_antes);
  END IF;

  -- Los nuevos: lo que viene (redondeado como la columna) o lo que había
  v_bombeo := CASE WHEN p_items ? 'bombeo_m3' THEN round((p_items->>'bombeo_m3')::numeric, 2) ELSE v_fila.precio_bombeo_m3 END;
  IF p_items ? 'bomba' THEN
    v_bomba := round((p_items->>'bomba')::numeric, 2);
    v_tipo := CASE WHEN v_bomba IS NULL THEN NULL ELSE p_items->>'bomba_tipo' END;
  ELSE
    v_bomba := v_fila.precio_bomba;
    v_tipo := v_fila.precio_bomba_tipo;
  END IF;
  v_fibra := CASE WHEN p_items ? 'fibra_kg' THEN round((p_items->>'fibra_kg')::numeric, 2) ELSE v_fila.precio_fibra_kg END;

  IF v_bombeo IS NOT DISTINCT FROM v_fila.precio_bombeo_m3 AND v_bomba IS NOT DISTINCT FROM v_fila.precio_bomba
     AND v_tipo IS NOT DISTINCT FROM v_fila.precio_bomba_tipo AND v_fibra IS NOT DISTINCT FROM v_fila.precio_fibra_kg THEN
    RETURN jsonb_build_object('ok', true, 'bloqueado', false, 'cambio', false, 'antes', v_antes);
  END IF;

  -- Fila nueva solo con renglones: precio_m3/origen/formula_id NULL (cumple zomatik_np_precio_con_origen_check)
  INSERT INTO zomatik_np_precio (scheduled_dispatch_id, precio_bombeo_m3, precio_bomba, precio_bomba_tipo, precio_fibra_kg, updated_by, updated_at)
  VALUES (p_pedido, v_bombeo, v_bomba, v_tipo, v_fibra, p_usuario, now())
  ON CONFLICT (scheduled_dispatch_id) DO UPDATE SET
    precio_bombeo_m3 = EXCLUDED.precio_bombeo_m3, precio_bomba = EXCLUDED.precio_bomba, precio_bomba_tipo = EXCLUDED.precio_bomba_tipo,
    precio_fibra_kg = EXCLUDED.precio_fibra_kg, updated_by = EXCLUDED.updated_by, updated_at = now();
  RETURN jsonb_build_object('ok', true, 'bloqueado', false, 'cambio', true, 'antes', v_antes);
END;
$$;

REVOKE ALL ON FUNCTION public.zomatik_np_precio_items_guardar(uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_np_precio_items_guardar(uuid, jsonb, text) TO service_role;

COMMIT;
RESET lock_timeout;
RESET statement_timeout;
