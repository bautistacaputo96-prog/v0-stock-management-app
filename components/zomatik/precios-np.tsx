"use client"
/**
 * Bloque «Precios de la NP (sin IVA)» (spec 2026-12-09-np-sp-precio-items y 2026-12-11-pedido-precio-items): una fila
 * por renglón que va a la NP (hormigón, m³ bombeados, bomba, fibra) con el precio de lista y un input para poner otro.
 * Vacío = el de la lista. Lo usan la NP sin programar y el pedido de Programación (solo con «Precio en la NP»). Las filas
 * las arma `filasPreciosNp` (lib/zomatik/np.ts).
 */
import { cn } from "@/lib/utils"
import { Input } from "@/components/ui/input"
import { diferenciaConLista, lejosDeLista, precioDeTexto, precioValido, textoPrecio, type FilaPrecioNp } from "@/lib/zomatik/np"

/** Una fila con lo tipeado y cómo cambiarlo. */
export type FilaPrecioEditable = FilaPrecioNp & { valor: string; set: (v: string) => void }

export function BloquePreciosNp({ filas, avisoHormigon, actualizando, onActualizar, aviso, placeholderLista, titulo, sinLista, pie }: {
  filas: FilaPrecioEditable[]
  /** Por qué no se sabe la lista del hormigón (p. ej. «Elegí R o X…»): va en lugar de «no está en la lista». */
  avisoHormigon?: string | null
  actualizando: boolean
  onActualizar: () => void
  /** Lo que pasó con el último «Actualizar lista» (falló o fue reciente). */
  aviso?: string | null
  /** El placeholder de cada input es el precio de lista (el pedido); si no, «sin IVA» (la NP sin programar). */
  placeholderLista?: boolean
  /** Otro título (el bombeo para agregar a una NP que salió sin él, 2026-12-15): sin «vacío = el de la lista». */
  titulo?: string
  /** Lo que se dice de un renglón que no está en la lista (en lugar de «no está en la lista: poné uno…»). */
  sinLista?: string
  /** Una línea abajo (p. ej. «Se agrega a la NP en unos minutos.»). */
  pie?: string | null
}) {
  if (!filas.length) return null
  return (
    <div className="space-y-1 rounded border px-2 py-1.5 text-[12px]">
      <div className="flex items-center gap-2">
        <span className="font-medium">{titulo || "Precios de la NP (sin IVA)"}</span>
        {!titulo && <span className="text-muted-foreground">· vacío = el de la lista</span>}
        <button type="button" disabled={actualizando} className="ml-auto rounded border px-2 py-0.5 text-[11px] hover:bg-muted/50" onClick={onActualizar}>
          {actualizando ? "Actualizando…" : "Actualizar lista"}
        </button>
      </div>
      {aviso && <p className="text-amber-700">{aviso}</p>}
      {filas.map((f) => {
        const p = f.valor.trim() ? precioDeTexto(f.valor) : null
        const dif = diferenciaConLista(p, f.lista)
        return (
          <div key={f.clave} className="flex flex-wrap items-center gap-2">
            <span className="w-36 truncate">{f.etiqueta}</span>
            <span className="w-20 tabular-nums text-muted-foreground">{f.cantidad}</span>
            {f.lista !== null
              ? <span className="w-36 tabular-nums text-muted-foreground">lista $ {textoPrecio(f.lista)}{f.por}</span>
              : <span className={cn("w-36", precioValido(p) ? "text-muted-foreground" : "text-amber-700")}>{f.clave === "hormigon" && avisoHormigon ? avisoHormigon : sinLista || "no está en la lista: poné uno o la NP no sale"}</span>}
            <span className="flex items-center gap-1">$ <Input className="h-7 w-28" inputMode="decimal" value={f.valor} onChange={(e) => f.set(e.target.value)} placeholder={placeholderLista && f.lista !== null ? textoPrecio(f.lista) : "sin IVA"} /></span>
            {f.valor.trim() && !precioValido(p) && <span className="text-red-700">El precio no se entiende.</span>}
            {dif && <span className={lejosDeLista(p, f.lista) ? "text-amber-700" : "text-muted-foreground"}>{dif}</span>}
          </div>
        )
      })}
      {pie && <p className="text-muted-foreground">{pie}</p>}
    </div>
  )
}

/**
 * Los precios por renglón cuando ya salió una NP nueva del pedido (D3 de 2026-12-11): una línea gris, sin inputs.
 * «Precios en la NP: m³ bombeados $ … · Bomba pluma de la lista · ya están en la NP (para cambiarlos, en Zomatik)».
 * La bomba guardada solo cuenta si es del tipo de bomba de ahora (D2). Un renglón sin precio a mano ni de lista: el
 * aviso ámbar de siempre (sin eso la NP no sale), con «Actualizar».
 */
export function LineaPreciosEnNp({ filas, puestos, bombaTipo, nombres, actualizando, onActualizar }: {
  filas: FilaPrecioNp[]
  puestos: { bombeo_m3: number | null; bomba: number | null; bomba_tipo?: string | null; fibra_kg: number | null }
  /** El tipo de bomba del pedido ahora. */
  bombaTipo: string | null
  /** El nombre del artículo de cada renglón en Zomatik (para el aviso). */
  nombres?: Partial<Record<"bombeo_m3" | "bomba" | "fibra_kg", string>>
  actualizando: boolean
  onActualizar: () => void
}) {
  const puesto = (k: "bombeo_m3" | "bomba" | "fibra_kg") => (k === "bomba" && puestos.bomba_tipo !== bombaTipo ? null : puestos[k])
  const renglones = filas.filter((f) => f.clave !== "hormigon").map((f) => {
    const k = f.clave as "bombeo_m3" | "bomba" | "fibra_kg"
    return { f, k, v: puesto(k) }
  })
  const partes = renglones.filter((x) => precioValido(x.v) || x.f.lista !== null).map((x) => `${x.f.etiqueta} ${precioValido(x.v) ? `$ ${textoPrecio(x.v)}` : "de la lista"}`)
  const sinPrecio = renglones.filter((x) => !precioValido(x.v) && x.f.lista === null).map((x) => nombres?.[x.k] || x.f.etiqueta)
  if (!partes.length && !sinPrecio.length) return null
  return (
    <>
      {partes.length > 0 && <p className="text-xs text-muted-foreground">Precios en la NP: {partes.join(" · ")} · ya están en la NP (para cambiarlos, en Zomatik)</p>}
      {sinPrecio.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-amber-700">{sinPrecio.join(" y ")} no {sinPrecio.length === 1 ? "tiene" : "tienen"} precio en la lista. En Zomatik, en su ficha, poné «Exportar en Lista de Precios: Sí» y tocá «Actualizar». Sin eso la NP no sale.</span>
          <button type="button" disabled={actualizando} className="rounded border px-2 py-0.5 text-xs text-foreground hover:bg-muted/50" onClick={onActualizar}>
            {actualizando ? "Actualizando…" : "Actualizar"}
          </button>
        </div>
      )}
    </>
  )
}
