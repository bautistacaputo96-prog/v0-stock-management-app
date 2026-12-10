-- Zomatik · NP de áridos: «Ya está remitido a mano» también para la salida que el robot dejó 'a_mano' sin número —
-- SIN APLICAR. Va DESPUÉS de 202612041800_remito_aridos.sql. Se puede correr dos veces. No cambia tablas ni datos: solo
-- reemplaza la función remito_arido_a_mano (misma firma, mismos permisos: solo el servidor).
--
-- Por qué (auditoría de código 10/12): cuando el robot ve en la NP un remito que no hizo el sistema, deja la salida
-- 'a_mano' con remito_numero nulo y avisa a los gerenciales «para que confirmen». Pero la función solo aceptaba
-- 'error' / 'revisar' / 'pendiente': no había cómo cargar el número. Como ese remito nunca pasaba a "conocido", cada
-- salida siguiente de la NP también quedaba 'a_mano' y el robot no volvía a remitir esa NP.
-- Para probarla antes: cambiar el COMMIT del final por ROLLBACK.

BEGIN;

CREATE OR REPLACE FUNCTION public.remito_arido_a_mano(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_usuario  text := coalesce(nullif(btrim(coalesce(p->>'usuario', '')), ''), 'sistema'); -- lo pone el servidor (sesión)
  v_id       uuid := nullif(p->>'salida_id', '')::uuid;
  v_numero   text := upper(regexp_replace(btrim(coalesce(p->>'numero', '')), '\s+', ' ', 'g'));
  v_motivo   text := nullif(btrim(coalesce(p->>'motivo', '')), '');
  v_gerencial boolean := coalesce(nullif(p->>'gerencial', '')::boolean, false); -- lo dice el servidor (tipo de la sesión)
  v_s        public.zomatik_np_arido_salida;
  v_np       text;
BEGIN
  IF NOT v_gerencial THEN
    RAISE EXCEPTION 'Solo un gerencial puede marcar un remito hecho a mano.' USING ERRCODE = '42501';
  END IF;
  IF v_numero !~ '^RM2? [0-9]{4}-[0-9]{8}$' THEN
    RAISE EXCEPTION 'Escribí el número del remito de Zomatik (ej.: RM2 0099-00002761).';
  END IF;
  IF length(regexp_replace(coalesce(v_motivo, ''), '\s', '', 'g')) < 5 THEN
    RAISE EXCEPTION 'Escribí el motivo (al menos 5 letras).';
  END IF;
  SELECT * INTO v_s FROM zomatik_np_arido_salida WHERE id = v_id FOR UPDATE;
  IF NOT FOUND OR v_s.anulada_at IS NOT NULL THEN
    RAISE EXCEPTION 'La salida no existe o está anulada. Actualizá la pantalla.';
  END IF;
  -- 10/12: también 'a_mano' SIN número (el robot vio un remito ajeno y no sabe de qué salida es): sin esto no había cómo
  -- confirmarla y cada salida siguiente de la NP volvía a quedar 'a_mano' (el remito ajeno nunca pasaba a "conocido")
  IF NOT (v_s.remito_estado IN ('error', 'revisar', 'pendiente') OR (v_s.remito_estado = 'a_mano' AND v_s.remito_numero IS NULL)) THEN
    RAISE EXCEPTION 'El remito de esta salida no está para revisar (está %).', v_s.remito_estado;
  END IF;
  IF v_s.remito_estado = 'pendiente' AND v_s.paso IN ('grabar_remito', 'verificar_remito', 'buscar_remito') THEN
    RAISE EXCEPTION 'El robot la está por buscar en Zomatik (se cortó al grabar): esperá a que termine.';
  END IF;
  IF (v_numero LIKE 'RM2 %') <> (v_s.comprobante = '19') THEN
    RAISE EXCEPTION 'La NP es % y el remito tiene que ser %.', CASE WHEN v_s.comprobante = '19' THEN 'NP2' ELSE 'NP' END, CASE WHEN v_s.comprobante = '19' THEN 'RM2' ELSE 'RM' END;
  END IF;
  SELECT numero INTO v_np FROM zomatik_np_arido WHERE id = v_s.np_id;
  UPDATE zomatik_np_arido_salida
     SET remito_estado = 'a_mano', remito_numero = v_numero, remito_codigo = NULL, paso = 'remito_a_mano', en_curso_desde = NULL, proximo_intento = NULL,
         mensaje = 'Remitido a mano en Zomatik (' || v_numero || '): lo confirmó ' || v_usuario || '. ' || v_motivo, updated_at = now()
   WHERE id = v_s.id;
  INSERT INTO activity_log (user_name, action, entity, entity_id, reference, plant_id, details)
  VALUES (v_usuario, 'editar', 'despacho', v_s.withdrawal_id::text, v_np, v_s.plant_id,
          jsonb_strip_nulls(jsonb_build_object('Qué pasó', 'Salida de áridos: ya está remitida a mano en Zomatik', 'NP', v_np, 'Remito', v_numero,
            'Antes', v_s.remito_estado || coalesce(' (' || v_s.remito_numero || ')', ''), 'Motivo', v_motivo)));
  RETURN jsonb_build_object('salida_id', v_s.id, 'remito', v_numero);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.remito_arido_a_mano(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remito_arido_a_mano(jsonb) TO service_role;

COMMIT;
