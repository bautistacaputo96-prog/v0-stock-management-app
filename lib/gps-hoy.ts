/**
 * El día de hoy desde el GPS en vivo (docs/specs/2026-12-17-dia-camiones-gps-hoy.md, parte 2). Puro: sin base ni red.
 *
 *   mensajes de hoy de un camión → viajesDelDia (los de reconstruirViajes + el tramo en curso)
 *   → asociarViajesHoy (remito o, sin remito, la zona de la obra donde paró) → ViajeHoy (sin coordenadas ni patentes)
 *   → descargasDeHoy (descarga sin esperas, D9) → tiempoDeHoy (se cambia solo si se repite, D10).
 *
 * Lo usan /api/gps/hoy (servidor, lib/gps-hoy-servidor.ts) y armarVistaDia (lib/reparto-dia.ts). Nada de esto escribe.
 */
import {
  reconstruirViajes, cruzarConDespachos, distanciaKm, mediana, PARAMETROS,
  type MensajeGps, type PlantaGeo, type ViajeGps, type DespachoCruce, type LatLng,
} from "@/lib/gps-viajes"
import { minutosEstimados } from "@/lib/geo"

/** Reglas del GPS de hoy (D6, D7, D10, D13), en un solo lugar para ajustarlas en el preview */
export const GPS_HOY = {
  // D6 · zona de la obra
  /** Radio = min(radioMaxKm, radioParte × distancia obra–planta de salida), mínimo radioMinKm */
  radioMaxKm: 2.5,
  radioParte: 0.4,
  radioMinKm: 0.4,
  /** Obra a menos de esto de una planta: sin zona (solo por remito) */
  obraCercaPlantaKm: 0.8,
  /** Una detención es fuera de toda planta (a más de esto) */
  plantaKm: 0.4,
  /** Parado = velocidad hasta esto (km/h) */
  velParadoKmh: 3,
  /** Detención = parado dentro de la zona al menos estos minutos (un semáforo dura menos) */
  detencionMin: 2,
  /** Si sale de la zona más que esto, son dos visitas (vale la más larga) */
  salidaZonaMin: 10,
  /** Estadía = total detenido en la visita de al menos esto */
  estadiaMin: 5,
  /**
   * Fuera de la zona (obra mal ubicada), la parada principal vale como estadía en obra si dura al menos
   * max(paradaObraMin, paradaObraParte × descarga normal) (una parada de tránsito es corta) o si después vuelve a planta
   */
  paradaObraMin: 10,
  paradaObraParte: 0.5,
  // D7 · camión ↔ pedido sin remito
  /** Llega a la zona desde la hora pedida menos esto */
  ventanaAntesMin: 120,
  /** Dos obras que califican y quedan a menos de esto de diferencia: no se asocia */
  distinguirKm: 0.3,
  // D7 bis · camión en camino sin remito (provisorio)
  /** Contra el plan guardado: viaje planificado del mismo camión y planta con la salida a ± esto */
  provisorioPlanMin: 60,
  /** Por dirección de marcha: a más de esto de la planta de salida */
  provisorioLejosPlantaKm: 2,
  /** … y la distancia a la obra bajó al menos esto … */
  provisorioAcercaKm: 1,
  /** … en los últimos (al menos) estos minutos */
  provisorioVentanaMin: 3,
  /** Si a salida + este factor × ida no llegó a la zona, se descarta */
  provisorioVenceFactor: 2,
  /** Sin obra ubicada ni ida: vence a estos minutos de la salida */
  provisorioVenceSinIdaMin: 120,
  /** «En la calle sin pedido» no cuenta camiones sin señal hace más de esto ni los que están en una planta */
  calleSinSenalMin: 30,
  // D8 · viajes hechos en memoria
  /** Un viaje sin remito consume el planificado del mismo camión con la salida a ± esto */
  consumirPlanificadoMin: 60,
  /** En obra: termina, como mínimo, ahora + esto */
  enObraRestanteMin: 5,
  // D10 · tiempos de hoy (solo si se repiten)
  descargaMuestras: 2,
  descargaDifMin: 10,
  descargaDifParte: 0.35,
  idaMuestras: 2,
  idaDifMin: 8,
  idaDifParte: 0.35,
  // D4 y D13 · lectura y refresco
  /** Mensajes del día desde esta hora (argentina) */
  desdeHora: 4,
  /** Caché de la ruta y corte interno */
  cacheMs: 60_000,
  corteMs: 15_000,
  /** Refresco de la pantalla (con la pestaña visible) */
  refrescoMs: 3 * 60_000,
  /** Si no se pudo actualizar, se sigue con la última respuesta buena mientras tenga menos de esto */
  vigenciaMs: 15 * 60_000,
  /** Sin mensajes desde hace más de esto y sin volver: sin señal */
  sinSenalMin: 15,
}
export type ReglasGpsHoy = typeof GPS_HOY

export type EstadoViajeHoy = "yendo" | "en_obra" | "volviendo" | "hecho"

/** Un viaje del día de un camión, antes de asociarlo (lleva los mensajes: no sale del servidor) */
export type ViajeDelDia = {
  v: ViajeGps
  /** Estado sin mirar la obra (con la parada principal); asociarViajesHoy lo rehace con la zona */
  estado: EstadoViajeHoy
  sinSenal: boolean
  ultimo: MensajeGps
}

/** Un viaje de hoy asociado a un pedido: ids, horas (ISO) y estado. Sin coordenadas ni patentes (va al navegador). */
export type ViajeHoy = {
  mixerId: string
  /** Planta de la que salió */
  plantId: string
  pedidoId: string
  obraId: string | null
  /** Remito con que se cruzó (null = asociado por la zona de la obra) */
  dispatchId: string | null
  /** m³ del remito (si tiene) */
  m3Remito: number | null
  salida: string
  llegadaObra: string | null
  salidaObra: string | null
  llegadaPlanta: string | null
  estado: EstadoViajeHoy
  /** Sin mensajes desde hace más de 15 min y sin volver */
  sinSenal: boolean
  /** Minutos estimados por la distancia que le falta (yendo: a la obra; volviendo: a su planta) */
  faltanMin: number | null
  /** La estadía se midió con la zona de la obra (D6): sirve para medir la descarga y la ida de hoy */
  medidoZona: boolean
  ultimoMsg: string
  /**
   * D7 bis: salió sin remito y todavía no llegó; se asoció por el plan guardado o por la dirección de marcha. Cuenta
   * como hecho y camión ocupado, pero no mide ida ni descarga. Al llegar a la zona manda D7.
   */
  provisorio?: boolean
}

/** Respuesta de /api/gps/hoy */
export type GpsHoy = {
  conectado: boolean
  /** Día (argentino) de la lectura */
  fecha: string
  /** Hora de la lectura (ISO): el «ahora» del plan */
  hora: string
  viajes: ViajeHoy[]
  /** Viajes de hoy que no se pudieron asociar a un pedido (solo se cuentan) */
  sinPedido: number
  /** De esos, camiones que están en la calle ahora (viaje en curso sin pedido): «N camiones en la calle sin pedido» */
  enCalleSinPedido?: number
  error?: string
}

/** Despacho de hoy (lo que lee el servidor) */
export type DespachoHoy = {
  id: string
  mixer_id: string | null
  dispatch_date: string
  created_at?: string | null
  remito?: string | null
  plant_id: string | null
  construction_site_id: string | null
  scheduled_dispatch_id: string | null
  quantity_m3: number | null
  is_test_dispatch?: boolean | null
}
/** Pedido de hoy con la ubicación de su obra */
export type PedidoHoy = {
  id: string
  plant_id: string
  construction_site_id: string | null
  scheduled_arrival_time: string
  quantity_m3: number
  m3_por_viaje?: number | null
  status?: string | null
  obra: LatLng | null
  /** Minutos de ida que usa el plan (para el vencimiento del provisorio, D7 bis); si no viene, por la distancia */
  ida?: number | null
  /** Descarga normal de un camión del pedido (min): para saber si una parada fuera de la zona es la obra (§12, R12) */
  descargaNormal?: number | null
}
/** Viaje planificado guardado (para D7 bis: contra el plan) */
export type PlanificadoHoy = { pedido_id: string; plant_id?: string | null; mixer_id: string | null; hora_salida: string }

const iso = (t: number) => new Date(t * 1000).toISOString()
const seg = (s: string) => Date.parse(s) / 1000

function plantaCerca(m: LatLng, plantas: PlantaGeo[], radio: number): string | null {
  let mejor: { id: string; d: number } | null = null
  for (const p of plantas) {
    const d = distanciaKm(m, p)
    if (d <= radio && (!mejor || d < mejor.d)) mejor = { id: p.id, d }
  }
  return mejor?.id ?? null
}

// ---------------------------------------------------------------------------
// D6 · Zona de la obra y estadía
// ---------------------------------------------------------------------------
/**
 * Radio de la zona de la obra: min(2,5 km, 0,4 × distancia obra–planta de salida), mínimo 0,4 km. Si la obra está a
 * menos de 0,8 km de la planta de salida (o de otra), no hay zona (null): ese viaje se asocia solo por remito.
 */
export function radioZona(obra: LatLng, salida: LatLng, plantas: LatLng[] = [], R: ReglasGpsHoy = GPS_HOY): number | null {
  const d = distanciaKm(obra, salida)
  if (d < R.obraCercaPlantaKm || plantas.some((p) => distanciaKm(obra, p) < R.obraCercaPlantaKm)) return null
  return Math.max(R.radioMinKm, Math.min(R.radioMaxKm, R.radioParte * d))
}

export type Detencion = { i: number; j: number; desde: number; hasta: number; min: number; enZona: boolean; km: number }

/**
 * Detenciones de un viaje: mensajes seguidos a ≤ 3 km/h, fuera de toda planta (0,4 km), todos dentro o todos fuera de
 * la zona, durante al menos 2 min. `km` = distancia (mediana) al punto de la obra.
 */
export function detenciones(ms: MensajeGps[], obra: LatLng, radioKm: number, plantas: LatLng[], R: ReglasGpsHoy = GPS_HOY): Detencion[] {
  const out: Detencion[] = []
  const enZona = (m: LatLng) => distanciaKm(m, obra) <= radioKm
  const parado = (m: MensajeGps) => m.vel <= R.velParadoKmh && !plantas.some((p) => distanciaKm(m, p) <= R.plantaKm)
  let k = 0
  while (k < ms.length) {
    if (!parado(ms[k])) { k++; continue }
    const z = enZona(ms[k])
    let f = k
    while (f + 1 < ms.length && parado(ms[f + 1]) && enZona(ms[f + 1]) === z) f++
    const min = (ms[f].t - ms[k].t) / 60
    if (min >= R.detencionMin) {
      out.push({ i: k, j: f, desde: ms[k].t, hasta: ms[f].t, min, enZona: z, km: mediana(ms.slice(k, f + 1).map((m) => distanciaKm(m, obra)))! })
    }
    k = f + 1
  }
  return out
}

export type EstadiaZona = {
  /** Inicio de la primera detención y fin de la última de la visita (segundos epoch) */
  desde: number
  hasta: number
  /** Detenido en esa visita */
  detenidoMin: number
  /** Detenido en la zona (todas las visitas) y fuera de ella (sin plantas) */
  enZonaMin: number
  fueraMin: number
  /** Detención de la visita más cercana al punto de la obra */
  cercaKm: number
  /** Ya salió de la zona después de la estadía */
  completa: boolean
}

/**
 * Estadía en la zona de la obra (D6): del inicio de la primera detención al fin de la última, en la misma visita (si
 * sale de la zona más de 10 min, son dos visitas: vale la más larga), con al menos 5 min detenido. Null si no hay.
 */
export function estadiaEnZona(ms: MensajeGps[], obra: LatLng, radioKm: number, plantas: LatLng[], R: ReglasGpsHoy = GPS_HOY): EstadiaZona | null {
  const ds = detenciones(ms, obra, radioKm, plantas, R)
  const dentro = ds.filter((d) => d.enZona)
  if (!dentro.length) return null
  const fuera = (m: LatLng) => distanciaKm(m, obra) > radioKm
  // ¿Entre los mensajes a y b estuvo fuera de la zona más de salidaZonaMin seguidos?
  const salioLargo = (a: number, b: number) => {
    let ini: number | null = null
    for (let k = a; k <= b; k++) {
      if (fuera(ms[k])) { if (ini == null) ini = ms[k].t }
      else if (ini != null) { if ((ms[k].t - ini) / 60 > R.salidaZonaMin) return true; ini = null }
    }
    return false
  }
  const visitas: Detencion[][] = []
  for (const d of dentro) {
    const ult = visitas[visitas.length - 1]
    if (ult && !salioLargo(ult[ult.length - 1].j, d.i)) ult.push(d)
    else visitas.push([d])
  }
  const suma = (xs: Detencion[]) => xs.reduce((s, d) => s + d.min, 0)
  const validas = visitas.filter((v) => suma(v) >= R.estadiaMin)
  if (!validas.length) return null
  const largo = (v: Detencion[]) => v[v.length - 1].hasta - v[0].desde
  const mejor = validas.reduce((a, b) => (largo(b) > largo(a) ? b : a))
  const jFin = mejor[mejor.length - 1].j
  return {
    desde: mejor[0].desde, hasta: mejor[mejor.length - 1].hasta, detenidoMin: suma(mejor),
    enZonaMin: suma(dentro), fueraMin: suma(ds.filter((d) => !d.enZona)),
    cercaKm: Math.min(...mejor.map((d) => d.km)),
    completa: ms.slice(jFin + 1).some(fuera),
  }
}

// ---------------------------------------------------------------------------
// D5 · Viajes del día de un camión
// ---------------------------------------------------------------------------
/** Estado de un viaje sin mirar la obra (con la parada principal de reconstruirViajes) */
function estadoPorParada(v: ViajeGps): EstadoViajeHoy {
  if (v.llegada_planta) return "hecho"
  const par = v.principal >= 0 ? v.paradas[v.principal] : null
  if (!par) return "yendo"
  return par.j >= v._msgs.length - 1 ? "en_obra" : "volviendo"
}

/**
 * Los viajes de hoy de un camión: los de reconstruirViajes (la misma de la noche: completos e incompletos) más el tramo
 * en curso que todavía no tiene parada («salió y no volvió»). `ahora` en ms. Sin señal: el último mensaje tiene más de
 * 15 min y no volvió a planta.
 */
export function viajesDelDia(ms: MensajeGps[], plantas: PlantaGeo[], ahora: number, R: ReglasGpsHoy = GPS_HOY): ViajeDelDia[] {
  if (!ms.length || !plantas.length) return []
  const vs = reconstruirViajes(ms, plantas)
  // El tramo en curso sin parada: después del último mensaje en planta, si se alejó más que el margen de la planta
  let k = ms.length - 1
  while (k >= 0 && !plantaCerca(ms[k], plantas, PARAMETROS.radioPlantaKm)) k--
  if (k >= 0 && k < ms.length - 1) {
    const salida = iso(ms[k + 1].t)
    const planta = plantaCerca(ms[k], plantas, PARAMETROS.radioPlantaKm)!
    const p = plantas.find((x) => x.id === planta)!
    const lejos = ms.slice(k + 1).some((m) => distanciaKm(m, p) > PARAMETROS.margenPlantaKm)
    if (lejos && !vs.some((v) => v.salida_planta >= salida)) {
      vs.push({
        fecha: salida.slice(0, 10), unidad_wialon: null, plant_id_salida: planta, plant_id_vuelta: null, llegada_planta_previa: null,
        salida_planta: salida, llegada_obra: null, salida_obra: null, llegada_planta: null, min_en_planta: null, min_motor_parado_planta: null,
        min_ida: null, min_obra: null, min_vuelta: null, ciclo_min: null, km_ida: null, km_vuelta: null, parada_lat: null, parada_lng: null,
        paradas_extra: [], estado: "incompleto", paradas: [], principal: -1, _msgs: ms.slice(k),
      })
    }
  }
  return vs
    .sort((a, b) => a.salida_planta.localeCompare(b.salida_planta))
    .map((v) => {
      const ultimo = v._msgs[v._msgs.length - 1]
      const estado = estadoPorParada(v)
      return { v, estado, ultimo, sinSenal: estado !== "hecho" && (ahora / 1000 - ultimo.t) / 60 > R.sinSenalMin }
    })
}

// ---------------------------------------------------------------------------
// D7 · Camión ↔ pedido
// ---------------------------------------------------------------------------
/** Cuántos viajes tiene el pedido en total (m³ por viaje; 8 por defecto) */
const viajesDelPedido = (p: PedidoHoy) => Math.ceil(Number(p.quantity_m3) / (Number(p.m3_por_viaje) > 0 ? Number(p.m3_por_viaje) : 8) - 1e-9)

/**
 * Horas y estado de un viaje con la obra a la que fue: la estadía en la zona (D6) o, si no hay zona o no se vio, la parada
 * principal. `faltanMin` con la distancia en línea recta (minutosEstimados).
 */
export function estadoViaje(x: ViajeDelDia, obra: LatLng | null, plantas: PlantaGeo[], R: ReglasGpsHoy = GPS_HOY, descargaNormal: number | null = null): Pick<ViajeHoy, "llegadaObra" | "salidaObra" | "estado" | "faltanMin" | "medidoZona"> {
  const v = x.v
  const salidaP = plantas.find((p) => p.id === v.plant_id_salida)
  const radio = obra && salidaP ? radioZona(obra, salidaP, plantas, R) : null
  const est = obra && radio != null ? estadiaEnZona(v._msgs, obra, radio, plantas, R) : null
  let llegadaObra: string | null = null, salidaObra: string | null = null, medidoZona = false
  if (est) {
    llegadaObra = iso(est.desde)
    salidaObra = est.completa || v.llegada_planta ? iso(est.hasta) : null
    medidoZona = true
  } else if (v.principal >= 0 && (
    radio == null || distanciaKm(v.paradas[v.principal], obra!) <= radio
    || v.llegada_planta || v.paradas[v.principal].min >= Math.max(R.paradaObraMin, R.paradaObraParte * (Number(descargaNormal) || 0))
  )) {
    // La parada principal vale si la obra no tiene zona (sin ubicación o cerca de planta), si cae dentro de la zona o, fuera
    // de ella (obra mal ubicada), si es larga (≥ max(10, 50 % de la descarga normal)) o si después volvió a planta. Una
    // parada corta en el camino no es la obra: con zona y sin estadía, el camión sigue yendo
    const par = v.paradas[v.principal]
    llegadaObra = v.llegada_obra
    salidaObra = v.llegada_planta || par.j < v._msgs.length - 1 ? v.salida_obra : null
  }
  const estado: EstadoViajeHoy = v.llegada_planta ? "hecho" : !llegadaObra ? "yendo" : !salidaObra ? "en_obra" : "volviendo"
  const faltanMin = estado === "yendo" && obra ? minutosEstimados(distanciaKm(x.ultimo, obra))
    : estado === "volviendo" && salidaP ? minutosEstimados(distanciaKm(x.ultimo, salidaP)) : null
  return { llegadaObra, salidaObra, estado, faltanMin, medidoZona }
}

/**
 * Asocia los viajes de hoy a los pedidos (D7):
 * 1. Remito: cruzarConDespachos con todos los despachos de hoy del camión (también los de árido, para que su viaje quede
 *    consumido y después se descarte); pedido = el del remito.
 * 2. Sin remito: pedidos de hoy no cancelados ni completos, de la planta de la que salió, con obra ubicada, donde el viaje
 *    tiene estadía en la zona, lo detenido en la zona ≥ lo detenido fuera, llega desde la hora pedida − 120 min y el
 *    pedido no tiene ya todos sus viajes. Si califica más de una: la de detención más cercana a la obra; si dos quedan a
 *    menos de 300 m de diferencia, no se asocia.
 * 3. D7 bis (17/12): un viaje en curso, sin remito, que todavía no llegó a ninguna zona, cuenta como ocupado si se puede
 *    asociar de forma conservadora (provisorio; ver asociarProvisorio). Si no, o si venció, sin pedido.
 * 4. Lo demás: sin pedido (solo se cuenta); los que están en la calle, aparte (`enCalleSinPedido`).
 */
export function asociarViajesHoy(args: {
  camiones: { mixerId: string; viajes: ViajeDelDia[] }[]
  despachos: DespachoHoy[]
  pedidos: PedidoHoy[]
  plantas: PlantaGeo[]
  /** Viajes planificados guardados de hoy (D7 bis, contra el plan) */
  planificados?: PlanificadoHoy[]
  /** Hora de la lectura (ms); por defecto, el último mensaje */
  ahora?: number
  R?: ReglasGpsHoy
}): { viajes: ViajeHoy[]; sinPedido: number; enCalleSinPedido: number } {
  const R = args.R || GPS_HOY
  const { plantas } = args
  const pedido = new Map(args.pedidos.map((p) => [p.id, p]))
  const salida = new Map<ViajeDelDia, { mixerId: string; d: DespachoHoy | null }>()
  // 1. Remitos
  for (const c of args.camiones) {
    const ds = args.despachos.filter((d) => d.mixer_id === c.mixerId)
    const cruce: DespachoCruce[] = ds.map((d) => ({
      id: d.id, hora: new Date(d.dispatch_date).toISOString(), creado: d.created_at ?? null, remito: d.remito ?? null, plant_id: d.plant_id,
      construction_site_id: d.construction_site_id, obra: (d.scheduled_dispatch_id && pedido.get(d.scheduled_dispatch_id)?.obra) || null,
    }))
    const r = cruce.length ? cruzarConDespachos(c.viajes.map((x) => x.v), cruce) : null
    for (const x of c.viajes) {
      const vc = r?.viajes.find((y) => y.salida_planta === x.v.salida_planta)
      salida.set(x, { mixerId: c.mixerId, d: vc?.dispatch_id ? ds.find((d) => d.id === vc.dispatch_id) || null : null })
    }
  }
  const out: ViajeHoy[] = []
  let sinPedido = 0
  const armar = (x: ViajeDelDia, mixerId: string, p: PedidoHoy, d: DespachoHoy | null): ViajeHoy => ({
    mixerId, plantId: x.v.plant_id_salida, pedidoId: p.id, obraId: p.construction_site_id ?? d?.construction_site_id ?? null,
    dispatchId: d?.id ?? null, m3Remito: d && d.quantity_m3 != null ? Number(d.quantity_m3) : null,
    salida: x.v.salida_planta, llegadaPlanta: x.v.llegada_planta, ...estadoViaje(x, p.obra, plantas, R, p.descargaNormal ?? null), sinSenal: x.sinSenal, ultimoMsg: iso(x.ultimo.t),
  })
  // Viajes por pedido: los remitos de hoy (sin árido) y los que se van asociando sin remito
  const cuenta = new Map<string, number>()
  for (const d of args.despachos) if (d.scheduled_dispatch_id && !d.is_test_dispatch) cuenta.set(d.scheduled_dispatch_id, (cuenta.get(d.scheduled_dispatch_id) || 0) + 1)
  const sinRemito: { x: ViajeDelDia; mixerId: string }[] = []
  /** Sin remito y sin obra por D7 (van a D7 bis o quedan sin pedido) */
  const pendientes: { x: ViajeDelDia; mixerId: string }[] = []
  for (const [x, { mixerId, d }] of salida) {
    if (d) {
      if (d.is_test_dispatch) continue // árido: el viaje queda consumido y no cuenta
      const p = d.scheduled_dispatch_id ? pedido.get(d.scheduled_dispatch_id) : null
      if (p) out.push(armar(x, mixerId, p, d))
      else sinPedido++
    } else sinRemito.push({ x, mixerId })
  }
  // 2. Sin remito, en el orden del día
  sinRemito.sort((a, b) => a.x.v.salida_planta.localeCompare(b.x.v.salida_planta))
  for (const { x, mixerId } of sinRemito) {
    const salidaP = plantas.find((p) => p.id === x.v.plant_id_salida)
    const cands: { p: PedidoHoy; km: number }[] = []
    if (salidaP) {
      for (const p of args.pedidos) {
        if (p.status === "completed" || p.status === "cancelled" || p.plant_id !== x.v.plant_id_salida || !p.obra) continue
        if ((cuenta.get(p.id) || 0) >= viajesDelPedido(p)) continue
        const radio = radioZona(p.obra, salidaP, plantas, R)
        if (radio == null) continue
        const est = estadiaEnZona(x.v._msgs, p.obra, radio, plantas, R)
        if (!est || est.enZonaMin < est.fueraMin) continue
        if (est.desde * 1000 < Date.parse(p.scheduled_arrival_time) - R.ventanaAntesMin * 60_000) continue
        cands.push({ p, km: est.cercaKm })
      }
    }
    cands.sort((a, b) => a.km - b.km)
    if (!cands.length || (cands.length > 1 && cands[1].km - cands[0].km < R.distinguirKm)) { pendientes.push({ x, mixerId }); continue }
    const p = cands[0].p
    cuenta.set(p.id, (cuenta.get(p.id) || 0) + 1)
    out.push(armar(x, mixerId, p, null))
  }
  // 3. D7 bis: en curso y sin llegar, provisorio (después de D7, en el orden del día)
  const ahora = args.ahora ?? Math.max(0, ...args.camiones.flatMap((c) => c.viajes.map((x) => x.ultimo.t * 1000)))
  const enCalle = new Set<string>()
  for (const { x, mixerId } of pendientes) {
    const p = x.v.llegada_planta ? null : asociarProvisorio(x, mixerId, { pedidos: args.pedidos, plantas, planificados: args.planificados || [], cuenta, ahora, R })
    if (!p) {
      sinPedido++
      // En la calle: no volvió, tiene señal de los últimos 30 min y no está en una planta
      if (!x.v.llegada_planta && ahora - x.ultimo.t * 1000 <= R.calleSinSenalMin * 60_000 && !plantas.some((q) => distanciaKm(x.ultimo, q) <= R.plantaKm)) enCalle.add(mixerId)
      continue
    }
    cuenta.set(p.id, (cuenta.get(p.id) || 0) + 1)
    out.push({
      ...armar(x, mixerId, p, null), provisorio: true, estado: "yendo", llegadaObra: null, salidaObra: null, medidoZona: false,
      faltanMin: p.obra ? minutosEstimados(distanciaKm(x.ultimo, p.obra)) : null,
    })
  }
  out.sort((a, b) => a.salida.localeCompare(b.salida) || a.mixerId.localeCompare(b.mixerId))
  return { viajes: out, sinPedido, enCalleSinPedido: enCalle.size }
}

/**
 * D7 bis (17/12): un camión que salió sin remito y todavía no llegó cuenta como ocupado. Regla conservadora, en orden:
 * 1. Contra el plan guardado: un viaje planificado del mismo camión, de la misma planta, con la salida a ± 60 min → ese
 *    pedido (si no está completo ni cancelado y no tiene ya todos sus viajes).
 * 2. Solo si no hay plan: por la dirección de marcha. A más de 2 km de la planta, la distancia a la obra bajó al menos 1 km
 *    en los últimos (al menos) 3 min, con los frenos de D7 (misma planta, ventana, tope de viajes) y una sola obra
 *    candidata acercándose (dos o más: no se asocia).
 * Vence: si a salida + 2 × ida no llegó a la zona, no se asocia. Null si no se puede.
 */
export function asociarProvisorio(
  x: ViajeDelDia, mixerId: string,
  ctx: { pedidos: PedidoHoy[]; plantas: PlantaGeo[]; planificados: PlanificadoHoy[]; cuenta: Map<string, number>; ahora: number; R?: ReglasGpsHoy },
): PedidoHoy | null {
  const R = ctx.R || GPS_HOY
  const v = x.v
  if (v.llegada_planta) return null
  const salidaP = ctx.plantas.find((p) => p.id === v.plant_id_salida)
  if (!salidaP) return null
  const salida = Date.parse(v.salida_planta)
  const libre = (p: PedidoHoy) => p.status !== "completed" && p.status !== "cancelled" && (ctx.cuenta.get(p.id) || 0) < viajesDelPedido(p)
  const vencido = (p: PedidoHoy) => {
    const ida = Number(p.ida) > 0 ? Number(p.ida) : p.obra ? minutosEstimados(distanciaKm(salidaP, p.obra)) : null
    // Sin obra ubicada ni ida: a las 2 h de la salida
    return ctx.ahora > salida + (ida != null ? R.provisorioVenceFactor * ida : R.provisorioVenceSinIdaMin) * 60_000
  }
  const ms = v._msgs, ult = x.ultimo
  /** El mensaje de hace al menos 3 min (dentro del viaje), para ver hacia dónde va */
  const antes = [...ms].reverse().find((m) => m.t <= ult.t - R.provisorioVentanaMin * 60 && m.t * 1000 >= salida) || null
  const seAcerca = (a: LatLng) => !!antes && distanciaKm(antes, a) - distanciaKm(ult, a) >= R.provisorioAcercaKm
  // 1. Contra el plan guardado
  const pedidoDe = new Map(ctx.pedidos.map((p) => [p.id, p]))
  const planes = ctx.planificados
    .filter((y) => y.mixer_id === mixerId && Math.abs(Date.parse(y.hora_salida) - salida) <= R.provisorioPlanMin * 60_000)
    .filter((y) => (y.plant_id ?? pedidoDe.get(y.pedido_id)?.plant_id) === v.plant_id_salida)
    .sort((a, b) => Math.abs(Date.parse(a.hora_salida) - salida) - Math.abs(Date.parse(b.hora_salida) - salida))
  if (planes.length) {
    const p = planes.map((y) => pedidoDe.get(y.pedido_id)).find((q): q is PedidoHoy => !!q && libre(q) && !vencido(q))
    if (!p) return null
    // Solo si va yendo (no si ya paró en otro lado o vuelve) y no se está acercando a otra planta en vez de a la obra
    if (estadoViaje(x, p.obra, ctx.plantas, R, p.descargaNormal ?? null).estado !== "yendo") return null
    const trasladando = ctx.plantas.some((q) => q.id !== salidaP.id && seAcerca(q)) && !(p.obra && seAcerca(p.obra))
    return trasladando ? null : p
  }
  // 2. Por la dirección de marcha
  if (distanciaKm(ult, salidaP) <= R.provisorioLejosPlantaKm) return null
  if (!antes) return null
  const acercan = ctx.pedidos.filter((p) => {
    if (!p.obra || p.plant_id !== v.plant_id_salida || !libre(p) || vencido(p)) return false
    if (radioZona(p.obra, salidaP, ctx.plantas, R) == null) return false
    const llega = ult.t * 1000 + minutosEstimados(distanciaKm(ult, p.obra)) * 60_000
    if (llega < Date.parse(p.scheduled_arrival_time) - R.ventanaAntesMin * 60_000) return false
    return seAcerca(p.obra)
  })
  // Una sola obra acercándose (varios pedidos de la misma obra: el de hora más temprana)
  const obras = new Set(acercan.map((p) => p.construction_site_id ?? p.id))
  if (obras.size !== 1) return null
  return [...acercan].sort((a, b) => a.scheduled_arrival_time.localeCompare(b.scheduled_arrival_time))[0]
}

// ---------------------------------------------------------------------------
// D9 · Descarga medida = descarga (sin esperas)
// ---------------------------------------------------------------------------
export type DescargaHoy = {
  viaje: ViajeHoy
  /** Llegada a la obra (ms epoch, como inicio y salida) */
  llegada: number
  /** Inicio de la descarga: max(llegada, salida de la obra del camión anterior) */
  inicio: number
  salida: number | null
  /** salida − inicio (min), solo si se midió */
  descarga: number | null
  /** inicio − llegada (min) */
  espera: number
  /** salida − llegada (min) */
  estadia: number | null
  /** Primer camión de su pedido */
  primero: boolean
  /** Estadía completa, medida por la zona, de al menos 5 min y con al menos 5 min de descarga: cuenta para la descarga de hoy */
  medida: boolean
}

/** Por obra (obraId), en el orden de llegada: inicio, espera y descarga de cada viaje que llegó a la obra (D9). */
export function descargasDeHoy(viajes: ViajeHoy[], R: ReglasGpsHoy = GPS_HOY): Map<string, DescargaHoy[]> {
  const MIN = 60_000
  // El primer camión de cada pedido: el de la salida más temprana
  const primero = new Map<string, ViajeHoy>()
  for (const v of viajes) { const p = primero.get(v.pedidoId); if (!p || v.salida < p.salida) primero.set(v.pedidoId, v) }
  const porObra = new Map<string, ViajeHoy[]>()
  for (const v of viajes) {
    if (!v.obraId || !v.llegadaObra) continue
    ;(porObra.get(v.obraId) || porObra.set(v.obraId, []).get(v.obraId)!).push(v)
  }
  const out = new Map<string, DescargaHoy[]>()
  for (const [obra, vs] of porObra) {
    vs.sort((a, b) => a.llegadaObra!.localeCompare(b.llegadaObra!) || a.salida.localeCompare(b.salida))
    let anterior: number | null = null
    const filas: DescargaHoy[] = []
    for (const v of vs) {
      const llegada = Date.parse(v.llegadaObra!)
      const salida = v.salidaObra ? Date.parse(v.salidaObra) : null
      const inicio = Math.max(llegada, anterior ?? -Infinity)
      const estadia = salida != null ? (salida - llegada) / MIN : null
      // Se mide solo una descarga de al menos 5 min (si salió enseguida de que se fue el anterior, no se ve la descarga)
      const medida = !v.provisorio && v.medidoZona && salida != null && estadia! >= R.estadiaMin && (salida - inicio) / MIN >= R.estadiaMin
      filas.push({
        viaje: v, llegada, inicio, salida, descarga: medida ? Math.max(0, Math.round((salida! - inicio) / MIN)) : null,
        espera: Math.round((inicio - llegada) / MIN), estadia: estadia != null ? Math.round(estadia) : null,
        primero: primero.get(v.pedidoId) === v, medida,
      })
      if (salida != null) anterior = Math.max(anterior ?? -Infinity, salida)
    }
    out.set(obra, filas)
  }
  return out
}

// ---------------------------------------------------------------------------
// D10 · Tiempos de hoy: solo si se repiten
// ---------------------------------------------------------------------------
export type TiempoHoy = {
  descarga: { min: number | null; normal: number; muestras: number[]; aplica: boolean }
  ida: { min: number | null; normal: number; muestras: number[]; aplica: boolean }
  /** Aviso informativo: el 1.er camión del pedido estuvo mucho en la obra (no cambia nada) */
  primerCamion: { min: number; normal: number } | null
}

const umbral = (normal: number, difMin: number, parte: number) => Math.max(difMin, parte * normal)

/**
 * Tiempos de hoy de un pedido (D10). `descargas` = las de su obra (descargasDeHoy); `normal*` = lo que usa el motor sin lo
 * de hoy (descarga de un camión de sus m³, con el lavado, y la ida). La descarga cambia con ≥ 2 descargas medidas sin
 * contar los primeros camiones y |mediana − normal| ≥ max(10, 35 %). La ida, con ≥ 2 idas medidas (todas cuentan) y
 * |mediana − normal| ≥ max(8, 35 %). Un 1.er camión que estuvo en obra ≥ normal + max(10, 35 %) solo da un aviso.
 */
export function tiempoDeHoy(args: { pedidoId: string; plantId: string; descargas: DescargaHoy[]; normalDescarga: number; normalIda: number; R?: ReglasGpsHoy }): TiempoHoy {
  const R = args.R || GPS_HOY
  const muestras = args.descargas.filter((x) => x.medida && !x.primero && x.descarga != null).map((x) => x.descarga!)
  const medD = mediana(muestras)
  const aplicaD = muestras.length >= R.descargaMuestras && medD != null && Math.abs(medD - args.normalDescarga) >= umbral(args.normalDescarga, R.descargaDifMin, R.descargaDifParte)
  const idas = args.descargas
    .filter((x) => x.viaje.medidoZona && x.viaje.plantId === args.plantId)
    .map((x) => Math.round((x.llegada - Date.parse(x.viaje.salida)) / 60_000))
    .filter((x) => x > 0)
  const medI = mediana(idas)
  const aplicaI = idas.length >= R.idaMuestras && medI != null && Math.abs(medI - args.normalIda) >= umbral(args.normalIda, R.idaDifMin, R.idaDifParte)
  const pri = args.descargas.find((x) => x.primero && x.viaje.pedidoId === args.pedidoId && x.medida && x.estadia != null)
  const primerCamion = pri && pri.estadia! >= args.normalDescarga + umbral(args.normalDescarga, R.descargaDifMin, R.descargaDifParte)
    ? { min: pri.estadia!, normal: args.normalDescarga } : null
  return {
    descarga: { min: medD == null ? null : Math.round(medD), normal: args.normalDescarga, muestras, aplica: aplicaD },
    ida: { min: medI == null ? null : Math.round(medI), normal: args.normalIda, muestras: idas, aplica: aplicaI },
    primerCamion,
  }
}

// ---------------------------------------------------------------------------
// Textos (neutros: solo minutos, nunca causas)
// ---------------------------------------------------------------------------
export function textoDescargaHoy(t: TiempoHoy["descarga"], usado: boolean): string {
  return usado
    ? `Hoy cada camión está ~${t.min} min descargando (lo normal ${t.normal}): el plan lo usa para los que faltan`
    : `Hoy ~${t.min} min descargando (lo normal ${t.normal})`
}
export function textoIdaHoy(t: TiempoHoy["ida"], usado: boolean): string {
  return usado
    ? `Hoy el viaje tarda ~${t.min} min (lo normal ${t.normal}): el plan lo usa para los que faltan`
    : `Hoy el viaje tarda ~${t.min} min (lo normal ${t.normal})`
}
export const textoPrimerCamion = (p: NonNullable<TiempoHoy["primerCamion"]>) => `El 1.er camión estuvo ${p.min} min en la obra (lo normal ${p.normal}).`
/** «Hoy (GPS): descargas 21 y 22 min (sin contar el 1.er camión)» */
export function textoDetalleHoy(t: TiempoHoy): string | null {
  const xs = t.descarga.muestras
  if (!xs.length) return null
  const lista = xs.length > 1 ? `${xs.slice(0, -1).join(", ")} y ${xs[xs.length - 1]}` : String(xs[0])
  return `Hoy (GPS): ${xs.length === 1 ? "descarga" : "descargas"} ${lista} min (sin contar el 1.er camión)`
}
/** Para la Actividad del guardado (D15): «obra A ~45 min en obra (lo normal 18)» */
export function textoTiempoHoyActividad(obra: string, t: TiempoHoy, usaDescarga: boolean, usaIda: boolean): string {
  return [
    usaDescarga ? `${obra} ~${t.descarga.min} min en obra (lo normal ${t.descarga.normal})` : "",
    usaIda ? `${obra} viaje ~${t.ida.min} min (lo normal ${t.ida.normal})` : "",
  ].filter(Boolean).join(" · ")
}
