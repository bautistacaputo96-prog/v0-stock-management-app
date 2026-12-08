/**
 * NP reservada por un pedido viejo que no se despachó (08/12/2026, docs/specs/2026-12-04-np-reservada-vieja.md).
 * Funciones PURAS (sin base ni red): el criterio de «pedido viejo sin despachar» (el mismo de «Pendientes de días
 * anteriores» de Programación), cuánto de una NP tienen reservado esos pedidos y los textos.
 *
 *   - `rangoPendientesAnteriores`  desde/hasta de la consulta de Pendientes: 00:00 de Argentina de hoy − 30 días y 00:00
 *                                  de hoy (los pedidos de hoy nunca cuentan, aunque sean las 23 h).
 *   - `pedidoViejoSinDespachar`    un pedido de ese rango, sin cerrar ni cancelar y sin nada despachado (D1–D3).
 *   - `reservaViejaDe`             lo que los usos ACTIVOS de esos pedidos le reservan a una NP (sin el pedido que se guarda).
 *
 * Sin montos.
 */
import { diaAR, hoyAR } from "@/lib/zomatik/np"

/** Cuántos días para atrás mira «Pendientes de días anteriores» (lo de antes es basura de la carga inicial). */
export const DIAS_PENDIENTES_ANTERIORES = 30
/** Los estados que ya no son pendientes (la misma lista de la consulta de Pendientes). */
export const ESTADOS_NO_PENDIENTES = ["completed", "cancelled", "delivered"] as const
/** El filtro de PostgREST con esos estados: `.not("status", "in", FILTRO_NO_PENDIENTES)`. */
export const FILTRO_NO_PENDIENTES = `(${ESTADOS_NO_PENDIENTES.join(",")})`

const DIA_MS = 86_400_000
const TOL = 0.001
const r3 = (n: number) => Math.round(Number(n) * 1000) / 1000

/** Desde/hasta (ISO) de «Pendientes de días anteriores»: 00:00 de Argentina de hoy − 30 días, y 00:00 de hoy. */
export function rangoPendientesAnteriores(ahora: Date | number = Date.now()): { desde: string; hasta: string } {
  const t = typeof ahora === "number" ? ahora : ahora.getTime()
  const inicioHoy = Date.parse(`${hoyAR(t)}T03:00:00.000Z`) // 00:00 de Argentina (UTC−3, sin horario de verano)
  return { desde: new Date(inicioHoy - DIAS_PENDIENTES_ANTERIORES * DIA_MS).toISOString(), hasta: new Date(inicioHoy).toISOString() }
}

/** Lo que hace falta de un pedido para saber si es viejo y sin despachar. */
export type PedidoViejo = { id: string; status: string; dispatched_m3?: number | string | null; scheduled_departure_time?: string | null; suspendido_at?: string | null; created_at?: string | null }

/**
 * ¿Es un pedido de un día que ya pasó y no se despachó? (D1–D3) Salida dentro de `rangoPendientesAnteriores`, estado que
 * no sea completo, cancelado ni entregado y nada despachado. Los suspendidos cuentan; los de hoy y los sin salida, no.
 */
export function pedidoViejoSinDespachar(p: PedidoViejo | null | undefined, ahora: Date | number = Date.now()): boolean {
  if (!p || !p.scheduled_departure_time) return false
  if ((ESTADOS_NO_PENDIENTES as readonly string[]).includes(p.status)) return false
  if ((Number(p.dispatched_m3) || 0) !== 0) return false
  const t = Date.parse(p.scheduled_departure_time)
  if (Number.isNaN(t)) return false
  const { desde, hasta } = rangoPendientesAnteriores(ahora)
  return t >= Date.parse(desde) && t < Date.parse(hasta)
}

/** Lo que tienen reservado de una NP los pedidos viejos sin despachar (del más viejo al más nuevo). */
export type ReservaVieja = { m3: number; pedidos: { id: string; dia: string; m3: number; suspendido: boolean }[] }

/** Un uso de la NP (lo justo). */
export type UsoReserva = { np_id: string; scheduled_dispatch_id: string | null; m3: number | string; activo: boolean }

/**
 * La reserva vieja de una NP: la suma de los usos ACTIVOS de la NP de pedidos viejos sin despachar, sin `excluirPedido`
 * (el pedido que se guarda nunca se ofrece su propia NP). null si no hay.
 */
export function reservaViejaDe(np: { id: string }, usos: UsoReserva[], pedidos: PedidoViejo[], o: { excluirPedido?: string | null; ahora?: Date | number } = {}): ReservaVieja | null {
  const porId = new Map(pedidos.map((p) => [p.id, p]))
  const suma = new Map<string, number>()
  for (const u of usos) {
    if (u.np_id !== np.id || !u.activo || !u.scheduled_dispatch_id || u.scheduled_dispatch_id === o.excluirPedido) continue
    if (!pedidoViejoSinDespachar(porId.get(u.scheduled_dispatch_id), o.ahora ?? Date.now())) continue
    suma.set(u.scheduled_dispatch_id, (suma.get(u.scheduled_dispatch_id) || 0) + (Number(u.m3) || 0))
  }
  const lista = [...suma.entries()]
    .filter(([, m3]) => m3 > TOL)
    .map(([id, m3]) => ({ p: porId.get(id)!, m3: r3(m3) }))
    .sort((a, b) => String(a.p.scheduled_departure_time).localeCompare(String(b.p.scheduled_departure_time)) || String(a.p.created_at ?? "").localeCompare(String(b.p.created_at ?? "")) || a.p.id.localeCompare(b.p.id))
    .map(({ p, m3 }) => ({ id: p.id, dia: diaAR(p.scheduled_departure_time!), m3, suspendido: !!p.suspendido_at }))
  if (!lista.length) return null
  return { m3: r3(lista.reduce((t, x) => t + x.m3, 0)), pedidos: lista }
}

/** Lo que el pedido nuevo puede tomar de la NP (D5): lo libre de verdad + lo reservado por pedidos viejos. */
export const disponibleCon = (libre: number | null | undefined, r: ReservaVieja | null | undefined) => r3(Math.max(0, Number(libre) || 0) + (r?.m3 ?? 0))

// ---------------------------------------------------------------------------
// Textos (7 de la spec)
// ---------------------------------------------------------------------------

const m3t = (n: number) => String(r3(n)).replace(".", ",")
/** "2026-11-21" → "21/11". */
const diaMes = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "")
const unir = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} y ${xs[xs.length - 1]}`)
const varios = (r: ReservaVieja) => r.pedidos.length > 1

/** «el pedido del 21/11» / «el pedido del 21/11 (suspendido)» / «pedidos del 21/11 y 22/11». */
export function quienReserva(r: ReservaVieja): string {
  const dias = r.pedidos.map((p) => `${diaMes(p.dia)}${p.suspendido ? " (suspendido)" : ""}`)
  return varios(r) ? `pedidos del ${unir(dias)}` : `el pedido del ${dias[0] ?? ""}`
}
const queNoSalio = (r: ReservaVieja) => (varios(r) ? "que no se despacharon" : "que no se despachó")

/**
 * La línea del aviso (con `numero` y los m³ que puede tomar el pedido):
 *   «NP2 … · 40 m³ · reservada por el pedido del 21/11, que no se despachó. ¿Usarla?»
 *   «NP2 … · 40 m³ (12 libres + 28 del pedido del 21/11, que no se despachó). ¿Usarla?»
 * Sin la función en la base (`usable` false): «… Cancelá ese pedido para liberarla.»
 */
export function textoAvisoReservada(o: { numero: string; libre: number; reserva: ReservaVieja; usable: boolean }): string {
  const r = o.reserva
  const total = disponibleCon(o.libre, r)
  const cierre = o.usable ? "¿Usarla?" : `Cancelá ${varios(r) ? "esos pedidos" : "ese pedido"} para liberarla.`
  if (Number(o.libre) > TOL) {
    const de = varios(r) ? `de ${quienReserva(r)}` : `del ${quienReserva(r).replace(/^el /, "")}`
    return `${o.numero} · ${m3t(total)} m³ (${m3t(o.libre)} libres + ${m3t(r.m3)} ${de}, ${queNoSalio(r)}). ${cierre}`
  }
  return `${o.numero} · ${m3t(total)} m³ · reservada por ${quienReserva(r)}, ${queNoSalio(r)}. ${cierre}`
}

/** La columna corta de la caja del saldo: «reservada por el pedido del 21/11 (no salió)». */
export const textoCajaReservada = (r: ReservaVieja) => `reservada por ${quienReserva(r)} (${varios(r) ? "no salieron" : "no salió"})`

/** Una NP en el cartel del freno: «NP …, 40 m³, reservada por el pedido del 21/11 que no salió». */
export function textoFrenoReservada(numero: string, libre: number, r: ReservaVieja): string {
  const total = disponibleCon(libre, r)
  const sal = varios(r) ? "que no salieron" : "que no salió"
  if (Number(libre) > TOL) {
    const de = varios(r) ? `de ${quienReserva(r)}` : `del ${quienReserva(r).replace(/^el /, "")}`
    return `${numero}, ${m3t(total)} m³ (${m3t(libre)} libres + ${m3t(r.m3)} ${de} ${sal})`
  }
  return `${numero}, ${m3t(total)} m³, reservada por ${quienReserva(r)} ${sal}`
}

/** Actividad del pedido nuevo: «Usa 30 m³ de NP …, que estaba reservada por el pedido del 21/11 (no se despachó)». */
export const msjActividadNuevo = (m3: number, numero: string, r: ReservaVieja) =>
  `Usa ${m3t(m3)} m³ de ${numero}, que estaba reservada por ${quienReserva(r)} (${varios(r) ? "no se despacharon" : "no se despachó"})`

/** Actividad del pedido viejo: «NP … pasó al pedido 1a2b3c4d del 05/12: este pedido queda sin esa NP. …». */
export const msjActividadViejo = (numero: string, pedidoNuevo: string, diaNuevo: string) =>
  `${numero} pasó al pedido ${pedidoNuevo.slice(0, 8)} del ${diaMes(diaNuevo)}: este pedido queda sin esa NP. Si lo reprogramás, al guardarlo se arma la NP de nuevo.`

/** El motivo del uso que se suelta (lo escribe la función de la base; acá para las pruebas). */
export const motivoPaso = (pedidoNuevo: string) => `Pasó al pedido ${pedidoNuevo.slice(0, 8)} (este no se despachó)`

/** Sin la función en la base: lo que no se pudo tomar va en NP nueva. */
export const msjNoSePudoPasar = (m3: number, proyecto?: number | null) =>
  `No se pudo pasar la NP del pedido viejo: ${m3t(m3)} m³ van en una NP ${proyecto ? `contra el proyecto ${proyecto}` : "nueva"}.`
