/**
 * Zomatik · Traer NP de hormigón (Programación) con una NP de áridos (docs/specs/2026-12-03-np-aridos.md, sección 5.5).
 * SOLO servidor. Si ninguna fórmula de la planta está en la NP y TODOS sus renglones son materiales vinculados de la
 * planta (`materials.zomatik_articulo_codigo`), el rechazo dice que se cargue en Despacho por árido en vez de
 * «Ninguna fórmula … está vinculada con …». Sin la migración (no existe la columna) o ante cualquier error: null (queda
 * el texto de siempre).
 */
import type { sbServicio } from "@/lib/auth/servidor"
import { MSJ_ARIDOS, esNpDeAridos } from "@/lib/zomatik/np-aridos"

type SB = ReturnType<typeof sbServicio>

export async function avisoNpDeAridos(
  sb: SB,
  plantId: string,
  renglones: { codigoArticulo: string }[],
): Promise<{ ok: false; motivo: "es_de_aridos"; error: string } | null> {
  try {
    const codigos = [...new Set(renglones.map((r) => Number(String(r.codigoArticulo ?? "").trim())).filter((n) => Number.isInteger(n) && n > 0))]
    if (!codigos.length || codigos.length !== renglones.length) return null
    const { data, error } = await sb.from("materials").select("zomatik_articulo_codigo").eq("plant_id", plantId).in("zomatik_articulo_codigo", codigos)
    if (error) return null
    const vinculados = ((data as { zomatik_articulo_codigo: number | null }[] | null) || []).map((m) => m.zomatik_articulo_codigo).filter((x): x is number => x !== null)
    return esNpDeAridos(renglones, vinculados) ? { ok: false, motivo: "es_de_aridos", error: MSJ_ARIDOS.es_de_aridos } : null
  } catch {
    return null
  }
}
