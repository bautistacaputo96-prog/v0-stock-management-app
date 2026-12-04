"use client"
/**
 * «Ver todo el saldo del cliente» (04/12/2026, docs/specs/2026-12-04-saldo-cliente.md 3.4): el reporte PEND ENT DET de
 * Zomatik del cliente, cada NP con su estado para el pedido. Una línea por NP, de ancho fijo:
 *   ✔ sirve / ya en el sistema / mismo hormigón de la otra planta («Es de Canning (mismo hormigón)»): se pueden usar;
 *   – el resto (otro hormigón, otra planta, solo bombeo, remitos de antes sin activar, NP2 contra R…), solo se muestra.
 * «Usar todo el saldo» trae DE A UNA las que sirven y no están en el sistema (el traer de siempre, con sus controles) y
 * deja elegida la más vieja: al guardar, el servidor usa todas en orden y hace NP nueva solo por el resto. Tocar una línea
 * ✔ = «Usar esta primero». «No usar» la saca (con motivo si ya está en el sistema). Sin montos (el reporte no los trae).
 */
import { useEffect, useRef, useState } from "react"
import { Input } from "@/components/ui/input"
import { cargarSaldoCliente, traerNpDeZomatik, type RespuestaSaldoCliente } from "@/lib/zomatik/np-cliente"
import { MSJ_SALDO, type NpSaldoCliente } from "@/lib/zomatik/saldo-cliente"
import { lineaRepartoSaldo } from "@/lib/zomatik/np"
import { MOTIVO_DESCARTE_MAX, motivoDescarteValido } from "@/lib/zomatik/np-aviso-saldo"

const hora = (iso: string) => new Date(iso).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Buenos_Aires" })
const diaMes = (f: string | null) => (f ? `${f.slice(8, 10)}/${f.slice(5, 7)}` : "")
const corto = (n: string) => n.replace(/^(NP2?) 0001-0000/, "$1 …")

export function NpSaldoCliente({ clientId, clienteNombre, formulaId, plantId, remito, m3, deshabilitado, precio, onUsar, onDescartar, onCerrar }: {
  clientId: string
  clienteNombre?: string | null
  formulaId: string
  plantId?: string
  remito?: string | null
  /** m³ del pedido (para «Toma … de N NP y … van en una NP nueva») */
  m3: number
  deshabilitado?: boolean
  /** Con precios_np.editar: «Precio: en Zomatik» (el reporte no trae precios). */
  precio?: boolean
  /** Deja elegida la NP (la primera que se usa) y, sin R/X en el pedido, el de esa NP. */
  onUsar: (npId: string, remito: "R" | "X") => void
  /** «No usar» de NP ya en el sistema, con el motivo (va al descarte del pedido). */
  onDescartar: (npIds: string[], numeros: string[], motivo: string) => void
  onCerrar: () => void
}) {
  const [resp, setResp] = useState<RespuestaSaldoCliente | null>(null)
  const [vuelta, setVuelta] = useState(0)
  const [trayendo, setTrayendo] = useState<string | null>(null)
  const [errores, setErrores] = useState<Record<string, string>>({})
  // Las traídas en esta pantalla: número → id en el sistema
  const [traidas, setTraidas] = useState<Record<string, string>>({})
  const [fuera, setFuera] = useState<Set<string>>(new Set())
  const [motivo, setMotivo] = useState("")
  const [descartado, setDescartado] = useState<string | null>(null)
  // El R/X del pedido al leer: si lo pone «Usar» (el de la NP), no se vuelve a leer Zomatik por eso
  const remitoRef = useRef(remito)
  remitoRef.current = remito

  useEffect(() => {
    let vivo = true
    setResp(null)
    setErrores({})
    setTraidas({})
    setFuera(new Set())
    setDescartado(null)
    cargarSaldoCliente({ clientId, plantId: formulaId ? plantId : null, formulaId: formulaId || null, remito: remitoRef.current || null }).then((r) => vivo && setResp(r))
    return () => {
      vivo = false
    }
  }, [clientId, formulaId, plantId, vuelta])

  const caja = "space-y-1 rounded-md border border-border bg-muted/30 px-2 py-1.5 text-xs"
  if (!resp) return <div className={caja}><p className="text-muted-foreground">{MSJ_SALDO.buscando}</p></div>
  if (!resp.ok) {
    return (
      <div className={caja}>
        <p className="text-amber-700">{resp.error}</p>
        <div className="flex gap-1.5">
          <button type="button" className="rounded border bg-white px-2 py-0.5" onClick={() => setVuelta((v) => v + 1)}>Probar de nuevo</button>
          <button type="button" className="rounded border bg-white px-2 py-0.5" onClick={onCerrar}>Cerrar</button>
        </div>
      </div>
    )
  }

  const idDe = (x: NpSaldoCliente) => x.np_id || traidas[x.numero] || null
  // Sin R/X en el pedido: el de la primera que se puede usar (nunca NP y NP2 juntas, como el servidor)
  const remitoUsar = remito === "R" || remito === "X" ? remito : resp.nps.find((x) => x.usable && !fuera.has(x.numero))?.remito ?? null
  const usables = resp.nps.filter((x) => x.usable && !fuera.has(x.numero) && (!remitoUsar || x.remito === remitoUsar))
  const aTraer = usables.filter((x) => !idDe(x))
  const totalUsable = usables.reduce((s, x) => s + Number(x.libre ?? x.pendiente ?? 0), 0)
  const linea = formulaId && usables.length ? lineaRepartoSaldo(m3, usables.map((x) => ({ numero: x.numero, libre: Number(x.libre ?? x.pendiente ?? 0) }))) : null
  // «No usar» de una NP del sistema (o traída desde este panel): va al descarte del pedido, con motivo
  const fueraEnSistema = resp.nps.filter((x) => fuera.has(x.numero) && idDe(x))
  const ocupado = !!trayendo || !!deshabilitado

  /** Trae una NP (si no está en el sistema) y devuelve su id, o null si no se pudo (el error queda en su línea). */
  async function traer(x: NpSaldoCliente, i: number, n: number): Promise<string | null> {
    const ya = idDe(x)
    if (ya) return ya
    setTrayendo(MSJ_SALDO.trayendo(x.numero, i, n))
    const r = await traerNpDeZomatik({ numero: x.numero, plantId: x.plant_id, clientId, formulaId: x.formula_id, remito: remito || null })
    if (!r.ok) {
      setErrores((e) => ({ ...e, [x.numero]: r.error }))
      return null
    }
    setTraidas((t) => ({ ...t, [x.numero]: r.np.id }))
    return r.np.id
  }

  async function usarTodo() {
    if (ocupado) return
    setErrores({})
    const ids: Record<string, string> = {}
    let i = 0
    for (const x of usables) {
      if (!idDe(x)) i++
      const id = await traer(x, i, aTraer.length)
      if (id) ids[x.numero] = id
    }
    setTrayendo(null)
    // La primera que se usa: la más vieja del mismo hormigón (las equivalentes, después)
    const primera = usables.find((x) => ids[x.numero] && !x.equivalente) || usables.find((x) => ids[x.numero])
    if (primera) onUsar(ids[primera.numero], primera.remito)
  }

  async function usarPrimero(x: NpSaldoCliente) {
    if (ocupado) return
    setErrores((e) => ({ ...e, [x.numero]: "" }))
    const id = await traer(x, 1, 1)
    setTrayendo(null)
    if (id) onUsar(id, x.remito)
  }

  function alternarFuera(x: NpSaldoCliente) {
    setDescartado(null)
    setFuera((f) => {
      const n = new Set(f)
      if (n.has(x.numero)) n.delete(x.numero)
      else n.add(x.numero)
      return n
    })
  }

  return (
    <div className={caja}>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 font-medium">{MSJ_SALDO.titulo(clienteNombre || resp.cliente)}</span>
        <span className="text-muted-foreground">leído {hora(resp.leido)}</span>
        <button type="button" className="rounded border bg-white px-1.5 py-0.5" disabled={ocupado} onClick={() => setVuelta((v) => v + 1)}>Leer de nuevo</button>
        <button type="button" className="rounded border bg-white px-1.5 py-0.5" onClick={onCerrar}>Cerrar</button>
      </div>
      {!resp.nps.length && <p className="text-muted-foreground">{MSJ_SALDO.vacio}</p>}
      {!formulaId && resp.nps.length > 0 && <p className="text-amber-700">{MSJ_SALDO.sin_formula}</p>}
      {resp.nps.map((x) => {
        const quitada = fuera.has(x.numero)
        const id = idDe(x)
        return (
          <div key={x.numero} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <button
              type="button"
              disabled={!x.usable || quitada || ocupado || !formulaId}
              title={x.usable ? "Usar esta primero" : undefined}
              onClick={() => usarPrimero(x)}
              className={x.usable && !quitada ? "flex min-w-0 flex-1 items-center gap-2 rounded px-1 text-left hover:bg-muted/60" : "flex min-w-0 flex-1 items-center gap-2 px-1 text-left text-muted-foreground"}
            >
              <span className={x.usable && !quitada ? "w-3 text-green-700" : "w-3"}>{x.usable && !quitada ? "✔" : "–"}</span>
              <span className="w-28 shrink-0 font-medium tabular-nums">{corto(x.numero)}</span>
              <span className="w-10 shrink-0 tabular-nums">{diaMes(x.fecha)}</span>
              <span className="w-40 shrink-0 truncate">{x.articulo || ""}</span>
              <span className={quitada ? "min-w-0 flex-1 line-through" : x.equivalente ? "min-w-0 flex-1 text-blue-800" : "min-w-0 flex-1"}>{x.texto}{id && !x.np_id ? " · traída" : ""}</span>
            </button>
            {x.usable && !deshabilitado && formulaId && (
              <button type="button" disabled={ocupado} className="rounded border bg-white px-1.5 py-0.5" onClick={() => alternarFuera(x)}>{quitada ? "Usar" : MSJ_SALDO.no_usar}</button>
            )}
            {errores[x.numero] && <span className="w-full pl-5 text-red-700">{errores[x.numero]}</span>}
          </div>
        )
      })}
      {precio && resp.nps.some((x) => x.usable) && <p className="text-muted-foreground">{MSJ_SALDO.precio}</p>}
      {fueraEnSistema.length > 0 && !descartado && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Input value={motivo} maxLength={MOTIVO_DESCARTE_MAX} disabled={ocupado} onChange={(e) => setMotivo(e.target.value)} placeholder={MSJ_SALDO.motivo} className="h-7 w-72 max-w-full bg-white text-xs" />
          <button
            type="button"
            disabled={ocupado || !motivoDescarteValido(motivo)}
            className="rounded border bg-white px-2 py-0.5 font-medium disabled:opacity-50"
            onClick={() => {
              onDescartar(fueraEnSistema.map((x) => idDe(x)!), fueraEnSistema.map((x) => x.numero), motivo.trim())
              setDescartado(motivo.trim())
            }}
          >
            Confirmar
          </button>
        </div>
      )}
      {descartado && <p className="text-muted-foreground">No se usa{fueraEnSistema.length > 1 ? "n" : ""}: {fueraEnSistema.map((x) => corto(x.numero)).join(", ")}. Motivo: {descartado}</p>}
      {formulaId && usables.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={ocupado} className="rounded border border-primary bg-white px-2 py-0.5 font-medium disabled:opacity-50" onClick={usarTodo}>
            {MSJ_SALDO.usar_todo(totalUsable)}
          </button>
          {trayendo && <span className="text-muted-foreground">{trayendo}</span>}
        </div>
      )}
      {linea && <p>{linea}</p>}
      {formulaId && usables.length > 0 && !linea && m3 > 0 && totalUsable + 0.001 >= m3 && <p>{MSJ_SALDO.alcanza}</p>}
    </div>
  )
}
