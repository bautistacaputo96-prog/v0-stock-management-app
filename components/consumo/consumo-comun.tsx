"use client"

/**
 * Piezas comunes de los informes de consumo (spec docs/specs/2026-12-28-consumo-aditivos.md, fase 1): la carga desde
 * la base, los filtros, la tabla por grupo y el Excel. Las usan el panel (Materias Primas y Clientes) y el diálogo de
 * la obra, para que los tres lugares den lo mismo.
 */
import { useEffect, useState, type ReactNode } from "react"
import * as XLSX from "xlsx"
import { format } from "date-fns"
import { createClient } from "@/lib/supabase/client"
import { useToast } from "@/hooks/use-toast"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ArrowDown, ArrowUp, Download, Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { cargarConsumo, type ArgsConsumo } from "@/lib/consumo/consumo-cliente"
import {
  MSJ_CONSUMO,
  NOMBRE_TIPO,
  OPCIONES_PERIODO,
  decimalesPorM3,
  etiquetaGrupo,
  filasExcel,
  nf,
  ordenarTabla,
  rangoPeriodo,
  textoPorcentaje,
  type Agrupar,
  type FilaConsumo,
  type FilaTabla,
  type MaterialDisponible,
  type OpcionPeriodo,
  type TipoMaterial,
} from "@/lib/consumo/consumo"

export type Planta = { id: string; name: string }
export type EstadoConsumo = "cargando" | "falta" | "error" | "ok"

/** Ayuda "(?)" con el texto al pasar el mouse, como en el resto de la app. */
export function Ayuda({ texto }: { texto: string }) {
  return (
    <span className="cursor-help text-xs text-muted-foreground" title={texto}>
      (?)
    </span>
  )
}

/** Trae el consumo cuando cambian los parámetros (null = no traer). La última pedida gana. */
export function useConsumo(args: ArgsConsumo | null): { estado: EstadoConsumo; filas: FilaConsumo[] } {
  const [r, setR] = useState<{ estado: EstadoConsumo; filas: FilaConsumo[] }>({ estado: "cargando", filas: [] })
  const clave = args ? JSON.stringify(args) : ""
  useEffect(() => {
    if (!args) return
    let vivo = true
    setR((x) => ({ estado: "cargando", filas: x.filas }))
    cargarConsumo(createClient(), args)
      .then((res) => {
        if (vivo) setR(res.falta ? { estado: "falta", filas: [] } : { estado: "ok", filas: res.filas })
      })
      .catch(() => {
        if (vivo) setR({ estado: "error", filas: [] })
      })
    return () => {
      vivo = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave])
  return r
}

/** Las plantas (si no vienen de la página). Si no se pueden leer, avisa (el filtro queda en "Todas las plantas"). */
export function usePlantas(dadas?: Planta[]): Planta[] {
  const [plantas, setPlantas] = useState<Planta[]>(dadas || [])
  const { toast } = useToast()
  useEffect(() => {
    if (dadas && dadas.length > 0) {
      setPlantas(dadas)
      return
    }
    let vivo = true
    const avisar = () => {
      if (vivo) toast({ variant: "destructive", title: "No se pudieron leer las plantas", description: "El informe muestra todas las plantas juntas. Probá de nuevo en un rato." })
    }
    Promise.resolve(createClient().from("plants").select("id, name").order("name"))
      .then(({ data, error }: { data: Planta[] | null; error: unknown }) => {
        if (error) avisar()
        else if (vivo) setPlantas(data || [])
      })
      .catch(avisar)
    return () => {
      vivo = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dadas])
  return plantas
}

/** Estado de los filtros de período y planta. */
export function useFiltrosConsumo(inicial: { periodo?: OpcionPeriodo; verPor?: Agrupar } = {}) {
  const [planta, setPlanta] = useState("all")
  const [periodo, setPeriodo] = useState<OpcionPeriodo>(inicial.periodo || "junio")
  const [fechas, setFechas] = useState<{ desde?: string; hasta?: string }>({})
  const [verPor, setVerPor] = useState<Agrupar>(inicial.verPor || "mes")
  const hoy = format(new Date(), "yyyy-MM-dd")
  const rango = rangoPeriodo(periodo, hoy, fechas)
  return { planta, setPlanta, periodo, setPeriodo, fechas, setFechas, verPor, setVerPor, rango, plantas: planta === "all" ? null : [planta] }
}
export type FiltrosConsumo = ReturnType<typeof useFiltrosConsumo>

const VER_POR: [Agrupar, string][] = [
  ["dia", "Día"],
  ["semana", "Semana"],
  ["mes", "Mes"],
  ["despacho", "Despacho"],
]

/** Una línea de filtros: Planta · Período (y fechas) · Ver por · Material · Excel · (?) */
export function BarraFiltros({
  f,
  plantas,
  verPor,
  conDespacho,
  materiales,
  material,
  onMaterial,
  onExcel,
  extra,
  cargando,
}: {
  f: FiltrosConsumo
  plantas: Planta[]
  /** Mostrar "Ver por" */
  verPor?: boolean
  conDespacho?: boolean
  materiales?: MaterialDisponible[]
  material?: string
  onMaterial?: (clave: string) => void
  onExcel?: () => void
  extra?: ReactNode
  /** Recargando (spinner chico al lado de los filtros) */
  cargando?: boolean
}) {
  const grupos = new Map<TipoMaterial, MaterialDisponible[]>()
  for (const m of materiales || []) grupos.set(m.tipo, [...(grupos.get(m.tipo) || []), m])
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Select value={f.planta} onValueChange={f.setPlanta}>
        <SelectTrigger className="h-8 w-[150px] text-xs" aria-label="Planta">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Todas las plantas</SelectItem>
          {plantas.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={f.periodo} onValueChange={(v) => f.setPeriodo(v as OpcionPeriodo)}>
        <SelectTrigger className="h-8 w-[160px] text-xs" aria-label="Período">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {OPCIONES_PERIODO.map(([k, l]) => (
            <SelectItem key={k} value={k}>
              {l}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {f.periodo === "elegir" && (
        <>
          <Input type="date" className="h-8 w-[130px] text-xs" value={f.rango.desde} onChange={(e) => f.setFechas({ ...f.fechas, desde: e.target.value })} aria-label="Desde" />
          <Input type="date" className="h-8 w-[130px] text-xs" value={f.rango.hasta} onChange={(e) => f.setFechas({ ...f.fechas, hasta: e.target.value })} aria-label="Hasta" />
        </>
      )}
      {verPor && (
        <Select value={f.verPor} onValueChange={(v) => f.setVerPor(v as Agrupar)}>
          <SelectTrigger className="h-8 w-[120px] text-xs" aria-label="Ver por">
            <span className="text-muted-foreground">Por</span>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {VER_POR.filter(([k]) => conDespacho || k !== "despacho").map(([k, l]) => (
              <SelectItem key={k} value={k}>
                {l}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {materiales && onMaterial && (
        <Select value={material} onValueChange={onMaterial}>
          <SelectTrigger className="h-8 w-[210px] text-xs" aria-label="Material">
            <SelectValue placeholder="Material" />
          </SelectTrigger>
          <SelectContent>
            {[...grupos.entries()].map(([tipo, ms]) => (
              <SelectGroup key={tipo}>
                {tipo !== "super" && <SelectLabel className="text-[11px]">{NOMBRE_TIPO[tipo]}</SelectLabel>}
                {ms.map((m) => (
                  <SelectItem key={m.clave} value={m.clave}>
                    {m.nombre} · {m.unidad}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      )}
      {extra}
      {onExcel && (
        <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs" onClick={onExcel}>
          <Download className="h-3.5 w-3.5" /> Excel
        </Button>
      )}
      <Ayuda texto={`${MSJ_CONSUMO.ayuda} ${MSJ_CONSUMO.porM3} ${MSJ_CONSUMO.teorico}`} />
      {cargando && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-label="Cargando" />}
    </div>
  )
}

/** Cartel de carga / falta la migración / error. null = hay datos. */
export function EstadoCarga({ estado, vacio }: { estado: EstadoConsumo; vacio?: boolean }) {
  if (estado === "falta") return <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{MSJ_CONSUMO.falta}</div>
  if (estado === "error") return <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">{MSJ_CONSUMO.error}</div>
  if (estado === "cargando" && vacio)
    return (
      <div className="flex h-24 items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    )
  if (estado === "ok" && vacio) return <div className="py-6 text-center text-sm text-muted-foreground">{MSJ_CONSUMO.vacio}</div>
  return null
}

/** Formato de una cantidad (L, kg): sin decimales si es grande. */
export function fmtCantidad(n: number | null | undefined): string {
  if (n == null) return "—"
  return nf(n, Math.abs(n) >= 1000 ? 0 : 1)
}

type Columna = { id: keyof FilaTabla | "grupo"; titulo: ReactNode; ayuda?: string; celda: (f: FilaTabla) => ReactNode; gris?: boolean }

function columnas(m: MaterialDisponible): Columna[] {
  const u = m.unidad
  const dec = (n: number | null) => decimalesPorM3(n)
  if (m.esSuper)
    return [
      { id: "m3", titulo: "m³", celda: (f) => nf(f.m3, 1) },
      { id: "despachosCon", titulo: "Camiones c/ super", celda: (f) => f.despachosCon || "—" },
      { id: "m3Con", titulo: "m³ c/ super", celda: (f) => (f.m3Con ? nf(f.m3Con, 1) : "—") },
      { id: "cantidad", titulo: `Real ${u}`, celda: (f) => (f.cantidad ? fmtCantidad(f.cantidad) : "—") },
      { id: "porM3", titulo: `${u}/m³`, ayuda: "Sobre los m³ de los camiones con super", celda: (f) => nf(f.porM3, 2) },
      { id: "sugerido", titulo: `Sugerido ${u}`, ayuda: MSJ_CONSUMO.sugerido, celda: (f) => fmtCantidad(f.sugerido) },
      { id: "realVsSugerido", titulo: "Real vs sug.", ayuda: MSJ_CONSUMO.sugerido, celda: (f) => textoPorcentaje(f.realVsSugerido) },
      { id: "sinCargar", titulo: "Sin cargar", ayuda: MSJ_CONSUMO.sinCargar, celda: (f) => (f.pedidoConSuper ? `${f.sinCargar} de ${f.pedidoConSuper}` : "—") },
      { id: "teorico", titulo: `Teórico ${u}`, ayuda: MSJ_CONSUMO.teorico, gris: true, celda: (f) => (f.teorico ? fmtCantidad(f.teorico) : "—") },
    ]
  const cols: Columna[] = [
    { id: "m3", titulo: "m³", celda: (f) => nf(f.m3, 1) },
    { id: "despachos", titulo: "Camiones", celda: (f) => f.despachos },
    m.tipo === "arido"
      ? { id: "cantidad", titulo: `Total ${u} (húmedo, lo descontado)`, ayuda: "Lo que descontó el sistema del stock: en la arena fina, con la humedad del día", celda: (f) => fmtCantidad(f.cantidad) }
      : m.tipo === "agua"
      ? { id: "cantidad", titulo: `Total ${u}`, ayuda: MSJ_CONSUMO.agua, celda: (f) => fmtCantidad(f.cantidad) }
      : { id: "cantidad", titulo: `Total ${u}`, ayuda: "Lo que descontó el sistema", celda: (f) => fmtCantidad(f.cantidad) },
    { id: "porM3", titulo: m.tipo === "arido" ? `${u}/m³ (seco)` : `${u}/m³`, ayuda: "Sobre todos los m³, en seco (como la fórmula)", celda: (f) => nf(f.porM3, dec(f.porM3)) },
    { id: "referencia", titulo: `Fórmula hoy ${u}/m³`, ayuda: MSJ_CONSUMO.referencia, gris: true, celda: (f) => nf(f.referencia, dec(f.referencia)) },
  ]
  if (m.tipo === "agua") cols.push({ id: "aguaExtraL", titulo: "Agua extra L/m³", ayuda: "Agua extra en planta, por m³", celda: (f) => nf(f.m3 > 0 ? f.aguaExtraL / f.m3 : null, 1) })
  return cols
}

/**
 * Tabla de un material por grupo (período, cliente, obra o fórmula), con el total abajo. Se ordena tocando el título.
 * `accion`: contenido de la última columna (botón "Consumo", flecha al cliente…).
 */
export function TablaConsumo({
  filas,
  total,
  material,
  tituloGrupo,
  agrupar,
  ordenInicial,
  accion,
}: {
  filas: FilaTabla[]
  total: FilaTabla
  material: MaterialDisponible
  tituloGrupo: string
  agrupar: Agrupar
  ordenInicial?: { col: keyof FilaTabla; asc: boolean }
  accion?: (f: FilaTabla) => ReactNode
}) {
  const porTiempo = agrupar === "dia" || agrupar === "semana" || agrupar === "mes" || agrupar === "despacho"
  const [orden, setOrden] = useState<{ col: keyof FilaTabla; asc: boolean }>(ordenInicial || (porTiempo ? { col: "periodo", asc: true } : { col: "m3", asc: false }))
  const cols = columnas(material)
  const vistas = ordenarTabla(filas, orden.col, orden.asc)
  const tocar = (col: keyof FilaTabla) => setOrden((o) => (o.col === col ? { col, asc: !o.asc } : { col, asc: col === "etiqueta" || col === "periodo" }))
  const flecha = (col: keyof FilaTabla) => (orden.col === col ? orden.asc ? <ArrowUp className="inline h-3 w-3" /> : <ArrowDown className="inline h-3 w-3" /> : null)
  const colGrupo: keyof FilaTabla = porTiempo ? "periodo" : "etiqueta"
  return (
    <div className="rounded-md border">
      <Table containerClassName="max-h-[420px] overflow-auto" className="text-xs [&_td]:px-2 [&_td]:py-1 [&_th]:h-8 [&_th]:px-2">
        <TableHeader className="sticky top-0 z-10 bg-card">
          <TableRow>
            <TableHead className="cursor-pointer select-none" onClick={() => tocar(colGrupo)}>
              {tituloGrupo} {flecha(colGrupo)}
            </TableHead>
            {cols.map((c) => (
              <TableHead key={String(c.id)} className={cn("cursor-pointer select-none text-right", c.gris && "text-muted-foreground")} onClick={() => tocar(c.id as keyof FilaTabla)} title={c.ayuda}>
                {c.titulo} {flecha(c.id as keyof FilaTabla)}
              </TableHead>
            ))}
            {accion && <TableHead className="w-[1%]" />}
          </TableRow>
        </TableHeader>
        <TableBody>
          {vistas.map((f) => (
            <TableRow key={f.grupo}>
              <TableCell className="max-w-[220px] truncate font-medium" title={f.etiqueta}>
                {etiquetaGrupo(f, agrupar)}
              </TableCell>
              {cols.map((c) => (
                <TableCell key={String(c.id)} className={cn("text-right tabular-nums", c.gris && "text-muted-foreground")}>
                  {c.celda(f)}
                </TableCell>
              ))}
              {accion && <TableCell className="whitespace-nowrap py-0.5 text-right">{accion(f)}</TableCell>}
            </TableRow>
          ))}
          <TableRow className="bg-muted/50 font-semibold">
            <TableCell>Total</TableCell>
            {cols.map((c) => (
              <TableCell key={String(c.id)} className={cn("text-right tabular-nums", c.gris && "text-muted-foreground")}>
                {c.celda(total)}
              </TableCell>
            ))}
            {accion && <TableCell />}
          </TableRow>
        </TableBody>
      </Table>
    </div>
  )
}

/** Resumen de una línea del material en el período: "Real: 127,5 L en 22 camiones · 0,73 L/m³ en esos camiones". */
export function ResumenTotal({ total, material }: { total: FilaTabla; material: MaterialDisponible }) {
  const u = material.unidad
  if (material.esSuper)
    return (
      <p className="text-xs">
        <span className="font-semibold">Real: {fmtCantidad(total.cantidad)} {u}</span> en {total.despachosCon} {total.despachosCon === 1 ? "camión" : "camiones"}
        {total.porM3 != null && ` · ${nf(total.porM3, 2)} ${u}/m³ en esos camiones`}
        {total.pedidoConSuper > 0 && (
          <span className={cn(total.sinCargar > 0 && "text-amber-700")}>
            {" "}
            · Camiones con super: {total.pedidoConSuper} · sin cargar: {total.sinCargar} <Ayuda texto={MSJ_CONSUMO.sinCargar} />
          </span>
        )}
        {total.teorico > 0 && (
          <span className="text-muted-foreground">
            {" "}
            · Teórico (fórmula hasta 03/11, aparte): {fmtCantidad(total.teorico)} {u} <Ayuda texto={MSJ_CONSUMO.teorico} />
          </span>
        )}
      </p>
    )
  return (
    <p className="text-xs">
      <span className="font-semibold">
        {fmtCantidad(total.cantidad)} {u}
      </span>{" "}
      en {nf(total.m3, 1)} m³ · {nf(total.porM3, decimalesPorM3(total.porM3))} {u}/m³
      {total.referencia != null && <span className="text-muted-foreground"> · fórmula hoy {nf(total.referencia, decimalesPorM3(total.referencia))} {u}/m³</span>}
    </p>
  )
}

/** Baja el Excel de las filas (formato largo, con unidades). */
export function bajarExcel(filas: FilaConsumo[], titulo: string, agrupar: Agrupar, archivo: string) {
  const ws = XLSX.utils.json_to_sheet(filasExcel(filas, titulo, agrupar))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, "Consumo")
  XLSX.writeFile(wb, `${archivo}.xlsx`)
}

/** Pestañas chicas dentro de un informe ("En el tiempo | Por cliente"). */
export function Pestanas<T extends string>({ opciones, valor, onCambio }: { opciones: [T, string][]; valor: T; onCambio: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-md border bg-muted/60 p-0.5 text-xs" role="tablist">
      {opciones.map(([k, l]) => (
        <button
          key={k}
          type="button"
          role="tab"
          aria-selected={valor === k}
          className={cn("rounded px-2.5 py-1", valor === k ? "bg-background font-semibold shadow-sm" : "text-muted-foreground hover:text-foreground")}
          onClick={() => onCambio(k)}
        >
          {l}
        </button>
      ))}
    </div>
  )
}
