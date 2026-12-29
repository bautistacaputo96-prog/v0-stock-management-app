// Pruebas del super en la programación y en el historial (lib/super.ts y lib/super-cliente.ts), spec
// docs/specs/2026-12-28-super-programacion.md (sección 6). Sin base ni red.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as S from "../super.ts"
import { cargarDosisSuper, hayColumna } from "../super-cliente.ts"

// ---------------------------------------------------------------------------
// 1. Sugerido
// ---------------------------------------------------------------------------

test("sugeridoL: 0,80 × 8 = 6,4; dosis nula → null; redondeo a 0,1 L; sin m³ → 0", () => {
  assert.equal(S.sugeridoL(0.8, 8), 6.4)
  assert.equal(S.sugeridoL("0,8", 24), 19.2)
  assert.equal(S.sugeridoL(0.83, 7.5), 6.2) // 6,225 → 6,2
  assert.equal(S.sugeridoL(0.85, 7.5), 6.4) // 6,375 → 6,4
  assert.equal(S.sugeridoL(null, 8), null)
  assert.equal(S.sugeridoL("", 8), null)
  assert.equal(S.sugeridoL(0, 8), null)
  assert.equal(S.sugeridoL(0.8, 0), 0)
})

test("textos del sugerido: pedido (con camión) y camión", () => {
  assert.equal(S.textoSugeridoPedido(0.8, 24, 8), "Sugerido: 0,80 L/m³ × 24 m³ = 19,2 L · por camión de 8 m³: 6,4 L")
  assert.equal(S.textoSugeridoPedido(null, 24, 8), null)
  assert.equal(S.textoSugeridoCamion(0.8, 8), "sugerido 6,4 L (0,80 L/m³ × 8 m³)")
  assert.equal(S.textoSugeridoCamion(null, 8), null)
  assert.equal(S.MSJ_SUPER.sinDosis("H30 X"), "La fórmula H30 X no tiene super sugerido. Se carga lo agregado en el historial.")
})

// ---------------------------------------------------------------------------
// 2. Estado del camión
// ---------------------------------------------------------------------------

test("estadoSuper: cargado / falta / sin_super / no_va", () => {
  assert.equal(S.estadoSuper({ conSuper: true, litros: 5 }), "cargado")
  assert.equal(S.estadoSuper({ conSuper: true, litros: null }), "falta")
  assert.equal(S.estadoSuper({ conSuper: true, litros: 0, sinSuper: true }), "sin_super")
  assert.equal(S.estadoSuper({ conSuper: false, litros: 0 }), "no_va")
  assert.equal(S.estadoSuper({ conSuper: false, litros: "5" }), "cargado") // los 25 remitos viejos: pedido sin super, con litros
  assert.equal(S.estadoSuper({}), "no_va") // sin la migración (columnas undefined)
})

test("filtro del Historial: «Con super» = pedido con super o con litros; «Falta cargar» = solo los que faltan", () => {
  const falta = { conSuper: true, litros: null }
  const cargadoViejo = { conSuper: false, litros: 5 }
  const sin = { conSuper: true, litros: 0, sinSuper: true }
  const noVa = { conSuper: false, litros: 0 }
  assert.deepEqual([falta, cargadoViejo, sin, noVa].map((x) => S.pasaFiltroSuper("con", x)), [true, true, true, false])
  assert.deepEqual([falta, cargadoViejo, sin, noVa].map((x) => S.pasaFiltroSuper("falta", x)), [true, false, false, false])
  assert.deepEqual([falta, cargadoViejo, sin, noVa].map((x) => S.pasaFiltroSuper("todos", x)), [true, true, true, true])
})

// ---------------------------------------------------------------------------
// 3. Topes (D5)
// ---------------------------------------------------------------------------

test("validarLitros: > 3 L/m³ frena; ±50 % del sugerido avisa; sin sugerido no avisa; 0 no frena", () => {
  // 30 L en 8 m³ = 3,75 L/m³: frena
  const r = S.validarLitros(30, 8, 6.4)
  assert.ok(r.frena && r.frena.includes("3,75 L/m³") && r.frena.includes("1,5"))
  // 24 L en 8 m³ = 3 L/m³ justo: no frena (avisa: +275 %)
  assert.equal(S.validarLitros(24, 8, null).frena, undefined)
  // 10 L con sugerido 6,4 (+56 %): avisa y deja guardar
  const a = S.validarLitros("10", 8, 6.4)
  assert.equal(a.frena, undefined)
  assert.ok(a.aviso && a.aviso.startsWith("¿Seguro?") && a.aviso.includes("+56 %"))
  // 3 L con 6,4 (−53 %): avisa
  assert.ok(S.validarLitros(3, 8, 6.4).aviso.includes("−53 %"))
  // 5 L con 6,4 (−22 %): nada
  assert.deepEqual(S.validarLitros(5, 8, 6.4), {})
  // sin sugerido: no avisa
  assert.deepEqual(S.validarLitros(10, 8, null), {})
  // Solo un 0 escrito quita lo cargado (no frena); vacío frena
  assert.deepEqual(S.validarLitros(0, 8, 6.4), {})
  assert.deepEqual(S.validarLitros("0", 8, 6.4), {})
  assert.equal(S.validarLitros("", 8, 6.4).frena, "Poné los litros; 0 si no se le agregó.")
  assert.equal(S.validarLitros("  ", 8, 6.4).frena, S.MSJ_SUPER.litrosVacios)
  assert.equal(S.validarLitros(null, 8, 6.4).frena, S.MSJ_SUPER.litrosVacios)
  assert.ok(Number.isNaN(S.leerLitros("")))
  // coma decimal
  assert.equal(S.leerLitros("6,4"), 6.4)
  // inválidos: frena
  assert.ok(S.validarLitros("abc", 8, 6.4).frena)
  assert.ok(S.validarLitros(-1, 8, 6.4).frena)
})

// ---------------------------------------------------------------------------
// 4. Lectura de la dosis (super-cliente)
// ---------------------------------------------------------------------------

/** Cliente falso: from().select().in() devuelve `resp` (o tira, si `tira`). */
function falso(resp, tira = false) {
  const pedidos = []
  return {
    pedidos,
    from: (t) => ({
      select: (c) => ({
        in: (col, ids) => {
          pedidos.push({ t, c, col, ids })
          if (tira) return Promise.reject(new Error("red"))
          return Promise.resolve(typeof resp === "function" ? resp(ids) : resp)
        },
        limit: () => (tira ? Promise.reject(new Error("red")) : Promise.resolve(resp)),
      }),
    }),
  }
}

test("cargarDosisSuper: devuelve la dosis de cada fórmula (null si no tiene)", async () => {
  const sb = falso({ data: [{ id: "f1", super_sugerido_m3: "0.8" }, { id: "f2", super_sugerido_m3: null }, { id: "f3", super_sugerido_m3: 0 }], error: null })
  assert.deepEqual(await cargarDosisSuper(sb, ["f1", "f2", "f3", "f1", null]), { f1: 0.8, f2: null, f3: null })
  assert.deepEqual(sb.pedidos[0].ids, ["f1", "f2", "f3"]) // sin repetidos ni nulos
  assert.deepEqual(await cargarDosisSuper(falso({ data: [], error: null }), []), {})
})

test("cargarDosisSuper: columna inexistente (42703 / PGRST204) → {}; otro error o red → {} y no rompe", async () => {
  assert.deepEqual(await cargarDosisSuper(falso({ data: null, error: { code: "42703", message: "column formulas.super_sugerido_m3 does not exist" } }), ["f1"]), {})
  assert.deepEqual(await cargarDosisSuper(falso({ data: null, error: { code: "PGRST204", message: "x" } }), ["f1"]), {})
  assert.deepEqual(await cargarDosisSuper(falso({ data: null, error: { code: "500", message: "otro" } }), ["f1"]), {})
  assert.deepEqual(await cargarDosisSuper(falso(null, true), ["f1"]), {})
})

test("cargarDosisSuper: de a 150 ids", async () => {
  const ids = Array.from({ length: 320 }, (_, i) => `f${i}`)
  const sb = falso((pedidos) => ({ data: pedidos.map((id) => ({ id, super_sugerido_m3: 1 })), error: null }))
  const r = await cargarDosisSuper(sb, ids)
  assert.equal(Object.keys(r).length, 320)
  assert.deepEqual(sb.pedidos.map((p) => p.ids.length), [150, 150, 20])
})

test("hayColumna: con error o red → false", async () => {
  assert.equal(await hayColumna(falso({ data: [], error: null }), "formulas", "super_sugerido_m3"), true)
  assert.equal(await hayColumna(falso({ data: null, error: { code: "42703" } }), "formulas", "super_sugerido_m3"), false)
  assert.equal(await hayColumna(falso(null, true), "formulas", "super_sugerido_m3"), false)
})

test("sin la migración: reintento sin la columna (como el bombeo)", () => {
  assert.equal(S.faltaColumnaSuper({ code: "PGRST204", message: "Could not find the 'con_super' column of 'scheduled_dispatches'" }), true)
  assert.equal(S.faltaColumnaSuper({ code: "42703", message: "column \"sin_super\" does not exist" }), true)
  assert.equal(S.faltaColumnaSuper({ code: "42703", message: "column \"bomba_tipo\" does not exist" }), false)
  assert.equal(S.faltaColumnaSuper({ code: "23505", message: "con_super" }), false)
  assert.equal(S.faltaColumnaSuper(null), false)
  assert.deepEqual(S.sinColumnaSuper({ a: 1, con_super: true, sin_super: false, super_sugerido_m3: 0.8 }), { a: 1 })
})

// ---------------------------------------------------------------------------
// 5. Excel del Historial: las tres columnas en los cuatro estados
// ---------------------------------------------------------------------------

test("Excel: «Va con super», «Super sugerido (L)», «Super cargado (L)»", () => {
  const cols = (x) => S.columnasExcelSuper(x)
  // cargado (pedido con super, sugerido 6,4)
  assert.deepEqual(cols({ conSuper: true, litros: 5, sugerido: 6.4 }), { "Va con super": "Sí", "Super sugerido (L)": 6.4, "Super cargado (L)": 5 })
  // falta: cargado vacío
  assert.deepEqual(cols({ conSuper: true, litros: null, sugerido: 6.4 }), { "Va con super": "Sí", "Super sugerido (L)": 6.4, "Super cargado (L)": "" })
  // no se le agregó: 0
  assert.deepEqual(cols({ conSuper: true, litros: 0, sinSuper: true, sugerido: 6.4 }), { "Va con super": "Sí", "Super sugerido (L)": 6.4, "Super cargado (L)": 0 })
  // no va: todo vacío (y "No")
  assert.deepEqual(cols({ conSuper: false, litros: null, sugerido: 6.4 }), { "Va con super": "No", "Super sugerido (L)": "", "Super cargado (L)": "" })
  // remito viejo con litros, pedido sin super
  assert.deepEqual(cols({ conSuper: false, litros: 5 }), { "Va con super": "No", "Super sugerido (L)": "", "Super cargado (L)": 5 })
  // sin la migración 202612281300 (con_super no viene): «Va con super» vacío
  assert.deepEqual(cols({ litros: 5 }), { "Va con super": "", "Super sugerido (L)": "", "Super cargado (L)": 5 })
  assert.equal(cols({ conSuper: undefined, litros: null })["Va con super"], "")
  // con super, fórmula sin dosis: sugerido vacío
  assert.equal(cols({ conSuper: true, litros: null, sugerido: null })["Super sugerido (L)"], "")
})

// ---------------------------------------------------------------------------
// 6. Prellenado (D6): lo mismo que el UPDATE de la migración
// ---------------------------------------------------------------------------

test("prellenado: litros/m³ históricos redondeados a 0,05; fuera de (0, 3] → no se toca", () => {
  // 0,93 kg/m³ de 33S ÷ 1,18 = 0,788 L/m³ → 0,80
  assert.equal(S.dosisPrellenada(0.93 / S.DENSIDAD_SUPER_KG_L), 0.8)
  assert.equal(S.dosisPrellenada(0.62), 0.6)
  assert.equal(S.dosisPrellenada(0.63), 0.65)
  assert.equal(S.dosisPrellenada(1.012), 1)
  assert.equal(S.dosisPrellenada(3), 3)
  assert.equal(S.dosisPrellenada(3.2), null) // lo frenaría el CHECK de la columna
  assert.equal(S.dosisPrellenada(0.02), null) // redondea a 0
  assert.equal(S.dosisPrellenada(0), null)
  assert.equal(S.dosisPrellenada(null), null)
})

test("la migración usa el mismo paso, tope y nombre del 33S que lib/super.ts", async () => {
  const fs = await import("node:fs")
  const sql = fs.readFileSync(new URL("../../supabase/migrations/202612281300_super_programacion.sql", import.meta.url), "utf8")
  assert.ok(sql.includes("round(pf.l_m3 / 0.05) * 0.05"))
  assert.ok(sql.includes("super_sugerido_m3 <= 3") && S.SUPER_TOPE_L_M3 === 3 && S.SUPER_PASO_DOSIS === 0.05)
  assert.ok(sql.includes("~* '^\\s*sikament\\s*33'"))
  assert.ok(sql.includes("dm.quantity / 1.18") && S.DENSIDAD_SUPER_KG_L === 1.18)
  // No toca las funciones del motor ni crea materiales
  assert.ok(!/CREATE (OR REPLACE )?FUNCTION/i.test(sql))
  assert.ok(!/INSERT INTO public\.materials/i.test(sql))
  const sqlConsumo = fs.readFileSync(new URL("../../supabase/migrations/202612281200_consumo_materiales.sql", import.meta.url), "utf8")
  assert.ok(sqlConsumo.includes("'^\\s*(sikament\\s*33|superfluidificante)'") && sqlConsumo.includes("'^\\s*sikament\\s*33'"))
  assert.equal(S.NOMBRE_ES_SUPER.source, "^\\s*(sikament\\s*33|superfluidificante)")
  assert.ok(sqlConsumo.includes("FROM PUBLIC, anon"))
  assert.ok(!/to_jsonb\(x\)->>'super_(real|sugerido)'/.test(sqlConsumo)) // columnas de la fase 2 vieja: ya no
})
