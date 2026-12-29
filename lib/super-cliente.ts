/**
 * Lecturas del super desde el navegador (spec docs/specs/2026-12-28-super-programacion.md, 2.5). Recibe el cliente de
 * Supabase para poder probarlas sin base (lib/__tests__/super.test.mjs).
 *
 * Sin la migración 202612281300_super_programacion.sql aplicada (no existe formulas.super_sugerido_m3), devuelven vacío
 * y las pantallas siguen como hoy.
 */

/** De a cuántos ids se pide (para no pasarse del largo de la URL). */
const LOTE = 150

/**
 * Dosis de super sugerida (L por m³) de cada fórmula: { id: dosis | null }. Si la columna no existe o la lectura falla,
 * devuelve {} (nunca tira): el super sugerido es solo informativo.
 */
export async function cargarDosisSuper(sb: any, formulaIds: (string | null | undefined)[]): Promise<Record<string, number | null>> {
  const ids = [...new Set(formulaIds.filter(Boolean) as string[])]
  if (!ids.length) return {}
  const out: Record<string, number | null> = {}
  try {
    for (let i = 0; i < ids.length; i += LOTE) {
      const { data, error } = await sb.from("formulas").select("id, super_sugerido_m3").in("id", ids.slice(i, i + LOTE))
      if (error) return {}
      for (const f of (data || []) as { id: string; super_sugerido_m3: number | string | null }[]) {
        const d = f.super_sugerido_m3 == null ? null : Number(f.super_sugerido_m3)
        out[f.id] = d != null && Number.isFinite(d) && d > 0 ? d : null
      }
    }
  } catch {
    return {}
  }
  return out
}

/**
 * ¿La base tiene la columna? (para mostrar o no el campo). Cualquier error = no (el campo no aparece y todo sigue
 * como hoy).
 */
export async function hayColumna(sb: any, tabla: "formulas" | "scheduled_dispatches" | "dispatches", columna: "super_sugerido_m3" | "con_super" | "sin_super"): Promise<boolean> {
  try {
    const { error } = await sb.from(tabla).select(columna).limit(1)
    return !error
  } catch {
    return false
  }
}
