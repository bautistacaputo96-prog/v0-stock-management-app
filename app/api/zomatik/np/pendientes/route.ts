/**
 * Zomatik · NP pendientes en Zomatik de un cliente (aviso "NP con saldo sin remitir" del pedido, 30/11/2026).
 *
 *   GET /api/zomatik/np/pendientes?client_id=…   las NP pendientes de la copia nocturna de Zomatik del cliente (por la
 *                                                razón social del cliente vinculado) que todavía no están en el sistema.
 *   200 { nps: [{ numero, cliente, fecha, fecha_entrega, estado, deposito, origen }], sinVinculo? } · sin montos.
 * Mismo control que /api/zomatik/np/saldos: sesión y ver Programación. Solo lectura.
 */
import { NextResponse } from "next/server"
import { exigirSesion, respuestaError } from "@/lib/auth/servidor"
import { puedeCon } from "@/lib/permisos"
import { npPendientesZomatikDeCliente } from "@/lib/zomatik/np-pendientes-servidor"

export const dynamic = "force-dynamic"

const uuid = (s: string | null) => (s && /^[0-9a-f-]{36}$/i.test(s) ? s : null)

export async function GET(req: Request) {
  try {
    const r = await exigirSesion()
    if (r.respuesta) return r.respuesta
    if (!puedeCon(r.sesion.usuario, "programacion", "ver")) return NextResponse.json({ error: "No tenés acceso a Programación." }, { status: 403 })
    const clientId = uuid(new URL(req.url).searchParams.get("client_id"))
    if (!clientId) return NextResponse.json({ error: "Faltan datos" }, { status: 400 })
    const res = NextResponse.json(await npPendientesZomatikDeCliente(clientId))
    res.headers.set("Cache-Control", "no-store")
    return res
  } catch (e) {
    return respuestaError(e)
  }
}
