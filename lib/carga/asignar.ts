/**
 * Asignar el despacho de una carga de la planta real desde /carga (spec 2026-12-17, D17 y 9.6). Puro: sin React ni
 * Supabase (se prueba con `node --test`).
 *
 * El plantista dice en NUESTRO sistema a qué despacho corresponde la carga ("Próxima carga" antes, "¿Qué camión es?"
 * durante o después). Nunca se escribe nada en Indumix.
 */
import { diaAR } from "@/lib/carga/indumix"
import { mismaPatente } from "@/lib/carga/auditoria"
import { normalizarPatente } from "@/lib/carga/tipos"
import type { Accion } from "@/lib/permisos"

const MIN = 60_000
const HORA = 60 * MIN

/** "Próxima carga" vence a las 2 h sin carga. */
export const VENCE_PROXIMA_MS = 2 * HORA
export const proximaVencida = (createdAt: string | null | undefined, ahora: number) => {
  const t = createdAt ? Date.parse(createdAt) : NaN
  return !Number.isFinite(t) || ahora - t > VENCE_PROXIMA_MS
}

/** Cómo quedó unida una carga (cargas.union_remito). */
export const UNION = {
  planta: "elegido en la planta",
  mano: "a mano",
  hora: "por hora y m³",
  sinDespacho: "sin despacho",
  /** Lo programado que eligió el plantista, unido solo al remito del mismo pedido cuando se cargó (17/12) */
  programado: "por el programado",
  /** Lo programado elegido mientras el remito todavía no está */
  esperaRemito: "programado, espera remito",
  /** El reporte de Indumix contradijo una unión automática y había un solo despacho con su remito (spec 2026-12-23, 9.3) */
  reporte: "por reporte de Indumix",
} as const

/**
 * Desde cuándo van los despachos de la lista (9.6): las 00:00 de hoy en Argentina; antes de las 06:00, también los de la
 * noche anterior (desde las 18:00 de ayer).
 */
export function desdeListaDia(ahora: number): number {
  const dia = diaAR(ahora)
  const cero = Date.parse(`${dia}T00:00:00-03:00`)
  const hora = (ahora - cero) / HORA
  return hora < 6 ? cero - 6 * HORA : cero
}

/** El día de la lista (9.6) en ms: desde `desdeListaDia` hasta las 00:00 de mañana en Argentina. */
export function rangoDiaAR(ahora: number): { desde: number; hasta: number } {
  return { desde: desdeListaDia(ahora), hasta: Date.parse(`${diaAR(ahora)}T00:00:00-03:00`) + 24 * HORA }
}

/** ¿La carga es de hoy (en Argentina)? La hora que cuenta: fin, inicio o cuando se creó. */
export function esDeHoy(c: { fin_at?: string | null; inicio_at?: string | null; created_at?: string | null }, ahora: number): boolean {
  const t = c.fin_at || c.inicio_at || c.created_at
  return !!t && diaAR(t) === diaAR(ahora)
}

/** Unir, desunir o "no es de un despacho": `carga.cargar` para las de hoy, `carga.editar` para las de días anteriores. */
export function accionParaUnir(c: { fin_at?: string | null; inicio_at?: string | null; created_at?: string | null }, ahora: number): Accion {
  return esDeHoy(c, ahora) ? "cargar" : "editar"
}

export type DespachoLista = {
  id: string
  plant_id: string
  created_at: string
  remito: string | null
  remito_tipo: string | null
  patente: string | null
  obra: string | null
  cliente: string | null
  formula: string | null
  m3: number | null
  is_test_dispatch?: boolean
}

/**
 * La lista de despachos para unir (9.6): de la planta, no de prueba, sin carga viva, más nuevos arriba; los posibles
 * del emparejador primero, con la marca. `desde`/`hasta` en ms.
 */
export function despachosParaUnir(
  despachos: DespachoLista[],
  o: { plantId: string; conCarga: Set<string>; posibles?: string[]; desde: number; hasta?: number | null },
): (DespachoLista & { posible: boolean })[] {
  const pos = o.posibles || []
  return despachos
    .filter((d) => d.plant_id === o.plantId && !d.is_test_dispatch && !o.conCarga.has(d.id))
    .filter((d) => { const t = Date.parse(d.created_at); return t >= o.desde && (o.hasta == null || t <= o.hasta) })
    .map((d) => ({ ...d, posible: pos.includes(d.id) }))
    .sort((a, b) => (a.posible !== b.posible ? (a.posible ? -1 : 1) : a.posible ? pos.indexOf(a.id) - pos.indexOf(b.id) : b.created_at.localeCompare(a.created_at)))
}

const hhmmAR = (t: string) => new Date(t).toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false })
const m3txt = (x: number | null) => (x == null ? "—" : Number(x).toLocaleString("es-AR", { maximumFractionDigits: 1 }))

/** Un renglón: «12:41 · R 886 · AA303CC · obra · 8 m³». */
export function renglonDespacho(d: Pick<DespachoLista, "created_at" | "remito" | "remito_tipo" | "patente" | "obra" | "m3">): string {
  return [hhmmAR(d.created_at), `${d.remito_tipo || "R"} ${d.remito || "s/n"}`, d.patente || "sin camión", d.obra || "—", `${m3txt(d.m3)} m³`].join(" · ")
}

/**
 * Las cargas que esperan "¿Qué camión es?": de hoy, de la planta real, con hora (las vistas tarde, sin hora, no: H3),
 * sin despacho, sin lo programado elegido (esas esperan su remito, salvo que tengan la alerta abierta: `abiertas`) y sin
 * la marca. La más vieja primero.
 */
export function cargasSinDespacho<T extends { id: string; origen: string; simulada: boolean; estado: string; dispatch_id: string | null; pedido_id?: string | null; resolucion?: { modo?: string } | null; contador_planta: number | null; created_at: string; fin_at?: string | null; inicio_at?: string | null }>(cargas: T[], ahora: number, abiertas: Set<string> = new Set()): T[] {
  return cargas
    .filter((c) => c.origen === "indumix" && !c.simulada && c.estado === "leida" && !c.dispatch_id && (!c.pedido_id || abiertas.has(c.id)) && c.resolucion?.modo !== "sin_despacho" && !!(c.inicio_at || c.fin_at) && esDeHoy(c, ahora))
    .sort((a, b) => (a.inicio_at || a.fin_at || a.created_at).localeCompare(b.inicio_at || b.fin_at || b.created_at))
}

/** Los campos del despacho que se copian a la carga al unir. */
export function camposDeDespacho(d: { id: string; remito: string | null; remito_tipo: string | null; mixer_id: string | null; formula_id: string | null; scheduled_dispatch_id: string | null }) {
  return { dispatch_id: d.id, remito: d.remito, remito_tipo: d.remito_tipo === "X" || d.remito_tipo === "R" ? d.remito_tipo : null, mixer_id: d.mixer_id, formula_id: d.formula_id, pedido_id: d.scheduled_dispatch_id }
}

/** Al desunir: todo a nulo (también lo programado que se había elegido). */
export const SIN_DESPACHO = { dispatch_id: null, remito: null, remito_tipo: null, mixer_id: null, formula_id: null, pedido_id: null, viaje_id: null }

/** «Deshacer» de una unión (M7): si antes tenía otro despacho («Cambiar»), vuelve a ese; si no, la deja sin despacho. */
export function deshacerUnion(anterior: string | null | undefined): { accion: "unir"; dispatch_id: string } | { accion: "desunir" } {
  return anterior ? { accion: "unir", dispatch_id: anterior } : { accion: "desunir" }
}

// ───────────── Lo programado que falta despachar (17/12: en Canning el remito se carga DESPUÉS de cargar el camión) ─────────────

/** Un renglón de «Programado para hoy»: un viaje planificado o, si el pedido no tiene viajes planificados, el pedido. */
export type ProgramadoLista = {
  tipo: "viaje" | "pedido"
  viaje_id: string | null
  pedido_id: string
  /** número del viaje en el pedido */
  n: number | null
  /** hora de carga del viaje; del pedido, la hora de llegada a la obra */
  hora: string | null
  obra: string | null
  cliente: string | null
  /** m³ del viaje; del pedido, los que faltan despachar */
  m3: number | null
  patente: string | null
  mixer_id: string | null
}

export type ViajeFila = { id: string; pedido_id: string; plant_id: string | null; n: number; m3: number | null; hora_carga: string; mixer_id: string | null; estado: string; dispatch_id: string | null; patente: string | null; obra: string | null; cliente: string | null; suspendido?: boolean }
export type PedidoFila = { id: string; plant_id: string; status: string | null; quantity_m3: number | null; dispatched_m3: number | null; scheduled_arrival_time: string | null; obra: string | null; cliente: string | null; suspendido_at?: string | null }

const PEDIDO_CERRADO = ["cancelled", "completed", "delivered"]
/** m³ que faltan despachar de un pedido (nunca negativo). */
export const m3Pendiente = (p: { quantity_m3: number | null; dispatched_m3: number | null }) => Math.max(0, (Number(p.quantity_m3) || 0) - (Number(p.dispatched_m3) || 0))

/**
 * «Programado para hoy»: los viajes planificados de la planta sin despachar (ni cancelados) que no tienen ya una carga
 * viva (`ocupados`), por hora de carga; después los pedidos de la planta con m³ pendientes que no tienen ningún viaje
 * planificado, por hora de llegada. Nada de un pedido suspendido.
 */
export function programadosParaElegir(o: { viajes: ViajeFila[]; pedidos: PedidoFila[]; plantId: string; ocupados: Set<string> }): ProgramadoLista[] {
  const viajes = o.viajes.filter((v) => v.plant_id === o.plantId && v.estado === "planificado" && !v.dispatch_id && !v.suspendido)
  const conViajes = new Set(viajes.map((v) => v.pedido_id))
  const deViajes: ProgramadoLista[] = viajes.filter((v) => !o.ocupados.has(v.id))
    .sort((a, b) => a.hora_carga.localeCompare(b.hora_carga) || a.n - b.n)
    .map((v) => ({ tipo: "viaje", viaje_id: v.id, pedido_id: v.pedido_id, n: v.n, hora: v.hora_carga, obra: v.obra, cliente: v.cliente, m3: v.m3 == null ? null : Number(v.m3), patente: v.patente, mixer_id: v.mixer_id }))
  const dePedidos: ProgramadoLista[] = o.pedidos
    .filter((p) => p.plant_id === o.plantId && !PEDIDO_CERRADO.includes(String(p.status || "")) && !p.suspendido_at && !conViajes.has(p.id) && m3Pendiente(p) > 0.05)
    .sort((a, b) => String(a.scheduled_arrival_time || "").localeCompare(String(b.scheduled_arrival_time || "")))
    .map((p) => ({ tipo: "pedido", viaje_id: null, pedido_id: p.id, n: null, hora: p.scheduled_arrival_time, obra: p.obra, cliente: p.cliente, m3: m3Pendiente(p), patente: null, mixer_id: null }))
  return [...deViajes, ...dePedidos]
}

/** «Obra X · viaje 3 · 8 m³ · AA901AA» (lo que queda en el renglón fijo de la «Próxima carga»). */
export function textoProgramado(p: { obra: string | null; n: number | null; m3: number | null; patente: string | null }): string {
  return [p.obra || "Obra sin nombre", p.n != null ? `viaje ${p.n}` : null, `${m3txt(p.m3)} m³`, p.patente].filter(Boolean).join(" · ")
}

/** ¿Se puede elegir? El pedido abierto, no suspendido, y el viaje (o el pedido) de hoy en Argentina. */
export function programadoElegible(o: { hora: string | null | undefined; status?: string | null; suspendido_at?: string | null }, ahora: number): string | null {
  if (PEDIDO_CERRADO.includes(String(o.status || ""))) return "Ese pedido ya está completo o cancelado."
  if (o.suspendido_at) return "Ese pedido está suspendido."
  const { desde, hasta } = rangoDiaAR(ahora)
  const t = o.hora ? Date.parse(o.hora) : NaN
  if (!Number.isFinite(t) || t < desde || t >= hasta) return "Eso no está programado para hoy."
  return null
}

/**
 * Remito cargado ANTES de la carga: hasta 1 h antes de que arranque (si existía al elegir, se elegía el despacho).
 * Remito cargado DESPUÉS: hasta que termina el día (en Canning se cargan todos juntos al mediodía: el 17/12, los de
 * 07:50 a 11:30 se cargaron de 11:52 a 12:01), y al menos 4 h después del fin (una carga cerca de medianoche). Si 4 h
 * después del fin no hay ningún remito posible, la carga vuelve a «¿Qué camión es?» (se sigue buscando hasta el fin de
 * la ventana).
 */
export const PEDIDO_ANTES_MS = HORA
export const PEDIDO_AVISO_MS = 4 * HORA
/** Las 00:00 del día siguiente (Argentina) al de `t`. */
export const finDiaAR = (t: number) => Date.parse(`${diaAR(t)}T00:00:00-03:00`) + 24 * HORA
/** Hasta cuándo se busca el remito de una carga que terminó en `fin`: el fin de su día, pero al menos 4 h. */
export const finVentanaPedido = (fin: number) => Math.max(finDiaAR(fin), fin + PEDIDO_AVISO_MS)

type CargaPedido = { id: string; pedido_id: string | null; mixer_id: string | null; patente_planta?: string | null; m3?: number | null; inicio_at?: string | null; fin_at?: string | null; created_at: string }
type DespachoPedido = { id: string; scheduled_dispatch_id: string | null; mixer_id: string | null; patente?: string | null; m3?: number | null; created_at: string }
/** Otra carga sin despacho: si su camión es el del remito, el remito es de ella (no se lo lleva la programada). */
export type OtraCarga = { id: string; mixer_id?: string | null; patente_planta?: string | null }
export type ResultadoPedido = {
  unidas: { carga_id: string; dispatch_id: string }[]
  /** remitos posibles sin forma de decidir (camiones distintos, o la patente escrita en Indumix contra el camión programado): no se une */
  dudosas: { carga_id: string; posibles: string[]; contra?: boolean }[]
  /** sin ningún remito posible todavía */
  sinRemito: string[]
}

/**
 * ¿El camión de la carga es el del remito? La patente escrita en Indumix es el camión REAL y decide primero; el
 * `mixer_id` de una programada es el camión PLANIFICADO y decide solo si no hay patente. «contra»: la patente escrita
 * dice que no y el camión planificado dice que sí (no se sabe: dudoso).
 */
function mismoCamion(x: { mixer_id?: string | null; patente_planta?: string | null }, d: DespachoPedido): "si" | "no" | "contra" | "?" {
  const porMixer = x.mixer_id && d.mixer_id ? x.mixer_id === d.mixer_id : null
  const porPatente = x.patente_planta && d.patente ? mismaPatente(x.patente_planta, d.patente) : null
  if (porPatente != null) return porPatente ? "si" : porMixer === true ? "contra" : "no"
  if (porMixer != null) return porMixer ? "si" : "no"
  return "?"
}

const mismosM3 = (c: { m3?: number | null }, d: { m3?: number | null }) =>
  c.m3 != null && d.m3 != null && Number.isFinite(Number(c.m3)) && Math.abs(Number(d.m3) - Number(c.m3)) <= 0.1 + 1e-9

/**
 * Une cada carga que tiene lo programado elegido (pedido, sin despacho) con un remito del MISMO pedido, creado entre
 * 1 h antes de que arranque y el fin de su ventana (`finVentanaPedido`). Los despachos tienen que venir ya sin carga viva.
 * - Camión: la patente escrita en Indumix (real) y, si no hay, el camión programado, contra el del remito; si alguno
 *   coincide, solo esos. Si la patente dice que no y el programado que sí, es dudoso.
 * - Un remito cuyo camión es el de OTRA carga sin despacho (`otras` o las otras programadas) es de ella.
 * - Una carga sin ningún dato de camión: solo remitos hasta 4 h después del fin o con los mismos m³; y un remito sin
 *   camión cuenta como un camión más.
 * - Desempate por m³ (±0,1).
 * - Si quedan remitos de camiones distintos, no se une (va a «¿Qué camión es?» con los posibles). Del mismo camión (o
 *   sin camión), en orden de hora: la primera carga con el primer remito.
 */
export function unirPorPedido(cargas: CargaPedido[], despachos: DespachoPedido[], otras: OtraCarga[] = []): ResultadoPedido {
  const t = (x: string | null | undefined) => (x ? Date.parse(x) : NaN)
  const ord = [...cargas].filter((c) => c.pedido_id)
    .sort((a, b) => (t(a.inicio_at || a.fin_at || a.created_at) - t(b.inicio_at || b.fin_at || b.created_at)) || a.id.localeCompare(b.id))
  const ds = [...despachos].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
  const usados = new Set<string>()
  const unidas: ResultadoPedido["unidas"] = []
  const hechas = new Set<string>()
  const duenos: OtraCarga[] = [...ord, ...otras.filter((x) => !ord.some((c) => c.id === x.id))]
  const candidatos = (c: CargaPedido): { cand: DespachoPedido[]; dudoso: boolean; contra: boolean } => {
    const ini = t(c.inicio_at || c.fin_at || c.created_at)
    const fin = t(c.fin_at || c.inicio_at || c.created_at)
    const sinDatos = !c.mixer_id && !c.patente_planta
    const ver = ds
      .filter((d) => !usados.has(d.id) && d.scheduled_dispatch_id === c.pedido_id && t(d.created_at) >= ini - PEDIDO_ANTES_MS && t(d.created_at) < finVentanaPedido(fin))
      .filter((d) => !sinDatos || t(d.created_at) <= fin + PEDIDO_AVISO_MS || mismosM3(c, d))
      .map((d) => ({ d, v: mismoCamion(c, d) }))
      .filter(({ d, v }) => v === "si" || !duenos.some((x) => x.id !== c.id && !hechas.has(x.id) && mismoCamion(x, d) === "si"))
    const si = ver.filter((x) => x.v === "si").map((x) => x.d)
    const contra = !si.length && ver.some((x) => x.v === "contra")
    let cand = si.length ? si : contra ? ver.filter((x) => x.v !== "no").map((x) => x.d) : ver.filter((x) => x.v === "?").map((x) => x.d)
    if (!contra) { const m = cand.filter((d) => mismosM3(c, d)); if (m.length) cand = m }
    const camiones = new Set(cand.map((d) => d.mixer_id || normalizarPatente(d.patente) || (sinDatos ? "(sin camión)" : null)).filter(Boolean)).size
    return { cand, dudoso: contra || camiones >= 2, contra }
  }
  // Varias vueltas: lo que se une en una puede destrabar otra (un remito usado deja de ser posible)
  for (let cambio = true; cambio;) {
    cambio = false
    for (const c of ord) {
      if (hechas.has(c.id)) continue
      const { cand, dudoso } = candidatos(c)
      if (!cand.length || dudoso) continue
      usados.add(cand[0].id)
      hechas.add(c.id)
      unidas.push({ carga_id: c.id, dispatch_id: cand[0].id })
      cambio = true
    }
  }
  const dudosas: ResultadoPedido["dudosas"] = []
  const sinRemito: string[] = []
  for (const c of ord) {
    if (hechas.has(c.id)) continue
    const { cand, contra } = candidatos(c)
    if (!cand.length) sinRemito.push(c.id)
    else dudosas.push({ carga_id: c.id, posibles: cand.map((d) => d.id), ...(contra ? { contra: true } : {}) })
  }
  return { unidas, dudosas, sinRemito }
}

/**
 * ¿La carga programada que no se unió vuelve a «¿Qué camión es?» (alerta abierta)? Con remitos dudosos, sí; si terminó
 * su ventana (el día, o 4 h después del fin), sí; si pasaron 4 h desde el fin sin ningún remito posible, sí. Devuelve
 * el motivo o null (sigue esperando).
 */
export function avisoProgramado(c: { fin_at?: string | null; inicio_at?: string | null; created_at: string }, ahora: number, r: { dudosa: boolean; contra?: boolean; sinRemito: boolean }): string | null {
  const fin = Date.parse(c.fin_at || c.inicio_at || c.created_at)
  if (r.dudosa && r.contra) return "La patente escrita en Indumix no es la del camión programado: elegí el remito."
  if (r.dudosa) return "Hay más de un remito posible del pedido, de camiones distintos."
  if (ahora >= finVentanaPedido(fin)) return "Terminó el día y no apareció el remito del pedido."
  if (r.sinRemito && ahora - fin > PEDIDO_AVISO_MS) return "Pasaron 4 h desde el fin y no hay ningún remito del pedido."
  return null
}

// ───────────── «Por cargar» de la columna Cargas de hoy (17/12, cola del día estilo Loop) ─────────────

/** Un renglón de «Por cargar»: lo programado, si es la «Próxima carga» elegida y cuántos minutos va atrasado. */
export type PorCargar = ProgramadoLista & { proxima: boolean; atrasadoMin: number | null }

/** «atrasado 12 min» / «atrasado 1 h 05». */
export function textoAtraso(min: number): string {
  const m = Math.max(1, Math.floor(min))
  return m < 60 ? `atrasado ${m} min` : `atrasado ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`
}

/**
 * «Por cargar»: lo programado de hoy que falta cargar (viene de `programadosDeHoy` con la próxima incluida), sin los
 * viajes que ya tienen una carga leída o en curso (`ocupados`: lo ya cargado o elegido para una carga), en orden de hora
 * (viajes y pedidos mezclados; mismo horario, por número de viaje). Atrasado = ya pasó su hora (la regla de la fase 2:
 * del viaje, la hora de carga; del pedido sin viajes, la de llegada). Se marca el que es la «Próxima carga».
 */
export function porCargar(programados: ProgramadoLista[], o: { ahora: number; ocupados?: Set<string>; proxima?: { viaje_id?: string | null; pedido_id?: string | null } | null }): PorCargar[] {
  const ocupados = o.ocupados || new Set<string>()
  const px = o.proxima || null
  const t = (h: string | null) => (h ? Date.parse(h) : NaN)
  const esProxima = (p: ProgramadoLista) => !!px && (px.viaje_id ? p.viaje_id === px.viaje_id : !!px.pedido_id && p.tipo === "pedido" && p.pedido_id === px.pedido_id)
  return programados
    .filter((p) => !(p.viaje_id && ocupados.has(p.viaje_id)))
    .map((p) => {
      const dif = (o.ahora - t(p.hora)) / MIN
      return { ...p, proxima: esProxima(p), atrasadoMin: Number.isFinite(dif) && dif > 0 ? Math.max(1, Math.floor(dif)) : null }
    })
    .sort((a, b) => {
      const ta = t(a.hora), tb = t(b.hora)
      if (Number.isFinite(ta) !== Number.isFinite(tb)) return Number.isFinite(ta) ? -1 : 1
      return (ta - tb || 0) || (a.tipo === b.tipo ? 0 : a.tipo === "viaje" ? -1 : 1) || (a.n ?? 0) - (b.n ?? 0)
    })
}
