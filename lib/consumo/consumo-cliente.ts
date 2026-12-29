/**
 * Lectura del informe de consumo (spec docs/specs/2026-12-28-consumo-aditivos.md, fase 1): llama a la función
 * consumo_materiales de la base, de a 1.000 filas (PostgREST corta ahí). Recibe el cliente de Supabase (sin imports de
 * tiempo de ejecución salvo los puros) para poder probarla sin base.
 *
 * Sin la migración 202612281200_consumo_materiales.sql aplicada devuelve { falta: true }: la pantalla avisa y el resto
 * de la app anda igual.
 */
import { todasLasFilas } from "@/lib/gps-viajes"
import { normalizarFilas, type Agrupar, type FilaConsumo } from "@/lib/consumo/consumo"

export type ArgsConsumo = {
  desde: string
  hasta: string
  /** null o vacío = todas las plantas */
  plantas?: string[] | null
  cliente?: string | null
  obra?: string | null
  formula?: string | null
  /** Nombres de material ("Super (33S)" = el super); null = todos */
  materiales?: string[] | null
  agrupar: Agrupar
}

export type ResultadoConsumo = { falta: true } | { falta: false; filas: FilaConsumo[] }

/** ¿El error es que la función no existe en la base (migración sin aplicar)? */
export function faltaFuncionConsumo(e: unknown): boolean {
  const x = (e || {}) as { code?: string; message?: string }
  const code = String(x.code || "")
  if (code === "PGRST202" || code === "42883") return true
  return /consumo_materiales/i.test(String(x.message || "")) && /could not find|does not exist|schema cache/i.test(String(x.message || ""))
}

/** Los parámetros de la función, con los nombres de la base. */
export function parametrosConsumo(a: ArgsConsumo): Record<string, unknown> {
  return {
    p_desde: a.desde,
    p_hasta: a.hasta,
    p_plantas: a.plantas && a.plantas.length > 0 ? a.plantas : null,
    p_cliente: a.cliente || null,
    p_obra: a.obra || null,
    p_formula: a.formula || null,
    p_materiales: a.materiales && a.materiales.length > 0 ? a.materiales : null,
    p_agrupar: a.agrupar,
  }
}

/** Trae el consumo agrupado (todas las páginas). Otros errores se tiran (la pantalla muestra MSJ_CONSUMO.error). */
export async function cargarConsumo(sb: any, a: ArgsConsumo): Promise<ResultadoConsumo> {
  const params = parametrosConsumo(a)
  try {
    const filas = await todasLasFilas((desde, hasta) => sb.rpc("consumo_materiales", params).range(desde, hasta))
    return { falta: false, filas: normalizarFilas(filas) }
  } catch (e) {
    if (faltaFuncionConsumo(e)) return { falta: true }
    throw e
  }
}
