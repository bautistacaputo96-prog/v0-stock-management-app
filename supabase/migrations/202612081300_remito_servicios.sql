-- Zomatik · remito de servicios (bombeo) contra la NP — SIN APLICAR (la corre Bautista después de que el revisor
-- apruebe, junto con el deploy). Va DESPUÉS de 202612041800_remito_aridos.sql. Se puede correr dos veces.
--
-- Especificación: docs/specs/2026-12-08-remitir-bombeo.md (fase 1, sección 8).
-- Sin esta migración el código anda igual: el ítem «🛻 Remitir bombeo» no aparece (la llave no existe) y la ruta
-- responde que falta la migración. Z1, áridos y «Traer NP» siguen como hoy (sin la tabla, no suman remitos de servicio).
-- Va entera en una transacción (BEGIN … COMMIT): para probarla antes, cambiar el COMMIT del final por ROLLBACK.
--
-- PERMISOS: en producción NO existen las funciones rebucret_* / _rebucret_* (la 202611241900 no está aplicada). Ninguna
-- función de acá las usa: todas son SOLO del servidor (clave de servicio; REVOKE a PUBLIC, anon y authenticated). La ruta
-- /api/zomatik/servicios controla el permiso (exigirSesion + puedeCon) y manda el usuario de la sesión (`usuario`) y si
-- es gerencial (`gerencial`): las funciones no los deducen.
--
-- Qué cambia (se agrega; no se borra ningún dato):
--   zomatik_np_config.remitir_servicios_activo  llave por planta (APAGADA), aparte de la de Z1.
--   zomatik_np_config.remitir_servicios_desde   cuándo se prendió (para la fase 2).
--   zomatik_np_config.servicios_articulos       los artículos de servicio que muestra el diálogo: m³ BOMBEADOS (10099003),
--                                               BOMBA DE ARRASTRE (10099004), BOMBA PLUMA (10099001) y SUPERFLUIDIFICANTE
--                                               (10099015, decisión del dueño del 08/12).
--   zomatik_remito_servicio                     una fila por remito de servicios (uno por pedido y día de bombeo).
--   Funciones: zomatik_servicio_remito_crear, zomatik_servicio_remito_tomar, zomatik_servicio_no_va,
--              zomatik_servicio_a_mano, zomatik_servicio_anular.
--   Un 'a_mano' del robot SIN número (vio en la NP un remito que no hizo el sistema) bloquea ese día y NP: no se vuelve a
--   confirmar hasta que un gerencial lo marque «Ya está remitido a mano» (con el número) o lo anule.
--
-- Qué pasa con los datos ya cargados:
--   zomatik_remito_servicio: tabla nueva, vacía.
--   zomatik_np_config: remitir_servicios_activo = false en Canning y Hudson; servicios_articulos con los 4 artículos.
--   Pedidos, NP y remitos del hormigón: sin cambios. El bombeo ya pendiente en Zomatik se remite solo si alguien lo confirma.
--
-- Prender (después de probar con una NP real y el OK del dueño):
--   UPDATE zomatik_np_config SET remitir_servicios_activo = true, remitir_servicios_desde = now() WHERE plant_id = '<id>';

SET lock_timeout = '3s';
SET statement_timeout = '60s';

BEGIN;

ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS remitir_servicios_activo boolean NOT NULL DEFAULT false;
ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS remitir_servicios_desde timestamptz;
ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS servicios_articulos integer[] NOT NULL DEFAULT '{10099003,10099004,10099001,10099015}';
COMMENT ON COLUMN public.zomatik_np_config.remitir_servicios_activo IS 'Zomatik: remito del bombeo (servicios) desde Despacho. Exige además activo (NP) y deposito.';
COMMENT ON COLUMN public.zomatik_np_config.servicios_articulos IS 'Zomatik: artículos de servicio que se remiten aparte (bombeo, bombas, superfluidificante).';

CREATE TABLE IF NOT EXISTS public.zomatik_remito_servicio (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scheduled_dispatch_id uuid REFERENCES public.scheduled_dispatches(id) ON DELETE SET NULL,
  np_id                 uuid REFERENCES public.zomatik_np(id) ON DELETE SET NULL,
  np_codigo             integer NOT NULL,          -- código de la NP en Zomatik (cubre hermanas)
  np_numero             text NOT NULL,
  plant_id              uuid NOT NULL,
  dia                   date,                      -- día del bombeo (null en un 'no_va' de todo el pedido)
  fecha                 date,                      -- fecha del remito
  comprobante           text CHECK (comprobante IS NULL OR comprobante IN ('7', '19')),
  marca                 text,
  renglones             jsonb NOT NULL DEFAULT '[]', -- [{codigo, nombre, cantidad, pendiente_leido}]
  remitos_vistos        text[],                    -- foto de los remitos de la NP al confirmar (D6)
  estado                text NOT NULL CHECK (estado IN ('pendiente', 'generando', 'ok', 'revisar', 'error', 'a_mano', 'no_va')),
  paso                  text,
  mensaje               text,
  motivo                text,
  remito_numero         text,
  remito_codigo         integer,
  intentos              integer NOT NULL DEFAULT 0,
  proximo_intento       timestamptz,
  en_curso_desde        timestamptz,
  sin_stock             integer NOT NULL DEFAULT 0,
  ok_at                 timestamptz,
  aviso_at              timestamptz,
  created_by            text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS zomatik_remito_servicio_marca_key ON public.zomatik_remito_servicio (marca) WHERE marca IS NOT NULL;
-- Nunca dos en curso del mismo pedido
CREATE UNIQUE INDEX IF NOT EXISTS zomatik_remito_servicio_en_curso_key ON public.zomatik_remito_servicio (scheduled_dispatch_id)
  WHERE estado IN ('pendiente', 'generando', 'revisar', 'error');
CREATE INDEX IF NOT EXISTS zomatik_remito_servicio_cola_idx ON public.zomatik_remito_servicio (estado, proximo_intento);
CREATE INDEX IF NOT EXISTS zomatik_remito_servicio_np_idx ON public.zomatik_remito_servicio (np_codigo);
CREATE INDEX IF NOT EXISTS zomatik_remito_servicio_pedido_idx ON public.zomatik_remito_servicio (scheduled_dispatch_id);
COMMENT ON TABLE public.zomatik_remito_servicio IS 'Zomatik: remito de servicios (bombeo) contra la NP, sin OF, uno por pedido y día. Solo el servidor.';
COMMENT ON COLUMN public.zomatik_remito_servicio.marca IS 'Zomatik: "Sistema Rebucret - bombeo <pedido8> - <día> [- 2] - NP …", en las observaciones del remito.';

ALTER TABLE public.zomatik_remito_servicio ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.zomatik_remito_servicio FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.zomatik_remito_servicio TO service_role;

-- ── Confirmar el remito del bombeo de un pedido y un día (1.c) ──────────────────────────────────────────────────
-- Entrada: usuario, scheduled_dispatch_id, np_codigo, dia, fecha, renglones [{codigo, nombre, cantidad, pendiente}],
-- remitos_vistos [..], detalle (texto para Actividad, opcional). La cantidad 0 no se manda. El pendiente lo leyó el
-- servidor en Zomatik (PEND ENT DET) al confirmar. Una 'revisar' / 'error' del mismo día y NP que frenó ANTES de grabar
-- se reemplaza (la persona volvió a confirmar); cualquier otra en curso frena.
CREATE OR REPLACE FUNCTION public.zomatik_servicio_remito_crear(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_usuario  text := coalesce(nullif(btrim(coalesce(p->>'usuario', '')), ''), 'sistema'); -- lo pone el servidor (sesión)
  v_pedido   uuid := nullif(p->>'scheduled_dispatch_id', '')::uuid;
  v_codigo   integer := nullif(p->>'np_codigo', '')::integer;
  v_dia      date := nullif(p->>'dia', '')::date;
  v_fecha    date := nullif(p->>'fecha', '')::date;
  v_hoy      date := (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
  v_plant    uuid;
  v_cfg      record;
  v_np       record;
  v_previa   record;
  v_renglones jsonb := '[]'::jsonb;
  v_detalle  text[] := ARRAY[]::text[];
  v_base     text;
  v_marca    text;
  v_vez      integer := 1;
  v_id       uuid := gen_random_uuid();
  r          record;
BEGIN
  IF v_pedido IS NULL OR v_codigo IS NULL OR v_dia IS NULL OR v_fecha IS NULL OR jsonb_typeof(p->'renglones') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Faltan datos del remito del bombeo.';
  END IF;
  -- Dos confirmaciones del mismo pedido van de a una
  PERFORM pg_advisory_xact_lock(hashtextextended('zomatik_servicio:' || v_pedido::text, 0));
  SELECT plant_id INTO v_plant FROM scheduled_dispatches WHERE id = v_pedido;
  IF NOT FOUND OR v_plant IS NULL THEN
    RAISE EXCEPTION 'El pedido no existe. Actualizá la pantalla.';
  END IF;
  SELECT c.activo, c.remitir_servicios_activo, c.deposito, c.servicios_articulos INTO v_cfg FROM zomatik_np_config c WHERE c.plant_id = v_plant;
  IF NOT FOUND OR NOT coalesce(v_cfg.activo, false) OR NOT coalesce(v_cfg.remitir_servicios_activo, false) OR coalesce(v_cfg.deposito, 0) <= 0 THEN
    RAISE EXCEPTION 'El remito del bombeo está apagado en esta planta.';
  END IF;
  -- La NP: una que usa el pedido, de la planta, con ese código de Zomatik (las hermanas comparten el código)
  SELECT n.id, n.numero INTO v_np FROM zomatik_np n
   WHERE n.zomatik_codigo = v_codigo AND n.estado = 'ok' AND n.numero IS NOT NULL AND n.plant_id = v_plant
     AND EXISTS (SELECT 1 FROM zomatik_np_uso u WHERE u.np_id = n.id AND u.scheduled_dispatch_id = v_pedido AND u.activo)
   ORDER BY n.created_at, n.id
   LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La NP no es de este pedido o de esta planta. Actualizá la pantalla.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM dispatches d WHERE d.scheduled_dispatch_id = v_pedido AND NOT coalesce(d.is_test_dispatch, false)
                  AND (d.dispatch_date AT TIME ZONE 'America/Argentina/Buenos_Aires')::date = v_dia) THEN
    RAISE EXCEPTION 'Ese día no hubo despachos de este pedido.';
  END IF;
  IF v_fecha < v_dia OR v_fecha > v_hoy THEN
    RAISE EXCEPTION 'La fecha del remito tiene que ser entre el día del bombeo y hoy.';
  END IF;
  IF (SELECT count(DISTINCT x->>'codigo') FROM jsonb_array_elements(p->'renglones') x) <> jsonb_array_length(p->'renglones') THEN
    RAISE EXCEPTION 'Hay un artículo repetido.';
  END IF;
  FOR r IN
    SELECT nullif(x->>'codigo', '')::integer AS codigo, nullif(btrim(coalesce(x->>'nombre', '')), '') AS nombre,
           nullif(x->>'cantidad', '')::numeric AS cantidad, nullif(x->>'pendiente', '')::numeric AS pendiente
      FROM jsonb_array_elements(p->'renglones') x
  LOOP
    IF r.codigo IS NULL OR NOT (r.codigo = ANY (v_cfg.servicios_articulos)) THEN
      RAISE EXCEPTION 'Un artículo no es de los servicios que se remiten acá.';
    END IF;
    IF r.cantidad IS NULL OR r.cantidad < 0 THEN
      RAISE EXCEPTION 'Las cantidades no pueden ser negativas.';
    END IF;
    CONTINUE WHEN r.cantidad = 0;
    IF r.pendiente IS NULL OR r.cantidad > r.pendiente + 0.001 THEN
      RAISE EXCEPTION 'No puede ser más de lo que queda en la NP (%).', coalesce(replace(trim_scale(r.pendiente)::text, '.', ','), '?');
    END IF;
    v_renglones := v_renglones || jsonb_build_array(jsonb_build_object('codigo', r.codigo, 'nombre', coalesce(r.nombre, r.codigo::text), 'cantidad', r.cantidad, 'pendiente_leido', r.pendiente));
    v_detalle := v_detalle || (coalesce(r.nombre, r.codigo::text) || ' ' || replace(trim_scale(r.cantidad)::text, '.', ','));
  END LOOP;
  IF jsonb_array_length(v_renglones) = 0 THEN
    RAISE EXCEPTION 'Poné al menos una cantidad.';
  END IF;

  -- El robot vio un remito que no hizo el sistema para ese día y NP ('a_mano' sin número): puede ser este mismo bombeo.
  -- No se vuelve a remitir: lo resuelve un gerencial («Ya está remitido a mano» con el número, o «Anular»)
  IF EXISTS (SELECT 1 FROM zomatik_remito_servicio s WHERE s.scheduled_dispatch_id = v_pedido AND s.dia = v_dia AND s.np_codigo = v_codigo
              AND s.estado = 'a_mano' AND s.remito_numero IS NULL) THEN
    RAISE EXCEPTION 'La NP tiene un remito que no hizo el sistema para el bombeo del %: lo resuelve un gerencial («Ya está remitido a mano» o «Anular»).', to_char(v_dia, 'DD/MM');
  END IF;

  -- Nunca dos en curso del mismo pedido (además del índice único). Solo se reemplaza una del mismo día y NP que frenó antes de grabar
  FOR v_previa IN
    SELECT s.id, s.estado, s.dia, s.np_codigo, s.paso, s.remito_numero FROM zomatik_remito_servicio s
     WHERE s.scheduled_dispatch_id = v_pedido AND s.estado IN ('pendiente', 'generando', 'revisar', 'error') FOR UPDATE
  LOOP
    IF v_previa.estado IN ('pendiente', 'generando') THEN
      RAISE EXCEPTION 'Ya se está remitiendo el bombeo de este pedido (día %). Esperá a que termine.', to_char(v_previa.dia, 'DD/MM');
    END IF;
    IF v_previa.remito_numero IS NOT NULL AND v_previa.paso IN ('grabar_remito', 'verificar_remito', 'buscar_remito') THEN
      RAISE EXCEPTION 'El remito del bombeo anterior de este pedido pudo quedar en Zomatik (%): lo tiene que revisar un gerencial antes.', v_previa.remito_numero;
    END IF;
    IF v_previa.dia IS DISTINCT FROM v_dia OR v_previa.np_codigo <> v_codigo THEN
      RAISE EXCEPTION 'El bombeo del día % quedó para revisar: resolvelo primero.', to_char(v_previa.dia, 'DD/MM');
    END IF;
    UPDATE zomatik_remito_servicio
       SET estado = 'no_va', motivo = 'Reemplazado: se volvió a confirmar (' || v_usuario || ')', proximo_intento = NULL, en_curso_desde = NULL, updated_at = now()
     WHERE id = v_previa.id;
  END LOOP;

  -- La marca (ÚNICA, ASCII; " - 2" antes de la NP para que ninguna quede contenida en otra)
  v_base := 'Sistema Rebucret - bombeo ' || left(replace(v_pedido::text, '-', ''), 8) || ' - ' || to_char(v_dia, 'YYYY-MM-DD');
  v_marca := v_base || ' - ' || v_np.numero;
  WHILE EXISTS (SELECT 1 FROM zomatik_remito_servicio WHERE marca = v_marca) LOOP
    v_vez := v_vez + 1;
    v_marca := v_base || ' - ' || v_vez || ' - ' || v_np.numero;
  END LOOP;

  INSERT INTO zomatik_remito_servicio (id, scheduled_dispatch_id, np_id, np_codigo, np_numero, plant_id, dia, fecha, comprobante, marca,
                                       renglones, remitos_vistos, estado, proximo_intento, created_by)
  VALUES (v_id, v_pedido, v_np.id, v_codigo, v_np.numero, v_plant, v_dia, v_fecha, CASE WHEN v_np.numero LIKE 'NP2 %' THEN '19' ELSE '7' END, v_marca,
          v_renglones,
          CASE WHEN jsonb_typeof(p->'remitos_vistos') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p->'remitos_vistos')) ELSE ARRAY[]::text[] END,
          'pendiente', now(), v_usuario);
  INSERT INTO activity_log (user_name, action, entity, entity_id, reference, plant_id, details)
  VALUES (v_usuario, 'crear', 'zomatik_np', v_pedido::text, v_np.numero, v_plant,
          jsonb_strip_nulls(jsonb_build_object(
            'Qué pasó', 'Bombeo a remitir: ' || coalesce(nullif(btrim(coalesce(p->>'detalle', '')), ''), array_to_string(v_detalle, ' + ')),
            'NP', v_np.numero, 'Día del bombeo', to_char(v_dia, 'DD/MM/YYYY'), 'Fecha del remito', to_char(v_fecha, 'DD/MM/YYYY'), 'Marca', v_marca)));
  RETURN jsonb_build_object('id', v_id, 'marca', v_marca);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.zomatik_servicio_remito_crear(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_servicio_remito_crear(jsonb) TO service_role;

-- ── Tomar una fila para el robot (atómica): desde los estados pedidos, o 'generando' colgada hace más de 3 min ──
CREATE OR REPLACE FUNCTION public.zomatik_servicio_remito_tomar(p_id uuid, p_desde text[])
RETURNS TABLE (fila_id uuid, estado_anterior text, paso_anterior text)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v record;
BEGIN
  SELECT s.id, s.estado, s.paso, s.en_curso_desde INTO v FROM zomatik_remito_servicio s WHERE s.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF NOT (v.estado = ANY (p_desde) OR (v.estado = 'generando' AND v.en_curso_desde < now() - interval '3 minutes')) THEN
    RETURN;
  END IF;
  UPDATE zomatik_remito_servicio SET estado = 'generando', en_curso_desde = now(), intentos = intentos + 1, updated_at = now() WHERE id = p_id;
  fila_id := p_id;
  estado_anterior := v.estado;
  paso_anterior := v.paso;
  RETURN NEXT;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.zomatik_servicio_remito_tomar(uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_servicio_remito_tomar(uuid, text[]) TO service_role;

-- ── «No hay bombeo para remitir» (motivo ≥ 5 letras): fila 'no_va' sin marca ───────────────────────────────────
-- Entrada: usuario, scheduled_dispatch_id, np_codigo, dia (un día con despachos del pedido), motivo.
CREATE OR REPLACE FUNCTION public.zomatik_servicio_no_va(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_usuario  text := coalesce(nullif(btrim(coalesce(p->>'usuario', '')), ''), 'sistema'); -- lo pone el servidor (sesión)
  v_pedido   uuid := nullif(p->>'scheduled_dispatch_id', '')::uuid;
  v_codigo   integer := nullif(p->>'np_codigo', '')::integer;
  v_dia      date := nullif(p->>'dia', '')::date;
  v_motivo   text := nullif(btrim(coalesce(p->>'motivo', '')), '');
  v_plant    uuid;
  v_cfg      record;
  v_np       record;
  v_id       uuid := gen_random_uuid();
BEGIN
  IF length(regexp_replace(coalesce(v_motivo, ''), '\s', '', 'g')) < 5 THEN
    RAISE EXCEPTION 'Escribí el motivo (al menos 5 letras).';
  END IF;
  IF v_pedido IS NULL OR v_codigo IS NULL OR v_dia IS NULL THEN
    RAISE EXCEPTION 'Faltan datos.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('zomatik_servicio:' || v_pedido::text, 0));
  SELECT plant_id INTO v_plant FROM scheduled_dispatches WHERE id = v_pedido;
  IF NOT FOUND OR v_plant IS NULL THEN
    RAISE EXCEPTION 'El pedido no existe. Actualizá la pantalla.';
  END IF;
  SELECT c.activo, c.remitir_servicios_activo INTO v_cfg FROM zomatik_np_config c WHERE c.plant_id = v_plant;
  IF NOT FOUND OR NOT coalesce(v_cfg.activo, false) OR NOT coalesce(v_cfg.remitir_servicios_activo, false) THEN
    RAISE EXCEPTION 'El remito del bombeo está apagado en esta planta.';
  END IF;
  SELECT n.id, n.numero INTO v_np FROM zomatik_np n
   WHERE n.zomatik_codigo = v_codigo AND n.estado = 'ok' AND n.numero IS NOT NULL AND n.plant_id = v_plant
     AND EXISTS (SELECT 1 FROM zomatik_np_uso u WHERE u.np_id = n.id AND u.scheduled_dispatch_id = v_pedido AND u.activo)
   ORDER BY n.created_at, n.id
   LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La NP no es de este pedido o de esta planta. Actualizá la pantalla.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM dispatches d WHERE d.scheduled_dispatch_id = v_pedido AND NOT coalesce(d.is_test_dispatch, false)
                  AND (d.dispatch_date AT TIME ZONE 'America/Argentina/Buenos_Aires')::date = v_dia) THEN
    RAISE EXCEPTION 'Ese día no hubo despachos de este pedido.';
  END IF;
  IF EXISTS (SELECT 1 FROM zomatik_remito_servicio s WHERE s.scheduled_dispatch_id = v_pedido
              AND (s.estado IN ('pendiente', 'generando', 'revisar', 'error')
                   OR (s.estado = 'a_mano' AND s.remito_numero IS NULL AND s.dia = v_dia AND s.np_codigo = v_codigo))) THEN
    RAISE EXCEPTION 'Hay un remito del bombeo de este pedido en curso o para revisar: resolvelo primero.';
  END IF;
  INSERT INTO zomatik_remito_servicio (id, scheduled_dispatch_id, np_id, np_codigo, np_numero, plant_id, dia, comprobante, estado, motivo, created_by)
  VALUES (v_id, v_pedido, v_np.id, v_codigo, v_np.numero, v_plant, v_dia, CASE WHEN v_np.numero LIKE 'NP2 %' THEN '19' ELSE '7' END, 'no_va', v_motivo, v_usuario);
  INSERT INTO activity_log (user_name, action, entity, entity_id, reference, plant_id, details)
  VALUES (v_usuario, 'editar', 'zomatik_np', v_pedido::text, v_np.numero, v_plant,
          jsonb_strip_nulls(jsonb_build_object('Qué pasó', 'Bombeo: no hay bombeo para remitir', 'NP', v_np.numero,
            'Día del bombeo', to_char(v_dia, 'DD/MM/YYYY'), 'Motivo', v_motivo)));
  RETURN jsonb_build_object('id', v_id);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.zomatik_servicio_no_va(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_servicio_no_va(jsonb) TO service_role;

-- ── «Ya está remitido a mano» (solo gerencial): la fila queda 'a_mano' con el número ────────────────────────────
-- Entrada: fila_id, numero ("RM 0001-00002261"), motivo, usuario, gerencial. Solo una fila 'error' o 'revisar', o
-- 'a_mano' SIN número (el robot vio un remito que no hizo el sistema: el gerencial dice cuál es el del bombeo). El
-- número cuenta como remito conocido de la NP para Z1, «Traer NP» y los otros remitos de servicio.
CREATE OR REPLACE FUNCTION public.zomatik_servicio_a_mano(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_usuario  text := coalesce(nullif(btrim(coalesce(p->>'usuario', '')), ''), 'sistema'); -- lo pone el servidor (sesión)
  v_id       uuid := nullif(p->>'fila_id', '')::uuid;
  v_numero   text := upper(regexp_replace(btrim(coalesce(p->>'numero', '')), '\s+', ' ', 'g'));
  v_motivo   text := nullif(btrim(coalesce(p->>'motivo', '')), '');
  v_gerencial boolean := coalesce(nullif(p->>'gerencial', '')::boolean, false); -- lo dice el servidor (tipo de la sesión)
  v_s        public.zomatik_remito_servicio;
BEGIN
  IF NOT v_gerencial THEN
    RAISE EXCEPTION 'Solo un gerencial puede marcar un remito hecho a mano.' USING ERRCODE = '42501';
  END IF;
  IF v_numero !~ '^RM2? [0-9]{4}-[0-9]{8}$' THEN
    RAISE EXCEPTION 'Escribí el número del remito de Zomatik (ej.: RM 0001-00002261).';
  END IF;
  IF length(regexp_replace(coalesce(v_motivo, ''), '\s', '', 'g')) < 5 THEN
    RAISE EXCEPTION 'Escribí el motivo (al menos 5 letras).';
  END IF;
  SELECT * INTO v_s FROM zomatik_remito_servicio WHERE id = v_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El remito del bombeo no existe. Actualizá la pantalla.';
  END IF;
  IF NOT (v_s.estado IN ('error', 'revisar') OR (v_s.estado = 'a_mano' AND v_s.remito_numero IS NULL)) THEN
    RAISE EXCEPTION 'Este remito del bombeo no está para revisar (está %).', v_s.estado;
  END IF;
  IF (v_numero LIKE 'RM2 %') <> (v_s.comprobante = '19') THEN
    RAISE EXCEPTION 'La NP es % y el remito tiene que ser %.', CASE WHEN v_s.comprobante = '19' THEN 'NP2' ELSE 'NP' END, CASE WHEN v_s.comprobante = '19' THEN 'RM2' ELSE 'RM' END;
  END IF;
  UPDATE zomatik_remito_servicio
     SET estado = 'a_mano', remito_numero = v_numero, remito_codigo = NULL, paso = 'remito_a_mano', en_curso_desde = NULL, proximo_intento = NULL,
         motivo = v_motivo, mensaje = 'Remitido a mano en Zomatik (' || v_numero || '): lo confirmó ' || v_usuario || '. ' || v_motivo, updated_at = now()
   WHERE id = v_s.id;
  INSERT INTO activity_log (user_name, action, entity, entity_id, reference, plant_id, details)
  VALUES (v_usuario, 'editar', 'zomatik_np', v_s.scheduled_dispatch_id::text, v_s.np_numero, v_s.plant_id,
          jsonb_strip_nulls(jsonb_build_object('Qué pasó', 'Bombeo: ya está remitido a mano en Zomatik', 'NP', v_s.np_numero, 'Remito', v_numero,
            'Día del bombeo', to_char(v_s.dia, 'DD/MM/YYYY'), 'Antes', v_s.estado || coalesce(' (' || v_s.remito_numero || ')', ''), 'Motivo', v_motivo)));
  RETURN jsonb_build_object('id', v_s.id, 'remito', v_numero);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.zomatik_servicio_a_mano(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_servicio_a_mano(jsonb) TO service_role;

-- ── Anular un remito del bombeo para revisar (solo gerencial): 'revisar' / 'error' / 'a_mano' sin número → 'no_va' ─
-- Entrada: fila_id, motivo, confirmado_sin_remito, usuario, gerencial. Con el número guardado en un paso de Grabar (en
-- duda: el remito pudo quedar en Zomatik) exige confirmado_sin_remito («Ya revisé en Zomatik: ese remito no existe»).
CREATE OR REPLACE FUNCTION public.zomatik_servicio_anular(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_usuario  text := coalesce(nullif(btrim(coalesce(p->>'usuario', '')), ''), 'sistema'); -- lo pone el servidor (sesión)
  v_id       uuid := nullif(p->>'fila_id', '')::uuid;
  v_motivo   text := nullif(btrim(coalesce(p->>'motivo', '')), '');
  v_sin_rm   boolean := coalesce(nullif(p->>'confirmado_sin_remito', '')::boolean, false);
  v_gerencial boolean := coalesce(nullif(p->>'gerencial', '')::boolean, false); -- lo dice el servidor (tipo de la sesión)
  v_s        public.zomatik_remito_servicio;
  v_en_duda  boolean := false;
BEGIN
  IF NOT v_gerencial THEN
    RAISE EXCEPTION 'Solo un gerencial puede anular un remito del bombeo.' USING ERRCODE = '42501';
  END IF;
  IF length(regexp_replace(coalesce(v_motivo, ''), '\s', '', 'g')) < 5 THEN
    RAISE EXCEPTION 'Escribí el motivo (al menos 5 letras).';
  END IF;
  SELECT * INTO v_s FROM zomatik_remito_servicio WHERE id = v_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El remito del bombeo no existe. Actualizá la pantalla.';
  END IF;
  IF NOT (v_s.estado IN ('revisar', 'error') OR (v_s.estado = 'a_mano' AND v_s.remito_numero IS NULL)) THEN
    RAISE EXCEPTION 'Este remito del bombeo no está para revisar (está %).', v_s.estado;
  END IF;
  IF v_s.remito_numero IS NOT NULL AND v_s.paso IN ('grabar_remito', 'verificar_remito', 'buscar_remito') THEN
    IF NOT v_sin_rm THEN
      RAISE EXCEPTION 'Puede estar remitido en Zomatik (%): se cortó o falló al grabar. Revisalo en Zomatik: si no existe, confirmalo; si está hecho, marcalo «Ya está remitido a mano».', v_s.remito_numero;
    END IF;
    v_en_duda := true;
  END IF;
  UPDATE zomatik_remito_servicio
     SET estado = 'no_va', motivo = v_motivo, proximo_intento = NULL, en_curso_desde = NULL, updated_at = now()
   WHERE id = v_s.id;
  INSERT INTO activity_log (user_name, action, entity, entity_id, reference, plant_id, details)
  VALUES (v_usuario, 'borrar', 'zomatik_np', v_s.scheduled_dispatch_id::text, v_s.np_numero, v_s.plant_id,
          jsonb_strip_nulls(jsonb_build_object('Qué pasó', 'Bombeo: remito anulado (no se remite)', 'NP', v_s.np_numero,
            'Día del bombeo', to_char(v_s.dia, 'DD/MM/YYYY'), 'Antes', v_s.estado, 'Motivo', v_motivo,
            'Remito', CASE WHEN v_en_duda THEN 'Confirmado por un gerencial: el remito ' || v_s.remito_numero || ' no existe en Zomatik' END)));
  RETURN jsonb_build_object('id', v_s.id);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.zomatik_servicio_anular(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_servicio_anular(jsonb) TO service_role;

COMMIT;
