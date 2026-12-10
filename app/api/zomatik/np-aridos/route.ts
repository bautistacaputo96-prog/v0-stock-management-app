/**
 * Zomatik · NP de áridos (docs/specs/2026-12-03-np-aridos.md, sección 5.1).
 *
 *   GET  ?plant_id=   (despacho.ver) Las NP de áridos abiertas de la planta, con lo que salió, lo que queda y sus salidas.
 *        { ok, activo, nps }. `precio_t` solo con precios_np.editar (si no, la clave no está). Sin la migración o con
 *        la llave apagada: activo = false (la pantalla no muestra el bloque).
 *   POST { accion: "traer", numero, plant_id }                       (despacho.cargar)
 *        Lee la NP en Zomatik (solo lectura, turno del robot), la controla y la registra.
 *        200 { ok, yaEstaba, np, avisos } · 422 { ok: false, motivo, error, sinVincular?, materiales? } · 503 · 409.
 *   GET  ?vinculos=1&plant_id=   (materia_prima.ver) Los áridos de la planta con su artículo de Zomatik (Materias Primas).
 *        { ok, migracion, materiales }. Sin la migración: migracion = false (la pantalla no muestra la columna).
 *   POST { accion: "vincular", material_id, plant_id, articulo_codigo (null = quitar), reemplazar?, mover?, motivo? }
 *        (materia_prima.editar) Nunca pisa sin aviso: 409 { motivo: "reemplaza" | "en_otro" } pide confirmación.
 *   POST { accion: "cerrar", np_id, motivo }                          (despacho.cargar) «No se entrega más».
 *   POST { accion: "salida", np_id, plant_id, fecha, patente, notes, created_by, supera_confirmado, renglones }
 *        (despacho.cargar) La salida contra la NP (registrar_salida_arido, con la clave de servicio y el usuario de la
 *        sesión). 409 { supera: true }: pedir la confirmación y repetir. Con el remito automático, el robot corre después.
 *   POST { accion: "anular", salida_id, motivo, confirmado_sin_remito? } (historial.borrar; con confirmado_sin_remito,
 *        además gerencial). POST { accion: "a_mano", salida_id, numero, motivo, confirmar_repetido? } (despacho.cargar y
 *        gerencial; si el número ya está en otra salida de la NP: 409 con `repetido` hasta que se confirme).
 *        Las funciones de la base son SOLO del servidor (08/12: en producción no hay rebucret_*).
 *   POST { accion: "remitir", salida_id }                             (despacho.cargar) «Remitir ahora» (fase 2): la salida
 *        frenada antes de grabar (o recién registrada) vuelve a 'pendiente' y el robot la remite después de responder.
 *
 * La salida y su anulación las llama el navegador directo a la base (registrar_salida_arido / anular_salida_arido).
 */
import { NextResponse, after } from "next/server"
import { esErrorDeConfiguracion, exigirSesion, respuestaError, respuestaModoLocal } from "@/lib/auth/servidor"
import { puedeCon, tipoDe } from "@/lib/permisos"
import { avisarFallaInesperada } from "@/lib/zomatik/np-servidor"
import { MSJ_ARIDOS } from "@/lib/zomatik/np-aridos"
import { procesarRemitosAridos, remitirAhora } from "@/lib/zomatik/remito-aridos-servidor"
import { anularSalidaAridoServidor, entradaSalidaArido, registrarSalidaArido, remitoAridoAManoServidor } from "@/lib/zomatik/np-aridos-servidor"
import { cerrarNpArido, faltaMigracionAridos, npsAridoAbiertas, traerNpArido, vincularMaterial, vinculosDePlanta } from "@/lib/zomatik/np-aridos-servidor"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const UUID = /^[0-9a-f-]{36}$/i
const sinCache = (res: NextResponse) => {
  res.headers.set("Cache-Control", "no-store")
  return res
}

export async function GET(req: Request) {
  try {
    const r = await exigirSesion()
    if (r.respuesta) return r.respuesta
    const u = r.sesion.usuario
    const q = new URL(req.url).searchParams
    const plantId = q.get("plant_id") || ""
    if (q.get("vinculos") === "1") {
      if (!puedeCon(u, "materia_prima", "ver")) return NextResponse.json({ ok: false, error: "Es de Materias Primas." }, { status: 403 })
      if (!UUID.test(plantId)) return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
      return sinCache(NextResponse.json({ ok: true, ...(await vinculosDePlanta({ plantId })) }))
    }
    if (!puedeCon(u, "despacho", "ver")) return NextResponse.json({ ok: false, error: "Es de Despacho." }, { status: 403 })
    if (!UUID.test(plantId)) return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
    try {
      const out = await npsAridoAbiertas({ plantId, conPrecio: puedeCon(u, "precios_np", "editar") })
      return sinCache(NextResponse.json({ ok: true, ...out }))
    } catch (e) {
      if (faltaMigracionAridos(e)) return sinCache(NextResponse.json({ ok: true, activo: false, migracion: false, nps: [] }))
      throw e
    }
  } catch (e) {
    return respuestaError(e)
  }
}

export async function POST(req: Request) {
  let traerDe: { numero: string; usuario: string } | null = null
  try {
    const r = await exigirSesion()
    if (r.respuesta) return r.respuesta
    const s = r.sesion
    const u = s.usuario
    if (s.local) return respuestaModoLocal()
    const body = await req.json().catch(() => ({}))
    const accion = body?.accion

    if (accion === "vincular") {
      if (!puedeCon(u, "materia_prima", "editar")) return NextResponse.json({ ok: false, error: MSJ_ARIDOS.sin_vincular_sin_permiso }, { status: 403 })
      const materialId = typeof body?.material_id === "string" ? body.material_id : ""
      const plantId = typeof body?.plant_id === "string" ? body.plant_id : ""
      const codigo = body?.articulo_codigo === null ? null : Number(body?.articulo_codigo)
      const motivo = typeof body?.motivo === "string" ? body.motivo.trim().slice(0, 500) : null
      if (!UUID.test(materialId) || !UUID.test(plantId) || (codigo !== null && !Number.isInteger(codigo))) return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
      try {
        const out = await vincularMaterial({ materialId, plantId, articuloCodigo: codigo, usuario: u.name, reemplazar: body?.reemplazar === true, mover: body?.mover === true, motivo })
        return out.ok ? NextResponse.json(out) : NextResponse.json(out, { status: out.status })
      } catch (e) {
        if (faltaMigracionAridos(e)) return NextResponse.json({ ok: false, error: MSJ_ARIDOS.falta_migracion }, { status: 409 })
        throw e
      }
    }

    if (accion === "cerrar") {
      if (!puedeCon(u, "despacho", "cargar")) return NextResponse.json({ ok: false, error: "Es de Despacho." }, { status: 403 })
      const npId = typeof body?.np_id === "string" ? body.np_id : ""
      const motivo = typeof body?.motivo === "string" ? body.motivo.trim() : ""
      if (!UUID.test(npId)) return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
      if (motivo.replace(/\s+/g, "").length < 5 || motivo.length > 500) return NextResponse.json({ ok: false, error: "Escribí el motivo (al menos 5 letras)." }, { status: 400 })
      try {
        const out = await cerrarNpArido({ npId, motivo, usuario: u.name })
        return out.ok ? NextResponse.json(out) : NextResponse.json(out, { status: out.status })
      } catch (e) {
        if (faltaMigracionAridos(e)) return NextResponse.json({ ok: false, error: MSJ_ARIDOS.falta_migracion }, { status: 409 })
        throw e
      }
    }

    const gerencial = tipoDe(u) === "gerencial"
    const motivoDe = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 500) : "")
    const salidaIdDe = (v: unknown) => (typeof v === "string" && UUID.test(v) ? v : null)

    if (accion === "salida") {
      if (!puedeCon(u, "despacho", "cargar")) return NextResponse.json({ ok: false, error: "Es de Despacho." }, { status: 403 })
      const entrada = entradaSalidaArido(body)
      if (!entrada) return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
      const out = await registrarSalidaArido({ entrada, usuario: u.name })
      if (!out.ok) return NextResponse.json(out, { status: out.status })
      const salidaId = out.data.salida_id
      if (out.data.remitir && salidaId) {
        const inicio = Date.now()
        // Con el remito automático de la planta: el robot lo hace ya (si está ocupado, la próxima pasada)
        after(() => procesarRemitosAridos({ usuario: u.name, inicio, salidaId }).then(() => {}, (e) => console.error("[zomatik-np-aridos] remito al registrar", salidaId, (e as Error)?.message)))
      }
      return NextResponse.json({ ok: true, ...out.data })
    }

    if (accion === "anular") {
      if (!puedeCon(u, "historial", "borrar")) return NextResponse.json({ ok: false, error: "Hace falta el permiso de eliminar o anular despachos." }, { status: 403 })
      const salidaId = salidaIdDe(body?.salida_id)
      const confirmado = body?.confirmado_sin_remito === true
      if (!salidaId) return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
      if (confirmado && !gerencial) return NextResponse.json({ ok: false, error: "Solo un gerencial puede anular una salida con el remito en duda." }, { status: 403 })
      const out = await anularSalidaAridoServidor({ salidaId, motivo: motivoDe(body?.motivo), confirmadoSinRemito: confirmado, usuario: u.name, gerencial })
      return out.ok ? NextResponse.json({ ok: true, ...out.data }) : NextResponse.json(out, { status: out.status })
    }

    if (accion === "a_mano") {
      if (!puedeCon(u, "despacho", "cargar") || !gerencial) return NextResponse.json({ ok: false, error: "Solo un gerencial puede marcar un remito hecho a mano." }, { status: 403 })
      const salidaId = salidaIdDe(body?.salida_id)
      const numero = typeof body?.numero === "string" ? body.numero.trim().slice(0, 30) : ""
      if (!salidaId || !numero) return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
      const out = await remitoAridoAManoServidor({ salidaId, numero, motivo: motivoDe(body?.motivo), usuario: u.name, gerencial, confirmarRepetido: body?.confirmar_repetido === true })
      return out.ok ? NextResponse.json({ ok: true, ...out.data }) : NextResponse.json(out, { status: out.status })
    }

    if (accion === "remitir") {
      if (!puedeCon(u, "despacho", "cargar")) return NextResponse.json({ ok: false, error: "Es de Despacho." }, { status: 403 })
      const salidaId = typeof body?.salida_id === "string" ? body.salida_id : ""
      if (!UUID.test(salidaId)) return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
      const out = await remitirAhora({ salidaId, usuario: u.name })
      if (!out.ok) return NextResponse.json(out, { status: out.status })
      const inicio = Date.now()
      // El robot, después de responder (con el turno; si está ocupado, la toma la próxima pasada)
      after(() => procesarRemitosAridos({ usuario: u.name, inicio, salidaId }).then(() => {}, (e) => console.error("[zomatik-np-aridos] remitir", salidaId, (e as Error)?.message)))
      return NextResponse.json({ ok: true })
    }

    if (accion !== "traer") return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
    if (!puedeCon(u, "despacho", "cargar")) return NextResponse.json({ ok: false, error: "Es de Despacho." }, { status: 403 })
    const numero = typeof body?.numero === "string" ? body.numero.trim() : ""
    const plantId = typeof body?.plant_id === "string" ? body.plant_id : ""
    if (!numero || numero.length > 30 || !UUID.test(plantId)) return NextResponse.json({ ok: false, error: "Faltan datos" }, { status: 400 })
    traerDe = { numero, usuario: u.name }
    let out
    try {
      out = await traerNpArido({ numero, plantId, usuario: u.name, conPrecio: puedeCon(u, "precios_np", "editar") })
    } catch (e) {
      if (faltaMigracionAridos(e)) return NextResponse.json({ ok: false, motivo: "falta_migracion", error: MSJ_ARIDOS.falta_migracion }, { status: 409 })
      throw e
    }
    if (out.ok) return sinCache(NextResponse.json(out))
    const status = out.motivo === "datos" ? 400 : out.motivo === "apagada" || out.motivo === "falta_migracion" ? 409 : out.motivo === "ocupado" || out.motivo === "zomatik" ? 503 : 422
    return NextResponse.json(out, { status })
  } catch (e) {
    if (!traerDe || esErrorDeConfiguracion(e)) return respuestaError(e)
    console.error("[zomatik-np-aridos] traer", traerDe.numero, e)
    const de = traerDe
    const avisado = await avisarFallaInesperada(e, `Falla inesperada al traer la NP de áridos ${de.numero}`, (m) => [`NP tipeada: ${de.numero}`, `Quién: ${de.usuario}`, `Error: ${m}`])
    return NextResponse.json({ ok: false, error: `No se pudo traer la NP (error del sistema). ${avisado ? "Ya le avisamos a Bautista." : "Avisale a Bautista."}` }, { status: 500 })
  }
}
