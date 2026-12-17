import { NextResponse } from "next/server"
import { respuestaError, sbServicio } from "@/lib/auth/servidor"
import { cargarPuestoPorId } from "@/lib/carga/datos"
import { registrarCargaIndumix } from "@/lib/carga/emparejar-servidor"
import { error, exigirCarga, horaPuente } from "@/lib/carga/servidor"
import type { ReportePlanta } from "@/lib/carga/tipos"

export const dynamic = "force-dynamic"

/**
 * Una carga que el puente vio en la planta SIN una orden nuestra (alguien cargó directo desde Indumix, o se cargó a
 * mano sin internet; 5.7 y 19.8). La sube el puente SIMULADO (con la sesión del plantista) con el reporte de Indumix y
 * la une el emparejador compartido (lib/carga/emparejar-servidor.ts, spec 2026-12-17 D13). El puente de lectura real
 * usa /api/carga/puente/* con la credencial del puesto.
 * Body: {puesto_id, pedido, dia_planta, inicio_at, fin_at, reporte: ReportePlanta, materiales: [...]}
 */
export async function POST(req: Request) {
  try {
    const r = await exigirCarga("carga", "cargar")
    if (r.respuesta) return r.respuesta
    const body = await req.json().catch(() => ({}))
    const sb = sbServicio()
    const puesto = await cargarPuestoPorId(sb, String(body?.puesto_id || ""))
    if (!puesto) return error("El puesto de carga no existe.", 404)
    // M3: esta ruta es solo del simulador; la planta real sube por /api/carga/puente/* con la credencial del puesto
    if (puesto.sistema !== "simulador") return error("Esta ruta es solo de la planta simulada: la planta real sube por el puente.", 400)
    const rep = body?.reporte as ReportePlanta
    if (!rep || !Number.isFinite(Number(rep.numero))) return error("Falta el reporte de Indumix.")
    // 9.5.3: sin hora de fin, queda nula (no se reemplaza por "ahora")
    const fin = body?.fin_at ? horaPuente(body.fin_at) : null
    const ini = body?.inicio_at || body?.fin_at ? horaPuente(body?.inicio_at || body?.fin_at) : null
    const res = await registrarCargaIndumix(sb, puesto, {
      pedido: typeof body?.pedido === "string" ? body.pedido.slice(0, 80) : null,
      reporte: rep, materiales: Array.isArray(body?.materiales) ? body.materiales : [], inicio_at: ini, fin_at: fin,
      dia_planta: typeof body?.dia_planta === "string" ? body.dia_planta : null, hora_estimada: body?.hora_estimada === true,
    }, r.usuario)
    return NextResponse.json(res)
  } catch (e) {
    return respuestaError(e)
  }
}
