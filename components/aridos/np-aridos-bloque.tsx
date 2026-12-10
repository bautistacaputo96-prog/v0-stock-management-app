"use client"
/**
 * Bloque «NP de Zomatik» de «Despacho por árido» → «Ingreso manual» (docs/specs/2026-12-03-np-aridos.md, sección 4.1).
 * Aparece solo si la planta tiene la llave de áridos (`aridos_activo`); si no (o sin la migración), no se dibuja nada y
 * el diálogo queda como siempre.
 *   - Buscar la NP por número (se trae de Zomatik, solo lectura) o elegir una de las abiertas de la planta.
 *   - Con la NP elegida: un renglón por árido con NP / Salió / Queda / Esta salida (t) y el $/t neto (solo con
 *     precios_np.editar: si no, la ruta ni lo manda). La salida la registra el diálogo.
 *   - Las salidas de la NP, con «Anular» (historial.borrar, con motivo), y «Cerrar NP» (no se entrega más).
 *   - Si falta vincular un artículo con un material de la planta: el selector y «Vincular» (materia_prima.editar).
 */
import { useCallback, useEffect, useState } from "react"
import { Loader2, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { CampoMotivo, motivoValido } from "@/components/motivo"
import { usePermisos } from "@/lib/current-user"
import { MSJ_TRAER } from "@/lib/zomatik/np"
import { MSJ_ARIDOS, materialRepetido, superaQueda, tTxt, toneladasTipeadas, type SinVincular } from "@/lib/zomatik/np-aridos"
import { MSJ_REMITO_ARIDOS, PASOS_ANTES_DE_GRABAR, numeroRemitoTipeado, puedeConfirmarAMano, remitoEnDuda } from "@/lib/zomatik/remito-aridos"
import {
  anularSalidaArido, cargarNpsArido, cerrarNpArido, remitirSalidaArido, remitoAridoAMano, traerNpArido, vincularMaterialArido, type MaterialElegible, type NpAridoVista,
} from "@/lib/zomatik/np-aridos-cliente"

const fechaCorta = (iso: string | null) =>
  iso ? new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", timeZone: "America/Argentina/Buenos_Aires" }) : ""
const pesos = (n: number | null | undefined) => (typeof n === "number" ? `$ ${n.toLocaleString("es-AR", { maximumFractionDigits: 2 })}` : "—")

type Estado = { tono: "gris" | "ambar" | "verde"; texto: string; avisos?: string[] } | null

export function NpAridosBloque({
  plantId,
  np,
  onElegir,
  toneladas,
  onToneladas,
  patente,
  onPatente,
  onActivo,
}: {
  plantId: string
  np: NpAridoVista | null
  onElegir: (np: NpAridoVista | null) => void
  toneladas: Record<string, string>
  onToneladas: (v: Record<string, string>) => void
  patente: string
  onPatente: (v: string) => void
  /** Avisa si el bloque se muestra (llave prendida y migración aplicada). */
  onActivo?: (activo: boolean) => void
}) {
  const { puede, esGerencial } = usePermisos()
  const [activo, setActivo] = useState(false)
  const [abiertas, setAbiertas] = useState<NpAridoVista[]>([])
  const [numero, setNumero] = useState("")
  const [buscando, setBuscando] = useState(false)
  const [estado, setEstado] = useState<Estado>(null)
  const [faltan, setFaltan] = useState<{ sinVincular: (SinVincular & { hecho?: boolean })[]; materiales: MaterialElegible[] } | null>(null)
  /** Vincular pide confirmación: el material ya tenía otro artículo (`reemplaza`) o el artículo estaba en otro material (`en_otro`). */
  const [confirmar, setConfirmar] = useState<{ articulo: number; texto: string; tipo: "reemplaza" | "en_otro"; motivo: string; flags: { reemplazar: boolean; mover: boolean } } | null>(null)
  const [eleccion, setEleccion] = useState<Record<number, string>>({})
  const [vinculando, setVinculando] = useState(false)
  /** `sinRemito`: la salida tiene el remito en duda y un gerencial confirma que NO existe en Zomatik (`confirmo`). */
  const [anulando, setAnulando] = useState<{ id: string; motivo: string; enviando: boolean; sinRemito?: string | null; confirmo?: boolean } | null>(null)
  /** «Ya está remitido a mano» (gerencial): el número del remito y el motivo. */
  const [aMano, setAMano] = useState<{ id: string; numero: string; motivo: string; enviando: boolean; repetido?: string | null } | null>(null)
  const [cerrando, setCerrando] = useState<{ motivo: string; enviando: boolean } | null>(null)
  const [remitiendo, setRemitiendo] = useState<string | null>(null)

  const [fallo, setFallo] = useState(false)

  const recargar = useCallback(async (elegidaId?: string | null) => {
    const r = await cargarNpsArido(plantId)
    setFallo(!!r.fallo)
    // Si falló la lectura, queda lo que había (no se esconde el bloque ni se pierde la NP elegida)
    if (r.fallo) return r
    setActivo(r.activo)
    onActivo?.(r.activo)
    setAbiertas(r.nps)
    if (elegidaId !== undefined) onElegir(elegidaId ? r.nps.find((x) => x.id === elegidaId) ?? null : null)
    return r
  }, [plantId, onActivo, onElegir])

  useEffect(() => {
    setEstado(null)
    setFaltan(null)
    setNumero("")
    recargar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plantId])

  async function buscar(n: string = numero) {
    if (!n.trim() || buscando) return
    setBuscando(true)
    setFaltan(null)
    setConfirmar(null)
    setEstado({ tono: "gris", texto: MSJ_TRAER.buscando })
    const r = await traerNpArido(n.trim(), plantId)
    setBuscando(false)
    if (r.ok) {
      const materiales = r.np.renglones.length
      setEstado({ tono: "verde", texto: r.yaEstaba ? MSJ_ARIDOS.ya_estaba(r.np.numero) : MSJ_ARIDOS.ok(r.np.numero, r.np.cliente, materiales), avisos: r.avisos })
      onToneladas({})
      onElegir(r.np)
      recargar()
      return
    }
    setEstado({ tono: "ambar", texto: r.error })
    if (r.motivo === "sin_vincular" && r.sinVincular?.length) {
      setFaltan({ sinVincular: r.sinVincular.map((x) => ({ ...x })), materiales: r.materiales || [] })
      setEleccion(Object.fromEntries(r.sinVincular.map((s) => [s.articuloCodigo, s.materialSugeridoId || ""])))
    }
  }

  /** Vincula los artículos que faltan, de a uno. Si uno pide confirmación, frena ahí y muestra la pregunta (con motivo);
   *  al confirmar, sigue con ese y los que quedan. Nunca pisa un vínculo sin preguntar. */
  async function vincular(conf?: { articulo: number; reemplazar: boolean; mover: boolean; motivo: string }) {
    if (!faltan) return
    if (materialRepetido(eleccion)) {
      setEstado({ tono: "ambar", texto: MSJ_ARIDOS.vinculo_mismo_material })
      return
    }
    setVinculando(true)
    for (const s of faltan.sinVincular) {
      const materialId = eleccion[s.articuloCodigo]
      if (!materialId || s.hecho) continue
      const flags = conf?.articulo === s.articuloCodigo ? conf : null
      const r = await vincularMaterialArido({ materialId, plantId, articuloCodigo: s.articuloCodigo, reemplazar: !!flags?.reemplazar, mover: !!flags?.mover, motivo: flags?.motivo })
      if (!r.ok) {
        setVinculando(false)
        if (r.motivo === "reemplaza" || r.motivo === "en_otro") {
          setConfirmar({
            articulo: s.articuloCodigo, texto: r.error, tipo: r.motivo, motivo: flags?.motivo || "",
            flags: { reemplazar: !!flags?.reemplazar || r.motivo === "reemplaza", mover: !!flags?.mover || r.motivo === "en_otro" },
          })
          return
        }
        setEstado({ tono: "ambar", texto: r.error || "No se pudo vincular." })
        return
      }
      s.hecho = true
    }
    setVinculando(false)
    setConfirmar(null)
    setFaltan(null)
    setEstado({ tono: "gris", texto: MSJ_ARIDOS.vinculado })
    buscar()
  }

  async function anular() {
    if (!anulando || !motivoValido(anulando.motivo) || !np || (anulando.sinRemito && !anulando.confirmo)) return
    setAnulando({ ...anulando, enviando: true })
    const r = await anularSalidaArido({ salida_id: anulando.id, motivo: anulando.motivo.trim(), ...(anulando.sinRemito ? { confirmado_sin_remito: true } : {}) })
    if (!r.ok) {
      setAnulando({ ...anulando, enviando: false })
      setEstado({ tono: "ambar", texto: r.error || "No se pudo anular." })
      return
    }
    setAnulando(null)
    setEstado({ tono: r.sinDevolver?.length ? "ambar" : "gris", texto: MSJ_ARIDOS.anulada(r.sinDevolver || []) })
    recargar(np.id)
  }

  /** «Ya está remitido a mano» (gerencial): la salida queda con ese remito, sin anular. */
  async function marcarAMano() {
    const numero = aMano ? numeroRemitoTipeado(aMano.numero) : null
    if (!aMano || !numero || !motivoValido(aMano.motivo) || !np) return
    // Con el aviso de «ya está en otra salida» a la vista, guardar = confirmar ese mismo número
    const confirmar = !!aMano.repetido && aMano.repetido === numero
    setAMano({ ...aMano, enviando: true })
    const r = await remitoAridoAMano({ salida_id: aMano.id, numero, motivo: aMano.motivo.trim(), ...(confirmar ? { confirmar_repetido: true } : {}) })
    if (!r.ok) {
      if (r.repetido) {
        setAMano({ ...aMano, enviando: false, repetido: numero })
        return
      }
      setAMano({ ...aMano, enviando: false })
      setEstado({ tono: "ambar", texto: r.error || "No se pudo guardar." })
      return
    }
    setAMano(null)
    setEstado({ tono: "gris", texto: `Salida marcada remitida a mano (${numero}).` })
    recargar(np.id)
  }

  /** «Remitir ahora» (fase 2): el robot la remite después de responder; se recarga en unos segundos. */
  async function remitir(salidaId: string) {
    if (!np) return
    setRemitiendo(salidaId)
    const r = await remitirSalidaArido(salidaId)
    setRemitiendo(null)
    if (!r.ok) {
      setEstado({ tono: "ambar", texto: r.error || "No se pudo remitir." })
      return
    }
    setEstado({ tono: "gris", texto: "Remitiendo en Zomatik…" })
    const id = np.id
    setTimeout(() => { recargar(id) }, 15_000)
  }

  async function cerrar() {
    if (!cerrando || !motivoValido(cerrando.motivo) || !np) return
    setCerrando({ ...cerrando, enviando: true })
    const r = await cerrarNpArido(np.id, cerrando.motivo.trim())
    if (!r.ok) {
      setCerrando({ ...cerrando, enviando: false })
      setEstado({ tono: "ambar", texto: r.error || "No se pudo cerrar." })
      return
    }
    setCerrando(null)
    setEstado({ tono: "gris", texto: `${np.numero} cerrada: no se entrega más.` })
    recargar(null)
  }

  const avisoFallo = fallo ? (
    <div className="flex flex-wrap items-center gap-2 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900">
      <span className="min-w-0 flex-1">No se pudieron cargar las NP de áridos. Si la salida es contra una NP, reintentá antes de cargarla.</span>
      <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => recargar()}>Reintentar</Button>
    </div>
  ) : null
  if (!activo) return avisoFallo

  const conPrecio = !!np && np.renglones.some((r) => "precio_t" in r)
  const tono = (t: NonNullable<Estado>["tono"]) => (t === "verde" ? "text-green-700" : t === "ambar" ? "text-amber-700" : "text-muted-foreground")
  const resumen = (n: NpAridoVista) => n.renglones.map((r) => `${r.material} ${tTxt(r.queda)} t`).join(" · ")

  return (
    <div className="grid gap-2 rounded-lg border p-3">
      {avisoFallo}
      <div className="flex flex-wrap items-center gap-2">
        <Label className="font-medium">NP de Zomatik (opcional)</Label>
        <span className="cursor-help text-xs text-muted-foreground" title="Para la venta de arena o piedra: la salida descuenta el stock y queda contra la NP. Sin NP, cargá los materiales como siempre.">(?)</span>
      </div>
      {!np && (
        <>
          <div className="flex items-center gap-2">
            <Input className="h-8 w-44" placeholder="Ej.: 1218 o NP2 2086" value={numero} onChange={(e) => setNumero(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); buscar() } }} />
            <Button type="button" size="sm" variant="outline" className="h-8" disabled={!numero.trim() || buscando} onClick={() => buscar()}>
              {buscando ? <Loader2 className="h-4 w-4 animate-spin" /> : "Buscar"}
            </Button>
          </div>
          {abiertas.length > 0 && (
            <div className="grid gap-1">
              <p className="text-xs text-muted-foreground">Abiertas:</p>
              {abiertas.map((n) => (
                <button key={n.id} type="button" className="rounded border px-2 py-1 text-left text-xs hover:bg-muted"
                  onClick={() => { onToneladas({}); setEstado(null); onElegir(n) }}>
                  <span className="font-medium">{n.numero}</span>
                  {n.cliente ? ` · ${n.cliente}` : ""}{n.tipo === "proyecto" ? " · proyecto" : ""}{n.fecha_zomatik ? ` · del ${fechaCorta(n.fecha_zomatik)}` : ""}
                  <span className="block text-muted-foreground">{resumen(n)}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {estado && (
        <div className={cn("text-xs", tono(estado.tono))}>
          {estado.texto}
          {estado.avisos?.map((a) => <p key={a} className="text-muted-foreground">{a}</p>)}
        </div>
      )}
      {faltan && (
        puede("materia_prima", "editar") ? (
          <div className="grid gap-1">
            {faltan.sinVincular.map((s) => (
              <div key={s.articuloCodigo} className="flex flex-wrap items-center gap-2 text-xs">
                <span>{s.articuloNombre} ({s.articuloCodigo}) →</span>
                <Select value={eleccion[s.articuloCodigo] || ""} onValueChange={(v) => setEleccion({ ...eleccion, [s.articuloCodigo]: v })}>
                  <SelectTrigger className="h-8 w-56"><SelectValue placeholder="Material de la planta" /></SelectTrigger>
                  <SelectContent>
                    {faltan.materiales.map((m) => {
                      // Un material, un artículo: no se ofrece el que ya está con otro artículo de esta NP ni el elegido para otro
                      const usado = m.enLaNp || Object.entries(eleccion).some(([a, id]) => id === m.id && Number(a) !== s.articuloCodigo)
                      return <SelectItem key={m.id} value={m.id} disabled={usado}>{m.name}{m.enLaNp ? " (ya está en esta NP)" : ""}</SelectItem>
                    })}
                  </SelectContent>
                </Select>
              </div>
            ))}
            {confirmar ? (
              <div className="grid gap-1 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
                <p>{confirmar.texto}</p>
                <CampoMotivo id="motivo-vincular" value={confirmar.motivo} onChange={(v) => setConfirmar({ ...confirmar, motivo: v })} ejemplo="Ej: el artículo estaba mal vinculado" />
                <div className="flex gap-2">
                  <Button type="button" size="sm" className="h-7" disabled={vinculando || !motivoValido(confirmar.motivo)}
                    onClick={() => vincular({ articulo: confirmar.articulo, ...confirmar.flags, motivo: confirmar.motivo.trim() })}>
                    {vinculando ? <Loader2 className="h-4 w-4 animate-spin" /> : confirmar.tipo === "en_otro" ? "Sí, pasarlo" : "Sí, cambiarlo"}
                  </Button>
                  <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => setConfirmar(null)}>No</Button>
                </div>
              </div>
            ) : (
              <div>
                <Button type="button" size="sm" className="h-8" disabled={vinculando || faltan.sinVincular.some((s) => !eleccion[s.articuloCodigo]) || materialRepetido(eleccion)} onClick={() => vincular()}>
                  {vinculando ? <Loader2 className="h-4 w-4 animate-spin" /> : "Vincular"}
                </Button>
                {materialRepetido(eleccion) && <p className="text-amber-700">{MSJ_ARIDOS.vinculo_mismo_material}</p>}
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-amber-700">{MSJ_ARIDOS.sin_vincular_sin_permiso}</p>
        )
      )}

      {np && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>
              <b>{np.numero}</b>{np.cliente ? ` · ${np.cliente}` : ""}{np.tipo === "proyecto" ? " · proyecto" : ""}
            </span>
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => { onToneladas({}); onElegir(null) }}>
              <X className="mr-1 h-3 w-3" /> Quitar NP
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="py-1 pr-2 font-medium">Material</th>
                  <th className="py-1 pr-2 text-right font-medium">NP</th>
                  <th className="py-1 pr-2 text-right font-medium">Salió</th>
                  <th className="py-1 pr-2 text-right font-medium">Queda</th>
                  <th className="py-1 pr-2 font-medium">Esta salida (t)</th>
                  {conPrecio && <th className="py-1 text-right font-medium">$/t neto</th>}
                </tr>
              </thead>
              <tbody>
                {np.renglones.map((r) => {
                  const t = toneladasTipeadas(toneladas[r.id])
                  const supera = typeof t === "number" && !Number.isNaN(t) && superaQueda(t, r.queda)
                  return (
                    <tr key={r.id} className="border-t align-top">
                      <td className="py-1 pr-2">{r.material} <span className="text-muted-foreground">({r.articulo_nombre})</span></td>
                      <td className="py-1 pr-2 text-right">{tTxt(r.toneladas)}</td>
                      <td className="py-1 pr-2 text-right">{tTxt(r.salio)}</td>
                      <td className="py-1 pr-2 text-right">{tTxt(r.queda)}</td>
                      <td className="py-1 pr-2">
                        <Input className="h-8 w-24" inputMode="decimal" placeholder="0,00" value={toneladas[r.id] || ""}
                          onChange={(e) => onToneladas({ ...toneladas, [r.id]: e.target.value })} />
                        {Number.isNaN(t) && <p className="text-destructive">Ej.: 28,40</p>}
                        {supera && <p className="text-amber-700">{MSJ_ARIDOS.supera(r.queda)}</p>}
                      </td>
                      {conPrecio && <td className="py-1 text-right">{pesos(r.precio_t)}</td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="patente_arido" className="text-xs">Patente</Label>
            <Input id="patente_arido" className="h-8 w-32" placeholder="AB123CD" value={patente} onChange={(e) => onPatente(e.target.value)} />
          </div>

          {np.salidas.length > 0 && (
            <div className="grid gap-1">
              <p className="text-xs text-muted-foreground">Salidas de esta NP:</p>
              {np.salidas.map((s) => (
                <div key={s.id} className={cn("rounded border px-2 py-1 text-xs", s.anulada_at && "opacity-60")}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={cn(s.anulada_at && "line-through")}>
                      {fechaCorta(s.fecha)} · {s.renglones.map((x) => `${x.material} ${tTxt(x.toneladas)} t${"precio_t" in x && typeof x.precio_t === "number" ? ` (${pesos(x.precio_t)}/t)` : ""}`).join(" · ")}
                      {s.patente ? ` · ${s.patente}` : ""}{s.created_by ? ` · ${s.created_by}` : ""}{s.supera_np ? " · supera la NP" : ""}
                    </span>
                    {s.anulada_at ? (
                      <span>Anulada{s.anulada_motivo ? `: ${s.anulada_motivo}` : ""}</span>
                    ) : puede("historial", "borrar") && anulando?.id !== s.id && !remitoEnDuda(s) && !["ok", "generando"].includes(String(s.remito_estado)) && !(s.remito_estado === "a_mano" && s.remito_numero) ? (
                      <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs text-destructive" onClick={() => setAnulando({ id: s.id, motivo: "", enviando: false })}>Anular</Button>
                    ) : null}
                  </div>
                  {MSJ_REMITO_ARIDOS.estado(s) && (
                    <div className="mt-0.5 flex flex-wrap items-center justify-between gap-2">
                      <span className={cn(s.remito_estado === "ok" ? "text-green-700" : s.remito_estado === "revisar" || s.remito_estado === "error" || (s.remito_estado === "a_mano" && !s.remito_numero) ? "text-amber-700" : "text-muted-foreground")}>
                        {MSJ_REMITO_ARIDOS.estado(s)}
                      </span>
                      {!s.anulada_at && puede("despacho", "cargar") && (s.remito_estado === "error" || s.remito_estado === "pendiente" || (s.remito_estado === "revisar" && PASOS_ANTES_DE_GRABAR.includes(s.paso || "inicio"))) && (
                        <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-xs" disabled={remitiendo === s.id} onClick={() => remitir(s.id)}>
                          {remitiendo === s.id ? <Loader2 className="h-3 w-3 animate-spin" /> : "Remitir ahora"}
                        </Button>
                      )}
                    </div>
                  )}
                  {remitoEnDuda(s) && (
                    <div className="mt-1 grid gap-1 rounded border border-amber-300 bg-amber-50 p-2 text-amber-900">
                      <p>El remito {s.remito_numero} pudo quedar en Zomatik (falló o se cortó al grabar). {esGerencial ? "Revisalo en Zomatik:" : "Que lo revise un gerencial en Zomatik."}</p>
                      {esGerencial && anulando?.id !== s.id && aMano?.id !== s.id && (
                        <div className="flex flex-wrap gap-2">
                          <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => { setAMano(null); setAnulando({ id: s.id, motivo: "", enviando: false, sinRemito: s.remito_numero, confirmo: false }) }}>
                            No existe: anular la salida
                          </Button>
                          <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => { setAnulando(null); setAMano({ id: s.id, numero: s.remito_numero || "", motivo: "", enviando: false }) }}>
                            Ya está remitido a mano
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                  {!remitoEnDuda(s) && puedeConfirmarAMano(s) && esGerencial && anulando?.id !== s.id && aMano?.id !== s.id && (
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <span className="text-muted-foreground">Si ya la remitieron a mano en Zomatik:</span>
                      <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => { setAnulando(null); setAMano({ id: s.id, numero: "", motivo: "", enviando: false }) }}>
                        Ya está remitido a mano
                      </Button>
                    </div>
                  )}
                  {aMano?.id === s.id && (
                    <div className="mt-1 grid gap-1">
                      <div className="flex items-center gap-2">
                        <Label htmlFor={`rm-${s.id}`} className="text-xs">Remito en Zomatik</Label>
                        <Input id={`rm-${s.id}`} className="h-8 w-44" placeholder="RM2 0099-00002761" value={aMano.numero} onChange={(e) => setAMano({ ...aMano, numero: e.target.value, repetido: null })} />
                      </div>
                      {aMano.numero.trim() && !numeroRemitoTipeado(aMano.numero) && <p className="text-destructive">Ej.: RM2 0099-00002761 o RM 0001-00002261</p>}
                      {aMano.repetido && aMano.repetido === numeroRemitoTipeado(aMano.numero) && (
                        <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-amber-900">
                          El remito {aMano.repetido} ya está en otra salida de esta NP. Si es el mismo remito para las dos, tocá «Sí, es el mismo»; si no, corregí el número.
                        </p>
                      )}
                      <CampoMotivo id={`motivo-am-${s.id}`} value={aMano.motivo} onChange={(v) => setAMano({ ...aMano, motivo: v })} ejemplo="Ej: lo remitió administración a mano" />
                      <div className="flex gap-2">
                        <Button type="button" size="sm" className="h-7" disabled={!numeroRemitoTipeado(aMano.numero) || !motivoValido(aMano.motivo) || aMano.enviando} onClick={marcarAMano}>
                          {aMano.enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : aMano.repetido && aMano.repetido === numeroRemitoTipeado(aMano.numero) ? "Sí, es el mismo" : "Guardar (no se anula)"}
                        </Button>
                        <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => setAMano(null)}>No</Button>
                      </div>
                    </div>
                  )}
                  {anulando?.id === s.id && (
                    <div className="mt-1 grid gap-1">
                      {anulando.sinRemito && (
                        <label className="flex items-center gap-2 font-medium text-amber-900">
                          <input type="checkbox" checked={!!anulando.confirmo} onChange={(e) => setAnulando({ ...anulando, confirmo: e.target.checked })} />
                          {MSJ_REMITO_ARIDOS.confirmar_sin_remito(anulando.sinRemito)}
                        </label>
                      )}
                      <CampoMotivo id={`motivo-${s.id}`} value={anulando.motivo} onChange={(v) => setAnulando({ ...anulando, motivo: v })} ejemplo="Ej: se cargó dos veces" />
                      <div className="flex gap-2">
                        <Button type="button" size="sm" variant="destructive" className="h-7" disabled={!motivoValido(anulando.motivo) || anulando.enviando || (!!anulando.sinRemito && !anulando.confirmo)} onClick={anular}>
                          {anulando.enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : "Anular salida"}
                        </Button>
                        <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => setAnulando(null)}>No</Button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {puede("despacho", "cargar") && (
            cerrando ? (
              <div className="grid gap-1">
                <CampoMotivo id="motivo-cerrar-np" label="¿Por qué no se entrega más? (obligatorio)" value={cerrando.motivo} onChange={(v) => setCerrando({ ...cerrando, motivo: v })} ejemplo="Ej: el cliente no retira más" />
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant="outline" className="h-7" disabled={!motivoValido(cerrando.motivo) || cerrando.enviando} onClick={cerrar}>
                    {cerrando.enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : "Cerrar NP"}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => setCerrando(null)}>No</Button>
                </div>
              </div>
            ) : (
              <button type="button" className="justify-self-start text-xs text-muted-foreground underline" onClick={() => setCerrando({ motivo: "", enviando: false })}>
                Cerrar NP (no se entrega más)
              </button>
            )
          )}
        </>
      )}
    </div>
  )
}
