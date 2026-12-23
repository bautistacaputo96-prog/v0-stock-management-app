"use client"

/**
 * Camión alquilado en el Despacho diario (23/12/2026): «+ Alquilado» en la columna Camiones pide la patente y la
 * empresa (opcional) y lo suma a los camiones (`mixers` con alquilado = sí, sin planta, como los de la flota). Desde ahí
 * se despacha igual que cualquier otro. «Devolver» lo saca de la lista (queda inactivo con su historia). Si se vuelve a
 * alquilar la misma patente, se reactiva la misma fila. Necesita la migración 202612231200_camion_alquilado.sql.
 */
import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { createClient } from "@/lib/supabase/client"
import { logActivity } from "@/lib/activity-log"
import { normalizarPatente } from "@/lib/carga/tipos"

const FALTA_SQL = "Falta correr en la base el SQL del camión alquilado (202612231200_camion_alquilado.sql)."

/** ¿El error es porque la base todavía no tiene las columnas nuevas? */
function faltaMigracion(e: { code?: string; message?: string } | null): boolean {
  return !!e && (e.code === "PGRST204" || e.code === "42703" || /alquilado|empresa/.test(e.message || ""))
}

export type ResultadoAlquilado = { ok: true; patente: string; reactivado: boolean } | { ok: false; error: string }

/** Suma (o reactiva) un camión alquilado. No toca camiones de la flota. */
export async function agregarAlquilado(patenteEscrita: string, empresaEscrita: string, capacidad: number, planta: string): Promise<ResultadoAlquilado> {
  // Se guarda sin guiones ni espacios, como las de la flota (AF431GU)
  const norm = normalizarPatente(patenteEscrita)
  const patente = norm
  const empresa = empresaEscrita.trim() || null
  if (norm.length < 5) return { ok: false, error: "Escribí la patente completa (ej. AB123CD)." }
  const m3 = Number.isFinite(capacidad) && capacidad > 0 && capacidad <= 15 ? capacidad : 8
  const sb = createClient()
  const { data: todos, error: eLeer } = await sb.from("mixers").select("*")
  if (eLeer) return { ok: false, error: eLeer.message }
  const ya = ((todos || []) as any[]).find((m) => normalizarPatente(m.license_plate) === norm)
  if (ya) {
    if (ya.alquilado === undefined) return { ok: false, error: FALTA_SQL }
    if (!ya.alquilado) return { ok: false, error: `${ya.license_plate} es un camión de la flota${ya.active ? " y ya está en la lista" : " dado de baja: activalo en Camiones"}.` }
    if (ya.active) return { ok: false, error: `${ya.license_plate} ya está en la lista de camiones.` }
    const { error } = await sb.from("mixers")
      .update({ active: true, status: "available", empresa, capacity_m3: m3, estado_desde: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", ya.id)
    if (error) return { ok: false, error: faltaMigracion(error) ? FALTA_SQL : error.message }
    logActivity({ action: "editar", entity: "camion", entityId: ya.id, reference: ya.license_plate, plantId: planta, details: { Alquilado: "devuelto → en uso otra vez", Empresa: empresa || "-", "Capacidad (m³)": m3, Origen: "Despacho diario" } })
    return { ok: true, patente: ya.license_plate, reactivado: true }
  }
  const { data, error } = await sb.from("mixers")
    .insert({ license_plate: patente, brand: null, plant_id: null, capacity_m3: m3, status: "available", active: true, alquilado: true, empresa })
    .select("id").single()
  if (error) return { ok: false, error: faltaMigracion(error) ? FALTA_SQL : error.code === "23505" ? `${patente} ya está cargado.` : error.message }
  logActivity({ action: "crear", entity: "camion", entityId: (data as any)?.id ?? null, reference: patente, plantId: planta, details: { Patente: patente, Alquilado: "sí", Empresa: empresa || "-", "Capacidad (m³)": m3, Origen: "Despacho diario" } })
  return { ok: true, patente, reactivado: false }
}

/** Saca el alquilado de la lista (inactivo). Si está en viaje, primero tiene que volver. */
export async function devolverAlquilado(id: string, patente: string, enViaje: boolean, planta: string): Promise<string | null> {
  if (enViaje) return `${patente} está en viaje: marcá «Volvió a planta» antes de devolverlo.`
  const sb = createClient()
  const { error } = await sb.from("mixers").update({ active: false, status: "available", updated_at: new Date().toISOString() }).eq("id", id).eq("alquilado", true)
  if (error) return faltaMigracion(error) ? FALTA_SQL : error.message
  logActivity({ action: "editar", entity: "camion", entityId: id, reference: patente, plantId: planta, details: { Alquilado: "en uso → devuelto (sale de la lista)", Origen: "Despacho diario" } })
  return null
}

export function AlquiladoDialog({ abierto, planta, onClose, onListo }: {
  abierto: boolean
  planta: string
  onClose: () => void
  onListo: (r: { patente: string; reactivado: boolean }) => void
}) {
  const [patente, setPatente] = useState("")
  const [empresa, setEmpresa] = useState("")
  const [m3, setM3] = useState("8")
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)
  useEffect(() => { if (abierto) { setPatente(""); setEmpresa(""); setM3("8"); setError(null) } }, [abierto])

  async function guardar() {
    setGuardando(true); setError(null)
    const r = await agregarAlquilado(patente, empresa, Number(m3.replace(",", ".")), planta)
    setGuardando(false)
    if (!r.ok) { setError(r.error); return }
    onListo({ patente: r.patente, reactivado: r.reactivado })
  }

  return (
    <Dialog open={abierto} onOpenChange={(v) => !v && !guardando && onClose()}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>Agregar camión alquilado</DialogTitle>
          <DialogDescription>Queda en la lista de camiones y se despacha como cualquier otro. Cuando termina, «Devolver» en sus opciones (⋮).</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!guardando && patente.trim()) guardar() }}>
          <div className="space-y-1.5">
            <Label htmlFor="alq-patente">Patente *</Label>
            <Input id="alq-patente" className="h-11 uppercase" autoFocus value={patente} onChange={(e) => setPatente(e.target.value.toUpperCase())} placeholder="AB123CD" />
          </div>
          <div className="grid grid-cols-[1fr_90px] gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="alq-empresa">Empresa (opcional)</Label>
              <Input id="alq-empresa" className="h-11" value={empresa} onChange={(e) => setEmpresa(e.target.value)} placeholder="De quién es" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="alq-m3">m³</Label>
              <Input id="alq-m3" className="h-11" inputMode="decimal" value={m3} onChange={(e) => setM3(e.target.value)} />
            </div>
          </div>
          {error && <p className="rounded-md bg-red-50 px-2.5 py-2 text-[13px] text-red-800">{error}</p>}
          <DialogFooter className="gap-2">
            <Button type="button" className="h-11" variant="outline" onClick={onClose} disabled={guardando}>Cancelar</Button>
            <Button type="submit" className="h-11" disabled={guardando || !patente.trim()}>
              {guardando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Agregar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
