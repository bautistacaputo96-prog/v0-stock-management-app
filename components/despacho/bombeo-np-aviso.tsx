"use client"
/**
 * Bombeo (spec 2026-12-02, 6.7): el pedido lleva bomba de arrastre de Rebucret y su NP de Zomatik no tiene el bombeo (NP
 * con saldo, de antes de prender la llave o una que no se pudo editar). Es de facturación: solo en Programación (bloque
 * de la NP), no en el plantista ni en Despacho. El aviso a Bautista (Actividad y mail) sale una vez por NP, desde el remito.
 * Agregar el bombeo (docs/specs/2026-12-15-np-agregar-bombeo.md, sección 8): si la NP es «agregable», el texto dice qué
 * falta (el precio, el artículo) o que se está agregando. `conBloque`: quien llama ya muestra el bloque de precios del
 * bombeo para agregar (con «Precio en la NP»): el aviso no se repite.
 */
import { CHIP_AGREGANDO_BOMBEO, MSJ_AGREGAR_SIN_PERMISO, MSJ_NP_SIN_BOMBEO, msjFaltaArticuloCopia, npSinBombeo, type PedidoBombeo } from "@/lib/bombeo"
import type { EstadoPedidoNp } from "@/lib/zomatik/np-cliente"

export function BombeoNpAviso({ estado, pedido, conBloque }: { estado: EstadoPedidoNp | null | undefined; pedido: PedidoBombeo | null | undefined; conBloque?: boolean }) {
  if (!npSinBombeo(estado, pedido)) return null
  const np = estado?.nps.find((x) => !!x.bombeo_agregar) ?? null
  const ag = np?.bombeo_agregar ?? null
  if (ag && ag !== "falta_articulo" && conBloque) return null
  const texto = ag === "falta_precio" ? MSJ_AGREGAR_SIN_PERMISO
    : ag === "listo" || ag === "en_curso" ? CHIP_AGREGANDO_BOMBEO
    : ag === "falta_articulo" ? msjFaltaArticuloCopia(np?.bombeo_agregar_articulo)
    : MSJ_NP_SIN_BOMBEO
  return <div className="rounded-md border border-amber-400 bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-900">{texto}</div>
}
