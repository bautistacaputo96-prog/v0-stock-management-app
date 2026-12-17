import { NextResponse } from "next/server"
import { respuestaError, sbServicio } from "@/lib/auth/servidor"
import { emparejarPorHora } from "@/lib/carga/auditoria"
import { desdeListaDia, despachosParaUnir, esDeHoy, type DespachoLista } from "@/lib/carga/asignar"
import { cargarPuestoPorId } from "@/lib/carga/datos"
import { programadosDeHoy } from "@/lib/carga/emparejar-servidor"
import { error, exigirCarga } from "@/lib/carga/servidor"

export const dynamic = "force-dynamic"

const HORA = 3600_000
const num = (x: unknown) => (x == null || x === "" || !Number.isFinite(Number(x)) ? null : Number(x))

/**
 * Lista de despachos para unir una carga (spec 2026-12-17, 9.6), con carga.ver. Solo lee.
 * GET ?puesto_id=&carga_id= · los despachos de la planta del día (de una carga de otro día: ±3 h de su hora), no de
 * prueba, sin carga viva, más nuevos arriba; los «posibles» del emparejador (planta + hora + m³) primero.
 * Además (17/12), para hoy y la planta real, «Programado para hoy»: los viajes planificados sin despachar (o los pedidos
 * con m³ pendientes sin viajes), porque en Canning el remito se carga DESPUÉS de cargar el camión.
 * GET ?puesto_id=&por_cargar=1 · solo lo programado de hoy, sin despachos y con la «Próxima carga» incluida («Por cargar»).
 */
export async function GET(req: Request) {
  try {
    const r = await exigirCarga("carga", "ver", { escribe: false })
    if (r.respuesta) return r.respuesta
    const q = new URL(req.url).searchParams
    const sb = sbServicio()
    const puesto = await cargarPuestoPorId(sb, String(q.get("puesto_id") || ""))
    if (!puesto) return error("El puesto de carga no existe.", 404)
    const ahora = Date.now()
    // «Por cargar» de Cargas de hoy (17/12): solo lo programado de hoy de la planta real, con la «Próxima carga» incluida
    if (q.get("por_cargar")) {
      const programados = puesto.sistema === "indumix" ? await programadosDeHoy(sb, puesto, ahora, null, { conProxima: true }) : []
      return NextResponse.json({ programados })
    }
    let carga: any = null
    if (q.get("carga_id")) {
      const { data } = await sb.from("cargas").select("id, puesto_id, fin_at, inicio_at, created_at, m3, dispatch_id, pedido_id").eq("id", q.get("carga_id")).maybeSingle()
      if (!data || data.puesto_id !== puesto.id) return error("La carga no existe.", 404)
      carga = data
    }
    const hoy = !carga || esDeHoy(carga, ahora)
    const ref = carga ? new Date(carga.fin_at || carga.inicio_at || carga.created_at).getTime() : ahora
    const desde = hoy ? desdeListaDia(ahora) : ref - 3 * HORA
    const hasta = hoy ? ahora + 60_000 : ref + 3 * HORA
    const { data: ds, error: e } = await sb.from("dispatches")
      .select("id, plant_id, created_at, remito, remito_tipo, quantity_m3, formula_id, is_test_dispatch, mixers(license_plate), clients(name), construction_sites(name), formulas(code)")
      .eq("plant_id", puesto.plant_id).eq("is_test_dispatch", false).gte("created_at", new Date(desde).toISOString()).lte("created_at", new Date(hasta).toISOString())
      .order("created_at", { ascending: false }).limit(300)
    if (e) throw e
    const filas = (ds || []) as any[]
    const ids = filas.map((d) => d.id)
    const { data: cs } = ids.length ? await sb.from("cargas").select("id, dispatch_id, estado, completa_carga_id").in("dispatch_id", ids) : { data: [] }
    // Un despacho con cualquier carga viva (también simulada) no se puede unir: lo frena el índice de la base
    const conCarga = new Set(((cs || []) as any[]).filter((c) => !c.completa_carga_id && !["cancelada", "anulada"].includes(c.estado) && c.id !== carga?.id).map((c) => c.dispatch_id))
    const lista: DespachoLista[] = filas.map((d) => ({
      id: d.id, plant_id: d.plant_id, created_at: d.created_at, remito: d.remito, remito_tipo: d.remito_tipo, patente: d.mixers?.license_plate || null,
      obra: d.construction_sites?.name || null, cliente: d.clients?.name || null, formula: d.formulas?.code || null, m3: num(d.quantity_m3), is_test_dispatch: d.is_test_dispatch,
    }))
    const fin = carga ? new Date(carga.fin_at || carga.inicio_at || carga.created_at).getTime() : null
    // Una programada que espera el remito: los posibles son los remitos de su pedido que dejó la alerta
    let dePedido: string[] | null = null
    if (carga?.pedido_id && !carga.dispatch_id) {
      const { data: al } = await sb.from("alertas_carga").select("detalle").eq("carga_id", carga.id).eq("tipo", "carga_desde_indumix").in("estado", ["abierta", "esperando_planta"]).limit(1)
      dePedido = (((al || [])[0] as any)?.detalle?.posibles || []).map((x: any) => String(x?.id || "")).filter(Boolean)
    }
    const posibles = dePedido ? dePedido.filter((id) => !conCarga.has(id)) : carga && fin != null
      ? emparejarPorHora({ fin, m3: num(carga.m3) }, lista.filter((d) => !conCarga.has(d.id)).map((d) => ({ id: d.id, at: new Date(d.created_at).getTime(), m3: d.m3, formula_id: (filas.find((x) => x.id === d.id) || {}).formula_id }))).posibles
      : []
    const programados = hoy && puesto.sistema === "indumix" ? await programadosDeHoy(sb, puesto, ahora, carga?.id ?? null) : []
    return NextResponse.json({ programados, despachos: despachosParaUnir(lista, { plantId: puesto.plant_id, conCarga, posibles, desde, hasta }) })
  } catch (e) {
    return respuestaError(e)
  }
}
