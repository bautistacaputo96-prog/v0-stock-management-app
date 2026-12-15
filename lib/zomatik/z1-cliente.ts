"use client"
/**
 * Zomatik · Z1 · OF + remito desde el navegador: "Remitir en Zomatik" (al finalizar el pedido o desde su menú) y el
 * estado de los remitos. Nunca habla con Zomatik: todo pasa por /api/zomatik/remito (servidor, con la llave de remitir).
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { MSJ_NP_NO_AJUSTADA, PASO_ADICIONAL_A_MANO, PASO_DEVOL_A_MANO, PASO_SALDO_CON_FACTURA, esSinUso } from "@/lib/zomatik/ajuste"

export type RemitoEstado = {
  id?: string; estado: string; remito_estado?: string; of_numero: string | null; remito_numero: string | null; mensaje: string | null; fecha: string; paso?: string | null
  /** m³ del remito (15/12: para saber si queda algo sin remitir en el menú del pedido) */
  m3?: number | null
  /** Materia prima de la OF en Zomatik: 'revisar' = quedó sin descontar (el motivo, en `of_mp_mensaje`) */
  of_mp_estado?: string | null; of_mp_mensaje?: string | null
}

/** Un remito del bombeo (servicios) del pedido (docs/specs/2026-12-08-remitir-bombeo.md). Lo arma remito-servicios-servidor. */
export type ServicioEstado = {
  id: string; estado: string; dia: string | null; fecha: string | null; np_numero: string; np_codigo: number
  renglones: { codigo: number; nombre: string; cantidad: number }[]; remito_numero: string | null; mensaje: string | null; motivo: string | null
  /** Se cortó o falló al grabar con el número guardado: lo resuelve un gerencial */
  en_duda: boolean
  /** Frenó antes de grabar: «Reintentar» */
  reintentar: boolean
  created_by: string | null
  /** «A mano» del robot sin número: bloquea su día hasta que lo resuelva un gerencial */
  bloquea?: boolean
}

/** El ajuste de una NP del pedido al finalizar (docs/specs/2026-11-06-ajustar-np-al-finalizar.md). */
export type AjusteEstado = { id?: string; np_id?: string; paso?: string | null; estado: string; tipo: string | null; numero: string | null; m3_np: number | null; m3_objetivo: number | null; mensaje: string | null; con_factura: boolean | null }

/** Los m³ que le sobran a la NP (lo que tiene en Zomatik menos lo que se necesita). */
const sobraDe = (a: AjusteEstado) => Math.round((Number(a.m3_np || 0) - Number(a.m3_objetivo || 0)) * 1000) / 1000

const m3t = (n: number | null | undefined) => String(Math.round(Number(n || 0) * 1000) / 1000).replace(".", ",")

/** Arma la OF + remito de lo despachado ese día. Con la llave apagada devuelve null (no hay nada que avisar). */
export async function remitirPedido(pedidoId: string, fecha: string): Promise<{ titulo: string; texto: string; mal?: boolean } | null> {
  try {
    const r = await fetch("/api/zomatik/remito", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accion: "remitir", pedido_id: pedidoId, fecha }) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) return { titulo: "No se pudo remitir en Zomatik", texto: j?.error || `Error ${r.status}`, mal: true }
    if (j?.activo === false) return null
    // Con el ajuste de la NP en camino, el despacho que no entraba (exceso) entra después de agrandarla
    if (j?.ajuste?.pendientes) {
      const otros = (j?.problemas || []).filter((p: string) => !/supera lo que le queda/i.test(p))
      if (otros.length) return { titulo: "Remito en Zomatik: hay que revisar", texto: otros.join(" "), mal: true }
      return { titulo: "Ajustando la NP y haciendo la OF y el remito…", texto: "En unos segundos aparece en el pedido." }
    }
    if (j?.problemas?.length) return { titulo: "Remito en Zomatik: hay que revisar", texto: j.problemas.join(" "), mal: true }
    if (j?.creados) return { titulo: "Haciendo la OF y el remito en Zomatik…", texto: "En unos segundos aparece el número en el pedido." }
    return { titulo: "Remito en Zomatik", texto: "Se reintentan los remitos pendientes del pedido: en unos segundos aparece el número en el pedido." }
  } catch {
    return { titulo: "No se pudo remitir en Zomatik", texto: "Sin conexión", mal: true }
  }
}

/** Qué puede resolver un gerencial a mano: un ajuste trabado (según su caso) o un remito frenado por el control. */
export type Resolver = { clase: "devolucion" | "adicional" | "sin_uso" | "trabado" | "control"; ajusteId?: string; remitoId?: string; numero: string | null; /** NP con factura: los m³ que sobran */ sobra?: number | null }
export const ETIQUETA_RESOLVER: Record<Resolver["clase"], string> = {
  devolucion: "NP con factura: dejar el saldo / ya devolví",
  adicional: "Ya hice la NP adicional",
  sin_uso: "NP sin uso: ya la eliminé / dejarla",
  trabado: "Remitir sin ajustar la NP",
  control: "Remitir igual (sin controlar el pendiente)",
}

/**
 * Lo que un gerencial puede resolver del pedido. Mientras un ajuste esté pendiente o generando, nada de ajustes (lo
 * está trabajando el robot); sí un remito frenado por "La NP no quedó ajustada" (no toca los ajustes).
 */
export function paraResolver(as: AjusteEstado[] | undefined, rs?: RemitoEstado[] | undefined): Resolver[] {
  const out: Resolver[] = []
  const trabajando = (as || []).some((a) => a.estado === "pendiente" || a.estado === "generando")
  if (!trabajando)
    for (const a of (as || []).filter((x) => (x.estado === "revisar" || x.estado === "error") && x.id)) {
      const clase = a.paso === PASO_DEVOL_A_MANO ? "devolucion" : a.paso === PASO_ADICIONAL_A_MANO ? "adicional" : esSinUso(a.paso) ? "sin_uso" : "trabado"
      out.push({ clase, ajusteId: a.id, numero: a.numero, ...(clase === "devolucion" ? { sobra: sobraDe(a) } : {}) })
    }
  for (const r of (rs || []).filter((x) => x.estado === "revisar" && x.id && String(x.mensaje || "").startsWith(MSJ_NP_NO_AJUSTADA))) out.push({ clase: "control", remitoId: r.id, numero: null })
  return out
}

/** Resolver a mano (solo gerenciales, con motivo): un ajuste trabado o un remito frenado por el control. */
export async function resolverAMano(pedidoId: string, motivo: string, x: Resolver, eliminada?: boolean, dejarSaldo?: boolean): Promise<{ ok: boolean; texto: string }> {
  try {
    const body = x.clase === "control"
      ? { accion: "remitir_sin_control", pedido_id: pedidoId, motivo, remito_id: x.remitoId }
      : { accion: "remitir_sin_ajustar", pedido_id: pedidoId, motivo, ajuste_id: x.ajusteId, eliminada: eliminada === true, ...(dejarSaldo ? { dejar_saldo: true } : {}) }
    const r = await fetch("/api/zomatik/remito", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    return r.ok ? { ok: true, texto: "En unos segundos sale el remito." } : { ok: false, texto: j?.error || `Error ${r.status}` }
  } catch {
    return { ok: false, texto: "Sin conexión" }
  }
}

export function useRemitos(ids: string[]) {
  const [porPedido, setPorPedido] = useState<Record<string, RemitoEstado[]>>({})
  const [ajustes, setAjustes] = useState<Record<string, AjusteEstado[]>>({})
  const [ajusteActivo, setAjusteActivo] = useState<Record<string, boolean>>({})
  const [servicios, setServicios] = useState<Record<string, ServicioEstado[]>>({})
  const [serviciosActivo, setServiciosActivo] = useState<Record<string, boolean>>({})
  const clave = [...ids].sort().join(",")
  const claveActual = useRef(clave)
  claveActual.current = clave
  const ultimo = useRef(0)
  const cargar = useCallback(async () => {
    const n = ++ultimo.current
    if (!claveActual.current) {
      setAjustes({})
      setServicios({})
      return setPorPedido({})
    }
    try {
      const r = await fetch(`/api/zomatik/remito?pedidos=${encodeURIComponent(claveActual.current)}`, { cache: "no-store" })
      if (!r.ok) return
      const j = await r.json().catch(() => ({}))
      if (n === ultimo.current) {
        setPorPedido(j?.porPedido || {})
        setAjustes(j?.ajustes || {})
        setAjusteActivo(j?.ajusteActivo || {})
        setServicios(j?.servicios || {})
        setServiciosActivo(j?.serviciosActivo || {})
      }
    } catch {
      /* sin remitos en pantalla */
    }
  }, [])
  useEffect(() => {
    cargar()
  }, [cargar, clave])
  const recargarEn = useCallback((ms = 15_000) => setTimeout(cargar, ms), [cargar])
  return { porPedido, ajustes, ajusteActivo, servicios, serviciosActivo, recargar: cargar, recargarEn }
}

/** Lo que se agrega al chip cuando la materia prima de una OF quedó sin descontar en Zomatik (spec 2026-11-19, 3.5). */
export const CHIP_MP_SIN_DESCONTAR = "MP sin descontar"

/**
 * Texto corto del chip: "Ajustando NP…", "NP: revisar ajuste", "Remito esperando la NP", "RM2 …2746 ✓", "Remito pendiente"…
 * null = nada. Si la materia prima de alguna OF quedó sin descontar, se suma "· MP sin descontar" y el motivo al detalle.
 */
export function chipRemito(rs: RemitoEstado[] | undefined, as?: AjusteEstado[]): { texto: string; clase: "ok" | "mal" | "aviso"; titulo: string } | null {
  const c = chipBase(rs, as)
  const sinMp = (rs || []).filter((r) => r.of_mp_estado === "revisar")
  if (!c || !sinMp.length) return c
  const motivos = sinMp.map((r) => `${r.fecha}: ${r.of_numero || "OF"} · materia prima sin descontar en Zomatik${r.of_mp_mensaje ? ` · ${r.of_mp_mensaje}` : ""}`)
  return { texto: `${c.texto} · ${CHIP_MP_SIN_DESCONTAR}`, clase: c.clase === "ok" ? "aviso" : c.clase, titulo: [c.titulo, ...motivos].join("\n") }
}

/** NP con factura que quedó con saldo (spec 2026-11-30, 6.4). */
const conSaldoFactura = (a: AjusteEstado) => a.estado === "nada" && a.paso === PASO_SALDO_CON_FACTURA && sobraDe(a) > 0.001

/** El chip del remito más lo que no lo frena: una NP sin uso para revisar y el saldo de una NP con factura. */
function chipBase(rs: RemitoEstado[] | undefined, as?: AjusteEstado[]): { texto: string; clase: "ok" | "mal" | "aviso"; titulo: string } | null {
  const sinUso = (as || []).some((a) => a.estado === "revisar" && esSinUso(a.paso))
  const c = chipDelRemito(rs, as)
  // Lo único para revisar es una NP sin uso: no tapa el remito
  if (!c) return sinUso ? { texto: "NP sin uso", clase: "aviso", titulo: (as || []).map(lineaAjuste).join("\n") } : null
  const saldo = (as || []).filter(conSaldoFactura)
  const conSaldo = saldo.length ? { ...c, texto: `${c.texto} · quedan ${saldo.map((a) => m3t(sobraDe(a))).join(" + ")} m³` } : c
  if (!sinUso || c.texto === TEXTO_REVISAR_AJUSTE) return conSaldo
  return { ...conSaldo, texto: `${conSaldo.texto} · NP sin uso`, clase: c.clase === "ok" ? "aviso" : c.clase }
}

const TEXTO_REVISAR_AJUSTE = "NP: revisar ajuste"

function lineaAjuste(a: AjusteEstado): string {
  const que = a.estado === "ok" ? `${m3t(a.m3_np)} → ${m3t(a.m3_objetivo)} m³` : conSaldoFactura(a) ? `con factura, quedan ${m3t(sobraDe(a))} m³` : a.estado === "nada" ? "sin cambios" : a.estado === "a_mano" ? "a mano" : "ajuste pendiente"
  return `${a.numero || "NP"} ${que}${a.mensaje && a.estado !== "ok" ? ` · ${a.mensaje}` : ""}`
}

function chipDelRemito(rs: RemitoEstado[] | undefined, as?: AjusteEstado[]): { texto: string; clase: "ok" | "mal" | "aviso"; titulo: string } | null {
  if (!rs?.length && !as?.length) return null
  rs = rs || []
  const titulo = [...(as || []).map(lineaAjuste), ...rs.map((r) => `${r.fecha}: ${r.of_numero || "OF pendiente"} · ${r.remito_estado === "a_mano" ? "remito a mano" : r.remito_numero || "remito pendiente"}${r.mensaje ? ` · ${r.mensaje}` : ""}`)].join("\n")
  // El ajuste de la NP va antes que la OF y el remito (una NP sin uso no frena: la suma chipBase)
  if ((as || []).some((a) => a.estado === "error" || (a.estado === "revisar" && !esSinUso(a.paso)))) return { texto: TEXTO_REVISAR_AJUSTE, clase: "mal", titulo }
  if ((as || []).some((a) => a.estado === "pendiente" || a.estado === "generando")) return { texto: "Ajustando NP…", clase: "aviso", titulo }
  if (!rs.length) return null
  if (rs.some((r) => r.estado === "pendiente" && r.paso === "esperando_ajuste")) return { texto: "Remito esperando la NP", clase: "aviso", titulo }
  const malos = rs.filter((r) => r.estado !== "ok")
  // Número del remito en pausa (26.9): la OF la hace el sistema y el remito se carga a mano
  if (!malos.length && rs.some((r) => r.remito_estado === "a_mano")) return { texto: "OF ✓ · remito a mano", clase: "ok", titulo }
  if (!malos.length) return { texto: `${rs.map((r) => (r.remito_numero || "").replace(/^(RM2?) \d{4}-0+/, "$1 …")).join(" + ")} ✓`, clase: "ok", titulo }
  const peor = malos.find((r) => r.estado === "error") || malos.find((r) => r.estado === "revisar") || malos[0]
  return { texto: peor.estado === "error" ? "Remito con error" : peor.estado === "revisar" ? "Remito: revisar" : "Remito pendiente", clase: peor.estado === "revisar" || peor.estado === "generando" ? "aviso" : "mal", titulo }
}
