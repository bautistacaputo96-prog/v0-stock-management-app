/**
 * Zomatik Z2 · Nota de pedido de un pedido programado (spec 22 a 24).
 *
 *   GET  /api/zomatik/np?pedidos=id1,id2       estado de la NP de cada pedido, modo de la planta y control del despacho
 *   POST /api/zomatik/np {accion: "sincronizar", pedido_id, eleccion?}
 *        Después de guardar, cancelar o cambiar los m³ de un pedido: decide qué NP crear, vaciar o anular. La respuesta
 *        sale enseguida y el robot trabaja después (`after`). Con la llave apagada no hace nada.
 *   POST /api/zomatik/np {accion: "generar", pedido_id}            "Generar NP ahora" (programacion.cargar o editar): espera al robot
 *   POST /api/zomatik/np {accion: "revisada", np_id, decision}      un gerencial resuelve una NP "revisar" (otra | buena)
 *   POST /api/zomatik/np {accion: "saldo", np_id, decision}         NP con saldo: devolver | cerrada ("Ya la devolví") (programacion.cargar)
 *   POST /api/zomatik/np {accion: "edicion", pedido_id, edicion_id, decision, motivo?}  un gerencial resuelve un cambio de la NP
 *        trabado (revisar o error): reintentar | dejar ("Dejar la NP como está", con motivo). Spec 2026-11-18, 7.3.
 *   "generar" trabaja también los cambios de la NP del pedido (sin esperar los 2 min, también los de error).
 *   "sincronizar" devuelve `editadas`: los cambios de la NP que quedaron pendientes (salen en la pasada, a propósito).
 *   "sincronizar" acepta además `mover_fecha` (true/false): el pedido cambió de fecha y se decidió qué hacer con la NP.
 *   "sincronizar" acepta `precio_m3` (número o null = el de la lista; ausente = no se toca): solo con precios_np.editar y
 *   pudiendo ajustar el pedido (si no, se ignora). 0, negativo o no numérico: 400. El GET nunca trae precios (ver
 *   /api/zomatik/np/precio).
 *   "sincronizar" acepta `descarte_saldo: { motivo, np_ids }` (03/12/2026): «No sirve» del aviso de NP con saldo del mismo
 *   hormigón. Motivo de 5 a 200 caracteres, ids uuid; si no, 400. Solo con programacion.cargar (como la elección).
 *   "sincronizar" acepta `precios_items: { bombeo_m3?, bomba?, bomba_tipo?, fibra_kg? }` (11/12/2026, spec
 *   2026-12-11-pedido-precio-items): los precios por renglón de la NP nueva, con la misma regla que `precio_m3` (número,
 *   null = la lista, ausente = no se toca; algo que no es un precio: 400). `bomba_tipo` es solo de control: vale el del
 *   pedido guardado. Con ellos viene `remito`.
 */
import { NextResponse, after } from "next/server"
import { esErrorDeConfiguracion, exigirSesion, respuestaError, respuestaModoLocal } from "@/lib/auth/servidor"
import { puedeCon, puedeVincularDesdePedido, tipoDe } from "@/lib/permisos"
import { precioDelCuerpo, preciosItemsDelCuerpo } from "@/lib/zomatik/np"
import type { PreciosItems } from "@/lib/bombeo"
import { avisarFallaInesperada, esDeZomatik, decidirSaldo, estadoPedidos, faltaMigracion, procesarNp, revisarNp, sincronizarPedido, type DescarteSaldo, type Eleccion } from "@/lib/zomatik/np-servidor"
import { motivoDescarteValido } from "@/lib/zomatik/np-aviso-saldo"
import { procesarEdiciones, resolverEdicion } from "@/lib/zomatik/edicion-servidor"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const uuid = (s: unknown) => (typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s) ? s : null)

/**
 * Un error inesperado al programar el pedido o con "Generar NP ahora" (04/11): el pedido ya está guardado y la NP queda
 * pendiente (la pasada vuelve a mirar el pedido). Se le avisa a Bautista y se contesta claro.
 */
async function fallaInesperada(e: unknown, o: { accion: string; pedidoId: string; usuario: string }) {
  console.error("[zomatik-np] falla inesperada", o.accion, o.pedidoId, e)
  const avisado = await avisarFallaInesperada(e, `Falla inesperada con la NP · Pedido ${o.pedidoId.slice(0, 8)}`, (m) => [
    `Pedido ${o.pedidoId.slice(0, 8)} (${o.pedidoId})`,
    `Botón: ${o.accion === "generar" ? "Generar NP ahora" : "Guardar, cancelar o finalizar el pedido"} · ${o.usuario}`,
    `Error: ${m}`,
    "El pedido está guardado. La NP queda pendiente: la próxima pasada (cada 10 minutos) vuelve a mirar el pedido, o tocá \"Generar NP ahora\".",
  ])
  const que = esDeZomatik(e) ? "No se pudo generar la NP en Zomatik" : "No se pudo preparar la NP (error del sistema)"
  return NextResponse.json({ error: `${que}: queda pendiente y ${avisado ? "ya le avisamos a Bautista" : "avisale a Bautista"}.` }, { status: 500 })
}

/**
 * El robot que trabaja DESPUÉS de responder (`after`) se cayó con una excepción: el usuario ya vio "Generando la NP…",
 * así que se le avisa a Bautista. La NP queda como estaba (pendiente) y la próxima pasada la vuelve a tomar.
 */
async function caidaDespues(e: unknown, o: { pedidoId: string; usuario: string }) {
  console.error("[zomatik-np] procesar", (e as Error)?.message || e)
  await avisarFallaInesperada(e, `El robot de Zomatik se cayó generando la NP · Pedido ${o.pedidoId.slice(0, 8)}`, (m) => [
    `Pedido ${o.pedidoId.slice(0, 8)} (${o.pedidoId})`,
    `Qué se estaba haciendo: generar la NP después de guardar el pedido · ${o.usuario}`,
    `Error: ${m}`,
    "El pedido está guardado. La NP queda pendiente: la próxima pasada (cada 10 minutos) la vuelve a tomar, o tocá \"Generar NP ahora\".",
  ])
}

export async function GET(req: Request) {
  try {
    const r = await exigirSesion()
    if (r.respuesta) return r.respuesta
    const u = r.sesion.usuario
    if (!puedeCon(u, "programacion", "ver") && !puedeCon(u, "despacho", "ver")) return NextResponse.json({ error: "No tenés acceso." }, { status: 403 })
    const ids = (new URL(req.url).searchParams.get("pedidos") || "").split(",").map(uuid).filter(Boolean).slice(0, 300) as string[]
    try {
      const res = NextResponse.json(await estadoPedidos(ids))
      res.headers.set("Cache-Control", "no-store")
      return res
    } catch (e) {
      if (faltaMigracion(e)) return NextResponse.json({ porPedido: {}, plantas: {}, sinMigracion: true })
      throw e
    }
  } catch (e) {
    return respuestaError(e)
  }
}

export async function POST(req: Request) {
  // El tiempo de la función se cuenta desde acá (el robot no arranca una NP si quedan menos de 30 s)
  const inicio = Date.now()
  // Con un pedido y "sincronizar" / "generar" ya validados: un error inesperado avisa a Bautista
  let boton: { accion: string; pedidoId: string; usuario: string } | null = null
  try {
    const r = await exigirSesion()
    if (r.respuesta) return r.respuesta
    const s = r.sesion
    const u = s.usuario
    const body = await req.json().catch(() => ({}))
    const accion = String(body?.accion || "")
    if (s.local) return respuestaModoLocal()

    if (accion === "revisada") {
      if (tipoDe(u) !== "gerencial") return NextResponse.json({ error: "Solo un gerencial puede resolver una NP para revisar." }, { status: 403 })
      const id = uuid(body?.np_id)
      const decision = body?.decision === "buena" ? "buena" : body?.decision === "otra" ? "otra" : null
      if (!id || !decision) return NextResponse.json({ error: "Faltan datos" }, { status: 400 })
      const out = await revisarNp(id, decision, u.name, undefined, u.id)
      if (!out.ok) return NextResponse.json({ error: out.error }, { status: 409 })
      after(() => procesarNp({ usuario: u.name, inicio }).catch((e) => console.error("[zomatik-np] procesar", e?.message)))
      return NextResponse.json({ ok: true })
    }

    if (accion === "saldo") {
      if (!puedeCon(u, "programacion", "cargar")) return NextResponse.json({ error: "Es de Programación." }, { status: 403 })
      const id = uuid(body?.np_id)
      const decision = ["devolver", "cerrada"].includes(body?.decision) ? (body.decision as "devolver" | "cerrada") : null
      if (!id || !decision) return NextResponse.json({ error: "Faltan datos" }, { status: 400 })
      // "Ya la devolví" (DEVOL hecha a mano): solo un gerencial, con motivo
      const motivo = String(body?.motivo || "").trim().slice(0, 300)
      if (decision === "cerrada") {
        if (tipoDe(u) !== "gerencial") return NextResponse.json({ error: "\"Ya la devolví\" lo marca un gerencial." }, { status: 403 })
        if (motivo.replace(/\s/g, "").length < 5) return NextResponse.json({ error: "Contá cómo se devolvió (por ejemplo, el número de la DEVOL)." }, { status: 400 })
      }
      const out = await decidirSaldo(id, decision, u.name, undefined, motivo || null)
      if (!out.ok) return NextResponse.json({ error: out.error }, { status: 409 })
      if (decision === "devolver") after(() => procesarNp({ usuario: u.name, inicio }).catch((e) => console.error("[zomatik-np] procesar", e?.message)))
      return NextResponse.json(out)
    }

    if (accion === "edicion") {
      if (tipoDe(u) !== "gerencial") return NextResponse.json({ error: "Lo resuelve un gerencial." }, { status: 403 })
      const pid = uuid(body?.pedido_id)
      const id = uuid(body?.edicion_id)
      const decision = body?.decision === "reintentar" ? "reintentar" : body?.decision === "dejar" ? "dejar" : null
      if (!pid || !id || !decision) return NextResponse.json({ error: "Faltan datos" }, { status: 400 })
      const motivo = String(body?.motivo || "").trim().slice(0, 300)
      if (decision === "dejar" && motivo.replace(/\s/g, "").length < 5) return NextResponse.json({ error: "Contá por qué se deja la NP como está." }, { status: 400 })
      const out = await resolverEdicion({ pedidoId: pid, edicionId: id, decision, usuario: u.name, motivo: motivo || null })
      if (!out.ok) return NextResponse.json({ error: out.error }, { status: 409 })
      if (decision === "reintentar") after(() => procesarEdiciones({ usuario: u.name, pedidoId: pid, manual: true, inicio }).catch((e) => console.error("[zomatik-edicion] procesar", e?.message)))
      // "Dejar": si el pedido necesita más, la NP adicional sale ahora
      else after(() => procesarNp({ usuario: u.name, pedidoId: pid, inicio }).catch((e) => console.error("[zomatik-np] procesar", e?.message)))
      return NextResponse.json({ ok: true })
    }

    const pedidoId = uuid(body?.pedido_id)
    if (!pedidoId) return NextResponse.json({ error: "Falta el pedido" }, { status: 400 })
    const puedeProg = puedeCon(u, "programacion", "cargar")
    // "Generar NP ahora": también con programacion.editar (quien puede vincular desde el pedido puede reintentar, 04/11)
    if (accion === "generar" && !puedeVincularDesdePedido(u)) return NextResponse.json({ error: "\"Generar NP ahora\" es de Programación." }, { status: 403 })
    if (accion === "sincronizar" && !puedeProg && !puedeCon(u, "despacho", "cargar")) return NextResponse.json({ error: "No tenés permiso." }, { status: 403 })
    if (accion !== "sincronizar" && accion !== "generar") return NextResponse.json({ error: "Acción desconocida" }, { status: 400 })
    boton = { accion, pedidoId, usuario: u.name }

    const e = body?.eleccion
    const eleccion: Eleccion | null =
      puedeProg && e && (e.tipo === "nueva" || e.tipo === "proyecto" || e.tipo === "saldo")
        ? { tipo: e.tipo, proyecto_codigo: Number(e.proyecto_codigo) || null, tope_m3: e.tope_m3 === null || e.tope_m3 === undefined || e.tope_m3 === "" ? null : Number(e.tope_m3), np_id: uuid(e.np_id) }
        : null
    const moverFecha = body?.mover_fecha === true ? true : body?.mover_fecha === false ? false : null
    // Precio por m³ de la NP: sin el permiso se ignora (el pedido se sincroniza igual); con el permiso, se valida
    const pc = accion === "sincronizar" ? precioDelCuerpo(body, puedeCon(u, "precios_np", "editar")) : {}
    if ("error" in pc) return NextResponse.json({ error: pc.error }, { status: 400 })
    const precio = "precio" in pc ? pc.precio : undefined
    // Precios por renglón de la NP (11/12): igual que el precio por m³ (sin el permiso se ignoran)
    const pi = accion === "sincronizar" ? preciosItemsDelCuerpo(body, puedeCon(u, "precios_np", "editar")) : {}
    if ("error" in pi) return NextResponse.json({ error: pi.error }, { status: 400 })
    const tipoCuerpo = body?.precios_items?.bomba_tipo
    const preciosItems: PreciosItems | undefined = Object.keys(pi).length ? { ...pi, ...(tipoCuerpo === "arrastre" || tipoCuerpo === "pluma" ? { bomba_tipo: tipoCuerpo } : {}) } : undefined
    const remitoCuerpo = body?.remito === "R" || body?.remito === "X" ? (body.remito as "R" | "X") : null
    // «No sirve» del aviso de NP con saldo (03/12): motivo de 5 a 200 y las NP (uuid)
    let descarteSaldo: DescarteSaldo | null = null
    const ds = body?.descarte_saldo
    if (accion === "sincronizar" && puedeProg && ds !== undefined && ds !== null) {
      const ids = Array.isArray(ds?.np_ids) ? ds.np_ids.map(uuid) : []
      if (!motivoDescarteValido(ds?.motivo) || !ids.length || ids.length > 50 || ids.some((x: string | null) => !x)) return NextResponse.json({ error: "Escribí por qué no sirve la NP con saldo (de 5 a 200 letras)." }, { status: 400 })
      descarteSaldo = { motivo: String(ds.motivo).trim(), np_ids: ids as string[] }
    }
    let sync
    try {
      // El vendedor de las NP nuevas: el de quien guarda ahora (sesión del servidor)
      sync = await sincronizarPedido(pedidoId, u.name, eleccion, undefined, {
        mover_fecha: moverFecha, usuarioId: u.id, descarteSaldo,
        ...(precio !== undefined || preciosItems ? { usuario: u, remito: "remito" in pc ? pc.remito : remitoCuerpo } : {}),
        ...(precio !== undefined ? { precio } : {}),
        ...(preciosItems ? { preciosItems } : {}),
      })
    } catch (err) {
      if (faltaMigracion(err)) return NextResponse.json({ activo: false, motivo: "NP: se carga a mano en Zomatik", sinMigracion: true })
      throw err
    }
    if (!sync.activo || sync.error) return NextResponse.json(sync, { status: sync.activo && sync.error ? 400 : 200 })
    if (accion === "generar") {
      const proc = await procesarNp({ usuario: u.name, pedidoId, inicio })
      // Y el cambio de la NP del pedido, sin esperar los 2 min (también uno en error). Un error acá no tapa el de la NP
      let ediciones: Awaited<ReturnType<typeof procesarEdiciones>> | null = null
      try {
        ediciones = await procesarEdiciones({ usuario: u.name, pedidoId, manual: true, inicio })
      } catch (err) {
        console.error("[zomatik-edicion] generar", pedidoId, (err as Error)?.message)
      }
      return NextResponse.json({ ...sync, proceso: proc, ediciones })
    }
    // Primero se responde (la base ya quedó sincronizada); el robot trabaja después, dentro del tiempo que queda
    if (sync.creadas) after(() => procesarNp({ usuario: u.name, pedidoId, inicio }).catch((err) => caidaDespues(err, { pedidoId, usuario: u.name })))
    return NextResponse.json(sync)
  } catch (e) {
    if (boton && !esErrorDeConfiguracion(e)) return fallaInesperada(e, boton)
    return respuestaError(e)
  }
}
