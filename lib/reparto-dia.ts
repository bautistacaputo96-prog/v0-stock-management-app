/**
 * La carga y el armado del día (docs/specs/2026-11-05-dia-unificado-y-mail.md, 3.6).
 *
 * Lo que hacía el hook useRepartoDia, sin React: `leerDatosDia` (las consultas, con los límites del día en hora de
 * Argentina) y `armarVistaDia` (puro: sugerencia, reparto vigente, resultado, filas, avisos). Es la única carga del día:
 * la usan la pantalla, el mail y el resumen para el WhatsApp de Concretus, así los tres dicen lo mismo.
 */
import { parametrosDePlanta } from "@/lib/planificador"
import { cargarViajes, conTiemposGps, parametrosConGps, viajeMinDe, descargaDe, m3PorViajeDe, m3Entregados, type PedidoParaViajes, type ViajeRow } from "@/lib/viajes"
import { cargarTiemposGps, type TiemposGps } from "@/lib/gps-viajes"
import { descargasDeHoy, tiempoDeHoy, textoTiempoHoyActividad, GPS_HOY, type GpsHoy, type ViajeHoy, type TiempoHoy, type DescargaHoy } from "@/lib/gps-hoy"
import {
  armarDia, dondeDuermen, repartoDe, REGLAS_REPARTO, avisosEdicion, avisosSuperposicion, viajesDia, trasladoDe, cargarReparto,
  cargarTraslado, nombreVisible, filasPedidos, resumenNumeros, mismoReparto, minutosDeHora, PREFIJO_ESCENARIO,
  type PerfilId, type Prioridad, type PlantaReparto, type CamionReparto, type Reparto, type PedidoReparto, type ContextoReparto, type RepartoGuardado,
  type FilaTraslado, type Aviso, type ViajeDia, type EntradaDia, type ResultadoDia, type Noche, type FilaPedido,
} from "@/lib/reparto"

const DIA_MS = 24 * 3600_000

/** Pedidos con lo que muestran la tabla y el detalle (cliente, fórmula, obra) */
export const SELECT_PEDIDOS_DIA = "*, clients(name), formulas(code), construction_sites(id, name, travel_time_minutes, gps_lat, requires_pump, reception_hours_end)"

export type MixerDia = { id: string; license_plate: string; capacity_m3: number | null; active: boolean | null; status: string | null }
export type PedidoDia = Omit<PedidoParaViajes, "construction_sites"> & {
  construction_sites?: { id?: string; name?: string | null; travel_time_minutes?: number | null; requires_pump?: boolean | null; gps_lat?: number | null; reception_hours_end?: string | null } | null
  clients?: { name?: string | null } | null
  formulas?: { code?: string | null } | null
  created_by?: string | null
  confirmado_at?: string | null
  confirmado_por?: string | null
  suspendido_at?: string | null
  suspendido_motivo_tipo?: string | null
  finalidad?: string | null
  bomba_la_pone?: "rebucret" | "cliente" | null
  bomba_empresa_id?: string | null
  bomba_hora?: string | null
}
export type AjustesPedidos = Record<string, { hora?: string; metodo?: "bomba" | "directo" }>

export type DatosDia = {
  fecha: string
  /** 00:00 del día en Argentina (ms) */
  base: number
  plants: { id: string; name: string }[]
  plantRows: any[]
  mixers: MixerDia[]
  pedidosHoy: PedidoDia[]
  pedidosManana: PedidoDia[]
  viajes: Record<string, ViajeRow[]>
  tiempos: TiemposGps | null
  guardado: RepartoGuardado
  ayer: RepartoGuardado
  traslado: { disponible: boolean; fila: FilaTraslado | null }
  /** Fase B: dónde amanece cada camión según la toma del GPS (amanecer_camiones); null sin la tabla */
  amanecer?: AmanecerFila[] | null
  /** Fase B: estado del mail del armado de esta fecha (armado_mail); null sin la tabla o sin fila */
  armadoMail?: Record<string, any> | null
  /** Despachos de los pedidos del día (los hechos, con su hora real); null sin leer */
  despachos?: DespachoDia[] | null
  /** Horas del GPS de esos despachos (viajes_gps) */
  gpsDespachos?: { dispatch_id: string; salida_planta: string | null; llegada_obra: string | null; salida_obra: string | null; llegada_planta: string | null }[] | null
  /** Cuándo se leyó (para que el día de hoy arranque desde ahora) */
  leidoAt?: number
}

export type DespachoDia = { id: string; scheduled_dispatch_id: string | null; mixer_id: string | null; quantity_m3: number; dispatch_date: string; plant_id: string | null; is_test_dispatch?: boolean | null }

/** Una fila de amanecer_camiones */
export type AmanecerFila = { mixer_id: string; plant_id: string | null; fuente: string; texto: string; tomado_at: string }

/** Tablas de la fase B (si la migración no está aplicada: null, y todo sigue como antes) */
async function leerOpcional(q: PromiseLike<{ data: any; error: any }>) {
  try { const { data, error } = await q; return error ? null : data } catch { return null }
}

/** yyyy-mm-dd ± días (sin depender de la hora del equipo) */
export function sumarDias(fecha: string, n: number) {
  return new Date(Date.parse(`${fecha}T12:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10)
}
/** Desde y hasta del día (y del siguiente) en hora de Argentina, como ISO */
export function limitesDia(fecha: string) {
  const ini = Date.parse(`${fecha}T00:00:00-03:00`)
  const iso = (t: number) => new Date(t).toISOString()
  return { base: ini, ini: iso(ini), fin: iso(ini + DIA_MS), fin2: iso(ini + 2 * DIA_MS) }
}
/** La hora "HH:MM" del día `fecha` en Argentina, como ISO */
export const isoDelDia = (fecha: string, hora: string) => new Date(`${fecha}T${hora}:00-03:00`).toISOString()

/**
 * Lee todo lo que hace falta para armar el día `fecha` (yyyy-mm-dd) de las plantas dadas. `esperaTiemposMs`: hasta
 * cuánto se esperan los tiempos del GPS (por defecto 3 s; el mail y el JSON de Concretus, 10 s).
 */
export async function leerDatosDia(sb: any, fecha: string, plants: { id: string; name: string }[], opts: { esperaTiemposMs?: number } = {}): Promise<DatosDia> {
  const { base, ini, fin, fin2 } = limitesDia(fecha)
  const plantIds = plants.map((p) => p.id)
  const [{ data: pls }, { data: ms }, { data: ph }, { data: pm }, tiempos, guardado, ayer, traslado] = await Promise.all([
    sb.from("plants").select("*").in("id", plantIds),
    sb.from("mixers").select("id, license_plate, capacity_m3, active, status").eq("active", true).order("license_plate"),
    sb.from("scheduled_dispatches").select(SELECT_PEDIDOS_DIA).in("plant_id", plantIds).gte("scheduled_arrival_time", ini).lt("scheduled_arrival_time", fin).neq("status", "cancelled").order("scheduled_arrival_time"),
    sb.from("scheduled_dispatches").select(SELECT_PEDIDOS_DIA).in("plant_id", plantIds).gte("scheduled_arrival_time", fin).lt("scheduled_arrival_time", fin2).neq("status", "cancelled"),
    cargarTiemposGps(sb, opts.esperaTiemposMs != null ? { esperaMs: opts.esperaTiemposMs } : {}),
    cargarReparto(sb, fecha),
    cargarReparto(sb, sumarDias(fecha, -1)),
    plantIds.length === 2 ? cargarTraslado(sb, plantIds[0], plantIds[1]) : Promise.resolve({ disponible: false, fila: null }),
  ])
  const pedidosHoy = ((ph as any[]) || []) as PedidoDia[], pedidosManana = ((pm as any[]) || []) as PedidoDia[]
  const idsHoy = pedidosHoy.map((p) => p.id)
  const [viajes, amanecer, armadoMail, despachos] = await Promise.all([
    cargarViajes(sb, [...pedidosHoy, ...pedidosManana].map((p) => p.id)),
    leerOpcional(sb.from("amanecer_camiones").select("mixer_id, plant_id, fuente, texto, tomado_at").eq("fecha", fecha)),
    leerOpcional(sb.from("armado_mail").select("*").eq("fecha", fecha).maybeSingle()),
    idsHoy.length ? leerOpcional(sb.from("dispatches").select("*").in("scheduled_dispatch_id", idsHoy)) : Promise.resolve([]),
  ])
  const ds = ((despachos as any[]) || []).map((d) => ({ id: d.id, scheduled_dispatch_id: d.scheduled_dispatch_id, mixer_id: d.mixer_id, quantity_m3: Number(d.quantity_m3), dispatch_date: d.dispatch_date, plant_id: d.plant_id, is_test_dispatch: d.is_test_dispatch ?? null })) as DespachoDia[]
  const gpsDespachos = ds.length ? await leerOpcional(sb.from("viajes_gps").select("dispatch_id, salida_planta, llegada_obra, salida_obra, llegada_planta").in("dispatch_id", ds.map((d) => d.id))) : []
  return {
    fecha, base, plants, plantRows: (pls as any[]) || [], mixers: ((ms as any[]) || []) as MixerDia[], pedidosHoy, pedidosManana, viajes, tiempos, guardado, ayer, traslado,
    amanecer: (amanecer as AmanecerFila[] | null) || null, armadoMail: armadoMail || null, despachos: ds, gpsDespachos: (gpsDespachos as any[]) || [], leidoAt: Date.now(),
  }
}

/** Pedidos pendientes con viajes pendientes guardados con «Guardar y confirmar» (origen "plan_dia"): lo guardado manda (D11) */
export function pedidosPlanDia(d: Pick<DatosDia, "pedidosHoy" | "viajes">): string[] {
  return d.pedidosHoy
    .filter((p) => p.status !== "completed" && p.status !== "cancelled" && (d.viajes[p.id] || []).some((v) => v.estado === "planificado" && v.origen === "plan_dia"))
    .map((p) => p.id)
}

/** El camión alquilado (D10): ficticio, 8 m³, desde las 06:00; no se puede guardar */
export const ID_ALQUILADO = `${PREFIJO_ESCENARIO}alquilado`

/** Pedidos pendientes con viajes pendientes ajustados a mano en el gerenciador (origen "gerenciador") */
export function pedidosManuales(d: Pick<DatosDia, "pedidosHoy" | "viajes">): string[] {
  return d.pedidosHoy
    .filter((p) => p.status !== "completed" && p.status !== "cancelled" && (d.viajes[p.id] || []).some((v) => v.estado === "planificado" && v.origen === "gerenciador"))
    .map((p) => p.id)
}

/**
 * Los viajes del pedido con los ya despachados (los hechos) en su hora real: la salida del GPS (viajes_gps) o, si no
 * está, la hora de salida del despacho ("Salió a las"); la llegada, el fin y la vuelta del GPS o, si no, con los tiempos
 * del pedido. Un despacho que ya tiene su viaje (dispatch_id) lo actualiza; si no, se suma como viaje despachado.
 * Los despachos por árido (is_test_dispatch) no son viajes de hormigón y no cuentan.
 */
export function conHechos(p: PedidoDia, existentes: ViajeRow[], d: Pick<DatosDia, "despachos" | "gpsDespachos">, prm: import("@/lib/planificador").Parametros): ViajeRow[] {
  const ds = (d.despachos || []).filter((x) => x.scheduled_dispatch_id === p.id && !x.is_test_dispatch).sort((a, b) => Date.parse(a.dispatch_date) - Date.parse(b.dispatch_date))
  if (!ds.length) return existentes
  const MIN = 60_000
  const iso = (t: number) => new Date(t).toISOString()
  const out = existentes.map((v) => ({ ...v }))
  const usados = new Set(out.filter((v) => v.estado !== "planificado").map((v) => v.n))
  let libre = 1
  for (const x of ds) {
    const g = (d.gpsDespachos || []).find((y) => y.dispatch_id === x.id)
    const ida = viajeMinDe(p) * MIN
    const salida = Date.parse(g?.salida_planta || x.dispatch_date)
    const llegada = g?.llegada_obra ? Date.parse(g.llegada_obra) : salida + ida
    const fin = g?.salida_obra ? Date.parse(g.salida_obra) : llegada + descargaDe(p, Number(x.quantity_m3) || 8, prm) * MIN
    const vuelta = g?.llegada_planta ? Date.parse(g.llegada_planta) : fin + (prm.lavadoMin * MIN) + ida
    const horas = { hora_carga: iso(salida - prm.cargaMin * MIN), hora_salida: iso(salida), hora_llegada: iso(llegada), hora_fin_descarga: iso(fin), hora_vuelta: iso(Math.max(vuelta, fin)) }
    const ligado = out.find((v) => v.dispatch_id === x.id)
    if (ligado) Object.assign(ligado, horas, { estado: "despachado", mixer_id: ligado.mixer_id ?? x.mixer_id })
    else {
      while (usados.has(libre)) libre++
      usados.add(libre)
      out.push({ pedido_id: p.id, plant_id: p.plant_id, n: libre, m3: Number(x.quantity_m3), ...horas, mixer_id: x.mixer_id, estado: "despachado", dispatch_id: x.id })
    }
  }
  return out
}

/**
 * GPS de hoy (spec 2026-12-17-dia-camiones-gps-hoy, D8): horas de un viaje visto por el GPS, las reales o, las que
 * faltan (viaje en curso), estimadas: yendo → llega max(salida + ida, ahora + lo que le falta); en obra → termina
 * max(inicio de su descarga + descarga normal, ahora + 5); volviendo → llega a planta max(salida de obra + vuelta, ahora +
 * lo que le falta). Milisegundos.
 */
export function horasViajeHoy(v: ViajeHoy, p: PedidoParaViajes, m3: number, prm: import("@/lib/planificador").Parametros, ahora: number, inicioDescarga?: number | null) {
  const MIN = 60_000
  const ida = viajeMinDe(p) * MIN
  const vuelta = Math.round(viajeMinDe(p) * REGLAS_REPARTO.vueltaFactor) * MIN
  const descarga = descargaDe(p, m3, prm) * MIN
  const falta = (Number(v.faltanMin) || 0) * MIN
  const salida = Date.parse(v.salida)
  const llegada = v.llegadaObra ? Date.parse(v.llegadaObra) : Math.max(salida + ida, v.estado === "yendo" ? ahora + falta : -Infinity)
  const fin = v.salidaObra ? Date.parse(v.salidaObra)
    : v.estado === "en_obra" ? Math.max((inicioDescarga ?? llegada) + descarga, ahora + GPS_HOY.enObraRestanteMin * MIN)
    : llegada + descarga
  const vueltaT = v.llegadaPlanta ? Date.parse(v.llegadaPlanta)
    : v.estado === "volviendo" ? Math.max(fin + vuelta, ahora + falta)
    : fin + prm.lavadoMin * MIN + vuelta
  return { carga: salida - prm.cargaMin * MIN, salida, llegada: Math.max(llegada, salida), fin: Math.max(fin, llegada, salida), vuelta: Math.max(vueltaT, fin, llegada, salida) }
}

/**
 * Los viajes del GPS de hoy de un pedido, como hechos en memoria (D8). Cada viaje es como mucho una fila `despachado`:
 * - con un remito que la pantalla ya leyó: lo hace `conHechos` (con las horas del GPS de hoy en `gpsDespachos`);
 * - con un remito que la pantalla todavía no leyó: una fila con ese dispatch_id y los m³ del remito;
 * - sin remito: consume el viaje planificado del mismo camión con la salida más cercana (± 60 min) o se suma con un
 *   número libre (m³ los del planificado o los m³ por viaje, con tope en lo que falta).
 * Las filas nuevas o tocadas van marcadas `gpsHoy` (nunca van a la base).
 */
export function conGpsHoy(p: PedidoParaViajes, existentes: ViajeRow[], viajes: ViajeHoy[], d: Pick<DatosDia, "despachos">, prm: import("@/lib/planificador").Parametros, ahora: number, inicios: Map<ViajeHoy, number> = new Map()): ViajeRow[] {
  const leidos = new Set((d.despachos || []).map((x) => x.id))
  const out = existentes.map((v) => ({ ...v }))
  const iso = (t: number) => new Date(t).toISOString()
  const filaHoras = (h: ReturnType<typeof horasViajeHoy>) => ({ hora_carga: iso(h.carga), hora_salida: iso(h.salida), hora_llegada: iso(h.llegada), hora_fin_descarga: iso(h.fin), hora_vuelta: iso(h.vuelta) })
  const libre = () => { const usados = new Set(out.filter((v) => v.estado !== "planificado").map((v) => v.n)); let n = 1; while (usados.has(n)) n++; return n }
  for (const v of [...viajes].sort((a, b) => a.salida.localeCompare(b.salida))) {
    if (v.dispatchId && leidos.has(v.dispatchId)) continue
    if (v.dispatchId) {
      if (out.some((x) => x.dispatch_id === v.dispatchId)) continue
      const m3 = Number(v.m3Remito) || m3PorViajeDe(p)
      out.push({ pedido_id: p.id, plant_id: p.plant_id, n: libre(), m3, ...filaHoras(horasViajeHoy(v, p, m3, prm, ahora, inicios.get(v))), mixer_id: v.mixerId, estado: "despachado", dispatch_id: v.dispatchId, gpsHoy: true })
      continue
    }
    const falta = Math.round((Number(p.quantity_m3) - m3Entregados(p, out)) * 100) / 100
    if (falta <= 0.01) continue
    const salida = Date.parse(v.salida)
    const plan = out
      .filter((x) => x.estado === "planificado" && x.mixer_id === v.mixerId && Math.abs(Date.parse(x.hora_salida) - salida) <= GPS_HOY.consumirPlanificadoMin * 60_000)
      .sort((a, b) => Math.abs(Date.parse(a.hora_salida) - salida) - Math.abs(Date.parse(b.hora_salida) - salida))[0]
    if (plan) {
      const m3 = Math.min(Number(plan.m3) || m3PorViajeDe(p), falta)
      Object.assign(plan, { m3, ...filaHoras(horasViajeHoy(v, p, m3, prm, ahora, inicios.get(v))), estado: "despachado", gpsHoy: true })
    } else {
      const m3 = Math.min(m3PorViajeDe(p), falta)
      out.push({ pedido_id: p.id, plant_id: p.plant_id, n: libre(), m3, ...filaHoras(horasViajeHoy(v, p, m3, prm, ahora, inicios.get(v))), mixer_id: v.mixerId, estado: "despachado", dispatch_id: null, gpsHoy: true })
    }
  }
  return out
}

/** Lo que el GPS de hoy le dice a un pedido (para la pantalla y el guardado) */
export type HoyPedido = {
  /** Hechos que vio el GPS sin remito (tomados como hechos) */
  hechosGps: number
  obraId: string | null
  tiempos: TiempoHoy | null
  /** «Usar lo normal» en su obra */
  apagado: boolean
  /** Lo que se le aplica al motor (solo pedidos pendientes) */
  usaDescarga: boolean
  usaIda: boolean
}
export type HoyVista = {
  hora: string
  sinPedido: number
  /** Total de viajes sin remito tomados como hechos */
  hechosGps: number
  pedidos: Record<string, HoyPedido>
  /** Para la Actividad del guardado (D15): «obra A ~45 min en obra (lo normal 18)» */
  tiemposAplicados: string[]
}

/** El pedido con la hora y el método cambiados en la pantalla (sin guardar) */
export function aplicarAjustes<P extends PedidoDia>(p: P, a: AjustesPedidos[string] | undefined, fecha: string): P {
  if (!a) return p
  return {
    ...p,
    ...(a.hora ? { scheduled_arrival_time: isoDelDia(fecha, a.hora) } : {}),
    ...(a.metodo ? { metodo_descarga: a.metodo } : {}),
  }
}

export type VistaDia = {
  fecha: string
  base: number
  plantas: PlantaReparto[]
  nombres: Record<string, string>
  patentes: Record<string, string>
  traslado: ReturnType<typeof trasladoDe>
  amanece: Record<string, string | null>
  /** De dónde sale el "durmió en" de cada camión */
  fuenteAmanece: Record<string, "gps" | "reparto" | null>
  delDia: MixerDia[]
  camiones: CamionReparto[]
  noSalen: Set<string>
  /** Los pedidos del día con los ajustes de la pantalla (también los completados) */
  pedidos: PedidoDia[]
  entrada: EntradaDia
  sugerencia: ResultadoDia
  noche: Noche
  sugerido: Reparto
  efectivo: Reparto | null
  vigente: Reparto
  /** Lo que se ve es lo que se guarda: el motor con el reparto vigente */
  resultado: ResultadoDia
  referencia: ViajeDia[]
  avisos: Aviso[]
  contexto: ContextoReparto
  filas: FilaPedido[]
  numeros: string
  obraDe: (pedidoId: string) => string
  /** Pedidos con viajes ajustados a mano (gerenciador) */
  manuales: string[]
  /** ¿Se armó rearmando también los manuales? */
  rearmaManuales: boolean
  /** Pedidos con viajes guardados por el plan del día que se muestran tal cual (lo guardado manda, D11) */
  planDia: string[]
  /** Tiempos del plan, prioridades y último ingreso cambiado con que se armó */
  perfil: PerfilId
  prioridades: Record<string, Prioridad>
  cortes: Record<string, number | null>
  /** Con el camión alquilado (no se puede guardar) */
  alquilado: boolean
  /** GPS de hoy aplicado (null sin `gpsHoy`, otro día o en la práctica) */
  hoy: HoyVista | null
}

/**
 * Arma el día (puro). `edicion` = el reparto que se está editando; `ajustes` = horas y métodos cambiados sin guardar;
 * `ruta` = la ruta del mapa entre las plantas (respaldo del traslado); `amanece` = dónde arranca cada camión (si no
 * viene, donde durmió según el reparto del día anterior).
 */
export function armarVistaDia(d: DatosDia, opts: {
  ajustes?: AjustesPedidos; edicion?: Reparto | null; ruta?: { minutos: number; km: number } | null; amanece?: Record<string, string | null>
  rearmarManuales?: boolean; ahora?: number
  /** Tiempos del plan (por defecto Recomendados), prioridad por pedido y último ingreso cambiado (minutos; null = sin corte) */
  perfil?: PerfilId; prioridades?: Record<string, Prioridad>; cortes?: Record<string, number | null>
  /** Camión alquilado (D10): la planta donde arranca (null = la que sugiera el reparto); undefined = sin alquilado */
  alquilado?: string | null
  /** Rearma también los pedidos con viajes del plan del día guardados (el primer toque o «Ordenar el día»); sin esto, lo guardado manda */
  rearmarPlan?: boolean
  /**
   * GPS de hoy (spec 2026-12-17-dia-camiones-gps-hoy): viajes hechos con su hora real, aunque no haya remito; camiones
   * ocupados hasta su vuelta; tiempos de hoy si se repiten; el próximo viaje no descarga antes del fin de los hechos
   * (`libreDesde`). Solo si es del mismo día. `ahora` = la hora de la lectura.
   */
  gpsHoy?: GpsHoy | null
  /** Obras con «Usar lo normal» (no se usan los tiempos de hoy) */
  tiemposHoyApagados?: Set<string>
} = {}): VistaDia {
  const { fecha, base } = d
  const plantas: PlantaReparto[] = d.plants.map((p) => {
    const row = d.plantRows.find((x) => x.id === p.id)
    return { id: p.id, nombre: p.name, prm: parametrosConGps(parametrosDePlanta(row), p.id, d.tiempos) }
  })
  const nombres = Object.fromEntries(plantas.map((p) => [p.id, p.nombre]))
  const patentes = Object.fromEntries(d.mixers.map((m) => [m.id, m.license_plate]))
  const traslado = trasladoDe(d.traslado.fila, opts.ruta || null)
  // Dónde arranca cada camión (4.3): lo que se pase (GPS en el momento) > la toma del GPS guardada > dónde duerme según
  // el reparto del día anterior > a confirmar
  const tomado = (id: string) => d.amanecer?.find((a) => a.mixer_id === id)
  const amanece: Record<string, string | null> = Object.fromEntries(d.mixers.map((m) => [m.id, (opts.amanece && m.id in opts.amanece ? opts.amanece[m.id] : undefined) ?? tomado(m.id)?.plant_id ?? d.ayer?.reparto?.[m.id]?.duerme ?? null]))
  const fuenteAmanece: Record<string, "gps" | "reparto" | null> = Object.fromEntries(d.mixers.map((m) => [m.id, opts.amanece && opts.amanece[m.id] ? "gps" : tomado(m.id)?.plant_id ? "gps" : d.ayer?.reparto?.[m.id]?.duerme ? "reparto" : null]))
  const delDia = d.mixers.filter((m) => m.status !== "maintenance" && m.status !== "unavailable")
  const efectivo: Reparto | null = opts.edicion ?? d.guardado?.reparto ?? null
  const noSalen = new Set(delDia.filter((m) => efectivo?.[m.id]?.sale === false).map((m) => m.id))
  const aCamion = (m: MixerDia): CamionReparto => ({ id: m.id, patente: m.license_plate, capacidad: Number(m.capacity_m3) || 8, amanece: amanece[m.id] ?? null })
  const alquilado = opts.alquilado !== undefined
  const ficticio: CamionReparto[] = alquilado && !noSalen.has(ID_ALQUILADO)
    ? [{ id: ID_ALQUILADO, patente: "Alquilado", capacidad: 8, amanece: opts.alquilado ?? null, disponibleDesde: 6 * 60 }]
    : []
  const camiones = [...delDia.filter((m) => !noSalen.has(m.id)).map(aCamion), ...ficticio]
  const camionesNoSalen = delDia.filter((m) => noSalen.has(m.id)).map(aCamion)
  const prmDe = (id: string) => plantas.find((p) => p.id === id)?.prm
  const ajustes = opts.ajustes || {}
  const pedidos = d.pedidosHoy.map((p) => aplicarAjustes(p, ajustes[p.id], fecha))
  // GPS de hoy: solo si la lectura es de este día
  const gpsHoy = opts.gpsHoy && opts.gpsHoy.conectado && opts.gpsHoy.fecha === fecha ? opts.gpsHoy : null
  const ahoraGps = gpsHoy ? opts.ahora ?? Date.parse(gpsHoy.hora) : 0
  const descargasHoy = gpsHoy ? descargasDeHoy(gpsHoy.viajes) : null
  const inicios = new Map<ViajeHoy, number>()
  for (const xs of descargasHoy?.values() || []) for (const x of xs) inicios.set(x.viaje, x.inicio)
  const hoyPedidos: Record<string, HoyPedido> = {}
  const tiemposAplicados: string[] = []
  /** Los hechos del GPS de hoy, los tiempos de hoy (si se repiten) y desde cuándo puede descargar el próximo (D8, D11, D12) */
  const conHoy = (p: PedidoDia, pg: PedidoDia, prm: import("@/lib/planificador").Parametros, existentes: ViajeRow[], conHoraGps: Set<string>) => {
    const vs = gpsHoy!.viajes.filter((v) => v.pedidoId === p.id)
    const ex = conGpsHoy(pg, existentes, vs, d, prm, ahoraGps, inicios)
    const obraId = p.construction_site_id ?? p.construction_sites?.id ?? null
    const desc: DescargaHoy[] = (obraId && descargasHoy?.get(obraId)) || []
    const tiempos = desc.length
      ? tiempoDeHoy({ pedidoId: p.id, plantId: p.plant_id, descargas: desc, normalDescarga: descargaDe(pg, m3PorViajeDe(pg), prm) + (prm.lavadoMin || 0), normalIda: viajeMinDe(pg) })
      : null
    const apagado = !!obraId && !!opts.tiemposHoyApagados?.has(obraId)
    const pendiente = p.status !== "completed" && p.status !== "cancelled"
    const usaDescarga = !!tiempos?.descarga.aplica && !apagado && pendiente
    const usaIda = !!tiempos?.ida.aplica && !apagado && pendiente
    hoyPedidos[p.id] = { hechosGps: ex.filter((v) => v.gpsHoy && !v.dispatch_id).length, obraId, tiempos, apagado, usaDescarga, usaIda }
    if ((usaDescarga || usaIda) && tiempos) tiemposAplicados.push(textoTiempoHoyActividad(nombreVisible(p.construction_sites?.name) || "Pedido", tiempos, usaDescarga, usaIda))
    // D11: en memoria sobre el pedido que va al motor (los hechos ya tienen sus horas)
    const m3 = m3PorViajeDe(pg)
    const pm: PedidoDia = {
      ...pg,
      ...(usaDescarga ? { descarga_min: Math.max(5, Math.round(((tiempos!.descarga.min! - (prm.lavadoMin || 0)) * 8) / m3)) } : {}),
      ...(usaIda ? { viaje_min: tiempos!.ida.min! } : {}),
    }
    // D12: el próximo viaje no descarga antes del fin de descarga más tardío de los hechos con hora del GPS (los viajes
    // del GPS de hoy y los remitos con su viaje del GPS). Un remito sin GPS se estima desde su hora de despacho (el
    // manual va con 12:00): no corre el próximo viaje
    const fines = ex
      .filter((v) => v.estado === "despachado" && (v.gpsHoy || (!!v.dispatch_id && conHoraGps.has(v.dispatch_id))))
      .map((v) => (Date.parse(v.hora_fin_descarga) - base) / 60_000)
    return { p: pm, existentes: ex, ...(fines.length ? { libreDesde: Math.max(...fines) } : {}) }
  }
  const aPedidos = (ps: PedidoDia[], hoy = false): PedidoReparto[] => ps
    .filter((p) => prmDe(p.plant_id))
    .map((p) => {
      const pg = conTiemposGps(p, prmDe(p.plant_id)!, d.tiempos)
      // Ida real de la obra desde las otras plantas (para volver directo a la otra planta)
      const obraGps = p.construction_site_id && d.tiempos ? d.tiempos.obras[p.construction_site_id] : null
      const idaOtras = Object.fromEntries(plantas.filter((x) => x.id !== p.plant_id && obraGps?.ida[x.id]?.min).map((x) => [x.id, Number(obraGps!.ida[x.id].min)]))
      const dH = hoy && gpsHoy ? conDespachosHoy(d, gpsHoy, pg, prmDe(p.plant_id)!, ahoraGps, inicios) : d
      const existentes = conHechos(pg, d.viajes[p.id] || [], dH, prmDe(p.plant_id)!)
      const conHoraGps = new Set((dH.gpsDespachos || []).map((x) => x.dispatch_id))
      return {
        ...(hoy && gpsHoy ? conHoy(p, pg, prmDe(p.plant_id)!, existentes, conHoraGps) : { p: pg, existentes }), obra: nombreVisible(p.construction_sites?.name) || "Pedido",
        corte: minutosDeHora(p.construction_sites?.reception_hours_end), ...(Object.keys(idaOtras).length ? { idaOtras } : {}),
      }
    })
  const pedidosR = aPedidos(pedidos, true)
  const existentesDe = (id: string) => pedidosR.find((x) => x.p.id === id)?.existentes || d.viajes[id] || []
  // Lo ya despachado de cada pedido (para la columna Viajes y Comienza)
  const hechos = Object.fromEntries(pedidosR.map((x) => {
    const hs = x.existentes.filter((v) => v.estado === "despachado")
    return [x.p.id, { n: hs.length, primeraCarga: hs.length ? Math.min(...hs.map((v) => (Date.parse(v.hora_carga) - base) / 60_000)) : null }]
  }))
  // Hoy: los viajes pendientes no cargan antes de ahora (redondeado a 5 min, hora de Argentina); otros días, como siempre
  const ahora = opts.ahora ?? d.leidoAt
  const desde = ahora != null && new Date(ahora - 3 * 3600_000).toISOString().slice(0, 10) === fecha ? Math.ceil((ahora - base) / 60_000 / 5) * 5 : null
  // Viajes ajustados a mano en el gerenciador: no se rearman (salvo que se pida); sus viajes pendientes ocupan a sus camiones
  const manuales = pedidosManuales(d)
  // Lo guardado manda (D11): los viajes del plan del día guardados se muestran tal cual, hasta que se toque algo
  const planDia = opts.rearmarPlan ? [] : pedidosPlanDia(d).filter((id) => !manuales.includes(id))
  const fijados = new Set([...(opts.rearmarManuales ? [] : manuales), ...planDia])
  const fijos = d.pedidosHoy.flatMap((p) => existentesDe(p.id).filter((v) => v.estado === "despachado" || (fijados.has(p.id) && v.estado === "planificado")))
  const perfil = opts.perfil || "rec"
  const prioridades = opts.prioridades || {}
  const cortes = opts.cortes || {}
  const entrada: EntradaDia = { base, plantas, camiones, pedidos: pedidosR, traslado, fijos, fijados, desde, perfil, prioridades, cortes }
  const sugerencia = armarDia(entrada)
  const man = aPedidos(d.pedidosManana)
  const noche = dondeDuermen(sugerencia, camiones, plantas, man.length ? { base: base + DIA_MS, plantas, pedidos: man, traslado } : null)
  const sugerido = repartoDe(sugerencia, camiones, noche.duerme, camionesNoSalen)
  const vigente = efectivo ?? sugerido
  // Lo que se ve es lo que se guarda: el motor con el reparto vigente. Si el reparto es la sugerencia tal cual (sin
  // guardar, o guardada sin cambios), el resultado es la sugerencia misma: sus viajes ya respetan esos tramos, y volver a
  // correr el motor restringido puede elegir otra combinación (pasa con 3 camiones el 05/11).
  const resultado = mismoReparto(vigente, sugerido) ? sugerencia : armarDia({ ...entrada, reparto: vigente })

  // Viajes con que se compara (los guardados o, si el pedido no tiene pendientes, los de la sugerencia)
  const plantDe = (pid: string) => d.pedidosHoy.find((p) => p.id === pid)?.plant_id || null
  const guardadosIds = new Set(d.pedidosHoy.filter((p) => (d.viajes[p.id] || []).some((v) => v.estado === "planificado")).map((p) => p.id))
  const referencia: ViajeDia[] = [
    ...viajesDia(d.pedidosHoy.flatMap((p) => existentesDe(p.id).filter((v) => v.estado !== "cancelado" && (v.estado === "despachado" || guardadosIds.has(p.id)))), base, plantDe),
    ...sugerencia.viajes.filter((v) => !v.fijo && !guardadosIds.has(v.pedidoId)),
  ]
  const obraDe = (pid: string) => nombreVisible(d.pedidosHoy.find((p) => p.id === pid)?.construction_sites?.name) || "otra obra"
  const guardadosDia = d.pedidosHoy.flatMap((p) => (d.viajes[p.id] || []).filter((v) => v.estado !== "cancelado"))
  const avisos: Aviso[] = [
    // Los avisos por pedido (atrasos, fin de jornada) van en la tabla; acá quedan los del día (traslado a confirmar)
    ...resultado.avisos.filter((a) => !a.pedidoId),
    ...(efectivo ? avisosEdicion(efectivo, referencia, guardadosIds, camiones, plantas, traslado, obraDe) : []),
    ...avisosSuperposicion(guardadosDia, obraDe, (id) => patentes[id] || "—"),
  ]
  const contexto: ContextoReparto = {
    // El alquilado no existe: no se ofrece para armar viajes en el gerenciador
    base, plantas, traslado, camiones: camiones.filter((c) => c.id !== ID_ALQUILADO), reparto: vigente,
    sugeridos: Object.fromEntries(resultado.pedidos.map((x) => [x.id, x.camiones])),
    otros: referencia, desde,
  }
  const filas = filasPedidos(resultado, pedidosR.map((x) => ({ ...pedidos.find((p) => p.id === x.p.id), ...x.p })), plantas, patentes, hechos)
  return {
    fecha, base, plantas, nombres, patentes, traslado, amanece, fuenteAmanece, delDia, camiones, noSalen, pedidos, entrada, sugerencia,
    noche, sugerido, efectivo, vigente, resultado, referencia, avisos, contexto, filas, numeros: resumenNumeros(resultado, filas), obraDe,
    manuales, rearmaManuales: !!opts.rearmarManuales, planDia, perfil, prioridades, cortes, alquilado,
    hoy: gpsHoy
      ? { hora: gpsHoy.hora, sinPedido: gpsHoy.sinPedido, hechosGps: Object.values(hoyPedidos).reduce((s, x) => s + x.hechosGps, 0), pedidos: hoyPedidos, tiemposAplicados }
      : null,
  }
}

/**
 * Los despachos que la pantalla ya leyó, con las horas del GPS de hoy de su viaje (las de viajes_gps, que se arma a la
 * noche, ganan si están). Así `conHechos` los pone con la hora real o estimada del GPS de hoy.
 */
function conDespachosHoy(d: DatosDia, g: GpsHoy, p: PedidoDia, prm: import("@/lib/planificador").Parametros, ahora: number, inicios: Map<ViajeHoy, number>): DatosDia {
  const ya = new Set((d.gpsDespachos || []).map((x) => x.dispatch_id))
  const extra = g.viajes
    .filter((v) => v.pedidoId === p.id && v.dispatchId && !ya.has(v.dispatchId))
    .flatMap((v) => {
      const x = (d.despachos || []).find((y) => y.id === v.dispatchId)
      if (!x) return []
      const h = horasViajeHoy(v, p, Number(x.quantity_m3) || 8, prm, ahora, inicios.get(v))
      const iso = (t: number) => new Date(t).toISOString()
      return [{ dispatch_id: x.id, salida_planta: iso(h.salida), llegada_obra: iso(h.llegada), salida_obra: iso(h.fin), llegada_planta: iso(h.vuelta) }]
    })
  return extra.length ? { ...d, gpsDespachos: [...(d.gpsDespachos || []), ...extra] } : d
}
