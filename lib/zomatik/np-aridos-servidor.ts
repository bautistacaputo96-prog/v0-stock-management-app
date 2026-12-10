/**
 * Zomatik · NP de áridos (docs/specs/2026-12-03-np-aridos.md, secciones 5.1 y 5.2). SOLO servidor.
 *
 *   traerNpArido      Busca la NP por número (solo lectura en Zomatik, con el turno del robot), la controla
 *                     (`evaluarNpArido`) y la registra en `zomatik_np_arido` con sus renglones, t y precio neto por t.
 *   npsAridoAbiertas  Las NP de áridos abiertas de la planta, con lo que salió, lo que queda y sus salidas. El precio
 *                     va solo si se pide (`conPrecio`, quien tiene precios_np.editar): si no, la clave no está.
 *   vincularMaterial  Material de la planta ↔ artículo de Zomatik (`materials.zomatik_articulo_codigo`).
 *   cerrarNpArido     «No se entrega más»: la NP queda cerrada en el sistema (Zomatik no se toca).
 *
 * La salida y su anulación son funciones de la base (`registrar_salida_arido`, `anular_salida_arido`) que llama el
 * navegador con el permiso de la sesión. El robot no escribe nada en Zomatik. Actividad no lleva montos.
 */
import { sbServicio } from "@/lib/auth/servidor"
import { buscarNpPorNumero, leerNpParaTraer, type FilaTraer, type NavegadorNp } from "@/lib/zomatik/np-robot"
import { DEPENDENCIAS_TRAER, MARGEN_REQUEST_MS, PRESUPUESTO_TRAER_MS, conLimite, type DependenciasTraer } from "@/lib/zomatik/np-traer-servidor"
import { actividadNp, esFallaDeAcceso } from "@/lib/zomatik/np-servidor"
import { MSJ_TRAER, comprobanteDeNumero, esSerieRebucret, numeroCompleto, numeroNpTipeado, plantaDelDepositoNp } from "@/lib/zomatik/np"
import {
  MSJ_ARIDOS, TIPOS_ARIDO, evaluarNpArido, faltaMigracionAridos, queda as quedaDe, sugerenciaArticulo, tTxt,
  type MaterialPlanta, type MotivoArido, type NpLeidaArido, type SinVincular,
} from "@/lib/zomatik/np-aridos"

type SB = ReturnType<typeof sbServicio>

export { faltaMigracionAridos }

// ---------------------------------------------------------------------------
// Plantas y llave
// ---------------------------------------------------------------------------

export type PlantaArido = { id: string; name: string; zomatik_deposito: number | null; aridos_activo: boolean }

/** Plantas con su depósito de Zomatik y la llave de áridos. Sin la migración (no existe `aridos_activo`): todo apagado. */
export async function plantasAridos(sb: SB): Promise<{ plantas: Record<string, PlantaArido>; migracion: boolean }> {
  const [pl, cfg] = await Promise.all([sb.from("plants").select("id, name"), sb.from("zomatik_np_config").select("plant_id, deposito, aridos_activo")])
  if (pl.error) throw pl.error
  let migracion = true
  let porPlanta = new Map<string, { deposito: number | null; aridos_activo: boolean }>()
  if (cfg.error) {
    if ((cfg.error as { code?: string }).code !== "42703" && !faltaMigracionAridos(cfg.error) && (cfg.error as { code?: string }).code !== "42P01") throw cfg.error
    migracion = false
  } else {
    porPlanta = new Map(((cfg.data as { plant_id: string; deposito: number | null; aridos_activo?: boolean }[]) || []).map((c) => [c.plant_id, { deposito: c.deposito ?? null, aridos_activo: c.aridos_activo === true }]))
  }
  const plantas = Object.fromEntries(
    ((pl.data as { id: string; name: string }[]) || []).map((p) => {
      const c = porPlanta.get(p.id)
      return [p.id, { id: p.id, name: p.name, zomatik_deposito: c?.deposito ?? null, aridos_activo: migracion && c?.aridos_activo === true }]
    }),
  )
  return { plantas, migracion }
}

// ---------------------------------------------------------------------------
// Vista de las NP (lo que ve la pantalla)
// ---------------------------------------------------------------------------

export type RenglonAridoVista = {
  id: string; articulo_codigo: number; articulo_nombre: string; material_id: string; material: string
  toneladas: number; salio: number; queda: number
  /** Solo con precios_np.editar (si no, la clave no está). Neto por t. */
  precio_t?: number | null
}
export type SalidaAridoVista = {
  id: string; fecha: string; patente: string | null; supera_np: boolean; created_by: string | null; created_at: string
  anulada_at: string | null; anulada_motivo: string | null
  renglones: { renglon_id: string; material: string; toneladas: number; precio_t?: number | null }[]
  /** El remito en Zomatik (fase 2; sin su migración no viene). Sin montos. */
  remito_estado?: string | null; remito_numero?: string | null; mensaje?: string | null; paso?: string | null
}
export type NpAridoVista = {
  id: string; numero: string; zomatik_codigo: number; plant_id: string; client_id: string | null; cliente: string | null
  tipo: "nueva" | "proyecto"; proyecto_codigo: number | null; fecha_zomatik: string | null; estado: string; created_at: string
  renglones: RenglonAridoVista[]; salidas: SalidaAridoVista[]
}

type NpDB = {
  id: string; plant_id: string; client_id: string | null; cliente_nombre: string | null; numero: string; zomatik_codigo: number
  tipo: "nueva" | "proyecto"; proyecto_codigo: number | null; fecha_zomatik: string | null; estado: string; created_at: string
}
type RenglonDB = { id: string; np_id: string; articulo_codigo: number; articulo_nombre: string; material_id: string; toneladas: number | string; precio_t: number | string | null }
type SalidaDB = {
  id: string; np_id: string; fecha: string; patente: string | null; supera_np: boolean; created_by: string | null; created_at: string
  anulada_at: string | null; anulada_motivo: string | null
  remito_estado?: string | null; remito_numero?: string | null; mensaje?: string | null; paso?: string | null
}
const COLUMNAS_SALIDA_VISTA = "id, np_id, fecha, patente, supera_np, created_by, created_at, anulada_at, anulada_motivo"
/** Con la migración del remito (fase 2). Sin ella (42703), las de la fase 1. */
const COLUMNAS_SALIDA_REMITO = `${COLUMNAS_SALIDA_VISTA}, remito_estado, remito_numero, mensaje, paso`
type SalidaRenglonDB = { salida_id: string; renglon_id: string; kg: number | string; precio_t: number | string | null }

const COLUMNAS_NP_ARIDO = "id, plant_id, client_id, cliente_nombre, numero, zomatik_codigo, tipo, proyecto_codigo, fecha_zomatik, estado, created_at"
const num = (x: unknown) => Number(x ?? 0)
const numONull = (x: unknown) => (x === null || x === undefined || x === "" ? null : Number(x))
const r3 = (n: number) => Math.round(n * 1000) / 1000
/** Lo que se muestra de una NP abierta: con algo por salir, o con salidas de los últimos 7 días. */
export const DIAS_SALIDAS_RECIENTES = 7

/** Ids por tanda (el `.in` va en la URL) y cada tanda de a 1000 filas (el tope de Supabase): las NP abiertas no se
 *  cierran solas y sus salidas crecen; antes se cortaba callado («Salió» y «Queda» mal) o la URL se pasaba de largo. */
export const TANDA_IDS_ARIDOS = 100
const PAGINA_ARIDOS = 1000
async function porTandas<T>(ids: string[], q: (lote: string[], desde: number, hasta: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += TANDA_IDS_ARIDOS) {
    const lote = ids.slice(i, i + TANDA_IDS_ARIDOS)
    for (let desde = 0; ; desde += PAGINA_ARIDOS) {
      const { data, error } = await q(lote, desde, desde + PAGINA_ARIDOS - 1)
      if (error) throw error
      const filas = (data as T[] | null) || []
      out.push(...filas)
      if (filas.length < PAGINA_ARIDOS) break
    }
  }
  return out
}

async function vistas(sb: SB, nps: NpDB[], conPrecio: boolean): Promise<NpAridoVista[]> {
  if (!nps.length) return []
  const ids = nps.map((n) => n.id)
  // Por páginas de la más vieja a la más nueva (created_at, id): una salida que entra mientras se lee va al final y no
  // corre las páginas ya leídas. Igual se sacan los repetidos (por id) por si una página se corrió
  const salidasDe = (cols: string) =>
    porTandas<SalidaDB>(ids, (lote, desde, hasta) => sb.from("zomatik_np_arido_salida").select(cols).in("np_id", lote).order("created_at", { ascending: true }).order("id", { ascending: true }).range(desde, hasta))
  const [renglonesLeidos, salidasSinOrden] = await Promise.all([
    porTandas<RenglonDB>(ids, (lote, desde, hasta) => sb.from("zomatik_np_arido_renglon").select("id, np_id, articulo_codigo, articulo_nombre, material_id, toneladas, precio_t").in("np_id", lote).order("id").range(desde, hasta)),
    salidasDe(COLUMNAS_SALIDA_REMITO).catch((e) => {
      if ((e as { code?: string } | null)?.code === "42703") return salidasDe(COLUMNAS_SALIDA_VISTA)
      throw e
    }),
  ])
  const renglones = [...new Map(renglonesLeidos.map((x) => [x.id, x])).values()]
  // Sin repetidos y, para la pantalla, de la más nueva a la más vieja (como antes; por tandas se rehace sobre todas)
  const salidas = [...new Map(salidasSinOrden.map((x) => [x.id, x])).values()].sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  // Los renglones de las salidas, por el renglón de la NP (son pocos), no por la lista de salidas (crece sin tope)
  const srLeidos: SalidaRenglonDB[] = salidas.length && renglones.length
    ? await porTandas<SalidaRenglonDB>(renglones.map((r) => r.id), (lote, desde, hasta) => sb.from("zomatik_np_arido_salida_renglon").select("salida_id, renglon_id, kg, precio_t").in("renglon_id", lote).order("salida_id").order("renglon_id").range(desde, hasta))
    : []
  // Sin repetidos (salida + renglón: una página corrida contaría dos veces las toneladas)
  const sr = [...new Map(srLeidos.map((x) => [`${x.salida_id}|${x.renglon_id}`, x])).values()]
  const matIds = [...new Set(renglones.map((r) => r.material_id))]
  const nombres = new Map<string, string>()
  if (matIds.length) {
    const m = await sb.from("materials").select("id, name").in("id", matIds)
    if (m.error) throw m.error
    for (const x of (m.data as { id: string; name: string }[] | null) || []) nombres.set(x.id, x.name)
  }
  const anulada = new Map(salidas.map((s) => [s.id, !!s.anulada_at]))
  const porRenglon = new Map<string, { kg: number; anulada: boolean }[]>()
  for (const x of sr) (porRenglon.get(x.renglon_id) || porRenglon.set(x.renglon_id, []).get(x.renglon_id)!).push({ kg: num(x.kg), anulada: anulada.get(x.salida_id) === true })
  const renglonPorId = new Map(renglones.map((r) => [r.id, r]))
  return nps.map((n) => ({
    id: n.id, numero: n.numero, zomatik_codigo: n.zomatik_codigo, plant_id: n.plant_id, client_id: n.client_id, cliente: n.cliente_nombre,
    tipo: n.tipo, proyecto_codigo: n.proyecto_codigo, fecha_zomatik: n.fecha_zomatik, estado: n.estado, created_at: n.created_at,
    renglones: renglones
      .filter((r) => r.np_id === n.id)
      .sort((a, b) => a.articulo_codigo - b.articulo_codigo)
      .map((r) => {
        const sal = porRenglon.get(r.id) || []
        const q = quedaDe({ toneladas: num(r.toneladas) }, sal)
        return {
          id: r.id, articulo_codigo: r.articulo_codigo, articulo_nombre: r.articulo_nombre, material_id: r.material_id, material: nombres.get(r.material_id) || r.articulo_nombre,
          toneladas: num(r.toneladas), salio: r3(num(r.toneladas) - q), queda: q,
          ...(conPrecio ? { precio_t: numONull(r.precio_t) } : {}),
        }
      }),
    salidas: salidas
      .filter((s) => s.np_id === n.id)
      .map((s) => ({
        id: s.id, fecha: s.fecha, patente: s.patente, supera_np: s.supera_np, created_by: s.created_by, created_at: s.created_at,
        anulada_at: s.anulada_at, anulada_motivo: s.anulada_motivo,
        ...(s.remito_estado !== undefined ? { remito_estado: s.remito_estado ?? null, remito_numero: s.remito_numero ?? null, mensaje: s.mensaje ?? null, paso: s.paso ?? null } : {}),
        renglones: sr.filter((x) => x.salida_id === s.id).map((x) => {
          const g = renglonPorId.get(x.renglon_id)
          return { renglon_id: x.renglon_id, material: (g && nombres.get(g.material_id)) || g?.articulo_nombre || "", toneladas: r3(num(x.kg) / 1000), ...(conPrecio ? { precio_t: numONull(x.precio_t) } : {}) }
        }),
      })),
  }))
}

/** Una NP de áridos como la ve la pantalla. */
export async function npAridoVista(sb: SB, id: string, conPrecio: boolean): Promise<NpAridoVista | null> {
  const { data, error } = await sb.from("zomatik_np_arido").select(COLUMNAS_NP_ARIDO).eq("id", id).maybeSingle()
  if (error) throw error
  if (!data) return null
  return (await vistas(sb, [data as unknown as NpDB], conPrecio))[0] ?? null
}

/** Las NP de áridos abiertas de la planta (con algo por salir, o con salidas de los últimos 7 días). */
export async function npsAridoAbiertas(o: { plantId: string; conPrecio: boolean; sb?: SB; ahora?: number }): Promise<{ activo: boolean; migracion: boolean; nps: NpAridoVista[] }> {
  const sb = o.sb ?? sbServicio()
  const { plantas, migracion } = await plantasAridos(sb)
  const planta = plantas[o.plantId]
  if (!migracion || !planta?.aridos_activo) return { activo: false, migracion, nps: [] }
  const { data, error } = await sb.from("zomatik_np_arido").select(COLUMNAS_NP_ARIDO).eq("plant_id", o.plantId).eq("estado", "ok").order("created_at", { ascending: false })
  if (error) throw error
  const todas = await vistas(sb, (data as unknown as NpDB[] | null) || [], o.conPrecio)
  const desde = (o.ahora ?? Date.now()) - DIAS_SALIDAS_RECIENTES * 24 * 3600_000
  const nps = todas.filter((n) => n.renglones.some((r) => r.queda > 0.001) || n.salidas.some((s) => Date.parse(s.created_at) >= desde))
  return { activo: true, migracion, nps }
}

// ---------------------------------------------------------------------------
// Traer la NP (5.2)
// ---------------------------------------------------------------------------

export type ResultadoTraerArido =
  | { ok: true; yaEstaba: boolean; np: NpAridoVista; avisos: string[] }
  /** `sinVincular`: los artículos de áridos de la NP sin material de la planta, y los materiales para elegir. */
  | { ok: false; motivo: MotivoArido; error: string; sinVincular?: SinVincular[]; materiales?: MaterialElegible[] }

/** Un material de la planta para vincular desde el traer. `enLaNp`: ya está con otro artículo de la misma NP. */
export type MaterialElegible = { id: string; name: string; enLaNp: boolean }

const no = (motivo: MotivoArido, error: string, extra: { sinVincular?: SinVincular[]; materiales?: MaterialElegible[] } = {}): ResultadoTraerArido => ({ ok: false, motivo, error, ...extra })

const ESPERA_TURNO_MS = 15_000
const ENTRE_INTENTOS_MS = 3_000
const RENOVAR_MS = 10_000

const sinTiempo = () => Object.assign(new Error("Zomatik tardó demasiado: no queda tiempo para seguir leyendo"), { codigo: "sin_respuesta" })
const formatoEn = (paso: string, m: string) => Object.assign(new Error(m), { codigo: "formato", paso })

/** El navegador, pero sin empezar un request si quedan menos de 15 s del presupuesto (como en `traerNp`). */
function conPresupuesto(nav: NavegadorNp, quedan: () => number): NavegadorNp {
  const antes = () => {
    if (quedan() < MARGEN_REQUEST_MS) throw sinTiempo()
  }
  return {
    get: async (ruta, op) => (antes(), nav.get(ruta, op)),
    post: async (ruta, cuerpo, tipo) => (antes(), nav.post(ruta, cuerpo, tipo)),
    sucursal: async (id) => (antes(), nav.sucursal(id)),
  }
}

/** La NP ya está en el sistema: sirve si está abierta y es de esta planta. */
async function usarExistente(sb: SB, fila: NpDB, planta: PlantaArido, plantas: Record<string, PlantaArido>, conPrecio: boolean): Promise<ResultadoTraerArido> {
  if (fila.estado !== "ok") return no("cerrada", MSJ_ARIDOS.cerrada)
  if (fila.plant_id !== planta.id) return no("otra_planta", MSJ_ARIDOS.otra_planta(plantas[fila.plant_id]?.name || "otra planta"))
  const np = await npAridoVista(sb, fila.id, conPrecio)
  if (!np) throw new Error("La NP de áridos no aparece")
  return { ok: true, yaEstaba: true, np, avisos: [] }
}

export async function traerNpArido(o: { numero: string; plantId: string; usuario: string; conPrecio: boolean; sb?: SB; dep?: DependenciasTraer }): Promise<ResultadoTraerArido> {
  const sb = o.sb ?? sbServicio()
  const dep = o.dep ?? DEPENDENCIAS_TRAER
  const ahora = dep.ahora ?? Date.now
  const esperar = dep.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const limite = ahora() + PRESUPUESTO_TRAER_MS

  // 1. El número (sin red)
  const t = numeroNpTipeado(o.numero)
  if (!t) return no("formato", MSJ_TRAER.formato)
  if (!esSerieRebucret(t.numero)) return no("otra_serie", MSJ_TRAER.otra_serie)

  // 2. La planta (la del diálogo) y su llave
  const { plantas, migracion } = await plantasAridos(sb)
  if (!migracion) return no("falta_migracion", MSJ_ARIDOS.falta_migracion)
  const planta = plantas[o.plantId]
  if (!planta) return no("datos", "La planta no existe.")
  if (!planta.aridos_activo) return no("apagada", MSJ_TRAER.apagada)

  // 3. ¿Ya está? (sin Zomatik)
  const numeros = t.comprobante ? [numeroCompleto(t.comprobante, t.numero)] : [numeroCompleto("15", t.numero), numeroCompleto("16", t.numero)]
  const { data: ya, error: eYa } = await sb.from("zomatik_np_arido").select(COLUMNAS_NP_ARIDO).in("numero", numeros)
  if (eYa) throw eYa
  const enSistema = (ya as unknown as NpDB[] | null) || []
  if (new Set(enSistema.map((x) => x.numero)).size > 1) return no("ambigua", MSJ_TRAER.ambigua)
  if (enSistema.length) return usarExistente(sb, enSistema.find((x) => x.estado === "ok") || enSistema[0], planta, plantas, o.conPrecio)

  // 4. El turno del robot (el mismo que la lectura nocturna, el robot de las NP y el traer de hormigón)
  const t0 = ahora()
  const quien = `aridos·${o.usuario}·${t0.toString(36)}`
  const tomar = () => sb.rpc("zomatik_robot_tomar", { p_quien: quien, p_segundos: 60 })
  let { data: turno, error: eT } = await tomar()
  if (eT) throw eT
  while (turno !== true && ahora() - t0 < ESPERA_TURNO_MS) {
    await esperar(ENTRE_INTENTOS_MS)
    ;({ data: turno, error: eT } = await tomar())
    if (eT) throw eT
  }
  if (turno !== true) return no("ocupado", MSJ_TRAER.ocupado)
  const latido = setInterval(() => {
    tomar().then(() => {}, () => {})
  }, RENOVAR_MS)
  ;(latido as { unref?: () => void }).unref?.()
  try {
    return await leerYRegistrar(sb, dep, { usuario: o.usuario, conPrecio: o.conPrecio, t, planta, plantas, quedan: () => limite - ahora() })
  } finally {
    clearInterval(latido)
    await sb.rpc("zomatik_robot_soltar", { p_quien: quien }).then(() => {}, () => {})
  }
}

/** Una falla al leer Zomatik (como `traerNp`): de entrada, red o sin tiempo → "zomatik"; lo que no se entiende →
 *  "no_se_entiende" (en Actividad, solo el paso: nunca el HTML, que tiene montos). Lo demás es nuestro: se tira. */
async function fallaZomatik(sb: SB, e: unknown, o: { usuario: string; plantId: string; ref: string }): Promise<ResultadoTraerArido> {
  const x = (e ?? {}) as { codigo?: unknown; paso?: unknown; largo?: unknown; message?: string; name?: string }
  if (esFallaDeAcceso(e) || x.name === "AbortError") return no("zomatik", MSJ_TRAER.zomatik)
  if (x.codigo === "formato") {
    await actividadNp(sb, {
      usuario: o.usuario, pedidoId: null, plantId: o.plantId, referencia: o.ref,
      detalle: { "Qué pasó": "Traer NP de áridos: no se entendió la NP", Paso: typeof x.paso === "string" ? x.paso : "?", Mensaje: x.message || "", ...(typeof x.largo === "number" ? { "Largo de la respuesta": x.largo } : {}) },
    })
    return no("no_se_entiende", MSJ_TRAER.no_se_entiende)
  }
  throw e
}

async function leerYRegistrar(
  sb: SB,
  dep: DependenciasTraer,
  o: { usuario: string; conPrecio: boolean; t: { numero: string; comprobante: "15" | "16" | null }; planta: PlantaArido; plantas: Record<string, PlantaArido>; quedan: () => number },
): Promise<ResultadoTraerArido> {
  const ref = `NP ${o.t.numero}`
  const antes = () => {
    if (o.quedan() < MARGEN_REQUEST_MS) throw sinTiempo()
  }
  // 5. Leer en Zomatik (solo lectura), con el precio de cada renglón
  const leer = async (): Promise<ResultadoTraerArido | { filaZ: FilaTraer; leida: Omit<NpLeidaArido, "fila"> }> => {
    antes()
    const filas = (await dep.robot.buscarNpPorNumero(conPresupuesto(await dep.navegadorLectura(), o.quedan), o.t)).filas
    if (!filas.length) return no("no_existe", MSJ_TRAER.no_existe)
    if (filas.length > 1) {
      if (new Set(filas.map((f) => comprobanteDeNumero(f.numero))).size > 1) return no("ambigua", MSJ_TRAER.ambigua)
      throw formatoEn("listado", `el listado trae ${filas.length} NP con el número ${o.t.numero}`)
    }
    const filaZ = filas[0]
    antes()
    const leida = (await dep.robot.leerNpParaTraer(conPresupuesto(await dep.navegadorLecturaNp(filaZ.codigo), o.quedan), { codigo: filaZ.codigo, numero: filaZ.numero, comprobante: comprobanteDeNumero(filaZ.numero) }, { conPrecio: true })) as Omit<NpLeidaArido, "fila">
    return { filaZ, leida }
  }
  let filaZ: FilaTraer
  let leida: Omit<NpLeidaArido, "fila">
  try {
    const r = await conLimite(leer(), o.quedan() - 2_000)
    if ("ok" in r) return r
    ;({ filaZ, leida } = r)
  } catch (e) {
    return fallaZomatik(sb, e, { usuario: o.usuario, plantId: o.planta.id, ref })
  }

  // 6. La planta del depósito de la NP
  const deLaNp = plantaDelDepositoNp(Object.values(o.plantas), leida.campos.deposito)
  if (!deLaNp) return no("deposito_sin_planta", MSJ_TRAER.deposito_sin_planta(leida.campos.depositoNombre || leida.campos.deposito || "sin depósito"))
  if (deLaNp.id !== o.planta.id) return no("otra_planta", MSJ_ARIDOS.otra_planta(deLaNp.name))
  const comprobante = comprobanteDeNumero(filaZ.numero)
  if (!comprobante) return fallaZomatik(sb, formatoEn("listado", "la fila del listado no dice NP ni NP2"), { usuario: o.usuario, plantId: o.planta.id, ref })
  const numero = numeroCompleto(comprobante, o.t.numero)

  // 7. ¿Ya está por su código de Zomatik? (alguien la trajo en el medio)
  const { data: porCodigo, error: eC } = await sb.from("zomatik_np_arido").select(COLUMNAS_NP_ARIDO).eq("zomatik_codigo", filaZ.codigo).maybeSingle()
  if (eC) throw eC
  if (porCodigo) return usarExistente(sb, porCodigo as unknown as NpDB, o.planta, o.plantas, o.conPrecio)

  // 8. Los controles
  const [mats, forms] = await Promise.all([
    sb.from("materials").select("id, name, tipo, zomatik_articulo_codigo").eq("plant_id", o.planta.id),
    sb.from("formulas").select("zomatik_articulo_codigo").not("zomatik_articulo_codigo", "is", null),
  ])
  if (mats.error) throw mats.error
  if (forms.error) throw forms.error
  const materiales = (mats.data as MaterialPlanta[] | null) || []
  const articulosHormigon = ((forms.data as { zomatik_articulo_codigo: number | null }[] | null) || []).map((f) => String(f.zomatik_articulo_codigo ?? ""))
  const ev = evaluarNpArido({ fila: filaZ, ...leida }, { materiales, plantaNombre: o.planta.name, articulosHormigon })
  if (!ev.ok) {
    if (ev.motivo === "sin_vincular") {
      // `enLaNp`: el material ya está vinculado con otro artículo de esta NP (no se ofrece: un material, un artículo)
      const deLaNp = new Set(leida.renglones.map((r) => String(r.codigoArticulo ?? "").trim()))
      const aridos = materiales
        .filter((m) => (TIPOS_ARIDO as readonly string[]).includes(String(m.tipo)))
        .map((m) => ({ id: m.id, name: m.name, enLaNp: m.zomatik_articulo_codigo !== null && deLaNp.has(String(m.zomatik_articulo_codigo)) }))
        .sort((a, b) => a.name.localeCompare(b.name))
      return no(ev.motivo, ev.error, { sinVincular: ev.sinVincular, materiales: aridos })
    }
    return no(ev.motivo, ev.error)
  }

  // 9. El cliente (si está en el sistema); si no, queda la razón social del listado
  const codCliente = Number(leida.campos.idcliente) || null
  let clientId: string | null = null
  if (codCliente) {
    const { data } = await sb.from("clients").select("id").eq("zomatik_codigo", codCliente).maybeSingle()
    clientId = (data as { id: string } | null)?.id ?? null
  }

  // 10. Registrar la NP y sus renglones (atómico; si otro la trajo en el mismo momento, devuelve esa)
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(leida.campos.fecha_entrega || "") ? leida.campos.fecha_entrega : null
  const { data: reg, error: eR } = await sb.rpc("zomatik_np_arido_registrar", {
    p: {
      plant_id: o.planta.id, client_id: clientId, cliente_zomatik: codCliente, cliente_nombre: filaZ.cliente || null, numero, zomatik_codigo: filaZ.codigo,
      tipo: ev.proyecto ? "proyecto" : "nueva", proyecto_codigo: ev.proyecto, fecha_zomatik: fecha, created_by: o.usuario,
      // Los remitos que ya tenía (fase 2: no son "a mano" de una salida). Sin leer los comprobantes: nulo (no se sabe)
      remitos_previos: leida.comprobantes ? leida.comprobantes.remitos.map((x) => x.numero) : null,
      renglones: ev.renglones.map((r) => ({ articulo_codigo: r.articuloCodigo, articulo_nombre: r.articuloNombre, material_id: r.material_id, toneladas: r.toneladas, precio_t: r.precio_t })),
    },
  })
  if (eR) throw eR
  const res = (reg ?? {}) as { id?: string; ya?: boolean }
  if (!res.id) throw new Error("No se pudo registrar la NP de áridos")
  if (res.ya) {
    const { data: otra, error: eO } = await sb.from("zomatik_np_arido").select(COLUMNAS_NP_ARIDO).eq("id", res.id).maybeSingle()
    if (eO) throw eO
    if (!otra) throw new Error("La NP de áridos no aparece")
    return usarExistente(sb, otra as unknown as NpDB, o.planta, o.plantas, o.conPrecio)
  }
  await actividadNp(sb, {
    usuario: o.usuario, action: "crear", pedidoId: null, plantId: o.planta.id, referencia: numero,
    detalle: {
      "Qué pasó": "NP de áridos traída de Zomatik", NP: numero, Cliente: filaZ.cliente || `código ${leida.campos.idcliente}`, Planta: o.planta.name,
      Materiales: ev.renglones.map((r) => `${r.material} ${tTxt(r.toneladas)} t`).join(" · "),
      ...(ev.proyecto ? { Proyecto: ev.proyecto } : {}),
    },
  })
  const np = await npAridoVista(sb, res.id, o.conPrecio)
  if (!np) throw new Error("La NP de áridos no aparece")
  return { ok: true, yaEstaba: false, np, avisos: ev.avisos }
}

// ---------------------------------------------------------------------------
// Vincular un material y cerrar una NP
// ---------------------------------------------------------------------------

export type ResultadoVincular =
  | { ok: true }
  /** `reemplaza`: el material ya tiene otro artículo. `en_otro`: el artículo ya está en otro material de la planta.
   *  Las dos piden confirmación explícita (y motivo): se repite con `reemplazar` / `mover`. */
  | { ok: false; error: string; status: number; motivo?: "reemplaza" | "en_otro" | "falta_motivo"; actual?: { codigo: number; nombre: string | null }; otro?: { id: string; name: string } }

/** El nombre de un artículo de áridos: el de la copia de Zomatik (`zomatik_articulos`) o, si no está (la línea 131 no se
 *  copia), el del último renglón de una NP de áridos traída con ese código. null si no se sabe. */
export async function nombresArticulos(sb: SB, codigos: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  const cs = [...new Set(codigos.filter((c) => Number.isInteger(c) && c > 0))]
  if (!cs.length) return out
  const { data: za } = await sb.from("zomatik_articulos").select("codigo, nombre").in("codigo", cs)
  for (const a of (za as { codigo: number; nombre: string | null }[] | null) || []) if (a.nombre) out.set(Number(a.codigo), a.nombre)
  const faltan = cs.filter((c) => !out.has(c))
  if (faltan.length) {
    const { data: rg } = await sb.from("zomatik_np_arido_renglon").select("articulo_codigo, articulo_nombre").in("articulo_codigo", faltan)
    for (const r of (rg as { articulo_codigo: number; articulo_nombre: string }[] | null) || []) if (r.articulo_nombre && !out.has(Number(r.articulo_codigo))) out.set(Number(r.articulo_codigo), r.articulo_nombre)
  }
  return out
}

export type VinculoMaterial = { id: string; name: string; tipo: string; zomatik_articulo_codigo: number | null; articulo_nombre: string | null; sugerido: number | null }

/** Los áridos de la planta con su artículo de Zomatik (para Materias Primas). Sin la migración: `migracion` false. */
export async function vinculosDePlanta(o: { plantId: string; sb?: SB }): Promise<{ migracion: boolean; materiales: VinculoMaterial[] }> {
  const sb = o.sb ?? sbServicio()
  const { data, error } = await sb.from("materials").select("id, name, tipo, zomatik_articulo_codigo").eq("plant_id", o.plantId)
  if (error) {
    if (faltaMigracionAridos(error) || (error as { code?: string }).code === "42703") return { migracion: false, materiales: [] }
    throw error
  }
  const mats = ((data as MaterialPlanta[] | null) || []).filter((m) => (TIPOS_ARIDO as readonly string[]).includes(String(m.tipo)))
  const nombres = await nombresArticulos(sb, mats.map((m) => Number(m.zomatik_articulo_codigo)))
  return {
    migracion: true,
    materiales: mats
      .map((m) => ({
        id: m.id, name: m.name, tipo: String(m.tipo), zomatik_articulo_codigo: m.zomatik_articulo_codigo ?? null,
        articulo_nombre: m.zomatik_articulo_codigo ? nombres.get(Number(m.zomatik_articulo_codigo)) ?? null : null, sugerido: sugerenciaArticulo(m.name),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  }
}

const conNombre = (codigo: number, nombre: string | null | undefined) => `${codigo}${nombre ? ` (${nombre})` : ""}`

/**
 * Material de la planta ↔ artículo de Zomatik. `articuloCodigo` null = quitar el vínculo. Nunca pisa sin aviso: si el
 * material ya tiene otro artículo pide `reemplazar`; si el artículo ya está en otro material de la planta pide `mover`
 * (se lo saca al otro y se lo pone a este). Quitar, reemplazar o mover piden motivo (va a Actividad).
 */
export async function vincularMaterial(o: {
  materialId: string; plantId: string; articuloCodigo: number | null; usuario: string
  reemplazar?: boolean; mover?: boolean; motivo?: string | null; sb?: SB
}): Promise<ResultadoVincular> {
  const sb = o.sb ?? sbServicio()
  const codigo = o.articuloCodigo
  if (codigo !== null && (!Number.isInteger(codigo) || codigo <= 0 || codigo > 2_000_000_000)) return { ok: false, error: "El código del artículo no es válido.", status: 400 }
  const motivo = String(o.motivo ?? "").trim()
  const conMotivo = motivo.replace(/\s+/g, "").length >= 5
  const { data: m, error } = await sb.from("materials").select("id, name, plant_id, tipo, zomatik_articulo_codigo").eq("id", o.materialId).maybeSingle()
  if (error) throw error
  const mat = m as (MaterialPlanta & { plant_id: string | null }) | null
  if (!mat || mat.plant_id !== o.plantId) return { ok: false, error: "El material no es de esta planta.", status: 400 }
  if (!(TIPOS_ARIDO as readonly string[]).includes(String(mat.tipo))) return { ok: false, error: "Solo se vinculan arenas y piedras.", status: 400 }
  const antes = mat.zomatik_articulo_codigo ?? null
  if (antes === codigo) return { ok: true }
  const faltaMotivo = (): ResultadoVincular => ({ ok: false, error: "Escribí el motivo (al menos 5 letras).", status: 400, motivo: "falta_motivo" })

  // Quitar
  if (codigo === null) {
    if (!conMotivo) return faltaMotivo()
    const { error: eQ } = await sb.from("materials").update({ zomatik_articulo_codigo: null } as never).eq("id", mat.id)
    if (eQ) throw eQ
    await actividadNp(sb, {
      usuario: o.usuario, action: "editar", pedidoId: null, plantId: o.plantId, referencia: mat.name,
      detalle: { "Qué pasó": "Material desvinculado de Zomatik", Material: mat.name, Antes: antes, Motivo: motivo },
    })
    return { ok: true }
  }

  const nombres = await nombresArticulos(sb, [codigo, ...(antes ? [antes] : [])])
  // El material ya tiene otro artículo: confirmación explícita
  if (antes !== null && !o.reemplazar)
    return {
      ok: false, status: 409, motivo: "reemplaza", actual: { codigo: antes, nombre: nombres.get(antes) ?? null },
      error: MSJ_ARIDOS.vinculo_reemplaza(mat.name, conNombre(antes, nombres.get(antes)), conNombre(codigo, nombres.get(codigo))),
    }
  // El artículo ya está en otro material de la planta: ofrecer pasarlo
  const { data: otros, error: eO } = await sb.from("materials").select("id, name, plant_id, zomatik_articulo_codigo").eq("plant_id", o.plantId).eq("zomatik_articulo_codigo", codigo)
  if (eO) throw eO
  const otro = ((otros as { id: string; name: string }[] | null) || []).find((x) => x.id !== mat.id) ?? null
  if (otro && !o.mover)
    return { ok: false, status: 409, motivo: "en_otro", otro: { id: otro.id, name: otro.name }, error: MSJ_ARIDOS.vinculo_en_otro(conNombre(codigo, nombres.get(codigo)), otro.name, mat.name) }
  if ((antes !== null || otro) && !conMotivo) return faltaMotivo()

  if (otro) {
    const { error: eS } = await sb.from("materials").update({ zomatik_articulo_codigo: null } as never).eq("id", otro.id)
    if (eS) throw eS
  }
  const { error: eU } = await sb.from("materials").update({ zomatik_articulo_codigo: codigo } as never).eq("id", mat.id)
  if (eU) {
    // Se devuelve el artículo al otro material (no queda nadie sin vínculo a medias)
    if (otro) await sb.from("materials").update({ zomatik_articulo_codigo: codigo } as never).eq("id", otro.id).then(() => {}, () => {})
    if ((eU as { code?: string }).code === "23505") return { ok: false, error: MSJ_ARIDOS.vinculo_repetido, status: 409 }
    throw eU
  }
  await actividadNp(sb, {
    usuario: o.usuario, action: "editar", pedidoId: null, plantId: o.plantId, referencia: mat.name,
    detalle: {
      "Qué pasó": "Material vinculado con Zomatik", Material: mat.name, "Artículo de Zomatik": conNombre(codigo, nombres.get(codigo)),
      ...(antes !== null ? { Antes: conNombre(antes, nombres.get(antes)) } : {}),
      ...(otro ? { "Se lo sacó a": otro.name } : {}),
      ...(conMotivo ? { Motivo: motivo } : {}),
    },
  })
  return { ok: true }
}

export async function cerrarNpArido(o: { npId: string; motivo: string; usuario: string; sb?: SB }): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const sb = o.sb ?? sbServicio()
  const { data, error } = await sb.from("zomatik_np_arido").select(COLUMNAS_NP_ARIDO).eq("id", o.npId).maybeSingle()
  if (error) throw error
  const np = data as unknown as NpDB | null
  if (!np) return { ok: false, error: "La NP no existe. Actualizá la pantalla.", status: 404 }
  if (np.estado !== "ok") return { ok: false, error: MSJ_ARIDOS.cerrada, status: 409 }
  const { data: tocadas, error: eU } = await sb
    .from("zomatik_np_arido")
    .update({ estado: "cerrada", cerrada_por: o.usuario, cerrada_at: new Date().toISOString(), cerrada_motivo: o.motivo, updated_at: new Date().toISOString() } as never)
    .eq("id", np.id)
    .eq("estado", "ok")
    .select("id")
  if (eU) throw eU
  if (!((tocadas as { id: string }[] | null) || []).length) return { ok: false, error: MSJ_ARIDOS.cerrada, status: 409 }
  await actividadNp(sb, {
    usuario: o.usuario, action: "editar", pedidoId: null, plantId: np.plant_id, referencia: np.numero,
    detalle: { "Qué pasó": "NP de áridos cerrada (no se entrega más)", NP: np.numero, Motivo: o.motivo },
  })
  return { ok: true }
}

// ---------------------------------------------------------------------------
// La salida, su anulación y «Ya está remitido a mano» (08/12): por el servidor, nunca desde el navegador
// ---------------------------------------------------------------------------
//
// En producción no existen las funciones rebucret_* (la migración de seguridad 202611241900 no está aplicada): las
// funciones de la base son SOLO de la clave de servicio y el permiso lo controla la ruta (exigirSesion + puedeCon). El
// usuario y si es gerencial los pone el servidor con la sesión, nunca los manda el navegador.

export type ResultadoRpcArido<T> = { ok: true; data: T } | { ok: false; error: string; status: number; supera?: boolean }

/** Un RAISE EXCEPTION de la función (P0001: el texto es para la persona) → 422 con ese texto; 42501 → 403; falta la
 *  migración → 409. Lo demás es nuestro: se tira (500). */
function errorRpc(e: { code?: string; message?: string }): { ok: false; error: string; status: number; supera?: boolean } {
  const m = String(e.message || "")
  if (faltaMigracionAridos(e) || e.code === "PGRST202" || e.code === "42883") return { ok: false, error: MSJ_ARIDOS.falta_migracion, status: 409 }
  if (e.code === "42501") return { ok: false, error: m, status: 403 }
  if (e.code === "P0001") return m.includes("SUPERA_NP") ? { ok: false, error: m, status: 409, supera: true } : { ok: false, error: m, status: 422 }
  throw Object.assign(new Error(m || "Falló la base"), { code: e.code })
}

export type EntradaSalidaArido = {
  np_id: string; plant_id: string; fecha: string; patente: string; notes: string; created_by: string
  supera_confirmado: boolean; renglones: { renglon_id: string; toneladas: number }[]
}

const UUID_RE = /^[0-9a-f-]{36}$/i

/** Lo que manda la pantalla para registrar una salida: controlado y recortado (null si no sirve). */
export function entradaSalidaArido(body: unknown): EntradaSalidaArido | null {
  const b = (body ?? {}) as Record<string, unknown>
  const txt = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "")
  const rs = Array.isArray(b.renglones) ? b.renglones : null
  if (!UUID_RE.test(String(b.np_id ?? "")) || !UUID_RE.test(String(b.plant_id ?? "")) || !/^\d{4}-\d{2}-\d{2}$/.test(String(b.fecha ?? ""))) return null
  if (!rs || !rs.length || rs.length > 10) return null
  const renglones = rs.map((x) => ({ renglon_id: String((x as Record<string, unknown>)?.renglon_id ?? ""), toneladas: Number((x as Record<string, unknown>)?.toneladas) }))
  if (renglones.some((x) => !UUID_RE.test(x.renglon_id) || !Number.isFinite(x.toneladas))) return null
  return {
    np_id: String(b.np_id), plant_id: String(b.plant_id), fecha: String(b.fecha), patente: txt(b.patente, 20), notes: txt(b.notes, 1000),
    created_by: txt(b.created_by, 100), supera_confirmado: b.supera_confirmado === true, renglones,
  }
}

export async function registrarSalidaArido(o: { entrada: EntradaSalidaArido; usuario: string; sb?: SB }): Promise<ResultadoRpcArido<{ salida_id: string | null; withdrawal_id: string | null; supera: boolean; remitir: boolean }>> {
  const sb = o.sb ?? sbServicio()
  const { data, error } = await sb.rpc("registrar_salida_arido" as never, { p: { ...o.entrada, usuario: o.usuario } } as never)
  if (error) return errorRpc(error as { code?: string; message?: string })
  const d = (data ?? {}) as { salida_id?: string; withdrawal_id?: string; supera?: boolean; remitir?: boolean }
  return { ok: true, data: { salida_id: d.salida_id ?? null, withdrawal_id: d.withdrawal_id ?? null, supera: d.supera === true, remitir: d.remitir === true } }
}

export async function anularSalidaAridoServidor(o: { salidaId: string; motivo: string; confirmadoSinRemito: boolean; usuario: string; gerencial: boolean; sb?: SB }): Promise<ResultadoRpcArido<{ sin_devolver: string[] }>> {
  const sb = o.sb ?? sbServicio()
  const { data, error } = await sb.rpc("anular_salida_arido" as never, {
    p: { salida_id: o.salidaId, motivo: o.motivo, usuario: o.usuario, ...(o.confirmadoSinRemito ? { confirmado_sin_remito: true } : {}), gerencial: o.gerencial },
  } as never)
  if (error) return errorRpc(error as { code?: string; message?: string })
  const sin = (data as { sin_devolver?: unknown } | null)?.sin_devolver
  return { ok: true, data: { sin_devolver: Array.isArray(sin) ? sin.map(String) : [] } }
}

/** El remito tipeado ya está en otra salida de la misma NP (auditoría 10/12): se pide confirmar antes de guardarlo. */
export const msjRemitoEnOtraSalida = (numero: string, fechas: string[]) =>
  `El remito ${numero} ya está en ${fechas.length === 1 ? "otra salida" : `${fechas.length} salidas`} de esta NP (${fechas.join(", ")}). Si es el mismo remito para las dos, confirmá; si no, revisá el número.`
const ddmmIso = (f: string | null | undefined) => (f && /^\d{4}-\d{2}-\d{2}/.test(f) ? `${f.slice(8, 10)}/${f.slice(5, 7)}` : "sin fecha")

export async function remitoAridoAManoServidor(o: { salidaId: string; numero: string; motivo: string; usuario: string; gerencial: boolean; confirmarRepetido?: boolean; sb?: SB }): Promise<ResultadoRpcArido<{ remito: string | null }> | { ok: false; error: string; status: number; repetido: true }> {
  const sb = o.sb ?? sbServicio()
  // ¿El número ya está en otra salida de la misma NP? (el mismo remito puede cubrir dos camiones, pero casi siempre es
  // un error de tipeo): se avisa y se pide confirmar. Mismo formato que guarda la base (mayúsculas, un espacio)
  if (!o.confirmarRepetido && o.gerencial) {
    const numero = o.numero.trim().toUpperCase().replace(/\s+/g, " ")
    const { data: sal, error: e1 } = await sb.from("zomatik_np_arido_salida").select("id, np_id").eq("id", o.salidaId).maybeSingle()
    if (e1) throw e1
    const npId = (sal as { np_id?: string } | null)?.np_id
    if (npId) {
      const { data: otras, error: e2 } = await sb.from("zomatik_np_arido_salida").select("id, fecha, remito_numero, anulada_at").eq("np_id", npId)
      if (e2) throw e2
      const con = ((otras as { id: string; fecha: string | null; remito_numero: string | null; anulada_at: string | null }[] | null) || [])
        .filter((x) => x.id !== o.salidaId && !x.anulada_at && String(x.remito_numero || "").split(",").map((n) => n.trim().toUpperCase().replace(/\s+/g, " ")).includes(numero))
      if (con.length) return { ok: false, error: msjRemitoEnOtraSalida(numero, con.map((x) => ddmmIso(x.fecha))), status: 409, repetido: true }
    }
  }
  const { data, error } = await sb.rpc("remito_arido_a_mano" as never, { p: { salida_id: o.salidaId, numero: o.numero, motivo: o.motivo, usuario: o.usuario, gerencial: o.gerencial } } as never)
  if (error) return errorRpc(error as { code?: string; message?: string })
  return { ok: true, data: { remito: (data as { remito?: string } | null)?.remito ?? null } }
}
