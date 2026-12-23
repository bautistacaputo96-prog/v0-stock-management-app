import { NextResponse } from "next/server"
import { respuestaError, sbServicio } from "@/lib/auth/servidor"
import { cargarPuestoPorId } from "@/lib/carga/datos"
import { error, exigirCarga } from "@/lib/carga/servidor"
import { cargarSombra } from "@/lib/carga/sombra-servidor"
import type { FilaSombra } from "@/lib/carga/sombra"

export const dynamic = "force-dynamic"

const DIA = 86400_000
const RE_DIA = /^\d{4}-\d{2}-\d{2}$/

/**
 * Modo sombra de la etapa B (spec 2026-12-23, 4.4, 4.5 y 6.1), con carga.ver. Solo lee.
 * GET ?puesto_id=&desde=AAAA-MM-DD&hasta=AAAA-MM-DD[&dia=AAAA-MM-DD] (máx. 31 días; días de Argentina): las cargas
 * con su veredicto (solo las de `dia`, si viene), el resumen de cada día y el criterio para la prueba con planta parada.
 * De cada foto viajan solo las órdenes que se muestran (la de referencia, la elegida y la primera) y cuántas había.
 */
export async function GET(req: Request) {
  try {
    const r = await exigirCarga("carga", "ver", { escribe: false })
    if (r.respuesta) return r.respuesta
    const q = new URL(req.url).searchParams
    const desde = String(q.get("desde") || ""), hasta = String(q.get("hasta") || ""), dia = q.get("dia")
    if (!RE_DIA.test(desde) || !RE_DIA.test(hasta) || (dia && !RE_DIA.test(dia))) return error("Fechas inválidas (AAAA-MM-DD).")
    const d0 = Date.parse(`${desde}T00:00:00-03:00`), d1 = Date.parse(`${hasta}T00:00:00-03:00`) + DIA
    if (!Number.isFinite(d0) || !Number.isFinite(d1) || d1 <= d0) return error("El rango de fechas está al revés.")
    if (d1 - d0 > 31 * DIA) return error("Como mucho 31 días.")
    const sb = sbServicio()
    const puesto = await cargarPuestoPorId(sb, String(q.get("puesto_id") || ""))
    if (!puesto) return error("El puesto de carga no existe.", 404)
    if (puesto.sistema !== "indumix") return error("El modo sombra es solo para la planta real.")
    const x = await cargarSombra(sb, puesto, d0, d1, Date.now())
    const filas = (dia ? x.filas.filter((f) => f.dia === dia) : x.filas).map(achicar)
    return NextResponse.json({ filas, dias: x.dias, criterio: x.criterio, recetas_leidas: x.recetas_leidas })
  } catch (e) {
    return respuestaError(e)
  }
}

/** De la cola de la foto quedan la orden de referencia, la elegida y la primera (con cuántas había). */
function achicar(f: FilaSombra) {
  if (!f.foto) return f
  const ks = new Set([f.s?.k, f.foto.fifo, f.b?.orden].filter(Boolean))
  const el = f.foto.elegida
  const cola = f.foto.cola.filter((o) => ks.has(o.k) || (el && (el.dispatch_id ? o.dispatch_id === el.dispatch_id : el.viaje_id ? o.viaje_id === el.viaje_id : o.tipo === "pedido" && o.pedido_id === el.pedido_id)))
  return { ...f, foto: { ...f.foto, cola, cola_n: f.foto.cola.length } }
}
