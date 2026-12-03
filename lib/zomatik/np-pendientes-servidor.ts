/**
 * NP pendientes en Zomatik de un cliente que todavía no están en nuestra base (aviso "NP con saldo sin remitir" del
 * formulario del pedido, 30/11/2026). SOLO servidor: lee la copia nocturna `zomatik_np_pendientes` (sin montos; el
 * navegador no tiene acceso a esa tabla).
 *
 * El cruce es por la razón social del cliente vinculado (clients.zomatik_codigo → zomatik_clientes.razon_social),
 * normalizada como en Vínculos (`nombreNormalizado`), excluyendo los números que ya están en `zomatik_np`. No se sabe ni
 * el artículo ni los m³: eso lo controla "Traer NP de Zomatik" al usarla.
 */
import { sbServicio } from "@/lib/auth/servidor"
import { pendientesDelCliente, type NpPendienteZomatik } from "@/lib/zomatik/np-aviso-saldo"

type SB = ReturnType<typeof sbServicio>

export async function npPendientesZomatikDeCliente(clientId: string, sb: SB = sbServicio()): Promise<{ nps: NpPendienteZomatik[]; sinVinculo?: boolean }> {
  const { data: cli, error: eCli } = await sb.from("clients").select("id, zomatik_codigo").eq("id", clientId).maybeSingle()
  if (eCli) throw eCli
  const codigo = (cli as { zomatik_codigo: number | null } | null)?.zomatik_codigo ?? null
  if (!codigo) return { nps: [], sinVinculo: true }
  const { data: zc, error: eZc } = await sb.from("zomatik_clientes").select("codigo, razon_social").eq("codigo", codigo).maybeSingle()
  if (eZc) throw eZc
  const razon = (zc as { razon_social: string | null } | null)?.razon_social ?? null
  if (!razon) return { nps: [] }
  // El nombre se compara normalizado (sin tildes ni puntos): se lee la copia entera, de a 1000 (el tope de PostgREST)
  const pend: NpPendienteZomatik[] = []
  for (let desde = 0; desde < 20_000; desde += 1000) {
    const { data, error } = await sb.from("zomatik_np_pendientes").select("numero, cliente, fecha, fecha_entrega, estado, deposito, origen").order("numero").range(desde, desde + 999)
    if (error) throw error
    const filas = (data as NpPendienteZomatik[]) || []
    pend.push(...filas)
    if (filas.length < 1000) break
  }
  const delCliente = pendientesDelCliente(pend, razon, [])
  if (!delCliente.length) return { nps: [] }
  // Las que ya están en nuestra base (generadas por el sistema o traídas): esas van por la lista de NP con saldo
  const { data: ya, error: eYa } = await sb.from("zomatik_np").select("numero").in("numero", delCliente.map((p) => p.numero))
  if (eYa) throw eYa
  return { nps: pendientesDelCliente(delCliente, razon, ((ya as { numero: string | null }[]) || []).map((x) => x.numero)) }
}
