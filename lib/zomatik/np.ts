/**
 * Zomatik · Z2 · Nota de pedido al programar — funciones puras (sin red, sin base, sin imports en tiempo de ejecución).
 * Se prueban con `npm run test:zomatik-np`. Especificación: docs/migracion-loop/zomatik.md, secciones 22, 23 y 24.
 *
 *   - Estados de cada NP que genera el sistema y qué se muestra.
 *   - Serie de numeración de REBUCRET (la NP no puede caer en la de RUTA 25 - CONCRETUS, 23.3).
 *   - Marca "Sistema Rebucret · pedido N" en las observaciones (23.3 d).
 *   - Lectura de las páginas de Zomatik que usa el robot: formulario de la NP, datos del cliente, listas, detalle
 *     (renglones), listado de pedidos y los `alert()` de error.
 *   - Cuerpos en ISO-8859-1 (Zomatik sirve y lee en latin1).
 *   - Planificación: qué NP hay que crear, vaciar o anular para un pedido (una NP por pedido y día; si se agranda,
 *     NP adicional por la diferencia; si se cancela, vaciar).
 *   - Control del despacho: modo aviso (2 semanas) y modo duro.
 */
import type { Bombeo, PreciosItems, TipoBomba } from "@/lib/bombeo"

/**
 * Lo que dice el robot cuando el renglón de la NP nueva quedaría en costo 0: la lista no tiene precio para el artículo
 * (0 o vacío) y el pedido no trae uno puesto a mano. No se graba: con total $0 Zomatik no muestra ni Autorizar ni REMITO
 * y el remito esperaría para siempre (20/11, NP 0001-00001200 y NP2 0001-00002127). Sin montos.
 */
export const MSJ_SIN_PRECIO = "El artículo no tiene precio en la lista de Zomatik"
/** Le tiene que servir a quien programa y no puede poner precios (lo ve en el pedido): a quién avisarle y qué sigue. */
export const msjSinPrecio = (articulo: string | null | undefined) =>
  `${MSJ_SIN_PRECIO}${articulo ? ` (${articulo})` : ""}. Avisale a Juan: hay que cargarlo en la lista, o un gerencial pone el precio en el pedido. Después, «Generar NP ahora».`

// ── Fibra en la NP (docs/specs/2026-11-25-fibra-en-np.md) ──

/** Comienzo del mensaje cuando falta el precio de la fibra (para reconocerlo). */
export const MSJ_SIN_PRECIO_FIBRA = "Falta el precio de"
/**
 * La lista con que sale la NP no tiene precio para la fibra en la copia de Zomatik (zomatik_lista_precios). Lo más
 * común (25/11): el artículo tiene "Exportar en Lista de Precios: No" y no sale en el export. Sin montos.
 */
export const msjSinPrecioFibra = (articulo: string, lista: string | null | undefined) =>
  `${MSJ_SIN_PRECIO_FIBRA} ${articulo || "la fibra"} en la lista${lista ? ` ${lista}` : ""}. En Zomatik, en la ficha de ${articulo || "la fibra"}, poné «Exportar en Lista de Precios: Sí» (y que tenga precio en la lista); después tocá «Actualizar» en el precio del pedido y «Generar NP ahora».`
/** La fibra del pedido supera el tope: la NP no la manda nunca (FIBRA_MAX_KG_M3, lib/fibra.ts). */
export const msjFibraFueraDeTope = (kgM3: number, tope: number) =>
  `La fibra del pedido (${String(Math.round(kgM3 * 1000) / 1000).replace(".", ",")} kg/m³) supera el tope de ${tope} kg/m³: no se manda a Zomatik. Corregí la fibra en el pedido y tocá «Generar NP ahora».`
export const msjFibraSinArticulo = (codigo: number) =>
  `El artículo de la fibra (${codigo}) no está en la copia de artículos de Zomatik. Tocá «Actualizar desde Zomatik» en Vínculos y después «Generar NP ahora».`
export const msjProyectoSinFibra = (articulo: string) =>
  `El proyecto no tiene ${articulo || "la fibra"} y el pedido lleva fibra. Agregala al proyecto en Zomatik (o sacá la fibra del pedido) y tocá «Generar NP ahora».`
export const msjProyectoPocaFibra = (articulo: string, queda: number, kg: number) =>
  `Al proyecto le quedan ${String(queda).replace(".", ",")} kg de ${articulo || "fibra"} y el pedido necesita ${String(kg).replace(".", ",")} kg. Agrandá la fibra del proyecto en Zomatik o mandá el resto a una NP nueva.`

// ── Bombeo en la NP (docs/specs/2026-12-02-bombeo-en-np.md y 2026-12-09): m3 BOMBEADOS y BOMBA DE ARRASTRE o BOMBA PLUMA ──
// Sin precio en la copia de la lista: el mismo mensaje que la fibra (`msjSinPrecioFibra`, con el nombre del artículo).

/** El artículo del bombeo no está en la copia de artículos (sin código de sistema no se puede agregar). */
export const msjServicioSinArticulo = (codigo: number) =>
  `Falta ${codigo} en la copia de artículos: tocá «Actualizar desde Zomatik» en Vínculos.`
/** El proyecto no tiene el artículo del bombeo (spec 2026-12-09, 6.2): con el tipo de bomba y, en una NP sin programar, qué hacer. */
export const msjProyectoSinBombeo = (articulo: string, tipo: "arrastre" | "pluma" = "arrastre", sinProgramar = false) =>
  `El proyecto no tiene ${articulo || "el bombeo"} y el pedido lleva bomba ${tipo === "pluma" ? "pluma" : "de arrastre"} de Rebucret. Agregalo al proyecto en Zomatik ${sinProgramar ? "(o anulala y generala con «La trae el cliente»)." : "(o cambiá el pedido a «La trae el cliente»)."}`
export const msjProyectoPocoBombeo = (articulo: string, queda: number, cantidad: number, unidad: string) =>
  `Al proyecto le quedan ${String(queda).replace(".", ",")} ${unidad} de ${articulo || "bombeo"} y el pedido necesita ${String(cantidad).replace(".", ",")} ${unidad}. Agrandalo en el proyecto en Zomatik o mandá el resto a una NP nueva.`

/**
 * Lo que dice `autorizarNp` cuando la fila de la NP no trae ni el ícono Autorizar ni el link REMITO (quedó en $0, ya
 * está remitida…). No se arregla sola: después de MAX_ESPERA_AUTORIZAR intentos seguidos así se deja de reintentar.
 */
export const MSJ_NI_AUTORIZAR_NI_REMITO = "la NP no muestra ni Autorizar ni REMITO"
/** Intentos seguidos (uno cada 10 min: 1 hora) antes de dejar de esperar una NP que no muestra ni Autorizar ni REMITO. */
export const MAX_ESPERA_AUTORIZAR = 6
export const msjNiAutorizarNiRemito = (numero: string | null | undefined) => `La ${numero || "NP"} no muestra ni Autorizar ni REMITO en Zomatik: revisala (¿quedó en $0?, ¿ya está remitida?).`
/** Cuántos intentos lleva la NP según su mensaje ("… (intento 3 de 6)"): `zomatik_np` no tiene otro contador libre. */
export function intentosAutorizar(mensaje: string | null | undefined): number {
  return Number(String(mensaje ?? "").match(/\(intento (\d+) de \d+\)/)?.[1] || 0)
}

// ---------------------------------------------------------------------------
// Falta de vínculo con Zomatik (el robot frena antes de tocar nada)
// ---------------------------------------------------------------------------

/** Lo que dice el robot cuando el cliente no tiene código de Zomatik (los tests comparan el texto completo). */
export const MSJ_SIN_CLIENTE = "El cliente no está vinculado con Zomatik"
/** Lo que dice el robot cuando la fórmula no tiene artículo (o el artículo no tiene "Codigo Sistema"). */
export const MSJ_SIN_ARTICULO = "La fórmula no está vinculada con un artículo de Zomatik"

/** ¿El error de la NP es porque falta vincular el cliente o la fórmula? (se resuelve vinculando desde el pedido). */
export function esFaltaDeVinculo(mensaje: string | null | undefined): boolean {
  const m = String(mensaje ?? "")
  return m.startsWith(MSJ_SIN_CLIENTE) || m.startsWith(MSJ_SIN_ARTICULO)
}

/**
 * NP «esperando vínculo» (10/12/2026, docs/specs/2026-12-10-formula-sin-articulo.md, decisión 3): no es un estado de la
 * base, es la NP en "error" porque falta vincular el cliente o la fórmula. Sale sola cuando alguien vincula.
 */
export function esperandoVinculo(np: { estado: string; mensaje?: string | null }): boolean {
  return np.estado === "error" && esFaltaDeVinculo(np.mensaje)
}

// ---------------------------------------------------------------------------
// Estados
// ---------------------------------------------------------------------------

/**
 * pendiente  todavía no está en Zomatik (o Zomatik no respondió): reintento automático cada 10 min
 * generando  el robot la está cargando (si queda colgada más de 3 min, se trata como "cortada": primero se busca la marca)
 * ok         grabada y encontrada en el listado de REBUCRET con su número
 * revisar    cayó en otra sucursal, no aparece después de grabar o tiene remitos al cancelar: lo mira un gerencial
 * error      Zomatik (o el control previo) dijo que no: falta un dato. No se reintenta sola hasta que cambie el pedido
 * vaciar     el pedido se canceló: hay que borrar sus renglones y grabar (23.4)
 * vaciando   el robot la está vaciando
 * vaciada    quedó con total 0 y sin ítems
 * anulada    nunca llegó a Zomatik y ya no hace falta (pedido cancelado o rehecho antes de generarla)
 */
export const ESTADOS_NP = ["pendiente", "generando", "ok", "revisar", "error", "vaciar", "vaciando", "vaciada", "anulada"] as const
export type EstadoNp = (typeof ESTADOS_NP)[number]
export type TipoNp = "nueva" | "proyecto"

export const TEXTO_ESTADO: Record<EstadoNp, string> = {
  pendiente: "NP pendiente",
  generando: "Generando NP…",
  ok: "NP",
  revisar: "NP: revisar",
  error: "NP con error",
  vaciar: "NP: falta vaciar",
  vaciando: "Vaciando NP…",
  vaciada: "NP vaciada",
  anulada: "NP anulada",
}

/** Las que cuentan como "la NP del pedido" (las que siguen vivas). */
export const VIGENTES: EstadoNp[] = ["pendiente", "generando", "ok", "revisar", "error"]
/** Las que todavía no llegaron a Zomatik (se pueden rehacer sin tocar nada allá). */
export const SIN_GRABAR: EstadoNp[] = ["pendiente", "error"]

/** Minutos sin terminar después de los cuales "generando" / "vaciando" se considera cortado. */
export const MIN_CORTADA = 3
/** Cada cuánto se reintenta una NP pendiente. */
export const MIN_REINTENTO = 10

// ---------------------------------------------------------------------------
// Comprobante y serie de numeración
// ---------------------------------------------------------------------------

export const SUCURSAL_REBUCRET = "18"
export const SUCURSAL_RUTA25 = "17"

/** R (con factura) → 15 Nota de Pedido · X (sin factura) → 16 Nota de Pedido 2 (spec 5.2 y 20.2). */
export function comprobanteDe(remitoTipo: string | null | undefined): "15" | "16" | null {
  if (remitoTipo === "R") return "15"
  if (remitoTipo === "X") return "16"
  return null
}

export const PREFIJO: Record<"15" | "16", "NP" | "NP2"> = { "15": "NP", "16": "NP2" }

/** "en 1" va con la NP y "en 2" con la NP2 (spec 5.3). */
export const LISTA_DE: Record<"15" | "16", "en 1" | "en 2"> = { "15": "en 1", "16": "en 2" }

/**
 * Serie de REBUCRET (23.3 b): NP 0001-00001xxx y NP2 0001-00002xxx. RUTA 25 va por 0001-00007xxx (NP) y
 * 0001-00006xxx (NP2). Se acepta de 1.000 a 5.999 en punto 0001: deja lugar para que la serie crezca años y nunca
 * toca la de RUTA 25. Si Zomatik cambia los talonarios, se ajusta acá.
 */
export const SERIE_REBUCRET = { punto: "0001", desde: 1000, hasta: 5999 }

/** "1-1176", "0001-00001176" o "NP 0001-00001176" → "0001-00001176" (o null). */
export function numeroNormalizado(s: unknown): string | null {
  const m = String(s ?? "").trim().match(/(\d{1,4})\s*-\s*(\d{1,8})\s*$/)
  if (!m) return null
  return `${m[1].padStart(4, "0")}-${m[2].padStart(8, "0")}`
}

export function esSerieRebucret(numero: unknown): boolean {
  const n = numeroNormalizado(numero)
  if (!n) return false
  const [punto, nro] = n.split("-")
  const v = Number(nro)
  return punto === SERIE_REBUCRET.punto && v >= SERIE_REBUCRET.desde && v <= SERIE_REBUCRET.hasta
}

/**
 * Bloque de 100 números para buscar en el listado de pedidos ("NP2 0001-00002095" → "0001-000020"): el control de NP
 * eliminadas busca el bloque entero, así la búsqueda trae las vecinas de la serie y se sabe que el listado respondió.
 */
export function bloqueNp(numero: unknown): string | null {
  const n = numeroNormalizado(numero)
  return n ? n.slice(0, -2) : null
}

/** "NP 0001-00001176" / "NP2 0001-00002080". */
export function numeroCompleto(comprobante: "15" | "16", numero: string): string {
  return `${PREFIJO[comprobante]} ${numeroNormalizado(numero) || numero}`
}

/** "NP2 0001-00002080" → "16"; "NP 0001-…" → "15". */
export function comprobanteDeNumero(s: unknown): "15" | "16" | null {
  const t = String(s ?? "").trim().toUpperCase()
  if (/^NP2\s/.test(t)) return "16"
  if (/^NP\s/.test(t)) return "15"
  return null
}

// ---------------------------------------------------------------------------
// Marca en las observaciones
// ---------------------------------------------------------------------------

/**
 * "Sistema Rebucret - pedido 1a2b3c4d - NP 1" — única por NP (n = 1 la primera, 2… las adicionales). Con guiones: el "·"
 * de antes llegaba a Zomatik como "�" (28/10). `tieneMarca` encuentra las dos formas (la vieja ya está grabada en NP reales).
 */
export function marcaNp(pedidoId: string, n: number): string {
  return `Sistema Rebucret - pedido ${String(pedidoId).replace(/-/g, "").slice(0, 8)} - NP ${n}`
}

/**
 * NP sin programar (08/12/2026, docs/specs/2026-12-08-np-sin-programar.md, D3): «Sistema Rebucret - NP sin programar
 * 1a2b3c4d» (los 8 primeros del id de la NP, ASCII). Única (la marca es UNIQUE) y el robot la busca como cualquier otra.
 */
export const PREFIJO_SIN_PROGRAMAR = "Sistema Rebucret - NP sin programar "
export function marcaSinProgramar(npId: string): string {
  return `${PREFIJO_SIN_PROGRAMAR}${String(npId).replace(/-/g, "").slice(0, 8)}`
}
/** ¿La NP se generó sin pedido desde «NP sin programar»? (por la marca). */
export function esNpSinProgramar(marca: string | null | undefined): boolean {
  return String(marca ?? "").startsWith(PREFIJO_SIN_PROGRAMAR)
}

const plano = (s: unknown) =>
  String(s ?? "")
    .replace(/\u00c2(?=\u00b7)/g, "") // "Â·": el "·" guardado en UTF-8 y leído en latin1
    .replace(/[\u00b7\ufffd?]/g, " ") // "·", "�" (como quedó en Zomatik el 28/10) o "?": separadores, igual que " - "
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\w]+/g, " ")
    .toLowerCase()
    .trim()

/** ¿El texto tiene la marca? Sin importar mayúsculas, el "·" (que Zomatik puede guardar mal) ni los espacios. */
export function tieneMarca(texto: unknown, marca: string): boolean {
  const m = plano(marca)
  return !!m && ` ${plano(texto)} `.includes(` ${m} `)
}

// ---------------------------------------------------------------------------
// HTML de Zomatik
// ---------------------------------------------------------------------------

function decodificar(s: string): string {
  return String(s ?? "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/gi, "&")
}

const sinComentarios = (html: string) => String(html ?? "").replace(/<!--[\s\S]*?-->/g, "")
const texto = (html: string) => decodificar(String(html ?? "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim()

function atributo(tag: string, nombre: string): string | null {
  const m = tag.match(new RegExp(`\\b${nombre}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"))
  if (!m) return null
  return m[1] ?? m[2] ?? m[3] ?? ""
}

export type CampoForm = { nombre: string; valor: string }

/**
 * Valores CRUDOS de un formulario (lo que mandaría el navegador): inputs (value; radios y checkboxes solo si están
 * tildados), selects (el value de la opción elegida —la última con selected, como el navegador— o la primera) y textareas. Devuelve también el `action`.
 */
export function camposFormulario(html: string, nombreForm: RegExp): { action: string | null; campos: Record<string, string>; orden: CampoForm[] } | null {
  const limpio = sinComentarios(html)
  const forms = limpio.match(/<form\b[\s\S]*?<\/form>/gi) || []
  const form = forms.find((f) => nombreForm.test((f.match(/<form[^>]*>/i) || [""])[0]))
  if (!form) return null
  const cab = (form.match(/<form[^>]*>/i) || [""])[0]
  const orden: CampoForm[] = []
  const re = /<input\b[^>]*>|<select\b[^>]*>[\s\S]*?<\/select>|<textarea\b[^>]*>[\s\S]*?<\/textarea>/gi
  for (const m of form.matchAll(re)) {
    const t = m[0]
    if (/^<input/i.test(t)) {
      const nombre = atributo(t, "name")
      if (!nombre) continue
      const tipo = (atributo(t, "type") || "text").toLowerCase()
      if (["submit", "button", "image", "file", "reset"].includes(tipo)) continue
      if ((tipo === "radio" || tipo === "checkbox") && !/\bchecked\b/i.test(t)) continue
      orden.push({ nombre, valor: decodificar(atributo(t, "value") ?? "") })
    } else if (/^<select/i.test(t)) {
      const nombre = atributo((t.match(/<select[^>]*>/i) || [""])[0], "name")
      if (!nombre) continue
      const ops = [...t.matchAll(/<option\b([^>]*)>/gi)]
      // Como el navegador: si varias opciones dicen "selected", vale la ÚLTIMA (el MATERIAL del proyecto trae
      // "--Comprobantes--" y "Nota de Pedido" las dos con selected; 16/11, el robot tomaba la vacía).
      const elegida = [...ops].reverse().find((o) => /\bselected\b/i.test(o[1])) || ops[0]
      orden.push({ nombre, valor: elegida ? decodificar(atributo(`<option ${elegida[1]}>`, "value") ?? "") : "" })
    } else {
      const nombre = atributo((t.match(/<textarea[^>]*>/i) || [""])[0], "name")
      if (!nombre) continue
      orden.push({ nombre, valor: decodificar(t.replace(/^<textarea[^>]*>/i, "").replace(/<\/textarea>$/i, "")) })
    }
  }
  const campos: Record<string, string> = {}
  for (const c of orden) if (!(c.nombre in campos)) campos[c.nombre] = c.valor
  return { action: atributo(cab, "action"), campos, orden }
}

/** Campos que el robot necesita en el formulario de la NP. Si falta uno, Zomatik cambió el formulario: no se manda nada (spec 12). */
export const CAMPOS_NP = [
  "pedidos_unico", "pedidos", "fparam", "idcliente", "cliente", "razon_social", "cuit", "deposito", "fecha_entrega",
  "observaciones", "observaciones_entrega", "comprobante", "numero", "idlista", "idvendedor", "vendedor", "estado",
] as const

export function faltanCampos(campos: Record<string, string>, lista: readonly string[] = CAMPOS_NP): string[] {
  return lista.filter((c) => !(c in campos))
}

/**
 * Lo que controla `validar()` del formulario de la NP antes de dejar grabar (leído el 16/11 en el MATERIAL del proyecto
 * 576): cliente, vendedor, razón social, depósito, comprobante, número "dddd-dddddddd", fecha de entrega (no
 * 0000-00-00), un origen y, con origen 1 (Lista), la lista. Devuelve lo que no pasa (vacío = el navegador grabaría).
 */
export function noPasaValidar(c: Record<string, string>): string[] {
  const vacio = (k: string) => !String(c[k] ?? "").trim() || String(c[k]).trim() === "0"
  const out: string[] = []
  if (vacio("idcliente")) out.push("cliente")
  if (vacio("idvendedor")) out.push("vendedor")
  if (!String(c.razon_social ?? "").trim()) out.push("razón social")
  if (vacio("deposito")) out.push("depósito")
  if (vacio("comprobante")) out.push("comprobante")
  if (!/^\d{4}-\d{8}$/.test(String(c.numero ?? "").trim())) out.push(`número "${c.numero ?? ""}"`)
  const fecha = String(c.fecha_entrega ?? "").trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha === "0000-00-00") out.push(`fecha de entrega "${fecha}"`)
  if (!["1", "2", "3"].includes(String(c.origen ?? ""))) out.push("origen")
  if (String(c.origen ?? "") === "1" && vacio("idlista")) out.push("lista")
  return out
}

/**
 * `traerdatossecundarios.php?fcliente=N` responde los datos separados por "#||#" (del JavaScript del formulario):
 * 0 dirección · 1 localidad · 2 provincia · 3 CP · 4 CUIT · 5 condición de pago · 9 razón social · 10 mail ·
 * 11 IVA · 12 id del vendedor · 13 nombre del vendedor.
 */
export type DatosCliente = {
  direccion: string; localidad: string; provincia: string; cp: string; cuit: string; condicion_pago: string
  razon_social: string; email: string; tipo_iva: string; idvendedor: string; vendedor: string
}

export function datosSecundarios(respuesta: string): DatosCliente | null {
  const t = String(respuesta ?? "")
  if (!t.includes("#||#") || /invalid/i.test(t)) return null
  const v = t.split("#||#").map((x) => x.trim())
  if (v.length < 12) return null
  return {
    direccion: v[0] || "", localidad: v[1] || "", provincia: v[2] || "", cp: v[3] || "", cuit: v[4] || "",
    condicion_pago: v[5] || "", razon_social: v[9] || "", email: v[10] || "", tipo_iva: v[11] || "",
    idvendedor: v[12] && v[12] !== "0" ? v[12] : "", vendedor: v[13] || "",
  }
}

/** Texto de los `alert('...')` sueltos de una respuesta (no los que están dentro de una función del formulario). */
export function alertasDe(html: string): string[] {
  const out: string[] = []
  for (const s of String(html ?? "").matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const js = s[1]
    if (/\bfunction\b/.test(js)) continue
    for (const a of js.matchAll(/alert\(\s*(["'])((?:\\.|(?!\1).)*)\1\s*\)/g)) out.push(a[2].replace(/\\n/g, " ").replace(/\\(.)/g, "$1").replace(/\s+/g, " ").trim())
  }
  return out.filter(Boolean)
}

/** La respuesta de manage_pedidos dice "invalid" cuando el borrador no sirve (el JavaScript la descarta). */
export const respuestaInvalida = (t: string) => /invalid/i.test(String(t ?? ""))

// ── Listas de precios (listado_listas.php) ──

export type Lista = { codigo: number; nombre: string; desde: string | null; estado: string }

export function listasDeListado(html: string): Lista[] {
  const out: Lista[] = []
  const vistos = new Set<number>()
  for (const tr of filasInternas(html)) {
    const m = tr.match(/modificar_listas\.php\?codigo=(\d+)/i)
    if (!m) continue
    const codigo = Number(m[1])
    if (vistos.has(codigo)) continue
    const celdas = (tr.match(/<td\b[^>]*>[\s\S]*?<\/td>/gi) || []).map(texto).filter(Boolean)
    if (celdas.length < 3) continue
    vistos.add(codigo)
    const f = (celdas[1] || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
    out.push({ codigo, nombre: celdas[0], desde: f ? `${f[3]}-${f[2].padStart(2, "0")}-${f[1].padStart(2, "0")}` : null, estado: celdas[2] })
  }
  return out
}

/**
 * La lista que corresponde (20.2, y Bautista el 28/10: "a fines prácticos usá esa"):
 *   - si hay UNA sola lista activa, va para la NP y la NP2, diga o no "en 1" / "en 2" (ej.: "Lista OCTUBRE 2026");
 *   - si hay varias activas, la "en 1" para la NP o la "en 2" para la NP2, y tiene que quedar una sola;
 *   - si no hay ninguna (o no queda una sola), no se genera ("Revisar las listas en Zomatik").
 */
export function listaActiva(listas: Lista[], comprobante: "15" | "16"): { lista: Lista } | { error: string } {
  const clave = LISTA_DE[comprobante]
  const activas = listas.filter((l) => /^activ/i.test(l.estado))
  if (activas.length === 1) return { lista: activas[0] }
  if (!activas.length) return { error: "No hay ninguna lista activa en Zomatik. Revisar las listas en Zomatik." }
  const re = new RegExp(`\\b${clave.replace(" ", "\\s+")}\\b`, "i")
  const delTipo = activas.filter((l) => re.test(l.nombre))
  if (delTipo.length === 1) return { lista: delTipo[0] }
  if (!delTipo.length) return { error: `Hay ${activas.length} listas activas y ninguna "${clave}" en Zomatik (${activas.map((l) => l.codigo).join(", ")}). Revisar las listas en Zomatik.` }
  return { error: `Hay ${delTipo.length} listas activas "${clave}" en Zomatik (${delTipo.map((l) => l.codigo).join(", ")}). Revisar las listas en Zomatik.` }
}

// ── Detalle de la NP (lo que devuelve manage_pedidos.php y lo que muestra la NP abierta) ──

export type Renglon = {
  /** Lo que sigue al nombre de cada campo (codigo<sufijo>, cantidad<sufijo>…): el id del renglón en Zomatik. */
  sufijo: string
  /** Valor de `codigo<sufijo>`: el id del RENGLÓN (5349423), no el del artículo. Es lo que va en `fparam`. */
  codigo: string
  costo: string
  cantidad: string
  observaciones: string
  /** Id para el tacho (`verificar(id)` → `fborrar=id`). */
  borrar: string | null
  /** Código visible del artículo (1.ª celda: 10090020 = `zomatik_articulos.codigo`). */
  codigoArticulo: string
  /** Nombre del artículo (2.ª celda: "H21-620-10 C (CAN)"). */
  nombreArticulo: string
  /** Texto del renglón. */
  articulo: string
  /** TODOS los campos del renglón (codigo, peso, hcosto, costo, apallet, palletcant, cantidad, coeficiente,
   *  observacionesdetalle…), en el orden de la página, como los manda el formulario al grabar. */
  campos: CampoForm[]
}

/** Filas sin otras filas adentro (el layout de Zomatik anida tablas). */
const filasInternas = (html: string) => sinComentarios(html).match(/<tr\b(?:(?!<tr\b)[\s\S])*?<\/tr>/gi) || []

/** Campos de una fila (inputs y textareas con nombre; sin botones ni imágenes). */
function camposDe(html: string): CampoForm[] {
  const out: CampoForm[] = []
  for (const m of html.matchAll(/<input\b[^>]*>|<textarea\b[^>]*>[\s\S]*?<\/textarea>/gi)) {
    const t = m[0]
    const esArea = /^<textarea/i.test(t)
    const nombre = atributo(esArea ? (t.match(/<textarea[^>]*>/i) || [""])[0] : t, "name")
    if (!nombre) continue
    if (!esArea && ["submit", "button", "image", "reset", "file"].includes((atributo(t, "type") || "text").toLowerCase())) continue
    out.push({ nombre, valor: esArea ? decodificar(t.replace(/^<textarea[^>]*>/i, "").replace(/<\/textarea>$/i, "")) : decodificar(atributo(t, "value") ?? "") })
  }
  return out
}

const esRenglonFila = (tr: string) => /name\s*=\s*["']?codigo\d+/i.test(tr) && /name\s*=\s*["']?cantidad\d+/i.test(tr)

/**
 * Renglones del detalle (respuesta real de manage_pedidos.php del 28/10, lib/__fixtures__/zomatik-np): una fila por
 * renglón con `codigo<id>` (hidden, = id del renglón), `costo<id>`, `cantidad<id>`, `observacionesdetalle<id>` y otros;
 * 1.ª celda el código visible del artículo, 2.ª el nombre.
 */
export function renglonesDetalle(html: string): Renglon[] {
  const out: Renglon[] = []
  for (const tr of filasInternas(html)) {
    if (!esRenglonFila(tr)) continue
    const campos = camposDe(tr)
    const valor = (pref: string) => campos.find((c) => new RegExp(`^${pref}\\d+$`, "i").test(c.nombre))
    const cod = valor("codigo")
    if (!cod) continue
    const sufijo = cod.nombre.slice("codigo".length)
    const celdas = tr.match(/<td\b[^>]*>[\s\S]*?<\/td>/gi) || []
    const sinCampos = (c: string) => texto(c.replace(/<input\b[^>]*>|<textarea\b[\s\S]*?<\/textarea>|<a\b[\s\S]*?<\/a>/gi, " "))
    out.push({
      sufijo,
      codigo: cod.valor,
      costo: valor("costo")?.valor ?? "",
      cantidad: valor("cantidad")?.valor ?? "",
      observaciones: valor("observacionesdetalle")?.valor ?? "",
      borrar: tr.match(/verificar\(\s*['"]?(\d+)['"]?\s*\)/i)?.[1] || null,
      codigoArticulo: celdas[0] ? sinCampos(celdas[0]) : "",
      nombreArticulo: celdas[1] ? sinCampos(celdas[1]) : "",
      articulo: sinCampos(tr),
      campos,
    })
  }
  return out
}

/** Campos del detalle que no son de ningún renglón (credito, compraactual, compraactualsib, totalacopio…): el formulario
 *  los manda igual al grabar. */
export function camposSueltosDetalle(html: string): CampoForm[] {
  let resto = sinComentarios(html)
  for (const tr of filasInternas(resto)) if (esRenglonFila(tr)) resto = resto.replace(tr, " ")
  return camposDe(resto)
}

/** ¿Este renglón es el del artículo pedido? Por el código visible (zomatik_articulos.codigo) o por el nombre. Nunca por
 *  `codigo<sufijo>`, que es el id del renglón. */
export function esRenglonDe(r: Renglon, art: { codigo?: number | string | null; nombre?: string | null }): boolean {
  if (art.codigo && r.codigoArticulo.replace(/\D/g, "") === String(art.codigo)) return true
  return !!art.nombre && plano(r.nombreArticulo) === plano(art.nombre)
}

/** ¿La respuesta es la tabla del detalle? (cabecera Codigo/Articulo y el total `#totalcosto`). Si no, no se puede
 *  concluir nada de sus renglones. */
export function esDetalle(html: string): boolean {
  const h = sinComentarios(String(html ?? ""))
  return /id\s*=\s*["']?totalcosto/i.test(h) && /Codigo[\s\S]{0,400}Articulo/i.test(texto(h))
}

/** Total del detalle (`#totalcosto`: "Total: 176.500,00") → 176500; null si no está. */
export function totalDetalle(html: string): number | null {
  const m = sinComentarios(String(html ?? "")).match(/id\s*=\s*["']?totalcosto["']?[^>]*>([\s\S]*?)<\/td>/i)
  if (!m) return null
  return montoListado(texto(m[1]).replace(/^Total:\s*/i, ""))
}

/** Recorte de una respuesta de Zomatik para guardar en Actividad (sin scripts, sin espacios de más, ~2 KB). */
export function recorte(html: string, max = 2000): string {
  return sinComentarios(String(html ?? "")).replace(/<script\b[\s\S]*?<\/script>/gi, "").replace(/\s+/g, " ").trim().slice(0, max)
}

/**
 * `fparam` como lo arma GrabarDatosDetalle() del formulario (leído del JavaScript de modificar_pedidos.php, guardado el
 * 20/10): recorre los campos y por renglón junta el valor de `codigo<id>` (el id del RENGLÓN), `costo<id>` y
 * `cantidad<id>`, más la observación: "codigo,costo,cantidad,observación|||".
 */
export function fparamDe(renglones: Renglon[]): string {
  return renglones.map((r) => `${r.codigo},${r.costo},${r.cantidad},${r.observaciones}|||`).join("")
}

/** Cantidad con punto y hasta 3 decimales ("7.5"), como la toma el formulario. */
export function cantidadTexto(m3: number): string {
  return String(Math.round(Number(m3) * 1000) / 1000)
}

/** Subtotal neto de los renglones (costo × cantidad), para ver que el total del listado quedó en proporción. */
export function subtotalRenglones(rs: { costo: string; cantidad: string }[]): number | null {
  let t = 0
  for (const r of rs) {
    const c = numeroZomatik(r.costo)
    const q = numeroZomatik(r.cantidad)
    if (c === null || q === null) return null
    t += c * q
  }
  return t
}

/** Cambia la cantidad de un renglón (en el renglón y en sus campos). */
export function conCantidad(r: Renglon, m3: number): Renglon {
  const c = cantidadTexto(m3)
  return { ...r, cantidad: c, campos: r.campos.map((x) => (x.nombre.toLowerCase().startsWith("cantidad") ? { ...x, valor: c } : x)) }
}

// ── Precio por m³ de la NP (docs/specs/2026-11-16-precio-en-programacion.md) ──
// El precio de la lista y el `costo` del renglón son NETOS (sin IVA): con la NP (15) Zomatik suma el IVA en el total.

/** Tope del precio por m³ (el mismo CHECK de la base). */
export const PRECIO_MAXIMO = 100_000_000

/** ¿Es un precio por m³ que se puede mandar? Mayor a 0 y menor a 100.000.000. */
export function precioValido(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 && n < PRECIO_MAXIMO
}

/** Lo que se tipea en la pantalla: "170000", "170.000" o "170000,50" → número (null si no se entiende). */
export function precioDeTexto(s: unknown): number | null {
  const t = String(s ?? "").trim()
  if (!t) return null
  return montoListado(t)
}

/** 170000 → "170.000" · 170000.5 → "170.000,5" (sin decimales salvo que los tenga). */
export function textoPrecio(n: number): string {
  return Number(n).toLocaleString("es-AR", { maximumFractionDigits: 3 })
}

/** "−3,7 % de la lista" (null si son iguales o falta uno). */
export function diferenciaConLista(precio: number | null, lista: number | null): string | null {
  if (!precioValido(precio) || !precioValido(lista) || Math.abs(precio - lista) < 0.005) return null
  const pct = ((precio - lista) / lista) * 100
  return `${pct < 0 ? "−" : "+"}${Math.abs(pct).toLocaleString("es-AR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} % de la lista`
}

/**
 * Cambia el precio de un renglón como cuando una persona escribe en el campo Costo: `costo<id>` (TEXT) y `r.costo` (lo
 * que va en `fparam`). `hcosto<id>` (hidden) NO se toca: GrabarDatosDetalle arma fparam con `costo…` (captura del 16/11).
 */
export function conCosto(r: Renglon, precio: number): Renglon {
  const c = cantidadTexto(precio)
  return { ...r, costo: c, campos: r.campos.map((x) => (/^costo\d+$/i.test(x.nombre) ? { ...x, valor: c } : x)) }
}

/** Una NP nueva que ya salió o pudo salir (no pendiente/error/anulada, o cortada en Grabar). */
const npSalio = (n: { tipo: string; estado: string; paso?: string | null }) => n.tipo === "nueva" && (!["pendiente", "error", "anulada"].includes(n.estado) || PASOS_GRABADA.includes(n.paso || ""))

/**
 * ¿El precio del pedido ya no se puede cambiar? Hay una NP nueva del pedido, de esa fórmula, que ya salió o pudo salir
 * (no pendiente/error/anulada, o cortada en Grabar). La misma regla que `zomatik_np_precio_guardar` en la base.
 */
export function precioBloqueado(nps: { tipo: string; formula_id?: string | null; estado: string; paso?: string | null }[], formulaId: string | null): boolean {
  return nps.some((n) => npSalio(n) && (n.formula_id ?? null) === (formulaId ?? null))
}

/** ¿Alguna NP nueva del pedido salió o pudo salir, de la fórmula que sea? (D3 de 2026-12-11-pedido-precio-items) */
export function algunaNpSalio(nps: { tipo: string; estado: string; paso?: string | null }[]): boolean {
  return nps.some(npSalio)
}

/** Los precios por renglón del pedido que ya no se pueden cambiar (por renglón). */
export type ItemsBloqueados = { bombeo_m3: boolean; bomba: boolean; fibra_kg: boolean }

/**
 * ¿Qué precios por renglón del pedido ya no se pueden cambiar? (D5 de docs/specs/2026-12-15-np-agregar-bombeo.md, que
 * cambia el D3 de 2026-12-11 solo para el bombeo). Si salió (o pudo salir) alguna NP nueva del pedido: la fibra, siempre;
 * los m³ bombeados, si alguna NP del pedido tiene ese renglón del sistema (`bombeo_m3`) o hay una edición del pedido en
 * curso (`generando`); la bomba, igual con la columna de su tipo (`bomba_unidades` arrastre, `bomba_pluma_unidades`
 * pluma; sin tipo, cualquiera de las dos). Las NP anuladas o vaciadas no cuentan. La misma regla que
 * `zomatik_np_precio_items_guardar` en la base (migración 202612151200).
 */
export function itemsBloqueados(
  nps: { tipo: string; estado: string; paso?: string | null; bombeo_m3?: number | string | null; bomba_unidades?: number | string | null; bomba_pluma_unidades?: number | string | null }[],
  o: { bombaTipo?: TipoBomba | null; generando?: boolean } = {},
): ItemsBloqueados {
  if (!algunaNpSalio(nps)) return { bombeo_m3: false, bomba: false, fibra_kg: false }
  const vivas = nps.filter((n) => n.estado !== "anulada" && n.estado !== "vaciada")
  const tiene = (k: "bombeo_m3" | "bomba_unidades" | "bomba_pluma_unidades") => vivas.some((n) => Number(n[k]) > 0)
  const bomba = o.bombaTipo === "arrastre" ? tiene("bomba_unidades") : o.bombaTipo === "pluma" ? tiene("bomba_pluma_unidades") : tiene("bomba_unidades") || tiene("bomba_pluma_unidades")
  return { bombeo_m3: !!o.generando || tiene("bombeo_m3"), bomba: !!o.generando || bomba, fibra_kg: true }
}

/** ¿El precio se aparta más de 25 % de la lista? (aviso en ámbar, no frena; P1 de 2026-12-09-np-sp-precio-items). */
export function lejosDeLista(precio: number | null | undefined, lista: number | null | undefined): boolean {
  return precioValido(precio) && precioValido(lista) && Math.abs(precio - lista) / lista > 0.25
}

/** La línea "Precio por m³" del formulario: lo tipeado, si se tocó, si se puede editar ahora y el precio de la lista. */
export type PrecioNpForm = { texto: string; tocado: boolean; editable: boolean; lista: number | null }
export const PRECIO_NP_VACIO: PrecioNpForm = { texto: "", tocado: false, editable: false, lista: null }

/**
 * Qué se manda al guardar el pedido: nada (`undefined`) si no se tocó o no se puede editar; null si quedó vacío o es
 * exactamente el de la lista ("el de la lista", no queda "puesto a mano"); el número si no. 0, negativo o ilegible: error.
 */
export function precioParaEnviar(p: PrecioNpForm): { valor: number | null | undefined } | { error: string } {
  if (!p.tocado || !p.editable) return { valor: undefined }
  if (!p.texto.trim()) return { valor: null }
  const n = precioDeTexto(p.texto)
  if (!precioValido(n)) return { error: MSJ_PRECIO_INVALIDO }
  if (precioValido(p.lista) && Math.abs(n - p.lista) < 0.005) return { valor: null }
  return { valor: n }
}

/**
 * `precio_m3` del cuerpo de "sincronizar": sin el permiso o sin el campo, no se toca (`precio` ausente); null = el de
 * la lista; un número válido; cualquier otra cosa (0, negativo, texto, ≥ 100.000.000) es error (400). Con el precio
 * viene `remito` (R/X de la pantalla).
 */
export function precioDelCuerpo(body: unknown, conPermiso: boolean): { precio?: number | null; remito?: "R" | "X" | null } | { error: string } {
  if (!conPermiso || !body || typeof body !== "object" || !("precio_m3" in body)) return {}
  const b = body as { precio_m3?: unknown; remito?: unknown }
  // El R/X con que la pantalla calculó la lista (así el servidor usa el mismo)
  const remito = b.remito === "R" || b.remito === "X" ? b.remito : null
  if (b.precio_m3 === null) return { precio: null, remito }
  if (typeof b.precio_m3 === "number" && precioValido(b.precio_m3)) return { precio: b.precio_m3, remito }
  return { error: MSJ_PRECIO_INVALIDO }
}

/** Sin montos: estos textos los ve todo Programación y Despacho (zomatik_np.mensaje). */
export const MSJ_PRECIO_BLOQUEADO = "El precio ya está en la NP: no se cambió. Si hace falta, cambialo en Zomatik."
export const MSJ_PRECIO_DISTINTO = "La NP quedó con otro precio en Zomatik: revisala."
export const MSJ_PRECIO_SIN_CONTROL = "No se pudo controlar el precio de la NP en Zomatik: revisala."
export const MSJ_PRECIO_INVALIDO = "El precio tiene que ser mayor a 0"

/**
 * Los precios por renglón que manda la pantalla de la NP sin programar (`precios_items: { bombeo_m3?, bomba?, fibra_kg? }`,
 * spec 2026-12-09-np-sp-precio-items): cada uno un precio válido, `null` (= la lista) o ausente. Sin el permiso, nada
 * (se ignoran). Algo que no es un precio → el error.
 */
export function preciosItemsDelCuerpo(body: unknown, conPermiso: boolean): PreciosItems | { error: string } {
  if (!conPermiso || !body || typeof body !== "object" || !("precios_items" in body)) return {}
  const pi = (body as { precios_items?: unknown }).precios_items
  if (pi === null || pi === undefined) return {}
  if (typeof pi !== "object" || Array.isArray(pi)) return { error: MSJ_PRECIO_INVALIDO }
  const out: PreciosItems = {}
  for (const k of ["bombeo_m3", "bomba", "fibra_kg"] as const) {
    if (!(k in pi)) continue
    const v = (pi as Record<string, unknown>)[k]
    if (v === null) out[k] = null
    else if (precioValido(v)) out[k] = v
    else return { error: MSJ_PRECIO_INVALIDO }
  }
  return out
}

/** Sin la migración de los precios por renglón del pedido (D10 de 2026-12-11-pedido-precio-items). Sin montos. */
export const MSJ_SIN_MIGRACION_ITEMS_PEDIDO = "Falta la migración de precios por renglón: la NP sale con la lista."
/** La base no guardó los precios por renglón del pedido (el pedido sí se guarda). El motivo es de la base, sin montos. */
export const msjPreciosItemsNoGuardados = (motivo: string | null | undefined) => `No se guardaron los precios de la NP: ${motivo || "probá de nuevo"}.`

// ── Precios por renglón en el pedido (docs/specs/2026-12-11-pedido-precio-items.md) ──

/** Los tres inputs de los renglones del pedido (m³ bombeados, bomba, fibra), cada uno como el del precio por m³. */
export type PreciosItemsForm = { bombeo_m3: PrecioNpForm; bomba: PrecioNpForm; fibra_kg: PrecioNpForm }
export const PRECIOS_ITEMS_VACIOS: PreciosItemsForm = { bombeo_m3: PRECIO_NP_VACIO, bomba: PRECIO_NP_VACIO, fibra_kg: PRECIO_NP_VACIO }

/**
 * Qué se manda de los renglones al guardar el pedido: `precioParaEnviar` en cada uno y solo los tocados (vacío o igual
 * a la lista → null). Con la bomba va su tipo (el del formulario): el servidor lo usa de control. Nada tocado → `valor`
 * undefined (no se manda `precios_items`). 0 o ilegible → error.
 */
export function itemsParaEnviar(f: PreciosItemsForm, bombaTipo?: string | null): { valor: PreciosItems | undefined } | { error: string } {
  const out: PreciosItems = {}
  for (const k of ["bombeo_m3", "bomba", "fibra_kg"] as const) {
    const r = precioParaEnviar(f[k])
    if ("error" in r) return r
    if (r.valor !== undefined) out[k] = r.valor
  }
  if ("bomba" in out) out.bomba_tipo = bombaTipo === "arrastre" || bombaTipo === "pluma" ? bombaTipo : null
  return { valor: Object.keys(out).length ? out : undefined }
}

/** Un renglón del bloque «Precios de la NP (sin IVA)»: el precio de lista (null = no está) y por qué unidad. */
export type FilaPrecioNp = { clave: "hormigon" | "bombeo_m3" | "bomba" | "fibra_kg"; etiqueta: string; cantidad: string; lista: number | null; por: string }

/** Lo que hace falta de la respuesta de /api/zomatik/np/precio (los precios de lista; `PrecioNp` de np-cliente). */
type InfoPreciosNp = {
  precio_lista?: number | null
  fibra?: { nombre: string; precio_kg: number | null } | null
  bombeo?: { m3: { precio: number | null }; arrastre: { precio: number | null }; pluma?: { precio: number | null } | null } | null
}

const cant = (n: number, dec = 3) => (Math.round(Number(n) * 1000) / 1000).toLocaleString("es-AR", { maximumFractionDigits: dec })

/**
 * Las filas del bloque de precios (pedido y NP sin programar): el hormigón siempre; m³ bombeados y bomba si `bombeo`
 * (lo que va a la NP) tiene esa cantidad, la llave del bombeo está prendida (`info.bombeo`) y, con pluma, está su
 * artículo; la fibra con `kgFibra` > 0 y la llave de la fibra (`info.fibra`). Quien llama pasa `bombeo` null y `kgFibra`
 * 0 si no van (sin las columnas, sin bomba de Rebucret, con errores en el formulario).
 */
export function filasPreciosNp(o: { info: InfoPreciosNp; bombeo: Bombeo | null; bombaTipo: TipoBomba | "" | null | undefined; kgFibra: number; m3: number; formula: string }): FilaPrecioNp[] {
  const { info, bombeo: b } = o
  const pluma = o.bombaTipo === "pluma"
  const bo = info.bombeo && b && (o.bombaTipo === "arrastre" || (pluma && info.bombeo.pluma)) ? info.bombeo : null
  const bombas = b ? (pluma ? b.pluma : b.unidades) : 0
  return [
    { clave: "hormigon", etiqueta: `Hormigón ${o.formula || ""}`, cantidad: `${cant(o.m3 || 0, 1)} m³`, lista: precioValido(info.precio_lista) ? info.precio_lista : null, por: "/m³" },
    ...(bo && b!.m3 > 0 ? [{ clave: "bombeo_m3" as const, etiqueta: "m³ bombeados", cantidad: `${cant(b!.m3)} m³`, lista: bo.m3.precio, por: "/m³" }] : []),
    ...(bo && bombas > 0 ? [{ clave: "bomba" as const, etiqueta: pluma ? "Bomba pluma" : "Bomba de arrastre", cantidad: cant(bombas), lista: (pluma ? bo.pluma! : bo.arrastre).precio, por: " c/u" }] : []),
    ...(info.fibra && o.kgFibra > 0 ? [{ clave: "fibra_kg" as const, etiqueta: info.fibra.nombre || "Fibra", cantidad: `${cant(o.kgFibra)} kg`, lista: info.fibra.precio_kg, por: "/kg" }] : []),
  ]
}

/** Sin R/X elegido y con una lista distinta para la NP y la NP2: no se sabe cuál. */
export const MSJ_LISTA_SIN_REMITO = "Elegí R o X para saber la lista."

/** "823,4" / "823.4" / "1.234,5" → número. */
export function numeroZomatik(s: unknown): number | null {
  let t = String(s ?? "").replace(/[^\d.,-]/g, "")
  if (!t) return null
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".")
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

// ── Listado de pedidos (HTML) ──

/** `total`: la columna Total del listado ("$ 176.500"), lo que Zomatik tiene GRABADO en la NP (null si no vino). */
export type FilaPedido = { codigo: number; numero: string; fecha: string | null; cliente: string; estado: string; total: number | null }

/** "$ 14.326.400" / "$ 176.500,50" / "$ 0" → número (formato del listado: punto de miles, coma decimal). */
export function montoListado(s: unknown): number | null {
  const t = String(s ?? "").replace(/[$\s]/g, "")
  if (!/^-?[\d.,]+$/.test(t)) return null
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, "") : t)
  return Number.isFinite(n) ? n : null
}

export function pedidosDeListado(html: string): FilaPedido[] {
  const out: FilaPedido[] = []
  const vistos = new Set<number>()
  for (const tr of filasInternas(html)) {
    const m = tr.match(/modificar_pedidos\.php\?codigo=(\d+)/i)
    if (!m) continue
    const codigo = Number(m[1])
    if (vistos.has(codigo)) continue
    const celdas = (tr.match(/<td\b[^>]*>[\s\S]*?<\/td>/gi) || []).map(texto)
    const numero = celdas.find((c) => /^NP2?\s+\d{4}-\d{8}$/i.test(c))
    if (!numero) continue
    vistos.add(codigo)
    const fecha = celdas.find((c) => /^\d{4}-\d{2}-\d{2}$/.test(c)) || null
    const iNum = celdas.indexOf(numero)
    const cliente = celdas.slice(iNum + 1).find((c) => c && !/^\$/.test(c)) || ""
    const estado = [...celdas].reverse().find((c) => /^(PEN|REM|PEND|PENDIENTE|REMITIDA|ANU|ANULADA|FAC)$/i.test(c)) || ""
    const total = montoListado(celdas.find((c) => /^\$/.test(c)))
    out.push({ codigo, numero: numero.toUpperCase().replace(/\s+/g, " "), fecha, cliente, estado: estado.toUpperCase(), total })
  }
  return out
}

/** "Pagina 1 de 10" al pie del listado → 10 (null si no lo dice: una sola página). */
/**
 * Autorización de una NP en el listado de pedidos (03/11, leído del listado real): las NP nuevas quedan "pendientes de
 * autorización", en rojo (`bgcolor="#fe8181"`) y con el ícono `Autorizar(<codigo>)`; sin autorizar no aparece REMITO ni
 * se ven pendientes en manage_remitos. Una autorizada va en blanco, sin el ícono y con `modificar_remitos.php?pedido=N`.
 * null si la fila de esa NP no está.
 */
export function autorizacionEnListado(html: string, codigo: number): { porAutorizar: boolean; otroAutorizar: boolean; conRemito: boolean; roja: boolean } | null {
  for (const tr of filasInternas(html)) {
    if (!new RegExp(`modificar_pedidos\\.php\\?codigo=${codigo}(?!\\d)`, "i").test(tr)) continue
    const porAutorizar = new RegExp(`Autorizar\\(\\s*${codigo}\\s*\\)`).test(tr)
    return {
      porAutorizar,
      otroAutorizar: !porAutorizar && /Autorizar\(/.test(tr),
      conRemito: new RegExp(`modificar_remitos\\.php\\?pedido=${codigo}(?!\\d)`, "i").test(tr),
      roja: /bgcolor\s*=\s*["']?#fe8181/i.test(tr),
    }
  }
  return null
}

/** El form de autorizar del listado (`frm_autorizar`, action _autorizarpedido.php?orden=…&torden=), como se leyó el 03/11. */
export function tieneFormAutorizar(html: string): boolean {
  return /<form\b[^>]*name\s*=\s*["']?frm_autorizar["'\s>][^>]*>/i.test(html) && /action\s*=\s*["']_autorizarpedido\.php\?orden=fechaord desc, codigo desc&torden=\s*["']/i.test(html) && /name\s*=\s*["']?autorizar["'\s>]/i.test(html)
}

export function paginasDeListado(html: string): number | null {
  const m = texto(sinComentarios(html)).match(/P[aá]gina\s+\d+\s+de\s+(\d+)/i)
  return m ? Number(m[1]) : null
}

/** Tamaño de página del listado de pedidos (el 20/10 se vieron ~300 filas en "Pagina 1 de 10"). */
export const FILAS_POR_PAGINA = 300

/**
 * ¿Hay señales de que el listado sigue en otra página? Link "Siguiente", un parámetro `pagina=` o tantas filas como
 * una página entera. Con cualquiera, la búsqueda por la marca no es concluyente.
 */
export function hayPaginado(html: string): boolean {
  const h = sinComentarios(html)
  if (/[?&]pagina=\d+/i.test(h)) return true
  if (/>\s*Siguiente\b/i.test(h)) return true
  return pedidosDeListado(h).length >= FILAS_POR_PAGINA
}

// ---------------------------------------------------------------------------
// ISO-8859-1
// ---------------------------------------------------------------------------

/** Bytes latin1 de un texto (lo que no entra en latin1 pasa a "?"). */
export function bytesLatin1(s: string): Uint8Array {
  const t = String(s ?? "")
  const out = new Uint8Array(t.length)
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i)
    out[i] = c < 256 ? c : 63
  }
  return out
}

/** encodeURIComponent pero en latin1 ("·" → %B7), como lo manda el navegador en una página ISO-8859-1. */
export function encodeLatin1(s: string): string {
  let out = ""
  for (const b of bytesLatin1(s)) {
    const ch = String.fromCharCode(b)
    out += /[A-Za-z0-9\-_.!~*'()]/.test(ch) ? ch : `%${b.toString(16).toUpperCase().padStart(2, "0")}`
  }
  return out
}

export function queryLatin1(params: [string, string | number][]): string {
  return params.map(([k, v]) => `${encodeLatin1(k)}=${encodeLatin1(String(v))}`).join("&")
}

/** Cuerpo multipart/form-data en latin1 (Grabar del formulario de la NP). */
export function multipartLatin1(campos: CampoForm[], boundary: string): { cuerpo: Uint8Array; tipo: string } {
  const partes: string[] = []
  for (const c of campos) partes.push(`--${boundary}\r\nContent-Disposition: form-data; name="${c.nombre.replace(/"/g, "")}"\r\n\r\n${c.valor}\r\n`)
  partes.push(`--${boundary}--\r\n`)
  return { cuerpo: bytesLatin1(partes.join("")), tipo: `multipart/form-data; boundary=${boundary}` }
}

/** Reemplaza (o agrega) valores en una lista de campos, respetando el orden. */
export function conValores(orden: CampoForm[], valores: Record<string, string>): CampoForm[] {
  const vistos = new Set<string>()
  const out = orden.map((c) => {
    if (c.nombre in valores && !vistos.has(c.nombre)) {
      vistos.add(c.nombre)
      return { nombre: c.nombre, valor: valores[c.nombre] }
    }
    return c
  })
  for (const [k, v] of Object.entries(valores)) if (!vistos.has(k) && !orden.some((c) => c.nombre === k)) out.push({ nombre: k, valor: v })
  return out
}

// ---------------------------------------------------------------------------
// Saldo de una NP (Z2b, respuestas del 23/10): una NP puede servir a varios pedidos
// ---------------------------------------------------------------------------

const r3 = (n: number) => Math.round(Number(n) * 1000) / 1000
const TOL = 0.001

/** Un pedido que usa una NP (`zomatik_np_uso`) con lo que hace falta para calcular el saldo. */
export type UsoSaldo = {
  id: string
  np_id: string
  m3: number
  activo: boolean
  created_at: string
  /** Foto al desvincular: lo despachado contra esta NP hasta ese momento. */
  despachado_fijo?: number | null
  pedido: { id: string; status: string; dispatched_m3: number | null } | null
}

const pedidoActivo = (st: string | null | undefined) => !!st && st !== "cancelled" && st !== "completed"

/**
 * Lo despachado de un pedido que le corresponde a cada uso (misma cuenta que `zomatik_np_uso_despachado` en la base):
 * un uso desactivado se queda con su foto (`despachado_fijo`); el resto se reparte entre los usos ACTIVOS del pedido en
 * el orden en que se crearon, y el último se lleva lo que sobre.
 */
export function despachadoPorUso(usosDelPedido: { id: string; m3: number; created_at: string; activo?: boolean; despachado_fijo?: number | null }[], despachado: number): Map<string, number> {
  const out = new Map<string, number>()
  const inactivos = usosDelPedido.filter((u) => u.activo === false)
  for (const u of inactivos) out.set(u.id, r3(Number(u.despachado_fijo) || 0))
  let queda = Math.max(0, r3((Number(despachado) || 0) - inactivos.reduce((s, u) => s + (Number(u.despachado_fijo) || 0), 0)))
  const orden = usosDelPedido.filter((u) => u.activo !== false).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
  orden.forEach((u, i) => {
    const toma = i === orden.length - 1 ? queda : Math.min(queda, Number(u.m3) || 0)
    out.set(u.id, r3(toma))
    queda = r3(queda - toma)
  })
  return out
}

/**
 * Cuánto de la NP compromete un uso: activo de un pedido activo, lo que reserva (o lo despachado, si es más);
 * desactivado o de un pedido borrado, su foto; de un pedido cerrado, lo despachado contra ella.
 */
export function comprometidoUso(u: UsoSaldo, despachadoContra: number): number {
  if (!u.activo || !u.pedido) return Number(u.despachado_fijo) || 0
  if (pedidoActivo(u.pedido.status)) return Math.max(Number(u.m3) || 0, despachadoContra)
  return Math.min(Number(u.m3) || 0, despachadoContra)
}

export type SaldoNp = { libre: number; comprometido: number; conPedidoActivo: boolean }

/**
 * Saldo de una NP: m³ de la NP − lo comprometido por sus usos. `usosDePedidos` = TODOS los usos de los pedidos que
 * tocan esta NP (para repartir lo despachado de cada pedido entre sus NP).
 */
export function saldoNp(np: { id: string; m3: number }, usosDePedidos: UsoSaldo[]): SaldoNp {
  const porPedido = new Map<string, UsoSaldo[]>()
  for (const u of usosDePedidos) if (u.pedido) porPedido.set(u.pedido.id, [...(porPedido.get(u.pedido.id) || []), u])
  let comprometido = 0
  let conPedidoActivo = false
  for (const u of usosDePedidos.filter((x) => x.np_id === np.id)) {
    const desp = u.pedido ? despachadoPorUso(porPedido.get(u.pedido.id) || [u], Number(u.pedido.dispatched_m3) || 0).get(u.id) || 0 : 0
    comprometido += comprometidoUso(u, desp)
    if (u.activo && u.pedido && pedidoActivo(u.pedido.status)) conPedidoActivo = true
  }
  return { libre: r3(Number(np.m3) - comprometido), comprometido: r3(comprometido), conPedidoActivo }
}

/** ¿Va a la lista "NP con saldo" de Programación? En Zomatik, con saldo y sin pedido activo que la use. */
/** Sin vencimiento: queda en la lista hasta Reprogramar (vuelve a tener pedido activo) o Devolver (cerrada). */
export function npConSaldo(np: { estado: string; saldo_decision?: string | null }, s: SaldoNp): boolean {
  return np.estado === "ok" && s.libre > TOL && !s.conPedidoActivo && np.saldo_decision !== "cerrada"
}

// ---------------------------------------------------------------------------
// Planificación: qué NP necesita un pedido
// ---------------------------------------------------------------------------

export type PedidoNp = {
  id: string
  status: string
  quantity_m3: number
  plant_id: string
  client_id: string
  formula_id: string
  /** Día del pedido (aaaa-mm-dd, hora de Argentina). */
  fecha: string
  /** "saldo" = usar una NP con saldo (Reprogramar). */
  np_tipo?: TipoNp | "saldo" | null
  proyecto_codigo?: number | null
  /** Si está, solo esto va contra el proyecto y el resto en una NP nueva (20.4, opción 2). */
  proyecto_tope_m3?: number | null
  /** La NP con saldo elegida y cuánto le queda libre (si es del mismo cliente y artículo; si no, null). */
  saldo_np?: { id: string; libre: number } | null
  /**
   * Saldo del cliente (04/12, docs/specs/2026-12-04-saldo-cliente.md S4): TODAS las NP con saldo que sirven, en el orden en
   * que se usan (la elegida, después las del mismo artículo de la más vieja a la más nueva y al final las del mismo
   * hormigón de la otra planta). Si está, reemplaza a `saldo_np`.
   */
  saldo_nps?: { id: string; libre: number; equivalente?: boolean }[] | null
  /**
   * La NP con saldo elegida (`np_id`) es de un proyecto (`codigo`, abierto y del cliente: lo controla el servidor): lo que
   * no alcance va contra ese mismo proyecto (NP de proyecto adicional), no en una NP nueva de lista (02/12/2026,
   * docs/specs/2026-12-02-aviso-np-proyecto.md). Solo mientras el pedido la siga usando (`saldoProyectoEnUso`).
   */
  saldo_proyecto?: { np_id: string; codigo: number } | null
  /** Cambió la fecha del pedido: true = mover la NP a la nueva fecha; false = dejarla (queda con saldo); null = no se preguntó. */
  mover_fecha?: boolean | null
}

export type FilaNp = {
  id: string
  n: number
  estado: EstadoNp
  /** Hasta dónde llegó el robot: con "grabar" (o después) puede estar en Zomatik aunque siga pendiente. */
  paso?: string | null
  tipo: TipoNp
  m3: number
  numero?: string | null
  proyecto_codigo?: number | null
  formula_id?: string | null
  plant_id?: string | null
  client_id?: string | null
  fecha?: string | null
}

/**
 * La edición de la NP por un cambio del pedido que ya está abierta para esta NP y este pedido (zomatik_np_ajustes con
 * origen 'pedido'). `fija` = el robot la está trabajando, se cortó en el Grabar o espera a una persona: no se cambia.
 */
export type EdicionPlan = { id: string; estado: string; m3_uso_objetivo: number | null; fija: boolean }

/**
 * Un uso activo del pedido, con su NP y lo libre de la NP (ya descontado lo que reserva este uso). `editable`: la NP se
 * puede editar en Zomatik cuando el pedido cambia (lo decide el servidor con `npEditable`, ajuste.ts); sin el dato, no.
 */
export type UsoPlan = {
  uso_id: string; m3: number; np: FilaNp; libre: number; editable?: boolean; edicion?: EdicionPlan | null
  /** La NP es del mismo hormigón de la otra planta (04/12): la fórmula y la planta distintas no la desvinculan. */
  equivalente?: boolean
}

export type NuevaNp = { n: number; tipo: TipoNp; m3: number; proyecto_codigo: number | null; es_adicional: boolean }

/** Pasos después de los cuales una NP pendiente PUEDE haber quedado grabada (un corte en "Grabar"). */
export const PASOS_GRABADA = ["grabar", "verificar", "grabar_cortado", "buscar_marca"]
export const puedeEstarGrabada = (x: { paso?: string | null }) => PASOS_GRABADA.includes(x.paso || "")
/** No llegó a Zomatik seguro: se puede rehacer o anular sin tocar nada allá. */
const sinGrabarSeguro = (x: FilaNp) => SIN_GRABAR.includes(x.estado) && !puedeEstarGrabada(x)

export type PlanNp = {
  /** NP nuevas (cada una con su uso por esos m³). */
  crear: NuevaNp[]
  /** Usar parte de una NP con saldo (Reprogramar / "Usar NP con saldo"). */
  usar: { np_id: string; m3: number }[]
  /** Cambiar los m³ que el pedido reserva de una NP (crece hasta su saldo, o se achica: el resto queda de saldo). */
  ajustar: { uso_id: string; m3: number }[]
  /** El pedido deja de usar la NP (cambió fórmula, cliente, planta o fecha): la NP queda "con saldo: pendiente". */
  desvincular: { uso_id: string; motivo: string }[]
  /** Mover la NP a la nueva fecha del pedido (en nuestro sistema). */
  mover_fecha: string[]
  /** NP que nunca llegaron a Zomatik y ya no hacen falta. */
  anular: string[]
  /** Pedido cancelado con una NP que se cortó al grabar: puede estar en Zomatik, la mira un gerencial. */
  revisar: string[]
  /**
   * Editar la cantidad de la NP en Zomatik (docs/specs/2026-11-18-editar-np-al-cambiar-pedido.md): la reserva nueva del
   * pedido en esa NP. La NP y la reserva cambian juntas en la base cuando Zomatik lo confirma.
   */
  editar: { uso_id: string; np_id: string; m3_uso: number }[]
  avisos: string[]
}

export const planVacio = (): PlanNp => ({ crear: [], usar: [], ajustar: [], desvincular: [], mover_fecha: [], anular: [], revisar: [], editar: [], avisos: [] })

/** "La NP se está actualizando: el cambio a 10 m³ va después." (hay una edición de la NP en curso que no se toca). */
export const msjEdicionDespues = (m3: number) => `La NP se está actualizando: el cambio a ${String(r3(m3)).replace(".", ",")} m³ va después.`

/** Reparte m³ entre el proyecto (hasta el tope) y una NP nueva. */
function repartir(m3: number, tipo: TipoNp, proyecto: number | null, tope: number | null, yaContraProyecto: number): { tipo: TipoNp; m3: number; proyecto_codigo: number | null }[] {
  if (tipo !== "proyecto" || !proyecto) return [{ tipo: "nueva", m3: r3(m3), proyecto_codigo: null }]
  if (tope === null || tope === undefined) return [{ tipo: "proyecto", m3: r3(m3), proyecto_codigo: proyecto }]
  const lugar = Math.max(0, r3(tope - yaContraProyecto))
  const contra = Math.min(lugar, m3)
  const out: { tipo: TipoNp; m3: number; proyecto_codigo: number | null }[] = []
  if (contra > TOL) out.push({ tipo: "proyecto", m3: r3(contra), proyecto_codigo: proyecto })
  if (m3 - contra > TOL) out.push({ tipo: "nueva", m3: r3(m3 - contra), proyecto_codigo: null })
  return out
}

const nombreNp = (x: FilaNp) => x.numero || `La NP ${x.n}`

/**
 * El proyecto de la NP con saldo elegida, solo si el pedido la sigue usando: está entre los usos que quedan (no se
 * desvinculó por cambio de fórmula, cliente, planta o fecha) o se usa en este plan. Si no, null (el resto va como antes).
 */
export function saldoProyectoEnUso(sp: { np_id: string; codigo: number } | null | undefined, quedan: string[], usar: string[]): number | null {
  if (!sp?.np_id || !sp.codigo) return null
  return quedan.includes(sp.np_id) || usar.includes(sp.np_id) ? Number(sp.codigo) : null
}

/**
 * Qué hacer con las NP de un pedido (respuestas de Bautista del 23/10, sección 25):
 *   - cancelado: las que no llegaron a Zomatik se anulan; las grabadas NO se tocan: quedan "NP con saldo: pendiente" en
 *     Programación, sin vencimiento, hasta que alguien toque Reprogramar o Devolver el saldo (precisión del 23/10).
 *   - cambió la fórmula, el cliente o la planta de una NP grabada: el pedido deja de usarla (queda con saldo) y se genera
 *     una nueva. Cambió la fecha: si se eligió mover, se mueve; si no, se desvincula; sin respuesta, solo aviso.
 *   - lo que todavía no llegó a Zomatik se rehace con los datos de ahora.
 *   - se agrandó: primero crece lo que reserva de sus NP (hasta su saldo), después la NP con saldo elegida, y por el
 *     resto, NP adicional (20.1.5). Se achicó: reserva menos; lo que sobra queda de saldo (al finalizar, devolución).
 *   - completo: nada (el remito, el cierre y la devolución son Z1).
 */
export function planificarNp(p: PedidoNp, usos: UsoPlan[], nMax = 0): PlanNp {
  const plan = planVacio()
  let n = Math.max(nMax, ...usos.map((u) => u.np.n || 0), 0)
  const vivos = usos.filter((u) => VIGENTES.includes(u.np.estado))
  if (p.status === "cancelled") {
    for (const u of vivos) {
      const x = u.np
      if (sinGrabarSeguro(x)) plan.anular.push(x.id)
      else if (SIN_GRABAR.includes(x.estado)) plan.revisar.push(x.id)
      else if (x.estado === "ok") plan.avisos.push(`${nombreNp(x)} queda pendiente en Programación (NP con saldo), hasta que se reprograme o se devuelva.`)
      else if (x.estado === "generando") plan.avisos.push(`${nombreNp(x)} se está generando: cuando termine queda pendiente en Programación.`)
    }
    return plan
  }
  if (p.status === "completed") return plan

  const usaSaldo = p.np_tipo === "saldo"
  const tipo: TipoNp = p.np_tipo === "proyecto" && p.proyecto_codigo ? "proyecto" : "nueva"
  const proyecto = tipo === "proyecto" ? Number(p.proyecto_codigo) : null
  const tope = tipo === "proyecto" && p.proyecto_tope_m3 !== null && p.proyecto_tope_m3 !== undefined ? Number(p.proyecto_tope_m3) : null
  const m3 = r3(Number(p.quantity_m3) || 0)

  // 1. Las grabadas: ¿siguen sirviendo para este pedido?
  const quedan: UsoPlan[] = []
  const pendientes: UsoPlan[] = []
  for (const u of vivos) {
    const x = u.np
    if (sinGrabarSeguro(x)) {
      pendientes.push(u)
      continue
    }
    const dif: string[] = []
    if (x.formula_id && x.formula_id !== p.formula_id && !u.equivalente) dif.push("fórmula")
    if (x.client_id && x.client_id !== p.client_id) dif.push("cliente")
    if (x.plant_id && x.plant_id !== p.plant_id && !u.equivalente) dif.push("planta")
    if (dif.length) {
      plan.desvincular.push({ uso_id: u.uso_id, motivo: `el pedido cambió de ${dif.join(", ")}` })
      plan.avisos.push(`${nombreNp(x)} no se toca: queda pendiente con su saldo (el pedido cambió de ${dif.join(", ")}). Se genera una NP nueva.`)
      continue
    }
    if (x.fecha && x.fecha !== p.fecha) {
      if (p.mover_fecha === true) plan.mover_fecha.push(x.id)
      else if (p.mover_fecha === false) {
        plan.desvincular.push({ uso_id: u.uso_id, motivo: "el pedido cambió de fecha y la NP no se movió" })
        plan.avisos.push(`${nombreNp(x)} queda en su fecha, pendiente con su saldo. Se genera una NP nueva para el pedido.`)
        continue
      } else plan.avisos.push(`El pedido cambió de fecha: falta decidir si se mueve ${nombreNp(x)}.`)
    }
    quedan.push(u)
  }

  // 2. Lo que todavía no llegó a Zomatik: se deja si es justo lo que hace falta; si no, se rehace
  const cubierto = r3(quedan.reduce((s, u) => s + Number(u.m3 || 0), 0))
  if (pendientes.length) {
    const falta = r3(m3 - cubierto)
    const quiere = falta > TOL && !usaSaldo ? repartir(falta, tipo, proyecto, tope, 0) : []
    const igual =
      !quedan.length &&
      quiere.length === pendientes.length &&
      quiere.every((q, i) => {
        const v = pendientes[i].np
        return v.tipo === q.tipo && Math.abs(Number(pendientes[i].m3) - q.m3) <= TOL && (v.proyecto_codigo ?? null) === q.proyecto_codigo &&
          (v.formula_id ?? p.formula_id) === p.formula_id && (v.plant_id ?? p.plant_id) === p.plant_id && (v.client_id ?? p.client_id) === p.client_id && (v.fecha ?? p.fecha) === p.fecha
      })
    if (igual) return plan
    plan.anular.push(...pendientes.map((u) => u.np.id))
  }

  // 3. Cobertura. Una NP editable (spec 2026-11-18) cambia su cantidad en Zomatik en vez de una NP adicional (crece) o de
  // dejar saldo (achica): la reserva y la NP cambian juntas cuando Zomatik confirma, así que acá no se `ajustar`.
  let total = cubierto
  /** La reserva que va a tener cada uso después de este plan (para la edición: lo libre ya tomado más lo que se edita). */
  const reserva = new Map(quedan.map((u) => [u.uso_id, r3(Number(u.m3) || 0)]))
  /** Editar la NP de un uso hasta la reserva `m3Uso`; con una edición fija que no llega a eso, solo el aviso. */
  const editar = (u: UsoPlan, m3Uso: number) => {
    const ed = u.edicion
    if (ed?.fija) {
      if (ed.m3_uso_objetivo === null || Math.abs(Number(ed.m3_uso_objetivo) - m3Uso) > TOL) plan.avisos.push(msjEdicionDespues(m3Uso))
      return
    }
    plan.editar.push({ uso_id: u.uso_id, np_id: u.np.id, m3_uso: r3(m3Uso) })
  }
  if (m3 > total + TOL) {
    let falta = r3(m3 - total)
    // a) crecer lo que reserva de sus NP, hasta lo libre de cada una
    for (const u of quedan) {
      if (falta <= TOL) break
      const crece = Math.min(falta, Math.max(0, Number(u.libre) || 0))
      if (crece > TOL) {
        plan.ajustar.push({ uso_id: u.uso_id, m3: r3(Number(u.m3) + crece) })
        reserva.set(u.uso_id, r3(Number(u.m3) + crece))
        falta = r3(falta - crece)
      }
    }
    // b) las NP con saldo (Reprogramar): la elegida y, con el saldo del cliente (04/12), las demás que sirven, en orden
    const conSaldo = p.saldo_nps ?? (p.saldo_np ? [p.saldo_np] : [])
    for (const s of usaSaldo ? conSaldo : []) {
      if (falta <= TOL) break
      if (quedan.some((u) => u.np.id === s.id) || plan.usar.some((u) => u.np_id === s.id)) continue
      const toma = Math.min(falta, Math.max(0, Number(s.libre) || 0))
      if (toma > TOL) {
        plan.usar.push({ np_id: s.id, m3: r3(toma) })
        falta = r3(falta - toma)
      }
    }
    // c) el resto: lo que va en una NP nueva, a la ÚLTIMA NP editable (es la que se está consumiendo); si no hay, NP
    //    nueva (adicional si el pedido ya tenía alguna). Lo que va contra un proyecto con tope, como siempre.
    if (falta > TOL) {
      const contraProyecto = quedan.filter((u) => u.np.tipo === "proyecto").reduce((s, u) => s + Number(u.m3 || 0), 0)
      const adicional = quedan.length > 0 || plan.usar.length > 0
      const ultimaEditable = [...quedan].reverse().find((u) => u.editable === true)
      // NP con saldo de un proyecto que el pedido sigue usando: el resto contra el mismo proyecto, sin tope (02/12)
      const deSaldo = usaSaldo ? saldoProyectoEnUso(p.saldo_proyecto, quedan.map((u) => u.np.id), plan.usar.map((u) => u.np_id)) : null
      for (const q of deSaldo ? repartir(falta, "proyecto", deSaldo, null, contraProyecto) : repartir(falta, tipo, proyecto, tope, contraProyecto)) {
        if (q.tipo === "nueva" && ultimaEditable) editar(ultimaEditable, r3((reserva.get(ultimaEditable.uso_id) || 0) + q.m3))
        else plan.crear.push({ n: ++n, ...q, es_adicional: adicional })
      }
    }
  } else if (m3 < total - TOL) {
    // Se achicó: de la última NP para atrás. Una NP editable baja en Zomatik junto con la reserva (sin saldo); si no, o si
    // quedaría en 0, solo baja la reserva y lo que sobra queda de saldo en la NP (al finalizar, el ajuste)
    let sobra = r3(total - m3)
    let deSaldo = 0
    for (const u of [...quedan].reverse()) {
      if (sobra <= TOL) break
      const baja = Math.min(sobra, Number(u.m3) || 0)
      const queda = r3(Number(u.m3) - baja)
      if (u.editable === true && queda > TOL) editar(u, queda)
      else {
        plan.ajustar.push({ uso_id: u.uso_id, m3: queda })
        deSaldo = r3(deSaldo + baja)
      }
      sobra = r3(sobra - baja)
    }
    if (deSaldo > TOL) plan.avisos.push(`El pedido bajó a ${cantidadTexto(m3)} m³: sobran ${cantidadTexto(deSaldo)} m³ en la NP. Quedan de saldo (al finalizar se devuelven o se reprograman).`)
    total = m3
  }
  return plan
}

// ---------------------------------------------------------------------------
// Saldo del cliente: usar todas las NP con saldo que sirven (04/12, docs/specs/2026-12-04-saldo-cliente.md S4)
// ---------------------------------------------------------------------------

/** Una NP con saldo candidata (lo que hace falta de `NpSaldo`). */
export type SaldoParaUsar = {
  id: string; numero: string | null; libre: number; fecha: string; fecha_zomatik: string | null; saldo_decision: string | null
  formula_fija?: boolean; remito?: "R" | "X" | null
  /** Del mismo hormigón de la otra planta: después de las del mismo artículo. */
  equivalente?: boolean
}

const diaDe = (x: { fecha: string; fecha_zomatik: string | null }) => String(x.fecha_zomatik || x.fecha || "9999").slice(0, 10)

/**
 * Las NP con saldo que usa el pedido, en orden (la usan la pantalla y el servidor): primero la elegida; después las del
 * mismo artículo y al final las equivalentes de la otra planta, cada grupo de la más vieja a la más nueva (por la fecha
 * de Zomatik o la del sistema, y el número). Afuera: otra fórmula fija, para devolver o cerrada, sin libre, descartadas
 * con «No usar esta» / «No sirve», las que el pedido ya usa y las de otro comprobante (R ↔ NP, X ↔ NP2). Sin R/X en el
 * pedido, el de la primera.
 */
export function npsParaUsar<S extends SaldoParaUsar>(o: { saldos: S[]; elegida?: string | null; descartadas?: string[] | null; remito?: "R" | "X" | null; yaUsadas?: string[] | null }): S[] {
  const fuera = new Set([...(o.descartadas ?? []), ...(o.yaUsadas ?? [])])
  const vistas = new Set<string>()
  const vivas = o.saldos.filter((x) => {
    if (vistas.has(x.id)) return false
    vistas.add(x.id)
    return !x.formula_fija && x.saldo_decision !== "devolver" && x.saldo_decision !== "cerrada" && Number(x.libre) > TOL && !fuera.has(x.id)
  })
  const rango = (x: S) => (x.id === o.elegida ? 0 : x.equivalente ? 2 : 1)
  const orden = vivas.sort((a, b) => rango(a) - rango(b) || diaDe(a).localeCompare(diaDe(b)) || String(a.numero ?? "").localeCompare(String(b.numero ?? "")))
  const remito = o.remito ?? orden[0]?.remito ?? null
  return remito ? orden.filter((x) => !x.remito || x.remito === remito) : orden
}

/** Cuánto toma de cada NP con saldo (en orden) y cuánto va en una NP nueva, para la línea de la pantalla. */
export function repartoSaldo(m3: number, nps: { numero: string | null; libre: number }[]): { usa: { numero: string; m3: number }[]; total: number; resto: number } {
  let falta = r3(Number(m3) || 0)
  const usa: { numero: string; m3: number }[] = []
  for (const x of nps) {
    if (falta <= TOL) break
    const toma = Math.min(falta, Math.max(0, Number(x.libre) || 0))
    if (toma > TOL) {
      usa.push({ numero: x.numero || "NP", m3: r3(toma) })
      falta = r3(falta - toma)
    }
  }
  return { usa, total: r3(usa.reduce((s, x) => s + x.m3, 0)), resto: Math.max(0, falta) }
}

/** «…1051» (el número corto para las líneas). */
const numCorto = (n: string) => n.replace(/^(NP2?) 0001-0000/, "$1 …")

/** Actividad (3.3): «El pedido usa el saldo de 2 NP: NP … 15 m³ · NP … 1 m³. Resto en NP nueva: 8 m³.». */
export function msjResumenSaldo(usa: { numero: string; m3: number }[], resto: number): string {
  return `El pedido usa el saldo de ${usa.length} NP: ${usa.map((x) => `${x.numero} ${m3Txt(x.m3)} m³`).join(" · ")}.${resto > TOL ? ` Resto en NP nueva: ${m3Txt(resto)} m³.` : ""}`
}

/** La línea de la pantalla con todas las NP que usa el pedido. null si usa una sola (queda el texto de siempre). */
export function lineaRepartoSaldo(m3: number, nps: { numero: string | null; libre: number }[]): string | null {
  const r = repartoSaldo(m3, nps)
  if (r.usa.length < 2) return null
  if (r.resto <= TOL) return `Toma ${m3Txt(r.total)} m³ de ${r.usa.length} NP (${r.usa.map((x) => `${numCorto(x.numero)} ${m3Txt(x.m3)}`).join(", ")}). Alcanza con el saldo: no se hace NP nueva.`
  return `Toma ${m3Txt(r.total)} m³ de ${r.usa.length} NP (${r.usa.map((x) => `${numCorto(x.numero)} ${m3Txt(x.m3)}`).join(", ")}) y ${m3Txt(r.resto)} m³ van en una NP nueva.`
}

/** Aviso al guardar: la NP del mismo hormigón de la otra planta (su remito va a mano hasta la fase E). */
export const msjUsaEquivalente = (numero: string | null, planta: string) => `${numero || "La NP"} es de ${planta} (mismo hormigón): la OF la hace el sistema y el remito de esos m³ va a mano en Zomatik.`

// ---------------------------------------------------------------------------
// Control del despacho
// ---------------------------------------------------------------------------

/** La llave y el modo de una planta (vienen de `zomatik_np_config`: activo, desde, exigir_np, aviso_hasta). */
export type PlantaNp = { zomatik_np_activo?: boolean | null; exigir_np?: string | null; aviso_hasta?: string | null; zomatik_np_desde?: string | null }
export type ModoNp = "apagado" | "aviso" | "duro"

/**
 * Llave apagada: no hay control (la NP se carga a mano, como hoy). Prendida: modo aviso hasta `aviso_hasta`
 * (2 semanas desde que Bautista la prende, 20.7) y después duro. `exigir_np = 'duro'` lo adelanta.
 */
export function modoNp(planta: PlantaNp | null | undefined, hoy: string): ModoNp {
  if (!planta?.zomatik_np_activo) return "apagado"
  if (planta.exigir_np === "duro") return "duro"
  if (planta.aviso_hasta && hoy > planta.aviso_hasta) return "duro"
  return "aviso"
}

/** ¿El pedido entra en el control? Solo los cargados después de prender la llave (los de antes tienen la NP a mano). */
export function pedidoConNp(planta: PlantaNp | null | undefined, pedidoCreadoAt: string | null | undefined): boolean {
  if (!planta?.zomatik_np_activo) return false
  if (!planta.zomatik_np_desde) return true
  return !!pedidoCreadoAt && pedidoCreadoAt >= planta.zomatik_np_desde
}

export type ControlDespacho = { bloquea: boolean; aviso: string | null }

/** Lo que ve el despacho de un pedido. Igual que el trigger de la base (`zomatik_np_control_despacho`). */
export function controlDespacho(o: { modo: ModoNp; entra: boolean; nps: { estado: EstadoNp }[]; excepcion: boolean }): ControlDespacho {
  if (o.modo === "apagado" || !o.entra) return { bloquea: false, aviso: null }
  if (o.nps.some((x) => x.estado === "ok")) return { bloquea: false, aviso: null }
  if (o.excepcion) return { bloquea: false, aviso: "Sin NP: despacho autorizado por un gerencial" }
  return { bloquea: o.modo === "duro", aviso: "NP pendiente: avisale a Programación" }
}

// ---------------------------------------------------------------------------
// Robot: qué trabajar y cuánto tiempo queda
// ---------------------------------------------------------------------------

/**
 * ¿Hay que trabajar esta NP ahora? Pendientes y "vaciar" cuyo reintento llegó (sin fecha = no se reintenta sola: llave
 * apagada o falta un dato), y las "generando"/"vaciando" colgadas más de 3 min (un corte). Con el botón (`manual`),
 * todas las del pedido, también las de error.
 */
export function trabajoPendiente(x: { estado: string; proximo_intento?: string | null; en_curso_desde?: string | null }, ahora: number, manual: boolean): boolean {
  if (x.estado === "generando" || x.estado === "vaciando") return !!x.en_curso_desde && ahora - Date.parse(x.en_curso_desde) > MIN_CORTADA * 60_000
  if (manual) return ["pendiente", "error", "vaciar"].includes(x.estado)
  if (x.estado !== "pendiente" && x.estado !== "vaciar") return false
  return !!x.proximo_intento && Date.parse(x.proximo_intento) <= ahora
}

/** ¿Alcanza el tiempo para arrancar otra NP? (`total` útil de la función desde que empezó el request). */
export function quedaTiempo(inicio: number, ahora: number, total = 55_000, minimo = 30_000): boolean {
  return total - (ahora - inicio) >= minimo
}

/**
 * Lo que hace el trigger del despacho (`zomatik_np_control_despacho`, migración 202610222200), para probarlo:
 * pasa (sin anotar), pasa y anota en Actividad, o frena.
 */
export function decisionTrigger(o: {
  llave: boolean; manual: boolean; pedidoAntesDeLaLlave: boolean; tieneOk: boolean; prueba: boolean; excepcion: boolean; modo: "aviso" | "duro"
}): "pasa" | "anota" | "frena" {
  if (!o.llave) return "pasa"
  if (o.manual) return "anota"
  if (o.pedidoAntesDeLaLlave || o.tieneOk) return "pasa"
  if (o.prueba || o.excepcion) return "anota"
  return o.modo === "duro" ? "frena" : "anota"
}

/** Hoy en Argentina (aaaa-mm-dd). */
export function hoyAR(ahora: number = Date.now()): string {
  return new Date(ahora - 3 * 3600_000).toISOString().slice(0, 10)
}

/** Día de un timestamp en Argentina. */
export function diaAR(iso: string): string {
  return hoyAR(new Date(iso).getTime())
}

/** aaaa-mm-dd + 1 día (el "hasta" de los listados de Zomatik no incluye ese día: se pide hasta el siguiente). */
export function diaSiguiente(f: string): string {
  const d = new Date(`${f}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

// ---------------------------------------------------------------------------
// Traer NP de Zomatik (docs/specs/2026-11-17-traer-np-de-zomatik.md, sección 8)
// ---------------------------------------------------------------------------

/**
 * Lo que tipea quien programa como número de NP → `{ numero: "0001-00001195", comprobante }` (o null si no se entiende).
 * Sin importar mayúsculas ni espacios: "1195", "0001-00001195", "1-1195", "NP 0001-00001195", "NP1195", "np2 2086",
 * "NP2-2086", "NP2 0001-00002086". Sin guion: 1 a 8 dígitos, punto 0001. Prefijo NP → 15, NP2 → 16 (NP2 con un espacio
 * o un guion después: "NP2086" es la NP 2086), sin prefijo → null. Nunca el punto 0000.
 */
export function numeroNpTipeado(s: unknown): { numero: string; comprobante: "15" | "16" | null } | null {
  let t = String(s ?? "").trim().toUpperCase()
  let comprobante: "15" | "16" | null = null
  const p2 = t.match(/^NP2[\s-]+/)
  if (p2) {
    comprobante = "16"
    t = t.slice(p2[0].length)
  } else if (t.startsWith("NP")) {
    comprobante = "15"
    t = t.slice(2).replace(/^[\s-]+/, "")
  }
  let numero: string | null = null
  if (/^\d{1,8}$/.test(t)) numero = `0001-${t.padStart(8, "0")}`
  else if (/^\d{1,4}\s*-\s*\d{1,8}$/.test(t)) numero = numeroNormalizado(t)
  if (!numero || numero.startsWith("0000-")) return null
  return { numero, comprobante }
}

/** Marcas de las NP que no generó el sistema y se usan igual: las traídas de Zomatik y la de MERVA del 17/11. */
export const PREFIJOS_TRAIDA = ["Traida de Zomatik - ", "A mano - "] as const

/**
 * "Traida de Zomatik - NP 0001-00001195" (ASCII, como las otras marcas). Una NP con varios hormigones (03/12,
 * docs/specs/2026-12-03-np-varios-articulos.md, D3) tiene una fila por hormigón ("hermanas"): cada una con el código del
 * artículo al final ("Traida de Zomatik - NP 0001-00001195 - 10090028"). La NP de un solo hormigón, como siempre.
 */
export function marcaTraida(comprobante: "15" | "16", numero: string, articulo?: number | string | null): string {
  const art = String(articulo ?? "").trim()
  return `${PREFIJOS_TRAIDA[0]}${numeroCompleto(comprobante, numero)}${art ? ` - ${art}` : ""}`
}

/**
 * La fila del grupo de hermanas (mismo número / código de Zomatik) que es del artículo, por la fórmula de cada fila
 * (`articuloDe`: fórmula → código del artículo). La "ok" primero. null si ninguna.
 */
export function hermanaDelArticulo<F extends { formula_id?: string | null; estado?: string | null }>(grupo: F[], articuloDe: Map<string, number | null>, articulo: number | null | undefined): F | null {
  if (!articulo) return null
  const del = grupo.filter((x) => !!x.formula_id && Number(articuloDe.get(x.formula_id)) === Number(articulo))
  return del.find((x) => x.estado === "ok") ?? del[0] ?? null
}

/** ¿La NP la trajo alguien de Zomatik (o es la de MERVA del 17/11)? El sistema no la generó: no la vacía ni la autoriza. */
export function esNpTraida(marca: string | null | undefined): boolean {
  const m = String(marca ?? "")
  return PREFIJOS_TRAIDA.some((p) => m.startsWith(p))
}

export type MotivoTraer =
  | "ok" | "ya_estaba" | "del_sistema" | "formato" | "otra_serie" | "no_existe" | "ambigua" | "otro_cliente" | "cliente_sin_vinculo" | "cliente_no_esta"
  | "formula_sin_vinculo" | "otro_articulo" | "sin_formula" | "elegir_formula" | "renglon_doble" | "anulada" | "inactiva" | "sin_autorizar"
  | "otro_deposito" | "otro_remito" | "con_remitos" | "sin_m3" | "usada" | "otra_planta" | "cerrada" | "revisar" | "anulada_sistema"
  | "ajustandose" | "ocupado" | "zomatik" | "no_se_entiende" | "comprobantes_ilegibles" | "apagada" | "sin_conexion"
  | "deposito_sin_planta" | "otra_formula" | "es_de_aridos"

const m3Txt = (n: number) => String(Math.round(Number(n) * 1000) / 1000).replace(".", ",")

/** Textos de la búsqueda (3.3). Ninguno lleva montos. Las plantillas con datos son funciones. */
export const MSJ_TRAER = {
  buscando: "Buscando en Zomatik…",
  ok: (numero: string, libre: number) => `Lista: ${numero}, ${m3Txt(libre)} m³ libres.`,
  ya_estaba: (numero: string, libre: number) => `Ya estaba en el sistema: ${numero}, ${m3Txt(libre)} m³ libres.`,
  formato: "Escribí el número de la NP. Ej.: 1195 o NP2 2086.",
  otra_serie: "Ese número no es de Rebucret (van del 1000 al 5999).",
  no_existe: "No está en Zomatik (Rebucret). Revisá el número.",
  ambigua: "Hay una NP y una NP2 con ese número: escribí NP o NP2 adelante.",
  otro_cliente: (razonSocial: string) => `Es de otro cliente: ${razonSocial.replace(/\.\s*$/, "")}.`,
  cliente_sin_vinculo: "El cliente no está vinculado con Zomatik.",
  cliente_no_esta: (razonSocial: string) => `El cliente de la NP (${razonSocial}) no está en el sistema: buscalo en «Cliente» y elegilo de Zomatik. Después buscá la NP de nuevo.`,
  formula_sin_vinculo: "La fórmula no está vinculada con un artículo de Zomatik.",
  otro_articulo: (articulo: string) => `Es de otro hormigón: ${articulo}.`,
  sin_formula: (planta: string, articulo: string) => `Ninguna fórmula de ${planta} está vinculada con ${articulo}.`,
  elegir_formula: "¿Qué fórmula?",
  /** Segundo paso: el artículo elegido de la NP tiene más de una fórmula vinculada. */
  con_que_formula: "¿Con qué fórmula?",
  /** Las candidatas son de más de un artículo de la NP (02/12): quien programa elige cuál programa. */
  elegir_hormigon: "La NP tiene más de un hormigón: ¿cuál programás?",
  /** La fórmula elegida no está en la NP, pero la NP tiene renglones de otras fórmulas de la planta (02/12). */
  no_tiene_formula: (formula: string) => `La NP no tiene ${formula}. ¿Programás alguno de estos?`,
  renglon_doble: (articulo: string) => `Tiene dos renglones de ${articulo}: no se puede traer.`,
  anulada: "Está anulada en Zomatik.",
  inactiva: "No está activa en Zomatik.",
  sin_autorizar: "Está sin autorizar en Zomatik: que la autorice un gerencial y buscala de nuevo.",
  otro_deposito: (deposito: string, planta: string) => `Es del depósito ${deposito} y el pedido es de ${planta}: corregilo en Zomatik.`,
  /** El depósito de la NP es de otra planta (traer NP primero, 02/12). */
  otro_deposito_planta: (deLaNp: string, delPedido: string) => `La NP es de ${deLaNp} y el pedido de ${delPedido}: cambiá la planta y la fórmula, o corregí la NP en Zomatik.`,
  /** El depósito de la NP no es de ninguna planta (sin planta elegida, 02/12). */
  deposito_sin_planta: (deposito: string) => `Es del depósito ${deposito}, que no es de ninguna planta: corregilo en Zomatik.`,
  otro_remito: (deLaNp: "R" | "X") => (deLaNp === "X" ? "Es NP2 (remito X) y el pedido dice R." : "Es NP (remito R) y el pedido dice X."),
  con_remitos: (remitos: string[]) => `Ya tiene remitos en Zomatik (${remitos.join(", ")}): por ahora no se puede traer.`,
  sin_m3: "No le quedan m³ en Zomatik.",
  usada: "Ya la usa otro pedido y no le quedan m³ libres.",
  otra_planta: "Es de otra planta.",
  cerrada: "En el sistema ya está cerrada o se está devolviendo.",
  revisar: "En el sistema está para revisar: avisale a un gerencial.",
  /** La NP está en `zomatik_np` (por su código de Zomatik o su número) y no quedó "ok": un corte del robot o un error. */
  revisar_sistema: "Esa NP es del sistema y está a revisar: avisale a un gerencial.",
  del_sistema: "Esa NP la generó el sistema (tiene su marca): no se trae. Elegila de la lista con saldo o avisale a un gerencial.",
  anulada_sistema: "En el sistema figura anulada o vaciada: avisale a Bautista.",
  // El mismo texto que MSJ_NP_AJUSTANDOSE (ajuste.ts, que importa este archivo: acá no se puede importar); lo controla una prueba
  ajustandose: "La NP se está ajustando a lo despachado: esperá unos minutos.",
  ocupado: "Zomatik está ocupado con otra tarea. Probá en un minuto.",
  zomatik: "Zomatik no responde ahora. Probá en unos minutos.",
  no_se_entiende: "Zomatik mostró la NP de una forma que no se entiende. Avisale a Bautista.",
  comprobantes_ilegibles: "No se pudo saber si tiene remitos. Probá en un rato.",
  apagada: "NP: se carga a mano en Zomatik.",
  /** Motivo `apagada` cuando la planta salió de la NP (su depósito o la fila del sistema) y tiene la llave apagada. */
  apagada_planta: (planta: string) => `La NP es de ${planta}: ahí las NP se cargan a mano en Zomatik.`,
  sin_conexion: "Sin conexión.",
  /** La fila de la NP tiene otra fórmula del mismo artículo y otro pedido (o un remito) ya la usa con esa (03/12, D4). */
  otra_formula: (formula: string, porRemito = false) =>
    porRemito ? `Esa NP ya tiene remitos con la fórmula ${formula}: elegí esa fórmula.` : `Esa NP la usa otro pedido con la fórmula ${formula}: elegí esa fórmula.`,
} as const

/** Texto corto de un hormigón de la NP: «H21-620-10 C (CAN) 108 m³». */
const hormigonTxt = (h: { articulo: string; m3: number }) => `${h.articulo} ${m3Txt(h.m3)} m³`

/** «La NP tiene 2 hormigones: quedan los dos para programar (H21 108 m³, H30 66 m³).» (03/12, aviso gris al traer). */
export function msjVariosHormigones(hs: { articulo: string; m3: number }[]): string {
  const n = hs.length
  return `La NP tiene ${n} hormigones: quedan ${n === 2 ? "los dos" : `los ${n}`} para programar (${hs.map(hormigonTxt).join(", ")}).`
}

/** Para Actividad: «H21 108 m³ · H30 66 m³». */
export const textoHormigones = (hs: { articulo: string; m3: number }[]) => hs.map(hormigonTxt).join(" · ")

/** Un renglón de hormigón de la NP sin fórmula de la planta: no se registra (03/12). */
export const msjRenglonSinFormula = (articulo: string, planta: string) => `La NP tiene ${articulo} sin fórmula en ${planta}: ese renglón no se programa desde el sistema.`

/** Un hormigón de la NP con dos renglones: no se registra (03/12). */
export const msjRenglonDobleHermana = (articulo: string) => `La NP tiene dos renglones de ${articulo}: ese hormigón no se programa desde el sistema.`
/** Hermana con remitos en Zomatik que no cierran con el reporte: no se registra y se avisa (antes se salteaba callada). */
export const msjConRemitosHermana = (articulo: string) => `${articulo} de la NP ya tiene remitos en Zomatik que no cierran con el reporte: ese hormigón no se programa desde el sistema.`

/** Freno B (03/12, 3.7): el pedido va con «NP nueva» y el cliente tiene NP con saldo del mismo hormigón. Servidor y pasada. */
export const msjHaySaldo = (numeros: (string | null | undefined)[]) =>
  `Hay NP con saldo de este hormigón (${numeros.filter(Boolean).join(", ") || "NP"}): abrí el pedido y tocá «Usar esta NP» o «No sirve» con el motivo.`

/**
 * La planta de una NP por su depósito de Zomatik (`zomatik_np_config.deposito`: 113 Hudson, 116 Canning). Traer NP
 * primero (02/12): sin fórmula elegida, la planta del pedido sale de acá. La ÚNICA planta con ese depósito; si no hay
 * ninguna, el depósito viene vacío o hay más de una, null.
 */
export function plantaDelDepositoNp<P extends { id: string; name: string; zomatik_deposito: number | null }>(plantas: P[], deposito: unknown): P | null {
  const d = String(deposito ?? "").trim()
  if (!d) return null
  const n = Number(d)
  if (!Number.isFinite(n)) return null
  const de = plantas.filter((p) => p.zomatik_deposito !== null && p.zomatik_deposito !== undefined && Number(p.zomatik_deposito) === n)
  return de.length === 1 ? de[0] : null
}

/** Una fórmula que se puede programar con la NP: el artículo y los m³ de su renglón (sin montos). */
export type CandidataFormula = { id: string; code: string; articulo: string; m3: number | null; articuloCodigo: string }

/**
 * Las fórmulas de la planta que tienen un renglón en la NP (02/12): cada una con el artículo y los m³ de ese renglón,
 * por código. Los renglones que no son de ninguna fórmula (bombeo, bomba) no dan candidatas. `excepto`: la fórmula ya
 * elegida (no se ofrece de nuevo).
 */
export function candidatasDeNp(
  formulas: { id: string; code: string; zomatik_articulo_codigo: number | null }[],
  renglones: { codigoArticulo: string; nombreArticulo: string; cantidad: number | null }[],
  excepto: string | null = null,
): CandidataFormula[] {
  const out: CandidataFormula[] = []
  for (const f of formulas) {
    if (!f.zomatik_articulo_codigo || f.id === excepto) continue
    const r = renglones.find((x) => esRenglonDe({ codigoArticulo: x.codigoArticulo, nombreArticulo: "" } as Renglon, { codigo: f.zomatik_articulo_codigo }))
    if (r) out.push({ id: f.id, code: f.code, articulo: r.nombreArticulo || r.codigoArticulo, m3: r.cantidad ?? null, articuloCodigo: String(r.codigoArticulo ?? "").trim() })
  }
  return out.sort((a, b) => a.code.localeCompare(b.code))
}

/** ¿Puede correr «Buscar» del bloque? Con número, sin otra búsqueda en curso, editable y, si el pedido tiene fórmula,
 *  con planta (la regla de la planta). Antes de cambiar la fórmula con un botón se mira esto: si no corre, no se cambia. */
export function puedeBuscarNp(o: { numero: string; buscando: boolean; soloLectura?: boolean; formulaId?: string | null; plantId?: string | null }): boolean {
  return !!o.numero.trim() && !o.buscando && !o.soloLectura && !(o.formulaId && !o.plantId)
}

/** El rechazo trae fórmulas para elegir: la pregunta va con sus botones (desde «Usar esta NP» del aviso, a la línea de la
 *  búsqueda del bloque); nunca la pregunta sola. null si no trae. */
export function candidatasParaElegir(r: { ok: boolean; elegirFormula?: CandidataFormula[] }): CandidataFormula[] | null {
  return !r.ok && r.elegirFormula?.length ? r.elegirFormula : null
}

/** La pregunta de las candidatas: de más de un artículo, «¿cuál programás?»; todas del mismo, «¿Qué fórmula?». */
export function msjElegirFormula(c: CandidataFormula[]): string {
  return new Set(c.map((x) => x.articulo)).size > 1 ? MSJ_TRAER.elegir_hormigon : MSJ_TRAER.elegir_formula
}

/** Un artículo (hormigón) de la NP con las fórmulas candidatas vinculadas a él. */
export type GrupoArticulo = { codigo: string; articulo: string; m3: number | null; formulas: CandidataFormula[] }

/** Las candidatas agrupadas por artículo de la NP (por su código de Zomatik), ordenadas por código. */
export function agruparPorArticulo(c: CandidataFormula[]): GrupoArticulo[] {
  const grupos = new Map<string, GrupoArticulo>()
  for (const x of c) {
    const k = x.articuloCodigo || x.articulo
    const g = grupos.get(k)
    if (g) g.formulas.push(x)
    else grupos.set(k, { codigo: x.articuloCodigo, articulo: x.articulo, m3: x.m3, formulas: [x] })
  }
  return [...grupos.values()].sort((a, b) => a.codigo.localeCompare(b.codigo) || a.articulo.localeCompare(b.articulo))
}

/** La clave con que se elige un artículo en `pasoElegir` (su código; sin código, el nombre). */
export const claveArticulo = (g: { codigo: string; articulo: string }) => g.codigo || g.articulo

/** El botón de un artículo: código de Zomatik, nombre y m³ del renglón («10090021 · H21-620-15 B (CAN) · 108 m³»). */
export function textoArticuloNp(g: { codigo: string; articulo: string; m3: number | null }): string {
  return [g.codigo || null, g.articulo !== g.codigo ? g.articulo : null, typeof g.m3 === "number" ? `${m3Txt(g.m3)} m³` : null].filter(Boolean).join(" · ")
}

/**
 * La pregunta de las candidatas, en dos pasos (02/12): primero el artículo (hormigón) de la NP, después la fórmula si ese
 * artículo tiene más de una. `articulo`: el código del artículo ya elegido (o null). Devuelve el texto y los botones:
 *   - artículo elegido con una sola fórmula → `directa` (se usa esa, sin preguntar);
 *   - artículo elegido con varias → «¿Con qué fórmula?» y sus fórmulas;
 *   - sin elegir, un solo artículo con varias fórmulas → directo a las fórmulas («¿Con qué fórmula?», o el texto del
 *     servidor si la fórmula del pedido no estaba en la NP);
 *   - si no, un botón por artículo, con el texto del servidor.
 */
export function pasoElegir(o: { candidatas: CandidataFormula[]; articulo: string | null; texto: string; motivo?: string | null }):
  { texto: string; articulos?: GrupoArticulo[]; formulas?: CandidataFormula[]; directa?: CandidataFormula } {
  const grupos = agruparPorArticulo(o.candidatas)
  const elegido = o.articulo !== null ? grupos.find((g) => claveArticulo(g) === o.articulo) : undefined
  if (elegido) return elegido.formulas.length === 1 ? { texto: o.texto, directa: elegido.formulas[0] } : { texto: MSJ_TRAER.con_que_formula, formulas: elegido.formulas }
  if (grupos.length === 1 && grupos[0].formulas.length > 1) return { texto: o.motivo === "otro_articulo" ? o.texto : MSJ_TRAER.con_que_formula, formulas: grupos[0].formulas }
  return { texto: o.texto, articulos: grupos }
}

/** La fecha de la NP como `yyyy-mm-dd` si es una fecha válida; si no, null. */
function fechaNpValida(fechaZomatik: string | null | undefined): string | null {
  const m = String(fechaZomatik ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return null
  const f = `${m[1]}-${m[2]}-${m[3]}`
  const d = new Date(`${f}T12:00:00Z`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== f ? null : f
}

/** La fecha de entrega de la NP (`yyyy-mm-dd`) si es válida y no pasó (`>= hoy`); si no, null (queda la del pedido). */
export function fechaEntregaDeNp(fechaZomatik: string | null | undefined, hoy: string): string | null {
  const f = fechaNpValida(fechaZomatik)
  return f && f >= hoy ? f : null
}

/** La fecha de entrega de la NP (`yyyy-mm-dd`) si es válida y ya pasó (`< hoy`), para avisar que quedó la del pedido. */
export function fechaEntregaPasada(fechaZomatik: string | null | undefined, hoy: string): string | null {
  const f = fechaNpValida(fechaZomatik)
  return f && f < hoy ? f : null
}

/**
 * La fecha que el alta toma de la NP: solo la de una NP traída recién con «Buscar» (`deBuscar`), traída de Zomatik
 * (no una del sistema) y que no pasó. Elegir una NP de la lista de NP con saldo no cambia la fecha del pedido.
 */
export function fechaDelPedidoPorNp(np: { traida?: boolean | null; fecha_zomatik?: string | null }, deBuscar: boolean, hoy: string): string | null {
  return deBuscar && np.traida ? fechaEntregaDeNp(np.fecha_zomatik, hoy) : null
}

/**
 * Bloque de la NP en el alta, al llegar la NP traída sin fórmula: planta y fórmula de la NP, SOLO si la fórmula del
 * pedido sigue vacía (con el estado de ese momento). Si mientras buscaba ya eligieron una fórmula, no se pisa nada (el
 * aviso de NP que no coincide lo marca). El R/X, el de la NP si el pedido no tiene.
 */
export function completarConNpTraida<F extends { plant_id: string; formula_id: string; remito_tipo: "" | "R" | "X" }>(
  f: F,
  np: { plant_id: string | null; formula_id: string | null },
  remito: "R" | "X",
): F {
  if (f.formula_id) return f
  return { ...f, plant_id: np.plant_id || f.plant_id, formula_id: np.formula_id || "", remito_tipo: f.remito_tipo || remito }
}

/**
 * Texto del rechazo `otro_deposito` cuando el depósito de la NP es de OTRA planta: con la llave prendida, «cambiá la
 * planta y la fórmula…»; con la llave apagada, que ahí las NP se cargan a mano (no se sugiere cambiar a esa planta).
 * null si el depósito no es de otra planta (queda el texto de siempre).
 */
export function msjOtroDepositoPlanta(deLaNp: { id: string; name: string; activo: boolean } | null, pedido: { id: string; name: string }): string | null {
  if (!deLaNp || deLaNp.id === pedido.id) return null
  return deLaNp.activo ? MSJ_TRAER.otro_deposito_planta(deLaNp.name, pedido.name) : MSJ_TRAER.apagada_planta(deLaNp.name)
}

/** ¿Las observaciones de la NP traen la marca de una NP del sistema ("Sistema Rebucret - pedido …", también la vieja
 *  con "·", o la de una NP sin programar, 08/12)? Esa NP no se trae: es del sistema. */
export function tieneMarcaDelSistema(texto: unknown): boolean {
  const t = ` ${plano(texto)} `
  return t.includes(" sistema rebucret pedido ") || t.includes(" sistema rebucret np sin programar ")
}

/** "Devolver el saldo" de una NP traída: el sistema no la vacía (no tiene su marca). */
export const MSJ_TRAIDA_DEVOLVER = "La NP la cargaron a mano en Zomatik: el sistema no la vacía. Devolvé o anulá el saldo en Zomatik y tocá «Ya la devolví»."

/** El de arriba; con varias hermanas (NP con varios hormigones, 03/12), solo el renglón de esa fila. */
export function msjTraidaDevolver(articulo: string, libre: number, hermanas: number): string {
  if (hermanas <= 1) return MSJ_TRAIDA_DEVOLVER
  return `La NP la cargaron a mano en Zomatik: el sistema no la vacía. Devolvé o anulá a mano SOLO el renglón de ${articulo} (${m3Txt(libre)} m³) y tocá «Ya la devolví». No toques los otros hormigones ni el bombeo.`
}

/** Lo leído de una NP para traerla (fila del listado + `leerNpParaTraer`), sin montos. */
export type NpLeidaTraer = {
  fila: { codigo: number; numero: string; cliente: string; estado: string; autorizacion: { porAutorizar: boolean; conRemito: boolean } | null }
  campos: { idcliente: string; numero: string; comprobante: string; deposito: string; depositoNombre: string; fecha_entrega: string; estado: string; proyecto: number; marcaSistema: boolean }
  renglones: { codigoArticulo: string; nombreArticulo: string; cantidad: number | null }[]
  /** null = no se pudo leer (`comprobantesDeNp`) */
  comprobantes: { remitos: { numero: string }[]; facturas: { numero: string }[] } | null
}

export type PedidoTraer = {
  /** null = no se controla (alta: el cliente sale de la NP) */
  clienteCodigo: number | null
  /** null = no se controla todavía (alta: la fórmula sale del renglón) */
  articulo: { codigo: number | null; nombre: string | null } | null
  depositoPlanta: number | null
  nombrePlanta: string
  remito: "R" | "X" | null
}

export type EvaluacionTraida =
  | {
      ok: true; m3: number | null; avisos: string[]; remito: "R" | "X"; proyecto: number | null
      /** Fase 1b (04/12): la NP ya tenía remitos en Zomatik; se trae con lo pendiente del renglón (PEND ENT DET). */
      previos?: { remitos: string[]; entregado: number } | null
    }
  | { ok: false; motivo: MotivoTraer; error: string }

/** "RM2 0099-00002758": el prefijo que trae el número (si lo trae) y el número normalizado; null sin número. */
const claveRm = (numero: unknown): string | null => {
  const n = numeroNormalizado(numero)
  if (!n) return null
  const pref = String(numero ?? "").toUpperCase().match(/\b(RM2?)\s/)?.[1] ?? ""
  return `${pref} ${n}`.trim()
}

const esRenglonTraida = (r: { codigoArticulo: string; nombreArticulo: string }, art: { codigo: number | null; nombre: string | null }) =>
  esRenglonDe({ codigoArticulo: r.codigoArticulo, nombreArticulo: r.nombreArticulo } as Renglon, art)

/**
 * Los controles de una NP leída en Zomatik antes de registrarla (8.3), en este orden: con la marca del sistema → anulada → inactiva (el SELECT
 * `estado`: 1 = Activo, REAL 17/11) → sin autorizar → cliente → artículo → renglón doble → depósito → NP/NP2 contra el
 * R/X del pedido (si vino) → comprobantes ilegibles → con remitos → sin m³. Sin montos.
 */
/** Fase 1b: «Tenía remitos de antes en Zomatik (RM …): se trae con lo pendiente, 15 m³.» */
export const msjTraidaConPrevios = (remitos: string[], m3: number, entregado: number) =>
  `Tenía remitos de antes en Zomatik (${remitos.join(", ")}): se trae con lo pendiente, ${m3Txt(m3)} m³.${entregado > 0.001 ? " Al terminar, el ajuste de esta NP va a mano." : ""}`

/**
 * `previos` (fase 1b, 04/12, docs/specs/2026-12-04-saldo-cliente.md 9): lo pendiente y lo entregado de cada renglón de la
 * NP según PEND ENT DET (código del artículo → m³), leído en el mismo turno. Con eso, una NP que ya tiene remitos se
 * puede traer: la fila va con lo pendiente del renglón y guarda los remitos leídos. Sin el dato del renglón (o sin la
 * migración: quien llama no lo pasa), "con_remitos" como siempre.
 */
export function evaluarNpTraida(e: NpLeidaTraer & { pedido: PedidoTraer; remitosPropios?: string[]; previos?: Record<string, { pendiente: number; entregado: number }> | null }): EvaluacionTraida {
  const no = (motivo: MotivoTraer, error: string): EvaluacionTraida => ({ ok: false, motivo, error })
  const { fila, campos, renglones, pedido } = e
  // Agregar una hermana (03/12, 3.1.1): los remitos que hizo el sistema contra las otras filas de la NP no cuentan
  const propios = new Set((e.remitosPropios ?? []).map(claveRm).filter(Boolean))
  const comprobantes = e.comprobantes && propios.size ? { ...e.comprobantes, remitos: e.comprobantes.remitos.filter((r) => !propios.has(claveRm(r.numero))) } : e.comprobantes
  if (campos.marcaSistema) return no("del_sistema", MSJ_TRAER.del_sistema)
  if (/^(ANU|ANULADA)$/i.test(fila.estado || "")) return no("anulada", MSJ_TRAER.anulada)
  if (String(campos.estado ?? "").trim() !== "1") return no("inactiva", MSJ_TRAER.inactiva)
  if (!fila.autorizacion || fila.autorizacion.porAutorizar || !fila.autorizacion.conRemito) return no("sin_autorizar", MSJ_TRAER.sin_autorizar)
  if (pedido.clienteCodigo !== null && String(campos.idcliente ?? "").trim() !== String(pedido.clienteCodigo)) return no("otro_cliente", MSJ_TRAER.otro_cliente(fila.cliente || `código ${campos.idcliente}`))
  let m3: number | null = null
  const otros = pedido.articulo ? renglones.filter((r) => !esRenglonTraida(r, pedido.articulo!)) : []
  if (pedido.articulo) {
    const mios = renglones.filter((r) => esRenglonTraida(r, pedido.articulo!))
    if (!mios.length) return no("otro_articulo", MSJ_TRAER.otro_articulo(renglones.map((r) => r.nombreArticulo || r.codigoArticulo).join(", ") || "sin renglones"))
    if (mios.length > 1) return no("renglon_doble", MSJ_TRAER.renglon_doble(mios[0].nombreArticulo || pedido.articulo.nombre || String(pedido.articulo.codigo)))
    m3 = mios[0].cantidad
  }
  if (pedido.depositoPlanta === null || String(campos.deposito ?? "").trim() !== String(pedido.depositoPlanta))
    return no("otro_deposito", MSJ_TRAER.otro_deposito(campos.depositoNombre || campos.deposito || "sin depósito", pedido.nombrePlanta))
  const comp = campos.comprobante === "15" || campos.comprobante === "16" ? campos.comprobante : null
  if (!comp) return no("no_se_entiende", MSJ_TRAER.no_se_entiende)
  const remito: "R" | "X" = comp === "16" ? "X" : "R"
  if (pedido.remito && pedido.remito !== remito) return no("otro_remito", MSJ_TRAER.otro_remito(remito))
  if (!comprobantes) return no("comprobantes_ilegibles", MSJ_TRAER.comprobantes_ilegibles)
  let previos: { remitos: string[]; entregado: number } | null = null
  if (comprobantes.remitos.length) {
    const del = pedido.articulo ? e.previos?.[String(pedido.articulo.codigo ?? "").trim()] : undefined
    // El reporte tiene que cerrar con la NP leída: lo pendiente no pasa la cantidad del renglón y entregado + pendiente =
    // cantidad. Si no (otra NP, el reporte desactualizado, un renglón cambiado), como siempre: no se trae
    const cantidad = m3
    // PEND ENT DET muestra los m³ redondeados a entero (09/12, La Tercera NP 1115: 300, 287 y 14): con lo entregado y lo
    // pendiente enteros se acepta 1 de diferencia, como en parsearPendDet; con decimales tiene que cerrar exacto
    const enteros = !!del && Number.isInteger(del.entregado) && Number.isInteger(del.pendiente)
    const cierra = !!del && cantidad !== null && del.pendiente <= cantidad + (enteros ? 1 : 0) + TOL && Math.abs(del.entregado + del.pendiente - cantidad) <= (enteros ? 1.001 : 0.01)
    if (!del || !cierra) return no("con_remitos", MSJ_TRAER.con_remitos(comprobantes.remitos.map((r) => r.numero)))
    previos = { remitos: comprobantes.remitos.map((r) => r.numero), entregado: r3(del.entregado) }
    // Con enteros, lo pendiente puede venir redondeado para arriba (300 − 286,5 se ve 14): se toma lo menor entre lo
    // pendiente y la cantidad menos lo entregado (13), para no reservar medio m³ que en Zomatik no está
    m3 = r3(Math.max(0, Math.min(del.pendiente, cantidad! - (enteros ? del.entregado : 0))))
  }
  if (pedido.articulo) {
    if (m3 === null) return no("no_se_entiende", MSJ_TRAER.no_se_entiende)
    if (!(m3 > 0.001)) return no("sin_m3", MSJ_TRAER.sin_m3)
  }
  const proyecto = Number(campos.proyecto) > 0 ? Number(campos.proyecto) : null
  const avisos = [
    ...(proyecto ? ["Es de un proyecto."] : []),
    ...(comprobantes.facturas.length ? ["Tiene factura: al terminar, el ajuste lo hace Juan a mano."] : []),
    ...(otros.length ? ["Tiene otros renglones: al terminar, el ajuste lo revisa una persona."] : []),
    ...(previos && m3 !== null ? [msjTraidaConPrevios(previos.remitos, m3, previos.entregado)] : []),
  ]
  return { ok: true, m3, avisos, remito, proyecto, ...(previos ? { previos } : {}) }
}

/**
 * ¿La NP abierta en Zomatik es la NP traída? Para el ajuste al finalizar, que no tiene la marca del sistema: mismo número,
 * mismo cliente de Zomatik y, si el formulario trae el comprobante, el mismo (NP / NP2).
 */
export function esLaNpTraida(campos: Record<string, string | undefined>, t: { clienteCodigo: number; numero: string; comprobante: "15" | "16" }): boolean {
  const n = numeroNormalizado(campos.numero)
  if (!n || n !== numeroNormalizado(t.numero)) return false
  if (String(campos.idcliente ?? "").trim() !== String(t.clienteCodigo)) return false
  const comp = String(campos.comprobante ?? "").trim()
  return !comp || comp === t.comprobante
}

/** Texto de la opción elegida de un SELECT de un formulario ("113" → "REBUCRET"), o "" si no está. */
export function textoOpcionElegida(html: string, nombre: string): string {
  const sel = sinComentarios(html).match(new RegExp(`<select\\b[^>]*name\\s*=\\s*["']?${nombre}["'\\s>][^>]*>([\\s\\S]*?)<\\/select>`, "i"))
  if (!sel) return ""
  const ops = [...sel[1].matchAll(/<option\b([^>]*)>([\s\S]*?)(?=<option\b|$)/gi)]
  const elegida = [...ops].reverse().find((o) => /\bselected\b/i.test(o[1])) || ops[0]
  return elegida ? texto(elegida[2].replace(/<\/option>[\s\S]*$/i, "")) : ""
}
