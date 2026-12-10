/**
 * Zomatik · NP de áridos (docs/specs/2026-12-03-np-aridos.md, sección 5.3) — funciones puras (sin red ni base).
 *
 * Una NP de Zomatik solo de arena y piedra (sobre todo de proyecto) se trae por número desde «Despacho por árido» →
 * «Ingreso manual» y la planta registra cada salida contra ella: descuenta el stock (kg húmedos, lo pesado) y guarda el
 * precio NETO por t de cada renglón (lo ve solo quien tiene precios_np.editar). Las NP de áridos van en tablas propias
 * (`zomatik_np_arido`), no en `zomatik_np` (hormigón con pedido).
 *
 * Lo usan el servidor y la pantalla: acá no hay montos en ningún texto.
 */
import { MSJ_TRAER, type NpLeidaTraer } from "@/lib/zomatik/np"
import { CODIGOS_ARTICULO, claveMaterial, materialZomatik } from "@/lib/control-ingresos/cruce"

export type MotivoArido =
  | "ok" | "ya_estaba" | "formato" | "otra_serie" | "no_existe" | "ambigua" | "del_sistema" | "anulada" | "inactiva"
  | "sin_autorizar" | "ocupado" | "zomatik" | "no_se_entiende" | "apagada" | "otra_planta" | "deposito_sin_planta"
  | "tiene_hormigon" | "sin_materiales" | "sin_vincular" | "renglon_doble" | "sin_cantidad" | "cerrada"
  | "sin_conexion" | "datos" | "falta_migracion"

/** Toneladas con coma y como mucho 2 decimales ("61,8"). */
export const tTxt = (n: number) => String(Math.round(Number(n) * 100) / 100).replace(".", ",")

/** Textos de la búsqueda y de la salida (4.2). Ninguno lleva montos. */
export const MSJ_ARIDOS = {
  ok: (numero: string, cliente: string | null, materiales: number) =>
    `Lista: ${numero}${cliente ? `, ${cliente.replace(/\.\s*$/, "")}` : ""}, ${materiales} ${materiales === 1 ? "material" : "materiales"}.`,
  ya_estaba: (numero: string) => `Ya estaba en el sistema: ${numero}.`,
  otra_planta: (planta: string) => `La NP es de ${planta}: elegí esa planta arriba o revisá el número.`,
  tiene_hormigon: (articulo: string) => `La NP tiene hormigón (${articulo}): se trae desde Programación.`,
  sin_materiales: "La NP no tiene arena ni piedra.",
  /** Más de MAX_T_NP en un renglón (auditoría 10/12: antes «no se entiende», sin decir por qué). */
  demasiadas_t: (articulo: string) => `La NP tiene más de 2.000 t de ${articulo}: ¿está cargada en kg? Revisala en Zomatik.`,
  sin_vincular: (articulos: string, planta: string) => `${articulos} no está vinculado con un material de ${planta}.`,
  sin_vincular_sin_permiso: "Pedile a quien maneja Materias Primas que lo vincule.",
  renglon_doble: (articulo: string) => `Tiene dos renglones de ${articulo}: no se puede traer.`,
  sin_cantidad: (articulo: string) => `No se leyó la cantidad de ${articulo}.`,
  cerrada: "En el sistema ya está cerrada.",
  falta_migracion: "Falta la migración de las NP de áridos: avisale a Bautista.",
  // Avisos con ok (gris)
  aviso_proyecto: "Es de un proyecto.",
  aviso_remitos: (numeros: string[]) => `Ya tiene remitos en Zomatik (${numeros.join(", ")}): "Salió" cuenta solo lo cargado acá.`,
  aviso_comprobantes: "No se pudo saber si tiene remitos en Zomatik.",
  aviso_otro: (articulo: string) => `Tiene ${articulo} (no es materia prima): no descuenta stock.`,
  aviso_factura: "Tiene factura.",
  // La salida
  supera: (queda: number) => `Supera lo que queda (${tTxt(queda)} t).`,
  confirmar_supera: "¿Salió igual? Queda marcado y administración tiene que ampliar la NP.",
  observaciones: (numero: string, cliente: string | null) => `Venta ${numero}${cliente ? ` · ${cliente}` : ""}`,
  salida_ok: (detalle: string, numero: string) => `Salida registrada: ${detalle} (${numero}). Stock actualizado.`,
  sin_toneladas: "Cargá las toneladas de al menos un material.",
  toneladas_mal: (material: string) => `Las toneladas de ${material} no se entienden (ej.: 28,40).`,
  tope_camion: (material: string) => `Más de 100 t de ${material} en una salida: revisá el número.`,
  /** El traer de hormigón (Programación) con una NP de áridos (5.5). */
  es_de_aridos: "Es una NP de áridos: cargá la salida en Despacho › Despacho por árido.",
  vinculado: "Material vinculado. Buscá la NP de nuevo.",
  vinculo_repetido: "Ese artículo ya está vinculado con otro material de esta planta.",
  vinculo_reemplaza: (material: string, actual: string, nuevo: string) => `${material} ya está vinculado con ${actual}. ¿Lo cambiás por ${nuevo}?`,
  vinculo_en_otro: (articulo: string, otro: string, material: string) => `El artículo ${articulo} ya está vinculado con ${otro}. ¿Lo pasás a ${material}? ${otro} queda sin artículo.`,
  vinculo_mismo_material: "Elegí un material distinto para cada artículo.",
  anulada: (sinDevolver: string[]) =>
    sinDevolver.length ? `Salida anulada. No se devolvió stock de ${sinDevolver.join(", ")}: hubo un recuento después de la salida.` : "Salida anulada: el stock volvió.",
} as const

/** Claves de `claveMaterial` que son áridos (arena y piedra). */
export const CLAVES_ARIDO = new Set(["arena_fina", "arena_0_6", "piedra_6_12", "piedra_6_20", "piedra_10_30", "piedra"])
/** Tipos de `materials.tipo` que se pueden vincular con un artículo de áridos. */
export const TIPOS_ARIDO = ["arido_fino", "arido_grueso"] as const

/** Tope de una cantidad de la NP en t: más es casi seguro que vino en kg (no se entiende). */
export const MAX_T_NP = 2000
/** Tope por renglón de una salida (un camión), contra errores de tipeo. Lo mismo controla la base. */
export const MAX_T_SALIDA = 100

/** Material de la planta, como lo usa el traer. */
export type MaterialPlanta = { id: string; name: string; tipo: string | null; zomatik_articulo_codigo: number | null }

/** Lo leído de la NP (`leerNpParaTraer` con `conPrecio`): cada renglón puede traer el `costo` (neto por t). */
export type NpLeidaArido = Omit<NpLeidaTraer, "renglones"> & {
  renglones: (NpLeidaTraer["renglones"][number] & { precio?: number | null })[]
}

export type RenglonArido = {
  articuloCodigo: number; articuloNombre: string; material_id: string; material: string; toneladas: number; precio_t: number | null
}
/** Un artículo de áridos de la NP sin material vinculado en la planta, con el material sugerido (por el nombre). */
export type SinVincular = { articuloCodigo: number; articuloNombre: string; materialSugeridoId: string | null }

export type EvaluacionArido =
  | { ok: true; renglones: RenglonArido[]; otros: string[]; avisos: string[]; proyecto: number | null; comprobante: "15" | "16" }
  | { ok: false; motivo: MotivoArido; error: string; sinVincular?: SinVincular[] }

const plano = (s: unknown) => String(s ?? "").trim()
const nombreDe = (r: { codigoArticulo: string; nombreArticulo: string }) => plano(r.nombreArticulo) || plano(r.codigoArticulo)

/** El precio leído, si es un número razonable (≥ 0); si no, null. */
const precioLeido = (n: unknown): number | null => (typeof n === "number" && Number.isFinite(n) && n >= 0 && n < 100_000_000 ? n : null)

/**
 * Los controles de una NP leída antes de registrarla como NP de áridos (5.3), en este orden: con la marca del sistema →
 * anulada → inactiva → sin autorizar → con hormigón → sin vincular / sin materiales → renglón doble → sin cantidad (o
 * más de 2.000 t: no se entiende). Los renglones que no son ni hormigón ni árido (flete, servicio) van en `otros`. Los
 * comprobantes son aviso, no rechazo. `articulosHormigon`: los códigos de artículo de las fórmulas (de cualquier planta).
 */
export function evaluarNpArido(
  e: NpLeidaArido,
  ctx: { materiales: MaterialPlanta[]; plantaNombre: string; articulosHormigon: Set<string> | string[] },
): EvaluacionArido {
  const no = (motivo: MotivoArido, error: string, extra: { sinVincular?: SinVincular[] } = {}): EvaluacionArido => ({ ok: false, motivo, error, ...extra })
  const { fila, campos, renglones, comprobantes } = e
  if (campos.marcaSistema) return no("del_sistema", MSJ_TRAER.del_sistema)
  if (/^(ANU|ANULADA)$/i.test(fila.estado || "")) return no("anulada", MSJ_TRAER.anulada)
  if (plano(campos.estado) !== "1") return no("inactiva", MSJ_TRAER.inactiva)
  if (!fila.autorizacion || fila.autorizacion.porAutorizar || !fila.autorizacion.conRemito) return no("sin_autorizar", MSJ_TRAER.sin_autorizar)

  const hormigon = new Set([...ctx.articulosHormigon].map((x) => plano(x)))
  const conHormigon = renglones.find((r) => hormigon.has(plano(r.codigoArticulo)))
  if (conHormigon) return no("tiene_hormigon", MSJ_ARIDOS.tiene_hormigon(nombreDe(conHormigon)))

  const porCodigo = new Map(ctx.materiales.filter((m) => m.zomatik_articulo_codigo).map((m) => [String(m.zomatik_articulo_codigo), m]))
  const vinculados: { r: NpLeidaArido["renglones"][number]; m: MaterialPlanta }[] = []
  const faltan: SinVincular[] = []
  const otros: string[] = []
  for (const r of renglones) {
    const m = porCodigo.get(plano(r.codigoArticulo))
    if (m) {
      vinculados.push({ r, m })
      continue
    }
    const clave = materialZomatik(r.nombreArticulo, r.codigoArticulo)
    if (clave && CLAVES_ARIDO.has(clave)) {
      const sugerido = ctx.materiales.find((x) => (TIPOS_ARIDO as readonly string[]).includes(String(x.tipo)) && claveMaterial(x.name) === clave)
      faltan.push({ articuloCodigo: Number(plano(r.codigoArticulo)) || 0, articuloNombre: nombreDe(r), materialSugeridoId: sugerido?.id ?? null })
    } else otros.push(nombreDe(r))
  }
  if (faltan.length) return no("sin_vincular", MSJ_ARIDOS.sin_vincular(faltan.map((f) => f.articuloNombre).join(", "), ctx.plantaNombre), { sinVincular: faltan })
  if (!vinculados.length) return no("sin_materiales", MSJ_ARIDOS.sin_materiales)

  const vistos = new Set<string>()
  for (const { r } of vinculados) {
    const c = plano(r.codigoArticulo)
    if (vistos.has(c)) return no("renglon_doble", MSJ_ARIDOS.renglon_doble(nombreDe(r)))
    vistos.add(c)
  }
  for (const { r } of vinculados) {
    if (r.cantidad === null || r.cantidad === undefined || !(r.cantidad > 0)) return no("sin_cantidad", MSJ_ARIDOS.sin_cantidad(nombreDe(r)))
    if (r.cantidad >= MAX_T_NP) return no("no_se_entiende", MSJ_ARIDOS.demasiadas_t(nombreDe(r)))
  }
  const comprobante = campos.comprobante === "15" || campos.comprobante === "16" ? campos.comprobante : null
  if (!comprobante) return no("no_se_entiende", MSJ_TRAER.no_se_entiende)

  const proyecto = Number(campos.proyecto) > 0 ? Number(campos.proyecto) : null
  const avisos = [
    ...(proyecto ? [MSJ_ARIDOS.aviso_proyecto] : []),
    ...(!comprobantes ? [MSJ_ARIDOS.aviso_comprobantes] : comprobantes.remitos.length ? [MSJ_ARIDOS.aviso_remitos(comprobantes.remitos.map((x) => x.numero))] : []),
    ...otros.map((o) => MSJ_ARIDOS.aviso_otro(o)),
    ...(comprobantes?.facturas.length ? [MSJ_ARIDOS.aviso_factura] : []),
  ]
  return {
    ok: true,
    renglones: vinculados.map(({ r, m }) => ({
      articuloCodigo: Number(plano(r.codigoArticulo)), articuloNombre: nombreDe(r), material_id: m.id, material: m.name,
      toneladas: Math.round(Number(r.cantidad) * 1000) / 1000, precio_t: precioLeido(r.precio),
    })),
    otros,
    avisos,
    proyecto,
    comprobante,
  }
}

/** t → kg (lo pesado), con 2 decimales. */
export function kgDeToneladas(t: number): number {
  return Math.round(Number(t) * 1000 * 100) / 100
}

/** Lo que queda de un renglón: las t de la NP menos las salidas no anuladas (en kg). Puede dar negativo (D11). */
export function queda(renglon: { toneladas: number }, salidas: { kg: number; anulada?: boolean | null }[]): number {
  const salio = salidas.filter((s) => !s.anulada).reduce((a, s) => a + Number(s.kg || 0), 0) / 1000
  return Math.round((Number(renglon.toneladas) - salio) * 1000) / 1000
}

/** ¿Estas toneladas superan lo que queda? (con 1 kg de tolerancia, como la base) */
export function superaQueda(t: number, quedaT: number): boolean {
  return Number(t) > Number(quedaT) + 0.001
}

/**
 * Las toneladas tipeadas ("28,40", "28.4", "28"): número con 2 decimales; vacío = null (el renglón no sale); lo que no
 * se entiende o es ≤ 0 = NaN.
 */
export function toneladasTipeadas(s: unknown): number | null {
  const t = String(s ?? "").trim()
  if (!t) return null
  if (!/^\d+([.,]\d+)?$/.test(t)) return NaN
  const n = Number(t.replace(",", "."))
  if (!Number.isFinite(n) || n <= 0) return NaN
  return Math.round(n * 100) / 100
}

/** El código de artículo conocido (`CODIGOS_ARTICULO`) para el nombre de un material, o null. */
export function sugerenciaArticulo(nombreMaterial: unknown): number | null {
  const clave = claveMaterial(nombreMaterial)
  if (!clave) return null
  const c = Object.entries(CODIGOS_ARTICULO).find(([, v]) => v === clave)
  return c ? Number(c[0]) : null
}

/**
 * ¿La NP es de áridos para el traer de hormigón (5.5)? Tiene al menos un renglón de árido (vinculado con un material de
 * la planta, o un artículo de áridos conocido de `CODIGOS_ARTICULO`) y ninguno de hormigón (artículo de una fórmula).
 * Los demás renglones (flete, servicio) no cambian nada.
 */
export function esNpDeAridos(
  renglones: { codigoArticulo: string }[],
  o: { vinculados: (number | string)[]; hormigon: (number | string)[] },
): boolean {
  const v = new Set(o.vinculados.map((x) => plano(x)))
  const h = new Set(o.hormigon.map((x) => plano(x)))
  const esArido = (c: string) => v.has(c) || CLAVES_ARIDO.has(CODIGOS_ARTICULO[c] ?? "")
  const cs = renglones.map((r) => plano(r.codigoArticulo))
  return cs.some(esArido) && !cs.some((c) => h.has(c))
}

/** ¿Algún material elegido para dos artículos de la misma NP? (un material, un artículo) */
export function materialRepetido(eleccion: Record<string | number, string>): boolean {
  const ids = Object.values(eleccion).filter(Boolean)
  return new Set(ids).size !== ids.length
}

/** ¿El error es porque falta la migración de las NP de áridos? (las rutas responden "falta la migración" en vez de romper) */
export const faltaMigracionAridos = (e: unknown) =>
  /\b(zomatik_np_arido\w*|aridos_activo|remitir_aridos_activo|registrar_salida_arido|anular_salida_arido|anulada_at|zomatik_articulo_codigo)\b/i.test(
    String((e as { message?: string } | null)?.message || ""),
  ) && /does not exist|could not find|schema cache|no existe/i.test(String((e as { message?: string } | null)?.message || ""))
