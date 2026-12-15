/**
 * Zomatik · Precio por m³ de la NP al programar (SOLO servidor). Spec: docs/specs/2026-11-16-precio-en-programacion.md.
 *
 *   precioParaPedido   lo que ve la línea "Precio por m³" (lista activa de la copia, precio de lista del artículo, el
 *                      precio puesto y si ya salió la NP). Solo lo devuelve GET /api/zomatik/np/precio, con el permiso.
 *   guardarPrecio      guarda el precio del pedido (nulo = el de la lista) con las NP bloqueadas en la base.
 *   congelarPrecio     después de la primera NP nueva "ok": el precio con que salió queda para las adicionales.
 *   precioDeNp         lo que lee el robot para el renglón de una NP nueva.
 *   guardarPreciosItems los precios por renglón del pedido (m³ bombeados, bomba, fibra; spec 2026-12-11-pedido-precio-items).
 *   preciosItemsDeNp   lo que lee el robot para los renglones extra de una NP nueva (pedido o NP sin programar).
 *
 * El precio vive en tablas que el navegador no puede leer (zomatik_np_precio, zomatik_listas, zomatik_lista_precios).
 * Nunca va a scheduled_dispatches, zomatik_np ni a GET /api/zomatik/np. Los precios son NETOS (sin IVA).
 * Sin imports de np-servidor.ts (la Actividad la deja quien llama, con `log`).
 */
import { sbServicio } from "@/lib/auth/servidor"
import { MSJ_LISTA_SIN_REMITO, algunaNpSalio, comprobanteDe, esNpSinProgramar, itemsBloqueados, listaActiva, precioBloqueado, precioValido, textoPrecio, type ItemsBloqueados, type Lista } from "@/lib/zomatik/np"
import type { PreciosItems, TipoBomba } from "@/lib/bombeo"

type SB = ReturnType<typeof sbServicio>

/** ¿Falta la migración 202611161600? (la línea no aparece y la NP sale como antes). */
export const faltaMigracionPrecio = (e: unknown) => {
  const m = String((e as { message?: string })?.message || "")
  const code = String((e as { code?: string })?.code || "")
  return /\b(zomatik_np_precio(_guardar|_congelar)?|zomatik_listas|zomatik_lista_precios)\b/i.test(m) && (["42P01", "42883", "PGRST202", "PGRST205"].includes(code) || /does not exist|schema cache|could not find/i.test(m))
}

export type FilaPrecio = {
  scheduled_dispatch_id: string
  precio_m3: number | null
  origen: "manual" | "np" | null
  formula_id: string | null
  lista_codigo: number | null
  precio_lista_m3: number | null
  proyecto_precio_m3: number | null
  /** Precios por renglón (migración 202612111200; sin ella no vienen). NULL = la lista. */
  precio_bombeo_m3?: number | null
  precio_bomba?: number | null
  precio_bomba_tipo?: string | null
  precio_fibra_kg?: number | null
  updated_by: string | null
  updated_at: string | null
}

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v))

export async function filaPrecio(sb: SB, pedidoId: string): Promise<FilaPrecio | null> {
  const { data, error } = await sb.from("zomatik_np_precio").select("*").eq("scheduled_dispatch_id", pedidoId).maybeSingle()
  if (error) throw error
  if (!data) return null
  const f = data as unknown as FilaPrecio
  return {
    ...f, precio_m3: num(f.precio_m3), precio_lista_m3: num(f.precio_lista_m3), proyecto_precio_m3: num(f.proyecto_precio_m3), lista_codigo: num(f.lista_codigo),
    ...("precio_bomba" in f ? { precio_bombeo_m3: num(f.precio_bombeo_m3), precio_bomba: num(f.precio_bomba), precio_bomba_tipo: f.precio_bomba_tipo ?? null, precio_fibra_kg: num(f.precio_fibra_kg) } : {}),
  }
}

/** ¿Falta una columna o tabla (o la función) de una migración sin aplicar? (como responde PostgREST). */
const faltaColumna = (e: unknown) => /^(42P01|42703|42883|PGRST20[0-9])$/.test(String((e as { code?: string } | null)?.code || ""))

/**
 * ¿Tiene `zomatik_np_precio` las columnas de los precios por renglón (migración 202612111200)? Sin ellas, la pantalla no
 * muestra los inputs de los renglones y el servidor no los guarda (D10). Otro error de la base corta.
 */
export async function hayPreciosItemsPedido(sb: SB): Promise<boolean> {
  const { error } = await sb.from("zomatik_np_precio").select("precio_bomba").limit(0)
  if (!error) return true
  if (faltaColumna(error)) return false
  throw error
}

export type ListaCopia = { codigo: number; nombre: string; leida_at: string | null }

/**
 * La lista que usaría el robot, sobre la copia: `listaActiva` (la misma función) con el comprobante del remito (R → 15
 * NP, X → 16 NP2). Sin remito, la que valga para las dos (si son distintas, no se sabe).
 */
export async function listaDeLaCopia(sb: SB, remito: string | null | undefined): Promise<{ lista: ListaCopia } | { error: string }> {
  const { data, error } = await sb.from("zomatik_listas").select("codigo, nombre, desde, estado, leida_at")
  if (error) throw error
  const filas = (data as (Lista & { leida_at: string | null })[]) || []
  if (!filas.length) return { error: "Todavía no se leyeron las listas de Zomatik." }
  const comp = comprobanteDe(remito)
  const elegidas = (comp ? [comp] : (["15", "16"] as const)).map((c) => listaActiva(filas.map((f) => ({ ...f, codigo: Number(f.codigo) })), c))
  const mal = elegidas.find((x) => "error" in x)
  if (mal && "error" in mal) return { error: mal.error }
  const codigos = [...new Set(elegidas.map((x) => ("lista" in x ? x.lista.codigo : 0)))]
  if (codigos.length !== 1) return { error: MSJ_LISTA_SIN_REMITO }
  const f = filas.find((x) => Number(x.codigo) === codigos[0])!
  return { lista: { codigo: Number(f.codigo), nombre: f.nombre, leida_at: f.leida_at ?? null } }
}

/** Precio de lista (neto) de un artículo en una lista de la copia. */
async function precioDeLista(sb: SB, lista: number, articulo: number): Promise<number | null> {
  const { data, error } = await sb.from("zomatik_lista_precios").select("precio").eq("lista_codigo", lista).eq("articulo_codigo", articulo).maybeSingle()
  if (error) throw error
  const p = num((data as { precio?: unknown } | null)?.precio)
  return precioValido(p) ? p : null
}

/**
 * Precio de un artículo (la fibra por kg, el bombeo por m³ o por bomba) en cada lista de la copia ({ "10253": 25000 }).
 * Solo los que tienen precio (> 0). Sin la migración de los precios: vacío (el robot dice que falta el precio). Zomatik
 * solo exporta los artículos con "Exportar en Lista de Precios: Sí" (25/11: la MACRO FIBRA estaba en No).
 */
export async function preciosArticulo(sb: SB, articulo: number): Promise<Record<string, number>> {
  const { data, error } = await sb.from("zomatik_lista_precios").select("lista_codigo, precio").eq("articulo_codigo", articulo)
  if (error) {
    if (faltaMigracionPrecio(error)) return {}
    throw error
  }
  const out: Record<string, number> = {}
  for (const f of (data as { lista_codigo: unknown; precio: unknown }[]) || []) {
    const p = num(f.precio)
    if (precioValido(p)) out[String(Number(f.lista_codigo))] = p
  }
  return out
}

async function articuloDeFormula(sb: SB, formulaId: string): Promise<number | null> {
  const { data, error } = await sb.from("formulas").select("zomatik_articulo_codigo").eq("id", formulaId).maybeSingle()
  if (error) throw error
  return num((data as { zomatik_articulo_codigo?: unknown } | null)?.zomatik_articulo_codigo)
}

type NpDelPedido = {
  n: number; tipo: string; formula_id: string | null; estado: string; paso: string | null; numero: string | null
  bombeo_m3?: number | null; bomba_unidades?: number | null; bomba_pluma_unidades?: number | null
}

/**
 * Las NP del pedido con su bombeo del sistema (para el bloqueo por renglón, D5 de 2026-12-15-np-agregar-bombeo). Sin la
 * columna de la pluma (42703) se lee sin ella; sin las del bombeo, sin ninguna (el bombeo queda como si no estuviera).
 */
async function npsDelPedido(sb: SB, pedidoId: string): Promise<NpDelPedido[]> {
  const base = "n, tipo, formula_id, estado, paso, numero"
  let r: { data: unknown; error: unknown } = { data: null, error: null }
  for (const cols of [`${base}, bombeo_m3, bomba_unidades, bomba_pluma_unidades`, `${base}, bombeo_m3, bomba_unidades`, base]) {
    r = await sb.from("zomatik_np").select(cols).eq("scheduled_dispatch_id", pedidoId).order("n")
    if (!(r.error && (r.error as { code?: string }).code === "42703")) break
  }
  if (r.error) throw r.error
  return (r.data as NpDelPedido[]) || []
}

/** Un pedido que no existe: para preguntarle a la función de los precios por renglón qué versión es, sin tocar nada. */
const PEDIDO_NINGUNO = "00000000-0000-0000-0000-000000000000"

/**
 * ¿La base tiene la función de los precios por renglón que bloquea por renglón (migración 202612151200, D5 de
 * 2026-12-15-np-agregar-bombeo)? Se le pregunta con un pedido que no existe y sin precios (no bloquea filas ni escribe
 * nada): la nueva contesta `bloqueadas`; la de antes, no. Sin la nueva, la pantalla trata los tres como bloqueados
 * cuando salió una NP (como antes), porque la base los rechazaría.
 */
async function bloqueaPorRenglon(sb: SB): Promise<boolean> {
  const { data, error } = await sb.rpc("zomatik_np_precio_items_guardar" as never, { p_pedido: PEDIDO_NINGUNO, p_items: {}, p_usuario: "sistema (control)" } as never)
  if (error) return false
  return Array.isArray((data as { bloqueadas?: unknown } | null)?.bloqueadas)
}

/** El tipo de bomba del pedido (para saber qué columna bloquea el precio de la bomba). null si no se puede leer. */
async function bombaTipoDe(sb: SB, pedidoId: string): Promise<TipoBomba | null> {
  const { data, error } = await sb.from("scheduled_dispatches").select("bomba_tipo").eq("id", pedidoId).maybeSingle()
  if (error) return null
  const t = (data as { bomba_tipo?: string | null } | null)?.bomba_tipo
  return t === "arrastre" || t === "pluma" ? t : null
}

export type PrecioPedido = {
  /** ok · sin_vinculo (la fórmula no tiene artículo) · no_en_lista (el artículo no está en la lista) · sin_lista */
  estado: "ok" | "sin_vinculo" | "no_en_lista" | "sin_lista"
  lista: ListaCopia | null
  precio_lista: number | null
  /** El precio del pedido para ESTA fórmula (nulo = el de la lista). */
  precio_m3: number | null
  origen: "manual" | "np" | null
  /** La NP nueva de esta fórmula ya salió (o pudo salir): no se puede cambiar. */
  bloqueado: boolean
  numero_np: string | null
  /** NP de proyecto: el costo que trajo el MATERIAL cuando salió la NP. */
  proyecto_precio_m3: number | null
  /** Por qué no se sabe la lista (sin montos): p. ej. "Elegí R o X para saber la lista." */
  aviso?: string | null
  /** Fibra (spec 2026-11-25), solo con la llave de la fibra prendida: el artículo y su precio por kg en la lista (null =
   *  no está en la copia de la lista: la NP de un pedido con fibra no sale). */
  fibra?: { articulo: number; nombre: string; precio_kg: number | null } | null
  /** Bombeo (spec 2026-12-02 y 2026-12-09), solo con la llave del bombeo prendida: los artículos y su precio en la lista
   *  (precio null = no está en la copia de la lista: la NP de un pedido con bomba de Rebucret no sale). `pluma` null sin
   *  el artículo de la pluma (sin la migración). */
  bombeo?: { m3: PrecioServicio; arrastre: PrecioServicio; pluma: PrecioServicio | null } | null
  /** La base tiene las columnas de los precios por renglón del pedido (spec 2026-12-11-pedido-precio-items, D10). */
  preciosItems: boolean
  /** Con pedido y las columnas: los precios por renglón puestos a mano (null = la lista) y si ya salió alguna NP nueva
   *  del pedido (D3: no se pueden cambiar). */
  items?: PreciosItemsPedido
}

/**
 * Los precios por renglón del pedido, como los ve la pantalla (solo con «Precio en la NP»). `bloqueados`: cuáles ya no se
 * pueden cambiar (D5 de 2026-12-15-np-agregar-bombeo); `bloqueado`: los tres.
 */
export type PreciosItemsPedido = { bombeo_m3: number | null; bomba: number | null; bomba_tipo: TipoBomba | null; fibra_kg: number | null; bloqueado: boolean; bloqueados: ItemsBloqueados }

/** Un artículo de servicio (bombeo) con su precio en la lista de la copia (neto). */
export type PrecioServicio = { articulo: number; nombre: string; precio: number | null }

/** Lo que muestra la línea "Precio por m³" del formulario del pedido. */
export async function precioParaPedido(o: { formulaId: string; remito: string | null; pedidoId?: string | null; fibraArticulo?: number | null; bombeoArticulos?: { m3: number; arrastre: number; pluma?: number | null } | null }, sb: SB = sbServicio()): Promise<PrecioPedido> {
  const out: PrecioPedido = { estado: "ok", lista: null, precio_lista: null, precio_m3: null, origen: null, bloqueado: false, numero_np: null, proyecto_precio_m3: null, preciosItems: false }
  out.preciosItems = await hayPreciosItemsPedido(sb)
  if (o.pedidoId) {
    const [fila, nps] = await Promise.all([filaPrecio(sb, o.pedidoId), npsDelPedido(sb, o.pedidoId)])
    if (fila && fila.formula_id === o.formulaId && precioValido(fila.precio_m3)) {
      out.precio_m3 = fila.precio_m3
      out.origen = fila.origen
    }
    out.proyecto_precio_m3 = precioValido(fila?.proyecto_precio_m3) ? fila!.proyecto_precio_m3 : null
    out.bloqueado = precioBloqueado(nps, o.formulaId)
    out.numero_np = out.bloqueado ? nps.find((n) => n.tipo === "nueva" && n.formula_id === o.formulaId && n.numero)?.numero ?? null : null
    if (out.preciosItems) {
      const it = itemsDeFila(fila)
      // Lo que va a aceptar la base: con la función nueva, por renglón; con la de antes, los tres si salió una NP
      const porRenglon = await bloqueaPorRenglon(sb)
      const salio = algunaNpSalio(nps)
      const bloqueados = porRenglon ? itemsBloqueados(nps, { bombaTipo: await bombaTipoDe(sb, o.pedidoId) }) : { bombeo_m3: salio, bomba: salio, fibra_kg: salio }
      out.items = { bombeo_m3: it.bombeo_m3, bomba: it.bomba, bomba_tipo: it.bomba_tipo, fibra_kg: it.fibra_kg, bloqueado: bloqueados.bombeo_m3 && bloqueados.bomba && bloqueados.fibra_kg, bloqueados }
    }
  }
  const art = await articuloDeFormula(sb, o.formulaId)
  const l = await listaDeLaCopia(sb, o.remito)
  if ("lista" in l) out.lista = l.lista
  else out.aviso = l.error
  if (o.fibraArticulo) {
    const { data: fa } = await sb.from("zomatik_articulos").select("nombre").eq("codigo", o.fibraArticulo).maybeSingle()
    const nombre = (fa as { nombre?: string } | null)?.nombre || "MACRO FIBRA"
    out.fibra = { articulo: o.fibraArticulo, nombre, precio_kg: out.lista ? await precioDeLista(sb, out.lista.codigo, o.fibraArticulo) : null }
  }
  if (o.bombeoArticulos) {
    const uno = async (articulo: number, porDefecto: string): Promise<PrecioServicio> => {
      const { data: a } = await sb.from("zomatik_articulos").select("nombre").eq("codigo", articulo).maybeSingle()
      return { articulo, nombre: (a as { nombre?: string } | null)?.nombre || porDefecto, precio: out.lista ? await precioDeLista(sb, out.lista.codigo, articulo) : null }
    }
    const plu = o.bombeoArticulos.pluma
    const [m3, arrastre, pluma] = await Promise.all([uno(o.bombeoArticulos.m3, "m3 BOMBEADOS"), uno(o.bombeoArticulos.arrastre, "BOMBA DE ARRASTRE"), plu ? uno(plu, "BOMBA PLUMA") : Promise.resolve(null)])
    out.bombeo = { m3, arrastre, pluma }
  }
  if (!art) return { ...out, estado: "sin_vinculo" }
  if (!out.lista) return { ...out, estado: "sin_lista" }
  out.precio_lista = await precioDeLista(sb, out.lista.codigo, art)
  return { ...out, estado: out.precio_lista === null ? "no_en_lista" : "ok" }
}

export type ResultadoGuardarPrecio = { ok: boolean; bloqueado: boolean; cambio: boolean; antes: number | null; precio: number | null; lista: ListaCopia | null; precio_lista: number | null; error?: string }

/**
 * Guarda el precio del pedido (null = el de la lista) para su fórmula, con la lista y el precio de lista de ahora. Si se
 * pone exactamente el de la lista, se guarda vacío. La base no lo cambia si la NP nueva de esa fórmula ya salió
 * (`bloqueado`). `log` deja la Actividad (con montos: Actividad es de gerenciales, respuesta 13.4).
 */
export async function guardarPrecio(
  sb: SB,
  o: { pedidoId: string; precio: number | null; formulaId: string; remito: string | null; usuario: string },
  log?: (detalle: Record<string, unknown>) => Promise<void>,
): Promise<ResultadoGuardarPrecio> {
  if (o.precio !== null && !precioValido(o.precio)) return { ok: false, bloqueado: false, cambio: false, antes: null, precio: null, lista: null, precio_lista: null, error: "El precio tiene que ser mayor a 0" }
  const art = await articuloDeFormula(sb, o.formulaId)
  const l = await listaDeLaCopia(sb, o.remito)
  const lista = "lista" in l ? l.lista : null
  const precioLista = lista && art ? await precioDeLista(sb, lista.codigo, art) : null
  const precio = o.precio !== null && precioLista !== null && Math.abs(o.precio - precioLista) < 0.005 ? null : o.precio
  const { data, error } = await sb.rpc("zomatik_np_precio_guardar", { p_pedido: o.pedidoId, p_precio: precio, p_formula: o.formulaId, p_lista: lista?.codigo ?? null, p_precio_lista: precioLista, p_usuario: o.usuario })
  if (error) throw error
  const r = (data || {}) as { ok?: boolean; bloqueado?: boolean; cambio?: boolean; antes?: unknown; error?: string }
  const res: ResultadoGuardarPrecio = { ok: r.ok !== false, bloqueado: !!r.bloqueado, cambio: !!r.cambio, antes: num(r.antes), precio, lista, precio_lista: precioLista, ...(r.error ? { error: r.error } : {}) }
  if (log && res.bloqueado) await log({ "Qué pasó": "No se cambió el precio: la NP ya salió" })
  if (log && res.cambio) {
    const deLista = lista && precioLista !== null ? ` (lista ${lista.nombre}: $ ${textoPrecio(precioLista)})` : ""
    if (precio === null) await log({ "Qué pasó": `Precio de la NP: vuelve a la lista${deLista}` })
    else {
      const antes = res.antes ?? precioLista
      await log({ "Qué pasó": `Precio de la NP: ${antes !== null ? `$ ${textoPrecio(antes)} → ` : ""}$ ${textoPrecio(precio)} /m³${deLista}` })
    }
  }
  return res
}

/**
 * El pedido cambió de fórmula: el precio que tenía (de la otra fórmula) se limpia y vuelve a la lista. Devuelve si
 * limpió algo (quien llama deja la Actividad).
 */
export async function limpiarPrecioOtraFormula(sb: SB, pedidoId: string, formulaId: string): Promise<boolean> {
  const { data, error } = await sb
    .from("zomatik_np_precio")
    .update({ precio_m3: null, origen: null, formula_id: formulaId, lista_codigo: null, precio_lista_m3: null, updated_at: new Date().toISOString() } as never)
    .eq("scheduled_dispatch_id", pedidoId)
    .not("precio_m3", "is", null)
    .neq("formula_id", formulaId)
    .select("scheduled_dispatch_id")
  if (error) throw error
  return ((data as unknown[] | null) || []).length > 0
}

/** Primera NP nueva "ok": su precio queda para las adicionales (la base no pisa uno puesto a mano). Nunca tira. */
export async function congelarPrecio(sb: SB, np: { scheduled_dispatch_id: string | null; formula_id?: string | null }, precio: number | null | undefined, usuario: string): Promise<boolean> {
  if (!np.scheduled_dispatch_id || !precioValido(precio)) return false
  try {
    const { data, error } = await sb.rpc("zomatik_np_precio_congelar", { p_pedido: np.scheduled_dispatch_id, p_precio: precio, p_formula: np.formula_id ?? null, p_usuario: usuario })
    if (error) throw error
    return data === true
  } catch (e) {
    if (!faltaMigracionPrecio(e)) console.error("[zomatik-np] congelar el precio:", (e as Error)?.message)
    return false
  }
}

/** NP de proyecto: el costo que trajo el MATERIAL (solo para mostrarlo). Nunca tira. */
export async function guardarPrecioProyecto(sb: SB, pedidoId: string | null, precio: number | null | undefined): Promise<void> {
  if (!pedidoId || !precioValido(precio)) return
  try {
    const { error } = await sb.from("zomatik_np_precio").upsert({ scheduled_dispatch_id: pedidoId, proyecto_precio_m3: precio, updated_at: new Date().toISOString() } as never, { onConflict: "scheduled_dispatch_id" })
    if (error) throw error
  } catch (e) {
    if (!faltaMigracionPrecio(e)) console.error("[zomatik-np] precio del proyecto:", (e as Error)?.message)
  }
}

/** Lo que se guarda de los precios de una NP sin programar (columnas de `zomatik_np_sin_programar`) y las listas (para Actividad). */
export type PreciosSinProgramar = {
  precio_m3: number | null; lista_codigo: number | null; precio_lista_m3: number | null
  precio_bombeo_m3: number | null; precio_bomba: number | null; precio_fibra_kg: number | null
  /** Los precios de lista de los renglones extra puestos a mano (null = no está en la lista). Solo para Actividad. */
  listas: { bombeo_m3: number | null; bomba: number | null; fibra_kg: number | null }
}

/**
 * NP sin programar (08/12, D6 y 2026-12-09-np-sp-precio-items): los precios puestos a mano al generarla (el hormigón y,
 * por renglón, m³ bombeados, bomba y fibra), contra la lista de la copia de ahora (como `guardarPrecio`, sin pedido).
 * Igual al de la lista = vacío (sale con la lista, D7). Un renglón que no va a la NP (`va`, D8) queda vacío aunque venga.
 */
export async function preciosSinProgramar(sb: SB, o: {
  precio: number | null; items?: PreciosItems | null; formulaId: string; remito: string | null
} & ArticulosItems): Promise<PreciosSinProgramar> {
  const it = o.items || {}
  const pedidos = itemsQueVan(it, o)
  const out: PreciosSinProgramar = {
    precio_m3: null, lista_codigo: null, precio_lista_m3: null, precio_bombeo_m3: null, precio_bomba: null, precio_fibra_kg: null,
    listas: { bombeo_m3: null, bomba: null, fibra_kg: null },
  }
  const conH = o.precio !== null && precioValido(o.precio)
  if (!conH && !pedidos.bombeo_m3 && !pedidos.bomba && !pedidos.fibra_kg) return out
  const l = await listaDeLaCopia(sb, o.remito)
  const lista = "lista" in l ? l.lista : null
  out.lista_codigo = lista?.codigo ?? null
  if (conH) {
    const art = await articuloDeFormula(sb, o.formulaId)
    const precioLista = lista && art ? await precioDeLista(sb, lista.codigo, art) : null
    out.precio_m3 = igualALista(o.precio as number, precioLista) ? null : o.precio
    out.precio_lista_m3 = precioLista
  }
  const r = await preciosItemsContraLista(sb, { ...o, items: it, lista })
  out.listas = r.listas
  out.precio_bombeo_m3 = r.precios.bombeo_m3
  out.precio_bomba = r.precios.bomba
  out.precio_fibra_kg = r.precios.fibra_kg
  return out
}

type ClaveItem = "bombeo_m3" | "bomba" | "fibra_kg"
const CLAVES_ITEMS: ClaveItem[] = ["bombeo_m3", "bomba", "fibra_kg"]
/** Qué renglones van a la NP (D8 de 2026-12-09, D7 de 2026-12-11) y sus artículos (la bomba: la del tipo de la NP). */
export type ArticulosItems = {
  fibraArticulo?: number | null; bombeoArticulos?: { m3: number; bomba: number | null } | null
  va?: { bombeo_m3: boolean; bomba: boolean; fibra_kg: boolean }
}

const igualALista = (p: number, lp: number | null) => lp !== null && Math.abs(p - lp) < 0.005

/** Los renglones con un precio válido que van a la NP, con su artículo (los demás, null). */
function itemsQueVan(it: PreciosItems, o: ArticulosItems): Record<ClaveItem, { precio: number; art: number } | null> {
  return {
    bombeo_m3: o.va?.bombeo_m3 && o.bombeoArticulos && precioValido(it.bombeo_m3) ? { precio: it.bombeo_m3, art: o.bombeoArticulos.m3 } : null,
    bomba: o.va?.bomba && o.bombeoArticulos?.bomba && precioValido(it.bomba) ? { precio: it.bomba, art: o.bombeoArticulos.bomba } : null,
    fibra_kg: o.va?.fibra_kg && o.fibraArticulo && precioValido(it.fibra_kg) ? { precio: it.fibra_kg, art: o.fibraArticulo } : null,
  }
}

/**
 * Los precios por renglón puestos a mano contra la lista de la copia (la NP sin programar y el pedido, D8 de
 * 2026-12-11): igual al de la lista = vacío (sale con la lista, D7 de 2026-12-09); un renglón que no va a la NP (`va`)
 * queda vacío aunque venga. `listas`: el precio de lista de los que quedan puestos (null = no está; para Actividad).
 */
export async function preciosItemsContraLista(sb: SB, o: { items: PreciosItems; lista: ListaCopia | null } & ArticulosItems): Promise<{ precios: Record<ClaveItem, number | null>; listas: Record<ClaveItem, number | null> }> {
  const pedidos = itemsQueVan(o.items, o)
  const precios: Record<ClaveItem, number | null> = { bombeo_m3: null, bomba: null, fibra_kg: null }
  const listas: Record<ClaveItem, number | null> = { bombeo_m3: null, bomba: null, fibra_kg: null }
  for (const k of CLAVES_ITEMS) {
    const x = pedidos[k]
    if (!x) continue
    const lp = o.lista ? await precioDeLista(sb, o.lista.codigo, x.art) : null
    listas[k] = lp
    precios[k] = igualALista(x.precio, lp) ? null : x.precio
  }
  return { precios, listas }
}

/** Los precios por renglón de una fila de `zomatik_np_precio` (válidos o null; la bomba, con un tipo válido). */
function itemsDeFila(f: FilaPrecio | null): { bombeo_m3: number | null; bomba: number | null; bomba_tipo: TipoBomba | null; fibra_kg: number | null } {
  const p = (v: unknown) => { const n = num(v); return precioValido(n) ? n : null }
  const tipo = f?.precio_bomba_tipo === "arrastre" || f?.precio_bomba_tipo === "pluma" ? f.precio_bomba_tipo : null
  const bomba = tipo ? p(f?.precio_bomba) : null
  return { bombeo_m3: p(f?.precio_bombeo_m3), bomba, bomba_tipo: bomba !== null ? tipo : null, fibra_kg: p(f?.precio_fibra_kg) }
}

/** ¿La fila del pedido tiene algún precio por renglón puesto? (para limpiarlos con «Usar NP con saldo», D6). */
export function hayItemsEnFila(f: FilaPrecio | null): boolean {
  const it = itemsDeFila(f)
  return it.bombeo_m3 !== null || it.bomba !== null || it.fibra_kg !== null
}

/** `bloqueadas`: los renglones pedidos que la base no cambió porque ya están en la NP (con la migración 202612151200). */
export type ResultadoGuardarItems = { ok: boolean; bloqueado: boolean; cambio: boolean; bloqueadas?: string[]; sinMigracion?: boolean; error?: string }

/**
 * Guarda los precios por renglón del pedido (D9 de 2026-12-11-pedido-precio-items), con las NP del pedido bloqueadas
 * en la base. `items`: las claves presentes se cambian (null = vuelve a la lista), las ausentes no se tocan. Solo se
 * guarda lo que va a la NP (`va`, D7) y distinto de la lista (D8), contra la lista de la copia de ahora. `bombaTipo`: el
 * del pedido guardado (D2); si `items.bomba_tipo` dice otro, la bomba no se toca (se tipeó para la otra). La base no
 * cambia los renglones que ya están en la NP (`bloqueadas`, D5 de 2026-12-15-np-agregar-bombeo; con la función de antes,
 * nada si alguna NP nueva salió: `bloqueado`, D3). `log` deja la Actividad (con montos).
 */
export async function guardarPreciosItems(
  sb: SB,
  o: { pedidoId: string; items: PreciosItems; remito: string | null; usuario: string; bombaTipo: TipoBomba | null } & ArticulosItems,
  log?: (detalle: Record<string, unknown>) => Promise<void>,
): Promise<ResultadoGuardarItems> {
  const it: PreciosItems = { ...o.items }
  // Se tipeó para la otra bomba (el pedido guardado dice otra): no se toca. Sin bomba en el pedido no va (D7): queda vacía
  if (it.bomba !== undefined && it.bomba_tipo && o.bombaTipo && it.bomba_tipo !== o.bombaTipo) delete it.bomba
  const claves = CLAVES_ITEMS.filter((k) => it[k] !== undefined)
  if (!claves.length) return { ok: true, bloqueado: false, cambio: false }
  for (const k of claves) if (it[k] !== null && !precioValido(it[k])) return { ok: false, bloqueado: false, cambio: false, error: "El precio tiene que ser mayor a 0" }
  // La lista solo si algo puede quedar puesto (para comparar con ella y para Actividad)
  const conValor = Object.values(itemsQueVan(it, o)).some(Boolean)
  const l = conValor ? await listaDeLaCopia(sb, o.remito) : null
  const lista = l && "lista" in l ? l.lista : null
  const { precios, listas } = await preciosItemsContraLista(sb, { ...o, items: it, lista })
  const pItems: Record<string, unknown> = {}
  for (const k of claves) pItems[k] = precios[k]
  if ("bomba" in pItems) pItems.bomba_tipo = precios.bomba !== null ? o.bombaTipo : null
  const { data, error } = await sb.rpc("zomatik_np_precio_items_guardar" as never, { p_pedido: o.pedidoId, p_items: pItems, p_usuario: o.usuario } as never)
  if (error) {
    if (faltaColumna(error)) return { ok: false, bloqueado: false, cambio: false, sinMigracion: true }
    throw error
  }
  const r = (data || {}) as { ok?: boolean; bloqueado?: boolean; bloqueadas?: unknown; cambio?: boolean; error?: string; antes?: { bombeo_m3?: unknown; bomba?: unknown; bomba_tipo?: unknown; fibra_kg?: unknown } | null }
  const bloqueadas = Array.isArray(r.bloqueadas) ? r.bloqueadas.filter((x): x is string => typeof x === "string") : null
  const res: ResultadoGuardarItems = { ok: r.ok !== false, bloqueado: !!r.bloqueado, cambio: !!r.cambio, ...(bloqueadas ? { bloqueadas } : {}), ...(r.error ? { error: r.error } : {}) }
  if (log && res.bloqueado) {
    // Con la función nueva, renglón por renglón (D5); con la de antes, todos juntos (D3)
    if (bloqueadas) {
      const nombre = (k: string) => (k === "bombeo_m3" ? "m³ bombeados" : k === "bomba" ? (o.bombaTipo === "pluma" ? "bomba pluma" : "bomba de arrastre") : "fibra")
      for (const k of bloqueadas) await log({ "Qué pasó": `No se cambió el precio de ${nombre(k)}: ya está en la NP` })
    } else await log({ "Qué pasó": "No se cambiaron los precios de la NP (bombeo y fibra): la NP ya salió" })
  }
  if (log && res.cambio) {
    const antes = r.antes || {}
    // La bomba que vuelve a la lista: la que tenía el precio
    const tipoBomba = precios.bomba === null && (antes.bomba_tipo === "arrastre" || antes.bomba_tipo === "pluma") ? antes.bomba_tipo : o.bombaTipo
    const nombre = { bombeo_m3: "m³ bombeados", bomba: tipoBomba === "pluma" ? "bomba pluma" : "bomba de arrastre", fibra_kg: "fibra" } as const
    const por = { bombeo_m3: "/m³", bomba: " c/u", fibra_kg: "/kg" } as const
    const partes: string[] = []
    for (const k of claves) {
      if (bloqueadas?.includes(k)) continue // ya está en la NP: no cambió
      const v = precios[k]
      const a = num(antes[k])
      const mismoTipo = k !== "bomba" || v === null || antes.bomba_tipo === o.bombaTipo
      if (mismoTipo && ((v === null && a === null) || (v !== null && a !== null && Math.abs(v - a) < 0.005))) continue
      if (v === null) partes.push(`${nombre[k]} vuelve a la lista`)
      else partes.push(`${nombre[k]} $ ${textoPrecio(v)}${por[k]} (${listas[k] !== null ? `lista $ ${textoPrecio(listas[k]!)}` : "no está en la lista"})`)
    }
    if (partes.length) await log({ "Qué pasó": `Precios de la NP: ${partes.join(" · ")}` })
  }
  return res
}

/**
 * Los precios por renglón puestos a mano de una NP (D3 de 2026-12-09-np-sp-precio-items): solo NP nueva. Con pedido
 * (2026-12-11-pedido-precio-items, D4): los del pedido, para la primera NP y las adicionales; la bomba con su tipo.
 * Sin pedido: los de la NP sin programar. null = la lista (o falta la migración: 42703/42P01/PGRST20x).
 */
export async function preciosItemsDeNp(sb: SB, np: { id?: string; marca?: string | null; tipo: string; scheduled_dispatch_id: string | null }): Promise<PreciosItems | null> {
  if (np.tipo !== "nueva") return null
  if (np.scheduled_dispatch_id) {
    const { data, error } = await sb.from("zomatik_np_precio").select("precio_bombeo_m3, precio_bomba, precio_bomba_tipo, precio_fibra_kg").eq("scheduled_dispatch_id", np.scheduled_dispatch_id).maybeSingle()
    if (error) {
      if (faltaColumna(error)) return null
      throw error
    }
    const it = itemsDeFila(data as FilaPrecio | null)
    if (it.bombeo_m3 === null && it.bomba === null && it.fibra_kg === null) return null
    return { bombeo_m3: it.bombeo_m3, bomba: it.bomba, bomba_tipo: it.bomba_tipo, fibra_kg: it.fibra_kg }
  }
  if (!np.id || !esNpSinProgramar(np.marca)) return null
  const { data, error } = await sb.from("zomatik_np_sin_programar").select("precio_bombeo_m3, precio_bomba, precio_fibra_kg").eq("np_id", np.id).maybeSingle()
  if (error) {
    if (/^(42P01|42703|PGRST20[0-9])$/.test(String((error as { code?: string }).code || ""))) return null
    throw error
  }
  const f = data as { precio_bombeo_m3?: unknown; precio_bomba?: unknown; precio_fibra_kg?: unknown } | null
  if (!f) return null
  const p = (v: unknown) => { const n = num(v); return precioValido(n) ? n : null }
  const out = { bombeo_m3: p(f.precio_bombeo_m3), bomba: p(f.precio_bomba), fibra_kg: p(f.precio_fibra_kg) }
  return out.bombeo_m3 === null && out.bomba === null && out.fibra_kg === null ? null : out
}

/**
 * Lo que lee el robot DESPUÉS de tomar la NP (ya está "generando": guardar queda bloqueado). Solo para una NP nueva y si
 * el precio es de su fórmula; si no, null (sale con la lista). Sin la migración, null.
 * NP sin programar (sin pedido, 08/12): el precio de su fila de datos si es de su fórmula (origen manual).
 */
export async function precioDeNp(sb: SB, np: { id?: string; marca?: string | null; tipo: string; scheduled_dispatch_id: string | null; formula_id?: string | null }): Promise<{ precio: number; origen: "manual" | "np" | null; lista_codigo: number | null } | null> {
  if (np.tipo !== "nueva") return null
  if (!np.scheduled_dispatch_id) return np.id && esNpSinProgramar(np.marca) ? precioDeSinProgramar(sb, np.id, np.formula_id ?? null) : null
  let f: FilaPrecio | null
  try {
    f = await filaPrecio(sb, np.scheduled_dispatch_id)
  } catch (e) {
    if (faltaMigracionPrecio(e)) return null
    throw e
  }
  if (!f || f.formula_id !== (np.formula_id ?? null) || !precioValido(f.precio_m3)) return null
  return { precio: f.precio_m3, origen: f.origen, lista_codigo: f.lista_codigo }
}

/** El precio de la fila de datos de una NP sin programar (null = lista, o falta la migración). */
async function precioDeSinProgramar(sb: SB, npId: string, formulaId: string | null): Promise<{ precio: number; origen: "manual"; lista_codigo: number | null } | null> {
  const { data, error } = await sb.from("zomatik_np_sin_programar").select("formula_id, precio_m3, lista_codigo").eq("np_id", npId).maybeSingle()
  if (error) {
    // Falta la migración (solo por el código): sale con la lista
    if (/^(42P01|42703|PGRST20[0-9])$/.test(String((error as { code?: string }).code || ""))) return null
    throw error
  }
  const f = data as { formula_id: string | null; precio_m3: unknown; lista_codigo: unknown } | null
  const precio = num(f?.precio_m3)
  if (!f || f.formula_id !== formulaId || !precioValido(precio)) return null
  return { precio: precio as number, origen: "manual", lista_codigo: num(f.lista_codigo) }
}

/** Nombre de una lista de la copia (para "lista NOVIEMBRE (antes OCTUBRE)"). */
export async function nombreLista(sb: SB, codigo: number | null): Promise<string | null> {
  if (!codigo) return null
  try {
    const { data } = await sb.from("zomatik_listas").select("nombre").eq("codigo", codigo).maybeSingle()
    return (data as { nombre?: string } | null)?.nombre ?? null
  } catch {
    return null
  }
}
