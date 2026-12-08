-- Zomatik · NP de áridos, fase 1: traer la NP, vínculo material ↔ artículo por planta y salida de stock contra la NP —
-- SIN APLICAR (la corre Bautista después de que el revisor apruebe, junto con el deploy). Se puede correr dos veces.
--
-- Especificación: docs/specs/2026-12-03-np-aridos.md (secciones 6 y 7).
-- Sin esta migración el código anda igual: «Despacho por árido» → «Ingreso manual» queda como hoy (el bloque de la NP
-- no aparece) y «Traer NP» del pedido da el texto de siempre.
-- Va entera en una transacción (BEGIN … COMMIT): para probarla antes, cambiar el COMMIT del final por ROLLBACK.
--
-- Qué cambia (se agrega; no se borra ningún dato):
--   materials.zomatik_articulo_codigo   artículo de Zomatik del material, UNO por material y planta (índice único por
--                         planta). Vacío = sin vincular.
--   zomatik_np_config.aridos_activo        llave por planta: traer NP de áridos y salidas con NP. APAGADA.
--   zomatik_np_config.remitir_aridos_activo llave de la fase 2 (remito en Zomatik). APAGADA; en la fase 1 no se usa.
--   zomatik_np_arido / zomatik_np_arido_renglon   la NP traída y sus renglones (material, t y precio NETO por t).
--   zomatik_np_arido_salida / _salida_renglon     cada salida contra la NP (kg y precio copiado).
--   manual_material_withdrawals.anulada_at/por/motivo   para anular una salida.
--   Funciones: zomatik_np_arido_registrar, registrar_salida_arido y anular_salida_arido, SOLO el servidor (clave de
--   servicio): el permiso lo controla la ruta /api/zomatik/np-aridos (exigirSesion + puedeCon) y el usuario lo manda ella.
--   (Corregido el 08/12: esta migración ya estaba aplicada con un control `rebucret_exigir` que en producción no existe; la
--   202612041800 reemplaza estas funciones con esta forma. Ver la spec, sección 17.1, desvío 12.)
--
-- Qué pasa con los datos ya cargados:
--   materials: la columna queda vacía en todos; nada cambia hasta vincular. El índice único no choca (todo NULL).
--   manual_material_withdrawals: las salidas de siempre quedan con anulada_* en NULL y sin NP. El «Ingreso manual» sin
--               NP sigue idéntico (registrar_despacho no se toca).
--   zomatik_np_config: las dos llaves quedan en false en Canning y Hudson: no se ve nada hasta prenderlas.
--   Las cuatro tablas nuevas arrancan vacías. zomatik_np, registrar_despacho y Z1 no cambian.
--   Precios: solo en las tablas nuevas, que el navegador no puede leer (RLS prendida y sin reglas); los lee el servidor
--   y los muestra solo a quien tiene precios_np.editar. Actividad no lleva montos.

SET lock_timeout = '3s';
SET statement_timeout = '60s';

BEGIN;

-- ── Vínculo material ↔ artículo (D2) ─────────────────────────────────────────────────────────────────────────
ALTER TABLE public.materials ADD COLUMN IF NOT EXISTS zomatik_articulo_codigo integer;
CREATE UNIQUE INDEX IF NOT EXISTS materials_zomatik_articulo_planta_key
  ON public.materials (plant_id, zomatik_articulo_codigo) WHERE zomatik_articulo_codigo IS NOT NULL;
COMMENT ON COLUMN public.materials.zomatik_articulo_codigo IS 'Zomatik: código visible del artículo (línea MP Áridos) de este material en esta planta. Uno por planta. Vacío = sin vincular (spec 2026-12-03-np-aridos).';

-- ── Llaves (D10) ─────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS aridos_activo boolean NOT NULL DEFAULT false;
ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS remitir_aridos_activo boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.zomatik_np_config.aridos_activo IS 'Zomatik: llave de la NP de áridos (traer y salidas con NP) en la planta. false = Ingreso manual como siempre.';
COMMENT ON COLUMN public.zomatik_np_config.remitir_aridos_activo IS 'Zomatik: llave del remito de cada salida de áridos (fase 2). false = no se remite.';

-- ── La NP de áridos ──────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.zomatik_np_arido (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plant_id uuid NOT NULL REFERENCES public.plants(id),
  client_id uuid REFERENCES public.clients(id),
  cliente_zomatik integer,
  cliente_nombre text,
  numero text NOT NULL,
  zomatik_codigo integer NOT NULL UNIQUE,
  sucursal text NOT NULL DEFAULT '18',
  tipo text NOT NULL CHECK (tipo IN ('nueva', 'proyecto')),
  proyecto_codigo integer,
  origen text NOT NULL DEFAULT 'traida' CHECK (origen IN ('traida', 'sistema')),
  marca text UNIQUE,                                   -- solo las que genere el sistema (fase 3)
  fecha_zomatik date,
  estado text NOT NULL DEFAULT 'ok' CHECK (estado IN ('ok', 'cerrada', 'anulada')),
  cerrada_por text,
  cerrada_at timestamptz,
  cerrada_motivo text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS zomatik_np_arido_planta_idx ON public.zomatik_np_arido (plant_id, estado);
CREATE INDEX IF NOT EXISTS zomatik_np_arido_numero_idx ON public.zomatik_np_arido (numero);
COMMENT ON TABLE public.zomatik_np_arido IS 'Zomatik: NP de áridos (arena y piedra) traída de Zomatik. Solo la usa el servidor (spec 2026-12-03-np-aridos).';

CREATE TABLE IF NOT EXISTS public.zomatik_np_arido_renglon (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  np_id uuid NOT NULL REFERENCES public.zomatik_np_arido(id) ON DELETE CASCADE,
  articulo_codigo integer NOT NULL,
  articulo_nombre text NOT NULL,
  material_id uuid NOT NULL REFERENCES public.materials(id),
  toneladas numeric(12,3) NOT NULL CHECK (toneladas > 0),
  precio_t numeric(14,3),                              -- NETO (sin IVA) por t, del renglón de la NP (montos: solo servidor)
  precio_leido_at timestamptz,
  UNIQUE (np_id, articulo_codigo)
);
COMMENT ON COLUMN public.zomatik_np_arido_renglon.precio_t IS 'Zomatik: precio NETO (sin IVA) por t del renglón de la NP (campo costo<id>). Lo ve solo quien tiene precios_np.editar.';

-- ── La salida contra la NP (la fase 2 le suma las columnas del remito) ─────────────────────────────────────────
ALTER TABLE public.manual_material_withdrawals ADD COLUMN IF NOT EXISTS anulada_at timestamptz;
ALTER TABLE public.manual_material_withdrawals ADD COLUMN IF NOT EXISTS anulada_por text;
ALTER TABLE public.manual_material_withdrawals ADD COLUMN IF NOT EXISTS anulada_motivo text;

CREATE TABLE IF NOT EXISTS public.zomatik_np_arido_salida (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  withdrawal_id uuid NOT NULL UNIQUE REFERENCES public.manual_material_withdrawals(id),
  np_id uuid NOT NULL REFERENCES public.zomatik_np_arido(id),
  plant_id uuid NOT NULL REFERENCES public.plants(id),
  fecha date NOT NULL,
  patente text,
  supera_np boolean NOT NULL DEFAULT false,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  anulada_at timestamptz,
  anulada_por text,
  anulada_motivo text
);
CREATE INDEX IF NOT EXISTS zomatik_np_arido_salida_np_idx ON public.zomatik_np_arido_salida (np_id);

CREATE TABLE IF NOT EXISTS public.zomatik_np_arido_salida_renglon (
  salida_id uuid NOT NULL REFERENCES public.zomatik_np_arido_salida(id) ON DELETE CASCADE,
  renglon_id uuid NOT NULL REFERENCES public.zomatik_np_arido_renglon(id),
  kg numeric(12,2) NOT NULL CHECK (kg > 0),
  precio_t numeric(14,3),
  PRIMARY KEY (salida_id, renglon_id)
);

-- ── Solo el servidor y las funciones (hay montos adentro): RLS prendida y ninguna regla ─────────────────────────
ALTER TABLE public.zomatik_np_arido ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zomatik_np_arido_renglon ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zomatik_np_arido_salida ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zomatik_np_arido_salida_renglon ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.zomatik_np_arido FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.zomatik_np_arido_renglon FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.zomatik_np_arido_salida FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.zomatik_np_arido_salida_renglon FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.zomatik_np_arido TO service_role;
GRANT ALL ON TABLE public.zomatik_np_arido_renglon TO service_role;
GRANT ALL ON TABLE public.zomatik_np_arido_salida TO service_role;
GRANT ALL ON TABLE public.zomatik_np_arido_salida_renglon TO service_role;

-- ── Registrar la NP traída y sus renglones (solo el servidor, sección 5.2 paso 10) ─────────────────────────────
-- Entrada: plant_id, client_id?, cliente_zomatik?, cliente_nombre?, numero, zomatik_codigo, tipo, proyecto_codigo?,
--   fecha_zomatik?, created_by, renglones [{ articulo_codigo, articulo_nombre, material_id, toneladas, precio_t? }].
-- Atómica. Si otro la trajo en el medio (mismo zomatik_codigo), no inserta nada y devuelve esa: { id, ya: true }.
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
  INSERT INTO zomatik_np_arido (plant_id, client_id, cliente_zomatik, cliente_nombre, numero, zomatik_codigo, tipo, proyecto_codigo, fecha_zomatik, created_by)
  VALUES ((p->>'plant_id')::uuid, nullif(p->>'client_id', '')::uuid, nullif(p->>'cliente_zomatik', '')::integer, nullif(p->>'cliente_nombre', ''),
          p->>'numero', v_codigo, p->>'tipo', nullif(p->>'proyecto_codigo', '')::integer, nullif(p->>'fecha_zomatik', '')::date, nullif(p->>'created_by', ''))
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

-- ── Salida de áridos contra la NP (sección 6.1) ─────────────────────────────────────────────────────────────────
-- Entrada: np_id, plant_id, fecha (yyyy-mm-dd), patente?, notes (obligatorias), created_by, usuario, supera_confirmado,
--   renglones [{ renglon_id, toneladas }]. Descuenta lo pesado (kg húmedos = t × 1000) de current_stock, con la misma
--   salida del «Ingreso manual» (manual_material_withdrawals + items + stock_movements 'consumo'). Si supera lo que
--   queda y no vino supera_confirmado: error SUPERA_NP (la pantalla pide la confirmación y reintenta). Sin montos en
--   Actividad. Devuelve { salida_id, withdrawal_id, supera }.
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
  v_id         uuid;
  v_salida     uuid;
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

  -- Controles (antes de grabar nada)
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

  -- La salida de siempre (la misma lógica que la rama manual de registrar_despacho)
  INSERT INTO manual_material_withdrawals (withdrawal_date, plant_id, observations)
  VALUES (v_fecha, v_plant_id, v_notes)
  RETURNING id INTO v_id;
  INSERT INTO zomatik_np_arido_salida (withdrawal_id, np_id, plant_id, fecha, patente, supera_np, created_by)
  VALUES (v_id, v_np.id, v_plant_id, v_fecha, v_patente, v_supera, coalesce(v_created_by, nullif(v_usuario, '')))
  RETURNING id INTO v_salida;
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
            'Supera la NP', CASE WHEN v_supera THEN 'Sí' END)));
  RETURN jsonb_build_object('salida_id', v_salida, 'withdrawal_id', v_id, 'supera', v_supera);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.registrar_salida_arido(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_salida_arido(jsonb) TO service_role;

-- ── Anular una salida de áridos (sección 6.2) ───────────────────────────────────────────────────────────────────
-- Entrada: salida_id, motivo (al menos 5 letras), usuario. Devuelve el stock con un movimiento 'consumo' de kg
-- negativos (como las ediciones que devuelven) y marca la salida y su withdrawal como anuladas. «Salió» vuelve atrás.
-- Recuento posterior (como _aplicar_neto del motor y el borrado de ingresos, 202611231200): si después de la salida se
-- cargó un recuento de ese material (_ancla_stock), el stock ya está contado: movimiento de 0 kg con la nota y no se
-- devuelve nada de ese material.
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
  UPDATE zomatik_np_arido_salida SET anulada_at = now(), anulada_por = v_usuario, anulada_motivo = v_motivo WHERE id = v_s.id;
  UPDATE manual_material_withdrawals SET anulada_at = now(), anulada_por = v_usuario, anulada_motivo = v_motivo, updated_at = now() WHERE id = v_s.withdrawal_id;
  INSERT INTO activity_log (user_name, action, entity, entity_id, reference, plant_id, details)
  VALUES (v_usuario, 'borrar', 'despacho', v_s.withdrawal_id::text, v_numero, v_s.plant_id,
          jsonb_strip_nulls(jsonb_build_object('Qué pasó', 'Salida de áridos anulada', 'NP', v_numero, 'Materiales', array_to_string(v_detalle, ' · '), 'Motivo', v_motivo,
            'No se devuelve stock (recuento posterior)', CASE WHEN cardinality(v_sin) > 0 THEN array_to_string(v_sin, ', ') END)));
  RETURN jsonb_build_object('salida_id', v_s.id, 'withdrawal_id', v_s.withdrawal_id, 'sin_devolver', to_jsonb(v_sin));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.anular_salida_arido(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.anular_salida_arido(jsonb) TO service_role;

COMMIT;
