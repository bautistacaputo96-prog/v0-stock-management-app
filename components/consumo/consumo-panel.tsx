"use client"

/**
 * Consumo de materiales (spec docs/specs/2026-12-28-consumo-aditivos.md, fase 1). El mismo panel en dos lugares:
 *   - Materias Primas › Consumo: "En el tiempo" · "Por cliente" (cada cliente lleva a /clientes?cliente=<id>).
 *   - Clientes y obras, debajo de las obras del cliente: "Por obra" (con el botón Consumo de cada obra) · "En el tiempo".
 * Sin la función consumo_materiales en la base, avisa y no rompe nada.
 */
import { useMemo, useState } from "react"
import Link from "next/link"
import { ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  CLAVE_SUPER,
  NOMBRE_TIPO,
  materialesDisponibles,
  seriesEnElTiempo,
  tablaPorGrupo,
  type Agrupar,
  type FilaTabla,
  type MaterialDisponible,
} from "@/lib/consumo/consumo"
import { BarraFiltros, EstadoCarga, Pestanas, ResumenTotal, TablaConsumo, bajarExcel, useConsumo, useFiltrosConsumo, usePlantas, type Planta } from "@/components/consumo/consumo-comun"
import { EvolucionMaterial } from "@/components/consumo/evolucion-material"
import { usePermisos } from "@/lib/current-user"

type Props =
  | { modo: "materia-prima"; plants?: Planta[] }
  | { modo: "cliente"; plants?: Planta[]; cliente: { id: string; name: string }; onAbrirObra: (obra: { id: string; name: string }) => void }

type Vista = "tiempo" | "grupos"

/** Grupo de un cliente u obra cargado (no "Sin cliente" / nombre viejo): su id. */
const idDeGrupo = (g: string) => (/^[0-9a-f-]{36}$/i.test(g) ? g : null)

export function ConsumoPanel(props: Props) {
  const plantas = usePlantas(props.plants)
  const f = useFiltrosConsumo()
  const esCliente = props.modo === "cliente"
  const clienteId = esCliente ? props.cliente.id : null
  const [vista, setVista] = useState<Vista>(esCliente ? "grupos" : "tiempo")
  const [clave, setClave] = useState(CLAVE_SUPER)
  // La flecha a /clientes solo para quien puede ver Clientes (si no, la página lo rebota)
  const { puede } = usePermisos()
  const puedeVerClientes = puede("clientes", "ver")

  const base = { desde: f.rango.desde, hasta: f.rango.hasta, plantas: f.plantas, cliente: clienteId }
  // La lista de materiales del período (y el resumen): una fila por material, liviana
  const lista = useConsumo({ ...base, agrupar: "total" })
  const materiales = useMemo(() => materialesDisponibles(lista.filas), [lista.filas])
  const material: MaterialDisponible = materiales.find((m) => m.clave === clave) || materiales[0]
  const filtroMat = [material.nombre]
  const agruparGrupos: Agrupar = esCliente ? "obra" : "cliente"
  const tiempo = useConsumo(vista === "tiempo" ? { ...base, materiales: filtroMat, agrupar: f.verPor } : null)
  const grupos = useConsumo(vista === "grupos" ? { ...base, materiales: filtroMat, agrupar: agruparGrupos } : null)

  const totalLista = useMemo(() => tablaPorGrupo(lista.filas, material.clave).total, [lista.filas, material.clave])
  const serie = useMemo(() => seriesEnElTiempo(tiempo.filas, material.clave, f.verPor, material.unidad), [tiempo.filas, material.clave, material.unidad, f.verPor])
  const tablaTiempo = useMemo(() => tablaPorGrupo(tiempo.filas, material.clave), [tiempo.filas, material.clave])
  const tablaGrupos = useMemo(() => tablaPorGrupo(grupos.filas, material.clave), [grupos.filas, material.clave])

  const actual = vista === "tiempo" ? tiempo : grupos
  const tituloGrupo = vista === "tiempo" ? ({ dia: "Día", semana: "Semana", mes: "Mes" } as Record<string, string>)[f.verPor] || "Período" : esCliente ? "Obra" : "Cliente"
  const excel = () =>
    bajarExcel(
      actual.filas,
      tituloGrupo,
      vista === "tiempo" ? f.verPor : agruparGrupos,
      `consumo_${esCliente ? "cliente" : "mp"}_${material.esSuper ? "super" : material.nombre.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}_${f.rango.desde}_${f.rango.hasta}`,
    )

  const opciones: [Vista, string][] = esCliente ? [["grupos", "Por obra"], ["tiempo", "En el tiempo"]] : [["tiempo", "En el tiempo"], ["grupos", "Por cliente"]]

  const accion = (fila: FilaTabla) => {
    const id = idDeGrupo(fila.grupo)
    if (!id) return null
    if (props.modo === "cliente")
      return (
        <Button variant="outline" size="sm" className="h-6 px-2 text-[11px]" onClick={() => props.onAbrirObra({ id, name: fila.etiqueta })}>
          Consumo
        </Button>
      )
    if (!puedeVerClientes) return null
    return (
      <Link href={`/clientes?cliente=${id}`} className="inline-flex items-center text-muted-foreground hover:text-foreground" title="Ver el cliente">
        <ChevronRight className="h-4 w-4" />
      </Link>
    )
  }

  return (
    <div className="space-y-3">
      <BarraFiltros
        f={f}
        plantas={plantas}
        verPor={vista === "tiempo"}
        materiales={materiales}
        material={material.clave}
        onMaterial={setClave}
        onExcel={actual.estado === "ok" && actual.filas.length > 0 ? excel : undefined}
        cargando={lista.estado === "cargando" || actual.estado === "cargando"}
      />
      {lista.estado === "falta" ? (
        <EstadoCarga estado="falta" />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Pestanas opciones={opciones} valor={vista} onCambio={setVista} />
            {lista.estado === "ok" && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">
                  {material.nombre} · {material.unidad} {!material.esSuper && `(${NOMBRE_TIPO[material.tipo]})`}
                </span>
                <ResumenTotal total={totalLista} material={material} />
              </div>
            )}
          </div>
          <EstadoCarga estado={actual.estado} vacio={actual.filas.length === 0} />
          {actual.filas.length > 0 && vista === "tiempo" && (
            <>
              <div className="rounded-md border p-2">
                <EvolucionMaterial puntos={serie.puntos} tendencia={serie.tendencia} material={material} />
              </div>
              <TablaConsumo filas={tablaTiempo.filas} total={tablaTiempo.total} material={material} tituloGrupo={tituloGrupo} agrupar={f.verPor} />
            </>
          )}
          {actual.filas.length > 0 && vista === "grupos" && (
            <TablaConsumo filas={tablaGrupos.filas} total={tablaGrupos.total} material={material} tituloGrupo={tituloGrupo} agrupar={agruparGrupos} accion={accion} />
          )}
        </>
      )}
    </div>
  )
}
