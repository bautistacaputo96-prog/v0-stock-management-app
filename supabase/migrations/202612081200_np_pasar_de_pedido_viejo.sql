-- Zomatik · NP reservada por un pedido viejo que no se despachó (spec docs/specs/2026-12-04-np-reservada-vieja.md, 6).
-- SIN APLICAR. Se puede correr dos veces (CREATE OR REPLACE). Solo una función: no hay columnas ni tablas nuevas.
-- Qué pasa con los datos ya cargados: al aplicarla no cambia ninguna fila. Solo actúa cuando alguien toca «Usar esta NP»
-- sobre una NP reservada por un pedido de un día pasado que no salió y guarda el pedido nuevo.
-- Sin esta migración el código anda igual: la NP reservada vieja se muestra solo como información (sin «Usar esta NP» y
-- sin frenar). Para deshacer: DROP FUNCTION public.zomatik_np_pasar_de_pedido_viejo(uuid, uuid, numeric, text);
--
-- zomatik_np_pasar_de_pedido_viejo(p_np, p_pedido, p_m3, p_usuario) → {"m3": <reservado>, "liberados": [{pedido_id, m3, dia}]}
--   Con la NP bloqueada: si lo libre no alcanza para p_m3, suelta (del más viejo al más nuevo, solo los necesarios) los usos
--   activos de la NP de OTROS pedidos que siguen siendo «pedido viejo sin despachar» (el criterio de «Pendientes de días
--   anteriores»: salida entre 00:00 de Argentina de hoy − 30 días y 00:00 de hoy, sin cerrar, cancelar ni entregar y sin
--   nada despachado), cada uno con su pedido bloqueado. El uso queda inactivo con foto 0 y el motivo; si la elección
--   guardada de ese pedido era «saldo» con esta NP, pasa a «nueva». Después reserva en el pedido nuevo con
--   zomatik_np_reservar (misma transacción). Si otro tomó saldo en el medio o el viejo se despachó, se reserva menos.
--   Con algún argumento nulo no hace nada (así se prueba si la función está).
SET lock_timeout = '3s';
SET statement_timeout = '60s';
BEGIN;

CREATE OR REPLACE FUNCTION public.zomatik_np_pasar_de_pedido_viejo(p_np uuid, p_pedido uuid, p_m3 numeric, p_usuario text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_np        zomatik_np;
  v_libre     numeric;
  v_hoy       date;
  v_desde     timestamptz;
  v_hasta     timestamptz;
  v_u         record;
  v_liberados jsonb := '[]'::jsonb;
  v_m         numeric;
BEGIN
  IF p_np IS NULL OR p_pedido IS NULL OR p_m3 IS NULL OR p_usuario IS NULL THEN
    RETURN jsonb_build_object('m3', 0, 'liberados', '[]'::jsonb);
  END IF;
  SELECT * INTO v_np FROM zomatik_np WHERE id = p_np FOR UPDATE;
  IF NOT FOUND OR v_np.estado <> 'ok' OR coalesce(v_np.saldo_decision, '') IN ('devolver', 'cerrada') THEN
    RETURN jsonb_build_object('m3', 0, 'liberados', '[]'::jsonb);
  END IF;
  SELECT s.libre INTO v_libre FROM zomatik_np_saldo(p_np) s;
  v_libre := coalesce(v_libre, 0);
  IF v_libre < p_m3 THEN
    -- 00:00 de hoy en Argentina y 30 días antes (como «Pendientes de días anteriores»)
    v_hoy   := (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
    v_hasta := v_hoy::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires';
    v_desde := v_hasta - interval '30 days';
    FOR v_u IN
      SELECT u.id, u.m3, u.scheduled_dispatch_id AS pedido_id, sd.scheduled_departure_time AS salida
      FROM zomatik_np_uso u
      JOIN scheduled_dispatches sd ON sd.id = u.scheduled_dispatch_id
      WHERE u.np_id = p_np
        AND u.activo
        AND u.scheduled_dispatch_id <> p_pedido
        AND sd.status NOT IN ('completed', 'cancelled', 'delivered')
        AND coalesce(sd.dispatched_m3, 0) = 0
        AND sd.scheduled_departure_time >= v_desde
        AND sd.scheduled_departure_time < v_hasta
      ORDER BY sd.scheduled_departure_time, sd.created_at, u.created_at
      FOR UPDATE OF sd
    LOOP
      EXIT WHEN v_libre >= p_m3;
      UPDATE zomatik_np_uso
         SET activo = false, despachado_fijo = 0, motivo = format('Pasó al pedido %s (este no se despachó)', left(p_pedido::text, 8)), updated_at = now()
       WHERE id = v_u.id AND activo;
      -- La elección guardada del pedido viejo ya no puede ser esta NP (D8): al reprogramarlo, arma la suya
      UPDATE zomatik_np_pedido
         SET tipo = 'nueva', np_id = NULL, updated_by = p_usuario, updated_at = now()
       WHERE scheduled_dispatch_id = v_u.pedido_id AND tipo = 'saldo' AND np_id = p_np;
      v_liberados := v_liberados || jsonb_build_array(jsonb_build_object(
        'pedido_id', v_u.pedido_id, 'm3', v_u.m3, 'dia', to_char(v_u.salida AT TIME ZONE 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD')));
      SELECT s.libre INTO v_libre FROM zomatik_np_saldo(p_np) s;
      v_libre := coalesce(v_libre, 0);
    END LOOP;
  END IF;
  -- La reserva del pedido nuevo (el candado de la NP ya es nuestro)
  v_m := zomatik_np_reservar(p_np, p_pedido, p_m3, p_usuario);
  RETURN jsonb_build_object('m3', coalesce(v_m, 0), 'liberados', v_liberados);
END;
$$;

REVOKE ALL ON FUNCTION public.zomatik_np_pasar_de_pedido_viejo(uuid, uuid, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_np_pasar_de_pedido_viejo(uuid, uuid, numeric, text) TO service_role;

COMMIT;
RESET lock_timeout;
RESET statement_timeout;
