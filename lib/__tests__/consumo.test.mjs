// Pruebas de los informes de consumo (lib/super.ts, lib/consumo/consumo.ts y lib/consumo/consumo-cliente.ts), spec
// docs/specs/2026-12-28-consumo-aditivos.md, fase 1. Sin base ni red: las filas imitan lo que devuelve consumo_materiales.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as S from "../super.ts"
import * as C from "../consumo/consumo.ts"
import { cargarConsumo, faltaFuncionConsumo, parametrosConsumo } from "../consumo/consumo-cliente.ts"

/** Una fila como la de la base (números como texto a propósito, como puede venir de PostgREST). */
const fila = (o) => ({
  grupo: "2026-09", etiqueta: "2026-09", periodo: "2026-09-01", m3: "100", despachos: 12, agua_extra_l: "40",
  material: null, unidad: null, clase: null, cantidad: 0, cantidad_seca: null, m3_con: 0, despachos_con: 0,
  referencia: null, super_sugerido: null, super_real: null, despachos_con_real: 0,
  despachos_pedido_con_super: 0, despachos_super_sin_cargar: 0, ...o,
})

// ---------------------------------------------------------------------------
// lib/super.ts
// ---------------------------------------------------------------------------

test("super: 33S y Superfluidificante (obra) son super; el 90E no", () => {
  assert.equal(S.esSuper("Sikament 33S"), true)
  assert.equal(S.esSuper({ name: "Superfluidificante (obra)" }), true)
  assert.equal(S.esSuper({ name: "Sikament 90E" }), false)
  assert.equal(S.esSuper({ name: "Cemento CPC40" }), false)
  assert.equal(S.esSuper({ name: "Material X", es_super: true }), true) // fase 2: la marca manda
  assert.equal(S.esSuper(null), false)
})

test("super: kg ÷ 1,18 = litros; lo que está en litros queda igual", () => {
  assert.equal(S.DENSIDAD_SUPER_KG_L, 1.18)
  assert.equal(S.aUnidadSuper(1.18, "kg"), 1)
  assert.ok(Math.abs(S.aUnidadSuper(11.8, "Kg") - 10) < 1e-9)
  assert.equal(S.aUnidadSuper(8, "L"), 8)
  assert.equal(S.aUnidadSuper("8", "lts"), 8)
  assert.equal(S.aUnidadSuper("x", "kg"), 0)
})

test("super: 33S antes del 04/11/2026 = teórico; de obra o después = real", () => {
  assert.equal(S.claseSuper("Sikament 33S", "2026-11-03"), "super_teorico")
  assert.equal(S.claseSuper("sikament  33 s", "2026-11-03"), "super_teorico") // mayúsculas y espacios como en SQL (~*)
  assert.equal(S.claseSuper("Sikament 33S", "2026-11-04"), "super_real")
  assert.equal(S.claseSuper("Superfluidificante (obra)", "2026-09-10"), "super_real")
})

test("super: el nombre se reconoce igual que en SQL ('^\\s*(sikament\\s*33|superfluidificante)', sin mayúsculas)", () => {
  assert.equal(S.NOMBRE_ES_SUPER.source, "^\\s*(sikament\\s*33|superfluidificante)")
  assert.equal(S.NOMBRE_ES_SUPER.flags, "i")
  assert.equal(S.NOMBRE_33S.source, "^\\s*sikament\\s*33")
  for (const n of ["Sikament 33S", " SIKAMENT33", "Superfluidificante (obra)"]) assert.equal(S.esSuper(n), true, n)
  for (const n of ["Sikament 90E", "Sika 33", "Aditivo superfluidificante"]) assert.equal(S.esSuper(n), false, n)
})

test("super: sugerencia = dosis × m³; sin dosis, null", () => {
  assert.equal(S.sugerenciaSuper(0.8, 24), 19.2)
  assert.equal(S.sugerenciaSuper("0.8", 8), 6.4)
  assert.equal(S.sugerenciaSuper(null, 8), null)
  assert.equal(S.sugerenciaSuper(0, 8), null)
  assert.equal(S.sugerenciaSuper(0.8, 0), 0)
})

test("super: día argentino de un despacho de las 22 h (no el de UTC)", () => {
  assert.equal(S.diaAR("2026-11-04T01:30:00Z"), "2026-11-03")
  assert.equal(S.diaAR("2026-11-04T03:00:00Z"), "2026-11-04")
})

test("super de los materiales de un despacho: real y teórico separados, en litros; el 90E no entra", () => {
  const mats = [
    { quantity: 11.8, materials: { name: "Sikament 33S", unit: "kg" } },
    { quantity: 5, materials: { name: "Superfluidificante (obra)", unit: "L" } },
    { quantity: 20, materials: { name: "Sikament 90E", unit: "kg" } },
  ]
  assert.deepEqual(S.superDeMateriales(mats, "2026-10-01"), { real: 5, teorico: 10 })
  assert.deepEqual(S.superDeMateriales(mats, "2026-11-10"), { real: 15, teorico: 0 })
  // Las filas de replanteo no cuentan (como en consumo_materiales)
  assert.deepEqual(S.superDeMateriales([...mats, { quantity: 3, es_replanteo: true, materials: { name: "Superfluidificante (obra)", unit: "L" } }], "2026-11-10"), { real: 15, teorico: 0 })
})

// ---------------------------------------------------------------------------
// Agrupado y por m³
// ---------------------------------------------------------------------------

const septiembre = [
  fila({ material: "Super (33S)", unidad: "L", clase: "super_real", cantidad: 70, m3_con: 96, despachos_con: 12 }),
  fila({ material: "Super (33S)", unidad: "L", clase: "super_teorico", cantidad: 640, m3_con: 100, despachos_con: 12 }),
  fila({ material: "Sikament 90E", unidad: "kg", clase: "material", cantidad: 210, cantidad_seca: 210, m3_con: 100, despachos_con: 12, referencia: 2.1 }),
  fila({ material: "Arena Fina", unidad: "kg", clase: "material", cantidad: 80000, cantidad_seca: 75000, m3_con: 100, despachos_con: 12, referencia: 750 }),
  fila({ material: "Agua", unidad: "L", clase: "material", cantidad: 17000, m3_con: 100, despachos_con: 12, referencia: 170 }),
]
const octubre = [
  fila({ grupo: "2026-10", etiqueta: "2026-10", periodo: "2026-10-01", m3: 200, despachos: 25, agua_extra_l: 0, material: "Super (33S)", unidad: "L", clase: "super_real", cantidad: 57, m3_con: 80, despachos_con: 10 }),
  fila({ grupo: "2026-10", etiqueta: "2026-10", periodo: "2026-10-01", m3: 200, despachos: 25, agua_extra_l: 0, material: "Sikament 90E", unidad: "kg", clase: "material", cantidad: 400, m3_con: 200, despachos_con: 25, referencia: 2 }),
]
// Diciembre: un mes con despachos y ninguna fila de super (material null no; tiene 90E) y un mes sin materiales
const diciembre = [fila({ grupo: "2026-12", etiqueta: "2026-12", periodo: "2026-12-01", m3: 50, despachos: 6, agua_extra_l: 0 })]

test("normalizar: números que vienen como texto y cantidad seca vacía = cantidad", () => {
  const [f] = C.normalizarFilas([fila({ material: "Agua", unidad: "L", clase: "material", cantidad: "17000" })])
  assert.equal(f.m3, 100)
  assert.equal(f.cantidad, 17000)
  assert.equal(f.cantidad_seca, 17000)
  assert.equal(f.referencia, null)
})

test("tabla por mes, super: real y teórico en columnas separadas, nunca sumados; por m³ sobre los camiones con super", () => {
  const filas = C.normalizarFilas([...septiembre, ...octubre, ...diciembre])
  const { filas: t, total } = C.tablaPorGrupo(filas, C.CLAVE_SUPER)
  assert.equal(t.length, 3) // diciembre sale aunque no tenga super
  const sep = t.find((f) => f.grupo === "2026-09")
  assert.equal(sep.cantidad, 70)
  assert.equal(sep.teorico, 640)
  assert.equal(sep.despachosCon, 12)
  assert.equal(sep.m3Con, 96)
  assert.ok(Math.abs(sep.porM3 - 70 / 96) < 1e-9)
  assert.equal(sep.referencia, null)
  const dic = t.find((f) => f.grupo === "2026-12")
  assert.equal(dic.cantidad, 0)
  assert.equal(dic.porM3, null) // sin camiones con super no se divide por cero
  assert.equal(total.cantidad, 127)
  assert.equal(total.teorico, 640)
  assert.equal(total.m3, 350) // Σ m³ de los grupos = total
  assert.equal(total.despachosCon, 22)
  assert.ok(Math.abs(total.porM3 - 127 / 176) < 1e-9)
})

test("tabla por mes, 90E: material propio en kg, por m³ sobre todos los m³, con la referencia de la fórmula", () => {
  const filas = C.normalizarFilas([...septiembre, ...octubre, ...diciembre])
  const { filas: t, total } = C.tablaPorGrupo(filas, "sikament 90e|kg")
  const sep = t.find((f) => f.grupo === "2026-09")
  assert.equal(sep.cantidad, 210)
  assert.equal(sep.porM3, 2.1)
  assert.equal(sep.referencia, 2.1)
  assert.equal(sep.teorico, 0)
  assert.equal(total.cantidad, 610)
  assert.ok(Math.abs(total.porM3 - 610 / 350) < 1e-9)
  // referencia total: ponderada por m³ (diciembre sin referencia cuenta sus m³)
  assert.ok(Math.abs(total.referencia - (2.1 * 100 + 2 * 200) / 350) < 1e-9)
})

test("arena: por m³ en seco (como la fórmula); el total es lo descontado (húmedo)", () => {
  const { filas: t } = C.tablaPorGrupo(C.normalizarFilas(septiembre), "arena fina|kg")
  assert.equal(t[0].cantidad, 80000)
  assert.equal(t[0].porM3, 750)
})

test("fuera del super no se mezclan unidades: mismo nombre en kg y en L son dos materiales", () => {
  const filas = C.normalizarFilas([
    fila({ material: "Aditivo X", unidad: "kg", clase: "material", cantidad: 10 }),
    fila({ material: "Aditivo X", unidad: "L", clase: "material", cantidad: 5 }),
  ])
  const mats = C.materialesDisponibles(filas, false)
  assert.equal(mats.length, 2)
  assert.equal(C.tablaPorGrupo(filas, "aditivo x|kg").total.cantidad, 10)
  assert.equal(C.tablaPorGrupo(filas, "aditivo x|l").total.cantidad, 5)
})

test("materiales disponibles: el super siempre primero; después por tipo (aditivos, cemento, áridos, agua, fibra)", () => {
  const filas = C.normalizarFilas([
    fila({ material: "Fibra", unidad: "kg", clase: "material" }),
    fila({ material: "Piedra 6/20", unidad: "kg", clase: "material" }),
    fila({ material: "Cemento CPC40", unidad: "kg", clase: "material" }),
    fila({ material: "Sikament 90E", unidad: "kg", clase: "material" }),
    fila({ material: "Agua", unidad: "L", clase: "material" }),
  ])
  assert.deepEqual(C.materialesDisponibles(filas).map((m) => m.nombre), ["Super (33S)", "Sikament 90E", "Cemento CPC40", "Piedra 6/20", "Agua", "Fibra"])
  assert.equal(C.materialesDisponibles(filas)[0].unidad, "L")
  assert.equal(C.materialesDisponibles(filas, false)[0].nombre, "Sikament 90E")
})

test("grupo sin material: sale con los m³ y en 0, y no aparece como material", () => {
  const filas = C.normalizarFilas(diciembre)
  assert.deepEqual(C.materialesDisponibles(filas, false), [])
  const { filas: t } = C.tablaPorGrupo(filas, "sikament 90e|kg")
  assert.equal(t.length, 1)
  assert.equal(t[0].m3, 50)
  assert.equal(t[0].cantidad, 0)
})

test("porM3 con 0 m³ (o sin dato) da null", () => {
  assert.equal(C.porM3(10, 0), null)
  assert.equal(C.porM3(10, null), null)
  assert.equal(C.porM3(10, 4), 2.5)
})

test("camiones con super y sin cargar: por grupo, sumados en el total; solo en el super", () => {
  const filas = C.normalizarFilas([
    fila({ grupo: "2026-12", etiqueta: "2026-12", periodo: "2026-12-01", material: "Super (33S)", unidad: "L", clase: "super_real", cantidad: 10, m3_con: 16, despachos_con: 2, despachos_pedido_con_super: "5", despachos_super_sin_cargar: "2" }),
    fila({ grupo: "2026-12", etiqueta: "2026-12", periodo: "2026-12-01", material: "Sikament 90E", unidad: "kg", clase: "material", cantidad: 50, despachos_pedido_con_super: 5, despachos_super_sin_cargar: 2 }),
    fila({ grupo: "2026-11", etiqueta: "2026-11", periodo: "2026-11-01", material: null, despachos_pedido_con_super: 1, despachos_super_sin_cargar: 1 }),
  ])
  assert.equal(filas[0].despachos_pedido_con_super, 5)
  const t = C.tablaPorGrupo(filas, C.CLAVE_SUPER)
  assert.equal(t.total.pedidoConSuper, 6)
  assert.equal(t.total.sinCargar, 3)
  assert.equal(t.filas.find((f) => f.grupo === "2026-12").sinCargar, 2)
  const e = C.tablaPorGrupo(filas, C.claveMaterial("Sikament 90E", "kg"))
  assert.equal(e.total.pedidoConSuper, 0)
  // Sin la migración 202612281300 (columnas que no vienen): 0
  assert.equal(C.normalizarFilas([{ grupo: "x", m3: 1 }])[0].despachos_super_sin_cargar, 0)
  // Excel: las dos columnas nuevas
  const row = C.filasExcel(filas, "Mes", "mes")[0]
  assert.equal(row["Camiones con pedido con super"], 5)
  assert.equal(row["Camiones con super sin cargar"], 2)
})

test("real vs sugerido: Σ real ÷ Σ sugerido − 1 de los camiones con super cargado y dosis sugerida", () => {
  const filas = C.normalizarFilas([
    fila({ material: "Super (33S)", unidad: "L", clase: "super_real", cantidad: 8, m3_con: 8, despachos_con: 1, super_sugerido: 6.4, super_real: 8, despachos_con_real: 1 }),
  ])
  const { total } = C.tablaPorGrupo(filas, C.CLAVE_SUPER)
  assert.ok(Math.abs(total.realVsSugerido - 0.25) < 1e-9)
  assert.equal(C.textoPorcentaje(total.realVsSugerido), "+25 %")
  // sin dosis sugeridas (sin la migración 202612281300): sin dato
  assert.equal(C.tablaPorGrupo(C.normalizarFilas(septiembre), C.CLAVE_SUPER).total.realVsSugerido, null)
})

// ---------------------------------------------------------------------------
// Tendencia
// ---------------------------------------------------------------------------

test("tendencia: recta conocida (y = 2 + 0,1 x) da la pendiente y la ordenada exactas", () => {
  const t = C.tendencia([0, 10, 20, 30].map((x) => ({ x, y: 2 + 0.1 * x })), "kg/m³")
  assert.ok(Math.abs(t.pendiente - 0.1) < 1e-12)
  assert.ok(Math.abs(t.ordenada - 2) < 1e-12)
  assert.ok(Math.abs(t.porMes - 3) < 1e-9)
  assert.equal(t.sentido, "sube")
  assert.equal(t.texto, "sube 3 kg/m³ por mes")
  assert.ok(Math.abs(C.valorTendencia(t, 40) - 6) < 1e-9)
})

test("tendencia: plana → estable; cambio menor al 2 % por mes → estable; baja", () => {
  assert.equal(C.tendencia([0, 30, 60].map((x) => ({ x, y: 330 }))).texto, "estable")
  assert.equal(C.tendencia([0, 30, 60].map((x) => ({ x, y: 330 + x / 30 }))).sentido, "estable") // 1 por mes de 330
  const b = C.tendencia([0, 30, 60].map((x) => ({ x, y: 1 - x / 300 })), "L/m³")
  assert.equal(b.sentido, "baja")
  assert.equal(b.texto, "baja 0,1 L/m³ por mes")
})

test("tendencia: menos de 3 puntos (o sin datos, o el mismo día) → sin línea", () => {
  assert.equal(C.tendencia([{ x: 0, y: 1 }, { x: 30, y: 2 }]), null)
  assert.equal(C.tendencia([{ x: 0, y: 1 }, { x: 30, y: null }, { x: 60, y: 2 }]), null)
  assert.equal(C.tendencia([{ x: 5, y: 1 }, { x: 5, y: 2 }, { x: 5, y: 3 }]), null)
})

test("en el tiempo: puntos ordenados por fecha, con etiqueta, por m³ y tendencia", () => {
  const filas = C.normalizarFilas([...octubre, ...septiembre, ...diciembre])
  const { puntos, tendencia: t } = C.seriesEnElTiempo(filas, "sikament 90e|kg", "mes", "kg")
  assert.deepEqual(puntos.map((p) => p.etiqueta), ["sep/26", "oct/26", "dic/26"])
  assert.equal(puntos[0].porM3, 2.1)
  assert.equal(puntos[2].porM3, 0) // diciembre: hubo m³ y no 90E
  assert.ok(t) // 3 puntos: hay línea
  assert.ok(puntos.every((p) => p.tendencia != null))
  // El super en el tiempo: el teórico va aparte en cada punto
  const sup = C.seriesEnElTiempo(filas, C.CLAVE_SUPER, "mes", "L")
  assert.equal(sup.puntos[0].cantidad, 70)
  assert.equal(sup.puntos[0].teorico, 640)
  assert.equal(sup.puntos[2].porM3, null)
})

test("resumen por material (diálogo de la obra): por m³, referencia, agua extra y tendencia", () => {
  const filas = C.normalizarFilas([...septiembre, ...octubre])
  const r = C.resumenMateriales(filas, "mes")
  assert.equal(r[0].nombre, "Super (33S)")
  assert.equal(r[0].teorico, 640)
  const agua = r.find((m) => m.nombre === "Agua")
  assert.equal(agua.porM3, 17000 / 300)
  assert.equal(agua.aguaExtraM3, 40 / 300)
  const e = r.find((m) => m.nombre === "Sikament 90E")
  assert.equal(e.tendencia, null) // 2 meses: sin línea
})

test("etiquetas y períodos", () => {
  assert.equal(C.etiquetaGrupo({ grupo: "2026-09-07", etiqueta: "x", periodo: "2026-09-07" }, "semana"), "sem. 07/09")
  assert.equal(C.etiquetaGrupo({ grupo: "2026-09-07", etiqueta: "x", periodo: "2026-09-07" }, "dia"), "07/09/26")
  assert.equal(C.etiquetaGrupo({ grupo: "id", etiqueta: "0001-123", periodo: "2026-09-07" }, "despacho"), "07/09 · 0001-123")
  assert.equal(C.etiquetaGrupo({ grupo: "id", etiqueta: "Cliente A", periodo: null }, "cliente"), "Cliente A")
  assert.deepEqual(C.rangoPeriodo("30", "2026-12-28"), { desde: "2026-11-29", hasta: "2026-12-28" })
  assert.deepEqual(C.rangoPeriodo("90", "2026-03-01"), { desde: "2025-12-02", hasta: "2026-03-01" })
  assert.deepEqual(C.rangoPeriodo("anio", "2026-12-28"), { desde: "2026-01-01", hasta: "2026-12-28" })
  assert.deepEqual(C.rangoPeriodo("junio", "2026-12-28"), { desde: "2026-06-01", hasta: "2026-12-28" })
  assert.deepEqual(C.rangoPeriodo("elegir", "2026-12-28", { desde: "2026-10-01", hasta: "2026-09-01" }), { desde: "2026-09-01", hasta: "2026-10-01" })
})

test("ordenar tabla por columna, con los vacíos al final", () => {
  const filas = [{ n: "B", v: 2 }, { n: "A", v: null }, { n: "C", v: 5 }]
  assert.deepEqual(C.ordenarTabla(filas, "v", true).map((f) => f.n), ["B", "C", "A"])
  assert.deepEqual(C.ordenarTabla(filas, "v", false).map((f) => f.n), ["C", "B", "A"])
  assert.deepEqual(C.ordenarTabla(filas, "n", true).map((f) => f.n), ["A", "B", "C"])
})

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

test("Excel: cada fila con su unidad; super real y teórico en filas distintas; el grupo sin material igual sale", () => {
  const rows = C.filasExcel(C.normalizarFilas([...septiembre, ...diciembre]), "Mes", "mes")
  assert.equal(rows.length, 6)
  const real = rows.find((r) => r.Clase === "real (cargado)")
  const teo = rows.find((r) => r.Clase === "teórico (fórmula hasta 03/11)")
  assert.equal(real.Unidad, "L")
  assert.equal(real.Cantidad, 70)
  assert.equal(teo.Cantidad, 640)
  assert.equal(real["Por m³ sobre"], "m³ con super")
  const e = rows.find((r) => r.Material === "Sikament 90E")
  assert.equal(e.Unidad, "kg")
  assert.equal(e["Por m³"], 2.1)
  assert.equal(e["Fórmula hoy por m³"], 2.1)
  const dic = rows.find((r) => r.Mes === "dic/26")
  assert.equal(dic.Material, "")
  assert.equal(dic["m³ del grupo"], 50)
  assert.ok("Super sugerido (L)" in dic && "Super real cargado (L)" in dic)
})

// ---------------------------------------------------------------------------
// Historial: lo filtrado
// ---------------------------------------------------------------------------

test("lo filtrado del Historial: sin pruebas ni por árido; super real aparte del teórico; fibra", () => {
  const ds = [
    { quantity_m3: 8, fecha: "2026-12-10T12:00:00Z", fiber_kg: 6.4, materiales: [{ quantity: 6, materials: { name: "Superfluidificante (obra)", unit: "L" } }] },
    { quantity_m3: "7.5", fecha: "2026-10-10T12:00:00Z", materiales: [{ quantity: 11.8, materials: { name: "Sikament 33S", unit: "kg" } }, { quantity: 15, materials: { name: "Sikament 90E", unit: "kg" } }] },
    { quantity_m3: 8, fecha: "2026-12-11T12:00:00Z", is_test_dispatch: true, fiber_kg: 3, materiales: [{ quantity: 4, materials: { name: "Superfluidificante (obra)", unit: "L" } }] },
    // 0 m³ (como el informe: afuera) y replanteo (no suma super)
    { quantity_m3: 0, fecha: "2026-12-12T12:00:00Z", fiber_kg: 2, materiales: [{ quantity: 4, materials: { name: "Superfluidificante (obra)", unit: "L" } }] },
    { quantity_m3: 2, fecha: "2026-12-12T12:00:00Z", materiales: [{ quantity: 9, es_replanteo: true, materials: { name: "Superfluidificante (obra)", unit: "L" } }] },
  ]
  const s = C.sumarFiltrado(ds)
  assert.deepEqual(s, { camiones: 3, m3: 17.5, pruebas: 1, sinM3: 1, superL: 6, camionesSuper: 1, superTeoricoL: 10, fibraKg: 6.4 })
  assert.equal(C.textoFiltrado(s), "Lo filtrado: 3 camiones · 17,5 m³ · Super 6 L en 1 camión · Fibra 6,4 kg")
  assert.equal(C.textoFiltrado(C.sumarFiltrado([])), "Lo filtrado: 0 camiones · 0 m³ · Sin super cargado")
})

// ---------------------------------------------------------------------------
// Lectura (consumo-cliente)
// ---------------------------------------------------------------------------

/** Cliente de Supabase falso: rpc(...).range(a, b) devuelve el trozo pedido de `filas`, o el error. */
function sbFalso(filas, error = null) {
  const llamadas = []
  return {
    llamadas,
    rpc(nombre, params) {
      return {
        range(a, b) {
          llamadas.push({ nombre, params, a, b })
          return Promise.resolve(error ? { data: null, error } : { data: filas.slice(a, b + 1), error: null })
        },
      }
    },
  }
}

test("cargarConsumo: pagina de a 1.000 hasta la última página y normaliza", async () => {
  const filas = Array.from({ length: 2300 }, (_, i) => fila({ grupo: `g${i}` }))
  const sb = sbFalso(filas)
  const r = await cargarConsumo(sb, { desde: "2026-06-01", hasta: "2026-12-28", agrupar: "despacho" })
  assert.equal(r.falta, false)
  assert.equal(r.filas.length, 2300)
  assert.equal(r.filas[0].m3, 100)
  assert.deepEqual(sb.llamadas.map((l) => [l.a, l.b]), [[0, 999], [1000, 1999], [2000, 2999]])
  assert.equal(sb.llamadas[0].nombre, "consumo_materiales")
  assert.deepEqual(sb.llamadas[0].params, { p_desde: "2026-06-01", p_hasta: "2026-12-28", p_plantas: null, p_cliente: null, p_obra: null, p_formula: null, p_materiales: null, p_agrupar: "despacho" })
})

test("cargarConsumo: sin la función en la base → { falta: true }; otro error se tira", async () => {
  assert.deepEqual(await cargarConsumo(sbFalso([], { code: "PGRST202", message: "Could not find the function public.consumo_materiales" }), { desde: "2026-06-01", hasta: "2026-12-28", agrupar: "mes" }), { falta: true })
  assert.deepEqual(await cargarConsumo(sbFalso([], { code: "42883", message: "function does not exist" }), { desde: "2026-06-01", hasta: "2026-12-28", agrupar: "mes" }), { falta: true })
  await assert.rejects(cargarConsumo(sbFalso([], { code: "P0001", message: "No se puede agrupar por" }), { desde: "2026-06-01", hasta: "2026-12-28", agrupar: "mes" }))
  assert.equal(faltaFuncionConsumo({ code: "PGRST116" }), false)
})

test("parámetros: plantas, cliente, obra y materiales vacíos van como null", () => {
  const p = parametrosConsumo({ desde: "2026-06-01", hasta: "2026-06-30", plantas: [], cliente: "", materiales: [], agrupar: "obra" })
  assert.equal(p.p_plantas, null)
  assert.equal(p.p_cliente, null)
  assert.equal(p.p_materiales, null)
  assert.deepEqual(parametrosConsumo({ desde: "a", hasta: "b", plantas: ["x"], materiales: ["Super (33S)"], agrupar: "mes" }).p_plantas, ["x"])
})
