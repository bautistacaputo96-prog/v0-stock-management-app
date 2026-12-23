"use client"

/**
 * Auditoría de carga › «Modo sombra» (spec 2026-12-23, 6.1). Carga por carga, qué hubiera escrito la etapa B en Indumix
 * (sistema), qué tenía Indumix y la verdad (el remito unido). Solo lee; «Explicar diferencia» pide Carga · editar.
 * Misma densidad que la auditoría: 12 px, sin negritas, color solo en etiquetas. Entra en 1366 × 768.
 */
import { useCallback, useEffect, useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"
import { CAMPOS, CAUSAS, CRITERIO, NOMBRE_CONTROL, ORDEN_CONTROLES, textoPor, type Campo, type CausaExplicada, type FilaSombra, type FotoSombra, type OrdenSombra, type ResCampo, type ResultadoB, type ResumenDia } from "@/lib/carga/sombra"
import { Btn, Tag, hhmm, hms } from "./comun"
import { coincide } from "@/components/despacho/buscador"

type Fila = FilaSombra & { foto: (FotoSombra & { cola_n?: number }) | null }
type Datos = { filas: Fila[]; dias: ResumenDia[]; criterio: { racha: number; medidas: number; pasa: boolean }; recetas_leidas: boolean }

const NOMBRE_CAMPO: Record<Campo, string> = { receta: "Receta", m3: "m³", camion: "Camión", remito: "Remito", cliente: "Cliente" }
const NOMBRE_CAUSA: Record<CausaExplicada, string> = { planta: "Planta", sistema: "Sistema", proceso: "Proceso", otro: "Otro" }
const NOMBRE_ORDEN: Record<string, string> = { elegida: "Elegida", elegida_otra: "Elegida ✕", cola: "Cola", programado: "Programado", sin_orden: "Sin orden" }
const NOMBRE_GRUPO: Record<string, string> = { sin_datos: "Sin datos", no_despacho: "No es de un despacho", partida: "Partida", sin_verdad: "Sin remito unido", sin_orden: "Sin orden", medida: "" }

const restarDias = (dia: string, n: number) => { const d = new Date(`${dia}T12:00:00`); d.setDate(d.getDate() - n); return d.toLocaleDateString("en-CA") }
const diaCorto = (dia: string) => new Date(`${dia}T12:00:00`).toLocaleDateString("es-AR", { weekday: "short", day: "2-digit", month: "2-digit" })

/** ✓ coincide · ✎ planta (B lo corregía) · ✕ sistema · «a explicar» · proceso · ? sin verificar */
function Sim({ r }: { r: ResCampo }) {
  const m: Record<ResCampo, [string, string]> = {
    ok: ["✓", "text-emerald-700"], planta: ["✎", "text-amber-700"], sistema: ["✕", "text-red-700"], a_explicar: ["a explicar", "text-red-700"],
    proceso: ["proc.", "text-slate-500"], duda: ["?", "text-slate-400"], otro: ["otro", "text-slate-500"],
  }
  return <span className={cn("ml-1 whitespace-nowrap", m[r][1])}>{m[r][0]}</span>
}

function textoB(b: ResultadoB | null): string {
  if (!b) return "—"
  if (b.r === "escribe") return "Escribe"
  if (b.r === "otra") return "Otra orden ✕"
  if (b.r === "sin_orden") return "Sin orden"
  return `Frena: ${b.motivos[0] || ""}`
}
const tonoB = (b: ResultadoB | null) => (!b ? "text-slate-500" : b.r === "escribe" ? "text-emerald-800" : b.r === "otra" ? "text-red-700" : b.r === "frena" ? "text-amber-800" : "text-slate-500")

function Celda({ f, k }: { f: Fila; k: Campo }) {
  const x = f.campos[k]
  if (!x) return <span className="text-slate-400">—</span>
  const tip = [`Sistema: ${x.s ?? "—"}`, `Indumix: ${x.i ?? "—"}`, `Verdad: ${x.v ?? "—"} (${f.verificada ? `verificada: ${f.evidencias.join(", ")}` : "sin verificar"})`, x.nota, x.explicada ? `Explicada por ${x.explicada.usuario || "—"}: ${NOMBRE_CAUSA[x.explicada.causa]}${x.explicada.nota ? ` · ${x.explicada.nota}` : ""}` : null].filter(Boolean).join("\n")
  if (x.fuera) return <span title={`${tip}\nFuera del %: ${x.fuera}`} className="whitespace-nowrap text-slate-400">{x.s ?? "—"}·{x.i ?? "—"} <span className="text-[11px]">fuera</span></span>
  return <span title={tip} className="whitespace-nowrap">{x.s ?? "—"}<span className="text-slate-400">·</span>{x.i ?? "—"}<Sim r={x.r} /></span>
}

const frac = (a: { ok: number; n: number; duda?: number }) => `${a.ok}/${a.n}${a.duda ? ` (${a.duda} ?)` : ""}`

export function SombraCarga({ puestoId, dia, buscar, puedeEditar }: { puestoId: string; dia: string; buscar: string; puedeEditar: boolean }) {
  const [datos, setDatos] = useState<Datos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [verDias, setVerDias] = useState(false)
  const [abierta, setAbierta] = useState<Fila | null>(null)
  const leer = useCallback(async () => {
    setError(null)
    try {
      const r = await fetch(`/api/carga/sombra?puesto_id=${encodeURIComponent(puestoId)}&desde=${restarDias(dia, 13)}&hasta=${dia}&dia=${dia}`)
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { setError(j?.error || `Error ${r.status}`); return }
      setDatos(j)
    } catch {
      setError("Sin conexión. Probá de nuevo.")
    }
  }, [puestoId, dia])
  useEffect(() => { setDatos(null); void leer() }, [leer])

  if (error) return <div className="rounded-md border border-l-[3px] border-l-red-600 bg-red-50 px-2.5 py-1 text-xs text-red-700">No se pudo leer el modo sombra: {error}</div>
  if (!datos) return <div className="py-10 text-center text-xs text-slate-500">Cargando…</div>
  const hoy = datos.dias.find((d) => d.dia === dia) || null
  const filas = datos.filas.filter((f) => coincide(buscar, f.contador, f.v?.remito, f.v?.patente, f.v?.formula, f.v?.cliente, f.s?.escribe.camion, f.i.camion, f.i.remito))
  const c = datos.criterio
  return (
    <div className="space-y-2">
      <div className="space-y-0.5 rounded-md border px-2.5 py-1 text-xs">
        <div className="text-slate-600">Modo sombra: el sistema no escribe en Indumix. Calcula qué hubiera escrito en la etapa B.</div>
        {!datos.recetas_leidas && <div className="text-amber-800">⚠ Falta el control de receta: el puente v2 no lee las recetas.</div>}
        {hoy && <>
          <div>{hoy.total} cargas · {hoy.medidas} medidas · {hoy.sinOrden} sin orden · {hoy.sinDatos} sin datos · {hoy.partidas} partida{hoy.partidas === 1 ? "" : "s"}{hoy.sinVerdad ? ` · ${hoy.sinVerdad} sin remito unido` : ""}{hoy.noDespacho ? ` · ${hoy.noDespacho} no es de un despacho` : ""}{hoy.manual ? ` · ${hoy.manual} con intervención manual${hoy.sinM3 ? ` (${hoy.sinM3} sin el m³ en el %)` : ""}` : ""}</div>
          <div><button className="text-blue-800 underline" onClick={() => setVerDias((x) => !x)}>Acierto</button>{" "}{CAMPOS.map((k) => `${NOMBRE_CAMPO[k]} ${frac(hoy.acierto[k])}`).join(" · ")}
            {hoy.manual ? <span className="text-slate-500"> · sin las {hoy.manual} con intervención: {CAMPOS.map((k) => `${NOMBRE_CAMPO[k]} ${frac(hoy.aciertoSinManual[k])}`).join(" · ")}</span> : null}
            <span className="ml-1 cursor-help text-slate-500" title={"Con intervención manual (suspender, agua extra, PARAR, corte de Indumix, balanza a mano) la carga sigue en el %.\nCon corte, PARAR o balanza fuera de ciclo, el m³ de esa carga queda fuera del % (y de «del sistema»)."}>(?)</span></div>
          <div>Del sistema <span className={cn(hoy.delSistema ? "text-red-700" : "text-emerald-800")}>{hoy.delSistema}</span>{hoy.aExplicar ? ` (${hoy.aExplicar} a explicar)` : ""} · Planta (B lo corregía) {hoy.planta} · B: escribe {hoy.b.escribe}, frena {hoy.b.frena}{hoy.b.otra ? <>, <span className="text-red-700">otra orden {hoy.b.otra}</span></> : null} · Selección {frac(hoy.seleccion)} · Primera de la cola {frac(hoy.fifo)}{hoy.conOrdenPct != null ? ` · Con orden ${Math.round(hoy.conOrdenPct * 100)} %` : ""}</div>
        </>}
        <div>
          Prueba con planta parada: <span className="tracking-widest text-emerald-700">{"●".repeat(Math.min(c.racha, CRITERIO.dias))}</span><span className="tracking-widest text-slate-300">{"○".repeat(Math.max(0, CRITERIO.dias - c.racha))}</span>{" "}
          {c.pasa ? <span className="text-emerald-800">pasa: {c.racha} días seguidos sin diferencias del sistema ({c.medidas} cargas medidas)</span> : `${Math.min(c.racha, CRITERIO.dias)} de ${CRITERIO.dias} días seguidos sin diferencias del sistema (${c.medidas} de ${CRITERIO.medidasRacha} cargas medidas)`}
          <span className="ml-1 cursor-help text-slate-500" title={`Día que cuenta: ${CRITERIO.medidasDia} o más cargas medidas y hasta ${CRITERIO.sinDatosMax * 100} % sin datos (un día que no cuenta no corta la racha).\nPasa con ${CRITERIO.dias} días que cuentan seguidos sin diferencias del sistema (ni ✕ ni «a explicar») y ${CRITERIO.medidasRacha} o más cargas medidas.\nPara B en una obra, además: control de receta con recetas leídas ${CRITERIO.dias} días, 0 errores de selección y 90 % de cargas con orden.`}>(?)</span>
        </div>
      </div>

      {verDias && (
        <div className="d3c-card overflow-x-auto rounded-md border bg-card">
          <table className="w-full border-collapse text-xs">
            <thead><tr className="bg-muted/50 text-left text-[11px] text-slate-500">{["Día", "Cargas", "Medidas", "Sin datos", ...CAMPOS.map((k) => NOMBRE_CAMPO[k]), "Del sistema", "B escribe / frena", "Selección", "Cuenta"].map((h) => <th key={h} className="border-b px-1.5 py-0.5 font-medium">{h}</th>)}</tr></thead>
            <tbody>{[...datos.dias].reverse().map((d) => (
              <tr key={d.dia} className={cn(d.dia === dia && "bg-muted/40")}>
                <td className="border-b px-1.5 py-0.5">{diaCorto(d.dia)}</td>
                <td className="border-b px-1.5 py-0.5 tabular-nums">{d.total}</td>
                <td className="border-b px-1.5 py-0.5 tabular-nums">{d.medidas}</td>
                <td className="border-b px-1.5 py-0.5 tabular-nums">{d.sinDatos}</td>
                {CAMPOS.map((k) => <td key={k} className="border-b px-1.5 py-0.5 tabular-nums">{d.acierto[k].n || d.acierto[k].duda ? frac(d.acierto[k]) : "—"}</td>)}
                <td className={cn("border-b px-1.5 py-0.5 tabular-nums", d.delSistema && "text-red-700")}>{d.delSistema}</td>
                <td className="border-b px-1.5 py-0.5 tabular-nums">{d.b.escribe} / {d.b.frena}{d.b.otra ? ` / otra ${d.b.otra}` : ""}</td>
                <td className="border-b px-1.5 py-0.5 tabular-nums">{d.seleccion.n ? frac(d.seleccion) : "—"}</td>
                <td className="border-b px-1.5 py-0.5">{d.cuenta ? <span className={d.delSistema ? "text-red-700" : "text-emerald-700"}>●</span> : <span className="text-slate-300" title="No cuenta: menos de 10 medidas o más de 5 % sin datos">○</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}

      <div className="d3c-card overflow-hidden rounded-md border border-slate-200 bg-card">
        <table className="w-full border-collapse text-xs">
          <thead><tr className="bg-muted/50 text-left text-[11px] text-slate-500">
            {["N°", "Hora", "Orden", "Receta", "m³", "Camión", "Remito", "B", ""].map((h, i) => <th key={i} className="border-b px-1.5 py-0.5 font-medium">{h}</th>)}
          </tr></thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.carga_id} className="cursor-pointer hover:bg-muted/40" onClick={() => setAbierta(f)}>
                <td className="border-b px-1.5 py-0.5 tabular-nums">{f.contador ?? "—"}</td>
                <td className="border-b px-1.5 py-0.5 tabular-nums">{hhmm(f.inicio_at)}</td>
                <td className="border-b px-1.5 py-0.5">{f.grupo === "medida" || f.grupo === "sin_orden" ? <span className={cn(f.orden === "elegida_otra" && "text-red-700", f.orden === "sin_orden" && "text-slate-500")}>{NOMBRE_ORDEN[f.orden || "sin_orden"]}</span> : <span className="text-slate-500">{NOMBRE_GRUPO[f.grupo]}</span>}</td>
                {(["receta", "m3", "camion", "remito"] as Campo[]).map((k) => <td key={k} className="border-b px-1.5 py-0.5 tabular-nums"><Celda f={f} k={k} /></td>)}
                <td className={cn("max-w-[260px] truncate border-b px-1.5 py-0.5", tonoB(f.b))} title={f.b?.motivos.join(" · ")}>{f.grupo === "sin_datos" ? "—" : textoB(f.b)}</td>
                <td className="whitespace-nowrap border-b px-1.5 py-0.5">
                  {f.grupo === "medida" ? (f.aExplicar ? <Tag tono="bad">a explicar</Tag> : f.delSistema ? <Tag tono="bad">del sistema</Tag> : f.planta ? <Tag tono="warn">planta</Tag> : <Tag tono="ok">✓</Tag>)
                    : f.grupo === "sin_orden" ? <Tag tono="slate">proceso</Tag> : f.grupo === "sin_datos" ? <span className="text-[11px] text-slate-500">{f.motivo?.split(" (")[0]}</span> : null}
                  {f.manual ? <Tag tono="warn" title={f.manual} className="ml-1">manual</Tag> : null}
                </td>
              </tr>
            ))}
            {!filas.length && <tr><td colSpan={9} className="py-8 text-center text-slate-500">No hay cargas ese día.</td></tr>}
          </tbody>
        </table>
        <div className="px-2 py-1 text-[11px] text-slate-500">Cada celda: sistema · Indumix. ✓ coincide · ✎ Indumix tenía otro dato (B lo corregía) · ✕ error del sistema · «a explicar»: cuenta como del sistema hasta que alguien la explique · proc.: del proceso · ? verdad sin verificar. «Partida»: 2ª tanda de la anterior.</div>
      </div>
      {abierta && <DetalleSombra f={abierta} puedeEditar={puedeEditar} onCerrar={() => setAbierta(null)} onCambio={() => { setAbierta(null); void leer() }} />}
    </div>
  )
}

function Orden({ o, titulo }: { o: OrdenSombra | null | undefined; titulo: string }) {
  if (!o) return <div className="text-slate-500">{titulo}: —</div>
  return <div><span className="text-slate-500">{titulo}: </span>{o.tipo === "despacho" ? `R ${o.remito || "s/n"}` : o.tipo === "viaje" ? "viaje programado" : "pedido programado"} · {o.escribe.camion || "sin camión"} · {o.formula || "—"} · {o.escribe.m3 ?? "—"} m³</div>
}

function DetalleSombra({ f, puedeEditar, onCerrar, onCambio }: { f: Fila; puedeEditar: boolean; onCerrar: () => void; onCambio: () => void }) {
  const { toast } = useToast()
  const foto = f.foto
  const o = f.s || (f.b?.orden ? foto?.cola.find((x) => x.k === f.b!.orden) : null) || null
  const elegida = foto?.elegida ? foto.cola.find((x) => x.k === f.b?.orden) || null : null
  const fifo = foto?.fifo ? foto.cola.find((x) => x.k === foto.fifo) || null : null
  const aExplicar = CAMPOS.filter((k) => f.campos[k]?.r === "a_explicar" || f.campos[k]?.explicada)
  const [campo, setCampo] = useState<Campo | "">(aExplicar[0] || "")
  const [causa, setCausa] = useState<CausaExplicada | "">("")
  const [nota, setNota] = useState("")
  const [ocupado, setOcupado] = useState(false)
  async function explicar() {
    if (!campo || !causa) return
    setOcupado(true)
    try {
      const r = await fetch(`/api/carga/${f.carga_id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accion: "sombra_explicar", campo, causa, nota }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { toast({ title: "No se pudo", description: j?.error || `Error ${r.status}` }); return }
      toast({ title: "Diferencia explicada" })
      onCambio()
    } catch {
      toast({ title: "No se pudo", description: "Sin conexión. Probá de nuevo." })
    } finally {
      setOcupado(false)
    }
  }
  const lista = (t: FilaSombra["textos"]["camion"]) => t.valores.length
    ? t.valores.map((x, i) => <span key={i} className={cn("mr-2 whitespace-nowrap", x.corrido && "text-slate-400 line-through")} title={x.corrido ? `era de la N° ${f.contador != null ? f.contador + 1 : "siguiente"}` : undefined}>{hms(x.at)} «{x.valor}»{x.corrido ? <span className="ml-0.5 no-underline"> (era de la N° {f.contador != null ? f.contador + 1 : "siguiente"})</span> : null}</span>)
    : <span className="text-slate-500">no se escribió</span>
  return (
    <Dialog open onOpenChange={(v) => !v && onCerrar()}>
      <DialogContent className="d3c max-h-[94vh] overflow-y-auto sm:max-w-[880px]">
        <DialogHeader><DialogTitle>Modo sombra · carga N° {f.contador ?? "—"} · {hhmm(f.inicio_at)}</DialogTitle></DialogHeader>
        <div className="space-y-2 text-xs">
          {(f.grupo !== "medida" || f.orden === "sin_orden") && <div className="rounded-md bg-muted/50 px-2 py-1">{NOMBRE_GRUPO[f.grupo] || "Sin orden"}{f.motivo ? `: ${f.motivo}` : ""}</div>}
          {f.manual && <div className="rounded-md border border-amber-300 bg-amber-50/50 px-2 py-1">Intervención manual: {f.manual}{f.campos.m3?.fuera ? <span className="text-slate-500"> · el m³ de esta carga queda fuera del %</span> : <span className="text-slate-500"> · la carga sigue en el %</span>}</div>}
          <div className="grid gap-2 md:grid-cols-2">
            <div className="rounded-md border px-2 py-1">
              <div className="mb-0.5 text-[11px] text-slate-500">El sistema hubiera escrito{o && o !== f.s ? " (la orden que tomaba B)" : ""}</div>
              {o ? <table className="w-full text-xs"><tbody>
                {([["Receta", o.escribe.receta == null ? "sin número" : o.igual ? `${o.escribe.receta} · igual a ${o.igual}` : o.escribe.receta], ["m³", o.escribe.m3 ?? "—"], ["Cliente", o.escribe.cliente || "—"], ["Camión", o.escribe.camion || "—"], ["Observación", o.escribe.observacion || "(vacía)"]] as [string, string | number][]).map(([k, v]) => <tr key={k}><td className="w-24 text-slate-500">{k}</td><td className="font-mono">{v}</td></tr>)}
              </tbody></table> : <div className="text-slate-500">No había una orden para este remito.</div>}
              {foto && <div className="mt-1 space-y-0.5 text-[11px]">
                <Orden o={elegida} titulo="Elegida en /carga" />
                <Orden o={fifo} titulo="Primera de la cola" />
                <div className="text-slate-500">{foto.cola_n ?? foto.cola.length} órdenes en la cola{foto.recortada ? ` (+${foto.recortada} fuera de la foto)` : ""}{foto.tardia ? " · foto tardía" : ""}</div>
              </div>}
            </div>
            <div className="rounded-md border px-2 py-1">
              <div className="mb-0.5 text-[11px] text-slate-500">Indumix tenía</div>
              <div>Receta {f.i.receta ?? "—"} · {f.i.m3 ?? "—"} m³ · cliente «{f.i.cliente || "—"}» (al arrancar)</div>
              <div className="mt-0.5"><span className="text-slate-500">Camión: </span>{lista(f.textos.camion)}{f.textos.camion.correcciones ? <span className="text-slate-500"> · corregido {f.textos.camion.correcciones} {f.textos.camion.correcciones === 1 ? "vez" : "veces"}</span> : null}</div>
              <div><span className="text-slate-500">Remito: </span>{lista(f.textos.remito)}{f.textos.remito.correcciones ? <span className="text-slate-500"> · corregido {f.textos.remito.correcciones} {f.textos.remito.correcciones === 1 ? "vez" : "veces"}</span> : null}</div>
            </div>
          </div>
          <div className="rounded-md border px-2 py-1">
            <div className="mb-0.5 text-[11px] text-slate-500">Remito final</div>
            {f.v ? <div>{f.v.remito_tipo || "R"} {f.v.remito || "s/n"} · {f.v.patente || "sin camión"} · {f.v.formula || "—"} · {f.v.m3 ?? "—"} m³ · {f.v.cliente || "—"} · {f.verificada ? <span className="text-emerald-800">verificada: {f.evidencias.join(", ")}</span> : <span className="text-slate-500">sin verificar (solo la «Próxima carga» o el emparejador)</span>}</div> : <div className="text-slate-500">Sin despacho unido todavía.</div>}
            {f.grupo === "medida" && <table className="mt-1 w-full text-xs">
              <thead><tr className="text-left text-[11px] text-slate-500">{["", "Sistema", "Indumix", "Verdad", "Resultado"].map((h) => <th key={h} className="font-medium">{h}</th>)}</tr></thead>
              <tbody>{CAMPOS.map((k) => { const x = f.campos[k]; return x ? <tr key={k}><td className="text-slate-500">{NOMBRE_CAMPO[k]}</td><td>{x.s ?? "—"}</td><td>{x.i ?? "—"}</td><td>{x.v ?? "—"}</td><td>{x.fuera ? <span className="text-slate-500">fuera del % ·</span> : null}<Sim r={x.r} />{x.nota ? <span className="ml-1 text-slate-500">{x.nota}</span> : null}{x.explicada ? <span className="ml-1 text-slate-500">· explicada por {x.explicada.usuario || "—"} ({hhmm(x.explicada.at)}){x.explicada.nota ? `: ${x.explicada.nota}` : ""}</span> : null}</td></tr> : null })}</tbody>
            </table>}
          </div>
          {f.b && <div className="rounded-md border px-2 py-1">
            <div className="mb-0.5 text-[11px] text-slate-500">Controles de B <span className={tonoB(f.b)}>· {textoB(f.b)}</span> <span className="text-slate-400">(B toma solo la «Próxima carga»)</span></div>
            {Object.keys(f.b.controles).length ? <div className="grid gap-x-4 md:grid-cols-2">{ORDEN_CONTROLES.map((k) => {
              const x = f.b!.controles[k] || { r: "ok" as const }
              return <div key={k} className="flex gap-1"><span className={cn("w-20 shrink-0", x.r === "freno" ? "text-red-700" : x.r === "aviso" ? "text-amber-800" : x.r === "no_evaluable" ? "text-slate-400" : "text-emerald-700")}>{x.r === "no_evaluable" ? "no evaluable" : x.r}</span><span>{NOMBRE_CONTROL[k]}{x.t ? <span className="text-slate-500"> · {x.t}</span> : null}</span></div>
            })}</div> : <div className="text-slate-500">{f.b.motivos.join(" · ") || "—"}</div>}
            {foto?.planta.anterior && <div className="mt-0.5 text-[11px] text-slate-500">Carga anterior N° {foto.planta.anterior.contador ?? "?"}: terminó {hhmm(foto.planta.anterior.fin_at)} ({textoPor(foto.planta.anterior.por)}){foto.planta.ventana_s != null ? ` · ${foto.planta.ventana_s} s para escribir` : ""}</div>}
            {f.bFifo && <div className="text-[11px] text-slate-500">Con la primera de la cola (sin elegir): {textoB(f.bFifo)}</div>}
          </div>}
          {puedeEditar && aExplicar.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50/50 px-2 py-1">
              <div className="mb-1 text-[11px] text-slate-600">Explicar diferencia (cuenta como del sistema hasta que alguien la explique)</div>
              <div className="flex flex-wrap items-center gap-1">
                <select className="h-[26px] rounded-md border bg-card px-1 text-xs" value={campo} onChange={(e) => setCampo(e.target.value as Campo)}>{aExplicar.map((k) => <option key={k} value={k}>{NOMBRE_CAMPO[k]}</option>)}</select>
                {CAUSAS.map((k) => <Btn key={k} tono={causa === k ? "pri" : "base"} onClick={() => setCausa(k)}>{NOMBRE_CAUSA[k]}</Btn>)}
                <input className="h-[26px] w-64 rounded-md border bg-card px-1.5 text-xs" placeholder="Nota corta" maxLength={200} value={nota} onChange={(e) => setNota(e.target.value)} />
                <Btn tono="pri" disabled={!campo || !causa || ocupado} onClick={() => void explicar()}>Guardar</Btn>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
