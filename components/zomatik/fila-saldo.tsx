"use client"
/**
 * La fila común de las secciones de abajo de Programación (spec 2026-12-14-programacion-filas-zomatik): Pendientes de
 * días anteriores, NP sin programar, NP con saldo y Acopios. Solo presentación: cada sección arma sus datos y sus
 * acciones con las mismas condiciones y handlers de siempre.
 *   estado (chip + línea chica) · qué es (cliente · obra y detalle) · barra de m³ · un botón + menú «⋯»
 */
import type { ReactNode } from "react"
import Link from "next/link"
import { MoreHorizontal, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

export type Tono = "ambar" | "azul" | "verde" | "rojo" | "gris"

const CHIP: Record<Tono, string> = {
  ambar: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  azul: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  verde: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  rojo: "bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300",
  gris: "bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300",
}
const BARRA: Record<Tono, string> = {
  ambar: "bg-amber-500",
  azul: "bg-sky-500",
  verde: "bg-emerald-600 dark:bg-emerald-500",
  rojo: "bg-red-500",
  gris: "bg-slate-400 dark:bg-slate-500",
}
const ICONO: Record<Tono, string> = {
  ambar: "text-amber-600 dark:text-amber-400",
  azul: "text-sky-600 dark:text-sky-400",
  verde: "text-emerald-600 dark:text-emerald-400",
  rojo: "text-red-600 dark:text-red-400",
  gris: "text-slate-500 dark:text-slate-400",
}

/** m³ con coma y hasta un decimal. */
export const m3t = (n: number | string | null | undefined) => (Number(n) || 0).toLocaleString("es-AR", { maximumFractionDigits: 1 })

/** "NP 0001-00001203" → "NP 1203" (lo que dice la gente). */
export function numeroCortoNp(n: string) {
  const m = n.match(/^(NP2?)\s*\d+-0*(\d+)$/)
  return m ? `${m[1]} ${m[2]}` : n
}

/** Una acción de la fila: botón principal o ítem del menú «⋯». */
export type AccionFila = {
  texto: string
  onClick?: () => void
  /** Link (interno con next/link; `externo`: pestaña nueva). */
  href?: string
  externo?: boolean
  destructivo?: boolean
  disabled?: boolean
  icono?: ReactNode
}

export function ChipEstado({ texto, tono, title }: { texto: string; tono: Tono; title?: string }) {
  return <span className={cn("inline-block rounded px-1.5 py-0.5 text-[11px] font-medium leading-tight", CHIP[tono])} title={title}>{texto}</span>
}

/** Caja de la sección: ícono + título + contador + frase gris (y controles a la derecha). */
export function SeccionSaldo({ id, icono: Icono, tonoIcono, titulo, contador, frase, ayuda, controles, children, pie }: {
  id?: string
  icono: LucideIcon
  tonoIcono: Tono
  titulo: string
  contador?: number
  frase?: ReactNode
  /** Explicación larga del encabezado (como `title`). */
  ayuda?: string
  controles?: ReactNode
  children: ReactNode
  pie?: ReactNode
}) {
  return (
    <section id={id} className="rounded-lg border bg-card text-card-foreground text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-2" title={ayuda}>
        <Icono className={cn("h-4 w-4 shrink-0", ICONO[tonoIcono])} />
        <h3 className="font-semibold">{titulo}</h3>
        {contador !== undefined && (
          <span className="rounded-full bg-muted px-2 text-[11px] font-medium tabular-nums text-muted-foreground">{contador}</span>
        )}
        {ayuda && <span className="cursor-help text-xs text-muted-foreground">(?)</span>}
        <span className="flex-1" />
        {frase && <span className="text-xs text-muted-foreground">{frase}</span>}
        {controles}
      </div>
      <div className="divide-y">{children}</div>
      {pie}
    </section>
  )
}

function Principal({ a }: { a: AccionFila }) {
  const cls = "h-7 px-2.5 text-xs"
  if (a.href) {
    return (
      <Button asChild size="sm" className={cls}>
        {a.externo ? <a href={a.href} target="_blank" rel="noreferrer">{a.icono}{a.texto}</a> : <Link href={a.href}>{a.icono}{a.texto}</Link>}
      </Button>
    )
  }
  return (
    <Button size="sm" className={cls} disabled={a.disabled} onClick={a.onClick}>
      {a.icono}{a.texto}
    </Button>
  )
}

/** El menú «⋯» con el resto de las acciones (no se muestra si no hay ninguna). */
export function MenuMas({ acciones }: { acciones: AccionFila[] }) {
  if (!acciones.length) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" className="h-7 w-7" aria-label="Más acciones" title="Más acciones">
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {acciones.map((a) =>
          a.href ? (
            <DropdownMenuItem key={a.texto} asChild>
              {a.externo ? <a href={a.href} target="_blank" rel="noreferrer">{a.icono}{a.texto}</a> : <Link href={a.href}>{a.icono}{a.texto}</Link>}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem key={a.texto} variant={a.destructivo ? "destructive" : "default"} disabled={a.disabled} onClick={a.onClick}>
              {a.icono}{a.texto}
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Una fila: 4 columnas desde 640 px, apilada en celular.
 * `acciones`: lo de la derecha ya armado (Acopios); si no, `principal` + `menu`.
 */
export function FilaSaldo({ estado, tono, linea, que, detalle, barra, textoBarra, principal, menu, acciones, debajo, onClick, seleccionada }: {
  estado: string
  tono: Tono
  /** Línea chica debajo del estado (fecha · planta o número de NP). */
  linea?: ReactNode
  /** Cliente · obra, en negrita. */
  que: ReactNode
  /** En gris, debajo (hormigón · R/X · NP · bombeo, mensajes). */
  detalle?: ReactNode
  /** Porcentaje usado (0–100); null/undefined = sin barra. */
  barra?: { pct: number; tono: Tono } | null
  textoBarra?: ReactNode
  principal?: AccionFila | null
  menu?: AccionFila[]
  acciones?: ReactNode
  /** Lo que se despliega debajo de la fila (más información, «Ya la devolví», detalle del acopio). */
  debajo?: ReactNode
  onClick?: () => void
  seleccionada?: boolean
}) {
  return (
    <div className={cn(seleccionada && "bg-muted/40")}>
      <div
        className={cn(
          "grid grid-cols-1 gap-x-3 gap-y-1.5 px-3 py-2 text-xs sm:grid-cols-[110px_minmax(0,1fr)_150px_auto] sm:items-center",
          onClick && "cursor-pointer hover:bg-muted/40",
        )}
        onClick={onClick}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 sm:block">
          <ChipEstado texto={estado} tono={tono} />
          {linea && <div className="text-[11px] leading-snug text-muted-foreground tabular-nums sm:mt-0.5">{linea}</div>}
        </div>
        <div className="min-w-0 break-words">
          <div className="font-semibold leading-snug">{que}</div>
          {detalle && <div className="leading-snug text-muted-foreground">{detalle}</div>}
        </div>
        <div className="min-w-0">
          {barra && (
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div className={cn("h-full rounded-full", BARRA[barra.tono])} style={{ width: `${Math.min(100, Math.max(0, barra.pct))}%` }} />
            </div>
          )}
          {textoBarra && <div className={cn("text-[11px] leading-snug tabular-nums text-muted-foreground", barra && "mt-0.5")}>{textoBarra}</div>}
        </div>
        <div className="flex items-center gap-1.5 sm:justify-end" onClick={onClick ? (e) => e.stopPropagation() : undefined}>
          {acciones ?? (
            <>
              {principal && <Principal a={principal} />}
              <MenuMas acciones={menu || []} />
            </>
          )}
        </div>
      </div>
      {debajo}
    </div>
  )
}

/** El resumen de arriba: una línea de chips, solo con lo que tiene algo. */
export function ResumenChips({ items }: { items: { texto: string; tono: Tono; href?: string }[] }) {
  if (!items.length) return null
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((x) => {
        const cls = cn("rounded-full px-2.5 py-1 text-xs font-medium", CHIP[x.tono])
        return x.href ? <a key={x.texto} href={x.href} className={cn(cls, "hover:underline")}>{x.texto}</a> : <span key={x.texto} className={cls}>{x.texto}</span>
      })}
    </div>
  )
}
