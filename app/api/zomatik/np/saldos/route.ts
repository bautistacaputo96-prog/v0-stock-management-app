/**
 * Zomatik Z2b · NP con saldo (sección 25).
 *
 *   GET /api/zomatik/np/saldos                          lista "NP con saldo: pendiente" de Programación: NP del sistema en
 *                                                       Zomatik con saldo y sin pedido activo, con desde cuándo (sin vencer)
 *   GET /api/zomatik/np/saldos?client_id=…&formula_id=… las que sirven para "Traer NP de Zomatik" en el pedido (mismo
 *                                                       cliente y artículo, con algo libre)
 *   …&plant_id=…                                        solo las de esa planta (o sin planta)
 *   …&equivalentes=1 (con client_id, formula_id y plant_id) las del MISMO hormigón de la otra planta (04/12,
 *                                                       docs/specs/2026-12-04-saldo-cliente.md), con `equivalente` y `planta`
 *   …&pedido_id=… (con client_id)                       NP reservada vieja (08/12, docs/specs/2026-12-04-np-reservada-vieja.md):
 *                                                       con cliente también vienen las NP reservadas por pedidos de días
 *                                                       pasados sin despachar (`reservada_vieja`), sin las de ese pedido.
 *                                                       `pasarVieja`: está la función de la base para pasarlas (si no, solo
 *                                                       se informan)
 */
import { NextResponse } from "next/server"
import { exigirSesion, respuestaError, sbServicio } from "@/lib/auth/servidor"
import { puedeCon } from "@/lib/permisos"
import { faltaMigracion, hayPasarVieja, npsConSaldo, saldosParaPedido } from "@/lib/zomatik/np-servidor"

export const dynamic = "force-dynamic"

const uuid = (s: string | null) => (s && /^[0-9a-f-]{36}$/i.test(s) ? s : null)

export async function GET(req: Request) {
  try {
    const r = await exigirSesion()
    if (r.respuesta) return r.respuesta
    if (!puedeCon(r.sesion.usuario, "programacion", "ver")) return NextResponse.json({ error: "No tenés acceso a Programación." }, { status: 403 })
    const q = new URL(req.url).searchParams
    const clientId = uuid(q.get("client_id"))
    const formulaId = uuid(q.get("formula_id"))
    const plantId = uuid(q.get("plant_id"))
    const pedidoId = uuid(q.get("pedido_id"))
    try {
      const equivalentes = q.get("equivalentes") === "1" && clientId && formulaId && plantId
      const sb = sbServicio()
      const conVieja = !equivalentes && !!clientId
      const nps = equivalentes ? await saldosParaPedido(sb, { clientId, formulaId, plantId, soloEquivalentes: true }) : await npsConSaldo({ sb, clientId, formulaId, plantId, conReservadaVieja: conVieja, excluirPedido: pedidoId })
      const pasarVieja = conVieja ? await hayPasarVieja(sb) : false
      const res = NextResponse.json({ nps, pasarVieja })
      res.headers.set("Cache-Control", "no-store")
      return res
    } catch (e) {
      if (faltaMigracion(e)) return NextResponse.json({ nps: [], sinMigracion: true })
      throw e
    }
  } catch (e) {
    return respuestaError(e)
  }
}
