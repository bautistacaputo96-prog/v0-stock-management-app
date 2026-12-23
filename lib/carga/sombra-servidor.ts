/**
 * Modo sombra de la etapa B · SOLO servidor (docs/specs/2026-12-23-carga-sombra.md, 4.1, 4.4 y 5).
 *
 * - `fotoSombra`: al arrancar una carga del puesto real, lo que B hubiera escrito por cada orden posible. SOLO LEE: no
 *   usa `proximaVigente` (cancela las vencidas) sino una versión de lectura. Nunca escribe en Indumix.
 * - `sacarFoto`: la foto con corte de 2 s, o solo la marca «tardía» si el arranque fue hace más de 60 s. Nunca tira
 *   error. El puente la saca ANTES de grabar su evento (así, si la función muere, el reintento no queda «duplicado»).
 * - `guardarSombra`: graba la foto (compacta) como evento `sombra` en `cargas_eventos` (sin cambio de esquema).
 * - `cargarSombra`: las filas con su veredicto (al vuelo), el resumen por día y el criterio, para la ruta.
 *
 * Recibe el cliente de Supabase por parámetro (las rutas le pasan el de la clave de servicio): se prueba sin la base.
 */
import { proximaVencida } from "@/lib/carga/asignar"
import { cargarFormulas, tolerancias as toleranciasPuesto } from "@/lib/carga/datos"
import { programadosDeHoy, registrarEventoSb, USUARIO_FALSO, USUARIO_PUENTE, type PuestoMin } from "@/lib/carga/emparejar-servidor"
import { diaAR, textoPlanta, type EventoPuente } from "@/lib/carga/indumix"
import {
  COLA_ANTES_MS, MAX_COLA, PROGRAMADO_HASTA_MS, TARDIA_S, VERSION_SOMBRA, CAMPOS, CAUSAS, conIntervencion,
  compactarFoto, criterioPrueba, esSegundaTanda, expandirFoto, fotoVigente, ordenDesdeDespacho, ordenDesdeProgramado, primerValor, recortarFoto, resumenDia, textosEfectivos, veredictoSombra, ventanaS, EDITADA_MS,
  type ContextoOrden, type Explicacion, type FilaSombra, type FotoGuardada, type FotoSombra, type OrdenSombra, type ResumenDia, type ValorTipeado, type Verdad, type ViajeGps,
} from "@/lib/carga/sombra"
import { efectoEnSombra, intervencionesDeCarga, TIPOS_INTERVENCION } from "@/lib/carga/manual"
import { aguaExtraSinDoble } from "@/lib/carga/auditoria"
import type { MaterialSistema, RecetaPlanta, SalidaMapa, UnidadPlanta, Salida } from "@/lib/carga/tipos"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fila = any

const MIN = 60_000
const HORA = 60 * MIN
const NO_VIVAS = ["cancelada", "anulada"]
const num = (x: unknown) => (x == null || x === "" || !Number.isFinite(Number(x)) ? null : Number(x))
/** Corte de la foto: si tarda más, la carga se procesa igual sin foto (el puente espera la respuesta) */
export const CORTE_FOTO_MS = 2000

/** Una lectura que falla corta la foto (la carga se procesa igual: el que llama la atrapa). */
async function leer<T = Fila[]>(p: PromiseLike<{ data: T | null; error: unknown }>): Promise<T> {
  const { data, error } = await p
  if (error) throw error
  return (data ?? ([] as unknown as T)) as T
}

/** Todas las filas, de a 1000 (el tope de PostgREST). `armar` devuelve la consulta sin `range`. */
async function leerTodo(armar: () => Fila, paso = 1000): Promise<Fila[]> {
  const out: Fila[] = []
  for (let i = 0; i < 50; i++) {
    const filas = await leer<Fila[]>(armar().range(i * paso, i * paso + paso - 1))
    out.push(...filas)
    if (filas.length < paso) break
  }
  return out
}

const enTandas = <T>(xs: T[], n = 100): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))

// ───────────────────────────── La foto (4.1) ─────────────────────────────

/** La «Próxima carga» vigente, SOLO lectura (la misma regla que `proximaVigente`, sin cancelar las vencidas). */
async function proximaDeLectura(sb: SB, puestoId: string, ahora: number): Promise<Fila | null> {
  const data = await leer(sb.from("cargas").select("id, dispatch_id, pedido_id, viaje_id, created_at, created_by").eq("puesto_id", puestoId).eq("origen", "indumix").eq("estado", "pendiente").order("created_at", { ascending: false }))
  return (data as Fila[]).find((c) => !proximaVencida(c.created_at, ahora)) || null
}

/**
 * Las recetas actuales sin las versiones del puente falso (I5): si la última versión de un número es del falso, va la
 * anterior que no lo es (o ninguna). Las del falso son las `ids_nuevas` de sus eventos `recetas_leidas`. Sin falso, no
 * hace ninguna consulta más.
 */
async function sinVersionesDelFalso(sb: SB, puestoId: string, actuales: Fila[], lecturasFalso: Fila[]): Promise<Fila[]> {
  const delFalso = new Set(lecturasFalso.flatMap((e) => (Array.isArray(e.detalle?.ids_nuevas) ? (e.detalle.ids_nuevas as string[]) : [])))
  if (!delFalso.size || !actuales.some((r) => delFalso.has(r.id))) return actuales
  const numeros = actuales.filter((r) => delFalso.has(r.id)).map((r) => Number(r.numero))
  const todas = await leer(sb.from("recetas_planta").select("id, numero, nombre, valores, primera_lectura_at, ultima_lectura_at").eq("puesto_id", puestoId).in("numero", numeros)
    .order("ultima_lectura_at", { ascending: false }).limit(500)) as Fila[]
  const previa = new Map<number, Fila>()
  for (const r of todas) if (!delFalso.has(r.id) && !previa.has(Number(r.numero))) previa.set(Number(r.numero), r)
  return actuales.flatMap((r) => (delFalso.has(r.id) ? (previa.has(Number(r.numero)) ? [previa.get(Number(r.numero))!] : []) : [r]))
}

/**
 * La foto de una carga que arranca (`carga_nueva` del puesto real). `at` = hora del arranque ya corregida. Solo lee.
 * Tira error si alguna lectura falla (el que llama la atrapa y sigue sin foto).
 */
export async function fotoSombra(sb: SB, puesto: PuestoMin, ev: EventoPuente, at: string, ahora: number): Promise<FotoSombra> {
  const inicio = Date.parse(at)
  const desdeCola = new Date(inicio - COLA_ANTES_MS).toISOString()
  const d = ev.datos || {}
  const [prox, despachos, programados, mapa, editadas, anteriores, salidasF, materiales, recetasV, lecturasFalso] = await Promise.all([
    proximaDeLectura(sb, puesto.id, ahora),
    leer(sb.from("dispatches").select("id, remito, remito_tipo, created_at, quantity_m3, mixer_id, formula_id, scheduled_dispatch_id, mixers(license_plate, capacity_m3), clients(name)")
      .eq("plant_id", puesto.plant_id).eq("is_test_dispatch", false).gte("created_at", desdeCola).lte("created_at", at).order("created_at").limit(200)),
    programadosDeHoy(sb, puesto, ahora, null, { conProxima: true }),
    leer(sb.from("puesto_recetas").select("numero, formula_id, tipo").eq("puesto_id", puesto.id)),
    leer(sb.from("cargas_eventos").select("at, detalle").eq("puesto_id", puesto.id).eq("tipo", "receta_editada").gte("at", new Date(inicio - EDITADA_MS).toISOString()).lte("at", at).limit(200)),
    leer(sb.from("cargas").select("id, contador_planta, inicio_at, fin_at, estado").eq("puesto_id", puesto.id).eq("origen", "indumix").lt("inicio_at", at)
      .gte("inicio_at", new Date(inicio - 12 * HORA).toISOString()).order("inicio_at", { ascending: false }).limit(5)),
    leer(sb.from("puesto_salidas").select("salida, nombre_planta, material_id, unidad_planta, factor_a_unidad_sistema, alternativas").eq("puesto_id", puesto.id).is("vigente_hasta", null)),
    leer(sb.from("materials").select("id, name, tipo, unit").eq("plant_id", puesto.plant_id)),
    leer(sb.from("recetas_planta_actual").select("id, numero, nombre, valores, primera_lectura_at, ultima_lectura_at").eq("puesto_id", puesto.id)),
    // Las versiones que subió el puente falso (I5): no cuentan como recetas de la planta
    leer(sb.from("cargas_eventos").select("detalle").eq("puesto_id", puesto.id).eq("tipo", "recetas_leidas").eq("usuario", USUARIO_FALSO).limit(200)),
  ])
  const recetasF = await sinVersionesDelFalso(sb, puesto.id, recetasV as Fila[], lecturasFalso as Fila[])

  // Despachos sin carga viva (la «Próxima carga» pendiente no cuenta como carga viva)
  const dIds = (despachos as Fila[]).map((x) => x.id)
  let despachoElegida: Fila | null = null
  if (prox?.dispatch_id && !dIds.includes(prox.dispatch_id)) {
    despachoElegida = (await leer(sb.from("dispatches").select("id, remito, remito_tipo, created_at, quantity_m3, mixer_id, formula_id, scheduled_dispatch_id, mixers(license_plate, capacity_m3), clients(name)").eq("id", prox.dispatch_id).limit(1)) as Fila[])[0] || null
  }
  const todosD = [...(despachoElegida ? [despachoElegida] : []), ...(despachos as Fila[])]
  const ids = todosD.map((x) => x.id)
  const conCarga = ids.length ? await leer(sb.from("cargas").select("id, dispatch_id, estado, completa_carga_id").in("dispatch_id", ids)) : []
  const vivas = new Set((conCarga as Fila[]).filter((c) => !c.completa_carga_id && !NO_VIVAS.includes(c.estado) && c.estado !== "pendiente").map((c) => c.dispatch_id))
  const libres = todosD.filter((x) => !vivas.has(x.id))

  // Lo programado: con hora hasta inicio + 2 h (la elegida, aunque esté más adelante)
  const progs = programados.filter((p) => {
    const t = p.hora ? Date.parse(p.hora) : NaN
    const esElegida = !!prox && !prox.dispatch_id && (prox.viaje_id ? p.viaje_id === prox.viaje_id : p.tipo === "pedido" && p.pedido_id === prox.pedido_id)
    return esElegida || (Number.isFinite(t) && t <= inicio + PROGRAMADO_HASTA_MS)
  })
  const pedidoIds = [...new Set([...libres.map((x) => x.scheduled_dispatch_id).filter(Boolean), ...progs.map((p) => p.pedido_id)])] as string[]
  const mixerIds = [...new Set(progs.map((p) => p.mixer_id).filter(Boolean))] as string[]
  const anterior = (anteriores as Fila[]).find((c) => !NO_VIVAS.includes(c.estado) && c.estado !== "pendiente") || null
  const [pedidos, mixers, finAnt] = await Promise.all([
    pedidoIds.length ? leer(sb.from("scheduled_dispatches").select("id, formula_id, quantity_m3, dispatched_m3, m3_por_viaje, clients(name)").in("id", pedidoIds)) : Promise.resolve([]),
    mixerIds.length ? leer(sb.from("mixers").select("id, capacity_m3").in("id", mixerIds)) : Promise.resolve([]),
    anterior ? leer(sb.from("cargas_eventos").select("at, detalle").eq("carga_id", anterior.id).eq("tipo", "fin_sospechado").order("at", { ascending: false }).limit(1)) : Promise.resolve([]),
  ])
  const pedidoPor = new Map((pedidos as Fila[]).map((p) => [p.id, p]))
  const capPor = new Map((mixers as Fila[]).map((m) => [m.id, num(m.capacity_m3)]))
  // Solo cuentan como leídas las recetas con algún valor (con el puente v2 no hay ninguna)
  const recetas = (recetasF as Fila[]).map((r) => ({ numero: Number(r.numero), nombre: r.nombre ?? null, salidas: (Array.isArray(r.valores) ? r.valores : []) as RecetaPlanta["salidas"], primera_lectura_at: r.primera_lectura_at ?? undefined, ultima_lectura_at: r.ultima_lectura_at ?? undefined }))
    .filter((r) => r.salidas.some((x) => Number(x.valor) > 0))
  const asignaciones = (mapa as Fila[]).map((x) => ({ numero: Number(x.numero), formula_id: (x.formula_id as string) ?? null, tipo: (x.tipo as string) ?? null }))
  const enMapa = new Set(asignaciones.map((x) => x.formula_id).filter(Boolean))
  const formulaIds = [...new Set([...libres.map((x) => x.formula_id), ...progs.map((p) => pedidoPor.get(p.pedido_id)?.formula_id)].filter(Boolean))] as string[]
  // Alguna fórmula fuera del mapa y recetas leídas: también las fórmulas de las recetas fijas (para «por contenido igual»)
  const buscarIgual = recetas.length > 0 && formulaIds.some((id) => !enMapa.has(id))
  const fijas = buscarIgual ? asignaciones.filter((x) => x.tipo === "fija" && x.formula_id).map((x) => x.formula_id as string) : []
  const todasF = [...new Set([...formulaIds, ...fijas])]
  const formulas = todasF.length ? await cargarFormulas(sb, todasF) : []

  const ctx: ContextoOrden = {
    inicio,
    mapa: new Map(asignaciones.filter((x) => x.formula_id).map((x) => [x.formula_id as string, x.numero])),
    asignaciones,
    editadas: (editadas as Fila[]).map((e) => ({ receta: Number(e.detalle?.receta), at: e.at })).filter((e) => Number.isFinite(e.receta)),
    recetas,
    formulas: new Map(formulas.map((f) => [f.id, f])),
    salidas: (salidasF as Fila[]).map((x) => ({ salida: x.salida as Salida, nombre_planta: x.nombre_planta ?? null, material_id: x.material_id ?? null, unidad_planta: x.unidad_planta as UnidadPlanta, factor: Number(x.factor_a_unidad_sistema) || 1, alternativas: x.alternativas ?? null })) as SalidaMapa[],
    materiales: materiales as MaterialSistema[],
    // las del puesto, como el control real (controlDeFormula usa ctx.puesto.tolerancias)
    tolerancias: toleranciasPuesto(puesto.tolerancias),
  }

  const cola: OrdenSombra[] = [
    ...libres.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))).map((x) => ordenDesdeDespacho({
      id: x.id, remito: x.remito ?? null, remito_tipo: x.remito_tipo ?? null, created_at: x.created_at, quantity_m3: num(x.quantity_m3), mixer_id: x.mixer_id ?? null, formula_id: x.formula_id ?? null,
      scheduled_dispatch_id: x.scheduled_dispatch_id ?? null, patente: x.mixers?.license_plate || null, capacidad: num(x.mixers?.capacity_m3), cliente: x.clients?.name || null,
      m3_pedido: x.scheduled_dispatch_id ? num(pedidoPor.get(x.scheduled_dispatch_id)?.quantity_m3) : null,
    }, ctx)),
    ...progs.map((p) => {
      const ped = pedidoPor.get(p.pedido_id)
      const pendiente = ped ? Math.max(0, (num(ped.quantity_m3) || 0) - (num(ped.dispatched_m3) || 0)) : p.tipo === "pedido" ? p.m3 : null
      return ordenDesdeProgramado({
        tipo: p.tipo, viaje_id: p.viaje_id, pedido_id: p.pedido_id, hora: p.hora, m3: p.tipo === "viaje" ? p.m3 : null, pendiente, m3_por_viaje: num(ped?.m3_por_viaje),
        mixer_id: p.mixer_id, patente: p.patente, capacidad: p.mixer_id ? capPor.get(p.mixer_id) ?? null : null, formula_id: ped?.formula_id ?? null, cliente: ped?.clients?.name || p.cliente || null,
      }, ctx)
    }),
  ]
  // La elegida siempre entra (aunque pase el tope de 40)
  let colaTope = cola.slice(0, MAX_COLA)
  const elegida: FotoSombra["elegida"] = prox ? { carga_id: prox.id, dispatch_id: prox.dispatch_id ?? null, pedido_id: prox.pedido_id ?? null, viaje_id: prox.viaje_id ?? null, at: prox.created_at, por: prox.created_by ?? null } : null
  const esElegida = (o: OrdenSombra) => !!elegida && (elegida.dispatch_id ? o.dispatch_id === elegida.dispatch_id : elegida.viaje_id ? o.viaje_id === elegida.viaje_id : o.tipo === "pedido" && o.pedido_id === elegida.pedido_id)
  const ord = cola.find(esElegida)
  if (ord && !colaTope.includes(ord)) colaTope = [...colaTope.slice(0, MAX_COLA - 1), ord]

  const fin = (finAnt as Fila[])[0] || null
  const ant = anterior ? { carga_id: anterior.id, contador: num(anterior.contador_planta), fin_at: anterior.fin_at ?? fin?.at ?? null, por: (fin?.detalle?.por as string) ?? null } : null
  const foto: FotoSombra = {
    v: VERSION_SOMBRA, inicio_at: at, calculada_at: new Date(ahora).toISOString(), tardia: ahora - inicio > TARDIA_S * 1000, contador: ev.contador ?? null,
    indumix: { receta: num(d.receta) != null ? Math.round(Number(d.receta)) : null, m3: num(d.m3), cliente: textoPlanta(d.cliente), camion: textoPlanta(d.camion), observacion: textoPlanta(d.observacion) },
    elegida, cola: colaTope, fifo: colaTope[0]?.k ?? null,
    planta: { anterior: ant, libre_desde: ant?.fin_at ?? null, ventana_s: null },
    recetas_editadas: [...new Set(ctx.editadas.map((e) => e.receta))].sort((a, b) => a - b),
    recetas_leidas: recetas.length > 0,
    tolva_mapa: ctx.salidas.some((x) => x.alternativas?.length),
    ...(cola.length > colaTope.length ? { recortada: cola.length - colaTope.length } : {}),
  }
  const v = ventanaS(foto, ord || colaTope[0] || null)
  foto.planta.ventana_s = v == null ? null : Math.round(v)
  return recortarFoto(foto)
}

/** Con corte: si la foto tarda más de 2 s se abandona (la carga se procesa igual, «sin datos»). */
export function fotoConCorte(sb: SB, puesto: PuestoMin, ev: EventoPuente, at: string, ahora: number, ms = CORTE_FOTO_MS): Promise<FotoSombra> {
  let reloj: ReturnType<typeof setTimeout> | undefined
  const corte = new Promise<never>((_, mal) => { reloj = setTimeout(() => mal(new Error("La foto del modo sombra tardó demasiado")), ms) })
  return Promise.race([fotoSombra(sb, puesto, ev, at, ahora), corte]).finally(() => clearTimeout(reloj))
}

/**
 * La foto para el puente: si el arranque fue hace más de 60 s (cola sin internet) no se calcula y queda solo la marca
 * «tardía»; si no, `fotoConCorte`. Nunca tira error: si falla o tarda, devuelve null y lo anota en el log.
 */
export async function sacarFoto(sb: SB, puesto: PuestoMin, ev: EventoPuente, at: string, ahora: number, ms = CORTE_FOTO_MS): Promise<FotoGuardada | null> {
  if (ahora - Date.parse(at) > TARDIA_S * 1000) return { v: VERSION_SOMBRA, inicio_at: at, calculada_at: new Date(ahora).toISOString(), tardia: true, contador: ev.contador ?? null }
  try {
    return await fotoConCorte(sb, puesto, ev, at, ahora, ms)
  } catch (e) {
    console.warn("[carga] modo sombra: no se pudo sacar la foto:", (e as Error)?.message || e)
    return null
  }
}

/** El `pedido` de la foto: uno por `carga_nueva` (el índice único evita duplicados en los reintentos). */
export const pedidoSombra = (evId: string, falso: boolean) => (falso ? `falso-sombra-${evId}` : `sombra:${evId}`)

/** Graba la foto (evento `sombra`), con las órdenes compactas. Devuelve false si ya estaba. */
export async function guardarSombra(sb: SB, puesto: PuestoMin, foto: FotoGuardada, cargaId: string | null, pedido: string, usuario: string): Promise<boolean> {
  const detalle = foto.tardia ? foto : compactarFoto(foto as FotoSombra)
  return registrarEventoSb(sb, { carga_id: cargaId, puesto_id: puesto.id, tipo: "sombra", at: foto.inicio_at, detalle: detalle as unknown as Record<string, unknown>, usuario, pedido })
}

// ───────────────────────────── Lectura para la pantalla (4.4 y 4.5) ─────────────────────────────

export type RespuestaSombra = { filas: FilaSombra[]; dias: ResumenDia[]; criterio: ReturnType<typeof criterioPrueba>; recetas_leidas: boolean }

// + las intervenciones manuales y cortes (puente v4): etiqueta y, con corte/PARAR/balanza, el m³ fuera del % (`conIntervencion`)
const TIPOS_EV = ["carga_nueva", "datos_carga", "fin_sospechado", "union", "revisada", "sombra", "sombra_revision", ...TIPOS_INTERVENCION]

/**
 * Las cargas del puesto entre `desde` y `hasta` (ms; por su hora de inicio) con su veredicto, el resumen de cada día y
 * el criterio. Solo lee.
 */
export async function cargarSombra(sb: SB, puesto: PuestoMin, desde: number, hasta: number, ahora: number): Promise<RespuestaSombra> {
  // Las cargas (con un margen de 12 h para tener la anterior y la siguiente)
  const cargas = (await leerTodo(() => sb.from("cargas").select("id, contador_planta, inicio_at, fin_at, created_at, m3, m3_cargados, receta_numero, dispatch_id, pedido_id, viaje_id, completa_carga_id, resolucion, estado, estado_auditoria, simulada, origen")
    .eq("puesto_id", puesto.id).eq("origen", "indumix").gte("created_at", new Date(desde - 14 * HORA).toISOString()).lt("created_at", new Date(hasta + 12 * HORA).toISOString()).order("created_at")))
    .filter((c: Fila) => !c.simulada && !["cancelada", "anulada", "pendiente"].includes(c.estado))
  const hora = (c: Fila) => c.inicio_at || c.fin_at || c.created_at
  cargas.sort((a: Fila, b: Fila) => String(hora(a)).localeCompare(String(hora(b))))
  const ids = cargas.map((c: Fila) => c.id)
  const eventos: Fila[] = []
  for (const t of enTandas(ids)) eventos.push(...await leerTodo(() => sb.from("cargas_eventos").select("carga_id, tipo, at, detalle, usuario, created_at").in("carga_id", t).in("tipo", TIPOS_EV).order("at")))
  const evDe = new Map<string, Fila[]>()
  for (const e of eventos) { if (!evDe.has(e.carga_id)) evDe.set(e.carga_id, []); evDe.get(e.carga_id)!.push(e) }
  const agua: Fila[] = []
  for (const t of enTandas(ids)) agua.push(...await leer<Fila[]>(sb.from("cargas_agua_extra").select("carga_id, litros, at, despues_de_terminar, origen").in("carga_id", t)))
  const manualDe = (id: string) => {
    const x = intervencionesDeCarga((evDe.get(id) || []).filter((e) => (TIPOS_INTERVENCION as readonly string[]).includes(e.tipo)),
      aguaExtraSinDoble(agua.filter((a) => a.carga_id === id)).map((a) => ({ litros: Number(a.litros), at: a.at, despues_de_terminar: !!a.despues_de_terminar })))
    return x.manual ? efectoEnSombra(x.items) : null
  }

  // Los despachos unidos (con sus datos de ahora) y los viajes que terminaron en ellos
  const dIds = [...new Set(cargas.map((c: Fila) => c.dispatch_id).filter(Boolean))] as string[]
  const desps: Fila[] = [], viajes: Fila[] = []
  for (const t of enTandas(dIds)) {
    desps.push(...await leer<Fila[]>(sb.from("dispatches").select("id, remito, remito_tipo, created_at, quantity_m3, mixer_id, formula_id, scheduled_dispatch_id, mixers(license_plate), clients(name), formulas(code)").in("id", t)))
    viajes.push(...await leer<Fila[]>(sb.from("viajes").select("id, dispatch_id").in("dispatch_id", t)))
  }
  const despPor = new Map(desps.map((x) => [x.id, x]))
  const viajePor = new Map(viajes.map((x) => [x.dispatch_id, x.id]))
  // GPS de la planta en esos días (viajes_gps se arma a la mañana siguiente)
  // `hasta` es exclusivo (las 00:00 del día siguiente): el último día es el de un instante antes
  const dDesde = diaAR(desde), dHasta = diaAR(hasta - 1)
  const [gpsF, mixers] = await Promise.all([
    leerTodo(() => sb.from("viajes_gps").select("mixer_id, fecha, llegada_planta_previa, salida_planta").eq("plant_id_salida", puesto.plant_id).gte("fecha", dDesde).lte("fecha", dHasta).order("salida_planta")),
    leer<Fila[]>(sb.from("mixers").select("id, gps_unit_id")),
  ])
  const gpsPorDia = new Map<string, ViajeGps[]>()
  for (const g of gpsF) {
    const k = String(g.fecha)
    if (!gpsPorDia.has(k)) gpsPorDia.set(k, [])
    gpsPorDia.get(k)!.push({ mixer_id: g.mixer_id, llegada_previa: g.llegada_planta_previa ?? null, salida: g.salida_planta ?? null })
  }
  const conGps = new Set(mixers.filter((m) => m.gps_unit_id != null && m.gps_unit_id !== "").map((m) => m.id as string))

  // Secuencias de textos (4.2)
  const sec = (c: Fila, campo: "camion" | "observacion"): ValorTipeado[] => (evDe.get(c.id) || [])
    .filter((e) => ["carga_nueva", "datos_carga", "fin_sospechado"].includes(e.tipo))
    .sort((a, b) => (a.tipo === "carga_nueva" ? -1 : b.tipo === "carga_nueva" ? 1 : 0) || (a.tipo === "fin_sospechado" ? 1 : b.tipo === "fin_sospechado" ? -1 : 0) || String(a.at).localeCompare(String(b.at)))
    .map((e) => ({ valor: e.detalle?.[campo] ?? null, at: e.at }))
  // m³ de la selección de Indumix (la del carga_nueva; si no, la de la carga): los de la 2ª tanda se comparan así
  const m3Sel = (c: Fila) => num((evDe.get(c.id) || []).find((e) => e.tipo === "carga_nueva")?.detalle?.m3) ?? num(c.m3)

  const filas: FilaSombra[] = []
  for (let i = 0; i < cargas.length; i++) {
    const c = cargas[i]
    const t = Date.parse(hora(c))
    const ant = i > 0 ? cargas[i - 1] : null
    const sig = i + 1 < cargas.length ? cargas[i + 1] : null
    const evs = evDe.get(c.id) || []
    const fotoEv = evs.filter((e) => e.tipo === "sombra").sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))[0]
    const det = (fotoEv?.detalle as FotoGuardada) || null
    const fotoTardia = !!det?.tardia
    const fotoVieja = !!det && !det.tardia && !fotoVigente(det as FotoSombra)
    const foto = det && !det.tardia && !fotoVieja ? expandirFoto(det as FotoSombra) : null
    // 2ª tanda: esta completa la anterior («completar» de una persona, o sin despacho por la regla); y la anterior
    // compara m³ con la suma
    const tandaDe = (a: Fila, n: Fila) => {
      const dA = a.dispatch_id ? despPor.get(a.dispatch_id) : null
      return esSegundaTanda({ id: a.id, receta: a.receta_numero ?? null, fin_at: a.fin_at, m3: m3Sel(a) }, { receta: n.receta_numero ?? null, inicio_at: n.inicio_at, m3: m3Sel(n), dispatch_id: n.dispatch_id, completa_de: n.completa_carga_id ?? null }, dA ? num(dA.quantity_m3) : null)
    }
    const partida = !!c.completa_carga_id || (!!ant && tandaDe(ant, c))
    const despC = c.dispatch_id ? despPor.get(c.dispatch_id) : null
    // Las que la completan: unidas con «completar» a esta (estén donde estén) o, por la regla, la siguiente
    const completas = cargas.filter((x: Fila) => x.completa_carga_id === c.id)
    const tandas = completas.length ? completas : sig && !sig.completa_carga_id && tandaDe(c, sig) ? [sig] : []
    if (!(t >= desde && t < hasta)) continue
    const verdad: Verdad | null = despC ? {
      dispatch_id: despC.id, remito: despC.remito ?? null, remito_tipo: despC.remito_tipo ?? null, m3: num(despC.quantity_m3), mixer_id: despC.mixer_id ?? null, patente: despC.mixers?.license_plate || null,
      formula_id: despC.formula_id ?? null, formula: despC.formulas?.code ?? null, pedido_id: despC.scheduled_dispatch_id ?? null, viaje_id: viajePor.get(despC.id) ?? null, cliente: despC.clients?.name || null,
      created_at: despC.created_at ?? null,
    } : null
    const inicioC = c.inicio_at || det?.inicio_at || null
    // Una persona unió la carga a ESTE despacho: la última unión «unir» con `a` = el despacho (no cuentan «desunir»,
    // «programado» ni las del puente)
    const unio = evs.filter((e) => e.tipo === "union" && e.detalle?.modo === "unir" && !!c.dispatch_id && e.detalle?.a === c.dispatch_id)
      .sort((a, b) => String(a.at).localeCompare(String(b.at)) || String(a.created_at).localeCompare(String(b.created_at))).pop()
    const personaUnio = !!unio && !!unio.usuario && unio.usuario !== USUARIO_PUENTE && unio.usuario !== USUARIO_FALSO && (!inicioC || String(unio.at) >= inicioC)
    const explicaciones: Explicacion[] = evs.filter((e) => e.tipo === "sombra_revision" && CAMPOS.includes(e.detalle?.campo) && CAUSAS.includes(e.detalle?.causa))
      .map((e) => ({ campo: e.detalle.campo, causa: e.detalle.causa, nota: e.detalle.nota ?? null, usuario: e.usuario ?? null, at: e.at }))
    const dia = inicioC ? diaAR(inicioC) : null
    filas.push(conIntervencion(veredictoSombra({
      carga: {
        id: c.id, contador: num(c.contador_planta), inicio_at: c.inicio_at, fin_at: c.fin_at, m3: num(c.m3_cargados) ?? num(c.m3), receta: c.receta_numero ?? null, dispatch_id: c.dispatch_id ?? null,
        sin_despacho: c.resolucion?.modo === "sin_despacho", revisada: c.estado_auditoria === "revisada" || evs.some((e) => e.tipo === "revisada"), viaje_id: c.viaje_id ?? null, created_at: c.created_at,
      },
      foto, fotoTardia, fotoVieja, vistaTarde: !c.inicio_at && !c.fin_at,
      camion: textosEfectivos(sec(c, "camion"), sig ? primerValor(sec(sig, "camion")) : null, "patente"),
      remito: textosEfectivos(sec(c, "observacion"), sig ? primerValor(sec(sig, "observacion")) : null, "remito"),
      verdad, personaUnio, partida, m3ConTanda: tandas.length ? tandas.reduce((s: number, x: Fila) => s + (m3Sel(x) || 0), m3Sel(c) || 0) : null, explicaciones,
      gps: dia && gpsPorDia.has(dia) ? gpsPorDia.get(dia)! : null, conGps,
    }), manualDe(c.id)))
  }
  // Resumen por día (todos los días del rango, aunque no tengan cargas) y el criterio
  const dias: ResumenDia[] = []
  for (let t = Date.parse(`${dDesde}T12:00:00-03:00`); diaAR(t) <= dHasta; t += 24 * HORA) dias.push(resumenDia(diaAR(t), filas))
  return { filas, dias, criterio: criterioPrueba(dias), recetas_leidas: filas.some((f) => f.foto?.recetas_leidas) }
}
