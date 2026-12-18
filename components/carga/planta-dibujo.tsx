"use client"

/**
 * Dibujo de la planta real (maqueta aprobada el 18/12): 4 tolvas de áridos, 2 silos de cemento, el aditivo (IBC), el
 * tanque de agua, la fila de balanzas, la cinta inclinada y el mixer con el trompo. Un SVG que se adapta al ancho
 * (tope 980 px) y, arriba, una línea con el estado de la carga. El simulador sigue con `PlantaVivo`.
 *
 * Colores «físicos» (material, acero, agua, camión) fijos; los textos, oscuros sobre fondo blanco fijo (el mismo
 * criterio que las tarjetas `d3c-card` de /carga). Las animaciones son solo CSS (transform, opacity y
 * stroke-dashoffset) y solo con `prefers-reduced-motion: no-preference`.
 */
import { useId } from "react"
import { cn } from "@/lib/utils"
import { INFO_SALIDA, nf, type EstadoBalanza, type EstadoPlanta, type Salida, type SalidaMapa } from "@/lib/carga/tipos"
import { textoUltimaSenal } from "@/lib/carga/indumix"
import { colorDe, nombreMinimo } from "./planta-vivo"
import { hhmm, m3t, mmss } from "./comun"

const AZUL = "#185FA5"
const VERDE = "#3B6D11"
const ACERO = "#6b7280"

// Tamaños en unidades del viewBox (680 de ancho): a 1366 px la columna mide ~780 px, así que 11 → ~12,6 px.
const CSS = `
.pd-lb{font-size:12px;fill:#334155}
.pd-lv{font-size:13px;font-weight:500;fill:#0f172a}
.pd-lm{font-size:11px;fill:#475569}
.pd-lb,.pd-lv,.pd-lm{paint-order:stroke;stroke:#ffffff;stroke-width:3px;stroke-linejoin:round}
.pd-az{fill:${AZUL}}
.pd-am{fill:#92400e;font-weight:600}
.high-contrast .pd-lb,.high-contrast .pd-lm{fill:#111111}
.high-contrast .pd-lv{fill:#000000}
.high-contrast .pd-az{fill:#0033cc}
.high-contrast .pd-am{fill:#7c2d12}
@media (prefers-reduced-motion: no-preference){
.pd-llena{transition:transform .7s linear}
.pd-cinta{animation:pd-cinta .8s linear infinite}
@keyframes pd-cinta{to{stroke-dashoffset:-12}}
.pd-trompo{animation:pd-trompo 1.2s linear infinite}
@keyframes pd-trompo{to{stroke-dashoffset:-36}}
.pd-titila{animation:pd-titila 1s ease-in-out infinite}
@keyframes pd-titila{0%,100%{opacity:.35}50%{opacity:1}}
.pd-cae{animation:pd-cae .5s linear infinite}
@keyframes pd-cae{to{stroke-dashoffset:-8}}
}
`

/** Textura del material de una tolva: arena (fina, 0/6) o piedra (6/12, 6/20, 10/30) */
const texturaDe = (n: string | null | undefined): "arena" | "piedra" | null => {
  const t = String(n || "").toLowerCase()
  if (!t) return null
  if (t.includes("fina") || t.includes("0/6") || t.includes("arena")) return "arena"
  if (t.includes("piedra") || /\d+\/\d+/.test(t)) return "piedra"
  return null
}

const TXT_BALANZA: Record<EstadoBalanza, string> = { vacia: "vacía", pesando: "pesando", llena: "llena", descargando: "descargando" }

export function PlantaDibujo({ estado, salidas, materiales, conectado, patente, m3Total, sinPesos = false, humedadAcopio }: {
  estado: EstadoPlanta | null
  salidas: SalidaMapa[]
  materiales: { id: string; name: string }[]
  conectado: boolean
  patente: string | null
  m3Total: number | null
  /** Sin pesos en vivo (17/12): el objetivo sale de la receta; lo pesado se muestra «—» */
  sinPesos?: boolean
  /** humedad del acopio de la Arena Fina (para avisar si difiere de la de Indumix más de 1,5 puntos) */
  humedadAcopio?: number | null
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const idPiedra = `${uid}-piedra`, idArena = `${uid}-arena`, idIbc = `${uid}-ibc`, idBarra = `${uid}-barra`
  const enCurso = !!estado?.en_ciclo
  const mapa = (s: Salida) => salidas.find((x) => x.salida === s) || null
  const mat = (s: Salida) => {
    const id = mapa(s)?.material_id
    return id ? materiales.find((m) => m.id === id)?.name || "?" : null
  }
  const sal = (s: Salida) => estado?.salidas.find((x) => x.salida === s) || null
  const obj = (s: Salida) => (enCurso ? sal(s)?.objetivo || 0 : 0)
  // No se usa: sin material asignado en el puesto, o con objetivo 0 durante una carga
  const usada = (s: Salida) => !!mat(s) && (!enCurso || obj(s) > 0)
  const pesando = (s: Salida) => enCurso && !!sal(s)?.pesando
  const titulo = (s: Salida) => `${INFO_SALIDA[s].nombre} · ${mat(s) || "sin material"}${mapa(s)?.nombre_planta ? ` · Indumix «${mapa(s)?.nombre_planta}»` : ""}`
  const valObj = (s: Salida) => (enCurso ? `${nf(obj(s))} ${INFO_SALIDA[s].unidad}` : "—")
  const valReal = (s: Salida) => (sinPesos || !enCurso ? "—" : `${nf(sal(s)?.real ?? 0)} ${INFO_SALIDA[s].unidad}`)

  const tolva = (s: Salida, i: number) => {
    const x = 20 + i * 84, cx = x + 36
    const m = mat(s), u = usada(s), p = pesando(s)
    const tex = texturaDe(m)
    const h = sal(s)?.humedad_pct
    const conH = /fina/i.test(m || "") && h != null
    const humAviso = conH && humedadAcopio != null && Math.abs((h as number) - humedadAcopio) > 1.5
    const relleno = `M${x + 2} 54Q${cx} 40 ${x + 70} 54V95L${x + 47} 120H${x + 25}L${x + 2} 95Z`
    return (
      <g key={s} opacity={u ? 1 : 0.45}>
        <title>{titulo(s)}</title>
        <path d={`M${x} 30H${x + 72}V96L${x + 48} 122H${x + 24}L${x} 96Z`} fill="#e6e8eb" stroke={p ? AZUL : ACERO} strokeWidth={p ? 2.2 : 1.2} />
        {m && <path d={relleno} fill={colorDe(m)} />}
        {m && tex && <path d={relleno} fill={`url(#${tex === "arena" ? idArena : idPiedra})`} />}
        <rect x={x + 29} y="122" width="14" height="8" fill={p ? AZUL : ACERO} className={p ? "pd-titila" : undefined} />
        {p && <line x1={cx} y1="132" x2={cx} y2="196" stroke="#b88a55" strokeWidth="3" strokeDasharray="3 5" className="pd-cae" />}
        <text className={cn("pd-lv", p && "pd-az")} x={cx} y="146" textAnchor="middle">{nombreMinimo(m)}</text>
        <text className="pd-lm" x={cx} y="160" textAnchor="middle">{INFO_SALIDA[s].corto} · {u ? `O ${valObj(s)}` : "no se usa"}</text>
        {u && <text className={cn("pd-lm", p && "pd-az")} x={cx} y="173" textAnchor="middle">{p && sinPesos ? "pesando" : `R ${valReal(s)}`}</text>}
        {u && conH && (
          <text className={humAviso ? "pd-lm pd-am" : "pd-lm"} x={cx} y="186" textAnchor="middle">
            {humAviso && <title>{`Indumix ${nf(h, 1)} % · acopio ${nf(humedadAcopio, 1)} %`}</title>}
            H {nf(h, 1)} %
          </text>
        )}
      </g>
    )
  }

  const silo = (s: Salida, x: number) => {
    const u = usada(s), p = pesando(s), cx = x + 20
    const borde = p ? AZUL : "#64748b", grosor = p ? 2.2 : 1.2
    return (
      <g key={s} opacity={u ? 1 : 0.45}>
        <title>{titulo(s)}</title>
        <rect x={x} y="26" width="40" height="110" rx="4" fill={colorDe(mat(s) || "cemento")} stroke={borde} strokeWidth={grosor} />
        <path d={`M${x} 136L${x + 14} 156H${x + 26}L${x + 40} 136Z`} fill={colorDe(mat(s) || "cemento")} stroke={borde} strokeWidth={grosor} />
        <line x1={x} y1="50" x2={x + 40} y2="50" stroke="#94a3b8" />
        <line x1={x} y1="80" x2={x + 40} y2="80" stroke="#94a3b8" />
        <line x1={x} y1="110" x2={x + 40} y2="110" stroke="#94a3b8" />
        <rect x={x + 14} y="156" width="12" height="5" fill={p ? AZUL : "#64748b"} className={p ? "pd-titila" : undefined} />
        <text className={cn("pd-lm", p && "pd-az")} x={cx} y="174" textAnchor="middle">{INFO_SALIDA[s].nombre}</text>
        <text className={cn(u ? "pd-lv" : "pd-lm", p && "pd-az")} x={cx} y="189" textAnchor="middle">{u ? valObj(s) : "no se usa"}</text>
      </g>
    )
  }

  /** Un bidón IBC (jaula + líquido + tarima). `x` = borde izquierdo, `w` = ancho */
  const ibc = (s: Salida, x: number, w: number) => {
    const u = usada(s), p = pesando(s)
    return (
      <g key={s} opacity={u ? 1 : 0.45}>
        <title>{titulo(s)}</title>
        <rect x={x} y="80" width={w} height="56" fill="#ede9fe" stroke={p ? AZUL : ACERO} strokeWidth={p ? 2.2 : 1.2} />
        <rect x={x} y="96" width={w} height="40" fill={colorDe(mat(s) || "aditivo")} opacity=".7" />
        <rect x={x} y="80" width={w} height="56" fill={`url(#${idIbc})`} />
        <rect x={x + w / 2 - 5} y="142" width="10" height="5" fill={p ? AZUL : ACERO} className={p ? "pd-titila" : undefined} />
      </g>
    )
  }
  const dosAditivos = enCurso && obj("aditivo_2") > 0

  const balanza = (id: "aridos" | "cemento" | "aditivo") => {
    const b = estado?.balanzas.find((x) => x.id === id)
    const est: EstadoBalanza = b?.estado || "vacia"
    const real = sinPesos || !b ? "—" : `${nf(b.valor)} ${b.unidad}`
    return { est, txt: TXT_BALANZA[est], real, borde: est === "pesando" ? AZUL : est === "descargando" ? "#15803d" : ACERO, ancho: est === "vacia" ? 1 : 2 }
  }
  const bA = balanza("aridos"), bC = balanza("cemento"), bAd = balanza("aditivo")
  const aguaP = pesando("agua")
  const aguaReal = sinPesos || !enCurso ? "—" : `${nf(estado?.agua.real ?? 0)} L`

  const cinta = !!estado?.cinta_en_marcha
  const gira = !!estado?.en_ciclo && !estado?.suspendida
  const cargando = !!estado && (estado.en_ciclo || estado.parada)
  const trompo = cargando ? estado!.m3_en_trompo : 0
  const frac = m3Total ? Math.max(0, Math.min(1, trompo / m3Total)) : 0
  const ciclos = estado?.ciclos || 0
  const descargados = cargando && estado!.m3_ciclo > 0 ? Math.min(ciclos || Infinity, Math.round(trompo / estado!.m3_ciclo)) : 0
  const textoTrompo = cargando
    ? `Trompo: ${m3t(trompo)}${m3Total ? ` de ${m3t(m3Total)}` : ""} m³${ciclos ? ` (${descargados} ${descargados === 1 ? "ciclo" : "ciclos"} de ${ciclos} ${descargados === 1 ? "descargado" : "descargados"})` : ""}`
    : m3Total ? `Esperando · ${m3t(m3Total)} m³ a cargar` : ""

  return (
    <div className="d3c-card relative mx-auto flex min-h-0 w-full max-w-[980px] flex-1 flex-col rounded-md border bg-white p-1.5 text-slate-950">
      <style>{CSS}</style>
      {/* Se achica al alto disponible (viewBox con meet): entra entero en la columna sin scroll */}
      <svg width="100%" height="100%" viewBox="0 0 680 440" role="img" className="block min-h-[220px] flex-1">
        <title>Planta en vivo</title>
        <desc>Tolvas de áridos, silos de cemento, aditivo, agua, balanzas, cinta y camión mixer</desc>
        <defs>
          <pattern id={idPiedra} width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.6" fill="#5f6670" opacity=".5" /><circle cx="6" cy="6" r="1.3" fill="#5f6670" opacity=".4" /></pattern>
          <pattern id={idArena} width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r=".8" fill="#9a7a3a" opacity=".5" /><circle cx="4.5" cy="4" r=".7" fill="#9a7a3a" opacity=".4" /></pattern>
          <pattern id={idIbc} width="10" height="10" patternUnits="userSpaceOnUse"><path d="M0 0H10M0 0V10" stroke="#8a8f98" strokeWidth="1" fill="none" /></pattern>
          <clipPath id={idBarra}><rect x="40" y="380" width="380" height="14" rx="7" /></clipPath>
        </defs>

        {/* Arriba: lo que se dosifica */}
        <text className="pd-lb" x="20" y="18">Áridos</text>
        {(["arido_1", "arido_2", "arido_3", "arido_4"] as Salida[]).map(tolva)}

        <text className="pd-lb" x="372" y="18">Cemento</text>
        {silo("cemento_1", 372)}
        {silo("cemento_2", 422)}

        <text className="pd-lb" x="482" y="18">Aditivo</text>
        {dosAditivos ? (
          <g key="ad-dos">
            {ibc("aditivo_1", 482, 38)}
            {ibc("aditivo_2", 526, 38)}
            <rect x="478" y="136" width="90" height="6" fill={ACERO} />
            <text className={cn("pd-lv", pesando("aditivo_1") && "pd-az")} x="523" y="162" textAnchor="middle" opacity={usada("aditivo_1") ? 1 : 0.45}>Ad1 {usada("aditivo_1") ? valObj("aditivo_1") : "no se usa"}</text>
            <text className={cn("pd-lv", pesando("aditivo_2") && "pd-az")} x="523" y="178" textAnchor="middle">Ad2 {valObj("aditivo_2")}</text>
          </g>
        ) : (
          <g key="ad-uno">
            {ibc("aditivo_1", 490, 56)}
            <rect x="486" y="136" width="64" height="6" fill={ACERO} />
            <g opacity={usada("aditivo_1") ? 1 : 0.45}>
              <text className={cn("pd-lm", pesando("aditivo_1") && "pd-az")} x="518" y="162" textAnchor="middle">{nombreMinimo(mat("aditivo_1"))}</text>
              <text className={cn(usada("aditivo_1") ? "pd-lv" : "pd-lm", pesando("aditivo_1") && "pd-az")} x="518" y="177" textAnchor="middle">{usada("aditivo_1") ? valObj("aditivo_1") : "no se usa"}</text>
            </g>
          </g>
        )}

        <text className="pd-lb" x="578" y="18">Agua</text>
        <g opacity={usada("agua") ? 1 : 0.45}>
          <title>{titulo("agua")}</title>
          <rect x="574" y="60" width="80" height="76" rx="10" fill="#dbeafe" stroke={aguaP ? AZUL : "#64748b"} strokeWidth={aguaP ? 2.2 : 1.2} />
          <rect x="576" y="84" width="76" height="50" rx="8" fill="#93c5fd" />
          <path d="M584 92q6 -4 12 0t12 0t12 0t12 0t12 0t12 0" fill="none" stroke="#3b82f6" strokeWidth="1" />
          <rect x="608" y="136" width="12" height="6" fill={aguaP ? AZUL : "#64748b"} className={aguaP ? "pd-titila" : undefined} />
          <text className={cn("pd-lm", aguaP && "pd-az")} x="614" y="162" textAnchor="middle">Agua</text>
          <text className={cn(usada("agua") ? "pd-lv" : "pd-lm", aguaP && "pd-az")} x="614" y="177" textAnchor="middle">{usada("agua") ? valObj("agua") : "no se usa"}</text>
        </g>

        {/* Fila de balanzas */}
        <rect x="28" y="196" width="310" height="10" rx="5" fill="#e5e7eb" stroke={bA.borde} strokeWidth={bA.ancho} />
        <line x1="34" y1="201" x2="332" y2="201" stroke="#374151" strokeWidth="2" strokeDasharray="6 6" className={bA.est === "descargando" ? "pd-cinta" : undefined} />
        <text className={cn("pd-lm", bA.est === "pesando" && "pd-az")} x="30" y="224">Balanza de áridos · {bA.txt} · R {bA.real}</text>

        <path d="M380 196H404L398 214H386Z" fill="#e5e7eb" stroke={bC.borde} strokeWidth={bC.ancho} />
        <text className="pd-lm" x="392" y="230" textAnchor="middle">Bal. cemento</text>
        <text className={cn("pd-lm", bC.est === "pesando" && "pd-az")} x="392" y="244" textAnchor="middle">{bC.txt} · R {bC.real}</text>

        <path d="M506 196H530L524 214H512Z" fill="#e5e7eb" stroke={bAd.borde} strokeWidth={bAd.ancho} />
        <text className="pd-lm" x="518" y="230" textAnchor="middle">Bal. aditivo</text>
        <text className={cn("pd-lm", bAd.est === "pesando" && "pd-az")} x="518" y="244" textAnchor="middle">{bAd.txt} · R {bAd.real}</text>

        <rect x="598" y="196" width="32" height="18" rx="3" fill="#e5e7eb" stroke={aguaP ? AZUL : ACERO} strokeWidth={aguaP ? 2 : 1} />
        <text className="pd-lm" x="614" y="230" textAnchor="middle">Caudalímetro</text>
        <text className={cn("pd-lm", aguaP && "pd-az")} x="614" y="244" textAnchor="middle">{aguaP ? "pesando · " : ""}R {aguaReal}</text>

        {/* Cinta inclinada al camión */}
        <line x1="330" y1="206" x2="420" y2="292" stroke={ACERO} strokeWidth="1" />
        <path d="M40 300L420 262" stroke="#4b5563" strokeWidth="12" strokeLinecap="round" fill="none" />
        <path d="M40 300L420 262" stroke="#9ca3af" strokeWidth="2" strokeDasharray="6 6" fill="none" className={cinta ? "pd-cinta" : undefined} />
        <text className="pd-lm" x="40" y="322">Cinta al camión · {cinta ? "en marcha" : "parada"}</text>
        <path d="M420 262L452 270L446 292L428 292Z" fill="#9ca3af" stroke="#4b5563" />

        {/* Camión mixer */}
        <g>
          <path d="M470 318C470 296 540 286 600 300L612 336C560 352 490 352 474 340Z" fill="#f2f2f0" stroke="#4b5563" strokeWidth="1.4" />
          <path d="M486 304L496 346M512 297L520 349M538 294L544 350M564 295L568 349M588 298L590 344" stroke="#9ca3af" strokeWidth="3" strokeDasharray="10 8" className={gira ? "pd-trompo" : undefined} />
          <path d="M450 300L474 318" stroke="#4b5563" strokeWidth="3" />
          <rect x="612" y="314" width="48" height="44" rx="6" fill={AZUL} stroke="#0c447c" />
          <rect x="622" y="320" width="28" height="16" rx="2" fill="#dbeafe" />
          <rect x="460" y="352" width="200" height="12" fill="#374151" />
          <circle cx="490" cy="372" r="13" fill="#1f2937" /><circle cx="490" cy="372" r="5" fill="#9ca3af" />
          <circle cx="522" cy="372" r="13" fill="#1f2937" /><circle cx="522" cy="372" r="5" fill="#9ca3af" />
          <circle cx="636" cy="372" r="13" fill="#1f2937" /><circle cx="636" cy="372" r="5" fill="#9ca3af" />
        </g>
        {patente && <text className="pd-lv" x="560" y="408" textAnchor="middle">{patente}</text>}

        {/* Llenado del trompo */}
        {textoTrompo && (
          <g key="trompo">
            <rect x="40" y="380" width="380" height="14" rx="7" fill="#e5e7eb" />
            <g clipPath={`url(#${idBarra})`}>
              <rect x="40" y="380" width="380" height="14" fill={VERDE} className="pd-llena" style={{ transformOrigin: "40px 387px", transform: `scaleX(${frac})` }} />
            </g>
            <text className="pd-lb" x="40" y="414">{textoTrompo}</text>
          </g>
        )}
      </svg>
      <p className="mt-1 shrink-0 text-xs leading-snug text-slate-700">
        O = objetivo del ciclo según la receta de Indumix{sinPesos ? " · R (lo pesado) se verá cuando se lean los pesos" : ""} · en azul lo que se está pesando · gris claro = no se usa en esta receta
      </p>
      {!conectado && (
        <div className="absolute inset-0 z-[5] flex items-center justify-center rounded-md bg-slate-900/85 p-2.5 text-center text-xs font-medium text-white">
          <div>Sin conexión con la planta: no se ven los pesos<small className="mt-1 block text-xs font-normal text-slate-300">La planta sigue con lo que hace Indumix. Al volver se muestra el estado real; no arranca nada solo.</small></div>
        </div>
      )}
    </div>
  )
}

/**
 * Línea de estado de la planta real, arriba del dibujo (reemplaza a la tarjeta grande del 17/12). Puede ocupar dos
 * renglones; el color solo marca el estado (verde cargando, ámbar suspendida, gris libre, rojo sin señal).
 */
export function LineaEstadoPlanta({ estado, numero, receta, recetaNombre, m3, ciclo, ciclos, proceso, camion, remito, desde, terminoUltima, unida, senalSeg, porSubir, ahora }: {
  estado: "cargando" | "suspendida" | "libre" | "sin_senal" | "desconocido"
  numero: number | null
  receta: number | null
  recetaNombre: string | null
  m3: number | null
  ciclo: number | null
  ciclos: number | null
  proceso: string | null
  /** camión y remito (Observación) escritos en Indumix (sin los rótulos por defecto) */
  camion: string | null
  remito: string | null
  /** cuándo arrancó la carga abierta (si se conoce) */
  desde: string | null
  /** hora en que terminó la última carga (libre) */
  terminoUltima: string | null
  /** despacho unido a la carga abierta: «R 1141 · AA - 303 · Obra» */
  unida: string | null
  senalSeg: number | null
  porSubir: number
  ahora: number
}) {
  const enCarga = estado === "cargando" || estado === "suspendida"
  const [txt, chip] = {
    cargando: ["CARGANDO", "bg-green-700 text-white"],
    suspendida: ["SUSPENDIDA", "bg-amber-400 text-black"],
    libre: ["LIBRE", "bg-slate-200 text-slate-950 ring-1 ring-slate-500"],
    sin_senal: ["SIN SEÑAL", "bg-red-700 text-white"],
    desconocido: ["SIN DATOS", "bg-slate-200 text-slate-950 ring-1 ring-slate-500"],
  }[estado] as [string, string]
  const t0 = desde ? Date.parse(desde) : NaN
  const carga = [
    numero != null ? `${enCarga ? "Carga" : "Última carga"} N° ${numero}` : null,
    receta != null ? `receta ${receta}${recetaNombre ? ` ${recetaNombre}` : ""}` : null,
    m3 != null ? `${m3t(m3)} m³` : null,
  ].filter(Boolean).join(" · ")
  return (
    <div className="d3c-card mx-auto w-full max-w-[980px] rounded-md bg-white px-1.5 py-1 text-[13px] leading-snug text-slate-950">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={cn("rounded-md px-2.5 py-0.5 font-semibold tracking-wide", chip)}>{txt}</span>
        {carga && <span className="font-medium tabular-nums">{carga}</span>}
        {enCarga && ciclo != null && <span className="tabular-nums text-slate-800">ciclo {ciclo} de {ciclos ?? "—"}{Number.isFinite(t0) ? ` · ${mmss((ahora - t0) / 1000)}` : ""}</span>}
        {!enCarga && terminoUltima && <span className="tabular-nums text-slate-800">terminó {hhmm(terminoUltima)}</span>}
        {proceso && <span className="text-slate-800">Proceso: «{proceso}»</span>}
        {camion && <span className="text-slate-800">Camión (Indumix): <b className="font-medium text-slate-950">{camion}</b></span>}
        {remito && <span className="text-slate-800">Remito (Indumix): <b className="font-medium text-slate-950">{remito}</b></span>}
        {unida && <span className="text-slate-800">Despacho unido: <b className="font-medium text-slate-950">{unida}</b></span>}
        <span className={cn(estado === "sin_senal" ? "font-semibold text-red-800" : "text-slate-700")}>
          {senalSeg == null ? "Sin señal de la planta" : `Última señal ${textoUltimaSenal(senalSeg)}`}
        </span>
        {porSubir > 0 && <span className="font-medium text-amber-900">{porSubir} por subir</span>}
      </div>
      {estado === "sin_senal" && <div className="mt-1 font-medium text-red-800">No llegan datos de Indumix: lo de abajo es lo último que se leyó (el motivo está en el aviso de la señal, arriba).</div>}
    </div>
  )
}
