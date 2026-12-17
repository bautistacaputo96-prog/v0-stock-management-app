"use client"

/**
 * Campanita de avisos del encabezado (17/12/2026). Lee /api/avisos (solo los avisos de la sesión) cada 60 s y al volver
 * a la pestaña. Sin la migración 202612171500 (o sin sesión) no se muestra.
 */
import { useCallback, useEffect, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { Bell } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

type Aviso = { id: string; tipo: string; titulo: string; texto: string; link: string | null; creado_at: string; leido_at: string | null }

const REFRESCO_MS = 60_000
const ZONA = "America/Argentina/Buenos_Aires"

function cuando(iso: string): string {
  const d = new Date(iso)
  const dia = (x: Date) => x.toLocaleDateString("es-AR", { timeZone: ZONA })
  const hora = d.toLocaleTimeString("es-AR", { timeZone: ZONA, hour: "2-digit", minute: "2-digit", hour12: false })
  const hoy = new Date()
  const ayer = new Date(hoy.getTime() - 86_400_000)
  if (dia(d) === dia(hoy)) return `hoy ${hora}`
  if (dia(d) === dia(ayer)) return `ayer ${hora}`
  return `${d.toLocaleDateString("es-AR", { timeZone: ZONA, day: "2-digit", month: "2-digit" })} ${hora}`
}

export function CampanitaAvisos() {
  const router = useRouter()
  const pathname = usePathname()
  const [disponible, setDisponible] = useState(false)
  const [avisos, setAvisos] = useState<Aviso[]>([])
  const [abierto, setAbierto] = useState(false)

  const leer = useCallback(async () => {
    try {
      const r = await fetch("/api/avisos", { cache: "no-store" })
      if (!r.ok) return
      const j = await r.json()
      setDisponible(j?.disponible === true)
      setAvisos(Array.isArray(j?.avisos) ? j.avisos : [])
    } catch {
      /* sin internet: queda lo último que se leyó */
    }
  }, [])

  useEffect(() => {
    void leer()
    const t = setInterval(() => { if (document.visibilityState === "visible") void leer() }, REFRESCO_MS)
    const alVolver = () => { if (document.visibilityState === "visible") void leer() }
    document.addEventListener("visibilitychange", alVolver)
    window.addEventListener("focus", alVolver)
    return () => {
      clearInterval(t)
      document.removeEventListener("visibilitychange", alVolver)
      window.removeEventListener("focus", alVolver)
    }
  }, [leer])

  const marcar = useCallback(async (cuerpo: { accion: "leido"; id: string } | { accion: "todos_leidos" }) => {
    const ahora = new Date().toISOString()
    setAvisos((xs) => xs.map((a) => (cuerpo.accion === "todos_leidos" || a.id === cuerpo.id ? { ...a, leido_at: a.leido_at || ahora } : a)))
    try {
      await fetch("/api/avisos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) })
    } catch {
      /* se vuelve a leer en el próximo refresco */
    }
  }, [])

  if (!disponible) return null
  const noLeidos = avisos.filter((a) => !a.leido_at).length

  function tocar(a: Aviso) {
    if (!a.leido_at) void marcar({ accion: "leido", id: a.id })
    if (!a.link) return
    setAbierto(false)
    // Misma pantalla con otra pestaña (?pestana=…): se recarga para que la abra
    if (a.link.split("?")[0] === pathname) window.location.assign(a.link)
    else router.push(a.link)
  }

  return (
    <Popover open={abierto} onOpenChange={(v) => { setAbierto(v); if (v) void leer() }}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="relative h-9 w-9 p-0" title={noLeidos ? `${noLeidos} aviso${noLeidos > 1 ? "s" : ""} sin leer` : "Avisos"}>
          <Bell className="h-5 w-5" />
          {noLeidos > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold leading-none text-white">
              {noLeidos > 99 ? "99+" : noLeidos}
            </span>
          )}
          <span className="sr-only">Avisos</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[calc(100vw-1.5rem)] max-w-sm p-0">
        <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
          <span className="text-sm font-semibold">Avisos</span>
          {noLeidos > 0 && (
            <button className="text-xs font-medium text-primary underline" onClick={() => void marcar({ accion: "todos_leidos" })}>
              Marcar todo como leído
            </button>
          )}
        </div>
        {!avisos.length ? (
          <p className="px-3 py-4 text-sm text-muted-foreground">No tenés avisos.</p>
        ) : (
          <ul className="max-h-[60vh] overflow-y-auto">
            {avisos.map((a) => (
              <li key={a.id} className="border-b last:border-b-0">
                <button
                  className={cn("flex w-full gap-2 px-3 py-2 text-left hover:bg-muted", !a.leido_at && "bg-primary/5")}
                  onClick={() => tocar(a)}
                >
                  <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", a.leido_at ? "bg-transparent" : "bg-red-600")} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className={cn("block text-sm", !a.leido_at && "font-semibold")}>{a.titulo}</span>
                    <span className="block break-words text-xs text-foreground/80">{a.texto}</span>
                    <span className="block text-[11px] text-muted-foreground">{cuando(a.creado_at)}{!a.leido_at ? " · sin leer" : ""}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}
