// Pruebas de la edición de la NP cuando el pedido cambia de m³ (docs/specs/2026-11-18-editar-np-al-cambiar-pedido.md,
// secciones 5, 6 y 9): el robot (lib/zomatik/edicion-servidor.ts) con el `ajustarCantidadNp` de verdad, un navegador
// SIMULADO (lib/__fixtures__/zomatik-ajuste y zomatik-np, la NP 157704 = NP 0001-00001176) y una base simulada en
// memoria. Sin red, sin Zomatik, sin la base real.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as A from "../zomatik/ajuste.ts"
import * as N from "../zomatik/np.ts"
import * as R from "../zomatik/np-robot.ts"
import * as W from "../zomatik/web.ts"
import * as S from "../zomatik/np-servidor.ts"
import * as E from "../zomatik/edicion-servidor.ts"

const fxA = (f) => readFileSync(new URL(`../__fixtures__/zomatik-ajuste/${f}`, import.meta.url), "latin1")
const fxN = (f) => readFileSync(new URL(`../__fixtures__/zomatik-np/${f}`, import.meta.url), "latin1")
const latin1 = (u8) => Buffer.from(u8).toString("latin1")
const resp = (html, status = 200, location = null) => ({ status, location, html })
const conSuc = (suc, html) => resp(`<form method="post" action="" name="frm_selsuc"><select name="selsuc"><option value="${suc}" selected>S</option></select></form>${html}`)
const CAN = "11111111-1111-4111-8111-111111111111"
const PED = "1a2b3c4d-0000-4000-8000-000000000001"
const OTRO = "9f9f9f9f-0000-4000-8000-000000000002"
const MARCA_NP = N.marcaNp(PED, 1)
const COD = 157704
const r3 = (n) => Math.round(Number(n) * 1000) / 1000

// ===========================================================================
// Base simulada (lo que usan np-servidor, ajuste-servidor, z1-servidor y edicion-servidor)
// ===========================================================================

function baseFalsa(tablas) {
  const db = JSON.parse(JSON.stringify(tablas))
  class Q {
    constructor(t) { this.t = t; this.f = []; this.op = "select"; this.vals = null; this.uno = false; this.devolver = false }
    select() { if (this.op !== "select") this.devolver = true; return this }
    eq(c, v) { const [a, b] = c.split("->>"); this.f.push((r) => (b ? r[a]?.[b] : r[c]) === v); return this }
    neq(c, v) { this.f.push((r) => r[c] !== v); return this }
    in(c, vs) { this.f.push((r) => vs.includes(r[c])); return this }
    is(c, v) { this.f.push((r) => (r[c] ?? null) === v); return this }
    not(c, op, v) {
      if (op === "in") { const vs = String(v).replace(/[()]/g, "").split(","); this.f.push((r) => !vs.includes(r[c])); return this }
      this.f.push((r) => (r[c] ?? null) !== v); return this
    }
    gte(c, v) { this.f.push((r) => String(r[c]) >= v); return this }
    lt(c, v) { this.f.push((r) => String(r[c]) < v); return this }
    or(expr) {
      const conds = String(expr).split(/,(?![^(]*\))/).map((x) => { const [c, ...resto] = x.split("."); const neg = resto[0] === "not"; const [op, ...v] = neg ? resto.slice(1) : resto; return { c, op, neg, v: v.join(".") } })
      const una = (r, { c, op, v }) => (op === "is" && v === "null" ? (r[c] ?? null) === null : op === "eq" ? String(r[c]) === v : op === "in" ? (r[c] ?? null) !== null && v.replace(/[()]/g, "").split(",").includes(String(r[c])) : false)
      this.f.push((r) => conds.some((k) => (k.neg ? ((r[k.c] ?? null) !== null || k.op === "is") && !una(r, k) : una(r, k))))
      return this
    }
    order(c, o) { this.orden = [c, o?.ascending !== false]; return this }
    limit() { return this }
    maybeSingle() { this.uno = true; return this }
    delete() { this.op = "delete"; return this }
    update(v) { this.op = "update"; this.vals = v; return this }
    insert(v) { this.op = "insert"; this.vals = v; return this }
    upsert(v, o) { this.op = "upsert"; this.vals = v; this.clave = o?.onConflict; return this }
    then(ok, mal) { return Promise.resolve(this.correr()).then(ok, mal) }
    correr() {
      const filas = (db[this.t] ||= [])
      const pasa = (r) => this.f.every((f) => f(r))
      if (this.op === "insert") {
        const nuevas = []
        for (const v of [].concat(this.vals)) {
          if (["zomatik_np", "zomatik_np_ajustes"].includes(this.t) && filas.some((r) => r.marca === v.marca)) return { data: null, error: { code: "23505", message: "duplicate" } }
          if (this.t === "integraciones" && filas.some((r) => r.clave === v.clave)) return { data: null, error: { code: "23505", message: "duplicate" } }
          const abierta = (r) => ["pendiente", "generando", "revisar", "error"].includes(r.estado)
          if (this.t === "zomatik_np_ajustes" && v.origen === "pedido" && filas.some((r) => r.origen === "pedido" && r.np_id === v.np_id && abierta(r) && abierta(v))) return { data: null, error: { code: "23505", message: "duplicate" } }
          const base = this.t === "zomatik_np_ajustes"
            ? { id: `ed-${filas.length + 1}`, intentos: 0, paso: null, mensaje: null, aplicado_at: null, con_factura: null, factura_texto: null, en_curso_desde: null, aviso_juan_at: null, origen: "finalizar" }
            : { id: `${this.t}-${filas.length + 1}` }
          const fila = { ...base, created_at: new Date(Date.now() + filas.length).toISOString(), updated_at: new Date().toISOString(), ...v }
          filas.push(fila)
          nuevas.push({ id: fila.id })
        }
        return { data: this.devolver ? nuevas : null, error: null }
      }
      if (this.op === "upsert") {
        const k = this.clave
        const ya = filas.find((r) => r[k] === this.vals[k])
        if (ya) Object.assign(ya, this.vals)
        else filas.push({ ...this.vals })
        return { data: null, error: null }
      }
      if (this.op === "update") {
        const tocadas = filas.filter(pasa)
        for (const r of tocadas) Object.assign(r, this.vals)
        return { data: this.devolver ? tocadas.map((r) => ({ id: r.id })) : null, error: null }
      }
      if (this.op === "delete") {
        const fuera = filas.filter(pasa)
        db[this.t] = filas.filter((r) => !fuera.includes(r))
        return { data: this.devolver ? fuera.map((x) => ({ ...x })) : null, error: null }
      }
      const r = filas.filter(pasa).map((x) => ({ ...x }))
      if (this.orden) {
        const [c, asc] = this.orden
        r.sort((a, b) => (String(a[c] ?? "") < String(b[c] ?? "") ? -1 : String(a[c] ?? "") > String(b[c] ?? "") ? 1 : 0) * (asc ? 1 : -1))
      }
      return { data: this.uno ? r[0] || null : r, error: null }
    }
  }
  function saldoFalso(np) {
    const deNp = db.zomatik_np_uso.filter((u) => u.np_id === np.id)
    const peds = new Set(deNp.map((u) => u.scheduled_dispatch_id).filter(Boolean))
    const usos = db.zomatik_np_uso.filter((u) => u.np_id === np.id || peds.has(u.scheduled_dispatch_id)).map((u) => {
      const p = db.scheduled_dispatches.find((x) => x.id === u.scheduled_dispatch_id)
      return { ...u, pedido: p ? { id: p.id, status: p.status, dispatched_m3: p.dispatched_m3 || 0 } : null }
    })
    return N.saldoNp({ id: np.id, m3: np.m3 }, usos)
  }
  const ahora = () => new Date().toISOString()
  const rpcs = {
    zomatik_robot_tomar: () => true,
    zomatik_robot_soltar: () => null,
    remito_tipo_para: () => ({ tipo: "R" }),
    // Como la función SQL de la migración 202611061200
    zomatik_ajuste_tomar: ({ p_id, p_desde }) => {
      const r = db.zomatik_np_ajustes.find((x) => x.id === p_id)
      const colgada = r?.estado === "generando" && Date.now() - Date.parse(r.en_curso_desde) > 3 * 60_000
      if (!r || !(p_desde.includes(r.estado) || colgada)) return []
      const antes = { ajuste_id: r.id, estado_anterior: r.estado, paso_anterior: r.paso }
      Object.assign(r, { estado: "generando", en_curso_desde: ahora(), intentos: (r.intentos || 0) + 1 })
      return [antes]
    },
    // Como la función SQL de la migración 202611181400: la NP y la reserva juntas, sin cerrar el saldo
    zomatik_np_edicion_aplicar: ({ p_id, p_m3_objetivo = null, p_m3_uso = null }) => {
      db.llamadas_aplicar = (db.llamadas_aplicar || 0) + 1
      const a = db.zomatik_np_ajustes.find((x) => x.id === p_id)
      if (!a) return { error: "La edición no existe." }
      if (a.origen !== "pedido") return { error: "No es una edición de la NP por un cambio del pedido." }
      if (a.aplicado_at) { if (a.estado === "generando") Object.assign(a, { estado: "ok", paso: "ok" }); return { ok: true, ya: true } }
      if (a.estado !== "generando") return { error: "La edición cambió mientras se trabajaba." }
      if (db.falla_aplicar) return { error: "falló la base" }
      // p_m3_objetivo y p_m3_uso son obligatorios (sin DEFAULT en la función)
      if (p_m3_objetivo === null || p_m3_uso === null || Math.abs(a.m3_objetivo - p_m3_objetivo) > 0.001 || Math.abs(a.m3_uso_objetivo - p_m3_uso) > 0.001) return { error: "La edición cambió mientras se trabajaba." }
      if (a.m3_uso_objetivo > a.m3_objetivo + 0.001) return { error: "La reserva del pedido no entra en la NP." }
      const np = db.zomatik_np.find((x) => x.id === a.np_id)
      np.m3_original ??= np.m3
      np.m3 = a.m3_objetivo // saldo_desde no se toca
      for (const u of db.zomatik_np_uso.filter((u) => u.np_id === a.np_id && u.scheduled_dispatch_id === a.scheduled_dispatch_id && u.activo)) u.m3 = a.m3_uso_objetivo
      Object.assign(a, { estado: "ok", paso: "ok", aplicado_at: ahora(), ok_at: ahora(), en_curso_desde: null, proximo_intento: null, mensaje: null })
      return { ok: true }
    },
    // Como las de la migración 202610231000 (sincronizarPedido)
    zomatik_np_reservar: ({ p_np, p_pedido, p_m3 }) => {
      const np = db.zomatik_np.find((x) => x.id === p_np)
      if (!np || ["anulada", "vaciar", "vaciando", "vaciada"].includes(np.estado)) return 0
      const uso = db.zomatik_np_uso.find((u) => u.np_id === p_np && u.scheduled_dispatch_id === p_pedido && u.activo)
      const libre = saldoFalso(np).libre
      if (uso) {
        uso.m3 = r3(Math.max(0, p_m3 <= uso.m3 ? p_m3 : Math.min(p_m3, uso.m3 + Math.max(libre, 0))))
        return uso.m3
      }
      return 0
    },
    zomatik_np_crear_con_uso: ({ p }) => {
      if (db.zomatik_np.some((x) => x.marca === p.marca || (x.scheduled_dispatch_id === p.scheduled_dispatch_id && x.n === p.n))) return null
      const id = `np-${db.zomatik_np.length + 1}`
      db.zomatik_np.push({ id, intentos: 0, paso: null, mensaje: null, numero: null, zomatik_codigo: null, sucursal: null, disponible_m3: null, en_curso_desde: null, saldo_decision: null, saldo_desde: null, estado: "pendiente", created_at: ahora(), updated_at: ahora(), ...p })
      db.zomatik_np_uso.push({ id: `uso-${db.zomatik_np_uso.length + 1}`, np_id: id, scheduled_dispatch_id: p.scheduled_dispatch_id, m3: p.m3, activo: true, motivo: null, despachado_fijo: null, created_at: new Date(Date.now() + db.zomatik_np_uso.length).toISOString() })
      return id
    },
    zomatik_np_desvincular: ({ p_uso, p_motivo }) => {
      const u = db.zomatik_np_uso.find((x) => x.id === p_uso && x.activo)
      if (u) Object.assign(u, { activo: false, motivo: p_motivo, despachado_fijo: 0 })
      return null
    },
    // Como zomatik_remito_crear (Z1): la marca no se repite y un despacho no entra en dos remitos
    zomatik_remito_crear: ({ p: x }) => {
      if (db.zomatik_remitos.some((r) => r.marca === x.marca) || x.despachos.some((d) => db.zomatik_remito_despachos.some((l) => l.dispatch_id === d.id))) return null
      const id = `rem-${db.zomatik_remitos.length + 1}`
      db.zomatik_remitos.push({ id, ...x, despachos: undefined, estado: "pendiente", remito_estado: "pendiente", paso: null })
      for (const d of x.despachos) db.zomatik_remito_despachos.push({ remito_id: id, dispatch_id: d.id, m3: d.m3 })
      return id
    },
  }
  return {
    db,
    from: (t) => new Q(t),
    rpc: async (n, a) => {
      try {
        return { data: rpcs[n] ? rpcs[n](a) : null, error: null }
      } catch (e) {
        return { data: null, error: { message: e.message } }
      }
    },
  }
}

const NP1 = {
  id: "np1", scheduled_dispatch_id: PED, n: 1, marca: MARCA_NP, tipo: "nueva", es_adicional: false, proyecto_codigo: null, plant_id: CAN, client_id: "c1", formula_id: "f1",
  fecha: "2026-11-18", m3: 8, estado: "ok", paso: "autorizada", mensaje: null, numero: "NP 0001-00001176", zomatik_codigo: COD, sucursal: "18", disponible_m3: null, intentos: 0,
  proximo_intento: null, en_curso_desde: null, created_at: "2026-11-16T12:00:00.000Z", updated_at: "2026-11-16T12:00:00.000Z", saldo_decision: null, saldo_desde: null,
}

/** Cordones: pedido de La Tercera programado el 16/11 por 8 m³ con su NP en Zomatik; ahora pide `m3`. */
function cordones({ m3 = 9, np = {}, uso = 8, config = {}, pedido = {}, extra = {} } = {}) {
  return baseFalsa({
    plants: [{ id: CAN, name: "Canning" }],
    zomatik_np_config: [{ plant_id: CAN, activo: true, desde: "2026-10-01T00:00:00.000Z", deposito: 116, exigir_np: "aviso", aviso_hasta: "2026-11-06", editar_activo: true, remitir_activo: false, remitir_desde: null, ajustar_activo: false, ajustar_desde: null, ...config }],
    scheduled_dispatches: [{
      id: PED, status: "scheduled", quantity_m3: m3, plant_id: CAN, client_id: "c1", construction_site_id: "o1", formula_id: "f1", scheduled_arrival_time: "2026-11-18T11:00:00.000Z",
      created_at: "2026-11-16T12:00:00.000Z", created_by: "Titan Concretus", dispatched_m3: 0, clients: { name: "LA TERCERA" }, construction_sites: { name: "CORDONES", address: null, localidad: "CANNING" }, ...pedido,
    }],
    clients: [{ id: "c1", name: "LA TERCERA", zomatik_codigo: 15893 }],
    formulas: [{ id: "f1", code: "H21", zomatik_articulo_codigo: 10090020, zomatik_articulo_nombre: "H21-620-10 C (CAN)" }],
    zomatik_articulos: [{ codigo: 10090020, nombre: "H21-620-10 C (CAN)", codigo_sistema: 1000015959 }],
    zomatik_np: [{ ...NP1, ...np }],
    zomatik_np_uso: [{ id: "u1", np_id: "np1", scheduled_dispatch_id: PED, m3: uso, activo: true, motivo: null, despachado_fijo: null, created_at: "2026-11-16T12:00:00.000Z" }],
    zomatik_np_ajustes: [], zomatik_np_pedido: [], zomatik_np_excepciones: [], zomatik_vendedores: [], zomatik_proyectos: [],
    zomatik_remitos: [], zomatik_remito_despachos: [], dispatches: [], construction_sites: [{ id: "o1" }], app_users: [], activity_log: [], integraciones: [],
    ...extra,
  })
}

// ===========================================================================
// Zomatik simulado (la NP 157704) y el robot
// ===========================================================================

function navFalso(rutas) {
  const nav = {
    suc: "18",
    llamadas: [],
    async sucursal(id) { nav.llamadas.push({ m: "SUC", ruta: id }); nav.suc = id; return true },
    async get(ruta) { return responder("GET", ruta, null) },
    async post(ruta, cuerpo) { return responder("POST", ruta, cuerpo ? latin1(cuerpo) : "") },
  }
  async function responder(m, ruta, cuerpo) {
    nav.llamadas.push({ m, ruta, cuerpo })
    // Solo la lista cerrada del ajuste (atada a ESTA NP, con lo que se puede agregar si la edición lo pidió) o la lectura
    // de siempre: nunca un link de acción
    assert.ok(W.rutaEscrituraAjuste(ruta, m, COD, nav.agregar ?? null) || W.rutaPermitida(ruta, m), `ruta fuera de la lista cerrada: ${m} ${ruta}`)
    assert.doesNotMatch(ruta, /(^|\/)(set_|borrar_|generar_|remitir_|_autorizar)/i)
    const r = rutas.find(([mm, re]) => mm === m && re.test(ruta))
    if (!r) throw new Error(`ruta no simulada: ${m} ${ruta}`)
    return r[2]({ ruta, cuerpo, suc: nav.suc, nav })
  }
  return nav
}
const PRECIO = 176500
const pesos = (n) => `$ ${Math.round(n).toLocaleString("de-DE")}`
const fila = (total, estado, autorizar) =>
  `<tr height="20"><td class="itemlistado"><a href="modificar_pedidos.php?codigo=${COD}">2026-11-18</a></td><td class="itemlistado"><a href="modificar_pedidos.php?codigo=${COD}">NP 0001-00001176</a></td><td class="itemlistado"><a href="modificar_pedidos.php?codigo=${COD}">LA TERCERA</a></td><td class="itemlistado" align="right"><a href="modificar_pedidos.php?codigo=${COD}">${total}</a></td><td class="itemlistado"><b>${estado}</b></td>${autorizar ? `<td><a href="javascript:Autorizar(${COD})"><img src="ok.png"></a></td>` : ""}</tr>`

/** Zomatik con la NP 157704 en `cant` m³. `graba`: qué hace el Grabar; `porAutorizarDespues`: la NP vuelve a "por autorizar". */
function zomatik({ cant = 8, marca = MARCA_NP, detalleFx = "detalle-np.html", graba, porAutorizarDespues = false } = {}) {
  const estado = { cant, grabados: [] }
  return {
    estado,
    rutas: [
      ["GET", /^modificar_pedidos\.php\?codigo=157704$/, () => resp(fxN("np-abierta.html").replaceAll("{{CODIGO}}", String(COD)).replace("{{OBS}}", marca).replace("{{NUMERO}}", "0001-00001176").replace("{{RENGLONES}}", ""))],
      ["GET", /^manage_pedidos\.php\?/, () => resp(fxA(detalleFx).replace("{{CANT}}", N.cantidadTexto(estado.cant) + (String(estado.cant).includes(".") ? "" : ".000")).replace("{{TOTAL}}", "x"))],
      ["POST", /^grabar_pedidos\.php\?codigo=157704$/, ({ cuerpo }) => {
        const pedida = Number(cuerpo.match(/name="cantidad5349424"\r\n\r\n([^\r]*)\r\n/)?.[1])
        estado.grabados.push({ cuerpo, pedida })
        if (graba) return graba(pedida, estado)
        estado.cant = pedida
        return resp("", 302, "listado_pedidos.php")
      }],
      ["GET", /^listado_pedidos\.php$/, () => resp(fxN("listado-buscador.html"))],
      ["POST", /^listado_pedidos\.php\?enviado=1$/, ({ suc }) => conSuc(suc, `<table>${fila(pesos(estado.cant * PRECIO), "PEN", porAutorizarDespues && estado.grabados.length > 0)}</table>`)],
      ["GET", /^_comprobantes\.php\?ftarget=pedidos&ftargetid=157704(&rnd=\d+)?$/, () => resp(fxA("comprobantes-sin-nada.html"))],
    ],
  }
}

/** Las dependencias del robot: el `ajustarCantidadNp` de verdad con el navegador simulado; los mails, anotados. */
function robot(z) {
  const h = { navegador: [], errores: [], agregar: [] }
  const nav = navFalso(z.rutas)
  return {
    h, nav,
    dep: {
      navegador: async (llave, codigo, o) => (h.navegador.push([llave, codigo]), h.agregar.push(o?.agregar ?? null), (nav.agregar = o?.agregar ?? null), nav),
      robot: { ajustarCantidadNp: (n, d, o) => R.ajustarCantidadNp(n, d, { ...o, azar: () => 7, boundary: "XX" }) },
      avisarError: async (_s, t, l) => (h.errores.push([t, l]), { enviado: true }),
    },
  }
}
const grabar = (nav) => nav.llamadas.filter((l) => l.m === "POST" && /^grabar_/.test(l.ruta))
const edicionesDe = (sb) => sb.db.zomatik_np_ajustes.filter((x) => x.origen === "pedido")
const vencer = (sb) => edicionesDe(sb).forEach((x) => { if (x.estado === "pendiente") x.proximo_intento = new Date(Date.now() - 1000).toISOString() })
const procesar = (sb, f, extra = {}) => E.procesarEdiciones({ usuario: "sistema (pasada de NP)", inicio: Date.now(), sb, dep: f.dep, ...extra })
const que = (sb) => sb.db.activity_log.map((x) => x.details?.["Qué pasó"]).filter(Boolean)
/** Guardar el pedido (sincronizar) y esperar los 2 min. */
async function cambiar(sb) {
  await S.sincronizarPedido(PED, "Titan Concretus", null, sb)
  vencer(sb)
}
/** Una edición puesta a mano en la base (para los cortes). */
const filaEd = (extra = {}) => ({
  id: "ed-x", np_id: "np1", scheduled_dispatch_id: PED, plant_id: CAN, marca: A.marcaEdicion(PED, { numero: "NP 0001-00001176" }, 1), origen: "pedido", tipo: "editar",
  m3_np: 8, m3_objetivo: 9, m3_uso_objetivo: 9, m3_despachado: 0, con_factura: null, factura_texto: null, estado: "pendiente", paso: null, mensaje: null, intentos: 0,
  proximo_intento: new Date(Date.now() - 1000).toISOString(), en_curso_desde: null, aplicado_at: null, aviso_juan_at: null, created_at: "2026-11-18T10:00:00.000Z", updated_at: "2026-11-18T10:00:00.000Z", ...extra,
})
const colgada = () => new Date(Date.now() - 5 * 60_000).toISOString()

// ===========================================================================
// Pruebas
// ===========================================================================

test("Cordones 8 → 9: la MISMA NP pasa a 9 en Zomatik (cantidad 9, el costo leído sin tocar), NP 9 (original 8), reserva 9, sin NP adicional", async () => {
  const sb = cordones()
  const z = zomatik()
  const f = robot(z)
  await cambiar(sb)
  // antes de los 2 min la pasada no la toma
  edicionesDe(sb)[0].proximo_intento = new Date(Date.now() + 60_000).toISOString()
  assert.deepEqual((await procesar(sb, f)).hechas, [])
  vencer(sb)
  const r = await procesar(sb, f)
  assert.deepEqual(r.hechas.map((x) => x.estado), ["ok"], JSON.stringify(r))
  assert.deepEqual(f.h.navegador, [[{ ajustar: true, plantId: CAN }, COD]]) // la llave de la edición, atada a ESTA NP
  const g = grabar(f.nav)
  assert.equal(g.length, 1)
  assert.equal(g[0].ruta, "grabar_pedidos.php?codigo=157704")
  assert.match(g[0].cuerpo, /name="cantidad5349424"\r\n\r\n9\r\n/)
  assert.match(g[0].cuerpo, /name="costo5349424"\r\n\r\n176500\.000\r\n/)
  assert.match(g[0].cuerpo, /name="fparam"\r\n\r\n5349424,176500\.000,9,\|\|\|\r\n/)
  const np = sb.db.zomatik_np.find((x) => x.id === "np1")
  assert.deepEqual([np.m3, np.m3_original], [9, 8])
  assert.equal(sb.db.zomatik_np_uso[0].m3, 9)
  const [e] = edicionesDe(sb)
  assert.deepEqual([e.estado, e.tipo, e.m3_np, e.m3_objetivo, e.m3_uso_objetivo, e.con_factura], ["ok", "editar", 8, 9, 9, false])
  assert.ok(que(sb).includes("NP editada en Zomatik: NP 0001-00001176 8 → 9 m³ (el pedido pasó a 9)"), JSON.stringify(que(sb)))
  assert.equal(sb.db.zomatik_np.length, 1) // sin NP adicional (también después de volver a sincronizar)
  assert.equal(f.h.errores.length, 0)
  // otra pasada: nada más que hacer
  await S.sincronizarPedido(PED, "sistema", null, sb)
  assert.deepEqual([sb.db.zomatik_np.length, edicionesDe(sb).length], [1, 1])
})

test("8 → 9 → 10 en un minuto: una sola edición, a 10", async () => {
  const sb = cordones()
  await S.sincronizarPedido(PED, "Titan", null, sb)
  sb.db.scheduled_dispatches[0].quantity_m3 = 10
  await cambiar(sb)
  const z = zomatik()
  const f = robot(z)
  await procesar(sb, f)
  assert.deepEqual(z.estado.grabados.map((x) => x.pedida), [10])
  assert.deepEqual([sb.db.zomatik_np[0].m3, sb.db.zomatik_np_uso[0].m3, edicionesDe(sb).length], [10, 10, 1])
})

test("achica 9 → 6 sin despachos: la NP queda en 6 (sin saldo); con 7 despachados: en 7", async () => {
  for (const [desp, queda] of [[0, 6], [7, 7]]) {
    const sb = cordones({ m3: 6, np: { m3: 9 }, uso: 9, pedido: { dispatched_m3: desp } })
    const z = zomatik({ cant: 9 })
    const f = robot(z)
    await cambiar(sb)
    await procesar(sb, f)
    assert.deepEqual([z.estado.cant, sb.db.zomatik_np[0].m3, sb.db.zomatik_np_uso[0].m3], [queda, queda, 6])
    // no queda libre: no va a "NP con saldo"
    assert.equal((await S.saldosDe(sb, [sb.db.zomatik_np[0]])).get("np1").libre, 0)
  }
})

test("con factura y crece: no se toca; 'nada' (adicional) y la NP adicional por 1, como hoy; sin mail", async () => {
  const sb = cordones()
  const f = robot(zomatik({ detalleFx: "detalle-np-facturada.html" }))
  await cambiar(sb)
  await procesar(sb, f)
  assert.equal(grabar(f.nav).length, 0)
  const [e] = edicionesDe(sb)
  assert.deepEqual([e.estado, e.tipo, e.con_factura], ["nada", "adicional", true])
  assert.match(e.mensaje, /va una NP adicional por 1 m³/)
  const adicional = sb.db.zomatik_np.find((x) => x.id !== "np1")
  assert.deepEqual([adicional.m3, adicional.es_adicional, adicional.estado], [1, true, "pendiente"])
  assert.deepEqual([sb.db.zomatik_np[0].m3, sb.db.zomatik_np_uso[0].m3], [8, 8])
  assert.equal(f.h.errores.length, 0)
  // la NP ya no es editable: otro cambio no crea otra edición
  sb.db.scheduled_dispatches[0].quantity_m3 = 10
  await S.sincronizarPedido(PED, "Titan", null, sb)
  assert.equal(edicionesDe(sb).length, 1)
})

test("con factura y achica: no se toca; 'nada' (devol), la reserva baja a 6 y quedan 3 de saldo; sin mail (el de Juan, al finalizar)", async () => {
  const sb = cordones({ m3: 6, np: { m3: 9 }, uso: 9 })
  const f = robot(zomatik({ cant: 9, detalleFx: "detalle-np-facturada.html" }))
  await cambiar(sb)
  await procesar(sb, f)
  const [e] = edicionesDe(sb)
  assert.deepEqual([e.estado, e.tipo, e.con_factura, e.mensaje], ["nada", "devol", true, "Tiene factura: se ajusta al terminar."])
  assert.deepEqual([sb.db.zomatik_np[0].m3, sb.db.zomatik_np_uso[0].m3, sb.db.zomatik_np.length], [9, 6, 1])
  assert.equal(f.h.errores.length, 0)
})

test("Zomatik rechaza el Grabar sin hablar de factura: NP adicional automática y UN mail a Bautista con el texto de Zomatik", async () => {
  const sb = cordones()
  const f = robot(zomatik({ graba: () => resp(fxA("grabar-rechazo-remitido.html")) }))
  await cambiar(sb)
  await procesar(sb, f)
  const [e] = edicionesDe(sb)
  assert.deepEqual([e.estado, e.tipo, e.con_factura], ["nada", "adicional", false])
  assert.equal(sb.db.zomatik_np.filter((x) => x.es_adicional).length, 1)
  assert.equal(f.h.errores.length, 1)
  assert.match(f.h.errores[0][0], /Zomatik no dejó cambiar la NP/)
  assert.ok(f.h.errores[0][1].some((l) => /menor a la cantidad remitida/.test(l)))
})

test("corte en el Grabar: la NP ya en 9 → ok sin grabar de nuevo; corte en 'aplicar' → solo la base (no se abre Zomatik)", async () => {
  const sb = cordones()
  sb.db.zomatik_np_ajustes.push(filaEd({ estado: "generando", paso: "grabar_np", en_curso_desde: colgada(), intentos: 1 }))
  const f = robot(zomatik({ cant: 9 }))
  await procesar(sb, f)
  assert.equal(grabar(f.nav).length, 0)
  assert.deepEqual([edicionesDe(sb)[0].estado, sb.db.zomatik_np[0].m3, sb.db.zomatik_np_uso[0].m3], ["ok", 9, 9])
  // colgada en "aplicar" (Zomatik ya está): solo la base
  const b = cordones()
  b.db.zomatik_np_ajustes.push(filaEd({ estado: "generando", paso: "aplicar", en_curso_desde: colgada(), intentos: 1 }))
  const g = robot(zomatik({ cant: 9 }))
  await procesar(b, g)
  assert.equal(g.h.navegador.length, 0)
  assert.deepEqual([edicionesDe(b)[0].estado, b.db.zomatik_np[0].m3, b.db.zomatik_np_uso[0].m3], ["ok", 9, 9])
  // si falla la base al aplicar, queda "generando" en "aplicar" y el reintento solo repite eso
  const c = cordones()
  c.db.falla_aplicar = true
  const h = robot(zomatik())
  await cambiar(c)
  await procesar(c, h)
  assert.deepEqual([edicionesDe(c)[0].estado, edicionesDe(c)[0].paso, c.db.zomatik_np[0].m3], ["generando", "aplicar", 8])
})

test("sin la marca del sistema o con la cantidad tocada a mano en Zomatik → revisar sin grabar, un mail; el pedido NO saca adicional", async () => {
  for (const z of [zomatik({ marca: "Cargada a mano" }), zomatik({ cant: 7.5 })]) {
    const sb = cordones()
    const f = robot(z)
    await cambiar(sb)
    await procesar(sb, f)
    assert.equal(grabar(f.nav).length, 0)
    assert.equal(edicionesDe(sb)[0].estado, "revisar")
    assert.equal(f.h.errores.length, 1)
    await S.sincronizarPedido(PED, "sistema", null, sb)
    assert.equal(sb.db.zomatik_np.length, 1) // pudo haber quedado cambiada: no se hace adicional
  }
})

test("después de editarla la NP vuelve a 'por autorizar' → paso sin_autorizar (la autoriza la pasada de siempre)", async () => {
  const sb = cordones()
  const f = robot(zomatik({ porAutorizarDespues: true }))
  await cambiar(sb)
  await procesar(sb, f)
  assert.equal(edicionesDe(sb)[0].estado, "ok")
  assert.equal(sb.db.zomatik_np[0].paso, "sin_autorizar")
  assert.equal(sb.db.zomatik_np[0].mensaje, "NP sin autorizar en Zomatik (después de editarla). Se reintenta.")
  // sin el ícono, sigue autorizada
  const b = cordones()
  await cambiar(b)
  await procesar(b, robot(zomatik()))
  assert.equal(b.db.zomatik_np[0].paso, "autorizada")
  // una NP que mientras tanto quedó "para revisar" (no se autoriza sola) no se pisa, aunque vuelva a "por autorizar":
  // la edición se había cortado en el Grabar y al releer ya está en 9, con el ícono Autorizar
  const c = cordones({ np: { paso: "autorizar_revisar", mensaje: "no tiene la marca" } })
  c.db.zomatik_np_ajustes.push(filaEd({ estado: "generando", paso: "grabar_np", en_curso_desde: colgada(), intentos: 1 }))
  const h = robot(zomatik({ cant: 9 }))
  h.dep.robot.ajustarCantidadNp = async (_n, d) => ({ estado: "ok", mensaje: null, paso: "leer_np", leido: d.objetivo, yaEstaba: true, porAutorizar: true })
  await procesar(c, h)
  assert.equal(edicionesDe(c)[0].estado, "ok")
  assert.deepEqual([c.db.zomatik_np[0].paso, c.db.zomatik_np[0].mensaje, c.db.zomatik_np[0].m3], ["autorizar_revisar", "no tiene la marca", 9])
})

test("como el ajuste: si no se pudo saber si quedó por autorizar y la cantidad SUBIÓ → sin_autorizar (solo desde 'autorizada'); si bajó o no cambió, no se toca", async () => {
  /** El robot que edita bien pero no pudo leer la fila del listado (porAutorizar null). */
  const sinSaber = () => {
    const f = robot(zomatik())
    f.dep.robot.ajustarCantidadNp = async (_n, d) => ({ estado: "ok", mensaje: null, paso: "verificar_np", leido: d.m3Np, grabado: true, porAutorizar: null })
    return f
  }
  // sube 8 → 9
  let sb = cordones()
  await cambiar(sb)
  await procesar(sb, sinSaber())
  assert.deepEqual([edicionesDe(sb)[0].estado, sb.db.zomatik_np[0].m3, sb.db.zomatik_np[0].paso], ["ok", 9, "sin_autorizar"])
  assert.equal(sb.db.zomatik_np[0].mensaje, "Se editó la NP: falta confirmar que siga autorizada en Zomatik. Se reintenta.")
  // sube, pero la NP ya no figuraba "autorizada" (quedó "para revisar" con la edición colgada en "aplicar"): no se pisa
  sb = cordones({ np: { paso: "autorizar_revisar", mensaje: "no tiene la marca" } })
  sb.db.zomatik_np_ajustes.push(filaEd({ estado: "generando", paso: "aplicar", en_curso_desde: colgada(), intentos: 1 }))
  await procesar(sb, robot(zomatik({ cant: 9 })))
  assert.deepEqual([edicionesDe(sb)[0].estado, sb.db.zomatik_np[0].m3, sb.db.zomatik_np[0].paso, sb.db.zomatik_np[0].mensaje], ["ok", 9, "autorizar_revisar", "no tiene la marca"])
  // baja 8 → 6: sin saber, queda como estaba
  sb = cordones({ m3: 6 })
  await cambiar(sb)
  await procesar(sb, sinSaber())
  assert.deepEqual([edicionesDe(sb)[0].estado, sb.db.zomatik_np[0].m3, sb.db.zomatik_np[0].paso], ["ok", 6, "autorizada"])
  // colgada en "aplicar" (Zomatik ya tenía 9, no se abre de nuevo: no se sabe) y subió → sin_autorizar
  sb = cordones()
  sb.db.zomatik_np_ajustes.push(filaEd({ estado: "generando", paso: "aplicar", en_curso_desde: colgada(), intentos: 1 }))
  const g = robot(zomatik({ cant: 9 }))
  await procesar(sb, g)
  assert.equal(g.h.navegador.length, 0)
  assert.deepEqual([edicionesDe(sb)[0].estado, sb.db.zomatik_np[0].m3, sb.db.zomatik_np[0].paso], ["ok", 9, "sin_autorizar"])
})

test("controlar: NP generando → espera; otra fila abierta de la NP (ajuste de otro pedido) → espera; sin abrir Zomatik", async () => {
  const sb = cordones({ np: { estado: "generando", zomatik_codigo: null, numero: null } })
  await cambiar(sb)
  const f = robot(zomatik())
  await procesar(sb, f)
  assert.deepEqual([edicionesDe(sb)[0].estado, edicionesDe(sb)[0].mensaje], ["pendiente", "Esperando que salga la NP."])
  assert.ok(Date.parse(edicionesDe(sb)[0].proximo_intento) > Date.now() + 9 * 60_000)
  const b = cordones()
  b.db.zomatik_np_ajustes.push({ ...filaEd({ id: "aj-otro", origen: "finalizar", scheduled_dispatch_id: OTRO, marca: "otro", estado: "revisar" }) })
  await cambiar(b)
  await procesar(b, f)
  assert.deepEqual([edicionesDe(b)[0].estado, edicionesDe(b)[0].mensaje], ["pendiente", "Esperando otro cambio de la NP."])
  assert.equal(f.h.navegador.length, 0)
})

test("controlar: pedido completo con el ajuste al finalizar prendido → anulado; cancelado → anulado; 3 cortes → revisar", async () => {
  const sb = cordones({ config: { remitir_activo: true, ajustar_activo: true } })
  await cambiar(sb)
  sb.db.scheduled_dispatches[0].status = "completed"
  const f = robot(zomatik())
  await procesar(sb, f)
  assert.deepEqual([edicionesDe(sb)[0].estado, edicionesDe(sb)[0].mensaje], ["anulado", "Lo deja justo el ajuste al finalizar."])
  const c = cordones()
  c.db.zomatik_np_ajustes.push(filaEd())
  c.db.scheduled_dispatches[0].status = "cancelled"
  await procesar(c, f)
  assert.equal(edicionesDe(c)[0].estado, "anulado")
  const t = cordones()
  t.db.zomatik_np_ajustes.push(filaEd({ estado: "generando", paso: "leer_np", en_curso_desde: colgada(), intentos: 3 }))
  const g = robot(zomatik())
  await procesar(t, g)
  assert.equal(edicionesDe(t)[0].estado, "revisar")
  assert.equal(g.h.errores.length, 1)
  assert.equal(f.h.navegador.length + g.h.navegador.length, 0)
})

test("la NP dejó de ser editable (factura conocida por el ajuste) → anulado y se sincroniza (sale la adicional)", async () => {
  const sb = cordones()
  await cambiar(sb)
  sb.db.zomatik_np_ajustes.push({ ...filaEd({ id: "aj-f", origen: "finalizar", scheduled_dispatch_id: OTRO, marca: "f", estado: "a_mano", con_factura: true }) })
  const f = robot(zomatik())
  await procesar(sb, f)
  assert.equal(edicionesDe(sb)[0].estado, "anulado")
  assert.equal(sb.db.zomatik_np.filter((x) => x.es_adicional).length, 1)
  assert.equal(f.h.navegador.length, 0)
})

test("llave apagada: no se arma la llave, el navegador del ajuste rechaza antes de salir y el robot no toma nada", async () => {
  assert.equal(S.llaveEdicion({ id: CAN, zomatik_np_activo: true, editar_activo: false }), null)
  assert.equal(S.llaveEdicion({ id: CAN, zomatik_np_activo: false, editar_activo: true }), null)
  assert.deepEqual(S.llaveEdicion({ id: CAN, zomatik_np_activo: true, editar_activo: true }), { ajustar: true, plantId: CAN })
  const { navegadorAjuste } = await import("../zomatik/cliente.ts")
  await assert.rejects(navegadorAjuste(S.llaveEdicion({ id: CAN, zomatik_np_activo: true, editar_activo: false }), COD), /apagado/)
  const sb = cordones({ config: { editar_activo: false } })
  sb.db.zomatik_np_ajustes.push(filaEd())
  const f = robot(zomatik())
  assert.deepEqual(await procesar(sb, f), { hechas: [] })
  assert.equal(f.h.navegador.length, 0)
})

test("'Generar NP ahora' (manual): sin esperar los 2 min y también una en error", async () => {
  const sb = cordones()
  await S.sincronizarPedido(PED, "Titan", null, sb)
  const f = robot(zomatik())
  assert.deepEqual((await procesar(sb, f)).hechas, []) // la pasada espera
  const r = await procesar(sb, f, { pedidoId: PED, manual: true })
  assert.deepEqual(r.hechas.map((x) => x.estado), ["ok"])
  const b = cordones()
  b.db.zomatik_np_ajustes.push(filaEd({ estado: "error", paso: "leer_np", mensaje: "formato", proximo_intento: null }))
  const g = robot(zomatik())
  assert.deepEqual((await procesar(b, g)).hechas, [])
  assert.deepEqual((await procesar(b, g, { pedidoId: PED, manual: true })).hechas.map((x) => x.estado), ["ok"])
})

test("gerencial: 'Reintentar cambio de NP' vuelve a pendiente; 'Dejar la NP como está' → a_mano y sale la NP adicional", async () => {
  const sb = cordones()
  sb.db.zomatik_np_ajustes.push(filaEd({ estado: "revisar", paso: "leer_np", mensaje: "La NP cambió en Zomatik", proximo_intento: null }))
  assert.deepEqual(await E.resolverEdicion({ pedidoId: PED, edicionId: "ed-x", decision: "reintentar", usuario: "Juan Oreguy" }, sb), { ok: true })
  assert.equal(edicionesDe(sb)[0].estado, "pendiente")
  assert.equal((await E.resolverEdicion({ pedidoId: PED, edicionId: "ed-x", decision: "dejar", usuario: "Juan Oreguy", motivo: "la miré" }, sb)).ok, false) // ya no está trabada
  edicionesDe(sb)[0].estado = "error"
  assert.deepEqual(await E.resolverEdicion({ pedidoId: PED, edicionId: "ed-x", decision: "dejar", usuario: "Juan Oreguy", motivo: "La revisé: queda en 8" }, sb), { ok: true })
  const [e] = edicionesDe(sb)
  assert.deepEqual([e.estado, e.tipo, e.resuelto_por, e.resuelto_motivo], ["a_mano", "adicional", "Juan Oreguy", "La revisé: queda en 8"])
  assert.deepEqual(sb.db.zomatik_np.filter((x) => x.es_adicional).map((x) => x.m3), [1])
  assert.ok(que(sb).includes("Dejar la NP como está (no se cambia en Zomatik)"))
})

test("despacho que había quedado afuera del remito: al aplicar la edición se vuelve a armar (Z1 prendido, el pedido ya remitía)", async () => {
  const hoy = N.hoyAR()
  const sb = cordones({ config: { remitir_activo: true }, pedido: { dispatched_m3: 9 } })
  const viaje = (id, m3, h) => ({ id, scheduled_dispatch_id: PED, quantity_m3: m3, remito: id, remito_tipo: "R", formula_id: "f1", plant_id: CAN, created_at: `${hoy}T${h}:00:00.000Z`, dispatch_date: `${hoy}T${h}:00:00.000Z`, is_test_dispatch: false, mixers: { license_plate: "AB1" } })
  // Un remito de otro día ya armado (el pedido ya remitía) y el camión de 9 de hoy que no entraba en la NP de 8
  sb.db.zomatik_remitos.push({ id: "rem-0", tipo: "pedido", scheduled_dispatch_id: PED, np_id: "np1", fecha: "2026-11-17", m3: 0, marca: "viejo", estado: "ok", remito_estado: "ok", paso: "ok" })
  sb.db.dispatches.push(viaje("3401", 9, "12"))
  const { prepararRemitos } = await import("../zomatik/z1-servidor.ts")
  const antes = await prepararRemitos(PED, null, "test", sb)
  assert.equal(antes.creados, 0)
  sb.db.zomatik_np_ajustes.push(filaEd({ estado: "pendiente", paso: null, proximo_intento: new Date(Date.now() + 60_000).toISOString() }))
  const conEd = await prepararRemitos(PED, null, "test", sb)
  assert.match(conEd.problemas[0], /Esperando que la NP pase a 9 m³ en Zomatik\.$/)
  vencer(sb)
  await procesar(sb, robot(zomatik()))
  assert.equal(edicionesDe(sb)[0].estado, "ok")
  const rm = sb.db.zomatik_remitos.filter((x) => x.id !== "rem-0")
  assert.deepEqual(rm.map((x) => [x.np_id, x.m3]), [["np1", 9]]) // un remito, contra la misma NP
})

test("import circular: edicion-servidor primero (en otro proceso, con los módulos sin cargar) no falla", async () => {
  const { spawnSync } = await import("node:child_process")
  const raiz = new URL("../../", import.meta.url).pathname
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--import", "./lib/__tests__/alias.mjs", "--input-type=module", "-e",
    'const e = await import("./lib/zomatik/edicion-servidor.ts"); const z = await import("./lib/zomatik/z1-servidor.ts"); if (!e.DEPENDENCIAS_EDICION || !z.DEPENDENCIAS_Z1) process.exit(2); console.log("ok")'], { cwd: raiz, encoding: "utf8" })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /ok/)
})

// ── Observaciones del revisor (B1, B2, I1 y menores) ──

/** El pedido cambia (9 → 10) justo entre que la pasada lista la edición y la toma. */
function cambiaEnElMedio(sb, m3) {
  const rpc = sb.rpc
  let una = true
  sb.rpc = async (n, a) => {
    if (n === "zomatik_ajuste_tomar" && una) {
      una = false
      sb.db.scheduled_dispatches[0].quantity_m3 = m3
      await S.sincronizarPedido(PED, "Titan Concretus", null, sb)
    }
    return rpc(n, a)
  }
}

test("B1: el pedido pasa a 10 en medio de la pasada → la pasada la suelta sin tocar Zomatik ni sumar intento; después, una sola edición a 10 (NP 10, reserva 10)", async () => {
  const sb = cordones()
  await cambiar(sb) // edición a 9, vencida
  cambiaEnElMedio(sb, 10)
  const z = zomatik()
  const f = robot(z)
  const r = await procesar(sb, f)
  assert.deepEqual(r.hechas.map((x) => x.estado), ["esperando"])
  assert.equal(f.h.navegador.length, 0)
  const [e] = edicionesDe(sb)
  assert.deepEqual([e.estado, e.m3_objetivo, e.m3_uso_objetivo, e.intentos], ["pendiente", 10, 10, 0])
  assert.ok(Date.parse(e.proximo_intento) > Date.now() + 60_000) // la espera de 2 min vuelve a correr
  vencer(sb)
  await procesar(sb, f)
  assert.deepEqual(z.estado.grabados.map((x) => x.pedida), [10])
  assert.deepEqual([sb.db.zomatik_np[0].m3, sb.db.zomatik_np_uso[0].m3, edicionesDe(sb).length], [10, 10, 1])
})

test("B1: con 'Generar NP ahora' (manual) y el cambio en el medio, se trabaja con lo releído: 10 en Zomatik y en la base", async () => {
  const sb = cordones()
  await cambiar(sb)
  cambiaEnElMedio(sb, 10)
  const z = zomatik()
  await procesar(sb, robot(z), { pedidoId: PED, manual: true })
  assert.deepEqual(z.estado.grabados.map((x) => x.pedida), [10])
  const [e] = edicionesDe(sb)
  assert.deepEqual([e.estado, e.m3_objetivo, e.m3_uso_objetivo], ["ok", 10, 10])
  assert.deepEqual([sb.db.zomatik_np[0].m3, sb.db.zomatik_np_uso[0].m3], [10, 10])
})

test("B1: si la fila no dice lo que se grabó en Zomatik, la base no aplica nada (nunca NP 9 con reserva 10)", async () => {
  const sb = cordones()
  await cambiar(sb)
  const f = robot(zomatik())
  const ajustar = f.dep.robot.ajustarCantidadNp
  // alguien cambia la reserva de la fila después del Grabar (no hay camino en el código: es el control de la base)
  f.dep.robot.ajustarCantidadNp = async (n, d, o) => {
    const r = await ajustar(n, d, o)
    edicionesDe(sb)[0].m3_uso_objetivo = 10
    return r
  }
  await procesar(sb, f)
  const [e] = edicionesDe(sb)
  assert.deepEqual([e.estado, e.paso], ["generando", "aplicar"])
  assert.deepEqual([sb.db.zomatik_np[0].m3, sb.db.zomatik_np_uso[0].m3], [8, 8])
  // y la base nunca deja una reserva más grande que la NP
  e.m3_uso_objetivo = 10
  e.m3_objetivo = 9
  assert.deepEqual((await sb.rpc("zomatik_np_edicion_aplicar", { p_id: e.id, p_m3_objetivo: 9, p_m3_uso: 10 })).data, { error: "La reserva del pedido no entra en la NP." })
  // sin los m³ que se grabaron, no aplica
  assert.deepEqual((await sb.rpc("zomatik_np_edicion_aplicar", { p_id: e.id })).data, { error: "La edición cambió mientras se trabajaba." })
})

test("B2: 'el total no cerró' → la edición queda 'revisar' con un mensaje SIN montos; los totales, en Actividad y en el mail", async () => {
  const sb = cordones()
  const z = zomatik()
  const rutas = z.rutas.map((r) => (r[1].source.includes("enviado") ? [r[0], r[1], ({ suc }) => conSuc(suc, `<table>${fila(z.estado.grabados.length ? "$ 1.500.000" : pesos(8 * PRECIO), "PEN", false)}</table>`)] : r))
  const f = robot({ ...z, rutas })
  await cambiar(sb)
  await procesar(sb, f)
  const [e] = edicionesDe(sb)
  assert.equal(e.estado, "revisar")
  assert.equal(e.mensaje, "Zomatik grabó la NP en 9 m³ pero el total no cerró: revisala.")
  assert.doesNotMatch(e.mensaje, /\$/)
  const act = sb.db.activity_log.find((x) => x.details?.["Qué pasó"] === "El cambio de la NP no salió")
  assert.deepEqual([act.details["Total antes"], act.details["Total después"]], ["$ 1.412.000", "$ 1.500.000"])
  assert.ok(f.h.errores[0][1].includes("Total después: $ 1.500.000"))
})

test("esperas (NP generando u otro cambio): no suman intentos y, pasada 1 hora, un aviso a Bautista (uno solo)", async () => {
  const sb = cordones({ np: { estado: "generando", zomatik_codigo: null, numero: null } })
  await cambiar(sb)
  const f = robot(zomatik())
  for (let i = 0; i < 3; i++) {
    vencer(sb)
    await procesar(sb, f)
  }
  assert.deepEqual([edicionesDe(sb)[0].estado, edicionesDe(sb)[0].intentos], ["pendiente", 0])
  assert.equal(f.h.errores.length, 0)
  edicionesDe(sb)[0].created_at = new Date(Date.now() - 2 * 3600_000).toISOString()
  for (let i = 0; i < 2; i++) {
    vencer(sb)
    await procesar(sb, f)
  }
  assert.equal(f.h.errores.length, 1)
  assert.match(f.h.errores[0][0], /Cambio de la NP pendiente hace más de 1 hora/)
})

test("I1: con la llave de la edición apagada, 'Reintentar cambio de NP' no se acepta (queda 'Dejar la NP como está')", async () => {
  const sb = cordones({ config: { editar_activo: false } })
  sb.db.zomatik_np_ajustes.push(filaEd({ estado: "revisar", paso: "verificar_np", proximo_intento: null }))
  const r = await E.resolverEdicion({ pedidoId: PED, edicionId: "ed-x", decision: "reintentar", usuario: "Juan Oreguy" }, sb)
  assert.match(r.error, /apagada/)
  assert.deepEqual(await E.resolverEdicion({ pedidoId: PED, edicionId: "ed-x", decision: "dejar", usuario: "Juan Oreguy", motivo: "La revisé en Zomatik" }, sb), { ok: true })
  assert.equal(edicionesDe(sb)[0].estado, "a_mano")
})

test("zomatik_np_edicion_aplicar (como la función SQL): la NP y la reserva juntas, sin pisar saldo_desde", async () => {
  const sb = cordones({ np: { saldo_desde: "2026-11-17T10:00:00.000Z" } })
  sb.db.zomatik_np_ajustes.push(filaEd({ estado: "generando", paso: "aplicar" }))
  assert.deepEqual((await sb.rpc("zomatik_np_edicion_aplicar", { p_id: "ed-x", p_m3_objetivo: 9, p_m3_uso: 9 })).data, { ok: true })
  assert.deepEqual([sb.db.zomatik_np[0].m3, sb.db.zomatik_np[0].m3_original, sb.db.zomatik_np_uso[0].m3, sb.db.zomatik_np[0].saldo_desde], [9, 8, 9, "2026-11-17T10:00:00.000Z"])
})

// ── Segunda revisión ──

test("M-2: con la llave apagada, una edición pendiente o en curso se puede 'Dejar como está' (no reintentar); con la llave, no", async () => {
  for (const estado of ["pendiente", "generando"]) {
    const sb = cordones({ config: { editar_activo: false } })
    sb.db.zomatik_np_ajustes.push(filaEd({ estado, paso: "grabar_np" }))
    assert.match((await E.resolverEdicion({ pedidoId: PED, edicionId: "ed-x", decision: "reintentar", usuario: "Juan Oreguy" }, sb)).error, /apagada/)
    assert.deepEqual(await E.resolverEdicion({ pedidoId: PED, edicionId: "ed-x", decision: "dejar", usuario: "Juan Oreguy", motivo: "La revisé en Zomatik" }, sb), { ok: true })
    assert.equal(edicionesDe(sb)[0].estado, "a_mano")
  }
  const con = cordones()
  con.db.zomatik_np_ajustes.push(filaEd({ estado: "pendiente", paso: "grabar_np" }))
  assert.match((await E.resolverEdicion({ pedidoId: PED, edicionId: "ed-x", decision: "dejar", usuario: "Juan Oreguy", motivo: "La revisé en Zomatik" }, con)).error, /ya no está trabado/)
})

test("M-3: estadoPedidos muestra la edición aunque la llave esté apagada (una sola consulta de ediciones) y, si falla, sigue sin ella", async () => {
  const sb = cordones({ config: { editar_activo: false } })
  sb.db.zomatik_np_ajustes.push(filaEd({ estado: "revisar", paso: "verificar_np", mensaje: "La NP cambió en Zomatik" }))
  const consultas = []
  const from = sb.from
  sb.from = (t) => (consultas.push(t), from(t))
  const r = await S.estadoPedidos([PED], sb)
  const e = r.porPedido[PED]
  assert.deepEqual([e.editar, r.plantas[CAN].editar, e.nps[0].editable, e.nps[0].edicion.estado], [false, false, false, "revisar"])
  assert.equal(consultas.filter((t) => t === "zomatik_np_ajustes").length, 1)
  // con la llave prendida: editable y la edición
  const on = await S.estadoPedidos([PED], cordones())
  assert.deepEqual([on.porPedido[PED].editar, on.porPedido[PED].nps[0].editable, on.porPedido[PED].nps[0].edicion], [true, true, null])
  // una falla leyendo las ediciones (que no es de migración) no rompe el GET: sigue sin esos datos
  const mal = cordones()
  const f2 = mal.from
  mal.from = (t) => (t === "zomatik_np_ajustes" ? { select: () => ({ in: () => ({ eq: () => Promise.resolve({ data: null, error: { code: "08006", message: "connection failure" } }), then: (ok) => Promise.resolve({ data: null, error: { code: "08006", message: "connection failure" } }).then(ok) }) }) } : f2(t))
  const errores = []
  const ce = console.error
  console.error = (...x) => errores.push(x.join(" "))
  try {
    const r2 = await S.estadoPedidos([PED], mal)
    assert.equal(r2.porPedido[PED].nps[0].edicion, undefined)
    assert.equal(r2.porPedido[PED].nps.length, 1)
  } finally {
    console.error = ce
  }
  assert.ok(errores.some((x) => /estado de la edición/.test(x)))
})

test("M-3: un error al anular ediciones no rompe el guardado del pedido", async () => {
  const sb = cordones({ config: { editar_activo: false } })
  const from = sb.from
  sb.from = (t) => (t === "zomatik_np_ajustes" ? { select: () => ({ eq: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: null, error: { code: "08006", message: "connection failure" } }) }) }) }) } : from(t))
  const ce = console.error
  console.error = () => {}
  try {
    const r = await S.sincronizarPedido(PED, "Titan", null, sb)
    assert.deepEqual([r.activo, r.creadas], [true, 1]) // la NP adicional sale igual
  } finally {
    console.error = ce
  }
})

test("M-4: faltaMigracionEdicion solo con los errores de falta de migración", () => {
  assert.equal(S.faltaMigracionEdicion({ code: "42703", message: "column zomatik_np_ajustes.origen does not exist" }), true)
  assert.equal(S.faltaMigracionEdicion({ code: "42P01", message: 'relation "public.zomatik_np_ajustes" does not exist' }), true)
  assert.equal(S.faltaMigracionEdicion({ code: "PGRST204", message: "Could not find the 'origen' column" }), true)
  assert.equal(S.faltaMigracionEdicion({ code: "PGRST202", message: "Could not find the function public.zomatik_np_edicion_aplicar(p_id)" }), true)
  assert.equal(S.faltaMigracionEdicion({ code: "42883", message: "function zomatik_np_saldo(uuid) does not exist" }), false)
  assert.equal(S.faltaMigracionEdicion({ code: "08006", message: "connection failure" }), false)
  assert.equal(S.faltaMigracionEdicion({ message: "el origen no coincide" }), false)
})

test("chip y menú (M-2, M-6): con la llave apagada un cambio pendiente es 'revisar cambio' y no tapa 'NP sin autorizar'; Reintentar solo con la llave", async () => {
  const C = await import("../zomatik/np-cliente.ts")
  const np = (extra = {}, ed = {}) => ({ id: "np1", n: 1, estado: "ok", tipo: "nueva", m3: 8, numero: "NP 0001-00001194", zomatik_codigo: COD, mensaje: null, paso: "autorizada", proyecto_codigo: null, es_adicional: false, disponible_m3: null, updated_at: "", m3_uso: 8, libre: 0, fecha: "2026-11-18", fecha_zomatik: null, saldo_mensaje: null, edicion: { id: "e1", estado: "pendiente", tipo: "editar", paso: null, mensaje: null, con_factura: null, m3_np: 8, m3_objetivo: 9, m3_uso_objetivo: 9, ...ed }, ...extra })
  const est = (editar, n = np()) => ({ activo: true, modo: "aviso", entra: true, nps: [n], cerrado: false, excepcion: null, control: { bloquea: false, aviso: null }, eleccion: null, editar })
  assert.equal(C.chipNp(est(true)).texto, "NP: actualizando a 9 m³")
  assert.equal(C.chipNp(est(false)).texto, "NP: revisar cambio")
  assert.equal(C.chipNp(est(false, np({ paso: "sin_autorizar", mensaje: "sin autorizar" }))).texto, "NP sin autorizar en Zomatik")
  assert.deepEqual(C.edicionesTrabadas(est(true)).length, 0)
  assert.deepEqual(C.edicionesTrabadas(est(false)).map((x) => x.edicion.id), ["e1"])
  assert.equal(C.tieneEdicionPorHacer(est(false)), false)
  assert.equal(C.tieneEdicionPorHacer(est(true)), true)
})

// ===========================================================================
// Bombeo (docs/specs/2026-12-02-bombeo-en-np.md, 6.5): cambia solo el bombeo del pedido → se edita la NP
// ===========================================================================

/** Copia el primer renglón del detalle como renglón de otro artículo (otro id, código, nombre, costo y cantidad). */
function renglonDe(html, { de, id, codigo, nombre, cant, costo }) {
  const tr = html.match(/<tr>\s*<td class="itemformulario" >[\s\S]*?<\/tr>/)[0]
  return tr
    .replaceAll(de, id)
    .replace(/\d{8}(\s*<\/td>)/, `${codigo}$1`)
    .replace(/(<td class="itemformulario">\s*)[^&<]+(&nbsp;)/, `$1${nombre}$2`)
    .replace(/(name="hcosto\d+"[^>]*value=")[^"]*"/, `$1${costo}"`)
    .replace(/(name="costo\d+"[^>]*value=")[^"]*"/, `$1${costo}"`)
    .replace(/(name="cantidad\d+"[^>]*value=")[^"]*"/, `$1${cant}"`)
}
const cantTexto = (n) => N.cantidadTexto(n) + (String(n).includes(".") ? "" : ".000")

/** La NP 157704 con hormigón (5349424), m3 BOMBEADOS (5349426) y BOMBA DE ARRASTRE (5349427). */
function zomatikBombeo({ cant = 8, m3b = 8, bomba = 1, grabaBomba = true } = {}) {
  const estado = { cant, m3b, bomba, grabados: [] }
  const detalle = () => {
    const h = fxA("detalle-np.html").replace("{{CANT}}", cantTexto(estado.cant)).replace("{{TOTAL}}", "x")
    const extra = [
      renglonDe(h, { de: "5349424", id: "5349426", codigo: 10099003, nombre: "m3 BOMBEADOS", cant: cantTexto(estado.m3b), costo: "9000.000" }),
      renglonDe(h, { de: "5349424", id: "5349427", codigo: 10099004, nombre: "BOMBA DE ARRASTRE", cant: cantTexto(estado.bomba), costo: "450000.000" }),
    ].join("")
    return h.replace(/(<tr>\s*<td class="itemformulario" >[\s\S]*?<\/tr>)/, (x) => x + extra)
  }
  const c = (cuerpo, n) => cuerpo.match(new RegExp(`name="${n}"\\r\\n\\r\\n([^\\r]*)\\r\\n`))?.[1]
  return {
    estado,
    rutas: [
      ["GET", /^modificar_pedidos\.php\?codigo=157704$/, () => resp(fxN("np-abierta.html").replaceAll("{{CODIGO}}", String(COD)).replace("{{OBS}}", MARCA_NP).replace("{{NUMERO}}", "0001-00001176").replace("{{RENGLONES}}", ""))],
      ["GET", /^manage_pedidos\.php\?/, () => resp(detalle())],
      ["POST", /^grabar_pedidos\.php\?codigo=157704$/, ({ cuerpo }) => {
        estado.grabados.push(cuerpo)
        estado.cant = Number(c(cuerpo, "cantidad5349424"))
        estado.m3b = Number(c(cuerpo, "cantidad5349426"))
        if (grabaBomba) estado.bomba = Number(c(cuerpo, "cantidad5349427"))
        return resp("", 302, "listado_pedidos.php")
      }],
      ["GET", /^listado_pedidos\.php$/, () => resp(fxN("listado-buscador.html"))],
      ["POST", /^listado_pedidos\.php\?enviado=1$/, ({ suc }) => conSuc(suc, `<table>${fila(pesos(estado.cant * PRECIO + estado.m3b * 9000 + estado.bomba * 450000), "PEN", false)}</table>`)],
      ["GET", /^_comprobantes\.php\?ftarget=pedidos&ftargetid=157704(&rnd=\d+)?$/, () => resp(fxA("comprobantes-sin-nada.html"))],
    ],
  }
}
/** Cordones con la llave del bombeo, la NP con 8 m³ bombeados y 1 bomba, y el pedido con `bombas` a cobrar. */
const cordonesBombeo = (bombas) => cordones({
  m3: 8,
  config: { bombeo_activo: true, bombeo_m3_articulo: 10099003, bomba_arrastre_articulo: 10099004 },
  np: { bombeo_m3: 8, bomba_unidades: 1 },
  pedido: { metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_tipo: "arrastre", bomba_unidades: bombas, bomba_m3: 8 },
  extra: { zomatik_articulos: [{ codigo: 10090020, nombre: "H21-620-10 C (CAN)", codigo_sistema: 1000015959 }, { codigo: 10099003, nombre: "m3 BOMBEADOS", codigo_sistema: 1000099003 }, { codigo: 10099004, nombre: "BOMBA DE ARRASTRE", codigo_sistema: 1000099004 }] },
})

test("bombeo: cambian solo las bombas del pedido (1 → 1,5) sin cambiar los m³ → se arma la edición y la NP queda en 1,5", async () => {
  const sb = cordonesBombeo(1.5)
  const z = zomatikBombeo()
  const f = robot(z)
  await cambiar(sb)
  assert.equal(edicionesDe(sb).length, 1) // la edición por el bombeo
  const r = await procesar(sb, f)
  assert.deepEqual(r.hechas.map((x) => x.estado), ["ok"], JSON.stringify(r))
  assert.equal(z.estado.grabados.length, 1)
  assert.match(z.estado.grabados[0], /name="cantidad5349427"\r\n\r\n1\.5\r\n/)
  assert.match(z.estado.grabados[0], /name="cantidad5349424"\r\n\r\n8\r\n/)
  const np = sb.db.zomatik_np.find((x) => x.id === "np1")
  assert.deepEqual([np.m3, np.bombeo_m3, np.bomba_unidades], [8, 8, 1.5])
  assert.equal(f.h.errores.length, 0)
  // Sin cambios: no se arma otra
  await cambiar(sb)
  assert.equal(edicionesDe(sb).filter((x) => x.estado === "pendiente").length, 0)
})

test("bombeo: el pedido no cambia el bombeo → no se arma ninguna edición", async () => {
  const sb = cordonesBombeo(1)
  await cambiar(sb)
  assert.equal(edicionesDe(sb).length, 0)
})

test("bombeo: Zomatik no toma la bomba → el hormigón queda, la NP pasa a lo que dice Zomatik y el aviso sale una sola vez por NP", async () => {
  const sb = cordonesBombeo(1.5)
  const z = zomatikBombeo({ grabaBomba: false })
  const f = robot(z)
  await cambiar(sb)
  const r = await procesar(sb, f)
  assert.deepEqual(r.hechas.map((x) => x.estado), ["ok"], JSON.stringify(r))
  const np = sb.db.zomatik_np.find((x) => x.id === "np1")
  assert.equal(np.bomba_unidades, 1) // lo que dice Zomatik
  assert.ok(np.bombeo_aviso_at)
  assert.equal(f.h.errores.length, 1)
  assert.match(f.h.errores[0][0], /^El bombeo de la NP no se pudo cambiar · NP 0001-00001176/)
  assert.equal(await S.avisarBombeoNp(sb, f.dep.avisarError, { npId: "np1", numero: np.numero, marca: MARCA_NP, usuario: "x", pedidoId: PED, plantId: CAN, titulo: "otra vez", mensaje: "otra vez" }), false)
  assert.equal(f.h.errores.length, 1)
})

test("bombeo (2026-12-09): el pedido pasa de arrastre a pluma y la NP no tiene la pluma → una sola edición (arrastre a 0 y el aviso); volver a guardar no arma otra", async () => {
  for (const conArticulo of [true, false]) {
    const sb = cordonesBombeo(1)
    if (conArticulo) {
      sb.db.zomatik_np_config[0].bomba_pluma_articulo = 10099001
      sb.db.zomatik_articulos.push({ codigo: 10099001, nombre: "BOMBA PLUMA", codigo_sistema: 1000099001 })
    }
    sb.db.scheduled_dispatches[0].bomba_tipo = "pluma"
    const z = zomatikBombeo()
    const f = robot(z)
    await cambiar(sb)
    assert.equal(edicionesDe(sb).length, 1, `una edición (con artículo: ${conArticulo})`)
    const r = await procesar(sb, f)
    assert.deepEqual(r.hechas.map((x) => x.estado), ["ok"], JSON.stringify(r))
    assert.match(z.estado.grabados[0], /name="cantidad5349427"\r\n\r\n0\r\n/) // la arrastre a 0
    assert.equal(f.h.errores.length, 1)
    assert.match(f.h.errores[0][1].join(" "), /no tiene el renglón de BOMBA PLUMA/)
    const np = sb.db.zomatik_np.find((x) => x.id === "np1")
    assert.deepEqual([np.bombeo_m3, np.bomba_unidades], [8, null])
    // Guardar el pedido dos veces más: no se arma otra edición ni se vuelve a abrir Zomatik
    await cambiar(sb)
    await cambiar(sb)
    assert.equal(edicionesDe(sb).length, 1, `sin otra edición (con artículo: ${conArticulo})`)
    const r2 = await procesar(sb, f)
    assert.equal(r2.hechas.length, 0)
    assert.equal(z.estado.grabados.length, 1)
  }
})

// ===========================================================================
// Agregar el bombeo a una NP que salió sin él (docs/specs/2026-12-15-np-agregar-bombeo.md, sección 10, pruebas 4 a 12).
// El agregado viaja como en la captura C1: manage_pedidos.php de ESTA NP con fparam (los renglones que ya están) y
// farticulo (el código de sistema). Precios y datos inventados.
// ===========================================================================

/** Los artículos del bombeo por código de sistema (copia de artículos inventada). */
const ART_AG = {
  1000099003: { codigo: 10099003, nombre: "m3 BOMBEADOS" },
  1000099004: { codigo: 10099004, nombre: "BOMBA DE ARRASTRE" },
  1000099001: { codigo: 10099001, nombre: "BOMBA PLUMA" },
}
const ARTICULOS_AG = [
  { codigo: 10090020, nombre: "H21-620-10 C (CAN)", codigo_sistema: 1000015959 },
  ...Object.entries(ART_AG).map(([cs, a]) => ({ codigo: a.codigo, nombre: a.nombre, codigo_sistema: Number(cs) })),
]
const PRECIO_M3B = 9500
const PRECIO_BOMBA = 480000
/** El renglón real del detalle (forma de detalle-np.html) como plantilla, para los renglones agregados. */
const RENGLON_AG = fxA("detalle-np-agregar-renglon.html").replace(/<!--[\s\S]*?-->\s*/, "")
const HORMIGON_AG = { id: "5349424", codigo: 10090020, nombre: "H21-620-10 C (CAN)", costo: "176500.000" }
const renglonAg = (id, cs, cant, costo) => ({ id: String(id), ...ART_AG[cs], cant: String(cant), costo: String(costo) })
const filaPrecioAg = (extra = {}) => ({
  scheduled_dispatch_id: PED, precio_m3: null, origen: null, formula_id: null, lista_codigo: null, precio_lista_m3: null, proyecto_precio_m3: null,
  precio_bombeo_m3: PRECIO_M3B, precio_bomba: PRECIO_BOMBA, precio_bomba_tipo: "arrastre", precio_fibra_kg: null, ...extra,
})

/** Pedido de 15 m³ (la NP del sistema en 15, sin bombeo) que ahora lleva 1 bomba de arrastre de Rebucret, con los precios puestos. */
function cordonesAg({ m3 = 15, np = {}, pedido = {}, precio = filaPrecioAg(), config = {}, extra = {} } = {}) {
  return cordones({
    m3, np: { m3: 15, ...np }, uso: 15,
    config: { bombeo_activo: true, bombeo_m3_articulo: 10099003, bomba_arrastre_articulo: 10099004, ...config },
    pedido: { metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_tipo: "arrastre", bomba_unidades: 1, bomba_m3: null, ...pedido },
    extra: { zomatik_articulos: ARTICULOS_AG, zomatik_np_precio: precio ? [precio] : [], ...extra },
  })
}

/**
 * Zomatik con la NP 157704: `rs` los renglones grabados (el hormigón primero). `manage_pedidos` con `farticulo` arma el
 * borrador con los renglones de fparam y uno nuevo del artículo (costo 0, cantidad 1, como sin lista); el Grabar guarda lo
 * de fparam. `agregar`: otra respuesta para el agregar; `graba`: otra respuesta para el Grabar.
 */
function zomatikAg({ cant = 15, extras = [], detalleFx = "detalle-np.html", graba, agregar, porAutorizarDespues = true, totalDeMas = 0 } = {}) {
  const estado = { rs: [{ ...HORMIGON_AG, cant: cantTexto(cant) }, ...extras], borrador: null, grabados: [], farticulos: [], sigId: 5349500 }
  const detalle = (rs) => {
    const h = fxA(detalleFx).replace("{{CANT}}", rs[0].cant).replace("{{TOTAL}}", "x")
    const extra = rs.slice(1).map((r) => RENGLON_AG.replaceAll("{{ID}}", r.id).replaceAll("{{CODIGO}}", String(r.codigo)).replaceAll("{{NOMBRE}}", r.nombre).replaceAll("{{COSTO}}", r.costo).replaceAll("{{CANT}}", r.cant)).join("")
    return h.replace(/(<tr>\s*<td class="itemformulario" >[\s\S]*?<\/tr>)/, (x) => x + extra)
  }
  const deFparam = (fp) => String(fp || "").split("|||").filter(Boolean).map((x) => { const [id, costo, c] = x.split(","); return { id, costo, cant: c } })
  const conNombre = (xs) => xs.map((x) => ({ ...[...estado.rs, ...(estado.borrador || [])].find((r) => r.id === x.id), ...x }))
  const total = () => Math.round(estado.rs.reduce((t, r) => t + Number(r.cant) * Number(r.costo), 0) * 1.21 * 100) / 100 + (estado.grabados.length ? totalDeMas : 0)
  return {
    estado,
    detalle,
    rutas: [
      ["GET", /^modificar_pedidos\.php\?codigo=157704$/, () => resp(fxN("np-abierta.html").replaceAll("{{CODIGO}}", String(COD)).replace("{{OBS}}", MARCA_NP).replace("{{NUMERO}}", "0001-00001176").replace("{{RENGLONES}}", ""))],
      ["GET", /^manage_pedidos\.php\?/, ({ ruta }) => {
        const q = new URLSearchParams(ruta.slice(ruta.indexOf("?") + 1))
        const fa = q.get("farticulo")
        if (!fa) {
          estado.borrador = null
          return resp(detalle(estado.rs))
        }
        estado.farticulos.push(Number(fa))
        const previos = conNombre(deFparam(q.get("fparam")))
        const nuevo = { id: String(estado.sigId++), ...ART_AG[fa], costo: "0.000", cant: "1.000" }
        if (agregar) return agregar({ previos, nuevo, estado, detalle })
        estado.borrador = [...previos, nuevo]
        return resp(detalle(estado.borrador))
      }],
      ["POST", /^grabar_pedidos\.php\?codigo=157704$/, ({ cuerpo }) => {
        estado.grabados.push(cuerpo)
        const fp = cuerpo.match(/name="fparam"\r\n\r\n([^\r]*)\r\n/)?.[1]
        const nuevos = conNombre(deFparam(fp))
        const r = graba?.(nuevos, estado)
        if (r) return r
        estado.rs = nuevos
        return resp("", 302, "listado_pedidos.php")
      }],
      ["GET", /^listado_pedidos\.php$/, () => resp(fxN("listado-buscador.html"))],
      ["POST", /^listado_pedidos\.php\?enviado=1$/, ({ suc }) => conSuc(suc, `<table>${fila(`$ ${total().toLocaleString("de-DE", { minimumFractionDigits: 2 })}`, "PEN", porAutorizarDespues && estado.grabados.length > 0)}</table>`)],
      ["GET", /^_comprobantes\.php\?ftarget=pedidos&ftargetid=157704(&rnd=\d+)?$/, () => resp(fxA("comprobantes-sin-nada.html"))],
    ],
  }
}
/** El robot de siempre con la autorización en el turno anotada (C3). */
function robotAg(z) {
  const f = robot(z)
  f.h.autorizar = []
  f.dep.autorizar = async (llave, d) => (f.h.autorizar.push([llave, d.codigo]), { estado: "autorizada", mensaje: null })
  return f
}
const campoDe = (cuerpo, n) => cuerpo.match(new RegExp(`name="${n}"\\r\\n\\r\\n([^\\r]*)\\r\\n`))?.[1]
const fparamDe = (cuerpo) => campoDe(cuerpo, "fparam")
const avisosBombeo = (f) => f.h.errores.filter(([t]) => /bombeo/i.test(t))

test("agregar 4. NP de 15 sin bombeo, pedido con arrastre 1 y precios: un Grabar con 3 renglones y sus costos; bombeo_m3 15, bomba 1; autorizada en el turno; Actividad", async () => {
  const sb = cordonesAg()
  const z = zomatikAg()
  const f = robotAg(z)
  await cambiar(sb)
  assert.equal(edicionesDe(sb).length, 1, "la edición de siempre, por el bombeo para agregar")
  // mientras espera: Programación ve «agregando bombeo» (sin montos)
  const est = await S.estadoPedidos([PED], sb)
  assert.equal(est.porPedido[PED].nps[0].bombeo_agregar, "en_curso")
  const C = await import("../zomatik/np-cliente.ts")
  assert.equal(C.chipNp(est.porPedido[PED]).texto, "NP: agregando bombeo")
  assert.doesNotMatch(JSON.stringify(est), /9500|480000/)
  const r = await procesar(sb, f)
  assert.deepEqual(r.hechas.map((x) => x.estado), ["ok"], JSON.stringify(r))
  // el navegador lleva la lista de lo que se puede agregar (los artículos del bombeo de la planta)
  assert.deepEqual(f.h.agregar, [[1000099003, 1000099004]])
  assert.deepEqual(z.estado.farticulos, [1000099003, 1000099004])
  // nunca borrar ni links de acción
  assert.ok(f.nav.llamadas.every((l) => !/fborrar|faccion|fitems|fautorizar/.test(l.ruta)))
  const g = grabar(f.nav)
  assert.equal(g.length, 1)
  assert.equal(fparamDe(g[0].cuerpo), `5349424,176500.000,15,|||5349500,${PRECIO_M3B},15,|||5349501,${PRECIO_BOMBA},1,|||`)
  assert.equal(campoDe(g[0].cuerpo, "costo5349501"), String(PRECIO_BOMBA))
  const np = sb.db.zomatik_np.find((x) => x.id === "np1")
  assert.deepEqual([np.m3, np.bombeo_m3, np.bomba_unidades, np.bombeo_aviso_at ?? null], [15, 15, 1, null])
  // C3: la NP volvió a «por autorizar» y se autorizó en el mismo turno
  assert.deepEqual(f.h.autorizar, [[{ activo: true, plantId: CAN }, COD]])
  assert.equal(np.paso, "autorizada")
  assert.ok(que(sb).includes("Bombeo agregado a la NP 0001-00001176: 15 m³ bombeados ($ 9.500/m³) + 1 bomba de arrastre ($ 480.000), puesto a mano"), JSON.stringify(que(sb)))
  assert.ok(que(sb).includes("NP autorizada en Zomatik"))
  assert.equal(sb.db.zomatik_np.length, 1, "sin NP adicional")
  assert.equal(f.h.errores.length, 0)
  // ya tiene el bombeo: otra sincronización no arma otra edición ni hay nada para agregar
  await cambiar(sb)
  assert.equal(edicionesDe(sb).filter((x) => x.estado === "pendiente").length, 0)
  assert.equal((await S.estadoPedidos([PED], sb)).porPedido[PED].nps[0].bombeo_agregar ?? null, null)
})

test("agregar 5. cambia también 15 → 16 m³: un solo Grabar (hormigón 16, bombeados 16, arrastre 1)", async () => {
  const sb = cordonesAg({ m3: 16 })
  const z = zomatikAg()
  const f = robotAg(z)
  await cambiar(sb)
  assert.equal(edicionesDe(sb).length, 1)
  await procesar(sb, f)
  const g = grabar(f.nav)
  assert.equal(g.length, 1)
  assert.equal(fparamDe(g[0].cuerpo), `5349424,176500.000,16,|||5349500,${PRECIO_M3B},16,|||5349501,${PRECIO_BOMBA},1,|||`)
  const np = sb.db.zomatik_np.find((x) => x.id === "np1")
  assert.deepEqual([np.m3, np.bombeo_m3, np.bomba_unidades, sb.db.zomatik_np_uso[0].m3], [16, 16, 1, 16])
})

test("agregar 6. pluma: a la NP sin bombeo se le agregan m³ bombeados + pluma; con la arrastre del sistema, la arrastre pasa a 0 y se agrega la pluma", async () => {
  const pluma = { pedido: { bomba_tipo: "pluma" }, precio: filaPrecioAg({ precio_bomba_tipo: "pluma" }), config: { bomba_pluma_articulo: 10099001 } }
  // sin bombeo
  let sb = cordonesAg(pluma)
  let z = zomatikAg()
  let f = robotAg(z)
  await cambiar(sb)
  await procesar(sb, f)
  assert.deepEqual(f.h.agregar, [[1000099003, 1000099004, 1000099001]])
  assert.deepEqual(z.estado.farticulos, [1000099003, 1000099001])
  assert.equal(fparamDe(grabar(f.nav)[0].cuerpo), `5349424,176500.000,15,|||5349500,${PRECIO_M3B},15,|||5349501,${PRECIO_BOMBA},1,|||`)
  let np = sb.db.zomatik_np.find((x) => x.id === "np1")
  assert.deepEqual([np.bombeo_m3, np.bomba_unidades ?? null, np.bomba_pluma_unidades], [15, null, 1])
  // con el bombeo del sistema de arrastre (15 m³ y 1 arrastre): pasa a pluma
  sb = cordonesAg({ ...pluma, np: { bombeo_m3: 15, bomba_unidades: 1 } })
  z = zomatikAg({ extras: [renglonAg(5349426, 1000099003, "15.000", "9000.000"), renglonAg(5349427, 1000099004, "1.000", "450000.000")] })
  f = robotAg(z)
  await cambiar(sb)
  assert.equal(edicionesDe(sb).length, 1)
  await procesar(sb, f)
  assert.deepEqual(z.estado.farticulos, [1000099001])
  assert.equal(fparamDe(grabar(f.nav)[0].cuerpo), `5349424,176500.000,15,|||5349426,9000.000,15,|||5349427,450000.000,0,|||5349500,${PRECIO_BOMBA},1,|||`)
  np = sb.db.zomatik_np.find((x) => x.id === "np1")
  assert.deepEqual([np.bombeo_m3, np.bomba_unidades, np.bomba_pluma_unidades], [15, null, 1])
  assert.equal(f.h.errores.length, 0)
})

test("agregar 7. la NP tiene la arrastre cargada a mano (sin corte): no se toca, se agregan solo los m³, aviso una vez; la próxima sincronización no arma edición", async () => {
  const sb = cordonesAg()
  const z = zomatikAg({ extras: [renglonAg(5349427, 1000099004, "1.000", "470000.000")] })
  const f = robotAg(z)
  await cambiar(sb)
  await procesar(sb, f)
  assert.deepEqual(z.estado.farticulos, [1000099003])
  assert.equal(fparamDe(grabar(f.nav)[0].cuerpo), `5349424,176500.000,15,|||5349427,470000.000,1.000,|||5349500,${PRECIO_M3B},15,|||`)
  const np = sb.db.zomatik_np.find((x) => x.id === "np1")
  // la del vendedor no pasa a «nuestra»
  assert.deepEqual([np.bombeo_m3, np.bomba_unidades ?? null], [15, null])
  assert.ok(np.bombeo_aviso_at)
  assert.equal(avisosBombeo(f).length, 1)
  assert.match(avisosBombeo(f)[0][1].join(" "), /La NP 0001-00001176 ya tiene BOMBA DE ARRASTRE cargado a mano: el sistema no lo agregó ni lo tocó\./)
  await cambiar(sb)
  await cambiar(sb)
  assert.equal(edicionesDe(sb).length, 1)
  assert.equal((await procesar(sb, f)).hechas.length, 0)
  assert.equal(avisosBombeo(f).length, 1)
})

test("agregar 8. el agregar trae otra cosa: relectura limpia → Grabar solo del hormigón + aviso; relectura con renglones de más → revisar sin grabar", async () => {
  // a) Zomatik no suma el renglón (devuelve el detalle de antes): se sigue con el hormigón (15 → 16)
  let sb = cordonesAg({ m3: 16 })
  let z = zomatikAg({ agregar: ({ previos, detalle }) => resp(detalle(previos)) })
  let f = robotAg(z)
  await cambiar(sb)
  const r = await procesar(sb, f)
  assert.deepEqual(r.hechas.map((x) => x.estado), ["ok"], JSON.stringify(r))
  assert.deepEqual(z.estado.farticulos, [1000099003], "no se insiste con el segundo")
  assert.equal(fparamDe(grabar(f.nav)[0].cuerpo), "5349424,176500.000,16,|||")
  let np = sb.db.zomatik_np.find((x) => x.id === "np1")
  assert.deepEqual([np.m3, np.bombeo_m3 ?? null, np.bomba_unidades ?? null], [16, null, null])
  assert.ok(np.bombeo_aviso_at)
  assert.match(avisosBombeo(f)[0][1].join(" "), /No se pudo agregar m3 BOMBEADOS a la NP 0001-00001176: cargalo a mano en Zomatik\./)
  assert.equal(f.h.autorizar.length, 0, "no se agregó nada: la autoriza la pasada de siempre")
  // b) el agregar escribió directo en la NP (C2) y devolvió algo raro: la relectura trae un renglón de más → revisar
  sb = cordonesAg({ m3: 16 })
  z = zomatikAg({ agregar: ({ previos, nuevo, estado, detalle }) => { estado.rs = [...estado.rs, nuevo]; return resp(detalle([...previos, nuevo, { ...nuevo, id: "5349999" }])) } })
  f = robotAg(z)
  await cambiar(sb)
  await procesar(sb, f)
  assert.equal(grabar(f.nav).length, 0)
  const [e] = edicionesDe(sb)
  assert.equal(e.estado, "revisar")
  assert.match(e.mensaje, /renglones de más sin grabar/)
  assert.doesNotMatch(e.mensaje, /\$|9500|480000/)
  np = sb.db.zomatik_np.find((x) => x.id === "np1")
  assert.deepEqual([np.m3, np.bombeo_m3 ?? null], [15, null])
})

test("agregar 9. corte en el Grabar: con los renglones ya agregados → yaEstaba sin grabar; sin ellos → se agregan una sola vez", async () => {
  const corte = (sb) => sb.db.zomatik_np_ajustes.push(filaEd({ m3_np: 15, m3_objetivo: 15, m3_uso_objetivo: 15, estado: "generando", paso: "grabar_np", en_curso_desde: colgada(), intentos: 1 }))
  let sb = cordonesAg()
  corte(sb)
  let z = zomatikAg({ extras: [renglonAg(5349500, 1000099003, "15.000", "9500.000"), renglonAg(5349501, 1000099004, "1.000", "480000.000")] })
  let f = robotAg(z)
  await procesar(sb, f)
  assert.equal(grabar(f.nav).length, 0)
  assert.deepEqual(z.estado.farticulos, [])
  let np = sb.db.zomatik_np.find((x) => x.id === "np1")
  assert.deepEqual([edicionesDe(sb)[0].estado, np.bombeo_m3, np.bomba_unidades], ["ok", 15, 1])
  assert.equal(avisosBombeo(f).length, 0, "el que está es el nuestro que llegó (no es «a mano»)")
  // sin los renglones (el Grabar no llegó): se vuelven a agregar, una vez
  sb = cordonesAg()
  corte(sb)
  z = zomatikAg()
  f = robotAg(z)
  await procesar(sb, f)
  assert.deepEqual(z.estado.farticulos, [1000099003, 1000099004])
  assert.equal(grabar(f.nav).length, 1)
  np = sb.db.zomatik_np.find((x) => x.id === "np1")
  assert.deepEqual([edicionesDe(sb)[0].estado, np.bombeo_m3, np.bomba_unidades], ["ok", 15, 1])
})

test("agregar 10. factura → nada, sin NP adicional, aviso del bombeo; rechazo del Grabar → igual con el texto de Zomatik", async () => {
  let sb = cordonesAg()
  let f = robotAg(zomatikAg({ detalleFx: "detalle-np-facturada.html" }))
  await cambiar(sb)
  await procesar(sb, f)
  assert.equal(grabar(f.nav).length, 0)
  let [e] = edicionesDe(sb)
  assert.deepEqual([e.estado, e.con_factura, e.mensaje], ["nada", true, "La NP tiene factura: el bombeo no se pudo agregar. Cargalo a mano en Zomatik."])
  assert.equal(sb.db.zomatik_np.length, 1)
  assert.ok(sb.db.zomatik_np[0].bombeo_aviso_at)
  assert.equal(avisosBombeo(f).length, 1)
  // no se reintenta solo
  await cambiar(sb)
  assert.equal(edicionesDe(sb).length, 1)
  // el Grabar rechazado
  sb = cordonesAg()
  f = robotAg(zomatikAg({ graba: () => resp(fxA("grabar-rechazo-remitido.html")) }))
  await cambiar(sb)
  await procesar(sb, f)
  ;[e] = edicionesDe(sb)
  assert.equal(e.estado, "nada")
  assert.match(e.mensaje, /^Zomatik no dejó agregar el bombeo: .*menor a la cantidad remitida/)
  assert.doesNotMatch(e.mensaje, /no dejó cambiar la NP/)
  assert.equal(sb.db.zomatik_np.length, 1, "sin NP adicional")
  assert.ok(sb.db.zomatik_np[0].bombeo_aviso_at)
})

test("agregar 11. Zomatik grabó el agregado con otro costo → ok con aviso (sin montos en los mensajes)", async () => {
  const sb = cordonesAg()
  const z = zomatikAg({ graba: (nuevos, estado) => { estado.rs = nuevos.map((r) => (r.id === "5349501" ? { ...r, costo: "400000.000" } : r)) ; return resp("", 302, "listado_pedidos.php") } })
  const f = robotAg(z)
  await cambiar(sb)
  const r = await procesar(sb, f)
  assert.deepEqual(r.hechas.map((x) => x.estado), ["ok"], JSON.stringify(r))
  const np = sb.db.zomatik_np.find((x) => x.id === "np1")
  assert.deepEqual([np.bombeo_m3, np.bomba_unidades], [15, 1])
  assert.equal(avisosBombeo(f).length, 1)
  const msj = avisosBombeo(f)[0][1].join(" ")
  assert.match(msj, /Zomatik dejó BOMBA DE ARRASTRE de la NP 0001-00001176 con otra cantidad o precio: revisala\./)
  assert.doesNotMatch(msj, /400000|480000|400\.000|480\.000/)
  assert.doesNotMatch(JSON.stringify(sb.db.zomatik_np) + JSON.stringify(edicionesDe(sb)), /400000|480000/)
})

test("agregar 12. sin precio a mano: no hay edición y estadoPedidos da falta_precio; sin el código de sistema, falta_articulo", async () => {
  let sb = cordonesAg({ precio: null })
  await cambiar(sb)
  assert.equal(edicionesDe(sb).length, 0)
  let e = (await S.estadoPedidos([PED], sb)).porPedido[PED]
  assert.equal(e.nps[0].bombeo_agregar, "falta_precio")
  sb = cordonesAg({ extra: { zomatik_articulos: ARTICULOS_AG.map((a) => (a.codigo === 10099004 ? { ...a, codigo_sistema: null } : a)) } })
  await cambiar(sb)
  assert.equal(edicionesDe(sb).length, 0)
  e = (await S.estadoPedidos([PED], sb)).porPedido[PED]
  assert.deepEqual([e.nps[0].bombeo_agregar, e.nps[0].bombeo_agregar_articulo], ["falta_articulo", 10099004])
  // sin la llave del bombeo: como hoy (sin el dato)
  sb = cordonesAg({ config: { bombeo_activo: false } })
  assert.equal((await S.estadoPedidos([PED], sb)).porPedido[PED].nps[0].bombeo_agregar ?? null, null)
})

test("agregar I2. el intento anterior se cortó en el GET con farticulo y el renglón aparece en la NP → revisar SIN grabar, sin «cargado a mano» ni bombeo_aviso_at", async () => {
  for (const paso of ["agregar_bombeo_m3", "agregar_bomba_arrastre", "releer_np"]) {
    const sb = cordonesAg()
    sb.db.zomatik_np_ajustes.push(filaEd({ m3_np: 15, m3_objetivo: 15, m3_uso_objetivo: 15, paso, intentos: 1 }))
    // el agregar del intento anterior quedó escrito en la NP (C2)
    const z = zomatikAg({ extras: [renglonAg(5349500, 1000099003, "1.000", "0.000")] })
    const f = robotAg(z)
    await procesar(sb, f)
    assert.equal(grabar(f.nav).length, 0, paso)
    assert.deepEqual(z.estado.farticulos, [], paso)
    const [e] = edicionesDe(sb)
    assert.equal(e.estado, "revisar", paso)
    assert.match(e.mensaje, /Un intento anterior de agregar el bombeo se cortó y la NP 0001-00001176 ya tiene m3 BOMBEADOS\. No se grabó nada/)
    const np = sb.db.zomatik_np.find((x) => x.id === "np1")
    assert.equal(np.bombeo_aviso_at ?? null, null, paso)
    assert.equal(avisosBombeo(f).length, 0, paso)
    assert.deepEqual([np.bombeo_m3 ?? null, np.bomba_unidades ?? null], [null, null])
  }
  // sin el corte en el agregar, el mismo renglón es «cargado a mano» (D8, prueba 7)
})

test("agregar I3. Grabó con el bombeo agregado pero el total no cerró → revisar, y en la base queda lo agregado que se leyó (para «Dejar la NP como está»)", async () => {
  const sb = cordonesAg()
  const z = zomatikAg({ totalDeMas: 250000 })
  const f = robotAg(z)
  await cambiar(sb)
  await procesar(sb, f)
  assert.equal(grabar(f.nav).length, 1)
  const [e] = edicionesDe(sb)
  assert.equal(e.estado, "revisar")
  assert.equal(e.mensaje, "Zomatik grabó la NP en 15 m³ pero el total no cerró: revisala.")
  const np = sb.db.zomatik_np.find((x) => x.id === "np1")
  assert.deepEqual([np.bombeo_m3, np.bomba_unidades], [15, 1])
  // «Dejar la NP como está»: no sale una NP adicional y el bombeo ya está anotado (no se cobra otra vez)
  assert.deepEqual(await E.resolverEdicion({ pedidoId: PED, edicionId: e.id, decision: "dejar", usuario: "Juan Oreguy", motivo: "La revisé en Zomatik" }, sb), { ok: true })
  assert.equal(sb.db.zomatik_np.length, 1)
  assert.equal((await S.estadoPedidos([PED], sb)).porPedido[PED].nps[0].bombeo_agregar ?? null, null)
})
