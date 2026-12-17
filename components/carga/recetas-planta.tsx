"use client"

/** Pestaña "Recetas de la planta": las 20 de Indumix contra nuestras fórmulas, el mapa de salidas y lo que no entra (6 y 7). */
import { useCallback, useEffect, useState } from "react"
import { useToast } from "@/hooks/use-toast"
import { VERSION_SCRIPT, armarMarcador, baseMarcador, type ModoMarcador } from "@/lib/carga/indumix"
import { cn } from "@/lib/utils"
import { controlReceta } from "@/lib/carga/receta"
import type { Contexto, Puesto } from "@/lib/carga/datos"
import { INFO_SALIDA, SALIDAS, type FormulaSistema } from "@/lib/carga/tipos"
import { Btn, Tag, hhmm } from "./comun"
import { TablaComparacion } from "./dialogos-carga"

const ETAPAS: [Puesto["etapa"], string][] = [["arranque", "C · Cargar desde el sistema"], ["orden", "B · Orden preparada"], ["lectura", "A · Solo lectura"], ["apagado", "Apagado"]]
/** La planta real, por ahora, solo Apagado o A (spec 2026-12-17, D15) */
const ETAPAS_REAL: [Puesto["etapa"], string][] = [["lectura", "A · Solo lectura"], ["apagado", "Apagado"]]

export function RecetasPlanta({ ctx, formulas, puedeEditar, enPlanta, ultimaLectura, onLeer, onCambiarTolva, onArmar, onEtapa, vivo }: {
  ctx: Contexto; formulas: (FormulaSistema & { usos?: number })[]; puedeEditar: boolean; enPlanta: boolean; ultimaLectura: number | null
  vivo?: { vivo: Record<string, any> | null; vivo_at: string | null } | null
  onLeer: () => void; onCambiarTolva: (() => void) | null; onArmar: () => Promise<void>; onEtapa: (e: Puesto["etapa"]) => void
}) {
  const [abierta, setAbierta] = useState<number | null>(13)
  const [armando, setArmando] = useState(false)
  const porId = new Map(formulas.map((f) => [f.id, f]))
  const mat = (id: string | null) => (id ? ctx.materiales.find((m) => m.id === id)?.name || "?" : "—")
  const numeros = Array.from({ length: ctx.puesto.max_recetas }, (_, i) => i + 1)
  const asignadas = new Set(ctx.asignaciones.map((a) => a.formula_id).filter(Boolean))
  const sinLugar = formulas.filter((f) => !asignadas.has(f.id)).sort((a, b) => (b.usos || 0) - (a.usos || 0))
  const ultima = ctx.recetas.reduce<string | null>((m, r) => (!m || r.ultima_lectura_at > m ? r.ultima_lectura_at : m), null)
  const real = ctx.puesto.sistema === "indumix"

  return (
    <div className="space-y-2">
      {real && puedeEditar && <PuentePlanta puestoId={ctx.puesto.id} vivo={vivo || null} />}
      <div className="d3c-card rounded-md border bg-card">
        <div className="flex flex-wrap items-center gap-2 border-b px-2.5 py-1">
          <h2 className="text-[13px] font-medium">Las {ctx.puesto.max_recetas} recetas de la planta · {ctx.puesto.nombre}</h2>
          <span className="flex-1" />
          {real ? <span className="text-[11px] text-slate-500">Las recetas de Indumix todavía no se leen (próximo paso)</span>
            : <span className="text-[11px] text-slate-500">el puente las lee cada 5 min y antes de cada carga · última {hhmm(ultimaLectura || ultima)}</span>}
          {enPlanta && !real && <Btn className="h-[26px] text-xs" onClick={onLeer}>Leer ahora</Btn>}
          {puedeEditar && (
            <label className="inline-flex items-center gap-1 text-xs">Etapa
              <select className="h-[26px] rounded-md border bg-card px-1 text-xs" value={ctx.puesto.etapa} onChange={(e) => onEtapa(e.target.value as Puesto["etapa"])}>
                {(real ? ETAPAS_REAL : ETAPAS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
          )}
        </div>
        {!ctx.recetas.length && real ? (
          <div className="px-3 py-4 text-xs text-slate-500">Las recetas de Indumix todavía no se leen (próximo paso). Hasta entonces la planta real no frena nada y no tiene recetas asociadas.</div>
        ) : !ctx.recetas.length ? (
          <div className="space-y-1.5 px-3 py-4 text-xs">
            <p>La planta simulada todavía no tiene recetas. Se arman con las fórmulas de {ctx.puesto.nombre.split(" ·")[0]}: 1 a 16 las más usadas en 6 meses, 17 y 18 rotativas, 19 una receta sin fórmula y 20 vacía. La <b className="font-medium">13</b> es la H30-612-15 B con los valores reales de la foto de Indumix (CP 40 = 350 y Agua = 110), para ver el problema de verdad.</p>
            {puedeEditar ? <Btn tono="pri" disabled={armando} onClick={async () => { setArmando(true); await onArmar(); setArmando(false) }}>Armar las 20 recetas del simulador</Btn> : <p className="text-slate-500">Lo hace quien tiene Carga · editar.</p>}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead><tr className="bg-muted/50 text-left text-[11px] text-slate-500">
                {["N°", "Nombre en Indumix", "Fórmula del sistema", "Tipo", "Estado", "Leída", ""].map((h) => <th key={h} className="border-b px-1.5 py-0.5 font-medium">{h}</th>)}
              </tr></thead>
              <tbody>
                {numeros.map((n) => {
                  const r = ctx.recetas.find((x) => x.numero === n) || null
                  const a = ctx.asignaciones.find((x) => x.numero === n) || null
                  const f = a?.formula_id ? porId.get(a.formula_id) || null : null
                  const vacia = !r || !r.salidas.some((s) => s.valor > 0)
                  const ctl = f && r && !vacia ? controlReceta({ numero: n, receta: r, formula: f, salidas: ctx.salidas, materiales: ctx.materiales, tolerancias: ctx.puesto.tolerancias }) : null
                  const [est, tono] = vacia ? ["Vacía", "slate"] as const : !f ? ["Sin fórmula", "warn"] as const : ctl?.frenaReceta ? ["No coincide", "bad"] as const : ctl?.aguaDistinta ? ["Agua distinta", "warn"] as const : ["Coincide", "ok"] as const
                  const open = abierta === n
                  return [
                    <tr key={n} className="cursor-pointer hover:bg-muted/40" onClick={() => setAbierta(open ? null : n)}>
                      <td className="border-b px-1.5 py-0.5 font-medium">{n}</td>
                      <td className="border-b px-1.5 py-0.5">{vacia ? <span className="text-slate-500">(vacía)</span> : r?.nombre || "(sin nombre)"}</td>
                      <td className="border-b px-1.5 py-0.5">{f?.code || "—"}</td>
                      <td className="border-b px-1.5 py-0.5 text-slate-500">{a?.tipo || (n <= 16 ? "fija" : "rotativa")}</td>
                      <td className="border-b px-1.5 py-0.5"><Tag tono={tono}>{est}</Tag></td>
                      <td className="border-b px-1.5 py-0.5 text-slate-500">{hhmm(r?.ultima_lectura_at)}</td>
                      <td className="border-b px-1.5 py-0.5">{open ? "▴" : "▾"}</td>
                    </tr>,
                    open && !vacia ? (
                      <tr key={`${n}-d`}><td colSpan={7} className="border-b px-2 py-1.5">
                        {ctl?.cmp ? <TablaComparacion cmp={ctl.cmp} /> : <span className="text-slate-500">Receta de Indumix sin fórmula en el sistema.</span>}
                        {ctl?.items.filter((i) => i.clave === "tolva").map((i) => <div key={i.texto} className={cn("mt-1 text-[11px]", i.ok ? "text-slate-500" : "font-medium text-red-700")}>{i.texto}</div>)}
                      </td></tr>
                    ) : null,
                  ]
                })}
              </tbody>
            </table>
            <div className="px-2 py-1 text-[11px] text-slate-500">Se comparan solo los materiales que pasan por la planta (el aditivo de obra y la fibra, no). El agua se compara sobre la receta base. A confirmar el jueves: ¿las fórmulas de 6/20 usan la Tolva 1 o la 4?</div>
          </div>
        )}
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <div className="d3c-card rounded-md border bg-card">
          <div className="border-b px-2.5 py-1"><h2 className="text-[13px] font-medium">Qué hay en cada salida</h2></div>
          <table className="w-full border-collapse text-xs"><tbody>
            {SALIDAS.map((s) => {
              const x = ctx.salidas.find((y) => y.salida === s)
              const fila = ctx.salidasFilas.find((y) => y.salida === s)
              return (
                <tr key={s}>
                  <td className="border-b px-1.5 py-0.5 font-medium">{INFO_SALIDA[s].nombre}</td>
                  <td className="border-b px-1.5 py-0.5 text-slate-500">«{x?.nombre_planta || ""}»</td>
                  <td className="border-b px-1.5 py-0.5">{mat(x?.material_id ?? null)}{x?.alternativas?.length && onCambiarTolva ? <button className="ml-1 h-[18px] rounded border bg-card px-1 text-[10.5px]" onClick={onCambiarTolva}>Cambiar</button> : null}
                    {x?.alternativas?.length ? <div className="text-[10.5px] text-slate-500">desde {hhmm(fila?.vigente_desde)} · {fila?.cambiado_por || ""}</div> : null}</td>
                  <td className="border-b px-1.5 py-0.5 text-slate-500">{x?.unidad_planta || INFO_SALIDA[s].unidad}</td>
                </tr>
              )
            })}
          </tbody></table>
        </div>
        <div className="d3c-card rounded-md border bg-card">
          <div className="flex items-center gap-2 border-b px-2.5 py-1"><h2 className="text-[13px] font-medium">Fórmulas sin lugar entre las {ctx.puesto.max_recetas}</h2><span className="text-xs text-slate-500">{sinLugar.length}</span></div>
          <div className="px-2 py-1 text-[11px] text-slate-500">1–16 fijas (las más usadas) y 17–20 rotativas, cargadas a mano con la ficha.</div>
          <div className="max-h-[260px] overflow-auto">
            <table className="w-full border-collapse text-xs"><tbody>
              {sinLugar.map((f) => <tr key={f.id}><td className="border-b px-1.5 py-0.5">{f.code}</td><td className="border-b px-1.5 py-0.5 text-right tabular-nums text-slate-500">{f.usos || 0} despachos en 6 meses</td></tr>)}
            </tbody></table>
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * "Puente de la planta" (spec 2026-12-17, 5.3), con carga.editar: el código del puesto (se ve una sola vez), el
 * marcador con la huella del script publicado, la llave «Leer reportes de Indumix» y el estado del puente.
 */
function PuentePlanta({ puestoId, vivo }: { puestoId: string; vivo: { vivo: Record<string, any> | null; vivo_at: string | null } | null }) {
  const { toast } = useToast()
  const [info, setInfo] = useState<{ existe: boolean; creado_at: string | null; creado_por: string | null; ultimos4: string | null; lee_reportes: boolean; ultimo_diagnostico: { at: string; detalle: any } | null } | null>(null)
  const [codigo, setCodigo] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [modo, setModo] = useState<ModoMarcador>("propia")
  const [publicado, setPublicado] = useState<{ version: number; huella: string } | null>(null)
  const [verDiag, setVerDiag] = useState(false)
  const leer = useCallback(async () => {
    const r = await fetch(`/api/carga/puente/credencial?puesto_id=${encodeURIComponent(puestoId)}`)
    const j = await r.json().catch(() => ({}))
    if (r.ok) setInfo(j)
  }, [puestoId])
  useEffect(() => { void leer() }, [leer])
  // La huella del script publicado (en https hay crypto.subtle)
  useEffect(() => {
    let vivoE = true
    fetch("/puente/indumix.js", { cache: "no-store" }).then(async (r) => {
      const buf = await r.arrayBuffer()
      const txt = new TextDecoder().decode(buf)
      const version = Number(txt.match(/var VERSION = (\d+)/)?.[1] || 0)
      const h = await crypto.subtle.digest("SHA-384", buf)
      const b64 = btoa(String.fromCharCode(...new Uint8Array(h)))
      if (vivoE) setPublicado({ version, huella: `sha384-${b64}` })
    }).catch(() => { /* sin el script no se arma el marcador */ })
    return () => { vivoE = false }
  }, [])
  async function accion(body: Record<string, unknown>) {
    setOcupado(true)
    const r = await fetch("/api/carga/puente/credencial", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ puesto_id: puestoId, ...body }) })
    const j = await r.json().catch(() => ({}))
    setOcupado(false)
    if (!r.ok) { toast({ title: "No se pudo", description: j?.error || `Error ${r.status}` }); return null }
    void leer()
    return j
  }
  async function copiar(t: string, que: string) {
    try { await navigator.clipboard.writeText(t); toast({ title: `${que} copiado` }) } catch { toast({ title: "No se pudo copiar", description: "Seleccionalo y copialo a mano." }) }
  }
  const v = vivo?.vivo || null
  const marcador = publicado ? armarMarcador({ base: baseMarcador(typeof window !== "undefined" ? window.location.origin : ""), huella: publicado.huella, version: publicado.version, modo }) : null
  const versionPuente = Number(v?.version) || null
  return (
    <div className="d3c-card rounded-md border bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b px-2.5 py-1">
        <h2 className="text-[13px] font-medium">Puente de la planta</h2>
        <span className="text-[11px] text-slate-500">lee Indumix desde la PC de la planta · solo lectura</span>
      </div>
      <div className="grid gap-2 px-2.5 py-2 text-xs md:grid-cols-2">
        <div className="space-y-1.5">
          <div className="font-medium">Código del puesto</div>
          {info?.existe ? <div className="text-slate-600">Generado {info.creado_at ? new Date(info.creado_at).toLocaleString("es-AR") : ""} por {info.creado_por || "—"} · termina en …{info.ultimos4}</div> : <div className="text-slate-600">Todavía no hay código: el puente no puede mandar nada.</div>}
          <div className="flex flex-wrap gap-1">
            <Btn tono="pri" disabled={ocupado} onClick={async () => { if (info?.existe && !window.confirm("Generar otro código reemplaza al anterior: el puente de la planta deja de andar hasta que le pegues el nuevo. ¿Seguir?")) return; const j = await accion({ accion: "generar" }); if (j?.codigo) setCodigo(j.codigo) }}>Generar código del puesto</Btn>
            {info?.existe && <Btn tono="danger" disabled={ocupado} onClick={async () => { if (window.confirm("¿Revocar el código? El puente de la planta deja de poder mandar datos.")) { await accion({ accion: "revocar" }); setCodigo(null) } }}>Revocar</Btn>}
          </div>
          {codigo && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-1.5">
              <div className="mb-1 text-[11px] text-amber-900">Se muestra UNA sola vez. Dáselo a la planta en persona o por un canal privado (no por un grupo).</div>
              <code className="block break-all rounded bg-card px-1 py-0.5 text-[11px]">{codigo}</code>
              <div className="mt-1 flex gap-1"><Btn onClick={() => void copiar(codigo, "Código")}>Copiar</Btn><Btn tono="ghost" onClick={() => setCodigo(null)}>Ya lo guardé</Btn></div>
            </div>
          )}
          <label className={cn("mt-1 flex items-start gap-1.5", !info?.existe && "opacity-50")}>
            <input type="checkbox" className="mt-0.5" disabled={!info?.existe || ocupado} checked={!!info?.lee_reportes}
              onChange={async (e) => { const on = e.target.checked; if (on && !window.confirm("Leer reportes ESCRIBE en Indumix el lugar del reporte (Receta.neReporte). Prendé solo después de confirmarlo con DevTools en la planta y con el OK de Egacom. ¿Seguir?")) return; await accion({ accion: "lee_reportes", valor: on }) }} />
            <span>Leer reportes de Indumix<span className="block text-[11px] text-slate-500">Prender solo después de confirmar con DevTools en la planta y con el OK de Egacom.</span></span>
          </label>
        </div>
        <div className="space-y-1.5">
          <div className="font-medium">Marcador para la PC de la planta</div>
          <label className="flex items-center gap-1">Abre
            <select className="h-[26px] rounded-md border bg-card px-1 text-xs" value={modo} onChange={(e) => setModo(e.target.value as ModoMarcador)}>
              <option value="propia">Pestaña propia (recomendado)</option>
              <option value="propia-blank">Pestaña propia en about:blank (si la otra no anda)</option>
              <option value="pestana">Misma pestaña de Indumix (respaldo)</option>
              <option value="escuchar">Puente · escuchar (diagnóstico, 2 min)</option>
            </select>
          </label>
          <Btn tono="pri" disabled={!marcador} onClick={() => marcador && void copiar(marcador, "Marcador")}>Copiar el marcador</Btn>
          <div className="text-[11px] text-slate-500">En la PC de la planta: barra de marcadores › Agregar página › nombre «{modo === "escuchar" ? "Puente · escuchar" : "Puente Rebucret"}» › pegá esto en URL.</div>
          {publicado && <div className="text-[11px] text-slate-500">Script publicado: versión {publicado.version}{publicado.version !== VERSION_SCRIPT ? ` (el sistema espera la ${VERSION_SCRIPT})` : ""}</div>}
          {publicado && versionPuente != null && publicado.version > versionPuente && <div className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-900">Hay una versión nueva del puente: actualizá el marcador en la PC de la planta.</div>}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-0.5 border-t px-2.5 py-1 text-[11px] text-slate-600">
        <span>Última señal: {vivo?.vivo_at ? new Date(vivo.vivo_at).toLocaleString("es-AR") : "nunca"}</span>
        <span>Versión del puente: {versionPuente ?? "—"}</span>
        <span>{v ? (v.indumix_ok ? "Indumix responde" : `Indumix no responde${v.indumix_error ? ` (${v.indumix_error})` : ""}`) : "—"}</span>
        <span>Hora de la PC: {typeof v?.deriva_s === "number" ? (Math.abs(v.deriva_s) <= 5 ? "en hora" : `corrida ${v.deriva_s > 0 ? "atrasada" : "adelantada"} ${Math.abs(v.deriva_s)} s`) : "—"}</span>
        <span>Por subir: {v?.por_subir ?? "—"}</span>
        <span>Último diagnóstico: {info?.ultimo_diagnostico ? <button className="text-blue-800 underline" onClick={() => setVerDiag((x) => !x)}>{new Date(info.ultimo_diagnostico.at).toLocaleString("es-AR")} ({info.ultimo_diagnostico.detalle?.modo || "—"})</button> : "ninguno"}</span>
      </div>
      {verDiag && info?.ultimo_diagnostico && (
        <pre className="max-h-[260px] overflow-auto border-t px-2.5 py-1 text-[10.5px] leading-tight">{textoDiagnostico(info.ultimo_diagnostico.detalle)}</pre>
      )}
    </div>
  )
}

/** El diagnóstico como texto (nombre = valor, cambios y lo que pidió Indumix). */
function textoDiagnostico(d: any): string {
  if (!d) return ""
  const l: string[] = []
  for (const f of d.filas || []) l.push(`${f.n} = ${f.v}${f.cambio_hace_s != null ? `   (cambió hace ${f.cambio_hace_s} s)` : ""}`)
  if (d.cambios?.length) { l.push("", "Cambios:"); for (const c of d.cambios) l.push(`${new Date(c.at_pc).toLocaleTimeString("es-AR")}  ${c.n} = ${c.v}`) }
  if (d.pedidas?.length) { l.push("", "Lo que pide la pantalla de Indumix:"); l.push(...d.pedidas) }
  if (d.nota) l.push("", d.nota)
  return l.join("\n")
}
