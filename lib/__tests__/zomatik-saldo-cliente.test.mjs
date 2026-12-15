// Pruebas del saldo del cliente en Zomatik (docs/specs/2026-12-04-saldo-cliente.md, fases 1 y 1b, sección 11): el parseo
// de PEND ENT DET (fixture ARMADO y anonimizado, lib/__fixtures__/zomatik-saldo-cliente), la lista cerrada, el hormigón
// equivalente de la otra planta, la clasificación, el orden de las NP con saldo, el plan del pedido, los remitos de Z1
// y traer una NP con remitos de antes. Sin red, sin Zomatik, sin la base real.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as SC from "../zomatik/saldo-cliente.ts"
import * as SS from "../zomatik/saldo-cliente-servidor.ts"
import * as N from "../zomatik/np.ts"
import * as W from "../zomatik/web.ts"
import * as Z from "../zomatik/z1.ts"

const fx = (f) => readFileSync(new URL(`../__fixtures__/zomatik-saldo-cliente/${f}`, import.meta.url), "latin1")
const formato = (fn) => assert.throws(fn, (e) => e.codigo === "formato" && e.paso === "pend_det" && typeof e.largo === "number")

const HUD = "hud", CAN = "can"
const F_HUD = { id: "f-hud", code: "H30-620-10 C (HUD)", plant_id: HUD, zomatik_articulo_codigo: 10091114 }
const F_CAN = { id: "f-can", code: "H30-620-10 C (CAN)", plant_id: CAN, zomatik_articulo_codigo: 10091199 }
const F_H21 = { id: "f-h21", code: "H21-620-10 C (HUD)", plant_id: HUD, zomatik_articulo_codigo: 10091120 }
const PLANTAS = { [HUD]: "Hudson", [CAN]: "Canning" }

// ---------------------------------------------------------------------------
// 1-2. Parseo
// ---------------------------------------------------------------------------

/** El HTML como lo arma Zomatik (forma REAL del 04/12): la tabla de datos es la última, títulos de 13 celdas. */
const TIT = `<tr>${["Codigo", "", "Descripcion", "", "Cantidad", "", "Entregados", "", "Diferencia", "", "Stock", "", "Espera"].map((c) => `<td>${c}</td>`).join("")}</tr>`
const REN = (cod, desc, c, e, d) => `<tr>${[cod, "", desc, "", c, "", e, "", d, "", "", "", ""].map((x) => `<td>${x}</td>`).join("")}</tr>`
const ENC = (t) => `<tr><td>${t}</td><td></td></tr>`
const VACIA = `<tr>${"<td></td>".repeat(13)}</tr>`
const TOTAL = (n) => `<tr><td></td><td></td><td>Total:</td><td></td><td>${n}</td><td></td><td></td></tr>`
const pagina = (filas) => `<table><tr><td><table><tr><td>Cliente:</td><td>10091114</td><td>1</td><td>2</td><td>3</td></tr></table></td></tr></table><table>${TIT}${filas}</table>`

test("parsearPendDet (fixture con la forma real): la última tabla, columnas por los títulos; cada renglón es de la NP del encabezado ANTERIOR", () => {
  const { nps } = SC.parsearPendDet(fx("pend-det.html"))
  assert.deepEqual(nps.map((n) => n.numero), ["NP 0001-00004101", "NP 0001-00004150", "NP 0001-00004170", "NP 0001-00004230", "NP2 0001-00004290"])
  const x1 = nps[0]
  assert.equal(x1.comprobante, "15")
  assert.equal(x1.fecha, "2026-03-14")
  assert.equal(x1.fechaEntrega, "2026-03-20")
  assert.equal(x1.sucursal, "REBUCRET")
  assert.deepEqual(x1.remitos, ["RM 0001-00003401", "RM 0001-00003415"])
  assert.deepEqual(x1.renglones, [{ codigo: "10091114", nombre: "H30-620-10 C (HUD)", cantidad: 63, entregado: 48, pendiente: 15 }])
  assert.deepEqual(nps[1].renglones.map((r) => [r.nombre, r.pendiente]), [["BOMBEO", 88], ["BOMBA", 1]])
  assert.equal(nps[2].renglones[0].codigo, "10091199")
  assert.equal(nps[4].comprobante, "16")
  // Sin montos en lo parseado
  assert.doesNotMatch(JSON.stringify(nps), /\$|precio|total/i)
})

test("parsearPendDet (HTML real del 04/12): trs sin cerrar, el tr vacío suelto, inputs sueltos, &nbsp; y el total sin </tr>", () => {
  const h = fx("pend-det.html")
  assert.ok(/<tr height="25">[\s\S]*?<\/td>\n<tr>\n<tr height="20">/.test(h), "el fixture tiene el encabezado sin cerrar y el tr suelto")
  assert.ok(/name="vitems\d+"/.test(h) && /112&nbsp;\n <\/td>(?:(?!<\/tr>)[\s\S])*<\/table>/.test(h))
  const { nps } = SC.parsearPendDet(h)
  assert.equal(nps.length, 5)
  assert.deepEqual(nps.map((n) => n.renglones.length), [1, 2, 1, 1, 1])
  assert.equal(nps[3].remitos.join(), "RM 0001-00003520")
  assert.deepEqual(nps[2].remitos, [])
})

test("parsearPendDet: números con punto decimal (y coma con miles), filas vacías entre bloques, Stock y Espera vacíos", () => {
  const { nps } = SC.parsearPendDet(pagina(`${ENC("NP 0001-00004101, Fecha: 14/03/2026, X, , , F.Entrega: 20/03/2026, Sucursal: REBUCRET, RM 1-3401 | RM2 99-3750")}${REN("10091114", "H30", "63.5", "48", "15.5")}${VACIA}${ENC("NP 0001-00004102, Fecha: 15/03/2026")}${REN("10091114", "H30", "1.234,5", "1000", "234,5")}${TOTAL("250")}`))
  assert.deepEqual(nps[0].renglones[0], { codigo: "10091114", nombre: "H30", cantidad: 63.5, entregado: 48, pendiente: 15.5 })
  assert.deepEqual(nps[0].remitos, ["RM 0001-00003401", "RM2 0099-00003750"])
  assert.deepEqual([nps[1].renglones[0].cantidad, nps[1].renglones[0].pendiente], [1234.5, 234.5])
  assert.equal(nps[1].sucursal, null)
})

test("parsearPendDet: lo que no se entiende tira 'formato' (nunca datos a medias); un cliente sin NP es una lista vacía", () => {
  const enc = ENC("NP 0001-00004101, Fecha: 14/03/2026")
  const ren = REN("10091114", "H30", "63", "48", "15")
  formato(() => SC.parsearPendDet(pagina(`${ren}${enc}${ren}${TOTAL(30)}`))) // renglón antes del encabezado
  formato(() => SC.parsearPendDet(pagina(`${enc}${REN("10091114", "H30", "6x", "48", "15")}`))) // número ilegible
  formato(() => SC.parsearPendDet(pagina(`${enc}${REN("10091114", "H30", "63", "40", "15")}`))) // no cierra
  formato(() => SC.parsearPendDet(pagina(`${enc}${REN("10091114", "H30", "63.5", "48", "16.5")}`))) // con decimales no cierra por 1
  formato(() => SC.parsearPendDet(`${pagina(`${enc}${ren}`)}<a href="reporte_pendientesentregadetallado.php?pagina=2">Siguiente</a>`)) // paginado
  formato(() => SC.parsearPendDet(pagina(`${enc}${ENC("NP 0001-00004102")}${ren}${TOTAL(15)}`))) // encabezado sin renglones
  formato(() => SC.parsearPendDet(pagina(`${enc}<tr><td>Subtotal raro</td><td>1</td></tr>${ren}`))) // fila que no es ni una cosa ni la otra
  formato(() => SC.parsearPendDet(`<html><body><table><tr><td>Error de base</td></tr></table></body></html>`)) // no están los títulos
  // Con dos tablas con títulos vale la última; una tabla de después sin títulos no cuenta
  assert.equal(SC.parsearPendDet(`<table>${TIT}${ENC("NP 0001-00004999")}${REN("10091114", "H30", "1", "0", "1")}</table><table>${TIT}${TOTAL(0)}</table><table><tr><td>pie</td></tr></table>`).nps.length, 0)
  assert.deepEqual(SC.parsearPendDet(pagina(TOTAL(0))).nps, [])
})

// ---------------------------------------------------------------------------
// 6. Lista cerrada
// ---------------------------------------------------------------------------

test("lista cerrada: PEND ENT DET solo por GET la página y POST la búsqueda exacta de un cliente (nunca exportar)", () => {
  assert.equal(W.rutaPermitida("reporte_pendientesentregadetallado.php", "GET"), true)
  assert.equal(W.rutaPermitida("reporte_pendientesentregadetallado.php?enviado=1", "POST"), true)
  assert.equal(W.rutaPermitida("reporte_pendientesentregadetallado.php?enviado=1", "GET"), false)
  assert.equal(W.rutaPermitida("reporte_pendientesentregadetallado.php", "POST"), false)
  assert.equal(W.rutaPermitida("reporte_pendientesentregadetallado.php?enviado=1&exportar=1", "POST"), false)
  assert.equal(W.rutaPermitida("output/reporte_pendientesentregadetallado.xlsx", "GET"), false)
  const c = SC.cuerpoPendDet({ idcliente: 15893, cliente: "CLIENTE FICTICIO S.A. (ÑANDÚ)" })
  assert.equal(W.cuerpoPendDetValido(c), true, c)
  assert.match(c, /^enviado=1&orden=&exportar=0&bus_deposito=&idcliente=15893&cliente=CLIENTE%20FICTICIO%20S\.A\.%20\(%D1AND%DA\)&/)
  assert.equal(W.cuerpoPendDetValido(c.replace("exportar=0", "exportar=1")), false)
  assert.equal(W.cuerpoPendDetValido(c.replace("idcliente=15893", "idcliente=0")), false)
  assert.equal(W.cuerpoPendDetValido(c.replace("idcliente=15893", "idcliente=1%20or%201")), false)
  assert.equal(W.cuerpoPendDetValido(`${c}&otro=1`), false)
  assert.equal(W.cuerpoPendDetValido(c.replace("bus_fechad=&", "bus_fechad=2026-01-01&")), false)
  assert.equal(W.cuerpoPendDetValido(c.replace("cliente=CLIENTE", "cliente=A&exportar=1&x=")), false)
  assert.throws(() => SC.cuerpoPendDet({ idcliente: 0, cliente: "X" }))
})

test("leerPendDet: sucursal 18, el POST exacto (latin1) y solo la serie de REBUCRET; otra sucursal en la página → formato", async () => {
  const llamadas = []
  const nav = (html) => ({
    async sucursal(id) { llamadas.push(["suc", id]); return true },
    async get() { throw new Error("no") },
    async post(ruta, cuerpo, tipo) { llamadas.push(["post", ruta, Buffer.from(cuerpo).toString("latin1"), tipo]); return { status: 200, location: null, html } },
  })
  const nps = await SS.leerPendDet(nav(fx("pend-det.html")), { idcliente: 15893, cliente: "CLIENTE FICTICIO SA" })
  assert.equal(nps.length, 5)
  assert.deepEqual(llamadas[0], ["suc", "18"])
  assert.equal(llamadas[1][1], "reporte_pendientesentregadetallado.php?enviado=1")
  assert.equal(W.cuerpoPendDetValido(llamadas[1][2]), true)
  await assert.rejects(SS.leerPendDet(nav(fx("pend-det.html").replace('value="18" selected', 'value="18"').replace('value="17"', 'value="17" selected')), { idcliente: 1, cliente: "X" }), (e) => e.codigo === "formato")
  // Otra sucursal en el encabezado (la 20 es otra): afuera
  const otraSuc = fx("pend-det.html").replace(/(NP 0001-00004170[\s\S]*?)Sucursal: REBUCRET/, "$1Sucursal: REBUCRET-Planta Canning")
  assert.equal((await SS.leerPendDet(nav(otraSuc), { idcliente: 1, cliente: "X" })).some((n) => n.numero.endsWith("4170")), false)
  const otraSerie = fx("pend-det.html").replace("NP 0001-00004170", "NP 0001-00009700")
  assert.equal((await SS.leerPendDet(nav(otraSerie), { idcliente: 1, cliente: "X" })).some((n) => n.numero.endsWith("9700")), false)
})

// ---------------------------------------------------------------------------
// Hormigón equivalente (decisión del dueño 04/12)
// ---------------------------------------------------------------------------

test("formulasEquivalentes: mismo código salvo (CAN)/(HUD), plantas y artículos distintos; si no, no", () => {
  assert.equal(SC.formulasEquivalentes(F_HUD, F_CAN), true)
  assert.equal(SC.formulasEquivalentes(F_CAN, F_HUD), true)
  assert.equal(SC.formulasEquivalentes({ ...F_HUD, code: "H25-620-15 B (HUD) PELQUE" }, { ...F_CAN, code: "h25-620-15 b  (CAN) pelque" }), true)
  assert.equal(SC.formulasEquivalentes(F_HUD, F_H21), false, "otro hormigón")
  assert.equal(SC.formulasEquivalentes(F_HUD, { ...F_CAN, plant_id: HUD }), false, "misma planta")
  assert.equal(SC.formulasEquivalentes(F_HUD, { ...F_CAN, code: "H30-620-10 C (HUD)" }), false, "mismo sufijo")
  assert.equal(SC.formulasEquivalentes(F_HUD, { ...F_CAN, zomatik_articulo_codigo: null }), false, "sin vincular")
  assert.equal(SC.formulasEquivalentes(F_HUD, { ...F_CAN, zomatik_articulo_codigo: 10091114 }), false, "mismo artículo")
  assert.equal(SC.formulasEquivalentes(F_HUD, { ...F_CAN, code: "H30-620-10 C" }), false, "sin sufijo")
  assert.deepEqual(SC.equivalentesDe(F_HUD, [F_HUD, F_CAN, F_H21]).map((f) => f.id), ["f-can"])
})

// ---------------------------------------------------------------------------
// 3-4. Clasificar
// ---------------------------------------------------------------------------

const clasificar = (extra = {}) => SC.clasificarSaldo({
  nps: SC.parsearPendDet(fx("pend-det.html")).nps,
  formulas: [F_HUD, F_CAN, F_H21],
  plantas: PLANTAS,
  servicios: new Set(["10099991"]),
  pedido: { plantId: HUD, formulaId: "f-hud", remito: "R" },
  enSistema: [{ numero: "NP 0001-00004230", np_id: "np-y", libre: 1, formula_id: "f-hud", plant_id: HUD, estado: "ok" }],
  conPrevios: true,
  ...extra,
})

test("clasificarSaldo (caso de la sección 0): X1 sirve 15, Y en el sistema 1, X2 equivalente de Canning 2, Z solo bombeo, NP2 contra R", () => {
  const c = clasificar()
  assert.deepEqual(c.map((x) => [x.numero, x.estado, x.usable, x.equivalente, x.pendiente ?? x.libre]), [
    ["NP 0001-00004101", "sirve", true, false, 15],
    ["NP 0001-00004230", "en_sistema", true, false, 1],
    ["NP 0001-00004170", "equivalente", true, true, 2],
    ["NP 0001-00004150", "solo_bombeo", false, false, null],
    ["NP2 0001-00004290", "otro_remito", false, false, null],
  ])
  const x2 = c[2]
  assert.equal(x2.formula_id, "f-can", "se trae con la fórmula de su planta")
  assert.equal(x2.plant_id, CAN)
  assert.equal(x2.texto, "Canning · mismo hormigón")
  assert.equal(x2.formula, "H30-620-10 C (CAN)")
  assert.equal(c[0].formula_id, "f-hud")
  // El artículo (código y nombre) y la fórmula con que se usa
  assert.deepEqual([c[0].articuloCodigo, c[0].articulo, c[0].formula, c[0].texto], ["10091114", "H30-620-10 C (HUD)", "H30-620-10 C (HUD)", "tiene remitos"])
  assert.deepEqual([c[3].texto, c[3].articulo], ["solo bombeo", "BOMBEO, BOMBA"])
  assert.deepEqual([c[1].np_id, c[1].texto, c[1].articuloCodigo], ["np-y", "ya en el sistema", "10091114"])
  assert.equal(c[4].texto, "es NP2 (X)")
})

test("auditoría 10/12: una NP2 del sistema con el mismo número que una NP del reporte no se cruza (se numeran aparte)", () => {
  const c = clasificar({ enSistema: [{ numero: "NP2 0001-00004230", np_id: "np-y2", libre: 1, formula_id: "f-hud", plant_id: HUD, estado: "ok" }] })
  const y = c.find((x) => x.numero === "NP 0001-00004230")
  assert.notEqual(y.np_id, "np-y2")
  assert.notEqual(y.estado, "en_sistema")
  // Sin prefijo en el sistema: como antes
  const c2 = clasificar({ enSistema: [{ numero: "0001-00004230", np_id: "np-y", libre: 1, formula_id: "f-hud", plant_id: HUD, estado: "ok" }] })
  assert.equal(c2.find((x) => x.numero === "NP 0001-00004230").np_id, "np-y")
})

test("clasificarSaldo: sin la migración 1b, la NP con entregas → 'Tiene remitos de antes' (no se usa); otra planta sin equivalente; sin fórmula solo muestra", () => {
  const sinMig = clasificar({ conPrevios: false })
  assert.deepEqual([sinMig[0].numero, sinMig[0].estado, sinMig[0].usable], ["NP 0001-00004230", "en_sistema", true])
  const x1 = sinMig.find((x) => x.numero.endsWith("4101"))
  assert.equal(x1.estado, "con_remitos")
  assert.equal(x1.usable, false)
  // Sin la fórmula de Canning equivalente: X2 es «de Canning: no sirve para Hudson»
  const sinEq = clasificar({ formulas: [F_HUD, { ...F_CAN, code: "H30-620-10 B (CAN)" }] })
  const x2 = sinEq.find((x) => x.numero.endsWith("4170"))
  assert.equal(x2.estado, "otra_planta")
  assert.equal(x2.texto, "otra planta (Canning)")
  // Pedido de otro hormigón
  const h21 = clasificar({ pedido: { plantId: HUD, formulaId: "f-h21", remito: "R" } })
  assert.ok(h21.every((x) => !x.usable))
  assert.equal(h21.find((x) => x.numero.endsWith("4101")).estado, "otro_hormigon")
  // Sin fórmula en el pedido (04/12): sirve la NP con un hormigón vinculado a una fórmula (de cualquier planta), con esa
  // fórmula y su planta; la del sistema, con la suya
  const sinF = clasificar({ pedido: { plantId: null, formulaId: null, remito: null } })
  assert.deepEqual(sinF.map((y) => [y.numero.slice(-4), y.estado, y.usable, y.formula_id, y.plant_id]), [
    ["4101", "sirve", true, "f-hud", HUD],
    ["4170", "sirve", true, "f-can", CAN],
    ["4230", "en_sistema", true, "f-hud", HUD],
    ["4290", "sirve", true, "f-hud", HUD],
    ["4150", "solo_bombeo", false, null, null],
  ])
  assert.deepEqual(sinF[0].formulas.map((f) => f.id), ["f-hud"])
  // Un artículo con dos fórmulas: hay que elegir (formula_id null, las dos en `formulas`)
  const dos = clasificar({ pedido: { plantId: null, formulaId: null, remito: null }, formulas: [F_HUD, { ...F_HUD, id: "f-hud-2", code: "H30 HUD PELQUE" }, F_CAN] })
  const d = dos.find((y) => y.numero.endsWith("4101"))
  assert.deepEqual([d.usable, d.formula_id, d.formulas.length], [true, null, 2])
  // Pedido X: las NP son de R
  const x = clasificar({ pedido: { plantId: HUD, formulaId: "f-hud", remito: "X" } })
  assert.equal(x.find((y) => y.numero.endsWith("4101")).estado, "otro_remito")
  assert.equal(x.find((y) => y.numero.startsWith("NP2")).estado, "sirve")
})

test("clasificarSaldo: una NP del sistema para devolver o devuelta no «sirve» aunque Zomatik la muestre pendiente", () => {
  const c = clasificar({ enSistema: [{ numero: "NP 0001-00004101", np_id: "np-x1", libre: 15, formula_id: "f-hud", plant_id: HUD, estado: "ok", saldo_decision: "devolver" }] })
  const x1 = c.find((x) => x.numero.endsWith("4101"))
  assert.deepEqual([x1.estado, x1.usable, x1.texto], ["cerrada", false, SC.MSJ_SALDO.cerrada])
})

test("pendienteDeRenglon (1b): lo pendiente del renglón de la NP en el reporte; NP o artículo que no está → null", () => {
  const nps = SC.parsearPendDet(fx("pend-det.html")).nps
  assert.deepEqual(SC.pendienteDeRenglon(nps, "NP 0001-00004101", "15", 10091114), { pendiente: 15, entregado: 48, remitos: ["RM 0001-00003401", "RM 0001-00003415"] })
  assert.equal(SC.pendienteDeRenglon(nps, "NP 0001-00004101", "16", 10091114), null)
  assert.equal(SC.pendienteDeRenglon(nps, "NP 0001-00004101", "15", 10091120), null)
})

// ---------------------------------------------------------------------------
// 7-8. Orden de las NP con saldo y plan del pedido
// ---------------------------------------------------------------------------

const s = (id, libre, fecha, extra = {}) => ({ id, numero: `NP 0001-0000${id}`, libre, fecha, fecha_zomatik: null, saldo_decision: null, remito: "R", ...extra })

test("npsParaUsar: la elegida primero, después el mismo artículo de la más vieja a la más nueva y al final el equivalente; afuera descartadas, fijas, cerradas, otro R/X y ya usadas", () => {
  const saldos = [s("4230", 1, "2026-10-09"), s("4170", 2, "2026-07-11", { equivalente: true }), s("4101", 15, "2026-03-14"), s("1900", 3, "2026-10-01", { formula_fija: true }), s("1950", 4, "2026-10-02", { saldo_decision: "devolver" }), s("1960", 0, "2026-10-03"), s("4290", 5, "2026-10-16", { remito: "X" })]
  assert.deepEqual(N.npsParaUsar({ saldos, remito: "R" }).map((x) => x.id), ["4101", "4230", "4170"])
  assert.deepEqual(N.npsParaUsar({ saldos, elegida: "4230", remito: "R" }).map((x) => x.id), ["4230", "4101", "4170"])
  assert.deepEqual(N.npsParaUsar({ saldos, remito: "R", descartadas: ["4101"] }).map((x) => x.id), ["4230", "4170"])
  assert.deepEqual(N.npsParaUsar({ saldos, remito: "X" }).map((x) => x.id), ["4290"])
  assert.deepEqual(N.npsParaUsar({ saldos, remito: "R", yaUsadas: ["4230"] }).map((x) => x.id), ["4101", "4170"])
  // Sin R/X: el de la primera
  assert.deepEqual(N.npsParaUsar({ saldos, elegida: "4290" }).map((x) => x.id), ["4290"])
  // La fecha de Zomatik manda sobre la del sistema
  assert.deepEqual(N.npsParaUsar({ saldos: [s("a", 1, "2026-01-01", { fecha_zomatik: "2026-12-01" }), s("b", 1, "2026-06-01")] }).map((x) => x.id), ["b", "a"])
})

test("líneas de la pantalla: «Toma 18 m³ de 3 NP (…) y 6 m³ van en una NP nueva.» / alcanza / una sola NP → null", () => {
  const nps = [{ numero: "NP 0001-00004101", libre: 15 }, { numero: "NP 0001-00004230", libre: 1 }, { numero: "NP 0001-00004170", libre: 2 }]
  assert.equal(N.lineaRepartoSaldo(24, nps), "Toma 18 m³ de 3 NP (NP …4101 15, NP …4230 1, NP …4170 2) y 6 m³ van en una NP nueva.")
  assert.equal(N.lineaRepartoSaldo(16, nps), "Toma 16 m³ de 2 NP (NP …4101 15, NP …4230 1). Alcanza con el saldo: no se hace NP nueva.")
  assert.equal(N.lineaRepartoSaldo(10, nps), null)
  assert.deepEqual(N.repartoSaldo(10, nps), { usa: [{ numero: "NP 0001-00004101", m3: 10 }], total: 10, resto: 0 })
  assert.equal(N.msjResumenSaldo([{ numero: "X1", m3: 15 }, { numero: "Y", m3: 1 }], 8), "El pedido usa el saldo de 2 NP: X1 15 m³ · Y 1 m³. Resto en NP nueva: 8 m³.")
})

const ped = (extra = {}) => ({ id: "p1", status: "scheduled", quantity_m3: 24, plant_id: HUD, client_id: "c1", formula_id: "f-hud", fecha: "2026-12-04", np_tipo: "saldo", ...extra })

test("planificarNp con saldo_nps [X1 15, Y 1, X2 2] y 24 m³ → usa 15, 1 y 2 y una NP adicional por 6; con una sola, como siempre", () => {
  const plan = N.planificarNp(ped({ saldo_nps: [{ id: "x1", libre: 15 }, { id: "y", libre: 1 }, { id: "x2", libre: 2, equivalente: true }] }), [])
  assert.deepEqual(plan.usar, [{ np_id: "x1", m3: 15 }, { np_id: "y", m3: 1 }, { np_id: "x2", m3: 2 }])
  assert.deepEqual(plan.crear.map((c) => [c.m3, c.tipo, c.es_adicional]), [[6, "nueva", true]])
  // 10 m³: solo X1
  assert.deepEqual(N.planificarNp(ped({ quantity_m3: 10, saldo_nps: [{ id: "x1", libre: 15 }, { id: "y", libre: 1 }] }), []).usar, [{ np_id: "x1", m3: 10 }])
  // saldo_np (una) igual que antes
  const viejo = N.planificarNp(ped({ quantity_m3: 8, saldo_np: { id: "y", libre: 1 } }), [])
  assert.deepEqual([viejo.usar, viejo.crear.map((c) => c.m3)], [[{ np_id: "y", m3: 1 }], [7]])
  // Con «NP nueva» la lista no se usa
  assert.deepEqual(N.planificarNp(ped({ np_tipo: "nueva", saldo_nps: [{ id: "x1", libre: 15 }] }), []).usar, [])
})

test("planificarNp: el uso de la NP del mismo hormigón de la otra planta no se desvincula por fórmula ni planta; uno que no es equivalente, sí", () => {
  const np = { id: "x2", n: 0, estado: "ok", tipo: "nueva", m3: 2, numero: "NP 0001-00004170", formula_id: "f-can", plant_id: CAN, client_id: "c1", fecha: "2026-12-04" }
  const conEq = N.planificarNp(ped({ quantity_m3: 2 }), [{ uso_id: "u1", m3: 2, np, libre: 0, equivalente: true }])
  assert.deepEqual(conEq.desvincular, [])
  const sinEq = N.planificarNp(ped({ quantity_m3: 2 }), [{ uso_id: "u1", m3: 2, np, libre: 0 }])
  assert.equal(sinEq.desvincular.length, 1)
  assert.match(sinEq.desvincular[0].motivo, /fórmula, planta/)
})

// ---------------------------------------------------------------------------
// Z1: el despacho que cae en el uso equivalente
// ---------------------------------------------------------------------------

test("planificarRemitos: la NP equivalente es apta (fórmula y planta distintas) en el orden de los usos; 24 m³ → X1 15, Y 1, X2 2 y la nueva 6", () => {
  const d = (id, m3) => ({ id, m3, remito: `R-${id}`, remito_tipo: "R", patente: null, formula_id: "f-hud", plant_id: HUD, created_at: `2026-12-04T1${id}:00:00Z` })
  const npz = (np_id, n, numero, m3_uso, extra = {}) => ({ np_id, n, estado: "ok", numero, zomatik_codigo: 100 + n, formula_id: "f-hud", plant_id: HUD, m3_uso, ...extra })
  const nps = [npz("x1", 0, "NP 0001-00004101", 15), npz("y", 0, "NP 0001-00004230", 1), npz("x2", 0, "NP 0001-00004170", 2, { formula_id: "f-can", plant_id: CAN, equivalentes: ["f-hud"] }), npz("nueva", 1, "NP 0001-00002200", 6)]
  const plan = Z.planificarRemitos([d(1, 8), d(2, 8), d(3, 8)], nps, new Set())
  assert.deepEqual(plan.problemas, [])
  assert.deepEqual(plan.remitos.map((r) => [r.np_id, r.m3]), [["x1", 15], ["y", 1], ["x2", 2], ["nueva", 6]])
  // Sin la marca de equivalente, el despacho no entra en X2 (fórmula y planta distintas)
  const sin = Z.planificarRemitos([d(1, 8), d(2, 8), d(3, 8)], nps.map((x) => ({ ...x, equivalentes: undefined })), new Set())
  assert.equal(sin.remitos.some((r) => r.np_id === "x2"), false)
  assert.equal(sin.problemas.length, 1)
  // Un despacho de otra fórmula (no la equivalente) tampoco entra en X2
  const otra = Z.planificarRemitos([d(1, 8), d(2, 8), { ...d(3, 8), formula_id: "f-otra" }], nps, new Set())
  assert.equal(otra.remitos.some((r) => r.np_id === "x2"), false)
})

test("textos del remito equivalente: la OF hecha y el remito a mano con «Remitir en Zomatik»; cerrado con los números", () => {
  assert.equal(Z.msjRemitoEquivalente("NP 0001-00004170", "Canning", "OF 0001-00003412"), "Es de la NP 0001-00004170 con el artículo de Canning (mismo hormigón): la OF 0001-00003412 ya está hecha. Remití estos m³ a mano en Zomatik contra esa NP y tocá «Remitir en Zomatik»: el sistema ve el remito y lo cierra.")
  assert.equal(Z.msjRemitoEquivalenteHecho(["RM 0001-00003900"]), "Remito hecho a mano (renglón de la otra planta): RM 0001-00003900.")
})

// ---------------------------------------------------------------------------
// 1b: traer una NP con remitos de antes
// ---------------------------------------------------------------------------

const leida = (remitos = ["RM 0001-00003401"]) => ({
  fila: { codigo: 157000, numero: "NP 0001-00004101", cliente: "CLIENTE FICTICIO SA", estado: "PEN", autorizacion: { porAutorizar: false, conRemito: true } },
  campos: { idcliente: "15893", numero: "0001-00004101", comprobante: "15", deposito: "113", depositoNombre: "REBUCRET", fecha_entrega: "2026-03-20", estado: "1", proyecto: 0, marcaSistema: false },
  renglones: [{ codigoArticulo: "10091114", nombreArticulo: "H30-620-10 C (HUD)", cantidad: 63 }],
  comprobantes: { remitos: remitos.map((numero) => ({ numero })), facturas: [] },
})
const pedT = { clienteCodigo: 15893, articulo: { codigo: 10091114, nombre: "H30-620-10 C (HUD)" }, depositoPlanta: 113, nombrePlanta: "Hudson", remito: "R" }

test("evaluarNpTraida (1b): con remitos y lo pendiente del reporte → ok con m3 = pendiente y los remitos leídos; sin el dato → con_remitos", () => {
  const sin = N.evaluarNpTraida({ ...leida(), pedido: pedT })
  assert.equal(sin.ok, false)
  assert.equal(sin.motivo, "con_remitos")
  const con = N.evaluarNpTraida({ ...leida(), pedido: pedT, previos: { "10091114": { pendiente: 15, entregado: 48 } } })
  assert.equal(con.ok, true)
  assert.equal(con.m3, 15)
  assert.deepEqual(con.previos, { remitos: ["RM 0001-00003401"], entregado: 48 })
  assert.ok(con.avisos.some((a) => /remitos de antes.*15 m³.*ajuste de esta NP va a mano/.test(a)))
  // El reporte dice que no queda nada de ese renglón
  const nada = N.evaluarNpTraida({ ...leida(), pedido: pedT, previos: { "10091114": { pendiente: 0, entregado: 63 } } })
  assert.equal(nada.motivo, "sin_m3")
  // El reporte trae otro renglón, no el del pedido
  assert.equal(N.evaluarNpTraida({ ...leida(), pedido: pedT, previos: { "10091120": { pendiente: 5, entregado: 1 } } }).motivo, "con_remitos")
  // El reporte no cierra con la NP leída (pendiente mayor que la cantidad, o entregado + pendiente ≠ cantidad) → con_remitos
  assert.equal(N.evaluarNpTraida({ ...leida(), pedido: pedT, previos: { "10091114": { pendiente: 70, entregado: 0 } } }).motivo, "con_remitos")
  assert.equal(N.evaluarNpTraida({ ...leida(), pedido: pedT, previos: { "10091114": { pendiente: 15, entregado: 40 } } }).motivo, "con_remitos")
  // Sin remitos en Zomatik, como siempre (la cantidad del renglón)
  const libre = N.evaluarNpTraida({ ...leida([]), pedido: pedT, previos: { "10091114": { pendiente: 15, entregado: 48 } } })
  assert.equal(libre.m3, 63)
  assert.equal(libre.previos, undefined)
})

// ---------------------------------------------------------------------------
// 5. saldoDelCliente (base y navegador simulados)
// ---------------------------------------------------------------------------

function baseMini(tablas, { robotLibre = true, sinPrevios = false } = {}) {
  const db = JSON.parse(JSON.stringify(tablas))
  const llamadas = []
  const consulta = (t) => {
    const st = { f: [], cols: "" }
    const correr = () => {
      if (sinPrevios && t === "zomatik_np" && /remitos_previos/.test(st.cols)) return { data: null, error: { code: "42703", message: "column zomatik_np.remitos_previos does not exist" } }
      return { data: (db[t] || []).filter((r) => st.f.every((f) => f(r))), error: null }
    }
    const q = {
      select(c) { st.cols = String(c ?? ""); return q },
      eq(c, v) { st.f.push((r) => r[c] === v); return q },
      neq(c, v) { st.f.push((r) => r[c] !== v); return q },
      in(c, vs) { st.f.push((r) => vs.includes(r[c])); return q },
      not(c, op, v) { st.f.push((r) => (r[c] ?? null) !== v); return q },
      or() { return q },
      order() { return q },
      limit() { return q },
      async maybeSingle() { const r = correr(); return { data: r.data?.[0] ?? null, error: r.error } },
      insert(v) { (db[t] ||= []).push(v); return Promise.resolve({ data: null, error: null }) },
      then(ok, mal) { return Promise.resolve(correr()).then(ok, mal) },
    }
    return q
  }
  return {
    db, llamadas,
    from: consulta,
    async rpc(n, a) {
      llamadas.push(n)
      if (n === "zomatik_robot_tomar") return { data: robotLibre, error: null }
      return { data: null, error: null }
    },
  }
}
const tablasSaldo = (extra = {}) => ({
  clients: [{ id: "c1", name: "CLIENTE FICTICIO SA", zomatik_codigo: 15893 }, { id: "c2", name: "SIN VINCULO", zomatik_codigo: null }],
  zomatik_clientes: [{ codigo: 15893, razon_social: "CLIENTE FICTICIO SA" }],
  plants: [{ id: HUD, name: "Hudson" }, { id: CAN, name: "Canning" }],
  zomatik_np_config: [{ plant_id: HUD, activo: true, deposito: 113 }, { plant_id: CAN, activo: true, deposito: 116 }],
  formulas: [F_HUD, F_CAN, F_H21],
  zomatik_articulos: [{ codigo: 10099991, linea: "Servicios" }, { codigo: 10091114, linea: "Hormigón" }],
  zomatik_np: [{ id: "np-y", numero: "NP 0001-00004230", formula_id: "f-hud", plant_id: HUD, estado: "ok", m3: 1, saldo_decision: null }],
  zomatik_np_uso: [], scheduled_dispatches: [], zomatik_np_ajustes: [], activity_log: [],
  ...extra,
})
const depSaldo = (leer) => ({ navegadorLectura: async () => ({}), leer, ahora: () => Date.parse("2026-12-04T13:42:00Z"), esperar: async () => {} })

test("saldoDelCliente: lee el reporte con el turno del robot (y lo suelta), cruza con el sistema y clasifica; sin montos", async () => {
  const sb = baseMini(tablasSaldo())
  let pedido = null
  const r = await SS.saldoDelCliente({ clientId: "c1", formulaId: "f-hud", remito: "R", usuario: "Juan", sb, dep: depSaldo(async (_nav, o) => { pedido = o; return SC.parsearPendDet(fx("pend-det.html")).nps }) })
  assert.equal(r.ok, true)
  assert.deepEqual(pedido, { idcliente: 15893, cliente: "CLIENTE FICTICIO SA" })
  assert.deepEqual(r.nps.map((x) => x.estado), ["sirve", "en_sistema", "equivalente", "solo_bombeo", "otro_remito"])
  assert.equal(r.conPrevios, true)
  assert.ok(sb.llamadas.includes("zomatik_robot_soltar"))
  assert.doesNotMatch(JSON.stringify(r), /\$|precio/i)
  // Sin la migración 1b: la NP con remitos de antes no se usa
  const r2 = await SS.saldoDelCliente({ clientId: "c1", formulaId: "f-hud", remito: "R", usuario: "Juan", sb: baseMini(tablasSaldo(), { sinPrevios: true }), dep: depSaldo(async () => SC.parsearPendDet(fx("pend-det.html")).nps) })
  assert.equal(r2.conPrevios, false)
  assert.equal(r2.nps.find((x) => x.numero.endsWith("4101")).estado, "con_remitos")
})

test("saldoDelCliente: sin vínculo, ocupado, Zomatik no responde y no se entiende (Actividad sin el HTML); el turno se suelta siempre", async () => {
  const nunca = async () => { throw new Error("no debería leer") }
  assert.equal((await SS.saldoDelCliente({ clientId: "c2", usuario: "Juan", sb: baseMini(tablasSaldo()), dep: depSaldo(nunca) })).motivo, "cliente_sin_vinculo")
  assert.equal((await SS.saldoDelCliente({ clientId: "c1", usuario: "Juan", sb: baseMini(tablasSaldo({ zomatik_np_config: [] })), dep: depSaldo(nunca) })).motivo, "apagada")
  let t = 0
  const ocupado = await SS.saldoDelCliente({ clientId: "c1", usuario: "Juan", sb: baseMini(tablasSaldo(), { robotLibre: false }), dep: { ...depSaldo(nunca), ahora: () => (t += 4000) } })
  assert.equal(ocupado.motivo, "ocupado")
  const sbZ = baseMini(tablasSaldo())
  const z = await SS.saldoDelCliente({ clientId: "c1", usuario: "Juan", sb: sbZ, dep: depSaldo(async () => { throw Object.assign(new Error("x"), { codigo: "sin_respuesta" }) }) })
  assert.equal(z.motivo, "zomatik")
  assert.ok(sbZ.llamadas.includes("zomatik_robot_soltar"))
  const sbF = baseMini(tablasSaldo())
  const f = await SS.saldoDelCliente({ clientId: "c1", usuario: "Juan", sb: sbF, dep: depSaldo(async () => SC.parsearPendDet("<html>nada</html>")) })
  assert.equal(f.motivo, "no_se_entiende")
  assert.equal(f.error, SC.MSJ_SALDO.no_se_entiende)
  assert.ok(sbF.llamadas.includes("zomatik_robot_soltar"))
  const act = sbF.db.activity_log[0]
  assert.equal(act.details.Paso, "pend_det")
  assert.equal(typeof act.details["Largo de la respuesta"], "number")
  // Un error nuestro (no de Zomatik) sube, pero el turno se suelta igual
  const sbE = baseMini(tablasSaldo())
  await assert.rejects(SS.saldoDelCliente({ clientId: "c1", usuario: "Juan", sb: sbE, dep: depSaldo(async () => { throw new TypeError("bug") }) }))
  assert.ok(sbE.llamadas.includes("zomatik_robot_soltar"))
})

test("alerta «Ojo: este cliente tiene saldo a favor en Zomatik»: cuenta las pendientes de Zomatik y las del sistema con libre, sin repetir", () => {
  const z = [{ numero: "NP 0001-00004101" }, { numero: "NP2 0001-00004101" }]
  const sis = [{ numero: "NP 0001-00004101", libre: 3 }, { numero: "NP 0001-00004230", libre: 1 }, { numero: "NP 0001-00004240", libre: 0 }, { numero: "NP 0001-00004250", libre: 5, saldo_decision: "devolver" }]
  assert.equal(SC.cuentaAlertaSaldo(z, sis), 3)
  assert.equal(SC.cuentaAlertaSaldo(null, null), 0)
  assert.equal(SC.textoAlertaSaldo(3), "Ojo: este cliente tiene saldo a favor en Zomatik (3 NP pendientes).")
  assert.equal(SC.textoAlertaSaldo(1), "Ojo: este cliente tiene saldo a favor en Zomatik (1 NP pendiente).")
  assert.match(SC.textoAlertaSaldo(0), /^Ojo: /)
})

test("pie de la caja: «Sirven 18 m³ de 24 · NP nueva por 6» / alcanza / sin m³ del pedido", () => {
  assert.equal(SC.MSJ_SALDO.pie(18, 24), "Sirven 18 m³ de 24 · NP nueva por 6")
  assert.equal(SC.MSJ_SALDO.pie(18, 16), "Sirven 18 m³ de 16 · alcanza, sin NP nueva")
  assert.equal(SC.MSJ_SALDO.pie(2.5, 0), "Sirven 2,5 m³")
  assert.equal(SC.MSJ_SALDO.titulo("CLIENTE FICTICIO SA"), "Saldo a favor de CLIENTE FICTICIO SA en Zomatik")
})

test("caja: el reparto que hace el servidor y los errores cortos de traer", () => {
  assert.equal(SC.MSJ_SALDO.reparto([{ numero: "NP 0001-00004101", m3: 15 }, { numero: "NP 0001-00004230", m3: 1 }], 8), "Toma 15 de la NP …4101 + 1 de la …4230 + NP nueva por 8")
  assert.equal(SC.MSJ_SALDO.reparto([{ numero: "NP 0001-00004101", m3: 10 }], 0), "Toma 10 de la NP …4101 · alcanza, sin NP nueva")
  assert.equal(SC.motivoCortoTraer("otro_deposito", "La NP es de Hudson y el pedido de Canning: …"), "es de otro depósito: va a mano")
  assert.equal(SC.motivoCortoTraer("raro", "texto"), "texto")
  // Una NP del renglón de Canning ya en el sistema registrada en Hudson: dice Canning
  const c = clasificar({ enSistema: [{ numero: "NP 0001-00004170", np_id: "np-x2", libre: 2, formula_id: "f-can", plant_id: HUD, estado: "ok" }] })
  const x2 = c.find((x) => x.numero.endsWith("4170"))
  assert.deepEqual([x2.estado, x2.equivalente, x2.texto], ["en_sistema", true, "Canning · mismo hormigón · ya en el sistema"])
})

test("caja con casillas (04/12): el botón dice si trae las marcadas que faltan", () => {
  assert.equal(SC.MSJ_SALDO.usar_marcadas(0), "Usar el saldo marcado")
  assert.equal(SC.MSJ_SALDO.usar_marcadas(1), "Traer la marcada y usarla")
  assert.equal(SC.MSJ_SALDO.usar_marcadas(2), "Traer las 2 marcadas y usarlas")
  assert.equal(SC.MSJ_SALDO.ninguna, "Ninguna marcada: va NP nueva")
})

// ---------------------------------------------------------------------------
// NP reservada por un pedido viejo que no se despachó (08/12, docs/specs/2026-12-04-np-reservada-vieja.md 8.4)
// ---------------------------------------------------------------------------

test("clasificarSaldo: la NP del sistema reservada por un pedido viejo → con la función, en_sistema usable con 40; sin ella, reservada_vieja", () => {
  const RES = { m3: 40, pedidos: [{ id: "v1", dia: "2026-11-21", m3: 40, suspendido: false }] }
  const fila = (pasarVieja) => ({ numero: "NP 0001-00004230", np_id: "np-y", libre: 0, formula_id: "f-hud", plant_id: HUD, estado: "ok", reservada: RES, pasarVieja })
  const con = clasificar({ enSistema: [fila(true)] }).find((x) => x.numero.endsWith("4230"))
  assert.deepEqual([con.estado, con.usable, con.libre, con.texto, con.np_id], ["en_sistema", true, 40, "reservada por el pedido del 21/11 (no salió)", "np-y"])
  const sin = clasificar({ enSistema: [fila(false)] }).find((x) => x.numero.endsWith("4230"))
  assert.deepEqual([sin.estado, sin.usable, sin.texto], ["reservada_vieja", false, "reservada por el pedido del 21/11 (no salió)"])
  // Sin fórmula en el pedido: igual
  const sinF = clasificar({ enSistema: [fila(true)], pedido: { plantId: null, formulaId: null, remito: null } }).find((x) => x.numero.endsWith("4230"))
  assert.deepEqual([sinF.estado, sinF.usable, sinF.libre], ["en_sistema", true, 40])
  const sinFsin = clasificar({ enSistema: [fila(false)], pedido: { plantId: null, formulaId: null, remito: null } }).find((x) => x.numero.endsWith("4230"))
  assert.deepEqual([sinFsin.estado, sinFsin.usable], ["reservada_vieja", false])
  // Sin reserva: como hoy
  const comun = clasificar().find((x) => x.numero.endsWith("4230"))
  assert.deepEqual([comun.estado, comun.libre, comun.texto], ["en_sistema", 1, "ya en el sistema"])
})

test("parsearPendDet: Zomatik redondea los m³ a entero (300 − 287 y dice 14): con enteros se acepta 1 de diferencia (09/12, La Tercera)", () => {
  const { nps } = SC.parsearPendDet(pagina(`${ENC("NP 0001-00001115, Fecha: 15/07/2026, FIDEICOMISO LA TERCERA, , , F.Entrega: 04/08/2026")}${REN("10090039", "H40-612-15 B (CAN)", "300", "287", "14")}${TOTAL("14")}`))
  assert.equal(nps.length, 1)
  assert.deepEqual([nps[0].renglones[0].cantidad, nps[0].renglones[0].entregado, nps[0].renglones[0].pendiente], [300, 287, 14])
})

// 15/12/2026: un cliente sin NP pendientes → Zomatik no muestra la tabla (ni títulos ni total). Es «sin pendientes», no un
// error de formato. Otra página sin la tabla (no es el reporte) o con un «NP 0001-…» suelto sigue siendo «formato».
test("parsearPendDet: el reporte sin tabla de un cliente sin pendientes da lista vacía; otra página, formato", () => {
  const pagina = (cuerpo) => `<html><body><div>REPORTE OC SIN NP</div><form action="reporte_pendientesentregadetallado.php?enviado=1" method="POST" name="formulario"><select name="bus_sucursal"><option>REBUCRET</option></select></form>${cuerpo}</body></html>`
  assert.deepEqual(SC.parsearPendDet(pagina("")), { nps: [] })
  assert.throws(() => SC.parsearPendDet("<html><body><p>Sesión vencida</p></body></html>"), (e) => e.codigo === "formato")
  assert.throws(() => SC.parsearPendDet(pagina("<p>NP 0001-00009999, Fecha: 01/12/2026</p>")), (e) => e.codigo === "formato")
})
