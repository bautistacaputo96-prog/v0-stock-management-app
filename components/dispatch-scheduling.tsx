"use client"

// Dispatch scheduling component
import { useState, useEffect, useMemo, useRef } from "react"
import { createClient } from "@/lib/supabase/client"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useToast } from "@/hooks/use-toast"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Plus, ChevronLeft, ChevronRight, ChevronDown, Clock, MapPin, Truck, AlertTriangle, X, Calendar, Check, ChevronsUpDown, MoreHorizontal, Pencil, Trash2, UserPlus, TruckIcon, Printer, RefreshCw, Link2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { format, addDays, startOfWeek, addWeeks, subWeeks, isSameDay, parseISO, setHours, setMinutes, addMinutes } from "date-fns"
import { es } from "date-fns/locale"
import { AddClientDialog } from "@/components/add-client-dialog"
import { BuscadorCliente } from "@/components/clientes/buscador-cliente"
import { AddMixerDialog } from "@/components/add-mixer-dialog"
import { AddConstructionSiteDialog } from "@/components/add-construction-site-dialog"
import { currentUserName, useFuncionesNuevas, usePermisos } from "@/lib/current-user"
import { logActivity, logCambio, logDeletion } from "@/lib/activity-log"
import { CampoMotivo, ConfirmarConMotivo, motivoValido } from "@/components/motivo"
import { FINALIDADES, cargarEmpresasBombeo, textoBomba, type EmpresaBombeo } from "@/lib/maestros"
// Fase 2 (solo con el interruptor de funciones nuevas)
import { NuevoBadge } from "@/components/nuevo-badge"
// Fase 3: distintivo "Suspendido" y tipo de remito del pedido
import { textoMotivo } from "@/lib/despacho"
const textoRemitoTipo = (t: "R" | "X" | null | undefined) => (t === "R" ? "Con factura · R" : t === "X" ? "Sin factura · X" : "Según obra o cliente")
import { GerenciadorViajes, type PedidoGerenciador } from "@/components/gerenciador-viajes"
import { parametrosDePlanta, type Parametros } from "@/lib/planificador"
import { cargarViajes, generarViajes, chocaEnBoca, horariosSinChoque, regenerarViajesPedido, cambiosQueRearman, totalViajes, descarga8De, type ViajeRow, type OtroPedido, type PedidoParaViajes } from "@/lib/viajes"
// Tiempos reales del GPS (con el interruptor): docs/migracion-loop/tiempos-gps-programacion.md
import { parametrosConGps, conTiemposGps, tiemposDelPedido, textoFuente, textoViajesGps, textoDescargaObra, m3ParaSugerir, type FuenteTiempo } from "@/lib/viajes"
import { cancelarPedido, errorCantidadPedido } from "@/lib/programacion-acciones"
import { cargarTiemposGps, type TiemposGps } from "@/lib/gps-viajes"
import { ObraUbicacion, type UbicacionObra } from "@/components/obra-ubicacion"
import { NpBloque } from "@/components/zomatik/np-bloque"
import { coincideBusqueda } from "@/lib/buscar-texto"
import { NpChip } from "@/components/zomatik/np-chip"
import { NpSaldos, type ResumenNp } from "@/components/zomatik/np-saldos"
import { veTableroNuevo } from "@/components/despacho/pantalla-despacho"
import { FilaSaldo, ResumenChips, SeccionSaldo, m3t, numeroCortoNp, type AccionFila, type Tono } from "@/components/zomatik/fila-saldo"
import { NpSinProgramarDialogo } from "@/components/zomatik/np-sin-programar"
import { MSJ_SIN_PROGRAMAR, precargaDeNp } from "@/lib/zomatik/sin-programar"
import { NpPregunta, type ProyectoAlta } from "@/components/zomatik/np-pregunta"
import { NpAlertaSaldo } from "@/components/zomatik/np-alerta-saldo"
import { NpCancelarPregunta, npDespuesDeCancelar, npsEnZomatik, type DecisionNpCancelar } from "@/components/zomatik/np-cancelar"
import { avisarNp, cargarNpSaldos, cargarNpSinProgramar, edicionesTrabadas, estadoNpDePedido, generarNpAhora, resolverEdicionNp, tieneEdicionPorHacer, useNp, usePasadaNp, type EdicionNp, type EleccionNp, type EstadoPedidoNp, type NpFila, type NpSaldo, type NpSinProgramar, type BombeoSinProgramar } from "@/lib/zomatik/np-cliente"
import { VincularCartel } from "@/components/zomatik/vincular-cartel"
import { NpEsperando } from "@/components/zomatik/np-esperando"
import { PRECIOS_ITEMS_VACIOS, PRECIO_NP_VACIO, VIGENTES, comprobanteDeNumero, completarConNpTraida, esFaltaDeVinculo, fechaDelPedidoPorNp, itemsParaEnviar, precioParaEnviar, type PreciosItemsForm, type PrecioNpForm } from "@/lib/zomatik/np"
import { descarteCubre, msjNoGuardaHaySaldo, type BloqueoSaldo, type DescarteSaldoForm } from "@/lib/zomatik/np-aviso-saldo"
import { FILTRO_NO_PENDIENTES, rangoPendientesAnteriores } from "@/lib/zomatik/np-reservada"
import { puedeGenerarNpSinProgramar, puedeVincularDesdePedido, puedeVincularOtraPlanta } from "@/lib/permisos"
import { normalizarLocalidad } from "@/lib/geo-direccion"
import { BOLSITA_FIBRA_KG, errorFibraKgM3, fibraKgM3, kgDeFibra, textoBolsitas, textoKg } from "@/lib/fibra"
import { MSJ_SUPER, faltaColumnaSuper, sinColumnaSuper, textoSugeridoPedido } from "@/lib/super"
import { cargarDosisSuper } from "@/lib/super-cliente"
import { Checkbox } from "@/components/ui/checkbox"
import { FIBRA_AVISO_ULTIMOS, avisoPedidoSinFibra, type AvisoSinFibra } from "@/lib/fibra-aviso"
import {
  HABITUAL_LEER, avisoHabitual, avisoObraHabitual, precargaPedido, textoPrecarga, ultimoPedido, valorHabitual,
  type AvisoHabitual, type CampoPrecarga, type PedidoHabitual,
} from "@/lib/pedido-habitual"
import { avisoRemitoPedido, tipoEsperado, type AvisoRemitoPedido, type NpDelPedido, type ProyectoObraRemito, type TipoRx } from "@/lib/remito-aviso"
import { AYUDA_BOMBA_UNIDADES, bombeoAdicional, bombeoDelPedido, bombeoParaGuardar, errorBombaUnidades, revisarBombaM3, faltanColumnasBombeo, m3BombeadosAlCambiar, numeroBomba, sinColumnasBombeo, textoBombeo, textoBombeoNp } from "@/lib/bombeo"

type Plant = { id: string; name: string }
/** Lo que la precarga no pisa si lo tocó la persona o lo trajo una NP: lo habitual y el bombeo (spec 2026-12-09, 7.4). */
type CampoTocado = CampoPrecarga | "bomba_tipo" | "bomba_unidades" | "bomba_m3"
/** Un proyecto abierto del cliente, como lo devuelve /api/zomatik/np/proyectos (para el R/X) */
type ProyectoHab = { codigo: number; numero: string; obra: string | null; remito?: "R" | "X" | null; de_la_obra?: boolean }
type Client = { id: string; name: string; cuit?: string | null; construction_sites?: ConstructionSite[]; remito_tipo?: "R" | "X" | null; zomatik_codigo?: number | null }
type ConstructionSite = {
  id: string; name: string; address: string | null; client_id: string;
  localidad?: string | null; gps_lat?: number | null; gps_lng?: number | null;
  travel_time_minutes: number; unload_time_minutes: number; requires_pump: boolean;
  reception_hours_start: string | null; reception_hours_end: string | null;
  remito_tipo?: "R" | "X" | null; // fase 3
}
type Mixer = { id: string; license_plate: string; capacity_m3: number; status: string }
type Formula = { id: string; name: string; code: string; useful_life_minutes: number; plant_id: string; zomatik_articulo_codigo?: number | null; zomatik_vinculo?: string | null }
type ScheduledDispatch = {
  id: string; plant_id: string; client_id: string; construction_site_id: string;
  formula_id: string; mixer_id: string | null; quantity_m3: number;
  scheduled_arrival_time: string; scheduled_departure_time: string; status: string;
  observations: string | null; is_urgent: boolean; fiber_kg_per_m3?: number | null; metodo_descarga?: "bomba" | "directo" | null;
  created_by?: string | null;
  // Fase 1 (nulos hasta aplicar la migración)
  finalidad?: string | null; bomba_la_pone?: "rebucret" | "cliente" | null; bomba_empresa_id?: string | null; bomba_hora?: string | null;
  // Bombeo en la NP (spec 2026-12-02; no existen hasta aplicar la migración)
  bomba_tipo?: "arrastre" | "pluma" | null; bomba_unidades?: number | null; bomba_m3?: number | null;
  // Fase 2 (nulos hasta aplicar la migración)
  m3_por_viaje?: number | null; espaciado_min?: number | null; confirmado_at?: string | null; confirmado_por?: string | null;
  viaje_min?: number | null; descarga_min?: number | null; // fase 2b
  dispatched_m3?: number | null;
  // Fase 3 (nulos hasta aplicar la migración): tipo de remito y suspendido
  remito_tipo?: "R" | "X" | null; suspendido_at?: string | null; suspendido_motivo_tipo?: string | null;
  // Super (spec 2026-12-28-super-programacion; no existe hasta aplicar la migración 202612281300)
  con_super?: boolean | null;
  clients?: Client; construction_sites?: ConstructionSite; formulas?: Formula; mixers?: Mixer;
}

const STATUS_COLORS: Record<string, string> = {
  scheduled: "bg-blue-100 text-blue-800 border-blue-300",
  confirmed: "bg-green-100 text-green-800 border-green-300",
  loading: "bg-yellow-100 text-yellow-800 border-yellow-300",
  in_transit: "bg-purple-100 text-purple-800 border-purple-300",
  delivered: "bg-gray-100 text-gray-800 border-gray-300",
  completed: "bg-green-100 text-green-800 border-green-400",
  cancelled: "bg-red-100 text-red-800 border-red-300 line-through",
}

const PLANT_BADGE_COLORS = [
  "bg-emerald-100 text-emerald-800 border-emerald-300",
  "bg-orange-100 text-orange-800 border-orange-300",
  "bg-sky-100 text-sky-800 border-sky-300",
  "bg-pink-100 text-pink-800 border-pink-300",
]

const HOURS = Array.from({ length: 14 }, (_, i) => i + 6) // 6:00 to 19:00

function FormulaCombobox({ formulas, value, onChange }: { formulas: Formula[]; value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false)
  // Filtro propio (no el de la lista): encuentra por partes, sin importar guiones, espacios ni paréntesis
  const [buscar, setBuscar] = useState("")
  const selectedFormula = formulas.find((f) => f.id === value)
  
  // Ordenar por nombre primero, luego por código
  const sortedFormulas = [...formulas].sort((a, b) => {
    const nameCompare = a.name.localeCompare(b.name)
    if (nameCompare !== 0) return nameCompare
    return a.code.localeCompare(b.code)
  })

  return (
    <Popover open={open} onOpenChange={(v) => { setOpen(v); if (!v) setBuscar("") }}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal">
          {selectedFormula ? (selectedFormula.name && selectedFormula.name !== selectedFormula.code ? `${selectedFormula.name} (${selectedFormula.code})` : selectedFormula.code) : "Buscar formula..."}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[300px] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Buscar fórmula (ej: h21 620)" value={buscar} onValueChange={setBuscar} />
          <CommandList className="max-h-[200px]">
            <CommandEmpty>No se encontró la fórmula.</CommandEmpty>
            <CommandGroup>
              {sortedFormulas.filter((f) => coincideBusqueda(buscar, f.code, f.name)).map((f) => (
                <CommandItem
                  key={f.id}
                  value={f.id}
                  onSelect={() => {
                    onChange(f.id)
                    setOpen(false)
                  }}
                >
                  <Check className={cn("mr-2 h-4 w-4", value === f.id ? "opacity-100" : "opacity-0")} />
                  <span className="font-medium">{f.code}</span>
                  {f.name && f.name !== f.code && <span className="ml-2 text-muted-foreground text-xs">{f.name}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** Selector con búsqueda por texto, para listas largas (clientes, obras). */
export function SearchableSelect({
  items,
  value,
  onChange,
  placeholder = "Buscar...",
  emptyText = "Sin resultados",
  disabled = false,
}: {
  items: { id: string; label: string; hint?: string }[]
  value: string
  onChange: (v: string) => void
  placeholder?: string
  emptyText?: string
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const selected = items.find((i) => i.id === value)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="w-full justify-between font-normal"
        >
          <span className="truncate">{selected ? selected.label : placeholder}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] min-w-[280px] p-0" align="start">
        <Command>
          <CommandInput placeholder={placeholder} />
          <CommandList className="max-h-[220px]">
            <CommandEmpty>{emptyText}</CommandEmpty>
            <CommandGroup>
              {items.map((i) => (
                <CommandItem
                  key={i.id}
                  // El id al final evita que dos clientes u obras con el mismo nombre se confundan
                  value={`${i.label} ${i.hint || ""} ${i.id}`}
                  onSelect={() => {
                    onChange(i.id)
                    setOpen(false)
                  }}
                >
                  <Check className={cn("mr-2 h-4 w-4", value === i.id ? "opacity-100" : "opacity-0")} />
                  <span className="truncate">{i.label}</span>
                  {i.hint && <span className="ml-2 text-muted-foreground text-xs truncate">{i.hint}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** Título de sección del formulario del pedido (estilo denso de despacho). Fuera del componente, para no perder el foco. */
function SeccionPedido({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="border-b pb-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{titulo}</div>
      {children}
    </div>
  )
}

/** Lo mismo que frena el DELETE en la base (202610231000_zomatik_np_saldo.sql): una NP no anulada que ya llegó (o pudo
 * llegar) a Zomatik. Con eso el pedido no se borra: se cancela. */
const PASOS_EN_ZOMATIK = ["grabar", "verificar", "grabar_cortado", "buscar_marca"]
function tieneNpQueFrenaBorrar(nps: NpFila[] | undefined | null): boolean {
  return (nps || []).some((x) => x.estado !== "anulada" && !((x.estado === "pendiente" || x.estado === "error") && !PASOS_EN_ZOMATIK.includes(x.paso || "")))
}

/** Estado de la NP de un pendiente, en palabras (sin montos). */
function textoEstadoNpPendiente(x: NpFila): string {
  if (x.estado === "anulada") return "anulada"
  if (x.estado === "vaciada") return "vaciada en Zomatik"
  if (x.estado === "vaciar" || x.estado === "vaciando") return "se está vaciando en Zomatik"
  if (x.estado === "revisar") return "para revisar"
  if (x.estado === "error") return "con error"
  if (x.estado === "pendiente" || x.estado === "generando") return "todavía no está en Zomatik"
  if (x.saldo_decision === "cerrada") return "dada de baja en Zomatik"
  return x.traida ? "en Zomatik (traída), sin remitir" : "en Zomatik, sin remitir"
}

export function DispatchScheduling({ plants }: { plants: Plant[] }) {
  const [selectedPlant, setSelectedPlant] = useState("all") // "all" para todas las plantas
  const [currentWeekStart, setCurrentWeekStart] = useState(startOfWeek(new Date(), { weekStartsOn: 1 }))
  const [dispatches, setDispatches] = useState<ScheduledDispatch[]>([])
  // Pendientes de días anteriores: pedidos que ya pasaron sin despacharse (debajo de la tabla)
  const [pendientes, setPendientes] = useState<ScheduledDispatch[]>([])
  // Pendientes: cuál está desplegado (más información)
  const [pendienteAbierto, setPendienteAbierto] = useState<string | null>(null)
  const [clients, setClients] = useState<Client[]>([])
  const [mixers, setMixers] = useState<Mixer[]>([])
  const [formulas, setFormulas] = useState<Formula[]>([])
  const [empresasBombeo, setEmpresasBombeo] = useState<EmpresaBombeo[]>([])
  const [loading, setLoading] = useState(true)
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  // Formulario del pedido: "Más datos" arranca plegado; "Repetir el último pedido de esta obra"
  const [masDatos, setMasDatos] = useState(false)
  const [repitiendo, setRepitiendo] = useState(false)
  const [selectedDate, setSelectedDate] = useState<Date | null>(null)
  const [selectedHour, setSelectedHour] = useState<number | null>(null)
  const [editingDispatch, setEditingDispatch] = useState<ScheduledDispatch | null>(null)
  const [deleteDispatch, setDeleteDispatch] = useState<ScheduledDispatch | null>(null)
  const [newDispatchPlant, setNewDispatchPlant] = useState("") // Planta para nuevo despacho
  
  // Inicializar newDispatchPlant cuando las plantas estén disponibles
  useEffect(() => {
    if (plants.length > 0 && !newDispatchPlant) {
      setNewDispatchPlant(plants[0].id)
    }
  }, [plants, newDispatchPlant])
  const [saving, setSaving] = useState(false)
  // ¿La base tiene las columnas del bombeo (spec 2026-12-02, migración 202612021200)? null = todavía no se sabe (se
  // asume que sí y, si al guardar faltan, se guarda sin ellas). Sin ellas, el formulario no pide el tipo de bomba
  const [columnasBombeo, setColumnasBombeo] = useState<boolean | null>(null)
  useEffect(() => {
    let vivo = true
    createClient().from("scheduled_dispatches").select("bomba_tipo").limit(1).then(({ error }: { error: { code?: string; message?: string } | null }) => {
      if (vivo) setColumnasBombeo(!(error && (error.code === "42703" || /bomba_tipo/.test(error.message || ""))))
    })
    return () => { vivo = false }
  }, [])
  // ¿La base tiene scheduled_dispatches.con_super (migración 202612281300)? Mismo patrón que el bombeo: sin la columna
  // la casilla no aparece y, si al guardar falta, se guarda sin ella
  const [columnaSuper, setColumnaSuper] = useState<boolean | null>(null)
  useEffect(() => {
    let vivo = true
    createClient().from("scheduled_dispatches").select("con_super").limit(1).then(({ error }: { error: { code?: string; message?: string } | null }) => {
      if (vivo) setColumnaSuper(!(error && (error.code === "42703" || /con_super/.test(error.message || ""))))
    })
    return () => { vivo = false }
  }, [])
  // Dosis de super sugerida (L/m³) de cada fórmula: solo informativa (no se descuenta)
  const [dosisSuper, setDosisSuper] = useState<Record<string, number | null>>({})
  const [cuitPrompt, setCuitPrompt] = useState("")
  const { toast } = useToast()
  // Fase 0c-1: permisos. Ajustar un pedido = programacion.editar, o cargar y que el pedido sea propio
  const { puede, ajustaPedido, esGerencial, usuario } = usePermisos()
  // Vincular con Zomatik desde el pedido (04/11): programacion.cargar o editar
  const puedeVincular = puedeVincularDesdePedido(usuario)
  // El artículo de la otra planta (10/12/2026): quien corrige pedidos o un gerencial, con confirmación
  const puedeOtraPlanta = puedeVincularOtraPlanta(usuario)
  // Viaje y descarga los calcula el sistema (GPS, ruta o planta): quien programa no los toca; solo un gerencial los corrige
  const corrigeTiempos = esGerencial
  const puedeCrear = puede("programacion", "cargar")
  const [motivo, setMotivo] = useState("")
  const [cancelar, setCancelar] = useState<ScheduledDispatch | null>(null)
  // Cambio de la NP trabado (spec 2026-11-18, 7.3): "Dejar la NP como está" pide motivo (solo gerenciales)
  const [dejarNp, setDejarNp] = useState<{ pedido: ScheduledDispatch; np: NpFila; edicion: EdicionNp } | null>(null)
  // Al cancelar: las NP del pedido que ya están en Zomatik (null = leyendo) y qué hacer con ellas (28/10)
  const [npCancelarNps, setNpCancelarNps] = useState<NpFila[] | null>([])
  const [npCancelarDecision, setNpCancelarDecision] = useState<DecisionNpCancelar | null>(null)
  // Zomatik Z2: NP nueva o de un proyecto (la guarda el servidor al avisar el pedido)
  const NP_NUEVA: EleccionNp = { tipo: "nueva", proyecto_codigo: null, tope_m3: null }
  const [npEleccion, setNpEleccion] = useState<EleccionNp>(NP_NUEVA)
  // La NP con saldo (o sin programar) elegida: para la línea «Va a la NP» del bombeo (lo que va a la NP adicional)
  const [npSaldoElegida, setNpSaldoElegida] = useState<NpSaldo | null>(null)
  // Al editar: la elección guardada llega con el estado de la NP de ESE pedido (se pide aparte, máx. 5 s). Hasta que
  // llegue no se manda (no se pisa lo guardado). Guardar NUNCA espera esto: sin la lectura, se guarda sin la elección.
  const [npEleccionLista, setNpEleccionLista] = useState(true)
  const [npDialogo, setNpDialogo] = useState<EstadoPedidoNp | null>(null)
  const [npLectura, setNpLectura] = useState<"ok" | "leyendo" | "fallo">("ok")
  const pedidoAbierto = useRef<string | null>(null)
  // Alta: ya se contestó "¿Qué NP?" (entonces el bloque de abajo no propone solo el proyecto de la obra)
  const [npPreguntada, setNpPreguntada] = useState(false)
  const [pedirVerSaldo, setPedirVerSaldo] = useState(0)
  // El pedido con NP cambió de fecha: ¿se mueve la NP? (sección 25)
  const [npMoverFecha, setNpMoverFecha] = useState<boolean | null>(null)
  // Precio por m³ de la NP (solo con precios_np.editar): se manda al guardar solo si se tocó (16/11/2026)
  const [npPrecio, setNpPrecio] = useState<PrecioNpForm>(PRECIO_NP_VACIO)
  // Precios por renglón de la NP (m³ bombeados, bomba, fibra; spec 2026-12-11-pedido-precio-items): igual que el precio
  const [npPreciosItems, setNpPreciosItems] = useState<PreciosItemsForm>(PRECIOS_ITEMS_VACIOS)
  // Freno de NP nueva con saldo del mismo hormigón (03/12/2026): lo que frena y el «No sirve» confirmado (del bloque de la NP)
  const [npBloqueo, setNpBloqueo] = useState<{ b: BloqueoSaldo | null; descarte: DescarteSaldoForm | null }>({ b: null, descarte: null })
  // Cartel "Falta vincular con Zomatik" (04/11): desde el formulario o desde el menú ⋯ de un pedido con la NP en error
  // También pide la localidad de la obra si no la tiene (10/11/2026); `conVinculos: false` = solo la localidad
  const [vincular, setVincular] = useState<null | { modo: "form"; conVinculos?: boolean } | { modo: "menu"; pedido: ScheduledDispatch }>(null)
  // En este diálogo: ya se eligió "Guardar sin vincular" (no vuelve a saltar) y se vinculó algo (reintentar la NP en error)
  const [npSinVincular, setNpSinVincular] = useState(false)
  const [npVinculoHecho, setNpVinculoHecho] = useState(false)
  // Para volver a leer la lista "NP con saldo" después de guardar o cancelar
  const [npSaldosVersion, setNpSaldosVersion] = useState(0)
  // NP sin programar (08/12/2026): la sección (null = falta la migración: ni sección ni botón), el diálogo y la línea
  // «Datos de la NP sin programar: …» del pedido que la usa
  const [npSinProg, setNpSinProg] = useState<NpSinProgramar[] | null>(null)
  // Resumen de arriba de las secciones (14/12): lo cuenta NpSaldos con su mismo filtro de planta
  const [resumenNp, setResumenNp] = useState<ResumenNp | null>(null)
  // El bombeo de la NP sin programar (spec 2026-12-09): columnas en la base y plantas con la llave
  const [npSinProgBombeo, setNpSinProgBombeo] = useState<BombeoSinProgramar | null>(null)
  // ¿La base tiene las columnas de los precios por renglón? (spec 2026-12-09-np-sp-precio-items)
  const [npSinProgPrecios, setNpSinProgPrecios] = useState(false)
  const [vueltaSinProg, setVueltaSinProg] = useState(0)
  const [dlgSinProg, setDlgSinProg] = useState(false)
  const [precargaNpTexto, setPrecargaNpTexto] = useState<string | null>(null)
  // Pedido sin fibra en una obra que siempre lleva (26/11/2026): la pregunta antes de guardar y para qué obra / cliente
  // + fórmula ya se contestó "Sí, va sin fibra" en este diálogo (ref: Guardar se vuelve a llamar en el mismo clic)
  const [avisoFibra, setAvisoFibra] = useState<AvisoSinFibra | null>(null)
  const sinFibraConfirmada = useRef<string | null>(null)
  // Remito R/X distinto de lo habitual (03/12/2026): el aviso al guardar (frena o pide motivo), el motivo, para qué
  // combinación ya se aceptó (ref: Guardar se vuelve a llamar en el mismo clic) y lo que va a Actividad
  const [avisoRemito, setAvisoRemito] = useState<(AvisoRemitoPedido & { elegido: TipoRx; clave: string }) | null>(null)
  const [motivoRemito, setMotivoRemito] = useState("")
  const remitoConfirmado = useRef<string | null>(null)
  const remitoAceptado = useRef<{ corto: string; motivo: string } | null>(null)
  // Pedido distinto de lo habitual (descarga, quién pone la bomba, obra; spec 2026-12-03 sección 14): los últimos
  // pedidos de la obra y del cliente (filas null = la consulta falló), la precarga del último pedido de la obra (alta),
  // el aviso al guardar (con motivo) y para qué combinación ya se aceptó
  const [histObra, setHistObra] = useState<{ id: string; filas: PedidoHabitual[] | null; proyectos: ProyectoHab[] | null } | null>(null)
  const [histCliente, setHistCliente] = useState<{ id: string; filas: PedidoHabitual[] | null } | null>(null)
  const [precargaTexto, setPrecargaTexto] = useState<{ obraId: string; texto: string } | null>(null)
  const precargaObra = useRef<string | null>(null)
  // R/X que puso la precarga (mientras nadie lo toque, el bloque de la NP lo ve vacío y la NP puede poner el suyo)
  const precargaRx = useRef<"" | "R" | "X">("")
  // Campos que tocó la persona (botones) o la NP elegida: la precarga no los pisa
  // (y el bombeo que precargó una NP sin programar, spec 2026-12-09 7.4)
  const tocados = useRef<Partial<Record<CampoTocado, boolean>>>({})
  const tocar = (...campos: CampoTocado[]) => campos.forEach((c) => { tocados.current[c] = true })
  const [avisoHabitualDlg, setAvisoHabitualDlg] = useState<{ avisos: AvisoHabitual[]; clave: string } | null>(null)
  const [motivoHabitual, setMotivoHabitual] = useState("")
  const habitualConfirmado = useRef<string | null>(null)
  const habitualAceptado = useRef<{ avisos: AvisoHabitual[]; motivo: string } | null>(null)
  // R/X al elegir (04/12/2026): el mismo aviso del guardado, en una caja junto a los botones (sin motivo hasta guardar)
  const [avisoRemitoVivo, setAvisoRemitoVivo] = useState<{ clave: string; aviso: AvisoRemitoPedido | null } | null>(null)
  // Formulario abierto en modo lectura (pedido ajeno sin permiso de editar)
  const soloLectura = !!editingDispatch && !ajustaPedido(editingDispatch)
  // Bombeo (spec 2026-12-02): al editar, el pedido trae las columnas si la base las tiene (se lee con "*")
  const hayColumnasBombeo = columnasBombeo !== false && (!editingDispatch || "bomba_tipo" in editingDispatch)
  // Fase 2: viajes, solo para los usuarios con el interruptor de funciones nuevas
  const ve = useFuncionesNuevas()
  // «Cargar viajes» de los pendientes: solo para quien ve el tablero nuevo de Plantista (el que abre en ?dia= y ?planta=).
  // Se lee después de montar: la elección de pantalla está en el equipo
  const [tableroNuevo, setTableroNuevo] = useState(false)
  useEffect(() => { setTableroNuevo(veTableroNuevo(ve)) }, [ve])
  // Zomatik Z2: NP de los pedidos de la semana y la llave de cada planta (apagada = "se carga a mano")
  // Las NP de la semana y de los pendientes de días anteriores (para mostrar su número y su estado en Zomatik)
  const idsSemana = useMemo(() => [...new Set([...dispatches.map((d) => d.id), ...pendientes.map((d) => d.id)])], [dispatches, pendientes])
  const np = useNp(idsSemana)
  const hayNpActiva = Object.values(np.plantas).some((p) => p.activo)
  usePasadaNp(puedeCrear && hayNpActiva, np.recargar)
  // NP sin programar: se lee con la NP prendida en alguna planta y cada vez que cambia algo de las NP con saldo
  useEffect(() => {
    if (!hayNpActiva) { setNpSinProg(null); return }
    let vivo = true
    cargarNpSinProgramar().then((r) => {
      if (!vivo) return
      setNpSinProg(r ? r.nps : null)
      setNpSinProgBombeo(r ? r.bombeo : null)
      setNpSinProgPrecios(!!r?.preciosItems)
    })
    return () => { vivo = false }
  }, [hayNpActiva, npSaldosVersion, vueltaSinProg])
  // Mientras alguna se está generando, se vuelve a leer sola cada 12 s (como mucho 25 veces: 5 min), así aparece el
  // número de Zomatik sin recargar. Un cambio de la lista (o «Actualizar») vuelve a dar las 25
  const generandoSinProg = (npSinProg || []).some((x) => x.estado === "pendiente" || x.estado === "generando")
  const vueltasSinProg = useRef(0)
  useEffect(() => { vueltasSinProg.current = 0 }, [npSaldosVersion])
  useEffect(() => {
    if (!generandoSinProg || vueltasSinProg.current >= 25) return
    const t = setTimeout(() => { vueltasSinProg.current++; setVueltaSinProg((v) => v + 1) }, 12_000)
    return () => clearTimeout(t)
  }, [generandoSinProg, vueltaSinProg])
  const plantasConNp = plants.filter((p) => np.plantas[p.id]?.activo)
  const puedeSinProg = npSinProg !== null && plantasConNp.length > 0 && puedeGenerarNpSinProgramar(usuario)
  // Al abrir "Cancelar pedido": se lee la NP de ESE pedido (con la llave prendida) para preguntar qué hacer con ella
  useEffect(() => {
    setNpCancelarDecision(null)
    if (!cancelar || !np.plantas[cancelar.plant_id]?.activo) {
      setNpCancelarNps([])
      return
    }
    setNpCancelarNps(null)
    let vivo = true
    estadoNpDePedido(cancelar.id).then((est) => vivo && setNpCancelarNps(npsEnZomatik((est || np.porPedido[cancelar.id])?.nps)))
    return () => {
      vivo = false
    }
  }, [cancelar]) // eslint-disable-line react-hooks/exhaustive-deps
  const [viajesPorPedido, setViajesPorPedido] = useState<Record<string, ViajeRow[]>>({})
  const [paramsPorPlanta, setParamsPorPlanta] = useState<Record<string, Parametros>>({})
  // Fase 2b: ubicación de la obra y viaje real desde la planta del pedido
  const [plantasGps, setPlantasGps] = useState<Record<string, { name: string; lat: number | null; lng: number | null }>>({})
  const UBIC_VACIA: UbicacionObra = { lat: null, lng: null, fuente: null, km: null, minutos: null }
  const [ubicObra, setUbicObra] = useState<UbicacionObra>(UBIC_VACIA)
  const [ruta, setRuta] = useState<{ km: number | null; minutos: number | null; planta: string } | null>(null)
  const [viajeTocado, setViajeTocado] = useState(false)
  // De dónde salen los minutos de viaje escritos en el formulario: a mano, de la ruta del mapa o ya guardados
  const [viajeOrigen, setViajeOrigen] = useState<"a_mano" | "ruta" | "pedido" | null>(null)
  // Tiempos reales del GPS (solo con el interruptor; null = los de la planta)
  const [tiempos, setTiempos] = useState<TiemposGps | null>(null)
  const [gerenciar, setGerenciar] = useState<PedidoGerenciador | null>(null)

  const [form, setForm] = useState({
    plant_id: "",
    client_id: "",
    construction_site_id: "",
    formula_id: "",
    mixer_id: "",
    quantity_m3: "8",
    arrival_date: "",
    arrival_time: "08:00",
    observations: "",
    is_urgent: false,
    created_by: "",
    fiber_kg_per_m3: "",
    metodo_descarga: "" as "" | "bomba" | "directo",
    // Fase 1
    finalidad: "",
    bomba_la_pone: "" as "" | "rebucret" | "cliente",
    bomba_empresa_id: "",
    bomba_hora: "", // HH:mm; por defecto, la hora de llegada del primer camión
    // Bombeo en la NP (spec 2026-12-02): solo con "Rebucret la contrata"
    bomba_tipo: "" as "" | "arrastre" | "pluma",
    bomba_unidades: "",
    bomba_m3: "",
    // Fase 2
    m3_por_viaje: "8",
    espaciado_min: "",
    // Fase 2b
    viaje_min: "",
    descarga_min: "",
    // Fase 3: "" = según obra o cliente
    remito_tipo: "" as "" | "R" | "X",
    // Super (spec 2026-12-28-super-programacion): va con super (se agrega en obra)
    con_super: false,
  })
  // La NP con saldo elegida en el pedido (solo con la llave del bombeo y bomba de Rebucret): su libre, para «Va a la NP
  // adicional» (sus propias reservas, al editar, no cuentan)
  const conLineaBombeo = isDialogOpen && npEleccion.tipo === "saldo" && !!npEleccion.np_id && !!form.client_id && form.metodo_descarga === "bomba" && form.bomba_la_pone === "rebucret" && !!np.plantas[form.plant_id]?.bombeo
  useEffect(() => {
    if (!conLineaBombeo) { setNpSaldoElegida(null); return }
    let vivo = true
    cargarNpSaldos({ clientId: form.client_id, pedidoId: editingDispatch?.id ?? null })
      .then((xs) => { if (vivo) setNpSaldoElegida(xs.find((x) => x.id === npEleccion.np_id) ?? null) })
      .catch(() => { if (vivo) setNpSaldoElegida(null) })
    return () => { vivo = false }
  }, [conLineaBombeo, npEleccion.np_id, form.client_id, editingDispatch?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Mapa de id de planta -> nombre, para mostrar referencia de planta en cada despacho
  const plantNameById = useMemo(() => {
    const map: Record<string, string> = {}
    plants.forEach((p) => (map[p.id] = p.name))
    return map
  }, [plants])

  const weekDays = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => addDays(currentWeekStart, i))
  }, [currentWeekStart])

  useEffect(() => {
    loadData()
  }, [selectedPlant, currentWeekStart, ve]) // eslint-disable-line react-hooks/exhaustive-deps


  async function loadData() {
    setLoading(true)
    const supabase = createClient()

    const weekEnd = addDays(currentWeekStart, 7)

    // Query de despachos - filtrar por planta solo si no es "all"
    let dispatchesQuery = supabase
      .from("scheduled_dispatches")
      .select("*, clients(id, name), construction_sites(*), formulas(id, name, code), mixers(id, license_plate, capacity_m3)")
      .gte("scheduled_arrival_time", currentWeekStart.toISOString())
      .lt("scheduled_arrival_time", weekEnd.toISOString())
      .order("scheduled_arrival_time")
    
    if (selectedPlant !== "all") {
      dispatchesQuery = dispatchesQuery.eq("plant_id", selectedPlant)
    }

    // Pendientes de días anteriores: salida antes de hoy (hora Argentina), de los últimos 30 días (lo de antes es
    // basura de la carga inicial), sin cerrar ni cancelar y sin nada despachado. El mismo criterio que la NP reservada por
    // un pedido viejo (lib/zomatik/np-reservada.ts)
    const rangoPend = rangoPendientesAnteriores()
    let pendientesQuery = supabase
      .from("scheduled_dispatches")
      .select("*, clients(id, name), construction_sites(*), formulas(id, name, code), mixers(id, license_plate, capacity_m3)")
      .gte("scheduled_departure_time", rangoPend.desde)
      .lt("scheduled_departure_time", rangoPend.hasta)
      .not("status", "in", FILTRO_NO_PENDIENTES)
      .or("dispatched_m3.is.null,dispatched_m3.eq.0")
      .order("scheduled_departure_time")
    if (selectedPlant !== "all") {
      pendientesQuery = pendientesQuery.eq("plant_id", selectedPlant)
    }

    const [dispatchesRes, clientsRes, mixersRes, formulasRes, empresasRes, pendientesRes] = await Promise.all([
      dispatchesQuery,
      supabase.from("clients").select("*, construction_sites(*)").eq("active", true).order("name"),
      supabase.from("mixers").select("*").eq("active", true).order("license_plate"),
      // Cargar todas las fórmulas con su planta (para filtrar el combo por planta del despacho)
      supabase.from("formulas").select("id, name, code, useful_life_minutes, plant_id, zomatik_articulo_codigo, zomatik_vinculo").order("code"),
      cargarEmpresasBombeo(supabase),
      pendientesQuery,
    ])

    setDispatches(dispatchesRes.data || [])
    setPendientes((pendientesRes.data as ScheduledDispatch[]) || [])
    setClients(clientsRes.data || [])
    setMixers(mixersRes.data || [])
    setFormulas(formulasRes.data || [])
    // Dosis de super sugerida: aparte (la consulta de fórmulas no cambia); sin la columna, {} y no se muestra nada
    cargarDosisSuper(supabase, ((formulasRes.data || []) as Formula[]).map((f) => f.id)).then(setDosisSuper)
    setEmpresasBombeo(empresasRes)
    setLoading(false)
    // Fase 2: viajes de la semana y tiempos de cada planta (solo con el interruptor)
    if (ve) {
      const [vs, { data: pls }, tg] = await Promise.all([
        cargarViajes(supabase, (dispatchesRes.data || []).map((d: any) => d.id)),
        supabase.from("plants").select("*"),
        cargarTiemposGps(supabase),
      ])
      setTiempos(tg)
      setViajesPorPedido(vs)
      setParamsPorPlanta(Object.fromEntries(((pls as any[]) || []).map((pl) => [pl.id, parametrosDePlanta(pl)])))
      setPlantasGps(Object.fromEntries(((pls as any[]) || []).map((pl) => [pl.id, { name: pl.name, lat: pl.gps_lat != null ? Number(pl.gps_lat) : null, lng: pl.gps_lng != null ? Number(pl.gps_lng) : null }])))
    }
  }

  const selectedClient = clients.find((c) => c.id === form.client_id)
  const selectedSite = selectedClient?.construction_sites?.find((s) => s.id === form.construction_site_id)

  // Pedido distinto de lo habitual: los últimos pedidos de la obra y del cliente (las dos plantas), al elegirlos
  useEffect(() => {
    const id = isDialogOpen ? form.construction_site_id : ""
    if (!id) { setHistObra(null); return }
    let vivo = true
    Promise.all([leerPedidosHabitual("construction_site_id", id), form.client_id ? leerProyectosObra(form.client_id, id) : Promise.resolve(null)])
      .then(([filas, proyectos]) => { if (vivo) setHistObra({ id, filas, proyectos }) })
    return () => { vivo = false }
  }, [isDialogOpen, form.construction_site_id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const id = isDialogOpen ? form.client_id : ""
    if (!id) { setHistCliente(null); return }
    let vivo = true
    leerPedidosHabitual("client_id", id).then((filas) => { if (vivo) setHistCliente({ id, filas }) })
    return () => { vivo = false }
  }, [isDialogOpen, form.client_id])
  // Alta: al elegir la obra, descarga, quién pone la bomba y R/X (editables): lo habitual (misma regla del aviso: nunca
  // se precarga algo que avisa) y, si no hay predominio, el último pedido de esa obra. Solo los campos que nadie tocó;
  // el R/X tampoco si la NP elegida (saldo o proyecto) lo define. Espera lo leído de la obra y del cliente
  useEffect(() => {
    if (!isDialogOpen || editingDispatch || !histObra || histObra.id !== form.construction_site_id || precargaObra.current === histObra.id) return
    if (!histCliente || histCliente.id !== form.client_id) return
    precargaObra.current = histObra.id
    if (!histObra.filas) return // la consulta falló: no se toca nada
    const ultimo = ultimoPedido(histObra.filas)
    const base = { pedidosObra: histObra.filas, pedidosCliente: histCliente.filas }
    const rx = tipoEsperado({
      proyectosObra: (histObra.proyectos || []).filter((p) => p.de_la_obra).map((p): ProyectoObraRemito => ({ numero: p.numero, obra: p.obra, remito: p.remito ?? null })),
      obraTipo: selectedSite?.remito_tipo || null,
      clienteTipo: selectedClient?.remito_tipo || null,
      ...base,
    })
    const { cambios, tomados } = precargaPedido({
      ultimo,
      habitual: {
        metodo_descarga: valorHabitual({ ...base, campo: "metodo_descarga" })?.valor,
        bomba_la_pone: valorHabitual({ ...base, campo: "bomba_la_pone" })?.valor,
        remito_tipo: rx?.tipo,
      },
      actual: { metodo_descarga: form.metodo_descarga, bomba_la_pone: form.bomba_la_pone, remito_tipo: form.remito_tipo },
      tocados: tocados.current,
      rxMarca: selectedSite?.remito_tipo || selectedClient?.remito_tipo || null,
      rxNo: npEleccion.tipo !== "nueva",
    })
    if (!tocados.current.remito_tipo && npEleccion.tipo === "nueva") precargaRx.current = tomados.remito_tipo ? (cambios.remito_tipo ?? form.remito_tipo) : ""
    const texto = textoPrecarga(tomados, ultimo?.scheduled_arrival_time)
    setPrecargaTexto(texto ? { obraId: histObra.id, texto } : null)
    if (Object.keys(cambios).length)
      setForm((f) => ({
        ...f,
        ...cambios,
        ...(cambios.metodo_descarga === "bomba" && !f.bomba_hora ? { bomba_hora: f.arrival_time } : {}),
        ...(cambios.bomba_la_pone === "cliente" ? { bomba_empresa_id: "" } : {}),
      }))
  }, [histObra, histCliente, isDialogOpen, editingDispatch, form.construction_site_id, form.client_id]) // eslint-disable-line react-hooks/exhaustive-deps
  // El R/X del formulario es el precargado y nadie lo tocó: el bloque de la NP lo recibe vacío (no traba traer una NP)
  const rxPrecargadoSinTocar = !editingDispatch && !tocados.current.remito_tipo && !!precargaRx.current && form.remito_tipo === precargaRx.current
  // R/X al elegir (04/12/2026): se recalcula cuando cambian el R/X, la obra, el cliente o la NP elegida. Las mismas
  // consultas del guardado (tope 5 s); si fallan, no hay caja. Solo se muestra si sigue siendo la misma combinación
  const elegidoRxVivo = (form.remito_tipo || selectedSite?.remito_tipo || selectedClient?.remito_tipo || "") as "" | TipoRx
  const claveRxViva = elegidoRxVivo ? claveAvisoRemito(elegidoRxVivo) : ""
  useEffect(() => {
    if (!isDialogOpen || soloLectura || !elegidoRxVivo || !form.client_id || !form.construction_site_id) { setAvisoRemitoVivo(null); return }
    if (editingDispatch && !npEleccionLista) return // al editar, esperar la NP guardada
    let vivo = true
    const clave = claveRxViva
    const t = setTimeout(() => {
      buscarAvisoRemito(elegidoRxVivo).then((aviso) => { if (vivo) setAvisoRemitoVivo({ clave, aviso }) })
    }, 300)
    return () => { vivo = false; clearTimeout(t) }
  }, [isDialogOpen, soloLectura, claveRxViva, npEleccionLista, npDialogo, histObra, histCliente]) // eslint-disable-line react-hooks/exhaustive-deps
  const avisoRxCaja = avisoRemitoVivo && avisoRemitoVivo.clave === claveRxViva ? avisoRemitoVivo.aviso : null

  // Lo leído de la obra y del cliente elegidos (undefined = todavía leyendo; null = falló)
  const filasObraHab = form.construction_site_id && histObra?.id === form.construction_site_id ? histObra.filas : undefined
  const filasClienteHab = form.client_id && histCliente?.id === form.client_id ? histCliente.filas : undefined
  /** Descarga y quién pone la bomba distintos de lo habitual (al editar, solo lo que cambió). Sin historial leído, nada. */
  function avisosHabituales(): AvisoHabitual[] {
    if (!form.construction_site_id || filasObraHab === undefined || filasClienteHab === undefined) return []
    const base = { pedidosObra: filasObraHab, pedidosCliente: filasClienteHab, excluirId: editingDispatch?.id || null }
    const cambio = (antes: string | null | undefined, ahora: string) => !editingDispatch || (antes || "") !== ahora
    const out: AvisoHabitual[] = []
    if (form.metodo_descarga && cambio(editingDispatch?.metodo_descarga, form.metodo_descarga)) {
      const a = avisoHabitual({ dato: "descarga", elegido: form.metodo_descarga, habitual: valorHabitual({ ...base, campo: "metodo_descarga" }), clienteNombre: selectedClient?.name })
      if (a) out.push(a)
    }
    if (form.metodo_descarga === "bomba" && form.bomba_la_pone && cambio(editingDispatch?.bomba_la_pone, form.bomba_la_pone)) {
      const a = avisoHabitual({ dato: "bomba", elegido: form.bomba_la_pone, habitual: valorHabitual({ ...base, campo: "bomba_la_pone" }), clienteNombre: selectedClient?.name })
      if (a) out.push(a)
    }
    return out
  }
  const avisosHab = isDialogOpen && !soloLectura ? avisosHabituales() : []
  const avisoHabDe = (dato: AvisoHabitual["dato"]) => avisosHab.find((a) => a.dato === dato) || null
  // Obra (aviso suave, sin motivo): el cliente viene pidiendo casi siempre para otra obra
  const avisoObra =
    isDialogOpen && !soloLectura && filasClienteHab && form.construction_site_id && (!editingDispatch || editingDispatch.construction_site_id !== form.construction_site_id)
      ? avisoObraHabitual({ obraElegida: form.construction_site_id, pedidosCliente: filasClienteHab, excluirId: editingDispatch?.id || null, nombreObra: (id) => selectedClient?.construction_sites?.find((s) => s.id === id)?.name })
      : null

  // Fase 2: "Empieza a cargar a las…" y choque en la boca de carga con otro pedido de la misma planta
  /** Parámetros de una planta con lo real del GPS (descarga y espera en planta) */
  const prmGps = (plantaId: string) => (paramsPorPlanta[plantaId] ? parametrosConGps(paramsPorPlanta[plantaId], plantaId, tiempos) : undefined)
  // Qué tiempos usaría el motor sin nada escrito en el pedido, y de dónde salen (placeholders y "Se usa")
  const tiemposAuto = useMemo(() => {
    if (!ve || !isDialogOpen || !form.plant_id || !paramsPorPlanta[form.plant_id]) return null
    return tiemposDelPedido({
      id: editingDispatch?.id || "nuevo", plant_id: form.plant_id, construction_site_id: form.construction_site_id || null, quantity_m3: 0,
      scheduled_arrival_time: "", metodo_descarga: form.metodo_descarga || null, m3_por_viaje: parseFloat(form.m3_por_viaje) || 8,
      construction_sites: selectedSite ? { travel_time_minutes: selectedSite.travel_time_minutes, requires_pump: selectedSite.requires_pump } : null,
    }, paramsPorPlanta[form.plant_id], tiempos)
  }, [ve, isDialogOpen, form.plant_id, form.construction_site_id, form.metodo_descarga, form.m3_por_viaje, paramsPorPlanta, tiempos, selectedSite, editingDispatch])
  const idaGps = tiemposAuto?.viaje.fuente === "gps_obra" ? tiemposAuto.viaje : null
  const idaGpsMin = idaGps ? idaGps.min : null // para los efectos (un número, no un objeto nuevo en cada cálculo)

  const sugerencia = useMemo(() => {
    if (!ve || !isDialogOpen || !form.plant_id || !form.arrival_date || !form.arrival_time || !form.metodo_descarga) return null
    const prm = prmGps(form.plant_id)
    const m3 = parseFloat(form.quantity_m3)
    if (!prm || !(m3 > 0)) return null
    const llegada = new Date(`${form.arrival_date}T${form.arrival_time}:00`)
    if (isNaN(llegada.getTime())) return null
    const base: PedidoParaViajes = {
      id: editingDispatch?.id || "nuevo", plant_id: form.plant_id, construction_site_id: form.construction_site_id || null, quantity_m3: m3,
      dispatched_m3: editingDispatch?.dispatched_m3 ?? 0, scheduled_arrival_time: llegada.toISOString(),
      metodo_descarga: form.metodo_descarga, m3_por_viaje: parseFloat(form.m3_por_viaje) || 8,
      espaciado_min: parseInt(form.espaciado_min) || null,
      viaje_min: parseInt(form.viaje_min) || null, descarga_min: parseInt(form.descarga_min) || null,
      construction_sites: selectedSite ? { travel_time_minutes: selectedSite.travel_time_minutes, requires_pump: selectedSite.requires_pump } : null,
    }
    const existentes = editingDispatch ? viajesPorPedido[editingDispatch.id] || [] : []
    const conGps = conTiemposGps(base, prm, tiempos)
    const armar = (d: Date) => generarViajes({ ...conGps, scheduled_arrival_time: d.toISOString() }, prm, existentes)
    const otros: OtroPedido[] = dispatches
      .filter((d) => d.plant_id === form.plant_id && d.id !== editingDispatch?.id && d.status !== "cancelled" && d.status !== "completed" && isSameDay(parseISO(d.scheduled_arrival_time), llegada))
      .map((d) => ({
        id: d.id,
        obra: d.construction_sites?.name || d.clients?.name || "otro pedido",
        viajes: viajesPorPedido[d.id]?.length ? viajesPorPedido[d.id].filter((v) => v.estado !== "cancelado") : generarViajes(conTiemposGps(d as unknown as PedidoParaViajes, prmGps(d.plant_id) || prm, tiempos), prmGps(d.plant_id) || prm, []),
      }))
    const vs = armar(llegada)
    if (!vs.length) return null
    const choque = chocaEnBoca(vs, otros, prm)
    return { carga: vs[0].hora_carga, viajes: vs.length, choque, sug: choque ? horariosSinChoque(llegada, armar, otros, prm) : null }
  }, [ve, isDialogOpen, form, paramsPorPlanta, editingDispatch, viajesPorPedido, dispatches, selectedSite, tiempos]) // eslint-disable-line react-hooks/exhaustive-deps

  // Fase 2b: obra ubicada (en la base o recién marcada en el formulario) → viaje real desde la planta del pedido
  const obraLat = ubicObra.lat ?? (selectedSite?.gps_lat != null ? Number(selectedSite.gps_lat) : null)
  const obraLng = ubicObra.lng ?? (selectedSite?.gps_lng != null ? Number(selectedSite.gps_lng) : null)
  useEffect(() => { setUbicObra(UBIC_VACIA) }, [form.construction_site_id]) // eslint-disable-line react-hooks/exhaustive-deps
  // Tiempos reales: si la obra tiene ida real desde esta planta, la ruta del mapa no se escribe en el pedido
  // (y si se había escrito sola, se saca). Lo escrito a mano o ya guardado no se toca.
  useEffect(() => {
    if (!ve || !isDialogOpen || viajeTocado || viajeOrigen !== "ruta" || idaGpsMin == null) return
    setForm((f) => ({ ...f, viaje_min: "" }))
    setViajeOrigen(null)
  }, [ve, isDialogOpen, idaGpsMin, viajeTocado, viajeOrigen])
  useEffect(() => {
    if (!ve || !isDialogOpen || obraLat == null || obraLng == null) { setRuta(null); return }
    const pl = plantasGps[form.plant_id]
    if (!pl || pl.lat == null) { setRuta(null); return }
    let vivo = true
    fetch(`/api/geo/ruta?desde=${pl.lat},${pl.lng}&hasta=${obraLat},${obraLng}`)
      .then((r) => r.json())
      .then((d) => {
        if (!vivo) return
        setRuta({ km: d.km ?? null, minutos: d.minutos ?? null, planta: pl.name })
        // Se propone en el pedido, salvo que ya se haya escrito a mano o que la obra tenga ida real del GPS
        if (d.minutos && !viajeTocado && idaGpsMin == null) { setForm((f) => ({ ...f, viaje_min: String(d.minutos) })); setViajeOrigen("ruta") }
      })
      .catch(() => vivo && setRuta(null))
    return () => { vivo = false }
  }, [ve, isDialogOpen, form.plant_id, obraLat, obraLng, plantasGps, idaGpsMin]) // eslint-disable-line react-hooks/exhaustive-deps

  function usarLlegada(d: Date) {
    const h = format(d, "HH:mm")
    setForm({ ...form, arrival_time: h, bomba_hora: form.bomba_hora === form.arrival_time ? h : form.bomba_hora })
  }

  function calculateDepartureTime(arrivalTime: string, site: ConstructionSite | undefined): string {
    if (!site || !arrivalTime) return arrivalTime
    const arrival = parseISO(arrivalTime)
    const departure = addMinutes(arrival, -(site.travel_time_minutes || 30))
    return departure.toISOString()
  }

  /** "Reprogramar" una NP con saldo: el formulario del pedido con esa NP, cliente, obra, fórmula y saldo precargados. */
  function reprogramarNp(x: NpSaldo) {
    const manana = addDays(new Date(), 1)
    // NP sin programar (08/12, D9): todo lo que se cargó al generarla; la fecha, la tentativa si es futura (si no, mañana)
    const sp = x.sin_programar
    const tentativa = sp?.fecha_tentativa && sp.fecha_tentativa > format(new Date(), "yyyy-MM-dd") ? parseISO(`${sp.fecha_tentativa}T12:00:00`) : null
    // Sin las columnas del bombeo en el pedido, el bombeo de la NP no se precarga
    const pre = sp ? precargaDeNp({ datos: columnasBombeo === false ? { ...sp, bomba_tipo: null } : sp, libre: x.libre, actual: {}, desde: "programar" }) : null
    openNewDispatch(tentativa || manana, 8, {
      ...(x.plant_id ? { plant_id: x.plant_id } : {}),
      client_id: x.client_id || "",
      construction_site_id: x.construction_site_id || "",
      formula_id: x.formula_id || "",
      quantity_m3: String(x.libre),
      ...(pre ? pre.cambios : {}),
    })
    setNpEleccion({ tipo: "saldo", proyecto_codigo: null, tope_m3: null, np_id: x.id })
    setNpPreguntada(true)
    if (pre) {
      // Lo que trae la NP cuenta como tocado: lo habitual de la obra no lo pisa (lo que no trae, sí se puede precargar)
      tocar(...(["metodo_descarga", "bomba_la_pone", "remito_tipo", "bomba_tipo", "bomba_unidades", "bomba_m3"] as CampoTocado[]).filter((k) => !!pre.cambios[k]))
      setPrecargaNpTexto(pre.campos.length ? MSJ_SIN_PROGRAMAR.precarga(pre.campos) : null)
      if (pre.cambios.observations) setMasDatos(true)
    }
  }

  /** Se usó una NP sin programar desde el aviso, la caja o «Traer NP» (D9): completa solo lo que nadie tocó. */
  function precargarDeNp(x: NpSaldo) {
    const sp = x.sin_programar
    if (!sp) return
    const pre = precargaDeNp({ datos: hayColumnasBombeo ? sp : { ...sp, bomba_tipo: null }, libre: x.libre, actual: form, tocados: tocados.current, desde: "usar" })
    if (!Object.keys(pre.cambios).length) return
    tocar(...(Object.keys(pre.cambios).filter((k) => ["metodo_descarga", "bomba_la_pone", "remito_tipo", "bomba_tipo", "bomba_unidades", "bomba_m3"].includes(k)) as CampoTocado[]))
    setForm((f) => ({ ...f, ...pre.cambios, ...(pre.cambios.metodo_descarga === "bomba" && !f.bomba_hora ? { bomba_hora: f.arrival_time } : {}) }))
    setPrecargaNpTexto(MSJ_SIN_PROGRAMAR.precarga(pre.campos))
    if (pre.cambios.observations) setMasDatos(true)
  }

  function openNewDispatch(date: Date, hour: number, precarga: Partial<typeof form> = {}) {
    if (!puedeCrear) return
    setMotivo("")
    setSelectedDate(date)
    setSelectedHour(hour)
    setEditingDispatch(null)
    setForm({
      plant_id: selectedPlant === "all" ? (newDispatchPlant || plants[0]?.id || "") : selectedPlant,
      client_id: "",
      construction_site_id: "",
      formula_id: "",
      mixer_id: "",
      quantity_m3: "8",
      arrival_date: format(date, "yyyy-MM-dd"),
      arrival_time: `${hour.toString().padStart(2, "0")}:00`,
      observations: "",
      is_urgent: false,
      created_by: "",
      fiber_kg_per_m3: "",
      metodo_descarga: "",
      finalidad: "",
      bomba_la_pone: "",
      bomba_empresa_id: "",
      bomba_hora: "",
      bomba_tipo: "",
      bomba_unidades: "",
      bomba_m3: "",
      m3_por_viaje: "8",
      espaciado_min: "",
      viaje_min: "",
      descarga_min: "",
      remito_tipo: "",
      con_super: false,
      ...precarga,
    })
    setViajeTocado(false)
    setViajeOrigen(null)
    setEditingDispatch(null)
    setCuitPrompt("")
    setNpEleccion(NP_NUEVA)
    setNpEleccionLista(true)
    setNpMoverFecha(null)
    setNpPrecio(PRECIO_NP_VACIO)
    setNpPreciosItems(PRECIOS_ITEMS_VACIOS)
    setNpBloqueo({ b: null, descarte: null })
    setNpDialogo(null)
    setNpLectura("ok")
    setNpPreguntada(false)
    setPedirVerSaldo(0)
    setNpSinVincular(false)
    setNpVinculoHecho(false)
    sinFibraConfirmada.current = null
    remitoConfirmado.current = null
    remitoAceptado.current = null
    habitualConfirmado.current = null
    habitualAceptado.current = null
    precargaObra.current = null
    precargaRx.current = ""
    tocados.current = {}
    setPrecargaTexto(null)
    setPrecargaNpTexto(null)
    pedidoAbierto.current = null
    setIsDialogOpen(true)
  }

  function openEditDispatch(dispatch: ScheduledDispatch) {
    setMotivo("")
    setEditingDispatch(dispatch)
    const arrival = parseISO(dispatch.scheduled_arrival_time)
    setForm({
      plant_id: dispatch.plant_id,
      client_id: dispatch.client_id,
      construction_site_id: dispatch.construction_site_id,
      formula_id: dispatch.formula_id,
      mixer_id: dispatch.mixer_id || "",
      quantity_m3: dispatch.quantity_m3.toString(),
      arrival_date: format(arrival, "yyyy-MM-dd"),
      arrival_time: format(arrival, "HH:mm"),
      observations: dispatch.observations || "",
      is_urgent: dispatch.is_urgent,
      created_by: dispatch.created_by || "",
      fiber_kg_per_m3: dispatch.fiber_kg_per_m3 != null ? String(dispatch.fiber_kg_per_m3) : "",
      metodo_descarga: dispatch.metodo_descarga || "",
      finalidad: dispatch.finalidad || "",
      bomba_la_pone: dispatch.bomba_la_pone || "",
      bomba_empresa_id: dispatch.bomba_empresa_id || "",
      bomba_hora: dispatch.bomba_hora ? format(parseISO(dispatch.bomba_hora), "HH:mm") : "",
      bomba_tipo: dispatch.bomba_tipo || "",
      bomba_unidades: dispatch.bomba_unidades != null ? String(dispatch.bomba_unidades) : "",
      // Sin m³ bombeados guardados (null = todos los del pedido): los del pedido
      bomba_m3: dispatch.bomba_m3 != null ? String(dispatch.bomba_m3) : dispatch.bomba_tipo ? String(dispatch.quantity_m3) : "",
      m3_por_viaje: dispatch.m3_por_viaje != null ? String(dispatch.m3_por_viaje) : "8",
      espaciado_min: dispatch.espaciado_min != null ? String(dispatch.espaciado_min) : "",
      viaje_min: dispatch.viaje_min != null ? String(dispatch.viaje_min) : "",
      descarga_min: dispatch.descarga_min != null ? String(dispatch.descarga_min) : "",
      remito_tipo: dispatch.remito_tipo || "",
      con_super: dispatch.con_super === true,
    })
    // Si el pedido ya tenía un viaje cargado, la ruta no lo pisa
    setViajeTocado(dispatch.viaje_min != null)
    setViajeOrigen(dispatch.viaje_min != null ? "pedido" : null)
    setEditingDispatch(dispatch)
    setCuitPrompt("")
    // La elección guardada vive en el servidor (zomatik_np_pedido): al editar no se cambia sola. Se pide el estado de
    // la NP de ESTE pedido aparte (no depende de la lista de la semana) con 5 s como mucho.
    pedidoAbierto.current = dispatch.id
    setNpMoverFecha(null)
    setNpPrecio(PRECIO_NP_VACIO)
    setNpPreciosItems(PRECIOS_ITEMS_VACIOS)
    setNpBloqueo({ b: null, descarte: null })
    setNpSinVincular(false)
    setNpVinculoHecho(false)
    sinFibraConfirmada.current = null
    remitoConfirmado.current = null
    remitoAceptado.current = null
    habitualConfirmado.current = null
    habitualAceptado.current = null
    precargaObra.current = null
    precargaRx.current = ""
    tocados.current = {}
    setPrecargaTexto(null)
    setPrecargaNpTexto(null)
    const deLaSemana = np.porPedido[dispatch.id] || null
    const aplicar = (est: EstadoPedidoNp) => {
      const el = est.eleccion
      setNpDialogo(est)
      setNpEleccion(el ? { tipo: el.tipo, proyecto_codigo: el.proyecto_codigo, tope_m3: el.tope_m3, np_id: el.np_id } : NP_NUEVA)
      setNpEleccionLista(true)
      setNpLectura("ok")
    }
    if (!np.plantas[dispatch.plant_id]?.activo) {
      setNpDialogo(null)
      setNpEleccion(NP_NUEVA)
      setNpEleccionLista(true)
      setNpLectura("ok")
    } else {
      if (deLaSemana) aplicar(deLaSemana)
      else {
        setNpDialogo(null)
        setNpEleccion(NP_NUEVA)
        setNpEleccionLista(false)
        setNpLectura("leyendo")
      }
      estadoNpDePedido(dispatch.id).then((est) => {
        if (pedidoAbierto.current !== dispatch.id) return // ya se abrió otro pedido
        if (est) {
          setNpDialogo(est)
          // La elección solo se toma si todavía no estaba (no pisa lo que la persona ya cambió en el formulario)
          if (!deLaSemana) aplicar(est)
        } else if (!deLaSemana) setNpLectura("fallo")
      })
    }
    setIsDialogOpen(true)
  }

  async function handleSave(opciones: { sinVincular?: boolean } = {}) {
    if (saving) return // Prevenir doble click
    if (editingDispatch ? soloLectura : !puedeCrear) return
    if (editingDispatch && !motivoValido(motivo)) {
      toast({ title: "Falta el motivo", description: "Escribí por qué se corrige el pedido.", variant: "destructive" })
      return
    }
    if (!form.metodo_descarga) {
      toast({ title: "Falta el método de descarga", description: "Elegí si el pedido va con bomba o directo. Define cuánto tarda cada camión en obra.", variant: "destructive" })
      return
    }
    const errorM3 = errorCantidadPedido(parseFloat(form.quantity_m3), editingDispatch)
    if (errorM3) {
      toast({ title: "Revisá los m³", description: errorM3, variant: "destructive" })
      return
    }
    // R o X obligatorio (Bautista, 06/11/2026): define si la NP es NP o NP2 y el remito. Por defecto, el de la obra o el cliente
    if (!(form.remito_tipo || selectedSite?.remito_tipo || selectedClient?.remito_tipo)) {
      toast({ title: "Falta elegir R o X", description: "Elegí si el remito va con factura (R) o sin factura (X).", variant: "destructive" })
      return
    }
    // Zomatik (04/11): falta vincular el cliente o la fórmula y la NP sale sola → el cartel, antes de grabar nada.
    // Solo con lo que está en memoria (no frena Guardar). La obra sin localidad (10/11/2026) también abre el cartel
    // y esa no se saltea: Zomatik la exige en el remito.
    // Fibra (25/11): en kg por m³ y con tope (había pedidos con 800 kg/m³): no deja guardar
    const errFibra = errorFibraKgM3(form.fiber_kg_per_m3)
    if (errFibra) {
      toast({ title: "Revisá la fibra", description: errFibra, variant: "destructive" })
      return
    }
    // Bombeo (spec 2026-12-02): con "Rebucret la contrata", el tipo de bomba es obligatorio (también en los pedidos de
    // antes, al abrirlos y guardar); con arrastre, las bombas a cobrar (0 a 3); con tipo, los m³ bombeados (≤ m³ del
    // pedido; null = todos). Sin las columnas en la base (sin la migración) no se pide ni se manda nada
    const bombeoGuardar = bombeoParaGuardar(form, parseFloat(form.quantity_m3) || 0, editingDispatch ? (editingDispatch as unknown as Record<string, unknown>) : null, hayColumnasBombeo)
    if ("error" in bombeoGuardar) {
      toast({ title: "Revisá la bomba", description: bombeoGuardar.error, variant: "destructive" })
      return
    }
    if (bombeoGuardar.aviso) toast({ title: "Bomba", description: bombeoGuardar.aviso })
    // Precio por m³ de la NP: 0 o negativo no deja guardar
    const precioNp = precioParaEnviar(npPrecio)
    if ("error" in precioNp) {
      toast({ title: "Revisá el precio por m³", description: precioNp.error, variant: "destructive" })
      return
    }
    const itemsNp = itemsParaEnviar(npPreciosItems, form.bomba_tipo)
    if ("error" in itemsNp) {
      toast({ title: "Revisá los precios de la NP", description: itemsNp.error, variant: "destructive" })
      return
    }
    // NP nueva con una NP con saldo del mismo hormigón (03/12/2026): «Usar esta NP» o «No sirve» con el motivo
    if (npBloqueo.b && !descarteCubre(npBloqueo.b, npBloqueo.descarte)) {
      toast({ title: "NP con saldo de este hormigón", description: msjNoGuardaHaySaldo(npBloqueo.b), variant: "destructive" })
      return
    }
    // Pedido sin fibra (26/11/2026): si los últimos pedidos de la obra fueron todos con fibra, se pregunta antes de
    // guardar. Si la consulta falla o tarda, se guarda igual (sin aviso)
    if (!(fibraKgM3(form.fiber_kg_per_m3) > 0)) {
      const clave = claveAvisoFibra()
      if (sinFibraConfirmada.current !== clave) {
        setSaving(true)
        const aviso = await buscarAvisoSinFibra()
        setSaving(false)
        if (aviso) {
          setAvisoFibra(aviso)
          return
        }
      }
    }
    // Remito R/X distinto de lo habitual (03/12/2026): proyecto de la obra, obra o cliente «siempre», o lo que vienen
    // siendo sus pedidos. Frena si la NP es de otro comprobante; si no, pide motivo. Si las consultas fallan, guarda igual
    const elegidoRx = (form.remito_tipo || selectedSite?.remito_tipo || selectedClient?.remito_tipo) as TipoRx
    const claveRx = claveAvisoRemito(elegidoRx)
    if (remitoConfirmado.current !== claveRx) {
      remitoAceptado.current = null
      setSaving(true)
      const avisoRx = await buscarAvisoRemito(elegidoRx)
      setSaving(false)
      if (avisoRx) {
        setMotivoRemito("")
        setAvisoRemito({ ...avisoRx, elegido: elegidoRx, clave: claveRx })
        return
      }
    }
    // Descarga y quién pone la bomba distintos de lo habitual: si sigue distinto, pide motivo (sección 14)
    const avisosHabGuardar = avisosHabituales()
    if (!avisosHabGuardar.length) habitualAceptado.current = null
    else {
      const claveHab = [form.construction_site_id, form.client_id, form.metodo_descarga, form.metodo_descarga === "bomba" ? form.bomba_la_pone : ""].join("|")
      if (habitualConfirmado.current !== claveHab) {
        habitualAceptado.current = null
        setMotivoHabitual("")
        setAvisoHabitualDlg({ avisos: avisosHabGuardar, clave: claveHab })
        return
      }
    }
    const faltaVincular = debeVincularAntes() && !opciones.sinVincular
    if (faltaVincular || obraSinLocalidad) {
      setVincular({ modo: "form", conVinculos: faltaVincular })
      return
    }
    setSaving(true)
    
    try {
      const supabase = createClient()

      // Si el cliente seleccionado no tiene CUIT y se ingresó uno en el aviso, se graba por el servidor: valida el
      // dígito verificador y que no lo tenga otro cliente de Rebucret ni de Zomatik (regla del 21/10/2026, 7)
      if (selectedClient && !selectedClient.cuit && cuitPrompt.trim()) {
        const r = await fetch("/api/clientes/cuit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_id: selectedClient.id, cuit: cuitPrompt.trim() }) })
        const j = await r.json().catch(() => ({}))
        if (!r.ok) {
          toast({ title: "CUIT no válido o repetido", description: j?.error || "No se pudo guardar el CUIT", variant: "destructive" })
          setSaving(false)
          return
        }
        setClients(clients.map((c) => (c.id === selectedClient.id ? { ...c, cuit: j.cuit } : c)))
      }

      // La planta a usar viene del formulario (preseleccionada con la planta real del despacho al editar,
      // o con la planta del filtro/selector al crear). Esto evita reasignar la planta por accidente al editar.
      const plantToUse = form.plant_id || (selectedPlant === "all" ? newDispatchPlant : selectedPlant)
      // Convertir hora local del browser a UTC para guardar con timezone correcta
      const arrivalTime = new Date(`${form.arrival_date}T${form.arrival_time}:00`).toISOString()
      const viajeMin = ve ? parseInt(form.viaje_min) || null : null
      // Sin minutos en el pedido, la ida real del GPS de la obra (con el interruptor)
      const viajeSalida = viajeMin || (ve && idaGps ? idaGps.min : null)
      const departureTime = viajeSalida ? addMinutes(parseISO(arrivalTime), -viajeSalida).toISOString() : calculateDepartureTime(arrivalTime, selectedSite)
      // Fase 2b: si se ubicó la obra en el formulario, se guarda en la obra (igual que en Clientes)
      if (ve && selectedSite && ubicObra.lat != null && ubicObra.lng != null) {
        const ubic = { gps_lat: ubicObra.lat, gps_lng: ubicObra.lng, gps_source: ubicObra.fuente, travel_distance_km: ubicObra.km, gps_updated_at: new Date().toISOString() }
        const { error: eUb } = await supabase.from("construction_sites").update(ubic as any).eq("id", selectedSite.id)
        if (eUb) toast({ title: "No se pudo guardar la ubicación de la obra", description: eUb.message, variant: "destructive" })
        else {
          setClients(clients.map((c) => ({ ...c, construction_sites: c.construction_sites?.map((s) => (s.id === selectedSite.id ? { ...s, ...ubic } : s)) })))
          logActivity({ action: "editar", entity: "pedido", entityId: editingDispatch?.id || null, reference: selectedSite.name, plantId: form.plant_id, details: { Obra: `${selectedSite.name}: ubicada en el mapa${ubicObra.km != null ? ` (${ubicObra.km} km)` : ""}` } })
        }
      }
      // Fase 1: finalidad y bomba (con descarga directa no se guarda nada de bomba)
      const conBomba = form.metodo_descarga === "bomba"
      const datosFase1 = {
        finalidad: form.finalidad || null,
        bomba_la_pone: conBomba ? form.bomba_la_pone || null : null,
        bomba_empresa_id: conBomba && form.bomba_la_pone === "rebucret" ? form.bomba_empresa_id || null : null,
        bomba_hora: conBomba ? new Date(`${form.arrival_date}T${form.bomba_hora || form.arrival_time}:00`).toISOString() : null,
      }
      // Bombeo en la NP (spec 2026-12-02): las columnas que cambiaron (`bombeoParaGuardar`). Si la base no las tiene (sin la
      // migración), se vuelve a guardar sin ellas (`faltanColumnasBombeo`): el pedido nunca deja de guardarse por el bombeo
      const datosBombeo = bombeoGuardar.datos
      const textoBombaForm = textoBombeo({ metodo_descarga: form.metodo_descarga, bomba_la_pone: form.bomba_la_pone, ...bombeoGuardar.valores, quantity_m3: parseFloat(form.quantity_m3) || 0 })
      // Fase 2: m³ por camión y espaciado (solo los manda quien tiene el interruptor; si no, quedan como estaban)
      const datosFase2 = ve
        ? {
            m3_por_viaje: parseFloat(form.m3_por_viaje) > 0 ? parseFloat(form.m3_por_viaje) : 8,
            espaciado_min: parseInt(form.espaciado_min) > 0 ? parseInt(form.espaciado_min) : null,
            viaje_min: viajeMin && viajeMin > 0 ? viajeMin : null,
            descarga_min: parseInt(form.descarga_min) > 0 ? parseInt(form.descarga_min) : null,
          }
        : {}
      // Fase 3: tipo de remito del pedido. Solo se manda si cambió (así anda igual si la migración no está aplicada)
      const remitoTipo = form.remito_tipo || selectedSite?.remito_tipo || selectedClient?.remito_tipo || null
      const datosFase3 = (editingDispatch ? (editingDispatch.remito_tipo || null) !== remitoTipo : remitoTipo != null) ? { remito_tipo: remitoTipo } : {}
      // Super: solo si la base tiene la columna y cambió (alta: solo si va con super). Así, sin la migración, nada cambia
      const hayColSuper = columnaSuper !== false && (!editingDispatch || "con_super" in editingDispatch)
      const datosSuper = hayColSuper && (editingDispatch ? (editingDispatch.con_super === true) !== form.con_super : form.con_super) ? { con_super: form.con_super } : {}
      let pedidoId: string | null = editingDispatch?.id || null
      // Aviso de remito aceptado con motivo: va en la misma entrada de Actividad del alta o la edición
      const avisoRemitoActividad = remitoAceptado.current || habitualAceptado.current
        ? {
            ...(remitoAceptado.current ? { "Aviso de remito aceptado": remitoAceptado.current.corto, "Motivo del remito": remitoAceptado.current.motivo } : {}),
            // Descarga / bomba distintas de lo habitual (sección 14)
            ...(habitualAceptado.current
              ? {
                  ...Object.fromEntries(habitualAceptado.current.avisos.map((a) => [a.dato === "descarga" ? "Aviso de descarga aceptado" : "Aviso de bomba aceptado", a.corto])),
                  "Motivo (distinto de lo habitual)": habitualAceptado.current.motivo,
                }
              : {}),
          }
        : undefined

      if (editingDispatch) {
        // Editar despacho existente
        const cambiosPedido = {
          plant_id: plantToUse,
          client_id: form.client_id,
          construction_site_id: form.construction_site_id,
          formula_id: form.formula_id,
          mixer_id: form.mixer_id || null,
          quantity_m3: parseFloat(form.quantity_m3),
          scheduled_arrival_time: arrivalTime,
          scheduled_departure_time: departureTime,
          observations: form.observations || null,
          is_urgent: form.is_urgent,
          fiber_kg_per_m3: fibraKgM3(form.fiber_kg_per_m3) || null,
          metodo_descarga: form.metodo_descarga,
          ...datosFase1,
          ...datosBombeo,
          ...datosFase2,
          ...datosFase3,
          ...datosSuper,
        }
        // Sin las columnas del bombeo o del super (migraciones sin aplicar): se vuelve a guardar sin ellas
        let filaUpd: Record<string, unknown> = cambiosPedido
        let { error } = await supabase.from("scheduled_dispatches").update(filaUpd as any).eq("id", editingDispatch.id)
        for (let i = 0; i < 2 && error; i++) {
          if (faltanColumnasBombeo(error)) { setColumnasBombeo(false); filaUpd = sinColumnasBombeo(filaUpd) }
          else if (faltaColumnaSuper(error)) { setColumnaSuper(false); filaUpd = sinColumnaSuper(filaUpd) }
          else break
          ;({ error } = await supabase.from("scheduled_dispatches").update(filaUpd as any).eq("id", editingDispatch.id))
        }
        if (error) {
          toast({ title: "Error", description: "No se pudo actualizar", variant: "destructive" })
          setSaving(false)
          return
        }
        toast({ title: "Despacho actualizado" })
        // Fase 0c-1: Actividad con el antes → después y el motivo
        const nombreCli = (id: string | null | undefined) => clients.find((c) => c.id === id)?.name || "-"
        const nombreObra = (id: string | null | undefined) => clients.flatMap((c) => c.construction_sites || []).find((o) => o.id === id)?.name || "-"
        const codigoForm = (id: string | null | undefined) => formulas.find((f) => f.id === id)?.code || "-"
        const patente = (id: string | null | undefined) => mixers.find((m) => m.id === id)?.license_plate || "-"
        const hora = (iso: string | null | undefined) => (iso ? format(parseISO(iso), "dd/MM HH:mm") : "-")
        const cambioLogueado = await logCambio({
          entity: "pedido",
          entityId: editingDispatch.id,
          reference: `${nombreCli(editingDispatch.client_id)} · ${nombreObra(editingDispatch.construction_site_id)}`,
          plantId: plantToUse,
          antes: {
            planta: plantNameById[editingDispatch.plant_id] || "-", cliente: nombreCli(editingDispatch.client_id), obra: nombreObra(editingDispatch.construction_site_id),
            formula: codigoForm(editingDispatch.formula_id), camion: patente(editingDispatch.mixer_id), m3: Number(editingDispatch.quantity_m3),
            llegada: hora(editingDispatch.scheduled_arrival_time), descarga: editingDispatch.metodo_descarga || "", fibra: editingDispatch.fiber_kg_per_m3 ?? "",
            urgente: editingDispatch.is_urgent, observaciones: editingDispatch.observations || "", finalidad: editingDispatch.finalidad || "",
            remito: textoRemitoTipo(editingDispatch.remito_tipo || null), bomba: hayColumnasBombeo ? textoBombeo(editingDispatch) : "",
            super: hayColSuper ? (editingDispatch.con_super ? "Sí" : "No") : "",
          },
          despues: {
            planta: plantNameById[plantToUse] || "-", cliente: nombreCli(form.client_id), obra: nombreObra(form.construction_site_id),
            formula: codigoForm(form.formula_id), camion: patente(form.mixer_id || null), m3: parseFloat(form.quantity_m3),
            llegada: hora(arrivalTime), descarga: form.metodo_descarga, fibra: form.fiber_kg_per_m3 ? parseFloat(form.fiber_kg_per_m3) : "",
            urgente: form.is_urgent, observaciones: form.observations || "", finalidad: form.finalidad || "",
            remito: textoRemitoTipo(remitoTipo), bomba: textoBombaForm,
            super: hayColSuper ? (form.con_super ? "Sí" : "No") : "",
          },
          etiquetas: {
            planta: "Planta", cliente: "Cliente", obra: "Obra", formula: "Fórmula", camion: "Camión", m3: "m³", llegada: "Llegada",
            descarga: "Descarga", fibra: "Fibra (kg/m³)", urgente: "Urgente", observaciones: "Observaciones", finalidad: "Finalidad",
            remito: "Remito", bomba: "Bomba", super: "Super",
          },
          motivo: motivo.trim(),
          extra: avisoRemitoActividad,
        })
        if (!cambioLogueado && avisoRemitoActividad)
          logActivity({
            action: "editar", entity: "pedido", entityId: editingDispatch.id, reference: `${nombreCli(editingDispatch.client_id)} · ${nombreObra(editingDispatch.construction_site_id)}`,
            plantId: plantToUse, details: avisoRemitoActividad,
          })
      } else {
        // Crear un único pedido con el total de m3
        const fila = {
          plant_id: plantToUse,
          client_id: form.client_id,
          construction_site_id: form.construction_site_id,
          formula_id: form.formula_id,
          mixer_id: null,
          quantity_m3: parseFloat(form.quantity_m3),
          scheduled_arrival_time: arrivalTime,
          scheduled_departure_time: departureTime,
          observations: form.observations || null,
          is_urgent: form.is_urgent,
          // Fase 0c-1: lo carga la persona en sesión (sirve para saber de quién es el pedido)
          created_by: currentUserName(),
          fiber_kg_per_m3: fibraKgM3(form.fiber_kg_per_m3) || null,
          metodo_descarga: form.metodo_descarga,
          ...datosFase1,
          ...datosBombeo,
          ...datosFase2,
          ...datosFase3,
          ...datosSuper,
        }
        // Se pide el id para Actividad (fase 0c-1) y para armar los viajes (fase 2). Sin las columnas del bombeo o del
        // super (migraciones sin aplicar): se vuelve a guardar sin ellas
        let filaIns: Record<string, unknown> = fila
        let { data: creado, error } = await supabase.from("scheduled_dispatches").insert(filaIns as any).select("id").single()
        for (let i = 0; i < 2 && error; i++) {
          if (faltanColumnasBombeo(error)) { setColumnasBombeo(false); filaIns = sinColumnasBombeo(filaIns) }
          else if (faltaColumnaSuper(error)) { setColumnaSuper(false); filaIns = sinColumnaSuper(filaIns) }
          else break
          ;({ data: creado, error } = await supabase.from("scheduled_dispatches").insert(filaIns as any).select("id").single())
        }
        pedidoId = (creado as any)?.id || null
        if (error) {
          toast({ title: "Error", description: "No se pudo crear", variant: "destructive" })
          setSaving(false)
          return
        }
        toast({ title: "Despacho programado", description: `${form.quantity_m3} m3` })
        logActivity({
          action: "crear",
          entity: "pedido",
          entityId: pedidoId,
          reference: `${selectedClient?.name || "-"} · ${selectedSite?.name || "-"}`,
          plantId: plantToUse,
          details: {
            Cliente: selectedClient?.name || "-",
            Obra: selectedSite?.name || "-",
            "Fórmula": formulas.find((f) => f.id === form.formula_id)?.code || "-",
            "m³": parseFloat(form.quantity_m3),
            Llegada: format(parseISO(arrivalTime), "dd/MM HH:mm"),
            Planta: plantNameById[plantToUse] || "-",
            ...(remitoTipo ? { Remito: textoRemitoTipo(remitoTipo) } : {}),
            ...(avisoRemitoActividad || {}),
            ...(textoBombaForm ? { Bomba: textoBombaForm } : {}),
            ...("con_super" in filaIns ? { Super: form.con_super ? "Sí" : "No" } : {}),
          },
        })
      }

      // Fase 2: viajes. Se rearman solo si cambió algo que los afecta (hora, cantidad, descarga, obra, m³ por
      // camión, espaciado); con el interruptor, además se arman al crear el pedido o si todavía no tenía.
      // Sin el interruptor, solo se tocan si el pedido ya tenía viajes.
      if (pedidoId) {
        const motivos = editingDispatch
          ? cambiosQueRearman(editingDispatch as unknown as PedidoParaViajes, {
              scheduled_arrival_time: arrivalTime, quantity_m3: parseFloat(form.quantity_m3), metodo_descarga: form.metodo_descarga || null,
              construction_site_id: form.construction_site_id, plant_id: plantToUse, ...(datosFase2 as Partial<PedidoParaViajes>),
            })
          : []
        const debe = editingDispatch ? motivos.length > 0 || (ve && !viajesPorPedido[pedidoId]?.length) : ve
        if (debe) {
          const r = await regenerarViajesPedido(supabase, pedidoId, currentUserName(), { soloSiTiene: !ve, motivo: motivos.join(", ") })
          if (r.error) toast({ title: "El pedido se guardó, pero los viajes no", description: r.error, variant: "destructive" })
          else if (ve && r.generados != null)
            toast({
              title: editingDispatch && viajesPorPedido[pedidoId]?.length ? "Se recalcularon los viajes de este pedido" : `Se armaron ${r.generados} viaje${r.generados === 1 ? "" : "s"}`,
              description: r.reemplazoManual ? "Se reemplazaron horarios o camiones ajustados a mano (plan del día / gerenciador). Quedó en Actividad." : undefined,
            })
        }
      }

      // Zomatik Z2: la NP del pedido (solo con la llave de la planta prendida)
      if (pedidoId && np.plantas[plantToUse]?.activo) {
        // Al editar, la elección solo se manda si ya se había leído la guardada (si no, el servidor deja la que tenía)
        const rnp = await avisarNp(pedidoId, !editingDispatch || npEleccionLista ? npEleccion : null, npFechaCambiada ? npMoverFecha : null, precioNp.valor, remitoTipo, npBloqueo.b ? npBloqueo.descarte : null, itemsNp.valor)
        if (rnp.error) toast({ title: "El pedido se guardó, pero la NP no", description: rnp.error, variant: "destructive" })
        else {
          // Se edita la misma NP en Zomatik (spec 2026-11-18): sale en la pasada, después de 2 min sin cambios. Si además
          // sale una NP nueva (lo de un proyecto con tope), se ven los dos avisos
          const editada = !!(rnp.editadas && rnp.edicion)
          // La edición solo agrega el bombeo a la NP (2026-12-15): los m³ no cambian, no se avisa «pasa a»
          const npEditada = editada ? rnp.nps?.find((x) => x.numero === rnp.edicion!.numero) : null
          const soloBombeo = !!rnp.agregaBombeo && !!npEditada && Math.abs(Number(npEditada.m3) - rnp.edicion!.m3) < 0.001
          if (editada && !soloBombeo) toast({ title: `NP: pasa a ${String(rnp.edicion!.m3).replace(".", ",")} m³`, description: "En unos minutos queda en Zomatik." })
          if (rnp.agregaBombeo) toast({ title: "NP: se agrega el bombeo", description: "En unos minutos queda en Zomatik." })
          if (rnp.creadas) toast({ title: "Generando la NP en Zomatik…", description: "En unos segundos aparece el número en el pedido." })
          else if (!editada && rnp.usadas) toast({ title: "El pedido usa la NP elegida", description: "No se generó otra NP." })
          else if (!editada && rnp.avisos?.length) toast({ title: "NP", description: rnp.avisos.join(" ") })
        }
        // Se vinculó algo en este diálogo y el pedido tenía la NP en error: sin cambios, avisarNp no corre el robot
        if (!rnp.error && !rnp.creadas && editingDispatch && npVinculoHecho && !npFaltan.cliente && !npFaltan.formula && npDialogo?.nps.some((x) => x.estado === "error")) {
          const r = await generarNpAhora(pedidoId)
          toast({ title: r.ok ? "NP lista" : "No se generó la NP", description: r.texto, variant: r.ok ? undefined : "destructive" })
        }
        np.recargarEn()
        setNpSaldosVersion((v) => v + 1)
      }

      setIsDialogOpen(false)
      loadData()
    } catch (err) {
      console.error("[v0] Error saving dispatch:", err)
      toast({ title: "Error", description: "Ocurrió un error inesperado", variant: "destructive" })
    } finally {
      setSaving(false)
    }
  }

  /** Copia del pedido para Actividad y el mail de borrado. */
  function copiaPedido(d: ScheduledDispatch) {
    return {
      Cliente: d.clients?.name || "-",
      Obra: d.construction_sites?.name || "-",
      "Fórmula": d.formulas?.code || "-",
      "m³": d.quantity_m3,
      Llegada: format(parseISO(d.scheduled_arrival_time), "dd/MM/yyyy HH:mm"),
      Planta: plantNameById[d.plant_id] || "-",
      Estado: d.status,
      "Cargado por": d.created_by || "-",
    }
  }

  async function handleDelete(motivoBorrado: string) {
    if (!deleteDispatch || !puede("programacion", "borrar")) return
    setSaving(true)
    const supabase = createClient()
    const { error } = await supabase.from("scheduled_dispatches").delete().eq("id", deleteDispatch.id)
    if (error) {
      // Un pedido con NP en Zomatik no se borra (lo frena la base con "Cancelalo…"): se muestra el mensaje de la base
      toast({ title: "No se pudo eliminar el pedido", description: error.message || "No se pudo eliminar el pedido", variant: "destructive" })
    } else {
      toast({ title: "Despacho eliminado" })
      await logDeletion({
        entity: "pedido",
        entityId: deleteDispatch.id,
        reference: `${deleteDispatch.clients?.name || "-"} · ${deleteDispatch.construction_sites?.name || "-"}`,
        plantId: deleteDispatch.plant_id,
        details: copiaPedido(deleteDispatch),
        motivo: motivoBorrado,
      })
      loadData()
    }
    setDeleteDispatch(null)
    setSaving(false)
  }

  async function cancelDispatch(dispatch: ScheduledDispatch, motivoCancelado: string, npsZomatik: NpFila[] = [], decision: DecisionNpCancelar | null = null) {
    if (!puede("programacion", "borrar")) return
    const supabase = createClient()
    const { error } = await cancelarPedido(supabase, dispatch.id)
    if (error) {
      toast({ title: "No se pudo cancelar", description: error, variant: "destructive" })
      loadData()
    } else {
      toast({ title: "Despacho cancelado" })
      // Zomatik: lo que no llegó a Zomatik se anula; la NP en Zomatik queda pendiente o se vacía, según se eligió
      if (np.plantas[dispatch.plant_id]?.activo) {
        npDespuesDeCancelar(dispatch.id, npsZomatik, decision).then((r) => {
          if (r) toast({ title: r.titulo, description: r.texto, variant: r.mal ? "destructive" : undefined })
          np.recargarEn()
          setNpSaldosVersion((v) => v + 1)
        })
      }
      // Sin mail: el pedido no se borra
      await logActivity({
        action: "editar",
        entity: "pedido",
        entityId: dispatch.id,
        reference: `${dispatch.clients?.name || "-"} · ${dispatch.construction_sites?.name || "-"}`,
        plantId: dispatch.plant_id,
        details: { ...copiaPedido(dispatch), Estado: `${dispatch.status} → cancelado`, Motivo: motivoCancelado },
      })
      loadData()
    }
  }

  /** Menú ⋯ del pedido (remito, editar, viajes, eliminar): en la tarjeta del pedido y en cada viaje de la grilla */
  async function generarAhora(d: ScheduledDispatch) {
    toast({ title: "Generando la NP en Zomatik…", description: "Puede tardar hasta medio minuto." })
    const r = await generarNpAhora(d.id)
    const texto = !r.ok && esFaltaDeVinculo(r.texto) && puedeVincular ? `${r.texto} Tocá ⋯ › Vincular con Zomatik.` : r.texto
    toast({ title: r.ok ? "NP lista" : "No se generó la NP", description: texto, variant: r.ok ? undefined : "destructive" })
    np.recargar()
  }

  /** "Reintentar cambio de NP" (gerencial): vuelve a pendiente; si se cortó al grabar, el robot relee la NP primero. */
  async function reintentarEdicion(d: ScheduledDispatch, edicionId: string) {
    const r = await resolverEdicionNp(d.id, edicionId, "reintentar")
    toast({ title: r.ok ? "Cambio de la NP: se reintenta" : "No se pudo", description: r.texto, variant: r.ok ? undefined : "destructive" })
    np.recargarEn()
  }

  function menuPedido(d: ScheduledDispatch) {
    // También en un pedido completo: una edición trabada ahí la destraba un gerencial (no frena el ajuste al finalizar)
    const trabadas = esGerencial && d.status !== "cancelled" ? edicionesTrabadas(np.porPedido[d.id]) : []
    // Con la llave de la edición apagada solo se puede dejar la NP como está
    const reintentable = np.porPedido[d.id]?.editar !== false
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="h-5 w-5 opacity-0 group-hover:opacity-100">
            <MoreHorizontal className="h-3 w-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => window.open(`/api/remito/${d.id}`, '_blank')}>
            <Printer className="h-4 w-4 mr-2" />
            Visualizar Remito
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => openEditDispatch(d)}>
            <Pencil className="h-4 w-4 mr-2" />
            {ajustaPedido(d) ? "Editar" : "Ver pedido"}
          </DropdownMenuItem>
          {ve && !["cancelled", "completed"].includes(d.status) && (
            <DropdownMenuItem onClick={() => setGerenciar(d as unknown as PedidoGerenciador)}>
              <Truck className="h-4 w-4 mr-2" />
              Viajes <NuevoBadge className="ml-2" />
            </DropdownMenuItem>
          )}
          {/* Zomatik Z2: "Generar NP ahora" (pedido con la NP pendiente o con error). Con cargar o editar, como la ruta */}
          {/* También con un cambio de la NP esperando (pendiente o en error): lo hace ya, sin esperar los 2 min (spec 2026-11-18) */}
          {/* Pedido completo sin NP (25/11: H40 de La Tercera con la NP en error por falta de precio): también, si no tiene ninguna NP hecha */}
          {puedeVincular && np.porPedido[d.id]?.activo && np.porPedido[d.id]?.entra && d.status !== "cancelled" && (!np.porPedido[d.id]?.nps.some((x) => x.estado === "ok" || x.estado === "generando") || (d.status !== "completed" && tieneEdicionPorHacer(np.porPedido[d.id]))) && (
            <DropdownMenuItem onClick={() => generarAhora(d)}>
              <RefreshCw className="h-4 w-4 mr-2" />
              Generar NP ahora
            </DropdownMenuItem>
          )}
          {/* Cambio de la NP trabado (revisar o error): lo resuelve un gerencial (spec 2026-11-18, 7.3) */}
          {reintentable && trabadas.map(({ np: x, edicion }) => (
            <DropdownMenuItem key={`r-${edicion.id}`} onClick={() => reintentarEdicion(d, edicion.id)}>
              <RefreshCw className="h-4 w-4 mr-2" />
              Reintentar cambio de NP{trabadas.length > 1 && x.numero ? ` (${x.numero})` : ""}
            </DropdownMenuItem>
          ))}
          {trabadas.map(({ np: x, edicion }) => (
            <DropdownMenuItem key={`d-${edicion.id}`} onClick={() => setDejarNp({ pedido: d, np: x, edicion })}>
              <Check className="h-4 w-4 mr-2" />
              Dejar la NP como está{trabadas.length > 1 && x.numero ? ` (${x.numero})` : ""}
            </DropdownMenuItem>
          ))}
          {/* Zomatik (04/11): la NP quedó en error porque falta vincular el cliente o la fórmula */}
          {puedeVincular && np.porPedido[d.id]?.activo && !["cancelled", "completed"].includes(d.status) && np.porPedido[d.id]?.nps.some((x) => x.estado === "error" && esFaltaDeVinculo(x.mensaje)) && (
            <DropdownMenuItem onClick={() => setVincular({ modo: "menu", pedido: d })}>
              <Link2 className="h-4 w-4 mr-2" />
              Vincular con Zomatik
            </DropdownMenuItem>
          )}
          {/* Con NP en Zomatik la base no deja borrarlo (hay que cancelarlo: el robot vacía la NP): se ofrece Cancelar */}
          {puede("programacion", "borrar") && (tieneNpQueFrenaBorrar(np.porPedido[d.id]?.nps) ? (
            !["cancelled", "completed"].includes(d.status) && (
              <DropdownMenuItem onClick={() => setCancelar(d)} className="text-destructive">
                <Trash2 className="h-4 w-4 mr-2" />
                Cancelar pedido
              </DropdownMenuItem>
            )
          ) : (
            <DropdownMenuItem onClick={() => setDeleteDispatch(d)} className="text-destructive">
              <Trash2 className="h-4 w-4 mr-2" />
              Eliminar
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  // Fase 2b (C): con el interruptor, los pedidos con viajes se ven viaje por viaje en su franja (hora de llegada)
  // (solo los pedidos cuyos viajes caen todos el mismo día del pedido: si no, se muestra la tarjeta de siempre)
  const pedidosConViajes = new Set(
    ve
      ? dispatches
          .filter((d) => {
            const vs = (viajesPorPedido[d.id] || []).filter((v) => v.estado !== "cancelado")
            return d.status !== "cancelled" && vs.length > 0 && vs.every((v) => isSameDay(parseISO(v.hora_llegada), parseISO(d.scheduled_arrival_time)))
          })
          .map((d) => d.id)
      : [],
  )
  // Los viajes que llegan antes de la primera franja o después de la última se muestran en ellas (con su hora real)
  const franjaDe = (h: number) => Math.min(HOURS[HOURS.length - 1], Math.max(HOURS[0], h))
  function getViajesForSlot(date: Date, hour: number) {
    if (!ve) return []
    return dispatches
      .filter((d) => pedidosConViajes.has(d.id))
      .flatMap((d) => (viajesPorPedido[d.id] || []).filter((v) => v.estado !== "cancelado").map((v) => ({ d, v })))
      .filter(({ v }) => { const t = parseISO(v.hora_llegada); return isSameDay(t, date) && franjaDe(t.getHours()) === hour })
      .sort((a, b) => a.v.hora_llegada.localeCompare(b.v.hora_llegada))
  }

  function getDispatchesForSlot(date: Date, hour: number) {
    return dispatches.filter((d) => {
      if (pedidosConViajes.has(d.id)) return false // se muestran sus viajes
      const arrival = parseISO(d.scheduled_arrival_time)
      return isSameDay(arrival, date) && arrival.getHours() === hour
    })
  }

  /** Para qué se contestó "Sí, va sin fibra": la obra (o, sin obra, el cliente con la fórmula). */
  function claveAvisoFibra(): string {
    return form.construction_site_id ? `obra:${form.construction_site_id}` : `cliente:${form.client_id}|${form.formula_id}`
  }

  /** ¿Preguntar por la fibra? Los últimos pedidos de la obra (las dos plantas: es la misma obra) o, sin obra, del mismo
   * cliente con la misma fórmula. Si la consulta falla o tarda más de 5 s, null (no frena el guardado). */
  async function buscarAvisoSinFibra(): Promise<AvisoSinFibra | null> {
    const porObra = !!form.construction_site_id
    if (!porObra && !(form.client_id && form.formula_id)) return null
    let reloj: ReturnType<typeof setTimeout> | undefined
    try {
      let q = createClient()
        .from("scheduled_dispatches")
        .select("id, status, fiber_kg_per_m3, scheduled_arrival_time, created_at")
        .neq("status", "cancelled")
      q = porObra ? q.eq("construction_site_id", form.construction_site_id) : q.eq("client_id", form.client_id).eq("formula_id", form.formula_id)
      // Uno más por si entre ellos está el pedido que se edita
      const consulta = q.order("scheduled_arrival_time", { ascending: false }).order("created_at", { ascending: false }).limit(FIBRA_AVISO_ULTIMOS + 1)
      const tope = new Promise<never>((_, rechazar) => { reloj = setTimeout(() => rechazar(new Error("la consulta tardó más de 5 s")), 5000) })
      const { data, error } = await Promise.race([consulta, tope])
      if (error) throw error
      return avisoPedidoSinFibra({ kgM3Actual: form.fiber_kg_per_m3, previos: (data as any[]) || [], excluirId: editingDispatch?.id || null, porObra })
    } catch (err) {
      console.error("[programacion] No se pudo revisar la fibra de los últimos pedidos:", err)
      return null
    } finally {
      clearTimeout(reloj)
    }
  }

  /** Proyectos abiertos del cliente (con `de_la_obra` y `remito`) para el R/X. Tope 5 s; si falla, null (o error con `lanzar`). */
  async function leerProyectosObra(clientId: string, siteId: string, lanzar = false): Promise<ProyectoHab[] | null> {
    let reloj: ReturnType<typeof setTimeout> | undefined
    try {
      const qs = new URLSearchParams({ client_id: clientId, site_id: siteId })
      const pedido = fetch(`/api/zomatik/np/proyectos?${qs}`, { cache: "no-store" }).then(async (r) => {
        if (!r.ok) throw new Error(`proyectos: ${r.status}`)
        return (((await r.json())?.proyectos as any[]) || []) as ProyectoHab[]
      })
      const tope = new Promise<never>((_, rechazar) => { reloj = setTimeout(() => rechazar(new Error("la consulta tardó más de 5 s")), 5000) })
      return await Promise.race([pedido, tope])
    } catch (err) {
      if (lanzar) throw err
      console.error("[programacion] No se pudieron leer los proyectos de la obra:", err)
      return null
    } finally {
      clearTimeout(reloj)
    }
  }

  /** Últimos pedidos de una obra o un cliente (las dos plantas, sin cancelados) para lo habitual. Tope 5 s; si falla, null. */
  async function leerPedidosHabitual(campo: "construction_site_id" | "client_id", valor: string): Promise<PedidoHabitual[] | null> {
    let reloj: ReturnType<typeof setTimeout> | undefined
    try {
      const consulta = createClient()
        .from("scheduled_dispatches")
        .select("id, status, construction_site_id, metodo_descarga, bomba_la_pone, remito_tipo, scheduled_arrival_time, created_at")
        .eq(campo, valor)
        .neq("status", "cancelled")
        .order("scheduled_arrival_time", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(HABITUAL_LEER)
      const tope = new Promise<never>((_, rechazar) => { reloj = setTimeout(() => rechazar(new Error("la consulta tardó más de 5 s")), 5000) })
      const { data, error } = await Promise.race([consulta, tope])
      if (error) throw error
      return ((data as any[]) || []) as PedidoHabitual[]
    } catch (err) {
      console.error("[programacion] No se pudieron leer los últimos pedidos (lo habitual):", err)
      return null
    } finally {
      clearTimeout(reloj)
    }
  }

  /** Para qué combinación se aceptó el aviso del remito: obra, cliente, R/X y la NP elegida. */
  function claveAvisoRemito(elegido: TipoRx): string {
    return [form.construction_site_id, form.client_id, elegido, npEleccion.tipo, npEleccion.proyecto_codigo ?? "", npEleccion.np_id ?? ""].join("|")
  }

  /** ¿Avisar por el R/X? Proyectos abiertos de la obra, últimos pedidos de la obra y del cliente (las dos plantas) y,
   * con «NP con saldo», el comprobante de esa NP. Cada consulta con tope de 5 s: la que falla o tarda no cuenta. */
  async function buscarAvisoRemito(elegido: TipoRx): Promise<AvisoRemitoPedido | null> {
    const relojes: ReturnType<typeof setTimeout>[] = []
    const conTope = <T,>(p: PromiseLike<T>): Promise<T | null> =>
      Promise.race([
        Promise.resolve(p),
        new Promise<never>((_, rechazar) => { relojes.push(setTimeout(() => rechazar(new Error("la consulta tardó más de 5 s")), 5000)) }),
      ]).catch((err) => {
        console.error("[programacion] No se pudo revisar el remito de los últimos pedidos:", err)
        return null
      })
    try {
      const esSaldo = npEleccion.tipo === "saldo" && !!npEleccion.np_id
      // Los pedidos de la obra y del cliente: los ya leídos para lo habitual (50, traen remito_tipo). Si todavía no
      // llegaron o fallaron, esa fuente no cuenta. Los proyectos: los ya leídos con la obra; si no, se piden acá
      const pedidosObra = filasObraHab ?? null
      const pedidosCliente = filasClienteHab ?? null
      const proyectosLeidos = histObra && histObra.id === form.construction_site_id && histObra.proyectos ? histObra.proyectos : null
      const [proyectos, saldos] = await Promise.all([
        proyectosLeidos ? Promise.resolve(proyectosLeidos) : form.client_id ? conTope(leerProyectosObra(form.client_id, form.construction_site_id, true)) : Promise.resolve(null),
        esSaldo && form.client_id ? conTope(cargarNpSaldos({ clientId: form.client_id })) : Promise.resolve(null),
      ])
      const esperado = tipoEsperado({
        proyectosObra: (proyectos || []).filter((p) => p.de_la_obra).map((p): ProyectoObraRemito => ({ numero: p.numero, obra: p.obra, remito: p.remito ?? null })),
        obraTipo: selectedSite?.remito_tipo || null,
        clienteTipo: selectedClient?.remito_tipo || null,
        pedidosObra,
        pedidosCliente,
        excluirId: editingDispatch?.id || null,
      })
      // La NP que define el comprobante: la con saldo elegida, el proyecto elegido o (al editar) la vigente del pedido
      const tipoDeNumero = (numero: string | null | undefined): TipoRx | null => {
        const c = comprobanteDeNumero(numero)
        return c === "15" ? "R" : c === "16" ? "X" : null
      }
      let npDef: NpDelPedido | null = null
      if (esSaldo) {
        const s = (saldos || []).find((x) => x.id === npEleccion.np_id)
        const fila = npDialogo?.nps.find((x) => x.id === npEleccion.np_id)
        const numero = s?.numero || fila?.numero || null
        const tipo = s?.remito || tipoDeNumero(numero)
        if (tipo) npDef = { tipo, texto: numero || "elegida", clase: "saldo" }
      } else if (npEleccion.tipo === "proyecto" && npEleccion.proyecto_codigo != null) {
        const p = (proyectos || []).find((x) => x.codigo === npEleccion.proyecto_codigo)
        if (p?.remito) npDef = { tipo: p.remito, texto: p.numero, clase: "proyecto" }
      }
      if (!npDef && editingDispatch) {
        const vigentes = (npDialogo?.nps || []).filter((x) => VIGENTES.includes(x.estado) && tipoDeNumero(x.numero))
        const v = vigentes.find((x) => tipoDeNumero(x.numero) !== elegido) || vigentes[0]
        if (v) npDef = { tipo: tipoDeNumero(v.numero)!, texto: v.numero!, clase: "vigente" }
      }
      // Al editar (D6): qué cambió respecto de lo guardado
      let edicion: { cambioTipo: boolean; cambioNp: boolean } | undefined
      if (editingDispatch) {
        const antes = editingDispatch.remito_tipo || editingDispatch.construction_sites?.remito_tipo || clients.find((c) => c.id === editingDispatch.client_id)?.remito_tipo || null
        const g = npDialogo?.eleccion
        const cambioNp = npEleccionLista && (npEleccion.tipo !== (g?.tipo ?? "nueva") || (npEleccion.proyecto_codigo ?? null) !== (g?.proyecto_codigo ?? null) || (npEleccion.np_id ?? null) !== (g?.np_id ?? null))
        edicion = { cambioTipo: antes !== elegido, cambioNp }
      }
      return avisoRemitoPedido({ elegido, esperado, np: npDef, npNueva: npEleccion.tipo === "nueva", edicion, clienteNombre: selectedClient?.name || null })
    } catch (err) {
      console.error("[programacion] No se pudo revisar el remito del pedido:", err)
      return null
    } finally {
      relojes.forEach(clearTimeout)
    }
  }

  /**
   * "Repetir el último pedido de esta obra": copia fórmula, m³, descarga, bomba, m³ por camión y fibra (spec 19.3.3). Del
   * bombeo (spec 2026-12-02) copia el tipo y las bombas; los m³ bombeados arrancan en los m³ del pedido nuevo. Se lee con
   * "*": las columnas del bombeo no existen hasta aplicar la migración.
   */
  async function repetirUltimoPedido() {
    if (!form.construction_site_id) return
    setRepitiendo(true)
    try {
      const { data, error } = await createClient()
        .from("scheduled_dispatches")
        .select("*")
        .eq("construction_site_id", form.construction_site_id)
        .neq("status", "cancelled")
        .order("scheduled_arrival_time", { ascending: false })
        .limit(3)
      if (error) throw error
      const u = ((data as any[]) || []).find((x) => x.id !== editingDispatch?.id)
      if (!u) {
        toast({ title: "Esta obra todavía no tiene pedidos para repetir" })
        return
      }
      const mismaPlanta = !form.plant_id || u.plant_id === form.plant_id
      tocar("metodo_descarga", "bomba_la_pone") // lo eligió la persona: la precarga no lo pisa
      const m3Nuevo = u.quantity_m3 != null ? String(u.quantity_m3) : form.quantity_m3
      const tipoBomba = u.metodo_descarga === "bomba" && u.bomba_la_pone === "rebucret" && (u.bomba_tipo === "arrastre" || u.bomba_tipo === "pluma") ? u.bomba_tipo : ""
      setForm((f) => ({
        ...f,
        plant_id: f.plant_id || u.plant_id,
        formula_id: mismaPlanta && u.formula_id ? u.formula_id : f.formula_id,
        quantity_m3: u.quantity_m3 != null ? String(u.quantity_m3) : f.quantity_m3,
        metodo_descarga: u.metodo_descarga || f.metodo_descarga,
        bomba_la_pone: u.bomba_la_pone || "",
        bomba_empresa_id: u.bomba_empresa_id || "",
        bomba_tipo: tipoBomba,
        bomba_unidades: tipoBomba ? (u.bomba_unidades != null ? String(u.bomba_unidades) : "1") : "",
        bomba_m3: tipoBomba ? m3Nuevo : "",
        bomba_hora: u.metodo_descarga === "bomba" ? f.bomba_hora || f.arrival_time : f.bomba_hora,
        m3_por_viaje: u.m3_por_viaje != null ? String(u.m3_por_viaje) : f.m3_por_viaje,
        fiber_kg_per_m3: u.fiber_kg_per_m3 != null ? String(u.fiber_kg_per_m3) : "",
        finalidad: u.finalidad || f.finalidad,
      }))
      toast({
        title: `Copiado el pedido del ${format(parseISO(u.scheduled_arrival_time), "dd/MM")}`,
        description: mismaPlanta ? "Revisá fecha, hora y m³ antes de programar." : "Era de otra planta: la fórmula no se copió.",
      })
    } catch {
      toast({ title: "No se pudo leer el último pedido", variant: "destructive" })
    } finally {
      setRepitiendo(false)
    }
  }

  // Zomatik (04/11): qué le falta vincular al pedido, con lo que ya está en memoria (el servidor lo vuelve a mirar)
  const selectedFormula = formulas.find((f) => f.id === form.formula_id)
  const npFaltan = {
    cliente: selectedClient && selectedClient.zomatik_codigo == null ? selectedClient.name : null,
    formula: selectedFormula && selectedFormula.zomatik_articulo_codigo == null ? selectedFormula.code || selectedFormula.name : null,
  }
  /** ¿Guardar abre el cartel? Llave prendida, alta o pedido que entra en la NP automática, falta algo, no "Usar NP con
   * saldo", sin NP ok y sin haber elegido "Guardar sin vincular" en este diálogo. */
  function debeVincularAntes(): boolean {
    const planta = form.plant_id || (selectedPlant === "all" ? newDispatchPlant : selectedPlant)
    if (!puedeVincular || !np.plantas[planta]?.activo) return false
    if (editingDispatch && !npDialogo?.entra) return false
    if (!npFaltan.cliente && !npFaltan.formula) return false
    if (npEleccion.tipo === "saldo") return false
    if (editingDispatch && npDialogo?.nps.some((x) => x.estado === "ok")) return false
    return !npSinVincular
  }
  /** La obra del pedido sin localidad (10/11/2026): el cartel la pide antes de guardar */
  const obraSinLocalidad = selectedSite && !normalizarLocalidad(selectedSite.localidad) ? { id: selectedSite.id, name: selectedSite.name } : null
  /** Guarda en la obra la localidad que se completó en el cartel (ya normalizada); devuelve el error o null */
  async function guardarLocalidadObra(localidad: string): Promise<string | null> {
    if (!obraSinLocalidad) return null
    const obra = obraSinLocalidad
    const { error } = await createClient().from("construction_sites").update({ localidad } as any).eq("id", obra.id)
    if (error) return error.message
    setClients((cs) => cs.map((c) => ({ ...c, construction_sites: c.construction_sites?.map((s) => (s.id === obra.id ? { ...s, localidad } : s)) })))
    logActivity({ action: "editar", entity: "obra", entityId: obra.id, reference: obra.name, plantId: form.plant_id || null, details: { Obra: obra.name, Localidad: localidad, Desde: "Programación (al guardar el pedido)" } })
    return null
  }
  /** Después de vincular: el cliente o la fórmula en memoria, para que el control no vuelva a saltar. */
  function alVincular(tipo: "cliente" | "formula", codigo: number, vinculoHecho: boolean) {
    const ids = vincular?.modo === "menu" ? { cliente: vincular.pedido.client_id, formula: vincular.pedido.formula_id } : { cliente: form.client_id, formula: form.formula_id }
    if (tipo === "cliente") setClients((cs) => cs.map((c) => (c.id === ids.cliente ? { ...c, zomatik_codigo: codigo } : c)))
    else setFormulas((fs) => fs.map((f) => (f.id === ids.formula ? { ...f, zomatik_articulo_codigo: codigo, zomatik_vinculo: f.zomatik_vinculo && f.zomatik_vinculo !== "sin_par" ? f.zomatik_vinculo : "manual" } : f)))
    // Solo si de verdad se vinculó algo en este diálogo (no si el cartel encontró que ya estaba vinculado)
    if (vinculoHecho) setNpVinculoHecho(true)
  }

  // Resumen fijo al pie y "Falta: …" (spec 19.3.4 y 19.3.5)
  // El pedido ya tenía NP en Zomatik y cambió de fecha: hay que decir si se mueve la NP
  const npFechaCambiada =
    !!editingDispatch && !!np.plantas[form.plant_id]?.activo && !!npDialogo?.nps.some((x) => x.estado === "ok") &&
    !!form.arrival_date && form.arrival_date !== format(parseISO(editingDispatch.scheduled_arrival_time), "yyyy-MM-dd")
  const faltaPedido = [
    !form.client_id && "cliente",
    !form.construction_site_id && "obra",
    !form.plant_id && "planta",
    !form.formula_id && "fórmula",
    !form.metodo_descarga && "descarga",
    !!editingDispatch && !motivoValido(motivo) && "motivo",
    npFechaCambiada && npMoverFecha === null && "si se mueve la NP",
  ].filter(Boolean) as string[]
  const resumenPedido = (() => {
    const m3 = parseFloat(form.quantity_m3)
    if (!(m3 > 0) && !form.formula_id && !form.construction_site_id) return ""
    const f = formulas.find((x) => x.id === form.formula_id)
    const porCamion = parseFloat(form.m3_por_viaje) > 0 ? parseFloat(form.m3_por_viaje) : 8
    const viajes = ve && sugerencia ? sugerencia.viajes : m3 > 0 ? Math.ceil(m3 / porCamion) : 0
    const rx = form.remito_tipo || selectedSite?.remito_tipo || selectedClient?.remito_tipo || ""
    return [
      m3 > 0 && `${m3.toLocaleString("es-AR")} m³`,
      f?.name,
      viajes > 0 && `${viajes} ${viajes === 1 ? "viaje" : "viajes"}`,
      ve && sugerencia && `carga ${format(parseISO(sugerencia.carga), "HH:mm")}`,
      form.arrival_time && `llega ${form.arrival_date ? `${form.arrival_date.slice(8, 10)}/${form.arrival_date.slice(5, 7)} ` : ""}${form.arrival_time}`,
      form.metodo_descarga === "bomba" ? "con bomba" : form.metodo_descarga === "directo" ? "directo" : "",
      rx === "R" ? "remito R" : rx === "X" ? "remito X" : "",
      selectedSite?.name && `obra ${selectedSite.name}`,
    ]
      .filter(Boolean)
      .join(" · ")
  })()

  return (
    <div className="space-y-3 md:space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <Select value={selectedPlant} onValueChange={setSelectedPlant}>
            <SelectTrigger className="w-full sm:w-[200px]">
              <SelectValue placeholder="Planta" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas las plantas</SelectItem>
              {plants.map((p) => (
                <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="flex items-center justify-between sm:justify-start gap-2">
            <Button variant="outline" size="icon" onClick={() => setCurrentWeekStart(subWeeks(currentWeekStart, 1))}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="font-medium text-sm md:text-base min-w-[160px] md:min-w-[200px] text-center">
              {format(currentWeekStart, "d MMM", { locale: es })} - {format(addDays(currentWeekStart, 6), "d MMM yyyy", { locale: es })}
            </span>
            <Button variant="outline" size="icon" onClick={() => setCurrentWeekStart(addWeeks(currentWeekStart, 1))}>
              <ChevronRight className="h-4 w-4" />
            </Button>
            <Button onClick={() => setCurrentWeekStart(startOfWeek(new Date(), { weekStartsOn: 1 }))} variant="outline" size="sm" className="ml-2">
              Hoy
            </Button>
            <Button onClick={() => { loadData(); setNpSaldosVersion((v) => v + 1) }} variant="outline" size="sm" className="gap-2" disabled={loading}>
              <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
              <span className="hidden sm:inline">Actualizar</span>
            </Button>
            {puedeSinProg && (
              <Button onClick={() => setDlgSinProg(true)} variant="outline" size="sm">{MSJ_SIN_PROGRAMAR.boton}</Button>
            )}
          </div>
        </div>
        <p className="text-xs text-muted-foreground md:hidden">Desliza horizontalmente para ver toda la semana</p>
      </div>

      {/* NP esperando vínculo con Zomatik (10/12/2026): el pedido está guardado; sale sola cuando alguien vincula */}
      <NpEsperando
        visible={hayNpActiva} plantId={selectedPlant} puedeVincular={puedeVincular} puedeOtraPlanta={puedeOtraPlanta} recargarCon={npSaldosVersion}
        onCambio={() => np.recargar()}
        onVinculado={(tipo, id, codigo) => {
          if (tipo === "cliente") setClients((cs) => cs.map((c) => (c.id === id ? { ...c, zomatik_codigo: codigo } : c)))
          else setFormulas((fs) => fs.map((f) => (f.id === id ? { ...f, zomatik_articulo_codigo: codigo, zomatik_vinculo: f.zomatik_vinculo && f.zomatik_vinculo !== "sin_par" ? f.zomatik_vinculo : "manual" } : f)))
        }}
      />

      {/* Weekly Calendar */}
      <div className="overflow-x-auto -mx-4 md:mx-0">
        <Card className="min-w-[700px] mx-4 md:mx-0">
          <CardContent className="p-0">
            {/* Header */}
            <div className="grid grid-cols-8 border-b sticky top-0 bg-card z-10">
              <div className="p-1.5 md:p-2 text-center text-xs md:text-sm font-medium text-muted-foreground border-r">Hora</div>
              {weekDays.map((day) => (
                <div
                  key={day.toISOString()}
                  className={`p-1.5 md:p-2 text-center border-r last:border-r-0 ${
                    isSameDay(day, new Date()) ? "bg-primary/10" : ""
                  }`}
                >
                  <p className="text-xs md:text-sm font-medium">{format(day, "EEE", { locale: es })}</p>
                  <p className={`text-base md:text-lg ${isSameDay(day, new Date()) ? "text-primary font-bold" : ""}`}>
                    {format(day, "d")}
                  </p>
                </div>
              ))}
            </div>

            {/* Time slots */}
            {HOURS.map((hour) => (
              <div key={hour} className="grid grid-cols-8 border-b last:border-b-0">
                <div className="p-2 text-center text-sm text-muted-foreground border-r">
                  {hour.toString().padStart(2, "0")}:00
                </div>
                {weekDays.map((day) => {
                  const slotDispatches = getDispatchesForSlot(day, hour)
                  const slotViajes = getViajesForSlot(day, hour)
                  return (
                    <div
                      key={`${day.toISOString()}-${hour}`}
                      className={`p-1 border-r last:border-r-0 min-h-[60px] ${puedeCrear ? "cursor-pointer hover:bg-muted/50" : ""} transition-colors ${
                        isSameDay(day, new Date()) ? "bg-primary/5" : ""
                      }`}
                      onClick={() => openNewDispatch(day, hour)}
                    >
                      {/* Fase 2b: un renglón por viaje (obra, n/N, m³, camión). Tocar abre el gerenciador */}
                      {slotViajes.map(({ d, v }) => {
                        const total = totalViajes(viajesPorPedido[d.id] || [])
                        const pat = v.mixer_id ? mixers.find((m) => m.id === v.mixer_id)?.license_plate : null
                        return (
                          <div
                            key={`${d.id}-${v.n}`}
                            className={cn(
                              "text-[10px] leading-tight px-1 py-0.5 rounded mb-0.5 border group relative flex items-start justify-between gap-1",
                              v.estado === "despachado" ? "bg-emerald-100 border-emerald-300 text-emerald-900" : "bg-violet-50 border-violet-300 text-violet-900",
                              d.is_urgent && "ring-1 ring-red-500",
                            )}
                            title={`${d.clients?.name} · ${d.construction_sites?.name} · viaje ${v.n}/${total} · ${v.m3} m³ · llega ${format(parseISO(v.hora_llegada), "HH:mm")}${pat ? ` · ${pat}` : ""}${v.estado === "despachado" ? " · despachado" : ""}`}
                            // Pedido completo o cancelado: se abre el pedido (como en el menú ⋯, que no ofrece Viajes)
                            onClick={(e) => { e.stopPropagation(); if (["cancelled", "completed"].includes(d.status)) openEditDispatch(d); else setGerenciar(d as unknown as PedidoGerenciador) }}
                          >
                            <div className="min-w-0 cursor-pointer">
                              <div className="font-medium truncate">
                                {selectedPlant === "all" && plantNameById[d.plant_id] ? `${plantNameById[d.plant_id].slice(0, 3)} · ` : ""}{(d.construction_sites?.name || d.clients?.name || "").slice(0, 16)}
                              </div>
                              <div>{parseISO(v.hora_llegada).getHours() !== hour && <span className="font-semibold text-amber-700">fuera de horario · </span>}{format(parseISO(v.hora_llegada), "HH:mm")} · {v.n}/{total} · {v.m3} m³{pat ? ` · ${pat}` : ""}{d.confirmado_at && v.n === 1 ? " · 👍" : ""}</div>
                            </div>
                            <div onClick={(e) => e.stopPropagation()}>{menuPedido(d)}</div>
                          </div>
                        )
                      })}
                      {slotDispatches.map((d) => (
                        <div
                          key={d.id}
                          className={`text-xs p-1 rounded mb-1 border ${STATUS_COLORS[d.status] || "bg-gray-100"} ${d.is_urgent ? "ring-2 ring-red-500" : ""} group relative`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-start justify-between">
                            <div className="flex-1 min-w-0 cursor-pointer" onClick={() => openEditDispatch(d)}>
                              {selectedPlant === "all" && plantNameById[d.plant_id] && (
                                <span
                                  className={cn(
                                    "inline-block text-[9px] font-semibold px-1 py-0 rounded border mb-0.5 leading-tight",
                                    PLANT_BADGE_COLORS[plants.findIndex((p) => p.id === d.plant_id) % PLANT_BADGE_COLORS.length] || "bg-gray-100 text-gray-700 border-gray-300",
                                  )}
                                >
                                  {plantNameById[d.plant_id]}
                                </span>
                              )}
                              <div className="font-medium truncate">{d.clients?.name}</div>
                              {d.suspendido_at && !["cancelled", "completed"].includes(d.status) && (
                                <div className="text-[10px] font-semibold text-slate-700 truncate" title="Suspendido desde Despacho diario">⏸ Suspendido · {textoMotivo(d.suspendido_motivo_tipo)}</div>
                              )}
                              <div className="flex items-center gap-1 text-[10px]">
                                <span>{d.quantity_m3}m3</span>
                                {d.metodo_descarga && <span>· {d.metodo_descarga === "bomba" ? "bomba" : "directo"}</span>}
                                {d.mixers && <span>| {d.mixers.license_plate}</span>}
                              </div>
                              {/* Zomatik Z2: la NP del pedido */}
                              <NpChip estado={np.porPedido[d.id]} />
                              {/* Fase 2: viajes y confirmación (solo con el interruptor) */}
                              {ve && ((viajesPorPedido[d.id]?.length && !["cancelled", "completed"].includes(d.status)) || d.confirmado_at) ? (
                                <div className="flex items-center gap-1 text-[10px] text-violet-800">
                                  {viajesPorPedido[d.id]?.length && !["cancelled", "completed"].includes(d.status) ? <span>{totalViajes(viajesPorPedido[d.id])} viaje{totalViajes(viajesPorPedido[d.id]) === 1 ? "" : "s"}</span> : null}
                                  {d.confirmado_at && <span title={`Confirmado por ${d.confirmado_por || "-"}`}>· 👍</span>}
                                </div>
                              ) : null}
                              {/* Fase 1: quién pone la bomba, empresa y hora */}
                              {d.metodo_descarga === "bomba" && d.bomba_la_pone && (
                                <div className="text-[10px] truncate text-sky-800" title={textoBomba(d, empresasBombeo) || undefined}>
                                  {(textoBomba(d, empresasBombeo, "") || "").replace(/^ · /, "").replace(/^ \(cliente\)$/, "la trae el cliente")}
                                </div>
                              )}
                            </div>
                            {menuPedido(d)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                })}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Resumen (14/12): lo que hay abajo, antes de bajar. Solo lo que tiene algo */}
      <ResumenChips
        items={[
          ...(pendientes.length ? [{ texto: `${pendientes.length} pendiente${pendientes.length === 1 ? "" : "s"} de días anteriores`, tono: "ambar" as const, href: "#pendientes-anteriores" }] : []),
          ...(resumenNp?.sinProgramar ? [{ texto: `${resumenNp.sinProgramar} NP sin programar · ${m3t(resumenNp.sinProgramarLibres)} m³ libres`, tono: "azul" as const, href: "#np-sin-programar" }] : []),
          ...(resumenNp?.conSaldo ? [{ texto: `${resumenNp.conSaldo} NP con saldo · ${m3t(resumenNp.conSaldoM3)} m³`, tono: "gris" as const, href: "#np-con-saldo" }] : []),
        ]}
      />

      {/* Pendientes de días anteriores (fila común, spec 2026-12-14): Cargar viajes = Plantista en el día y la planta del pedido;
          en «⋯» Reprogramar = el formulario del pedido, Cancelar = el mismo cancelar de siempre, Más información */}
      {pendientes.length > 0 && (
        <SeccionSaldo
          id="pendientes-anteriores"
          icono={AlertTriangle}
          tonoIcono="ambar"
          titulo="Pendientes de días anteriores"
          contador={pendientes.length}
          frase="no se despacharon"
          ayuda="Pedidos de días que ya pasaron y no se despacharon. Reprogramalos o cancelalos."
        >
          {pendientes.map((d) => {
            const rx = d.remito_tipo || d.construction_sites?.remito_tipo || clients.find((c) => c.id === d.client_id)?.remito_tipo || null
            const npsPed = (np.porPedido[d.id]?.nps || []).filter((x) => x.estado !== "anulada")
            const abierto = pendienteAbierto === d.id
            const pedido = Number(d.quantity_m3) || 0
            const despachado = Number(d.dispatched_m3 || 0)
            const [estado, tono]: [string, Tono] = d.suspendido_at ? ["Suspendido", "gris"] : pedido > 0 && despachado >= pedido ? ["Despachado", "gris"] : despachado > 0 ? ["A medias", "azul"] : ["Faltan viajes", "ambar"]
            const llegada = parseISO(d.scheduled_arrival_time)
            const aPlantista: AccionFila | null = tableroNuevo && puede("despacho", "ver")
              ? { texto: "Cargar viajes", href: `/plantista?dia=${format(llegada, "yyyy-MM-dd")}&planta=${encodeURIComponent(d.plant_id)}` } : null
            const reprogramar: AccionFila | null = ajustaPedido(d) ? { texto: "Reprogramar", onClick: () => openEditDispatch(d) } : null
            // Sin acceso a Plantista o con la pantalla de siempre (no abre en ese día), el botón a la vista es Reprogramar
            const principal = aPlantista || reprogramar
            const menu: AccionFila[] = [
              ...(reprogramar && reprogramar !== principal ? [reprogramar] : []),
              { texto: abierto ? "Menos información" : "Más información", onClick: () => setPendienteAbierto(abierto ? null : d.id) },
              ...(puede("programacion", "borrar") ? [{ texto: "Cancelar", destructivo: true, onClick: () => setCancelar(d) }] : []),
            ]
            return (
              <FilaSaldo
                key={d.id}
                estado={estado}
                tono={tono}
                linea={<>{format(llegada, "EEE dd/MM HH:mm", { locale: es })}{plantNameById[d.plant_id] ? <><br />{plantNameById[d.plant_id]}</> : null}</>}
                que={<>{d.clients?.name || "-"} · {d.construction_sites?.name || "-"}</>}
                detalle={
                  <>
                    {d.formulas?.code || "-"} · {rx || "R/X sin definir"}
                    {npsPed.length > 0 && <> · usa {npsPed.map((x) => x.numero ? numeroCortoNp(x.numero) : "NP sin generar").join(", ")}</>}
                    {d.suspendido_at && (
                      <span className="block text-slate-700 dark:text-slate-300" title="Suspendido desde Despacho diario">⏸ Suspendido · {textoMotivo(d.suspendido_motivo_tipo)}</span>
                    )}
                  </>
                }
                barra={{ pct: pedido > 0 ? (despachado / pedido) * 100 : 0, tono }}
                textoBarra={<><b className="text-foreground">{m3t(despachado)}</b> de {m3t(pedido)} m³ despachados</>}
                principal={principal}
                menu={menu}
                seleccionada={abierto}
                debajo={abierto ? (
                  <div className="mx-3 mb-2 space-y-0.5 rounded bg-muted/50 px-2 py-1 text-[11px] text-muted-foreground sm:ml-[134px]">
                    <div>Programó: <span className="text-foreground">{d.created_by || "-"}</span>{d.confirmado_at ? ` · confirmado por ${d.confirmado_por || "-"}` : " · sin confirmar"}</div>
                    <div>Despachado: <span className="text-foreground tabular-nums">{Number(d.dispatched_m3 || 0)} de {d.quantity_m3} m³</span> · Descarga: <span className="text-foreground">{d.metodo_descarga === "bomba" ? `con bomba${d.bomba_la_pone ? ` (la pone ${d.bomba_la_pone === "rebucret" ? "Rebucret" : "el cliente"})` : ""}` : d.metodo_descarga === "directo" ? "directo / canaleta" : "-"}</span></div>
                    {(np.porPedido[d.id]?.nps || []).length === 0 ? (
                      <div>NP: <span className="text-foreground">ninguna</span></div>
                    ) : (
                      (np.porPedido[d.id]?.nps || []).map((x) => (
                        <div key={x.id}>
                          NP: <span className="text-foreground">{x.numero || "sin generar"}</span>
                          {" · "}{textoEstadoNpPendiente(x)}{" · "}<span className="tabular-nums">{x.m3_uso || x.m3} m³</span>
                          {x.mensaje ? <span className="block pl-6 text-[10px]">{x.mensaje}</span> : null}
                        </div>
                      ))
                    )}
                    {d.observations && <div>Observaciones: <span className="text-foreground">{d.observations}</span></div>}
                  </div>
                ) : null}
              />
            )
          })}
        </SeccionSaldo>
      )}

      {/* Formulario del pedido: ventana grande y compacta (pedido de Bautista del 21/10), con las 7 mejoras de la spec 19.3 */}
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent
          className={cn(
            "w-[96vw] sm:max-w-[1080px] max-h-[94vh] gap-2 p-4 text-[13px]",
            "[&_[data-slot=input]]:h-8 [&_[data-slot=input]]:text-[13px] [&_[data-slot=input]]:px-2",
            "[&_[data-slot=select-trigger]]:!h-8 [&_[data-slot=select-trigger]]:text-[13px]",
            "[&_[role=combobox]]:h-8 [&_[role=combobox]]:text-[13px] [&_label]:text-[12px] [&_textarea]:text-[13px] [&_textarea]:min-h-[48px]",
          )}
        >
          <DialogHeader className="space-y-0">
            <DialogTitle className="text-base">{editingDispatch ? (soloLectura ? "Ver pedido" : "Editar pedido") : "Nuevo pedido"}</DialogTitle>
          </DialogHeader>
          {soloLectura && (
            <p className="text-xs rounded-md border bg-muted/50 px-3 py-1.5">
              Pedido cargado por {editingDispatch?.created_by || "otra persona"}: lo podés ver, pero no cambiar.
            </p>
          )}
          <fieldset disabled={soloLectura} className="space-y-3 max-h-[68vh] overflow-y-auto pr-1 min-w-0">
            {/* 1. Cliente y obra arriba: los tiempos del GPS, la llegada sugerida y la bomba dependen de la obra */}
            {/* Zomatik: en el alta, la primera pregunta es la de la NP (pedido de Bautista del 28/10). Llave apagada: no aparece */}
            {!editingDispatch && !soloLectura && np.plantas[form.plant_id]?.activo && (
              <SeccionPedido titulo="¿Qué NP?">
                <NpPregunta
                  valor={npEleccion}
                  nombrePlanta={(id) => (id && plantNameById[id]) || "-"}
                  onNueva={() => { setNpPreguntada(true); setNpEleccion(NP_NUEVA) }}
                  onProyecto={(p: ProyectoAlta) => {
                    setNpPreguntada(true)
                    // El pedido toma el R/X del proyecto (PRO → R, PRO2 → X): la NP sale con ese comprobante (03/12/2026)
                    if (p.remito) tocar("remito_tipo")
                    setForm({ ...form, client_id: p.client_id, construction_site_id: p.construction_site_id || "", ...(p.remito ? { remito_tipo: p.remito } : {}) })
                    setNpEleccion({ tipo: "proyecto", proyecto_codigo: p.codigo, tope_m3: null, np_id: null })
                  }}
                  onSaldo={(x: NpSaldo, remito?: "R" | "X", deBuscar?: boolean) => {
                    setNpPreguntada(true)
                    // NP traída: su R/X si el formulario no tiene o tiene el precargado que nadie tocó (sección 14)
                    const pisaRx = !!remito && (!form.remito_tipo || !tocados.current.remito_tipo)
                    if (pisaRx) tocar("remito_tipo")
                    // NP traída recién con «Buscar»: la fecha de entrega de la NP si no pasó (editable). Elegida de la
                    // lista de NP con saldo, o una del sistema, no cambia la fecha
                    const hoyAR = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" })
                    const entrega = fechaDelPedidoPorNp(x, !!deBuscar, hoyAR)
                    setForm((f) => ({
                      ...f, ...(x.plant_id ? { plant_id: x.plant_id } : {}), client_id: x.client_id || "", construction_site_id: x.construction_site_id || "",
                      formula_id: x.formula_id || "", quantity_m3: String(x.libre),
                      // Los m³ bombeados siguen a los del pedido si eran los mismos (spec 2026-12-02)
                      bomba_m3: f.bomba_tipo ? m3BombeadosAlCambiar(f.bomba_m3, f.quantity_m3, String(x.libre)) : f.bomba_m3,
                      // NP traída de Zomatik: si el formulario no tiene R/X, el de la NP (NP → R, NP2 → X)
                      ...(pisaRx && remito ? { remito_tipo: remito } : {}),
                      ...(entrega ? { arrival_date: entrega } : {}),
                    }))
                    setNpEleccion({ tipo: "saldo", proyecto_codigo: null, tope_m3: null, np_id: x.id })
                  }}
                />
                {/* Saldo del cliente (04/12): la alerta «Ojo: este cliente tiene saldo a favor en Zomatik» con el botón que
                    abre el panel del bloque de la NP (con «NP nueva» si hay NP pendientes; con «Traer NP de Zomatik», siempre) */}
                {(npEleccion.tipo === "saldo" || npEleccion.tipo === "nueva") && form.client_id && (
                  <div className="mt-1">
                    <NpAlertaSaldo clientId={form.client_id} siempre={npEleccion.tipo === "saldo"} onVer={() => setPedirVerSaldo((n) => n + 1)} />
                  </div>
                )}
              </SeccionPedido>
            )}

            <SeccionPedido titulo="Cliente y obra">
              <div className="grid gap-x-3 gap-y-2 md:grid-cols-2">
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label>Cliente *</Label>
                    {puede("clientes", "cargar") && !soloLectura && <AddClientDialog
                      plantId={form.plant_id || (selectedPlant === "all" ? newDispatchPlant : selectedPlant)}
                      trigger={
                        <Button type="button" variant="ghost" size="sm" className="h-5 px-1.5 text-[11px]">
                          <UserPlus className="h-3 w-3 mr-1" />
                          Agregar
                        </Button>
                      }
                      onClientAdded={(newClient) => {
                        // "Traer de Zomatik" puede devolver uno que ya estaba: no se repite en la lista
                        if (!clients.some((c) => c.id === newClient.id)) setClients([...clients, { ...newClient, construction_sites: [] }])
                        setForm({ ...form, client_id: newClient.id, construction_site_id: "" })
                      }}
                    />}
                  </div>
                  {/* Regla del 21/10/2026: busca en Rebucret y en Zomatik a la vez (nombre, CUIT, obra, teléfono, alias) */}
                  <BuscadorCliente
                    value={form.client_id}
                    etiqueta={clients.find((c) => c.id === form.client_id)?.name}
                    plantId={form.plant_id || (selectedPlant === "all" ? newDispatchPlant : selectedPlant)}
                    disabled={soloLectura}
                    onElegir={(c) => {
                      if (!clients.some((x) => x.id === c.id)) setClients([...clients, { ...c, construction_sites: [] } as any])
                      setForm({ ...form, client_id: c.id, construction_site_id: "" })
                    }}
                  />
                  {selectedClient && !selectedClient.cuit && (
                    <div className="flex items-center gap-2 rounded border border-amber-300 bg-amber-50 px-2 py-1 dark:bg-amber-950/20">
                      <span className="shrink-0 text-[11px] font-medium text-amber-800 dark:text-amber-200">Sin CUIT:</span>
                      <Input value={cuitPrompt} onChange={(e) => setCuitPrompt(e.target.value)} placeholder="CUIT del cliente (para no duplicarlo)" className="bg-background" />
                    </div>
                  )}
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <Label>Obra *</Label>
                    <div className="flex items-center gap-1">
                      {/* 3. Repetir el último pedido de esta obra */}
                      {form.construction_site_id && !soloLectura && (
                        <Button type="button" variant="ghost" size="sm" className="h-5 px-1.5 text-[11px] text-blue-700" disabled={repitiendo} onClick={repetirUltimoPedido}>
                          <RefreshCw className="h-3 w-3 mr-1" />
                          Repetir el último pedido de esta obra
                        </Button>
                      )}
                      {selectedClient && puede("clientes", "cargar") && !soloLectura && <AddConstructionSiteDialog
                        clientId={form.client_id}
                        trigger={
                          <Button type="button" variant="ghost" size="sm" className="h-5 px-1.5 text-[11px]">
                            <Plus className="h-3 w-3 mr-1" />
                            Agregar
                          </Button>
                        }
                        onSiteAdded={(newSite) => {
                          const updatedClients = clients.map(c => {
                            if (c.id === form.client_id) {
                              return {
                                ...c,
                                construction_sites: [...(c.construction_sites || []), newSite]
                              }
                            }
                            return c
                          })
                          setClients(updatedClients)
                          setForm({ ...form, construction_site_id: newSite.id })
                        }}
                      />}
                    </div>
                  </div>
                  <SearchableSelect
                    items={(selectedClient?.construction_sites || []).map((s) => ({ id: s.id, label: s.name, hint: `${s.travel_time_minutes} min` }))}
                    value={form.construction_site_id}
                    onChange={(v) => setForm({ ...form, construction_site_id: v })}
                    placeholder={selectedClient ? "Buscar obra..." : "Primero elegí el cliente"}
                    emptyText="No hay obras con ese nombre"
                    disabled={!selectedClient}
                  />
                  {avisoObra && (
                    <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-900">⚠ {avisoObra.texto}</p>
                  )}
                  {precargaTexto && precargaTexto.obraId === form.construction_site_id && !editingDispatch && (
                    <p className="text-[11px] text-muted-foreground">{precargaTexto.texto}</p>
                  )}
                  {selectedSite && (
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" />Viaje {selectedSite.travel_time_minutes} min · descarga {selectedSite.unload_time_minutes} min</span>
                      {selectedSite.requires_pump && <span className="inline-flex items-center gap-1 text-yellow-700"><AlertTriangle className="h-3 w-3" />Requiere bomba</span>}
                      {selectedSite.reception_hours_start && <span className="inline-flex items-center gap-1"><Calendar className="h-3 w-3" />Recibe {selectedSite.reception_hours_start?.slice(0, 5)}–{selectedSite.reception_hours_end?.slice(0, 5)}</span>}
                    </p>
                  )}
                </div>
              </div>

              {/* Fase 2b: obra en el mapa y viaje real desde la planta del pedido (solo con el interruptor) */}
              {ve && selectedSite && (
                <div className="rounded-md border border-violet-200 bg-violet-50/40 p-2 space-y-1.5">
                  {selectedSite.gps_lat == null && (
                    <>
                      <p className="text-xs font-medium text-amber-800 flex items-center gap-2 flex-wrap">
                        <MapPin className="h-3.5 w-3.5" />
                        {ubicObra.lat == null ? "Esta obra no está ubicada: buscala en el mapa" : "Obra ubicada: se guarda en la obra al guardar el pedido"}
                        <NuevoBadge />
                      </p>
                      <ObraUbicacion
                        direccion={selectedSite.address || ""}
                        localidad={selectedSite.localidad || ""}
                        plantaId={form.plant_id}
                        valor={ubicObra}
                        onChange={setUbicObra}
                      />
                    </>
                  )}
                  {obraLat != null && (
                    <p className="text-xs flex items-center gap-2 flex-wrap">
                      <MapPin className="h-3.5 w-3.5 text-violet-700" />
                      {ruta?.minutos != null
                        ? <>Viaje estimado desde {ruta.planta}: <strong>{ruta.km} km · {ruta.minutos} min</strong></>
                        : ruta === null && plantasGps[form.plant_id]?.lat == null ? "La planta no tiene ubicación cargada para calcular el viaje" : "Calculando el viaje..."}
                      {selectedSite.gps_lat != null && <NuevoBadge />}
                      {idaGps && <span className="text-[11px] text-violet-700">· real GPS: {idaGps.min} min ({textoViajesGps(idaGps)}), se usa ese</span>}
                    </p>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-0.5">
                      <Label className="text-muted-foreground">Minutos de viaje de este pedido</Label>
                      <Input type="number" min="1" className="bg-background" value={form.viaje_min} onChange={(e) => { setViajeTocado(true); setViajeOrigen("a_mano"); setForm({ ...form, viaje_min: e.target.value }) }}
                        readOnly={!corrigeTiempos} disabled={!corrigeTiempos}
                        placeholder={tiemposAuto ? `${tiemposAuto.viaje.min} (${textoFuente(tiemposAuto.viaje)})` : `${selectedSite.travel_time_minutes || 30} (el de la obra)`} />
                      {tiemposAuto && (
                        <p className="text-[11px] text-muted-foreground">
                          Se usa: {parseInt(form.viaje_min) > 0
                            ? `${parseInt(form.viaje_min)} min · ${textoFuente({ fuente: (viajeOrigen || "a_mano") as FuenteTiempo })}`
                            : `${tiemposAuto.viaje.min} min · ${textoFuente(tiemposAuto.viaje)}`}
                          {parseInt(form.viaje_min) > 0 && idaGps && parseInt(form.viaje_min) !== idaGps.min ? ` (real GPS: ${idaGps.min} min, ${textoViajesGps(idaGps)})` : ""}
                        </p>
                      )}
                    </div>
                    <div className="space-y-0.5">
                      <Label className="text-muted-foreground">Descarga por camión de 8 m³ (min)</Label>
                      <Input type="number" min="1" className="bg-background" value={form.descarga_min} onChange={(e) => setForm({ ...form, descarga_min: e.target.value })}
                        readOnly={!corrigeTiempos} disabled={!corrigeTiempos}
                        placeholder={tiemposAuto ? `${tiemposAuto.descarga.min} (${tiemposAuto.descarga.fuente === "planta" ? "la de la planta" : textoFuente(tiemposAuto.descarga)})`
                          : form.plant_id && paramsPorPlanta[form.plant_id] ? `${descarga8De({ id: "", plant_id: form.plant_id, quantity_m3: 0, scheduled_arrival_time: "", metodo_descarga: form.metodo_descarga || null }, paramsPorPlanta[form.plant_id])} (la de la planta)` : "La de la planta"} />
                      {tiemposAuto && (
                        <p className="text-[11px] text-muted-foreground">
                          Se usa: {parseInt(form.descarga_min) > 0 ? `${parseInt(form.descarga_min)} min · cargado a mano` : `${tiemposAuto.descarga.min} min · ${textoFuente(tiemposAuto.descarga)}`}
                          {!(parseInt(form.descarga_min) > 0) && tiemposAuto.descarga.porCamion.m3 !== 8 ? ` (≈ ${tiemposAuto.descarga.porCamion.min} min por camión de ${tiemposAuto.descarga.porCamion.m3.toLocaleString("es-AR")} m³)` : ""}
                        </p>
                      )}
                    </div>
                  </div>
                  {!corrigeTiempos && (
                    <p className="text-[11px] text-muted-foreground">Los minutos de viaje y de descarga los calcula el sistema con el GPS de los viajes anteriores. Si no te parecen bien, avisale a un gerencial.</p>
                  )}
                  {tiemposAuto && !(parseInt(form.descarga_min) > 0) && textoDescargaObra(tiemposAuto) && (
                    <p className="text-[11px] text-violet-800">{textoDescargaObra(tiemposAuto)}.</p>
                  )}
                  {tiemposAuto?.enPlanta.fuente === "gps_planta" && (
                    <p className="text-[11px] text-muted-foreground">
                      Tiempo en planta real ({textoFuente(tiemposAuto.enPlanta)}): {tiemposAuto.enPlanta.min} min = carga {tiemposAuto.enPlanta.carga} + espera {tiemposAuto.enPlanta.espera} antes de volver a cargar.
                    </p>
                  )}
                  <p className="text-[11px] text-muted-foreground">El viaje depende de la planta que despacha. La descarga es el dato que marca el ritmo de los camiones: corregila si la obra es más lenta o más rápida.</p>
                </div>
              )}
            </SeccionPedido>

            <SeccionPedido titulo="Cuándo">
              <div className="grid gap-x-3 gap-y-2 grid-cols-2 md:grid-cols-3">
                {/* Selector de planta: siempre visible para ver/elegir a qué planta pertenece el despacho */}
                <div className="space-y-1">
                  <Label>Planta *</Label>
                  <Select value={form.plant_id} onValueChange={(v) => setForm({ ...form, plant_id: v })}>
                    <SelectTrigger className="w-full"><SelectValue placeholder="Seleccionar planta" /></SelectTrigger>
                    <SelectContent>
                      {plants.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Fecha de llegada *</Label>
                  <Input type="date" value={form.arrival_date} onChange={(e) => setForm({ ...form, arrival_date: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label>Hora de llegada *</Label>
                  <Input type="time" value={form.arrival_time} onChange={(e) => setForm({ ...form, arrival_time: e.target.value, bomba_hora: form.bomba_hora === form.arrival_time ? e.target.value : form.bomba_hora })} />
                </div>
              </div>
              {/* Fase 2: cuándo empieza a cargar y si choca en la boca de carga (solo con el interruptor) */}
              {ve && sugerencia && (
                <div className={cn("rounded-md border px-2 py-1.5 text-xs space-y-1.5", sugerencia.choque ? "border-red-300 bg-red-50" : "bg-muted/40")}>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span>Empieza a cargar a las <strong>{format(parseISO(sugerencia.carga), "HH:mm")}</strong> · {sugerencia.viajes} {sugerencia.viajes === 1 ? "viaje" : "viajes"}</span>
                    <NuevoBadge />
                  </div>
                  {sugerencia.choque && (
                    <div className="space-y-1">
                      <p className="text-red-700 font-medium flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5" />Choca con {sugerencia.choque} en la boca de carga</p>
                      <div className="flex gap-2 flex-wrap">
                        {sugerencia.sug?.antes && <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-[11px] bg-background" onClick={() => usarLlegada(sugerencia.sug!.antes!)}>Llegada {format(sugerencia.sug.antes, "HH:mm")} (antes)</Button>}
                        {sugerencia.sug?.despues && <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-[11px] bg-background" onClick={() => usarLlegada(sugerencia.sug!.despues!)}>Llegada {format(sugerencia.sug.despues, "HH:mm")} (después)</Button>}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </SeccionPedido>

            <SeccionPedido titulo="Hormigón">
              <div className="grid gap-x-3 gap-y-2 md:grid-cols-3">
                <div className="space-y-1">
                  <Label>Fórmula *</Label>
                  <FormulaCombobox
                    formulas={formulas.filter((f) => !form.plant_id || f.plant_id === form.plant_id)}
                    value={form.formula_id}
                    onChange={(v) => setForm({ ...form, formula_id: v })}
                  />
                </div>
                <div className="space-y-1">
                  <Label>m³ del pedido *</Label>
                  <Input type="number" step="0.5" value={form.quantity_m3} onChange={(e) => setForm({ ...form, quantity_m3: e.target.value, bomba_m3: form.bomba_tipo ? m3BombeadosAlCambiar(form.bomba_m3, form.quantity_m3, e.target.value) : form.bomba_m3 })} placeholder="Ej: 40" />
                </div>
                {/* 7. Remito con factura (R) o sin factura (X), al lado de los m³. Por defecto, lo que diga la obra o el cliente */}
                <div className="space-y-1">
                  <Label>Remito *</Label>
                  <div className="grid grid-cols-2 gap-1">
                    {([
                      ["R", "R · con factura"],
                      ["X", "X · sin factura"],
                    ] as const).map(([k, l]) => (
                      <Button key={k} type="button" variant={(form.remito_tipo || selectedSite?.remito_tipo || selectedClient?.remito_tipo) === k ? "default" : "outline"} className="h-8 px-1 whitespace-normal text-[11px] leading-tight"
                        disabled={soloLectura} onClick={() => { tocar("remito_tipo"); setForm({ ...form, remito_tipo: k }) }}>
                        {l}
                      </Button>
                    ))}
                  </div>
                  {avisoRxCaja && (
                    <p className={cn("rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-900", avisoRxCaja.nivel === "frena" && "font-semibold")}>
                      ⚠ {avisoRxCaja.texto}{avisoRxCaja.nivel === "confirmar" ? " ¿Seguro?" : ""}
                    </p>
                  )}
                </div>
                <div className="space-y-1 md:col-span-2">
                  <Label>Descarga *</Label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {([["bomba", "Con bomba", "~15 min por camión"], ["directo", "Directo / canaleta", "~25 min por camión"]] as const).map(([v, l, d]) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => { tocar("metodo_descarga"); setForm({ ...form, metodo_descarga: v, bomba_hora: v === "bomba" && !form.bomba_hora ? form.arrival_time : form.bomba_hora }) }}
                        className={cn(
                          "h-8 rounded-md border-2 px-2 text-left transition-colors flex items-center gap-2",
                          form.metodo_descarga === v ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                        )}
                      >
                        <span className="text-[13px] font-medium">{l}</span>
                        <span className="text-[11px] text-muted-foreground">{d}</span>
                      </button>
                    ))}
                  </div>
                  {!form.metodo_descarga && selectedSite?.requires_pump && (
                    <p className="text-[11px] text-muted-foreground">Esta obra suele trabajar con bomba.</p>
                  )}
                  {avisoHabDe("descarga") && (
                    <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-900">⚠ {avisoHabDe("descarga")!.texto} ¿Seguro?</p>
                  )}
                </div>
                {/* Finalidad (fase 1), opcional, junto a la fórmula */}
                <div className="space-y-1">
                  <Label>Finalidad</Label>
                  <Select value={form.finalidad || "none"} onValueChange={(v) => setForm({ ...form, finalidad: v === "none" ? "" : v })}>
                    <SelectTrigger className="w-full"><SelectValue placeholder="Sin especificar" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Sin especificar</SelectItem>
                      {FINALIDADES.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}
                      {form.finalidad && !(FINALIDADES as readonly string[]).includes(form.finalidad) && <SelectItem value={form.finalidad}>{form.finalidad}</SelectItem>}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Bomba de terceros (fase 1): solo cuando el pedido va con bomba */}
              {form.metodo_descarga === "bomba" && (
                <div className="rounded-md border border-sky-200 bg-sky-50/50 p-2">
                  <div className="grid gap-x-3 gap-y-2 md:grid-cols-3">
                    <div className="space-y-1">
                      <Label>¿Quién pone la bomba?</Label>
                      <div className="grid grid-cols-2 gap-1">
                        {([["rebucret", "Rebucret la contrata"], ["cliente", "La trae el cliente"]] as const).map(([v, l]) => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => { tocar("bomba_la_pone"); setForm({ ...form, bomba_la_pone: v, bomba_empresa_id: v === "cliente" ? "" : form.bomba_empresa_id }) }}
                            className={cn(
                              "h-8 rounded-md border-2 px-1.5 text-left text-[12px] font-medium leading-tight transition-colors bg-background",
                              form.bomba_la_pone === v ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                            )}
                          >
                            {l}
                          </button>
                        ))}
                      </div>
                      {avisoHabDe("bomba") && (
                        <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-900">⚠ {avisoHabDe("bomba")!.texto} ¿Seguro?</p>
                      )}
                    </div>
                    {form.bomba_la_pone === "rebucret" && (
                      <div className="space-y-1">
                        <Label>Empresa de bomba</Label>
                        <Select value={form.bomba_empresa_id || "none"} onValueChange={(v) => setForm({ ...form, bomba_empresa_id: v === "none" ? "" : v })}>
                          <SelectTrigger className="w-full bg-background"><SelectValue placeholder="A confirmar" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">A confirmar</SelectItem>
                            {empresasBombeo
                              .filter((e) => e.activo || e.id === form.bomba_empresa_id)
                              .map((e) => <SelectItem key={e.id} value={e.id}>{e.nombre}{!e.activo ? " (de baja)" : ""}</SelectItem>)}
                          </SelectContent>
                        </Select>
                        {empresasBombeo.filter((e) => e.activo).length === 0 && (
                          <p className="text-[11px] text-muted-foreground">Cargá las empresas en Camiones › Bombas.</p>
                        )}
                      </div>
                    )}
                    <div className="space-y-1">
                      <Label>Hora de la bomba en obra</Label>
                      <Input type="time" className="bg-background" value={form.bomba_hora || form.arrival_time} onChange={(e) => setForm({ ...form, bomba_hora: e.target.value })} />
                    </div>
                  </div>
                  {/* Bombeo en la NP (spec 2026-12-02): tipo, bombas a cobrar y m³ bombeados, solo con "Rebucret la contrata" */}
                  {form.bomba_la_pone === "rebucret" && hayColumnasBombeo && (() => {
                    const m3Ped = parseFloat(form.quantity_m3) || 0
                    const errU = form.bomba_tipo ? errorBombaUnidades(form.bomba_unidades) : null
                    // Un pedido viejo con más m³ bombeados que los del pedido no frena: al guardar quedan todos (con aviso)
                    const revM = form.bomba_tipo ? revisarBombaM3(form.bomba_m3, m3Ped, editingDispatch?.bomba_m3 ?? null) : null
                    const errM = revM && "error" in revM ? revM.error : null
                    const b = bombeoDelPedido({ metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_tipo: form.bomba_tipo || null, bomba_unidades: numeroBomba(form.bomba_unidades), bomba_m3: numeroBomba(form.bomba_m3), quantity_m3: m3Ped })
                    const llaveBombeo = !!np.plantas[form.plant_id]?.bombeo
                    // Con pluma y sin el artículo de la pluma (sin la migración): la pluma todavía no va a la NP
                    const plumaNoVa = form.bomba_tipo === "pluma" && !np.plantas[form.plant_id]?.bombeo_pluma
                    // Con una NP que ya existe (con saldo o sin programar), el bombeo no se le agrega: solo lo que va a la
                    // NP adicional (si el pedido es más grande que lo libre). Sin saber lo libre, nada
                    const sp = npSaldoElegida?.sin_programar
                    const bSp = sp ? bombeoDelPedido({ ...sp, quantity_m3: sp.m3 }) : null
                    const bVa = npEleccion.tipo !== "saldo" ? b
                      : npSaldoElegida && npSaldoElegida.id === npEleccion.np_id ? bombeoAdicional({ pedido: b, m3Pedido: m3Ped, libre: npSaldoElegida.libre, deLaNp: bSp }) : null
                    return (
                      <div className="mt-2 space-y-1 border-t border-sky-200 pt-2">
                        <div className="grid gap-x-3 gap-y-2 md:grid-cols-3">
                          <div className="space-y-1">
                            <Label>Tipo de bomba *</Label>
                            <div className="grid grid-cols-2 gap-1">
                              {([["arrastre", "De arrastre"], ["pluma", "Pluma"]] as const).map(([v, l]) => (
                                <button
                                  key={v}
                                  type="button"
                                  disabled={soloLectura}
                                  onClick={() => setForm({
                                    ...form,
                                    bomba_tipo: v,
                                    // Las bombas, con los dos tipos (spec 2026-12-09, 6.5): vacío → 1; al cambiar de tipo se conservan
                                    bomba_unidades: !form.bomba_unidades.trim() ? "1" : form.bomba_unidades,
                                    bomba_m3: form.bomba_m3.trim() ? form.bomba_m3 : form.quantity_m3,
                                  })}
                                  className={cn(
                                    "h-8 rounded-md border-2 px-1.5 text-left text-[12px] font-medium leading-tight transition-colors bg-background",
                                    form.bomba_tipo === v ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                                  )}
                                >
                                  {l}
                                </button>
                              ))}
                            </div>
                          </div>
                          {form.bomba_tipo && (
                            <div className="space-y-1">
                              <Label className="flex items-center gap-1">
                                Bombas a cobrar
                                <span className="cursor-help rounded-full border px-1.5 text-[11px] font-normal text-muted-foreground" title={AYUDA_BOMBA_UNIDADES}>?</span>
                              </Label>
                              <Input type="number" step="0.5" min="0" max="3" className="w-24 bg-background" value={form.bomba_unidades} disabled={soloLectura} onChange={(e) => setForm({ ...form, bomba_unidades: e.target.value })} />
                            </div>
                          )}
                          {form.bomba_tipo && (
                            <div className="space-y-1">
                              <Label>m³ bombeados</Label>
                              <Input type="number" step="0.5" min="0" className="w-24 bg-background" value={form.bomba_m3} disabled={soloLectura} onChange={(e) => setForm({ ...form, bomba_m3: e.target.value })} />
                              <p className="text-[11px] text-muted-foreground">Si una parte va por canaleta, poné solo lo bombeado.</p>
                            </div>
                          )}
                        </div>
                        {(errU || errM) && <p className="text-[12px] font-medium text-destructive">{errU || errM}</p>}
                        {llaveBombeo && plumaNoVa && <p className="text-[11px] text-muted-foreground">La bomba pluma todavía no va a la NP.</p>}
                        {llaveBombeo && !plumaNoVa && !errU && !errM && bVa && (bVa.m3 > 0 || bVa.unidades > 0 || bVa.pluma > 0) && (
                          <p className="text-[11px] text-muted-foreground">{npEleccion.tipo === "saldo" ? "Va a la NP adicional" : "Va a la NP"}: {textoBombeoNp(bVa)}.</p>
                        )}
                      </div>
                    )
                  })()}
                  <p className="mt-1 text-[11px] text-muted-foreground">La empresa se puede confirmar el día anterior: la vista Día avisa si falta.</p>
                </div>
              )}

              {/* Capacidad por camión: visible (Bautista, 28/10). Opcional, arranca en 8 */}
              {ve && (
                <div className="grid gap-x-3 gap-y-1 md:grid-cols-3">
                  <div className="space-y-0.5">
                    <Label className="flex items-center gap-1">
                      Capacidad por camión (m³)
                      <span className="cursor-help rounded-full border px-1.5 text-[11px] font-normal text-muted-foreground" title="Cambialo si la obra pide menos por camión (por ejemplo, cordones: 3 m³, o barrios con límite de peso como Santa Clara).">?</span>
                    </Label>
                    <Input type="number" step="0.5" min="0.5" value={form.m3_por_viaje} onChange={(e) => setForm({ ...form, m3_por_viaje: e.target.value })} placeholder="8" />
                  </div>
                  {(() => {
                    // Tiempos reales: m³ por camión habituales de la obra (si tiene un patrón claro y es distinto)
                    const sug = tiemposAuto ? m3ParaSugerir(tiemposAuto, parseFloat(form.m3_por_viaje)) : null
                    return sug ? (
                      <div className="flex items-end gap-2 flex-wrap pb-1 text-[11px] text-violet-800 md:col-span-2">
                        <span>Esta obra suele llevar <strong>{sug.m3.toLocaleString("es-AR")} m³ por camión</strong> ({sug.viajes} viajes, de {sug.desde.toLocaleString("es-AR")} a {sug.hasta.toLocaleString("es-AR")}).</span>
                        <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-[11px] bg-background" disabled={soloLectura} onClick={() => setForm({ ...form, m3_por_viaje: String(sug.m3) })}>Usar {sug.m3.toLocaleString("es-AR")} m³</Button>
                      </div>
                    ) : null
                  })()}
                </div>
              )}
              {/* Fibra (25/11): siempre a la vista (antes estaba plegada en "Más datos"). En kg por m³; al lado, el total del
                  pedido en kg y en bolsitas. Con la llave de la fibra, va a la NP de Zomatik (spec 2026-11-25) */}
              {(() => {
                const kgM3 = fibraKgM3(form.fiber_kg_per_m3)
                const m3 = parseFloat(form.quantity_m3) || 0
                const err = errorFibraKgM3(form.fiber_kg_per_m3)
                const kg = kgDeFibra(kgM3, m3)
                return (
                  <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
                    <div className="space-y-0.5">
                      <Label className="flex items-center gap-1">
                        Fibra (kg por m³)
                        <span className="cursor-help rounded-full border px-1.5 text-[11px] font-normal text-muted-foreground" title={`Kilos de macro fibra por cada m³ (por ejemplo 0,8). Vacío si no lleva. Una bolsita = ${textoKg(BOLSITA_FIBRA_KG)} kg.`}>?</span>
                      </Label>
                      <Input type="number" step="0.1" min="0" className="w-28" value={form.fiber_kg_per_m3} onChange={(e) => setForm({ ...form, fiber_kg_per_m3: e.target.value })} placeholder="No lleva" />
                    </div>
                    {err ? (
                      <p className="pb-1 text-[12px] font-medium text-destructive">{err}</p>
                    ) : kgM3 > 0 ? (
                      <p className="pb-1 text-[12px] text-muted-foreground">
                        {textoBolsitas(kgM3)} por m³{m3 > 0 && <> · pedido: <span className="font-semibold text-foreground">{textoKg(kg)} kg = {textoBolsitas(kg)}</span> ({textoKg(kgM3)} kg/m³ × {m3.toLocaleString("es-AR")} m³)</>}
                      </p>
                    ) : null}
                  </div>
                )
              })()}
              {/* Super (spec 2026-12-28-super-programacion 2.2): va con super y lo sugerido por la fórmula (solo informativo:
                  no se descuenta; lo agregado de verdad se carga en el Historial). Sin la columna en la base, no aparece */}
              {columnaSuper !== false && (!editingDispatch || "con_super" in editingDispatch) && (() => {
                const dosis = form.formula_id ? dosisSuper[form.formula_id] ?? null : null
                const sug = textoSugeridoPedido(dosis, parseFloat(form.quantity_m3) || 0, parseFloat(form.m3_por_viaje) || 8)
                return (
                  <div className="space-y-0.5">
                    <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
                      <Checkbox checked={form.con_super} disabled={soloLectura} onCheckedChange={(v) => setForm({ ...form, con_super: v === true })} />
                      {MSJ_SUPER.casilla}
                      <span className="cursor-help rounded-full border px-1.5 text-[11px] font-normal text-muted-foreground" title={MSJ_SUPER.ayudaCasilla}>?</span>
                    </label>
                    {form.con_super && form.formula_id && (
                      <p className="pl-6 text-[12px] text-muted-foreground">{sug || MSJ_SUPER.sinDosis(selectedFormula?.code)}</p>
                    )}
                  </div>
                )
              })()}
            </SeccionPedido>

            <SeccionPedido titulo="Nota de pedido (Zomatik)">
              <NpBloque
                pedirVerSaldo={pedirVerSaldo}
                planta={np.plantas[form.plant_id]}
                clientId={form.client_id}
                clienteNombre={selectedClient?.name || null}
                siteId={form.construction_site_id}
                formulaId={form.formula_id}
                lista={npEleccionLista}
                fechaCambiada={npFechaCambiada}
                moverFecha={npMoverFecha}
                onMoverFecha={setNpMoverFecha}
                m3={parseFloat(form.quantity_m3) || 0}
                valor={npEleccion}
                onCambio={(v, auto) => {
                  setNpEleccion(v)
                  // Alta: lo que elige la persona en el bloque cuenta como contestado (ya no se propone solo el proyecto de la obra)
                  if (!auto && !editingDispatch) setNpPreguntada(true)
                }}
                onM3={(v) => setForm({ ...form, quantity_m3: String(v), bomba_m3: form.bomba_tipo ? m3BombeadosAlCambiar(form.bomba_m3, form.quantity_m3, String(v)) : form.bomba_m3 })}
                soloLectura={soloLectura}
                estado={editingDispatch ? npDialogo : null}
                fallo={npLectura === "fallo"}
                proponer={!editingDispatch ? !npPreguntada : npEleccionLista && npLectura === "ok" && !npDialogo?.eleccion}
                alta={!editingDispatch}
                faltan={npFaltan}
                onVincular={puedeVincular ? () => setVincular({ modo: "form" }) : undefined}
                precio={npPrecio}
                onPrecio={setNpPrecio}
                preciosItems={npPreciosItems}
                onPreciosItems={setNpPreciosItems}
                formulaNombre={selectedFormula?.code || null}
                // El R/X precargado que nadie tocó no traba la NP: el bloque lo ve vacío y la NP pone el suyo (sección 14)
                remito={rxPrecargadoSinTocar ? null : form.remito_tipo || selectedSite?.remito_tipo || selectedClient?.remito_tipo || null}
                onRemito={(r) => { tocar("remito_tipo"); setForm((f) => ({ ...f, remito_tipo: r })) }}
                onFormula={(id) => setForm((f) => (f.formula_id ? f : { ...f, formula_id: id }))}
                // Solo en el alta: la NP traída sin fórmula pone la planta y la fórmula (no toca cliente, m³ ni fecha). Si
                // mientras buscaba ya eligieron fórmula, no pisa nada (con el estado de ese momento)
                onTraida={editingDispatch ? undefined : (x, r) => setForm((f) => completarConNpTraida(f, x, r))}
                nombrePlanta={(id) => (id && plantNameById[id]) || "-"}
                // «La NP no tiene … ¿Programás alguno de estos?»: el botón cambia la fórmula (alta y edición), como a mano
                onCambiarFormula={(id) => setForm((f) => ({ ...f, formula_id: id }))}
                onBloqueoSaldo={(b, descarte) => setNpBloqueo({ b, descarte })}
                pedidoId={editingDispatch?.id || null}
                plantId={form.plant_id}
                despachado={editingDispatch?.dispatched_m3 ?? null}
                fibraKgM3={fibraKgM3(form.fiber_kg_per_m3)}
                onPrecargaNp={editingDispatch ? undefined : precargarDeNp}
                bombeo={{ metodo_descarga: form.metodo_descarga, bomba_la_pone: form.bomba_la_pone, bomba_tipo: form.bomba_tipo || null, bomba_unidades: numeroBomba(form.bomba_unidades), bomba_m3: numeroBomba(form.bomba_m3), quantity_m3: parseFloat(form.quantity_m3) || 0 }}
              />
              {precargaNpTexto && !editingDispatch && <p className="text-[11px] text-muted-foreground">{precargaNpTexto}</p>}
            </SeccionPedido>

            {/* Lo menos usado, plegado */}
            <div className="space-y-1.5">
              <button type="button" onClick={() => setMasDatos(!masDatos)} className="flex w-full items-center gap-1 border-b pb-0.5 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground hover:text-foreground">
                {masDatos ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                Más datos
                <span className="font-normal normal-case tracking-normal">
                  {[form.mixer_id && `camión ${mixers.find((m) => m.id === form.mixer_id)?.license_plate || ""}`, form.observations.trim() && "con observaciones"].filter(Boolean).join(" · ") || (ve ? "(camión, observaciones, viajes)" : "(camión, observaciones)")}
                </span>
              </button>
              {masDatos && (
                <div className="grid gap-x-3 gap-y-2 md:grid-cols-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <Label>Camión (opcional)</Label>
                      {puede("flota", "cargar") && !soloLectura && <AddMixerDialog
                        plantId={form.plant_id || (selectedPlant === "all" ? newDispatchPlant : selectedPlant)}
                        trigger={
                          <Button type="button" variant="ghost" size="sm" className="h-5 px-1.5 text-[11px]">
                            <TruckIcon className="h-3 w-3 mr-1" />
                            Agregar
                          </Button>
                        }
                        onMixerAdded={(newMixer) => {
                          setMixers([...mixers, { ...newMixer, capacity_m3: 8, status: "available" }])
                          setForm({ ...form, mixer_id: newMixer.id })
                        }}
                      />}
                    </div>
                    <Select value={form.mixer_id || "none"} onValueChange={(v) => setForm({ ...form, mixer_id: v === "none" ? "" : v })}>
                      <SelectTrigger className="w-full"><SelectValue placeholder="Asignar después" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Sin asignar</SelectItem>
                        {/* Todos los activos: el pedido puede ser para otro día, así que uno que ahora está en ruta también sirve */}
                        {mixers.map((m) => (
                          <SelectItem key={m.id} value={m.id}>{m.license_plate} ({m.capacity_m3}m3){m.status === "in_transit" ? " (en ruta)" : m.status !== "available" ? " (no disponible)" : ""}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label>Observaciones</Label>
                    <Textarea value={form.observations} onChange={(e) => setForm({ ...form, observations: e.target.value })} rows={2} />
                  </div>
                  {/* Fase 2: cómo se parte en viajes (solo con el interruptor). Movido a "Más datos" el 28/10: no se entendía */}
                  {ve && (
                    <div className="rounded-md border border-violet-200 bg-violet-50/40 p-2 space-y-1.5 md:col-span-3">
                      <div className="grid gap-x-3 gap-y-2 grid-cols-2 md:grid-cols-3">
                        <div className="space-y-0.5">
                          <Label className="text-muted-foreground">Cada cuántos minutos sale un camión</Label>
                          <Input type="number" min="1" className="bg-background" value={form.espaciado_min} onChange={(e) => setForm({ ...form, espaciado_min: e.target.value })} placeholder="Vacío: lo que tarda en descargar" />
                        </div>
                        <div className="flex items-end gap-2 pb-1">
                          <span className="cursor-help rounded-full border px-1.5 text-[11px] text-muted-foreground" title="Sirve para armar los viajes del pedido. Si no sabés, dejalo como está.">?</span>
                          <NuevoBadge />
                        </div>
                      </div>
                      <p className="text-[11px] text-muted-foreground">Sirve para armar los viajes del pedido. Si no sabés, dejalo como está.</p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Fase 0c-1: el pedido lo carga la persona en sesión (sin selector) */}
            <p className="text-[11px] text-muted-foreground">
              Programado por: <span className="font-medium text-foreground">{editingDispatch ? editingDispatch.created_by || "-" : currentUserName()}</span>
            </p>
          </fieldset>

          {editingDispatch && !soloLectura && <CampoMotivo value={motivo} onChange={setMotivo} ejemplo="Ej: el cliente cambió la hora" />}

          {/* 4. Resumen fijo al pie */}
          <div className="rounded-md bg-muted px-2.5 py-1.5 text-[12px]">
            {resumenPedido || <span className="text-muted-foreground">El resumen del pedido aparece acá a medida que se completa.</span>}
          </div>
          <DialogFooter className="gap-2 sm:items-center">
            {/* 5. Decir qué falta */}
            {!soloLectura && faltaPedido.length > 0 && <span className="mr-auto text-[12px] font-medium text-amber-700">Falta: {faltaPedido.join(", ")}</span>}
            {editingDispatch && !["cancelled", "completed"].includes(editingDispatch.status) && puede("programacion", "borrar") && (
              <Button variant="destructive" size="sm" onClick={() => { setCancelar(editingDispatch); setIsDialogOpen(false) }}>
                Cancelar pedido
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setIsDialogOpen(false)}>Cerrar</Button>
            {!soloLectura && (
              <Button size="sm" onClick={() => handleSave()} disabled={saving || !form.plant_id || !form.client_id || !form.construction_site_id || !form.formula_id || !form.metodo_descarga || (!!editingDispatch && !motivoValido(motivo)) || (npFechaCambiada && npMoverFecha === null)}>
                {saving ? "Guardando..." : editingDispatch ? "Guardar" : np.plantas[form.plant_id]?.activo ? "Programar y generar NP" : "Programar"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pedido sin fibra en una obra que viene llevando (26/11/2026): "Agregar fibra" la carga y NO guarda */}
      <Dialog open={!!avisoFibra} onOpenChange={(v) => !v && setAvisoFibra(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              Pedido sin fibra
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm">{avisoFibra?.texto}</p>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                sinFibraConfirmada.current = claveAvisoFibra()
                setAvisoFibra(null)
                handleSave()
              }}
            >
              Sí, va sin fibra
            </Button>
            <Button
              size="sm"
              onClick={() => {
                if (avisoFibra) setForm((f) => ({ ...f, fiber_kg_per_m3: String(avisoFibra.kgM3) }))
                setAvisoFibra(null)
                toast({ title: "Fibra cargada", description: "Revisá el pedido y tocá Guardar." })
              }}
            >
              {avisoFibra?.botonAgregar}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Remito R/X distinto de lo habitual (03/12/2026): "Cambiar a …" lo corrige y NO guarda; con la NP de otro
          comprobante no deja seguir; si no, "Guardar con …" pide el motivo (queda en Actividad) */}
      <Dialog open={!!avisoRemito} onOpenChange={(v) => !v && setAvisoRemito(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              {avisoRemito?.titulo}
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm">{avisoRemito?.texto}</p>
          {avisoRemito?.nivel === "confirmar" && (
            <>
              <p className="text-sm text-muted-foreground">Si está bien, escribí por qué. Queda en Actividad.</p>
              <CampoMotivo id="motivo-remito" value={motivoRemito} onChange={setMotivoRemito} ejemplo="Ej: el cliente pidió esta entrega sin factura" />
            </>
          )}
          <DialogFooter className="gap-2">
            {avisoRemito?.nivel === "confirmar" ? (
              <Button
                variant="outline"
                size="sm"
                disabled={!motivoValido(motivoRemito)}
                onClick={() => {
                  if (!avisoRemito) return
                  remitoConfirmado.current = avisoRemito.clave
                  remitoAceptado.current = { corto: avisoRemito.corto, motivo: motivoRemito.trim() }
                  setAvisoRemito(null)
                  handleSave()
                }}
              >
                Guardar con {avisoRemito.elegido}
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setAvisoRemito(null)}>
                Volver
              </Button>
            )}
            <Button
              size="sm"
              onClick={() => {
                if (!avisoRemito) return
                const t = avisoRemito.sugerido
                tocar("remito_tipo")
                setForm((f) => ({ ...f, remito_tipo: t }))
                setAvisoRemito(null)
                toast({ title: `Remito cambiado a ${t}.`, description: "Revisá y tocá Guardar." })
              }}
            >
              Cambiar a {avisoRemito?.sugerido}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pedido distinto de lo habitual (sección 14): "Cambiar a lo habitual" lo corrige y NO guarda; "Guardar así" pide
          el motivo (queda en Actividad) */}
      <Dialog open={!!avisoHabitualDlg} onOpenChange={(v) => !v && setAvisoHabitualDlg(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              Pedido distinto de lo habitual
            </DialogTitle>
          </DialogHeader>
          {avisoHabitualDlg?.avisos.map((a) => <p key={a.dato} className="text-sm">{a.texto}</p>)}
          <p className="text-sm text-muted-foreground">Si está bien, escribí por qué. Queda en Actividad.</p>
          <CampoMotivo id="motivo-habitual" value={motivoHabitual} onChange={setMotivoHabitual} ejemplo="Ej: esta vez el cliente trae su bomba" />
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={!motivoValido(motivoHabitual)}
              onClick={() => {
                if (!avisoHabitualDlg) return
                habitualConfirmado.current = avisoHabitualDlg.clave
                habitualAceptado.current = { avisos: avisoHabitualDlg.avisos, motivo: motivoHabitual.trim() }
                setAvisoHabitualDlg(null)
                handleSave()
              }}
            >
              Guardar así
            </Button>
            <Button
              size="sm"
              onClick={() => {
                if (!avisoHabitualDlg) return
                const descarga = avisoHabitualDlg.avisos.find((a) => a.dato === "descarga")?.sugerido as "bomba" | "directo" | undefined
                const bomba = avisoHabitualDlg.avisos.find((a) => a.dato === "bomba")?.sugerido as "rebucret" | "cliente" | undefined
                if (descarga) tocar("metodo_descarga")
                if (bomba) tocar("bomba_la_pone")
                setForm((f) => ({
                  ...f,
                  ...(descarga ? { metodo_descarga: descarga, bomba_hora: descarga === "bomba" && !f.bomba_hora ? f.arrival_time : f.bomba_hora } : {}),
                  ...(bomba ? { bomba_la_pone: bomba, bomba_empresa_id: bomba === "cliente" ? "" : f.bomba_empresa_id } : {}),
                }))
                setAvisoHabitualDlg(null)
                toast({ title: "Cambiado a lo habitual.", description: "Revisá y tocá Guardar." })
              }}
            >
              Cambiar a lo habitual
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Zomatik (04/11): "Falta vincular con Zomatik", desde el formulario (antes de grabar) o desde el menú ⋯ */}
      {vincular?.modo === "form" && (
        <VincularCartel
          open
          clientId={form.client_id || null}
          formulaId={form.formula_id || null}
          plantId={form.plant_id || null}
          // El pedido guardado, solo si el formulario sigue con su cliente y su fórmula (si no, "pedido nuevo")
          pedidoId={editingDispatch && editingDispatch.client_id === form.client_id && editingDispatch.formula_id === form.formula_id ? editingDispatch.id : null}
          alTerminar="nada"
          conVinculos={vincular.conVinculos !== false}
          obraSinLocalidad={obraSinLocalidad}
          guardarLocalidad={guardarLocalidadObra}
          puedeOtraPlanta={puedeOtraPlanta}
          onVinculado={(tipo, codigo, _nombre, hecho) => alVincular(tipo, codigo, hecho)}
          onUsarCliente={(c) => {
            if (!clients.some((x) => x.id === c.id)) setClients((cs) => [...cs, { id: c.id, name: c.name, zomatik_codigo: c.zomatik_codigo, construction_sites: [] }])
            const obraDelCliente = !!selectedSite && selectedSite.client_id === c.id
            setForm({ ...form, client_id: c.id, construction_site_id: obraDelCliente ? form.construction_site_id : "" })
            if (!obraDelCliente) {
              setVincular(null)
              toast({ title: `Cliente: ${c.name}`, description: "La obra era de otro cliente: elegila de nuevo." })
            }
          }}
          onGuardar={() => {
            setVincular(null)
            handleSave()
          }}
          onGuardarSinVincular={() => {
            setVincular(null)
            setNpSinVincular(true)
            handleSave({ sinVincular: true })
          }}
          onCerrar={() => setVincular(null)}
        />
      )}
      {vincular?.modo === "menu" && (
        <VincularCartel
          open
          clientId={vincular.pedido.client_id}
          formulaId={vincular.pedido.formula_id}
          plantId={vincular.pedido.plant_id}
          pedidoId={vincular.pedido.id}
          alTerminar="generar"
          puedeOtraPlanta={puedeOtraPlanta}
          onVinculado={(tipo, codigo) => alVincular(tipo, codigo, false)} // fuera del formulario: no hay diálogo que reintentar
          onCerrar={() => {
            setVincular(null)
            np.recargar()
          }}
        />
      )}

      {/* Zomatik Z2b: NP con saldo (pedidos cancelados o con sobrante): quedan pendientes hasta Reprogramar o Devolver */}
      <NpSaldos
        visible={hayNpActiva} puedeCargar={puedeCrear} plantId={selectedPlant} onReprogramar={reprogramarNp} recargarCon={npSaldosVersion}
        sinProgramar={npSinProg} onProgramar={reprogramarNp} onCambioSinProgramar={() => setNpSaldosVersion((v) => v + 1)} onResumen={setResumenNp}
      />
      {/* NP sin programar (08/12/2026): generar la NP antes del pedido */}
      {puedeSinProg && (
        <NpSinProgramarDialogo
          open={dlgSinProg}
          onCerrar={() => setDlgSinProg(false)}
          plantas={plantasConNp}
          plantaInicial={selectedPlant === "all" ? undefined : selectedPlant}
          clients={clients}
          formulas={formulas}
          empresas={empresasBombeo}
          bombeo={npSinProgBombeo}
          preciosItems={npSinProgPrecios}
          Buscable={SearchableSelect}
          onClienteNuevo={(c) => { if (!clients.some((x) => x.id === c.id)) setClients((cs) => [...cs, { ...c, construction_sites: [] }]) }}
          onVinculado={(tipo, id, codigo) => {
            if (tipo === "cliente") setClients((cs) => cs.map((c) => (c.id === id ? { ...c, zomatik_codigo: codigo } : c)))
            else setFormulas((fs) => fs.map((f) => (f.id === id ? { ...f, zomatik_articulo_codigo: codigo, zomatik_vinculo: f.zomatik_vinculo && f.zomatik_vinculo !== "sin_par" ? f.zomatik_vinculo : "manual" } : f)))
          }}
          onListo={() => {
            setDlgSinProg(false)
            toast({ title: MSJ_SIN_PROGRAMAR.listo })
            setNpSaldosVersion((v) => v + 1)
          }}
        />
      )}

      {/* Fase 2: gerenciador de viajes */}
      <GerenciadorViajes pedido={gerenciar} open={!!gerenciar} onOpenChange={(v) => !v && setGerenciar(null)} onGuardado={() => loadData()} onEditarPedido={gerenciar ? () => openEditDispatch(gerenciar as unknown as ScheduledDispatch) : undefined} />

      {/* Eliminar y cancelar: con motivo (fase 0c-1) */}
      <ConfirmarConMotivo
        open={!!deleteDispatch}
        onOpenChange={(open) => !open && setDeleteDispatch(null)}
        titulo="Eliminar Despacho Programado"
        descripcion={
          deleteDispatch && (
            <div>
              <span>Esta acción no se puede deshacer. Queda una copia en Actividad y se avisa por mail.</span>
              <div className="mt-2 p-2 bg-muted rounded text-sm">
                <div><strong>Cliente:</strong> {deleteDispatch.clients?.name}</div>
                <div><strong>Obra:</strong> {deleteDispatch.construction_sites?.name}</div>
                <div><strong>Cantidad:</strong> {deleteDispatch.quantity_m3}m3</div>
                <div><strong>Fecha:</strong> {format(parseISO(deleteDispatch.scheduled_arrival_time), "dd/MM/yyyy HH:mm")}</div>
              </div>
            </div>
          )
        }
        textoBoton="Eliminar"
        onConfirmar={handleDelete}
      />
      <ConfirmarConMotivo
        open={!!dejarNp}
        onOpenChange={(open) => !open && setDejarNp(null)}
        titulo="Dejar la NP como está"
        descripcion={dejarNp && `¿Dejás la NP en ${String(dejarNp.edicion.m3_np ?? dejarNp.np.m3).replace(".", ",")} m³? Si el pedido necesita más, va una NP adicional.`}
        textoBoton="Dejar como está"
        destructivo={false}
        ejemplo="Ej: la revisé en Zomatik y está bien"
        onConfirmar={async (m) => {
          if (dejarNp) {
            const r = await resolverEdicionNp(dejarNp.pedido.id, dejarNp.edicion.id, "dejar", m)
            toast({ title: r.ok ? "La NP queda como está" : "No se pudo", description: r.texto, variant: r.ok ? undefined : "destructive" })
            np.recargarEn()
          }
          setDejarNp(null)
        }}
      />
      <ConfirmarConMotivo
        open={!!cancelar}
        onOpenChange={(open) => !open && setCancelar(null)}
        titulo="Cancelar pedido"
        descripcion={cancelar && `${cancelar.clients?.name || ""} · ${cancelar.construction_sites?.name || ""} · ${cancelar.quantity_m3} m³. El pedido no se borra: queda cancelado.`}
        textoBoton="Cancelar pedido"
        ejemplo="Ej: se suspende por lluvia"
        extra={
          npCancelarNps === null ? <p className="text-xs text-muted-foreground">Leyendo la NP del pedido…</p>
          : cancelar && <NpCancelarPregunta nps={npCancelarNps} despachado={Number(cancelar.dispatched_m3 || 0)} valor={npCancelarDecision} onCambio={setNpCancelarDecision} />
        }
        listo={npCancelarNps !== null && (npCancelarNps.length === 0 || npCancelarDecision !== null)}
        onConfirmar={async (m) => {
          if (cancelar) await cancelDispatch(cancelar, m, npCancelarNps || [], npCancelarDecision)
          setCancelar(null)
        }}
      />
    </div>
  )
}
