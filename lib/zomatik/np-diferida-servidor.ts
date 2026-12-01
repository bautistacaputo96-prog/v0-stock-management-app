/**
 * Zomatik · la NP adicional que sale recién cuando hace falta: lo que sigue después (SOLO rutas de app/api).
 * Spec: docs/specs/2026-11-30-np-sin-abiertas.md, 4.4 y 4.5. Solo la base: nunca habla con Zomatik.
 *
 *   prepararParaRemitir  "Remitir en Zomatik": primero que exista la NP adicional de lo despachado. Un pedido completo que
 *                        la espera no arma remitos ni ajustes; uno activo arma lo que entra. Con la llave de remitir
 *                        apagada un pedido completo no espera ni crea la adicional: se remite a mano.
 *   continuarRemitos     las NP que el robot acaba de generar: si son de un pedido completo con una NP ajena, arma los
 *                        remitos y los ajustes que esperaban. Un corte en el medio lo cubre `pasadaZ1` (noche).
 *   procesarYSeguir      el robot de la NP y, si salió la adicional que esperaba un pedido completo, sus remitos y Z1: lo
 *                        usan todos los botones que pueden dejar "ok" una NP.
 */
import { sbServicio } from "@/lib/auth/servidor"
import { asegurarNpDespachada, esNpAjena, fueraDeVentana, procesarNp, type Dependencias, type ResultadoProceso } from "@/lib/zomatik/np-servidor"
import { prepararRemitos, procesarZ1, type DependenciasZ1, type ResultadoPreparar } from "@/lib/zomatik/z1-servidor"
import { prepararAjustesSeguro, type ResultadoAjustes } from "@/lib/zomatik/ajuste-servidor"

type SB = ReturnType<typeof sbServicio>

export type ResultadoRemitir = { prep: ResultadoPreparar; ajuste: ResultadoAjustes | null; /** Pedido completo que espera la NP adicional: no se armó nada. */ espera: string | null }

/**
 * Lo que hace "Remitir en Zomatik" en la base. `espera`: el pedido está completo y le falta la NP adicional (no se armó
 * nada); un pedido completo que se remite a mano (llave apagada o fuera de los 7 días) nunca espera. Si algo tira,
 * no se sigue (lo avisa la ruta).
 */
export async function prepararParaRemitir(pedidoId: string, fecha: string | null, usuario: string, sb: SB = sbServicio()): Promise<ResultadoRemitir> {
  const np = await asegurarNpDespachada(pedidoId, usuario, sb)
  if (np.espera && np.completo) return { prep: { activo: true, creados: 0, problemas: [] }, ajuste: null, espera: np.espera }
  const prep = await prepararRemitos(pedidoId, fecha, usuario, sb, { espera: np.espera })
  // El ajuste de la NP (solo con su llave y el pedido completo; si falla o no aplica, el remito sale como hoy)
  return { prep, ajuste: prep.activo ? await prepararAjustesSeguro(pedidoId, usuario, sb) : null, espera: null }
}

/** Los pedidos completos, con una NP ajena, de las NP que quedaron "ok" en esta pasada: se arman sus remitos y ajustes. */
export async function continuarRemitos(hechas: ResultadoProceso["hechas"], usuario: string, sb: SB = sbServicio()): Promise<string[]> {
  const ids = [...new Set(hechas.filter((x) => x.estado === "ok").map((x) => x.id))]
  if (!ids.length) return []
  const out: string[] = []
  try {
    const { data: nuevas, error } = await sb.from("zomatik_np").select("id, scheduled_dispatch_id, estado").in("id", ids).eq("estado", "ok")
    if (error) throw error
    const pedIds = [...new Set(((nuevas as { scheduled_dispatch_id: string | null }[]) || []).map((x) => x.scheduled_dispatch_id).filter((x): x is string => !!x))]
    if (!pedIds.length) return []
    const { data: peds, error: e2 } = await sb.from("scheduled_dispatches").select("id, plant_id, status").in("id", pedIds).eq("status", "completed")
    if (e2) throw e2
    for (const ped of (peds as { id: string; plant_id: string; status: string }[]) || []) {
      const { id } = ped
      try {
        // Un pedido que se remite a mano (p. ej. despachado hace más de 7 días) no se retoma solo: podría repetir un remito
        if (await fueraDeVentana(sb, ped)) continue
        const { data: us, error: e3 } = await sb.from("zomatik_np_uso").select("np_id, scheduled_dispatch_id, activo").eq("scheduled_dispatch_id", id).eq("activo", true)
        if (e3) throw e3
        const { data: nps, error: e4 } = await sb.from("zomatik_np").select("id, scheduled_dispatch_id").in("id", ((us as { np_id: string }[]) || []).map((u) => u.np_id))
        if (e4) throw e4
        if (!((nps as { scheduled_dispatch_id: string | null }[]) || []).some((x) => esNpAjena(x, id))) continue
        const r = await prepararParaRemitir(id, null, usuario, sb)
        if (!r.espera && r.prep.activo) out.push(id)
      } catch (e) {
        console.error("[zomatik-np] continuar remitos", id, (e as Error)?.message)
      }
    }
  } catch (e) {
    console.error("[zomatik-np] continuar remitos", (e as Error)?.message)
  }
  return out
}

/**
 * `procesarNp` y lo que sigue: los remitos de los pedidos completos cuya adicional quedó "ok" (la generó el robot o, con
 * `ademas`, la dejó buena un gerencial) y Z1 de cada uno, con el tiempo que quede. Si falla `procesarNp`, lo tira.
 */
export async function procesarYSeguir(o: { usuario: string; inicio: number; pedidoId?: string | null; ademas?: string[]; sb?: SB; dep?: Dependencias; depZ1?: DependenciasZ1 }): Promise<{ proceso: ResultadoProceso; pedidos: string[] }> {
  const proceso = await procesarNp({ usuario: o.usuario, pedidoId: o.pedidoId, inicio: o.inicio, sb: o.sb, dep: o.dep })
  const pedidos = await continuarRemitos([...proceso.hechas, ...(o.ademas || []).map((id) => ({ id, estado: "ok", mensaje: null }))], o.usuario, o.sb)
  for (const pedidoId of pedidos) await procesarZ1({ usuario: o.usuario, pedidoId, inicio: o.inicio, sb: o.sb, dep: o.depZ1 })
  return { proceso, pedidos }
}
