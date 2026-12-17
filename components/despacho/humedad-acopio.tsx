"use client"

/**
 * Humedad del acopio (Arena Fina), una vez por día. La usan el Despacho y la pantalla de siempre
 * (components/plantista-view.tsx): solo le aparece a quien carga materia prima.
 *
 * 17/12/2026 (Bautista): se mide siempre con la muestra. La muestra húmeda viene puesta en 500 g (se puede cambiar) y
 * el plantista escribe el peso de la muestra seca en gramos; la humedad sale al instante:
 *   (húmedo − seco) / seco × 100.
 * El cartel aparece una sola vez por día a cada persona: no vuelve si ya se cargó la humedad de la planta o si esa
 * persona tocó «Omitir» (o lo cerró) hoy; cada «Omitir» queda en Actividad con quién y cuándo. Que lo omita uno no se
 * lo saca a los demás. Mientras falte la humedad, queda un botón chico «Falta la humedad de hoy» para cargarla.
 */
import { useEffect, useState } from "react"
import { format } from "date-fns"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { currentUserName } from "@/lib/current-user"
import { logActivity } from "@/lib/activity-log"
import { PESO_MUESTRA_HUMEDA, humedadDeMuestra } from "@/lib/ingresos/muestras"

type Fila = { humedo: string; seco: string }
type Material = { id: string; name: string; stockpile_humidity: number | null }

const num = (s: string) => parseFloat(String(s).replace(",", "."))

export function HumedadAcopio({ plantId, habilitado }: { plantId: string; habilitado: boolean }) {
  const { toast } = useToast()
  const [materiales, setMateriales] = useState<Material[]>([])
  const [abierto, setAbierto] = useState(false)
  const [revisada, setRevisada] = useState<Record<string, boolean>>({})
  const [form, setForm] = useState<Record<string, Fila>>({})
  const [guardando, setGuardando] = useState(false)
  // Falta la humedad de hoy (aunque el cartel esté cerrado): deja el botón para cargarla
  const [pendiente, setPendiente] = useState(false)

  useEffect(() => {
    if (!habilitado || !plantId || revisada[plantId]) return
    let vivo = true
    ;(async () => {
      const sb = createClient()
      const hoy = format(new Date(), "yyyy-MM-dd")
      const { data: mats } = await sb.from("materials").select("id, name, stockpile_humidity").eq("plant_id", plantId).ilike("name", "arena fina").order("name")
      if (!vivo) return
      if (!mats?.length) { setRevisada((r) => ({ ...r, [plantId]: true })); return }
      const [{ data: logs }, { data: omitidos }] = await Promise.all([
        sb.from("daily_stockpile_humidity").select("material_id").eq("reading_date", hoy).eq("plant_id", plantId).in("material_id", mats.map((m: any) => m.id)),
        // Una vez por día a cada persona: si hoy esta persona ya tocó «Omitir» en esta planta, no se le vuelve a abrir
        sb.from("activity_log").select("id").eq("entity", "humedad").eq("action", "omitir").eq("plant_id", plantId).eq("user_name", currentUserName()).gte("created_at", `${hoy}T00:00:00-03:00`).limit(1),
      ])
      if (!vivo) return
      setRevisada((r) => ({ ...r, [plantId]: true }))
      const hechos = new Set((logs || []).map((l: any) => l.material_id))
      const faltan = (mats as Material[]).filter((m) => !hechos.has(m.id))
      if (!faltan.length) return
      setMateriales(faltan)
      setForm(Object.fromEntries(faltan.map((m) => [m.id, { humedo: String(PESO_MUESTRA_HUMEDA), seco: "" }])))
      setPendiente(true)
      if (!(omitidos || []).length) setAbierto(true)
    })()
    return () => { vivo = false }
  }, [plantId, habilitado]) // eslint-disable-line react-hooks/exhaustive-deps

  async function guardar() {
    if (!habilitado) return
    // Primero se controlan todas; si una no sirve, no se guarda ninguna
    const calculos: { m: Material; f: Fila; humedad: number }[] = []
    for (const m of materiales) {
      const f = form[m.id]
      const r = humedadDeMuestra(f.humedo, f.seco)
      if ("error" in r) { toast({ title: r.error, description: m.name, variant: "destructive" }); return }
      calculos.push({ m, f, humedad: r.humedad })
    }
    setGuardando(true)
    const sb = createClient()
    const hoy = format(new Date(), "yyyy-MM-dd")
    try {
      for (const { m, f, humedad } of calculos) {
        // Una lectura por material, planta y día; el trigger la copia a materials.stockpile_humidity
        const { error } = await sb.from("daily_stockpile_humidity").upsert({
          material_id: m.id, plant_id: plantId, reading_date: hoy, humidity_percent: humedad,
          wet_weight_grams: num(f.humedo), dry_weight_grams: num(f.seco),
          recorded_by: currentUserName(),
        }, { onConflict: "plant_id,material_id,reading_date" })
        if (error) throw error
        logActivity({ action: "crear", entity: "humedad", entityId: m.id, reference: m.name, plantId, details: { Material: m.name, "Muestra húmeda (g)": num(f.humedo), "Muestra seca (g)": num(f.seco), "Humedad (%)": Math.round(humedad * 100) / 100, Fecha: hoy } })
      }
      toast({ title: "Humedad registrada", description: calculos.map((c) => `${c.m.name}: ${c.humedad.toFixed(2)} %`).join(" · ") })
      setPendiente(false)
      setAbierto(false)
    } catch (e: any) {
      toast({ title: "Error", description: `No se pudo guardar la humedad${e?.message ? `: ${e.message}` : ""}`, variant: "destructive" })
    } finally {
      setGuardando(false)
    }
  }

  function omitir() {
    const hoy = format(new Date(), "yyyy-MM-dd")
    for (const m of materiales) {
      logActivity({ action: "omitir", entity: "humedad", entityId: m.id, reference: m.name, plantId, details: { Material: m.name, Fecha: hoy, Detalle: "Omitió la humedad del día" } })
    }
    setAbierto(false)
  }

  return (
    <>
    {pendiente && !abierto && habilitado && (
      <Button type="button" size="sm" variant="outline" onClick={() => setAbierto(true)}
        className="fixed bottom-3 left-3 z-40 border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-600 dark:bg-amber-950 dark:text-amber-100">
        Falta la humedad de hoy · Cargar
      </Button>
    )}
    <Dialog open={abierto} onOpenChange={(v) => { if (!v) omitir() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Humedad del acopio · hoy</DialogTitle>
          <DialogDescription>Pesá la muestra seca y escribí cuánto pesa en gramos. Se pide una vez por día.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-4 overflow-y-auto py-2">
          {materiales.map((m) => {
            const f = form[m.id] || { humedo: String(PESO_MUESTRA_HUMEDA), seco: "" }
            const setF = (c: Partial<Fila>) => setForm((x) => ({ ...x, [m.id]: { ...f, ...c } }))
            const r = f.seco ? humedadDeMuestra(f.humedo, f.seco) : null
            return (
              <Card key={m.id}>
                <CardHeader className="py-3">
                  <CardTitle className="text-sm font-medium">{m.name}</CardTitle>
                  {m.stockpile_humidity != null && <p className="text-xs text-muted-foreground">Última humedad: {Number(m.stockpile_humidity).toFixed(2)} %</p>}
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs">Muestra húmeda (g)</Label>
                      <Input inputMode="decimal" value={f.humedo} onChange={(e) => setF({ humedo: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Muestra seca (g)</Label>
                      <Input inputMode="decimal" autoFocus placeholder="Ej: 485" value={f.seco} onChange={(e) => setF({ seco: e.target.value })} />
                    </div>
                  </div>
                  {r && ("error" in r
                    ? <p className="text-sm text-red-600">{r.error}</p>
                    : <p className="text-base font-semibold text-primary">Humedad: {r.humedad.toFixed(2)} %</p>)}
                </CardContent>
              </Card>
            )
          })}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={omitir} title="Queda registrado en Actividad">Omitir hoy</Button>
          <Button onClick={guardar} disabled={guardando}>{guardando ? "Guardando..." : "Guardar humedad"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  )
}
