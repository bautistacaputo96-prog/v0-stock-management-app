/**
 * Zomatik · Saldo del cliente (docs/specs/2026-12-04-saldo-cliente.md, 3.2).
 *
 *   POST /api/zomatik/np/saldo-cliente { client_id, plant_id?, formula_id?, remito?, pedido_id? }
 *        Lee en Zomatik (solo lectura, con el turno del robot) el reporte PEND ENT DET del cliente y devuelve cada NP con
 *        su estado para el pedido (sirve, ya en el sistema, equivalente de la otra planta, otro hormigón…). No registra
 *        nada: para usar una NP se trae como siempre (/api/zomatik/np/traer). Con programacion.cargar. Sin montos.
 *   200 { ok: true, cliente, leido, nps, conPrevios } · 422 { ok: false, motivo, error } · 503 ocupado / zomatik ·
 *   409 apagada · 400 datos mal formados · 403 sin permiso.
 */
import { NextResponse } from "next/server"
import { exigirSesion, respuestaError, respuestaModoLocal } from "@/lib/auth/servidor"
import { puedeCon } from "@/lib/permisos"
import { faltaMigracion } from "@/lib/zomatik/np-servidor"
import { saldoDelCliente } from "@/lib/zomatik/saldo-cliente-servidor"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const UUID = /^[0-9a-f-]{36}$/i
const uuidOpcional = (s: unknown): string | null | "mal" => (s === undefined || s === null || s === "" ? null : typeof s === "string" && UUID.test(s) ? s : "mal")

export async function POST(req: Request) {
  try {
    const r = await exigirSesion()
    if (r.respuesta) return r.respuesta
    const s = r.sesion
    const u = s.usuario
    if (s.local) return respuestaModoLocal()
    if (!puedeCon(u, "programacion", "cargar")) return NextResponse.json({ ok: false, error: "Es de Programación." }, { status: 403 })
    const body = await req.json().catch(() => ({}))
    const clientId = uuidOpcional(body?.client_id)
    const plantId = uuidOpcional(body?.plant_id)
    const formulaId = uuidOpcional(body?.formula_id)
    // Al editar (08/12): las reservas del mismo pedido no son «de un pedido viejo»
    const pedidoId = uuidOpcional(body?.pedido_id)
    const remito = body?.remito === "R" || body?.remito === "X" ? body.remito : body?.remito === undefined || body?.remito === null || body?.remito === "" ? null : "mal"
    if (!clientId || clientId === "mal" || plantId === "mal" || formulaId === "mal" || remito === "mal" || pedidoId === "mal") return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
    let out
    try {
      out = await saldoDelCliente({ clientId, plantId, formulaId, remito, usuario: u.name, pedidoId })
    } catch (e) {
      if (faltaMigracion(e)) return NextResponse.json({ ok: false, motivo: "apagada", error: "NP: se carga a mano en Zomatik." }, { status: 409 })
      throw e
    }
    if (out.ok) {
      const res = NextResponse.json(out)
      res.headers.set("Cache-Control", "no-store")
      return res
    }
    const status = out.motivo === "datos" ? 400 : out.motivo === "apagada" ? 409 : out.motivo === "ocupado" || out.motivo === "zomatik" ? 503 : 422
    return NextResponse.json(out, { status })
  } catch (e) {
    return respuestaError(e)
  }
}
