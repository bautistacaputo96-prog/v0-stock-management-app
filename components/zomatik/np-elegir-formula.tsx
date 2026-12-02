"use client"
/**
 * «¿Qué hormigón?» de Traer NP de Zomatik (docs/specs/2026-12-02-traer-np-primero.md, sección 11), en dos pasos: primero
 * un botón por artículo de la NP (código, nombre en Zomatik y m³); si ese artículo tiene más de una fórmula vinculada,
 * «¿Con qué fórmula?» y un botón por fórmula. Lo usan la pregunta del alta y el bloque de la NP. Sin montos.
 */
import { useEffect, useState } from "react"
import { claveArticulo, pasoElegir, textoArticuloNp, type CandidataFormula } from "@/lib/zomatik/np"

export function NpElegirFormula({ candidatas, texto, motivo, claseTexto, deshabilitado, onFormula }: {
  candidatas: CandidataFormula[]
  /** El texto del servidor (primer paso). */
  texto: string
  motivo?: string | null
  claseTexto: string
  deshabilitado?: boolean
  /** La fórmula elegida (directa si el artículo tiene una sola). */
  onFormula: (f: CandidataFormula) => void
}) {
  const [articulo, setArticulo] = useState<string | null>(null)
  // Otra respuesta del servidor: se vuelve al primer paso
  useEffect(() => setArticulo(null), [candidatas])
  const paso = pasoElegir({ candidatas, articulo, texto, motivo })
  const boton = "rounded border px-2 py-0.5 hover:bg-muted/50 disabled:opacity-50"
  return (
    <>
      <span className={claseTexto}>{paso.texto}</span>
      {paso.articulos?.map((g) => (
        <button
          key={claveArticulo(g)}
          type="button"
          disabled={deshabilitado}
          className={boton}
          onClick={() => {
            const p = pasoElegir({ candidatas, articulo: claveArticulo(g), texto, motivo })
            if (p.directa) onFormula(p.directa)
            else setArticulo(claveArticulo(g))
          }}
        >
          {textoArticuloNp(g)}
        </button>
      ))}
      {paso.formulas?.map((f) => (
        <button key={f.id} type="button" disabled={deshabilitado} className={boton} onClick={() => onFormula(f)}>{f.code}</button>
      ))}
    </>
  )
}
