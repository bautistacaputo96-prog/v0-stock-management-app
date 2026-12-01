/**
 * Zomatik · eliminar la NP del sistema que quedó sin uso — funciones puras (sin red, sin base).
 * Spec: docs/specs/2026-11-30-np-sin-abiertas.md, sección 5. Se prueban con `npm run test:zomatik-eliminar`.
 *
 * Eliminar es IRREVERSIBLE. Todo se lee antes de bloquear; hay UN paso guardado (`eliminar_enviado`) justo antes del GET;
 * el GET sale una vez y ninguna reanudación lo manda: después de un corte solo se LEE.
 *
 * Mientras se elimina, la NP está en `estado 'revisar'`, `paso 'eliminar_enviado'` y `saldo_decision 'devolver'`: ningún
 * robot la toma, no se ofrece en "NP con saldo" y `zomatik_np_reservar` no la da a otro pedido.
 */
import { SUCURSAL_REBUCRET, esNpTraida, esSerieRebucret, marcaNp, type UsoSaldo } from "@/lib/zomatik/np"
import { comprometidoOtros, esSinUso, TOL_AJUSTE, type EstadoAjuste } from "@/lib/zomatik/ajuste"

/** El GET de borrar se está por mandar (o se mandó): solo se lee, nunca se vuelve a mandar. */
export const PASO_ELIMINAR_ENVIADO = "eliminar_enviado"
/** Se mandó y no se pudo confirmar: la mira una persona. */
export const PASO_ELIMINAR_DUDOSA = "eliminar_dudosa"
/** Pedido cancelado: ya se probó eliminar y no quedó tiempo para vaciar: la próxima pasada vacía sin volver a probar. */
export const PASO_VACIAR_DIRECTO = "vaciar_directo"
/** Confirmada: no está más en Zomatik. */
export const PASO_ELIMINADA = "eliminada"
/** Minutos en `eliminar_enviado` después de los cuales la recuperación la vuelve a leer. */
export const MIN_RECUPERAR_ELIMINAR = 3
/** Lecturas que no se entienden (antes o después de mandar) antes de dejarla para una persona. */
export const MAX_LECTURAS_ELIMINAR = 6
/** Lo que tiene que quedar (de los 55 s) para mandar el GET y poder confirmarlo. */
export const MINIMO_ELIMINAR_MS = 25_000

export const MSJ_ELIMINANDO = "Se está eliminando en Zomatik."
export const MSJ_ELIMINANDO_ESPERA = "Se está eliminando en Zomatik: esperá unos minutos."
export const MSJ_ELIMINAR_DUDOSA = "Se mandó a eliminar y no se pudo confirmar: miralo en Zomatik."
export const msjEliminada = (hoy: string) => `Eliminada en Zomatik (robot, ${hoy.slice(8, 10)}/${hoy.slice(5, 7)}).`
/** Lo que dijo Zomatik, sin montos (llega a la pantalla). */
export const sinMontos = (t: string | null | undefined) => String(t ?? "").replace(/\$\s*-?[\d.,]+/g, "").replace(/\s+/g, " ").trim().slice(0, 200)
export const msjNoLaElimino = (alerta: string | null | undefined) => `Zomatik no la eliminó${sinMontos(alerta) ? `: ${sinMontos(alerta).replace(/\.$/, "")}` : ""}. Eliminala a mano.`

/** Lo que va en la URL: ASCII, con la marca (pedido y n). Lo que escribe el gerencial NO va a Zomatik. null si no sale exacto. */
export function motivoEliminar(np: { marca: string; scheduled_dispatch_id: string | null; n: number }, status: string): string | null {
  if (!np.scheduled_dispatch_id || np.marca !== marcaNp(np.scheduled_dispatch_id, np.n)) return null
  const resto = np.marca.replace(/^Sistema Rebucret - /, "")
  const t = `Sistema Rebucret - ${status === "cancelled" ? "NP de pedido cancelado" : "NP sin uso"} - ${resto}`
  return /^Sistema Rebucret - [A-Za-z0-9 .-]{1,90}$/.test(t) ? t : null
}

/** De dónde viene: la NP que quedó sin uso al finalizar (5.7) o la de un pedido cancelado que se iba a vaciar (5.8). */
export type DesdeEliminar = "sin_uso" | "vaciando"

export type DatosEliminar = {
  np: {
    id: string; estado: string; paso: string | null; tipo: string; marca: string; n: number; numero: string | null; zomatik_codigo: number | null
    sucursal: string | null; scheduled_dispatch_id: string | null; saldo_decision?: string | null
  }
  /** El pedido que la generó. */
  pedido: { status: string } | null
  /** Los usos de la NP y todos los de los pedidos que la usan (como `saldoNp`). */
  usos: UsoSaldo[]
  /** Filas de `zomatik_remitos` con esta NP (también las anuladas). */
  remitos: number
  /** Todas las filas de `zomatik_np_ajustes` de la NP, de cualquier pedido y origen. */
  ajustes: { id: string; estado: string; paso: string | null; con_factura: boolean | null }[]
  /** Un pedido activo la tiene elegida (`zomatik_np_pedido`). */
  elegida: boolean
  clienteCodigo: number | null
  articuloCodigo: number | null
  /** Todo lo despachado del pedido (no de prueba) está en un remito y esos remitos (no anulados) salieron. */
  todoRemitido: boolean
}

const AJUSTE_VIVO: EstadoAjuste[] = ["pendiente", "generando", "revisar", "error"]
const activo = (st: string | null | undefined) => !!st && st !== "cancelled" && st !== "completed"

/**
 * ¿Se puede eliminar, con lo que dice la base? (5.2; todas las condiciones). `auto`: además, todo remitido (10).
 * `bloqueada`: la relectura con la NP ya en `eliminar_enviado` (no se miran el estado, el paso ni la decisión).
 * `ajusteId` ("sin_uso", obligatorio): la fila que dice que quedó sin uso tiene que SEGUIR en revisar; si un gerencial la
 * resolvió mientras tanto («Dejarla pendiente»), no se elimina. Se mira siempre, también en la relectura.
 */
export function puedeEliminarse(d: DatosEliminar, o: { desde: DesdeEliminar; auto: boolean; ajusteId?: string | null; bloqueada?: boolean }): { ok: true } | { ok: false; motivo: string } {
  const no = (motivo: string) => ({ ok: false as const, motivo })
  const { np } = d
  // 1
  if (np.sucursal !== SUCURSAL_REBUCRET || !esSerieRebucret(np.numero) || !np.zomatik_codigo || !(Number(np.zomatik_codigo) > 0)) return no("la NP no es de REBUCRET o no se sabe su código")
  if (!o.bloqueada) {
    if (o.desde === "sin_uso" && (np.estado !== "ok" || np.paso !== "autorizada")) return no("la NP no está autorizada en Zomatik")
    if (o.desde === "vaciando" && np.estado !== "vaciando") return no("la NP no se está cancelando")
  }
  // 2
  if (np.tipo !== "nueva") return no("es de un proyecto")
  if (esNpTraida(np.marca) || !np.scheduled_dispatch_id || np.marca !== marcaNp(np.scheduled_dispatch_id, np.n)) return no("no la generó el sistema")
  // 3
  if (!d.pedido || (d.pedido.status !== "completed" && d.pedido.status !== "cancelled")) return no("el pedido no está completo ni cancelado")
  // 4
  if (d.usos.some((u) => u.np_id === np.id && u.activo && activo(u.pedido?.status))) return no("la usa un pedido activo")
  if (comprometidoOtros(np.id, d.usos) > TOL_AJUSTE) return no("tiene m³ despachados")
  // 5
  if (d.remitos > 0) return no("tiene un remito en el sistema")
  // 6
  if (d.ajustes.some((a) => a.con_factura === true)) return no("tiene factura")
  if (d.ajustes.some((a) => AJUSTE_VIVO.includes(a.estado as EstadoAjuste) && !esSinUso(a.paso))) return no("tiene un ajuste o un cambio sin terminar")
  if (o.desde === "sin_uso" && !d.ajustes.some((a) => !!o.ajusteId && a.id === o.ajusteId && a.estado === "revisar" && esSinUso(a.paso))) return no("ya no está sin uso para revisar")
  // 7
  if (d.elegida) return no("un pedido activo la tiene elegida")
  // 8
  if (!o.bloqueada && (o.desde === "sin_uso" ? !!np.saldo_decision : np.saldo_decision !== "devolver")) return no("ya se decidió qué hacer con su saldo")
  // 9
  if (!d.clienteCodigo || !d.articuloCodigo) return no("el cliente o la fórmula no están vinculados con Zomatik")
  // 10
  if (o.auto && !d.todoRemitido) return no("el pedido todavía tiene remitos sin hacer")
  return { ok: true }
}

/** ¿El número tipeado es el de la NP? (lo manda la pantalla solo si coinciden los últimos 4 dígitos). */
export const mismoNumero = (a: unknown, b: unknown) => !!a && String(a).trim().toUpperCase().replace(/\s+/g, " ") === String(b ?? "").trim().toUpperCase().replace(/\s+/g, " ")
