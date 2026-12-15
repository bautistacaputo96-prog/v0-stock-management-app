/**
 * Saldo del cliente en Zomatik (docs/specs/2026-12-04-saldo-cliente.md, fases 1 y 1b). Funciones PURAS (sin base ni red):
 *
 *   - `cuerpoPendDet`      el cuerpo del POST de VENTAS › PEND ENT DET para un cliente (lo controla `cuerpoPendDetValido`).
 *   - `parsearPendDet`     el HTML del reporte → NP con sus renglones (código, nombre, cantidad, entregados, pendiente) y los
 *                          remitos que ya tiene cada NP. Lo que no se entiende tira "formato" (nunca datos a medias).
 *   - `formulasEquivalentes` el MISMO hormigón en otra planta (decisión del dueño 04/12): dos fórmulas de plantas distintas,
 *                          cada una vinculada con su artículo de Zomatik, con el mismo código salvo «(CAN)» / «(HUD)».
 *   - `clasificarSaldo`    cada NP del reporte con su estado para el pedido (sirve, ya en el sistema, equivalente de la otra
 *                          planta, otro hormigón, solo bombeo, con remitos de antes…) y su texto, en el orden en que se usan.
 *                          Una NP del sistema reservada por un pedido viejo que no se despachó (08/12): con la función de la
 *                          base se puede usar (libre + reservado); sin ella, `reservada_vieja` (solo información).
 *
 * El reporte no trae precios (renglón: código, descripción, cantidad, entregados, diferencia): nada de montos acá.
 */
import { comprobanteDeNumero, numeroNormalizado, numeroZomatik, esSerieRebucret, queryLatin1 } from "@/lib/zomatik/np"
import { sinComentarios, textoCelda } from "@/lib/zomatik/parseo"
import { sinSufijoPlanta } from "@/lib/formulas-nombre"
import { disponibleCon, textoCajaReservada, type ReservaVieja } from "@/lib/zomatik/np-reservada"

// ---------------------------------------------------------------------------
// El cuerpo del POST
// ---------------------------------------------------------------------------

/**
 * La búsqueda de PEND ENT DET para un cliente: sin obra, artículo, línea, depósito ni fechas (todas sus NP pendientes),
 * en la sucursal REBUCRET. SUPUESTO hasta la captura real del formulario (campos y orden que mandó el dueño el 04/12):
 * `bus_sucursal=18` y `bus_pendauto` vacío.
 */
export function cuerpoPendDet(o: { idcliente: number; cliente: string }): string {
  if (!Number.isInteger(o.idcliente) || o.idcliente <= 0) throw new Error("PEND ENT DET: código de cliente inválido")
  return queryLatin1([
    ["enviado", "1"], ["orden", ""], ["exportar", "0"], ["bus_deposito", ""], ["idcliente", String(o.idcliente)], ["cliente", String(o.cliente ?? "").slice(0, 80)],
    ["idobra", "0"], ["obra", ""], ["bus_linea", ""], ["idarticulo", "0"], ["articulo", ""], ["bus_fechad", ""], ["bus_fechah", ""],
    ["bus_fechaentregad", ""], ["bus_fechaentregah", ""], ["bus_sucursal", "18"], ["bus_pendauto", ""],
  ])
}

// ---------------------------------------------------------------------------
// Parseo del reporte
// ---------------------------------------------------------------------------

export type RenglonPendDet = { codigo: string; nombre: string; cantidad: number; entregado: number; pendiente: number }
export type NpPendDet = {
  /** "NP 0001-00004101" / "NP2 0001-00004190" */
  numero: string
  comprobante: "15" | "16"
  /** AAAA-MM-DD (o null) */
  fecha: string | null
  fechaEntrega: string | null
  /** «Sucursal: …» del encabezado (null si no lo dice). */
  sucursal: string | null
  /** Los remitos que ya tiene la NP en Zomatik, como "RM 0001-00003178" (del encabezado). */
  remitos: string[]
  renglones: RenglonPendDet[]
}

/** Lo que no se entiende del reporte: "formato" con el paso y el largo (nunca el HTML, que puede tener datos). */
const formato = (m: string, html: string) => Object.assign(new Error(`PEND ENT DET: ${m}`), { codigo: "formato", paso: "pend_det", largo: String(html ?? "").length })

/**
 * Las filas de UNA tabla, cada una con el texto de TODAS sus celdas (también las vacías). Tolerante como un navegador
 * (REAL 04/12): Zomatik deja `<tr>` sin cerrar (el encabezado de cada NP y el total), un `<tr>` suelto vacío e inputs
 * sueltos entre filas. Por eso se corta por cada `<tr` (no por `<tr>…</tr>`) y en cada pedazo se toman sus `<td>`.
 */
function filasDeTabla(tabla: string): string[][] {
  const pedazos = tabla.split(/<tr\b/i).slice(1)
  return pedazos.map((p) => (p.match(/<t[dh]\b[^>]*>[\s\S]*?(?:<\/t[dh]>|(?=<t[dh]\b)|$)/gi) || []).map((c) => textoCelda(c.replace(/<\/t[dh]>$/i, "")).replace(/&([a-zA-Z])(acute|grave|tilde|uml|circ);/g, "$1")))
}

/** Las tablas sin otras tablas adentro, en orden (Zomatik arma el layout con tablas anidadas). */
const tablasDe = (html: string) => sinComentarios(html).match(/<table\b(?:(?!<table\b)[\s\S])*?<\/table>/gi) || []

/** Una celda numérica del reporte con `numeroZomatik` (punto decimal; coma decimal con punto de miles); null si no es un número. */
export function cantidadPendDet(s: string): number | null {
  const t = String(s ?? "").trim()
  if (!/^-?[\d.,]+$/.test(t)) return null
  return numeroZomatik(t)
}

const fechaIso = (dd: string, mm: string, aaaa: string) => `${aaaa}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`

/** "RM 1-3401" → "RM 0001-00003401" (RM2 igual). */
function remitoNormal(t: string): string | null {
  const m = t.match(/^(RM2?)\s*(\d{1,4}\s*-\s*\d{1,8})$/i)
  if (!m) return null
  const n = numeroNormalizado(m[2])
  return n ? `${m[1].toUpperCase()} ${n}` : null
}

const sinTildes = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim()

/** La sucursal de REBUCRET como la escribe el encabezado («Sucursal: REBUCRET»). */
export const esSucursalRebucret = (s: string | null) => s === null || sinTildes(s) === "rebucret"

/**
 * PEND ENT DET → las NP pendientes con sus renglones. Forma REAL (HTML real del 04/12): la tabla de datos es la ÚLTIMA de
 * la página (la última con la fila de títulos), con `<tr>` sin cerrar, un `<tr>` vacío suelto después de cada encabezado e
 * inputs sueltos entre bloques (`filasDeTabla` lo tolera); números con `&nbsp;`. Su fila de títulos tiene 13 celdas con vacías intercaladas («Codigo», "", «Descripcion», "", «Cantidad», "",
 * «Entregados», "", «Diferencia», "", «Stock», "", «Espera»): las columnas se ubican por esa fila. Cada NP es una fila
 * de 2 celdas con todo el texto en la primera («NP 0001-…, Fecha: dd/mm/aaaa, CLIENTE, …, F.Entrega: …, Sucursal: …,
 * RM 1-3401 | …»); sus renglones son las filas que la SIGUEN, con el código en «Codigo»; entre bloques hay filas vacías;
 * la última es «Total:» (en cualquier celda). Tira "formato" si: no está la fila de títulos, un renglón viene antes del
 * primer encabezado, un encabezado no tiene renglones, un número no se entiende o no cierra (cantidad − entregados ≠
 * diferencia), o la página dice que sigue en otra (paginado). Un cliente sin NP: la tabla con los títulos y el total, o
 * (visto el 15/12) la página del reporte sin la tabla y sin ningún «NP 0001-…»: lista vacía.
 */
export function parsearPendDet(html: string): { nps: NpPendDet[] } {
  const h = String(html ?? "")
  if (/[?&]pagina=\d+/i.test(h) || />\s*Siguiente\b/i.test(h)) throw formato("el reporte tiene más de una página", h)
  // La tabla de datos: la última con la fila de títulos (en la página real es la última tabla)
  const esTitulo = (f: string[]) => f.some((c) => sinTildes(c) === "codigo") && f.some((c) => sinTildes(c) === "diferencia")
  const tablas = tablasDe(h).map(filasDeTabla)
  const filas = [...tablas].reverse().find((t) => t.some(esTitulo)) ?? []
  const iTit = filas.findIndex(esTitulo)
  if (iTit < 0) {
    // Cliente sin NP pendientes (visto el 15/12/2026, Santa Rita y El Aduar): Zomatik no muestra la tabla (ni títulos ni
    // total). Es la página del reporte (su formulario) y no aparece ningún «NP 0001-…»: no hay pendientes
    const texto = h.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ")
    if (/action=["']?reporte_pendientesentregadetallado\.php/i.test(h) && !/\bNP2?\s+\d{1,4}\s*-\s*\d{1,8}\b/i.test(texto)) return { nps: [] }
    throw formato("no está la fila de títulos de la tabla", h)
  }
  const tit = filas[iTit].map(sinTildes)
  const col = { codigo: tit.indexOf("codigo"), nombre: tit.indexOf("descripcion"), cantidad: tit.indexOf("cantidad"), entregado: tit.indexOf("entregados"), pendiente: tit.indexOf("diferencia") }
  if (Object.values(col).some((i) => i < 0)) throw formato("faltan columnas en los títulos", h)
  const nps: NpPendDet[] = []
  let actual: NpPendDet | null = null
  for (const celdas of filas.slice(iTit + 1)) {
    const llenas = celdas.filter((c) => c !== "")
    if (!llenas.length) continue
    if (llenas.some((c) => /^Total\s*:?$/i.test(c) || /^Total\s*:/i.test(c))) break
    const primera = celdas[0] || ""
    const enc = primera.match(/^(NP2?)\s+(\d{1,4}\s*-\s*\d{1,8})\b/i)
    if (enc) {
      if (actual && !actual.renglones.length) throw formato(`la ${actual.numero} no tiene renglones`, h)
      const junto = llenas.join(", ")
      const n = numeroNormalizado(enc[2])!
      const f = junto.match(/(?:^|[\s,])Fecha:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i)
      const fe = junto.match(/F\.\s*Entrega:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i)
      const suc = junto.match(/Sucursal:\s*([^,|]+?)\s*(?=,|\||$)/i)
      const remitos = [...junto.matchAll(/\bRM2?\s*\d{1,4}\s*-\s*\d{1,8}/gi)].map((m) => remitoNormal(m[0])).filter((x): x is string => !!x)
      const pref = enc[1].toUpperCase() as "NP" | "NP2"
      actual = {
        numero: `${pref} ${n}`, comprobante: pref === "NP2" ? "16" : "15", fecha: f ? fechaIso(f[1], f[2], f[3]) : null, fechaEntrega: fe ? fechaIso(fe[1], fe[2], fe[3]) : null,
        sucursal: suc ? suc[1].trim() : null, remitos: [...new Set(remitos)], renglones: [],
      }
      nps.push(actual)
      continue
    }
    const codigo = (celdas[col.codigo] || "").trim()
    if (!/^\d{4,}$/.test(codigo)) throw formato("una fila no es ni encabezado de NP ni renglón", h)
    if (!actual) throw formato("hay un renglón antes del primer encabezado de NP", h)
    const nums = [col.cantidad, col.entregado, col.pendiente].map((i) => cantidadPendDet(celdas[i] ?? ""))
    if (nums.some((x) => x === null)) throw formato("un renglón tiene números que no se entienden", h)
    const [cantidad, entregado, pendiente] = nums as number[]
    // Zomatik muestra los m³ redondeados a entero (300 − 287 = 13 pero dice 14 si lo entregado era 286,5): con los tres
    // enteros se acepta hasta 1 de diferencia (09/12, La Tercera NP 1115); con decimales tiene que cerrar exacto
    const enteros = [cantidad, entregado, pendiente].every((x) => Number.isInteger(x))
    if (Math.abs(cantidad - entregado - pendiente) > (enteros ? 1.001 : 0.01)) throw formato("en un renglón la cantidad menos lo entregado no da la diferencia", h)
    actual.renglones.push({ codigo, nombre: (celdas[col.nombre] || "").trim(), cantidad, entregado, pendiente })
  }
  if (actual && !actual.renglones.length) throw formato(`la ${actual.numero} no tiene renglones`, h)
  return { nps }
}

// ---------------------------------------------------------------------------
// Hormigón equivalente de la otra planta (decisión del dueño 04/12)
// ---------------------------------------------------------------------------

export type FormulaEquiv = { id: string; code: string; plant_id: string | null; zomatik_articulo_codigo: number | null }

const RE_PLANTA = /\((CAN|HUD)\)/i
const sinPlanta = (code: string) => sinSufijoPlanta(code).toUpperCase().replace(/\s+/g, " ").trim()

/**
 * ¿Son el mismo hormigón en dos plantas? Las dos fórmulas cargadas y vinculadas con su artículo de Zomatik (artículos
 * distintos), de plantas distintas, con sufijos de planta distintos («(CAN)» y «(HUD)») y el MISMO código salvo el sufijo
 * («H30-620-10 C (HUD)» = «H30-620-10 C (CAN)»). El dueño (04/12): mismo nombre salvo (CAN)/(HUD) es siempre el mismo
 * hormigón; el par lo arma quien carga y vincula las fórmulas.
 */
export function formulasEquivalentes(a: FormulaEquiv | null | undefined, b: FormulaEquiv | null | undefined): boolean {
  if (!a || !b || a.id === b.id) return false
  if (!a.plant_id || !b.plant_id || a.plant_id === b.plant_id) return false
  if (!a.zomatik_articulo_codigo || !b.zomatik_articulo_codigo || Number(a.zomatik_articulo_codigo) === Number(b.zomatik_articulo_codigo)) return false
  const sa = String(a.code ?? "").match(RE_PLANTA)?.[1]?.toUpperCase()
  const sb = String(b.code ?? "").match(RE_PLANTA)?.[1]?.toUpperCase()
  if (!sa || !sb || sa === sb) return false
  const ka = sinPlanta(a.code)
  return !!ka && ka === sinPlanta(b.code)
}

/** Las fórmulas de OTRAS plantas equivalentes a `f`. */
export function equivalentesDe<F extends FormulaEquiv>(f: FormulaEquiv | null | undefined, formulas: F[]): F[] {
  return f ? formulas.filter((x) => formulasEquivalentes(f, x)) : []
}

// ---------------------------------------------------------------------------
// Clasificar el saldo para el pedido
// ---------------------------------------------------------------------------

export type EstadoSaldo =
  | "sirve" | "en_sistema" | "equivalente" | "otro_hormigon" | "otra_planta" | "solo_bombeo" | "con_remitos" | "otro_remito" | "sin_pendiente" | "renglon_doble" | "sin_formula"
  | "cerrada" | "reservada_vieja"

/** Una NP del saldo del cliente, lista para la pantalla (sin montos). */
export type NpSaldoCliente = {
  numero: string
  comprobante: "15" | "16"
  remito: "R" | "X"
  fecha: string | null
  estado: EstadoSaldo
  /** Se puede usar para el pedido (sirve, en_sistema o equivalente con m³). */
  usable: boolean
  /** El renglón es del mismo hormigón de la otra planta. */
  equivalente: boolean
  /** m³ pendientes en Zomatik del renglón que sirve (o null) */
  pendiente: number | null
  /** m³ libres en el sistema (solo en_sistema) */
  libre: number | null
  /** El artículo del renglón que sirve (o de los renglones, si ninguno sirve): nombre y código de Zomatik */
  articulo: string | null
  articuloCodigo: string | null
  /** La fórmula con que se usa (su código), si el artículo está vinculado a una fórmula */
  formula: string | null
  /** Sin fórmula en el pedido: las fórmulas vinculadas al artículo del renglón (con más de una, «¿Con qué fórmula?») */
  formulas: FormulaEquiv[]
  /** La NP del sistema (en_sistema). */
  np_id: string | null
  /** Para traerla: la fórmula y la planta con que se trae (la del pedido o, si es equivalente, la de la otra planta). */
  formula_id: string | null
  plant_id: string | null
  /** Nombre de la planta del renglón (equivalente u otra planta). */
  planta: string | null
  /** Tiene remitos de antes en Zomatik (entregados > 0). */
  conRemitos: boolean
  remitos: string[]
  texto: string
  /** Reservada por pedidos de días pasados que no se despacharon (08/12): `libre` ya la incluye (si se puede usar). */
  reservada?: ReservaVieja | null
}

/** `reservada`: lo que le tienen reservado pedidos viejos sin despachar; `pasarVieja`: está la función de la base para pasarla. */
export type FilaEnSistema = { numero: string; np_id: string; libre: number; formula_id: string | null; plant_id: string | null; estado: string; saldo_decision?: string | null; reservada?: ReservaVieja | null; pasarVieja?: boolean }

const m3t = (n: number) => String(Math.round(Number(n) * 1000) / 1000).replace(".", ",")

/** Textos del saldo del cliente (7 de la spec, cortos para la gente de planta, 04/12). Sin montos. */
export const MSJ_SALDO = {
  boton: "Ver todo el saldo del cliente",
  buscando: "Buscando el saldo en Zomatik…",
  titulo: (cliente: string) => `Saldo a favor de ${cliente} en Zomatik`,
  vacio: "No tiene NP pendientes en Zomatik.",
  en_sistema: "ya en el sistema",
  equivalente: (planta: string) => `${planta} · mismo hormigón`,
  con_remitos_sirve: "tiene remitos",
  otro_hormigon: "otro hormigón",
  otra_planta: (planta: string) => `otra planta (${planta})`,
  solo_bombeo: "solo bombeo",
  con_remitos: "tiene remitos: va a mano",
  con_remitos_sin_migracion: "tiene remitos: va a mano",
  otro_remito: (deLaNp: "R" | "X") => (deLaNp === "X" ? "es NP2 (X)" : "es NP (R)"),
  sin_pendiente: "sin m³ pendientes",
  renglon_doble: "dos renglones iguales: va a mano",
  varios_hormigones: "varios hormigones: elegí la fórmula",
  sin_formula: "sin fórmula vinculada",
  cerrada: "para devolver",
  usar: "Usar",
  usar_todo: "Usar todo el saldo",
  /** El botón de la caja: con «NP nueva», «Usar el saldo marcado»; con marcadas sin traer, cuántas trae de Zomatik. */
  usar_marcadas: (aTraer: number) => (aTraer > 0 ? `Traer ${aTraer === 1 ? "la marcada y usarla" : `las ${aTraer} marcadas y usarlas`}` : "Usar el saldo marcado"),
  ninguna: "Ninguna marcada: va NP nueva",
  /** Ninguna de Zomatik sirve, pero una NP con saldo del sistema frena «NP nueva»: sin esto no había cómo seguir. */
  sin_candidatas: "Ninguna de estas sirve para el pedido. Para hacer NP nueva, decí por qué no se usa el saldo.",
  no_usar_todo: "No, hacer NP nueva",
  con_que_formula: "¿Con qué fórmula?",
  trayendo: (numero: string, i: number, n: number) => `Trayendo ${numero} (${i} de ${n})…`,
  /** «Sirven 18 m³ de 24 · NP nueva por 6» / «Sirven 18 m³ de 16 · alcanza» / «Sirven 18 m³» */
  pie: (sirven: number, m3: number) =>
    m3 > 0 ? `Sirven ${m3t(sirven)} m³ de ${m3t(m3)} · ${sirven + 0.001 >= m3 ? "alcanza, sin NP nueva" : `NP nueva por ${m3t(m3 - sirven)}`}` : `Sirven ${m3t(sirven)} m³`,
  motivo: "Motivo: por qué no se usa el saldo",
  /** «Toma 15 de la NP …4101 + 1 de la …4230 + NP nueva por 8» (el reparto que hace el servidor al guardar) */
  reparto: (usa: { numero: string; m3: number }[], resto: number) =>
    `Toma ${usa.map((x, i) => `${m3t(x.m3)} de ${i === 0 ? "la NP " : "la "}${x.numero.replace(/^NP2? 0001-0000/, "…")}`).join(" + ")}${resto > 0.001 ? ` + NP nueva por ${m3t(resto)}` : " · alcanza, sin NP nueva"}`,
  faltan_traer: (n: number, m3: number) => `${n === 1 ? "Falta traer 1 NP" : `Faltan traer ${n} NP`} (${m3t(m3)} m³): tocá «Usar todo el saldo».`,
  elegida: "elegida",
  no_usar: "No usar",
  cambiar: "Cambiar",
  /** El motivo que va solo con «No usar» de una fila (con «Traer NP de Zomatik» no frena nada: no se le pide a nadie) */
  motivo_no_usar: "No se usa: se eligió así al programar",
  descarte: (motivo: string) => `NP nueva aunque hay saldo. Motivo: ${motivo}`,
  leido: (hora: string) => `leído ${hora}`,
  leer_de_nuevo: "actualizar",
  no_se_entiende: "Zomatik mostró el saldo de una forma que no se entiende. Avisale a Bautista.",
} as const

/** ¿El renglón es un servicio (bombeo, bomba)? Por la línea del artículo en la copia de Zomatik o por el nombre. */
export const esRenglonServicio = (r: { codigo: string; nombre: string }, servicios: Set<string>) => servicios.has(String(r.codigo)) || /\bbomb(eo|a|as)\b/i.test(r.nombre)

/**
 * Cada NP del reporte con su estado para el pedido. `pedido.formula` null: solo se muestra (estado sin_formula). Orden:
 * las del mismo artículo que se pueden usar (sirve / en_sistema) por fecha, después las equivalentes de la otra planta
 * por fecha y al final el resto. `conPrevios`: está la migración de la fase 1b (las NP con remitos de antes se pueden
 * usar); sin ella, «Tiene remitos de antes».
 */
export function clasificarSaldo(o: {
  nps: NpPendDet[]
  /** Todas las fórmulas vinculadas con Zomatik (de todas las plantas) */
  formulas: FormulaEquiv[]
  /** id de planta → nombre */
  plantas: Record<string, string>
  /** Códigos de artículo que son servicios (bombeo) según la copia de Zomatik */
  servicios: Set<string>
  pedido: { plantId: string | null; formulaId: string | null; remito: "R" | "X" | null }
  /** Las filas de `zomatik_np` con el mismo número (con lo libre de cada una) */
  enSistema: FilaEnSistema[]
  conPrevios: boolean
}): NpSaldoCliente[] {
  const formula = o.formulas.find((f) => f.id === o.pedido.formulaId) ?? null
  const equivs = equivalentesDe(formula, o.formulas)
  const porCodigo = new Map<string, FormulaEquiv[]>()
  for (const f of o.formulas) if (f.zomatik_articulo_codigo) porCodigo.set(String(f.zomatik_articulo_codigo), [...(porCodigo.get(String(f.zomatik_articulo_codigo)) || []), f])
  const fPorId = new Map(o.formulas.map((f) => [f.id, f]))
  const artDe = (fId: string | null) => {
    const f = fPorId.get(fId || "")
    return f?.zomatik_articulo_codigo ? Number(f.zomatik_articulo_codigo) : null
  }
  const out: (NpSaldoCliente & { rango: number })[] = []
  for (const np of o.nps) {
    if (!esSerieRebucret(np.numero)) continue
    const remito: "R" | "X" = np.comprobante === "16" ? "X" : "R"
    const hormigon = np.renglones.filter((r) => !esRenglonServicio(r, o.servicios))
    const base = {
      numero: np.numero, comprobante: np.comprobante, remito, fecha: np.fecha, usable: false, equivalente: false, pendiente: null as number | null, libre: null as number | null,
      articulo: hormigon.map((r) => r.nombre || r.codigo).join(", ") || null, articuloCodigo: hormigon[0]?.codigo ?? null, formula: null as string | null, formulas: [] as FormulaEquiv[],
      np_id: null as string | null, formula_id: null as string | null, plant_id: null as string | null, planta: null as string | null,
      conRemitos: np.renglones.some((r) => r.entregado > 0.001), remitos: np.remitos,
    }
    const fila = (estado: EstadoSaldo, texto: string, extra: Partial<NpSaldoCliente> = {}, rango = 3) => out.push({ ...base, estado, texto, ...extra, rango })
    if (!hormigon.length) {
      fila("solo_bombeo", MSJ_SALDO.solo_bombeo, { articulo: np.renglones.map((r) => r.nombre || r.codigo).join(", "), articuloCodigo: np.renglones[0]?.codigo ?? null })
      continue
    }
    // Lo que ya está en el sistema (con lo libre del sistema)
    // Mismo número Y mismo comprobante (auditoría 10/12): NP y NP2 se numeran aparte («NP 0001-00001830» y «NP2
    // 0001-00001830» son dos NP distintas); un número del sistema sin prefijo vale para cualquiera, como antes
    const todasFilas = o.enSistema.filter((x) => numeroNormalizado(x.numero) === numeroNormalizado(np.numero) && (comprobanteDeNumero(x.numero) ?? np.comprobante) === np.comprobante && x.estado === "ok")
    const filas = todasFilas.filter((x) => x.saldo_decision !== "cerrada" && x.saldo_decision !== "devolver")
    const deRenglon = (cod: number | null | undefined) => hormigon.find((r) => r.codigo === String(cod ?? ""))
    const enSis = (x: FilaEnSistema, extra: Partial<NpSaldoCliente>, rango: number) => {
      const libre = Math.max(0, Number(x.libre) || 0)
      const r = deRenglon(artDe(x.formula_id))
      const art = { articulo: r?.nombre || base.articulo, articuloCodigo: r?.codigo ?? base.articuloCodigo, formula: fPorId.get(x.formula_id || "")?.code ?? null, np_id: x.np_id, formula_id: x.formula_id, plant_id: x.plant_id }
      const eqTxt = extra.equivalente ? `${MSJ_SALDO.equivalente(extra.planta || "otra planta")} · ` : ""
      // Reservada por un pedido viejo que no salió (08/12): con la función de la base se usa con lo reservado (D5)
      const rv = x.reservada && x.reservada.m3 > 0.001 ? x.reservada : null
      if (rv && x.pasarVieja) fila("en_sistema", `${eqTxt}${textoCajaReservada(rv)}`, { usable: true, libre: disponibleCon(libre, rv), reservada: rv, ...art, ...extra }, rango)
      else if (libre > 0.001) fila("en_sistema", `${eqTxt}${MSJ_SALDO.en_sistema}`, { usable: true, libre, ...art, ...extra }, rango)
      else if (rv) fila("reservada_vieja", textoCajaReservada(rv), { reservada: rv, ...art })
      else fila("sin_pendiente", MSJ_SALDO.sin_pendiente, art)
    }
    const conViejaUsable = (x: FilaEnSistema) => !!x.pasarVieja && (x.reservada?.m3 ?? 0) > 0.001

    // Sin fórmula en el pedido (04/12): la NP sirve si UN hormigón suyo está vinculado a una fórmula (de cualquier planta);
    // al usarla, el pedido toma la planta y la fórmula de esa NP
    if (!formula) {
      const sis = filas.find((x) => Number(x.libre) > 0.001 || conViejaUsable(x))
      if (sis) {
        enSis(sis, {}, 0)
        continue
      }
      // Solo reservada por un pedido viejo, sin la función de la base: se informa
      const res = filas.find((x) => (x.reservada?.m3 ?? 0) > 0.001)
      if (res) {
        enSis(res, {}, 3)
        continue
      }
      if (todasFilas.length) {
        fila("cerrada", MSJ_SALDO.cerrada, { np_id: todasFilas[0].np_id })
        continue
      }
      const conF = hormigon.map((r) => ({ r, fs: porCodigo.get(r.codigo) || [] })).filter((x) => x.fs.length)
      if (!conF.length) {
        fila("sin_formula", MSJ_SALDO.sin_formula)
        continue
      }
      if (conF.length > 1) {
        fila("renglon_doble", MSJ_SALDO.varios_hormigones)
        continue
      }
      const { r, fs } = conF[0]
      const art = { articulo: r.nombre || r.codigo, articuloCodigo: r.codigo, formulas: fs, formula: fs.length === 1 ? fs[0].code : null, formula_id: fs.length === 1 ? fs[0].id : null, plant_id: new Set(fs.map((f) => f.plant_id)).size === 1 ? fs[0].plant_id : null }
      if (o.pedido.remito && o.pedido.remito !== remito) fila("otro_remito", MSJ_SALDO.otro_remito(remito), art)
      else if (!(r.pendiente > 0.001)) fila("sin_pendiente", MSJ_SALDO.sin_pendiente, art)
      else if (r.entregado > 0.001 && !o.conPrevios) fila("con_remitos", MSJ_SALDO.con_remitos_sin_migracion, { ...art, pendiente: r.pendiente })
      else fila("sirve", r.entregado > 0.001 ? MSJ_SALDO.con_remitos_sirve : "", { ...art, usable: true, pendiente: r.pendiente }, 0)
      continue
    }

    const mismo = filas.find((x) => artDe(x.formula_id) === Number(formula.zomatik_articulo_codigo))
    const eqFila = mismo ? null : filas.find((x) => equivs.some((e) => Number(e.zomatik_articulo_codigo) === artDe(x.formula_id)))
    // Para devolver o devuelta en el sistema (del mismo hormigón o el equivalente): no se usa, aunque Zomatik la muestre pendiente
    const cerrada = !mismo && !eqFila ? todasFilas.find((x) => x.saldo_decision === "cerrada" || x.saldo_decision === "devolver") : null
    if (cerrada && [formula, ...equivs].some((f) => Number(f.zomatik_articulo_codigo) === artDe(cerrada.formula_id))) {
      fila("cerrada", MSJ_SALDO.cerrada, { np_id: cerrada.np_id })
      continue
    }
    const nuestroRenglon = hormigon.some((r) => r.codigo === String(formula.zomatik_articulo_codigo) || equivs.some((e) => String(e.zomatik_articulo_codigo) === r.codigo))
    if (o.pedido.remito && o.pedido.remito !== remito && (mismo || eqFila || nuestroRenglon)) {
      fila("otro_remito", MSJ_SALDO.otro_remito(remito))
      continue
    }
    if (mismo) {
      enSis(mismo, {}, 0)
      continue
    }
    if (eqFila) {
      // La planta del artículo del renglón (la de su fórmula), aunque la fila sea de la planta del depósito
      const pf = fPorId.get(eqFila.formula_id || "")?.plant_id || eqFila.plant_id
      enSis(eqFila, { equivalente: true, planta: (pf && o.plantas[pf]) || "otra planta" }, 1)
      continue
    }
    // El renglón del mismo artículo; si no, el del equivalente de la otra planta
    const deArt = (cod: number | null | undefined) => hormigon.filter((r) => r.codigo === String(cod ?? ""))
    let mios = deArt(formula.zomatik_articulo_codigo)
    let eq: FormulaEquiv | null = null
    if (!mios.length) {
      for (const e of equivs) {
        const rs = deArt(e.zomatik_articulo_codigo)
        if (rs.length) {
          mios = rs
          eq = e
          break
        }
      }
    }
    if (!mios.length) {
      // De una fórmula de otra planta (no equivalente) o de ningún hormigón nuestro
      const deOtra = hormigon.map((r) => (porCodigo.get(r.codigo) || []).find((f) => f.plant_id && f.plant_id !== o.pedido.plantId)).find(Boolean)
      const fDeOtra = deOtra ? fPorId.get(deOtra.id)! : null
      if (fDeOtra && !hormigon.some((r) => (porCodigo.get(r.codigo) || []).some((f) => f.plant_id === o.pedido.plantId)))
        fila("otra_planta", MSJ_SALDO.otra_planta(o.plantas[fDeOtra.plant_id!] || "otra"), { planta: o.plantas[fDeOtra.plant_id!] || null, formula: fDeOtra.code })
      else fila("otro_hormigon", MSJ_SALDO.otro_hormigon)
      continue
    }
    const r = mios[0]
    const destino = eq
      ? { formula_id: eq.id, plant_id: eq.plant_id, planta: (eq.plant_id && o.plantas[eq.plant_id]) || "otra planta", formula: eq.code }
      : { formula_id: formula.id, plant_id: o.pedido.plantId, planta: null, formula: formula.code }
    const art = { articulo: r.nombre || r.codigo, articuloCodigo: r.codigo }
    if (mios.length > 1) {
      fila("renglon_doble", MSJ_SALDO.renglon_doble, art)
      continue
    }
    if (!(r.pendiente > 0.001)) {
      fila("sin_pendiente", MSJ_SALDO.sin_pendiente, art)
      continue
    }
    if (r.entregado > 0.001 && !o.conPrevios) {
      fila("con_remitos", MSJ_SALDO.con_remitos_sin_migracion, { ...art, pendiente: r.pendiente, ...destino })
      continue
    }
    const previos = r.entregado > 0.001 ? MSJ_SALDO.con_remitos_sirve : ""
    if (eq) fila("equivalente", [MSJ_SALDO.equivalente(destino.planta!), previos].filter(Boolean).join(" · "), { usable: true, equivalente: true, pendiente: r.pendiente, ...art, ...destino }, 1)
    else fila("sirve", previos, { usable: true, pendiente: r.pendiente, ...art, ...destino }, 0)
  }
  out.sort((a, b) => a.rango - b.rango || (a.fecha ?? "9999").localeCompare(b.fecha ?? "9999") || a.numero.localeCompare(b.numero))
  return out.map(({ rango: _r, ...x }) => x)
}

/** El pendiente del renglón de un artículo en una NP del reporte (fase 1b: los m³ con que se trae una NP con remitos). */
export function pendienteDeRenglon(nps: NpPendDet[], numero: string, comprobante: "15" | "16", articulo: number | string | null | undefined): { pendiente: number; entregado: number; remitos: string[] } | null {
  const n = numeroNormalizado(numero)
  const np = nps.find((x) => numeroNormalizado(x.numero) === n && x.comprobante === comprobante)
  if (!np) return null
  const rs = np.renglones.filter((r) => r.codigo === String(articulo ?? "").trim())
  if (rs.length !== 1) return null
  return { pendiente: rs[0].pendiente, entregado: rs[0].entregado, remitos: np.remitos }
}

/** Faltan las columnas de la fase 1b (migración 202612041200_np_remitos_previos.sql sin correr). */
export const faltaPrevios = (e: unknown) => {
  const x = (e ?? {}) as { code?: string; message?: string }
  return x.code === "42703" || x.code === "PGRST204" || /remitos_previos|m3_entregado_previo/i.test(String(x.message || ""))
}

// ---------------------------------------------------------------------------
// La alerta «Ojo: este cliente tiene saldo en Zomatik» (pedido del dueño, 04/12)
// ---------------------------------------------------------------------------

/**
 * Cuántas NP con saldo tiene el cliente, sin repetir número: las pendientes en Zomatik que todavía no están en el sistema
 * (copia nocturna) y las del sistema con m³ libres (sin las que se devuelven o se cerraron).
 */
export function cuentaAlertaSaldo(pendientesZomatik: { numero: string }[] | null, sistema: { numero: string | null; libre: number; saldo_decision?: string | null }[] | null): number {
  const claves = new Set<string>()
  for (const p of pendientesZomatik ?? []) {
    const n = numeroNormalizado(p.numero)
    if (n) claves.add(`${/^NP2\b/i.test(p.numero.trim()) ? "16" : "15"}|${n}`)
  }
  for (const x of sistema ?? []) {
    if (!(Number(x.libre) > 0.001) || x.saldo_decision === "devolver" || x.saldo_decision === "cerrada") continue
    const n = numeroNormalizado(x.numero)
    claves.add(n ? `${/^NP2\b/i.test(String(x.numero).trim()) ? "16" : "15"}|${n}` : `?|${claves.size}`)
  }
  return claves.size
}

/** El texto de la alerta: con NP pendientes, cuántas; sin (con «Traer NP de Zomatik» elegido), la invitación a mirarlo. */
export function textoAlertaSaldo(n: number): string {
  if (n > 0) return `Ojo: este cliente tiene saldo a favor en Zomatik (${n} NP pendiente${n === 1 ? "" : "s"}).`
  return "Ojo: mirá el saldo de este cliente en Zomatik antes de elegir la NP."
}

/** El error de traer una NP, corto para la fila de la caja (el texto completo queda en el título). */
export function motivoCortoTraer(motivo: string, error: string): string {
  const cortos: Record<string, string> = {
    otro_deposito: "es de otro depósito: va a mano", con_remitos: "tiene remitos: va a mano", sin_autorizar: "sin autorizar en Zomatik", apagada: "esa planta: NP a mano",
    ocupado: "Zomatik ocupado: probá de nuevo", zomatik: "Zomatik no responde", otro_remito: "otro R/X", otro_articulo: "otro hormigón", renglon_doble: "dos renglones iguales",
    sin_m3: "sin m³", usada: "ya la usa otro pedido", anulada: "anulada en Zomatik", inactiva: "inactiva en Zomatik", sin_conexion: "sin conexión",
  }
  return cortos[motivo] || error
}
