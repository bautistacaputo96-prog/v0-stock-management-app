-- Zomatik · bombeo en la NP (m³ BOMBEADOS y BOMBA DE ARRASTRE) — SIN APLICAR. Va DESPUÉS de
-- 202611251200_zomatik_fibra_np.sql. Se puede correr dos veces. Spec: docs/specs/2026-12-02-bombeo-en-np.md.
-- Para probarla antes: cambiar el COMMIT del final por ROLLBACK.
--
-- Qué pasa con los datos ya cargados (se agrega; no se borra ni se cambia ningún dato):
--   scheduled_dispatches: bomba_tipo, bomba_unidades y bomba_m3 quedan NULL en todos los pedidos. Un pedido viejo con
--     bomba no lleva bombeo a la NP hasta que alguien lo abre, elige el tipo y guarda.
--   zomatik_np_config: bombeo_activo = false en Canning y Hudson (nada cambia con la llave apagada).
--   zomatik_np: bombeo_m3, bomba_unidades y bombeo_aviso_at NULL en todas: se siguen tratando como hoy.
--   zomatik_remitos: bombeo_m3 y bomba_unidades NULL en todos.

SET lock_timeout = '3s';
SET statement_timeout = '60s';

BEGIN;

-- Pedido
ALTER TABLE public.scheduled_dispatches ADD COLUMN IF NOT EXISTS bomba_tipo text;
ALTER TABLE public.scheduled_dispatches ADD COLUMN IF NOT EXISTS bomba_unidades numeric(4,2);
ALTER TABLE public.scheduled_dispatches ADD COLUMN IF NOT EXISTS bomba_m3 numeric(10,3);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'scheduled_dispatches_bomba_tipo_check' AND conrelid = 'public.scheduled_dispatches'::regclass) THEN
    ALTER TABLE public.scheduled_dispatches ADD CONSTRAINT scheduled_dispatches_bomba_tipo_check CHECK (bomba_tipo IS NULL OR bomba_tipo IN ('arrastre', 'pluma'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'scheduled_dispatches_bomba_unidades_check' AND conrelid = 'public.scheduled_dispatches'::regclass) THEN
    ALTER TABLE public.scheduled_dispatches ADD CONSTRAINT scheduled_dispatches_bomba_unidades_check CHECK (bomba_unidades IS NULL OR bomba_unidades >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'scheduled_dispatches_bomba_m3_check' AND conrelid = 'public.scheduled_dispatches'::regclass) THEN
    ALTER TABLE public.scheduled_dispatches ADD CONSTRAINT scheduled_dispatches_bomba_m3_check CHECK (bomba_m3 IS NULL OR bomba_m3 > 0);
  END IF;
END;
$$;
COMMENT ON COLUMN public.scheduled_dispatches.bomba_tipo IS 'Tipo de bomba cuando la contrata Rebucret: arrastre o pluma (spec 2026-12-02).';
COMMENT ON COLUMN public.scheduled_dispatches.bomba_unidades IS 'Bombas de arrastre a cobrar en este pedido (1 por día; 1,5 si arma y desarma en el día; 0 si la cobra otro pedido).';
COMMENT ON COLUMN public.scheduled_dispatches.bomba_m3 IS 'm³ bombeados del pedido (por defecto, todos). Se usa mín(bomba_m3, quantity_m3).';

-- Llave y artículos, por planta
ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS bombeo_activo boolean NOT NULL DEFAULT false;
ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS bombeo_desde timestamptz;
ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS bombeo_m3_articulo integer NOT NULL DEFAULT 10099003;
ALTER TABLE public.zomatik_np_config ADD COLUMN IF NOT EXISTS bomba_arrastre_articulo integer NOT NULL DEFAULT 10099004;
COMMENT ON COLUMN public.zomatik_np_config.bombeo_activo IS 'Zomatik: llave del bombeo en la NP y el remito (spec 2026-12-02). false = como antes. Requiere activo.';
COMMENT ON COLUMN public.zomatik_np_config.bombeo_m3_articulo IS 'Zomatik: código visible de m3 BOMBEADOS.';
COMMENT ON COLUMN public.zomatik_np_config.bomba_arrastre_articulo IS 'Zomatik: código visible de BOMBA DE ARRASTRE.';

-- Lo que el sistema grabó en la NP (nunca 0: sin renglón = NULL)
ALTER TABLE public.zomatik_np ADD COLUMN IF NOT EXISTS bombeo_m3 numeric(12,3);
ALTER TABLE public.zomatik_np ADD COLUMN IF NOT EXISTS bomba_unidades numeric(6,2);
ALTER TABLE public.zomatik_np ADD COLUMN IF NOT EXISTS bombeo_aviso_at timestamptz;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_bombeo_m3_check' AND conrelid = 'public.zomatik_np'::regclass) THEN
    ALTER TABLE public.zomatik_np ADD CONSTRAINT zomatik_np_bombeo_m3_check CHECK (bombeo_m3 IS NULL OR bombeo_m3 > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_bomba_unidades_check' AND conrelid = 'public.zomatik_np'::regclass) THEN
    ALTER TABLE public.zomatik_np ADD CONSTRAINT zomatik_np_bomba_unidades_check CHECK (bomba_unidades IS NULL OR bomba_unidades > 0);
  END IF;
END;
$$;

-- Lo que llevó cada remito
ALTER TABLE public.zomatik_remitos ADD COLUMN IF NOT EXISTS bombeo_m3 numeric(12,3);
ALTER TABLE public.zomatik_remitos ADD COLUMN IF NOT EXISTS bomba_unidades numeric(6,2);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_remitos_bombeo_m3_check' AND conrelid = 'public.zomatik_remitos'::regclass) THEN
    ALTER TABLE public.zomatik_remitos ADD CONSTRAINT zomatik_remitos_bombeo_m3_check CHECK (bombeo_m3 IS NULL OR bombeo_m3 >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_remitos_bomba_unidades_check' AND conrelid = 'public.zomatik_remitos'::regclass) THEN
    ALTER TABLE public.zomatik_remitos ADD CONSTRAINT zomatik_remitos_bomba_unidades_check CHECK (bomba_unidades IS NULL OR bomba_unidades >= 0);
  END IF;
END;
$$;

COMMIT;
