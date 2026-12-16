"use client"

/**
 * Gráfico por camión de la vista Día (docs/specs/2026-12-16-programacion-dia-camiones.md, 6.5).
 *
 * Un carril por camión (patente + planta donde arranca). Cada viaje es una barra de la carga a la vuelta: rayado = carga
 * en planta, oscuro = descarga en obra (color del pedido), borde izquierdo con el color de la planta y su inicial antes
 * del número de viaje. El traslado entre plantas es un tramo propio (gris, borde punteado, «→ Hudson»), también el de
 * las 06:00 si arranca en otra planta que donde amaneció. Al final del carril, dónde duerme. En la vista de una planta,
 * lo que el camión hace en la otra va en gris («en Hudson»). El detalle se abre al pasar el mouse, enfocar o tocar y se
 * cierra al tocar afuera o mover la pantalla. El mismo componente dibuja el gráfico del desplegable de cada pedido.
 */
import { useEffect, useRef, useState } from "react"
import { aHora } from "@/lib/planificador"
import type { TrasladoCamion, ViajeDia } from "@/lib/reparto"
import { cn } from "@/lib/utils"

/** Colores de los pedidos (claro = la barra, oscuro = la descarga, punto = la leyenda); andan en modo oscuro */
export const PALETA_PEDIDOS = [
  { claro: "bg-emerald-100 dark:bg-emerald-950/60", oscuro: "bg-emerald-600 dark:bg-emerald-400", punto: "bg-emerald-500" },
  { claro: "bg-blue-100 dark:bg-blue-950/60", oscuro: "bg-blue-600 dark:bg-blue-400", punto: "bg-blue-500" },
  { claro: "bg-orange-100 dark:bg-orange-950/60", oscuro: "bg-orange-600 dark:bg-orange-400", punto: "bg-orange-500" },
  { claro: "bg-fuchsia-100 dark:bg-fuchsia-950/60", oscuro: "bg-fuchsia-600 dark:bg-fuchsia-400", punto: "bg-fuchsia-500" },
  { claro: "bg-amber-100 dark:bg-amber-950/60", oscuro: "bg-amber-600 dark:bg-amber-400", punto: "bg-amber-500" },
  { claro: "bg-cyan-100 dark:bg-cyan-950/60", oscuro: "bg-cyan-600 dark:bg-cyan-400", punto: "bg-cyan-500" },
  { claro: "bg-rose-100 dark:bg-rose-950/60", oscuro: "bg-rose-600 dark:bg-rose-400", punto: "bg-rose-500" },
  { claro: "bg-lime-100 dark:bg-lime-950/60", oscuro: "bg-lime-600 dark:bg-lime-400", punto: "bg-lime-500" },
]
export type ColorPedido = (typeof PALETA_PEDIDOS)[number]

/** Color de una planta: borde de la barra, pastilla y leyenda */
export type EstiloPlantaGrafico = { borde: string; pastilla: string; punto: string }

export type CarrilGrafico = {
  camionId: string
  patente: string
  /** Planta donde arranca (para la etiqueta) */
  arranca: string | null
  ficticio?: boolean
  /** Dónde duerme (al final del carril) */
  duerme?: string | null
}

const RAYADO = { backgroundImage: "repeating-linear-gradient(45deg, rgba(100,116,139,.55) 0 2px, transparent 2px 5px)" }
const hh = (m: number) => aHora(Math.round(m))

export function RepartoGrafico({
  carriles, viajes, traslados, arranques, vista, nombres, estiloPlanta, colorPedido, obraDe, totalViajes, pedidosVisibles, leyenda = true, compacto = false,
}: {
  carriles: CarrilGrafico[]
  viajes: ViajeDia[]
  traslados: (TrasladoCamion & { aMano?: boolean })[]
  /** Camiones que arrancan en otra planta que donde amanecieron: el traslado de las 06:00 */
  arranques: { camionId: string; de: string; a: string; sale: number; llega: number; aMano?: boolean }[]
  /** Planta de la vista (null = Ambas): lo de la otra va en gris */
  vista: string | null
  nombres: Record<string, string>
  estiloPlanta: (plantId: string) => EstiloPlantaGrafico
  colorPedido: (pedidoId: string) => ColorPedido
  obraDe: (pedidoId: string) => string
  /** Viajes del pedido en total (para «viaje n de N») */
  totalViajes: (pedidoId: string) => number
  /** Pedidos de la leyenda */
  pedidosVisibles?: string[]
  leyenda?: boolean
  compacto?: boolean
}) {
  const [tip, setTip] = useState<{ clave: string; x: number; y: number; arriba: boolean } | null>(null)
  const cajaRef = useRef<HTMLDivElement>(null)
  // El detalle se cierra al tocar afuera o al mover la pantalla (en el celular no hay «sacar el mouse»)
  useEffect(() => {
    if (!tip) return
    const cerrar = (e: Event) => { if (!(e.target instanceof Element) || !e.target.closest("[data-viaje]")) setTip(null) }
    const mover = () => setTip(null)
    document.addEventListener("click", cerrar)
    window.addEventListener("scroll", mover, { passive: true, capture: true })
    return () => { document.removeEventListener("click", cerrar); window.removeEventListener("scroll", mover, { capture: true } as EventListenerOptions) }
  }, [tip])

  const todos = [
    ...viajes.map((v) => [v.inicioCarga, v.vuelta]),
    ...traslados.map((t) => [t.sale, t.llega]),
    ...arranques.map((t) => [t.sale, t.llega]),
  ]
  const t0 = Math.min(6 * 60, ...todos.map(([a]) => Math.floor(a / 60) * 60))
  const t1 = Math.max(compacto ? t0 + 180 : 18 * 60, ...todos.map(([, b]) => Math.ceil((b + 10) / 60) * 60))
  const paso = t1 - t0 > (compacto ? 6 : 10) * 60 ? 120 : 60
  const pos = (m: number) => `${((m - t0) / (t1 - t0)) * 100}%`
  const ancho = (a: number, b: number) => `${Math.max(0.5, ((b - a) / (t1 - t0)) * 100)}%`
  const inicial = (pl: string) => (nombres[pl] || "?").charAt(0).toUpperCase()

  const mostrar = (clave: string, el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    const abajo = r.bottom + 8
    setTip({ clave, x: r.left + r.width / 2, y: abajo + 220 > window.innerHeight ? r.top - 8 : abajo, arriba: abajo + 220 > window.innerHeight })
  }
  const props = (clave: string) => ({
    "data-viaje": clave, tabIndex: 0, role: "button" as const,
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => mostrar(clave, e.currentTarget),
    onMouseLeave: () => setTip(null),
    onFocus: (e: React.FocusEvent<HTMLElement>) => mostrar(clave, e.currentTarget),
    onBlur: () => setTip(null),
    onClick: (e: React.MouseEvent<HTMLElement>) => mostrar(clave, e.currentTarget),
  })

  const detalle = (() => {
    if (!tip) return null
    const [tipo, id] = tip.clave.split(":")
    if (tipo === "v") {
      const v = viajes.find((x) => claveViaje(x) === id)
      if (!v) return null
      const c = carriles.find((x) => x.camionId === v.camionId)
      const carga = (v.finCarga ?? v.salida) - v.inicioCarga
      const filas: [string, string, string?][] = [
        ["Carga en planta", `${hh(v.inicioCarga)} a ${hh(v.inicioCarga + carga)}`, v.esperaPlanta && v.esperaPlanta >= 1 ? `esperó ${Math.round(v.esperaPlanta)} min la planta` : undefined],
        ["Sale de planta", hh(v.salida), `${Math.round(v.salida - v.inicioCarga)} min desde que empieza a cargar`],
        ["Llega a obra", hh(v.llegada), v.margen ? `a más tardar: incluye ${v.margen} min de margen` : undefined],
        ["Descarga", `${hh(v.inicioDescarga ?? v.llegada)} a ${hh(v.finDescarga)}`],
        [v.otraPlanta ? `Va a ${nombres[v.otraPlanta] || "la otra planta"}` : "Vuelve a planta", hh(v.vuelta), v.otraPlanta ? "pasa por la otra planta" : undefined],
      ]
      return (
        <>
          <p><strong>{obraDe(v.pedidoId)}</strong> · viaje {v.n} de {totalViajes(v.pedidoId)} · {v.m3.toLocaleString("es-AR")} m³</p>
          <p className="text-muted-foreground">{c?.patente || "—"} · carga en {nombres[v.plantId] || "—"}{v.hecho ? " · ya salió" : ""}</p>
          <table className="mt-1.5 tabular-nums">
            <tbody>
              {filas.map(([a, b, n]) => (
                <tr key={a}><td className="pr-3 py-0.5 text-muted-foreground align-top">{a}</td><td className="py-0.5">{b}{n && <span className="block text-[11px] text-muted-foreground">{n}</span>}</td></tr>
              ))}
            </tbody>
          </table>
          {v.esperaObra >= 1 && (
            <p className="mt-1.5 font-medium text-amber-700 dark:text-amber-400">
              {!viajes.some((x) => x.pedidoId === v.pedidoId && x.hecho) && viajes.filter((x) => x.pedidoId === v.pedidoId).sort((a, b) => a.inicioCarga - b.inicioCarga)[0] === v
                ? `Llega ${Math.round(v.esperaObra)} min después de la hora pedida`
                : `La obra esperó ${Math.round(v.esperaObra)} min a este camión`}
            </p>
          )}
        </>
      )
    }
    const t = tipo === "t" ? traslados[Number(id)] : arranques[Number(id)]
    if (!t) return null
    const c = carriles.find((x) => x.camionId === t.camionId)
    return (
      <>
        <p><strong>{c?.patente || "—"}</strong> · traslado</p>
        <p>sale de {nombres[t.de] || "—"} {hh(t.sale)} · llega a {nombres[t.a] || "—"} {hh(t.llega)}</p>
        <p className="text-muted-foreground">{"directo" in t && t.directo ? "va directo desde la obra · " : ""}{tipo === "a" ? "arranca en otra planta que donde durmió · " : ""}{"aMano" in t && t.aMano ? "a mano" : "sugerido"}</p>
      </>
    )
  })()

  const pedidosLeyenda = pedidosVisibles ?? [...new Set(viajes.map((v) => v.pedidoId))]
  const plantasLeyenda = [...new Set(viajes.map((v) => v.plantId))]

  return (
    <div className="space-y-1" ref={cajaRef}>
      <div className="overflow-x-auto" onScroll={() => setTip(null)}>
        <div className={cn("space-y-1", compacto ? "min-w-[520px]" : "min-w-[640px]")}>
          <div className="grid grid-cols-[92px_minmax(0,1fr)_60px] gap-2 text-[11px] text-muted-foreground">
            <span />
            <div className="relative h-4">
              {Array.from({ length: Math.floor((t1 - t0) / paso) + 1 }, (_, i) => t0 + i * paso).map((t) => (
                <span key={t} className="absolute -translate-x-1/2 tabular-nums" style={{ left: pos(t) }}>{aHora(t)}</span>
              ))}
            </div>
            <span />
          </div>
          {carriles.map((c) => {
            const mios = viajes.filter((v) => v.camionId === c.camionId)
            const tras = traslados.map((t, i) => ({ t, i })).filter(({ t }) => t.camionId === c.camionId)
            const arr = arranques.map((t, i) => ({ t, i })).filter(({ t }) => t.camionId === c.camionId)
            return (
              <div key={c.camionId} className="grid grid-cols-[92px_minmax(0,1fr)_60px] gap-2 items-center">
                <span className="text-xs leading-tight min-w-0">
                  <span className={cn("font-medium block truncate", c.ficticio && "italic text-muted-foreground")}>{c.patente}</span>
                  {c.arranca && <span className="block text-[10px] text-muted-foreground truncate">arranca {nombres[c.arranca] || "—"}</span>}
                </span>
                <div className="relative h-7 rounded bg-muted/60">
                  {arr.map(({ t, i }) => (
                    <div key={`a${i}`} {...props(`a:${i}`)} className="absolute top-0.5 h-6 rounded border border-dashed border-muted-foreground/60 bg-muted text-[10px] leading-6 text-muted-foreground px-1 truncate cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      style={{ left: pos(t.sale), width: ancho(t.sale, t.llega) }}>→ {nombres[t.a] || "otra"}</div>
                  ))}
                  {tras.map(({ t, i }) => (
                    <div key={`t${i}`} {...props(`t:${i}`)} className="absolute top-0.5 h-6 rounded border border-dashed border-muted-foreground/60 bg-muted text-[10px] leading-6 text-muted-foreground px-1 truncate cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      style={{ left: pos(t.sale), width: ancho(t.sale, t.llega) }}>→ {nombres[t.a] || "otra"}</div>
                  ))}
                  {mios.map((v) => {
                    const fin = v.otraPlanta ? v.finDescarga : v.vuelta
                    const largo = Math.max(1, fin - v.inicioCarga)
                    const otra = !!vista && v.plantId !== vista
                    const col = colorPedido(v.pedidoId)
                    const carga = (v.finCarga ?? v.salida) - v.inicioCarga
                    const ini = v.inicioDescarga ?? v.llegada
                    return (
                      <div key={claveViaje(v)} {...props(`v:${claveViaje(v)}`)}
                        className={cn("absolute top-0.5 h-6 rounded-sm border-l-4 overflow-hidden text-[10px] leading-6 font-semibold cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          otra ? "bg-muted border-muted-foreground/40 text-muted-foreground" : cn(col.claro, estiloPlanta(v.plantId).borde, "text-foreground"),
                          v.hecho && "opacity-60")}
                        style={{ left: pos(v.inicioCarga), width: ancho(v.inicioCarga, fin) }}>
                        {!otra && <span className="absolute inset-y-0 left-0" style={{ ...RAYADO, width: `${(carga / largo) * 100}%` }} />}
                        {!otra && <span className={cn("absolute inset-y-0", col.oscuro)} style={{ left: `${((ini - v.inicioCarga) / largo) * 100}%`, width: `${((v.finDescarga - ini) / largo) * 100}%` }} />}
                        <span className="relative px-1 whitespace-nowrap">{otra ? `en ${nombres[v.plantId] || "otra"}` : `${inicial(v.plantId)}${v.n}${v.hecho ? " ✓" : ""}`}</span>
                      </div>
                    )
                  })}
                  {!mios.length && !tras.length && <span className="absolute inset-y-0 left-1 flex items-center text-[11px] text-muted-foreground">sin viajes</span>}
                </div>
                <span className="text-[10px] text-muted-foreground leading-tight">{c.duerme ? `duerme en ${nombres[c.duerme] || "—"}` : ""}</span>
              </div>
            )
          })}
        </div>
      </div>
      {leyenda && (
        <div className="flex gap-x-3 gap-y-1 text-[11px] text-muted-foreground flex-wrap pt-1">
          {plantasLeyenda.map((p) => <span key={p} className="flex items-center gap-1"><span className={cn("h-2.5 w-2.5 rounded-sm", estiloPlanta(p).punto)} />{nombres[p] || "—"} ({inicial(p)})</span>)}
          {pedidosLeyenda.map((id) => <span key={id} className="flex items-center gap-1"><span className={cn("h-2.5 w-2.5 rounded-sm", colorPedido(id).punto)} />{obraDe(id)}</span>)}
          <span className="flex items-center gap-1"><span className="h-2.5 w-3 rounded-sm border border-dashed border-muted-foreground bg-muted" />traslado</span>
          <span className="flex items-center gap-1"><span className="h-2.5 w-3 rounded-sm" style={RAYADO} />carga</span>
        </div>
      )}
      {tip && detalle && (
        <div role="tooltip" className="fixed z-50 max-w-[300px] rounded-lg border bg-popover text-popover-foreground shadow-lg px-3 py-2 text-xs pointer-events-none"
          style={{ left: Math.max(8, Math.min(tip.x - 150, (typeof window !== "undefined" ? window.innerWidth : 1000) - 308)), top: tip.y, transform: tip.arriba ? "translateY(-100%)" : undefined }}>
          {detalle}
        </div>
      )}
    </div>
  )
}

const claveViaje = (v: ViajeDia) => `${v.pedidoId}-${v.n}-${v.camionId}`
