import { NextResponse } from "next/server"
import { registrarActividad, respuestaError, sbServicio } from "@/lib/auth/servidor"
import { cargarPuestoPorId } from "@/lib/carga/datos"
import { error, exigirCarga, registrarEvento } from "@/lib/carga/servidor"
import { sugerirMapa } from "@/lib/carga/sombra"

export const dynamic = "force-dynamic"

const DIA = 86400_000
const RE_ID = /^[0-9A-Za-z-]{1,64}$/
const enTandas = <T,>(xs: T[], n = 100): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))

/** Todas las filas, de a 1000 (el tope de PostgREST). */
async function leerTodo(armar: () => any): Promise<any[]> {
  const out: any[] = []
  for (let i = 0; i < 20; i++) {
    const { data, error: e } = await armar().range(i * 1000, i * 1000 + 999)
    if (e) throw e
    out.push(...(data || []))
    if ((data || []).length < 1000) break
  }
  return out
}

/**
 * Mapa de recetas de la planta real (spec 2026-12-23, 6.2): qué fórmula va en cada número de Indumix.
 * GET ?puesto_id= (carga.ver): las asignaciones, la sugerencia por número (la fórmula más frecuente de los despachos
 *   unidos a cargas de los últimos 30 días; solo sugiere), el nombre visto en Indumix (de `receta_editada`) y las
 *   fórmulas despachadas en 30 días sin número.
 * POST {puesto_id, numero, formula_id | null} (carga.editar): asigna o saca. Una fórmula en un solo número (lo
 *   controla la base). Escribe `puesto_recetas`, el evento `receta_asignada` y Actividad. Nunca toca Indumix.
 */
export async function GET(req: Request) {
  try {
    const r = await exigirCarga("carga", "ver", { escribe: false })
    if (r.respuesta) return r.respuesta
    const q = new URL(req.url).searchParams
    const sb = sbServicio()
    const puesto = await cargarPuestoPorId(sb, String(q.get("puesto_id") || ""))
    if (!puesto) return error("El puesto de carga no existe.", 404)
    if (puesto.sistema !== "indumix") return error("El mapa de recetas es de la planta real.")
    const desde = new Date(Date.now() - 30 * DIA).toISOString()
    const [asig, fs, cs, evs, ds] = await Promise.all([
      sb.from("puesto_recetas").select("numero, formula_id, tipo, asignada_por, asignada_at").eq("puesto_id", puesto.id).order("numero"),
      sb.from("formulas").select("id, code").eq("plant_id", puesto.plant_id),
      leerTodo(() => sb.from("cargas").select("receta_numero, dispatch_id").eq("puesto_id", puesto.id).eq("origen", "indumix").eq("simulada", false).not("dispatch_id", "is", null).not("receta_numero", "is", null).gte("created_at", desde).order("created_at")),
      sb.from("cargas_eventos").select("at, detalle").eq("puesto_id", puesto.id).eq("tipo", "receta_editada").order("at", { ascending: false }).limit(300),
      leerTodo(() => sb.from("dispatches").select("formula_id").eq("plant_id", puesto.plant_id).eq("is_test_dispatch", false).gte("created_at", desde).order("created_at")),
    ])
    for (const x of [asig, fs, evs]) if (x.error) throw x.error
    const code = new Map(((fs.data || []) as { id: string; code: string }[]).map((f) => [f.id, f.code]))
    // La fórmula de cada despacho unido (la de ahora)
    const cargas = cs as { receta_numero: number; dispatch_id: string }[]
    const formulaDe = new Map<string, string | null>()
    for (const t of enTandas([...new Set(cargas.map((c) => c.dispatch_id))])) {
      const { data, error: e } = await sb.from("dispatches").select("id, formula_id").in("id", t)
      if (e) throw e
      for (const d of (data || []) as { id: string; formula_id: string | null }[]) formulaDe.set(d.id, d.formula_id)
    }
    const sug = sugerirMapa(cargas.map((c) => ({ receta_numero: c.receta_numero, formula_id: formulaDe.get(c.dispatch_id) ?? null })))
    const sugerencias = Object.fromEntries(Object.entries(sug).map(([n, s]) => [n, { ...s, formula: code.get(s.formula_id) || null }]))
    // El último nombre visto en el editor de Indumix, por número
    const nombres: Record<number, string> = {}
    for (const e of (evs.data || []) as { detalle: { receta?: number; nombre?: string | null } | null }[]) {
      const n = Number(e.detalle?.receta), nom = String(e.detalle?.nombre || "").trim()
      if (Number.isFinite(n) && nom && !nombres[n]) nombres[n] = nom
    }
    const asignadas = ((asig.data || []) as { numero: number; formula_id: string | null }[]).map((a) => ({ ...a, formula: a.formula_id ? code.get(a.formula_id) || null : null }))
    const conNumero = new Set(asignadas.map((a) => a.formula_id).filter(Boolean))
    const usos = new Map<string, number>()
    for (const d of ds as { formula_id: string | null }[]) if (d.formula_id && !conNumero.has(d.formula_id)) usos.set(d.formula_id, (usos.get(d.formula_id) || 0) + 1)
    const sinNumero = [...usos.entries()].sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ formula_id: id, formula: code.get(id) || "?", despachos: n }))
    return NextResponse.json({ max: puesto.max_recetas, asignaciones: asignadas, sugerencias, nombres, sin_numero: sinNumero })
  } catch (e) {
    return respuestaError(e)
  }
}

export async function POST(req: Request) {
  try {
    const r = await exigirCarga("carga", "editar")
    if (r.respuesta) return r.respuesta
    const body = await req.json().catch(() => ({}))
    const sb = sbServicio()
    const puesto = await cargarPuestoPorId(sb, String(body?.puesto_id || ""))
    if (!puesto) return error("El puesto de carga no existe.", 404)
    if (puesto.sistema !== "indumix") return error("El mapa de recetas es de la planta real.")
    const numero = Number(body?.numero)
    if (!Number.isInteger(numero) || numero < 1 || numero > puesto.max_recetas) return error(`El número de receta va de 1 a ${puesto.max_recetas}.`)
    const formulaId = body?.formula_id == null || body.formula_id === "" ? null : String(body.formula_id)
    let formula: { id: string; code: string } | null = null
    if (formulaId) {
      if (!RE_ID.test(formulaId)) return error("Fórmula inválida.")
      const { data: f, error: ef } = await sb.from("formulas").select("id, code, plant_id").eq("id", formulaId).maybeSingle()
      if (ef) throw ef
      if (!f || f.plant_id !== puesto.plant_id) return error("Esa fórmula no es de esta planta.", 400)
      formula = { id: f.id, code: f.code }
      const { data: otra, error: eo } = await sb.from("puesto_recetas").select("numero").eq("puesto_id", puesto.id).eq("formula_id", formulaId).neq("numero", numero).limit(1)
      if (eo) throw eo
      if (otra?.length) return error(`${f.code} ya está en la receta ${otra[0].numero}: sacala de ahí primero.`, 409)
    }
    const { data: ya, error: ey } = await sb.from("puesto_recetas").select("numero, formula_id").eq("puesto_id", puesto.id).eq("numero", numero).maybeSingle()
    if (ey) throw ey
    if ((ya?.formula_id ?? null) === formulaId) return NextResponse.json({ ok: true })
    const ahora = new Date().toISOString()
    const cambios = { formula_id: formulaId, asignada_por: r.usuario, asignada_at: ahora }
    const res = ya
      ? await sb.from("puesto_recetas").update(cambios).eq("puesto_id", puesto.id).eq("numero", numero)
      : formulaId ? await sb.from("puesto_recetas").insert({ puesto_id: puesto.id, numero, tipo: "fija", ...cambios }) : { error: null }
    if (res.error) {
      if ((res.error as { code?: string }).code === "23505") return error("Esa fórmula ya está en otra receta: sacala de ahí primero.", 409)
      throw res.error
    }
    let antes: string | null = null
    if (ya?.formula_id) {
      const { data: fa } = await sb.from("formulas").select("code").eq("id", ya.formula_id).maybeSingle()
      antes = fa?.code || "?"
    }
    await registrarEvento({ carga_id: null, puesto_id: puesto.id, tipo: "receta_asignada", at: ahora, detalle: { numero, formula_id: formulaId, formula: formula?.code ?? null, antes_formula_id: ya?.formula_id ?? null, antes }, usuario: r.usuario })
    await registrarActividad({ usuario: r.usuario, action: "editar", entity: "carga", entityId: puesto.id, reference: puesto.nombre, details: { [`Receta ${numero} de la planta`]: `${antes || "sin fórmula"} → ${formula?.code || "sin fórmula"}` } })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return respuestaError(e)
  }
}
