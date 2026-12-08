/**
 * Zomatik · remito de servicios (bombeo) contra la NP (docs/specs/2026-12-08-remitir-bombeo.md, fase 1) — funciones
 * puras (sin red ni base). Lo usan el servidor, la ruta y el diálogo «🛻 Remitir bombeo». Sin montos en ningún texto.
 *
 * El bombeo, las bombas y el superfluidificante que el vendedor cargó en la NP se remiten APARTE del hormigón (D1): un
 * remito por pedido y día de bombeo, sin OF ni «Composicion», con lo que la persona confirma (nunca más de lo pendiente).
 */
import { PASOS_REMITO_GRABADO } from "@/lib/zomatik/remito-aridos"

/** Los artículos de servicio de Zomatik que el sistema sabe proponer (D5 y decisiones del dueño del 08/12). */
export const ARTICULO_SERVICIO = { m3_bombeados: 10099003, arrastre: 10099004, pluma: 10099001, superfluidificante: 10099015 } as const
/** Lo que trae `zomatik_np_config.servicios_articulos` por defecto. */
export const SERVICIOS_POR_DEFECTO: number[] = [10099003, 10099004, 10099001, 10099015]
const BOMBAS: number[] = [ARTICULO_SERVICIO.arrastre, ARTICULO_SERVICIO.pluma]

export const ESTADOS_SERVICIO = ["pendiente", "generando", "ok", "revisar", "error", "a_mano", "no_va"] as const
export type EstadoServicio = (typeof ESTADOS_SERVICIO)[number]

/** ¿Es una bomba (se cobra por unidad: 1 por día, 1,5 si arma y desarma)? Las bombas van con 2 decimales; lo demás con 3. */
export const esBomba = (codigo: number | string) => BOMBAS.includes(Number(codigo))
export const decimalesDe = (codigo: number | string) => (esBomba(codigo) ? 2 : 3)

/** El nombre que ve la persona (el de Zomatik si no es uno conocido). */
export function nombreServicio(codigo: number | string, nombreZomatik?: string | null): string {
  switch (Number(codigo)) {
    case ARTICULO_SERVICIO.m3_bombeados: return "m³ bombeados"
    case ARTICULO_SERVICIO.arrastre: return "Bomba de arrastre"
    case ARTICULO_SERVICIO.pluma: return "Bomba pluma"
    case ARTICULO_SERVICIO.superfluidificante: return "Superfluidificante (m³)"
    default: return (nombreZomatik || String(codigo)).trim()
  }
}

/** 12 → "12"; 1.5 → "1,5"; 12.3456 → "12,346". */
export function cantidadTxt(n: number | null | undefined, decimales = 3): string {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return "?"
  const f = 10 ** decimales
  return String(Math.round(Number(n) * f) / f).replace(".", ",")
}

const corto = (id: string) => String(id).replace(/-/g, "").slice(0, 8)

/**
 * "Sistema Rebucret - bombeo 1a2b3c4d - 2026-12-01 - NP 0001-00004101" (ASCII; la misma que arma
 * zomatik_servicio_remito_crear en la base). La segunda del mismo pedido y día lleva " - 2" antes de la NP: ninguna marca
 * queda contenida en otra, ni en una de Z1 ("… - pedido …").
 */
export function marcaServicio(pedidoId: string, dia: string, numeroNp: string, vez = 1): string {
  return `Sistema Rebucret - bombeo ${corto(pedidoId)} - ${dia}${vez > 1 ? ` - ${vez}` : ""} - ${numeroNp}`
}

/** "01/12" de "2026-12-01". */
const ddmm = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`

/** Observaciones del remito: la marca PRIMERO (si Zomatik recorta, no se pierde), la obra y el día del bombeo. Sin impresas. */
export function observacionesServicio(marca: string, o: { obra: string | null; dia: string }): { observaciones: string; observacionesimp: string } {
  return { observaciones: [marca, (o.obra || "").trim(), `Bombeo del día ${ddmm(o.dia)}`].filter(Boolean).join(" - "), observacionesimp: "" }
}

/** Lo que hace falta del pedido para la propuesta. Sin las columnas de feat/bombeo-np, bomba_* llegan undefined. */
export type PedidoServicios = {
  metodo_descarga?: string | null
  bomba_la_pone?: string | null
  bomba_tipo?: string | null
  bomba_unidades?: number | string | null
  bomba_m3?: number | string | null
}

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null)
const redondeo = (n: number, codigo: number) => {
  const f = 10 ** decimalesDe(codigo)
  return Math.round(Math.max(0, n) * f) / f
}

/**
 * La propuesta de cada día (D5, editable): por día → por código de artículo → cantidad.
 *   - descarga directa: todo 0;
 *   - m³ bombeados = m³ despachados ese día (con `bomba_m3` cargado y un pedido de un solo día: mín(bomba_m3, despachado));
 *   - bombas = `bomba_unidades` ?? 1 en el renglón de `bomba_tipo`; sin tipo, en el único renglón de bomba de la NP (si
 *     tiene los dos, 0 y elige la persona);
 *   - con `bomba_la_pone = 'cliente'`: m³ bombeados y bombas en 0;
 *   - superfluidificante = m³ despachados ese día (decisión del dueño del 08/12; no depende de quién pone la bomba);
 *   - cualquier otro artículo de la lista: 0.
 * Menos lo ya remitido por este pedido ese día y con tope en lo pendiente del renglón leído en Zomatik.
 */
export function propuestaServicios(o: {
  pedido: PedidoServicios
  dias: { dia: string; m3: number }[]
  renglones: { codigo: number; pendiente: number }[]
  yaRemitido?: Record<string, Record<string, number>>
}): Record<string, Record<string, number>> {
  const p = o.pedido
  const bomba = p.metodo_descarga === "bomba"
  const delCliente = p.bomba_la_pone === "cliente"
  const codigos = o.renglones.map((r) => Number(r.codigo))
  const bombasNp = codigos.filter((c) => esBomba(c))
  const tipo = p.bomba_tipo === "arrastre" ? ARTICULO_SERVICIO.arrastre : p.bomba_tipo === "pluma" ? ARTICULO_SERVICIO.pluma : null
  const codigoBomba = tipo !== null ? tipo : bombasNp.length === 1 ? bombasNp[0] : null
  const unidades = num(p.bomba_unidades)
  const bombaM3 = num(p.bomba_m3)
  const out: Record<string, Record<string, number>> = {}
  for (const d of o.dias) {
    const m3 = Math.max(0, Number(d.m3) || 0)
    const fila: Record<string, number> = {}
    for (const r of o.renglones) {
      const c = Number(r.codigo)
      let q = 0
      if (bomba) {
        if (c === ARTICULO_SERVICIO.m3_bombeados && !delCliente) q = bombaM3 !== null && o.dias.length === 1 ? Math.min(bombaM3, m3) : m3
        else if (esBomba(c) && !delCliente && c === codigoBomba) q = unidades === null ? 1 : unidades
        else if (c === ARTICULO_SERVICIO.superfluidificante) q = m3
      }
      q -= Number(o.yaRemitido?.[d.dia]?.[String(c)]) || 0
      fila[String(c)] = redondeo(Math.min(q, Math.max(0, Number(r.pendiente) || 0)), c)
    }
    out[d.dia] = fila
  }
  return out
}

/**
 * "12", "1,5", "1.5", "0" → número; null si no se entiende ("1e1", negativo, letras, más decimales que los permitidos).
 * Vacío = 0.
 */
export function leerCantidad(texto: unknown, decimales = 3): number | null {
  const t = String(texto ?? "").trim()
  if (!t) return 0
  const m = t.match(/^(\d{1,6})(?:[.,](\d+))?$/)
  if (!m || (m[2] && m[2].length > decimales)) return null
  return Number(`${m[1]}.${m[2] || "0"}`)
}

export type RenglonValidar = { codigo: number; nombre: string; texto: string; pendiente: number }
export type ResultadoValidar =
  | { ok: true; renglones: { codigo: number; nombre: string; cantidad: number; pendiente: number }[] }
  | { ok: false; errores: Record<string, string>; general: string | null }

/** Cada cantidad ≥ 0 y ≤ lo que queda; al menos una > 0 (1.b). Devuelve también los renglones en 0 (no se mandan). */
export function validarServicios(renglones: RenglonValidar[]): ResultadoValidar {
  const errores: Record<string, string> = {}
  const out: { codigo: number; nombre: string; cantidad: number; pendiente: number }[] = []
  for (const r of renglones) {
    const dec = decimalesDe(r.codigo)
    const q = leerCantidad(r.texto, dec)
    if (q === null) {
      errores[String(r.codigo)] = MSJ_SERVICIOS.numero_mal(dec)
      continue
    }
    if (q > Number(r.pendiente) + 0.001) {
      errores[String(r.codigo)] = MSJ_SERVICIOS.mas_que_queda(cantidadTxt(r.pendiente, dec))
      continue
    }
    out.push({ codigo: Number(r.codigo), nombre: r.nombre, cantidad: q, pendiente: Number(r.pendiente) })
  }
  if (Object.keys(errores).length) return { ok: false, errores, general: null }
  if (!out.some((x) => x.cantidad > 0)) return { ok: false, errores: {}, general: MSJ_SERVICIOS.al_menos_una }
  return { ok: true, renglones: out }
}

/** "12 m³ bombeados + 1 bomba de arrastre" (para Actividad; sin montos). */
export function textoRenglonesServicio(rs: { codigo: number; nombre?: string | null; cantidad: number }[]): string {
  return rs
    .filter((r) => r.cantidad > 0)
    .map((r) => {
      const c = Number(r.codigo)
      const q = cantidadTxt(r.cantidad, decimalesDe(c))
      if (c === ARTICULO_SERVICIO.m3_bombeados) return `${q} m³ bombeados`
      if (c === ARTICULO_SERVICIO.arrastre) return `${q} ${r.cantidad === 1 ? "bomba" : "bombas"} de arrastre`
      if (c === ARTICULO_SERVICIO.pluma) return `${q} ${r.cantidad === 1 ? "bomba pluma" : "bombas pluma"}`
      if (c === ARTICULO_SERVICIO.superfluidificante) return `${q} m³ de superfluidificante`
      return `${q} ${nombreServicio(c, r.nombre)}`
    })
    .join(" + ")
}

/** ¿La fila es un «a mano» del robot (vio un remito ajeno) sin el número del bombeo? Bloquea ese día y NP. */
export const servicioBloquea = (s: { estado?: string | null; remito_numero?: string | null }) => s.estado === "a_mano" && !s.remito_numero

/** ¿El remito pudo quedar en Zomatik (un Grabar cortado o rechazado con el número guardado)? Lo destraba un gerencial. */
export function servicioEnDuda(s: { estado?: string | null; remito_numero?: string | null; paso?: string | null }): boolean {
  return !!s.remito_numero && ["error", "revisar"].includes(String(s.estado)) && PASOS_REMITO_GRABADO.includes(s.paso || "")
}

/** Pasos que frenan ANTES de grabar: «Reintentar» los vuelve a intentar. */
export const PASOS_SERVICIO_ANTES_DE_GRABAR = ["inicio", "numero_elegido", "elegir_numero", "formulario_remito", "continuar_remito", "numero_remito", "comprobantes_np"]

export const MSJ_SERVICIOS = {
  ayuda: "Se remite aparte del hormigón, contra la NP. No lleva OF.",
  ayuda_bomba: "1 por día. 1,5 si arma y desarma en el día.",
  leyendo: "Leyendo la NP en Zomatik…",
  mas_que_queda: (x: string) => `No puede ser más de lo que queda en la NP (${x}).`,
  numero_mal: (decimales: number) => `Escribí un número (con coma, hasta ${decimales} decimales).`,
  al_menos_una: "Poné al menos una cantidad.",
  sin_bombeo: "La NP no tiene bombeo pendiente en Zomatik.",
  no_hay: "No hay bombeo para remitir",
  ocupado: "Zomatik está ocupado con otro trabajo. Probá en un minuto.",
  zomatik: "Zomatik no responde ahora. Probá en unos minutos.",
  no_se_entiende: "No se pudo leer lo pendiente de la NP en Zomatik (el reporte vino distinto). No se remitió nada: avisale a Bautista.",
  confirmado: "Remitiendo el bombeo en Zomatik…",
  apagado: "El remito del bombeo está apagado en esta planta.",
  falta_migracion: "Falta la migración del remito del bombeo: avisale a Bautista.",
  /** El robot vio un remito que no hizo el sistema para ese día: no se vuelve a remitir hasta que lo resuelva un gerencial. */
  bloqueado: (dia: string) => `El bombeo del ${dia} quedó a mano: la NP tiene un remito que no hizo el sistema. Lo resuelve un gerencial («Ya está remitido a mano» o «Anular»).`,
  np_cambio: "La NP tiene un remito nuevo en Zomatik desde que abriste esta ventana: volvé a abrir «Remitir bombeo» y revisá lo que queda.",
  // Robot (sin grabar nada)
  sin_cantidad: "No hay cantidades para remitir.",
  supera: (articulo: string, pendiente: number | null) =>
    `En Zomatik queda ${pendiente === null ? "?" : cantidadTxt(pendiente)} de ${articulo}: alguien lo remitió. Revisalo y volvé a confirmar.`,
  sin_pendiente: (articulo: string) => `En Zomatik ya no queda ${articulo} en la NP: alguien lo remitió. Revisalo y volvé a confirmar.`,
  renglon_doble: (articulo: string) => `La NP trae ${articulo} más de una vez: remitilo a mano en Zomatik. No se grabó nada.`,
  sin_pendientes_np: "Zomatik no trajo los pendientes de la NP (¿está sin autorizar o ya remitida?): revisala y volvé a confirmar. No se grabó nada.",
  sin_entrega: (falta: string) => `Falta ${falta} de entrega para el remito (ni la obra, ni la NP, ni el cliente lo tienen): completalo y tocá «Reintentar», o remitilo a mano. No se grabó nada.`,
  sin_stock: (articulo: string, stock: number | null) => `${articulo} controla stock en Zomatik y no hay en el depósito (${stock === null ? "?" : cantidadTxt(stock)}). Se reintenta.`,
  sin_stock_tope: (base: string, n: number) => `${base} Después de ${n} intentos (1 hora) sigue sin stock en Zomatik: revisá el artículo y tocá «Reintentar».`,
  a_mano: (numeros: string[]) => `La NP tiene un remito nuevo que no hizo el sistema (${numeros.join(", ")}): no se remitió el bombeo para no duplicarlo.`,
  ok_sin_guardar: (numero: string) => `Se hizo el remito ${numero} en Zomatik, pero el remito del bombeo cambió mientras tanto: revisalo y, si hace falta, anulá el remito en Zomatik.`,
  confirmar_sin_remito: (numero: string) => `Ya revisé en Zomatik: el remito ${numero} no existe.`,
  /** Estado de una fila, para el diálogo (sin montos). */
  estado: (e: { estado?: string | null; remito_numero?: string | null; mensaje?: string | null; motivo?: string | null }): string => {
    switch (e.estado) {
      case "ok": return `Remito ${e.remito_numero || ""}`.trim()
      case "pendiente": return e.mensaje ? `Remito pendiente · ${e.mensaje}` : "Remito pendiente"
      case "generando": return "Remitiendo…"
      case "a_mano": return e.remito_numero ? `Remitido a mano (${e.remito_numero})` : `A mano: ${e.mensaje || "la NP tenía otro remito"}`
      case "no_va": return `No va${e.motivo ? `: ${e.motivo}` : ""}`
      case "revisar":
      case "error": return `Revisar: ${e.mensaje || "el remito no salió"}`
      default: return e.estado || "?"
    }
  },
} as const
