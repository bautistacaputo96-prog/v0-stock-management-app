"use client"

/**
 * «Mapa de recetas» de la planta real (spec 2026-12-23, 6.2): qué fórmula va en cada número de Indumix. La sugerencia
 * sale de las cargas de 30 días unidas a un despacho (la fórmula más frecuente de cada número); solo sugiere: asignar
 * es a mano (Carga · editar). Escribe solo en nuestra base (puesto_recetas), nunca en Indumix.
 */
import { useCallback, useEffect, useState } from "react"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"
import { Btn, hhmm } from "./comun"

type Datos = {
  max: number
  asignaciones: { numero: number; formula_id: string | null; formula: string | null; asignada_por: string | null; asignada_at: string | null }[]
  sugerencias: Record<string, { formula_id: string; formula: string | null; n: number; total: number; empate: boolean }>
  nombres: Record<string, string>
  sin_numero: { formula_id: string; formula: string; despachos: number }[]
}

export function MapaRecetas({ puestoId, plantaNombre, formulas, puedeEditar, onCambio }: {
  puestoId: string; plantaNombre: string; formulas: { id: string; code: string }[]; puedeEditar: boolean; onCambio?: () => void
}) {
  const { toast } = useToast()
  const [d, setD] = useState<Datos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<number | null>(null)
  const leer = useCallback(async () => {
    try {
      const r = await fetch(`/api/carga/mapa-recetas?puesto_id=${encodeURIComponent(puestoId)}`)
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { setError(j?.error || `Error ${r.status}`); return }
      setError(null)
      setD(j)
    } catch {
      setError("Sin conexión. Probá de nuevo.")
    }
  }, [puestoId])
  useEffect(() => { void leer() }, [leer])

  async function asignar(numero: number, formulaId: string | null) {
    // Reemplazar o sacar una fórmula ya asignada: confirmar
    const actual = d?.asignaciones.find((x) => x.numero === numero && x.formula_id) || null
    if (actual && actual.formula_id !== formulaId) {
      const nueva = formulaId ? formulas.find((x) => x.id === formulaId)?.code || "otra fórmula" : null
      if (!window.confirm(nueva ? `La receta ${numero} tiene ${actual.formula || "una fórmula"}. ¿Cambiarla por ${nueva}?` : `¿Sacar ${actual.formula || "la fórmula"} de la receta ${numero}?`)) return
    }
    setOcupado(numero)
    try {
      const r = await fetch("/api/carga/mapa-recetas", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ puesto_id: puestoId, numero, formula_id: formulaId }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { toast({ title: "No se pudo", description: j?.error || `Error ${r.status}` }); return }
      toast({ title: formulaId ? `Receta ${numero} asignada` : `Receta ${numero} sin fórmula` })
      await leer()
      onCambio?.()
    } catch {
      toast({ title: "No se pudo", description: "Sin conexión. Probá de nuevo." })
    } finally {
      setOcupado(null)
    }
  }

  if (error) return <div className="px-3 py-2 text-xs text-red-700">No se pudo leer el mapa de recetas: {error}</div>
  if (!d) return <div className="px-3 py-2 text-xs text-slate-500">Leyendo…</div>
  const numeros = Array.from({ length: d.max }, (_, i) => i + 1)
  const enNumero = new Map(d.asignaciones.filter((a) => a.formula_id).map((a) => [a.formula_id as string, a.numero]))
  const ordenadas = [...formulas].sort((a, b) => a.code.localeCompare(b.code))
  return (
    <div>
      <div className="px-2.5 py-1 text-[11px] text-slate-500">Mapa de recetas: qué fórmula va en cada número de Indumix. Lo usa el modo sombra para saber qué receta hubiera elegido el sistema. La sugerencia sale de las cargas de 30 días unidas a un remito; asignar es a mano.</div>
      <table className="w-full border-collapse text-xs">
        <thead><tr className="bg-muted/50 text-left text-[11px] text-slate-500">{["N°", "Nombre visto en Indumix", "Fórmula asignada", "Sugerida"].map((h) => <th key={h} className="border-b px-1.5 py-0.5 font-medium">{h}</th>)}</tr></thead>
        <tbody>
          {numeros.map((n) => {
            const a = d.asignaciones.find((x) => x.numero === n) || null
            const s = d.sugerencias[String(n)] || null
            const distinta = !!s && s.formula_id !== a?.formula_id
            const sugOcupada = s ? enNumero.get(s.formula_id) : undefined
            return (
              <tr key={n}>
                <td className="border-b px-1.5 py-0.5 font-medium tabular-nums">{n}</td>
                <td className="border-b px-1.5 py-0.5 text-slate-600">{d.nombres[String(n)] || <span className="text-slate-400">—</span>}</td>
                <td className="border-b px-1.5 py-0.5">
                  <select className="h-[24px] w-48 rounded-md border bg-card px-1 text-xs disabled:opacity-60" disabled={!puedeEditar || ocupado != null} value={a?.formula_id || ""}
                    title={a?.asignada_por ? `${a.asignada_por} · ${a.asignada_at ? new Date(a.asignada_at).toLocaleDateString("es-AR") + " " + hhmm(a.asignada_at) : ""}` : undefined}
                    onChange={(e) => void asignar(n, e.target.value || null)}>
                    <option value="">(sin fórmula)</option>
                    {ordenadas.map((f) => { const otro = enNumero.get(f.id); return <option key={f.id} value={f.id} disabled={otro != null && otro !== n}>{f.code}{otro != null && otro !== n ? ` (en la ${otro})` : ""}</option> })}
                  </select>
                </td>
                <td className="border-b px-1.5 py-0.5">
                  {s ? <span className={cn(!distinta && "text-slate-500")}>
                    {s.formula || "?"} <span className="text-slate-500">({s.n} de {s.total} cargas, 30 días{s.empate ? ", empate" : ""})</span>
                    {distinta && puedeEditar && (sugOcupada == null || sugOcupada === n
                      ? <Btn className="ml-1 h-[20px] px-1.5 text-[11px]" disabled={ocupado != null} onClick={() => void asignar(n, s.formula_id)}>Usar</Btn>
                      : <span className="ml-1 text-[11px] text-amber-800">ya está en la {sugOcupada}</span>)}
                  </span> : <span className="text-slate-400">—</span>}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <div className="px-2.5 py-1 text-[11px] text-slate-600">
        Fórmulas despachadas en {plantaNombre} en 30 días sin número: {d.sin_numero.length ? d.sin_numero.map((x) => `${x.formula} (${x.despachos})`).join(", ") : "ninguna"}.
      </div>
    </div>
  )
}
