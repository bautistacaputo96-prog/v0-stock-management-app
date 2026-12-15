-- Zomatik · Pedido: los precios del bombeo se pueden poner mientras la NP no tenga el bombeo — SIN APLICAR.
-- Spec: docs/specs/2026-12-15-np-agregar-bombeo.md (D5 y sección 9). Va DESPUÉS de 202612111200_np_precio_items_pedido.sql
--   y de 202612091200_bombeo_pluma_sin_programar.sql (usa zomatik_np.bomba_pluma_unidades). Antes de correrla:
--     SELECT 1 FROM pg_proc WHERE proname = 'zomatik_np_precio_items_guardar';                      -- tiene que dar 1
--     SELECT 1 FROM information_schema.columns WHERE table_name = 'zomatik_np' AND column_name = 'bomba_pluma_unidades';
--   Se puede correr dos veces (CREATE OR REPLACE). Para probarla: cambiar el COMMIT del final por ROLLBACK.
-- SIN cambios de tablas: solo reemplaza la función, con la misma firma y los mismos permisos.
-- Datos ya cargados: no se cambia ninguna fila. Lo único que cambia es qué precios de bombeo se pueden guardar desde
--   ahora en los pedidos cuya NP salió sin el bombeo (la fibra sigue igual: bloqueada si salió una NP nueva).
-- Regla por clave (D5, cambia el D3 de 2026-12-11 solo para el bombeo), si salió o pudo salir alguna NP nueva del pedido:
--   fibra_kg  bloqueada (como hoy).
--   bombeo_m3 bloqueada si alguna NP del pedido (sin anuladas ni vaciadas) tiene bombeo_m3, o hay una fila de
--             zomatik_np_ajustes del pedido en 'generando' (el robot la está trabajando).
--   bomba     igual con bomba_unidades (arrastre) o bomba_pluma_unidades (pluma), según el tipo (p_items->>'bomba_tipo';
--             si no viene, el guardado; sin tipo, cualquiera de las dos).
--   Las claves bloqueadas no se cambian; las demás sí. Devuelve {ok, bloqueado (alguna pedida se bloqueó), bloqueadas,
--   cambio, antes} o {ok:false, error}.
-- Mismo orden de candados que hoy (las NP del pedido y después su fila de precio). La lectura de zomatik_np_ajustes es
--   sin candado.
-- Deshacer: volver a correr la función de 202612111200_np_precio_items_pedido.sql (desde CREATE OR REPLACE FUNCTION hasta
--   el GRANT).
SET lock_timeout = '3s';
SET statement_timeout = '60s';
BEGIN;

CREATE OR REPLACE FUNCTION public.zomatik_np_precio_items_guardar(p_pedido uuid, p_items jsonb, p_usuario text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_fila       zomatik_np_precio;
  v_clave      text;
  v_bombeo     numeric;
  v_bomba      numeric;
  v_tipo       text;
  v_fibra      numeric;
  v_antes      jsonb;
  v_salio      boolean;
  v_generando  boolean;
  v_tipo_bomba text;
  v_bloq_m3    boolean := false;
  v_bloq_bomba boolean := false;
  v_bloq_fibra boolean := false;
  v_bloqueadas text[] := ARRAY[]::text[];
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

  -- ¿Salió (o pudo salir) alguna NP nueva del pedido? (la regla de siempre)
  v_salio := EXISTS (
    SELECT 1 FROM zomatik_np n
    WHERE n.scheduled_dispatch_id = p_pedido AND n.tipo = 'nueva'
      AND (n.estado NOT IN ('pendiente', 'error', 'anulada') OR coalesce(n.paso, '') IN ('grabar', 'verificar', 'grabar_cortado', 'buscar_marca'))
  );
  IF v_salio THEN
    -- Una edición (o un ajuste) del pedido que el robot está trabajando: el bombeo no se cambia (sin candado)
    v_generando := EXISTS (SELECT 1 FROM zomatik_np_ajustes a WHERE a.scheduled_dispatch_id = p_pedido AND a.estado = 'generando');
    v_tipo_bomba := coalesce(p_items->>'bomba_tipo', v_fila.precio_bomba_tipo);
    v_bloq_fibra := true;
    v_bloq_m3 := v_generando OR EXISTS (
      SELECT 1 FROM zomatik_np n WHERE n.scheduled_dispatch_id = p_pedido AND n.estado NOT IN ('anulada', 'vaciada') AND coalesce(n.bombeo_m3, 0) > 0
    );
    v_bloq_bomba := v_generando OR EXISTS (
      SELECT 1 FROM zomatik_np n
      WHERE n.scheduled_dispatch_id = p_pedido AND n.estado NOT IN ('anulada', 'vaciada')
        AND (
          (v_tipo_bomba = 'arrastre' AND coalesce(n.bomba_unidades, 0) > 0)
          OR (v_tipo_bomba = 'pluma' AND coalesce(n.bomba_pluma_unidades, 0) > 0)
          OR (v_tipo_bomba IS NULL AND (coalesce(n.bomba_unidades, 0) > 0 OR coalesce(n.bomba_pluma_unidades, 0) > 0))
        )
    );
  END IF;
  IF p_items ? 'bombeo_m3' AND v_bloq_m3 THEN v_bloqueadas := array_append(v_bloqueadas, 'bombeo_m3'); END IF;
  IF p_items ? 'bomba' AND v_bloq_bomba THEN v_bloqueadas := array_append(v_bloqueadas, 'bomba'); END IF;
  IF p_items ? 'fibra_kg' AND v_bloq_fibra THEN v_bloqueadas := array_append(v_bloqueadas, 'fibra_kg'); END IF;

  -- Los nuevos: lo que viene (redondeado como la columna) o lo que había; una clave bloqueada queda como estaba
  v_bombeo := CASE WHEN p_items ? 'bombeo_m3' AND NOT v_bloq_m3 THEN round((p_items->>'bombeo_m3')::numeric, 2) ELSE v_fila.precio_bombeo_m3 END;
  IF p_items ? 'bomba' AND NOT v_bloq_bomba THEN
    v_bomba := round((p_items->>'bomba')::numeric, 2);
    v_tipo := CASE WHEN v_bomba IS NULL THEN NULL ELSE p_items->>'bomba_tipo' END;
  ELSE
    v_bomba := v_fila.precio_bomba;
    v_tipo := v_fila.precio_bomba_tipo;
  END IF;
  v_fibra := CASE WHEN p_items ? 'fibra_kg' AND NOT v_bloq_fibra THEN round((p_items->>'fibra_kg')::numeric, 2) ELSE v_fila.precio_fibra_kg END;

  IF v_bombeo IS NOT DISTINCT FROM v_fila.precio_bombeo_m3 AND v_bomba IS NOT DISTINCT FROM v_fila.precio_bomba
     AND v_tipo IS NOT DISTINCT FROM v_fila.precio_bomba_tipo AND v_fibra IS NOT DISTINCT FROM v_fila.precio_fibra_kg THEN
    RETURN jsonb_build_object('ok', true, 'bloqueado', cardinality(v_bloqueadas) > 0, 'bloqueadas', to_jsonb(v_bloqueadas), 'cambio', false, 'antes', v_antes);
  END IF;

  -- Fila nueva solo con renglones: precio_m3/origen/formula_id NULL (cumple zomatik_np_precio_con_origen_check)
  INSERT INTO zomatik_np_precio (scheduled_dispatch_id, precio_bombeo_m3, precio_bomba, precio_bomba_tipo, precio_fibra_kg, updated_by, updated_at)
  VALUES (p_pedido, v_bombeo, v_bomba, v_tipo, v_fibra, p_usuario, now())
  ON CONFLICT (scheduled_dispatch_id) DO UPDATE SET
    precio_bombeo_m3 = EXCLUDED.precio_bombeo_m3, precio_bomba = EXCLUDED.precio_bomba, precio_bomba_tipo = EXCLUDED.precio_bomba_tipo,
    precio_fibra_kg = EXCLUDED.precio_fibra_kg, updated_by = EXCLUDED.updated_by, updated_at = now();
  RETURN jsonb_build_object('ok', true, 'bloqueado', cardinality(v_bloqueadas) > 0, 'bloqueadas', to_jsonb(v_bloqueadas), 'cambio', true, 'antes', v_antes);
END;
$$;

REVOKE ALL ON FUNCTION public.zomatik_np_precio_items_guardar(uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_np_precio_items_guardar(uuid, jsonb, text) TO service_role;

COMMIT;
RESET lock_timeout;
RESET statement_timeout;
