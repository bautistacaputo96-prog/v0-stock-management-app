import { NextResponse } from "next/server"
import { registrarActividad, respuestaError, sbServicio } from "@/lib/auth/servidor"
import { cargarPuestoPorId } from "@/lib/carga/datos"
import { cancelarProxima, elegirProxima, elegirProximaProgramada } from "@/lib/carga/emparejar-servidor"
import { error, exigirCarga } from "@/lib/carga/servidor"

export const dynamic = "force-dynamic"

/**
 * "Próxima carga" (spec 2026-12-17, D17 y 9.6.a), con carga.cargar. Escribe SOLO en `cargas` (una fila `pendiente`
 * del puesto real, como la cola de la etapa B): nunca en Indumix ni en el despacho.
 * Body: {puesto_id, dispatch_id} elige (y cancela la anterior, «reemplazada») · {puesto_id, viaje_id} o
 * {puesto_id, pedido_id} elige lo programado que todavía no tiene remito (17/12) · {puesto_id, cancelar: true} la saca.
 */
export async function POST(req: Request) {
  try {
    const r = await exigirCarga("carga", "cargar")
    if (r.respuesta) return r.respuesta
    const body = await req.json().catch(() => ({}))
    const sb = sbServicio()
    const puesto = await cargarPuestoPorId(sb, String(body?.puesto_id || ""))
    if (!puesto) return error("El puesto de carga no existe.", 404)
    const ahora = Date.now()
    if (body?.cancelar === true) {
      const x = await cancelarProxima(sb, puesto, r.usuario, ahora)
      if (!x.ok) return error(x.error, x.status)
      return NextResponse.json({ ok: true })
    }
    const programado = !body?.dispatch_id && (body?.viaje_id || body?.pedido_id)
    const x = programado
      ? await elegirProximaProgramada(sb, puesto, { viajeId: body?.viaje_id ? String(body.viaje_id) : null, pedidoId: body?.pedido_id ? String(body.pedido_id) : null }, r.usuario, ahora)
      : await elegirProxima(sb, puesto, String(body?.dispatch_id || ""), r.usuario, ahora)
    if (!x.ok) return error(x.error, x.status)
    await registrarActividad({
      usuario: r.usuario, action: "editar", entity: "carga", entityId: x.carga_id ?? null, reference: puesto.nombre,
      details: programado
        ? { "Próxima carga": "programado elegido en la planta (sin remito todavía)", ...(body?.viaje_id ? { Viaje: String(body.viaje_id) } : { Pedido: String(body?.pedido_id) }) }
        : { "Próxima carga": "elegida en la planta", Despacho: String(body?.dispatch_id || "") },
    })
    return NextResponse.json({ ok: true, carga_id: x.carga_id })
  } catch (e) {
    return respuestaError(e)
  }
}
