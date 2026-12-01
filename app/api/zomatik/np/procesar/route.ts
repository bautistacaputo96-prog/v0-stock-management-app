/**
 * Zomatik Z2 · Pasada de las NP: sincroniza los pedidos de hoy en adelante (plantas con la llave prendida) y trabaja
 * las NP pendientes, las de un "Grabar" cortado (primero se busca la marca) y las que hay que vaciar. Después, las
 * ediciones de la NP por un cambio del pedido (docs/specs/2026-11-18-editar-np-al-cambiar-pedido.md). Después, Z1: la OF
 * de los despachos sin pedido (últimos 3 días), el aviso de despachos anulados o editados después de la OF y los
 * reintentos de OF + remito (spec 26).
 * Al final, la NP sin uso que se puede eliminar (docs/specs/2026-11-30-np-sin-abiertas.md, 5): una por pasada y solo con la
 * llave de la planta. Al principio, la confirmación de las que se mandaron a eliminar y se cortaron (solo lectura).
 *
 *   GET  /api/zomatik/np/procesar   cron: solo con `Authorization: Bearer <CRON_SECRET>` (lib/cron.ts). Cada 10 min
 *                                   desde un programador externo o pg_cron (pregunta 24.8.3); Vercel Hobby solo deja
 *                                   el cron diario de vercel.json.
 *   POST /api/zomatik/np/procesar   Programación abierta (cada 10 min, con sesión y programacion.cargar). Como mucho
 *                                   una pasada cada 9 min entre todos.
 */
import { NextResponse } from "next/server"
import { exigirSesion, respuestaError, respuestaModoLocal, sbServicio } from "@/lib/auth/servidor"
import { puedeCon } from "@/lib/permisos"
import { esLlamadaDeCron } from "@/lib/cron"
import { faltaMigracion, pasadaNp, procesarNp } from "@/lib/zomatik/np-servidor"
import { hoyAR } from "@/lib/zomatik/np"
import { controlarCambiosZ1, prepararOfSueltas, procesarZ1 } from "@/lib/zomatik/z1-servidor"
import { procesarEdiciones } from "@/lib/zomatik/edicion-servidor"
import { eliminarSinUso, recuperarEliminaciones } from "@/lib/zomatik/eliminar-servidor"
import { continuarRemitos } from "@/lib/zomatik/np-diferida-servidor"
import { ultimosDias } from "@/lib/zomatik/z1"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const CLAVE = "zomatik_np_pasada"
const ENTRE_PASADAS_MS = 9 * 60_000

async function correr(usuario: string, frenar: boolean, inicio: number) {
  const sb = sbServicio()
  if (frenar) {
    const { data } = await sb.from("integraciones").select("actualizado").eq("clave", CLAVE).maybeSingle()
    const ultima = (data as { actualizado?: string } | null)?.actualizado
    if (ultima && Date.now() - Date.parse(ultima) < ENTRE_PASADAS_MS) return NextResponse.json({ saltada: true })
  }
  await sb.from("integraciones").upsert({ clave: CLAVE, valor: usuario, actualizado: new Date().toISOString(), conectado_por: "sistema" } as never, { onConflict: "clave" })
  try {
    // Primero la base (como mucho 20 s); el robot, con lo que quede (no arranca una NP con menos de 30 s)
    const pasada = await pasadaNp(usuario, { inicio, hastaMs: 20_000 })
    // Lo que se mandó a eliminar y no se pudo confirmar: solo se lee. Un error acá no cambia la pasada
    let eliminaciones: unknown = null
    try {
      eliminaciones = await recuperarEliminaciones({ usuario, inicio })
    } catch (e) {
      console.error("[zomatik-eliminar] recuperar", (e as Error)?.message)
    }
    const proceso = await procesarNp({ usuario, inicio })
    // La NP adicional que esperaba un pedido completo (spec 2026-11-30, 4.5): se arman sus remitos. Nunca tira
    await continuarRemitos(proceso.hechas, usuario)
    // Editar la NP cuando el pedido cambió de m³: después de generar las NP (más urgente: el modo duro frena el despacho
    // sin NP) y antes de Z1. Con su llave apagada (o sin su migración) no hace nada; un error acá no cambia la pasada.
    let ediciones: unknown = null
    try {
      ediciones = await procesarEdiciones({ usuario, inicio })
    } catch (e) {
      console.error("[zomatik-edicion] pasada", (e as Error)?.message)
    }
    // Z1 (spec 26): OF de los despachos sin pedido y reintentos de OF + remito, con el tiempo que quede. Con la llave de
    // remitir apagada (o sin su migración) no hace nada; un error acá no cambia la pasada de las NP.
    let z1: unknown = null
    try {
      const dias = ultimosDias(hoyAR(), 3)
      const ofSueltas = await prepararOfSueltas(dias, usuario)
      const avisos = await controlarCambiosZ1(usuario, { dias })
      z1 = { ofSueltas, avisos, ...(await procesarZ1({ usuario, inicio })) }
    } catch (e) {
      console.error("[zomatik-z1] pasada", (e as Error)?.message)
    }
    // Una NP sin uso, con el tiempo que quede. Con la llave apagada (como nace) no hace nada ni abre Zomatik
    let eliminada: unknown = null
    try {
      eliminada = await eliminarSinUso({ usuario, inicio })
    } catch (e) {
      console.error("[zomatik-eliminar] pasada", (e as Error)?.message)
    }
    return NextResponse.json({ ok: true, pasada, proceso, ediciones, z1, eliminaciones, eliminada })
  } catch (e) {
    if (faltaMigracion(e)) return NextResponse.json({ ok: false, sinMigracion: true })
    throw e
  }
}

export async function GET(req: Request) {
  const inicio = Date.now()
  try {
    if (!process.env.CRON_SECRET || !esLlamadaDeCron(req)) return NextResponse.json({ error: "Solo el cron (con CRON_SECRET)." }, { status: 401 })
    return await correr("sistema (pasada de NP)", false, inicio)
  } catch (e) {
    return respuestaError(e)
  }
}

export async function POST() {
  const inicio = Date.now()
  try {
    const r = await exigirSesion()
    if (r.respuesta) return r.respuesta
    if (r.sesion.local) return respuestaModoLocal()
    if (!puedeCon(r.sesion.usuario, "programacion", "cargar")) return NextResponse.json({ error: "No tenés permiso." }, { status: 403 })
    return await correr(r.sesion.usuario.name, true, inicio)
  } catch (e) {
    return respuestaError(e)
  }
}
