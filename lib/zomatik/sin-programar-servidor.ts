/**
 * NP sin programar (08/12/2026, docs/specs/2026-12-08-np-sin-programar.md): el lado del servidor (SOLO rutas de app/api y
 * np-servidor.ts). Sin Zomatik: la NP la genera el robot de siempre (`procesarNp`), sin pedido.
 *
 *   haySinProgramar         ¿está la migración 202612081500? (se prueba la tabla; 5 min de memoria). Sin ella nada cambia.
 *   hayBombeoSinProgramar   ¿están las columnas del bombeo (202612091200)? Sin ellas, la NP sin programar va sin bombeo.
 *   hayPreciosItemsSinProgramar  ¿están las columnas de los precios por renglón (202612091600)? Sin ellas, solo el del
 *                           hormigón; si igual llegan precios de renglón, no se genera la NP (D5 de np-sp-precio-items).
 *   crearSinProgramar       valida, frena si el cliente ya tiene NP con saldo del mismo hormigón (D7) y crea la NP
 *                           pendiente con su fila de datos (`zomatik_np_crear_sin_programar`, una transacción).
 *   npsSinProgramar         la sección «NP sin programar» de Programación (D12). Sin precio.
 *   datosSinProgramar       los datos para precargar (sin precio), por NP.
 *   datosParaRobotSinProgramar  obra, fibra y R/X para el robot.
 *   anularSinProgramar      «Anular» antes de que salga en Zomatik (D14).
 *   rehacerSinProgramar     «Generar otra» de una NP para revisar (D15): en una transacción la anula y crea otra con
 *                           lo que le quedaba libre y los mismos datos.
 *
 * El precio vive solo en `zomatik_np_sin_programar` (service_role) y en Actividad (gerenciales). Nunca sale en estas
 * respuestas: lo lee el robot con `precioDeNp` (precio-servidor.ts).
 */
import { sbServicio } from "@/lib/auth/servidor"
import { PASOS_GRABADA, PREFIJO_SIN_PROGRAMAR, comprobanteDeNumero, esNpSinProgramar, hoyAR, marcaSinProgramar, textoPrecio } from "@/lib/zomatik/np"
import {
  MSJ_SIN_PROGRAMAR, anulableSinProgramar, entraEnSinProgramar, fechaParaZomatik, ultimoMovimiento, validarSinProgramar,
  type DatosSinProgramarPublico,
} from "@/lib/zomatik/sin-programar"
import { motivoDescarteValido } from "@/lib/zomatik/np-aviso-saldo"
import { preciosSinProgramar, type PreciosSinProgramar } from "@/lib/zomatik/precio-servidor"
import { COLUMNAS_NP, actividadNp, bombeoDe, fibraDe, npsConSaldo, plantasNp, saldosDe, validarProyecto, type FilaNpDB, type NpSaldo } from "@/lib/zomatik/np-servidor"
import { bombeoDelPedido, llevaBombeo, textoBombas, textoBombeo, type PreciosItems } from "@/lib/bombeo"

type SB = ReturnType<typeof sbServicio>

const TABLA = "zomatik_np_sin_programar"
const COLUMNAS_PUBLICAS =
  "np_id, plant_id, client_id, construction_site_id, formula_id, m3, remito_tipo, tipo, proyecto_codigo, fiber_kg_per_m3, metodo_descarga, bomba_la_pone, bomba_empresa_id, observations, fecha_tentativa, descarte_motivo, created_by, created_at"
/** El bombeo de la NP sin programar (spec 2026-12-09): solo con la migración 202612091200. */
const COLUMNAS_BOMBEO = "bomba_tipo, bomba_unidades, bomba_m3"

/** ¿El error es que falta la migración? Solo por el código (tabla, columna o función que no existe), nunca por el texto. */
export const faltaSinProgramar = (e: unknown) => /^(42P01|42703|42883|PGRST20[0-9])$/.test(String((e as { code?: string } | null)?.code || ""))

const MEMORIA_MS = 5 * 60_000
let memoria: { valor: boolean; hasta: number } | null = null
let memoriaBombeo: { hasta: number } | null = null
let memoriaPrecios: { hasta: number } | null = null
/** Para las pruebas: olvida lo que se sabía de las migraciones. */
export const olvidarSinProgramar = () => {
  memoria = null
  memoriaBombeo = null
  memoriaPrecios = null
}

/** ¿Está la migración de la NP sin programar? Se lee la tabla sin filas y se recuerda 5 min (D17). */
export async function haySinProgramar(sb: SB): Promise<boolean> {
  if (memoria && memoria.hasta > Date.now()) return memoria.valor
  const { error } = await sb.from(TABLA).select("np_id").limit(0)
  if (error && !faltaSinProgramar(error)) {
    // Otro error (red, base): no se recuerda; por ahora, como si no estuviera
    console.error("[zomatik-np] probar zomatik_np_sin_programar", (error as { message?: string })?.message)
    return false
  }
  memoria = { valor: !error, hasta: Date.now() + MEMORIA_MS }
  return !error
}

/**
 * ¿Están las columnas del bombeo en la tabla (migración 202612091200, spec 2026-12-09 7.2)? Se leen sin filas. Solo se
 * recuerda (5 min) que SÍ están: si no están (42703, PGRST204 o sin la tabla), se vuelve a mirar la próxima vez, así
 * apenas se aplica la migración la NP sin programar ya guarda el bombeo. Sin ellas: false, la NP va sin bombeo. Otro
 * error de la base: se lanza (no se puede saber si van).
 */
export async function hayBombeoSinProgramar(sb: SB): Promise<boolean> {
  if (memoriaBombeo && memoriaBombeo.hasta > Date.now()) return true
  const { error } = await sb.from(TABLA).select("bomba_tipo").limit(0)
  if (error) {
    if (faltaSinProgramar(error)) return false
    // Otro error (red, base): se corta (auditoría 10/12). Antes daba «no están» y la NP salía a Zomatik sin el bombeo
    // (el robot) o se descartaba lo cargado y la pantalla decía «Listo»; así el robot la reintenta y la pantalla avisa
    throw error
  }
  memoriaBombeo = { hasta: Date.now() + MEMORIA_MS }
  return true
}

/**
 * ¿Están las columnas de los precios por renglón (migración 202612091600, spec 2026-12-09-np-sp-precio-items)? Como
 * `hayBombeoSinProgramar`: solo se recuerda el «sí» (5 min).
 */
export async function hayPreciosItemsSinProgramar(sb: SB): Promise<boolean> {
  if (memoriaPrecios && memoriaPrecios.hasta > Date.now()) return true
  const { error } = await sb.from(TABLA).select("precio_bomba").limit(0)
  if (error) {
    if (faltaSinProgramar(error)) return false
    // Otro error (red, base): se corta (auditoría 10/12). Antes daba «no están» y la NP salía a Zomatik sin los precios por renglón
    // (el robot) o se descartaba lo cargado y la pantalla decía «Listo»; así el robot la reintenta y la pantalla avisa
    throw error
  }
  memoriaPrecios = { hasta: Date.now() + MEMORIA_MS }
  return true
}

/** D5: llegan precios de renglón pero la base no tiene dónde guardarlos: no se genera la NP (saldría a lista sin aviso). */
export const MSJ_SIN_MIGRACION_PRECIOS = "Falta la migración de precios por renglón: no se generó la NP."

/** «NP sin programar abcd1234» (Actividad y mails). */
export const refSinProgramar = (npId: string) => `NP sin programar ${String(npId).replace(/-/g, "").slice(0, 8)}`

type FilaDatos = DatosSinProgramarPublico & { np_id: string }

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v))
function publico(f: Record<string, unknown>): FilaDatos {
  return {
    np_id: String(f.np_id), plant_id: String(f.plant_id), client_id: String(f.client_id), construction_site_id: (f.construction_site_id as string | null) ?? null,
    formula_id: String(f.formula_id), m3: Number(f.m3), remito_tipo: f.remito_tipo === "X" ? "X" : "R", tipo: f.tipo === "proyecto" ? "proyecto" : "nueva",
    proyecto_codigo: num(f.proyecto_codigo), fiber_kg_per_m3: num(f.fiber_kg_per_m3), metodo_descarga: (f.metodo_descarga as "bomba" | "directo" | null) ?? null,
    bomba_la_pone: (f.bomba_la_pone as "rebucret" | "cliente" | null) ?? null, bomba_empresa_id: (f.bomba_empresa_id as string | null) ?? null,
    bomba_tipo: f.bomba_tipo === "arrastre" || f.bomba_tipo === "pluma" ? f.bomba_tipo : null, bomba_unidades: num(f.bomba_unidades), bomba_m3: num(f.bomba_m3),
    observations: (f.observations as string | null) ?? null, fecha_tentativa: f.fecha_tentativa ? String(f.fecha_tentativa).slice(0, 10) : null,
    created_by: String(f.created_by ?? ""), created_at: String(f.created_at ?? ""), descarte_motivo: (f.descarte_motivo as string | null) ?? null,
  }
}

/** Los datos para precargar (sin precio) de esas NP. Sin la migración: vacío. Sin las columnas del bombeo: sin bombeo. */
export async function datosSinProgramar(sb: SB, npIds: string[]): Promise<Map<string, DatosSinProgramarPublico>> {
  const out = new Map<string, DatosSinProgramarPublico>()
  const ids = [...new Set(npIds.filter(Boolean))]
  if (!ids.length) return out
  const cols = (await hayBombeoSinProgramar(sb)) ? `${COLUMNAS_PUBLICAS}, ${COLUMNAS_BOMBEO}` : COLUMNAS_PUBLICAS
  const { data, error } = await sb.from(TABLA).select(cols).in("np_id", ids)
  if (error) {
    if (faltaSinProgramar(error)) return out
    throw error
  }
  for (const f of (data as unknown as Record<string, unknown>[]) || []) {
    const { np_id, ...resto } = publico(f)
    out.set(np_id, resto)
  }
  return out
}

/** Obra, fibra y R/X de una NP sin programar para el robot (el precio lo lee `precioDeNp`). null si no hay fila. */
export async function datosParaRobotSinProgramar(sb: SB, npId: string): Promise<{ datos: DatosSinProgramarPublico; obra: { name?: string; address?: string | null; localidad?: string | null } | null } | null> {
  const d = (await datosSinProgramar(sb, [npId])).get(npId)
  if (!d) return null
  const { data: o } = d.construction_site_id ? await sb.from("construction_sites").select("name, address, localidad").eq("id", d.construction_site_id).maybeSingle() : { data: null }
  return { datos: d, obra: (o as { name?: string; address?: string | null; localidad?: string | null } | null) ?? null }
}

export type ResultadoCrear =
  | { estado: "ok"; np_id: string; yaEstaba: boolean }
  | { estado: "sin_migracion" }
  /** D5 de np-sp-precio-items: llegaron precios de renglón y la tabla no tiene sus columnas. No se creó nada. */
  | { estado: "sin_migracion_precios"; error: string }
  | { estado: "error"; error: string }
  /** D7: el cliente ya tiene NP con saldo del mismo hormigón, planta y R/X (sin montos). */
  | { estado: "freno"; error: string; saldo: { id: string; numero: string | null; libre: number }[] }

const UUID = /^[0-9a-f-]{36}$/i
const m3t = (n: number) => String(Math.round(Number(n) * 1000) / 1000).replace(".", ",")

/**
 * Genera una NP sin programar (pendiente; el robot la toma después). `id` lo manda la pantalla, uno por apertura del
 * diálogo: un doble clic devuelve la misma NP. `precio`: solo cuenta con `puedePrecio` (si no, se ignora); null = lista.
 * `descarte`: «Generar igual» con motivo cuando el cliente ya tiene NP con saldo del mismo hormigón (D7).
 */
export async function crearSinProgramar(o: {
  sb?: SB; datos: unknown; id: string; usuario: string; usuarioId?: string | null; puedePrecio: boolean; precio?: number | null; descarte?: { motivo: string } | null
  /** Precios por renglón (m³ bombeados, bomba, fibra; spec 2026-12-09-np-sp-precio-items). Solo cuentan con `puedePrecio`. */
  preciosItems?: PreciosItems | null
}): Promise<ResultadoCrear> {
  const sb = o.sb ?? sbServicio()
  if (!(await haySinProgramar(sb))) return { estado: "sin_migracion" }
  if (!UUID.test(o.id || "")) return { estado: "error", error: "Faltan datos" }
  // Doble clic: la NP ya existe con ese id
  const { data: ya, error: eYa } = await sb.from("zomatik_np").select("id, marca").eq("id", o.id).maybeSingle()
  if (eYa) throw eYa
  if (ya) return esNpSinProgramar((ya as { marca: string }).marca) ? { estado: "ok", np_id: o.id, yaEstaba: true } : { estado: "error", error: "Faltan datos" }

  const b = (o.datos && typeof o.datos === "object" ? o.datos : {}) as Record<string, unknown>
  const fid = typeof b.formula_id === "string" && UUID.test(b.formula_id) ? b.formula_id : null
  const { data: f, error: ef } = fid ? await sb.from("formulas").select("id, code, plant_id, zomatik_articulo_codigo").eq("id", fid).maybeSingle() : { data: null, error: null }
  if (ef) throw ef
  const formula = f as { id: string; code: string; plant_id: string | null; zomatik_articulo_codigo: number | null } | null
  const hoy = hoyAR()
  const v = validarSinProgramar(o.datos, { hoy, formulaPlanta: formula?.plant_id ?? null, conBombeo: await hayBombeoSinProgramar(sb) })
  if (!v.ok) return { estado: "error", error: v.error }
  const d = v.datos

  const planta = (await plantasNp(sb))[d.plant_id]
  if (!planta?.zomatik_np_activo) return { estado: "error", error: MSJ_SIN_PROGRAMAR.apagada }
  const { data: c, error: ec } = await sb.from("clients").select("id, name, zomatik_codigo").eq("id", d.client_id).maybeSingle()
  if (ec) throw ec
  const cliente = c as { id: string; name: string; zomatik_codigo: number | null } | null
  if (!cliente) return { estado: "error", error: "Ese cliente no existe." }
  const faltan = [!cliente.zomatik_codigo && `el cliente «${cliente.name}»`, !formula?.zomatik_articulo_codigo && `la fórmula «${formula?.code || ""}»`].filter(Boolean)
  if (faltan.length) return { estado: "error", error: `Falta vincular con Zomatik ${faltan.join(" y ")}: sin eso la NP no sale.` }
  if (d.construction_site_id) {
    const { data: obra, error: eo } = await sb.from("construction_sites").select("id, client_id").eq("id", d.construction_site_id).maybeSingle()
    if (eo) throw eo
    if (!obra || (obra as { client_id: string }).client_id !== d.client_id) return { estado: "error", error: "Esa obra es de otro cliente." }
  }
  if (d.tipo === "proyecto" && d.proyecto_codigo) {
    const mal = await validarProyecto(sb, d.client_id, d.proyecto_codigo)
    if (mal) return { estado: "error", error: mal }
  }

  // D7: NP con saldo del mismo cliente, artículo, planta y R/X → «Generar igual» con motivo
  const conSaldo = (await npsConSaldo({ sb, clientId: d.client_id, formulaId: d.formula_id, plantId: d.plant_id }))
    .filter((x) => x.libre > 0.001 && (!x.remito || x.remito === d.remito_tipo) && (d.tipo !== "proyecto" || x.proyecto_codigo === d.proyecto_codigo))
  // …y las NP sin programar del mismo hormigón que todavía se están generando (pendiente o generando)
  const { data: enCurso, error: eEc } = await sb.from("zomatik_np").select("id, m3, marca, tipo, proyecto_codigo").like("marca", `${PREFIJO_SIN_PROGRAMAR}%`).is("scheduled_dispatch_id", null).neq("id", o.id)
    .eq("client_id", d.client_id).eq("formula_id", d.formula_id).eq("plant_id", d.plant_id).in("estado", ["pendiente", "generando"])
  if (eEc) throw eEc
  const ec0 = ((enCurso as { id: string; m3: number; marca: string; tipo: string; proyecto_codigo: number | null }[] | null) || []).filter((x) => esNpSinProgramar(x.marca))
  const datosEc = await datosSinProgramar(sb, ec0.map((x) => x.id))
  const generandose = ec0.filter((x) => datosEc.get(x.id)?.remito_tipo === d.remito_tipo && (d.tipo !== "proyecto" || x.proyecto_codigo === d.proyecto_codigo))
  const frenan = [...conSaldo.map((x) => ({ id: x.id, numero: x.numero, libre: x.libre })), ...generandose.map((x) => ({ id: x.id, numero: null, libre: Number(x.m3) }))]
  const descarte = o.descarte && motivoDescarteValido(o.descarte.motivo) ? { motivo: String(o.descarte.motivo).trim(), np_ids: frenan.map((x) => x.id) } : null
  if (frenan.length && !descarte) {
    const lista = frenan.map((x) => (x.numero ? `${x.numero} (${m3t(x.libre)} m³)` : `una NP sin programar generándose (${m3t(x.libre)} m³)`)).join(", ")
    return { estado: "freno", error: MSJ_SIN_PROGRAMAR.freno(lista), saldo: frenan }
  }

  // Precios por renglón (spec 2026-12-09-np-sp-precio-items): solo con «Precio en la NP». D5: sin las columnas, si
  // llegan precios de renglón no se genera (la NP saldría a lista sin aviso); sin precios de renglón, como siempre
  const items = o.puedePrecio ? o.preciosItems || {} : {}
  const conItems = Object.values(items).some((v) => v !== null && v !== undefined)
  const hayItems = await hayPreciosItemsSinProgramar(sb)
  if (conItems && !hayItems) return { estado: "sin_migracion_precios", error: MSJ_SIN_MIGRACION_PRECIOS }

  // Precio (D6): solo con «Precio en la NP» y en una NP nueva (la de proyecto sale con el precio del proyecto). Los de
  // renglón, solo de lo que va a la NP (D8): bombeo con la llave y cantidad, fibra con la llave y kg/m³
  const bo = bombeoDe(planta)
  const bom = bombeoDelPedido({ ...d, quantity_m3: d.m3 })
  const pluma = d.bomba_tipo === "pluma"
  const fib = fibraDe(planta)
  const va = {
    bombeo_m3: d.tipo === "nueva" && !!bo && llevaBombeo(d) && !!bom && bom.m3 > 0 && (!pluma || !!bo.plumaArticulo),
    bomba: d.tipo === "nueva" && !!bo && llevaBombeo(d) && !!bom && (pluma ? bom.pluma > 0 && !!bo.plumaArticulo : bom.unidades > 0),
    fibra_kg: d.tipo === "nueva" && !!fib && Number(d.fiber_kg_per_m3) > 0,
  }
  const sinPrecios: PreciosSinProgramar = { precio_m3: null, lista_codigo: null, precio_lista_m3: null, precio_bombeo_m3: null, precio_bomba: null, precio_fibra_kg: null, listas: { bombeo_m3: null, bomba: null, fibra_kg: null } }
  const precios = o.puedePrecio && d.tipo === "nueva" && (o.precio !== undefined || conItems)
    ? await preciosSinProgramar(sb, {
        precio: o.precio ?? null, items, formulaId: d.formula_id, remito: d.remito_tipo, va,
        fibraArticulo: fib?.articulo ?? null, bombeoArticulos: bo ? { m3: bo.m3Articulo, bomba: pluma ? bo.plumaArticulo : bo.arrastreArticulo } : null,
      })
    : sinPrecios
  const { listas, precio_bombeo_m3, precio_bomba, precio_fibra_kg, ...precio } = precios
  // Las columnas de los precios por renglón solo con la migración (sin ella la función las ignoraría)
  const preciosItem = hayItems ? { precio_bombeo_m3, precio_bomba, precio_fibra_kg } : {}

  const p = {
    id: o.id, marca: marcaSinProgramar(o.id), fecha: fechaParaZomatik(d.fecha_tentativa, hoy), vendedor_usuario_id: o.usuarioId ?? null,
    created_by: o.usuario, created_by_id: o.usuarioId ?? null,
    ...d, ...precio, ...preciosItem,
    descarte_motivo: descarte && frenan.length ? descarte.motivo : null,
    descarte_np_ids: descarte && frenan.length ? descarte.np_ids : null,
  }
  const { data: id, error } = await sb.rpc("zomatik_np_crear_sin_programar", { p })
  if (error) {
    if (faltaSinProgramar(error)) return { estado: "sin_migracion" }
    throw error
  }
  if (!id) return { estado: "error", error: "No se pudo generar la NP: probá de nuevo." }

  const ref = refSinProgramar(o.id)
  await actividadNp(sb, {
    usuario: o.usuario, action: "crear", pedidoId: null, plantId: d.plant_id, referencia: ref,
    detalle: {
      "Qué pasó": MSJ_SIN_PROGRAMAR.act_creada(d.m3, formula?.code || "?"), Cliente: cliente.name, Remito: d.remito_tipo,
      ...(d.tipo === "proyecto" ? { Tipo: `Proyecto ${d.proyecto_codigo}` } : {}),
      ...(llevaBombeo(d) ? { Bomba: textoBombeo({ ...d, quantity_m3: d.m3 }) } : {}),
      ...(precio.precio_m3 !== null ? { Precio: `$ ${textoPrecio(precio.precio_m3)}/m³, puesto a mano` } : {}),
      ...(textoPreciosItems(precios, d) ? { Precios: textoPreciosItems(precios, d) } : {}),
      ...(d.fecha_tentativa ? { "Entrega tentativa": d.fecha_tentativa } : {}),
      Marca: p.marca,
    },
  })
  if (p.descarte_motivo) {
    await actividadNp(sb, { usuario: o.usuario, pedidoId: null, plantId: d.plant_id, referencia: ref, detalle: { "Qué pasó": MSJ_SIN_PROGRAMAR.act_igual(p.descarte_motivo), NP: frenan.map((x) => x.numero || "NP sin programar (generándose)").join(", ") } })
  }
  return { estado: "ok", np_id: String(id), yaEstaba: false }
}

/**
 * Los precios por renglón puestos a mano, para Actividad (la ven los gerenciales): «m³ bombeados $ X/m³ (lista $ Y) ·
 * bomba pluma $ Z c/u (no está en la lista) · fibra $ W/kg (lista $ V)». "" si no se puso ninguno.
 */
function textoPreciosItems(p: PreciosSinProgramar, d: { bomba_tipo: string | null }): string {
  const lista = (v: number | null) => (v !== null ? `lista $ ${textoPrecio(v)}` : "no está en la lista")
  const bomba = textoBombas(1, d.bomba_tipo === "pluma" ? "pluma" : "arrastre").replace(/^1 /, "")
  return [
    p.precio_bombeo_m3 !== null ? `m³ bombeados $ ${textoPrecio(p.precio_bombeo_m3)}/m³ (${lista(p.listas.bombeo_m3)})` : null,
    p.precio_bomba !== null ? `${bomba} $ ${textoPrecio(p.precio_bomba)} c/u (${lista(p.listas.bomba)})` : null,
    p.precio_fibra_kg !== null ? `fibra $ ${textoPrecio(p.precio_fibra_kg)}/kg (${lista(p.listas.fibra_kg)})` : null,
  ].filter(Boolean).join(" · ")
}

/** Una fila de la sección «NP sin programar» (sin montos): una NpSaldo más el estado del robot. */
export type NpSinProgramar = NpSaldo & {
  estado: string; paso: string | null; mensaje: string | null
  /** Desde cuándo espera: la creación o el último uso (lo más nuevo). */
  desde: string
  /** Se puede anular sin tocar Zomatik. */
  anulable: boolean
  sin_programar: DatosSinProgramarPublico | null
}

/** La sección «NP sin programar» (D12). Con `plantId`, solo las de esa planta. Sin la migración: vacío. */
export async function npsSinProgramar(o: { sb?: SB; plantId?: string | null } = {}): Promise<NpSinProgramar[]> {
  const sb = o.sb ?? sbServicio()
  if (!(await haySinProgramar(sb))) return []
  // Las cerradas salen en la consulta (saldo_decision solo puede ser nulo, devolver o cerrada) y primero las más nuevas:
  // con muchas NP viejas, las vivas no quedan afuera del tope
  let q = sb.from("zomatik_np").select(COLUMNAS_NP).like("marca", `${PREFIJO_SIN_PROGRAMAR}%`).is("scheduled_dispatch_id", null)
    .not("estado", "in", "(anulada,vaciada,vaciar,vaciando)").or("saldo_decision.is.null,saldo_decision.eq.devolver").order("created_at", { ascending: false }).limit(300)
  if (o.plantId) q = q.eq("plant_id", o.plantId)
  const { data, error } = await q
  if (error) throw error
  const filas = ((data as unknown as FilaNpDB[]) || []).filter((x) => esNpSinProgramar(x.marca) && x.saldo_decision !== "cerrada").reverse()
  if (!filas.length) return []
  const saldos = await saldosDe(sb, filas)
  const vivas = filas.filter((x) => entraEnSinProgramar(x, x.estado === "ok" ? saldos.get(x.id)?.libre ?? 0 : Number(x.m3)))
  if (!vivas.length) return []
  const ids = vivas.map((x) => x.id)
  const [datos, { data: usos, error: eu }] = await Promise.all([datosSinProgramar(sb, ids), sb.from("zomatik_np_uso").select("np_id, created_at").in("np_id", ids)])
  if (eu) throw eu
  const obras = [...new Set([...datos.values()].map((x) => x.construction_site_id).filter(Boolean) as string[])]
  const [{ data: cli }, { data: frm }, { data: obr }] = await Promise.all([
    sb.from("clients").select("id, name").in("id", [...new Set(vivas.map((x) => x.client_id).filter(Boolean) as string[])]),
    sb.from("formulas").select("id, code").in("id", [...new Set(vivas.map((x) => x.formula_id).filter(Boolean) as string[])]),
    obras.length ? sb.from("construction_sites").select("id, name").in("id", obras) : Promise.resolve({ data: [] }),
  ])
  const nombre = new Map(((cli as { id: string; name: string }[]) || []).map((c) => [c.id, c.name]))
  const codigo = new Map(((frm as { id: string; code: string }[]) || []).map((f) => [f.id, f.code]))
  const obra = new Map(((obr as { id: string; name: string }[]) || []).map((x) => [x.id, x.name]))
  const usosDe = (id: string) => ((usos as { np_id: string; created_at: string }[]) || []).filter((u) => u.np_id === id)
  return vivas.map((x) => {
    const sd = saldos.get(x.id)
    const dt = datos.get(x.id) ?? null
    const ok = x.estado === "ok"
    const comp = comprobanteDeNumero(x.numero)
    return {
      id: x.id, numero: x.numero, zomatik_codigo: x.zomatik_codigo, m3: Number(x.m3), libre: ok ? sd?.libre ?? 0 : Number(x.m3), comprometido: ok ? sd?.comprometido ?? 0 : 0,
      fecha: String(x.fecha), fecha_zomatik: x.fecha_zomatik ?? null, saldo_decision: x.saldo_decision ?? null, saldo_mensaje: x.saldo_mensaje ?? null,
      pendiente_desde: x.saldo_desde ?? x.created_at ?? null, plant_id: x.plant_id ?? null, client_id: x.client_id ?? null, cliente: nombre.get(x.client_id || "") || null,
      formula_id: x.formula_id ?? null, formula: codigo.get(x.formula_id || "") || null,
      construction_site_id: dt?.construction_site_id ?? null, obra: dt?.construction_site_id ? obra.get(dt.construction_site_id) || null : null,
      con_pedido_activo: sd?.conPedidoActivo ?? false, proyecto_codigo: x.proyecto_codigo ?? null, traida: false,
      remito: comp === "16" ? "X" : comp === "15" ? "R" : dt?.remito_tipo ?? null,
      estado: x.estado, paso: x.paso, mensaje: x.mensaje, desde: ultimoMovimiento(x.created_at, usosDe(x.id)),
      anulable: anulableSinProgramar(x, PASOS_GRABADA), sin_programar: dt,
    }
  })
}

/** Lee una NP sin programar (sin pedido). null si no existe o no lo es. */
async function leer(sb: SB, npId: string): Promise<FilaNpDB | null> {
  const { data, error } = await sb.from("zomatik_np").select(COLUMNAS_NP).eq("id", npId).maybeSingle()
  if (error) throw error
  const np = data as unknown as FilaNpDB | null
  return np && !np.scheduled_dispatch_id && esNpSinProgramar(np.marca) ? np : null
}

/** «Generar ahora»: ¿la NP sin programar está para generarse? (pendiente o con error). */
export async function paraGenerar(sb: SB, npId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const np = await leer(sb, npId)
  if (!np) return { ok: false, error: "No es una NP sin programar." }
  if (np.estado === "generando") return { ok: false, error: MSJ_SIN_PROGRAMAR.se_genera_ya }
  if (np.estado !== "pendiente" && np.estado !== "error") return { ok: false, error: "La NP ya no está para generar. Actualizá la pantalla." }
  return { ok: true }
}

/** «Anular» (D14): solo pendiente o con error y sin un Grabar que pudo llegar a Zomatik. No toca Zomatik. */
export async function anularSinProgramar(sb: SB, npId: string, usuario: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const np = await leer(sb, npId)
  if (!np) return { ok: false, error: "No es una NP sin programar." }
  if (np.estado === "generando") return { ok: false, error: MSJ_SIN_PROGRAMAR.se_genera_ya }
  if (!anulableSinProgramar(np, PASOS_GRABADA)) return { ok: false, error: MSJ_SIN_PROGRAMAR.no_anulable }
  const { data, error } = await sb.from("zomatik_np").update({ estado: "anulada", mensaje: `Anulada por ${usuario} antes de generarla`, proximo_intento: null, updated_at: new Date().toISOString() } as never)
    .eq("id", np.id).in("estado", ["pendiente", "error"]).or(`paso.is.null,paso.not.in.(${PASOS_GRABADA.join(",")})`).select("id")
  if (error) throw error
  if (!((data as unknown[]) || []).length) return { ok: false, error: "La NP cambió. Actualizá la pantalla." }
  await actividadNp(sb, { usuario, action: "borrar", pedidoId: null, plantId: np.plant_id, referencia: refSinProgramar(np.id), detalle: { "Qué pasó": "NP sin programar anulada (no llegó a Zomatik)", Marca: np.marca } })
  return { ok: true }
}

/**
 * «Generar otra» de una NP sin programar para revisar (D15): en una sola transacción de la base
 * (`zomatik_np_rehacer_sin_programar`) la anula y crea otra con lo que le quedaba libre, los mismos datos y el mismo
 * precio. Los usos de la vieja los suelta quien llama (`revisarNp`). Devuelve el id nuevo o el error.
 */
export async function rehacerSinProgramar(sb: SB, np: FilaNpDB, usuario: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const libre = Math.round(((await saldosDe(sb, [np])).get(np.id)?.libre ?? Number(np.m3)) * 1000) / 1000
  if (libre <= 0.001) return { ok: false, error: "La NP ya no tiene saldo: no se genera otra." }
  const d = (await datosSinProgramar(sb, [np.id])).get(np.id)
  if (!d) return { ok: false, error: "Faltan los datos de la NP sin programar." }
  const id = crypto.randomUUID()
  const { data, error } = await sb.rpc("zomatik_np_rehacer_sin_programar", {
    p_vieja: np.id, p_nueva: id, p_marca: marcaSinProgramar(id), p_m3: libre, p_fecha: fechaParaZomatik(d.fecha_tentativa, hoyAR()),
    p_mensaje: `${np.mensaje || ""} · Revisada por ${usuario}: se genera otra`.replace(/^ · /, ""), p_usuario: usuario,
  })
  if (error) {
    if (faltaSinProgramar(error)) return { ok: false, error: MSJ_SIN_PROGRAMAR.sin_migracion }
    throw error
  }
  if (!data) return { ok: false, error: "La NP cambió. Actualizá la pantalla." }
  await actividadNp(sb, { usuario, action: "crear", pedidoId: null, plantId: d.plant_id, referencia: refSinProgramar(id), detalle: { "Qué pasó": `NP sin programar: se genera otra por ${m3t(libre)} m³ con los mismos datos (la ${refSinProgramar(np.id)} se revisó)`, Marca: marcaSinProgramar(id) } })
  return { ok: true, id: String(data) }
}
