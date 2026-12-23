"use client"

/**
 * Lo que trae el puente v4 a la pantalla de Carga (spec 2026-12-23, 10.1 y «Intervenciones manuales y cortes»):
 * - `HumedadPlanta`: la humedad con la que pesa Indumix contra la medida del acopio del día, por árido (ámbar si
 *   difiere más de 1,5 puntos; no frena nada) y los cambios de hoy. Solo con el grupo `humedad` confirmado (o el
 *   puente falso).
 * - `AlarmasPlanta`: las alarmas activas de Indumix (grupo `alarmas` confirmado).
 * - `usarIntervenciones`: qué cargas tuvieron intervención manual o un corte (etiqueta «Manual» en las tarjetas).
 */
import { useEffect, useMemo, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { alarmasDesdeVivo, diaAR, humedadDesdeVivo } from "@/lib/carga/indumix"
import { intervencionesDeCarga, TIPOS_INTERVENCION } from "@/lib/carga/manual"
import { aguaExtraSinDoble } from "@/lib/carga/auditoria"
import { ARIDOS, INFO_SALIDA, nf, type Salida, type SalidaMapa } from "@/lib/carga/tipos"
import { cn } from "@/lib/utils"
import { hhmm } from "./comun"

/** Diferencia de humedad (puntos) desde la que se marca en ámbar (carga-planta.md 6.6). */
const AVISO_PUNTOS = 1.5

/** Desde cuándo es «hoy» en Argentina (para los cambios del día). */
function inicioDiaAR(): string {
  const dia = diaAR(Date.now())
  return new Date(`${dia}T00:00:00-03:00`).toISOString()
}

export function HumedadPlanta({ puestoId, plantId, salidas, materiales, vivo }: {
  puestoId: string; plantId: string; salidas: SalidaMapa[]; materiales: { id: string; name: string }[]; vivo: Record<string, any> | null
}) {
  const hum = humedadDesdeVivo(vivo as any)
  const aridos = useMemo(() => salidas.filter((s) => ARIDOS.includes(s.salida) && s.material_id), [salidas])
  const ids = aridos.map((s) => s.material_id as string).join(",")
  const [medida, setMedida] = useState<Record<string, { h: number; at: string }>>({})
  const [cambios, setCambios] = useState<{ at: string; salida: Salida; de: number; a: number }[]>([])
  const activo = !!hum
  useEffect(() => {
    if (!activo || !ids) return
    let vivoE = true
    const leer = async () => {
      const sb = createClient()
      const [m, c] = await Promise.all([
        // La medida del acopio: de ESTA planta y del día de Argentina
        sb.from("daily_stockpile_humidity").select("material_id, humidity_percent, created_at").eq("plant_id", plantId).eq("reading_date", diaAR(Date.now())).in("material_id", ids.split(",")).order("created_at", { ascending: false }),
        sb.from("cargas_eventos").select("at, detalle").eq("puesto_id", puestoId).eq("tipo", "humedad").gte("at", inicioDiaAR()).order("at", { ascending: true }).limit(50),
      ])
      if (!vivoE) return
      const out: Record<string, { h: number; at: string }> = {}
      for (const r of (m.data || []) as any[]) if (!out[r.material_id] && r.humidity_percent != null) out[r.material_id] = { h: Number(r.humidity_percent), at: r.created_at }
      setMedida(out)
      setCambios(((c.data || []) as any[]).filter((e) => e.detalle?.salida && e.detalle?.de != null && e.detalle?.a != null).map((e) => ({ at: e.at, salida: e.detalle.salida, de: Number(e.detalle.de), a: Number(e.detalle.a) })))
    }
    void leer()
    const t = setInterval(() => void leer(), 60_000)
    return () => { vivoE = false; clearInterval(t) }
  }, [activo, ids, plantId, puestoId])
  if (!hum || !aridos.length) return null
  const nombre = (s: SalidaMapa) => materiales.find((m) => m.id === s.material_id)?.name || INFO_SALIDA[s.salida].nombre
  return (
    <div className="d3c-card rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[12px] leading-snug">
      <div className="font-medium">Humedad</div>
      {aridos.map((s) => {
        const ind = hum[s.salida]
        const med = medida[s.material_id as string]
        const dif = ind != null && med ? Math.abs(ind - med.h) : null
        const mal = dif != null && dif > AVISO_PUNTOS + 1e-9
        return (
          <div key={s.salida} className={cn(mal && "font-medium text-amber-800")}>
            {nombre(s)} · Indumix {ind != null ? `${nf(ind, 1)} %` : "—"} · {med ? `medida hoy ${nf(med.h, 1)} % (${hhmm(med.at)})` : "sin medir hoy"}
            {dif != null ? (mal ? ` · difiere ${nf(dif, 1)} puntos` : " · coincide") : ""}
          </div>
        )
      })}
      {cambios.length > 0 && (
        <div className="text-[11px] text-slate-500">{cambios.map((c) => {
          const s = aridos.find((x) => x.salida === c.salida)
          return `${hhmm(c.at)} ${s ? nombre(s) : INFO_SALIDA[c.salida]?.nombre || c.salida} ${nf(c.de, 1)} → ${nf(c.a, 1)} %`
        }).join(" · ")}</div>
      )}
    </div>
  )
}

export function AlarmasPlanta({ vivo }: { vivo: Record<string, any> | null }) {
  const al = alarmasDesdeVivo(vivo as any)
  if (!al.length) return null
  return <div className="d3c-card rounded-md border border-l-[3px] border-red-200 border-l-red-600 bg-red-50 px-2 py-1 text-[12px] font-medium text-red-700">Alarma en Indumix: {al.map((a) => a.texto).join(" · ")}</div>
}

/**
 * Qué cargas tuvieron intervención manual o un corte (Bautista, 23/12): {carga_id: detalle en una línea}. Lee los
 * eventos unidos a esas cargas y el agua extra; se vuelve a leer cuando cambian las cargas y cada 30 s.
 */
export function usarIntervenciones(ids: string[]): Record<string, string> {
  const clave = ids.join(",")
  const [out, setOut] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!clave) { setOut({}); return }
    let vivoE = true
    const leer = async () => {
      const sb = createClient()
      const lista = clave.split(",")
      const [ev, ag] = await Promise.all([
        sb.from("cargas_eventos").select("carga_id, tipo, at, detalle").in("carga_id", lista).in("tipo", [...TIPOS_INTERVENCION]),
        sb.from("cargas_agua_extra").select("carga_id, litros, at, despues_de_terminar, origen").in("carga_id", lista),
      ])
      if (!vivoE) return
      const r: Record<string, string> = {}
      for (const id of lista) {
        // Sin mostrar dos veces la misma agua (sistema + CAguaExt del reporte; M-4)
        const x = intervencionesDeCarga(((ev.data || []) as any[]).filter((e) => e.carga_id === id), aguaExtraSinDoble(((ag.data || []) as any[]).filter((a) => a.carga_id === id)).map((a) => ({ litros: Number(a.litros), at: a.at, despues_de_terminar: !!a.despues_de_terminar })))
        if (x.manual) r[id] = x.texto
      }
      setOut(r)
    }
    void leer()
    const t = setInterval(() => void leer(), 30_000)
    return () => { vivoE = false; clearInterval(t) }
  }, [clave])
  return out
}
