/**
 * El GPS de hoy (servidor, docs/specs/2026-12-17-dia-camiones-gps-hoy.md, D4). Solo lectura: Wialon con sesión propia
 * (abrirSesion → unidades → mensajesIntervalo por camión, de a uno → cerrarSesion), plantas, camiones, despachos y
 * pedidos de hoy con la ubicación de la obra. Arma los viajes de hoy y los asocia a los pedidos (lib/gps-hoy.ts).
 * No guarda nada: ni viajes_gps ni el vínculo camión ↔ unidad. La respuesta no lleva coordenadas ni patentes.
 * Caché de 60 s y una sola consulta en vuelo; corte interno de 15 s.
 */
import { parametrosDePlanta } from "@/lib/planificador"
import { abrirSesion, cerrarSesion, unidades, mensajesIntervalo } from "@/lib/wialon"
import { emparejarUnidades, mensajesDesdeWialon, fechaAR, inicioDiaAR, type PlantaGeo } from "@/lib/gps-viajes"
import { viajesDelDia, asociarViajesHoy, GPS_HOY, type GpsHoy, type DespachoHoy, type PedidoHoy, type PlanificadoHoy, type ViajeDelDia } from "@/lib/gps-hoy"

let cache: { en: number; r: GpsHoy } | null = null
let enVuelo: Promise<GpsHoy> | null = null

/** El GPS de hoy, de la caché (60 s) o leído en el momento (una sola lectura a la vez). */
export async function leerGpsHoy(sb: any): Promise<GpsHoy> {
  if (cache && Date.now() - cache.en < GPS_HOY.cacheMs) return cache.r
  if (enVuelo) return enVuelo
  const p = conCorte(leer(sb, Date.now()), GPS_HOY.corteMs)
  enVuelo = p
  try {
    const r = await p
    if (r.conectado && !r.error) cache = { en: Date.now(), r }
    return r
  } finally {
    if (enVuelo === p) enVuelo = null
  }
}

function conCorte<T>(p: Promise<T>, ms: number): Promise<T> {
  let reloj: ReturnType<typeof setTimeout> | undefined
  const corte = new Promise<never>((_, mal) => { reloj = setTimeout(() => mal(new Error("El GPS tardó demasiado en contestar")), ms) })
  return Promise.race([p, corte]).finally(() => clearTimeout(reloj))
}

async function leer(sb: any, ahora: number): Promise<GpsHoy> {
  const fecha = fechaAR(new Date(ahora))
  const ini = inicioDiaAR(fecha)
  const iniIso = new Date(ini * 1000).toISOString(), finIso = new Date((ini + 24 * 3600) * 1000).toISOString()
  const vacio = (error: string): GpsHoy => ({ conectado: false, fecha, hora: new Date(ahora).toISOString(), viajes: [], sinPedido: 0, error })

  const [pl, mx, de, pe, vj] = await Promise.all([
    sb.from("plants").select("id, gps_lat, gps_lng, t_descarga_directa_min, t_descarga_bomba_min"),
    sb.from("mixers").select("id, license_plate, gps_unit_id, active"),
    sb.from("dispatches")
      .select("id, mixer_id, dispatch_date, created_at, remito, plant_id, construction_site_id, scheduled_dispatch_id, quantity_m3, is_test_dispatch")
      .gte("dispatch_date", iniIso).lt("dispatch_date", finIso),
    sb.from("scheduled_dispatches")
      .select("id, plant_id, construction_site_id, scheduled_arrival_time, quantity_m3, m3_por_viaje, viaje_min, descarga_min, metodo_descarga, status, construction_sites(gps_lat, gps_lng, travel_time_minutes, requires_pump)")
      .gte("scheduled_arrival_time", iniIso).lt("scheduled_arrival_time", finIso).neq("status", "cancelled"),
    // D7 bis: los viajes planificados guardados de hoy (contra el plan). Si no se pueden leer, sin plan
    sb.from("viajes").select("pedido_id, plant_id, mixer_id, hora_salida").eq("estado", "planificado").gte("hora_salida", iniIso).lt("hora_salida", finIso),
  ])
  const error = pl.error || mx.error || de.error || pe.error
  if (error) throw new Error(error.message || "No se pudieron leer los datos de hoy")
  const plantas: PlantaGeo[] = (pl.data || [])
    .filter((p: any) => p.gps_lat != null && p.gps_lng != null)
    .map((p: any) => ({ id: p.id as string, lat: Number(p.gps_lat), lng: Number(p.gps_lng) }))
  if (!plantas.length) return vacio("Las plantas no tienen ubicación")
  const mixers = (mx.data || []) as { id: string; license_plate: string | null; gps_unit_id: number | string | null; active: boolean | null }[]
  const despachos = (de.data || []) as DespachoHoy[]
  const pedidos: PedidoHoy[] = (pe.data || []).map((p: any) => {
    const cs = Array.isArray(p.construction_sites) ? p.construction_sites[0] : p.construction_sites
    const ok = cs && cs.gps_lat != null && cs.gps_lng != null
    return {
      id: p.id, plant_id: p.plant_id, construction_site_id: p.construction_site_id ?? null, scheduled_arrival_time: p.scheduled_arrival_time,
      quantity_m3: Number(p.quantity_m3) || 0, m3_por_viaje: p.m3_por_viaje ?? null, status: p.status ?? null,
      obra: ok ? { lat: Number(cs.gps_lat), lng: Number(cs.gps_lng) } : null,
      // Ida del plan (para el vencimiento del provisorio): la del pedido o la de la obra; si no, por la distancia
      ida: Number(p.viaje_min) > 0 ? Number(p.viaje_min) : Number(cs?.travel_time_minutes) > 0 ? Number(cs.travel_time_minutes) : null,
      // Descarga normal de un camión del pedido (la del pedido o la de la planta, por sus m³): para la parada fuera de zona
      descargaNormal: descargaNormal(p, cs, (pl.data || []).find((x: any) => x.id === p.plant_id)),
    }
  })
  const planificados: PlanificadoHoy[] = vj.error ? [] : ((vj.data || []) as PlanificadoHoy[])

  // Wialon: sesión propia (no se mezcla con la de En vivo), de a un camión, y se cierra siempre
  const sid = await abrirSesion()
  if (!sid) return vacio("El GPS no está conectado")
  const camiones: { mixerId: string; viajes: ViajeDelDia[] }[] = []
  try {
    const unidadDe = emparejarUnidades(await unidades(sid), mixers)
    const desde = ini + GPS_HOY.desdeHora * 3600, hasta = Math.floor(ahora / 1000)
    for (const m of mixers) {
      if (m.active === false) continue
      const u = unidadDe.get(m.id)
      if (!u) continue
      try {
        const ms = mensajesDesdeWialon(await mensajesIntervalo(sid, u.id, desde, hasta))
        camiones.push({ mixerId: m.id, viajes: viajesDelDia(ms, plantas, ahora) })
      } catch {
        // Un camión que no se pudo leer queda afuera; los demás siguen
      }
    }
  } finally {
    await cerrarSesion(sid)
  }
  const r = asociarViajesHoy({ camiones, despachos, pedidos, plantas, planificados, ahora })
  return { conectado: true, fecha, hora: new Date(ahora).toISOString(), viajes: r.viajes, sinPedido: r.sinPedido, enCalleSinPedido: r.enCalleSinPedido }
}

/** Descarga de un camión del pedido sin los tiempos del GPS: la del pedido (por 8 m³) o la de la planta, por sus m³ */
function descargaNormal(p: any, cs: any, planta: any): number {
  const prm = parametrosDePlanta(planta)
  const bomba = (p.metodo_descarga || (cs?.requires_pump ? "bomba" : "directo")) === "bomba"
  const d8 = Number(p.descarga_min) > 0 ? Number(p.descarga_min) : bomba ? prm.descargaBombaMin : prm.descargaDirectaMin
  const m3 = Number(p.m3_por_viaje) > 0 ? Number(p.m3_por_viaje) : 8
  return Math.max(5, Math.round((d8 * m3) / 8))
}
