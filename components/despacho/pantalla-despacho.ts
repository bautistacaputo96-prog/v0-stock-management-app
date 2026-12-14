/**
 * ¿Qué pantalla de /plantista ve esta persona? (fase-3.md 6) La usan el selector de /plantista y «Cargar viajes» de
 * Programación (que solo lleva al día y la planta del pedido en la pantalla nueva).
 * - Sin el interruptor de funciones nuevas: la de siempre.
 * - Con el interruptor: la nueva, salvo que haya elegido «Pantalla de siempre» en este equipo.
 */
export const CLAVE_PANTALLA_DESPACHO = "rebucret_pantalla_despacho"

/** La elección guardada en el equipo ("nueva" si no hay ninguna). Solo en el navegador. */
export function pantallaDespachoGuardada(): "nueva" | "vieja" {
  try { return window.localStorage.getItem(CLAVE_PANTALLA_DESPACHO) === "vieja" ? "vieja" : "nueva" } catch { return "nueva" }
}

/** ¿Ve el tablero nuevo? `ve` = interruptor de funciones nuevas. Solo en el navegador. */
export function veTableroNuevo(ve: boolean): boolean {
  return ve && pantallaDespachoGuardada() === "nueva"
}
