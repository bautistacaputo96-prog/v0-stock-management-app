import { NextResponse } from "next/server"
import { registrarActividad, respuestaError, sbServicio } from "@/lib/auth/servidor"
import { cargarPuestoPorId } from "@/lib/carga/datos"
import { cambiarLlave, claveIntegracion, generarCredencial, leerGuardado } from "@/lib/carga/puente-credencial"
import { error, exigirCarga } from "@/lib/carga/servidor"

export const dynamic = "force-dynamic"

/**
 * Credencial del puente de lectura (spec 2026-12-17, D4 y 5.3). Sesión con carga.editar; solo para un puesto
 * sistema='indumix'. Se guarda en `integraciones` (solo servidor) el sha256, nunca el código.
 *
 * GET  ?puesto_id=   → {existe, creado_at, creado_por, ultimos4, lee_reportes, lee_recetas, ultimo_diagnostico}
 * POST {puesto_id, accion: "generar" | "revocar" | "lee_reportes" | "lee_recetas", valor?}
 *      Cada llave cambia SOLO la suya (prender una no apaga la otra). El puente v4 las ve en ≤ 60 s.
 *      generar devuelve el código UNA sola vez (reemplaza al anterior). Todo queda en Actividad, sin el código.
 */
async function puestoReal(id: unknown) {
  const p = await cargarPuestoPorId(sbServicio(), String(id || ""))
  if (!p) return { respuesta: error("El puesto de carga no existe.", 404) }
  if (p.sistema !== "indumix") return { respuesta: error("El código del puente es solo para la planta real (Indumix).") }
  return { puesto: p }
}

export async function GET(req: Request) {
  try {
    const r = await exigirCarga("carga", "editar", { escribe: false })
    if (r.respuesta) return r.respuesta
    const x = await puestoReal(new URL(req.url).searchParams.get("puesto_id"))
    if (x.respuesta) return x.respuesta
    const sb = sbServicio()
    const { data: fila } = await sb.from("integraciones").select("valor").eq("clave", claveIntegracion(x.puesto.id)).maybeSingle()
    const g = leerGuardado(fila?.valor)
    const { data: diag } = await sb.from("cargas_eventos").select("at, detalle").eq("puesto_id", x.puesto.id).eq("tipo", "diagnostico").order("created_at", { ascending: false }).limit(1)
    return NextResponse.json({
      existe: !!g, creado_at: g?.creado_at ?? null, creado_por: g?.creado_por ?? null, ultimos4: g?.ultimos4 ?? null, lee_reportes: g?.lee_reportes === true, lee_recetas: g?.lee_recetas === true,
      ultimo_diagnostico: diag?.[0] ?? null,
    })
  } catch (e) {
    return respuestaError(e)
  }
}

export async function POST(req: Request) {
  try {
    const r = await exigirCarga("carga", "editar")
    if (r.respuesta) return r.respuesta
    const body = await req.json().catch(() => ({}))
    const x = await puestoReal(body?.puesto_id)
    if (x.respuesta) return x.respuesta
    const p = x.puesto
    const sb = sbServicio()
    const clave = claveIntegracion(p.id)
    const accion = String(body?.accion || "")
    const actividad = (detalle: string) => registrarActividad({ usuario: r.usuario, action: "editar", entity: "carga", entityId: p.id, reference: p.nombre, details: { "Puente de la planta": detalle } })

    if (accion === "generar") {
      const { token, guardado } = generarCredencial(p.id, r.usuario)
      const { error: e } = await sb.from("integraciones").upsert({ clave, valor: JSON.stringify(guardado), usuario: null, conectado_por: r.usuario, actualizado: new Date().toISOString() })
      if (e) throw e
      await actividad("Generó un código nuevo del puesto (reemplaza al anterior)")
      return NextResponse.json({ ok: true, codigo: token, creado_at: guardado.creado_at })
    }
    if (accion === "revocar") {
      const { error: e } = await sb.from("integraciones").delete().eq("clave", clave)
      if (e) throw e
      await actividad("Revocó el código del puesto")
      return NextResponse.json({ ok: true })
    }
    if (accion === "lee_reportes" || accion === "lee_recetas") {
      const { data: fila } = await sb.from("integraciones").select("valor").eq("clave", clave).maybeSingle()
      const g = leerGuardado(fila?.valor)
      if (!g) return error("Primero generá el código del puesto.", 409)
      const valor = body?.valor === true
      const { error: e } = await sb.from("integraciones").update({ valor: JSON.stringify(cambiarLlave(g, accion, valor)), actualizado: new Date().toISOString() }).eq("clave", clave)
      if (e) throw e
      const nombre = accion === "lee_reportes" ? "«Leer reportes de Indumix»" : "«Leer las 20 recetas»"
      await actividad(`${valor ? "Prendió" : "Apagó"} ${nombre}`)
      return NextResponse.json({ ok: true, [accion]: valor })
    }
    return error("Acción desconocida.")
  } catch (e) {
    return respuestaError(e)
  }
}
