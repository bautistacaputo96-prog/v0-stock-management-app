"use client"
/**
 * "NP con saldo" en Programación (sección 25, respuestas y precisión del 23/10): NP del sistema en Zomatik que quedaron
 * con m³ sin usar y sin pedido activo (pedido cancelado por lluvia, cambiado o finalizado con sobrante). Quedan
 * PENDIENTES todo el tiempo que haga falta, sin vencer, con desde cuándo, hasta que alguien toque:
 *   - Reprogramar: abre el formulario del pedido con esa NP (cliente, obra, fórmula y saldo precargados);
 *   - Devolver el saldo: sin despachos se vacía en Zomatik; con despachos hace falta una devolución (DEVOL) a mano.
 * Arriba, «NP sin programar» (08/12, docs/specs/2026-12-08-np-sin-programar.md, 6.2): las NP generadas sin pedido, en
 * cualquier estado, hasta que se usen o se devuelvan (Programar, Generar ahora, Anular, Devolver el saldo).
 * Presentación (14/12, docs/specs/2026-12-14-programacion-filas-zomatik.md): la fila común de `fila-saldo.tsx`, con un
 * botón a la vista y el resto en «⋯» (mismas condiciones y handlers de antes).
 */
import { useCallback, useEffect, useState } from "react"
import { FileClock, FilePlus2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { linkNp } from "@/lib/zomatik/web"
import { accionNpSinProgramar, cargarNpSaldos, decidirSaldoNp, revisarNp, type NpSaldo, type NpSinProgramar } from "@/lib/zomatik/np-cliente"
import { MSJ_SIN_PROGRAMAR, diasSinProgramar, textoBombeoLista } from "@/lib/zomatik/sin-programar"
import { Input } from "@/components/ui/input"
import { usePermisos } from "@/lib/current-user"
import { FilaSaldo, SeccionSaldo, m3t, numeroCortoNp, type AccionFila, type Tono } from "@/components/zomatik/fila-saldo"

const dia = (s: string | null) => (s ? new Date(s.length === 10 ? `${s}T12:00:00Z` : s).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", timeZone: "America/Argentina/Buenos_Aires" }) : "—")
const hace = (s: string | null) => {
  if (!s) return ""
  const d = Math.floor((Date.now() - Date.parse(s)) / 86400_000)
  return d <= 0 ? "hoy" : d === 1 ? "hace 1 día" : `hace ${d} días`
}
const haceDias = (n: number) => (n === 0 ? "hoy" : n === 1 ? "hace 1 día" : `hace ${n} días`)
/** m³ usados sobre el total, en % (para la barra). */
const usadoPct = (x: { m3: number; libre: number }) => (Number(x.m3) > 0 ? ((Number(x.m3) - Number(x.libre)) / Number(x.m3)) * 100 : 0)

/** Lo que muestra el resumen de arriba de Programación (con el mismo filtro de planta que las secciones). */
export type ResumenNp = { sinProgramar: number; sinProgramarLibres: number; conSaldo: number; conSaldoM3: number }

export function NpSaldos({ visible, puedeCargar, plantId, onReprogramar, recargarCon, sinProgramar, onProgramar, onCambioSinProgramar, onResumen }: {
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
  /** Cuántas hay y cuántos m³ (para el resumen de arriba). */
  onResumen?: (r: ResumenNp) => void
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
  const lista = (nps || []).filter((x) => plantId === "all" || !x.plant_id || x.plant_id === plantId)
  const sp = (sinProgramar || []).filter((x) => plantId === "all" || !x.plant_id || x.plant_id === plantId)
  // Resumen de arriba: N sin programar · m³ libres de las que están en Zomatik; N con saldo · m³ libres
  const rSp = visible ? sp.length : 0
  const rSpLibres = visible ? sp.reduce((t, x) => t + (x.estado === "ok" ? Number(x.libre) || 0 : 0), 0) : 0
  const rCs = visible ? lista.length : 0
  const rCsM3 = visible ? lista.reduce((t, x) => t + (Number(x.libre) || 0), 0) : 0
  useEffect(() => {
    onResumen?.({ sinProgramar: rSp, sinProgramarLibres: rSpLibres, conSaldo: rCs, conSaldoM3: rCsM3 })
  }, [onResumen, rSp, rSpLibres, rCs, rCsM3])
  if (!visible) return null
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

  const estadoSp = (x: NpSinProgramar): [string, Tono] =>
    x.estado === "ok"
      ? (x.saldo_decision === "devolver" ? ["Devolver", "rojo"] : x.comprometido > 0.001 ? ["Usada en parte", "azul"] : ["Lista", "verde"])
    : x.estado === "error" ? ["Con error", "rojo"]
    : x.estado === "revisar" ? ["Revisar", "rojo"]
    : ["Generando", "azul"]

  /** «Ya la devolví»: motivo + Confirmar, debajo de la fila (como antes, solo un gerencial). */
  const cierre = (x: NpSaldo) =>
    cerrando === x.id ? (
      <div className="flex flex-wrap items-center gap-1 px-3 pb-2 sm:pl-[134px]">
        <Input className="h-7 w-52 text-xs" placeholder="Cómo (n.º de DEVOL…)" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
        <Button size="sm" className="h-7 px-2 text-xs" disabled={!!trabajando || motivo.trim().length < 5} onClick={() => decidir(x, "cerrada")}>Confirmar</Button>
        <Button size="sm" variant="ghost" className="h-7 px-1.5 text-xs" onClick={() => setCerrando(null)}>✕</Button>
      </div>
    ) : null
  const yaLaDevolvi = (x: NpSaldo): AccionFila => ({ texto: "Ya la devolví", disabled: !!trabajando, onClick: () => { setCerrando(x.id); setMotivo("") } })
  const verEnZomatik = (x: NpSaldo): AccionFila[] => (linkNp(x.zomatik_codigo) ? [{ texto: "Ver en Zomatik", href: linkNp(x.zomatik_codigo)!, externo: true }] : [])

  return (
    <div className="space-y-3">
    {sp.length > 0 && (
      <SeccionSaldo id="np-sin-programar" icono={FilePlus2} tonoIcono="azul" titulo="NP sin programar" contador={sp.length} frase="esperando programarse">
        {sp.map((x) => {
          const [txt, tono] = estadoSp(x)
          const ok = x.estado === "ok"
          const usada = ok && x.comprometido > 0.001
          const bombeo = textoBombeoLista(x.sin_programar)
          // Las mismas condiciones de antes, una por una
          const puedeUsar = puedeCargar && ok && x.saldo_decision !== "devolver"
          const programar: AccionFila | null = puedeUsar && x.libre > 0.001 && onProgramar
            ? { texto: `Programar ${m3t(x.libre)} m³`, disabled: !!trabajando, onClick: () => onProgramar(x) } : null
          const generar: AccionFila | null = puedeCargar && x.estado === "error"
            ? { texto: "Generar ahora", disabled: !!trabajando, onClick: () => accionSp(x, "generar") } : null
          const principal = programar || generar
          const menu: AccionFila[] = [
            ...verEnZomatik(x),
            ...(puedeUsar && !x.con_pedido_activo ? [{ texto: "Devolver el saldo", disabled: !!trabajando, onClick: () => decidir(x, "devolver") }] : []),
            ...(puedeCargar && x.anulable ? [{ texto: MSJ_SIN_PROGRAMAR.anular, destructivo: true, disabled: !!trabajando, onClick: () => accionSp(x, "anular") }] : []),
            ...(generar && generar !== principal ? [generar] : []),
            // Para revisar (D15): un gerencial genera otra con los mismos datos o deja esta
            ...(x.estado === "revisar" && esGerencial
              ? [
                  { texto: "Generar otra", disabled: !!trabajando, onClick: () => revisarSp(x, "otra") },
                  { texto: "Dejar esta", disabled: !!trabajando, onClick: () => revisarSp(x, "buena") },
                ]
              : []),
            ...(ok && x.saldo_decision === "devolver" && esGerencial && cerrando !== x.id ? [yaLaDevolvi(x)] : []),
          ]
          return (
            <FilaSaldo
              key={x.id}
              estado={txt}
              tono={tono}
              linea={<>{x.numero ? numeroCortoNp(x.numero) : "NP"} · {dia(x.desde)}<br />{haceDias(diasSinProgramar(x.desde))}</>}
              que={<>{x.cliente || "—"}{x.obra ? ` · ${x.obra}` : ""}</>}
              detalle={
                <>
                  {[x.formula, bombeo].filter(Boolean).join(" · ")}
                  {x.estado === "pendiente" || x.estado === "generando" ? <span className="block">{MSJ_SIN_PROGRAMAR.generando}</span> : null}
                  {x.estado === "error" && <span className="block text-red-700 dark:text-red-400">{MSJ_SIN_PROGRAMAR.con_error(x.mensaje)}</span>}
                  {x.estado === "revisar" && <span className="block text-red-700 dark:text-red-400">{x.mensaje}</span>}
                  {(msg[x.id] || (ok && x.saldo_mensaje)) && <span className="block">{msg[x.id] || x.saldo_mensaje}</span>}
                </>
              }
              barra={ok ? { pct: usadoPct(x), tono: x.saldo_decision === "devolver" ? "rojo" : "azul" } : null}
              textoBarra={
                ok
                  ? usada
                    ? <><b className="text-foreground">{m3t(x.comprometido)}</b> en pedidos · <b className="text-foreground">{m3t(x.libre)}</b> libres de {m3t(x.m3)} m³</>
                    : <><b className="text-foreground">{m3t(x.libre)} m³</b> libres de {m3t(x.m3)}</>
                  : <b className="text-foreground">{m3t(x.m3)} m³</b>
              }
              principal={principal}
              menu={menu}
              debajo={cierre(x)}
            />
          )
        })}
      </SeccionSaldo>
    )}
    {lista.length > 0 && (
      <SeccionSaldo id="np-con-saldo" icono={FileClock} tonoIcono="gris" titulo="NP con saldo" contador={lista.length} frase="quedan hasta que se reprogramen o se devuelvan">
        {lista.map((x) => {
          const devolver = x.saldo_decision === "devolver"
          const [txt, tono]: [string, Tono] = /factura/i.test(x.saldo_mensaje || "") ? ["Facturada", "rojo"] : devolver ? ["Devolver", "rojo"] : ["Con saldo", "gris"]
          const menu: AccionFila[] = [
            ...verEnZomatik(x),
            ...(puedeCargar
              ? devolver
                ? (esGerencial && cerrando !== x.id ? [yaLaDevolvi(x)] : [])
                : [{ texto: "Devolver el saldo", disabled: !!trabajando, onClick: () => decidir(x, "devolver") }]
              : []),
          ]
          return (
            <FilaSaldo
              key={x.id}
              estado={txt}
              tono={tono}
              linea={
                <span title={`Desde el ${dia(x.pendiente_desde)}`}>
                  {x.numero ? numeroCortoNp(x.numero) : "NP"}{x.traida && " · de Zomatik"}<br />{hace(x.pendiente_desde)}
                </span>
              }
              que={<>{x.cliente || "—"}{x.obra ? ` · ${x.obra}` : ""}</>}
              detalle={
                <>
                  {x.formula || ""}
                  {(msg[x.id] || x.saldo_mensaje) && <span className="block">{msg[x.id] || x.saldo_mensaje}</span>}
                </>
              }
              barra={{ pct: usadoPct(x), tono: devolver ? "rojo" : "gris" }}
              textoBarra={<><b className="text-foreground">{m3t(x.libre)} m³</b> libres de {m3t(x.m3)}</>}
              principal={puedeCargar ? { texto: "Reprogramar", disabled: !!trabajando, onClick: () => onReprogramar(x) } : null}
              menu={menu}
              debajo={puedeCargar && devolver && esGerencial ? cierre(x) : null}
            />
          )
        })}
      </SeccionSaldo>
    )}
    </div>
  )
}
