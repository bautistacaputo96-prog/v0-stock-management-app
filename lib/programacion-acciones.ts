/**
 * Acciones de la programación del día (docs/specs/2026-11-05-dia-unificado-y-mail.md, 3.4).
 *
 * El código que estaba dentro de components/programacion-dia.tsx (guardar la hora, el método, el plan del día y el 👍),
 * movido acá sin cambiar lo que hace, para que lo usen la vista de siempre y "Guardar y confirmar" del bloque. Más
 * `planGuardarYConfirmar` (pura): qué va a hacer el botón y el texto del cartel.
 * Solo se usa desde el navegador (Actividad con logActivity, como antes).
 */
import { logActivity } from "@/lib/activity-log"
import { guardarViajes, type ViajeRow } from "@/lib/viajes"
import { mismoReparto, horaArgentina, REGLAS_REPARTO, type Reparto, type OrigenReparto, type PerfilId, type Prioridad } from "@/lib/reparto"

const MIN = 60_000
/** "HH:MM" de una hora ISO, en hora de Argentina */
export const hhAR = horaArgentina
/** La hora "HH:MM" del día `fecha` (yyyy-mm-dd) en Argentina, como Date */
export const horaDelDia = (fecha: string, hora: string) => new Date(`${fecha}T${hora}:00-03:00`)

export type PedidoAccion = {
  id: string
  plant_id: string
  scheduled_arrival_time: string
  metodo_descarga?: "bomba" | "directo" | null
  bomba_hora?: string | null
  bomba_la_pone?: string | null
  /** Bombeo en la NP (spec 2026-12-02): solo existe con su migración */
  bomba_tipo?: string | null
  status?: string
  confirmado_at?: string | null
  suspendido_at?: string | null
  created_by?: string | null
  construction_sites?: { id?: string; name?: string | null; travel_time_minutes?: number | null; reception_hours_end?: string | null } | null
}

/**
 * La hora de llegada del primer camión (y la salida = llegada − viaje de la obra). Si la bomba estaba a la misma hora
 * que el primer camión, se mueve con él. Deja la línea en Actividad. No rearma los viajes (eso lo hace quien llama).
 */
export async function guardarHoraPedido(sb: any, p: PedidoAccion, fecha: string, hora: string): Promise<{ error: string | null }> {
  const llegada = horaDelDia(fecha, hora)
  const salida = new Date(llegada.getTime() - (p.construction_sites?.travel_time_minutes || 30) * MIN)
  const moverBomba = "bomba_hora" in p && p.bomba_hora && new Date(p.bomba_hora).getTime() === new Date(p.scheduled_arrival_time).getTime()
  const { error } = await sb.from("scheduled_dispatches")
    .update({ scheduled_arrival_time: llegada.toISOString(), scheduled_departure_time: salida.toISOString(), ...(moverBomba ? { bomba_hora: llegada.toISOString() } : {}) })
    .eq("id", p.id)
  if (error) return { error: error.message || "No se pudo guardar la hora" }
  await logActivity({ action: "editar", entity: "pedido", entityId: p.id, reference: p.construction_sites?.name || null, plantId: p.plant_id, details: { "Hora de llegada": `${hhAR(p.scheduled_arrival_time)} → ${hora}` } })
  return { error: null }
}

/**
 * Cancela el pedido solo si sigue abierto (ni completo ni cancelado): una pantalla vieja no puede cancelar un pedido
 * que mientras tanto se completó (se contaría como cancelado y la NP se podría vaciar en Zomatik). `extra`: el motivo
 * estructurado de Despacho. No deja Actividad (la deja quien llama, como antes).
 */
export async function cancelarPedido(sb: any, pedidoId: string, extra: Record<string, unknown> = {}): Promise<{ error: string | null }> {
  const { data, error } = await sb.from("scheduled_dispatches")
    .update({ status: "cancelled", ...extra })
    .eq("id", pedidoId)
    .or("status.is.null,status.not.in.(cancelled,completed)")
    .select("id")
  if (error) return { error: error.message || "No se pudo cancelar el pedido" }
  if (!data || !data.length) return { error: "El pedido ya está completo o cancelado (o se borró). Actualizá la pantalla." }
  return { error: null }
}

/**
 * Los m³ del pedido: mayores a 0 y, si se cambian al editar, no menos de lo que ya salió (para cerrarlo con menos está
 * Finalizar). Igual a lo despachado sí: el pedido queda completo. null = está bien.
 */
export function errorCantidadPedido(m3: number, antes?: { quantity_m3: number | string; dispatched_m3?: number | string | null } | null): string | null {
  if (!(m3 > 0)) return "Los m³ del pedido tienen que ser mayores a 0."
  if (!antes || Math.abs(m3 - Number(antes.quantity_m3)) < 0.001) return null
  const enviado = Number(antes.dispatched_m3 || 0)
  if (m3 < enviado - 0.01) return `Ya salieron ${enviado.toLocaleString("es-AR")} m³: el pedido no puede quedar en menos. Si la obra no quiere más, finalizalo en Despacho.`
  return null
}

/**
 * El método de descarga. Al pasar a directo no queda nada de bomba (si la base ya tiene esas columnas): tampoco el tipo,
 * las bombas a cobrar ni los m³ bombeados (spec 2026-12-02), si el pedido las trae (migración del bombeo aplicada).
 * `actividad`: deja la línea en Actividad (Guardar y confirmar); la vista de siempre no la dejaba (la deja el rearmado).
 */
export async function guardarMetodoPedido(sb: any, p: PedidoAccion, metodo: "bomba" | "directo", actividad = false): Promise<{ error: string | null; cambios: Record<string, unknown> }> {
  const limpiarBomba = metodo === "directo" && "bomba_la_pone" in p ? { bomba_la_pone: null, bomba_empresa_id: null, bomba_hora: null } : {}
  const limpiarBombeo = metodo === "directo" && "bomba_tipo" in p ? { bomba_tipo: null, bomba_unidades: null, bomba_m3: null } : {}
  const cambios = { metodo_descarga: metodo, ...limpiarBomba, ...limpiarBombeo }
  const { error } = await sb.from("scheduled_dispatches").update(cambios).eq("id", p.id)
  if (error) return { error: error.message || "No se pudo guardar el método", cambios }
  if (actividad && (p.metodo_descarga || null) !== metodo) {
    await logActivity({ action: "editar", entity: "pedido", entityId: p.id, reference: p.construction_sites?.name || null, plantId: p.plant_id, details: { "Método de descarga": `${p.metodo_descarga || "sin método"} → ${metodo}` } })
  }
  return { error: null, cambios }
}

/**
 * Guarda los viajes de varios pedidos ("Guardar plan del día"): por pedido, los no planificados quedan y los
 * planificados se reemplazan por `nuevos` (origen plan_dia), con Actividad (los 10 primeros viajes).
 */
export async function guardarPlanDia(
  sb: any,
  items: { pedido: { id: string; plant_id: string; nombre: string }; existentes: ViajeRow[]; nuevos: ViajeRow[] }[],
  patente: (mixerId: string | null) => string,
  usuario: string,
): Promise<{ ok: string[]; errores: string[] }> {
  const ok: string[] = [], errores: string[] = []
  for (const { pedido, existentes, nuevos } of items) {
    const fijos = existentes.filter((v) => v.estado !== "planificado")
    const { error } = await guardarViajes(sb, pedido.id, [...fijos, ...nuevos], usuario, "plan_dia")
    if (error) { errores.push(`${pedido.nombre}: ${error}`); continue }
    ok.push(pedido.nombre)
    const detalle: Record<string, string> = { Origen: "Plan del día", Viajes: String(nuevos.length) }
    nuevos.slice(0, 10).forEach((v) => { detalle[`Viaje ${v.n}`] = `carga ${hhAR(v.hora_carga)} · ${v.m3} m³ · ${patente(v.mixer_id) || "sin camión"}` })
    await logActivity({ action: "editar", entity: "pedido", entityId: pedido.id, reference: pedido.nombre, plantId: pedido.plant_id, details: detalle })
  }
  return { ok, errores }
}

/**
 * Último ingreso de la obra (construction_sites.reception_hours_end, D7), con Actividad en la obra:
 * «Recibe hasta: 18:00 → 15:00 (desde Programación)». `hasta` null = sin corte.
 */
export async function guardarCorteObra(sb: any, obra: { id: string; nombre: string; plantId?: string | null }, antes: string | null, hasta: string | null): Promise<{ error: string | null }> {
  const { error } = await sb.from("construction_sites").update({ reception_hours_end: hasta }).eq("id", obra.id)
  if (error) return { error: error.message || "No se pudo guardar el último ingreso" }
  await logActivity({ action: "editar", entity: "obra", entityId: obra.id, reference: obra.nombre, plantId: obra.plantId ?? null, details: { "Recibe hasta": `${antes || "sin corte"} → ${hasta || "sin corte"} (desde Programación)` } })
  return { error: null }
}

/**
 * «Tiempos: Recomendados · prioridad fuerte: obra A · prioridad: obra B» (la Actividad del guardado; no se guardan) y, si se
 * aplicaron, los tiempos de hoy del GPS: «Tiempos de hoy (GPS): obra A ~45 min en obra (lo normal 18)» (D15 del 17/12).
 */
export function textoPlanActividad(perfil: PerfilId, prioridades: Record<string, Prioridad>, nombre: (pedidoId: string) => string, tiemposHoy: string[] = []): Record<string, string> {
  const fuertes = Object.entries(prioridades).filter(([, x]) => x === "fuerte").map(([id]) => nombre(id))
  const normales = Object.entries(prioridades).filter(([, x]) => x === "normal").map(([id]) => nombre(id))
  return {
    Tiempos: REGLAS_REPARTO.perfiles[perfil]?.nombre || perfil,
    ...(fuertes.length ? { "Prioridad fuerte": lista(fuertes) } : {}),
    ...(normales.length ? { Prioridad: lista(normales) } : {}),
    ...(tiemposHoy.length ? { "Tiempos de hoy (GPS)": tiemposHoy.join(" · ") } : {}),
  }
}

/** El 👍 del día anterior (o quitarlo), con Actividad. */
export async function confirmarPedidos(sb: any, pedidos: PedidoAccion[], usuario: string, confirmar = true): Promise<{ ok: { id: string; cambios: Record<string, unknown> }[]; errores: string[] }> {
  const ok: { id: string; cambios: Record<string, unknown> }[] = [], errores: string[] = []
  for (const p of pedidos) {
    const cambios = confirmar ? { confirmado_at: new Date().toISOString(), confirmado_por: usuario } : { confirmado_at: null, confirmado_por: null }
    const { error } = await sb.from("scheduled_dispatches").update(cambios).eq("id", p.id)
    if (error) { errores.push(`${p.construction_sites?.name || "pedido"}: ${error.message || "no se pudo confirmar"}`); continue }
    ok.push({ id: p.id, cambios })
    await logActivity({ action: "editar", entity: "pedido", entityId: p.id, reference: p.construction_sites?.name || null, plantId: p.plant_id, details: { Confirmado: confirmar ? "no → sí (día anterior)" : "sí → no" } })
  }
  return { ok, errores }
}

// ---------------------------------------------------------------------------
// "Guardar y confirmar": qué va a hacer (puro)
// ---------------------------------------------------------------------------
export type AjustesPedidos = Record<string, { hora?: string; metodo?: "bomba" | "directo" }>

export type PlanGuardar = {
  horas: { pedido: PedidoAccion; hora: string }[]
  metodos: { pedido: PedidoAccion; metodo: "bomba" | "directo" }[]
  /** null = el reparto no cambió (o la tabla todavía no existe). origen: uno para todos o por camión (D13) */
  reparto: { reparto: Reparto; origen: OrigenReparto | Record<string, OrigenReparto> } | null
  /** Último ingreso cambiado en la pantalla (va a la obra) */
  cortes: { obra: { id: string; nombre: string; plantId: string }; antes: string | null; hasta: string | null }[]
  viajes: { pedido: { id: string; plant_id: string; nombre: string }; existentes: ViajeRow[]; nuevos: ViajeRow[] }[]
  confirmar: PedidoAccion[]
  /** Pedidos con viajes ajustados a mano (gerenciador): se dejan como están salvo que se pida rearmarlos */
  manuales: { id: string; nombre: string }[]
  /** "Guardar y confirmar el jueves 05/11." */
  titulo: string
  /** "Se guarda el reparto de las dos plantas, los viajes de 3 pedidos y se confirman 2 (Santa Rita, Pampero)." */
  texto: string
  /** Tiempos de hoy del GPS aplicados (van a la Actividad, D15 del 17/12) */
  tiemposHoy: string[]
}

const lista = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} y ${xs[xs.length - 1]}` : xs[0] || "")

/**
 * Los pasos de "Guardar y confirmar" (3.4): horas y métodos cambiados, el reparto vigente (si cambió respecto de lo
 * guardado), los viajes de los pedidos de las dos plantas (las filas del resultado: lo que se ve es lo que se guarda) y
 * el 👍 de los pendientes no confirmados, no suspendidos y que la persona puede ajustar.
 */
export function planGuardarYConfirmar(args: {
  tituloDia: string
  pedidos: (PedidoAccion & { nombre: string })[]
  ajustes: AjustesPedidos
  resultado: { pedidos: { id: string; filas: ViajeRow[] }[] }
  viajesGuardados: Record<string, ViajeRow[]>
  vigente: Reparto | null
  guardado: Reparto | null
  repartoDisponible: boolean
  origen: OrigenReparto | Record<string, OrigenReparto>
  puedeAjustar: (p: PedidoAccion) => boolean
  /** Último ingreso cambiado por pedido (minutos; null = sin corte), con la obra del pedido */
  cortes?: Record<string, number | null>
  /** Pedidos con viajes ajustados a mano (gerenciador) */
  manuales?: string[]
  /** El tilde del cartel: rearmar también los ajustados a mano (`resultado` tiene que venir rearmándolos) */
  rearmarManuales?: boolean
  /** GPS de hoy (D15 del 17/12): viajes sin remito tomados como hechos (no se graban) y tiempos de hoy aplicados */
  hechosGps?: number
  tiemposHoy?: string[]
}): PlanGuardar {
  const { pedidos, ajustes } = args
  const horas = pedidos.flatMap((p) => (ajustes[p.id]?.hora && args.puedeAjustar(p) ? [{ pedido: p, hora: ajustes[p.id].hora! }] : []))
  const metodos = pedidos.flatMap((p) => (ajustes[p.id]?.metodo && args.puedeAjustar(p) && ajustes[p.id].metodo !== p.metodo_descarga ? [{ pedido: p, metodo: ajustes[p.id].metodo! }] : []))
  const reparto = args.repartoDisponible && args.vigente && !mismoReparto(args.vigente, args.guardado) ? { reparto: args.vigente, origen: args.origen } : null
  const manuales = new Set(args.manuales || [])
  // Solo los pedidos cuyos viajes cambian (los que quedan igual no se regraban ni dejan Actividad); los ajustados a mano,
  // solo con el tilde
  const viajes = args.resultado.pedidos.flatMap((r) => {
    const p = pedidos.find((x) => x.id === r.id)
    if (!p || !r.filas.length) return []
    if (manuales.has(p.id) && !args.rearmarManuales) return []
    const existentes = args.viajesGuardados[p.id] || []
    if (mismosViajes(existentes.filter((v) => v.estado === "planificado"), r.filas)) return []
    return [{ pedido: { id: p.id, plant_id: p.plant_id, nombre: p.nombre }, existentes, nuevos: r.filas }]
  })
  // Último ingreso: uno por obra (si dos pedidos son de la misma obra, el primero)
  const cortes: PlanGuardar["cortes"] = []
  for (const [id, min] of Object.entries(args.cortes || {})) {
    const p = pedidos.find((x) => x.id === id)
    const obraId = p?.construction_sites?.id
    if (!p || !obraId || cortes.some((c) => c.obra.id === obraId) || !args.puedeAjustar(p)) continue
    const antes = p.construction_sites?.reception_hours_end ? p.construction_sites.reception_hours_end.slice(0, 5) : null
    const hasta = min == null ? null : `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(Math.round(min % 60)).padStart(2, "0")}`
    if (antes === hasta) continue
    cortes.push({ obra: { id: obraId, nombre: p.construction_sites?.name || p.nombre, plantId: p.plant_id }, antes, hasta })
  }
  const confirmar = pedidos.filter((p) => !p.confirmado_at && !p.suspendido_at && p.status !== "completed" && p.status !== "cancelled" && args.puedeAjustar(p))
  const partes: string[] = []
  if (horas.length || metodos.length) partes.push(`${[horas.length ? `${horas.length} ${horas.length === 1 ? "hora" : "horas"}` : "", metodos.length ? `${metodos.length} ${metodos.length === 1 ? "método" : "métodos"}` : ""].filter(Boolean).join(" y ")} cambiados`)
  if (reparto) partes.push("el reparto de las dos plantas")
  if (cortes.length) partes.push(`el último ingreso de ${cortes.length === 1 ? cortes[0].obra.nombre : `${cortes.length} obras`}`)
  if (viajes.length) partes.push(`los viajes de ${viajes.length} ${viajes.length === 1 ? "pedido" : "pedidos"}`)
  const conf = confirmar.length ? `se ${confirmar.length === 1 ? "confirma 1" : `confirman ${confirmar.length}`} (${lista(confirmar.map((p) => p.nombre))})` : ""
  const texto0 = partes.length
    ? `Se guarda ${lista(partes)}${conf ? ` y ${conf}` : ""}.`
    : conf ? `${conf.charAt(0).toUpperCase()}${conf.slice(1)}.` : "No hay nada para guardar ni confirmar."
  const n = args.hechosGps || 0
  const texto = n > 0 ? `${texto0} Se toman como hechos ${n} ${n === 1 ? "viaje" : "viajes"} que vio el GPS sin remito.` : texto0
  return {
    horas, metodos, reparto, cortes, viajes, confirmar, titulo: `Guardar y confirmar el ${args.tituloDia}.`, texto, tiemposHoy: args.tiemposHoy || [],
    manuales: pedidos.filter((p) => manuales.has(p.id)).map((p) => ({ id: p.id, nombre: p.nombre })),
  }
}

/** ¿Los viajes pendientes guardados son los mismos que los nuevos? (número, m³, horas y camión) */
export function mismosViajes(guardados: ViajeRow[], nuevos: ViajeRow[]) {
  if (guardados.length !== nuevos.length) return false
  const ord = (vs: ViajeRow[]) => [...vs].sort((a, b) => a.n - b.n)
  const t = (iso: string) => new Date(iso).getTime()
  const a = ord(guardados), b = ord(nuevos)
  return a.every((x, i) => {
    const y = b[i]
    return x.n === y.n && Number(x.m3) === Number(y.m3) && (x.mixer_id || null) === (y.mixer_id || null)
      && (["hora_carga", "hora_salida", "hora_llegada", "hora_fin_descarga", "hora_vuelta"] as const).every((k) => t(x[k]) === t(y[k]))
  })
}
