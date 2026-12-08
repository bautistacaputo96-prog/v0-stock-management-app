"use client"
/**
 * Materias Primas · «Artículo Zomatik» de cada árido de la planta (docs/specs/2026-12-03-np-aridos.md, sección 4.3 y
 * desvío 1): el código y el nombre del artículo vinculado, con «Cambiar» para cambiarlo o quitarlo (materia_prima.editar,
 * con motivo a Actividad). Usa el mismo servidor que el vincular del traer: nunca pisa sin aviso (si el artículo está en
 * otro material, ofrece pasarlo). Sin la migración no se muestra nada.
 */
import { useCallback, useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { CampoMotivo, motivoValido } from "@/components/motivo"
import { usePermisos } from "@/lib/current-user"
import { cargarVinculos, vincularMaterialArido, type VinculoMaterial } from "@/lib/zomatik/np-aridos-cliente"

/** Los vínculos de los áridos de la planta, por material. `activo` false: sin la migración. */
export function useVinculosAridos(plantId: string) {
  const [estado, setEstado] = useState<{ activo: boolean; porMaterial: Record<string, VinculoMaterial> }>({ activo: false, porMaterial: {} })
  const recargar = useCallback(async () => {
    if (!plantId) return
    const r = await cargarVinculos(plantId)
    setEstado({ activo: r.migracion, porMaterial: Object.fromEntries(r.materiales.map((m) => [m.id, m])) })
  }, [plantId])
  useEffect(() => {
    recargar()
  }, [recargar])
  return { ...estado, recargar }
}

/** La línea del artículo en la tarjeta del material (solo áridos), con «Cambiar». */
export function ArticuloZomatik({ vinculo, plantId, onCambio }: { vinculo: VinculoMaterial | undefined; plantId: string; onCambio: () => void }) {
  const { puede } = usePermisos()
  const [abierto, setAbierto] = useState(false)
  if (!vinculo) return null
  return (
    <div className="mb-3 flex items-center justify-between gap-2 text-xs">
      <span className="text-muted-foreground">
        Artículo Zomatik:{" "}
        {vinculo.zomatik_articulo_codigo ? (
          <span className="text-foreground">{vinculo.zomatik_articulo_codigo}{vinculo.articulo_nombre ? ` · ${vinculo.articulo_nombre}` : ""}</span>
        ) : (
          "sin vincular"
        )}
      </span>
      {puede("materia_prima", "editar") && (
        <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => setAbierto(true)}>
          Cambiar
        </Button>
      )}
      {abierto && <DialogoArticulo vinculo={vinculo} plantId={plantId} onCerrar={() => setAbierto(false)} onCambio={onCambio} />}
    </div>
  )
}

function DialogoArticulo({ vinculo, plantId, onCerrar, onCambio }: { vinculo: VinculoMaterial; plantId: string; onCerrar: () => void; onCambio: () => void }) {
  const [codigo, setCodigo] = useState(vinculo.zomatik_articulo_codigo ? String(vinculo.zomatik_articulo_codigo) : "")
  const [motivo, setMotivo] = useState("")
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** El artículo está en otro material: se ofrece pasarlo (con confirmación). */
  const [enOtro, setEnOtro] = useState<string | null>(null)
  const actual = vinculo.zomatik_articulo_codigo
  const n = Number(codigo.trim())
  const codigoValido = /^\d{1,10}$/.test(codigo.trim()) && n > 0
  const pideMotivo = actual !== null || enOtro !== null

  async function guardar(o: { quitar?: boolean; mover?: boolean } = {}) {
    setEnviando(true)
    setError(null)
    const r = await vincularMaterialArido({
      materialId: vinculo.id, plantId, articuloCodigo: o.quitar ? null : n,
      // El diálogo es la confirmación explícita de cambiar el artículo de ESTE material
      reemplazar: true, mover: !!o.mover, motivo: motivo.trim() || undefined,
    })
    setEnviando(false)
    if (r.ok) {
      onCambio()
      onCerrar()
      return
    }
    if (r.motivo === "en_otro") setEnOtro(r.error)
    else setError(r.error)
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onCerrar()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Artículo Zomatik · {vinculo.name}</DialogTitle>
          <DialogDescription>
            {actual ? `Hoy: ${actual}${vinculo.articulo_nombre ? ` · ${vinculo.articulo_nombre}` : ""}.` : "Hoy no está vinculado."} Lo usan las NP de áridos.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1">
            <Label htmlFor="articulo-zomatik">Código del artículo</Label>
            <Input id="articulo-zomatik" className="h-8 w-32" inputMode="numeric" value={codigo} onChange={(e) => { setCodigo(e.target.value); setEnOtro(null) }} />
            {vinculo.sugerido && vinculo.sugerido !== actual && (
              <p className="text-xs text-muted-foreground">
                Sugerido: {vinculo.sugerido}{" "}
                <button type="button" className="underline" onClick={() => { setCodigo(String(vinculo.sugerido)); setEnOtro(null) }}>Usar</button>
              </p>
            )}
          </div>
          {enOtro && <p className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">{enOtro}</p>}
          <CampoMotivo id="motivo-articulo" label={pideMotivo ? "Motivo (obligatorio)" : "Motivo (opcional)"} value={motivo} onChange={setMotivo} ejemplo="Ej: estaba vinculado con otro artículo" />
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter className="gap-2">
          {actual !== null && (
            <Button type="button" variant="outline" className="text-destructive" disabled={enviando || !motivoValido(motivo)} onClick={() => guardar({ quitar: true })}>
              Quitar vínculo
            </Button>
          )}
          {enOtro ? (
            <Button type="button" disabled={enviando || !codigoValido || !motivoValido(motivo)} onClick={() => guardar({ mover: true })}>
              {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : "Sí, pasarlo a este material"}
            </Button>
          ) : (
            <Button type="button" disabled={enviando || !codigoValido || n === actual || (pideMotivo && !motivoValido(motivo))} onClick={() => guardar()}>
              {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : "Guardar"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
