"use client"

/**
 * Columna Pedidos como las "Programações" de Loop (22/10): número de pedido (y hora pedida), cliente en gris y
 * "14 / 35 m³"; a la derecha ⓘ (detalle) y ⋮ (menú); barra violeta a la izquierda.
 */
import { useState } from "react"
import { Info } from "lucide-react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { estadoPedido, faltaDe, hhmm, m3txt, textoMotivo, TIPO_TEXTO, type Puntualidad } from "@/lib/despacho"
import { textoBomba, type EmpresaBombeo } from "@/lib/maestros"
import { cn } from "@/lib/utils"
import { textoBolsitas } from "@/lib/fibra"
import { MSJ_SUPER, sugeridoL, textoDosis, textoLitros } from "@/lib/super"
import { Buscador, coincide } from "./buscador"
import type { PedidoT, TipoResuelto, ViajeT } from "./tipos"
import { NpChip } from "@/components/zomatik/np-chip"
import type { EstadoPedidoNp } from "@/lib/zomatik/np-cliente"
import { ETIQUETA_RESOLVER, chipRemito, paraResolver, type AjusteEstado, type RemitoEstado, type Resolver, type ServicioEstado } from "@/lib/zomatik/z1-cliente"

export type PermisosPedido = {
  despachar: boolean
  ajusta: (p: PedidoT) => boolean
  cancelar: boolean
  /** Gerencial: puede resolver a mano el ajuste de la NP ("Remitir sin ajustar la NP") */
  gerencial?: boolean
}

/**
 * ¿Ya está todo remitido? (15/12/2026: Titan veía «Remitir en Zomatik» en un pedido ya remitido y lo volvía a tocar.)
 * Todos los remitos del pedido salieron (ok o a mano) y suman lo despachado. Sin los m³ del remito (servidor viejo): no.
 */
function yaRemitido(rs: RemitoEstado[] | undefined, desp: number): boolean {
  const l = rs || []
  if (!l.length || l.some((r) => r.estado !== "ok" || r.m3 === null || r.m3 === undefined)) return false
  return l.reduce((s, r) => s + Number(r.m3), 0) >= desp - 0.001
}
/** El bombeo del pedido ya salió: hay remitos del bombeo y todos están ok o a mano (ninguno por hacer ni en duda). */
function bombeoRemitido(ss: ServicioEstado[] | undefined): boolean {
  const l = (ss || []).filter((s) => s.estado !== "anulado" && s.estado !== "no_va")
  return l.length > 0 && l.every((s) => s.estado === "ok" || s.estado === "a_mano")
}
/** « · RM2 2808, RM2 2809» con los números cortos de los remitos que salieron. */
function numerosRemito(rs: { remito_numero: string | null }[] | undefined): string {
  const n = [...new Set((rs || []).map((r) => r.remito_numero).filter(Boolean) as string[])].map((x) => x.replace(/\b0+(?=\d)/g, "").replace(/\s+/g, " "))
  return n.length ? ` · ${n.join(", ")}` : ""
}

export function ColumnaPedidos({
  pedidos, viajesPorPedido, totalPorPedido, tipos, empresas, puntualidad, permisos, numeroPedido, npPorPedido = {}, remitosPorPedido = {}, onRemitir, ajustesPorPedido = {}, onSinAjustar,
  serviciosPorPedido = {}, serviciosActivo = {}, onRemitirBombeo, dosisSuper = {}, onSuper,
  onConfirmar, onGerenciador, onEditarTotal, onVerEntregas, onSuspender, onReabrir, onFinalizar, onCancelar,
}: {
  pedidos: PedidoT[]
  viajesPorPedido: Record<string, ViajeT[]>
  totalPorPedido: Record<string, number>
  tipos: Record<string, TipoResuelto>
  empresas: EmpresaBombeo[]
  puntualidad: Record<string, Puntualidad>
  permisos: PermisosPedido
  /** número del pedido en el día */
  numeroPedido: Record<string, number>
  /** Zomatik Z2: NP de cada pedido (vacío con la llave apagada) */
  npPorPedido?: Record<string, EstadoPedidoNp>
  /** Zomatik Z1: OF + remito de cada pedido */
  remitosPorPedido?: Record<string, RemitoEstado[]>
  onRemitir?: (p: PedidoT) => void
  /** Ajuste de la NP al finalizar (vacío con la llave apagada) */
  ajustesPorPedido?: Record<string, AjusteEstado[]>
  /** Resolver a mano un ajuste trabado o un remito frenado por el control de la NP (gerenciales) */
  onSinAjustar?: (p: PedidoT, x: Resolver) => void
  /** Remito del bombeo (spec 2026-12-08): los remitos de servicio de cada pedido y la llave de cada planta */
  serviciosPorPedido?: Record<string, ServicioEstado[]>
  serviciosActivo?: Record<string, boolean>
  onRemitirBombeo?: (p: PedidoT) => void
  /** Super (spec 2026-12-28-super-programacion): dosis sugerida de cada fórmula (L/m³) y "Marcar/Quitar: va con super" */
  dosisSuper?: Record<string, number | null>
  onSuper?: (p: PedidoT) => void
  onConfirmar: (p: PedidoT) => void
  onGerenciador: (p: PedidoT) => void
  onEditarTotal: (p: PedidoT) => void
  onVerEntregas: (p: PedidoT) => void
  onSuspender: (p: PedidoT) => void
  onReabrir: (p: PedidoT) => void
  onFinalizar: (p: PedidoT) => void
  onCancelar: (p: PedidoT) => void
}) {
  const [verCancelados, setVerCancelados] = useState(false)
  const [abiertos, setAbiertos] = useState<Record<string, boolean>>({})
  const [buscar, setBuscar] = useState("")
  const ordenados = [...pedidos].filter((p) => coincide(buscar, numeroPedido[p.id], p.clients?.name, p.construction_sites?.name, p.formulas?.code)).sort((a, b) => new Date(a.scheduled_arrival_time).getTime() - new Date(b.scheduled_arrival_time).getTime())
  const activos = ordenados.filter((p) => ["activo", "suspendido"].includes(estadoPedido(p)))
  const cerrados = ordenados.filter((p) => estadoPedido(p) === "completo")
  const cancelados = ordenados.filter((p) => estadoPedido(p) === "cancelado")
  const noCanc = ordenados.filter((p) => estadoPedido(p) !== "cancelado")
  const conf = noCanc.filter((p) => p.confirmado_at).length

  const tarjeta = (p: PedidoT) => {
    const est = estadoPedido(p)
    const cerr = est === "completo" || est === "cancelado"
    const desp = Number(p.dispatched_m3 || 0)
    const falta = faltaDe(p)
    const prox = (viajesPorPedido[p.id] || []).filter((v) => v.estado === "planificado").sort((a, b) => new Date(a.hora_carga).getTime() - new Date(b.hora_carga).getTime())[0]
    const tipo = tipos[p.id]?.tipo ?? (p.remito_tipo || null)
    const bomba = p.metodo_descarga === "bomba" ? textoBomba(p, empresas) : null
    const act = est === "activo", susp = est === "suspendido"
    const ajusta = permisos.ajusta(p)
    const finalizado = est === "completo" && (p.cierre_motivo_tipo || desp < Number(p.quantity_m3) - 0.01)
    const pt = puntualidad[p.id]
    const abierto = !!abiertos[p.id]
    return (
      <div key={p.id} className={cn("d3c-card relative rounded-md border border-l-[3px] border-slate-200 border-l-violet-700 bg-slate-50", susp && "border-dashed", cerr && "opacity-70")}>
        <div className="flex items-center gap-1.5 py-1 pl-2 pr-0.5">
          <div className="min-w-0 flex-1 leading-tight">
            <div className="flex items-center gap-1 text-[12.5px] font-medium">
              <span className="tabular-nums">{numeroPedido[p.id] ?? "—"} – {hhmm(p.scheduled_arrival_time)}</span>
              {p.confirmado_at && <span title="Confirmado" className="text-[11px]">👍</span>}
              {pt && est !== "cancelado" && <span className={cn("shrink-0 text-[10px]", pt.clase === "ok" ? "text-emerald-700" : pt.clase === "mal" ? "text-red-700" : "text-slate-400")} title={pt.texto}>●</span>}
            </div>
            <div className="truncate text-[11px] text-slate-500">{p.clients?.name || "Cliente"}</div>
            <div className="text-[11px] tabular-nums">{m3txt(desp)} / {m3txt(p.quantity_m3)} m³</div>
            {(act || susp) && (npPorPedido[p.id]?.control.aviso && !npPorPedido[p.id]?.excepcion
              ? <div className="text-[11px] font-medium text-red-700" title={npPorPedido[p.id]?.nps.map((x) => x.mensaje).filter(Boolean).join("\n") || undefined}>NP pendiente: avisale a Programación</div>
              : <NpChip estado={npPorPedido[p.id]} />)}
          </div>
          <button
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-500 hover:bg-slate-200"
            title={abierto ? "Ocultar el detalle" : "Ver el detalle"}
            aria-expanded={abierto}
            onClick={() => setAbiertos((a) => ({ ...a, [p.id]: !a[p.id] }))}
          >
            <Info className="h-3.5 w-3.5" />
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="h-6 w-6 shrink-0 rounded text-base leading-none text-muted-foreground hover:bg-muted" title="Más opciones">⋮</button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[230px]">
              {ajusta && (act || susp) && (
                <DropdownMenuItem className="min-h-[32px]" onClick={() => onConfirmar(p)}>{p.confirmado_at ? "Quitar 👍 confirmación" : "👍 Confirmar"}</DropdownMenuItem>
              )}
              {ajusta && act && <DropdownMenuItem className="min-h-[32px]" onClick={() => onGerenciador(p)}>🚚 Viajes (gerenciador)</DropdownMenuItem>}
              {ajusta && act && <DropdownMenuItem className="min-h-[32px]" onClick={() => onEditarTotal(p)}>✏️ Editar total</DropdownMenuItem>}
              {/* Super: solo con la columna en la base (el pedido viene con "*") y el mismo permiso que "Editar total" */}
              {ajusta && (act || susp) && onSuper && "con_super" in p && (
                <DropdownMenuItem className="min-h-[32px]" onClick={() => onSuper(p)}>🧪 {p.con_super ? MSJ_SUPER.quitar : MSJ_SUPER.marcar}</DropdownMenuItem>
              )}
              <DropdownMenuItem className="min-h-[32px]" onClick={() => onVerEntregas(p)}>📋 Ver entregas</DropdownMenuItem>
              {permisos.despachar && act && <><DropdownMenuSeparator /><DropdownMenuItem className="min-h-[32px]" onClick={() => onSuspender(p)}>⏸ Suspender (lluvia, obra…)</DropdownMenuItem></>}
              {permisos.despachar && susp && <><DropdownMenuSeparator /><DropdownMenuItem className="min-h-[32px]" onClick={() => onReabrir(p)}>▶ Reabrir</DropdownMenuItem></>}
              {permisos.despachar && (act || susp) && desp > 0 && <DropdownMenuItem className="min-h-[32px]" onClick={() => onFinalizar(p)}>✓ Finalizar con lo enviado</DropdownMenuItem>}
              {permisos.cancelar && (act || susp) && <DropdownMenuItem className="min-h-[32px] text-red-600" onClick={() => onCancelar(p)}>⊘ Cancelar pedido</DropdownMenuItem>}
              {/* Zomatik Z1: OF + remito de lo despachado hoy (también lo hace "Finalizar" y la pasada de la noche) */}
              {permisos.despachar && onRemitir && npPorPedido[p.id]?.activo && desp > 0 && !(remitosPorPedido[p.id] || []).some((r) => r.estado === "generando") && (
                yaRemitido(remitosPorPedido[p.id], desp)
                  ? <DropdownMenuItem disabled className="min-h-[32px] text-xs">✓ Remitido{numerosRemito(remitosPorPedido[p.id])}</DropdownMenuItem>
                  : <DropdownMenuItem className="min-h-[32px]" onClick={() => onRemitir(p)}>📄 Remitir en Zomatik</DropdownMenuItem>
              )}
              {/* Remito del bombeo (aparte del hormigón, sin OF): pedido con bomba o que ya tiene un remito del bombeo */}
              {permisos.despachar && onRemitirBombeo && serviciosActivo[p.plant_id] && desp > 0 && (npPorPedido[p.id]?.nps || []).some((x) => x.estado === "ok" && x.numero) &&
                (p.metodo_descarga === "bomba" || (serviciosPorPedido[p.id] || []).length > 0) && (
                <DropdownMenuItem className="min-h-[32px]" onClick={() => onRemitirBombeo(p)}>
                  {bombeoRemitido(serviciosPorPedido[p.id]) ? `🛻 Bombeo remitido${numerosRemito(serviciosPorPedido[p.id])} · ver` : "🛻 Remitir bombeo"}
                </DropdownMenuItem>
              )}
              {/* Ajuste de la NP trabado: un gerencial lo resolvió a mano en Zomatik */}
              {permisos.gerencial && onSinAjustar && paraResolver(ajustesPorPedido[p.id], remitosPorPedido[p.id]).map((x, i, todos) => (
                <DropdownMenuItem key={`${x.ajusteId || x.remitoId}`} className="min-h-[32px]" onClick={() => onSinAjustar(p, x)}>
                  {x.clase === "control" ? "📄" : "✓"} {ETIQUETA_RESOLVER[x.clase]}{todos.length > 1 && x.numero ? ` · ${x.numero}` : ""}
                </DropdownMenuItem>
              ))}
              {!permisos.cancelar && permisos.despachar && (act || susp) && <DropdownMenuItem disabled className="text-xs">Cancelar: solo gerenciales</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {susp && (
          <div className="flex items-center gap-2 border-t px-2 py-0.5 text-[11px]">
            <span className="min-w-0 flex-1 truncate">⏸ Suspendido · {textoMotivo(p.suspendido_motivo_tipo)}{p.suspendido_motivo ? ` — ${p.suspendido_motivo}` : ""} · {p.suspendido_at ? hhmm(p.suspendido_at) : ""} · {p.suspendido_por || ""}</span>
            {permisos.despachar && <button className="h-6 shrink-0 rounded border px-2 text-[11px]" onClick={() => onReabrir(p)}>Reabrir</button>}
          </div>
        )}
        {(est === "completo" || est === "cancelado") && (
          <div className="px-2 pb-1 text-[11px] text-muted-foreground">
            {est === "completo" && !finalizado && "✓ Completo"}
            {(() => {
              const c = chipRemito(remitosPorPedido[p.id], ajustesPorPedido[p.id])
              return c ? <span title={c.titulo} className={cn("ml-1 rounded px-1", c.clase === "ok" ? "bg-emerald-50 text-emerald-800" : c.clase === "mal" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800")}>{c.texto}</span> : null
            })()}
            {finalizado && `Finalizado con ${m3txt(desp)} de ${m3txt(p.quantity_m3)} m³${p.cierre_motivo_tipo ? ` · ${textoMotivo(p.cierre_motivo_tipo)}` : ""}`}
            {est === "cancelado" && <span className="text-red-700">Cancelado{p.cierre_motivo_tipo ? ` · ${textoMotivo(p.cierre_motivo_tipo)}` : ""}{p.cierre_motivo ? ` — ${p.cierre_motivo}` : ""}</span>}
          </div>
        )}
        {abierto && (
          <div className="space-y-0.5 border-t px-2 py-1 text-[11px] leading-snug text-muted-foreground">
            <div className="text-foreground">{p.construction_sites?.name}{p.construction_sites?.address ? ` · ${p.construction_sites.address}` : ""}</div>
            <div><span className="text-foreground">{p.formulas?.code}</span>{p.finalidad ? ` · ${p.finalidad}` : ""} · llegada {hhmm(p.scheduled_arrival_time)} · {bomba || "Directo"}{Number(p.fiber_kg_per_m3) > 0 ? ` · Fibra ${m3txt(p.fiber_kg_per_m3)} kg/m³ (${textoBolsitas(Number(p.fiber_kg_per_m3))} por m³)` : ""}</div>
            {p.con_super && (() => {
              const d = dosisSuper[p.formula_id] ?? null
              const l = sugeridoL(d, p.quantity_m3)
              return <div className="text-amber-800">Super (en obra): {l != null ? `sugerido ${textoLitros(l)} L (${textoDosis(d as number)} L/m³)` : "la fórmula no tiene dosis sugerida"}</div>
            })()}
            <div>Entregado {m3txt(desp)} de {m3txt(p.quantity_m3)} m³{!cerr && falta > 0 ? ` · falta ${m3txt(falta)}` : ""}</div>
            <div>{tipo ? `Remito ${tipo} · ${TIPO_TEXTO[tipo]}` : "Factura: se pregunta al despachar"} · {p.confirmado_at ? "👍 Confirmado" : "Sin confirmar"}</div>
            {pt && est !== "cancelado" && <div className={cn(pt.clase === "ok" ? "text-emerald-700" : pt.clase === "mal" ? "text-red-700" : "")}>{pt.texto}</div>}
            {prox && act && <div>Próximo: viaje {prox.n}/{totalPorPedido[p.id] || "?"} · carga {hhmm(prox.hora_carga)}</div>}
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      <div className="flex items-center gap-2 border-b px-2.5 py-1.5">
        <h2 className="text-xs font-medium">Pedidos</h2>
        <span className="text-xs text-muted-foreground">{activos.length}</span>
        <span className="flex-1" />
        <span className="text-[11px] text-muted-foreground">👍 {conf} de {noCanc.length} confirmados</span>
      </div>
      <Buscador valor={buscar} onCambio={setBuscar} />
      <div className="flex flex-1 flex-col gap-1 overflow-auto p-1.5">
        {activos.map(tarjeta)}
        {cerrados.length > 0 && (
          <details>
            <summary className="flex min-h-[28px] cursor-pointer list-none items-center px-1 text-[11px] uppercase tracking-wide text-muted-foreground">
              ▸ Completos y finalizados ({cerrados.length})
            </summary>
            <div className="flex flex-col gap-[3px]">{cerrados.map(tarjeta)}</div>
          </details>
        )}
        {cancelados.length > 0 && (
          <>
            <button className="min-h-[28px] self-start px-1 text-xs text-muted-foreground underline-offset-4 hover:underline" onClick={() => setVerCancelados((v) => !v)}>
              ⊘ {verCancelados ? "Ocultar" : "Ver"} cancelados ({cancelados.length})
            </button>
            {verCancelados && cancelados.map(tarjeta)}
          </>
        )}
        {!ordenados.length && <div className="py-6 text-center text-xs text-muted-foreground">{buscar ? `Nada coincide con «${buscar}».` : "No hay pedidos para este día."}</div>}
      </div>
    </>
  )
}
