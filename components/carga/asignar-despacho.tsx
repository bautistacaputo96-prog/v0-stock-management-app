"use client"

/**
 * A qué despacho corresponde cada carga de la planta real (spec 2026-12-17, D17 y 9.6): "Próxima carga" (antes),
 * "¿Qué camión es?" (durante o después), «No es de un despacho» y "Unir con un despacho" de la auditoría.
 * Además de los despachos sin carga, se puede elegir lo «Programado para hoy» (17/12: en Canning el remito se carga
 * después de cargar el camión); esa carga se une sola al remito del pedido cuando se carga.
 * Escribe SOLO en nuestra base (cargas): nunca en Indumix, ni en el despacho, ni en el stock.
 */
import { useCallback, useEffect, useState } from "react"
import { X } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { ToastAction } from "@/components/ui/toast"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Buscador, coincide } from "@/components/despacho/buscador"
import { cn } from "@/lib/utils"
import { Btn, Tag, hhmm, m3t } from "./comun"
import type { CargaFila } from "./usar-datos-carga"
import { deshacerUnion, porCargar, textoAtraso, textoProgramado, type PorCargar, type ProgramadoLista } from "@/lib/carga/asignar"

export type DespachoParaUnir = {
  id: string; created_at: string; remito: string | null; remito_tipo: string | null; patente: string | null; obra: string | null; cliente: string | null
  formula: string | null; m3: number | null; posible: boolean
}

export type ProgramadoParaElegir = ProgramadoLista

/** Lo que se manda al elegir lo programado: el viaje o, si no hay viajes, el pedido. */
const cuerpoProgramado = (p: ProgramadoParaElegir) => (p.viaje_id ? { viaje_id: p.viaje_id } : { pedido_id: p.pedido_id })

async function post(ruta: string, body: Record<string, unknown>): Promise<{ ok: boolean; error?: string; json?: any }> {
  try {
    const r = await fetch(ruta, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    return r.ok ? { ok: true, json: j } : { ok: false, error: j?.error || `Error ${r.status}` }
  } catch {
    return { ok: false, error: "Sin internet: probá de nuevo en un rato." }
  }
}

/**
 * Lista de despachos (la misma en "Próxima carga", "¿Qué camión es?" y la auditoría), con buscador. Con
 * `onElegirProgramado`, arriba va «Programado para hoy» y abajo «Despachados sin carga».
 */
export function ListaDespachos({ puestoId, cargaId, onElegir, onElegirProgramado, ocupado, alto = 260 }: { puestoId: string; cargaId?: string | null; onElegir: (d: DespachoParaUnir) => void; onElegirProgramado?: (p: ProgramadoParaElegir) => void; ocupado?: boolean; alto?: number }) {
  const [lista, setLista] = useState<DespachoParaUnir[] | null>(null)
  const [progs, setProgs] = useState<ProgramadoParaElegir[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [buscar, setBuscar] = useState("")
  useEffect(() => {
    let vivo = true
    setLista(null); setProgs([]); setErr(null)
    fetch(`/api/carga/despachos-para-unir?puesto_id=${encodeURIComponent(puestoId)}${cargaId ? `&carga_id=${encodeURIComponent(cargaId)}` : ""}`)
      .then(async (r) => { const j = await r.json().catch(() => ({})); if (!vivo) return; if (!r.ok) setErr(j?.error || `Error ${r.status}`); else { setLista(j.despachos || []); setProgs(j.programados || []) } })
      .catch(() => vivo && setErr("Sin internet."))
    return () => { vivo = false }
  }, [puestoId, cargaId])
  const vis = (lista || []).filter((d) => coincide(buscar, d.remito, d.patente, d.obra, d.cliente, d.formula))
  const visProg = onElegirProgramado ? progs.filter((p) => coincide(buscar, p.obra, p.cliente, p.patente, p.n != null ? `viaje ${p.n}` : null)) : []
  const grupo = (t: string) => <div className="sticky top-0 z-[1] border-b border-slate-300 bg-slate-100 px-2 py-1 text-xs font-medium text-slate-900">{t}</div>
  // Filas en grilla de columnas fijas (17/12, alto contraste): hora · etiqueta · obra y cliente · m³ · camión. Nada se
  // sale del diálogo: la obra se trunca. En celular, dos renglones (la obra abajo).
  const fila = "grid w-full grid-cols-[4.5rem_minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-0.5 border-b border-slate-200 px-2 py-1.5 text-left text-slate-950 hover:bg-slate-100 disabled:opacity-50 sm:grid-cols-[4.5rem_6.5rem_minmax(0,1fr)_6rem_6.5rem]"
  const cHora = "col-start-1 row-start-1 whitespace-nowrap tabular-nums text-slate-800"
  const cEtiq = "col-start-2 row-start-1 min-w-0 justify-self-start"
  const cObra = "col-span-3 col-start-2 row-start-2 min-w-0 sm:col-span-1 sm:col-start-3 sm:row-start-1"
  const cM3 = "col-start-3 row-start-1 whitespace-nowrap text-right font-medium tabular-nums sm:col-start-4"
  const cCamion = "col-start-4 row-start-1 min-w-0 truncate tracking-[.03em] sm:col-start-5"
  const obraCliente = (obra: string | null, cliente: string | null, posible?: boolean) => (
    <span className={cObra}>
      <span className="flex min-w-0 items-center gap-1">{posible && <Tag tono="warn" className="text-[11px]">posible</Tag>}<span className="min-w-0 truncate font-medium" title={obra || cliente || ""}>{obra || cliente || "—"}</span></span>
      {obra && cliente ? <span className="block min-w-0 truncate text-[11px] text-slate-700" title={cliente}>{cliente}</span> : null}
    </span>
  )
  return (
    <div className="text-[13px]">
      <div className="-mx-1.5"><Buscador valor={buscar} onCambio={setBuscar} /></div>
      <div className="mt-1 overflow-y-auto overflow-x-hidden rounded-md border border-slate-300" style={{ maxHeight: alto }}>
        {err && <div className="px-2 py-2 text-red-700">{err}</div>}
        {!err && !lista && <div className="px-2 py-2 text-slate-700">Cargando…</div>}
        {onElegirProgramado && lista && <>
          {grupo("Programado para hoy")}
          {!visProg.length && <div className="border-b border-slate-200 px-2 py-1.5 text-slate-700">No hay nada programado sin despachar{buscar ? " con esa búsqueda" : " hoy en esta planta"}.</div>}
          {visProg.map((p) => (
            <button key={p.viaje_id || p.pedido_id} disabled={ocupado} onClick={() => onElegirProgramado(p)} className={fila}>
              <span className={cHora}>{p.tipo === "pedido" ? `llega ${hhmm(p.hora)}` : hhmm(p.hora)}</span>
              <span className={cEtiq}><Tag tono="blue" className="max-w-full truncate text-xs">{p.n != null ? `viaje ${p.n}` : "pedido"}</Tag></span>
              {obraCliente(p.obra, p.cliente)}
              <span className={cM3}>{m3t(p.m3)} m³{p.tipo === "pedido" ? <span className="text-[11px] font-normal"> pend.</span> : ""}</span>
              <span className={cn(cCamion, !p.patente && "text-slate-700")}>{p.patente || "sin camión"}</span>
            </button>
          ))}
          {grupo("Despachados sin carga")}
        </>}
        {lista && !vis.length && <div className="px-2 py-2 text-slate-700">No hay despachos sin carga{buscar ? " con esa búsqueda" : " de hoy en esta planta"}.</div>}
        {vis.map((d) => (
          <button key={d.id} disabled={ocupado} onClick={() => onElegir(d)} className={cn(fila, "last:border-b-0", d.posible && "bg-amber-50/60")}>
            <span className={cHora}>{hhmm(d.created_at)}</span>
            <span className={cEtiq}><Tag tono={d.remito_tipo === "X" ? "X" : "R"} className="max-w-full truncate text-xs">{d.remito_tipo || "R"} {d.remito || "s/n"}</Tag></span>
            {obraCliente(d.obra, d.cliente, d.posible)}
            <span className={cM3}>{m3t(d.m3)} m³</span>
            <span className={cn(cCamion, !d.patente && "text-slate-700")}>{d.patente || "sin camión"}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

/** 9.6.a · "Próxima carga": el botón, o el renglón fijo con ✕. */
export function ProximaCarga({ puestoId, proxima, puedeCargar, onCambio }: { puestoId: string; proxima: CargaFila | null; puedeCargar: boolean; onCambio: () => void }) {
  const patente = proxima ? proxima.mixers?.license_plate || proxima.patente_planta || null : null
  const { toast } = useToast()
  const [abierto, setAbierto] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  async function elegir(d: DespachoParaUnir) {
    setOcupado(true)
    const r = await post("/api/carga/proxima", { puesto_id: puestoId, dispatch_id: d.id })
    setOcupado(false)
    if (!r.ok) { toast({ title: "No se pudo", description: r.error }); return }
    setAbierto(false)
    toast({ title: `Próxima carga: ${d.remito_tipo || "R"} ${d.remito || ""} · ${d.patente || ""}`, description: "La próxima carga que haga Indumix queda unida a este despacho. Vence a las 2 h." })
    onCambio()
  }
  async function elegirProgramado(p: ProgramadoParaElegir) {
    setOcupado(true)
    const r = await post("/api/carga/proxima", { puesto_id: puestoId, ...cuerpoProgramado(p) })
    setOcupado(false)
    if (!r.ok) { toast({ title: "No se pudo", description: r.error }); return }
    setAbierto(false)
    toast({ title: `Próxima carga: ${textoProgramado(p)}`, description: "La próxima carga que haga Indumix queda con este viaje y se une sola al remito cuando lo carguen. Vence a las 2 h." })
    onCambio()
  }
  async function sacar() {
    const r = await post("/api/carga/proxima", { puesto_id: puestoId, cancelar: true })
    if (!r.ok) { toast({ title: "No se pudo", description: r.error }); return }
    onCambio()
  }
  return (
    <div className="border-b px-2 py-1.5">
      {proxima ? (
        <div className="flex items-center gap-1 rounded-md border border-l-[3px] border-slate-200 border-l-blue-600 bg-blue-50/50 px-1.5 py-1 text-xs">
          {proxima.dispatch_id
            ? <span className="min-w-0 flex-1 truncate">Próxima carga: <span className="font-medium">{proxima.remito_tipo || "R"} {proxima.remito}</span> · {patente || "—"} · {m3t(proxima.m3)} m³</span>
            : <span className="min-w-0 flex-1 truncate">Próxima carga: <span className="font-medium">{textoProgramado({ obra: proxima.programado?.obra ?? null, n: proxima.programado?.viaje_n ?? null, m3: proxima.m3, patente })}</span></span>}
          {puedeCargar && <button title="Sacar la próxima carga" className="shrink-0 rounded p-0.5 hover:bg-slate-200" onClick={() => void sacar()}><X className="h-3.5 w-3.5" /></button>}
        </div>
      ) : puedeCargar ? (
        <Btn tono="pri" className="w-full" onClick={() => setAbierto(true)}>Próxima carga…</Btn>
      ) : <div className="text-[11px] text-slate-700">La «Próxima carga» la elige el plantista (Carga · cargar).</div>}
      {abierto && (
        <Dialog open onOpenChange={(v) => !v && setAbierto(false)}>
          <DialogContent className="d3c k3c sm:max-w-3xl">
            <DialogHeader><DialogTitle>Próxima carga: ¿qué camión se carga ahora?</DialogTitle></DialogHeader>
            <div className="text-xs text-slate-700">Se anota solo en el sistema: en Indumix se carga como siempre. Si ya había una, la reemplaza.</div>
            <ListaDespachos puestoId={puestoId} onElegir={(d) => void elegir(d)} onElegirProgramado={(p) => void elegirProgramado(p)} ocupado={ocupado} alto={360} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

/**
 * «Por cargar» (17/12, cola del día estilo Loop): lo programado de hoy de la planta que falta cargar, por hora; el
 * atrasado en rojo. Tocar un renglón = «Próxima carga» con ese viaje (la misma acción del botón), con confirmación.
 * Se lee solo (cada `cadaMs`, con la pestaña a la vista) y cada vez que cambia `clave` (las cargas o la próxima).
 */
export function PorCargarLista({ puestoId, proxima, ocupados, puedeCargar, ahora, cadaMs, clave, onCambio }: {
  puestoId: string; proxima: CargaFila | null; ocupados: Set<string>; puedeCargar: boolean; ahora: number; cadaMs: number; clave: string; onCambio: () => void
}) {
  const { toast } = useToast()
  const [progs, setProgs] = useState<ProgramadoParaElegir[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [elegir, setElegir] = useState<PorCargar | null>(null)
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => {
    let vivo = true
    const leer = () => {
      if (document.visibilityState !== "visible") return
      fetch(`/api/carga/despachos-para-unir?puesto_id=${encodeURIComponent(puestoId)}&por_cargar=1`)
        .then(async (r) => { const j = await r.json().catch(() => ({})); if (!vivo) return; if (!r.ok) setErr(j?.error || `Error ${r.status}`); else { setErr(null); setProgs(j.programados || []) } })
        .catch(() => vivo && setErr("Sin internet."))
    }
    leer()
    const t = setInterval(leer, cadaMs)
    return () => { vivo = false; clearInterval(t) }
  }, [puestoId, cadaMs, clave])
  // La próxima elegida de un programado (sin remito): su viaje o su pedido
  const px = proxima && !proxima.dispatch_id ? { viaje_id: proxima.viaje_id ?? null, pedido_id: proxima.pedido_id ?? null } : null
  const lista = porCargar(progs || [], { ahora, ocupados, proxima: px })
  async function confirmar(p: PorCargar) {
    setOcupado(true)
    const r = await post("/api/carga/proxima", { puesto_id: puestoId, ...cuerpoProgramado(p) })
    setOcupado(false)
    if (!r.ok) { toast({ title: "No se pudo", description: r.error }); return }
    setElegir(null)
    toast({ title: `Próxima carga: ${textoProgramado(p)}`, description: "La próxima carga que haga Indumix queda con este viaje y se une sola al remito cuando lo carguen. Vence a las 2 h." })
    onCambio()
  }
  // Dos renglones: hora · m³ · camión arriba; obra y cliente abajo. El atrasado, en rojo con «atrasado N min».
  return (
    <>
      <Subtitulo texto="Por cargar" n={progs ? lista.length : null} />
      {err && <div className="px-1 py-1 text-xs text-red-700">{err}</div>}
      {!err && !progs && <div className="px-1 py-1 text-xs text-slate-700">Cargando…</div>}
      {progs && !lista.length && <div className="px-1 py-1.5 text-xs text-slate-700">No queda nada programado para cargar hoy.</div>}
      {lista.map((p) => {
        const tarde = p.atrasadoMin != null && !p.proxima
        const contenido = (
          <>
            <div className="flex items-center gap-1.5">
              <span className="text-[13px] font-medium tabular-nums">{p.tipo === "pedido" ? `llega ${hhmm(p.hora)}` : hhmm(p.hora)}</span>
              {p.proxima ? <Tag tono="blue" className="text-[11px] font-medium">Próxima</Tag>
                : tarde ? <span className="text-[11px] font-medium text-red-700">{textoAtraso(p.atrasadoMin as number)}</span> : null}
              <span className="flex-1" />
              <span className="whitespace-nowrap font-medium tabular-nums">{m3t(p.m3)} m³{p.tipo === "pedido" ? <span className="text-[11px] font-normal"> pend.</span> : ""}</span>
              <span className={cn("min-w-[4.5rem] truncate text-right tracking-[.03em]", !p.patente && "text-slate-700")}>{p.patente || "sin camión"}</span>
            </div>
            <div className="mt-0.5 flex min-w-0 items-center gap-1">
              <span className="min-w-0 truncate font-medium" title={p.obra || ""}>{p.obra || "Obra sin nombre"}</span>
              {p.n != null && <span className="shrink-0 text-[11px] text-slate-700">· viaje {p.n}</span>}
            </div>
            {p.cliente && <div className="min-w-0 truncate text-[11px] text-slate-700" title={p.cliente}>{p.cliente}</div>}
          </>
        )
        const clase = cn("d3c-card w-full rounded-md border border-r-[3px] px-2 py-1 text-left text-xs leading-tight text-slate-950",
          p.proxima ? "border-blue-300 border-r-blue-600 bg-blue-50" : tarde ? "border-red-400 border-r-red-600 bg-red-50" : "border-slate-200 border-r-violet-700 bg-slate-50")
        return puedeCargar && !p.proxima
          ? <button key={p.viaje_id || p.pedido_id} className={cn(clase, "hover:ring-1 hover:ring-blue-400")} onClick={() => setElegir(p)}>{contenido}</button>
          : <div key={p.viaje_id || p.pedido_id} className={clase}>{contenido}</div>
      })}
      {elegir && (
        <Dialog open onOpenChange={(v) => !v && !ocupado && setElegir(null)}>
          <DialogContent className="d3c k3c sm:max-w-[440px]">
            <DialogHeader><DialogTitle>¿Es la próxima carga?</DialogTitle></DialogHeader>
            <div className="text-[13px] font-medium text-slate-950">{elegir.tipo === "pedido" ? `llega ${hhmm(elegir.hora)}` : hhmm(elegir.hora)} · {textoProgramado(elegir)}</div>
            <div className="text-xs text-slate-700">Se anota solo en el sistema: en Indumix se carga como siempre. Si ya había una, la reemplaza.</div>
            <DialogFooter className="gap-2">
              <Btn tono="ghost" disabled={ocupado} onClick={() => setElegir(null)}>Cancelar</Btn>
              <Btn tono="pri" disabled={ocupado} onClick={() => void confirmar(elegir)}>Sí, es la próxima</Btn>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}

/** Título de cada parte de «Cargas de hoy», con el contador. */
export function Subtitulo({ texto, n }: { texto: string; n: number | null }) {
  return (
    <div className="sticky top-0 z-[1] -mx-1.5 flex items-center gap-1.5 border-b border-slate-300 bg-slate-100 px-2.5 py-0.5">
      <h3 className="text-xs font-medium text-slate-950">{texto}</h3>{n != null && <span className="text-xs tabular-nums text-slate-700">{n}</span>}
    </div>
  )
}

/** Unir una carga con un despacho, con «Deshacer» durante 10 s. */
export function usarUnir(onCambio: () => void) {
  const { toast } = useToast()
  const deshacer = useCallback(async (cargaId: string, anterior: string | null = null, desde: "planta" | "auditoria" = "planta") => {
    // M7: el «Deshacer» de un «Cambiar» vuelve al despacho de antes
    const d = deshacerUnion(anterior)
    const r = await post(`/api/carga/${cargaId}`, d.accion === "unir" ? { accion: "unir", dispatch_id: d.dispatch_id, desde } : { accion: "desunir" })
    toast({ title: r.ok ? "Unión deshecha" : "No se pudo deshacer", description: r.ok ? undefined : r.error })
    onCambio()
  }, [toast, onCambio])
  const unir = useCallback(async (k: { id: string; contador_planta: number | null; dispatch_id?: string | null }, d: DespachoParaUnir, desde: "planta" | "auditoria" = "planta") => {
    const anterior = k.dispatch_id ?? null
    const r = await post(`/api/carga/${k.id}`, { accion: "unir", dispatch_id: d.id, desde })
    if (!r.ok) { toast({ title: "No se pudo unir", description: r.error }); return false }
    toast({
      title: `Carga N° ${k.contador_planta ?? "—"} unida a ${d.remito_tipo || "R"} ${d.remito || ""}`, description: `${d.patente || ""} · ${d.obra || ""}`,
      action: <ToastAction altText="Deshacer" onClick={() => void deshacer(k.id, anterior, desde)}>Deshacer</ToastAction>, duration: 10000,
    })
    onCambio()
    return true
  }, [toast, onCambio, deshacer])
  const programado = useCallback(async (k: { id: string; contador_planta: number | null }, p: ProgramadoParaElegir) => {
    const r = await post(`/api/carga/${k.id}`, { accion: "programado", ...cuerpoProgramado(p) })
    if (!r.ok) { toast({ title: "No se pudo", description: r.error }); return false }
    toast({
      title: `Carga N° ${k.contador_planta ?? "—"}: ${textoProgramado(p)}`, description: "Se une sola al remito cuando lo carguen.",
      action: <ToastAction altText="Deshacer" onClick={() => void deshacer(k.id)}>Deshacer</ToastAction>, duration: 10000,
    })
    onCambio()
    return true
  }, [toast, onCambio, deshacer])
  const sinDespacho = useCallback(async (k: { id: string }, motivo: string) => {
    const r = await post(`/api/carga/${k.id}`, { accion: "sin_despacho", motivo })
    if (!r.ok) { toast({ title: "No se pudo", description: r.error }); return false }
    toast({ title: "Marcada: no es de un despacho", description: motivo || undefined, action: <ToastAction altText="Deshacer" onClick={() => void deshacer(k.id)}>Deshacer</ToastAction>, duration: 10000 })
    onCambio()
    return true
  }, [toast, onCambio, deshacer])
  return { unir, programado, sinDespacho, deshacer }
}

/** «No es de un despacho»: motivo corto opcional con atajos. */
function SinDespachoBoton({ onMarcar }: { onMarcar: (motivo: string) => Promise<boolean> }) {
  const [abierto, setAbierto] = useState(false)
  const [motivo, setMotivo] = useState("")
  return abierto ? (
    <div className="mt-1 flex flex-wrap items-center gap-1">
      {["Prueba", "Descarte", "Otro"].map((m) => <Btn key={m} className={cn(motivo === m && "bg-slate-100")} onClick={() => setMotivo(m)}>{m}</Btn>)}
      <input className="h-[26px] w-[160px] rounded border px-1.5 text-xs" placeholder="Motivo (opcional)" value={motivo} onChange={(e) => setMotivo(e.target.value.slice(0, 120))} />
      <Btn tono="danger" onClick={async () => { if (await onMarcar(motivo.trim())) { setAbierto(false); setMotivo("") } }}>Confirmar</Btn>
      <Btn tono="ghost" onClick={() => setAbierto(false)}>Cancelar</Btn>
    </div>
  ) : <Btn className="mt-1" onClick={() => setAbierto(true)}>No es de un despacho (prueba o descarte)</Btn>
}

/** 9.6.b · Cartel ámbar arriba de la planta en vivo: la carga sin despacho más vieja primero, «1 de N». */
export function QueCamion({ puestoId, cargas, puedeCargar, onCambio }: { puestoId: string; cargas: CargaFila[]; puedeCargar: boolean; onCambio: () => void }) {
  const [i, setI] = useState(0)
  const { unir, programado, sinDespacho } = usarUnir(onCambio)
  const [ocupado, setOcupado] = useState(false)
  if (!cargas.length) return null
  const k = cargas[Math.min(i, cargas.length - 1)]
  const titulo = `Carga N° ${k.contador_planta ?? "—"} · ${hhmm(k.fin_at || k.inicio_at || k.created_at)} · ${m3t(k.m3 || null)} m³ · receta ${k.receta_numero ?? "—"}`
  if (!puedeCargar) return <div className="rounded-md border border-l-[3px] border-amber-300 border-l-amber-500 bg-amber-50 px-2.5 py-1 text-xs text-amber-950">{titulo} sin despacho{cargas.length > 1 ? ` (y ${cargas.length - 1} más)` : ""}</div>
  return (
    <div className="rounded-md border-2 border-amber-400 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-medium">{titulo} — ¿Qué camión es?</span>
        {k.pedido_id && !k.dispatch_id && <Tag tono="blue" title="Se eligió lo programado, pero el remito no se pudo unir solo">programado, espera remito{k.programado?.obra ? ` · ${k.programado.obra}` : ""}</Tag>}
        <span className="flex-1" />
        {cargas.length > 1 && <>
          <span className="text-[11px]">{Math.min(i, cargas.length - 1) + 1} de {cargas.length}</span>
          <Btn className="h-[22px]" onClick={() => setI((x) => (x + 1) % cargas.length)}>Siguiente</Btn>
        </>}
      </div>
      <div className="mt-1 rounded-md bg-card p-1">
        <ListaDespachos puestoId={puestoId} cargaId={k.id} ocupado={ocupado} alto={200}
          onElegir={async (d) => { setOcupado(true); await unir(k, d, "planta"); setOcupado(false) }}
          onElegirProgramado={async (p) => { setOcupado(true); await programado(k, p); setOcupado(false) }} />
      </div>
      <SinDespachoBoton onMarcar={(m) => sinDespacho(k, m)} />
    </div>
  )
}

/** "Cambiar" (Cargas de hoy) y "Unir con un despacho" (auditoría): la misma lista en un diálogo. */
export function UnirDialog({ puestoId, carga, desde, onCerrar, onCambio }: { puestoId: string; carga: { id: string; contador_planta: number | null; dispatch_id?: string | null }; desde: "planta" | "auditoria"; onCerrar: () => void; onCambio: () => void }) {
  const { unir, programado } = usarUnir(onCambio)
  const [ocupado, setOcupado] = useState(false)
  // Lo programado solo desde la planta y para una carga sin despacho (si tiene, primero se deshace la unión)
  const conProgramados = desde === "planta" && !carga.dispatch_id
  return (
    <Dialog open onOpenChange={(v) => !v && !ocupado && onCerrar()}>
      <DialogContent className="d3c k3c sm:max-w-3xl">
        <DialogHeader><DialogTitle>Carga N° {carga.contador_planta ?? "—"}: ¿qué camión es?</DialogTitle></DialogHeader>
        <div className="text-xs text-slate-700">{desde === "auditoria" ? "Despachos de ±3 h de la carga (o del día, si es de hoy), sin carga. " : ""}Une solo en el sistema: no cambia el despacho ni Indumix.</div>
        <ListaDespachos puestoId={puestoId} cargaId={carga.id} ocupado={ocupado} alto={360}
          onElegir={async (d) => { setOcupado(true); const ok = await unir(carga, d, desde); setOcupado(false); if (ok) onCerrar() }}
          onElegirProgramado={conProgramados ? async (p) => { setOcupado(true); const ok = await programado(carga, p); setOcupado(false); if (ok) onCerrar() } : undefined} />
      </DialogContent>
    </Dialog>
  )
}
