-- Zomatik · NP traídas con remitos de antes (spec docs/specs/2026-12-04-saldo-cliente.md, fase 1b). SIN APLICAR.
-- Se puede correr dos veces. Qué pasa con los datos ya cargados: todas las NP quedan con las dos columnas en NULL (= sin
-- remitos de antes, como hoy). Ningún pedido ni remito cambia. Sin esta migración el código anda igual: una NP con
-- remitos de antes no se trae ni se usa ("Tiene remitos de antes: falta activarlo en la base").
--   remitos_previos      los remitos que la NP ya tenía en Zomatik cuando se trajo ("RM 0001-00002178"): el robot no los
--                        toma como remitos hechos a mano.
--   m3_entregado_previo  lo que ya se había entregado del renglón (del reporte PEND ENT DET): la fila se registra con lo
--                        pendiente y, al finalizar, el ajuste de esa NP queda para hacer a mano.
SET lock_timeout = '3s';
SET statement_timeout = '60s';
BEGIN;
ALTER TABLE public.zomatik_np ADD COLUMN IF NOT EXISTS remitos_previos text[];
ALTER TABLE public.zomatik_np ADD COLUMN IF NOT EXISTS m3_entregado_previo numeric;
COMMENT ON COLUMN public.zomatik_np.remitos_previos IS 'Remitos que la NP ya tenía en Zomatik al traerla (04/12/2026, fase 1b). NULL = ninguno.';
COMMENT ON COLUMN public.zomatik_np.m3_entregado_previo IS 'm³ ya entregados del renglón al traer la NP (PEND ENT DET). NULL = ninguno. Con > 0 el ajuste al finalizar va a mano.';
COMMIT;
RESET lock_timeout;
RESET statement_timeout;
