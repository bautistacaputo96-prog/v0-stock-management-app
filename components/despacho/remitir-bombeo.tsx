"use client"

/**
 * «🛻 Remitir bombeo» (docs/specs/2026-12-08-remitir-bombeo.md, 1.b): lee la NP en Zomatik y propone por día los m³
 * bombeados, la bomba y el superfluidificante (editables, nunca más de lo que queda). Confirmar crea el remito aparte del
 * hormigón, sin OF; lo hace el robot. Abajo, los remitos del bombeo del pedido con «Reintentar» y, para un gerencial,
 * «Ya está remitido a mano» y «Anular». Nunca habla con Zomatik: todo pasa por /api/zomatik/servicios.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { CampoMotivo, motivoValido } from "@/components/motivo"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"
import { MSJ_SERVICIOS, cantidadTxt, decimalesDe, esBomba, nombreServicio, validarServicios } from "@/lib/zomatik/remito-servicios"
import type { ServicioEstado } from "@/lib/zomatik/z1-cliente"
import type { PedidoT } from "./tipos"

type NpLeida = {
  np_codigo: number; numero: string; enReporte: boolean; renglones: { codigo: number; nombre: string; pendiente: number }[]; dobles: string[]
  remitos_vistos: string[]; bloqueados?: string[]; propuesta: Record<string, Record<string, number>>
}
type Lectura = { ok: true; dias: { dia: string; m3: number }[]; nps: NpLeida[]; filas: ServicioEstado[]; hoy: string }

const ddmm = (dia: string | null) => (dia ? `${dia.slice(8, 10)}/${dia.slice(5, 7)}` : "todo el pedido")
const cerradoDia = (filas: ServicioEstado[], np: number, dia: string) => filas.some((f) => f.np_codigo === np && f.dia === dia && ["ok", "a_mano", "no_va", "pendiente", "generando"].includes(f.estado))

async function postear(body: Record<string, unknown>): Promise<{ ok: boolean; error?: string; motivo?: string }> {
  try {
    const r = await fetch("/api/zomatik/servicios", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    return r.ok ? { ok: true } : { ok: false, error: j?.error || `Error ${r.status}`, motivo: j?.motivo }
  } catch {
    return { ok: false, error: "Sin conexión" }
  }
}

export function RemitirBombeo({ pedido, numero, gerencial, onClose, onCambio }: {
  pedido: PedidoT | null
  /** número del pedido en el día */
  numero: number | null
  gerencial: boolean
  onClose: () => void
  /** Algo cambió (para recargar el estado de los remitos en Despacho) */
  onCambio: () => void
}) {
  const { toast } = useToast()
  const [lect, setLect] = useState<Lectura | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [npSel, setNpSel] = useState<number | null>(null)
  const [dia, setDia] = useState<string>("")
  const [fecha, setFecha] = useState<string>("")
  const [textos, setTextos] = useState<Record<string, string>>({})
  const [enviando, setEnviando] = useState(false)
  const [noVa, setNoVa] = useState(false)
  const [motivo, setMotivo] = useState("")
  // Acción de gerencial sobre una fila
  const [accion, setAccion] = useState<{ tipo: "a_mano" | "anular"; fila: ServicioEstado } | null>(null)
  const [numeroAMano, setNumeroAMano] = useState("")
  const [sinRemito, setSinRemito] = useState(false)

  const cargar = useCallback(async () => {
    if (!pedido) return
    setLect(null)
    setError(null)
    try {
      const r = await fetch(`/api/zomatik/servicios?pedido=${pedido.id}`, { cache: "no-store" })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j?.ok) return setError(j?.error || `Error ${r.status}`)
      setLect(j as Lectura)
    } catch {
      setError("Sin conexión")
    }
  }, [pedido])

  useEffect(() => {
    setNoVa(false)
    setMotivo("")
    setAccion(null)
    if (pedido) cargar()
  }, [pedido, cargar])

  const nps = useMemo(() => lect?.nps || [], [lect])
  const np = nps.find((x) => x.np_codigo === npSel) || null

  // Al leer: la NP (la primera con servicios pendientes) y el día (el primero sin remito del bombeo)
  useEffect(() => {
    if (!lect) return
    const n = lect.nps.find((x) => x.renglones.length) || lect.nps[0]
    if (!n) return
    setNpSel(n.np_codigo)
    const d = lect.dias.find((x) => !cerradoDia(lect.filas, n.np_codigo, x.dia)) || lect.dias[0]
    elegirDia(n, d?.dia || "")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lect])

  function elegirDia(n: NpLeida | null, d: string) {
    setDia(d)
    setFecha(d)
    const p = (n && d && n.propuesta[d]) || {}
    setTextos(Object.fromEntries((n?.renglones || []).map((r) => [String(r.codigo), cantidadTxt(p[String(r.codigo)] ?? 0, decimalesDe(r.codigo))])))
  }

  // Día bloqueado: el robot vio un remito que no hizo el sistema (puede ser este bombeo). Lo resuelve un gerencial abajo
  const bloqueado = !!np && !!dia && (np.bloqueados || []).includes(dia)
  const validacion = np ? validarServicios(np.renglones.map((r) => ({ codigo: r.codigo, nombre: r.nombre, texto: textos[String(r.codigo)] ?? "", pendiente: r.pendiente }))) : null

  async function confirmar() {
    if (!pedido || !np || bloqueado || !validacion?.ok || !dia || !fecha) return
    setEnviando(true)
    const r = await postear({
      accion: "crear", pedido_id: pedido.id, np_codigo: np.np_codigo, dia, fecha, remitos_vistos: np.remitos_vistos,
      renglones: np.renglones.map((x) => ({ codigo: x.codigo, cantidad: textos[String(x.codigo)] ?? "" })),
    })
    setEnviando(false)
    if (!r.ok) {
      toast({ title: "No se remitió el bombeo", description: r.error, variant: "destructive" })
      if (r.motivo === "np_cambio") cargar()
      return
    }
    toast({ title: MSJ_SERVICIOS.confirmado, description: "En unos segundos aparece el número." })
    onCambio()
    onClose()
  }

  async function hacerNoVa() {
    if (!pedido || !np || !dia || !motivoValido(motivo)) return
    setEnviando(true)
    const r = await postear({ accion: "no_va", pedido_id: pedido.id, np_codigo: np.np_codigo, dia, motivo: motivo.trim() })
    setEnviando(false)
    toast({ title: r.ok ? "Listo: no hay bombeo para remitir" : "No se pudo", description: r.error, variant: r.ok ? undefined : "destructive" })
    if (r.ok) {
      onCambio()
      onClose()
    }
  }

  async function reintentar(f: ServicioEstado) {
    setEnviando(true)
    const r = await postear({ accion: "reintentar", fila_id: f.id })
    setEnviando(false)
    toast({ title: r.ok ? MSJ_SERVICIOS.confirmado : "No se pudo", description: r.error, variant: r.ok ? undefined : "destructive" })
    if (r.ok) {
      onCambio()
      onClose()
    }
  }

  async function hacerAccion() {
    if (!accion || !motivoValido(motivo)) return
    setEnviando(true)
    const r = accion.tipo === "a_mano"
      ? await postear({ accion: "a_mano", fila_id: accion.fila.id, numero: numeroAMano.trim(), motivo: motivo.trim() })
      : await postear({ accion: "anular", fila_id: accion.fila.id, motivo: motivo.trim(), confirmado_sin_remito: sinRemito })
    setEnviando(false)
    toast({ title: r.ok ? "Listo" : "No se pudo", description: r.error, variant: r.ok ? undefined : "destructive" })
    if (r.ok) {
      setAccion(null)
      setMotivo("")
      onCambio()
      cargar()
    }
  }

  const titulo = `Remitir bombeo · Pedido ${numero ?? "—"}`
  return (
    <Dialog open={!!pedido} onOpenChange={(v) => !v && !enviando && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {titulo} <span className="cursor-help text-xs font-normal text-muted-foreground" title={MSJ_SERVICIOS.ayuda}>(?)</span>
          </DialogTitle>
          <DialogDescription>{pedido?.clients?.name} · {pedido?.construction_sites?.name}</DialogDescription>
        </DialogHeader>

        {!lect && !error && <p className="text-sm text-muted-foreground">{MSJ_SERVICIOS.leyendo}</p>}
        {error && (
          <div className="space-y-2">
            <p className="text-sm text-red-700">{error}</p>
            <Button variant="outline" className="h-10" onClick={cargar}>Probar de nuevo</Button>
          </div>
        )}

        {lect && !accion && (
          <div className="space-y-3 text-sm">
            {nps.length > 1 && (
              <div className="space-y-1">
                <Label htmlFor="bombeo-np">NP</Label>
                <select id="bombeo-np" className="h-10 w-full rounded-md border bg-background px-2" value={npSel ?? ""}
                  onChange={(e) => { const n = nps.find((x) => x.np_codigo === Number(e.target.value)) || null; setNpSel(n?.np_codigo ?? null); elegirDia(n, dia) }}>
                  {nps.map((x) => <option key={x.np_codigo} value={x.np_codigo}>{x.numero}{x.renglones.length ? "" : " (sin bombeo pendiente)"}</option>)}
                </select>
              </div>
            )}
            {np && nps.length === 1 && <div className="text-muted-foreground">{np.numero}</div>}

            {np && !np.renglones.length && <p className="text-amber-800">{MSJ_SERVICIOS.sin_bombeo}</p>}
            {np && np.dobles.length > 0 && <p className="text-amber-800">La NP trae {np.dobles.join(", ")} más de una vez: remitilo a mano en Zomatik.</p>}

            {np && np.renglones.length > 0 && (
              <>
                <div className="flex gap-2">
                  {lect.dias.length > 1 && (
                    <div className="flex-1 space-y-1">
                      <Label htmlFor="bombeo-dia">Día del bombeo</Label>
                      <select id="bombeo-dia" className="h-10 w-full rounded-md border bg-background px-2" value={dia} onChange={(e) => elegirDia(np, e.target.value)}>
                        {lect.dias.map((d) => (
                          <option key={d.dia} value={d.dia}>{ddmm(d.dia)} · {cantidadTxt(d.m3)} m³{(np.bloqueados || []).includes(d.dia) ? " · bloqueado (a mano)" : cerradoDia(lect.filas, np.np_codigo, d.dia) ? " · ya tiene remito" : ""}</option>
                        ))}
                      </select>
                    </div>
                  )}
                  {lect.dias.length === 1 && <div className="flex-1 self-end pb-2 text-muted-foreground">Día del bombeo: {ddmm(dia)} · {cantidadTxt(lect.dias[0].m3)} m³</div>}
                  <div className="w-40 space-y-1">
                    <Label htmlFor="bombeo-fecha">Fecha del remito</Label>
                    <Input id="bombeo-fecha" type="date" className="h-10" value={fecha} min={dia} max={lect.hoy} onChange={(e) => setFecha(e.target.value)} />
                  </div>
                </div>
                {bloqueado && <p className="text-red-700">{MSJ_SERVICIOS.bloqueado(ddmm(dia))}</p>}
                <div className="space-y-1.5">
                  {np.renglones.map((r) => {
                    const k = String(r.codigo)
                    const err = validacion && !validacion.ok ? validacion.errores[k] : undefined
                    return (
                      <div key={k}>
                        <div className="flex items-center gap-2">
                          <span className="flex-1">
                            {nombreServicio(r.codigo, r.nombre)}
                            {esBomba(r.codigo) && <span className="ml-1 cursor-help text-xs text-muted-foreground" title={MSJ_SERVICIOS.ayuda_bomba}>(?)</span>}
                          </span>
                          <Input className={cn("h-10 w-24 text-right tabular-nums", err && "border-red-500")} inputMode="decimal" value={textos[k] ?? ""} disabled={bloqueado}
                            onChange={(e) => setTextos((t) => ({ ...t, [k]: e.target.value }))} aria-label={nombreServicio(r.codigo, r.nombre)} />
                          <span className="w-24 text-xs text-muted-foreground">queda {cantidadTxt(r.pendiente, decimalesDe(r.codigo))}</span>
                        </div>
                        {err && <p className="text-xs text-red-700">{err}</p>}
                      </div>
                    )
                  })}
                  {validacion && !validacion.ok && validacion.general && <p className="text-xs text-red-700">{validacion.general}</p>}
                </div>
              </>
            )}

            {noVa && <CampoMotivo value={motivo} onChange={setMotivo} id="bombeo-no-va" ejemplo="Ej: la bomba la puso el cliente" />}

            {lect.filas.length > 0 && (
              <div className="space-y-1 border-t pt-2">
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Remitos del bombeo de este pedido</div>
                {lect.filas.map((f) => (
                  <div key={f.id} className="flex flex-wrap items-center gap-1 text-xs">
                    <span className="min-w-0 flex-1">
                      {ddmm(f.dia)} · {f.np_numero} · <span className={cn(f.estado === "ok" && "text-emerald-700", ["revisar", "error"].includes(f.estado) && "text-red-700")}>{MSJ_SERVICIOS.estado(f)}</span>
                    </span>
                    {f.reintentar && <Button size="sm" variant="outline" className="h-8" disabled={enviando} onClick={() => reintentar(f)}>Reintentar</Button>}
                    {gerencial && (["revisar", "error"].includes(f.estado) || f.bloquea) && (
                      <Button size="sm" variant="outline" className="h-8" disabled={enviando} onClick={() => { setMotivo(""); setNumeroAMano(""); setAccion({ tipo: "a_mano", fila: f }) }}>Ya está remitido a mano</Button>
                    )}
                    {gerencial && (["revisar", "error"].includes(f.estado) || f.bloquea) && (
                      <Button size="sm" variant="outline" className="h-8" disabled={enviando} onClick={() => { setMotivo(""); setSinRemito(false); setAccion({ tipo: "anular", fila: f }) }}>Anular</Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {lect && accion && (
          <div className="space-y-3 text-sm">
            <div className="font-medium">{accion.tipo === "a_mano" ? "Ya está remitido a mano" : "Anular (no se remite)"} · {ddmm(accion.fila.dia)} · {accion.fila.np_numero}</div>
            {accion.tipo === "a_mano" && (
              <div className="space-y-1">
                <Label htmlFor="bombeo-rm">Número del remito en Zomatik</Label>
                <Input id="bombeo-rm" className="h-10" value={numeroAMano} onChange={(e) => setNumeroAMano(e.target.value)} placeholder={accion.fila.np_numero.startsWith("NP2") ? "RM2 0099-00002761" : "RM 0001-00002261"} />
              </div>
            )}
            {accion.tipo === "anular" && accion.fila.en_duda && (
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1 h-4 w-4" checked={sinRemito} onChange={(e) => setSinRemito(e.target.checked)} />
                <span>{MSJ_SERVICIOS.confirmar_sin_remito(accion.fila.remito_numero || "")}</span>
              </label>
            )}
            <CampoMotivo value={motivo} onChange={setMotivo} id="bombeo-motivo" ejemplo={accion.tipo === "a_mano" ? "Ej: lo remitió administración" : "Ej: no se hizo, el remito no existe"} />
          </div>
        )}

        <DialogFooter className="gap-2">
          {accion ? (
            <>
              <Button className="h-11" variant="outline" disabled={enviando} onClick={() => setAccion(null)}>Volver</Button>
              <Button className="h-11" disabled={enviando || !motivoValido(motivo) || (accion.tipo === "a_mano" && !numeroAMano.trim()) || (accion.tipo === "anular" && accion.fila.en_duda && !sinRemito)} onClick={hacerAccion}>Confirmar</Button>
            </>
          ) : noVa ? (
            <>
              <Button className="h-11" variant="outline" disabled={enviando} onClick={() => setNoVa(false)}>Volver</Button>
              <Button className="h-11" disabled={enviando || !np || !motivoValido(motivo)} onClick={hacerNoVa}>Confirmar: {MSJ_SERVICIOS.no_hay.toLowerCase()}</Button>
            </>
          ) : (
            <>
              <Button className="h-11" variant="outline" disabled={enviando} onClick={onClose}>Cerrar</Button>
              {lect && np && dia && !bloqueado && <Button className="h-11" variant="outline" disabled={enviando} onClick={() => { setMotivo(""); setNoVa(true) }}>{MSJ_SERVICIOS.no_hay}</Button>}
              {lect && np && np.renglones.length > 0 && <Button className="h-11" disabled={enviando || bloqueado || !validacion?.ok || !fecha} onClick={confirmar}>Remitir en Zomatik</Button>}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
