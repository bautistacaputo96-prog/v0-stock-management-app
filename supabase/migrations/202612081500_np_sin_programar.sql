-- Zomatik · NP sin programar (spec docs/specs/2026-12-08-np-sin-programar.md, sección 8). SIN APLICAR.
-- Se puede correr dos veces (IF NOT EXISTS, CREATE OR REPLACE).
--
-- Qué agrega:
--   zomatik_np_sin_programar            una fila por NP generada sin pedido («NP sin programar»): los datos del pedido
--                                       que se precargan al programarla (planta, cliente, obra, fórmula, m³, R/X, NP nueva
--                                       o de proyecto, precio, fibra, descarga, bomba, observaciones, entrega tentativa) y
--                                       el motivo de «Generar igual». Tiene precios: SOLO el servidor (service_role).
--   zomatik_np_crear_sin_programar(p)   inserta la NP (pendiente, sin pedido) y su fila de datos en una sola transacción.
--                                       El id lo manda la pantalla (uno por apertura del diálogo): un doble clic devuelve
--                                       el mismo id sin crear otra. Si la marca choca con otra NP, devuelve NULL.
--   zomatik_np_rehacer_sin_programar(…) «Revisar → Generar otra» (D15): en una sola transacción anula la NP para revisar
--                                       y crea otra pendiente con lo que le quedaba libre y los mismos datos.
--
-- Qué pasa con los datos ya cargados: no cambia ninguna fila. La tabla nace vacía. Las NP existentes siguen igual
-- (ninguna tiene la marca «Sistema Rebucret - NP sin programar …»).
-- Sin esta migración el código anda igual que hoy: no aparece el botón ni la sección «NP sin programar».
-- Deshacer:
--   DROP FUNCTION IF EXISTS public.zomatik_np_rehacer_sin_programar(uuid, uuid, text, numeric, date, text, text);
--   DROP FUNCTION IF EXISTS public.zomatik_np_crear_sin_programar(jsonb);
--   DROP TABLE IF EXISTS public.zomatik_np_sin_programar;
--   (las NP sin programar ya generadas quedan como NP con saldo comunes, sin datos para precargar, en «NP con saldo»)
SET lock_timeout = '3s';
SET statement_timeout = '60s';
BEGIN;

CREATE TABLE IF NOT EXISTS public.zomatik_np_sin_programar (
  np_id                 uuid PRIMARY KEY REFERENCES public.zomatik_np(id) ON DELETE CASCADE,
  plant_id              uuid NOT NULL REFERENCES public.plants(id),
  client_id             uuid NOT NULL REFERENCES public.clients(id),
  construction_site_id  uuid REFERENCES public.construction_sites(id) ON DELETE SET NULL,
  formula_id            uuid NOT NULL REFERENCES public.formulas(id),
  m3                    numeric(10,3) NOT NULL CHECK (m3 > 0),            -- lo pedido al generarla (la NP puede cambiar después)
  remito_tipo           text NOT NULL CHECK (remito_tipo IN ('R', 'X')),
  tipo                  text NOT NULL CHECK (tipo IN ('nueva', 'proyecto')),
  proyecto_codigo       integer,
  precio_m3             numeric(14,2) CHECK (precio_m3 IS NULL OR precio_m3 > 0),   -- NULL = el de la lista
  lista_codigo          integer,
  precio_lista_m3       numeric(14,2),
  fiber_kg_per_m3       numeric(6,2) CHECK (fiber_kg_per_m3 IS NULL OR fiber_kg_per_m3 >= 0),
  metodo_descarga       text CHECK (metodo_descarga IS NULL OR metodo_descarga IN ('bomba', 'directo')),
  bomba_la_pone         text CHECK (bomba_la_pone IS NULL OR bomba_la_pone IN ('rebucret', 'cliente')),
  bomba_empresa_id      uuid,
  observations          text CHECK (observations IS NULL OR char_length(observations) <= 500),
  fecha_tentativa       date,
  descarte_motivo       text,                                            -- «Generar igual» con saldo del cliente (D7)
  descarte_np_ids       uuid[],
  created_by            text NOT NULL,
  created_by_id         uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT zomatik_np_sin_programar_proyecto_check CHECK (tipo = 'nueva' OR proyecto_codigo IS NOT NULL)
);
COMMENT ON TABLE public.zomatik_np_sin_programar IS 'Zomatik: datos de una NP generada sin pedido (NP sin programar, 08/12/2026) para precargar el pedido al programarla. Tiene precios: solo el servidor.';

ALTER TABLE public.zomatik_np_sin_programar ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.zomatik_np_sin_programar FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.zomatik_np_sin_programar TO service_role;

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
                                        bomba_empresa_id, observations, fecha_tentativa, descarte_motivo, descarte_np_ids, created_by, created_by_id)
  VALUES (v_id, (p->>'plant_id')::uuid, (p->>'client_id')::uuid, nullif(p->>'construction_site_id', '')::uuid, (p->>'formula_id')::uuid,
          (p->>'m3')::numeric, p->>'remito_tipo', p->>'tipo', nullif(p->>'proyecto_codigo', '')::int,
          nullif(p->>'precio_m3', '')::numeric, nullif(p->>'lista_codigo', '')::int, nullif(p->>'precio_lista_m3', '')::numeric,
          nullif(p->>'fiber_kg_per_m3', '')::numeric, nullif(p->>'metodo_descarga', ''), nullif(p->>'bomba_la_pone', ''),
          nullif(p->>'bomba_empresa_id', '')::uuid, nullif(p->>'observations', ''), nullif(p->>'fecha_tentativa', '')::date,
          nullif(p->>'descarte_motivo', ''),
          CASE WHEN jsonb_typeof(p->'descarte_np_ids') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p->'descarte_np_ids')::uuid) END,
          p->>'created_by', nullif(p->>'created_by_id', '')::uuid);
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.zomatik_np_crear_sin_programar(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_np_crear_sin_programar(jsonb) TO service_role;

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
                                        bomba_empresa_id, observations, fecha_tentativa, descarte_motivo, descarte_np_ids, created_by, created_by_id)
  SELECT v_id, plant_id, client_id, construction_site_id, formula_id, p_m3, remito_tipo, tipo, proyecto_codigo,
         precio_m3, lista_codigo, precio_lista_m3, fiber_kg_per_m3, metodo_descarga, bomba_la_pone,
         bomba_empresa_id, observations, fecha_tentativa, descarte_motivo, descarte_np_ids, p_usuario, created_by_id
    FROM zomatik_np_sin_programar WHERE np_id = p_vieja;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.zomatik_np_rehacer_sin_programar(uuid, uuid, text, numeric, date, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zomatik_np_rehacer_sin_programar(uuid, uuid, text, numeric, date, text, text) TO service_role;

COMMIT;
RESET lock_timeout;
RESET statement_timeout;
