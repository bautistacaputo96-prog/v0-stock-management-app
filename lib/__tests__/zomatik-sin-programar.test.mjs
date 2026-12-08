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
    plant_id: PLANTA, client_id: CLI, construction_site_id: OBRA, formula_id: FOR, quantity_m3: "15", remito_tipo: "X", fiber_kg_per_m3: "0,8",
    metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_empresa_id: "e1", observations: "Llamar antes",
  })
  assert.ok(p.campos.includes("obra") && p.campos.includes("m³") && p.campos.includes("observaciones"))
  // Usar: la obra y la descarga ya elegidas (o tocadas) no se pisan; no cambia planta, cliente, hormigón ni m³
  const u = SP.precargaDeNp({
    datos: guardados, libre: 15, desde: "usar", tocados: { metodo_descarga: true },
    actual: { plant_id: PLANTA, client_id: CLI, formula_id: FOR, quantity_m3: "8", construction_site_id: "otra-obra", metodo_descarga: "", observations: "", fiber_kg_per_m3: "" },
  })
  assert.deepEqual(u.cambios, { remito_tipo: "X", fiber_kg_per_m3: "0,8", observations: "Llamar antes" })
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
