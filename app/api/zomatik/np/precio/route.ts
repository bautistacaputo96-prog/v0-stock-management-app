/**
 * Zomatik · Precio por m³ de la NP (línea "Precio por m³" del formulario del pedido). La ÚNICA ruta que devuelve precios.
 *
 *   GET /api/zomatik/np/precio?formula_id=…&plant_id=…&remito=R|X[&pedido_id=…]
 *     Con sesión, precios_np.editar y programacion.ver (y, con un pedido, poder ajustarlo); si no, 403.
 *     Lista activa de la copia (la misma `listaActiva` del robot, con el comprobante del remito), precio de lista del
 *     artículo de la fórmula, el precio puesto en el pedido y si la NP ya salió. Precios NETOS (sin IVA).
 *     Sin la migración: { sinMigracion: true } (la línea no aparece). Llave de la planta apagada: { activo: false }.
 *     Con la llave de la fibra: `fibra` = { articulo, nombre, precio_kg } (precio por kg en la misma lista; null = no está).
 *     Con la llave del bombeo: `bombeo` = { m3, arrastre, pluma }, cada uno { articulo, nombre, precio } (en la misma
 *     lista; `pluma` null sin el artículo de la pluma).
 *     `preciosItems`: la base tiene las columnas de los precios por renglón del pedido (spec 2026-12-11-pedido-precio-items);
 *     con pedido, `items` = { bombeo_m3, bomba, bomba_tipo, fibra_kg, bloqueado } (los puestos a mano; null = la lista).
 */
import { NextResponse } from "next/server"
import { exigirSesion, respuestaError, sbServicio } from "@/lib/auth/servidor"
import { puedeVerPrecioNp } from "@/lib/permisos"
import { bombeoDe, fibraDe, plantasNp } from "@/lib/zomatik/np-servidor"
import { faltaMigracionPrecio, precioParaPedido } from "@/lib/zomatik/precio-servidor"

export const dynamic = "force-dynamic"

const uuid = (s: string | null) => (s && /^[0-9a-f-]{36}$/i.test(s) ? s : null)

const json = (body: unknown, status = 200) => {
  const res = NextResponse.json(body, { status })
  res.headers.set("Cache-Control", "no-store")
  return res
}

export async function GET(req: Request) {
  try {
    const r = await exigirSesion()
    if (r.respuesta) return r.respuesta
    const u = r.sesion.usuario
    if (!puedeVerPrecioNp(u)) return json({ error: "No tenés permiso para ver precios." }, 403)
    const q = new URL(req.url).searchParams
    const formulaId = uuid(q.get("formula_id"))
    const plantId = uuid(q.get("plant_id"))
    const pedidoId = uuid(q.get("pedido_id"))
    const remito = q.get("remito") === "R" || q.get("remito") === "X" ? q.get("remito") : null
    if (!formulaId || !plantId) return json({ error: "Faltan datos" }, 400)
    const sb = sbServicio()
    if (pedidoId) {
      const { data: ped } = await sb.from("scheduled_dispatches").select("id, created_by").eq("id", pedidoId).maybeSingle()
      if (!ped) return json({ error: "El pedido no existe" }, 404)
      if (!puedeVerPrecioNp(u, ped as { created_by: string | null })) return json({ error: "No podés cambiar este pedido." }, 403)
    }
    try {
      const planta = (await plantasNp(sb))[plantId]
      if (!planta?.zomatik_np_activo) return json({ activo: false })
      // Con la llave de la fibra (spec 2026-11-25): también el precio por kg de la fibra en la lista. Con la del bombeo
      // (spec 2026-12-02 y 2026-12-09): el de m3 BOMBEADOS, el de BOMBA DE ARRASTRE y el de BOMBA PLUMA
      const bo = bombeoDe(planta)
      return json({ activo: true, ...(await precioParaPedido({ formulaId, remito, pedidoId, fibraArticulo: fibraDe(planta)?.articulo ?? null, bombeoArticulos: bo ? { m3: bo.m3Articulo, arrastre: bo.arrastreArticulo, pluma: bo.plumaArticulo } : null }, sb)) })
    } catch (e) {
      if (faltaMigracionPrecio(e)) return json({ sinMigracion: true })
      throw e
    }
  } catch (e) {
    return respuestaError(e)
  }
}
