// Pruebas de la NP sin programar (docs/specs/2026-12-08-np-sin-programar.md, sección 9): funciones puras de
// lib/zomatik/sin-programar.ts y la marca de lib/zomatik/np.ts. Sin red ni base. Sin clientes, CUIT ni montos reales.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as N from "../zomatik/np.ts"
import * as SP from "../zomatik/sin-programar.ts"

const ID = "5a5a5a5a-0000-4000-8000-000000000001"
const PLANTA = "11111111-1111-4111-8111-111111111111"
const CLI = "c5c5c5c5-0000-4000-8000-000000000001"
const FOR = "f5f5f5f5-0000-4000-8000-000000000001"
const OBRA = "0b0b0b0b-0000-4000-8000-000000000001"
const HOY = "2026-12-08"

test("1. la marca: ASCII y única por NP; se reconoce (y «Traer NP» la toma como del sistema); no es traída", () => {
  const m = N.marcaSinProgramar(ID)
  assert.equal(m, "Sistema Rebucret - NP sin programar 5a5a5a5a")
  assert.match(m, /^[\x20-\x7e]+$/)
  assert.equal(N.esNpSinProgramar(m), true)
  assert.equal(N.esNpSinProgramar(N.marcaNp(ID, 1)), false)
  assert.equal(N.esNpSinProgramar(null), false)
  assert.equal(N.tieneMarcaDelSistema(`Para facturar ${m}`), true)
  assert.equal(N.tieneMarcaDelSistema(N.marcaNp(ID, 1)), true, "la de siempre sigue")
  assert.equal(N.tieneMarcaDelSistema("Sistema Rebucret · pedido 1a2b3c4d · NP 1"), true, "la vieja con «·» sigue")
  assert.equal(N.tieneMarcaDelSistema("NP sin programar del cliente"), false)
  assert.equal(N.esNpTraida(m), false)
})

const datos = (extra = {}) => ({ plant_id: PLANTA, client_id: CLI, construction_site_id: OBRA, formula_id: FOR, m3: 40, remito_tipo: "R", tipo: "nueva", ...extra })
const validar = (extra = {}, formulaPlanta = PLANTA) => SP.validarSinProgramar(datos(extra), { hoy: HOY, formulaPlanta })

test("2. validar: lo que no se puede generar", () => {
  assert.equal(validar().ok, true)
  assert.match(validar({ m3: 0 }).error, /m³/)
  assert.match(validar({ m3: 201 }).error, /200 m³/)
  assert.match(validar({ remito_tipo: "" }).error, /R o X/)
  assert.match(validar({}, "otra-planta").error, /no es de la planta/)
  assert.match(validar({ tipo: "proyecto", proyecto_codigo: null }).error, /proyecto/)
  assert.match(validar({ observations: "x".repeat(501) }).error, /observaciones/)
  assert.match(validar({ fecha_tentativa: "2026-12-07" }).error, /ya pasó/)
  assert.match(validar({ fiber_kg_per_m3: "800" }).error, /demasiado/)
  assert.match(validar({ client_id: "no-es-uuid" }).error, /cliente/)
  // Normaliza: la bomba solo con bomba, la empresa solo si la contrata Rebucret, «0,8» de fibra
  const v = validar({ m3: "12,5", metodo_descarga: "directo", bomba_la_pone: "cliente", fiber_kg_per_m3: "0,8", observations: "  ", fecha_tentativa: "2026-12-10" })
  assert.equal(v.ok, true)
  assert.deepEqual([v.datos.m3, v.datos.bomba_la_pone, v.datos.fiber_kg_per_m3, v.datos.observations, v.datos.fecha_tentativa], [12.5, null, 0.8, null, "2026-12-10"])
  const b = validar({ metodo_descarga: "bomba", bomba_la_pone: "cliente", bomba_empresa_id: OBRA })
  assert.equal(b.datos.bomba_empresa_id, null)
  assert.equal(SP.fechaParaZomatik(null, HOY), HOY)
  assert.equal(SP.fechaParaZomatik("2026-12-07", HOY), HOY)
  assert.equal(SP.fechaParaZomatik("2026-12-15", HOY), "2026-12-15")
})

const guardados = {
  plant_id: PLANTA, client_id: CLI, construction_site_id: OBRA, formula_id: FOR, m3: 40, remito_tipo: "X", tipo: "nueva", proyecto_codigo: null,
  fiber_kg_per_m3: 0.8, metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_empresa_id: "e1", observations: "Llamar antes", fecha_tentativa: null,
}

test("3. precarga: «Programar» llena todo con m³ = lo libre; «usar» solo lo vacío y sin tocar", () => {
  const p = SP.precargaDeNp({ datos: guardados, libre: 15, actual: {}, desde: "programar" })
  assert.deepEqual(p.cambios, {
    plant_id: PLANTA, client_id: CLI, construction_site_id: OBRA, formula_id: FOR, quantity_m3: "15", remito_tipo: "X", fiber_kg_per_m3: "0.8",
    metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_empresa_id: "e1", observations: "Llamar antes",
  })
  assert.ok(p.campos.includes("obra") && p.campos.includes("m³") && p.campos.includes("observaciones"))
  // Usar: la obra y la descarga ya elegidas (o tocadas) no se pisan; no cambia planta, cliente, hormigón ni m³
  const u = SP.precargaDeNp({
    datos: guardados, libre: 15, desde: "usar", tocados: { metodo_descarga: true },
    actual: { plant_id: PLANTA, client_id: CLI, formula_id: FOR, quantity_m3: "8", construction_site_id: "otra-obra", metodo_descarga: "", observations: "", fiber_kg_per_m3: "" },
  })
  assert.deepEqual(u.cambios, { remito_tipo: "X", fiber_kg_per_m3: "0.8", observations: "Llamar antes" }, "con punto: el campo es type=number")
  // Sin descarga (tocada vacía): ni bomba ni empresa
  assert.equal("bomba_la_pone" in u.cambios, false)
  const u2 = SP.precargaDeNp({ datos: guardados, libre: 15, desde: "usar", actual: { construction_site_id: "", metodo_descarga: "" } })
  assert.deepEqual([u2.cambios.construction_site_id, u2.cambios.metodo_descarga, u2.cambios.bomba_la_pone, u2.cambios.bomba_empresa_id], [OBRA, "bomba", "rebucret", "e1"])
  assert.equal(SP.MSJ_SIN_PROGRAMAR.precarga(["obra", "descarga"]), "Datos de la NP sin programar: obra, descarga.")
})

test("4. los días que lleva: desde la creación o el último uso (lo más nuevo)", () => {
  const creada = "2026-12-01T12:00:00.000Z"
  assert.equal(SP.ultimoMovimiento(creada, []), creada)
  assert.equal(SP.ultimoMovimiento(creada, [{ created_at: "2026-12-05T10:00:00.000Z" }, { created_at: "2026-11-30T10:00:00.000Z" }]), "2026-12-05T10:00:00.000Z")
  const ahora = Date.parse("2026-12-08T13:00:00.000Z")
  assert.equal(SP.diasSinProgramar(creada, ahora), 7)
  assert.equal(SP.diasSinProgramar("2026-12-08T11:00:00.000Z", ahora), 0)
  assert.equal(SP.MSJ_SIN_PROGRAMAR.dias(creada, ahora), "desde el 01/12 (hace 7 días)")
  assert.equal(SP.MSJ_SIN_PROGRAMAR.dias("2026-12-08T11:00:00.000Z", ahora), "desde el 08/12 (hoy)")
  // Auditoría 10/12: por día argentino, no por horas (09/12 23 h AR = 10/12 02 h UTC; vista el 10/12 10 h AR)
  assert.doesNotMatch(SP.MSJ_SIN_PROGRAMAR.dias("2026-12-10T02:00:00.000Z", Date.parse("2026-12-10T13:00:00.000Z")), /^desde el 09\/12 \(hoy\)$/)
  assert.equal(SP.diasSinProgramar("2026-12-10T02:00:00.000Z", Date.parse("2026-12-10T13:00:00.000Z")), 1)
  assert.equal(SP.diasSinProgramar("2026-12-10T02:59:00.000Z", Date.parse("2026-12-10T03:01:00.000Z")), 1, "a la medianoche argentina cambia el día")
  assert.equal(SP.diasSinProgramar("2026-12-10T03:01:00.000Z", Date.parse("2026-12-11T02:59:00.000Z")), 0)
})

test("5. conservar el saldo (D11): menos de 1 m³ no; 1 m³ sí", () => {
  assert.equal(SP.conservaSaldo(0.8), false)
  assert.equal(SP.conservaSaldo(1), true)
  assert.equal(SP.conservaSaldo(15), true)
})

test("la sección y anular: qué entra y qué se puede anular sin tocar Zomatik", () => {
  assert.equal(SP.entraEnSinProgramar({ estado: "pendiente" }, 40), true)
  assert.equal(SP.entraEnSinProgramar({ estado: "error" }, 40), true)
  assert.equal(SP.entraEnSinProgramar({ estado: "ok" }, 15), true)
  assert.equal(SP.entraEnSinProgramar({ estado: "ok" }, 0), false)
  assert.equal(SP.entraEnSinProgramar({ estado: "ok", saldo_decision: "cerrada" }, 15), false)
  assert.equal(SP.entraEnSinProgramar({ estado: "anulada" }, 40), false)
  assert.equal(SP.entraEnSinProgramar({ estado: "vaciada" }, 40), false)
  assert.equal(SP.anulableSinProgramar({ estado: "pendiente", paso: null }, N.PASOS_GRABADA), true)
  assert.equal(SP.anulableSinProgramar({ estado: "error", paso: "cliente" }, N.PASOS_GRABADA), true)
  assert.equal(SP.anulableSinProgramar({ estado: "pendiente", paso: "grabar" }, N.PASOS_GRABADA), false)
  assert.equal(SP.anulableSinProgramar({ estado: "ok", paso: null }, N.PASOS_GRABADA), false)
})

// ── Bombeo en la NP sin programar (09/12, docs/specs/2026-12-09-np-sp-bombeo.md, pruebas 10 y 11) ──
const conBomba = (extra = {}) => ({ metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_tipo: "pluma", ...extra })
const validarB = (extra = {}, conBombeo = true) => SP.validarSinProgramar(datos(conBomba(extra)), { hoy: HOY, formulaPlanta: PLANTA, conBombeo })
const bombeoDe = (v) => [v.datos.bomba_tipo, v.datos.bomba_unidades, v.datos.bomba_m3]

test("10. validar con el bombeo: tipo obligatorio, bombas hasta 10, m³ bombeados hasta los de la NP; vacíos → 1 y todos; sin columnas, nada", () => {
  assert.equal(validarB({ bomba_tipo: null }).error, "Falta el tipo de bomba. Elegí si es de arrastre o pluma.")
  assert.deepEqual(bombeoDe(validarB({ bomba_unidades: "10", bomba_m3: "40" })), ["pluma", 10, 40])
  assert.deepEqual(bombeoDe(validarB({ bomba_tipo: "arrastre", bomba_unidades: "1,5", bomba_m3: "30" })), ["arrastre", 1.5, 30])
  for (const mal of ["10,5", "11"]) assert.equal(validarB({ bomba_unidades: mal }).error, "Las bombas a cobrar van de 0 a 10 en la NP (1 por día; 1,5 si arma y desarma).", mal)
  assert.equal(validarB({ bomba_m3: "45" }).error, "Los m³ bombeados no pueden ser más que los m³ de la NP (40).")
  // Vacíos: 1 bomba y todos los m³ de la NP (con el número: la NP no cambia de m³ como un pedido)
  assert.deepEqual(bombeoDe(validarB({ bomba_unidades: "", bomba_m3: null })), ["pluma", 1, 40])
  // Directo o «La trae el cliente»: los tres en null aunque vengan
  assert.deepEqual(bombeoDe(validarB({ metodo_descarga: "directo", bomba_unidades: "2", bomba_m3: "30" })), [null, null, null])
  assert.deepEqual(bombeoDe(validarB({ bomba_la_pone: "cliente", bomba_unidades: "2" })), [null, null, null])
  // Sin las columnas en la base: los tres en null y no se pide el tipo
  assert.deepEqual(bombeoDe(validarB({ bomba_tipo: null, bomba_unidades: "2" }, false)), [null, null, null])
  assert.equal(validarB({ bomba_tipo: null }, false).ok, true)
  // La lista: «bomba pluma (1,5) · 30 m³ bombeados»
  assert.equal(SP.textoBombeoLista(validarB({ bomba_unidades: "1,5", bomba_m3: "30" }).datos), "bomba pluma (1,5) · 30 m³ bombeados")
  assert.equal(SP.textoBombeoLista(validarB({ bomba_la_pone: "cliente" }).datos), "")
  assert.equal(SP.MSJ_SIN_PROGRAMAR.bomba_lista("40 m³ bombeados + 1 bomba pluma"), "Va a la NP: 40 m³ bombeados + 1 bomba pluma.")
  assert.equal(SP.MSJ_SIN_PROGRAMAR.bomba_ayuda, "Si la obra lleva varios días de bomba, poné una por día (1,5 si arma y desarma).")
})

test("11. precarga del bombeo (D10): toda la NP → sus bombas; una parte → 1 y los m³ de esa parte; «usar» no pisa lo tocado", () => {
  const g = (extra = {}) => ({ ...guardados, bomba_tipo: "pluma", bomba_unidades: 1.5, bomba_m3: 40, ...extra })
  // Programar la NP entera (libre 40 de 40)
  let p = SP.precargaDeNp({ datos: g(), libre: 40, actual: {}, desde: "programar" })
  assert.deepEqual([p.cambios.bomba_tipo, p.cambios.bomba_unidades, p.cambios.bomba_m3], ["pluma", "1.5", "40"])
  assert.ok(p.campos.includes("tipo de bomba") && p.campos.includes("bombas") && p.campos.includes("m³ bombeados"))
  // Usada en parte (quedan 15) con 3 bombas: 1 bomba y 15 m³ bombeados
  p = SP.precargaDeNp({ datos: g({ bomba_unidades: 3 }), libre: 15, actual: {}, desde: "programar" })
  assert.deepEqual([p.cambios.bomba_tipo, p.cambios.bomba_unidades, p.cambios.bomba_m3], ["pluma", "1", "15"])
  // 0 bombas en la NP: 0
  p = SP.precargaDeNp({ datos: g({ bomba_unidades: 0 }), libre: 15, actual: {}, desde: "programar" })
  assert.equal(p.cambios.bomba_unidades, "0")
  // Usar: el pedido toma 25 de 40 → 1 bomba y 25 m³ bombeados; las bombas ya escritas no se pisan
  const actual = { quantity_m3: "25", metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_tipo: "", bomba_unidades: "", bomba_m3: "" }
  let u = SP.precargaDeNp({ datos: g(), libre: 40, desde: "usar", actual })
  assert.deepEqual([u.cambios.bomba_tipo, u.cambios.bomba_unidades, u.cambios.bomba_m3], ["pluma", "1", "25"])
  u = SP.precargaDeNp({ datos: g(), libre: 40, desde: "usar", actual: { ...actual, bomba_unidades: "2" }, tocados: { bomba_m3: true } })
  assert.deepEqual([u.cambios.bomba_tipo, "bomba_unidades" in u.cambios, "bomba_m3" in u.cambios], ["pluma", false, false])
  // El pedido dice «La trae el cliente»: no se precarga el tipo (ni las bombas)
  u = SP.precargaDeNp({ datos: g(), libre: 40, desde: "usar", actual: { ...actual, bomba_la_pone: "cliente" } })
  assert.equal("bomba_tipo" in u.cambios, false)
  assert.equal("bomba_unidades" in u.cambios, false)
  // Una NP sin el bombeo (de antes de la migración): nada del bombeo
  p = SP.precargaDeNp({ datos: g({ bomba_tipo: null }), libre: 40, actual: {}, desde: "programar" })
  assert.equal(p.campos.includes("tipo de bomba"), false)
})

test("11b. precarga del bombeo: las bombas nunca más de 3 (el tope de un pedido), aunque el pedido tome toda la NP", () => {
  const g = { ...guardados, bomba_tipo: "arrastre", bomba_unidades: 10, bomba_m3: 40 }
  const p = SP.precargaDeNp({ datos: g, libre: 40, actual: {}, desde: "programar" })
  assert.equal(p.cambios.bomba_unidades, "3")
  const u = SP.precargaDeNp({ datos: g, libre: 40, desde: "usar", actual: { quantity_m3: "40", metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_tipo: "", bomba_unidades: "", bomba_m3: "" } })
  assert.equal(u.cambios.bomba_unidades, "3")
})

test("11c. precarga del bombeo: NP toda bombeada → los m³ del pedido («todos», siguen al pedido); con una parte por canaleta → mín(los de la NP, los del pedido)", () => {
  const actual = (q) => ({ quantity_m3: q, metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_tipo: "", bomba_unidades: "", bomba_m3: "" })
  const todo = { ...guardados, bomba_tipo: "pluma", bomba_unidades: 1, bomba_m3: 40 }
  // Toda bombeada: un pedido de 45 sobre la NP de 40 queda con 45 bombeados (la adicional lleva los suyos)
  assert.equal(SP.precargaDeNp({ datos: todo, libre: 40, desde: "usar", actual: actual("45") }).cambios.bomba_m3, "45")
  assert.equal(SP.precargaDeNp({ datos: { ...todo, bomba_m3: null }, libre: 40, desde: "usar", actual: actual("45") }).cambios.bomba_m3, "45")
  assert.equal(SP.precargaDeNp({ datos: todo, libre: 40, actual: {}, desde: "programar" }).cambios.bomba_m3, "40")
  // Una parte por canaleta (30 de 40): mín(30, m³ del pedido)
  const parte = { ...todo, bomba_m3: 30 }
  assert.equal(SP.precargaDeNp({ datos: parte, libre: 40, actual: {}, desde: "programar" }).cambios.bomba_m3, "30")
  assert.equal(SP.precargaDeNp({ datos: parte, libre: 40, desde: "usar", actual: actual("25") }).cambios.bomba_m3, "25")
  assert.equal(SP.precargaDeNp({ datos: parte, libre: 40, desde: "usar", actual: actual("45") }).cambios.bomba_m3, "30")
})

test("11d. precarga del bombeo sin m³ en el formulario: NP toda bombeada → sus m³ bombeados (no vacío)", () => {
  const actual = { quantity_m3: "", metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_tipo: "", bomba_unidades: "", bomba_m3: "" }
  const todo = { ...guardados, bomba_tipo: "pluma", bomba_unidades: 1, bomba_m3: 40 }
  assert.equal(SP.precargaDeNp({ datos: todo, libre: 40, desde: "usar", actual }).cambios.bomba_m3, "40")
  assert.equal(SP.precargaDeNp({ datos: { ...todo, bomba_m3: null }, libre: 40, desde: "usar", actual }).cambios.bomba_m3, "40")
  assert.equal(SP.precargaDeNp({ datos: { ...todo, bomba_m3: 30 }, libre: 40, desde: "usar", actual }).cambios.bomba_m3, "30")
})
