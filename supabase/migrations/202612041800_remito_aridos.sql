-- Zomatik · NP de áridos, fase 2: el remito en Zomatik de cada salida (sin OF) — SIN APLICAR (la corre Bautista después
-- de que el revisor apruebe, junto con el deploy). Va DESPUÉS de 202612031500_np_aridos.sql. Se puede correr dos veces.
--
-- Especificación: docs/specs/2026-12-03-np-aridos.md (sección 9).
-- Sin esta migración el código anda igual: las salidas no se remiten (como en la fase 1) y la pantalla no muestra el
-- estado del remito. La llave `zomatik_np_config.remitir_aridos_activo` ya existe (fase 1) y sigue APAGADA.
-- Va entera en una transacción (BEGIN … COMMIT): para probarla antes, cambiar el COMMIT del final por ROLLBACK.
--
-- Qué cambia (se agrega; no se borra ningún dato):
--   zomatik_np_arido.remitos_previos   los remitos que la NP ya tenía en Zomatik cuando se trajo (no son "a mano" de una
--                         salida). Nulo en las NP traídas antes de esta migración (no se sabe: cualquier remito que no sea
--                         del sistema frena el robot, `a_mano`).
--   zomatik_np_arido_salida.remito_*   el remito de cada salida: estado (pendiente|generando|ok|revisar|error|a_mano|
--                         no_va), paso, mensaje, marca (ÚNICA, va en las observaciones antes de grabar), comprobante (7 RM /
--                         19 RM2), número y código del remito, intentos, próximo intento, en curso desde, ok_at, sin_stock
--                         (contador) y precio_control (ok|distinto|sin_control).
--   registrar_salida_arido: con las dos llaves de la planta (aridos_activo y remitir_aridos_activo) la salida nace
--                         'pendiente' con su marca; si no, 'no_va' (como la fase 1).
--   anular_salida_arido:  con el remito 'ok' o 'generando' (o cortado al grabar) no se anula: hay que anular el remito en
--                         Zomatik. Pendiente / error / revisar → 'no_va' (sale de la cola).
--   zomatik_np_arido_registrar: guarda `remitos_previos`.
--   zomatik_arido_remito_tomar: toma una salida para el robot (atómica), solo el servidor.
--   PERMISOS (corregido el 08/12): en producción NO existen las funciones rebucret_* (la migración 202611241900 de
--   seguridad no está aplicada). Ninguna función de áridos las usa: todas son SOLO del servidor (clave de servicio,
--   REVOKE a anon y authenticated) y la ruta /api/zomatik/np-aridos controla el permiso (exigirSesion + puedeCon), manda
--   el usuario de la sesión (`usuario`) y si es gerencial (`gerencial`). Esta migración REEMPLAZA también
--   registrar_salida_arido y anular_salida_arido de la fase 1 (ya aplicada con llamadas a rebucret_*, que fallan al
--   ejecutarse) y les saca el permiso a authenticated.
--   Salida en duda (revisión del 04/12): una salida 'error' / 'revisar' con el número guardado en un paso de Grabar puede
--                         tener el remito en Zomatik. Solo un GERENCIAL la destraba, después de mirar Zomatik:
--                         · anular_salida_arido con `confirmado_sin_remito` («Ya revisé en Zomatik: ese remito no existe»)
--                           y motivo (va a Actividad);
--                         · remito_arido_a_mano («Ya está remitido a mano», con el número y motivo): la salida queda
--                           'a_mano' con ese número, SIN anular (el stock no se toca).
--
-- Qué pasa con los datos ya cargados:
--   zomatik_np_arido_salida: TODAS las salidas que existen quedan 'no_va' (el DEFAULT de la columna nueva): nunca se
--               remiten solas. Las que administración ya remitió a mano no se tocan.
--   zomatik_np_arido: remitos_previos queda nulo en las NP que existen.
--   zomatik_np_config: no cambia (remitir_aridos_activo sigue en false).

SET lock_timeout = '3s';
SET statement_timeout = '60s';

BEGIN;

ALTER TABLE public.zomatik_np_arido ADD COLUMN IF NOT EXISTS remitos_previos text[];
COMMENT ON COLUMN public.zomatik_np_arido.remitos_previos IS 'Zomatik: remitos que la NP ya tenía al traerla ("RM2 0099-…"). Nulo = NP traída antes de la fase 2 (no se sabe).';

ALTER TABLE public.zomatik_np_arido_salida ADD COLUMN IF NOT EXISTS remito_estado text NOT NULL DEFAULT 'no_va';
ALTER TABLE public.zomatik_np_arido_salida ADD COLUMN IF NOT EXISTS paso text;
ALTER TABLE public.zomatik_np_arido_salida ADD COLUMN IF NOT EXISTS mensaje text;
ALTER TABLE public.zomatik_np_arido_salida ADD COLUMN IF NOT EXISTS marca text;
ALTER TABLE public.zomatik_np_arido_salida ADD COLUMN IF NOT EXISTS comprobante text;
ALTER TABLE public.zomatik_np_arido_salida ADD COLUMN IF NOT EXISTS remito_numero text;
ALTER TABLE public.zomatik_np_arido_salida ADD COLUMN IF NOT EXISTS remito_codigo integer;
ALTER TABLE public.zomatik_np_arido_salida ADD COLUMN IF NOT EXISTS intentos integer NOT NULL DEFAULT 0;
ALTER TABLE public.zomatik_np_arido_salida ADD COLUMN IF NOT EXISTS proximo_intento timestamptz;
ALTER TABLE public.zomatik_np_arido_salida ADD COLUMN IF NOT EXISTS en_curso_desde timestamptz;
ALTER TABLE public.zomatik_np_arido_salida ADD COLUMN IF NOT EXISTS ok_at timestamptz;
ALTER TABLE public.zomatik_np_arido_salida ADD COLUMN IF NOT EXISTS sin_stock integer NOT NULL DEFAULT 0;
ALTER TABLE public.zomatik_np_arido_salida ADD COLUMN IF NOT EXISTS precio_control text;
ALTER TABLE public.zomatik_np_arido_salida ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_arido_salida_remito_estado_check' AND conrelid = 'public.zomatik_np_arido_salida'::regclass) THEN
    ALTER TABLE public.zomatik_np_arido_salida ADD CONSTRAINT zomatik_np_arido_salida_remito_estado_check
      CHECK (remito_estado IN ('pendiente', 'generando', 'ok', 'revisar', 'error', 'a_mano', 'no_va'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_arido_salida_comprobante_check' AND conrelid = 'public.zomatik_np_arido_salida'::regclass) THEN
    ALTER TABLE public.zomatik_np_arido_salida ADD CONSTRAINT zomatik_np_arido_salida_comprobante_check CHECK (comprobante IS NULL OR comprobante IN ('7', '19'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_arido_salida_precio_control_check' AND conrelid = 'public.zomatik_np_arido_salida'::regclass) THEN
    ALTER TABLE public.zomatik_np_arido_salida ADD CONSTRAINT zomatik_np_arido_salida_precio_control_check CHECK (precio_control IS NULL OR precio_control IN ('ok', 'distinto', 'sin_control'));
  END IF;
END;
$$;
CREATE UNIQUE INDEX IF NOT EXISTS zomatik_np_arido_salida_marca_key ON public.zomatik_np_arido_salida (marca) WHERE marca IS NOT NULL;
CREATE INDEX IF NOT EXISTS zomatik_np_arido_salida_remito_idx ON public.zomatik_np_arido_salida (remito_estado, proximo_intento);
COMMENT ON COLUMN public.zomatik_np_arido_salida.remito_estado IS 'Zomatik: remito de la salida (fase 2). no_va = no se remite (llave apagada o anulada); a_mano = la NP tenía un remito que no hizo el sistema.';
COMMENT ON COLUMN public.zomatik_np_arido_salida.marca IS 'Zomatik: "Sistema Rebucret - arido <id> - NP …", en las observaciones del remito. Se guarda al crear la salida, antes de grabar nada.';

-- ── Registrar la NP traída (fase 1) + los remitos que ya tenía ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.zomatik_np_arido_registrar(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_codigo integer := nullif(p->>'zomatik_codigo', '')::integer;
BEGIN
  IF v_codigo IS NULL OR jsonb_typeof(p->'renglones') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'renglones') = 0 THEN
    RAISE EXCEPTION 'Faltan datos de la NP de áridos';
  END IF;
  INSERT INTO zomatik_np_arido (plant_id, client_id, cliente_zomatik, cliente_nombre, numero, zomatik_codigo, tipo, proyecto_codigo, fecha_zomatik, created_by, remitos_previos)
  VALUES ((p->>'plant_id')::uuid, nullif(p->>'client_id', '')::uuid, nullif(p->>'cliente_zomatik', '')::integer, nullif(p->>'cliente_nombre', ''),
          p->>'numero', v_codigo, p->>'tipo', nullif(p->>'proyecto_codigo', '')::integer, nullif(p->>'fecha_zomatik', '')::date, nullif(p->>'created_by', ''),
          CASE WHEN jsonb_typeof(p->'remitos_previos') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p->'remitos_previos')) END)
  ON CONFLICT (zomatik_codigo) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM zomatik_np_arido WHERE zomatik_codigo = v_codigo;
    RETURN jsonb_build_object('id', v_id, 'ya', true);
  END IF;
  INSERT INTO zomatik_np_arido_renglon (np_id, articulo_codigo, articulo_nombre, material_id, toneladas, precio_t, precio_leido_at)
  SELECT v_id, (x->>'articulo_codigo')::integer, x->>'articulo_nombre', (x->>'material_id')::uuid, (x->>'toneladas')::numeric,
         nullif(x->>'precio_t', '')::numeric, CASE WHEN nullif(x->>'precio_t', '') IS NULL THEN NULL ELSE now() END
    FROM jsonb_array_elements(p->'renglones') x;
  RETURN jsonb_build_object('id', v_id, 'ya', false);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.zomatik_np_arido_registrar(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_np_arido_registrar(jsonb) TO service_role;

-- ── Salida de áridos contra la NP: la de la fase 1 + el remito (sección 6.1 paso 5 y 9.3) ───────────────────────
CREATE OR REPLACE FUNCTION public.registrar_salida_arido(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_usuario    text := coalesce(nullif(btrim(coalesce(p->>'usuario', '')), ''), 'sistema'); -- lo pone el servidor (sesión)
  v_np_id      uuid := nullif(p->>'np_id', '')::uuid;
  v_plant_id   uuid := nullif(p->>'plant_id', '')::uuid;
  v_fecha      date := coalesce(nullif(p->>'fecha', '')::date, (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date);
  v_patente    text := nullif(upper(btrim(coalesce(p->>'patente', ''))), '');
  v_notes      text := nullif(btrim(coalesce(p->>'notes', '')), '');
  v_created_by text := nullif(btrim(coalesce(p->>'created_by', '')), '');
  v_confirmado boolean := coalesce(nullif(p->>'supera_confirmado', '')::boolean, false);
  v_renglones  jsonb := p->'renglones';
  v_np         public.zomatik_np_arido;
  v_supera     boolean := false;
  v_remitir    boolean := false;
  v_id         uuid;
  v_salida     uuid := gen_random_uuid();
  v_kg         numeric;
  v_mover      jsonb := '{}'::jsonb;
  v_detalle    text[] := ARRAY[]::text[];
  r            record;
BEGIN
  IF v_np_id IS NULL OR v_plant_id IS NULL THEN
    RAISE EXCEPTION 'Faltan datos de la salida';
  END IF;
  SELECT * INTO v_np FROM zomatik_np_arido WHERE id = v_np_id FOR UPDATE;
  IF NOT FOUND OR v_np.estado <> 'ok' THEN
    RAISE EXCEPTION 'La NP ya no está abierta. Actualizá la pantalla.';
  END IF;
  IF v_np.plant_id <> v_plant_id THEN
    RAISE EXCEPTION 'La NP es de otra planta.';
  END IF;
  IF v_notes IS NULL THEN
    RAISE EXCEPTION 'Las observaciones son obligatorias para el despacho por árido';
  END IF;
  IF jsonb_typeof(v_renglones) IS DISTINCT FROM 'array' OR jsonb_array_length(v_renglones) = 0 THEN
    RAISE EXCEPTION 'Cargá cuántas toneladas salieron.';
  END IF;
  IF (SELECT count(DISTINCT x->>'renglon_id') FROM jsonb_array_elements(v_renglones) x) <> jsonb_array_length(v_renglones) THEN
    RAISE EXCEPTION 'Hay un material repetido en la salida.';
  END IF;

  FOR r IN
    SELECT e.t, g.id AS renglon_id, g.toneladas AS t_np, m.name AS material, m.plant_id AS m_plant,
           coalesce((SELECT sum(sr.kg) FROM zomatik_np_arido_salida_renglon sr JOIN zomatik_np_arido_salida s ON s.id = sr.salida_id
                      WHERE sr.renglon_id = g.id AND s.anulada_at IS NULL), 0) / 1000.0 AS salio
      FROM (SELECT nullif(x->>'renglon_id', '')::uuid AS rid, nullif(x->>'toneladas', '')::numeric AS t
              FROM jsonb_array_elements(v_renglones) x) e
      LEFT JOIN zomatik_np_arido_renglon g ON g.id = e.rid AND g.np_id = v_np.id
      LEFT JOIN materials m ON m.id = g.material_id
  LOOP
    IF r.renglon_id IS NULL THEN
      RAISE EXCEPTION 'Un material no es de esta NP. Actualizá la pantalla.';
    END IF;
    IF r.t IS NULL OR r.t <= 0 THEN
      RAISE EXCEPTION 'Las toneladas de cada material tienen que ser mayores a 0.';
    END IF;
    IF r.t > 100 THEN
      RAISE EXCEPTION 'Más de 100 t de % en una salida: revisá el número.', r.material;
    END IF;
    IF r.m_plant IS DISTINCT FROM v_plant_id THEN
      RAISE EXCEPTION 'El material % no es de esta planta.', r.material;
    END IF;
    IF r.salio + r.t > r.t_np + 0.001 THEN
      v_supera := true;
    END IF;
  END LOOP;
  IF v_supera AND NOT v_confirmado THEN
    RAISE EXCEPTION 'SUPERA_NP: la salida supera lo que queda en la NP.';
  END IF;

  -- El remito en Zomatik (fase 2): solo con las dos llaves de la planta
  SELECT coalesce(c.aridos_activo AND c.remitir_aridos_activo, false) INTO v_remitir FROM zomatik_np_config c WHERE c.plant_id = v_plant_id;
  v_remitir := coalesce(v_remitir, false);

  INSERT INTO manual_material_withdrawals (withdrawal_date, plant_id, observations)
  VALUES (v_fecha, v_plant_id, v_notes)
  RETURNING id INTO v_id;
  INSERT INTO zomatik_np_arido_salida (id, withdrawal_id, np_id, plant_id, fecha, patente, supera_np, created_by,
                                       remito_estado, marca, comprobante, proximo_intento)
  VALUES (v_salida, v_id, v_np.id, v_plant_id, v_fecha, v_patente, v_supera, coalesce(v_created_by, nullif(v_usuario, '')),
          CASE WHEN v_remitir THEN 'pendiente' ELSE 'no_va' END,
          'Sistema Rebucret - arido ' || left(replace(v_salida::text, '-', ''), 8) || ' - ' || v_np.numero,
          CASE WHEN v_np.numero LIKE 'NP2 %' THEN '19' ELSE '7' END,
          CASE WHEN v_remitir THEN now() END);
  FOR r IN
    SELECT nullif(x->>'toneladas', '')::numeric AS t, g.id AS renglon_id, g.precio_t, m.id AS mid, m.name AS material, m.descuenta_stock
      FROM jsonb_array_elements(v_renglones) x
      JOIN zomatik_np_arido_renglon g ON g.id = nullif(x->>'renglon_id', '')::uuid AND g.np_id = v_np.id
      JOIN materials m ON m.id = g.material_id
     ORDER BY m.id
  LOOP
    v_kg := round(r.t * 1000, 2);
    INSERT INTO manual_withdrawal_items (withdrawal_id, material_id, quantity_kg) VALUES (v_id, r.mid, v_kg);
    IF r.descuenta_stock THEN
      v_mover := public._sumar_kg(v_mover, r.mid, v_kg);
    END IF;
    INSERT INTO stock_movements (material_id, movement_type, quantity_kg, reference_type, reference_id, movement_date, notes)
    VALUES (r.mid, 'consumo', v_kg, 'manual_withdrawal', v_id, v_fecha, 'Venta ' || v_np.numero || ': ' || v_notes);
    INSERT INTO zomatik_np_arido_salida_renglon (salida_id, renglon_id, kg, precio_t) VALUES (v_salida, r.renglon_id, v_kg, r.precio_t);
    v_detalle := v_detalle || (r.material || ' ' || replace(rtrim(to_char(r.t, 'FM999990.99'), '.'), '.', ',') || ' t');
  END LOOP;
  PERFORM public._mover_stock(v_mover);

  INSERT INTO activity_log (user_name, action, entity, entity_id, reference, plant_id, details)
  VALUES (v_usuario, 'crear', 'despacho', v_id::text, v_np.numero, v_plant_id,
          jsonb_strip_nulls(jsonb_build_object(
            'Qué pasó', 'Salida de áridos con NP', 'NP', v_np.numero, 'Cliente', v_np.cliente_nombre,
            'Materiales', array_to_string(v_detalle, ' · '), 'Patente', v_patente, 'Observaciones', v_notes,
            'Supera la NP', CASE WHEN v_supera THEN 'Sí' END,
            'Remito en Zomatik', CASE WHEN v_remitir THEN 'Lo hace el sistema' END)));
  RETURN jsonb_build_object('salida_id', v_salida, 'withdrawal_id', v_id, 'supera', v_supera, 'remitir', v_remitir);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.registrar_salida_arido(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_salida_arido(jsonb) TO service_role;

-- Una versión anterior de este archivo creaba _arido_es_gerencial() (con funciones que en producción no existen): no va.
DROP FUNCTION IF EXISTS public._arido_es_gerencial();

-- ── Anular una salida: la de la fase 1 (con el recuento) + el remito (sección 6.2 y 9.5) ───────────────────────
CREATE OR REPLACE FUNCTION public.anular_salida_arido(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_usuario  text := coalesce(nullif(btrim(coalesce(p->>'usuario', '')), ''), 'sistema'); -- lo pone el servidor (sesión)
  v_id       uuid := nullif(p->>'salida_id', '')::uuid;
  v_motivo   text := nullif(btrim(coalesce(p->>'motivo', '')), '');
  v_s        public.zomatik_np_arido_salida;
  v_numero   text;
  v_dia      date := (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
  v_mover    jsonb := '{}'::jsonb;
  v_detalle  text[] := ARRAY[]::text[];
  v_sin      text[] := ARRAY[]::text[];
  v_ancla    timestamptz;
  v_nota     text;
  v_sin_rm   boolean := coalesce(nullif(p->>'confirmado_sin_remito', '')::boolean, false);
  v_gerencial boolean := coalesce(nullif(p->>'gerencial', '')::boolean, false); -- lo dice el servidor (tipo de la sesión)
  v_en_duda  boolean := false;
  r          record;
BEGIN
  IF length(regexp_replace(coalesce(v_motivo, ''), '\s', '', 'g')) < 5 THEN
    RAISE EXCEPTION 'Escribí el motivo (al menos 5 letras).';
  END IF;
  SELECT * INTO v_s FROM zomatik_np_arido_salida WHERE id = v_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La salida no existe. Actualizá la pantalla.';
  END IF;
  IF v_s.anulada_at IS NOT NULL THEN
    RAISE EXCEPTION 'La salida ya está anulada.';
  END IF;
  -- Remitida (o remitiéndose) en Zomatik: no se anula desde el sistema
  IF v_s.remito_estado IN ('ok', 'generando') THEN
    RAISE EXCEPTION 'Ya está remitida en Zomatik%: anulá el remito en Zomatik y avisale a un gerencial.', coalesce(' (' || v_s.remito_numero || ')', '');
  END IF;
  -- Marcada «Ya está remitido a mano» con el número: tampoco (el remito existe)
  IF v_s.remito_estado = 'a_mano' AND v_s.remito_numero IS NOT NULL THEN
    RAISE EXCEPTION 'Está remitida a mano en Zomatik (%): anulá ese remito en Zomatik y avisale a un gerencial.', v_s.remito_numero;
  END IF;
  IF v_s.remito_numero IS NOT NULL AND v_s.paso IN ('grabar_remito', 'verificar_remito', 'buscar_remito') THEN
    -- En duda: el remito pudo quedar en Zomatik. Solo un gerencial, confirmando que lo revisó y que NO existe
    -- ('pendiente' no: el robot la está por buscar)
    IF NOT v_sin_rm OR v_s.remito_estado NOT IN ('error', 'revisar') THEN
      RAISE EXCEPTION 'Puede estar remitida en Zomatik (%): se cortó o falló al grabar el remito. Revisala en Zomatik: si el remito no existe, un gerencial la puede anular confirmándolo; si está hecho a mano, marcala «Ya está remitido a mano».', v_s.remito_numero;
    END IF;
    IF NOT v_gerencial THEN
      RAISE EXCEPTION 'Solo un gerencial puede anular una salida con el remito en duda.' USING ERRCODE = '42501';
    END IF;
    v_en_duda := true;
  END IF;
  SELECT numero INTO v_numero FROM zomatik_np_arido WHERE id = v_s.np_id;
  FOR r IN
    SELECT sr.kg, m.id AS mid, m.name AS material, m.descuenta_stock
      FROM zomatik_np_arido_salida_renglon sr
      JOIN zomatik_np_arido_renglon g ON g.id = sr.renglon_id
      JOIN materials m ON m.id = g.material_id
     WHERE sr.salida_id = v_s.id
     ORDER BY m.id
  LOOP
    v_nota := 'Anulada la venta ' || coalesce(v_numero, '') || ': ' || v_motivo;
    v_ancla := public._ancla_stock(r.mid, v_s.created_at);
    IF v_ancla IS NOT NULL THEN
      INSERT INTO stock_movements (material_id, movement_type, quantity_kg, reference_type, reference_id, movement_date, notes)
      VALUES (r.mid, 'consumo', 0, 'manual_withdrawal', v_s.withdrawal_id, v_dia,
              v_nota || ' · no se devuelve stock: recuento posterior a la salida ('
                     || to_char(v_ancla AT TIME ZONE 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY') || '); ' || r.kg || ' kg sin mover');
      v_sin := v_sin || r.material;
    ELSE
      INSERT INTO stock_movements (material_id, movement_type, quantity_kg, reference_type, reference_id, movement_date, notes)
      VALUES (r.mid, 'consumo', -r.kg, 'manual_withdrawal', v_s.withdrawal_id, v_dia, v_nota);
      IF r.descuenta_stock THEN
        v_mover := public._sumar_kg(v_mover, r.mid, -r.kg);
      END IF;
    END IF;
    v_detalle := v_detalle || (r.material || ' ' || replace(rtrim(to_char(r.kg / 1000.0, 'FM999990.99'), '.'), '.', ',') || ' t');
  END LOOP;
  PERFORM public._mover_stock(v_mover);
  UPDATE zomatik_np_arido_salida
     SET anulada_at = now(), anulada_por = v_usuario, anulada_motivo = v_motivo,
         remito_estado = CASE WHEN remito_estado IN ('pendiente', 'error', 'revisar') THEN 'no_va' ELSE remito_estado END,
         proximo_intento = NULL, updated_at = now()
   WHERE id = v_s.id;
  UPDATE manual_material_withdrawals SET anulada_at = now(), anulada_por = v_usuario, anulada_motivo = v_motivo, updated_at = now() WHERE id = v_s.withdrawal_id;
  INSERT INTO activity_log (user_name, action, entity, entity_id, reference, plant_id, details)
  VALUES (v_usuario, 'borrar', 'despacho', v_s.withdrawal_id::text, v_numero, v_s.plant_id,
          jsonb_strip_nulls(jsonb_build_object('Qué pasó', 'Salida de áridos anulada', 'NP', v_numero, 'Materiales', array_to_string(v_detalle, ' · '), 'Motivo', v_motivo,
            'No se devuelve stock (recuento posterior)', CASE WHEN cardinality(v_sin) > 0 THEN array_to_string(v_sin, ', ') END,
            'Remito', CASE WHEN v_en_duda THEN 'Confirmado por un gerencial: el remito ' || v_s.remito_numero || ' no existe en Zomatik'
                           WHEN v_s.remito_estado IN ('pendiente', 'error', 'revisar') THEN 'No se remite (sale de la cola)' END)));
  RETURN jsonb_build_object('salida_id', v_s.id, 'withdrawal_id', v_s.withdrawal_id, 'sin_devolver', to_jsonb(v_sin));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.anular_salida_arido(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.anular_salida_arido(jsonb) TO service_role;

-- ── «Ya está remitido a mano» (revisión del 04/12): la salida queda 'a_mano' con el número, SIN anular ──────────
-- Entrada: salida_id, numero ("RM2 0099-00002761"), motivo (al menos 5 letras), usuario. Solo un gerencial y solo una
-- salida que el robot no está trabajando ('error' o 'revisar'; también 'pendiente' sin Grabar en curso). El número
-- cuenta como remito conocido de la NP para las otras salidas. El stock no se toca.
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
  IF v_s.remito_estado NOT IN ('error', 'revisar', 'pendiente') THEN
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

-- ── Tomar una salida para el robot (atómica): desde los estados pedidos, o 'generando' colgada hace más de 3 min ──
CREATE OR REPLACE FUNCTION public.zomatik_arido_remito_tomar(p_id uuid, p_desde text[])
RETURNS TABLE (salida_id uuid, estado_anterior text, paso_anterior text)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v record;
BEGIN
  SELECT s.id, s.remito_estado, s.paso, s.en_curso_desde, s.anulada_at INTO v FROM zomatik_np_arido_salida s WHERE s.id = p_id FOR UPDATE;
  IF NOT FOUND OR v.anulada_at IS NOT NULL THEN
    RETURN;
  END IF;
  IF NOT (v.remito_estado = ANY (p_desde) OR (v.remito_estado = 'generando' AND v.en_curso_desde < now() - interval '3 minutes')) THEN
    RETURN;
  END IF;
  UPDATE zomatik_np_arido_salida SET remito_estado = 'generando', en_curso_desde = now(), intentos = intentos + 1, updated_at = now() WHERE id = p_id;
  salida_id := p_id;
  estado_anterior := v.remito_estado;
  paso_anterior := v.paso;
  RETURN NEXT;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.zomatik_arido_remito_tomar(uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_arido_remito_tomar(uuid, text[]) TO service_role;

COMMIT;
