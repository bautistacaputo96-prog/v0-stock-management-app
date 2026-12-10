"use client"
/**
 * "NP con saldo" en Programación (sección 25, respuestas y precisión del 23/10): NP del sistema en Zomatik que quedaron
 * con m³ sin usar y sin pedido activo (pedido cancelado por lluvia, cambiado o finalizado con sobrante). Quedan
 * PENDIENTES todo el tiempo que haga falta, sin vencer, con desde cuándo, hasta que alguien toque:
 *   - Reprogramar: abre el formulario del pedido con esa NP (cliente, obra, fórmula y saldo precargados);
 *   - Devolver el saldo: sin despachos se vacía en Zomatik; con despachos hace falta una devolución (DEVOL) a mano.
 * Arriba, «NP sin programar» (08/12, docs/specs/2026-12-08-np-sin-programar.md, 6.2): las NP generadas sin pedido, en
 * cualquier estado, hasta que se usen o se devuelvan (Programar, Generar ahora, Anular, Devolver el saldo).
 */
import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { linkNp } from "@/lib/zomatik/web"
import { accionNpSinProgramar, cargarNpSaldos, decidirSaldoNp, revisarNp, type NpSaldo, type NpSinProgramar } from "@/lib/zomatik/np-cliente"
import { MSJ_SIN_PROGRAMAR, textoBombeoLista } from "@/lib/zomatik/sin-programar"
import { Input } from "@/components/ui/input"
import { usePermisos } from "@/lib/current-user"

const m3t = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 1 })
const dia = (s: string | null) => (s ? new Date(s.length === 10 ? `${s}T12:00:00Z` : s).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", timeZone: "America/Argentina/Buenos_Aires" }) : "—")
const hace = (s: string | null) => {
  if (!s) return ""
  const d = Math.floor((Date.now() - Date.parse(s)) / 86400_000)
  return d <= 0 ? "hoy" : d === 1 ? "hace 1 día" : `hace ${d} días`
}

export function NpSaldos({ visible, puedeCargar, plantId, onReprogramar, recargarCon, sinProgramar, onProgramar, onCambioSinProgramar }: {
  /** Alguna planta con la llave prendida */
  visible: boolean
  puedeCargar: boolean
  /** Filtro de planta de Programación ("all" = todas) */
  plantId: string
  onReprogramar: (np: NpSaldo) => void
  /** Cambia cuando se guardó o canceló un pedido (para volver a leer) */
  recargarCon?: unknown
  /** NP sin programar (null = falta la migración o no se pudo leer: la sección no aparece). */
  sinProgramar?: NpSinProgramar[] | null
  onProgramar?: (np: NpSinProgramar) => void
  /** Se anuló, se mandó a generar o a devolver una NP sin programar (para volver a leer). */
  onCambioSinProgramar?: () => void
}) {
  const [nps, setNps] = useState<NpSaldo[] | null>(null)
  const [trabajando, setTrabajando] = useState<string | null>(null)
  const [msg, setMsg] = useState<Record<string, string>>({})
  // "Ya la devolví": solo un gerencial, con motivo (por ejemplo, el número de la DEVOL)
  const { esGerencial } = usePermisos()
  const [cerrando, setCerrando] = useState<string | null>(null)
  const [motivo, setMotivo] = useState("")
  const cargar = useCallback(async () => setNps(await cargarNpSaldos()), [])
  useEffect(() => {
    if (visible) cargar()
  }, [visible, cargar, recargarCon])
  if (!visible) return null
  const lista = (nps || []).filter((x) => plantId === "all" || !x.plant_id || x.plant_id === plantId)
  const sp = (sinProgramar || []).filter((x) => plantId === "all" || !x.plant_id || x.plant_id === plantId)
  if (!lista.length && !sp.length) return null

  async function decidir(x: NpSaldo, d: "devolver" | "cerrada") {
    setTrabajando(x.id)
    const r = await decidirSaldoNp(x.id, d, d === "cerrada" ? motivo : undefined)
    if (r.ok && d === "cerrada") {
      setCerrando(null)
      setMotivo("")
    }
    setMsg((m) => ({ ...m, [x.id]: r.texto }))
    setTrabajando(null)
    cargar()
    onCambioSinProgramar?.()
  }

  async function accionSp(x: NpSinProgramar, a: "generar" | "anular") {
    if (a === "anular" && !window.confirm(MSJ_SIN_PROGRAMAR.anular_confirmar)) return
    setTrabajando(x.id)
    const r = await accionNpSinProgramar(x.id, a)
    setMsg((m) => ({ ...m, [x.id]: r.texto }))
    setTrabajando(null)
    onCambioSinProgramar?.()
  }

  async function revisarSp(x: NpSinProgramar, d: "otra" | "buena") {
    setTrabajando(x.id)
    const e = await revisarNp(x.id, d)
    setMsg((m) => ({ ...m, [x.id]: e || (d === "otra" ? "Se genera otra con los mismos datos." : "Queda esta.") }))
    setTrabajando(null)
    onCambioSinProgramar?.()
  }

  const estadoSp = (x: NpSinProgramar) =>
    x.estado === "ok" ? (x.saldo_decision === "devolver" ? ["Devolver", "bg-red-50 text-red-700"] : ["Lista", "bg-emerald-50 text-emerald-800"])
    : x.estado === "error" ? ["Con error", "bg-red-50 text-red-700"]
    : x.estado === "revisar" ? ["Revisar", "bg-red-50 text-red-700"]
    : ["Generando", "bg-sky-50 text-sky-800"]

  return (
    <div className="space-y-2">
    {sp.length > 0 && (
      <div className="rounded-md border px-3 py-2">
        <div className="mb-1 flex items-center gap-2">
          <h3 className="text-sm font-semibold">{MSJ_SIN_PROGRAMAR.seccion(sp.length)}</h3>
        </div>
        <div className="divide-y text-xs">
          {sp.map((x) => {
            const [txt, clase] = estadoSp(x)
            const usada = x.estado === "ok" && x.comprometido > 0.001
            return (
              <div key={x.id} className="flex flex-wrap items-center gap-2 py-1">
                <span className={cn("rounded px-1", clase)}>{txt}</span>
                {x.numero && <span className="font-medium tabular-nums">{x.numero}</span>}
                <span className="min-w-0 flex-1 truncate">
                  {x.cliente || ""}{x.obra ? ` · ${x.obra}` : ""} · {x.formula || ""} ·{" "}
                  {x.estado === "ok"
                    ? <><b className="tabular-nums">{m3t(x.libre)} m³</b> libres de {m3t(x.m3)}{usada ? ` (${MSJ_SIN_PROGRAMAR.parte})` : ""}</>
                    : <b className="tabular-nums">{m3t(x.m3)} m³</b>}
                  {/* El bombeo que lleva la NP (spec 2026-12-09), sin precio */}
                  {textoBombeoLista(x.sin_programar) ? ` · ${textoBombeoLista(x.sin_programar)}` : ""}
                  {" "}· {MSJ_SIN_PROGRAMAR.dias(x.desde)}
                  {x.estado === "pendiente" || x.estado === "generando" ? <span className="block text-muted-foreground">{MSJ_SIN_PROGRAMAR.generando}</span> : null}
                  {x.estado === "error" && <span className="block text-red-700">{MSJ_SIN_PROGRAMAR.con_error(x.mensaje)}</span>}
                  {x.estado === "revisar" && <span className="block text-red-700">{x.mensaje}</span>}
                  {(msg[x.id] || (x.estado === "ok" && x.saldo_mensaje)) && <span className="block text-muted-foreground">{msg[x.id] || x.saldo_mensaje}</span>}
                </span>
                {linkNp(x.zomatik_codigo) && <a className="underline" href={linkNp(x.zomatik_codigo)!} target="_blank" rel="noreferrer">Ver en Zomatik</a>}
                {puedeCargar && x.estado === "ok" && x.saldo_decision !== "devolver" && (
                  <>
                    {x.libre > 0.001 && onProgramar && <Button size="sm" className="h-6 px-2 text-[11px]" disabled={!!trabajando} onClick={() => onProgramar(x)}>{MSJ_SIN_PROGRAMAR.programar}</Button>}
                    {!x.con_pedido_activo && <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!!trabajando} onClick={() => decidir(x, "devolver")}>Devolver el saldo</Button>}
                  </>
                )}
                {x.estado === "ok" && x.saldo_decision === "devolver" && esGerencial && (cerrando === x.id
                  ? (
                    <span className="flex items-center gap-1">
                      <Input className="h-6 w-44 text-[11px]" placeholder="Cómo (n.º de DEVOL…)" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
                      <Button size="sm" className="h-6 px-2 text-[11px]" disabled={!!trabajando || motivo.trim().length < 5} onClick={() => decidir(x, "cerrada")}>Confirmar</Button>
                      <Button size="sm" variant="ghost" className="h-6 px-1 text-[11px]" onClick={() => setCerrando(null)}>✕</Button>
                    </span>
                  )
                  : <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!!trabajando} onClick={() => { setCerrando(x.id); setMotivo("") }}>Ya la devolví</Button>)}
                {puedeCargar && x.estado === "error" && <Button size="sm" className="h-6 px-2 text-[11px]" disabled={!!trabajando} onClick={() => accionSp(x, "generar")}>Generar ahora</Button>}
                {puedeCargar && x.anulable && <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!!trabajando} onClick={() => accionSp(x, "anular")}>{MSJ_SIN_PROGRAMAR.anular}</Button>}
                {/* Para revisar (D15): un gerencial genera otra con los mismos datos o deja esta */}
                {x.estado === "revisar" && esGerencial && (
                  <>
                    <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!!trabajando} onClick={() => revisarSp(x, "otra")}>Generar otra</Button>
                    <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!!trabajando} onClick={() => revisarSp(x, "buena")}>Dejar esta</Button>
                  </>
                )}
              </div>
            )
          })}
        </div>
      </div>
    )}
    {lista.length > 0 && (
    <div className="rounded-md border px-3 py-2">
      <div className="mb-1 flex items-center gap-2">
        <h3 className="text-sm font-semibold">NP con saldo</h3>
        <span className="text-xs text-muted-foreground">{lista.length} pendiente{lista.length === 1 ? "" : "s"} · quedan hasta que se reprogramen o se devuelvan</span>
      </div>
      <div className="divide-y text-xs">
        {lista.map((x) => (
          <div key={x.id} className="flex flex-wrap items-center gap-2 py-1">
            <span className={cn("rounded px-1", x.saldo_decision === "devolver" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800")}>{x.saldo_decision === "devolver" ? "Devolver" : "Pendiente"}</span>
            <span className="font-medium tabular-nums">{x.numero || "NP"}{x.traida && <span className="font-normal text-muted-foreground"> · de Zomatik</span>}</span>
            <span className="min-w-0 flex-1 truncate">
              {x.cliente || ""}{x.obra ? ` · ${x.obra}` : ""} · {x.formula || ""} · <b className="tabular-nums">{m3t(x.libre)} m³</b> de {m3t(x.m3)} · desde el {dia(x.pendiente_desde)} ({hace(x.pendiente_desde)})
              {(msg[x.id] || x.saldo_mensaje) && <span className="block text-muted-foreground">{msg[x.id] || x.saldo_mensaje}</span>}
            </span>
            {linkNp(x.zomatik_codigo) && <a className="underline" href={linkNp(x.zomatik_codigo)!} target="_blank" rel="noreferrer">Ver en Zomatik</a>}
            {puedeCargar && (
              <>
                <Button size="sm" className="h-6 px-2 text-[11px]" disabled={!!trabajando} onClick={() => onReprogramar(x)}>Reprogramar</Button>
                {x.saldo_decision === "devolver"
                  ? esGerencial && (cerrando === x.id
                      ? (
                        <span className="flex items-center gap-1">
                          <Input className="h-6 w-44 text-[11px]" placeholder="Cómo (n.º de DEVOL…)" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
                          <Button size="sm" className="h-6 px-2 text-[11px]" disabled={!!trabajando || motivo.trim().length < 5} onClick={() => decidir(x, "cerrada")}>Confirmar</Button>
                          <Button size="sm" variant="ghost" className="h-6 px-1 text-[11px]" onClick={() => setCerrando(null)}>✕</Button>
                        </span>
                      )
                      : <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!!trabajando} onClick={() => { setCerrando(x.id); setMotivo("") }}>Ya la devolví</Button>)
                  : <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!!trabajando} onClick={() => decidir(x, "devolver")}>Devolver el saldo</Button>}
              </>
            )}
          </div>
        ))}
      </div>
    </div>
    )}
    </div>
  )
}
