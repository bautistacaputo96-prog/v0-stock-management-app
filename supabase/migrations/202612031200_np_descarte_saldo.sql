-- Zomatik · NP con saldo: «No sirve» con motivo (spec docs/specs/2026-12-03-np-varios-articulos.md, 3.7). SIN APLICAR.
-- Se puede correr dos veces. Qué pasa con los datos ya cargados: las elecciones guardadas quedan con las columnas nuevas
-- en NULL (sin descarte). Ningún pedido cambia: el control solo actúa sobre pedidos que todavía no tienen ninguna NP.
-- Sin esta migración el código anda igual: el control del servidor no corre (queda el de la pantalla) y el motivo va a
-- Actividad sin guardarse en el pedido.
SET lock_timeout = '3s';
SET statement_timeout = '60s';
BEGIN;
ALTER TABLE public.zomatik_np_pedido ADD COLUMN IF NOT EXISTS descarte_motivo text;
ALTER TABLE public.zomatik_np_pedido ADD COLUMN IF NOT EXISTS descarte_np_ids uuid[];
ALTER TABLE public.zomatik_np_pedido ADD COLUMN IF NOT EXISTS descarte_por text;
ALTER TABLE public.zomatik_np_pedido ADD COLUMN IF NOT EXISTS descarte_at timestamptz;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_pedido_descarte_check' AND conrelid = 'public.zomatik_np_pedido'::regclass) THEN
    ALTER TABLE public.zomatik_np_pedido ADD CONSTRAINT zomatik_np_pedido_descarte_check
      CHECK (descarte_motivo IS NULL OR char_length(btrim(descarte_motivo)) BETWEEN 5 AND 200);
  END IF;
END;
$$;
COMMENT ON COLUMN public.zomatik_np_pedido.descarte_motivo IS 'Por qué el pedido va con NP nueva aunque había NP con saldo del mismo hormigón (03/12/2026). Solo el servidor.';
COMMENT ON COLUMN public.zomatik_np_pedido.descarte_np_ids IS 'Las NP con saldo que se descartaron con ese motivo (otra NP con saldo vuelve a frenar).';
COMMIT;
RESET lock_timeout;
RESET statement_timeout;
