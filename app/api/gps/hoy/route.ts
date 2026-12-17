import { NextResponse } from "next/server"
import { sbAdmin } from "@/lib/wialon"
import { leerGpsHoy } from "@/lib/gps-hoy-servidor"
import { exigirSesion, respuestaError } from "@/lib/auth/servidor"

export const dynamic = "force-dynamic"
export const maxDuration = 30

/**
 * Los viajes de hoy de cada camión según el GPS, asociados a los pedidos (docs/specs/2026-12-17-dia-camiones-gps-hoy.md,
 * D4). Solo lectura y solo con sesión iniciada; la usa la vista Día (solo hoy, con el interruptor, nunca en la práctica).
 * Sin coordenadas ni patentes: ids, horas y estados.
 */
export async function GET() {
  try {
    const r = await exigirSesion()
    if (r.respuesta) return r.respuesta
  } catch (e) {
    return respuestaError(e)
  }
  try {
    const g = await leerGpsHoy(sbAdmin())
    if (!g.conectado) return NextResponse.json({ conectado: false, error: g.error || "El GPS no está conectado" }, { status: 502 })
    return NextResponse.json(g)
  } catch (e: any) {
    return NextResponse.json({ conectado: true, error: e?.message || "Error consultando el GPS" }, { status: 502 })
  }
}
