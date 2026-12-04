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
 *
 * El reporte no trae precios (renglón: código, descripción, cantidad, entregados, diferencia): nada de montos acá.
 */
import { numeroNormalizado, esSerieRebucret, queryLatin1 } from "@/lib/zomatik/np"
import { sinComentarios, textoCelda } from "@/lib/zomatik/parseo"
import { sinSufijoPlanta } from "@/lib/formulas-nombre"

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
  /** "NP 0001-00001051" / "NP2 0001-00002086" */
  numero: string
  comprobante: "15" | "16"
  /** AAAA-MM-DD (o null) */
  fecha: string | null
  fechaEntrega: string | null
  /** Los remitos que ya tiene la NP en Zomatik, como "RM 0001-00002178" (del encabezado). */
  remitos: string[]
  renglones: RenglonPendDet[]
}

/** Lo que no se entiende del reporte: "formato" con el paso y el largo (nunca el HTML, que puede tener datos). */
const formato = (m: string, html: string) => Object.assign(new Error(`PEND ENT DET: ${m}`), { codigo: "formato", paso: "pend_det", largo: String(html ?? "").length })

/** Filas más internas de la página, cada una con el texto de sus celdas (Zomatik arma el layout con tablas anidadas). */
function filasDe(html: string): string[][] {
  const out: string[][] = []
  for (const tr of sinComentarios(html).match(/<tr\b(?:(?!<tr\b)[\s\S])*?<\/tr>/gi) || []) {
    const celdas = (tr.match(/<t[dh]\b[^>]*>[\s\S]*?<\/t[dh]>/gi) || []).map(textoCelda)
    if (celdas.some((c) => c !== "")) out.push(celdas)
  }
  return out
}

/** "63" / "63,5" / "1.234,50" / "12.5" → número; null si no es un número. */
export function cantidadPendDet(s: string): number | null {
  const t = String(s ?? "").trim()
  if (!/^-?[\d.,]+$/.test(t)) return null
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : /^-?\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, "") : t)
  return Number.isFinite(n) ? n : null
}

const fechaIso = (dd: string, mm: string, aaaa: string) => `${aaaa}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`

/** "RM 1-2178" → "RM 0001-00002178" (RM2 igual). */
function remitoNormal(t: string): string | null {
  const m = t.match(/^(RM2?)\s*(\d{1,4}\s*-\s*\d{1,8})$/i)
  if (!m) return null
  const n = numeroNormalizado(m[2])
  return n ? `${m[1].toUpperCase()} ${n}` : null
}

/**
 * PEND ENT DET → las NP pendientes con sus renglones. Forma (relevada por el dueño el 04/12): una fila de encabezado por
 * NP («NP 0001-00001051, Fecha: 23/04/2026, CLIENTE, , , F.Entrega: …, RM 1-2178 | …») y las filas de artículo que la
 * SIGUEN son suyas («10090014 H30-620-10 C (HUD) 63 48 15»: código, descripción, cantidad, entregados, diferencia), hasta
 * el próximo encabezado o «Total: N». Tira "formato" si: un renglón viene antes del primer encabezado, un encabezado no
 * tiene renglones, un renglón tiene números ilegibles o que no cierran (cantidad − entregados ≠ diferencia), la página
 * dice que sigue en otra (paginado) o no se ve el reporte.
 */
export function parsearPendDet(html: string): { nps: NpPendDet[] } {
  const h = String(html ?? "")
  if (/[?&]pagina=\d+/i.test(h) || />\s*Siguiente\b/i.test(h)) throw formato("el reporte tiene más de una página", h)
  const nps: NpPendDet[] = []
  let actual: NpPendDet | null = null
  let total = false
  for (const celdas of filasDe(h)) {
    const llenas = celdas.filter((c) => c !== "")
    const junto = llenas.join(", ")
    if (/^Total\s*:/i.test(llenas[0] || "")) {
      total = true
      break
    }
    const enc = junto.match(/^(NP2?)\s+(\d{1,4}\s*-\s*\d{1,8})\b/i)
    if (enc) {
      if (actual && !actual.renglones.length) throw formato(`la ${actual.numero} no tiene renglones`, h)
      const n = numeroNormalizado(enc[2])!
      const f = junto.match(/(?:^|[\s,])Fecha:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i)
      const fe = junto.match(/F\.\s*Entrega:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i)
      const remitos = [...junto.matchAll(/\bRM2?\s*\d{1,4}\s*-\s*\d{1,8}/gi)].map((m) => remitoNormal(m[0])).filter((x): x is string => !!x)
      const pref = enc[1].toUpperCase() as "NP" | "NP2"
      actual = { numero: `${pref} ${n}`, comprobante: pref === "NP2" ? "16" : "15", fecha: f ? fechaIso(f[1], f[2], f[3]) : null, fechaEntrega: fe ? fechaIso(fe[1], fe[2], fe[3]) : null, remitos: [...new Set(remitos)], renglones: [] }
      nps.push(actual)
      continue
    }
    // ¿Renglón? Empieza con el código del artículo (solo dígitos) y termina en tres números
    const primero = llenas[0] || ""
    if (!/^\d{5,}(\s|$)/.test(primero)) continue
    if (llenas.length < 4 && !/^\d{5,}\s+\S/.test(primero)) continue
    const nums = llenas.slice(-3).map(cantidadPendDet)
    if (nums.some((x) => x === null)) throw formato("un renglón tiene números que no se entienden", h)
    if (!actual) throw formato("hay un renglón antes del primer encabezado de NP", h)
    const [cantidad, entregado, pendiente] = nums as number[]
    if (Math.abs(cantidad - entregado - pendiente) > 0.01) throw formato("en un renglón la cantidad menos lo entregado no da la diferencia", h)
    const texto = llenas.slice(0, -3).join(" ").trim()
    const codigo = texto.match(/^\d+/)![0]
    actual.renglones.push({ codigo, nombre: texto.slice(codigo.length).trim(), cantidad, entregado, pendiente })
  }
  if (actual && !actual.renglones.length) throw formato(`la ${actual.numero} no tiene renglones`, h)
  if (!nps.length && !total && !/Diferencia|Entregad/i.test(h)) throw formato("no se ve el reporte", h)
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
  /** El artículo del renglón que sirve (o de los renglones, si ninguno sirve) */
  articulo: string | null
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
}

export type FilaEnSistema = { numero: string; np_id: string; libre: number; formula_id: string | null; plant_id: string | null; estado: string; saldo_decision?: string | null }

const m3t = (n: number) => String(Math.round(Number(n) * 1000) / 1000).replace(".", ",")

/** Textos del saldo del cliente (7 de la spec). Sin montos. */
export const MSJ_SALDO = {
  boton: "Ver todo el saldo del cliente",
  buscando: "Buscando en Zomatik…",
  titulo: (cliente: string) => `Saldo en Zomatik de ${cliente}`,
  vacio: "El cliente no tiene NP pendientes en Zomatik.",
  sirve: (pendiente: number) => `${m3t(pendiente)} m³ pendientes`,
  en_sistema: (libre: number) => `${m3t(libre)} m³ libres (ya en el sistema)`,
  equivalente: (pendiente: number, planta: string) => `${m3t(pendiente)} m³ · Es de ${planta} (mismo hormigón): cuenta como saldo; su remito va a mano.`,
  equivalente_en_sistema: (libre: number, planta: string) => `${m3t(libre)} m³ libres (ya en el sistema) · Es de ${planta} (mismo hormigón): su remito va a mano.`,
  otro_hormigon: (articulo: string) => `Es de otro hormigón: ${articulo}.`,
  otra_planta: (planta: string, delPedido: string) => `Es de ${planta}: no sirve para ${delPedido}.`,
  solo_bombeo: (detalle: string) => `Solo bombeo (${detalle}): no es hormigón.`,
  con_remitos: "Tiene remitos de antes: por ahora se usa a mano.",
  con_remitos_sin_migracion: "Tiene remitos de antes: falta activarlo en la base (avisale a Bautista); por ahora se usa a mano.",
  con_remitos_sirve: "tiene remitos de antes",
  otro_remito: (deLaNp: "R" | "X") => (deLaNp === "X" ? "Es NP2 (remito X) y el pedido es R." : "Es NP (remito R) y el pedido es X."),
  sin_pendiente: "No le quedan m³ pendientes de ese hormigón.",
  renglon_doble: (articulo: string) => `Tiene dos renglones de ${articulo}: se usa a mano.`,
  sin_formula: "Elegí la fórmula del pedido para usar el saldo.",
  usar_todo: (m3: number) => `Usar todo el saldo (${m3t(m3)} m³)`,
  trayendo: (numero: string, i: number, n: number) => `Trayendo ${numero} (${i} de ${n})…`,
  alcanza: "Alcanza con el saldo: no se hace NP nueva.",
  resto: (m3: number, n: number, lista: string, resto: number) => `Toma ${m3t(m3)} m³ de ${n} NP (${lista}) y ${m3t(resto)} m³ van en una NP nueva.`,
  no_usar: "No usar esta",
  motivo: "Motivo: por qué no se usa esta NP",
  precio: "Precio: en Zomatik",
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
  const plantaPedido = o.pedido.plantId ? o.plantas[o.pedido.plantId] || "la planta del pedido" : "la planta del pedido"
  const equivs = equivalentesDe(formula, o.formulas)
  const porCodigo = new Map<string, FormulaEquiv[]>()
  for (const f of o.formulas) if (f.zomatik_articulo_codigo) porCodigo.set(String(f.zomatik_articulo_codigo), [...(porCodigo.get(String(f.zomatik_articulo_codigo)) || []), f])
  const out: (NpSaldoCliente & { rango: number })[] = []
  for (const np of o.nps) {
    if (!esSerieRebucret(np.numero)) continue
    const remito: "R" | "X" = np.comprobante === "16" ? "X" : "R"
    const hormigon = np.renglones.filter((r) => !esRenglonServicio(r, o.servicios))
    const base = {
      numero: np.numero, comprobante: np.comprobante, remito, fecha: np.fecha, usable: false, equivalente: false, pendiente: null as number | null, libre: null as number | null,
      articulo: hormigon.map((r) => r.nombre || r.codigo).join(", ") || null, np_id: null as string | null, formula_id: null as string | null, plant_id: null as string | null,
      planta: null as string | null, conRemitos: np.renglones.some((r) => r.entregado > 0.001), remitos: np.remitos,
    }
    const fila = (estado: EstadoSaldo, texto: string, extra: Partial<NpSaldoCliente> = {}, rango = 3) => out.push({ ...base, estado, texto, ...extra, rango })
    if (!hormigon.length) {
      fila("solo_bombeo", MSJ_SALDO.solo_bombeo(np.renglones.map((r) => `${r.nombre || r.codigo} ${m3t(r.pendiente)}`).join(", ")))
      continue
    }
    if (!formula) {
      fila("sin_formula", `${hormigon.map((r) => `${r.nombre || r.codigo} ${m3t(r.pendiente)} m³`).join(", ")}`)
      continue
    }
    // ¿Ya está en el sistema con el mismo hormigón (o el equivalente)? Se muestra lo libre del sistema
    const filas = o.enSistema.filter((x) => numeroNormalizado(x.numero) === numeroNormalizado(np.numero) && x.estado === "ok" && x.saldo_decision !== "cerrada" && x.saldo_decision !== "devolver")
    const delArticulo = (fId: string | null) => {
      const f = o.formulas.find((y) => y.id === fId)
      return f?.zomatik_articulo_codigo ? Number(f.zomatik_articulo_codigo) : null
    }
    const mismo = filas.find((x) => delArticulo(x.formula_id) === Number(formula.zomatik_articulo_codigo))
    const eqFila = mismo ? null : filas.find((x) => equivs.some((e) => Number(e.zomatik_articulo_codigo) === delArticulo(x.formula_id)))
    if (o.pedido.remito && o.pedido.remito !== remito && (mismo || eqFila || hormigon.some((r) => r.codigo === String(formula.zomatik_articulo_codigo) || equivs.some((e) => String(e.zomatik_articulo_codigo) === r.codigo)))) {
      fila("otro_remito", MSJ_SALDO.otro_remito(remito))
      continue
    }
    if (mismo) {
      const libre = Math.max(0, Number(mismo.libre) || 0)
      if (libre > 0.001) fila("en_sistema", MSJ_SALDO.en_sistema(libre), { usable: true, libre, np_id: mismo.np_id, formula_id: mismo.formula_id, plant_id: mismo.plant_id }, 0)
      else fila("sin_pendiente", MSJ_SALDO.sin_pendiente, { np_id: mismo.np_id })
      continue
    }
    if (eqFila) {
      const libre = Math.max(0, Number(eqFila.libre) || 0)
      const planta = (eqFila.plant_id && o.plantas[eqFila.plant_id]) || "otra planta"
      if (libre > 0.001) fila("en_sistema", MSJ_SALDO.equivalente_en_sistema(libre, planta), { usable: true, equivalente: true, libre, np_id: eqFila.np_id, formula_id: eqFila.formula_id, plant_id: eqFila.plant_id, planta }, 1)
      else fila("sin_pendiente", MSJ_SALDO.sin_pendiente, { np_id: eqFila.np_id })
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
      if (deOtra && !hormigon.some((r) => (porCodigo.get(r.codigo) || []).some((f) => f.plant_id === o.pedido.plantId)))
        fila("otra_planta", MSJ_SALDO.otra_planta(o.plantas[deOtra.plant_id!] || "otra planta", plantaPedido), { planta: o.plantas[deOtra.plant_id!] || null })
      else fila("otro_hormigon", MSJ_SALDO.otro_hormigon(base.articulo || "otro"))
      continue
    }
    const nombre = mios[0].nombre || mios[0].codigo
    if (mios.length > 1) {
      fila("renglon_doble", MSJ_SALDO.renglon_doble(nombre), { articulo: nombre })
      continue
    }
    const r = mios[0]
    const destino = eq ? { formula_id: eq.id, plant_id: eq.plant_id, planta: (eq.plant_id && o.plantas[eq.plant_id]) || "otra planta" } : { formula_id: formula.id, plant_id: o.pedido.plantId, planta: null }
    if (!(r.pendiente > 0.001)) {
      fila("sin_pendiente", MSJ_SALDO.sin_pendiente, { articulo: nombre })
      continue
    }
    if (r.entregado > 0.001 && !o.conPrevios) {
      fila("con_remitos", MSJ_SALDO.con_remitos, { articulo: nombre, pendiente: r.pendiente, ...destino })
      continue
    }
    const previos = r.entregado > 0.001 ? ` (${MSJ_SALDO.con_remitos_sirve})` : ""
    if (eq) fila("equivalente", `${MSJ_SALDO.equivalente(r.pendiente, destino.planta!)}${previos}`, { usable: true, equivalente: true, articulo: nombre, pendiente: r.pendiente, ...destino }, 1)
    else fila("sirve", `${MSJ_SALDO.sirve(r.pendiente)}${previos}`, { usable: true, articulo: nombre, pendiente: r.pendiente, ...destino }, 0)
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
