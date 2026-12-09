/**
 * Zomatik · Traer NP de hormigón (Programación) con una NP de áridos (docs/specs/2026-12-03-np-aridos.md, sección 5.5).
 * SOLO servidor. Si ninguna fórmula de la planta está en la NP y la NP tiene al menos un renglón de árido (vinculado con
 * un material de la planta, o un artículo de áridos conocido) y ninguno de hormigón, el rechazo dice que se cargue en
 * Despacho por árido en vez de «Ninguna fórmula … está vinculada con …». Un flete u otro renglón no lo cambia. Sin la
 * migración (no existe la columna) se mira solo el artículo conocido; ante cualquier otro error: null (el texto de siempre).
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
    if (!codigos.length) return null
    const [mats, forms] = await Promise.all([
      sb.from("materials").select("zomatik_articulo_codigo").eq("plant_id", plantId).in("zomatik_articulo_codigo", codigos),
      sb.from("formulas").select("zomatik_articulo_codigo").in("zomatik_articulo_codigo", codigos),
    ])
    if (forms.error) return null
    const cod = (d: unknown) => ((d as { zomatik_articulo_codigo: number | null }[] | null) || []).map((m) => m.zomatik_articulo_codigo).filter((x): x is number => x !== null)
    const vinculados = mats.error ? [] : cod(mats.data)
    return esNpDeAridos(renglones, { vinculados, hormigon: cod(forms.data) }) ? { ok: false, motivo: "es_de_aridos", error: MSJ_ARIDOS.es_de_aridos } : null
  } catch {
    return null
  }
}
