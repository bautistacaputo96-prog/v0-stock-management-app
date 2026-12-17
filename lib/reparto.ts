/**
 * Reparto de camiones por planta (docs/specs/2026-11-04-camiones-por-planta.md).
 *
 * Motor puro (sin React ni Supabase) que arma el día de las DOS plantas a la vez con el planificador de siempre
 * (lib/planificador.ts → planificar) y los tiempos de lib/viajes.ts:
 *   paso 1 — cuántos camiones necesita cada pedido solo (el menor N que "alcanza", REGLAS_REPARTO);
 *   paso 2 — los pedidos en orden de primera carga; para cada uno, los camiones más baratos (primero los que ya
 *            están en la planta: cada traslado gasta) y planificar() con los viajes ya armados como ocupados;
 *   paso 3 — la bomba no espera: le saca camiones a un directo que se superpone (nunca lo deja en 0);
 *   paso 4 — los tramos de cada camión y las franjas del día (se deducen de los viajes);
 *   paso 5 — dónde duermen (se quedan donde terminan, salvo que mañana a una planta le falten para arrancar).
 * Con un reparto guardado o editado (3.4) los pasos 2 a 4 corren con esa restricción: un camión solo carga en una
 * planta dentro de sus tramos en esa planta.
 * Al final, la carga y el guardado en la base (tablas reparto_camiones y traslados_plantas; si la migración no está
 * aplicada, todo sigue como antes: sin reparto).
 */
import { planificar, repartirM3, aMin, aHora, type Parametros, type Camion, type Ocupado, type Pedido, type Plan } from "@/lib/planificador"
import {
  entradaPedido, pedidoParaPlan, filasDelPlan, explicarFlota, choquesDeCamion, textoConMenosCamiones, viajeMinDe, conBombaDe,
  descargaDe, m3PorViajeDe, type PedidoParaViajes, type ViajeRow,
} from "@/lib/viajes"

const MIN = 60_000
/** "Nunca" en minutos del día (el planificador necesita números, no Infinity) */
const H = 36 * 60

/**
 * Reglas para decir que N camiones "alcanzan" (punto 3.2) y otros números del reparto, en un solo lugar.
 * Los umbrales son los recomendados mientras Bautista no conteste la pregunta 3.
 */
export const REGLAS_REPARTO = {
  /** Bomba (no puede esperar): ningún corte entre camiones de más de corteMax y termina como mucho demoraMax tarde */
  bomba: { corteMax: 10, demoraMax: 20 },
  /** Directo */
  directo: { corteMax: 20, demoraMax: 30 },
  /** Traslado entre plantas si no está cargado ni hay ruta del mapa (marcado "a confirmar") */
  trasladoSinDatoMin: 60,
  /** Dónde duermen: cuenta los camiones que la sugerencia del día siguiente usa antes de esta hora */
  horaArranque: "10:00",
  /** En los textos, las esperas de la obra más cortas que esto no se nombran */
  esperaVisibleMin: 5,
  /** Cambios de planta por camión en el editor (y como máximo en la sugerencia) */
  maxCambios: 3,
  // ---- Motor por viaje (docs/specs/2026-12-16-programacion-dia-camiones.md, 5.1) ----
  /** Primera carga posible del día (fija, para las dos plantas) */
  primeraCarga: "06:00",
  /** Tiempo en planta (de que empieza a cargar a que sale) según los m³ del viaje; el mismo para las dos plantas */
  enPlanta: [{ hastaM3: 4, min: 15 }, { hastaM3: 7, min: 22 }, { hastaM3: Infinity, min: 25 }] as { hastaM3: number; min: number }[],
  /** La boca ocupada por un viaje: carga de la planta × m³ / 8, como mínimo esto */
  cargaMinima: 5,
  /** Vuelta = ida × esto */
  vueltaFactor: 0.87,
  /** En la elección del próximo viaje: el primero de un pedido, el de prioridad normal y el de bomba se adelantan */
  bonusPrimerViaje: 60, bonusPrioridad: 10, bonusBomba: 20,
  /** Espera promedio de la obra por camión: menos de 1 verde, menos de esto ámbar, más rojo */
  esperaAmbar: 8,
  /** En el costo del día y en el cartel de opciones, el atraso de un pedido con bomba pesa esto */
  pesoBomba: 2,
  /** Búsqueda de dónde arranca cada camión (sugerencia): vueltas como máximo */
  vueltasBusqueda: 30,
  perfiles: {
    med: { nombre: "Medios", planta: 0, viajeF: 1, primero: 0, obra: 0, intervaloF: 1 },
    rec: { nombre: "Recomendados", planta: 0, viajeF: 1, primero: 10, obra: 0, intervaloF: 1.1 },
    seg: { nombre: "Seguros", planta: 7, viajeF: 1.15, primero: 15, obra: 5, intervaloF: 1.1 },
  },
}
export type ReglasReparto = typeof REGLAS_REPARTO
export type PerfilId = keyof typeof REGLAS_REPARTO.perfiles
export type Perfil = (typeof REGLAS_REPARTO.perfiles)[PerfilId]
/** Prioridad de un pedido: normal desempata; fuerte no cede camiones */
export type Prioridad = "normal" | "fuerte"
/** Cómo se arma la sugerencia: si los camiones cruzan de planta en el día y dónde arranca cada uno (null = cualquiera) */
/**
 * Cómo se arma la sugerencia: `cruzar` (los camiones pueden cambiar de planta en el día), dónde arranca cada uno y
 * `topes` (poda de traslados, 17/12): cambios de planta en el día como máximo por camión, contando desde donde arranca
 * (sin tope, `maxCambios`); 0 = todo el día en la planta donde arranca.
 */
export type ConfigDia = { cruzar: boolean; arranques: Record<string, string | null>; topes?: Record<string, number> }
export const PERFIL_POR_DEFECTO: PerfilId = "rec"

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------
/** prm = los parámetros efectivos de la planta (con lo real del GPS, parametrosConGps) */
export type PlantaReparto = { id: string; nombre: string; prm: Parametros }
/** amanece = la planta donde durmió (reparto del día anterior); null = a confirmar */
export type CamionReparto = {
  id: string; patente: string; capacidad: number; amanece: string | null
  /** Escenarios (+1, +2): camión ficticio disponible recién desde esta hora (minutos del día) */
  disponibleDesde?: number
}
export type Traslado = { minutos: number; km: number | null; litros: number | null; fuente: "cargado" | "ruta" | "sin_dato"; aConfirmar: boolean }
/** desde = minutos del día en que el camión está en esa planta (llegada del traslado); null = desde que arranca el día */
export type Tramo = { plantId: string; desde: number | null }
export type RepartoCamion = { sale: boolean; tramos: Tramo[]; duerme: string | null }
/** Por camión (mixer_id). Un camión con tramos vacíos no tiene restricción (puede cargar en las dos plantas). */
export type Reparto = Record<string, RepartoCamion>
/**
 * p = el pedido con los tiempos del GPS (conTiemposGps); existentes = sus viajes guardados.
 * corte = último ingreso de la obra (construction_sites.reception_hours_end, minutos del día; null = sin corte).
 * idaOtras = ida real (GPS) de la obra desde las otras plantas: con eso un camión vuelve directo a la otra planta.
 */
export type PedidoReparto = {
  p: PedidoParaViajes; existentes: ViajeRow[]; obra: string; corte?: number | null; idaOtras?: Record<string, number>
  /**
   * GPS de hoy (spec 2026-12-17-dia-camiones-gps-hoy, D12): el próximo viaje no descarga antes de esto (minutos del día;
   * el fin de descarga más tardío de los hechos). Sin el campo, nada cambia.
   */
  libreDesde?: number
}

/** Un viaje del día en minutos (del armado o fijo: ya despachado) */
export type ViajeDia = {
  pedidoId: string; plantId: string; camionId: string; n: number; m3: number
  inicioCarga: number; salida: number; llegada: number; finDescarga: number; vuelta: number
  /** Primer viaje: lo que llega después de la hora pedida; los demás: lo que la obra esperó a este camión */
  esperaObra: number
  fijo: boolean
  /** Ya despachado (con su hora real) */
  hecho?: boolean
  /** Motor por viaje: fin de la carga (la boca), inicio de la descarga, margen del primer camión, espera de la boca */
  finCarga?: number
  inicioDescarga?: number
  margen?: number
  esperaPlanta?: number
  /** Después de descargar va directo a esta planta (no vuelve a la suya); `vuelta` es la llegada allá */
  otraPlanta?: string | null
}

export type EntradaDia = {
  /** 00:00 del día (hora local, ms) */
  base: number
  plantas: PlantaReparto[]
  /** Los camiones que salen ese día */
  camiones: CamionReparto[]
  pedidos: PedidoReparto[]
  traslado: Traslado
  /** Viajes ya despachados del día (cualquier planta): quedan fijos y cuentan como ocupados */
  fijos?: ViajeRow[]
  /** Reparto guardado o en edición (3.4); sin esto, la sugerencia libre */
  reparto?: Reparto | null
  reglas?: ReglasReparto
  /** Tiempos del plan (5.1); por defecto Recomendados */
  perfil?: PerfilId
  /** Prioridad por pedido (no se guarda) */
  prioridades?: Record<string, Prioridad>
  /** Último ingreso cambiado en la pantalla (minutos del día; null = sin corte); gana al de la obra */
  cortes?: Record<string, number | null>
  /** Hora pedida movida (minutos del día; la usan las opciones del cartel) */
  llegadas?: Record<string, number>
  /** Arma con esta configuración en vez de buscar la mejor (sin reparto) */
  config?: ConfigDia | null
  /** Sugerencia sin la búsqueda de dónde arranca cada camión (solo «sin cruces» y «con cruces») */
  sinBusqueda?: boolean
  /** Sugerencia sin la poda de traslados innecesarios (para comparar en las pruebas) */
  sinPoda?: boolean
  /**
   * Pedidos que no se rearman (viajes ajustados a mano en el gerenciador): quedan con sus viajes guardados, que van
   * también en `fijos` para que ocupen a sus camiones y la boca.
   */
  fijados?: Set<string>
  /** Hoy: los viajes pendientes no cargan antes de esta hora (minutos del día; la de ahora redondeada a 5 min) */
  desde?: number | null
}

export type Medida = { fin: number; finIdeal: number; cortes: number[]; maxCorte: number; demora: number }

export type ResultadoPedido = {
  id: string; plantId: string; obra: string; conBomba: boolean
  /** Paso 1: el menor N que alcanza con el pedido solo */
  necesarios: number
  /** Para no cortar nada (explicarFlota) */
  flotaIdeal: number
  ritmo: number
  viajes: ViajeDia[]
  filas: ViajeRow[]
  camiones: string[]
  medida: Medida
  alcanza: boolean
  /** Camiones que tuvieron que pasar de la otra planta para este pedido */
  traslados: number
  /** "Con 4 termina 17:45 pero suma un traslado" */
  alternativa: { n: number; fin: number; trasladosExtra: number } | null
  /** Obra de la bomba a la que este directo le cedió camiones (paso 3) */
  cedeA: string | null
  /** Bomba que no alcanza y no hay de dónde sacar camiones */
  sinArreglo: boolean
  primeraCargaIdeal: number
  ultimaVueltaIdeal: number
  finJornada: number
  estado: "verde" | "ambar" | "rojo"
  texto: string
  // ---- Motor por viaje ----
  /** Hora pedida (con lo ya despachado, la del próximo) */
  llegadaPedida?: number
  /** Inicio de la descarga del primer viaje armado */
  primeraLlegada?: number | null
  /** Espera promedio de la obra por camión (minutos) */
  esperaProm?: number
  /** Suma de las esperas de la obra */
  esperaTotal?: number
  /** El primer viaje que llega después del corte de la obra */
  tardeCorte?: { n: number; h: number } | null
  corte?: number | null
  prioridad?: Prioridad | null
  /** Viajes que no se pudieron armar (sin camiones) */
  faltan?: number
  /** Viajes ya despachados */
  hechos?: number
  /** Tolerancia de puntualidad de la planta */
  tolerancia?: number
}

/** Lo que hace un camión en una planta durante el día */
export type TramoCalc = { plantId: string; desde: number | null; viajes: number; primeraCarga: number | null; ultimaVuelta: number | null }
/** Un traslado del día (sale de `de`, llega a `a`); directo = sale de la obra, sin volver a su planta */
export type TrasladoCamion = { camionId: string; de: string; a: string; sale: number; llega: number; directo?: boolean }
export type Aviso = { nivel: "rojo" | "ambar" | "info"; texto: string; pedidoId?: string; camionId?: string }

export type ResultadoDia = {
  pedidos: ResultadoPedido[]
  viajes: ViajeDia[]
  /** Tramos de cada camión: deducidos de los viajes (sugerencia) o los del reparto (3.4) */
  tramos: Record<string, TramoCalc[]>
  traslados: TrasladoCamion[]
  /** Camiones que arrancan en otra planta que donde durmieron (salen a primera hora) */
  arranquesMovidos: string[]
  avisos: Aviso[]
  /** La configuración con que se armó la sugerencia (null con un reparto) */
  config?: ConfigDia | null
  /** [atraso ponderado, traslados] (menor es mejor) */
  costo?: number[]
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
const hora = (m: number) => aHora(Math.round(m))
const esperaDe = (pl: PlantaReparto | undefined) => Math.max(0, Number(pl?.prm.esperaPlantaMin) || 0)
const plural = (n: number, uno: string, varios: string) => (n === 1 ? uno : varios)
const camionesTxt = (n: number) => `${n} ${plural(n, "camión", "camiones")}`

/** Minutos de traslado entre dos plantas (0 si es la misma). */
export function trasladoEntre(a: string | null | undefined, b: string | null | undefined, t: Traslado): number {
  return !a || !b || a === b ? 0 : t.minutos
}

/**
 * El traslado que usa el motor: el cargado en traslados_plantas; si no, la ruta del mapa; si no, 60 min. Los dos
 * últimos van con la marca "a confirmar".
 */
export function trasladoDe(
  fila: { minutos?: number | null; km?: number | null; litros?: number | null } | null | undefined,
  ruta?: { minutos?: number | null; km?: number | null } | null,
  reglas: ReglasReparto = REGLAS_REPARTO,
): Traslado {
  const n = (v: unknown) => (Number(v) > 0 ? Number(v) : null)
  if (fila && n(fila.minutos)) return { minutos: Math.round(n(fila.minutos)!), km: n(fila.km), litros: n(fila.litros), fuente: "cargado", aConfirmar: false }
  if (ruta && n(ruta.minutos)) return { minutos: Math.round(n(ruta.minutos)!), km: n(ruta.km), litros: null, fuente: "ruta", aConfirmar: true }
  return { minutos: reglas.trasladoSinDatoMin, km: null, litros: null, fuente: "sin_dato", aConfirmar: true }
}

/** Camiones virtuales sin límite (el cronograma ideal, como generarViajes) */
const virtuales = (n: number): Camion[] => Array.from({ length: n }, (_, i) => ({ id: `v${i}`, patente: "", capacidad: 1000 }))

/** Cortes, fin y demora de los viajes de un pedido contra su fin ideal. */
export function medir(viajes: { finDescarga: number; esperaObra: number }[], finIdeal: number): Medida {
  const fin = viajes.length ? Math.max(...viajes.map((v) => v.finDescarga)) : finIdeal
  const cortes = viajes.map((v) => Math.round(v.esperaObra)).filter((x) => x > 0)
  return { fin, finIdeal, cortes, maxCorte: cortes.length ? Math.max(...cortes) : 0, demora: Math.round(fin - finIdeal) }
}

/** ¿Alcanzan? Bomba: cortes de hasta 10 min y hasta 20 min tarde; directo: 20 y 30 (REGLAS_REPARTO). */
export function alcanza(m: { maxCorte: number; demora: number }, conBomba: boolean, reglas: ReglasReparto = REGLAS_REPARTO): boolean {
  const r = conBomba ? reglas.bomba : reglas.directo
  return m.maxCorte <= r.corteMax && m.demora <= r.demoraMax
}

// ---------------------------------------------------------------------------
// Paso 1: cuántos camiones necesita cada pedido, solo
// ---------------------------------------------------------------------------
export type Minimos = { necesarios: number; flotaIdeal: number; ritmo: number; ideal: Plan; medidas: { n: number; medida: Medida; alcanza: boolean }[] }

/** El cronograma ideal (sin límite de camiones) y el menor N (1, 2, … hasta el ideal) que alcanza. */
export function camionesMinimos(p: PedidoParaViajes, ped: Pedido, prm: Parametros, reglas: ReglasReparto = REGLAS_REPARTO): Minimos {
  const tam = ped.m3PorViaje && ped.m3PorViaje > 0 ? ped.m3PorViaje : 8
  const ideal = planificar([ped], virtuales(Math.ceil(ped.m3 / tam) + 1), prm)
  const finIdeal = ideal.viajes.length ? Math.max(...ideal.viajes.map((v) => v.finDescarga)) : 0
  const flota = explicarFlota(p, prm, ideal.viajes.length)
  const medidas: Minimos["medidas"] = []
  for (let n = 1; n <= flota.necesarios; n++) {
    const pl = planificar([ped], virtuales(n), prm)
    const medida = medir(pl.viajes, finIdeal)
    const ok = alcanza(medida, ped.conBomba, reglas)
    medidas.push({ n, medida, alcanza: ok })
    if (ok) return { necesarios: n, flotaIdeal: flota.necesarios, ritmo: flota.ritmo, ideal, medidas }
  }
  return { necesarios: flota.necesarios, flotaIdeal: flota.necesarios, ritmo: flota.ritmo, ideal, medidas }
}

// ---------------------------------------------------------------------------
// Ventanas ocupadas de un camión en una planta (traslados y reparto)
// ---------------------------------------------------------------------------
type Ctx = { plantas: Map<string, PlantaReparto>; traslado: Traslado; reparto: Reparto | null; desde?: number | null }

/** Ventanas en que el camión NO puede usarse en `plantId` (para planificar), en minutos del día. */
function ventanasCamion(c: CamionReparto, plantId: string, viajes: ViajeDia[], ctx: Ctx): Ocupado[] {
  const T = ctx.traslado.minutos
  const espAca = esperaDe(ctx.plantas.get(plantId))
  const out: Ocupado[] = []
  for (const v of viajes) {
    if (v.camionId !== c.id) continue
    if (v.plantId === plantId) out.push({ camionId: c.id, desde: v.inicioCarga, hasta: v.vuelta })
    // Un viaje de la otra planta: tiene que salir de acá a tiempo para llegar, esperar y cargar allá; vuelve después
    else out.push({ camionId: c.id, desde: v.inicioCarga - T - esperaDe(ctx.plantas.get(v.plantId)) + espAca, hasta: v.vuelta + T })
  }
  const r = ctx.reparto?.[c.id]
  if (r && r.tramos.length) {
    // 3.4: solo dentro de sus tramos en esta planta. Fuera de ellos, ocupado (el planificador suma la espera de acá
    // al final de cada ventana: llega, espera y carga; y para que pueda volver justo a la hora de salir, la ventana
    // que empieza al salir se corre esa misma espera).
    const permitidas: [number, number][] = []
    r.tramos.forEach((t, i) => {
      if (t.plantId !== plantId) return
      const sig = r.tramos[i + 1]
      permitidas.push([t.desde ?? -H, sig && sig.desde != null ? sig.desde - T : H])
    })
    let prev = -H
    for (const [a, b] of permitidas) {
      if (a > prev) out.push({ camionId: c.id, desde: prev === -H ? -H : prev + espAca, hasta: a })
      prev = Math.max(prev, b)
    }
    if (prev < H) out.push({ camionId: c.id, desde: prev === -H ? -H : prev + espAca, hasta: H })
  } else if (!r?.tramos.length && c.amanece && c.amanece !== plantId) {
    // Durmió en la otra planta: sale a primera hora y llega después del traslado
    const ini = aMin(ctx.plantas.get(c.amanece)?.prm.inicioJornada || "07:00")
    out.push({ camionId: c.id, desde: -H, hasta: ini + T })
  }
  // Camión ficticio de un escenario: carga recién desde su hora (el planificador suma la espera al final de la ventana)
  if (c.disponibleDesde != null) out.push({ camionId: c.id, desde: -H, hasta: c.disponibleDesde - espAca })
  // Hoy: nada nuevo carga antes de ahora
  if (ctx.desde != null) out.push({ camionId: c.id, desde: -H, hasta: ctx.desde - espAca })
  return out
}

/** Viajes guardados (ISO) → viajes del día en minutos */
function viajeDeFila(v: ViajeRow, base: number, plantDe: (pedidoId: string) => string | null): ViajeDia | null {
  if (!v.mixer_id || v.estado === "cancelado") return null
  const m = (iso: string) => (new Date(iso).getTime() - base) / MIN
  const plantId = v.plant_id || plantDe(v.pedido_id)
  if (!plantId) return null
  return {
    pedidoId: v.pedido_id, plantId, camionId: v.mixer_id, n: v.n, m3: Number(v.m3),
    inicioCarga: m(v.hora_carga), salida: m(v.hora_salida), llegada: m(v.hora_llegada), finDescarga: m(v.hora_fin_descarga), vuelta: m(v.hora_vuelta),
    esperaObra: 0, fijo: true, hecho: v.estado === "despachado",
  }
}

// ---------------------------------------------------------------------------
// Un pedido con los camiones elegidos (lo usan armarDia y el gerenciador)
// ---------------------------------------------------------------------------
/**
 * El cronograma de un pedido con estos camiones: planificar() con el pedido solo, los camiones dados (en ese orden),
 * sus ventanas ocupadas y las cargas de otros pedidos en la boca. Devuelve los viajes en minutos y como filas.
 */
export function cronogramaPedido(args: {
  p: PedidoParaViajes; ped: Pedido; prm: Parametros; base: number; existentes: ViajeRow[]
  camiones: Camion[]; ocupados?: Ocupado[]; cargasOcupadas?: { desde: number; hasta: number }[]
}): { plan: Plan; filas: ViajeRow[] } {
  const plan = planificar([args.ped], args.camiones, args.prm, args.ocupados || [], args.cargasOcupadas || [])
  return { plan, filas: filasDelPlan(args.p, args.base, plan.viajes, args.existentes) }
}

// ---------------------------------------------------------------------------
// Motor por viaje (docs/specs/2026-12-16-programacion-dia-camiones.md, 5): un solo armado para las dos plantas.
// En cada paso sale el viaje del pedido que tiene que salir antes de planta, con el camión que puede empezar antes.
// ---------------------------------------------------------------------------
const perfilDe = (id: PerfilId | undefined, reglas: ReglasReparto): Perfil => reglas.perfiles[id || PERFIL_POR_DEFECTO] || reglas.perfiles[PERFIL_POR_DEFECTO]

export type TiemposViaje = {
  /** De que empieza a cargar a que sale (tabla por m³ + perfil) */
  enPlanta: number
  /** La boca ocupada */
  carga: number
  /** Ida con el margen del primer camión; idaBase sin el margen */
  ida: number; idaBase: number; margen: number
  /** Ubicarse en obra */
  obra: number
  descarga: number
  /** Vuelta a la planta de carga */
  vuelta: number
  /** Al siguiente camión de la obra */
  intervalo: number
}

/** Los tiempos de un viaje (5.2). `primero` = el primer viaje de un pedido sin despachados (lleva el margen). */
export function tiemposViaje(p: PedidoParaViajes, m3: number, primero: boolean, prm: Parametros, perfil: Perfil, reglas: ReglasReparto = REGLAS_REPARTO): TiemposViaje {
  const tabla = reglas.enPlanta.find((x) => m3 <= x.hastaM3 + 1e-9) ?? reglas.enPlanta[reglas.enPlanta.length - 1]
  const enPlanta = tabla.min + perfil.planta
  const carga = Math.min(enPlanta, Math.max(reglas.cargaMinima, Math.round((prm.cargaMin * m3) / 8)))
  const viaje = viajeMinDe(p)
  const idaBase = Math.round(viaje * perfil.viajeF)
  const margen = primero ? perfil.primero : 0
  const descarga = descargaDe(p, m3, prm)
  const vuelta = Math.round(viaje * reglas.vueltaFactor * perfil.viajeF)
  const esp = Number(p.espaciado_min)
  const intervalo = esp > 0 ? esp : Math.round(descarga * perfil.intervaloF)
  return { enPlanta, carga, ida: idaBase + margen, idaBase, margen, obra: perfil.obra, descarga, vuelta, intervalo }
}

/** Vuelta directa de la obra a otra planta: ida real (GPS) de la obra desde esa planta × 0,87; null sin el dato. */
function vueltaDirecta(idaOtras: Record<string, number> | undefined, plantId: string, reglas: ReglasReparto): number | null {
  const ida = Number(idaOtras?.[plantId])
  return ida > 0 ? Math.round(ida * reglas.vueltaFactor) : null
}

/** "15:00" o "15:00:00" → minutos del día; null si no es una hora */
export function minutosDeHora(h: string | null | undefined): number | null {
  return typeof h === "string" && /^\d{1,2}:\d{2}/.test(h) ? aMin(h.slice(0, 5)) : null
}

/** Números libres para los viajes pendientes (como filasDelPlan): 1..N salteando los despachados o cancelados */
function numerosLibres(existentes: ViajeRow[], cuantos: number) {
  const usados = new Set(existentes.filter((v) => v.estado !== "planificado").map((v) => v.n))
  const out: number[] = []
  for (let n = 1; out.length < cuantos; n++) if (!usados.has(n)) out.push(n)
  return out
}

/** Lo que ocupa a un camión: un viaje (fijo o armado) */
type Ocup = { plantId: string; inicio: number; fin: number; vueltaPropia: number; idaOtras?: Record<string, number>; v: ViajeDia | null }
/** Reparto: el camión puede cargar en `plantId` desde `desde`; si sigue otro tramo, tiene que estar allá a `llegaSig` */
type Ventana = { plantId: string; desde: number; sig: string | null; llegaSig: number | null }
type EstCam = {
  c: CamionReparto; ocup: Ocup[]
  /** Dónde arranca (null = cualquiera) y desde cuándo está ahí */
  arranca: string | null; base0: number
  /** Ningún viaje nuevo carga antes de esto (06:00, ahora, el ficticio) */
  lb: number
  cruzar: boolean; ventanas: Ventana[] | null; usado: boolean
  /** Cambios de planta como máximo en el día (con `cruzar`, sin reparto) */
  tope: number
}
type EstPed = {
  pr: PedidoReparto; p: PedidoParaViajes; id: string; plantId: string; prm: Parametros; obra: string; conBomba: boolean
  prioridad: Prioridad | null; corte: number | null; m3s: number[]; nums: number[]; hechos: number; llegada: number
  need: number; k: number; primer: number | null; esperaTotal: number; fin: number | null
  tardeCorte: { n: number; h: number } | null; bloqueado: boolean; viajes: ViajeDia[]
}

/** El costo de un pedido para elegir la sugerencia (D14): sin camiones, corte, primer camión tarde y esperas; bomba ×2. */
function pesoPedido(r: ResultadoPedido, reglas: ReglasReparto) {
  const tol = r.tolerancia ?? 15
  const sin = !r.viajes.length || (r.faltan ?? 0) > 0 ? 24 * 60 : 0
  const tarde = !r.hechos && r.primeraLlegada != null && r.llegadaPedida != null ? Math.max(0, r.primeraLlegada - r.llegadaPedida - tol) : 0
  return (sin + (r.tardeCorte ? 1000 : 0) + tarde + (r.esperaTotal ?? 0)) * (r.conBomba ? reglas.pesoBomba : 1)
}

/** Traslados que implican los viajes (cambios de planta de cada camión, contando dónde durmió). */
function cambiosDePlanta(viajes: ViajeDia[], camiones: CamionReparto[]) {
  let n = 0
  for (const c of camiones) {
    let pl = c.amanece
    for (const v of viajes.filter((x) => x.camionId === c.id).sort((a, b) => a.inicioCarga - b.inicioCarga)) {
      if (pl && v.plantId !== pl) n++
      pl = v.plantId
    }
  }
  return n
}

/** Costo del día para elegir (sugerencia y escenarios): [atraso ponderado (bomba ×2), traslados] (menor es mejor). */
function costoDia(pedidos: ResultadoPedido[], viajes: ViajeDia[], camiones: CamionReparto[], reglas: ReglasReparto = REGLAS_REPARTO) {
  return [Math.round(pedidos.reduce((s, x) => s + pesoPedido(x, reglas), 0)), cambiosDePlanta(viajes, camiones)]
}

/** El costo de un día armado: [atraso ponderado, traslados] (menor es mejor). */
export function costoDelDia(res: ResultadoDia, camiones: CamionReparto[]) {
  return costoDia(res.pedidos, res.viajes, camiones)
}

/**
 * Armado por viaje (5.3) con una configuración (sugerencia) o con un reparto (guardado o editado). Puro.
 * Pasada 1: solo los pedidos con prioridad fuerte, con todos los camiones (quedan fijos). Pasada 2: el resto.
 */
function armarCon(ent: EntradaDia, modo: { config: ConfigDia | null; reparto: Reparto | null }): ResultadoDia {
  const reglas = ent.reglas || REGLAS_REPARTO
  const perfil = perfilDe(ent.perfil, reglas)
  const T = ent.traslado.minutos
  const plantas = new Map(ent.plantas.map((p) => [p.id, p]))
  const ini = aMin(reglas.primeraCarga)
  const porId = new Map(ent.pedidos.map((x) => [x.p.id, x]))
  const plantDe = (id: string) => porId.get(id)?.p.plant_id || null
  const E = 1e-6

  // Lo fijo: despachados y viajes guardados que no se rearman. Ocupan a su camión y la boca.
  const fijosV = (ent.fijos || []).map((v) => viajeDeFila(v, ent.base, plantDe)).filter((v): v is ViajeDia => !!v)
  const cargas = new Map<string, { desde: number; hasta: number }[]>()
  const cargasDe = (pl: string) => cargas.get(pl) || cargas.set(pl, []).get(pl)!
  for (const v of fijosV) {
    const prm = plantas.get(v.plantId)?.prm
    const dur = Math.max(reglas.cargaMinima, Math.round(((prm?.cargaMin ?? 10) * v.m3) / 8))
    cargasDe(v.plantId).push({ desde: v.inicioCarga, hasta: Math.max(v.inicioCarga + 1, Math.min(v.salida, v.inicioCarga + dur)) })
  }

  // Un viaje guardado con vuelta directa (su hora_vuelta es la llegada a la otra planta, no hay columna que lo diga): se
  // reconoce porque la vuelta coincide con la ida real de la obra desde la otra planta × 0,87 y no con la propia
  // Solo para los guardados sin despachar (la vuelta de un despachado es real) y si el viaje fijo siguiente del mismo
  // camión es en esa otra planta (la misma condición con que el motor marca la vuelta directa)
  const vueltaPropiaFija = (v: ViajeDia): number => {
    const pr = porId.get(v.pedidoId)
    if (v.hecho || !pr?.idaOtras) return v.vuelta
    const sig = fijosV.filter((x) => x.camionId === v.camionId && x.inicioCarga > v.inicioCarga).sort((a, b) => a.inicioCarga - b.inicioCarga)[0]
    if (!sig || sig.plantId === v.plantId) return v.vuelta
    const dur = Math.round(v.vuelta - v.finDescarga)
    const viaje = viajeMinDe(pr.p)
    const propias = Object.values(reglas.perfiles).map((pf) => Math.round(viaje * reglas.vueltaFactor * pf.viajeF))
    if (propias.includes(dur)) return v.vuelta
    for (const [Y, ida] of Object.entries(pr.idaOtras)) {
      if (Y !== sig.plantId || !(Number(ida) > 0) || Math.round(Number(ida) * reglas.vueltaFactor) !== dur) continue
      v.otraPlanta = Y
      return v.finDescarga + Math.round(viaje * reglas.vueltaFactor * perfil.viajeF)
    }
    return v.vuelta
  }
  const libreEn = (e: { plantId: string; fin: number; vueltaPropia: number; idaOtras?: Record<string, number> }, X: string) => {
    if (e.plantId === X) return e.vueltaPropia
    const d = vueltaDirecta(e.idaOtras, X, reglas)
    return d != null ? e.fin + d : e.vueltaPropia + T
  }

  const cams: EstCam[] = ent.camiones.map((c) => {
    const r = modo.reparto?.[c.id]
    const conTramos = !!r && r.tramos.length > 0
    const arranca = conTramos ? r!.tramos[0].plantId : modo.config && c.id in modo.config.arranques ? modo.config.arranques[c.id] : c.amanece
    const base0 = ini + (c.amanece && arranca && arranca !== c.amanece ? T : 0)
    const ventanas = conTramos
      ? r!.tramos.map((t, i) => {
        const sig = r!.tramos[i + 1]
        return { plantId: t.plantId, desde: i === 0 ? base0 : t.desde ?? base0, sig: sig ? sig.plantId : null, llegaSig: sig ? sig.desde ?? base0 : null }
      })
      : null
    const ocup: Ocup[] = fijosV.filter((v) => v.camionId === c.id)
      .map((v) => ({ plantId: v.plantId, inicio: v.inicioCarga, fin: v.finDescarga, vueltaPropia: vueltaPropiaFija(v), idaOtras: porId.get(v.pedidoId)?.idaOtras, v }))
      .sort((a, b) => a.inicio - b.inicio)
    return {
      c, ocup, arranca, base0, ventanas, usado: false,
      lb: Math.max(ini, ent.desde ?? -H, c.disponibleDesde ?? -H),
      // Con reparto, el camión sin tramos (sin dato de dónde está) puede ir a cualquiera
      cruzar: conTramos ? false : modo.reparto ? true : !!modo.config?.cruzar,
      // Cambios de planta como máximo en el día (la sugerencia puede ponerle un tope por camión: poda de traslados)
      tope: (!modo.reparto ? modo.config?.topes?.[c.id] : null) ?? reglas.maxCambios,
    }
  })

  /** Desde cuándo puede estar en X sin viajes antes (null = no puede) */
  const inicial = (ec: EstCam, X: string) => (!ec.arranca || ec.arranca === X ? ec.base0 : ec.cruzar ? ec.base0 + T : H)

  type Trip = { sale: number; llega: number; desIni: number; fin: number; vueltaPropia: number; idaOtras?: Record<string, number> }
  /** ¿Puede el camión empezar a cargar en X a la hora x? (ventanas del reparto, planta, viajes de antes y de después) */
  const probar = (ec: EstCam, X: string, x: number, mk: (x: number) => Trip) => {
    let w: Ventana | undefined
    if (ec.ventanas) {
      w = ec.ventanas.find((v) => v.plantId === X && v.desde <= x + E && (v.llegaSig == null || x < v.llegaSig))
      if (!w) return null
    } else if (!ec.cruzar) {
      const casa = ec.arranca ?? ec.ocup[0]?.plantId ?? null
      if (casa && casa !== X) return null
    }
    let prev: Ocup | null = null, next: Ocup | null = null
    for (const e of ec.ocup) { if (e.inicio < x - E) prev = e; else { next = e; break } }
    const libre = prev ? libreEn(prev, X) : w ? w.desde : inicial(ec, X)
    if (libre > x + E) return null
    const trip = mk(x)
    const yo = { plantId: X, fin: trip.fin, vueltaPropia: trip.vueltaPropia, idaOtras: trip.idaOtras }
    if (w && w.sig && w.llegaSig != null && libreEn(yo, w.sig) > w.llegaSig + E) return null
    if (next && libreEn(yo, next.plantId) > next.inicio + E) return null
    if (ec.cruzar && !ec.ventanas) {
      const seq = [...(ec.arranca ? [ec.arranca] : []), ...ec.ocup.filter((e) => e.inicio < x - E).map((e) => e.plantId), X, ...ec.ocup.filter((e) => e.inicio >= x - E).map((e) => e.plantId)]
      let cambios = 0
      for (let i = 1; i < seq.length; i++) if (seq[i] !== seq[i - 1]) cambios++
      if (cambios > ec.tope) return null
    }
    const aca = prev ? prev.plantId === X : !ec.arranca || ec.arranca === X
    return { x, libre, trip, aca }
  }
  /** El primer momento ≥ target en que el camión puede empezar a cargar en X */
  const encaje = (ec: EstCam, X: string, target: number, mk: (x: number) => Trip) => {
    const lb = Math.max(target, ec.lb)
    const cands = new Set<number>([lb])
    for (const e of ec.ocup) cands.add(libreEn(e, X))
    if (ec.ventanas) { for (const w of ec.ventanas) if (w.plantId === X) cands.add(w.desde) }
    else cands.add(inicial(ec, X))
    for (const x of [...cands].filter((x) => x >= lb - E && x < H).sort((a, b) => a - b)) {
      const r = probar(ec, X, x, mk)
      if (r) return r
    }
    return null
  }
  /** Primer momento ≥ y en que la boca de X está libre `dur` minutos */
  const bocaLibre = (X: string, y: number, dur: number) => {
    const cs = [...cargasDe(X)].sort((a, b) => a.desde - b.desde)
    const bocas = Math.max(1, Math.floor(plantas.get(X)?.prm.bocasCarga || 1))
    if (bocas === 1) {
      let x = y
      for (let k = 0; k < 3; k++) for (const c of cs) if (x < c.hasta - E && x + dur > c.desde + E) x = c.hasta
      return x
    }
    const cands = [y, ...cs.map((c) => c.hasta).filter((h) => h > y)].sort((a, b) => a - b)
    for (const x of cands) if (cs.filter((c) => x < c.hasta - E && x + dur > c.desde + E).length < bocas) return x
    return cands[cands.length - 1]
  }

  // Los pedidos pendientes
  const peds: EstPed[] = []
  const fijados: ResultadoPedido[] = []
  for (const pr of ent.pedidos) {
    const p = pr.p
    if (p.status === "completed" || p.status === "cancelled") continue
    const pl = plantas.get(p.plant_id)
    if (!pl) continue
    const e = entradaPedido(p, pr.existentes, pl.prm)
    if (e.pendiente <= 0.01) continue
    const hora0 = (Date.parse(p.scheduled_arrival_time) - e.base) / MIN
    const llegada0 = ent.llegadas && ent.llegadas[p.id] != null ? ent.llegadas[p.id] + (e.llegada - hora0) : e.llegada + (e.base - ent.base) / MIN
    const llegada = pr.libreDesde != null ? Math.max(llegada0, pr.libreDesde) : llegada0
    const m3s = repartirM3(e.pendiente, m3PorViajeDe(p))
    const hechos = pr.existentes.filter((v) => v.estado === "despachado").length
    const corte = ent.cortes && p.id in ent.cortes ? ent.cortes[p.id] : pr.corte ?? null
    const s: EstPed = {
      pr, p, id: p.id, plantId: p.plant_id, prm: pl.prm, obra: pr.obra, conBomba: conBombaDe(p), prioridad: ent.prioridades?.[p.id] || null, corte,
      m3s, nums: numerosLibres(pr.existentes, m3s.length), hechos, llegada, need: llegada, k: 0, primer: null, esperaTotal: 0, fin: null,
      tardeCorte: null, bloqueado: false, viajes: [],
    }
    if (ent.fijados?.has(p.id)) { fijados.push(pedidoFijado(s, ent, perfil, reglas)); continue }
    peds.push(s)
  }

  const viajes: ViajeDia[] = [...fijosV]
  const capMax = Math.max(8, ...cams.map((c) => c.c.capacidad))
  const tiemposDe = (s: EstPed) => tiemposViaje(s.p, s.m3s[s.k], s.k === 0 && !s.hechos, s.prm, perfil, reglas)
  const clave = (s: EstPed) => {
    const t = tiemposDe(s)
    return s.need - t.enPlanta - t.ida - t.obra - (s.k === 0 && !s.hechos ? reglas.bonusPrimerViaje : 0)
      - (s.prioridad === "normal" ? reglas.bonusPrioridad : 0) - (s.conBomba ? reglas.bonusBomba : 0)
  }
  const pasada = (lista: EstPed[], fuerte: boolean) => {
    for (const ec of cams) ec.usado = false
    for (let guarda = 0; guarda < 5000; guarda++) {
      const vivos = lista.filter((s) => !s.bloqueado && s.k < s.m3s.length)
      if (!vivos.length) return
      // 1. El próximo viaje: el que tiene que salir de planta antes
      const ks = vivos.map((s) => ({ s, k: clave(s) })).sort((a, b) => a.k - b.k || a.s.llegada - b.s.llegada || a.s.id.localeCompare(b.s.id))
      const s = ks[0].s
      const m3 = s.m3s[s.k]
      const t = tiemposDe(s)
      const X = s.plantId
      const target = s.need - (t.enPlanta + t.ida + t.obra)
      const need = s.need
      const mk = (x: number): Trip => {
        const sale = x + t.enPlanta, llega = sale + t.ida, desIni = Math.max(llega + t.obra, need, s.fin ?? -Infinity), fin = desIni + t.descarga
        return { sale, llega, desIni, fin, vueltaPropia: fin + t.vuelta, idaOtras: s.pr.idaOtras }
      }
      // 2. El camión que puede empezar antes
      const opciones = cams
        .filter((ec) => ec.c.capacidad >= m3 - 0.01 || ec.c.capacidad === capMax)
        .map((ec) => { const r = encaje(ec, X, target, mk); return r ? { ec, ...r } : null })
        .filter((o): o is NonNullable<typeof o> => !!o)
        .sort((a, b) => {
          if (fuerte) {
            const aJ = a.x <= Math.max(target, a.ec.lb) + E, bJ = b.x <= Math.max(target, b.ec.lb) + E
            if (aJ && bJ && a.ec.usado !== b.ec.usado) return a.ec.usado ? -1 : 1
          }
          return a.x - b.x || a.libre - b.libre || Number(b.aca) - Number(a.aca) || a.ec.c.patente.localeCompare(b.ec.c.patente)
        })
      // 3. La carga: cuando la boca está libre (se recontrola el camión)
      let elegido: { ec: EstCam; x: number; x0: number; trip: Trip } | null = null
      for (const o of opciones) {
        let r: { x: number; trip: Trip } | null = o
        for (let it = 0; it < 40 && r; it++) {
          const y = bocaLibre(X, r.x, t.carga)
          if (y <= r.x + E) break
          r = encaje(o.ec, X, y, mk)
        }
        // Se recontrola la boca (si se agotaron las vueltas sin acomodarse, se prueba el siguiente camión)
        if (r && r.x < H && bocaLibre(X, r.x, t.carga) <= r.x + E) { elegido = { ec: o.ec, x: r.x, x0: o.x, trip: r.trip }; break }
      }
      // 7. Sin camión posible: los viajes que faltan quedan sin armar
      if (!elegido) { s.bloqueado = true; continue }
      const { ec, x, trip } = elegido
      // 4 a 6
      const v: ViajeDia = {
        pedidoId: s.id, plantId: X, camionId: ec.c.id, n: s.nums[s.k], m3,
        inicioCarga: x, finCarga: x + t.carga, salida: trip.sale, llegada: trip.llega, inicioDescarga: trip.desIni, finDescarga: trip.fin,
        vuelta: trip.vueltaPropia, esperaObra: s.k === 0 ? Math.max(0, trip.desIni - s.llegada) : Math.max(0, trip.desIni - need),
        esperaPlanta: Math.max(0, x - elegido.x0), margen: t.margen, otraPlanta: null, fijo: false,
      }
      if (s.k === 0) { s.primer = trip.desIni; if (s.hechos) s.esperaTotal += Math.max(0, trip.desIni - need) }
      else s.esperaTotal += Math.max(0, trip.desIni - need)
      if (!s.tardeCorte && s.corte != null && trip.llega > s.corte + E) s.tardeCorte = { n: v.n, h: trip.llega }
      // El siguiente: con el intervalo, pero la obra descarga de a un camión (un espaciado menor que la descarga no los superpone)
      s.need = Math.max(trip.desIni + t.intervalo, trip.fin)
      s.fin = trip.fin
      s.k++
      s.viajes.push(v)
      viajes.push(v)
      ec.ocup.push({ plantId: X, inicio: x, fin: trip.fin, vueltaPropia: trip.vueltaPropia, idaOtras: s.pr.idaOtras, v })
      ec.ocup.sort((a, b) => a.inicio - b.inicio)
      ec.usado = true
      cargasDe(X).push({ desde: x, hasta: x + t.carga })
    }
  }
  pasada(peds.filter((s) => s.prioridad === "fuerte"), true)
  pasada(peds.filter((s) => s.prioridad !== "fuerte"), false)

  // Vuelta directa a la otra planta: si su próximo viaje es allá y hay ida real de la obra desde esa planta, o si es el
  // último viaje de su tramo del reparto y solo yendo directo llega a tiempo al tramo siguiente
  for (const ec of cams) {
    for (let i = 0; i < ec.ocup.length; i++) {
      const a = ec.ocup[i], b = ec.ocup[i + 1]
      if (!a.v || a.v.fijo) continue
      if (b && b.plantId !== a.plantId) {
        const d = vueltaDirecta(a.idaOtras, b.plantId, reglas)
        if (d != null) { a.v.vuelta = a.fin + d; a.v.otraPlanta = b.plantId }
        continue
      }
      const w = ec.ventanas?.find((x) => x.plantId === a.plantId && x.desde <= a.inicio + E && (x.llegaSig == null || a.inicio < x.llegaSig))
      if (!w || !w.sig || w.llegaSig == null || (b && b.inicio < w.llegaSig)) continue
      const d = vueltaDirecta(a.idaOtras, w.sig, reglas)
      if (d != null && a.vueltaPropia + T > w.llegaSig + E) { a.v.vuelta = a.fin + d; a.v.otraPlanta = w.sig }
    }
  }

  const pedidos: ResultadoPedido[] = [...peds.map((s) => resultadoPorViaje(s, cams, perfil, reglas, ini, ent.base)), ...fijados]
  const primeraDe = (r: ResultadoPedido) => (r.viajes.length ? Math.min(...r.viajes.map((v) => v.inicioCarga)) : r.primeraCargaIdeal)
  pedidos.sort((a, b) => primeraDe(a) - primeraDe(b) || (a.llegadaPedida ?? 0) - (b.llegadaPedida ?? 0) || a.id.localeCompare(b.id))
  const { tramos, traslados, arranquesMovidos } = modo.reparto
    ? tramosDeReparto(modo.reparto, ent.camiones, viajes, ent.traslado)
    : tramosDe(ent.camiones, viajes, plantas, ent.traslado)
  const out: ResultadoDia = { pedidos, viajes, tramos, traslados, arranquesMovidos, avisos: [], config: modo.reparto ? null : modo.config, costo: costoDia(pedidos, viajes, ent.camiones, reglas) }
  out.avisos = avisosDelDia(out, ent)
  return out
}

/** Fin del pedido si cada camión llegara justo cuando la obra lo necesita (sin límite de camiones) */
function finIdealDe(s: EstPed, perfil: Perfil, reglas: ReglasReparto, ini: number) {
  let need = s.llegada
  let fin = need
  s.m3s.forEach((m3, k) => {
    const t = tiemposViaje(s.p, m3, k === 0 && !s.hechos, s.prm, perfil, reglas)
    if (k === 0) need = Math.max(need, ini + t.enPlanta + t.ida + t.obra)
    fin = need + t.descarga
    need = Math.max(need + t.intervalo, fin)
  })
  return fin
}

/** Lo que un pedido necesita para no esperar: ciclo de un camión lleno / intervalo */
function flotaDe(s: EstPed, perfil: Perfil, reglas: ReglasReparto) {
  const tam = m3PorViajeDe(s.p)
  const t = tiemposViaje(s.p, tam, false, s.prm, perfil, reglas)
  const ciclo = t.enPlanta + t.idaBase + t.obra + t.descarga + t.vuelta
  return { ciclo, intervalo: t.intervalo, necesarios: Math.max(1, Math.min(Math.max(1, s.m3s.length), Math.ceil(ciclo / Math.max(1, t.intervalo)))) }
}

function resultadoPorViaje(s: EstPed, cams: EstCam[], perfil: Perfil, reglas: ReglasReparto, ini: number, base: number): ResultadoPedido {
  const vs = s.viajes
  const n = vs.length
  const finIdeal = finIdealDe(s, perfil, reglas, ini)
  const cortes = vs.slice(1).map((v) => Math.round(v.esperaObra)).filter((x) => x > 0)
  const fin = n ? Math.max(...vs.map((v) => v.finDescarga)) : finIdeal
  const medida: Medida = { fin, finIdeal, cortes, maxCorte: cortes.length ? Math.max(...cortes) : 0, demora: Math.round(fin - finIdeal) }
  const flota = flotaDe(s, perfil, reglas)
  const t0 = tiemposViaje(s.p, s.m3s[0] ?? 8, !s.hechos, s.prm, perfil, reglas)
  const camiones = [...new Set(vs.map((v) => v.camionId))]
  // Camiones que vinieron de la otra planta para este pedido
  let traslados = 0
  for (const id of camiones) {
    const ec = cams.find((c) => c.c.id === id)
    if (!ec) continue
    const primero = vs.filter((v) => v.camionId === id).sort((a, b) => a.inicioCarga - b.inicioCarga)[0]
    const antes = ec.ocup.filter((o) => o.inicio < primero.inicioCarga).pop()
    if ((antes && antes.plantId !== s.plantId) || (!antes && ec.c.amanece && ec.c.amanece !== s.plantId)) traslados++
  }
  const r0 = {
    id: s.id, plantId: s.plantId, obra: s.obra, conBomba: s.conBomba, necesarios: flota.necesarios, flotaIdeal: flota.necesarios, ritmo: flota.intervalo,
    viajes: vs, filas: vs.length && !vs[0].fijo ? filasDelPlan(s.p, base, vs.map((v) => ({ ...v, salidaObra: v.finDescarga })), s.pr.existentes) : [], camiones, medida, alcanza: false, traslados, alternativa: null, cedeA: null, sinArreglo: false,
    primeraCargaIdeal: s.llegada - (t0.enPlanta + t0.ida + t0.obra), ultimaVueltaIdeal: finIdeal + t0.vuelta, finJornada: aMin(s.prm.finJornada),
    llegadaPedida: s.llegada, primeraLlegada: s.primer, esperaProm: n > 1 || (s.hechos && n) ? s.esperaTotal / (s.hechos ? n : n - 1) : 0, esperaTotal: s.esperaTotal,
    tardeCorte: s.tardeCorte, corte: s.corte, prioridad: s.prioridad, faltan: s.m3s.length - n, hechos: s.hechos, tolerancia: s.prm.toleranciaMin,
    estado: "rojo" as ResultadoPedido["estado"], texto: "",
  }
  return conEstado(r0)
}

/** El estado (5.4), `alcanza` (= verde) y el texto del porqué */
function conEstado(r: ResultadoPedido): ResultadoPedido {
  const e = estadoPedido({ ...r, alcanza: true })
  const out = { ...r, estado: e.estado, alcanza: e.estado === "verde" }
  out.texto = `${r.obra} · ${metodo(r)} · ${camionesTxt(r.camiones.length)}: ${e.texto}.`
  return out
}

/** Un pedido que no se rearma (lo guardado manda, o ajustado a mano en el gerenciador): sus viajes pendientes guardados */
function pedidoFijado(s: EstPed, ent: EntradaDia, perfil: Perfil, reglas: ReglasReparto): ResultadoPedido {
  const m = (iso: string) => (new Date(iso).getTime() - ent.base) / MIN
  const propios = s.pr.existentes.filter((v) => v.estado === "planificado" && v.mixer_id).sort((a, b) => m(a.hora_llegada) - m(b.hora_llegada))
  let need = s.llegada
  let finAnt = -Infinity
  const vs: ViajeDia[] = propios.map((v, k) => {
    const t = tiemposViaje(s.p, Number(v.m3), k === 0 && !s.hechos, s.prm, perfil, reglas)
    const llega = m(v.hora_llegada)
    const desIni = Math.max(llega + t.obra, need, finAnt)
    const espera = k === 0 ? Math.max(0, desIni - s.llegada) : Math.max(0, desIni - need)
    if (k === 0) s.primer = desIni
    else s.esperaTotal += espera
    if (!s.tardeCorte && s.corte != null && llega > s.corte) s.tardeCorte = { n: v.n, h: llega }
    finAnt = desIni + t.descarga
    need = Math.max(desIni + t.intervalo, finAnt)
    return {
      pedidoId: s.id, plantId: s.plantId, camionId: v.mixer_id || "", n: v.n, m3: Number(v.m3),
      inicioCarga: m(v.hora_carga), salida: m(v.hora_salida), llegada: llega, inicioDescarga: desIni, finDescarga: m(v.hora_fin_descarga), vuelta: m(v.hora_vuelta),
      esperaObra: espera, fijo: true,
    }
  })
  s.viajes = vs
  s.m3s = vs.map((v) => v.m3)
  const r = resultadoPorViaje(s, [], perfil, reglas, aMin(reglas.primeraCarga), ent.base)
  return { ...r, filas: [] }
}

/**
 * La sugerencia del reparto entre plantas (5.6): se arma el día con cada candidato y queda el de menor costo
 * [atraso ponderado, traslados] (antes, el de los pedidos con prioridad fuerte: no ceden camiones): (1) cada camión
 * donde amaneció, sin cruces; (2) lo mismo con cruces; (3) búsqueda del arranque: cada camión arrancando en la otra
 * planta (con el traslado de las 06:00), con y sin cruces, mientras baje; (4) poda de traslados innecesarios: cada
 * camión que cambia de planta en el día (o arranca movido) se prueba sin traslados en el día (todo el día donde durmió
 * o donde arranca: `config.topes` 0, y a los demás que así cambiarían más de planta, de tope los cambios que tenían) y
 * queda si [fuertes, atraso ponderado] no sube y hay menos traslados, mientras baje. Sin fuertes, nunca es peor que
 * (1). Ningún candidato deja a las bombas, sumadas, peor que en (1) (la bomba no espera por un traslado), salvo que
 * mejore a un pedido con prioridad fuerte. La sugerencia siempre trae su `config` (con los `topes`): rearmarla con esa
 * config da el mismo día.
 */
export function sugerirReparto(ent: EntradaDia): ResultadoDia {
  const reglas = ent.reglas || REGLAS_REPARTO
  const arr0: Record<string, string | null> = Object.fromEntries(ent.camiones.map((c) => [c.id, c.amanece]))
  const armar = (config: ConfigDia) => armarCon(ent, { config, reparto: null })
  // Prioridad fuerte = no cede camiones (D8): primero el atraso de los pedidos fuertes, después el costo del día
  const fuertes = (r: ResultadoDia) => Math.round(r.pedidos.filter((x) => x.prioridad === "fuerte").reduce((s, x) => s + pesoPedido(x, reglas), 0))
  const nota = (r: ResultadoDia) => [fuertes(r), ...r.costo!]
  let mejor = armar({ cruzar: false, arranques: arr0 })
  if (ent.plantas.length < 2 || !ent.camiones.length) return mejor
  // La bomba no espera por un traslado (decisión de Bautista, 16/12): un candidato que deja a las bombas, en conjunto,
  // peor que «cada camión donde amaneció, sin cruces» no se toma, salvo que mejore a un pedido con prioridad fuerte.
  // En conjunto y no de a una: si hay dos bombas, se puede mover un camión de una a la otra si la otra espera más.
  const bombas = (r: ResultadoDia) => r.pedidos.filter((x) => x.conBomba).reduce((s, x) => s + pesoPedido(x, reglas), 0)
  const base = mejor
  const bombaBase = bombas(base)
  const bombaOk = (r: ResultadoDia) => r === base || fuertes(r) < fuertes(base) || bombas(r) <= bombaBase + 0.5
  const menor = (a: ResultadoDia, b: ResultadoDia) => bombaOk(a) && menorNota(nota(a), nota(b))
  const con = armar({ cruzar: true, arranques: arr0 })
  if (menor(con, mejor)) mejor = con
  if (ent.sinBusqueda) return mejor
  for (let it = 0; it < reglas.vueltasBusqueda; it++) {
    let mejora: ResultadoDia | null = null
    const cfg = mejor.config!
    for (const c of ent.camiones) {
      for (const pl of ent.plantas) {
        if (cfg.arranques[c.id] === pl.id) continue
        for (const cruzar of [false, true]) {
          const r = armar({ cruzar, arranques: { ...cfg.arranques, [c.id]: pl.id } })
          if (menor(r, mejora || mejor)) mejora = r
        }
      }
    }
    if (!mejora) break
    mejor = mejora
  }
  if (ent.sinPoda) return mejor
  // (4) Poda de traslados innecesarios (17/12): la búsqueda prueba «cruzar» para todos a la vez, no «este camión no
  // cruza». Mientras mejore, cada camión con algún cambio de planta en el día (o que arranca en otra planta que donde
  // durmió) se prueba todo el día donde durmió y, si arrancaba movido, todo el día donde arranca (arranque ahí y tope 0).
  // Si así otro camión pasa a cambiar más de planta que antes (el armado le da el trabajo al que se libera antes), se le
  // pone de tope los cambios que tenía y se vuelve a armar. Queda la variante si [fuertes, atraso ponderado] no sube,
  // los traslados bajan y cumple la regla de la bomba.
  const poda = (a: ResultadoDia, b: ResultadoDia) => bombaOk(a) && fuertes(a) <= fuertes(b) && a.costo![0] <= b.costo![0] && a.costo![1] < b.costo![1]
  /** Cambios de planta de un camión en el día, desde donde arranca (como el tope del armado) */
  const cambiosDe = (r: ResultadoDia, id: string) => {
    let pl = r.config!.arranques[id] ?? null, n = 0
    for (const v of r.viajes.filter((x) => x.camionId === id).sort((a, b) => a.inicioCarga - b.inicioCarga)) {
      if (pl && v.plantId !== pl) n++
      pl = v.plantId
    }
    return n
  }
  for (let it = 0; it < reglas.vueltasBusqueda; it++) {
    let mejora: ResultadoDia | null = null
    const cfg = mejor.config!
    const antes = Object.fromEntries(ent.camiones.map((c) => [c.id, cambiosDe(mejor, c.id)]))
    for (const c of ent.camiones) {
      const ts = mejor.tramos[c.id] || []
      const arranca = ts[0]?.plantId ?? null
      if (!arranca || (ts.length < 2 && !mejor.arranquesMovidos.includes(c.id))) continue
      for (const pl of [...new Set([c.amanece, arranca])]) {
        if (!pl) continue
        let config: ConfigDia = { ...cfg, arranques: { ...cfg.arranques, [c.id]: pl }, topes: { ...cfg.topes, [c.id]: 0 } }
        for (let k = 0; k <= ent.camiones.length; k++) {
          const r = armar(config)
          if (poda(r, mejor) && (!mejora || menorNota(nota(r), nota(mejora)))) mejora = r
          const suben = ent.camiones.filter((o) => o.id !== c.id && cambiosDe(r, o.id) > antes[o.id])
          if (!suben.length) break
          config = { ...config, topes: { ...config.topes, ...Object.fromEntries(suben.map((o) => [o.id, antes[o.id]])) } }
        }
      }
    }
    if (!mejora) break
    mejor = mejora
  }
  return mejor
}

/**
 * El día de las dos plantas: con `reparto` (guardado o editado), respetándolo; con `config`, armado así; si no, la
 * sugerencia (sugerirReparto). Lo usan la pantalla, el mail, el JSON de Concretus y «dónde duermen».
 */
export function armarDia(ent: EntradaDia): ResultadoDia {
  if (ent.reparto) return armarCon(ent, { config: null, reparto: ent.reparto })
  if (ent.config) return armarCon(ent, { config: ent.config, reparto: null })
  return sugerirReparto(ent)
}

/**
 * La entrada del día con lo que se ve en la pantalla para una planta ("Ordenar el día"): sus pedidos con la hora y los
 * tiempos de la pantalla, sus viajes guardados y los parámetros de la planta aunque no estén guardados.
 * Lo de la otra planta no se reordena desde acá (como `otrosViajes` en planDelDia): sus pedidos con viajes pendientes
 * guardados quedan fijos con esos viajes (ocupan a sus camiones, con el traslado); los que no tienen viajes guardados se
 * arman con la sugerencia, para no darle a esta planta camiones que la otra va a necesitar.
 */
export function entradaConPantalla(ent: EntradaDia, plantId: string, pantalla: { pedidos: PedidoReparto[]; prm: Parametros }): EntradaDia {
  const ids = new Set(pantalla.pedidos.map((x) => x.p.id))
  const deEstaPlanta = new Set(ent.pedidos.filter((x) => x.p.plant_id === plantId).map((x) => x.p.id))
  const otras = ent.pedidos.filter((x) => x.p.plant_id !== plantId && !ids.has(x.p.id))
  const conGuardados = otras.filter((x) => x.existentes.some((v) => v.estado === "planificado"))
  const fijas = new Set(conGuardados.map((x) => x.p.id))
  const pedidos = [...otras.filter((x) => !fijas.has(x.p.id)), ...pantalla.pedidos]
  const plantas = ent.plantas.map((p) => (p.id === plantId ? { ...p, prm: pantalla.prm } : p))
  const fijos = [
    ...(ent.fijos || []).filter((v) => !ids.has(v.pedido_id) && !deEstaPlanta.has(v.pedido_id) && !fijas.has(v.pedido_id) && v.plant_id !== plantId),
    ...conGuardados.flatMap((x) => x.existentes.filter((v) => v.estado !== "cancelado").map((v) => ({ ...v, plant_id: v.plant_id || x.p.plant_id }))),
    ...pantalla.pedidos.flatMap((x) => x.existentes.filter((v) => v.estado === "despachado")),
  ]
  return { ...ent, pedidos, plantas, fijos }
}

/** "Ordenar el día" con el reparto: los viajes propuestos para los pedidos de una planta. */
export function propuestaDePlanta(res: ResultadoDia, plantId: string): Record<string, ViajeRow[]> {
  const out: Record<string, ViajeRow[]> = {}
  for (const p of res.pedidos) if (p.plantId === plantId && p.filas.length) out[p.id] = p.filas
  return out
}

// ---------------------------------------------------------------------------
// Paso 4: tramos y franjas
// ---------------------------------------------------------------------------
/**
 * Tramos de cada camión deducidos de sus viajes (5.6): arranca donde carga primero (si es otra planta que donde durmió,
 * sale a primera hora: va en `arranquesMovidos`) y se queda hasta que tiene un viaje en la otra planta. El traslado sale
 * al volver de su último viaje (o directo desde la obra, si el viaje tiene `otraPlanta`) y llega `traslado` después.
 */
export function tramosDe(camiones: CamionReparto[], viajes: ViajeDia[], _plantas: Map<string, PlantaReparto>, traslado: Traslado) {
  const tramos: Record<string, TramoCalc[]> = {}
  const traslados: TrasladoCamion[] = []
  const arranquesMovidos: string[] = []
  const ini = aMin(REGLAS_REPARTO.primeraCarga)
  for (const c of camiones) {
    const vs = viajes.filter((v) => v.camionId === c.id).sort((a, b) => a.inicioCarga - b.inicioCarga)
    const inicio = vs[0]?.plantId ?? c.amanece ?? null
    if (!inicio) { tramos[c.id] = []; continue }
    if (vs.length && c.amanece && c.amanece !== inicio) arranquesMovidos.push(c.id)
    const ts: TramoCalc[] = [{ plantId: inicio, desde: null, viajes: 0, primeraCarga: null, ultimaVuelta: null }]
    let prev: ViajeDia | null = null
    for (const v of vs) {
      let t = ts[ts.length - 1]
      if (v.plantId !== t.plantId) {
        const directo = !!prev && prev.otraPlanta === v.plantId
        const sale = directo ? prev!.finDescarga : prev ? prev.vuelta : ini
        const llega = directo ? prev!.vuelta : sale + trasladoEntre(t.plantId, v.plantId, traslado)
        traslados.push({ camionId: c.id, de: t.plantId, a: v.plantId, sale, llega, ...(directo ? { directo: true } : {}) })
        t = { plantId: v.plantId, desde: llega, viajes: 0, primeraCarga: null, ultimaVuelta: null }
        ts.push(t)
      }
      t.viajes++
      t.primeraCarga = t.primeraCarga == null ? v.inicioCarga : Math.min(t.primeraCarga, v.inicioCarga)
      t.ultimaVuelta = Math.max(t.ultimaVuelta ?? -H, v.otraPlanta ? v.finDescarga : v.vuelta)
      prev = v
    }
    tramos[c.id] = ts
  }
  return { tramos, traslados, arranquesMovidos }
}

/** Tramos de un reparto guardado o editado, con los viajes que le tocaron a cada camión. */
export function tramosDeReparto(reparto: Reparto, camiones: CamionReparto[], viajes: ViajeDia[], traslado: Traslado) {
  const tramos: Record<string, TramoCalc[]> = {}
  const traslados: TrasladoCamion[] = []
  const arranquesMovidos: string[] = []
  for (const c of camiones) {
    const r = reparto[c.id]
    if (!r || !r.sale || !r.tramos.length) { tramos[c.id] = []; continue }
    const vs = viajes.filter((v) => v.camionId === c.id)
    let antes: ViajeDia[] = []
    tramos[c.id] = r.tramos.map((t, i) => {
      const fin = r.tramos[i + 1]?.desde != null ? r.tramos[i + 1].desde! - traslado.minutos : H
      const mios = vs.filter((v) => v.plantId === t.plantId && v.inicioCarga >= (t.desde ?? -H) && v.inicioCarga < fin)
      if (i > 0 && t.desde != null) {
        // Si el último viaje del tramo anterior va directo desde la obra, el traslado sale de la obra
        const ult = [...antes].sort((a, b) => b.inicioCarga - a.inicioCarga)[0]
        if (ult && ult.otraPlanta === t.plantId && ult.vuelta <= t.desde + 1e-6) traslados.push({ camionId: c.id, de: r.tramos[i - 1].plantId, a: t.plantId, sale: ult.finDescarga, llega: ult.vuelta, directo: true })
        else traslados.push({ camionId: c.id, de: r.tramos[i - 1].plantId, a: t.plantId, sale: t.desde - traslado.minutos, llega: t.desde })
      }
      antes = mios
      return {
        plantId: t.plantId, desde: t.desde, viajes: mios.length,
        primeraCarga: mios.length ? Math.min(...mios.map((v) => v.inicioCarga)) : null,
        ultimaVuelta: mios.length ? Math.max(...mios.map((v) => v.vuelta)) : null,
      }
    })
    if (c.amanece && c.amanece !== r.tramos[0].plantId) arranquesMovidos.push(c.id)
  }
  return { tramos, traslados, arranquesMovidos }
}

/** La sugerencia (o el resultado) como reparto para guardar o editar. */
export function repartoDe(res: ResultadoDia, camiones: CamionReparto[], duerme: Record<string, string | null>, noSalen: CamionReparto[] = []): Reparto {
  const out: Reparto = {}
  for (const c of camiones) {
    const ts = res.tramos[c.id] || []
    out[c.id] = { sale: true, tramos: ts.map((t) => ({ plantId: t.plantId, desde: t.desde == null ? null : Math.round(t.desde) })), duerme: duerme[c.id] ?? ts[ts.length - 1]?.plantId ?? c.amanece ?? null }
  }
  for (const c of noSalen) out[c.id] = { sale: false, tramos: [], duerme: c.amanece }
  return out
}

/** Traslados del día y de la noche de un reparto (con dónde durmió cada camión). */
export function contarTraslados(reparto: Reparto, amanece: Record<string, string | null>) {
  let dia = 0, noche = 0
  for (const [id, r] of Object.entries(reparto)) {
    const ts = r.sale ? r.tramos : []
    dia += Math.max(0, ts.length - 1)
    if (ts.length && amanece[id] && amanece[id] !== ts[0].plantId) dia++
    const fin = ts.length ? ts[ts.length - 1].plantId : amanece[id] ?? null
    if (r.duerme && fin && r.duerme !== fin) noche++
  }
  return { dia, noche }
}

export type Franja = {
  desde: number
  hasta: number | null
  plantas: { plantId: string; activos: string[]; libres: { id: string; vuelve: number | null }[] }[]
  sinPlanta: string[]
}

/** Las franjas del día: se cortan en cada traslado (de la salida a la llegada el camión está en viaje). */
export function franjasDe(res: ResultadoDia, camiones: CamionReparto[], plantas: PlantaReparto[]): Franja[] {
  const primeras = res.viajes.map((v) => v.inicioCarga)
  const inicio = Math.min(...plantas.map((p) => aMin(p.prm.inicioJornada)), ...(primeras.length ? [Math.min(...primeras)] : []))
  const ev = [...res.traslados].sort((a, b) => a.sale - b.sale || a.llega - b.llega)
  const cortes: [number, number | null][] = []
  let a = inicio
  for (const e of ev) {
    cortes.push([a, e.sale])
    a = Math.max(a, e.llega)
  }
  cortes.push([a, null])
  const out: Franja[] = []
  for (const [desde, hasta] of cortes) {
    if (hasta != null && hasta <= desde) continue
    const porPlanta = new Map<string, { activos: { id: string; desde: number }[]; libres: { id: string; vuelve: number | null }[] }>()
    const sinPlanta: string[] = []
    for (const c of camiones) {
      const ts = res.tramos[c.id] || []
      if (!ts.length) { sinPlanta.push(c.id); continue }
      let t = ts[0]
      for (const x of ts) if ((x.desde ?? -H) <= desde) t = x
      const g = porPlanta.get(t.plantId) || porPlanta.set(t.plantId, { activos: [], libres: [] }).get(t.plantId)!
      const aca = res.viajes.filter((v) => v.camionId === c.id && v.plantId === t.plantId)
      const activo = aca.some((v) => v.inicioCarga >= desde && (hasta == null || v.inicioCarga < hasta))
      if (activo) g.activos.push({ id: c.id, desde: t.desde ?? -H })
      else g.libres.push({ id: c.id, vuelve: aca.length ? Math.max(...aca.map((v) => v.vuelta)) : null })
    }
    const pat = (id: string) => camiones.find((c) => c.id === id)?.patente || ""
    out.push({
      desde, hasta, sinPlanta,
      plantas: [...porPlanta.entries()]
        .map(([plantId, g]) => ({
          plantId,
          activos: g.activos.sort((x, y) => x.desde - y.desde || pat(x.id).localeCompare(pat(y.id))).map((x) => x.id),
          libres: g.libres.sort((x, y) => (x.vuelve ?? -H) - (y.vuelve ?? -H) || pat(x.id).localeCompare(pat(y.id))),
        }))
        .sort((x, y) => y.activos.length + y.libres.length - (x.activos.length + x.libres.length) || (plantas.find((p) => p.id === x.plantId)?.nombre || "").localeCompare(plantas.find((p) => p.id === y.plantId)?.nombre || "")),
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// Paso 5: dónde duermen
// ---------------------------------------------------------------------------
export type Noche = { duerme: Record<string, string | null>; movidos: string[]; arranca: Record<string, number>; textos: string[]; sinPedidos: boolean }

/**
 * Cada camión se queda donde termina. Si mañana tiene pedidos, se arma ese día (pasos 1 y 2) para ver cuántos camiones
 * usa cada planta antes de las 10:00; si a una planta le faltan y a la otra le sobran, se pasan los que sobran esa noche.
 */
export function dondeDuermen(hoy: ResultadoDia, camiones: CamionReparto[], plantas: PlantaReparto[], manana: Omit<EntradaDia, "camiones" | "reparto"> | null, reglas: ReglasReparto = REGLAS_REPARTO): Noche {
  const nombre = (id: string | null) => plantas.find((p) => p.id === id)?.nombre || "—"
  const fin: Record<string, string | null> = {}
  for (const c of camiones) {
    const ts = hoy.tramos[c.id] || []
    fin[c.id] = ts.length ? ts[ts.length - 1].plantId : c.amanece
  }
  const duerme = { ...fin }
  if (!manana || !manana.pedidos.length) {
    return { duerme, movidos: [], arranca: {}, textos: ["Mañana todavía no tiene pedidos: cada camión queda donde termina."], sinPedidos: true }
  }
  const rm = armarDia({ ...manana, camiones: camiones.map((c) => ({ ...c, amanece: fin[c.id] })), reparto: null, reglas })
  const corte = aMin(reglas.horaArranque)
  const usa: Record<string, Set<string>> = {}
  for (const p of plantas) usa[p.id] = new Set(rm.viajes.filter((v) => v.plantId === p.id && v.inicioCarga < corte).map((v) => v.camionId))
  const tiene: Record<string, number> = {}
  for (const p of plantas) tiene[p.id] = camiones.filter((c) => duerme[c.id] === p.id).length
  const movidos: string[] = []
  const pat = (id: string) => camiones.find((c) => c.id === id)?.patente || ""
  for (const p of plantas) {
    let falta = usa[p.id].size - tiene[p.id]
    for (const q of plantas) {
      if (q.id === p.id) continue
      while (falta > 0 && tiene[q.id] - usa[q.id].size > 0) {
        const cand = camiones
          .filter((c) => duerme[c.id] === q.id && !movidos.includes(c.id))
          .sort((x, y) => Number(usa[p.id].has(y.id)) - Number(usa[p.id].has(x.id)) || Number(usa[q.id].has(x.id)) - Number(usa[q.id].has(y.id)) || x.patente.localeCompare(y.patente))[0]
        if (!cand) break
        duerme[cand.id] = p.id
        movidos.push(cand.id)
        tiene[q.id]--; tiene[p.id]++; falta--
      }
    }
  }
  const arranca: Record<string, number> = {}
  for (const p of plantas) arranca[p.id] = usa[p.id].size
  const textos = [...camiones].sort((x, y) => x.patente.localeCompare(y.patente)).map((c) => {
    const d = duerme[c.id]
    if (!d) return `${c.patente}: dónde duerme, a confirmar`
    return movidos.includes(c.id)
      ? `${pat(c.id)}: pasa a ${nombre(d)} esta noche (mañana ${nombre(d)} arranca con ${arranca[d]})`
      : `${pat(c.id)}: se queda en ${nombre(d)} (mañana ${nombre(d)} arranca con ${arranca[d]})`
  })
  return { duerme, movidos, arranca, textos, sinPedidos: false }
}

// ---------------------------------------------------------------------------
// Textos
// ---------------------------------------------------------------------------
const metodo = (r: { conBomba: boolean }) => (r.conBomba ? "bomba" : "directo")

function textoCortes(cortes: number[], palabra: "cortes" | "esperas") {
  if (!cortes.length) return ""
  const uno = palabra === "cortes" ? "corte" : "espera"
  const max = Math.max(...cortes), min = Math.min(...cortes)
  return cortes.length === 1 ? `1 ${uno} de ${max} min` : min === max ? `${cortes.length} ${palabra} de ${max} min` : `${cortes.length} ${palabra} de hasta ${max} min`
}

/** "07:00 a 11:05 · Hudson 3 (AA101AA, AA202BB, AA303CC) · Canning 2 (ABC101, ABC202)" */
export function textoFranja(f: Franja, i: number, total: number, nombres: Record<string, string>, patentes: Record<string, string>): string {
  const cuando = total === 1 ? "Todo el día" : i === total - 1 ? `Desde ${hora(f.desde)}` : `${hora(f.desde)} a ${hora(f.hasta!)}`
  const partes = f.plantas.map((g) => {
    const n = g.activos.length + g.libres.length
    let primero = true
    const libres = g.libres.map((l) => {
      if (l.vuelve == null) return patentes[l.id]
      const t = `${patentes[l.id]} ${primero ? "vuelve " : ""}${hora(l.vuelve)}`
      primero = false
      return t
    })
    if (!g.activos.length) return `${nombres[g.plantId]} ${n} ${plural(n, "libre", "libres")} (${libres.join(", ")})`
    return `${nombres[g.plantId]} ${n} (${g.activos.map((id) => patentes[id]).join(", ")}${libres.length ? `; ${plural(libres.length, "libre", "libres")}: ${libres.join(", ")}` : ""})`
  })
  if (f.sinPlanta.length) partes.push(`sin usar: ${f.sinPlanta.map((id) => patentes[id]).join(", ")} (durmió en: a confirmar)`)
  return `${cuando} · ${partes.join(" · ")}`
}

/** "11:05 · AA303CC pasa de Hudson a Canning (llega 11:55)" */
export function textoTraslado(t: TrasladoCamion, nombres: Record<string, string>, patentes: Record<string, string>) {
  return `${hora(t.sale)} · ${patentes[t.camionId]} pasa de ${nombres[t.de]} a ${nombres[t.a]} (llega ${hora(t.llega)})`
}

/** "Traslados: 1 en el día · 0 a la noche · ≈ 42 km · 17 L" (km y litros solo si están cargados) */
export function textoTraslados(dia: number, noche: number, t: Traslado) {
  const tot = dia + noche
  const fmt = (x: number) => Math.round(x).toLocaleString("es-AR")
  return `Traslados: ${dia} en el día · ${noche} a la noche${t.km && tot ? ` · ≈ ${fmt(t.km * tot)} km` : ""}${t.litros && tot ? ` · ${fmt(t.litros * tot)} L` : ""}`
}

/** "A la noche: quedan 3 en Canning y 2 en Hudson" */
/** "A la noche quedan 3 en Canning y 2 en Hudson." / "A la noche quedan los 3 en Canning." */
export function textoNoche(duerme: Record<string, string | null>, plantas: PlantaReparto[]) {
  const cuenta = plantas.map((p) => ({ n: Object.values(duerme).filter((d) => d === p.id).length, nombre: p.nombre })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || a.nombre.localeCompare(b.nombre))
  const sin = Object.values(duerme).filter((d) => !d).length
  if (cuenta.length === 1 && !sin) return cuenta[0].n === 1 ? `A la noche queda en ${cuenta[0].nombre}.` : `A la noche quedan los ${cuenta[0].n} en ${cuenta[0].nombre}.`
  const partes = [...cuenta.map((x) => `${x.n} en ${x.nombre}`), ...(sin ? [`${sin} a confirmar`] : [])]
  if (!partes.length) return "A la noche: —"
  const total = cuenta.reduce((s, x) => s + x.n, 0) + sin
  return `A la noche ${plural(total, "queda", "quedan")} ${lista(partes)}.`
}

/** "A", "A y B", "A, B y C" */
export const lista = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} y ${xs[xs.length - 1]}` : xs[0] || "")

// ---------------------------------------------------------------------------
// Pantalla (rediseño 05/11): estado por pedido, resumen en una frase, escenarios +1 / +2, traslados en una línea y
// diagrama con un bloque por viaje
// ---------------------------------------------------------------------------
/** "29 min", "1 h", "4 h 15 min" */
export function textoDuracion(min: number) {
  const m = Math.max(0, Math.round(min))
  const h = Math.floor(m / 60), r = m % 60
  return h ? `${h} h${r ? ` ${r} min` : ""}` : `${r} min`
}

/** A tiempo = alcanza (REGLAS_REPARTO) con al menos un camión */
export const aTiempo = (r: ResultadoPedido) => r.alcanza && r.viajes.length > 0

export type EstadoPedido = { estado: "verde" | "ambar" | "rojo"; texto: string; aTiempo: boolean; jornada: string | null }

/**
 * Estado de un pedido (5.4; lo usan la pantalla, el mail y el JSON): sin viajes → rojo «sin camiones»; un viaje después
 * del corte de la obra → rojo; 1.er camión más de la tolerancia tarde → rojo; la espera promedio de la obra por camión:
 * menos de 1 min verde «sin esperas», menos de 8 ámbar, si no rojo. Con despachados no se controla el 1.er camión.
 * `aTiempo` = alcanza (verde) con al menos un viaje; además, si termina después del fin de jornada.
 */
export function estadoPedido(r: ResultadoPedido, reglas: ReglasReparto = REGLAS_REPARTO): EstadoPedido {
  const jornada = r.viajes.length && r.medida.fin > r.finJornada ? `termina después de las ${hora(r.finJornada)}` : null
  const at = aTiempo(r)
  const sal = (estado: EstadoPedido["estado"], texto: string): EstadoPedido => ({ estado, texto, aTiempo: at, jornada })
  if (!r.viajes.length) return { estado: "rojo", texto: "sin camiones", aTiempo: false, jornada: null }
  const faltan = r.faltan ?? 0
  if (faltan > 0) return sal("rojo", `sin camiones para ${faltan} ${plural(faltan, "viaje", "viajes")}`)
  if (r.tardeCorte && r.corte != null) return sal("rojo", `el viaje ${r.tardeCorte.n} llega ${hora(r.tardeCorte.h)}, después del corte de la obra (${hora(r.corte)})`)
  const e = r.esperaProm ?? 0
  const tol = r.tolerancia ?? 15
  const tarde = !r.hechos && r.primeraLlegada != null && r.llegadaPedida != null ? r.primeraLlegada - r.llegadaPedida : 0
  if (tarde > tol) return sal("rojo", `1.er camión ${hora(r.primeraLlegada!)} (${textoDuracion(tarde)} tarde)${e >= 1 ? ` · espera ~${Math.round(e)} min por camión` : ""}`)
  if (e < 1) return sal("verde", "sin esperas")
  return sal(e < reglas.esperaAmbar ? "ambar" : "rojo", `la obra espera ~${Math.round(e)} min por camión`)
}

/** "HH:MM" de una hora ISO en hora de Argentina (UTC−3 fijo, sin horario de verano desde 2009): igual en el navegador y en el servidor */
export function horaArgentina(iso: string) {
  const d = new Date(new Date(iso).getTime() - 3 * 3600_000)
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`
}

/** Una fila por pedido: la misma para la tabla de la pantalla, el mail y el resumen para WhatsApp (3.2) */
export type FilaPedido = {
  id: string
  nombre: string
  cliente: string | null
  planta: string
  plantId: string
  /** Llegada del primer camión a la obra y salida de planta (HH:MM) */
  llegada: string
  sale: string
  metodo: "bomba" | "directo"
  m3: number
  /** Viajes del pedido: los hechos (despachados) más los del armado */
  viajes: number
  /** Viajes ya despachados */
  hechos: number
  camiones: { n: number; patentes: string[] }
  /** Primera carga del armado y fin de la descarga del último viaje (HH:MM) */
  comienza: string | null
  termina: string | null
  aTiempo: boolean
  /** Minutos tarde contra el ideal; 0 a tiempo o con solo cortes; null sin camión */
  atrasoMin: number | null
  estado: string
  jornada: string | null
  confirmado: boolean
}

/**
 * Las filas de los pedidos pendientes, en el orden del armado (primera carga). `pedidos` = los del día como los usa el
 * motor (con los ajustes de hora y método y los tiempos del GPS).
 */
export function filasPedidos(
  resultado: ResultadoDia, pedidos: (PedidoParaViajes & { clients?: { name?: string | null } | null; confirmado_at?: string | null })[], plantas: PlantaReparto[], patentes: Record<string, string>,
  /** Lo ya despachado de cada pedido: cuántos viajes y la primera carga real (minutos del día) */
  hechos: Record<string, { n: number; primeraCarga: number | null }> = {},
): FilaPedido[] {
  return resultado.pedidos.flatMap((r) => {
    const p = pedidos.find((x) => x.id === r.id)
    if (!p) return []
    const llegadaMs = new Date(p.scheduled_arrival_time).getTime()
    const e = estadoPedido(r)
    const h = hechos[r.id]
    const cargas = r.viajes.map((v) => v.inicioCarga)
    // Comienza: la primera carga real si ya hubo despachos; si no, la del armado. Termina sigue siendo el plan.
    const comienza = h?.primeraCarga != null ? h.primeraCarga : cargas.length ? Math.min(...cargas) : null
    return [{
      id: r.id, nombre: nombreVisible(r.obra), cliente: p.clients?.name ? nombreVisible(p.clients.name) : null,
      planta: plantas.find((x) => x.id === r.plantId)?.nombre || "", plantId: r.plantId,
      llegada: horaArgentina(p.scheduled_arrival_time), sale: horaArgentina(new Date(llegadaMs - viajeMinDe(p) * MIN).toISOString()),
      metodo: conBombaDe(p) ? "bomba" : "directo", m3: Number(p.quantity_m3),
      viajes: r.viajes.filter((v) => !v.hecho).length + (h?.n || 0), hechos: h?.n || 0,
      camiones: { n: r.camiones.length, patentes: r.camiones.map((id) => patentes[id] || id) },
      comienza: comienza != null ? hora(comienza) : null,
      termina: r.viajes.length ? hora(r.medida.fin) : null,
      aTiempo: e.aTiempo,
      atrasoMin: !r.viajes.length ? null : e.aTiempo ? 0 : Math.max(0, Math.round(r.medida.demora)),
      estado: e.texto, jornada: e.jornada, confirmado: !!p.confirmado_at,
    }]
  })
}

/** "3 pedidos · 140 m³ · 17 viajes · primera carga 07:00 · última vuelta 18:33" */
export function resumenNumeros(resultado: ResultadoDia, filas: FilaPedido[]) {
  // Los pendientes: los armados y los guardados que se muestran tal cual (no los ya despachados)
  const vs = resultado.viajes.filter((v) => !v.hecho)
  const m3 = filas.reduce((s, f) => s + f.m3, 0)
  const partes = [`${filas.length} ${filas.length === 1 ? "pedido" : "pedidos"}`, `${m3.toLocaleString("es-AR")} m³`, `${vs.length} ${vs.length === 1 ? "viaje" : "viajes"}`]
  if (vs.length) partes.push(`primera carga ${hora(Math.min(...vs.map((v) => v.inicioCarga)))}`, `última vuelta ${hora(Math.max(...vs.map((v) => v.vuelta)))}`)
  return partes.join(" · ")
}

export const PREFIJO_ESCENARIO = "escenario-"
export const esFicticio = (id: string) => id.startsWith(PREFIJO_ESCENARIO)
export type Escenario = { extra: number; resultado: ResultadoDia; camiones: CamionReparto[]; ficticios: CamionReparto[] }

/** a < b comparando en orden (primero el primer número, si empatan el segundo…) */
function menorNota(a: number[], b: number[]) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]
  return false
}

/** Combinaciones de plantas (con repetición) para k camiones ficticios */
function combinaciones(ids: string[], k: number, desde = 0): string[][] {
  if (k === 0) return [[]]
  const out: string[][] = []
  for (let i = desde; i < ids.length; i++) for (const resto of combinaciones(ids, k - 1, i)) out.push([ids[i], ...resto])
  return out
}

/**
 * Escenario con `extra` camiones más (solo para ver; no se guarda): camiones ficticios "Camión 4", "Camión 5"… de 8 m³,
 * disponibles desde las 07:00 en la planta donde más convenga (se prueban todas y queda la de menos minutos de atraso,
 * con la bomba pesando el doble, y después menos traslados). Los camiones reales no quedan fijos donde estaban: el
 * escenario se arma sin el reparto guardado (solo cuenta dónde durmió cada uno).
 */
export function escenarioConMas(ent: EntradaDia, extra: number, desde = "07:00"): Escenario | null {
  if (extra <= 0 || !ent.plantas.length) return null
  let mejor: { esc: Escenario; nota: number[] } | null = null
  for (const combo of combinaciones(ent.plantas.map((p) => p.id), extra)) {
    const ficticios: CamionReparto[] = combo.map((pid, i) => ({ id: `${PREFIJO_ESCENARIO}${i + 1}`, patente: `Camión ${ent.camiones.length + i + 1}`, capacidad: 8, amanece: pid, disponibleDesde: aMin(desde) }))
    const camiones = [...ent.camiones, ...ficticios]
    const resultado = armarDia({ ...ent, camiones, reparto: null })
    // Mismo criterio que la sugerencia: menos atraso (bomba ×2) y después menos traslados
    const nota = costoDia(resultado.pedidos, resultado.viajes, camiones)
    if (!mejor || menorNota(nota, mejor.nota)) mejor = { esc: { extra, resultado, camiones, ficticios }, nota }
  }
  return mejor?.esc ?? null
}

/**
 * El nombre de la obra como se ve en la pantalla: sin espacios de más y, si viene todo en mayúsculas ("SANTA RITA"),
 * en tipo título ("Santa Rita"). Lo usan la tabla, el resumen y el diagrama, así dicen lo mismo.
 */
export function nombreVisible(s: string | null | undefined): string {
  const t = String(s ?? "").replace(/\s+/g, " ").trim()
  if (!t || /[a-záéíóúñü]/.test(t) || !/[A-ZÁÉÍÓÚÑÜ]/.test(t)) return t
  const chicas = new Set(["de", "del", "la", "las", "los", "el", "y", "e"])
  return t.toLowerCase().split(" ").map((w, i) => (i > 0 && chicas.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" ")
}

/**
 * La frase del resumen, con el mismo cálculo para la vista base y los escenarios:
 *   base: "Con 3 camiones se hace todo, pero 3 pedidos terminan tarde. Con 1 camión más, Greenville y Pampero salen a
 *         tiempo." (sale de calcular de verdad el +1 y, si no alcanza para todo, el +2; si ni con +2 sale todo, el
 *         consejo de correr la hora);
 *   escenario: habla solo de ese escenario, sin consejos ("Con 5 camiones se hace todo; Santa Rita termina 53 min tarde.").
 */
export function textoResumenDia(n: number, base: ResultadoDia, mas1: ResultadoDia | null, mas2: ResultadoDia | null, modo: "base" | "escenario" = "base"): { tono: "verde" | "amarillo"; texto: string } {
  const tarde = base.pedidos.filter((r) => !aTiempo(r))
  if (!base.pedidos.length) return { tono: "verde", texto: "No hay pedidos pendientes ese día." }
  if (!tarde.length) return { tono: "verde", texto: `Con ${camionesTxt(n)} ${base.pedidos.length === 1 ? "el pedido sale" : "salen todos los pedidos"} a tiempo.` }
  const sinCamion = tarde.filter((r) => !r.viajes.length)
  const conAtraso = tarde.filter((r) => r.viajes.length)
  const nombres = (xs: ResultadoPedido[]) => lista(xs.map((r) => nombreVisible(r.obra)))
  if (modo === "escenario") {
    const cuanto = conAtraso.map((r) => `${nombreVisible(r.obra)} (${estadoPedido(r).texto})`)
    const partes = [
      ...(sinCamion.length ? [`${nombres(sinCamion)} ${plural(sinCamion.length, "queda", "quedan")} sin camión`] : []),
      ...(cuanto.length ? [lista(cuanto)] : []),
    ]
    return { tono: "amarillo", texto: `Con ${camionesTxt(n)} ${sinCamion.length ? "no se hace todo" : "se hace todo"}; ${partes.join("; ")}.` }
  }
  const primera = sinCamion.length
    ? `Con ${camionesTxt(n)} no se hace todo: ${nombres(sinCamion)} ${plural(sinCamion.length, "queda", "quedan")} sin camión${conAtraso.length ? ` y ${conAtraso.length} ${plural(conAtraso.length, "pedido termina", "pedidos terminan")} tarde` : ""}.`
    : `Con ${camionesTxt(n)} se hace todo, pero ${tarde.length === 1 ? "1 pedido termina" : `${tarde.length} pedidos terminan`} tarde.`
  const arreglados = (r: ResultadoDia | null) => (r ? tarde.filter((t) => { const x = r.pedidos.find((y) => y.id === t.id); return !!x && aTiempo(x) }) : [])
  const todos = (r: ResultadoDia | null) => !!r && r.pedidos.every(aTiempo)
  const a1 = arreglados(mas1), a2 = arreglados(mas2)
  const solo2 = a2.filter((x) => !a1.includes(x))
  const siguen = tarde.filter((t) => !a1.includes(t) && !a2.includes(t))
  let segunda: string
  if (todos(mas1)) segunda = `Con 1 camión más, ${nombres(a1)} ${plural(a1.length, "sale", "salen")} a tiempo.`
  else if (todos(mas2)) segunda = a1.length
    ? `Con 1 camión más, ${nombres(a1)} ${plural(a1.length, "sale", "salen")} a tiempo; con 2, también ${nombres(solo2)}.`
    : `Con 2 camiones más, ${nombres(a2)} ${plural(a2.length, "sale", "salen")} a tiempo.`
  else if (!a1.length && !a2.length) segunda = "Ni con 2 camiones más sale todo a tiempo: conviene correr la hora de algún pedido."
  else {
    const partes: string[] = []
    if (a1.length) partes.push(`Con 1 camión más, ${nombres(a1)} ${plural(a1.length, "sale", "salen")} a tiempo`)
    if (solo2.length) partes.push(a1.length ? `con 2, también ${nombres(solo2)}` : `Con 2 camiones más, ${nombres(solo2)} ${plural(solo2.length, "sale", "salen")} a tiempo`)
    partes.push(`${nombres(siguen)} ${plural(siguen.length, "sigue", "siguen")} tarde aun con 2 camiones más: conviene correr la hora de algún pedido`)
    segunda = `${partes.join("; ")}.`
  }
  return { tono: "amarillo", texto: `${primera} ${segunda}` }
}

/** "10:56 · AA303CC pasa a Canning · 12:28 · AA202BB pasa a Canning · Traslados: 2 · 130 km · 52 L" */
export function lineaTraslados(res: ResultadoDia, conteo: { dia: number; noche: number }, t: Traslado, nombres: Record<string, string>, patentes: Record<string, string>) {
  const evs = [...res.traslados].sort((a, b) => a.sale - b.sale).map((x) => `${hora(x.sale)} · ${patentes[x.camionId]} pasa a ${nombres[x.a]}`)
  const arr = res.arranquesMovidos.map((id) => `${patentes[id]} arranca en la otra planta`)
  const tot = conteo.dia + conteo.noche
  const fmt = (x: number) => Math.round(x).toLocaleString("es-AR")
  const cuenta = tot
    ? `Traslados: ${conteo.dia}${conteo.noche ? ` (+${conteo.noche} a la noche)` : ""}${t.km ? ` · ${fmt(t.km * tot)} km` : ""}${t.litros ? ` · ${fmt(t.litros * tot)} L` : ""}`
    : "Sin traslados entre plantas"
  return [...evs, ...arr, cuenta].join(" · ")
}

export type BloqueDiagrama = {
  /** hecho = ya despachado (con su hora real) */
  tipo: "viaje" | "traslado" | "hecho"; desde: number; hasta: number; plantId: string; texto: string; pedidoId?: string
  /** Para el tooltip: "carga 07:00 · sale 07:15 · llega 07:45 · termina 08:15 · vuelve 08:45" */
  detalle: string
}
export type FilaDiagrama = { camionId: string; patente: string; ficticio: boolean; bloques: BloqueDiagrama[] }

/**
 * El diagrama: una fila por camión y un bloque por viaje (de la carga a la vuelta a planta, con el nombre de la obra),
 * más un bloque por traslado ("→ Canning"). Sin el detalle de carga, ida y descarga.
 */
export function bloquesDiagrama(res: ResultadoDia, camiones: CamionReparto[], nombres: Record<string, string>, obraDe: (pedidoId: string) => string): FilaDiagrama[] {
  return camiones.map((c) => {
    const viajes = res.viajes.filter((v) => v.camionId === c.id).map((v): BloqueDiagrama => ({
      tipo: v.hecho ? "hecho" : "viaje", desde: v.inicioCarga, hasta: v.vuelta, plantId: v.plantId, texto: `${v.hecho ? "✓ " : ""}${obraDe(v.pedidoId)}`, pedidoId: v.pedidoId,
      detalle: `${v.hecho ? "hecho · " : ""}carga ${hora(v.inicioCarga)} · sale ${hora(v.salida)} · llega ${hora(v.llegada)} · termina ${hora(v.finDescarga)} · vuelve ${hora(v.vuelta)}`,
    }))
    const tras = res.traslados.filter((t) => t.camionId === c.id).map((t): BloqueDiagrama => ({ tipo: "traslado", desde: t.sale, hasta: t.llega, plantId: t.a, texto: `→ ${nombres[t.a] || "otra planta"}`, detalle: `sale ${hora(t.sale)} · llega ${hora(t.llega)}` }))
    return { camionId: c.id, patente: c.patente, ficticio: esFicticio(c.id), bloques: [...viajes, ...tras].sort((a, b) => a.desde - b.desde) }
  })
}

/**
 * "tiene 2 camiones y hacen falta 3": los camiones que de verdad le tocan al pedido contra los que necesita. Si tiene
 * los que hacen falta (o más) pero igual espera, es porque llegan tarde.
 */
function textoTiene(r: { camiones: string[]; necesarios: number }) {
  const n = r.camiones.length
  return n < r.necesarios
    ? `tiene ${camionesTxt(n)} y hacen falta ${r.necesarios}`
    : `tiene ${camionesTxt(n)} pero no llegan a tiempo (los otros están en otros pedidos o en la otra planta)`
}

/** Avisos del bloque: la bomba va a esperar (D3), sin camiones, fin de jornada y traslado a confirmar. */
function avisosDelDia(res: ResultadoDia, ent: EntradaDia): Aviso[] {
  const out: Aviso[] = []
  for (const r of res.pedidos) {
    if (!r.viajes.length) {
      out.push({ nivel: "rojo", pedidoId: r.id, texto: `${r.obra}: no hay camiones libres a esa hora.` })
    } else if ((r.faltan ?? 0) > 0) {
      out.push({ nivel: "rojo", pedidoId: r.id, texto: `${r.obra}: faltan camiones para ${r.faltan} ${plural(r.faltan!, "viaje", "viajes")} (ninguno está libre en esa planta a esa hora).` })
    } else if (r.conBomba && r.estado !== "verde") {
      out.push({ nivel: "ambar", pedidoId: r.id, texto: `La bomba de ${r.obra} va a esperar: ${textoTiene(r)}.` })
    } else if (r.estado !== "verde" && r.medida.demora > 0) {
      out.push({ nivel: "ambar", pedidoId: r.id, texto: `${r.obra} termina ${hora(r.medida.fin)} en vez de ${hora(r.medida.finIdeal)}.` })
    }
    if (r.viajes.length && r.medida.fin > r.finJornada) {
      out.push({ nivel: "ambar", pedidoId: r.id, texto: `${r.obra} termina ${hora(r.medida.fin)}, después del fin de jornada (${hora(r.finJornada)}).` })
    }
  }
  if (ent.traslado.aConfirmar && ent.plantas.length > 1) out.push({ nivel: "info", texto: "Traslado a confirmar: cargalo en Tiempos y camiones." })
  return out
}

/**
 * Avisos de los viajes guardados del día (las dos plantas): un camión en dos viajes a la vez.
 * "X se superpone con Y: AA202BB tendría que cargar para Y a las 12:15 y vuelve de X 12:37."
 */
export function avisosSuperposicion(viajes: ViajeRow[], obraDe: (pedidoId: string) => string, patente: (id: string) => string): Aviso[] {
  const out: Aviso[] = []
  const vistos = new Set<string>()
  const hh = horaArgentina
  for (const ch of choquesDeCamion(viajes).values()) {
    const antes = ch.otroAntes ? ch.otro : ch.viaje, despues = ch.otroAntes ? ch.viaje : ch.otro
    const k = [antes.pedido_id, antes.n, despues.pedido_id, despues.n].join(":")
    if (vistos.has(k)) continue
    vistos.add(k)
    const x = obraDe(antes.pedido_id), y = obraDe(despues.pedido_id)
    out.push({ nivel: "rojo", camionId: antes.mixer_id || undefined, texto: `${x} se superpone con ${y}: ${patente(antes.mixer_id!)} tendría que cargar para ${y} a las ${hh(despues.hora_carga)} y vuelve de ${x} ${hh(antes.hora_vuelta)}.` })
  }
  return out
}

/**
 * Avisos de un reparto editado a mano (no frenan el guardado): un cambio de planta antes de que el camión vuelva de
 * su viaje ("AA303CC pasa a Canning a las 10:30 pero vuelve de Greenville 11:05"), dos cambios que no dan el tiempo
 * del traslado, y viajes guardados en una planta mientras el reparto lo tiene en la otra.
 * `referencia`: los viajes con que se compara (los guardados o, si el pedido no tiene, los de la sugerencia).
 */
export function avisosEdicion(reparto: Reparto, referencia: ViajeDia[], guardados: Set<string>, camiones: CamionReparto[], plantas: PlantaReparto[], traslado: Traslado, obraDe: (pedidoId: string) => string): Aviso[] {
  const out: Aviso[] = []
  const nombre = (id: string) => plantas.find((p) => p.id === id)?.nombre || "—"
  for (const c of camiones) {
    const r = reparto[c.id]
    if (!r || !r.sale || !r.tramos.length) continue
    const mios = referencia.filter((v) => v.camionId === c.id)
    const avisados = new Set<ViajeDia>()
    r.tramos.forEach((t, i) => {
      if (i === 0 || t.desde == null) return
      const sale = t.desde - traslado.minutos
      const ant = r.tramos[i - 1]
      if (ant.desde != null && sale < ant.desde) out.push({ nivel: "ambar", camionId: c.id, texto: `${c.patente}: el cambio a ${nombre(t.plantId)} de las ${hora(sale)} no da el tiempo del traslado (${traslado.minutos} min) desde que llega a ${nombre(ant.plantId)} (${hora(ant.desde)}).` })
      // (un viaje que va directo desde la obra a la planta nueva y llega a tiempo no pisa el cambio)
      const pisa = mios.filter((v) => v.plantId === ant.plantId && v.inicioCarga < sale && v.vuelta > sale && !(v.otraPlanta === t.plantId && v.vuelta <= t.desde! + 1e-6)).sort((a, b) => b.vuelta - a.vuelta)[0]
      if (pisa) {
        avisados.add(pisa)
        out.push({ nivel: "ambar", camionId: c.id, pedidoId: pisa.pedidoId, texto: `${c.patente} pasa a ${nombre(t.plantId)} a las ${hora(sale)} pero vuelve de ${obraDe(pisa.pedidoId)} ${hora(pisa.vuelta)}.` })
      }
    })
    for (const v of mios) {
      if (avisados.has(v) || !guardados.has(v.pedidoId)) continue
      let pl = r.tramos[0].plantId
      for (const t of r.tramos) if ((t.desde ?? -H) <= v.inicioCarga) pl = t.plantId
      if (pl !== v.plantId) out.push({ nivel: "ambar", camionId: c.id, pedidoId: v.pedidoId, texto: `${c.patente} tiene que cargar para ${obraDe(v.pedidoId)} (${nombre(v.plantId)}) a las ${hora(v.inicioCarga)}, pero el reparto lo tiene en ${nombre(pl)}.` })
    }
  }
  return out
}

/** "Sugerido: Hudson 3 · Canning 2 / Canning 3 · Hudson 2 desde 11:55 · tenés …" (null si son iguales) */
export function textoComparacion(sug: Franja[], ef: Franja[], nombres: Record<string, string>): string | null {
  const corto = (fs: Franja[]) => fs.map((f, i) => `${f.plantas.map((g) => `${nombres[g.plantId]} ${g.activos.length + g.libres.length}`).join(" · ")}${i > 0 ? ` desde ${hora(f.desde)}` : ""}`).join(" / ")
  const a = corto(sug), b = corto(ef)
  return a === b ? null : `Sugerido: ${a} · tenés ${b}`
}

// ---------------------------------------------------------------------------
// Fase 2: "Tenés N camiones asignados para este pedido" (gerenciador)
// ---------------------------------------------------------------------------
export type ContextoReparto = {
  base: number
  plantas: PlantaReparto[]
  traslado: Traslado
  /** Camiones que salen ese día, con dónde durmieron */
  camiones: CamionReparto[]
  /** Reparto que manda (el guardado o en edición; si no hay, el sugerido) */
  reparto: Reparto
  /** Camiones que eligió la sugerencia para cada pedido */
  sugeridos: Record<string, string[]>
  /** Viajes de los otros pedidos del día (los guardados o, si no tienen, los de la sugerencia), en minutos */
  otros: ViajeDia[]
  /** Hoy: ningún viaje nuevo carga antes de esta hora (minutos del día) */
  desde?: number | null
}

/** Ventana del pedido (de la primera a la última carga del ideal) para ver qué camiones están en la planta. */
export function camionesParaPedido(ctx: ContextoReparto, plantId: string, desde: number, hasta: number) {
  const nombre = (id: string) => ctx.plantas.find((p) => p.id === id)?.nombre || "la otra planta"
  return ctx.camiones.map((c) => {
    const r = ctx.reparto[c.id]
    if (r && !r.sale) return { id: c.id, patente: c.patente, ofrecido: false, motivo: "no sale hoy" }
    if (!r || !r.tramos.length) return { id: c.id, patente: c.patente, ofrecido: true, motivo: null as string | null }
    const T = ctx.traslado.minutos
    const ventanas = r.tramos.map((t, i) => ({ plantId: t.plantId, a: t.desde ?? -H, b: r.tramos[i + 1]?.desde != null ? r.tramos[i + 1].desde! - T : H }))
    if (ventanas.some((w) => w.plantId === plantId && w.a <= hasta && w.b >= desde)) return { id: c.id, patente: c.patente, ofrecido: true, motivo: null }
    const actual = ventanas.filter((w) => w.a <= desde).pop() || ventanas[0]
    const llega = ventanas.find((w) => w.plantId === plantId && w.a > desde)
    return { id: c.id, patente: c.patente, ofrecido: false, motivo: llega ? `en ${nombre(actual.plantId)} hasta ${hora(llega.a)}` : `en ${nombre(actual.plantId)}` }
  })
}

/**
 * El cronograma del pedido con los camiones elegidos, con el reparto y los viajes de los otros pedidos (con sus
 * traslados) como ocupados. Devuelve las filas (sin grabar), la medida contra el ideal y si alcanza.
 */
export function cronogramaConCamiones(ctx: ContextoReparto, p: PedidoParaViajes, prm: Parametros, existentes: ViajeRow[], camionIds: string[], reglas: ReglasReparto = REGLAS_REPARTO) {
  const e = entradaPedido(p, existentes, prm)
  if (e.pendiente <= 0.01) return null
  const ped = pedidoParaPlan(p, e.pendiente, e.llegada + (e.base - ctx.base) / MIN, p.construction_sites?.name || "")
  const min = camionesMinimos(p, ped, prm, reglas)
  const finIdeal = min.ideal.viajes.length ? Math.max(...min.ideal.viajes.map((v) => v.finDescarga)) : 0
  const plantas = new Map(ctx.plantas.map((x) => [x.id, x]))
  if (!plantas.has(p.plant_id)) plantas.set(p.plant_id, { id: p.plant_id, nombre: "", prm })
  else plantas.set(p.plant_id, { ...plantas.get(p.plant_id)!, prm })
  const c: Ctx = { plantas, traslado: ctx.traslado, reparto: ctx.reparto, desde: ctx.desde ?? null }
  const otros = ctx.otros.filter((v) => v.pedidoId !== p.id)
  // Los viajes ya despachados de este pedido también ocupan a su camión
  const fijos = viajesDia(existentes.filter((v) => v.estado === "despachado"), ctx.base, () => p.plant_id)
  const todos = [...otros, ...fijos]
  const elegidos = camionIds.map((id) => ctx.camiones.find((x) => x.id === id)).filter((x): x is CamionReparto => !!x)
  const cargas = todos.filter((v) => v.plantId === p.plant_id).map((v) => ({ desde: v.inicioCarga, hasta: v.salida }))
  const prob = (ids: CamionReparto[]) => cronogramaPedido({ p, ped, prm, base: ctx.base, existentes, camiones: ids.map((x) => ({ id: x.id, patente: x.patente, capacidad: x.capacidad })), ocupados: ids.flatMap((x) => ventanasCamion(x, p.plant_id, todos, c)), cargasOcupadas: cargas })
  const { plan, filas } = elegidos.length ? prob(elegidos) : { plan: null, filas: [] as ViajeRow[] }
  const medida = plan ? medir(plan.viajes, finIdeal) : medir([], finIdeal)
  const ok = !!plan && alcanza(medida, ped.conBomba, reglas)
  // Ideal (sin límite) para "en vez de"
  const idealFilas = filasDelPlan(p, ctx.base, min.ideal.viajes, existentes)
  return { filas, medida, alcanza: ok, necesarios: min.necesarios, conBomba: ped.conBomba, idealFilas, finIdeal, finJornada: aMin(prm.finJornada), probar: prob, elegidos }
}

/** "Con 2 camiones termina 12:05 (con 3, 10:40) · 2 cortes de 55 min" */
export function textoCronograma(n: number, medida: Medida, otro: { n: number; fin: number } | null) {
  const cortes = medida.cortes.length ? ` · ${textoCortes(medida.cortes, "cortes")}` : ""
  const alt = otro && Math.round(otro.fin) !== Math.round(medida.fin) ? ` (con ${otro.n}, ${hora(otro.fin)})` : ""
  return `Con ${camionesTxt(n)} termina ${hora(medida.fin)}${alt}${cortes}`
}

/** Avisos del pedido en el gerenciador (los mismos del bloque que le tocan) */
export function avisosCronograma(r: { conBomba: boolean; alcanza: boolean; necesarios: number; medida: Medida; finJornada: number; filas: ViajeRow[]; idealFilas: ViajeRow[] }, obra: string, n: number): string[] {
  const out: string[] = []
  if (!n) return [`Elegí al menos un camión para armar los viajes.`]
  if (!r.alcanza) {
    if (r.conBomba) out.push(`No alcanza: la bomba espera${r.medida.maxCorte ? ` (cortes de hasta ${r.medida.maxCorte} min)` : ""}. Hacen falta ${camionesTxt(r.necesarios)}.`)
    else out.push(`No alcanza: ${r.medida.cortes.length ? `la obra espera (${textoCortes(r.medida.cortes, "cortes")})` : "termina tarde"}. Hacen falta ${camionesTxt(r.necesarios)}.`)
  }
  const menos = textoConMenosCamiones(r.filas, r.idealFilas, n)
  if (menos) out.push(menos)
  if (r.medida.fin > r.finJornada) out.push(`${obra} termina ${hora(r.medida.fin)}, después del fin de jornada (${hora(r.finJornada)}).`)
  return out
}

/** Viajes guardados → minutos del día (para el contexto del gerenciador) */
export function viajesDia(viajes: ViajeRow[], base: number, plantDe: (pedidoId: string) => string | null): ViajeDia[] {
  return viajes.map((v) => viajeDeFila(v, base, plantDe)).filter((v): v is ViajeDia => !!v)
}

/**
 * Antes de guardar: cada cambio de planta con hora, en orden, y que llegue antes de la medianoche (la base lo guarda
 * como HH:MM del día). null = está bien; si no, el mensaje para la pantalla.
 */
export const TEXTO_ESCENARIO = "Cargá el camión alquilado en Camiones, con su patente, para guardar"

export function validarReparto(r: Reparto, patente: (id: string) => string, nombre: (plantId: string) => string, traslado: Traslado): string | null {
  // Los escenarios (+1, +2) son solo para ver: sus camiones no existen
  if (Object.keys(r).some(esFicticio)) return TEXTO_ESCENARIO
  for (const [id, x] of Object.entries(r)) {
    if (!x.sale) continue
    let ant: number | null = null
    for (let i = 0; i < x.tramos.length; i++) {
      const t = x.tramos[i]
      if (i > 0 && x.tramos[i - 1].plantId === t.plantId) return `${patente(id)}: tiene dos tramos seguidos en ${nombre(t.plantId)}.`
      if (t.desde == null) {
        if (i > 0) return `${patente(id)}: falta la hora del cambio a ${nombre(t.plantId)}.`
        continue
      }
      const sale = Math.round(t.desde - traslado.minutos)
      if (t.desde > 23 * 60 + 59) return `${patente(id)}: el cambio a ${nombre(t.plantId)} de las ${hora(sale)} llega después de la medianoche (el traslado tarda ${traslado.minutos} min). Ponelo más temprano o sacalo.`
      if (t.desde < 0) return `${patente(id)}: la hora del cambio a ${nombre(t.plantId)} no es válida.`
      if (ant != null && Math.round(t.desde) <= Math.round(ant)) return `${patente(id)}: los cambios de planta tienen que ir en orden (el de las ${hora(sale)} queda antes que el anterior).`
      ant = t.desde
    }
  }
  return null
}

/**
 * La medida de los viajes tal como se ven (guardados o ajustados a mano), contra el fin ideal: el corte de cada camión
 * es lo que llega después de lo previsto (el fin de la descarga anterior, o la llegada anterior + el espaciado).
 * Los cortes se miden solo entre los viajes pendientes (lo despachado ya pasó y sus horas son las reales); el fin es el
 * del último viaje, despachado o no.
 */
export function medirFilas(filas: ViajeRow[], finIdeal: number, base: number, espaciadoMin?: number | null): Medida {
  const m = (iso: string) => (new Date(iso).getTime() - base) / MIN
  const vs = filas.filter((v) => v.estado === "planificado").sort((a, b) => m(a.hora_llegada) - m(b.hora_llegada))
  const out = vs.map((v, i) => {
    if (i === 0) return { finDescarga: m(v.hora_fin_descarga), esperaObra: 0 }
    const prev = vs[i - 1]
    const previsto = espaciadoMin && espaciadoMin > 0 ? m(prev.hora_llegada) + espaciadoMin : m(prev.hora_fin_descarga)
    return { finDescarga: m(v.hora_fin_descarga), esperaObra: Math.max(0, m(v.hora_llegada) - previsto) }
  })
  const despachados = filas.filter((v) => v.estado === "despachado").map((v) => ({ finDescarga: m(v.hora_fin_descarga), esperaObra: 0 }))
  return medir([...despachados, ...out], finIdeal)
}

// ---------------------------------------------------------------------------
// Pantalla del día por camión (spec 2026-12-16): resumen por camión, volver a la sugerencia y opciones de hora
// ---------------------------------------------------------------------------
/** ¿El mismo reparto para un camión? (sale, tramos y dónde duerme) */
export function mismoCamion(a: RepartoCamion | null | undefined, b: RepartoCamion | null | undefined) {
  if (!a || !b) return !a && !b
  const norm = (r: RepartoCamion) => JSON.stringify([r.sale, r.sale ? r.tramos.map((t) => [t.plantId, t.desde == null ? null : Math.round(t.desde)]) : [], r.duerme])
  return norm(a) === norm(b)
}

/** Origen de cada camión (D13): a mano si su reparto no es el sugerido */
export function origenesPorCamion(vigente: Reparto, sugerido: Reparto | null | undefined): Record<string, "sugerido" | "a_mano"> {
  return Object.fromEntries(Object.keys(vigente).map((id) => [id, sugerido && mismoCamion(vigente[id], sugerido[id]) ? "sugerido" : "a_mano"]))
}

/** «Volver a la sugerencia» de un camión: copia sus tramos y la noche desde lo sugerido (puro) */
export function volverASugerencia(reparto: Reparto, sugerido: Reparto, id: string): Reparto {
  const out: Reparto = JSON.parse(JSON.stringify(reparto))
  if (sugerido[id]) out[id] = JSON.parse(JSON.stringify(sugerido[id]))
  else delete out[id]
  return out
}

/** «Trabaja acá todo el día» (botones de una planta) */
export function moverTodoElDia(reparto: Reparto, id: string, plantId: string): Reparto {
  const out: Reparto = JSON.parse(JSON.stringify(reparto))
  out[id] = { sale: true, tramos: [{ plantId, desde: null }], duerme: plantId }
  return out
}

/**
 * Cuánto cambia el día por lo elegido para un camión (vista Día, «Cambiar»): el día con el reparto vigente contra el
 * mismo reparto con ese camión como en la sugerencia. Todo «Extra» es elegido − lo mejor (positivo = peor con lo
 * elegido). Pedidos tarde = sin camiones, viajes que faltan, viaje después del corte o 1.er camión más tarde que la
 * tolerancia; minutos tarde = la tardanza completa de los que pasan la tolerancia (como estadoPedido). Traslados y
 * atraso ponderado = costoDelDia. Puro; no toca el armado. `actual` = el día ya armado con `vigente` y `sugerencia` = la
 * sugerencia ya armada con `ent` (para no rearmarlos: volver a sugerir corre toda la búsqueda).
 */
export type ImpactoCamion = { igual: boolean; pedidosTardeExtra: number; tardeExtra: number; trasladosExtra: number; esperaExtra: number; atrasoExtra: number }
export function impactoCamion(ent: EntradaDia, vigente: Reparto, sugerido: Reparto, camionId: string, actual?: ResultadoDia, sugerencia?: ResultadoDia): ImpactoCamion {
  const cero: ImpactoCamion = { igual: true, pedidosTardeExtra: 0, tardeExtra: 0, trasladosExtra: 0, esperaExtra: 0, atrasoExtra: 0 }
  if (mismoCamion(vigente[camionId], sugerido[camionId])) return cero
  // Como la pantalla: si el reparto es la sugerencia tal cual, el día es la sugerencia misma
  const armado = (r: Reparto) => (mismoReparto(r, sugerido) ? (sugerencia ?? armarDia({ ...ent, reparto: null })) : armarDia({ ...ent, reparto: r }))
  const elegido = actual ?? armado(vigente)
  const mejor = armado(volverASugerencia(vigente, sugerido, camionId))
  const tarde = (r: ResultadoPedido) => {
    const d = !r.hechos && r.primeraLlegada != null && r.llegadaPedida != null ? r.primeraLlegada - r.llegadaPedida : 0
    return d > (r.tolerancia ?? 15) ? d : 0
  }
  const mal = (r: ResultadoPedido) => !r.viajes.length || (r.faltan ?? 0) > 0 || !!r.tardeCorte || tarde(r) > 0
  const medir = (res: ResultadoDia) => {
    const [atraso, traslados] = costoDelDia(res, ent.camiones)
    return {
      pedidosTarde: res.pedidos.filter(mal).length, tarde: Math.round(res.pedidos.reduce((s, r) => s + tarde(r), 0)),
      espera: Math.round(res.pedidos.reduce((s, r) => s + (r.esperaTotal ?? 0), 0)), atraso, traslados,
    }
  }
  const a = medir(elegido), b = medir(mejor)
  const out = {
    pedidosTardeExtra: a.pedidosTarde - b.pedidosTarde, tardeExtra: a.tarde - b.tarde, trasladosExtra: a.traslados - b.traslados,
    esperaExtra: a.espera - b.espera, atrasoExtra: a.atraso - b.atraso,
  }
  return { igual: Object.values(out).every((x) => x === 0), ...out }
}

/** Lo elegido no empeora nada respecto de lo mejor (y no es igual): también sirve */
export function impactoSirve(i: ImpactoCamion): boolean {
  const xs = [i.pedidosTardeExtra, i.tardeExtra, i.trasladosExtra, i.esperaExtra, i.atrasoExtra]
  return !i.igual && xs.every((x) => x <= 0) && xs.some((x) => x < 0)
}
/** «Con lo que elegiste: 2 pedidos tarde más (+35 min) y 1 traslado más que con lo mejor» / «… el día queda igual» */
export function textoImpacto(i: ImpactoCamion): string {
  if (i.igual) return "Con lo que elegiste el día queda igual"
  const mm = (n: number, uno: string, varios: string) => `${Math.abs(n)} ${plural(Math.abs(n), uno, varios)} ${n > 0 ? "más" : "menos"}`
  const partes: string[] = []
  if (i.pedidosTardeExtra) partes.push(`${mm(i.pedidosTardeExtra, "pedido tarde", "pedidos tarde")}${i.tardeExtra ? ` (${i.tardeExtra > 0 ? "+" : "−"}${textoDuracion(Math.abs(i.tardeExtra))})` : ""}`)
  else if (i.tardeExtra) partes.push(`${textoDuracion(Math.abs(i.tardeExtra))} de atraso ${i.tardeExtra > 0 ? "más" : "menos"}`)
  if (i.trasladosExtra) partes.push(mm(i.trasladosExtra, "traslado", "traslados"))
  if (i.esperaExtra) partes.push(`${textoDuracion(Math.abs(i.esperaExtra))} ${i.esperaExtra > 0 ? "más" : "menos"} de espera en obra`)
  if (!partes.length) return "Con lo que elegiste el día cambia muy poco"
  // Nada empeora y algo mejora (p. ej. un traslado menos): lo elegido también sirve
  if (impactoSirve(i)) return `Lo que elegiste también sirve: ${lista(partes)}, sin ningún pedido peor`
  return `Con lo que elegiste: ${lista(partes)} que con lo mejor`
}

/** La hora de salida de cada cambio de planta (la del traslado del armado si coincide; si no, llegada − traslado) */
function salidasDe(camionId: string, r: RepartoCamion, traslado: Traslado, traslados: TrasladoCamion[]) {
  return r.tramos.map((t, i) => {
    if (i === 0 || t.desde == null) return null
    const tr = traslados.find((x) => x.camionId === camionId && x.a === t.plantId && Math.abs(x.llega - t.desde!) < 0.5)
    return tr ? tr.sale : t.desde - traslado.minutos
  })
}

/**
 * Resumen de un camión (5.7): «Camión 1: arranca Canning → 10:30 pasa a Hudson → termina en Hudson»; «… → 14:10 vuelve a
 * Canning → termina en Canning»; «… → a la noche pasa a Canning»; «no sale»; «en taller»; «arranca: a confirmar».
 * La hora es la de salida del traslado. «(a mano)» si se tocó.
 */
export function textoCamionDia(a: {
  camionId: string; patente: string; r: RepartoCamion | null | undefined; nombres: Record<string, string>; traslado: Traslado
  traslados?: TrasladoCamion[]; enTaller?: boolean; aMano?: boolean
}): string {
  const nombre = (id: string | null | undefined) => (id ? a.nombres[id] || "la otra planta" : "—")
  const marca = a.aMano ? " (a mano)" : ""
  if (a.enTaller) return `${a.patente}: en taller`
  if (!a.r || a.r.sale === false) return a.r ? `${a.patente}: no sale${marca}` : `${a.patente}: arranca: a confirmar`
  const ts = a.r.tramos
  if (!ts.length) return `${a.patente}: arranca: a confirmar${a.r.duerme ? ` → termina en ${nombre(a.r.duerme)}` : ""}${marca}`
  const salidas = salidasDe(a.camionId, a.r, a.traslado, a.traslados || [])
  const partes = [`arranca ${nombre(ts[0].plantId)}`]
  const vistos = new Set([ts[0].plantId])
  ts.slice(1).forEach((t, i) => {
    const sale = salidas[i + 1]
    partes.push(`${sale != null ? `${hora(Math.max(0, sale))} ` : ""}${vistos.has(t.plantId) ? "vuelve a" : "pasa a"} ${nombre(t.plantId)}`)
    vistos.add(t.plantId)
  })
  const ult = ts[ts.length - 1].plantId
  partes.push(`termina en ${nombre(ult)}`)
  if (a.r.duerme && a.r.duerme !== ult) partes.push(`a la noche pasa a ${nombre(a.r.duerme)}`)
  return `${a.patente}: ${partes.join(" → ")}${marca}`
}

/** Lo abreviado de un camión para los botones de una planta: «10:30 → Hudson», «todo el día», «en Hudson» */
export function textoCamionCorto(camionId: string, r: RepartoCamion | null | undefined, plantId: string, nombres: Record<string, string>, traslado: Traslado, traslados: TrasladoCamion[] = []): string {
  if (!r || r.sale === false) return "no sale"
  const ts = r.tramos
  if (!ts.length) return "a confirmar"
  if (!ts.some((t) => t.plantId === plantId)) return `en ${nombres[ts[0].plantId] || "la otra planta"}`
  if (ts.length === 1) return ts[0].plantId === plantId ? "todo el día" : `en ${nombres[ts[0].plantId] || "la otra planta"}`
  const salidas = salidasDe(camionId, r, traslado, traslados)
  return ts.map((t, i) => (i === 0 ? (t.plantId === plantId ? "" : `desde ${nombres[t.plantId] || "otra"}`) : `${salidas[i] != null ? hora(Math.max(0, salidas[i]!)) : ""} → ${nombres[t.plantId] || "otra"}`)).filter(Boolean).join(" · ")
}

export type ComoQueda = { id: string; obra: string; fin: number | null; estado: EstadoPedido["estado"]; texto: string }
export type FilaOpcion = { id: string; obra: string; hora: number; texto: string; pedidos: ComoQueda[]; actual: boolean }
export type Opciones = {
  /** El pedido que conviene mover (null = ninguno) */
  otro: string | null
  filas: FilaOpcion[]
  /** «X no entra antes de su corte ni sola…» */
  niSolo: string[]
  /** Solo están mal pedidos con prioridad: se propone mover otro */
  porPrio: boolean
  bien: boolean
  sinCamiones: boolean
  /** Pedidos con prioridad (para el texto) */
  conPrioridad: string[]
}

/**
 * Opciones de hora (5.5, port del bloque «propuesta» del boceto): el pedido más perjudicado (sin prioridad) y la mejor
 * hora para moverlo, en cuartos de hora hasta su corte. `vista` = planta de la vista (null = Ambas): se ofrecen los de
 * esa planta, pero se evalúa el día entero. `ent` = la entrada del día; se arma con la configuración de `res` (o el
 * reparto de `ent`), sin volver a buscar la sugerencia.
 */
/** Límites de la búsqueda del cartel de opciones (rendimiento) */
export const REGLAS_OPCIONES = { horizonteMin: 6 * 60, candidatos: 3 }

export function opcionesHora(ent: EntradaDia, res: ResultadoDia, vista: string | null): Opciones {
  const reglas = ent.reglas || REGLAS_REPARTO
  const base: EntradaDia = ent.reparto ? ent : { ...ent, config: res.config ?? { cruzar: false, arranques: Object.fromEntries(ent.camiones.map((c) => [c.id, c.amanece])) } }
  // Solo se pasa la hora del pedido que se mueve (llegadaPedida ya trae el corrimiento de lo despachado)
  const armar = (llegadas: Record<string, number>) => armarDia({ ...base, llegadas })
  const ids = res.pedidos.map((r) => r.id)
  const de = (r: ResultadoDia, id: string) => r.pedidos.find((x) => x.id === id)
  const conPrioridad = res.pedidos.filter((r) => ent.prioridades?.[r.id]).map((r) => r.obra)
  const vacio = { otro: null, filas: [], niSolo: [], porPrio: false, conPrioridad }
  if (!ent.camiones.length) return { ...vacio, bien: false, sinCamiones: true }
  // Los que tienen despachados o viajes fijos no se mueven
  const movible = (r: ResultadoPedido) => !r.hechos && r.viajes.every((v) => !v.fijo) && r.llegadaPedida != null
  type St = { esp: number; tarde: number; corte: boolean; sin: boolean; n: number; primer: number | null; bomba: boolean; tol: number }
  const st = (r: ResultadoPedido | undefined): St => r
    ? { esp: r.esperaProm ?? 0, tarde: !r.hechos && r.primeraLlegada != null && r.llegadaPedida != null ? Math.max(0, r.primeraLlegada - r.llegadaPedida) : 0, corte: !!r.tardeCorte, sin: !r.viajes.length || (r.faltan ?? 0) > 0, n: r.viajes.length, primer: r.primeraLlegada ?? null, bomba: r.conBomba, tol: r.tolerancia ?? 15 }
    : { esp: 0, tarde: 0, corte: false, sin: true, n: 0, primer: null, bomba: false, tol: 15 }
  // Cómo queda cada pedido solo, con los mismos camiones
  const solo: Record<string, St> = {}
  for (const id of ids) {
    const pr = ent.pedidos.filter((x) => x.p.id === id)
    const fijos = (ent.fijos || []).filter((v) => v.pedido_id === id)
    solo[id] = st(de(armarDia({ ...base, pedidos: pr, fijos }), id))
  }
  const mal = (s: St, id: string) => (s.sin && !solo[id].sin) || s.esp > solo[id].esp + 1 || s.tarde > Math.max(s.tol, solo[id].tarde + 5) || (s.corte && !solo[id].corte)
  const bien = (r: ResultadoDia) => r.pedidos.every((x) => !mal(st(x), x.id))
  const peso = (s: St, id: string) => ((s.sin ? 24 * 60 : 0) + (s.corte ? 1000 : 0) + Math.max(0, s.tarde - s.tol) + Math.max(0, s.esp - solo[id].esp) * Math.max(1, s.n)) * (s.bomba ? reglas.pesoBomba : 1)
  const total = (r: ResultadoDia) => r.pedidos.reduce((a, x) => a + peso(st(x), x.id), 0)
  const enVista = res.pedidos.filter((r) => (!vista || r.plantId === vista) && movible(r) && !ent.prioridades?.[r.id])
  const comoQueda = (r: ResultadoDia): ComoQueda[] => r.pedidos.filter((x) => !vista || x.plantId === vista).map((x) => {
    const e = estadoPedido(x, reglas)
    return { id: x.id, obra: x.obra, fin: x.viajes.length ? x.medida.fin : null, estado: e.estado, texto: e.texto }
  })
  const niSolo = res.pedidos.filter((r) => !vista || r.plantId === vista).flatMap((r) => {
    const s = solo[r.id]
    if (s.corte && r.corte != null) return [`${r.obra} no entra antes de su corte (${hora(r.corte)}) ni sola con estos camiones.`]
    if (s.tarde > s.tol && s.primer != null && r.llegadaPedida != null) return [`${r.obra} no llega a las ${hora(r.llegadaPedida)} ni sola: cargando desde las ${reglas.primeraCarga}, el primer camión llega ${hora(s.primer)} como pronto.`]
    return []
  })
  const okAhora = bien(res)
  if (okAhora) return { ...vacio, niSolo, bien: true, sinCamiones: false }
  let cands = enVista.filter((r) => mal(st(r), r.id)).sort((a, b) => peso(st(b), b.id) - peso(st(a), a.id))
  const porPrio = !cands.length && res.pedidos.length > 1
  if (porPrio) cands = [...enVista].sort((a, b) => (b.llegadaPedida ?? 0) - (a.llegadaPedida ?? 0))
  if (!cands.length) return { ...vacio, niSolo, porPrio, bien: false, sinCamiones: false }
  // Para que el cartel no trabe la pantalla: se buscan horas hasta el corte, como mucho 6 h después de la pedida, y se
  // prueban como mucho los 3 pedidos más perjudicados
  const tope = (r: ResultadoPedido) => Math.min(r.corte ?? 24 * 60 - 15, 24 * 60 - 15, (r.llegadaPedida ?? 0) + REGLAS_OPCIONES.horizonteMin)
  let otro = cands[0], mejor: number | null = null, perfecta = false
  for (const r of cands.slice(0, REGLAS_OPCIONES.candidatos)) {
    const L = r.llegadaPedida!
    for (let h = Math.floor(L / 15) * 15 + 15; h <= tope(r); h += 15) {
      if (bien(armar({ [r.id]: h }))) { otro = r; mejor = h; perfecta = true; break }
    }
    if (perfecta) break
  }
  const pedida = otro.llegadaPedida!
  if (!perfecta) {
    let pm = total(res)
    const ini = aMin(reglas.primeraCarga) + 30
    for (let h = Math.max(ini, Math.round((pedida - 180) / 15) * 15); h <= tope(otro); h += 15) {
      if (h === pedida) continue
      const pt = total(armar({ [otro.id]: h }))
      if (pt < pm - 1) { pm = pt; mejor = h }
    }
  }
  const filas: FilaOpcion[] = [{ id: otro.id, obra: otro.obra, hora: pedida, texto: "la hora pedida (así está)", pedidos: comoQueda(res), actual: true }]
  if (mejor != null) filas.push({ id: otro.id, obra: otro.obra, hora: mejor, texto: perfecta ? "mejor hora: ningún pedido se perjudica" : "la que menos perjudica (ninguna deja a todos bien)", pedidos: comoQueda(armar({ [otro.id]: mejor })), actual: false })
  return { otro: otro.id, filas, niSolo, porPrio, bien: false, sinCamiones: false, conPrioridad }
}

// ---------------------------------------------------------------------------
// Base de datos (si la migración no está aplicada: disponible = false y todo sigue como antes)
// ---------------------------------------------------------------------------
export type FilaReparto = { mixer_id: string; sale: boolean; tramos: { plant_id: string; desde: string | null }[]; duerme_plant_id: string | null; origen: "sugerido" | "a_mano"; actualizado_por?: string | null; updated_at?: string | null }

const aHHMM = (m: number) => aHora(Math.max(0, Math.min(23 * 60 + 59, Math.round(m))))

export type OrigenReparto = "sugerido" | "a_mano"
/** Filas para guardar_reparto_dia; `origen` uno para todos o por camión (D13) */
export function repartoAFilas(r: Reparto, origen: OrigenReparto | Record<string, OrigenReparto>): FilaReparto[] {
  return Object.entries(r).map(([mixer_id, x]) => ({
    mixer_id, sale: x.sale, origen: typeof origen === "string" ? origen : origen[mixer_id] || "a_mano", duerme_plant_id: x.duerme,
    tramos: x.sale ? x.tramos.map((t, i) => ({ plant_id: t.plantId, desde: i === 0 && t.desde == null ? null : aHHMM(t.desde ?? 0) })) : [],
  }))
}

export function repartoDeFilas(filas: FilaReparto[]): Reparto {
  const out: Reparto = {}
  for (const f of filas) {
    const ts = Array.isArray(f.tramos) ? f.tramos : []
    out[f.mixer_id] = {
      sale: f.sale !== false,
      tramos: ts.filter((t) => t && t.plant_id).map((t) => ({ plantId: t.plant_id, desde: typeof t.desde === "string" && /^\d{2}:\d{2}/.test(t.desde) ? aMin(t.desde) : null })),
      duerme: f.duerme_plant_id || null,
    }
  }
  return out
}

/** Iguales (para saber si lo guardado es la sugerencia tal cual) */
export function mismoReparto(a: Reparto | null | undefined, b: Reparto | null | undefined) {
  if (!a || !b) return false
  const norm = (r: Reparto) => JSON.stringify(Object.keys(r).sort().map((k) => [k, r[k].sale, r[k].sale ? r[k].tramos.map((t) => [t.plantId, t.desde == null ? null : Math.round(t.desde)]) : [], r[k].duerme]))
  return norm(a) === norm(b)
}

export type RepartoGuardado = {
  disponible: boolean; reparto: Reparto | null; origen: "sugerido" | "a_mano" | null; actualizadoPor: string | null; actualizado: string | null
  /** Origen de cada camión (D13) */
  origenes?: Record<string, OrigenReparto>
}

/** Reparto guardado de una fecha (yyyy-mm-dd). Sin la tabla (migración sin aplicar): disponible = false. */
export async function cargarReparto(sb: any, fecha: string): Promise<RepartoGuardado> {
  const nada: RepartoGuardado = { disponible: false, reparto: null, origen: null, actualizadoPor: null, actualizado: null }
  try {
    const { data, error } = await sb.from("reparto_camiones").select("*").eq("fecha", fecha)
    if (error) return nada
    const filas = (data || []) as FilaReparto[]
    if (!filas.length) return { ...nada, disponible: true }
    const ult = [...filas].sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")))[0]
    return {
      disponible: true, reparto: repartoDeFilas(filas), origen: filas.every((f) => f.origen === "sugerido") ? "sugerido" : "a_mano", actualizadoPor: ult.actualizado_por || null, actualizado: ult.updated_at || null,
      origenes: Object.fromEntries(filas.map((f) => [f.mixer_id, f.origen === "sugerido" ? "sugerido" : "a_mano"])),
    }
  } catch {
    return nada
  }
}

/** Guarda el reparto del día entero (guardar_reparto_dia: todo o nada, queda en Actividad). */
export async function guardarReparto(sb: any, fecha: string, r: Reparto, usuario: string, origen: OrigenReparto | Record<string, OrigenReparto>): Promise<{ error: string | null }> {
  if (Object.keys(r).some(esFicticio)) return { error: TEXTO_ESCENARIO }
  const filas = repartoAFilas(r, origen)
  if (!filas.length) return { error: "El reparto está vacío: no hay camiones para guardar" }
  const { error } = await sb.rpc("guardar_reparto_dia", { p_fecha: fecha, p_filas: filas, p_usuario: usuario, p_borrar: false })
  return { error: error ? error.message || "No se pudo guardar el reparto" : null }
}

export type FilaTraslado = { plant_a: string; plant_b: string; minutos: number; km: number | null; litros: number | null; actualizado_por?: string | null; updated_at?: string | null }

/** El par ordenado como lo guarda la base (plant_a < plant_b) */
const par = (a: string, b: string) => (a < b ? [a, b] : [b, a])

/** Traslado cargado entre dos plantas. Sin la tabla: disponible = false. */
export async function cargarTraslado(sb: any, a: string, b: string): Promise<{ disponible: boolean; fila: FilaTraslado | null }> {
  if (!a || !b || a === b) return { disponible: false, fila: null }
  try {
    const [x, y] = par(a, b)
    const { data, error } = await sb.from("traslados_plantas").select("*").eq("plant_a", x).eq("plant_b", y).maybeSingle()
    if (error) return { disponible: false, fila: null }
    return { disponible: true, fila: data ? { ...data, minutos: Number(data.minutos), km: data.km == null ? null : Number(data.km), litros: data.litros == null ? null : Number(data.litros) } : null }
  } catch {
    return { disponible: false, fila: null }
  }
}

export async function guardarTraslado(sb: any, a: string, b: string, v: { minutos: number; km: number | null; litros: number | null }, usuario: string): Promise<{ error: string | null }> {
  const [x, y] = par(a, b)
  const { error } = await sb.from("traslados_plantas").upsert(
    { plant_a: x, plant_b: y, minutos: Math.round(v.minutos), km: v.km, litros: v.litros, actualizado_por: usuario, updated_at: new Date().toISOString() },
    { onConflict: "plant_a,plant_b" },
  )
  return { error: error ? error.message || "No se pudo guardar el traslado" : null }
}
