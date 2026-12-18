"use client"

/**
 * La planta en vivo (como la pantalla INICIO de Indumix y la maqueta): tolvas, roscas, aditivos y agua con nivel, H%,
 * Real y Objetivo; las balanzas; la cinta al camión y el trompo llenándose. Más la tabla de pesajes del ciclo.
 */
import { cn } from "@/lib/utils"
import { ARIDOS, INFO_SALIDA, SALIDAS, anchoSalida, nf, type EstadoPlanta, type Salida, type SalidaMapa } from "@/lib/carga/tipos"
import { textoUltimaSenal } from "@/lib/carga/indumix"
import { hhmm, m3t, mmss } from "./comun"

export const nombreCorto = (n: string | null | undefined) => String(n || "—").replace("Piedra Partida", "Piedra").replace("Arena Trituración", "Arena").replace(" (obra)", "")
/** Para las tolvas angostas: "6/12", "0/6", "A. fina", "Sika 90E", "CPC 40" (que no se parta en dos renglones) */
export const nombreMinimo = (n: string | null | undefined) => {
  const t = String(n || "—")
  const g = t.match(/\d+\/\d+/)
  if (/piedra|arena tritur/i.test(t) && g) return g[0]
  if (/arena fina/i.test(t)) return "A. fina"
  if (/sikament/i.test(t)) return t.replace(/sikament/i, "Sika")
  return t.length > 9 ? t.slice(0, 8) + "." : t
}
const colorDe = (n: string | null | undefined) => {
  const t = String(n || "").toLowerCase()
  if (t.includes("fina")) return "#e9c46a"
  if (t.includes("0/6")) return "#d6a77a"
  if (t.includes("6/12")) return "#a3a9b3"
  if (t.includes("6/20")) return "#7f8792"
  if (t.includes("10/30")) return "#6b7280"
  if (t.includes("cpc") || t.includes("cemento")) return "#cbd5e1"
  if (t.includes("espum")) return "#f0abfc"
  if (t.includes("sika") || t.includes("aditivo")) return "#a78bfa"
  if (t.includes("agua")) return "#93c5fd"
  return "#e5e7eb"
}

export function PlantaVivo({
  estado, salidas, materiales, conectado, patente, m3Total, previa, ancho = 900, onCambiarTolva, humedadAcopio, sinPesos = false,
}: {
  estado: EstadoPlanta | null
  salidas: SalidaMapa[]
  materiales: { id: string; name: string }[]
  conectado: boolean
  patente: string | null
  m3Total: number | null
  /** objetivo por ciclo de la orden elegida, antes de arrancar */
  previa?: Partial<Record<Salida, number>> | null
  /** ancho disponible para la fila de salidas (px): las 9 se reparten ese ancho, entre 50 y 78 px cada una */
  ancho?: number
  onCambiarTolva?: (() => void) | null
  /** humedad del acopio de la Arena Fina (para avisar si difiere de la de Indumix más de 1,5 puntos) */
  humedadAcopio?: number | null
  /** Planta real sin pesos en vivo (17/12): el objetivo sale de la receta; real, niveles y balanzas se muestran «—» */
  sinPesos?: boolean
}) {
  const mat = (s: Salida) => {
    const id = salidas.find((x) => x.salida === s)?.material_id
    return id ? materiales.find((m) => m.id === id)?.name || "?" : null
  }
  const enCurso = !!estado?.en_ciclo
  // 9 salidas + 78 px de los 4 grupos (bordes, márgenes y separaciones): cada salida entre 50 y 78 px, para que
  // entren en un solo renglón. A 1366 (con el menú) quedan ~543 px → 51 px cada una; a 1920, 78. Con menos de 70, nombres cortos.
  const vw = anchoSalida(ancho)
  const grande = vw >= 70
  const th = Math.round(34 + ((vw - 50) / 28) * 26)
  const fila = (s: Salida) => {
    const info = INFO_SALIDA[s]
    const e = estado?.salidas.find((x) => x.salida === s)
    const usada = enCurso ? (e?.total || 0) > 0 : previa ? previa[s] != null : false
    const real = enCurso ? e?.real || 0 : 0
    const obj = enCurso ? e?.objetivo || 0 : previa?.[s] || 0
    const lvl = e?.nivel_pct ?? 0
    const m = mat(s)
    const h = info.grupo === "arido" ? e?.humedad_pct ?? 0 : null
    const humW = s === "arido_3" && h != null && humedadAcopio != null && Math.abs(h - humedadAcopio) > 1.5
    const forma = info.grupo === "cemento" ? "rounded-t-[16px]" : info.grupo === "agua" ? "rounded-[9px] border-b-[1.5px]" : "rounded-t"
    return (
      <div key={s} style={{ width: vw }} className={cn("rounded-[5px] border border-transparent p-0.5 transition-colors duration-300", e?.pesando && "border-blue-500 bg-blue-50", !usada && "opacity-40")} title={`${info.nombre} · Indumix «${salidas.find((x) => x.salida === s)?.nombre_planta || ""}»`}>
        <div className="flex justify-between gap-0.5 text-[10.5px] font-medium">
          <span>{grande ? info.nombre : info.corto}</span>
          {h != null && <span className={cn("text-[9.5px]", humW ? "font-medium text-amber-800" : "text-cyan-800")} title={humW ? `Indumix ${h} % · acopio ${humedadAcopio} %` : "H% que usa Indumix"}>H{nf(h)}</span>}
        </div>
        <div className="min-h-[13px] truncate text-[10.5px] leading-tight" title={m || ""}>{grande ? nombreCorto(m) : nombreMinimo(m)}</div>
        {s === "arido_1" && onCambiarTolva && <button className="mt-px h-[17px] rounded border bg-card px-1 text-[10px]" onClick={onCambiarTolva}>Cambiar</button>}
        <div className={cn("relative mt-0.5 overflow-hidden border-[1.5px] border-b-0 border-slate-400 bg-white", forma)} style={{ height: info.grupo === "cemento" ? th + 12 : th }}>
          {sinPesos
            ? <div className="absolute inset-0 transition-opacity duration-700" style={{ background: colorDe(m), opacity: usada ? 0.55 : 0.3 }} />
            : <div className="absolute inset-x-0 bottom-0 transition-[height] duration-700 ease-linear" style={{ height: `${lvl}%`, background: colorDe(m) }} />}
          {!sinPesos && <span className="absolute right-0.5 top-px text-[9px] text-slate-700">{nf(lvl)}%</span>}
          {e?.pesando && <span className="absolute inset-x-0 bottom-0 h-1/3 animate-pulse bg-blue-500/50" />}
        </div>
        {info.grupo === "arido" && <div className={cn("h-[9px]", e?.pesando ? "bg-blue-500" : "bg-slate-300")} style={{ clipPath: "polygon(0 0,100% 0,64% 100%,36% 100%)" }} />}
        <div className="mt-px flex justify-between text-[10px] leading-tight text-slate-500"><span>R</span><b className="font-medium text-xs font-medium tabular-nums text-foreground">{usada ? (sinPesos ? "—" : nf(real)) : 0}</b></div>
        <div className="flex justify-between text-[10px] leading-tight text-slate-500"><span>O</span><span className="tabular-nums">{usada ? nf(obj, grande ? 1 : 0) : 0}</span></div>
      </div>
    )
  }
  const bal = (id: "aridos" | "cemento" | "aditivo", tit: string) => {
    const b = estado?.balanzas.find((x) => x.id === id)
    const est = b?.estado || "vacia"
    const pct = b && b.max ? Math.min(100, (b.valor / b.max) * 100) : 0
    return (
      <div key={id} className={cn("min-w-[92px] flex-1 rounded-[5px] border px-1.5 py-0.5 text-[10.5px]", est === "pesando" && "border-blue-500", est === "descargando" && "border-green-600")}>
        <div className="flex justify-between gap-1 text-slate-500"><span>{tit}</span>
          <span className={cn("rounded-sm px-1 text-[9.5px] tracking-wide", est === "vacia" ? "bg-emerald-50 text-emerald-800" : est === "pesando" ? "bg-blue-50 text-blue-800" : est === "llena" ? "bg-amber-50 text-amber-800" : "bg-green-50 text-green-800")}>{est === "vacia" ? "VACÍA" : est.toUpperCase()}</span>
        </div>
        <div className="text-sm font-medium tabular-nums">{sinPesos ? "—" : nf(b?.valor ?? 0)} <span className="text-[11px] font-normal text-slate-500">{b?.unidad || (id === "aditivo" ? "g" : "kg")}</span></div>
        <div className="h-[3px] overflow-hidden rounded-full bg-slate-200"><i className={cn("block h-full transition-[width] duration-700 ease-linear", est === "descargando" ? "bg-green-600" : "bg-blue-500", sinPesos && est !== "vacia" && "animate-pulse")} style={{ width: `${sinPesos ? (est === "vacia" ? 0 : 100) : pct}%` }} /></div>
      </div>
    )
  }
  const agua = estado?.agua
  const aguaObj = enCurso ? agua?.objetivo || 0 : previa?.agua || 0
  const trompo = estado ? (estado.en_ciclo || estado.parada ? estado.m3_en_trompo : 0) : 0
  const frac = m3Total ? Math.min(1, trompo / m3Total) : 0
  const cinta = !!estado?.cinta_en_marcha
  return (
    <div className="relative rounded-md border p-1.5">
      <div className="flex flex-wrap items-end gap-1.5">
        {([["Áridos", ARIDOS], ["Cemento", ["cemento_1", "cemento_2"]], ["Aditivo", ["aditivo_1", "aditivo_2"]], ["Agua", ["agua"]]] as [string, Salida[]][]).map(([t, ss]) => (
          <div key={t} className="rounded-md border border-dashed px-1 py-0.5">
            <div className="mx-px mb-0.5 text-[10px] font-medium uppercase tracking-wider text-slate-500">{t}</div>
            <div className="flex items-end gap-1">{ss.map(fila)}</div>
          </div>
        ))}
      </div>
      <div className="mt-1 flex flex-wrap gap-1">
        {bal("aridos", "Bal. áridos")}{bal("cemento", "Bal. cemento")}{bal("aditivo", "Bal. aditivo")}
        <div className={cn("min-w-[92px] flex-1 rounded-[5px] border px-1.5 py-0.5 text-[10.5px]", enCurso && estado?.salidas.find((x) => x.salida === "agua")?.pesando && "border-blue-500")}>
          <div className="flex justify-between gap-1 text-slate-500"><span>Agua</span><span>obj {nf(aguaObj)} L</span></div>
          <div className="text-sm font-medium tabular-nums">{sinPesos && enCurso ? "—" : nf(enCurso ? agua?.real ?? 0 : 0)} <span className="text-[11px] font-normal text-slate-500">L</span>{agua?.extra ? <span className="ml-1 text-[10.5px] font-medium text-blue-800">+{nf(agua.extra)} extra</span> : null}</div>
          <div className="h-[3px] overflow-hidden rounded-full bg-slate-200"><i className="block h-full bg-blue-500 transition-[width] duration-700 ease-linear" style={{ width: `${aguaObj ? Math.min(100, ((agua?.real || 0) / aguaObj) * 100) : 0}%` }} /></div>
        </div>
      </div>
      <div className="mt-1 flex items-end gap-1.5">
        <div className="min-w-[60px] flex-1 text-[10.5px] text-slate-500">
          Cinta al camión{cinta ? " · en marcha" : ""}
          <div className={cn("k3c-cinta mt-0.5 h-[10px] rounded-[5px] border-[1.5px] border-slate-400", cinta && "k3c-cinta-run")} />
          <div className="mt-[3px]">{estado?.en_ciclo || estado?.parada ? <>Trompo <b className="font-medium text-foreground">{nf(trompo, 2)}</b> de {m3t(m3Total)} m³</> : m3Total ? `Esperando · ${m3t(m3Total)} m³ a cargar` : ""}</div>
        </div>
        <div className={cn("relative shrink-0 text-center", estado?.bocina && "k3c-bocina")} style={{ width: Math.round(vw * 1.9) + 10 }}>
          <Camion frac={frac} gira={!!estado?.en_ciclo && !estado?.suspendida} />
          <div className="text-xs font-medium tracking-wider">{patente || ""}</div>
        </div>
      </div>
      {sinPesos && <div className="mt-1 text-[11px] text-slate-700">O = objetivo del ciclo según la receta de Indumix · R (lo pesado) y niveles todavía no se leen{estado?.en_ciclo ? ` · ciclo ${estado.ciclo} de ${estado.ciclos}` : ""}</div>}
      {!conectado && (
        <div className="absolute inset-0 z-[5] flex items-center justify-center rounded-md bg-slate-900/85 p-2.5 text-center text-xs font-medium text-white">
          <div>Sin conexión con la planta: no se ven los pesos<small className="mt-1 block text-xs font-normal text-slate-300">La planta sigue con lo que hace Indumix. Al volver se muestra el estado real; no arranca nada solo.</small></div>
        </div>
      )}
    </div>
  )
}

/**
 * Planta real sin pesos en vivo (17/12): tarjeta grande con lo que SÍ se lee de Indumix. Letras grandes, texto oscuro
 * sobre blanco; el color solo marca el estado (verde cargando, gris libre, ámbar suspendida, rojo sin señal).
 */
export function EstadoPlantaReal({ estado, numero, receta, recetaNombre, m3, m3Ciclo, ciclo, ciclos, proceso, camion, remito, cliente, desde, terminoUltima, unida, senalSeg, porSubir, ahora }: {
  estado: "cargando" | "suspendida" | "libre" | "sin_senal" | "desconocido"
  numero: number | null
  receta: number | null
  recetaNombre: string | null
  m3: number | null
  m3Ciclo: number | null
  ciclo: number | null
  ciclos: number | null
  proceso: string | null
  /** camión, remito (Observación) y cliente escritos en Indumix (sin los rótulos por defecto) */
  camion: string | null
  remito: string | null
  cliente: string | null
  /** cuándo arrancó la carga abierta (si se conoce) */
  desde: string | null
  /** hora en que terminó la última carga (libre) */
  terminoUltima: string | null
  /** despacho unido a la carga abierta: «R 1141 · AB123CD · Obra» */
  unida: string | null
  senalSeg: number | null
  porSubir: number
  ahora: number
}) {
  const enCarga = estado === "cargando" || estado === "suspendida"
  const [txt, chip, marco] = {
    cargando: ["CARGANDO", "bg-green-700 text-white", "border-green-700"],
    suspendida: ["SUSPENDIDA", "bg-amber-400 text-black", "border-amber-500"],
    libre: ["LIBRE", "bg-slate-200 text-slate-950 ring-1 ring-slate-500", "border-slate-400"],
    sin_senal: ["SIN SEÑAL", "bg-red-700 text-white", "border-red-700"],
    desconocido: ["SIN DATOS", "bg-slate-200 text-slate-950 ring-1 ring-slate-500", "border-slate-400"],
  }[estado] as [string, string, string]
  const t0 = desde ? Date.parse(desde) : NaN
  const dato = (titulo: string, valor: React.ReactNode, extra?: React.ReactNode, ancho?: boolean) => (
    <div className={cn("min-w-0", ancho && "col-span-2")}>
      <div className="text-sm text-slate-700">{titulo}</div>
      <div className="truncate text-2xl font-semibold leading-tight text-slate-950 tabular-nums">{valor}</div>
      {extra ? <div className="truncate text-sm text-slate-800">{extra}</div> : null}
    </div>
  )
  return (
    <div className={cn("d3c-card rounded-lg border-2 bg-white p-3 text-slate-950", marco)}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className={cn("rounded-md px-3 py-1 text-2xl font-bold tracking-wide", chip)}>{txt}</span>
        {numero != null && <span className="text-2xl font-semibold tabular-nums">{enCarga ? "Carga" : "Última carga"} N° {numero}</span>}
        <span className="flex-1" />
        <span className={cn("text-sm", estado === "sin_senal" ? "font-semibold text-red-800" : "text-slate-800")}>
          {senalSeg == null ? "Sin señal de la planta" : `Última señal ${textoUltimaSenal(senalSeg)}`}
        </span>
      </div>
      {estado === "sin_senal" && <div className="mt-2 text-base font-medium text-red-800">No llegan datos de Indumix: lo de abajo es lo último que se leyó (el motivo está en el aviso de la señal, arriba).</div>}
      <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-4">
        {dato("Receta", receta != null ? `N° ${receta}` : "—", recetaNombre || null)}
        {dato("m³", m3 != null ? `${m3t(m3)} m³` : "—", m3Ciclo ? `${m3t(m3Ciclo)} m³ por ciclo` : null)}
        {dato("Ciclo", enCarga && ciclo != null ? `${ciclo} de ${ciclos ?? "—"}` : "—")}
        {enCarga
          ? dato("Tiempo de carga", Number.isFinite(t0) ? mmss((ahora - t0) / 1000) : "—", Number.isFinite(t0) ? `arrancó ${hhmm(t0)}` : null)
          : dato("Terminó", terminoUltima ? hhmm(terminoUltima) : "—")}
        {dato("Camión (Indumix)", camion || "—")}
        {dato("Remito / Observación (Indumix)", remito || "—")}
        {dato("Proceso de Indumix", proceso || "—", null, true)}
        {cliente ? dato("Cliente (Indumix)", cliente, null, true) : null}
        {unida ? dato("Despacho unido", unida, null, true) : null}
      </div>
      {porSubir > 0 && <div className="mt-2 text-sm font-medium text-amber-900">{porSubir} por subir en la PC de la planta</div>}
    </div>
  )
}

function Camion({ frac, gira }: { frac: number; gira: boolean }) {
  const f = Math.max(0, Math.min(1, frac))
  return (
    <svg viewBox="0 0 230 112" className="block h-auto w-full" aria-hidden>
      <defs><clipPath id="k3c-trompo"><ellipse cx="96" cy="50" rx="70" ry="30" /></clipPath></defs>
      <rect x="18" y="82" width="190" height="9" rx="3" fill="#64748b" />
      <path d="M168 38 h34 l16 24 v24 h-50z" fill="#3b82f6" />
      <rect x="176" y="44" width="22" height="15" rx="2" fill="#dbeafe" />
      <ellipse cx="96" cy="50" rx="70" ry="30" fill="#f1f5f9" stroke="#94a3b8" strokeWidth="3" />
      <g clipPath="url(#k3c-trompo)">
        {/* El hormigón sube deslizándose (transform con transición) en vez de saltar con cada lectura */}
        <rect x="20" y="20" width="160" height="62" fill="#9ca3af" className="transition-transform duration-700 ease-linear" style={{ transform: `translateY(${60 * (1 - f)}px)` }} />
        <g className={gira ? "k3c-trompo-gira" : ""} stroke="#cbd5e1" strokeWidth="4" opacity=".7">
          {Array.from({ length: 10 }, (_, i) => <line key={i} x1={20 + i * 24} y1="18" x2={4 + i * 24} y2="84" />)}
        </g>
      </g>
      <circle cx="50" cy="94" r="11" fill="#334155" /><circle cx="80" cy="94" r="11" fill="#334155" /><circle cx="190" cy="94" r="11" fill="#334155" />
    </svg>
  )
}

/** Tabla de pesajes del ciclo en curso (vista grande). */
export function TablaPesajes({ estado, salidas, materiales }: { estado: EstadoPlanta | null; salidas: SalidaMapa[]; materiales: { id: string; name: string }[] }) {
  if (!estado?.en_ciclo) return null
  const filas = SALIDAS.map((s) => ({ s, e: estado.salidas.find((x) => x.salida === s)! })).filter((x) => x.e && x.e.total > 0)
  const mat = (s: Salida) => { const id = salidas.find((x) => x.salida === s)?.material_id; return id ? materiales.find((m) => m.id === id)?.name : null }
  return (
    <div className="mt-1.5 overflow-x-auto">
      <table className="w-full border-collapse text-xs">
        <thead><tr className="bg-muted/50 text-left text-[11px] text-slate-500">
          <th className="border-b px-1.5 py-0.5 font-medium">Material</th><th className="border-b px-1.5 py-0.5 text-right font-medium">Objetivo ciclo</th>
          <th className="border-b px-1.5 py-0.5 text-right font-medium">Real ciclo</th><th className="border-b px-1.5 py-0.5 text-right font-medium">Acumulado</th>
          <th className="border-b px-1.5 py-0.5 text-right font-medium">Total teórico</th><th className="border-b px-1.5 py-0.5 font-medium">Estado</th>
        </tr></thead>
        <tbody>
          {filas.map(({ s, e }) => (
            <tr key={s}>
              <td className="border-b px-1.5 py-0.5">{nombreCorto(mat(s))} <span className="text-slate-500">{INFO_SALIDA[s].nombre}</span></td>
              <td className="border-b px-1.5 py-0.5 text-right tabular-nums">{nf(e.objetivo, 1)}</td>
              <td className="border-b px-1.5 py-0.5 text-right font-medium tabular-nums">{nf(e.real)}</td>
              <td className="border-b px-1.5 py-0.5 text-right tabular-nums">{nf(e.acumulado)}</td>
              <td className="border-b px-1.5 py-0.5 text-right tabular-nums">{nf(e.total)} {INFO_SALIDA[s].unidad}</td>
              <td className="border-b px-1.5 py-0.5">{e.pesando ? <span className="rounded-sm bg-blue-50 px-1 text-[9.5px] text-blue-800">PESANDO</span> : e.real >= e.objetivo * 0.99 ? <span className="font-medium text-green-700">listo</span> : <span className="text-slate-500">espera</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-0.5 text-[11px] text-slate-500">Total = receta × m³ con la humedad de Indumix (agua ya descontada). Ciclo {estado.ciclo}/{estado.ciclos} · {mmss(estado.tiempo_ciclo_s)}.</div>
    </div>
  )
}
