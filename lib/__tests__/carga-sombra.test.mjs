// Pruebas del modo sombra de la etapa B (docs/specs/2026-12-23-carga-sombra.md, sección 8).
// Puras y con una base SIMULADA en memoria (la misma idea que carga-puente.test.mjs). Sin red, sin Indumix y sin la
// base real. Todo inventado: ni patentes, ni clientes, ni remitos reales.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as S from "../carga/sombra.ts"
import * as SS from "../carga/sombra-servidor.ts"
import * as ES from "../carga/emparejar-servidor.ts"
import * as R from "../carga/receta.ts"

const PUESTO = "11111111-1111-4111-8111-111111111111"
const PLANTA = "22222222-2222-4222-8222-222222222222"
const T0 = Date.UTC(2026, 11, 17, 13, 0, 0) // 10:00 en Argentina
const iso = (ms) => new Date(ms).toISOString()
const MIN = 60_000

// ── Base en memoria (lo justo del cliente de Supabase) ──
function baseFalsa(tablas = {}, o = {}) {
  const db = JSON.parse(JSON.stringify(tablas))
  let n = 0
  class Q {
    constructor(t) { this.t = t; this.f = []; this.op = "select"; this.vals = null; this.uno = false }
    select() { return this }
    eq(c, v) { this.f.push((r) => r[c] === v); return this }
    neq(c, v) { this.f.push((r) => r[c] !== v); return this }
    in(c, vs) { this.f.push((r) => vs.includes(r[c])); return this }
    is(c, v) { this.f.push((r) => (r[c] ?? null) === v); return this }
    not(c, op, v) {
      if (op === "in") { const vs = String(v).replace(/[()]/g, "").split(","); this.f.push((r) => !vs.includes(r[c])); return this }
      this.f.push((r) => (r[c] ?? null) !== v); return this
    }
    gte(c, v) { this.f.push((r) => r[c] != null && r[c] >= v); return this }
    lte(c, v) { this.f.push((r) => r[c] != null && r[c] <= v); return this }
    lt(c, v) { this.f.push((r) => r[c] != null && r[c] < v); return this }
    order(c, op) { this.orden = [c, op?.ascending !== false]; return this }
    limit(x) { this.lim = x; return this }
    range(a, b) { this.rango = [a, b]; return this }
    maybeSingle() { this.uno = true; return this }
    single() { this.uno = true; return this }
    delete() { this.op = "delete"; return this }
    update(v) { this.op = "update"; this.vals = v; return this }
    insert(v) { this.op = "insert"; this.vals = v; return this }
    then(ok, mal) {
      o.llamadas?.push(`${this.op} ${this.t}`)
      const p = o.lento ? new Promise((r) => setTimeout(() => r(this.correr()), o.lento)) : Promise.resolve(this.correr())
      return p.then(ok, mal)
    }
    choque(fila, excepto) {
      const filas = db[this.t] || []
      if (this.t === "cargas" && fila.dispatch_id && !fila.completa_carga_id && !["cancelada", "anulada"].includes(fila.estado)
        && filas.some((r) => r !== excepto && r.dispatch_id === fila.dispatch_id && !r.completa_carga_id && !["cancelada", "anulada"].includes(r.estado)))
        return { code: "23505", message: 'duplicate key value violates unique constraint "cargas_despacho_principal_key"' }
      if (this.t === "cargas_eventos" && fila.pedido && filas.some((r) => r !== excepto && r.pedido === fila.pedido))
        return { code: "23505", message: "duplicate key value violates unique constraint pedido_key" }
      return null
    }
    correr() {
      if (o.fallaSelect?.includes(this.t) && this.op === "select") return { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }
      const filas = (db[this.t] ||= [])
      const pasa = (r) => this.f.every((f) => f(r))
      if (this.op === "insert") {
        const nuevas = []
        for (const v of [].concat(this.vals)) {
          const fila = { id: `${this.t}-${++n}`, created_at: new Date(sb.ahora + n).toISOString(), ...v }
          if (this.t === "cargas") { fila.simulada ??= false; fila.completa_carga_id ??= null; fila.dispatch_id ??= null; fila.resolucion ??= null }
          if (this.t === "alertas_carga") fila.estado ??= "abierta"
          const e = this.choque(fila, null)
          if (e) return { data: null, error: e }
          filas.push(fila)
          nuevas.push({ ...fila })
        }
        return { data: this.uno ? nuevas[0] : nuevas, error: null }
      }
      if (this.op === "update") {
        const tocadas = filas.filter(pasa)
        for (const r of tocadas) { const e = this.choque({ ...r, ...this.vals }, r); if (e) return { data: null, error: e } }
        for (const r of tocadas) Object.assign(r, this.vals)
        return { data: tocadas.map((r) => ({ ...r })), error: null }
      }
      if (this.op === "delete") { db[this.t] = filas.filter((r) => !pasa(r)); return { data: null, error: null } }
      let r = filas.filter(pasa).map((x) => JSON.parse(JSON.stringify(x)))
      if (this.orden) { const [c, asc] = this.orden; r.sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (asc ? 1 : -1)) }
      if (this.rango) r = r.slice(this.rango[0], this.rango[1] + 1)
      if (this.lim != null) r = r.slice(0, this.lim)
      return { data: this.uno ? r[0] ?? null : r, error: null }
    }
  }
  const sb = { db, ahora: T0, from: (t) => new Q(t) }
  return sb
}

const PU = { id: PUESTO, plant_id: PLANTA, nombre: "Canning · Indumix", sistema: "indumix", etapa: "lectura" }
const desp = (id, minAntes, extra = {}) => ({
  id, plant_id: PLANTA, remito: id.replace(/\D/g, ""), remito_tipo: "R", created_at: iso(T0 - minAntes * MIN), mixer_id: `m-${id}`, formula_id: "F",
  scheduled_dispatch_id: null, quantity_m3: 8, is_test_dispatch: false, mixers: { license_plate: `AA${id.replace(/\D/g, "").slice(-3).padStart(3, "0")}CC`, capacity_m3: 8 }, clients: { name: "Cliente A" }, ...extra,
})
function baseReal(extra = {}, o = {}) {
  return baseFalsa({
    puestos_carga: [{ ...PU, activo: true }], dispatches: [], cargas: [], cargas_eventos: [], alertas_carga: [], viajes: [], scheduled_dispatches: [],
    puesto_recetas: [{ puesto_id: PUESTO, numero: 3, formula_id: "F" }], puesto_salidas: [], materials: [], recetas_planta_actual: [], mixers: [],
    formulas: [{ id: "F", code: "H-F", plant_id: PLANTA, formula_materials: [] }, { id: "G", code: "H-G", plant_id: PLANTA, formula_materials: [] }], ...extra,
  }, o)
}
let nEv = 0
const evento = (tipo, contador, datos = {}, o = {}) => ({ id: (++nEv).toString(16).padStart(32, "0"), tipo, at_pc: null, contador, fin_estimado: false, datos, ...o })
const proxima = (id, dispatchId, minAntes = 5) => ({ id, puesto_id: PUESTO, plant_id: PLANTA, estado: "pendiente", origen: "indumix", dispatch_id: dispatchId, pedido_id: null, viaje_id: null, created_at: iso(T0 - minAntes * MIN), created_by: "Plantista", simulada: false, completa_carga_id: null, resolucion: null })

/** Los controles de una orden con su texto (la foto guarda códigos) */
const C = (o, f = { recetas_leidas: false }) => S.controlesDe(o, f)
/** Contexto de una orden para las pruebas puras */
const ctx = (o = {}) => ({ inicio: T0, mapa: new Map([["F", 3]]), editadas: [], recetas: [], formulas: new Map([["F", { id: "F", code: "H-F", materiales: [] }]]), salidas: [], materiales: [], ...o })
const despOrden = (o = {}) => ({ id: "d886", remito: "886", remito_tipo: "R", created_at: iso(T0 - 10 * MIN), quantity_m3: 8, mixer_id: "m1", formula_id: "F", patente: "AA303CC", capacidad: 8, cliente: "Cliente A", m3_pedido: 16, ...o })

/** Una foto armada a mano para las pruebas del veredicto */
function foto(cola, o = {}) {
  return { v: S.VERSION_SOMBRA, inicio_at: iso(T0), calculada_at: iso(T0 + 2000), tardia: false, contador: 34, indumix: { receta: 3, m3: 8, cliente: null, camion: null, observacion: null }, elegida: null, cola, fifo: cola[0]?.k ?? null, planta: { anterior: null, libre_desde: null, ventana_s: null }, recetas_editadas: [], recetas_leidas: false, ...o }
}
const tx = (valor = null) => ({ valor, valores: valor ? [{ valor, at: iso(T0), corrido: false }] : [], correcciones: 0 })
const verdad = (o = {}) => ({ dispatch_id: "d886", remito: "886", remito_tipo: "R", m3: 8, mixer_id: "m1", patente: "AA303CC", formula_id: "F", formula: "H-F", pedido_id: null, viaje_id: null, cliente: "Cliente A", ...o })
const entrada = (o = {}) => ({
  carga: { id: "k34", contador: 34, inicio_at: iso(T0), fin_at: iso(T0 + 8 * MIN), m3: 8, receta: 3, dispatch_id: "d886", sin_despacho: false, revisada: false },
  foto: null, camion: tx(), remito: tx(), verdad: verdad(), personaUnio: false, explicaciones: [], gps: null, conGps: new Set(), ...o,
})

// ───────────────────────────── 1 · Textos ─────────────────────────────

test("1 · textoParaIndumix: mayúsculas, sin tildes, Ñ → N, corte a 20; un remito con un carácter fuera de la lista frena", () => {
  assert.deepEqual(S.textoParaIndumix("Cliente Ñandú S.A.", 20), { texto: "CLIENTE NANDU S.A.", perdio: false, corto: false })
  const largo = S.textoParaIndumix("Cliente con un nombre muy largo", 20)
  assert.equal(largo.corto, true)
  assert.ok(largo.texto.length <= 20)
  assert.equal(S.textoParaIndumix("a   b", 20).texto, "A B")
  assert.equal(S.controlTextos({ remito: "886#", patente: "AA303CC", cliente: "Cliente A" }).r, "freno")
  assert.equal(S.controlTextos({ remito: "886", patente: "AA303CC", cliente: "Cliente A" }).r, "ok")
  assert.equal(S.controlTextos({ remito: "886", patente: "AA303CC", cliente: "Cliente con un nombre muy largo" }).r, "aviso", "el cliente acortado solo avisa")
})

// ───────────────────────────── 2 y 3 · Órdenes ─────────────────────────────

test("2 · orden desde un despacho: con mapa F → 3 da receta 3, m³, «AA 303 CC», «886»; sin mapa, receta null y freno receta_mapa", () => {
  const o = S.ordenDesdeDespacho(despOrden(), ctx())
  assert.deepEqual(o.escribe, { receta: 3, m3: 8, cliente: "CLIENTE A", camion: "AA 303 CC", observacion: "886" })
  assert.equal(o.k, "d:d886")
  assert.equal(o.c.receta_mapa, undefined)
  assert.equal(o.c.remito, undefined)
  assert.equal(C(o).receta_huella.r, "no_evaluable", "sin recetas leídas el contenido no se evalúa (12.3)")
  assert.equal(o.c.receta_huella, undefined, "lo que es igual para toda la foto no se guarda en cada orden")
  const sin = S.ordenDesdeDespacho(despOrden(), ctx({ mapa: new Map() }))
  assert.equal(sin.escribe.receta, null)
  assert.equal(sin.c.receta_mapa, "f", "se guarda solo el código")
  assert.deepEqual(C(sin).receta_mapa, { r: "freno", t: "Fórmula sin receta en la planta" })
  // Observación = solo el número (12.4), aunque el remito sea X
  assert.equal(S.ordenDesdeDespacho(despOrden({ remito_tipo: "X" }), ctx()).escribe.observacion, "886")
})

test("3 · programado: viaje de 8 m³ → 8, sin Observación y freno remito; pedido con 5 pendientes y 8 por viaje → 5", () => {
  const v = S.ordenDesdeProgramado({ tipo: "viaje", viaje_id: "v1", pedido_id: "P1", hora: iso(T0 + 30 * MIN), m3: 8, pendiente: 16, mixer_id: "m1", patente: "AA303CC", capacidad: 8, formula_id: "F", cliente: "Cliente A" }, ctx())
  assert.equal(v.escribe.m3, 8)
  assert.equal(v.escribe.observacion, "")
  assert.equal(C(v).remito.r, "freno")
  assert.equal(v.k, "v:v1")
  const p = S.ordenDesdeProgramado({ tipo: "pedido", viaje_id: null, pedido_id: "P2", hora: iso(T0), m3: null, pendiente: 5, m3_por_viaje: 8, mixer_id: null, patente: null, capacidad: null, formula_id: "F", cliente: "Cliente B" }, ctx())
  assert.equal(p.escribe.m3, 5)
  assert.equal(C(p).camion.r, "freno")
})

// ───────────────────────────── 4 · Controles ─────────────────────────────

test("4 · controles: m³ de más para el camión, más que el pendiente, receta editada hace 2 h, anterior sin «Fin», ventana de 8 s", () => {
  assert.deepEqual(C(S.ordenDesdeDespacho(despOrden({ quantity_m3: 9 }), ctx())).m3_rango, { r: "freno", t: "9 m³ en un camión de 8" })
  const p = S.ordenDesdeProgramado({ tipo: "viaje", viaje_id: "v1", pedido_id: "P1", hora: iso(T0), m3: 8, pendiente: 6, mixer_id: "m1", patente: "AA303CC", capacidad: 8, formula_id: "F", cliente: "Cliente A" }, ctx())
  assert.equal(C(p).m3_pedido.r, "freno")
  const ed = S.ordenDesdeDespacho(despOrden(), ctx({ editadas: [{ receta: 3, at: iso(T0 - 2 * 60 * MIN) }] }))
  assert.deepEqual(C(ed).receta_editada, { r: "freno", t: "La receta 3 se editó en Indumix en las últimas 24 h" })
  assert.equal(S.ordenDesdeDespacho(despOrden(), ctx({ editadas: [{ receta: 3, at: iso(T0 - 30 * 60 * MIN) }] })).c.receta_editada, undefined, "hace 30 h ya no frena")
  const o = S.ordenDesdeDespacho(despOrden({ created_at: iso(T0 - 8000) }), ctx())
  const pl = S.controlesPlanta({ inicio_at: iso(T0), elegida: null, planta: { anterior: { carga_id: "k33", contador: 33, fin_at: iso(T0 - 60000), por: "arranco_otra" }, libre_desde: iso(T0 - 60000), ventana_s: null } }, o)
  assert.equal(pl.planta_libre.r, "freno")
  assert.equal(pl.ventana.r, "aviso", "el despacho se grabó 8 s antes de arrancar")
  const bien = S.controlesPlanta({ inicio_at: iso(T0), elegida: null, planta: { anterior: { carga_id: "k33", contador: 33, fin_at: iso(T0 - 60000), por: "proceso_fin" }, libre_desde: iso(T0 - 60000), ventana_s: null } }, S.ordenDesdeDespacho(despOrden(), ctx()))
  assert.equal(bien.planta_libre.r, "ok")
  assert.equal(bien.ventana.r, "ok")
  // Tolva 1: solo aviso (12.9)
  const salidas = [{ salida: "arido_1", nombre_planta: "6/12", material_id: "p612", unidad_planta: "kg", factor: 1, alternativas: ["p612", "p620"] }]
  const c2 = ctx({ salidas, formulas: new Map([["F", { id: "F", code: "H-F", materiales: [{ material_id: "p620", cantidad: 900 }] }]]) })
  assert.equal(C(S.ordenDesdeDespacho(despOrden(), c2), { tolva_mapa: true }).tolva_1.r, "aviso")
  assert.equal(C(S.ordenDesdeDespacho(despOrden(), ctx())).tolva_1.t, "Sin mapa de la Tolva 1")
})

test("M7 · contenido de la receta: sin ninguna leída «el puente no lee»; con recetas leídas y sin ese número, «no está entre las leídas»", () => {
  const o = S.ordenDesdeDespacho(despOrden(), ctx())
  assert.equal(C(o).receta_huella.t, "El puente no lee las recetas todavía")
  const leidas = ctx({ recetas: [{ numero: 7, salidas: [{ salida: "cemento", valor: 300 }] }] })
  const o2 = S.ordenDesdeDespacho(despOrden(), leidas)
  assert.deepEqual(C(o2, { recetas_leidas: true }).receta_huella, { r: "no_evaluable", t: "La receta 3 no está entre las leídas" })
  const sinNum = S.ordenDesdeDespacho(despOrden(), ctx({ ...leidas, mapa: new Map() }))
  assert.equal(C(sinNum, { recetas_leidas: true }).receta_huella.t, "Sin número de receta")
})

// ───────────────────────────── 5 · Corrimiento ─────────────────────────────

test("5 · corrimiento: el camión del siguiente queda tachado; remito corregido sin corrimiento → el último y «corregido 1 vez»", () => {
  const cam = S.textosEfectivos([{ valor: "AA-303", at: iso(T0) }, { valor: "AA404DD", at: iso(T0 + 60000) }], "AA404DD", "patente")
  assert.equal(cam.valor, "AA-303")
  assert.deepEqual(cam.valores.map((x) => [x.valor, x.corrido]), [["AA-303", false], ["AA404DD", true]])
  assert.equal(cam.correcciones, 0)
  const rem = S.textosEfectivos([{ valor: "886-2", at: iso(T0) }, { valor: "886 - 3", at: iso(T0 + 60000) }], null, "remito")
  assert.equal(rem.valor, "886 - 3")
  assert.equal(rem.correcciones, 1)
  // Los rótulos de Indumix no cuentan, ni los repetidos seguidos
  const r2 = S.textosEfectivos([{ valor: "Observacion", at: null }, { valor: "886", at: null }, { valor: "886", at: null }], null, "remito")
  assert.equal(r2.valores.length, 1)
  assert.equal(S.textosEfectivos([], null, "remito").valor, null)
  // M8: un repetido con otro formato («AA-303» y «AA303») no es una corrección
  const rep = S.textosEfectivos([{ valor: "AA-303", at: iso(T0) }, { valor: "AA303", at: iso(T0 + 60000) }], null, "patente")
  assert.equal(rep.valores.length, 1)
  assert.equal(rep.correcciones, 0)
})

// ───────────────────────────── 6 · Segunda tanda ─────────────────────────────

test("6 · segunda tanda: 4 + 4 m³, misma receta, 6 min, despacho de 8 → la 2ª es «Partida» y la 1ª compara con 8 ✓", () => {
  const ant = { receta: 3, fin_at: iso(T0), m3: 4 }
  const n = { receta: 3, inicio_at: iso(T0 + 6 * MIN), m3: 4, dispatch_id: null }
  assert.equal(S.esSegundaTanda(ant, n, 8), true)
  assert.equal(S.esSegundaTanda(ant, { ...n, inicio_at: iso(T0 + 20 * MIN) }, 8), false)
  assert.equal(S.esSegundaTanda(ant, { ...n, receta: 5 }, 8), false)
  const o = S.ordenDesdeDespacho(despOrden(), ctx())
  const f = foto([o], { indumix: { receta: 3, m3: 4, cliente: null, camion: null, observacion: null } })
  const primera = S.veredictoSombra(entrada({ foto: f, m3ConTanda: 8, personaUnio: true }))
  assert.equal(primera.grupo, "medida")
  assert.equal(primera.campos.m3.r, "ok")
  const segunda = S.veredictoSombra(entrada({ foto: { ...f, inicio_at: iso(T0 + 14 * MIN) }, carga: { ...entrada().carga, id: "k35", dispatch_id: null }, verdad: null, partida: true }))
  assert.equal(segunda.grupo, "partida")
  // M3: unida con «completar» (tiene el despacho de la anterior) también es la 2ª tanda, aunque pase la regla
  assert.equal(S.esSegundaTanda({ ...ant, id: "k34" }, { ...n, dispatch_id: "d886", inicio_at: iso(T0 + 40 * MIN), completa_de: "k34" }, 8), true)
  assert.equal(S.esSegundaTanda({ ...ant, id: "k33" }, { ...n, dispatch_id: "d886", completa_de: "k34" }, 8), false)
})

// ───────────────────────────── 7 a 11 · Veredicto ─────────────────────────────

test("7 · verdad verificada: unida por la «Próxima carga» sin texto, GPS ni persona → camión y remito «?»; con el remito tipeado → verificada", () => {
  const o = S.ordenDesdeDespacho(despOrden(), ctx())
  const f = foto([o], { elegida: { carga_id: "k34", dispatch_id: "d886", pedido_id: null, viaje_id: null, at: iso(T0 - 5 * MIN), por: "Plantista" } })
  const sinEv = S.veredictoSombra(entrada({ foto: f }))
  assert.equal(sinEv.verificada, false)
  assert.equal(sinEv.campos.camion.r, "duda")
  assert.equal(sinEv.campos.remito.r, "duda")
  assert.equal(sinEv.orden, "elegida")
  assert.equal(sinEv.seleccion.elegida, null, "la selección se cuenta solo con la verdad verificada")
  const conTexto = S.veredictoSombra(entrada({ foto: f, remito: tx("886") }))
  assert.equal(conTexto.verificada, true)
  assert.deepEqual(conTexto.evidencias, ["remito tipeado en Indumix"])
  assert.equal(conTexto.campos.remito.r, "ok")
  assert.equal(conTexto.campos.camion.r, "ok", "sin patente tipeada: coincide o vacío")
  assert.equal(conTexto.seleccion.elegida, true)
  assert.equal(conTexto.b.r, "escribe")
})

test("8 · veredicto de receta: 3/3 ✓; 3/5 «a explicar» (cuenta como del sistema); explicada «planta» no cuenta; «sistema» sí", () => {
  const o = S.ordenDesdeDespacho(despOrden(), ctx())
  assert.equal(S.veredictoSombra(entrada({ foto: foto([o]) })).campos.receta.r, "ok")
  const f5 = foto([o], { indumix: { receta: 5, m3: 8, cliente: null, camion: null, observacion: null } })
  const ax = S.veredictoSombra(entrada({ foto: f5 }))
  assert.equal(ax.campos.receta.r, "a_explicar")
  assert.equal(ax.delSistema, true)
  const exp = (causa, at = iso(T0 + 3600000)) => ({ campo: "receta", causa, nota: null, usuario: "Revisor", at })
  const pl = S.veredictoSombra(entrada({ foto: f5, explicaciones: [exp("planta")] }))
  assert.equal(pl.campos.receta.r, "planta")
  assert.equal(pl.delSistema, false)
  const si = S.veredictoSombra(entrada({ foto: f5, explicaciones: [exp("planta", iso(T0 + 1000)), exp("sistema", iso(T0 + 2000))] }))
  assert.equal(si.campos.receta.r, "sistema", "vale la última explicación")
  assert.equal(si.delSistema, true)
})

test("9 · m³ con despacho corregido: foto con 8, despacho final 7, Indumix 7 → «proceso»", () => {
  const o = S.ordenDesdeDespacho(despOrden(), ctx())
  const f = foto([o], { indumix: { receta: 3, m3: 7, cliente: null, camion: null, observacion: null } })
  const r = S.veredictoSombra(entrada({ foto: f, verdad: verdad({ m3: 7 }) }))
  assert.equal(r.campos.m3.r, "proceso")
  assert.equal(r.delSistema, false)
})

test("10 · sin orden: el despacho se creó 3 h después del arranque → «Sin orden», fuera del % del sistema", () => {
  const otro = S.ordenDesdeDespacho(despOrden({ id: "d700", remito: "700" }), ctx())
  const r = S.veredictoSombra(entrada({ foto: foto([otro]), verdad: verdad({ dispatch_id: "d999", remito: "999", created_at: iso(T0 + 3 * 60 * MIN) }) }))
  assert.equal(r.grupo, "sin_orden")
  const dia = S.resumenDia(r.dia, [r])
  assert.equal(dia.medidas, 0)
  assert.equal(dia.sinOrden, 1)
  assert.equal(dia.delSistema, 0)
  assert.equal(dia.conOrdenPct, 0)
})

test("I2 · el despacho existía antes de arrancar (o no se sabe cuándo) y no estaba en la foto → «a explicar», cuenta como del sistema", () => {
  const otro = S.ordenDesdeDespacho(despOrden({ id: "d700", remito: "700" }), ctx())
  for (const created_at of [iso(T0 - 4 * 60 * MIN), null]) {
    const r = S.veredictoSombra(entrada({ foto: foto([otro]), verdad: verdad({ dispatch_id: "d999", remito: "999", created_at }) }))
    assert.equal(r.grupo, "medida")
    assert.equal(r.orden, "sin_orden")
    assert.equal(r.campos.remito.r, "a_explicar")
    assert.equal(r.aExplicar, true)
    const dia = S.resumenDia(r.dia, [r])
    assert.equal(dia.delSistema, 1)
    assert.equal(dia.sinOrden, 0)
    assert.equal(dia.conOrdenPct, 0)
  }
  // explicada por una persona («proceso»): deja de contar
  const ex = S.veredictoSombra(entrada({ foto: foto([otro]), verdad: verdad({ dispatch_id: "d999", remito: "999", created_at: iso(T0 - 4 * 60 * MIN) }), explicaciones: [{ campo: "remito", causa: "proceso", nota: null, usuario: "Revisor", at: iso(T0 + 3600000) }] }))
  assert.equal(ex.campos.remito.r, "proceso")
  assert.equal(ex.delSistema, false)
})

test("B1 · 25 órdenes y la verdad es la última: entra en la foto (32 KB, órdenes compactas) y sale medida; si se recortó, «sin datos», nunca «Sin orden»", () => {
  const largo = "Cliente con un nombre bastante largo S.A."
  const cola = Array.from({ length: 25 }, (_, i) => S.ordenDesdeDespacho(despOrden({ id: `d${9000 + i}-0000-4000-8000-000000000000`, remito: `0001-0000${9000 + i}`, created_at: iso(T0 - (60 - i) * MIN), mixer_id: `m${i}-0000-4000-8000-000000000000`, formula_id: "F", patente: `AA${100 + i}CC`, cliente: largo, scheduled_dispatch_id: `p${i}-0000-4000-8000-000000000000` }), ctx()))
  const f = S.recortarFoto(foto(cola))
  assert.equal(f.cola.length, 25)
  assert.equal(f.recortada, undefined)
  assert.ok(S.largoFoto(f) < S.MAX_FOTO_BYTES)
  assert.ok(S.largoFoto(f) / 25 < 600, "cada orden compacta pesa menos de 600 B")
  // la guardada no repite el id del despacho; al leerla vuelve
  const guardada = S.compactarFoto(f)
  assert.equal(guardada.cola[0].dispatch_id, undefined)
  assert.equal(S.expandirFoto(guardada).cola[24].dispatch_id, cola[24].dispatch_id)
  const ultima = cola[24]
  const v = verdad({ dispatch_id: ultima.dispatch_id, remito: ultima.remito, mixer_id: ultima.mixer_id, patente: "AA124CC", cliente: largo, created_at: ultima.at })
  const r = S.veredictoSombra(entrada({ foto: S.expandirFoto(guardada), verdad: v, remito: tx(ultima.remito) }))
  assert.equal(r.grupo, "medida")
  assert.equal(r.s.k, ultima.k)
  // con un tope chico se recorta desde el final: la verdad no entró → «sin datos»
  const chica = S.recortarFoto(foto(cola), 4096)
  assert.ok(chica.recortada > 0)
  const rc = S.veredictoSombra(entrada({ foto: chica, verdad: v, remito: tx(ultima.remito) }))
  assert.equal(rc.grupo, "sin_datos")
  assert.match(rc.motivo, /recortada/)
})

test("11 · selección: la «Próxima carga» era otro despacho y la verdad está verificada por GPS → «Elegida ✕» y B «otra»", () => {
  const bien = S.ordenDesdeDespacho(despOrden(), ctx())
  const otra = S.ordenDesdeDespacho(despOrden({ id: "d887", remito: "887", mixer_id: "m2", patente: "AA404DD" }), ctx())
  const f = foto([bien, otra], { elegida: { carga_id: "k34", dispatch_id: "d887", pedido_id: null, viaje_id: null, at: iso(T0 - 5 * MIN), por: "Plantista" } })
  const gps = [{ mixer_id: "m1", llegada_previa: iso(T0 - 10 * MIN), salida: iso(T0 + 12 * MIN) }]
  const r = S.veredictoSombra(entrada({ foto: f, gps, conGps: new Set(["m1"]) }))
  assert.deepEqual(r.evidencias, ["GPS en la planta"])
  assert.equal(r.orden, "elegida_otra")
  assert.equal(r.seleccion.elegida, false)
  assert.equal(r.seleccion.fifo, true, "la primera de la cola era la buena")
  assert.equal(r.b.r, "otra")
  // I4: si en Indumix se tipeó OTRO camión, el GPS solo no verifica (puede ser el que esperaba en el playón)
  const contra = S.veredictoSombra(entrada({ foto: f, gps, conGps: new Set(["m1"]), camion: tx("AA 404 DD") }))
  assert.equal(contra.verificada, false)
  assert.deepEqual(contra.evidencias, [])
  assert.equal(contra.campos.camion.r, "a_explicar")
  assert.equal(contra.campos.remito.r, "duda", "el remito no se tipeó: sin verificar")
  assert.equal(contra.seleccion.elegida, null)
  assert.notEqual(contra.b.r, "otra")
  // con el remito tipeado bien, el camión distinto es de la planta (B lo corregía)
  const conRem = S.veredictoSombra(entrada({ foto: f, gps, conGps: new Set(["m1"]), camion: tx("AA 404 DD"), remito: tx("886") }))
  assert.equal(conRem.verificada, true)
  assert.equal(conRem.campos.camion.r, "planta")
  // Sin nada elegido, B no escribe (12.1)
  const sinElegir = S.veredictoSombra(entrada({ foto: foto([bien]), gps, conGps: new Set(["m1"]) }))
  assert.equal(sinElegir.b.r, "frena")
  assert.equal(sinElegir.orden, "cola")
})

// ───────────────────────────── 12 a 14 · La foto en el servidor ─────────────────────────────

const sinIds = (filas) => filas.map(({ id, created_at, ...r }) => r) // eslint-disable-line no-unused-vars

test("12 · foto sin efectos: fotoSombra no escribe nada, la «Próxima carga» sigue pendiente y procesar da lo mismo con y sin foto", async () => {
  const tablas = { dispatches: [desp("d101", 10), desp("d102", 4)], cargas: [proxima("px", "d101")] }
  const sb = baseReal(tablas)
  const antes = JSON.stringify(sb.db)
  const ev = evento("carga_nueva", 34, { receta: 3, m3: 8, camion: null, observacion: null }, { at_pc: iso(T0) })
  const f = await SS.fotoSombra(sb, PU, ev, iso(T0), T0)
  assert.equal(JSON.stringify(sb.db), antes, "la foto solo lee")
  assert.equal(sb.db.cargas[0].estado, "pendiente")
  assert.equal(f.elegida.dispatch_id, "d101")
  assert.deepEqual(f.cola.map((o) => o.k), ["d:d101", "d:d102"])
  assert.equal(f.fifo, "d:d101")
  assert.equal(f.cola[0].escribe.receta, 3)
  assert.equal(f.recetas_leidas, false)
  assert.ok(S.largoFoto(f) <= S.MAX_FOTO_BYTES)
  // Con foto (puesto en A) y sin foto (mismo puesto apagado): mismo resultado y mismas cargas
  const conF = baseReal(tablas), sinF = baseReal(tablas)
  const e1 = evento("carga_nueva", 34, { receta: 3, m3: 8 }, { at_pc: iso(T0) })
  const r1 = await ES.procesarEventosEstado(conF, PU, [e1], { deriva: 0, ahora: T0, instancia: "abcdef123456" })
  const r2 = await ES.procesarEventosEstado(sinF, { ...PU, etapa: "apagado" }, [e1], { deriva: 0, ahora: T0, instancia: "abcdef123456" })
  assert.deepEqual(r1, r2)
  assert.deepEqual(sinIds(conF.db.cargas), sinIds(sinF.db.cargas))
  assert.equal(conF.db.cargas.find((c) => c.id === "px").estado, "leida", "procesarEventoCarga consumió la «Próxima carga» como hoy")
  assert.deepEqual(sinIds(conF.db.alertas_carga), sinIds(sinF.db.alertas_carga))
  assert.deepEqual(sinIds(conF.db.cargas_eventos.filter((e) => e.tipo !== "sombra")), sinIds(sinF.db.cargas_eventos))
  const fotos = conF.db.cargas_eventos.filter((e) => e.tipo === "sombra")
  assert.equal(fotos.length, 1)
  assert.equal(fotos[0].carga_id, "px")
  assert.equal(fotos[0].pedido, `sombra:${e1.id}`)
  assert.equal(fotos[0].detalle.elegida.dispatch_id, "d101", "la foto se sacó antes de consumir la «Próxima carga»")
  assert.equal(fotos[0].detalle.cola[0].dispatch_id, undefined, "guardada compacta")
  assert.equal(sinF.db.cargas_eventos.some((e) => e.tipo === "sombra"), false)
})

test("13 · foto que falla (una lectura de la foto tira error): la carga se crea igual y el evento del puente no se borra", async () => {
  const sb = baseReal({ dispatches: [desp("d101", 10)] }, { fallaSelect: ["puesto_recetas"] })
  const e = evento("carga_nueva", 35, { receta: 3, m3: 8 }, { at_pc: iso(T0) })
  const aviso = console.warn
  const avisos = []
  console.warn = (...x) => avisos.push(x.join(" "))
  try {
    const r = await ES.procesarEventosEstado(sb, PU, [e], { deriva: 0, ahora: T0, instancia: "abcdef123456" })
    assert.deepEqual(Object.values(r), ["ok"])
  } finally { console.warn = aviso }
  assert.equal(sb.db.cargas.length, 1)
  assert.ok(sb.db.cargas_eventos.some((x) => x.pedido === `pte:${e.id}` && x.carga_id === sb.db.cargas[0].id))
  assert.equal(sb.db.cargas_eventos.some((x) => x.tipo === "sombra"), false)
  assert.ok(avisos.some((x) => /modo sombra/.test(x)))
})

test("14 · idempotencia: el mismo carga_nueva dos veces → una sola foto; el puente falso deja «falso-sombra-…»", async () => {
  const sb = baseReal({ dispatches: [desp("d101", 10)] })
  const e = evento("carga_nueva", 36, { receta: 3, m3: 8 }, { at_pc: iso(T0) })
  await ES.procesarEventosEstado(sb, PU, [e], { deriva: 0, ahora: T0, instancia: "abcdef123456" })
  await ES.procesarEventosEstado(sb, PU, [e], { deriva: 0, ahora: T0, instancia: "abcdef123456" })
  assert.equal(sb.db.cargas_eventos.filter((x) => x.tipo === "sombra").length, 1)
  // guardar dos veces la misma foto: la base no deja (índice único de pedido)
  const f = sb.db.cargas_eventos.find((x) => x.tipo === "sombra")
  assert.equal(await SS.guardarSombra(sb, PU, f.detalle, f.carga_id, f.pedido, "Puente Indumix"), false)
  const sb2 = baseReal()
  const e2 = evento("carga_nueva", 37, { m3: 0.7 }, { at_pc: iso(T0) })
  await ES.procesarEventosEstado(sb2, PU, [e2], { deriva: 0, ahora: T0, instancia: "falso0011223344" })
  assert.equal(sb2.db.cargas_eventos.find((x) => x.tipo === "sombra").pedido, `falso-sombra-${e2.id}`)
  // una cola sin internet: la foto llega tarde y no cuenta
  const sb3 = baseReal()
  const e3 = evento("carga_nueva", 38, { m3: 8 }, { at_pc: iso(T0 - 5 * MIN) })
  await ES.procesarEventosEstado(sb3, PU, [e3], { deriva: 0, ahora: T0, instancia: "abcdef123456" })
  const tardia = sb3.db.cargas_eventos.find((x) => x.tipo === "sombra").detalle
  assert.equal(tardia.tardia, true)
  assert.equal(tardia.cola, undefined, "tardía: no se calcula, queda solo la marca")
})

test("I1 · la foto se saca ANTES de grabar el evento del puente; M6 · si tarda más del corte se abandona", async () => {
  const llamadas = []
  const sb = baseReal({ dispatches: [desp("d101", 10)] }, { llamadas })
  const e = evento("carga_nueva", 40, { receta: 3, m3: 8 }, { at_pc: iso(T0) })
  await ES.procesarEventosEstado(sb, PU, [e], { deriva: 0, ahora: T0, instancia: "abcdef123456" })
  const ultimaLectura = llamadas.lastIndexOf("select puesto_recetas")
  const primerInsert = llamadas.indexOf("insert cargas_eventos")
  assert.ok(ultimaLectura >= 0 && primerInsert > ultimaLectura, "la foto lee todo antes del primer evento grabado")
  // corte: con la base lenta (300 ms por consulta) y un corte de 50 ms, la foto se abandona
  const lenta = baseReal({ dispatches: [desp("d101", 10)] }, { lento: 300 })
  const ev = evento("carga_nueva", 41, { receta: 3, m3: 8 }, { at_pc: iso(T0) })
  const t = Date.now()
  await assert.rejects(SS.fotoConCorte(lenta, PU, ev, iso(T0), T0, 50), /tardó demasiado/)
  assert.ok(Date.now() - t < 250)
  const aviso = console.warn
  const avisos = []
  console.warn = (...x) => avisos.push(x.join(" "))
  try { assert.equal(await SS.sacarFoto(lenta, PU, ev, iso(T0), T0, 50), null) } finally { console.warn = aviso }
  assert.ok(avisos.some((x) => /modo sombra/.test(x)))
})

test("cargarSombra: con la «Próxima carga», el remito tipeado y el corrimiento, la carga sale medida, «Elegida», remito ✓ y el camión corrido tachado", async () => {
  const sb = baseReal({ dispatches: [desp("d101", 10, { mixers: { license_plate: "AA101CC", capacity_m3: 8 } }), desp("d102", 4, { mixers: { license_plate: "AA404DD", capacity_m3: 8 } })], cargas: [proxima("px", "d101")] })
  const op = { deriva: 0, instancia: "abcdef123456" }
  await ES.procesarEventosEstado(sb, PU, [evento("carga_nueva", 34, { receta: 3, m3: 8 }, { at_pc: iso(T0) })], { ...op, ahora: T0 })
  await ES.procesarEventosEstado(sb, PU, [evento("datos_carga", 34, { camion: "AA-101", observacion: "101" }, { at_pc: iso(T0 + MIN) })], { ...op, ahora: T0 + MIN })
  await ES.procesarEventosEstado(sb, PU, [evento("datos_carga", 34, { camion: "AA404DD", observacion: "101" }, { at_pc: iso(T0 + 7 * MIN) })], { ...op, ahora: T0 + 7 * MIN })
  await ES.procesarEventosEstado(sb, PU, [evento("fin_sospechado", 34, { por: "arranco_otra", camion: "AA404DD", observacion: "101" }, { at_pc: iso(T0 + 9 * MIN) }), evento("carga_nueva", 35, { receta: 3, m3: 8, camion: "AA404DD" }, { at_pc: iso(T0 + 9 * MIN) })], { ...op, ahora: T0 + 9 * MIN })
  const r = await SS.cargarSombra(sb, PU, T0 - 3600000, T0 + 3600000, T0 + 10 * MIN)
  const k34 = r.filas.find((f) => f.contador === 34)
  assert.equal(k34.grupo, "medida")
  assert.equal(k34.orden, "elegida")
  assert.equal(k34.campos.remito.r, "ok")
  assert.equal(k34.textos.camion.valor, "AA-101")
  assert.deepEqual(k34.textos.camion.valores.filter((x) => x.corrido).map((x) => x.valor), ["AA404DD"])
  assert.equal(k34.campos.camion.r, "ok")
  assert.equal(k34.b.r, "escribe")
  const k35 = r.filas.find((f) => f.contador === 35)
  assert.equal(k35.foto.planta.anterior.por, "arranco_otra")
  assert.ok(k35.foto.cola.every((o) => o.k !== "d:d101"), "el despacho de la N° 34 ya tiene carga viva")
  assert.equal(r.dias.length, 1)
  assert.equal(r.dias[0].medidas, 1)
  // con días enteros (como la ruta: hasta = las 00:00 del día siguiente) salen exactamente esos días
  const d0 = Date.parse("2026-12-15T00:00:00-03:00"), d1 = Date.parse("2026-12-17T00:00:00-03:00") + 86400000
  assert.deepEqual((await SS.cargarSombra(sb, PU, d0, d1, T0 + 10 * MIN)).dias.map((d) => d.dia), ["2026-12-15", "2026-12-16", "2026-12-17"])
})

test("I3 · persona que unió: solo la última unión «unir» a ESTE despacho; M2 · la 2ª tanda suma la selección de Indumix; M1 · el cliente nunca es «✕ sistema»", async () => {
  const largo = "Cliente con un nombre bastante largo S.A."
  const d1 = desp("d201", 30, { remito: "201#", clients: { name: largo } })
  const base = (eventos, extra = {}) => baseReal({
    dispatches: [d1],
    cargas: [
      { id: "k50", puesto_id: PUESTO, plant_id: PLANTA, origen: "indumix", estado: "leida", contador_planta: 50, inicio_at: iso(T0), fin_at: iso(T0 + 6 * MIN), created_at: iso(T0), m3: 4, m3_cargados: 3.5, receta_numero: 3, dispatch_id: "d201", completa_carga_id: null, simulada: false, resolucion: null },
      { id: "k51", puesto_id: PUESTO, plant_id: PLANTA, origen: "indumix", estado: "leida", contador_planta: 51, inicio_at: iso(T0 + 10 * MIN), fin_at: iso(T0 + 16 * MIN), created_at: iso(T0 + 10 * MIN), m3: 4, m3_cargados: 4.3, receta_numero: 3, dispatch_id: null, completa_carga_id: null, simulada: false, resolucion: null },
    ],
    cargas_eventos: [
      { id: "e1", carga_id: "k50", puesto_id: PUESTO, tipo: "carga_nueva", at: iso(T0), detalle: { m3: 4 }, created_at: iso(T0) },
      { id: "e2", carga_id: "k51", puesto_id: PUESTO, tipo: "carga_nueva", at: iso(T0 + 10 * MIN), detalle: { m3: 4 }, created_at: iso(T0 + 10 * MIN) },
      { id: "e3", carga_id: "k50", puesto_id: PUESTO, tipo: "sombra", at: iso(T0), created_at: iso(T0), detalle: S.compactarFoto(foto([S.ordenDesdeDespacho(despOrden({ id: "d201", remito: "201#", created_at: d1.created_at, mixer_id: "m-d201", patente: "AA201CC", cliente: largo }), ctx())], { indumix: { receta: 3, m3: 4, cliente: null, camion: null, observacion: null } })) },
      { id: "e4", carga_id: "k51", puesto_id: PUESTO, tipo: "sombra", at: iso(T0 + 10 * MIN), created_at: iso(T0 + 10 * MIN), detalle: S.compactarFoto(foto([], { inicio_at: iso(T0 + 10 * MIN) })) },
      ...eventos,
    ], ...extra,
  })
  const un = (id, usuario, detalle, min) => ({ id, carga_id: "k50", puesto_id: PUESTO, tipo: "union", at: iso(T0 + min * MIN), created_at: iso(T0 + min * MIN), usuario, detalle })
  const fila = async (evs) => (await SS.cargarSombra(base(evs), PU, T0 - 3600000, T0 + 3600000, T0 + 60 * MIN)).filas.find((f) => f.contador === 50)
  assert.ok((await fila([un("u1", "Plantista", { modo: "unir", a: "d201" }, 20)])).evidencias.includes("una persona unió la carga"))
  assert.ok(!(await fila([un("u1", "Plantista", { modo: "desunir", a: null }, 20)])).evidencias.includes("una persona unió la carga"), "desunir no cuenta")
  assert.ok(!(await fila([un("u1", "Plantista", { modo: "unir", a: "d999" }, 20)])).evidencias.includes("una persona unió la carga"), "unir a otro despacho no cuenta")
  assert.ok(!(await fila([un("u1", "Plantista", { modo: "programado", pedido_id: "P1" }, 20)])).evidencias.includes("una persona unió la carga"), "programado no cuenta")
  assert.ok(!(await fila([un("u1", "Plantista", { modo: "unir", a: "d201" }, 20), un("u2", ES.USUARIO_PUENTE, { modo: "unir", a: "d201" }, 30)])).evidencias.includes("una persona unió la carga"), "vale la última")
  const f = await fila([])
  // 4 + 4 de la selección (no 3,5 + 4,3 cargados) = 8 del despacho: la N° 51 es «Partida» y la 50 compara con 8
  assert.equal(f.campos.m3.i, "8")
  assert.equal(f.campos.m3.r, "ok")
  // M1: el remito «201#» frena por texto, pero el cliente (largo) solo avisa
  assert.equal(f.campos.cliente.r, "ok")
  assert.match(f.campos.cliente.nota, /Se acorta/)
  const r = await SS.cargarSombra(base([]), PU, T0 - 3600000, T0 + 3600000, T0 + 60 * MIN)
  assert.equal(r.filas.find((x) => x.contador === 51).grupo, "partida")
})

test("m1 · foto de una versión anterior (v1, o controles como objeto): «sin datos», no «B escribe»; m2 · la «completar» que no es la siguiente también suma", async () => {
  const cargaDe = (id, n, min, extra = {}) => ({ id, puesto_id: PUESTO, plant_id: PLANTA, origen: "indumix", estado: "leida", contador_planta: n, inicio_at: iso(T0 + min * MIN), fin_at: iso(T0 + (min + 6) * MIN), created_at: iso(T0 + min * MIN), m3: 4, m3_cargados: 4, receta_numero: 3, dispatch_id: null, completa_carga_id: null, simulada: false, resolucion: null, ...extra })
  const ev = (id, cargaId, tipo, min, detalle) => ({ id, carga_id: cargaId, puesto_id: PUESTO, tipo, at: iso(T0 + min * MIN), created_at: iso(T0 + min * MIN), detalle })
  const orden = S.ordenDesdeDespacho(despOrden({ id: "d301", remito: "301", created_at: iso(T0 - 30 * MIN), mixer_id: "m-d301", patente: "AA301CC", quantity_m3: 8 }), ctx({ mapa: new Map() }))
  assert.equal(orden.c.receta_mapa, "f")
  const fotoN = (min, o = {}) => S.compactarFoto(foto([orden], { inicio_at: iso(T0 + min * MIN), indumix: { receta: 3, m3: 4, cliente: null, camion: null, observacion: null }, ...o }))
  const vieja = { ...fotoN(0), cola: [{ ...S.compactarOrden(orden), c: { receta_mapa: { r: "freno", t: "Fórmula sin receta en la planta" } } }] }
  assert.equal(S.fotoVigente(fotoN(0)), true)
  assert.equal(S.fotoVigente({ ...fotoN(0), v: 1 }), false)
  assert.equal(S.fotoVigente(vieja), false)
  const base = (fotoK60) => baseReal({
    dispatches: [desp("d301", 30), desp("d302", 20)],
    cargas: [cargaDe("k60", 60, 0, { dispatch_id: "d301" }), cargaDe("k61", 61, 10, { dispatch_id: "d302", m3: 8 }), cargaDe("k62", 62, 20, { dispatch_id: "d301", completa_carga_id: "k60" })],
    cargas_eventos: [
      ev("e1", "k60", "carga_nueva", 0, { m3: 4 }), ev("e2", "k61", "carga_nueva", 10, { m3: 8 }), ev("e3", "k62", "carga_nueva", 20, { m3: 4 }),
      ev("e4", "k60", "sombra", 0, fotoK60), ev("e5", "k61", "sombra", 10, fotoN(10)), ev("e6", "k62", "sombra", 20, fotoN(20)),
    ],
  })
  const fila = async (fotoK60) => (await SS.cargarSombra(base(fotoK60), PU, T0 - 3600000, T0 + 3600000, T0 + 60 * MIN)).filas.find((f) => f.contador === 60)
  // m1: la vieja (y la v1) quedan «sin datos»; la nueva, medida y B frena por la receta sin número
  for (const f of [vieja, { ...fotoN(0), v: 1 }]) {
    const r = await fila(f)
    assert.equal(r.grupo, "sin_datos")
    assert.match(r.motivo, /versión anterior/)
    assert.equal(r.b, null)
  }
  const nueva = await fila(fotoN(0))
  assert.equal(nueva.grupo, "medida")
  // m2: la N° 62 completa la 60 con la 61 en el medio: la 60 compara 4 + 4 = 8 con el despacho
  assert.equal(nueva.campos.m3.i, "8")
  assert.equal(nueva.campos.m3.r, "ok")
  const todas = (await SS.cargarSombra(base(fotoN(0)), PU, T0 - 3600000, T0 + 3600000, T0 + 60 * MIN)).filas
  assert.equal(todas.find((f) => f.contador === 62).grupo, "partida")
  assert.notEqual(todas.find((f) => f.contador === 61).grupo, "partida", "la del medio es de otro despacho")
})

// ───────────────────────────── 15 y 16 ─────────────────────────────

test("15 · criterio: 5 días que cuentan sin diferencias → pasa; un día con 6 cargas en el medio no corta; un «a explicar» corta", () => {
  const d = (dia, medidas, delSistema = 0) => ({ dia, medidas, sinDatos: 0, total: medidas, delSistema })
  const cinco = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"].map((x) => d(x, 12))
  assert.equal(S.criterioPrueba(cinco).pasa, true)
  const conChico = [...cinco.slice(0, 2), d("2026-12-03", 6, 1), ...cinco.slice(3), d("2026-12-06", 12)]
  const c2 = S.criterioPrueba(conChico)
  assert.equal(c2.racha, 5, "el día de 6 cargas no cuenta y no corta")
  assert.equal(c2.pasa, true)
  const conError = [...cinco.slice(0, 3), d("2026-12-04", 12, 1), d("2026-12-05", 12)]
  assert.equal(S.criterioPrueba(conError).pasa, false)
  assert.equal(S.criterioPrueba(conError).racha, 1)
  assert.equal(S.criterioPrueba(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"].map((x) => d(x, 11))).pasa, false, "5 × 11 = 55 < 60 medidas")
  assert.equal(S.diaCuenta({ medidas: 12, sinDatos: 1, total: 13 }), false, "más de 5 % sin datos")
})

test("16 · sugerencia del mapa: 23 cargas de la receta 3 con F y 2 con G → F (23 de 25)", () => {
  const filas = [...Array.from({ length: 23 }, () => ({ receta_numero: 3, formula_id: "F" })), ...Array.from({ length: 2 }, () => ({ receta_numero: 3, formula_id: "G" })), { receta_numero: null, formula_id: "F" }]
  assert.deepEqual(S.sugerirMapa(filas)[3], { formula_id: "F", n: 23, total: 25, empate: false })
  assert.equal(Object.keys(S.sugerirMapa(filas)).length, 1)
})

// ───────────────────────────── 17 · Receta por contenido igual (23/12) ─────────────────────────────

// Datos inventados: una fórmula «C» con la receta 1 y una «PAV» igual kilo por kilo (más fibra, que no pasa por Indumix)
const MATS = [
  { id: "pie", name: "Piedra", tipo: "arido_grueso" }, { id: "are", name: "Arena", tipo: "arido_fino" }, { id: "cem", name: "Cemento", tipo: "cemento" },
  { id: "adi", name: "Aditivo", tipo: "aditivo_planta" }, { id: "agu", name: "Agua", tipo: "agua" }, { id: "fib", name: "Fibra", tipo: "fibra" },
]
const SALIDAS_T = [
  { salida: "arido_1", nombre_planta: "PIEDRA", material_id: "pie", unidad_planta: "kg", factor: 1, alternativas: null },
  { salida: "arido_2", nombre_planta: "ARENA", material_id: "are", unidad_planta: "kg", factor: 1, alternativas: null },
  { salida: "cemento_1", nombre_planta: "CEMENTO", material_id: "cem", unidad_planta: "kg", factor: 1, alternativas: null },
  { salida: "aditivo_1", nombre_planta: "ADITIVO", material_id: "adi", unidad_planta: "g", factor: 0.001, alternativas: null },
  { salida: "agua", nombre_planta: "AGUA", material_id: "agu", unidad_planta: "L", factor: 1, alternativas: null },
]
const comp = (cem = 350, extra = []) => [{ material_id: "pie", cantidad: 1000 }, { material_id: "are", cantidad: 800 }, { material_id: "cem", cantidad: cem }, { material_id: "adi", cantidad: 2.8 }, { material_id: "agu", cantidad: 170 }, ...extra]
const fC = { id: "FC", code: "H30 C", materiales: comp() }
const fPav = (cem = 350) => ({ id: "FP", code: "H30 PAV", materiales: comp(cem, [{ material_id: "fib", cantidad: 3 }]) })
const fOtra = { id: "FX", code: "H21", materiales: comp(280) }
// Leídas hace 10 min (frescas: recetaFresca, I7)
const rec = (numero, cem = 350, ultima = T0 - 10 * MIN) => ({ numero, nombre: `R${numero}`, primera_lectura_at: iso(T0 - 5 * 60 * MIN), ultima_lectura_at: iso(ultima), salidas: [
  { salida: "arido_1", valor: 1000 }, { salida: "arido_2", valor: 800 }, { salida: "cemento_1", valor: cem }, { salida: "aditivo_1", valor: 2800 }, { salida: "agua", valor: 170 },
] })
const ASIG = [{ numero: 1, formula_id: "FC", tipo: "fija" }, { numero: 2, formula_id: "FX", tipo: "fija" }]
const ctxIgual = (o = {}) => ctx({
  mapa: new Map([["FC", 1], ["FX", 2]]), asignaciones: ASIG, recetas: [rec(1), rec(2, 280)], salidas: SALIDAS_T, materiales: MATS,
  formulas: new Map([["FC", fC], ["FP", fPav()], ["FX", fOtra]]), ...o,
})
const rcDe = (o = {}) => {
  const c = ctxIgual(o)
  return R.recetaPorContenido({ formula: c.formulas.get("FP"), asignaciones: c.asignaciones, recetas: c.recetas, formulaDe: (id) => c.formulas.get(id), salidas: c.salidas, materiales: c.materiales })
}

test("17a · receta por contenido: la fórmula fuera del mapa, igual kilo por kilo a la de la receta 1 (fija) → usa la 1 y queda la constancia", () => {
  const rc = rcDe()
  assert.equal(rc.numero, 1)
  assert.deepEqual(rc.igual_a, { formula_id: "FC", code: "H30 C" })
  assert.equal(rc.motivo, "una")
  const o = S.ordenDesdeDespacho(despOrden({ formula_id: "FP" }), ctxIgual())
  assert.equal(o.escribe.receta, 1)
  assert.equal(o.igual, "H30 C")
  assert.equal(o.c.receta_mapa, undefined)
  assert.equal(o.c.receta_huella, undefined, "la receta 1 coincide con la fórmula: el contenido no frena")
  assert.deepEqual(C(o, { recetas_leidas: true }).receta_mapa, { r: "ok", t: "Receta 1 · igual a H30 C" })
  assert.equal(S.expandirOrden(S.compactarOrden(o)).igual, "H30 C", "la constancia queda en la foto guardada")
  // La que SÍ está en el mapa no busca ni deja constancia
  const c = S.ordenDesdeDespacho(despOrden({ formula_id: "FC" }), ctxIgual())
  assert.equal(c.escribe.receta, 1)
  assert.equal(c.igual, undefined)
  // Veredicto: la receta ✓, con la nota
  const v = S.veredictoSombra(entrada({ foto: foto([o], { indumix: { receta: 1, m3: 8, cliente: null, camion: null, observacion: null }, recetas_leidas: true }), verdad: verdad({ formula_id: "FP", formula: "H30 PAV" }) }))
  assert.equal(v.campos.receta.r, "ok")
  assert.equal(v.campos.receta.nota, "igual a H30 C")
})

test("17b · receta por contenido: 1 kg más de cemento en la fórmula → no es igual, freno «Fórmula sin receta en la planta»", () => {
  const c = ctxIgual({ formulas: new Map([["FC", fC], ["FP", fPav(351)], ["FX", fOtra]]) })
  const o = S.ordenDesdeDespacho(despOrden({ formula_id: "FP" }), c)
  assert.equal(o.escribe.receta, null)
  assert.equal(o.igual, undefined)
  assert.equal(o.c.receta_mapa, "f")
  assert.deepEqual(C(o, { recetas_leidas: true }).receta_mapa, { r: "freno", t: "Fórmula sin receta en la planta" })
  // La receta leída de la 1 ya no es la de C (la editaron en Indumix): tampoco
  assert.equal(rcDe({ recetas: [rec(1, 380), rec(2, 280)] }).numero, null)
})

test("17c · receta por contenido: dos recetas fijas iguales → freno «Más de una receta igual: asignala a mano»", () => {
  const fC2 = { id: "FC2", code: "H30 C BIS", materiales: comp() }
  const c = ctxIgual({ asignaciones: [...ASIG, { numero: 5, formula_id: "FC2", tipo: "fija" }], recetas: [rec(1), rec(2, 280), rec(5)], formulas: new Map([["FC", fC], ["FC2", fC2], ["FP", fPav()], ["FX", fOtra]]) })
  const o = S.ordenDesdeDespacho(despOrden({ formula_id: "FP" }), c)
  assert.equal(o.escribe.receta, null)
  assert.deepEqual(C(o, { recetas_leidas: true }).receta_mapa, { r: "freno", t: "Más de una receta igual (1, 5): asignala a mano" })
  assert.equal(S.veredictoSombra(entrada({ foto: foto([o], { recetas_leidas: true }) })).b.motivos.length > 0, true)
})

test("17d · receta por contenido: solo una rotativa igual → freno (las rotativas cambian)", () => {
  const rc = rcDe({ asignaciones: [{ numero: 1, formula_id: "FC", tipo: "rotativa" }, { numero: 2, formula_id: "FX", tipo: "fija" }] })
  assert.equal(rc.numero, null)
  assert.equal(rc.motivo, "ninguna")
  const o = S.ordenDesdeDespacho(despOrden({ formula_id: "FP" }), ctxIgual({ asignaciones: [{ numero: 1, formula_id: "FC", tipo: "rotativa" }, { numero: 2, formula_id: "FX", tipo: "fija" }] }))
  assert.equal(o.c.receta_mapa, "f")
})

test("17e · receta por contenido: sin recetas leídas (ninguna, o no la de ese número) → freno", () => {
  const sinNada = S.ordenDesdeDespacho(despOrden({ formula_id: "FP" }), ctxIgual({ recetas: [] }))
  assert.equal(sinNada.escribe.receta, null)
  assert.equal(sinNada.c.receta_mapa, "f")
  assert.equal(rcDe({ recetas: [rec(2, 280)] }).numero, null, "sin la receta 1 leída")
  assert.equal(rcDe({ recetas: [{ numero: 1, salidas: [{ salida: "cemento_1", valor: 0 }] }, rec(2, 280)] }).numero, null, "la receta 1 leída vacía")
})

test("17f · la foto en el servidor: carga el tipo del mapa y las fórmulas fijas, y la fórmula fuera del mapa sale con la receta 1 «igual a»", async () => {
  const fm = (m) => m.map((x) => ({ material_id: x.material_id, quantity: x.cantidad }))
  const sb = baseReal({
    dispatches: [desp("d201", 10, { formula_id: "FP" })], cargas: [proxima("px", "d201")],
    puesto_recetas: [{ puesto_id: PUESTO, numero: 1, formula_id: "FC", tipo: "fija" }, { puesto_id: PUESTO, numero: 2, formula_id: "FX", tipo: "fija" }],
    materials: MATS.map((m) => ({ ...m, plant_id: PLANTA })),
    puesto_salidas: SALIDAS_T.map(({ factor, ...s }) => ({ ...s, puesto_id: PUESTO, factor_a_unidad_sistema: factor, vigente_hasta: null })),
    recetas_planta_actual: [rec(1), rec(2, 280)].map((r) => ({ id: `rp${r.numero}`, puesto_id: PUESTO, numero: r.numero, nombre: r.nombre, valores: r.salidas, primera_lectura_at: r.primera_lectura_at, ultima_lectura_at: r.ultima_lectura_at })),
    formulas: [{ id: "FC", code: "H30 C", plant_id: PLANTA, formula_materials: fm(fC.materiales) }, { id: "FP", code: "H30 PAV", plant_id: PLANTA, formula_materials: fm(fPav().materiales) }, { id: "FX", code: "H21", plant_id: PLANTA, formula_materials: fm(fOtra.materiales) }],
  })
  const ev = evento("carga_nueva", 40, { receta: 1, m3: 8 }, { at_pc: iso(T0) })
  const f = await SS.fotoSombra(sb, PU, ev, iso(T0), T0)
  assert.equal(f.recetas_leidas, true)
  assert.equal(f.cola[0].escribe.receta, 1)
  assert.equal(f.cola[0].igual, "H30 C")
  assert.equal(f.cola[0].c.receta_mapa, undefined)
  assert.equal(f.cola[0].c.receta_huella, undefined)
})

// ── Revisión del puente v4 (I5, I7): horas de lectura y versiones del puente falso en la foto ──

const baseIgual = (recetas, extra = {}) => {
  const fm = (m) => m.map((x) => ({ material_id: x.material_id, quantity: x.cantidad }))
  return baseReal({
    dispatches: [desp("d201", 10, { formula_id: "FP" })], cargas: [proxima("px", "d201")],
    puesto_recetas: [{ puesto_id: PUESTO, numero: 1, formula_id: "FC", tipo: "fija" }, { puesto_id: PUESTO, numero: 2, formula_id: "FX", tipo: "fija" }],
    materials: MATS.map((m) => ({ ...m, plant_id: PLANTA })),
    puesto_salidas: SALIDAS_T.map(({ factor, ...s }) => ({ ...s, puesto_id: PUESTO, factor_a_unidad_sistema: factor, vigente_hasta: null })),
    recetas_planta_actual: recetas.map((r) => ({ id: r.id || `rp${r.numero}`, puesto_id: PUESTO, numero: r.numero, nombre: r.nombre, valores: r.salidas, primera_lectura_at: r.primera_lectura_at, ultima_lectura_at: r.ultima_lectura_at })),
    formulas: [{ id: "FC", code: "H30 C", plant_id: PLANTA, formula_materials: fm(fC.materiales) }, { id: "FP", code: "H30 PAV", plant_id: PLANTA, formula_materials: fm(fPav().materiales) }, { id: "FX", code: "H21", plant_id: PLANTA, formula_materials: fm(fOtra.materiales) }],
    ...extra,
  })
}

test("17g · la foto lee primera_lectura_at y ultima_lectura_at: la receta igual leída hace 2 h → número «no evaluable», no «igual a»", async () => {
  const ev = evento("carga_nueva", 40, { receta: 1, m3: 8 }, { at_pc: iso(T0) })
  // Fresca (10 min): como 17f
  const f = await SS.fotoSombra(baseIgual([rec(1), rec(2, 280)]), PU, ev, iso(T0), T0)
  assert.equal(f.cola[0].c.receta_huella, undefined)
  assert.equal(f.cola[0].c.receta_mapa, undefined)
  // Leída hace 2 h: ni el contenido ni el «igual a» se pueden afirmar
  const g = await SS.fotoSombra(baseIgual([rec(1, 350, T0 - 120 * MIN), rec(2, 280)]), PU, ev, iso(T0), T0)
  assert.equal(g.cola[0].escribe.receta, 1)
  assert.match(g.cola[0].c.receta_huella, /^n:.*60 min/)
  assert.match(g.cola[0].c.receta_mapa, /^n:Receta 1 igual a H30 C, pero /)
  assert.deepEqual(S.controlesDe(g.cola[0], { recetas_leidas: true }).receta_mapa.r, "no_evaluable")
  // Sin horas de lectura: tampoco
  const sinHoras = { ...rec(1) }; delete sinHoras.primera_lectura_at; delete sinHoras.ultima_lectura_at
  const h = await SS.fotoSombra(baseIgual([sinHoras, rec(2, 280)]), PU, ev, iso(T0), T0)
  assert.equal(h.cola[0].c.receta_huella, "n:No se sabe cuándo se leyó la receta")
})

test("I5 · la foto ignora las versiones de recetas que subió el puente falso (va la anterior real, o ninguna)", async () => {
  const ev = evento("carga_nueva", 40, { receta: 1, m3: 8 }, { at_pc: iso(T0) })
  // La actual de la 1 es del falso (otro cemento); la real anterior es la de H30 C
  const falsa = { ...rec(1, 999, T0 - 5 * MIN), id: "rp-falso" }
  const real = { ...rec(1, 350, T0 - 10 * MIN), id: "rp-real" }
  const fila = (r) => ({ id: r.id, puesto_id: PUESTO, numero: r.numero, nombre: r.nombre, valores: r.salidas, primera_lectura_at: r.primera_lectura_at, ultima_lectura_at: r.ultima_lectura_at })
  const sb = baseIgual([falsa, rec(2, 280)], {
    recetas_planta: [fila(falsa), fila(real), fila(rec(2, 280))],
    cargas_eventos: [{ id: "e1", puesto_id: PUESTO, tipo: "recetas_leidas", usuario: ES.USUARIO_FALSO, at: iso(T0 - 5 * MIN), detalle: { ids_nuevas: ["rp-falso"], falso: true } }],
  })
  const f = await SS.fotoSombra(sb, PU, ev, iso(T0), T0)
  assert.equal(f.cola[0].escribe.receta, 1, "la real de la 1 es igual a H30 C")
  assert.equal(f.cola[0].igual, "H30 C")
  assert.equal(f.cola[0].c.receta_huella, undefined)
  // Sin la real anterior: la 1 queda sin leer (no se usa la del falso)
  const sb2 = baseIgual([falsa, rec(2, 280)], {
    recetas_planta: [fila(falsa), fila(rec(2, 280))],
    cargas_eventos: [{ id: "e1", puesto_id: PUESTO, tipo: "recetas_leidas", usuario: ES.USUARIO_FALSO, at: iso(T0 - 5 * MIN), detalle: { ids_nuevas: ["rp-falso"], falso: true } }],
  })
  const g = await SS.fotoSombra(sb2, PU, ev, iso(T0), T0)
  assert.equal(g.cola[0].escribe.receta, null)
})
