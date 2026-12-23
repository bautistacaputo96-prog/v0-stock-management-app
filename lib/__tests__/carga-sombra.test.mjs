// Pruebas del modo sombra de la etapa B (docs/specs/2026-12-23-carga-sombra.md, sección 8).
// Puras y con una base SIMULADA en memoria (la misma idea que carga-puente.test.mjs). Sin red, sin Indumix y sin la
// base real. Todo inventado: ni patentes, ni clientes, ni remitos reales.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as S from "../carga/sombra.ts"
import * as SS from "../carga/sombra-servidor.ts"
import * as ES from "../carga/emparejar-servidor.ts"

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
    then(ok, mal) { return Promise.resolve(this.correr()).then(ok, mal) }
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

/** Contexto de una orden para las pruebas puras */
const ctx = (o = {}) => ({ inicio: T0, mapa: new Map([["F", 3]]), editadas: [], recetas: [], formulas: new Map([["F", { id: "F", code: "H-F", materiales: [] }]]), salidas: [], materiales: [], ...o })
const despOrden = (o = {}) => ({ id: "d886", remito: "886", remito_tipo: "R", created_at: iso(T0 - 10 * MIN), quantity_m3: 8, mixer_id: "m1", formula_id: "F", patente: "AA303CC", capacidad: 8, cliente: "Cliente A", m3_pedido: 16, ...o })

/** Una foto armada a mano para las pruebas del veredicto */
function foto(cola, o = {}) {
  return { v: 1, inicio_at: iso(T0), calculada_at: iso(T0 + 2000), tardia: false, contador: 34, indumix: { receta: 3, m3: 8, cliente: null, camion: null, observacion: null }, elegida: null, cola, fifo: cola[0]?.k ?? null, planta: { anterior: null, libre_desde: null, ventana_s: null }, recetas_editadas: [], recetas_leidas: false, ...o }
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
  assert.equal(o.c.receta_huella.r, "no_evaluable", "sin recetas leídas el contenido no se evalúa (12.3)")
  const sin = S.ordenDesdeDespacho(despOrden(), ctx({ mapa: new Map() }))
  assert.equal(sin.escribe.receta, null)
  assert.equal(sin.c.receta_mapa.r, "freno")
  // Observación = solo el número (12.4), aunque el remito sea X
  assert.equal(S.ordenDesdeDespacho(despOrden({ remito_tipo: "X" }), ctx()).escribe.observacion, "886")
})

test("3 · programado: viaje de 8 m³ → 8, sin Observación y freno remito; pedido con 5 pendientes y 8 por viaje → 5", () => {
  const v = S.ordenDesdeProgramado({ tipo: "viaje", viaje_id: "v1", pedido_id: "P1", hora: iso(T0 + 30 * MIN), m3: 8, pendiente: 16, mixer_id: "m1", patente: "AA303CC", capacidad: 8, formula_id: "F", cliente: "Cliente A" }, ctx())
  assert.equal(v.escribe.m3, 8)
  assert.equal(v.escribe.observacion, "")
  assert.equal(v.c.remito.r, "freno")
  assert.equal(v.k, "v:v1")
  const p = S.ordenDesdeProgramado({ tipo: "pedido", viaje_id: null, pedido_id: "P2", hora: iso(T0), m3: null, pendiente: 5, m3_por_viaje: 8, mixer_id: null, patente: null, capacidad: null, formula_id: "F", cliente: "Cliente B" }, ctx())
  assert.equal(p.escribe.m3, 5)
  assert.equal(p.c.camion.r, "freno")
})

// ───────────────────────────── 4 · Controles ─────────────────────────────

test("4 · controles: m³ de más para el camión, más que el pendiente, receta editada hace 2 h, anterior sin «Fin», ventana de 8 s", () => {
  assert.equal(S.ordenDesdeDespacho(despOrden({ quantity_m3: 9 }), ctx()).c.m3_rango.r, "freno")
  const p = S.ordenDesdeProgramado({ tipo: "viaje", viaje_id: "v1", pedido_id: "P1", hora: iso(T0), m3: 8, pendiente: 6, mixer_id: "m1", patente: "AA303CC", capacidad: 8, formula_id: "F", cliente: "Cliente A" }, ctx())
  assert.equal(p.c.m3_pedido.r, "freno")
  const ed = S.ordenDesdeDespacho(despOrden(), ctx({ editadas: [{ receta: 3, at: iso(T0 - 2 * 60 * MIN) }] }))
  assert.equal(ed.c.receta_editada.r, "freno")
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
  assert.equal(S.ordenDesdeDespacho(despOrden(), c2).c.tolva_1.r, "aviso")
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
  const r = S.veredictoSombra(entrada({ foto: foto([otro]), verdad: verdad({ dispatch_id: "d999", remito: "999" }) }))
  assert.equal(r.grupo, "sin_orden")
  const dia = S.resumenDia(r.dia, [r])
  assert.equal(dia.medidas, 0)
  assert.equal(dia.sinOrden, 1)
  assert.equal(dia.delSistema, 0)
  assert.equal(dia.conOrdenPct, 0)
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
  assert.ok(new TextEncoder().encode(JSON.stringify(f)).length <= S.MAX_FOTO_BYTES)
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
  assert.equal(sb3.db.cargas_eventos.find((x) => x.tipo === "sombra").detalle.tardia, true)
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
