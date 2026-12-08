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
--
-- Qué pasa con los datos ya cargados: no cambia ninguna fila. La tabla nace vacía. Las NP existentes siguen igual
-- (ninguna tiene la marca «Sistema Rebucret - NP sin programar …»).
-- Sin esta migración el código anda igual que hoy: no aparece el botón ni la sección «NP sin programar».
-- Deshacer:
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

COMMIT;
RESET lock_timeout;
RESET statement_timeout;
