"use client"
/**
 * Primera pregunta del alta del pedido (pedido de Bautista del 28/10), solo con la llave de la planta prendida:
 * "¿Qué NP?" — NP nueva, NP de un proyecto o Traer NP de Zomatik. Según lo elegido, el resto del formulario se acomoda:
 *   - de un proyecto: elegís el proyecto y completa el cliente y la obra (si el proyecto está vinculado a una obra);
 *   - traer de Zomatik (17/11): elegís una NP con saldo o escribís el número de una NP de Zomatik y "Buscar NP … en
 *     Zomatik" (el cliente y la fórmula salen de la NP); completa el cliente, la obra, la fórmula y los m³ (el saldo).
 *     Traer NP primero (02/12, docs/specs/2026-12-02-traer-np-primero.md): se busca SIN planta (sale del depósito de la
 *     NP), la lista de NP con saldo muestra todas las plantas y la traída completa también la planta y la fecha de entrega.
 */
import { useEffect, useState } from "react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { coincideBusqueda } from "@/lib/buscar-texto"
import { cargarNpSaldos, traerNpDeZomatik, type EleccionNp, type NpSaldo } from "@/lib/zomatik/np-cliente"
import { MSJ_TRAER, fechaDelPedidoPorNp, fechaEntregaPasada, numeroCompleto, numeroNpTipeado, type CandidataFormula } from "@/lib/zomatik/np"
import { NpElegirFormula } from "@/components/zomatik/np-elegir-formula"

export type ProyectoAlta = {
  codigo: number; numero: string; obra: string | null; client_id: string; cliente: string; construction_site_id: string | null; saldo_m3: number | null; estimado: boolean
  /** R si el proyecto es PRO, X si es PRO2 (null = no se sabe): el pedido toma ese R/X (aviso de remito, 03/12/2026). */
  remito?: "R" | "X" | null
}

const m3t = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 1 })
const dia = (s: string | null) => (s ? new Date(s.length === 10 ? `${s}T12:00:00Z` : s).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", timeZone: "America/Argentina/Buenos_Aires" }) : "")

const OPCIONES_PREGUNTA = [
  ["nueva", "NP nueva", "Se crea una nota de pedido nueva en Zomatik por estos m³."],
  ["proyecto", "NP de un proyecto", "Para obras con proyecto (acopio) en Zomatik: la NP descuenta de lo que le queda al proyecto."],
  ["saldo", "Traer NP de Zomatik", "Una NP que ya está en Zomatik: cargada a mano o que quedó con m³ (por ejemplo, un pedido cancelado por lluvia)."],
] as const

export function NpPregunta({ valor, nombrePlanta, onNueva, onProyecto, onSaldo }: {
  valor: EleccionNp
  /** Nombre de la planta (para la lista de NP con saldo, que muestra todas, y para la línea de la traída). */
  nombrePlanta: (id: string | null) => string
  onNueva: () => void
  onProyecto: (p: ProyectoAlta) => void
  /** `remito`: el de la NP traída (NP → R, NP2 → X), para ponerlo si el formulario no tiene R/X. `deBuscar`: la NP
   *  llegó recién con «Buscar NP … en Zomatik» (solo esa toma la fecha de entrega de la NP; elegida de la lista, no). */
  onSaldo: (x: NpSaldo, remito?: "R" | "X", deBuscar?: boolean) => void
}) {
  // Sin contestar al abrir (salvo que venga de "Reprogramar", que ya trae la NP con saldo)
  const [tipo, setTipo] = useState<EleccionNp["tipo"] | null>(valor.tipo === "nueva" ? null : valor.tipo)
  const [proyectos, setProyectos] = useState<ProyectoAlta[] | null>(null)
  const [saldos, setSaldos] = useState<NpSaldo[] | null>(null)
  const [buscar, setBuscar] = useState("")
  // Traer NP de Zomatik: buscando, lo que pasó (sin montos) y, si hace falta, qué fórmula
  const [trayendo, setTrayendo] = useState(false)
  const [traida, setTraida] = useState<{ color: "gris" | "ambar" | "verde"; texto: string; avisos?: string[]; formulas?: CandidataFormula[]; motivo?: string; datos?: string[] } | null>(null)

  useEffect(() => {
    if (tipo !== "proyecto" || proyectos) return
    fetch("/api/zomatik/np/proyectos?todos=1", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => setProyectos(j?.proyectos || []))
      .catch(() => setProyectos([]))
  }, [tipo, proyectos])
  useEffect(() => {
    if (tipo !== "saldo" || saldos) return
    cargarNpSaldos().then(setSaldos)
  }, [tipo, saldos])

  const elegir = (t: EleccionNp["tipo"]) => {
    setTipo(t)
    setBuscar("")
    setTraida(null)
    if (t === "nueva") onNueva()
  }
  const tipeado = tipo === "saldo" ? numeroNpTipeado(buscar) : null
  /** "Buscar NP … en Zomatik": acá no hay cliente ni fórmula (salen de la NP) y la planta tampoco se manda (sale del
   *  depósito de la NP); con varias fórmulas, se elige y se busca de nuevo con esa (el servidor toma su planta). */
  async function traer(formulaId?: string) {
    if (!tipeado || trayendo) return
    setTrayendo(true)
    setTraida({ color: "gris", texto: MSJ_TRAER.buscando })
    const r = await traerNpDeZomatik({ numero: buscar.trim(), formulaId: formulaId || null })
    setTrayendo(false)
    if (!r.ok) {
      setTraida({ color: r.motivo === "elegir_formula" ? "gris" : "ambar", texto: r.error, formulas: r.elegirFormula?.length ? r.elegirFormula : undefined, motivo: r.motivo })
      return
    }
    // La planta siempre; la fecha de entrega de la NP traída, si se tomó o si ya pasó (misma regla que onSaldo)
    const hoyAR = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" })
    const entrega = fechaDelPedidoPorNp(r.np, true, hoyAR)
    const pasada = r.np.traida ? fechaEntregaPasada(r.np.fecha_zomatik, hoyAR) : null
    const datos = [
      `Planta: ${nombrePlanta(r.np.plant_id)}`,
      ...(entrega ? [`Entrega: ${dia(entrega)}`] : pasada ? [`Entrega de la NP: ${dia(pasada)} (ya pasó), quedó la del pedido.`] : []),
    ]
    setTraida({ color: "verde", texto: (r.yaEstaba ? MSJ_TRAER.ya_estaba : MSJ_TRAER.ok)(r.np.numero || buscar.trim(), r.np.libre), avisos: r.avisos, datos })
    onSaldo(r.np, r.remito, true)
    setSaldos(null) // se vuelve a pedir la lista (la traída aparece ahí)
  }
  // Todas las plantas (cada fila dice la suya): elegir una pone su planta
  const listaSaldos = (saldos || []).filter((x) => coincideBusqueda(buscar, x.cliente, x.obra, x.numero, x.formula))
  const listaProyectos = (proyectos || []).filter((p) => coincideBusqueda(buscar, p.cliente, p.numero, p.obra))

  return (
    <div className="space-y-1.5">
      <div className="flex items-start gap-1.5">
        <div className="grid min-w-0 flex-1 grid-cols-1 gap-1.5 md:grid-cols-3">
          {OPCIONES_PREGUNTA.map(([k, l, ayuda]) => (
            <button key={k} type="button" title={ayuda} onClick={() => elegir(k)} className={cn("h-8 rounded-md border-2 px-2 text-left text-xs font-medium", (tipo ?? valor.tipo) === k && tipo !== null ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50")}>
              {l}
            </button>
          ))}
        </div>
        <span className="mt-1 shrink-0 cursor-help rounded-full border px-1.5 text-[11px] text-muted-foreground" title="Elegí de dónde sale la nota de pedido. Si no sabés, NP nueva.">?</span>
      </div>
      {(tipo === "proyecto" || tipo === "saldo") && (
        <Input
          className="h-8 text-xs"
          placeholder={tipo === "proyecto" ? "Buscar cliente, proyecto u obra" : "N.º de NP, cliente u obra"}
          value={buscar}
          onChange={(e) => {
            setBuscar(e.target.value)
            if (!trayendo) setTraida(null)
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && tipeado) {
              e.preventDefault()
              traer()
            }
          }}
        />
      )}
      {tipo === "saldo" && tipeado && (
        <button type="button" disabled={trayendo} onClick={() => traer()} className="rounded border px-2 py-0.5 text-xs hover:bg-muted/50 disabled:opacity-50">
          {trayendo ? "Buscando…" : `Buscar ${tipeado.comprobante ? numeroCompleto(tipeado.comprobante, tipeado.numero) : `NP ${tipeado.numero}`} en Zomatik`}
        </button>
      )}
      {tipo === "saldo" && traida && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          {traida.formulas ? (
            // Qué hormigón de la NP y, si tiene varias fórmulas, con cuál (se busca de nuevo con esa)
            <NpElegirFormula candidatas={traida.formulas} texto={traida.texto} motivo={traida.motivo} claseTexto={traida.color === "ambar" ? "text-amber-700" : "text-muted-foreground"} deshabilitado={trayendo} onFormula={(f) => traer(f.id)} />
          ) : (
            <span className={traida.color === "verde" ? "text-green-700" : traida.color === "ambar" ? "text-amber-700" : "text-muted-foreground"}>{traida.texto}</span>
          )}
          {traida.datos?.map((d) => <span key={d} className="text-muted-foreground">{d}</span>)}
          {traida.avisos?.length ? <span className="text-muted-foreground">{traida.avisos.join(" · ")}</span> : null}
        </div>
      )}
      {tipo === "proyecto" && (
        <div className="max-h-48 space-y-1 overflow-auto">
          {proyectos === null && <p className="text-xs text-muted-foreground">Buscando proyectos…</p>}
          {proyectos && !listaProyectos.length && <p className="text-xs text-muted-foreground">No hay proyectos abiertos (con el cliente vinculado){buscar ? ` que coincidan con «${buscar}»` : ""}.</p>}
          {listaProyectos.map((p) => (
            <button key={p.codigo} type="button" onClick={() => onProyecto(p)} className={cn("flex w-full items-center gap-2 rounded-md border px-2 py-1 text-left text-xs", valor.tipo === "proyecto" && valor.proyecto_codigo === p.codigo ? "border-primary bg-primary/5" : "hover:bg-muted/50")}>
              <span className="font-medium">{p.cliente}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{p.numero}{p.obra ? ` · ${p.obra}` : ""}</span>
              <span className="shrink-0 tabular-nums">{p.saldo_m3 === null ? "" : `${p.estimado ? "≈ " : ""}${m3t(p.saldo_m3)} m³`}</span>
            </button>
          ))}
        </div>
      )}
      {tipo === "saldo" && (
        <div className="max-h-48 space-y-1 overflow-auto">
          {saldos === null && <p className="text-xs text-muted-foreground">Buscando NP con saldo…</p>}
          {/* Con un resultado o una pregunta de la búsqueda en pantalla, «no hay» es ruido */}
          {saldos && !listaSaldos.length && !traida && <p className="text-xs text-muted-foreground">No hay NP con saldo pendientes{buscar ? ` que coincidan con «${buscar}»` : ""}.</p>}
          {listaSaldos.map((x) => (
            <button key={x.id} type="button" onClick={() => onSaldo(x)} className={cn("flex w-full items-center gap-2 rounded-md border px-2 py-1 text-left text-xs", valor.tipo === "saldo" && valor.np_id === x.id ? "border-primary bg-primary/5" : "hover:bg-muted/50")}>
              <span className="font-medium">{x.cliente || ""}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{x.numero || "NP"}{x.obra ? ` · ${x.obra}` : ""} · {x.formula || ""}{x.plant_id ? ` · ${nombrePlanta(x.plant_id)}` : ""} · desde el {dia(x.pendiente_desde)}</span>
              <span className="shrink-0 tabular-nums">{m3t(x.libre)} m³</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
