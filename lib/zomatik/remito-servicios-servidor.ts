/**
 * Zomatik · remito de servicios (bombeo) contra la NP (docs/specs/2026-12-08-remitir-bombeo.md, fase 1). SOLO servidor
 * (la ruta /api/zomatik/servicios y la pasada).
 *
 *   leerServiciosPedido   1.a: el pedido, sus NP y días, y lo pendiente de servicios de cada NP en Zomatik (PEND ENT DET,
 *                         solo lectura, con el turno del robot: espera 15 s y si no, «ocupado»). No escribe nada.
 *   crearRemitoServicio   1.c: vuelve a leer la NP (pendiente y remitos al confirmar), controla lo que manda la pantalla
 *                         y llama a zomatik_servicio_remito_crear (clave de servicio, con el usuario de la sesión).
 *   procesarRemitosServicios  1.d: con el turno del robot, toma las filas 'pendiente' (vencidas, o una sola) y hace el
 *                         remito sin OF (`generarRemitoSinOf`). Cada paso se guarda solo si la fila sigue 'generando'; el
 *                         número se guarda ANTES de grabar; un corte después de Grabar se busca primero por número y marca.
 *   noVa / aMano / anular / reintentar / estadoServicios  1.b, 1.f y el estado para Despacho.
 *
 * LLAVE PROPIA: `zomatik_np_config.remitir_servicios_activo` (APAGADA) y además `activo` (NP) y `deposito`.
 * `llaveServicios()` es el único lugar que arma la llave que pide `navegadorZ1()` para estos remitos.
 * Sin la migración 202612081300 (no existe la tabla o la columna): no hace nada (la lectura dice que falta).
 */
import { sbServicio } from "@/lib/auth/servidor"
import { navegadorZ1, mensajeZomatik } from "@/lib/zomatik/cliente"
import { actividadNp, avisarErrorZomatik, avisarGerenciales, esFallaDeAcceso } from "@/lib/zomatik/np-servidor"
import { comprobanteDeNumero, diaAR, hoyAR, numeroNormalizado, quedaTiempo } from "@/lib/zomatik/np"
import { MAX_SIN_STOCK, claveRemito, entregaRemito, type RemitoNuestro } from "@/lib/zomatik/z1"
import { elegirNumeroRemito, errorInterno, type LlaveZ1, type ResultadoZ1 } from "@/lib/zomatik/z1-robot"
import type { NavegadorNp } from "@/lib/zomatik/np-robot"
import { generarRemitoSinOf, type TextosRemitoSinOf } from "@/lib/zomatik/remito-aridos-robot"
import { PASOS_REMITO_GRABADO } from "@/lib/zomatik/remito-aridos"
import { remitosNuestros, serviciosConocidos } from "@/lib/zomatik/z1-servidor"
import { DEPENDENCIAS_SALDO, leerPendDet, type DependenciasSaldo } from "@/lib/zomatik/saldo-cliente-servidor"
import type { NpPendDet } from "@/lib/zomatik/saldo-cliente"
import {
  MSJ_SERVICIOS, PASOS_SERVICIO_ANTES_DE_GRABAR, SERVICIOS_POR_DEFECTO, observacionesServicio, propuestaServicios, servicioBloquea, servicioEnDuda, textoRenglonesServicio,
  validarServicios, type PedidoServicios,
} from "@/lib/zomatik/remito-servicios"

type SB = ReturnType<typeof sbServicio>

const CODIGOS_FALTA = ["42703", "42P01", "PGRST204", "PGRST205"]
const faltaMigracionServicios = (e: unknown) => CODIGOS_FALTA.includes(String((e as { code?: string } | null)?.code || ""))
const r3 = (n: number) => Math.round(n * 1000) / 1000

// ---------------------------------------------------------------------------
// Llave
// ---------------------------------------------------------------------------

export type ConfigServicios = {
  plant_id: string; activo: boolean; deposito: number | null; remitir_servicios_activo: boolean; remitir_servicios_desde: string | null; servicios_articulos: number[] | null
}

/** Config por planta. Sin la migración (42703) u otro error: vacío (todo apagado). */
export async function configServicios(sb: SB): Promise<Record<string, ConfigServicios>> {
  const { data, error } = await sb.from("zomatik_np_config").select("plant_id, activo, deposito, remitir_servicios_activo, remitir_servicios_desde, servicios_articulos")
  if (error) return {}
  return Object.fromEntries(((data as ConfigServicios[]) || []).map((c) => [c.plant_id, c]))
}

/** El ÚNICO lugar que arma la llave del remito de servicios: NP y servicios prendidos en la planta, y su depósito. */
export function llaveServicios(c: ConfigServicios | undefined): LlaveZ1 | null {
  return c?.activo === true && c.remitir_servicios_activo === true && Number(c.deposito) > 0 ? { remitir: true, plantId: c.plant_id } : null
}

const articulosDe = (c: ConfigServicios | undefined) => (c?.servicios_articulos?.length ? c.servicios_articulos : SERVICIOS_POR_DEFECTO).map(Number)

// ---------------------------------------------------------------------------
// Filas
// ---------------------------------------------------------------------------

export type RenglonServicioDB = { codigo: number; nombre: string; cantidad: number; pendiente_leido?: number | null }
export type FilaServicioDB = {
  id: string; scheduled_dispatch_id: string | null; np_id: string | null; np_codigo: number; np_numero: string; plant_id: string; dia: string | null; fecha: string | null
  comprobante: "7" | "19" | null; marca: string | null; renglones: RenglonServicioDB[] | null; remitos_vistos: string[] | null; estado: string; paso: string | null
  mensaje: string | null; motivo: string | null; remito_numero: string | null; remito_codigo: number | null; intentos: number; proximo_intento: string | null
  en_curso_desde: string | null; sin_stock: number | null; aviso_at: string | null; created_at: string; created_by: string | null
}
const COLUMNAS_FILA =
  "id, scheduled_dispatch_id, np_id, np_codigo, np_numero, plant_id, dia, fecha, comprobante, marca, renglones, remitos_vistos, estado, paso, mensaje, motivo, remito_numero, remito_codigo, intentos, proximo_intento, en_curso_desde, sin_stock, aviso_at, created_at, created_by"

/** Lo que ve la pantalla de una fila (sin la marca ni los remitos vistos). */
export type FilaServicio = {
  id: string; estado: string; dia: string | null; fecha: string | null; np_numero: string; np_codigo: number; renglones: RenglonServicioDB[]; remito_numero: string | null
  mensaje: string | null; motivo: string | null; en_duda: boolean; reintentar: boolean; created_by: string | null
  /** 'a_mano' del robot sin número: bloquea su día y NP hasta que lo resuelva un gerencial («a mano» o «Anular») */
  bloquea: boolean
}
const puedeReintentar = (f: { estado: string; paso: string | null }) => f.estado === "error" ? !PASOS_REMITO_GRABADO.includes(f.paso || "") : f.estado === "revisar" && PASOS_SERVICIO_ANTES_DE_GRABAR.includes(f.paso || "inicio")
const paraPantalla = (f: FilaServicioDB): FilaServicio => ({
  id: f.id, estado: f.estado, dia: f.dia, fecha: f.fecha, np_numero: f.np_numero, np_codigo: f.np_codigo, renglones: f.renglones || [], remito_numero: f.remito_numero,
  mensaje: f.mensaje, motivo: f.motivo, en_duda: servicioEnDuda(f), reintentar: puedeReintentar(f), created_by: f.created_by, bloquea: servicioBloquea(f),
})

/** Los días de una NP con un «a mano» del robot sin número: no se vuelven a remitir (propuesta en 0, crear rechaza). */
const diasBloqueados = (filas: FilaServicioDB[], npCodigo: number) => [...new Set(filas.filter((f) => f.np_codigo === npCodigo && f.dia && servicioBloquea(f)).map((f) => f.dia as string))]

/** Lo ya remitido (ok, o a mano confirmado con número) por día y artículo, de una NP. */
function yaRemitidoDe(filas: FilaServicioDB[], npCodigo: number): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {}
  for (const f of filas) {
    if (f.np_codigo !== npCodigo || !f.dia || !(f.estado === "ok" || (f.estado === "a_mano" && f.remito_numero))) continue
    const d = (out[f.dia] ||= {})
    for (const r of f.renglones || []) d[String(r.codigo)] = r3((d[String(r.codigo)] || 0) + Number(r.cantidad || 0))
  }
  return out
}

// ---------------------------------------------------------------------------
// 1.a Lectura para el diálogo
// ---------------------------------------------------------------------------

export type NpServicios = {
  np_codigo: number; numero: string
  /** false: la NP no figura en PEND ENT DET (no le queda nada pendiente). */
  enReporte: boolean
  renglones: { codigo: number; nombre: string; pendiente: number }[]
  /** Artículos de servicio que la NP trae más de una vez (no se ofrecen: van a mano). */
  dobles: string[]
  remitos_vistos: string[]
  /** Días bloqueados por un «a mano» del robot sin número (los resuelve un gerencial) */
  bloqueados: string[]
  /** día → código → cantidad propuesta (D5; 0 en los días bloqueados) */
  propuesta: Record<string, Record<string, number>>
}

export type LecturaServicios =
  | {
    ok: true; pedido: { id: string; plant_id: string; cliente: string | null; obra: string | null; metodo_descarga: string | null; bomba_la_pone: string | null }
    dias: { dia: string; m3: number }[]; nps: NpServicios[]; filas: FilaServicio[]; hoy: string; leido: string
  }
  | { ok: false; motivo: "datos" | "apagada" | "falta_migracion" | "sin_np" | "cliente_sin_vinculo" | "ocupado" | "zomatik" | "no_se_entiende"; error: string }

const no = (motivo: Extract<LecturaServicios, { ok: false }>["motivo"], error: string): LecturaServicios => ({ ok: false, motivo, error })

const ESPERA_TURNO_MS = 15_000
const ENTRE_INTENTOS_MS = 3_000
const RENOVAR_MS = 10_000
const TOPE_LECTURA_MS = 40_000

type PedidoDB = PedidoServicios & { id: string; plant_id: string | null; client_id: string | null; construction_sites?: { name?: string | null } | null }

export async function leerServiciosPedido(o: { pedidoId: string; usuario: string; sb?: SB; dep?: DependenciasSaldo }): Promise<LecturaServicios> {
  const sb = o.sb ?? sbServicio()
  const dep = o.dep ?? DEPENDENCIAS_SALDO
  const ahora = dep.ahora ?? Date.now
  const esperar = dep.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const leer = dep.leer ?? leerPendDet

  // El pedido (sin las columnas de feat/bombeo-np, 42703: la regla simple)
  const base = "id, plant_id, client_id, metodo_descarga, bomba_la_pone, construction_sites(name)"
  let { data: pd, error: ep } = await sb.from("scheduled_dispatches").select(`${base}, bomba_tipo, bomba_unidades, bomba_m3`).eq("id", o.pedidoId).maybeSingle()
  if (ep && (ep as { code?: string }).code === "42703") ({ data: pd, error: ep } = await sb.from("scheduled_dispatches").select(base).eq("id", o.pedidoId).maybeSingle())
  if (ep) throw ep
  const ped = pd as unknown as PedidoDB | null
  if (!ped?.plant_id) return no("datos", "El pedido no existe.")
  const cfg = (await configServicios(sb))[ped.plant_id]
  if (!llaveServicios(cfg)) return no("apagada", MSJ_SERVICIOS.apagado)

  const { data: fs, error: ef } = await sb.from("zomatik_remito_servicio").select(COLUMNAS_FILA).eq("scheduled_dispatch_id", ped.id).order("created_at")
  if (ef) {
    if (faltaMigracionServicios(ef)) return no("falta_migracion", MSJ_SERVICIOS.falta_migracion)
    throw ef
  }
  const filas = (fs as unknown as FilaServicioDB[]) || []

  // Las NP que usa el pedido (de la planta, en Zomatik), una por código (las hermanas comparten el código)
  const { data: us, error: eu } = await sb.from("zomatik_np_uso").select("np_id, created_at").eq("scheduled_dispatch_id", ped.id).eq("activo", true).order("created_at")
  if (eu) throw eu
  const usos = (us as { np_id: string }[]) || []
  const { data: ns, error: en } = usos.length
    ? await sb.from("zomatik_np").select("id, numero, zomatik_codigo, client_id, plant_id, estado").in("id", usos.map((u) => u.np_id))
    : { data: [], error: null }
  if (en) throw en
  type NpDB = { id: string; numero: string | null; zomatik_codigo: number | null; client_id: string | null; plant_id: string | null; estado: string }
  const porId = new Map(((ns as NpDB[]) || []).map((n) => [n.id, n]))
  const porCodigo = new Map<number, NpDB>()
  for (const u of usos) {
    const n = porId.get(u.np_id)
    if (!n || n.estado !== "ok" || !n.numero || !n.zomatik_codigo || n.plant_id !== ped.plant_id || !comprobanteDeNumero(n.numero)) continue
    if (!porCodigo.has(n.zomatik_codigo)) porCodigo.set(n.zomatik_codigo, n)
  }
  if (!porCodigo.size) return no("sin_np", "El pedido no tiene una NP de Zomatik de esta planta en el sistema.")

  // Los días con despachos (día en Argentina, sin pruebas) y sus m³
  const { data: ds, error: ed } = await sb.from("dispatches").select("id, quantity_m3, dispatch_date, is_test_dispatch").eq("scheduled_dispatch_id", ped.id)
  if (ed) throw ed
  const m3PorDia = new Map<string, number>()
  for (const d of (ds as { quantity_m3: number | string | null; dispatch_date: string | null; is_test_dispatch: boolean | null }[]) || []) {
    if (d.is_test_dispatch || !d.dispatch_date) continue
    const dia = diaAR(d.dispatch_date)
    m3PorDia.set(dia, r3((m3PorDia.get(dia) || 0) + (Number(d.quantity_m3) || 0)))
  }
  const dias = [...m3PorDia.entries()].filter(([, m3]) => m3 > 0).sort(([a], [b]) => a.localeCompare(b)).map(([dia, m3]) => ({ dia, m3 }))
  if (!dias.length) return no("datos", "El pedido no tiene despachos.")

  // El cliente de cada NP (casi siempre uno solo) con su código y razón social de Zomatik
  const clientes = [...new Set([...porCodigo.values()].map((n) => n.client_id || ped.client_id).filter((x): x is string => !!x))]
  if (!clientes.length) return no("cliente_sin_vinculo", "El cliente no está vinculado con Zomatik.")
  const { data: cs, error: ec } = await sb.from("clients").select("id, name, zomatik_codigo").in("id", clientes)
  if (ec) throw ec
  const cli = new Map(((cs as { id: string; name: string; zomatik_codigo: number | null }[]) || []).map((c) => [c.id, c]))
  if (clientes.some((c) => !cli.get(c)?.zomatik_codigo)) return no("cliente_sin_vinculo", "El cliente no está vinculado con Zomatik.")
  const codigosCli = [...new Set(clientes.map((c) => Number(cli.get(c)!.zomatik_codigo)))]
  const { data: zc } = await sb.from("zomatik_clientes").select("codigo, razon_social").in("codigo", codigosCli)
  const razon = new Map(((zc as { codigo: number; razon_social: string | null }[]) || []).map((x) => [Number(x.codigo), x.razon_social]))

  // PEND ENT DET con el turno del robot (una sola sesión en Zomatik a la vez)
  const t0 = ahora()
  const quien = `servicios·${o.usuario}·${t0.toString(36)}`
  const tomar = () => sb.rpc("zomatik_robot_tomar", { p_quien: quien, p_segundos: 60 })
  let { data: turno, error: eT } = await tomar()
  if (eT) throw eT
  while (turno !== true && ahora() - t0 < ESPERA_TURNO_MS) {
    await esperar(ENTRE_INTENTOS_MS)
    ;({ data: turno, error: eT } = await tomar())
    if (eT) throw eT
  }
  if (turno !== true) return no("ocupado", MSJ_SERVICIOS.ocupado)
  const latido = setInterval(() => {
    tomar().then(() => {}, () => {})
  }, RENOVAR_MS)
  ;(latido as { unref?: () => void }).unref?.()
  const reporte: NpPendDet[] = []
  try {
    await conTope((async () => {
      const nav = await dep.navegadorLectura()
      for (const codigo of codigosCli) {
        const nombre = razon.get(codigo) || [...cli.values()].find((c) => Number(c.zomatik_codigo) === codigo)?.name || ""
        reporte.push(...(await leer(nav, { idcliente: codigo, cliente: nombre })))
      }
    })(), TOPE_LECTURA_MS)
  } catch (e) {
    const x = (e ?? {}) as { codigo?: unknown; name?: string }
    if (esFallaDeAcceso(e) || x.name === "AbortError") return no("zomatik", MSJ_SERVICIOS.zomatik)
    if (x.codigo === "formato") return no("no_se_entiende", MSJ_SERVICIOS.no_se_entiende)
    throw e
  } finally {
    clearInterval(latido)
    await sb.rpc("zomatik_robot_soltar", { p_quien: quien }).then(() => {}, () => {})
  }

  const lista = new Set(articulosDe(cfg))
  const nps: NpServicios[] = []
  for (const n of porCodigo.values()) {
    const numero = String(n.numero)
    const enR = reporte.find((x) => numeroNormalizado(x.numero) === numeroNormalizado(numero) && x.comprobante === comprobanteDeNumero(numero))
    const deServicio = (enR?.renglones || []).filter((r) => lista.has(Number(r.codigo)))
    const cuenta = new Map<string, number>()
    for (const r of deServicio) cuenta.set(r.codigo, (cuenta.get(r.codigo) || 0) + 1)
    const dobles = [...new Set(deServicio.filter((r) => (cuenta.get(r.codigo) || 0) > 1).map((r) => r.nombre || r.codigo))]
    const renglones = deServicio.filter((r) => cuenta.get(r.codigo) === 1 && r.pendiente > 0.0005).map((r) => ({ codigo: Number(r.codigo), nombre: r.nombre, pendiente: r.pendiente }))
    const bloqueados = diasBloqueados(filas, Number(n.zomatik_codigo))
    const propuesta = propuestaServicios({ pedido: ped, dias, renglones, yaRemitido: yaRemitidoDe(filas, Number(n.zomatik_codigo)) })
    for (const d of bloqueados) if (propuesta[d]) propuesta[d] = Object.fromEntries(Object.keys(propuesta[d]).map((k) => [k, 0]))
    nps.push({ np_codigo: Number(n.zomatik_codigo), numero, enReporte: !!enR, renglones, dobles, remitos_vistos: enR?.remitos || [], bloqueados, propuesta })
  }
  return {
    ok: true,
    pedido: {
      id: ped.id, plant_id: ped.plant_id, cliente: cli.get(clientes[0])?.name ?? null, obra: ped.construction_sites?.name ?? null,
      metodo_descarga: ped.metodo_descarga ?? null, bomba_la_pone: ped.bomba_la_pone ?? null,
    },
    dias, nps, filas: filas.map(paraPantalla), hoy: hoyAR(), leido: new Date(ahora()).toISOString(),
  }
}

/** Tope duro: si la lectura no terminó a tiempo, "sin respuesta" (lo que llegue después se descarta). */
async function conTope<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined
  const corte = new Promise<never>((_, rechazar) => {
    t = setTimeout(() => rechazar(Object.assign(new Error("Zomatik tardó demasiado"), { codigo: "sin_respuesta" })), ms)
  })
  p.catch(() => {})
  try {
    return await Promise.race([p, corte])
  } finally {
    if (t) clearTimeout(t)
  }
}

// ---------------------------------------------------------------------------
// 1.c Confirmar
// ---------------------------------------------------------------------------

export type EntradaCrearServicio = { pedidoId: string; npCodigo: number; dia: string; fecha: string; renglones: { codigo: number; texto: string }[]; vistos: string[] }
export type Respuesta<T = Record<string, unknown>> = { ok: true; data: T } | { ok: false; error: string; status: number; motivo?: string }

const STATUS_LECTURA: Record<Extract<LecturaServicios, { ok: false }>["motivo"], number> = {
  datos: 400, apagada: 409, falta_migracion: 409, sin_np: 422, cliente_sin_vinculo: 422, ocupado: 503, zomatik: 503, no_se_entiende: 422,
}

/** Lo que manda la pantalla, controlado (nunca el usuario: ese sale de la sesión). null si algo no tiene forma. */
export function entradaCrearServicio(body: unknown): EntradaCrearServicio | null {
  const b = (body ?? {}) as Record<string, unknown>
  const uuid = (v: unknown) => (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null)
  const fecha = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
  const pedidoId = uuid(b.pedido_id)
  const npCodigo = Number(b.np_codigo)
  const dia = fecha(b.dia)
  const f = fecha(b.fecha)
  if (!pedidoId || !Number.isInteger(npCodigo) || npCodigo <= 0 || !dia || !f || !Array.isArray(b.renglones) || !b.renglones.length || b.renglones.length > 10) return null
  const renglones: { codigo: number; texto: string }[] = []
  for (const r of b.renglones as unknown[]) {
    const x = (r ?? {}) as Record<string, unknown>
    const codigo = Number(x.codigo)
    const texto = typeof x.cantidad === "number" ? String(x.cantidad) : typeof x.cantidad === "string" ? x.cantidad.trim().slice(0, 20) : null
    if (!Number.isInteger(codigo) || codigo <= 0 || texto === null) return null
    renglones.push({ codigo, texto })
  }
  if (new Set(renglones.map((r) => r.codigo)).size !== renglones.length) return null
  const vistos = Array.isArray(b.remitos_vistos) ? (b.remitos_vistos as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 200) : []
  return { pedidoId, npCodigo, dia, fecha: f, renglones, vistos }
}

/**
 * Confirmar el remito del bombeo de un pedido y un día. Se vuelve a leer la NP en Zomatik: el pendiente y los remitos de
 * la NP que se guardan son los de ahora (no los que manda la pantalla). Si la NP tiene un remito que la pantalla no vio
 * (alguien remitió en el medio), no se crea nada: hay que volver a abrir.
 */
export async function crearRemitoServicio(o: { entrada: EntradaCrearServicio; usuario: string; sb?: SB; dep?: DependenciasSaldo }): Promise<Respuesta<{ id: string; marca: string }>> {
  const sb = o.sb ?? sbServicio()
  const e = o.entrada
  const lect = await leerServiciosPedido({ pedidoId: e.pedidoId, usuario: o.usuario, sb, dep: o.dep })
  if (!lect.ok) return { ok: false, error: lect.error, status: STATUS_LECTURA[lect.motivo], motivo: lect.motivo }
  if (!lect.dias.some((d) => d.dia === e.dia)) return { ok: false, error: "Ese día no hubo despachos de este pedido.", status: 422 }
  if (e.fecha < e.dia || e.fecha > lect.hoy) return { ok: false, error: "La fecha del remito tiene que ser entre el día del bombeo y hoy.", status: 422 }
  const np = lect.nps.find((x) => x.np_codigo === e.npCodigo)
  if (!np) return { ok: false, error: "La NP no es de este pedido. Actualizá la pantalla.", status: 422 }
  if (np.bloqueados.includes(e.dia)) return { ok: false, error: MSJ_SERVICIOS.bloqueado(`${e.dia.slice(8, 10)}/${e.dia.slice(5, 7)}`), status: 422, motivo: "bloqueado" }
  if (!np.renglones.length) return { ok: false, error: MSJ_SERVICIOS.sin_bombeo, status: 422 }
  // Los remitos que tiene la NP ahora tienen que ser los que vio la persona (o menos)
  const vio = new Set(e.vistos.map((x) => claveRemito(x)).filter(Boolean))
  if (np.remitos_vistos.some((x) => !vio.has(claveRemito(x)))) return { ok: false, error: MSJ_SERVICIOS.np_cambio, status: 409, motivo: "np_cambio" }
  const porCodigo = new Map(np.renglones.map((r) => [r.codigo, r]))
  if (e.renglones.some((r) => !porCodigo.has(r.codigo))) return { ok: false, error: "Un artículo ya no está pendiente en la NP: volvé a abrir «Remitir bombeo».", status: 409, motivo: "np_cambio" }
  const v = validarServicios(e.renglones.map((r) => ({ codigo: r.codigo, nombre: porCodigo.get(r.codigo)!.nombre, texto: r.texto, pendiente: porCodigo.get(r.codigo)!.pendiente })))
  if (!v.ok) return { ok: false, error: v.general || Object.values(v.errores)[0] || "Revisá las cantidades.", status: 422 }
  const renglones = v.renglones.filter((r) => r.cantidad > 0)
  const { data, error } = await sb.rpc("zomatik_servicio_remito_crear", {
    p: {
      usuario: o.usuario, scheduled_dispatch_id: e.pedidoId, np_codigo: e.npCodigo, dia: e.dia, fecha: e.fecha,
      renglones: renglones.map((r) => ({ codigo: r.codigo, nombre: r.nombre, cantidad: r.cantidad, pendiente: r.pendiente })),
      remitos_vistos: np.remitos_vistos, detalle: textoRenglonesServicio(renglones),
    },
  })
  if (error) return errorRpc(error, "Ya se está remitiendo el bombeo de este pedido. Esperá a que termine.")
  return { ok: true, data: data as { id: string; marca: string } }
}

/** Un RAISE de la base vuelve como texto (422); 23505 como «en curso» (409); sin la función, falta la migración. */
function errorRpc(error: { code?: string; message?: string }, duplicado: string): { ok: false; error: string; status: number } {
  const code = String(error.code || "")
  if (code === "P0001") return { ok: false, error: String(error.message || "No se pudo."), status: 422 }
  if (code === "42501") return { ok: false, error: String(error.message || "No tenés permiso."), status: 403 }
  if (code === "23505") return { ok: false, error: duplicado, status: 409 }
  if (code === "PGRST202" || faltaMigracionServicios(error)) return { ok: false, error: MSJ_SERVICIOS.falta_migracion, status: 409 }
  throw error
}

// ---------------------------------------------------------------------------
// 1.b / 1.f Otras acciones
// ---------------------------------------------------------------------------

export async function noVaServicio(o: { pedidoId: string; npCodigo: number; dia: string; motivo: string; usuario: string; sb?: SB }): Promise<Respuesta> {
  const sb = o.sb ?? sbServicio()
  const { data, error } = await sb.rpc("zomatik_servicio_no_va", { p: { usuario: o.usuario, scheduled_dispatch_id: o.pedidoId, np_codigo: o.npCodigo, dia: o.dia, motivo: o.motivo } })
  if (error) return errorRpc(error, "Hay un remito del bombeo de este pedido en curso.")
  return { ok: true, data: (data as Record<string, unknown>) || {} }
}

export async function aManoServicio(o: { filaId: string; numero: string; motivo: string; usuario: string; gerencial: boolean; sb?: SB }): Promise<Respuesta> {
  const sb = o.sb ?? sbServicio()
  const { data, error } = await sb.rpc("zomatik_servicio_a_mano", { p: { fila_id: o.filaId, numero: o.numero, motivo: o.motivo, usuario: o.usuario, gerencial: o.gerencial } })
  if (error) return errorRpc(error, "No se pudo.")
  return { ok: true, data: (data as Record<string, unknown>) || {} }
}

export async function anularServicio(o: { filaId: string; motivo: string; confirmadoSinRemito: boolean; usuario: string; gerencial: boolean; sb?: SB }): Promise<Respuesta> {
  const sb = o.sb ?? sbServicio()
  const { data, error } = await sb.rpc("zomatik_servicio_anular", { p: { fila_id: o.filaId, motivo: o.motivo, confirmado_sin_remito: o.confirmadoSinRemito, usuario: o.usuario, gerencial: o.gerencial } })
  if (error) return errorRpc(error, "No se pudo.")
  return { ok: true, data: (data as Record<string, unknown>) || {} }
}

/**
 * «Reintentar»: una fila que frenó ANTES de grabar ('revisar' en un paso previo a Grabar, o 'error' sin Grabar) vuelve a
 * 'pendiente' ya. Las demás no se tocan (ok, a_mano, no_va, generando, o en duda: eso lo resuelve un gerencial).
 */
export async function reintentarServicio(o: { filaId: string; usuario: string; sb?: SB }): Promise<Respuesta> {
  const sb = o.sb ?? sbServicio()
  const { data, error } = await sb.from("zomatik_remito_servicio").select(COLUMNAS_FILA).eq("id", o.filaId).maybeSingle()
  if (error) {
    if (faltaMigracionServicios(error)) return { ok: false, error: MSJ_SERVICIOS.falta_migracion, status: 409 }
    throw error
  }
  const f = data as unknown as FilaServicioDB | null
  if (!f) return { ok: false, error: "El remito del bombeo no existe.", status: 404 }
  if (!llaveServicios((await configServicios(sb))[f.plant_id])) return { ok: false, error: MSJ_SERVICIOS.apagado, status: 409 }
  if (!puedeReintentar(f)) return { ok: false, error: servicioEnDuda(f) ? "Se cortó al grabar el remito: revisalo en Zomatik (lo resuelve un gerencial)." : "Este remito del bombeo no está para reintentar.", status: 409 }
  const { data: tocadas, error: eU } = await sb
    .from("zomatik_remito_servicio")
    .update({ estado: "pendiente", proximo_intento: new Date().toISOString(), sin_stock: 0, updated_at: new Date().toISOString() } as never)
    .eq("id", f.id)
    .eq("estado", f.estado)
    .select("id")
  if (eU) throw eU
  if (!((tocadas as unknown[]) || []).length) return { ok: false, error: "El remito del bombeo cambió: volvé a abrir.", status: 409 }
  await actividadNp(sb, { usuario: o.usuario, pedidoId: f.scheduled_dispatch_id, plantId: f.plant_id, referencia: f.np_numero, detalle: { "Qué pasó": "Bombeo: Reintentar el remito", Antes: f.estado, Mensaje: f.mensaje } })
  return { ok: true, data: {} }
}

/** El estado de los remitos de servicio de cada pedido y la llave de cada planta (para Despacho; sin leer Zomatik). */
export async function estadoServicios(ids: string[], sb: SB = sbServicio()): Promise<{ porPedido: Record<string, FilaServicio[]>; activo: Record<string, boolean> }> {
  const cfg = await configServicios(sb)
  const activo = Object.fromEntries(Object.values(cfg).map((c) => [c.plant_id, !!llaveServicios(c)]))
  if (!ids.length || !Object.values(activo).some(Boolean)) return { porPedido: {}, activo }
  const { data, error } = await sb.from("zomatik_remito_servicio").select(COLUMNAS_FILA).in("scheduled_dispatch_id", ids).order("created_at")
  if (error) return { porPedido: {}, activo: {} }
  const porPedido: Record<string, FilaServicio[]> = {}
  for (const f of (data as unknown as FilaServicioDB[]) || []) if (f.scheduled_dispatch_id) (porPedido[f.scheduled_dispatch_id] ||= []).push(paraPantalla(f))
  return { porPedido, activo }
}

// ---------------------------------------------------------------------------
// 1.d Robot
// ---------------------------------------------------------------------------

/** Los textos del remito de servicios para el robot genérico sin OF. */
export const TEXTOS_SERVICIOS: TextosRemitoSinOf = {
  sin_cantidad: MSJ_SERVICIOS.sin_cantidad,
  sin_entrega: MSJ_SERVICIOS.sin_entrega,
  aviso_sin_entrega: "Remito del bombeo: falta el lugar de entrega",
  sin_pendientes_np: MSJ_SERVICIOS.sin_pendientes_np,
  sin_pendiente: MSJ_SERVICIOS.sin_pendiente,
  renglon_doble: MSJ_SERVICIOS.renglon_doble,
  supera: (articulo, pendiente) => MSJ_SERVICIOS.supera(articulo, pendiente),
  aviso_supera: "Remito del bombeo: la NP ya no tiene ese pendiente",
  sin_stock: MSJ_SERVICIOS.sin_stock,
  boton: "«Reintentar»",
}

export type DependenciasServicios = {
  navegador: (llave: LlaveZ1) => Promise<NavegadorNp>
  robot: { generarRemitoSinOf: typeof generarRemitoSinOf; elegirNumeroRemito: typeof elegirNumeroRemito }
  avisar: (sb: SB, titulo: string, lineas: string[]) => Promise<{ enviado: boolean; motivo?: string }>
  avisarError: (sb: SB, titulo: string, lineas: string[]) => Promise<{ enviado: boolean; motivo?: string }>
}
export const DEPENDENCIAS_SERVICIOS: DependenciasServicios = {
  navegador: navegadorZ1, robot: { generarRemitoSinOf, elegirNumeroRemito }, avisar: avisarGerenciales, avisarError: avisarErrorZomatik,
}

const despuesDe = (min: number) => new Date(Date.now() + min * 60_000).toISOString()

class Cambio extends Error {
  name = "Cambio"
}

/** Guarda solo si la fila sigue 'generando' (si otro proceso la cambió, no se pisa). */
async function guardarSi(sb: SB, id: string, cambios: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await sb.from("zomatik_remito_servicio").update({ ...cambios, updated_at: new Date().toISOString() } as never).eq("id", id).eq("estado", "generando").select("id")
  if (error) throw error
  return ((data as unknown[]) || []).length > 0
}

/**
 * Los remitos conocidos de la NP antes de grabar (D6): los de Z1 (`remitosNuestros`: del sistema, a mano ya anotados,
 * previos, hermanas), los de servicio del sistema (menos esta fila) y la foto que vio la persona al confirmar.
 */
async function nuestrosDe(sb: SB, f: FilaServicioDB): Promise<RemitoNuestro[]> {
  const deZ1 = f.np_id ? await remitosNuestros(sb, f.np_id, null, { excluirServicio: f.id }) : await serviciosConocidos(sb, f.np_codigo, f.id)
  return [...deZ1, ...(f.remitos_vistos || []).map((numero) => ({ numero, codigo: null }))]
}

export type ResultadoRemitosServicios = { ocupado?: boolean; sinTiempo?: boolean; hechas: { id: string; estado: string; mensaje: string | null }[] }

export async function procesarRemitosServicios(o: { usuario: string; inicio: number; filaId?: string | null; sb?: SB; dep?: DependenciasServicios }): Promise<ResultadoRemitosServicios> {
  const sb = o.sb ?? sbServicio()
  const dep = o.dep ?? DEPENDENCIAS_SERVICIOS
  if (!quedaTiempo(o.inicio, Date.now())) return { sinTiempo: true, hechas: [] }
  const cfg = await configServicios(sb)
  const plantas = Object.values(cfg).filter((c) => llaveServicios(c)).map((c) => c.plant_id)
  if (!plantas.length) return { hechas: [] }

  const ahora = new Date().toISOString()
  const base = () => sb.from("zomatik_remito_servicio").select(COLUMNAS_FILA).in("plant_id", plantas).order("created_at").limit(20)
  const partes = await Promise.all(
    o.filaId
      ? [base().eq("id", o.filaId).in("estado", ["pendiente", "generando"])]
      : [base().eq("estado", "pendiente").lte("proximo_intento", ahora), base().eq("estado", "generando")],
  )
  const porId = new Map<string, FilaServicioDB>()
  for (const p of partes) {
    if (p.error) {
      if (faltaMigracionServicios(p.error)) return { hechas: [] }
      throw p.error
    }
    for (const f of (p.data as unknown as FilaServicioDB[]) || []) porId.set(f.id, f)
  }
  const lista = [...porId.values()]
    .filter((f) => (f.estado === "generando" ? !!f.en_curso_desde && Date.now() - Date.parse(f.en_curso_desde) > 3 * 60_000 : true))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
  if (!lista.length) return { hechas: [] }

  const quien = `servicios-remito·${o.usuario}·${o.inicio.toString(36)}`
  const { data: turno, error: et } = await sb.rpc("zomatik_robot_tomar", { p_quien: quien, p_segundos: 60 })
  if (et) throw et
  if (turno !== true) return { ocupado: true, hechas: [] }
  let ultima = Date.now()
  const renovar = async () => {
    if (Date.now() - ultima < 10_000) return
    ultima = Date.now()
    await sb.rpc("zomatik_robot_tomar", { p_quien: quien, p_segundos: 60 })
  }
  const hechas: ResultadoRemitosServicios["hechas"] = []
  const navs = new Map<string, NavegadorNp>()
  try {
    for (const f of lista) {
      if (!quedaTiempo(o.inicio, Date.now())) break
      const c = cfg[f.plant_id]
      const llave = llaveServicios(c)
      if (!llave || !c?.deposito) continue
      const { data: tom, error: e1 } = await sb.rpc("zomatik_servicio_remito_tomar", { p_id: f.id, p_desde: ["pendiente"] })
      if (e1) throw e1
      const t = (tom as { fila_id: string; estado_anterior: string; paso_anterior: string | null }[] | null)?.[0]
      if (!t) continue
      const cortado = PASOS_REMITO_GRABADO.includes(t.paso_anterior || "") || (t.estado_anterior === "generando" && !!f.remito_numero)

      const renglones = (f.renglones || []).filter((r) => Number(r.cantidad) > 0).map((r) => ({ articuloCodigo: Number(r.codigo), articuloNombre: String(r.nombre || ""), cantidad: Number(r.cantidad) }))
      const detalle = textoRenglonesServicio((f.renglones || []).map((r) => ({ codigo: Number(r.codigo), nombre: r.nombre, cantidad: Number(r.cantidad) })))
      const ref = f.np_numero
      const lineas = (m: string | null) => [`${ref} · bombeo del ${f.dia || "?"} · pedido ${String(f.scheduled_dispatch_id || "").slice(0, 8)}`, `Qué: ${detalle}`, `Mensaje: ${m || "(sin mensaje)"}`, `Marca: ${f.marca || "?"}`]
      const act = (d: Record<string, unknown>, action: "crear" | "editar" = "editar") =>
        actividadNp(sb, { usuario: o.usuario, action, pedidoId: f.scheduled_dispatch_id, plantId: f.plant_id, referencia: ref, detalle: { ...d, Bombeo: detalle, Marca: f.marca } })
      /** Un mail a los gerenciales por fila (aviso_at). */
      const avisarUnaVez = async (titulo: string, m: string | null) => {
        if (f.aviso_at) return
        await dep.avisar(sb, titulo, lineas(m))
        await sb.from("zomatik_remito_servicio").update({ aviso_at: new Date().toISOString() } as never).eq("id", f.id)
      }

      const alPaso = async (paso: string, extra?: Record<string, unknown>) => {
        await renovar()
        const cambios: Record<string, unknown> = { paso }
        if (extra?.numero) cambios.remito_numero = extra.numero
        if (!(await guardarSi(sb, f.id, cambios))) throw new Cambio("El remito del bombeo cambió mientras se remitía")
      }
      const terminar = async (res0: ResultadoZ1) => {
        const sinStock = res0.sinStock ? (Number(f.sin_stock) || 0) + 1 : 0
        const res: ResultadoZ1 = res0.sinStock && sinStock >= MAX_SIN_STOCK
          ? { ...res0, estado: "revisar", reintentar: false, aviso: "Remito del bombeo sin stock en Zomatik", mensaje: MSJ_SERVICIOS.sin_stock_tope((res0.mensaje || "").replace(/\s*Se reintenta\.\s*$/, ""), sinStock) }
          : res0
        const guardo = await guardarSi(sb, f.id, {
          estado: res.estado, en_curso_desde: null, mensaje: res.mensaje, paso: res.paso, sin_stock: sinStock,
          proximo_intento: res.estado === "pendiente" || res.reintentar ? despuesDe(10) : null,
          ...(res.olvidarNumero ? { remito_numero: null } : {}),
        })
        await act({ "Qué pasó": "Remito del bombeo: no salió en Zomatik", Mensaje: res.mensaje, Paso: res.paso, ...(res.recorte ? { "Respuesta de Zomatik (recorte)": res.recorte } : {}) })
        if (guardo && res.estado === "revisar") await avisarUnaVez(res.aviso || `Remito del bombeo para revisar · ${ref}`, res.mensaje)
        if (guardo && res.estado === "error" && t.estado_anterior !== "error")
          await dep.avisarError(sb, `Zomatik: no salió el remito del bombeo · ${ref}`, [...lineas(res.mensaje), `Paso: ${res.paso}`, ...(res.recorte ? [`Respuesta de Zomatik (recorte): ${res.recorte}`] : [])])
        hechas.push({ id: f.id, estado: res.estado, mensaje: res.mensaje })
      }

      try {
        if (!f.np_codigo || !f.marca || !f.comprobante || !f.fecha || !f.dia || !renglones.length || renglones.some((x) => !x.articuloCodigo)) {
          await terminar({ estado: "error", mensaje: "Al remito del bombeo le faltan datos (NP, marca, fecha o renglones). No se grabó nada.", paso: "inicio" })
          continue
        }
        // La obra del pedido: lugar de entrega (como Z1) y observaciones
        const { data: pd, error: eP } = f.scheduled_dispatch_id
          ? await sb.from("scheduled_dispatches").select("id, construction_sites(name, address, localidad)").eq("id", f.scheduled_dispatch_id).maybeSingle()
          : { data: null, error: null }
        if (eP) throw eP
        const obra = (pd as { construction_sites?: { name?: string | null; address?: string | null; localidad?: string | null } | null } | null)?.construction_sites ?? null
        let nav = navs.get(f.plant_id)
        if (!nav) {
          nav = await dep.navegador(llave)
          navs.set(f.plant_id, nav)
        }
        // El número: el que ya se eligió (y se guardó) o el más alto del talonario + 1
        let numero = f.remito_numero ? f.remito_numero.replace(/^RM2?\s+/i, "") : null
        if (!numero) {
          const el = await dep.robot.elegirNumeroRemito(nav, f.comprobante, { hoy: hoyAR(), alPaso })
          if (el.estado !== "ok" || !el.numero) {
            await terminar(el)
            continue
          }
          numero = el.numero
          await alPaso("numero_elegido", { numero })
        }
        const obs = observacionesServicio(f.marca, { obra: obra?.name ?? null, dia: f.dia })
        const rm = await dep.robot.generarRemitoSinOf(nav, {
          marca: f.marca, npCodigo: f.np_codigo, comprobante: f.comprobante, deposito: Number(c.deposito), fecha: String(f.fecha), renglones,
          patente: null, observaciones: obs.observaciones, observacionesimp: obs.observacionesimp, numero, lote: null,
          entrega: obra ? entregaRemito({ nombre: obra.name, direccion: obra.address, localidad: obra.localidad }) : null,
          buscarAntes: cortado, nuestros: await nuestrosDe(sb, f), textos: TEXTOS_SERVICIOS,
        }, { hoy: hoyAR(), alPaso })

        if (rm.aMano?.length) {
          const m = MSJ_SERVICIOS.a_mano(rm.aMano)
          if (!(await guardarSi(sb, f.id, { estado: "a_mano", remito_numero: null, en_curso_desde: null, mensaje: m, paso: "remito_a_mano", proximo_intento: null })))
            throw new Cambio("El remito del bombeo cambió mientras se remitía")
          await act({ "Qué pasó": "Remito del bombeo: la NP tiene un remito nuevo que no hizo el sistema", Mensaje: m })
          await avisarUnaVez(`Remito del bombeo a mano · ${ref}`, m)
          hechas.push({ id: f.id, estado: "a_mano", mensaje: m })
          continue
        }
        if (rm.estado !== "ok") {
          await terminar(rm)
          continue
        }
        const guardoOk = await guardarSi(sb, f.id, { estado: "ok", remito_numero: rm.numero, remito_codigo: rm.codigo, en_curso_desde: null, mensaje: null, paso: "ok", ok_at: new Date().toISOString(), proximo_intento: null, sin_stock: 0 })
        if (!guardoOk) {
          // El remito YA está en Zomatik pero la fila cambió mientras tanto: no se pierde el número (Actividad y log)
          const m = MSJ_SERVICIOS.ok_sin_guardar(rm.numero || "?")
          console.error("[zomatik-servicios] remito hecho sin poder guardarlo", f.id, rm.numero)
          await act({ "Qué pasó": "Remito del bombeo hecho en Zomatik, pero la fila cambió: revisala", Remito: rm.numero, Mensaje: m })
          hechas.push({ id: f.id, estado: "cambió", mensaje: m })
          continue
        }
        await act({ "Qué pasó": `Remito del bombeo en Zomatik: ${rm.numero}`, NP: ref, "Día del bombeo": f.dia }, "crear")
        hechas.push({ id: f.id, estado: "ok", mensaje: rm.numero ?? null })
      } catch (e) {
        if (e instanceof Cambio) {
          hechas.push({ id: f.id, estado: "cambió", mensaje: e.message })
          continue
        }
        const m = errorInterno(e) ?? mensajeZomatik(e)
        await guardarSi(sb, f.id, { estado: "pendiente", en_curso_desde: null, mensaje: m, proximo_intento: despuesDe(10) }).catch(() => false)
        hechas.push({ id: f.id, estado: "pendiente", mensaje: m })
        if (esFallaDeAcceso(e) || /sesi[oó]n|entrar a Zomatik|login|ZOMATIK_USER/i.test(m)) break
      }
    }
  } finally {
    await sb.rpc("zomatik_robot_soltar", { p_quien: quien })
  }
  return { hechas }
}
