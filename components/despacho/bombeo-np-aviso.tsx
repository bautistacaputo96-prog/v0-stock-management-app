"use client"
/**
 * Bombeo (spec 2026-12-02, 6.7): el pedido lleva bomba de arrastre de Rebucret y su NP de Zomatik no tiene el bombeo (NP
 * con saldo, de antes de prender la llave o una que no se pudo editar). Es de facturación: solo en Programación (bloque
 * de la NP), no en el plantista ni en Despacho. El aviso a Bautista (Actividad y mail) sale una vez por NP, desde el remito.
 */
import { MSJ_NP_SIN_BOMBEO, npSinBombeo, type PedidoBombeo } from "@/lib/bombeo"
import type { EstadoPedidoNp } from "@/lib/zomatik/np-cliente"

export function BombeoNpAviso({ estado, pedido }: { estado: EstadoPedidoNp | null | undefined; pedido: PedidoBombeo | null | undefined }) {
  if (!npSinBombeo(estado, pedido)) return null
  return <div className="rounded-md border border-amber-400 bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-900">{MSJ_NP_SIN_BOMBEO}</div>
}
