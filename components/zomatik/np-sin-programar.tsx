"use client"
/**
 * «Generar NP sin programar» (08/12/2026, docs/specs/2026-12-08-np-sin-programar.md, 6.1): la NP se genera en Zomatik
 * sin pedido, apenas se cierra la venta. Queda en «NP sin programar» de Programación hasta que alguien la programe (o la
 * devuelva). La generan los gerenciales y quien tiene «Precio en la NP»; el precio, solo con ese permiso.
 * Solo plantas con la llave de la NP prendida. El id de la NP sale de acá (uno por apertura): un doble clic no duplica.
 * Bombeo en la NP (spec 2026-12-09, 7.3): con las columnas en la base y «Rebucret la contrata», tipo de bomba, bombas a
 * cobrar (hasta 10: puede ser de varios días) y m³ bombeados, como en el pedido.
 * Precios por renglón (spec 2026-12-09-np-sp-precio-items): con «Precio en la NP» y NP nueva, un bloque con el precio de
 * lista de cada renglón que va a la NP (hormigón, m³ bombeados, bomba, fibra) y un input para poner otro.
 */
import { useEffect, useMemo, useRef, useState, type ComponentType } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import { BuscadorCliente } from "@/components/clientes/buscador-cliente"
import { VincularCartel } from "@/components/zomatik/vincular-cartel"
import { usePermisos } from "@/lib/current-user"
import { puedeCon, puedeVincularDesdePedido } from "@/lib/permisos"
import { actualizarCopiaZomatik, crearNpSinProgramar, leerPrecioNp, type BombeoSinProgramar, type PrecioNp } from "@/lib/zomatik/np-cliente"
import { diferenciaConLista, hoyAR, precioDeTexto, precioValido, textoPrecio } from "@/lib/zomatik/np"
import { MSJ_SIN_PROGRAMAR } from "@/lib/zomatik/sin-programar"
import { errorFibraKgM3, fibraKgM3, kgDeFibra, textoKg } from "@/lib/fibra"
import { BOMBA_MAX_UNIDADES_NP, MSJ_FALTA_TIPO_BOMBA, bombeoDelPedido, errorBombaM3, errorBombaUnidades, m3BombeadosAlCambiar, numeroBomba, textoBombeoNp, textoNum, type PreciosItems, type TipoBomba } from "@/lib/bombeo"
import { LineaBombeo } from "@/components/zomatik/np-bloque"
import { tipoEsperado } from "@/lib/remito-aviso"

type Obra = { id: string; name: string; remito_tipo?: "R" | "X" | null }
type Cliente = { id: string; name: string; remito_tipo?: "R" | "X" | null; zomatik_codigo?: number | null; construction_sites?: Obra[] }
type Formula = { id: string; name: string; code: string; plant_id: string; zomatik_articulo_codigo?: number | null }
type Empresa = { id: string; nombre: string; activo: boolean }
type Proyecto = { codigo: number; numero: string; obra: string | null }
/** El selector con búsqueda de Programación (`SearchableSelect`): se pasa para no duplicarlo. */
export type SelectorBuscable = ComponentType<{ items: { id: string; label: string; hint?: string }[]; value: string; onChange: (v: string) => void; placeholder?: string; emptyText?: string }>

const nuevoId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : "")
const m3t = (n: number) => n.toLocaleString("es-AR", { maximumFractionDigits: 1 })

export function NpSinProgramarDialogo({
  open, onCerrar, plantas, plantaInicial, clients, formulas, empresas, Buscable, onClienteNuevo, onVinculado, onListo, bombeo, preciosItems,
}: {
  open: boolean
  onCerrar: () => void
  /** Solo las plantas con la llave de la NP prendida. */
  plantas: { id: string; name: string }[]
  plantaInicial?: string
  clients: Cliente[]
  formulas: Formula[]
  empresas: Empresa[]
  Buscable: SelectorBuscable
  /** Un cliente traído de Zomatik por el buscador (para sumarlo a la lista de Programación). */
  onClienteNuevo: (c: { id: string; name: string }) => void
  /** Se vinculó con Zomatik el cliente o la fórmula (para la lista de Programación). */
  onVinculado: (tipo: "cliente" | "formula", id: string, codigo: number) => void
  onListo: () => void
  /** El bombeo (spec 2026-12-09): `campos` = la base tiene sus columnas (sin eso no se muestra); `plantas` con la llave. */
  bombeo?: BombeoSinProgramar | null
  /** La base tiene las columnas de los precios por renglón (spec 2026-12-09-np-sp-precio-items). Sin eso, solo el hormigón. */
  preciosItems?: boolean
}) {
  const { usuario } = usePermisos()
  const conPrecio = puedeCon(usuario, "precios_np", "editar")
  const puedeVincular = puedeVincularDesdePedido(usuario)
  const idNp = useRef("")
  const [planta, setPlanta] = useState("")
  const [cliente, setCliente] = useState("")
  const [obra, setObra] = useState("")
  const [formula, setFormula] = useState("")
  const [m3, setM3] = useState("")
  const [remito, setRemito] = useState<"" | "R" | "X">("")
  const remitoTocado = useRef(false)
  const [tipo, setTipo] = useState<"nueva" | "proyecto">("nueva")
  const [proyecto, setProyecto] = useState<number | null>(null)
  const [proyectos, setProyectos] = useState<Proyecto[] | null>(null)
  const [fibra, setFibra] = useState("")
  const [descarga, setDescarga] = useState<"" | "bomba" | "directo">("")
  const [laPone, setLaPone] = useState<"" | "rebucret" | "cliente">("")
  const [empresa, setEmpresa] = useState("")
  const [bombaTipo, setBombaTipo] = useState<"" | TipoBomba>("")
  const [bombas, setBombas] = useState("")
  const [bombaM3, setBombaM3] = useState("")
  const [obs, setObs] = useState("")
  const [fecha, setFecha] = useState("")
  const [infoPrecio, setInfoPrecio] = useState<PrecioNp | null>(null)
  // Precios puestos a mano (sin IVA; vacío = el de la lista): el hormigón y, por renglón, m³ bombeados, bomba y fibra
  const [precioH, setPrecioH] = useState("")
  const [precioM3b, setPrecioM3b] = useState("")
  const [precioBomba, setPrecioBomba] = useState("")
  const [precioFibra, setPrecioFibra] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [freno, setFreno] = useState<string | null>(null)
  const [motivo, setMotivo] = useState("")
  const [guardando, setGuardando] = useState(false)
  const [vincular, setVincular] = useState(false)
  const [actualizando, setActualizando] = useState(false)
  const [vueltaPrecio, setVueltaPrecio] = useState(0)

  // Cada apertura arranca de cero, con un id nuevo para la NP
  useEffect(() => {
    if (!open) return
    idNp.current = nuevoId()
    setPlanta(plantaInicial && plantas.some((p) => p.id === plantaInicial) ? plantaInicial : plantas[0]?.id || "")
    setCliente(""); setObra(""); setFormula(""); setM3(""); setRemito(""); remitoTocado.current = false
    setTipo("nueva"); setProyecto(null); setProyectos(null); setFibra(""); setDescarga(""); setLaPone(""); setEmpresa(""); setObs("")
    setBombaTipo(""); setBombas(""); setBombaM3("")
    setFecha(hoyAR()); setInfoPrecio(null); setPrecioH(""); setPrecioM3b(""); setPrecioBomba(""); setPrecioFibra(""); setError(null); setFreno(null); setMotivo(""); setGuardando(false); setVincular(false)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const cli = clients.find((c) => c.id === cliente) || null
  const obraSel = cli?.construction_sites?.find((s) => s.id === obra) || null
  const formulasPlanta = useMemo(() => formulas.filter((f) => f.plant_id === planta), [formulas, planta])
  const form = formulas.find((f) => f.id === formula) || null

  // R/X por defecto: lo que diga la obra o el cliente (mientras nadie lo toque)
  useEffect(() => {
    if (remitoTocado.current) return
    const t = tipoEsperado({ proyectosObra: null, obraTipo: obraSel?.remito_tipo ?? null, clienteTipo: cli?.remito_tipo ?? null, pedidosObra: null, pedidosCliente: null })
    setRemito(t?.tipo ?? "")
  }, [cliente, obra]) // eslint-disable-line react-hooks/exhaustive-deps

  // Los proyectos abiertos del cliente (para «De un proyecto»)
  useEffect(() => {
    setProyecto(null)
    if (!open || !cliente) { setProyectos(null); return }
    let vivo = true
    fetch(`/api/zomatik/np/proyectos?client_id=${cliente}${obra ? `&site_id=${obra}` : ""}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => { if (vivo) setProyectos(((j?.proyectos as Proyecto[]) || [])) })
      .catch(() => { if (vivo) setProyectos([]) })
    return () => { vivo = false }
  }, [open, cliente, obra])

  // El precio de lista (solo con «Precio en la NP»). También en la de proyecto: la línea del bombeo lo necesita (la del
  // precio por m³ solo se muestra en la NP nueva)
  useEffect(() => {
    if (!open || !conPrecio || !formula || !planta) { setInfoPrecio(null); return }
    let vivo = true
    leerPrecioNp({ formulaId: formula, plantId: planta, remito: remito || null }).then((x) => { if (vivo) setInfoPrecio(x) })
    return () => { vivo = false }
  }, [open, conPrecio, formula, planta, remito, vueltaPrecio])

  // Otro cliente, hormigón o planta: el freno ya no vale
  useEffect(() => { setFreno(null); setMotivo("") }, [cliente, formula, planta, remito])

  const faltaVincular = [cli && !cli.zomatik_codigo && `el cliente «${cli.name}»`, form && !form.zomatik_articulo_codigo && `la fórmula «${form.code}»`].filter(Boolean) as string[]
  const errFibra = errorFibraKgM3(fibra)
  const m3n = Number(m3.replace(",", "."))
  // El bombeo (spec 2026-12-09): solo con las columnas en la base y «Rebucret la contrata»
  const conBombeo = !!bombeo?.campos && descarga === "bomba" && laPone === "rebucret"
  const errBombas = conBombeo && bombaTipo && bombas.trim() ? errorBombaUnidades(bombas, BOMBA_MAX_UNIDADES_NP) : null
  const errBombaM3 = conBombeo && bombaTipo && bombaM3.trim() && m3n > 0 ? errorBombaM3(bombaM3, m3n, "de la NP") : null
  const bombeoNp = conBombeo && bombaTipo ? bombeoDelPedido({ metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_tipo: bombaTipo, bomba_unidades: numeroBomba(bombas), bomba_m3: numeroBomba(bombaM3), quantity_m3: m3n }) : null
  // Las filas del bloque de precios (solo «Precio en la NP» y NP nueva): el hormigón siempre; los renglones extra solo
  // con las columnas en la base y si van a la NP (D8): bombeo con la llave de la planta, fibra con la llave de la fibra
  const infoOk = conPrecio && tipo === "nueva" && !!formula && !!infoPrecio && !infoPrecio.sinMigracion && infoPrecio.activo !== false
  const bombeoVa = infoOk && !!preciosItems && !!bombeoNp && !errBombas && !errBombaM3 && !!bombeo?.plantas.includes(planta) && !!infoPrecio?.bombeo && (bombaTipo !== "pluma" || !!infoPrecio.bombeo.pluma)
  const kgM3 = errFibra ? 0 : fibraKgM3(fibra)
  type Fila = { clave: "hormigon" | "bombeo_m3" | "bomba" | "fibra_kg"; etiqueta: string; cantidad: string; lista: number | null; por: string; valor: string; set: (v: string) => void }
  const filas: Fila[] = !infoOk ? [] : [
    { clave: "hormigon", etiqueta: `Hormigón ${form?.code || ""}`, cantidad: `${m3t(m3n || 0)} m³`, lista: precioValido(infoPrecio!.precio_lista) ? infoPrecio!.precio_lista : null, por: "/m³", valor: precioH, set: setPrecioH },
    ...(bombeoVa && bombeoNp!.m3 > 0 ? [{ clave: "bombeo_m3" as const, etiqueta: "m³ bombeados", cantidad: `${textoNum(bombeoNp!.m3)} m³`, lista: infoPrecio!.bombeo!.m3.precio, por: "/m³", valor: precioM3b, set: setPrecioM3b }] : []),
    ...(bombeoVa && (bombaTipo === "pluma" ? bombeoNp!.pluma : bombeoNp!.unidades) > 0 ? [{
      clave: "bomba" as const, etiqueta: bombaTipo === "pluma" ? "Bomba pluma" : "Bomba de arrastre", cantidad: textoNum(bombaTipo === "pluma" ? bombeoNp!.pluma : bombeoNp!.unidades),
      lista: (bombaTipo === "pluma" ? infoPrecio!.bombeo!.pluma! : infoPrecio!.bombeo!.arrastre).precio, por: " c/u", valor: precioBomba, set: setPrecioBomba,
    }] : []),
    ...(preciosItems && infoPrecio!.fibra && kgM3 > 0 && m3n > 0 ? [{ clave: "fibra_kg" as const, etiqueta: infoPrecio!.fibra.nombre || "Fibra", cantidad: `${textoKg(kgDeFibra(kgM3, m3n))} kg`, lista: infoPrecio!.fibra.precio_kg, por: "/kg", valor: precioFibra, set: setPrecioFibra }] : []),
  ]
  const precioDe = (f: Fila) => (f.valor.trim() ? precioDeTexto(f.valor) : null)
  const preciosMal = filas.some((f) => f.valor.trim() && !precioValido(precioDe(f)))
  const listo = !!planta && !!cliente && !!formula && m3n > 0 && !!remito && (tipo === "nueva" || !!proyecto) && !errFibra && !faltaVincular.length && !preciosMal
    && (!conBombeo || (!!bombaTipo && !errBombas && !errBombaM3))

  async function generar(conMotivo: boolean) {
    if (!listo || guardando || !idNp.current) return
    setGuardando(true)
    setError(null)
    const r = await crearNpSinProgramar({
      id: idNp.current,
      datos: {
        plant_id: planta, client_id: cliente, construction_site_id: obra || null, formula_id: formula, m3: m3n, remito_tipo: remito, tipo,
        proyecto_codigo: tipo === "proyecto" ? proyecto : null, fiber_kg_per_m3: fibra || null, metodo_descarga: descarga || null,
        bomba_la_pone: descarga === "bomba" ? laPone || null : null, bomba_empresa_id: descarga === "bomba" && laPone === "rebucret" ? empresa || null : null,
        observations: obs.trim() || null, fecha_tentativa: fecha || null,
        bomba_tipo: conBombeo ? bombaTipo || null : null, bomba_unidades: conBombeo ? bombas.trim() || null : null, bomba_m3: conBombeo ? bombaM3.trim() || null : null,
      },
      // Los precios solo si se pusieron (si no, salen con la lista); solo los de las filas que se ven
      ...(() => {
        const h = filas.find((f) => f.clave === "hormigon")
        const ph = h ? precioDe(h) : null
        const items: PreciosItems = {}
        for (const f of filas) if (f.clave !== "hormigon" && precioValido(precioDe(f))) items[f.clave] = precioDe(f)
        return { ...(precioValido(ph) ? { precio: ph } : {}), ...(Object.keys(items).length ? { preciosItems: items } : {}) }
      })(),
      motivo: conMotivo ? motivo.trim() : null,
    })
    setGuardando(false)
    if (r.ok) {
      onListo()
      return
    }
    if (r.freno) setFreno(r.error)
    else setError(r.error)
  }

  async function actualizarLista() {
    setActualizando(true)
    await actualizarCopiaZomatik("precios")
    setActualizando(false)
    setVueltaPrecio((v) => v + 1)
  }
  /** Los m³ cambian: los m³ bombeados los siguen si eran los mismos (como en el pedido). */
  function cambiarM3(v: string) {
    if (bombaTipo) setBombaM3((b) => m3BombeadosAlCambiar(b, m3.replace(",", "."), v.replace(",", ".")))
    setM3(v)
  }
  const boton = (activo: boolean, texto: string, onClick: () => void) => (
    <button type="button" onClick={onClick} className={cn("h-8 rounded-md border-2 px-2 text-[12px] font-medium transition-colors", activo ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50")}>{texto}</button>
  )

  return (
    <>
      <Dialog open={open && !vincular} onOpenChange={(v) => !v && onCerrar()}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{MSJ_SIN_PROGRAMAR.titulo}</DialogTitle>
            <DialogDescription>{MSJ_SIN_PROGRAMAR.bajada}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <div className="grid gap-2 md:grid-cols-3">
              <div className="space-y-1">
                <Label>Planta</Label>
                <Select value={planta} onValueChange={(v) => { setPlanta(v); setFormula("") }}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="Planta" /></SelectTrigger>
                  <SelectContent>{plantas.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Cliente</Label>
                <BuscadorCliente value={cliente} etiqueta={cli?.name} plantId={planta || null} onElegir={(c) => { onClienteNuevo(c); setCliente(c.id); setObra("") }} />
              </div>
              <div className="space-y-1">
                <Label>Obra</Label>
                <Select value={obra || "none"} onValueChange={(v) => setObra(v === "none" ? "" : v)} disabled={!cli}>
                  <SelectTrigger className="w-full"><SelectValue placeholder={MSJ_SIN_PROGRAMAR.sin_obra} /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{MSJ_SIN_PROGRAMAR.sin_obra}</SelectItem>
                    {(cli?.construction_sites || []).map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-64 space-y-1">
                <Label>Hormigón</Label>
                <Buscable items={formulasPlanta.map((f) => ({ id: f.id, label: f.name && f.name !== f.code ? `${f.name} (${f.code})` : f.code }))} value={formula} onChange={setFormula} placeholder="Buscar fórmula…" emptyText="No se encontró la fórmula." />
              </div>
              <div className="w-20 space-y-1">
                <Label>m³</Label>
                <Input inputMode="decimal" value={m3} onChange={(e) => cambiarM3(e.target.value)} placeholder="40" />
              </div>
              <div className="space-y-1">
                <Label>Remito</Label>
                <div className="flex gap-1">
                  {(["R", "X"] as const).map((k) => <span key={k}>{boton(remito === k, k, () => { remitoTocado.current = true; setRemito(k) })}</span>)}
                </div>
              </div>
              <div className="space-y-1">
                <Label>NP</Label>
                <div className="flex gap-1">
                  {boton(tipo === "nueva", "NP nueva", () => setTipo("nueva"))}
                  {boton(tipo === "proyecto", "De un proyecto", () => setTipo("proyecto"))}
                </div>
              </div>
              {tipo === "proyecto" && (
                <div className="w-56 space-y-1">
                  <Label>Proyecto</Label>
                  <Select value={proyecto ? String(proyecto) : ""} onValueChange={(v) => setProyecto(Number(v) || null)}>
                    <SelectTrigger className="w-full"><SelectValue placeholder={proyectos === null ? "Elegí el cliente" : proyectos.length ? "Elegí el proyecto" : "Sin proyectos abiertos"} /></SelectTrigger>
                    <SelectContent>{(proyectos || []).map((p) => <SelectItem key={p.codigo} value={String(p.codigo)}>{p.numero}{p.obra ? ` · ${p.obra}` : ""}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              )}
            </div>
            {faltaVincular.length > 0 && (
              <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[12px] text-amber-900">
                Falta vincular con Zomatik {faltaVincular.join(" y ")}: sin eso la NP no sale.{" "}
                {puedeVincular && <button type="button" className="underline" onClick={() => setVincular(true)}>Vincular</button>}
              </p>
            )}
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-24 space-y-1">
                <Label>Fibra kg/m³</Label>
                <Input inputMode="decimal" value={fibra} onChange={(e) => setFibra(e.target.value)} placeholder="0" />
              </div>
              <div className="space-y-1">
                <Label>Descarga</Label>
                <div className="flex gap-1">
                  {boton(descarga === "bomba", "Bomba", () => setDescarga("bomba"))}
                  {boton(descarga === "directo", "Directo / canaleta", () => { setDescarga("directo"); setLaPone(""); setEmpresa("") })}
                </div>
              </div>
              {descarga === "bomba" && (
                <div className="space-y-1">
                  <Label>Bomba</Label>
                  <div className="flex gap-1">
                    {boton(laPone === "rebucret", "Rebucret la contrata", () => setLaPone("rebucret"))}
                    {boton(laPone === "cliente", "La trae el cliente", () => { setLaPone("cliente"); setEmpresa("") })}
                  </div>
                </div>
              )}
              {descarga === "bomba" && laPone === "rebucret" && (
                <div className="w-48 space-y-1">
                  <Label>Empresa</Label>
                  <Select value={empresa || "none"} onValueChange={(v) => setEmpresa(v === "none" ? "" : v)}>
                    <SelectTrigger className="w-full"><SelectValue placeholder="A confirmar" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">A confirmar</SelectItem>
                      {empresas.filter((e) => e.activo).map((e) => <SelectItem key={e.id} value={e.id}>{e.nombre}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
            {/* Bombeo en la NP (spec 2026-12-09, 7.3): tipo, bombas a cobrar y m³ bombeados */}
            {conBombeo && (
              <div className="space-y-1">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="space-y-1">
                    <Label>Tipo de bomba *</Label>
                    <div className="flex gap-1">
                      {([["arrastre", "De arrastre"], ["pluma", "Pluma"]] as const).map(([v, l]) => (
                        <span key={v}>{boton(bombaTipo === v, l, () => {
                          if (v !== bombaTipo) setPrecioBomba("") // el precio de una bomba no vale para la otra
                          setBombaTipo(v)
                          if (!bombas.trim()) setBombas("1")
                          if (!bombaM3.trim() && m3n > 0) setBombaM3(String(m3n))
                        })}</span>
                      ))}
                    </div>
                  </div>
                  {bombaTipo && (
                    <div className="w-28 space-y-1">
                      <Label className="flex items-center gap-1">
                        Bombas a cobrar
                        <span className="cursor-help rounded-full border px-1.5 text-[11px] font-normal text-muted-foreground" title={MSJ_SIN_PROGRAMAR.bomba_ayuda}>?</span>
                      </Label>
                      <Input type="number" step="0.5" min="0" max={BOMBA_MAX_UNIDADES_NP} className="w-24" value={bombas} onChange={(e) => setBombas(e.target.value)} />
                    </div>
                  )}
                  {bombaTipo && (
                    <div className="w-28 space-y-1">
                      <Label>m³ bombeados</Label>
                      <Input type="number" step="0.5" min="0" className="w-24" value={bombaM3} onChange={(e) => setBombaM3(e.target.value)} />
                    </div>
                  )}
                </div>
                {bombaTipo && <p className="text-[11px] text-muted-foreground">Si una parte va por canaleta, poné solo lo bombeado.</p>}
                {!bombaTipo && <p className="text-[12px] text-muted-foreground">{MSJ_FALTA_TIPO_BOMBA}</p>}
                {(errBombas || errBombaM3) && <p className="text-[12px] text-red-700">{errBombas || errBombaM3}</p>}
                {bombeoNp && !errBombas && !errBombaM3 && bombeo?.plantas.includes(planta) && (bombeoNp.m3 > 0 || bombeoNp.unidades > 0 || bombeoNp.pluma > 0) && (
                  <p className="text-[11px] text-muted-foreground">{MSJ_SIN_PROGRAMAR.bomba_lista(textoBombeoNp(bombeoNp))}</p>
                )}
                {/* Solo lectura en la NP de proyecto o sin las columnas de los precios por renglón; si no, va en el bloque de precios */}
                {(tipo === "proyecto" || !preciosItems) && bombeoNp && !errBombas && !errBombaM3 && bombeo?.plantas.includes(planta) && conPrecio && infoPrecio?.bombeo && (bombeoNp.m3 > 0 || bombeoNp.unidades > 0 || bombeoNp.pluma > 0) && (
                  <LineaBombeo info={infoPrecio.bombeo} bombeo={bombeoNp} proyecto={tipo === "proyecto"} actualizando={actualizando} onActualizar={actualizarLista} />
                )}
              </div>
            )}
            {errFibra && <p className="text-[12px] text-red-700">{errFibra}</p>}
            {/* Precios de la NP (spec 2026-12-09-np-sp-precio-items, 6.1): uno por renglón que va a la NP */}
            {filas.length > 0 && (
              <div className="space-y-1 rounded border px-2 py-1.5 text-[12px]">
                <div className="flex items-center gap-2">
                  <span className="font-medium">Precios de la NP (sin IVA)</span>
                  <span className="text-muted-foreground">· vacío = el de la lista</span>
                  <button type="button" disabled={actualizando} className="ml-auto rounded border px-2 py-0.5 text-[11px] hover:bg-muted/50" onClick={actualizarLista}>
                    {actualizando ? "Actualizando…" : "Actualizar lista"}
                  </button>
                </div>
                {filas.map((f) => {
                  const p = precioDe(f)
                  const dif = diferenciaConLista(p, f.lista)
                  const lejos = precioValido(p) && precioValido(f.lista) && Math.abs(p - f.lista) / f.lista > 0.25
                  return (
                    <div key={f.clave} className="flex flex-wrap items-center gap-2">
                      <span className="w-36 truncate">{f.etiqueta}</span>
                      <span className="w-20 tabular-nums text-muted-foreground">{f.cantidad}</span>
                      {f.lista !== null
                        ? <span className="w-36 tabular-nums text-muted-foreground">lista $ {textoPrecio(f.lista)}{f.por}</span>
                        : <span className={cn("w-36", precioValido(p) ? "text-muted-foreground" : "text-amber-700")}>{f.clave === "hormigon" && infoPrecio?.aviso ? infoPrecio.aviso : "no está en la lista: poné uno o la NP no sale"}</span>}
                      <span className="flex items-center gap-1">$ <Input className="h-7 w-28" inputMode="decimal" value={f.valor} onChange={(e) => f.set(e.target.value)} placeholder="sin IVA" /></span>
                      {f.valor.trim() && !precioValido(p) && <span className="text-red-700">El precio no se entiende.</span>}
                      {dif && <span className={lejos ? "text-amber-700" : "text-muted-foreground"}>{dif}</span>}
                    </div>
                  )
                })}
              </div>
            )}
            <div className="space-y-1">
              <Label>Observaciones</Label>
              <Input value={obs} maxLength={500} onChange={(e) => setObs(e.target.value)} />
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="w-40 space-y-1">
                <Label>Entrega en Zomatik</Label>
                <Input type="date" value={fecha} min={hoyAR()} onChange={(e) => setFecha(e.target.value)} />
              </div>
              <p className="pb-2 text-[11px] text-muted-foreground">{MSJ_SIN_PROGRAMAR.fecha_ayuda}</p>
            </div>
            {freno && (
              <div className="space-y-1 rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-[12px] text-amber-900">
                <p>⚠ {freno}</p>
                <div className="flex items-center gap-2">
                  <Input className="h-7 w-80 bg-background" placeholder={MSJ_SIN_PROGRAMAR.freno_motivo} value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} />
                  <Button size="sm" className="h-7" disabled={guardando || motivo.trim().length < 5} onClick={() => generar(true)}>Generar igual</Button>
                </div>
              </div>
            )}
            {error && <p className="text-[12px] text-red-700">{error}</p>}
            {m3n > 0 && form && cli && <p className="text-[11px] text-muted-foreground">{cli.name} · {form.code} · {m3t(m3n)} m³{remito ? ` · ${remito}` : ""}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onCerrar}>Cancelar</Button>
            <Button disabled={!listo || guardando || !!freno} onClick={() => generar(false)}>{guardando ? "Generando…" : "Generar NP"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {vincular && (
        <VincularCartel
          open
          clientId={cliente || null}
          formulaId={formula || null}
          plantId={planta || null}
          alTerminar="nada"
          onVinculado={(t, codigo) => onVinculado(t, t === "cliente" ? cliente : formula, codigo)}
          onCerrar={() => setVincular(false)}
        />
      )}
    </>
  )
}
