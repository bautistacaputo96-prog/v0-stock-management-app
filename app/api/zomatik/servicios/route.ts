/**
 * Zomatik · remito del bombeo (servicios) contra la NP (docs/specs/2026-12-08-remitir-bombeo.md, fase 1).
 *
 *   GET  ?pedido=<id>          (despacho.cargar o programacion.cargar) Lee la NP en Zomatik (solo lectura, turno del
 *        robot) y devuelve lo pendiente de servicios, la propuesta por día y los remitos de bombeo del pedido. No escribe.
 *   POST { accion: "crear", pedido_id, np_codigo, dia, fecha, renglones: [{codigo, cantidad}], remitos_vistos }
 *        Confirmar: vuelve a leer la NP, registra el remito (zomatik_servicio_remito_crear) y el robot lo hace después de
 *        responder. 409 { motivo: "np_cambio" }: la NP tiene un remito nuevo, volver a abrir.
 *   POST { accion: "no_va", pedido_id, np_codigo, dia, motivo }       «No hay bombeo para remitir» de ese día.
 *   POST { accion: "reintentar", fila_id }                             Una fila que frenó antes de grabar vuelve a la cola.
 *   POST { accion: "a_mano", fila_id, numero, motivo }                 Solo gerencial: «Ya está remitido a mano».
 *   POST { accion: "anular", fila_id, motivo, confirmado_sin_remito? } Solo gerencial: no se remite.
 *        Los dos, para una fila 'revisar' / 'error' o un «a mano» del robot sin número (que bloquea su día).
 *
 * Las funciones de la base son SOLO del servidor (en producción no hay rebucret_*): el permiso se controla acá y el
 * usuario y si es gerencial salen de la sesión.
 */
import { NextResponse, after } from "next/server"
import { exigirSesion, respuestaError, respuestaModoLocal } from "@/lib/auth/servidor"
import { puedeCon, tipoDe, type UsuarioPermisos } from "@/lib/permisos"
import {
  aManoServicio, anularServicio, crearRemitoServicio, entradaCrearServicio, leerServiciosPedido, noVaServicio, procesarRemitosServicios, reintentarServicio,
} from "@/lib/zomatik/remito-servicios-servidor"
import { numeroRemitoTipeado } from "@/lib/zomatik/remito-aridos"
import { MSJ_SERVICIOS } from "@/lib/zomatik/remito-servicios"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const UUID = /^[0-9a-f-]{36}$/i
const SIN_PERMISO = "Lo hace quien despacha o programa."
/** Remitir el bombeo: quien despacha o programa (decisión del dueño del 08/12, P3). */
const puedeRemitir = (u: UsuarioPermisos) => puedeCon(u, "despacho", "cargar") || puedeCon(u, "programacion", "cargar")
const STATUS: Record<string, number> = { datos: 400, apagada: 409, falta_migracion: 409, sin_np: 422, cliente_sin_vinculo: 422, ocupado: 503, zomatik: 503, no_se_entiende: 422 }

export async function GET(req: Request) {
  try {
    const r = await exigirSesion()
    if (r.respuesta) return r.respuesta
    // Lee Zomatik con el turno del robot: en el modo prueba local, no
    if (r.sesion.local) return respuestaModoLocal()
    const u = r.sesion.usuario
    if (!puedeRemitir(u)) return NextResponse.json({ ok: false, error: SIN_PERMISO }, { status: 403 })
    const pedidoId = new URL(req.url).searchParams.get("pedido") || ""
    if (!UUID.test(pedidoId)) return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
    const out = await leerServiciosPedido({ pedidoId, usuario: u.name })
    const res = out.ok ? NextResponse.json(out) : NextResponse.json(out, { status: STATUS[out.motivo] ?? 422 })
    res.headers.set("Cache-Control", "no-store")
    return res
  } catch (e) {
    return respuestaError(e)
  }
}

export async function POST(req: Request) {
  // Al entrar (como /api/zomatik/remito): la lectura de Zomatik de «crear» ya gasta parte del tiempo de la función
  const inicio = Date.now()
  try {
    const r = await exigirSesion()
    if (r.respuesta) return r.respuesta
    if (r.sesion.local) return respuestaModoLocal()
    const u = r.sesion.usuario
    if (!puedeRemitir(u)) return NextResponse.json({ ok: false, error: SIN_PERMISO }, { status: 403 })
    const body = await req.json().catch(() => ({}))
    const accion = body?.accion
    const gerencial = tipoDe(u) === "gerencial"
    const motivoDe = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 500) : "")
    const filaId = typeof body?.fila_id === "string" && UUID.test(body.fila_id) ? body.fila_id : null

    if (accion === "crear") {
      const entrada = entradaCrearServicio(body)
      if (!entrada) return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
      const out = await crearRemitoServicio({ entrada, usuario: u.name })
      if (!out.ok) return NextResponse.json(out, { status: out.status })
      const id = out.data.id
      // El robot, después de responder (con el turno; si está ocupado, la toma la próxima pasada)
      after(() => procesarRemitosServicios({ usuario: u.name, inicio, filaId: id }).then(() => {}, (e) => console.error("[zomatik-servicios] remito al confirmar", id, (e as Error)?.message)))
      return NextResponse.json({ ok: true, id, mensaje: MSJ_SERVICIOS.confirmado })
    }

    if (accion === "no_va") {
      const pedidoId = typeof body?.pedido_id === "string" && UUID.test(body.pedido_id) ? body.pedido_id : null
      const npCodigo = Number(body?.np_codigo)
      const dia = typeof body?.dia === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.dia) ? body.dia : null
      const motivo = motivoDe(body?.motivo)
      if (!pedidoId || !Number.isInteger(npCodigo) || npCodigo <= 0 || !dia) return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
      if (motivo.replace(/\s+/g, "").length < 5) return NextResponse.json({ ok: false, error: "Escribí el motivo (al menos 5 letras)." }, { status: 400 })
      const out = await noVaServicio({ pedidoId, npCodigo, dia, motivo, usuario: u.name })
      return out.ok ? NextResponse.json({ ok: true }) : NextResponse.json(out, { status: out.status })
    }

    if (accion === "reintentar") {
      if (!filaId) return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
      const out = await reintentarServicio({ filaId, usuario: u.name })
      if (!out.ok) return NextResponse.json(out, { status: out.status })
      after(() => procesarRemitosServicios({ usuario: u.name, inicio, filaId }).then(() => {}, (e) => console.error("[zomatik-servicios] reintentar", filaId, (e as Error)?.message)))
      return NextResponse.json({ ok: true })
    }

    if (accion === "a_mano") {
      if (!gerencial) return NextResponse.json({ ok: false, error: "Solo un gerencial puede marcar un remito hecho a mano." }, { status: 403 })
      const numero = numeroRemitoTipeado(body?.numero)
      if (!filaId || !numero) return NextResponse.json({ ok: false, error: "Escribí el número del remito de Zomatik (ej.: RM 0001-00002261)." }, { status: 400 })
      const out = await aManoServicio({ filaId, numero, motivo: motivoDe(body?.motivo), usuario: u.name, gerencial })
      return out.ok ? NextResponse.json({ ok: true }) : NextResponse.json(out, { status: out.status })
    }

    if (accion === "anular") {
      if (!gerencial) return NextResponse.json({ ok: false, error: "Solo un gerencial puede anular un remito del bombeo." }, { status: 403 })
      if (!filaId) return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
      const out = await anularServicio({ filaId, motivo: motivoDe(body?.motivo), confirmadoSinRemito: body?.confirmado_sin_remito === true, usuario: u.name, gerencial })
      return out.ok ? NextResponse.json({ ok: true }) : NextResponse.json(out, { status: out.status })
    }

    return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
  } catch (e) {
    return respuestaError(e)
  }
}
