/**
 * Aviso "Este cliente tiene NP con saldo sin remitir" en el formulario del pedido (30/11/2026: se programó un pedido de
 * Juan Pereyra con «NP nueva» cuando en Zomatik tenía la NP2 0001-00001830 facturada y pendiente, y nadie la vio).
 *
 * Con «NP nueva» y el cliente elegido, el bloque de la NP avisa solo (sin abrir «Traer NP de Zomatik»). Candidatas:
 *   1. NP con saldo de nuestra base del mismo cliente (la misma consulta que «Traer NP de Zomatik»: mismo artículo y
 *      planta si ya están).
 *   2. NP pendientes en Zomatik (copia nocturna `zomatik_np_pendientes`) del mismo cliente (por la razón social del
 *      cliente vinculado) que todavía no están en `zomatik_np`. De estas no se sabe artículo ni m³.
 * Funciones puras (sin base ni red): quién entra, el orden y los textos. Máximo 3, la más vieja primero y, cuando se sabe,
 * las del mismo artículo primero.
 *
 * Con «NP de un proyecto» (02/12/2026, docs/specs/2026-12-02-aviso-np-proyecto.md): también avisa, pero solo con las NP
 * con saldo de nuestra base de ESE proyecto (para no generar otra NP del proyecto teniendo una con m³ libres). Las
 * pendientes de Zomatik no se muestran: la copia no dice de qué proyecto son.
 *
 * Freno (03/12/2026, docs/specs/2026-12-03-np-varios-articulos.md 3.7): si alguna NP con saldo del sistema es del MISMO
 * hormigón (`npsQueFrenan`), el pedido no se guarda con «NP nueva» (o «de un proyecto») hasta tocar «Usar esta NP» o
 * «No sirve» con el motivo. Las pendientes de la copia nocturna no frenan (no se sabe el artículo ni los m³).
 *
 * NP reservada por un pedido viejo que no se despachó (08/12/2026, docs/specs/2026-12-04-np-reservada-vieja.md): también
 * entra una NP sin libre si la tiene reservada un pedido de un día que ya pasó y no salió (`reservada_vieja`). Su `libre`
 * es lo disponible (libre + reservado). Con la función de la base (`pasarVieja`) se puede usar y frena; sin ella, solo se
 * informa («Cancelá ese pedido para liberarla»).
 */
import { nombreNormalizado } from "@/lib/zomatik/parseo"
import { comprobanteDeNumero, esSerieRebucret, numeroNormalizado } from "@/lib/zomatik/np"
import type { NpSaldo } from "@/lib/zomatik/np-cliente"
import { disponibleCon, textoAvisoReservada, textoFrenoReservada, type ReservaVieja } from "@/lib/zomatik/np-reservada"

export const MAX_AVISO_NP = 3

/** Una fila de la copia de NP pendientes de Zomatik (sin montos). */
export type NpPendienteZomatik = { numero: string; cliente: string | null; fecha: string | null; fecha_entrega: string | null; estado: string | null; deposito: string | null; origen: string | null }

export type CandidatoAvisoNp = {
  /** sistema: NP con saldo de nuestra base (se elige directo). zomatik: pendiente en Zomatik (se trae al usarla). */
  origen: "sistema" | "zomatik"
  numero: string
  /** AAAA-MM-DD (o null) */
  fecha: string | null
  np_id: string | null
  formula_id: string | null
  formula: string | null
  /** m³ libres (null = no se sabe: las de Zomatik) */
  libre: number | null
  /** true = mismo artículo que el pedido; false = otro hormigón (solo se avisa); null = no se sabe */
  mismoArticulo: boolean | null
  /** Lo que queda ya está facturado (01/12/2026: una NP pagada por adelantado con m³ sin remitir). */
  facturada: boolean
  /** Mismo artículo pero otra fórmula que ya usa otro pedido o tiene remitos (03/12): el código de esa fórmula. No frena:
   *  para usarla hay que cambiar la fórmula del pedido. null = se puede usar con la fórmula del pedido. */
  otraFormula?: string | null
  remito: "R" | "X" | null
  /** La parte reservada por pedidos de días pasados que no se despacharon (08/12); `libre` ya la incluye. */
  reservadaVieja?: ReservaVieja | null
  /** Lo libre de verdad (sin lo reservado por pedidos viejos). Solo con `reservadaVieja`. */
  libreReal?: number | null
  /** Se puede usar con «Usar esta NP». false: una NP que solo tiene reserva vieja sin la función de la base (informativa). */
  usable?: boolean
}

/** "NP2 0001-00001830" → "16|0001-00001830" (o null si no se entiende). Para comparar números de cualquier fuente. */
export function claveNp(numero: unknown): string | null {
  const c = comprobanteDeNumero(numero)
  const n = numeroNormalizado(numero)
  return c && n ? `${c}|${n}` : null
}

/**
 * Las pendientes de Zomatik del cliente: misma razón social (normalizada), serie de REBUCRET y que no estén ya en nuestra
 * base (`yaEnSistema`: números de `zomatik_np`). La copia ya es "pendientes de remitir" (hoy todas en PEND): solo se
 * descarta una que diga anulada o cerrada. Sin repetir número.
 */
export function pendientesDelCliente(pendientes: NpPendienteZomatik[], razonSocial: string | null | undefined, yaEnSistema: (string | null | undefined)[]): NpPendienteZomatik[] {
  const quien = nombreNormalizado(razonSocial)
  if (!quien) return []
  const ya = new Set(yaEnSistema.map(claveNp).filter(Boolean) as string[])
  const vistas = new Set<string>()
  const out: NpPendienteZomatik[] = []
  for (const p of pendientes) {
    const clave = claveNp(p.numero)
    if (!clave || ya.has(clave) || vistas.has(clave)) continue
    if (p.estado && /ANUL|CERR/i.test(p.estado)) continue
    if (!esSerieRebucret(p.numero)) continue
    if (nombreNormalizado(p.cliente) !== quien) continue
    vistas.add(clave)
    out.push(p)
  }
  return out
}

const soloDia = (s: string | null | undefined) => {
  const m = String(s ?? "").match(/^(\d{4}-\d{2}-\d{2})/)
  return m ? m[1] : null
}

/** ¿La NP quedó con saldo y factura? Sale del mensaje del saldo ("Con factura F2 0001-…: se despacharon…"). */
export const saldoFacturado = (mensaje: string | null | undefined) => /^con factura\b/i.test(String(mensaje ?? "").trim())

/**
 * Las candidatas del aviso, ordenadas: primero las del mismo artículo (cuando se sabe), después las que no se sabe; dentro
 * de cada grupo, la más vieja primero. Con `formulaId`, `sistema` viene ya filtrada por artículo (como la pide el bloque
 * de la NP): son del mismo artículo. `otras` = las demás NP con saldo del cliente en la planta (de cualquier hormigón): las
 * que no están en `sistema` son de otro hormigón, van al final y solo se avisan. Una de Zomatik que ya está en el sistema
 * no se repite. Máximo `max`.
 */
export function candidatosAvisoNp(o: { sistema: NpSaldo[]; otras?: NpSaldo[]; zomatik: NpPendienteZomatik[]; formulaId?: string | null; proyectoCodigo?: number | null; max?: number; pasarVieja?: boolean }): { lista: CandidatoAvisoNp[]; resto: number } {
  const todos: CandidatoAvisoNp[] = []
  const claves = new Set<string>()
  // Con proyecto: solo las de ese proyecto (del mismo hormigón), y nada de Zomatik (no se sabe de qué proyecto son)
  const conProyecto = !!o.proyectoCodigo
  const delArticulo = new Set(o.sistema.map((x) => x.id))
  const otras = o.formulaId && !conProyecto ? (o.otras ?? []).filter((x) => !delArticulo.has(x.id)) : []
  for (const x of [...o.sistema, ...otras]) {
    // Reservada por pedidos viejos sin despachar (08/12): con la función de la base cuenta como disponible; sin ella, una
    // NP con libre sigue como hoy (solo su libre) y una sin libre se muestra solo como información
    const rv = x.reservada_vieja && x.reservada_vieja.m3 > 0.001 ? x.reservada_vieja : null
    const libre = Number(x.libre) || 0
    const conVieja = !!rv && (!!o.pasarVieja || !(libre > 0.001))
    if ((!(libre > 0.001) && !rv) || x.saldo_decision === "devolver" || x.saldo_decision === "cerrada") continue
    if (conProyecto && x.proyecto_codigo !== o.proyectoCodigo) continue
    const clave = claveNp(x.numero)
    if (clave) claves.add(clave)
    todos.push({
      origen: "sistema", numero: x.numero || "NP", fecha: soloDia(x.fecha_zomatik) || soloDia(x.fecha), np_id: x.id, formula_id: x.formula_id, formula: x.formula,
      libre: conVieja && o.pasarVieja ? disponibleCon(libre, rv) : libre, mismoArticulo: o.formulaId ? delArticulo.has(x.id) : null, remito: x.remito ?? null, facturada: saldoFacturado(x.saldo_mensaje),
      otraFormula: o.formulaId && delArticulo.has(x.id) && x.formula_fija && x.formula_id !== o.formulaId ? x.formula || "otra" : null,
      ...(conVieja ? { reservadaVieja: rv, libreReal: libre } : {}),
      usable: conVieja ? !!o.pasarVieja : true,
    })
  }
  for (const p of conProyecto ? [] : o.zomatik) {
    const clave = claveNp(p.numero)
    if (!clave || claves.has(clave)) continue
    claves.add(clave)
    const c = comprobanteDeNumero(p.numero)
    todos.push({ origen: "zomatik", numero: p.numero, fecha: soloDia(p.fecha), np_id: null, formula_id: null, formula: null, libre: null, mismoArticulo: null, facturada: false, remito: c === "16" ? "X" : c === "15" ? "R" : null })
  }
  // Las que se pueden usar con la fórmula del pedido primero (son las que frenan); las de otra fórmula fija, después
  const rango = (c: CandidatoAvisoNp) => (c.mismoArticulo === true ? (c.otraFormula ? 1 : 0) : c.mismoArticulo === null ? 2 : 3)
  todos.sort((a, b) => rango(a) - rango(b) || (a.fecha ?? "9999").localeCompare(b.fecha ?? "9999") || a.numero.localeCompare(b.numero))
  const max = o.max ?? MAX_AVISO_NP
  return { lista: todos.slice(0, max), resto: Math.max(0, todos.length - max) }
}

/**
 * ¿Se muestra el aviso? Solo con la llave de la planta, el cliente elegido, el pedido sin NP propia y «NP nueva» (sin
 * proyecto) o «NP de un proyecto» con el proyecto elegido (ahí, solo las NP de ese proyecto: `candidatosAvisoNp`).
 */
export function debeAvisarNpConSaldo(o: { activo: boolean; lista: boolean; soloLectura?: boolean; clientId: string | null | undefined; tipo: string; npId?: string | null; proyectoCodigo?: number | null; yaTieneNp: boolean; fueraDeNp?: boolean }): boolean {
  if (!o.activo || !o.lista || o.soloLectura || !o.clientId || o.npId) return false
  const nueva = o.tipo === "nueva" && !o.proyectoCodigo
  const deProyecto = o.tipo === "proyecto" && !!o.proyectoCodigo
  if (!nueva && !deProyecto) return false
  return !o.yaTieneNp && !o.fueraDeNp
}

const m3t = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 1 })
/** "2026-02-10" → "10/02". */
export const diaMes = (s: string | null | undefined) => {
  const d = soloDia(s)
  return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : ""
}

/**
 * "NP2 0001-00001830 (10/02, H30-620-15 B (HUD), 46 m³ libres)" o "NP2 0001-00001830 del 10/02, pendiente en Zomatik".
 * Reservada por un pedido viejo: "NP2 0001-00001830 · 40 m³ · reservada por el pedido del 21/11, que no se despachó. ¿Usarla?".
 */
export function textoCandidato(c: CandidatoAvisoNp): string {
  if (c.origen === "zomatik") return `${c.numero}${c.fecha ? ` del ${diaMes(c.fecha)}` : ""}, pendiente en Zomatik`
  if (c.reservadaVieja) return textoAvisoReservada({ numero: c.numero, libre: Number(c.libreReal) || 0, reserva: c.reservadaVieja, usable: c.usable !== false })
  const partes = [diaMes(c.fecha), c.formula, c.libre !== null ? `${m3t(c.libre)} m³ libres${c.facturada ? " ya facturados" : ""}` : ""].filter(Boolean)
  return `${c.numero}${partes.length ? ` (${partes.join(", ")})` : ""}`
}

// ---------------------------------------------------------------------------
// Freno: NP nueva con una NP con saldo del mismo hormigón (03/12/2026)
// ---------------------------------------------------------------------------

/**
 * Las candidatas que frenan «NP nueva»: del sistema, del mismo artículo (se sabe), con algo libre y que no están entre
 * las descartadas con «No sirve». Las de `candidatosAvisoNp` ya vienen sin las cerradas o para devolver y, con proyecto,
 * solo las de ese proyecto (pedir la lista sin tope: `max` grande).
 */
export function npsQueFrenan(lista: CandidatoAvisoNp[], o: { descartadas?: string[] | null } = {}): CandidatoAvisoNp[] {
  const fuera = new Set(o.descartadas ?? [])
  return lista.filter((c) => c.origen === "sistema" && c.mismoArticulo === true && !c.otraFormula && c.usable !== false && !!c.np_id && Number(c.libre) > 0.001 && !fuera.has(c.np_id))
}

/** R/X: lo que dice cada uno, para el aviso de otro remito. */
const textoRemito = (r: "R" | "X") => (r === "R" ? "con factura (R)" : "sin factura (X)")
/**
 * La NP con saldo es de otro tipo de remito que el pedido (15/12/2026: Santa Rita 11/12, el pedido se cargó en X y la NP
 * 1218 con saldo era R; se generó una NP nueva y hubo que rehacer los remitos). No frena: lo dice claro y el botón
 * «Usar esta NP» pasa el pedido al remito de la NP.
 */
export const msjOtroRemitoAviso = (np: "R" | "X", pedido: "R" | "X") =>
  `Esta NP es ${textoRemito(np)} y el pedido está ${textoRemito(pedido)}. Si el pedido va ${np === "R" ? "con factura" : "sin factura"}, usala: el pedido pasa a ${np}.`
/** El botón «Usar esta NP» cuando el remito es otro. */
export const botonOtroRemito = (np: "R" | "X") => `Usar esta NP (pasa a ${np})`

/** La línea de una NP con saldo de otra fórmula del mismo artículo que ya se usa con la suya (no se puede usar así). */
export const msjOtraFormulaAviso = (formula: string) => `Es de otra fórmula (${formula}): para usarla, cambiá la fórmula del pedido a ${formula}.`

/** Clave única de una candidata (las hermanas comparten el número): el id de la NP, o el número si es de Zomatik. */
export const claveCandidato = (c: CandidatoAvisoNp) => c.np_id || `z:${c.numero}`

/** Lo que frena el guardado: las NP (id, número y libres). `reservas`: la parte reservada por pedidos viejos (o null), y
 *  entonces `libres` es lo disponible. */
export type BloqueoSaldo = { np_ids: string[]; numeros: string[]; libres: number[]; reservas?: (ReservaVieja | null)[] }
/** «No sirve» confirmado: el motivo y las NP que se descartaron. */
export type DescarteSaldoForm = { motivo: string; np_ids: string[] }

export const MOTIVO_DESCARTE_MIN = 5
export const MOTIVO_DESCARTE_MAX = 200
/** El motivo de «No sirve»: de 5 a 200 caracteres (sin contar los espacios de los costados). */
export const motivoDescarteValido = (m: unknown) => {
  const t = String(m ?? "").trim()
  return t.length >= MOTIVO_DESCARTE_MIN && t.length <= MOTIVO_DESCARTE_MAX
}

/** ¿El descarte cubre todas las NP que frenan? (otra NP con saldo vuelve a frenar). */
export function descarteCubre(b: BloqueoSaldo | null, d: DescarteSaldoForm | null): boolean {
  if (!b || !b.np_ids.length) return true
  if (!d || !motivoDescarteValido(d.motivo)) return false
  return b.np_ids.every((id) => d.np_ids.includes(id))
}

/** El bloqueo a partir de las candidatas que frenan (null si ninguna). */
export function bloqueoDe(frenan: CandidatoAvisoNp[]): BloqueoSaldo | null {
  if (!frenan.length) return null
  const b: BloqueoSaldo = { np_ids: frenan.map((c) => c.np_id!), numeros: frenan.map((c) => c.numero), libres: frenan.map((c) => Number(c.libre) || 0) }
  if (frenan.some((c) => c.reservadaVieja)) b.reservas = frenan.map((c) => c.reservadaVieja ?? null)
  return b
}

export const TITULO_FRENO_SALDO = "Este cliente tiene NP con saldo de este hormigón. Usala o decí por qué no sirve."

/** «NP X, 21 m³ libres» (una o varias); reservada por un pedido viejo: «NP X, 40 m³, reservada por el pedido del 21/11 que no salió». */
const conLibres = (b: BloqueoSaldo) =>
  b.numeros
    .map((n, i) => {
      const r = b.reservas?.[i]
      return r ? textoFrenoReservada(n, Math.max(0, (b.libres[i] ?? 0) - r.m3), r) : `${n}, ${m3t(b.libres[i] ?? 0)} m³ libres`
    })
    .join("; ")

/** El cartel al tocar Guardar con el freno sin resolver. */
export const msjNoGuardaHaySaldo = (b: BloqueoSaldo) =>
  `${b.numeros.length > 1 ? "Hay NP" : "Hay una NP"} con saldo de este hormigón (${conLibres(b)}): tocá «Usar esta NP» o «No sirve» con el motivo.`

/** La línea gris del descarte confirmado. */
export const textoDescarte = (numeros: string[], motivo: string) => `NP nueva aunque había ${numeros.join(", ") || "NP"} con saldo. Motivo: ${motivo.trim()}`
