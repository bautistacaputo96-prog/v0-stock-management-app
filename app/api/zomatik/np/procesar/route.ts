/**
 * Zomatik Z2 · Pasada de las NP: sincroniza los pedidos de hoy en adelante (plantas con la llave prendida) y trabaja
 * las NP pendientes, las de un "Grabar" cortado (primero se busca la marca) y las que hay que vaciar. Después, las
 * ediciones de la NP por un cambio del pedido (docs/specs/2026-11-18-editar-np-al-cambiar-pedido.md). Después, Z1: la OF
 * de los despachos sin pedido (últimos 3 días), el aviso de despachos anulados o editados después de la OF y los
 * reintentos de OF + remito (spec 26).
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
import { ultimosDias } from "@/lib/zomatik/z1"
import { procesarRemitosAridos } from "@/lib/zomatik/remito-aridos-servidor"
import { procesarRemitosServicios } from "@/lib/zomatik/remito-servicios-servidor"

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
    const proceso = await procesarNp({ usuario, inicio })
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
    // Remito de las salidas de áridos (docs/specs/2026-12-03-np-aridos.md, fase 2): con su llave apagada (o sin su
    // migración) no hace nada; un error acá no cambia la pasada.
    let aridos: unknown = null
    try {
      aridos = await procesarRemitosAridos({ usuario, inicio })
    } catch (e) {
      console.error("[zomatik-np-aridos] remitos", (e as Error)?.message)
    }
    // Remito del bombeo (docs/specs/2026-12-08-remitir-bombeo.md, 1.g): las filas confirmadas que quedaron en la cola, si
    // queda tiempo. Con su llave apagada (o sin su migración) no hace nada; un error acá no cambia la pasada.
    let servicios: unknown = null
    try {
      servicios = await procesarRemitosServicios({ usuario, inicio })
    } catch (e) {
      console.error("[zomatik-servicios] remitos", (e as Error)?.message)
    }
    return NextResponse.json({ ok: true, pasada, proceso, ediciones, z1, aridos, servicios })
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
