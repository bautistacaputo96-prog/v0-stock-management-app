/**
 * Avisos dentro del sistema (la campanita del encabezado, 17/12/2026). Solo con sesión y solo los avisos propios.
 *
 *   GET   los avisos del usuario de la sesión: todos los no leídos y los últimos 30 leídos. Sin la migración
 *         202612171500: `disponible: false` (la campanita no se muestra).
 *   POST  {accion: "leido", id} marca uno; {accion: "todos_leidos"} marca todos. Siempre filtra por el usuario de la
 *         sesión: un id de otra persona no toca nada.
 */
import { NextResponse } from "next/server"
import { exigirSesion, respuestaError, respuestaModoLocal, sbServicio } from "@/lib/auth/servidor"
import { avisosDe, marcarLeidos } from "@/lib/avisos-servidor"

export const dynamic = "force-dynamic"

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET() {
  try {
    const r = await exigirSesion()
    if (r.respuesta) return r.respuesta
    const a = await avisosDe(sbServicio(), r.sesion.usuario.id)
    return NextResponse.json(a, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return respuestaError(e)
  }
}

export async function POST(req: Request) {
  try {
    const r = await exigirSesion()
    if (r.respuesta) return r.respuesta
    if (r.sesion.local) return respuestaModoLocal()
    const cuerpo = (await req.json().catch(() => null)) as { accion?: unknown; id?: unknown } | null
    const accion = cuerpo?.accion
    if (accion === "todos_leidos") {
      const n = await marcarLeidos(sbServicio(), r.sesion.usuario.id, { todos: true })
      return NextResponse.json({ ok: true, marcados: n })
    }
    if (accion === "leido") {
      const id = typeof cuerpo?.id === "string" ? cuerpo.id : ""
      if (!RE_UUID.test(id)) return NextResponse.json({ error: "Aviso inválido." }, { status: 400 })
      const n = await marcarLeidos(sbServicio(), r.sesion.usuario.id, { id })
      return NextResponse.json({ ok: true, marcados: n })
    }
    return NextResponse.json({ error: "Acción desconocida." }, { status: 400 })
  } catch (e) {
    return respuestaError(e)
  }
}
