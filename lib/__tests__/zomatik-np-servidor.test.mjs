// Pruebas del lado del servidor de Z2 (lib/zomatik/np-servidor.ts) con una base SIMULADA en memoria y un navegador
// simulado: llave apagada (nunca se arma el navegador), carreras (dos robots, una NP que cambia mientras se genera),
// la elección del pedido validada, el tiempo y la lógica del trigger del despacho. Sin red, sin Zomatik, sin la base real.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as S from "../zomatik/np-servidor.ts"
import * as N from "../zomatik/np.ts"
import * as R from "../zomatik/np-robot.ts"
import * as VS from "../zomatik/vincular-servidor.ts"
import * as T from "../zomatik/traer.ts"
import * as W from "../zomatik/web.ts"
import { readFileSync } from "node:fs"

const CAN = "11111111-1111-4111-8111-111111111111"
const PED = "1a2b3c4d-0000-4000-8000-000000000001"

/** Base en memoria con lo justo del cliente de Supabase que usa np-servidor (select/update/insert/upsert + rpc). */
function baseFalsa(tablas, { antesDeUpdate, fallaAltaUso } = {}) {
  const db = JSON.parse(JSON.stringify(tablas))
  class Q {
    constructor(t) { this.t = t; this.f = []; this.op = "select"; this.vals = null; this.uno = false; this.devolver = false }
    select() { if (this.op !== "select") this.devolver = true; return this }
    // "details->>Marca": un campo de un jsonb, como PostgREST
    eq(c, v) { const [a, b] = c.split("->>"); this.f.push((r) => (b ? r[a]?.[b] : r[c]) === v); return this }
    neq(c, v) { this.f.push((r) => r[c] !== v); return this }
    in(c, vs) { this.f.push((r) => vs.includes(r[c])); return this }
    is(c, v) { this.f.push((r) => (r[c] ?? null) === v); return this }
    not(c, op, v) {
      if (op === "in") { const vs = String(v).replace(/[()]/g, "").split(","); this.f.push((r) => !vs.includes(r[c])); return this }
      this.f.push((r) => (r[c] ?? null) !== v); return this
    }
    gte(c, v) { this.f.push((r) => r[c] >= v); return this }
    // "a.is.null,a.eq.x": cualquiera de las condiciones, como PostgREST (lo mínimo para vincular-servidor.ts)
    // También "c.not.in.(a,b)" (las comas de adentro de los paréntesis no separan). Como SQL: NOT con un nulo no pasa.
    or(expr) {
      const partes = []
      let prof = 0, cur = ""
      for (const ch of String(expr)) {
        if (ch === "(") prof++
        if (ch === ")") prof--
        if (ch === "," && !prof) { partes.push(cur); cur = "" } else cur += ch
      }
      partes.push(cur)
      const conds = partes.map((x) => { const [c, ...resto] = x.split("."); const neg = resto[0] === "not"; const [op, ...v] = neg ? resto.slice(1) : resto; return { c, op, neg, v: v.join(".") } })
      const una = (r, { c, op, v }) => (op === "is" && v === "null" ? (r[c] ?? null) === null : op === "eq" ? String(r[c]) === v : op === "in" ? (r[c] ?? null) !== null && v.replace(/[()]/g, "").split(",").includes(String(r[c])) : false)
      this.f.push((r) => conds.some((k) => (k.neg ? ((r[k.c] ?? null) !== null || k.op === "is") && !una(r, k) : una(r, k))))
      return this
    }
    order(c, o) { this.orden = [c, o?.ascending !== false]; return this }
    limit() { return this }
    maybeSingle() { this.uno = true; return this }
    single() { this.uno = true; return this }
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
          if (this.t === "zomatik_np" && filas.some((r) => r.marca === v.marca)) return { data: null, error: { code: "23505", message: "duplicate" } }
          if (this.t === "integraciones" && filas.some((r) => r.clave === v.clave)) return { data: null, error: { code: "23505", message: "duplicate" } }
          // Los índices únicos de zomatik_np_ajustes (migración 202611181400): la marca, y una sola edición abierta por NP
          const abierta = (r) => ["pendiente", "generando", "revisar", "error"].includes(r.estado)
          if (this.t === "zomatik_np_ajustes" && filas.some((r) => r.marca === v.marca || (v.origen === "pedido" && r.origen === "pedido" && r.np_id === v.np_id && abierta(r) && abierta(v))))
            return { data: null, error: { code: "23505", message: "duplicate" } }
          const base = this.t === "zomatik_np_ajustes"
            ? { id: `ed-${filas.length + 1}`, intentos: 0, paso: null, mensaje: null, aplicado_at: null, con_factura: null, en_curso_desde: null, aviso_juan_at: null, origen: "finalizar" }
            : this.t === "zomatik_np"
            ? { id: `np-${filas.length + 1}`, intentos: 0, paso: null, mensaje: null, numero: null, zomatik_codigo: null, sucursal: null, disponible_m3: null, en_curso_desde: null, saldo_decision: null, saldo_desde: null }
            : this.t === "zomatik_np_uso" ? { id: `uso-${filas.length + 1}`, activo: true } : { id: `${this.t}-${filas.length + 1}` }
          const fila = { ...base, created_at: new Date(Date.now() + filas.length).toISOString(), updated_at: new Date().toISOString(), ...v }
          filas.push(fila)
          nuevas.push(this.uno ? { ...fila } : { id: fila.id })
        }
        return { data: this.devolver ? (this.uno ? nuevas[0] : nuevas) : null, error: null }
      }
      if (this.op === "upsert") {
        const k = this.clave
        const ya = filas.find((r) => r[k] === this.vals[k])
        if (ya) Object.assign(ya, this.vals)
        else filas.push({ ...this.vals })
        return { data: null, error: null }
      }
      if (this.op === "update") {
        antesDeUpdate?.(this.t, this.vals, db)
        const tocadas = filas.filter(pasa)
        // El índice único clients_zomatik_codigo_key: un código de Zomatik, un solo cliente nuestro
        if (this.t === "clients" && this.vals.zomatik_codigo != null && tocadas.length && filas.some((r) => !tocadas.includes(r) && r.zomatik_codigo === this.vals.zomatik_codigo))
          return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint \"clients_zomatik_codigo_key\"" } }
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
  const rpcs = {
    zomatik_robot_tomar: ({ p_quien, p_segundos }) => {
      const t = (db.integraciones ||= []).find((x) => x.clave === "zomatik_robot")
      if (t && t.conectado_por !== p_quien && Date.parse(t.valor) > Date.now()) return false
      if (t) Object.assign(t, { valor: new Date(Date.now() + p_segundos * 1000).toISOString(), conectado_por: p_quien })
      else db.integraciones.push({ clave: "zomatik_robot", valor: new Date(Date.now() + p_segundos * 1000).toISOString(), conectado_por: p_quien })
      return true
    },
    zomatik_robot_soltar: ({ p_quien }) => { db.integraciones = (db.integraciones || []).filter((x) => !(x.clave === "zomatik_robot" && x.conectado_por === p_quien)); return null },
    zomatik_np_tomar: ({ p_id, p_desde, p_a }) => {
      const r = db.zomatik_np.find((x) => x.id === p_id)
      if (!r) return []
      const colgada = ["generando", "vaciando"].includes(r.estado) && r.en_curso_desde && Date.now() - Date.parse(r.en_curso_desde) > 180_000
      if (!p_desde.includes(r.estado) && !colgada) return []
      const previo = { np_id: r.id, estado_anterior: r.estado, paso_anterior: r.paso }
      Object.assign(r, { estado: p_a, en_curso_desde: new Date().toISOString(), intentos: r.intentos + 1 })
      return [previo]
    },
    remito_tipo_para: () => ({ tipo: "R" }),
    // Las mismas reglas que las funciones SQL de la migración 202611161600 (en la base, con las NP del pedido bloqueadas)
    zomatik_np_precio_guardar: ({ p_pedido, p_precio, p_formula, p_lista, p_precio_lista, p_usuario }) => {
      if (p_precio !== null && !(p_precio > 0 && p_precio < 1e8)) return { ok: false, error: "El precio tiene que ser mayor a 0" }
      const filas = (db.zomatik_np_precio ||= [])
      const f = filas.find((x) => x.scheduled_dispatch_id === p_pedido)
      const antes = f && f.formula_id === p_formula ? f.precio_m3 : null
      const grabada = ["grabar", "verificar", "grabar_cortado", "buscar_marca"]
      if ((db.zomatik_np || []).some((n) => n.scheduled_dispatch_id === p_pedido && n.tipo === "nueva" && n.formula_id === p_formula && (!["pendiente", "error", "anulada"].includes(n.estado) || grabada.includes(n.paso || ""))))
        return { ok: true, bloqueado: true, cambio: false, antes }
      if ((!f && p_precio === null) || (f && f.formula_id === p_formula && f.precio_m3 === p_precio)) return { ok: true, bloqueado: false, cambio: false, antes }
      const v = { precio_m3: p_precio, origen: p_precio === null ? null : "manual", formula_id: p_formula, lista_codigo: p_lista, precio_lista_m3: p_precio_lista, updated_by: p_usuario }
      if (f) Object.assign(f, v)
      else filas.push({ scheduled_dispatch_id: p_pedido, proyecto_precio_m3: null, ...v })
      return { ok: true, bloqueado: false, cambio: true, antes }
    },
    zomatik_np_precio_congelar: ({ p_pedido, p_precio, p_formula, p_usuario }) => {
      if (!(p_precio > 0 && p_precio < 1e8)) return false
      const filas = (db.zomatik_np_precio ||= [])
      const f = filas.find((x) => x.scheduled_dispatch_id === p_pedido)
      if (!f) {
        filas.push({ scheduled_dispatch_id: p_pedido, precio_m3: p_precio, origen: "np", formula_id: p_formula, lista_codigo: null, precio_lista_m3: null, proyecto_precio_m3: null, updated_by: p_usuario })
        return true
      }
      if (f.precio_m3 !== null && f.formula_id === p_formula) return false
      Object.assign(f, { precio_m3: p_precio, origen: "np", formula_id: p_formula, updated_by: p_usuario })
      return true
    },
    // Las mismas cuentas que las funciones SQL de la migración 202610231000 (en la base van con la NP bloqueada)
    zomatik_np_reservar: ({ p_np, p_pedido, p_m3, p_usuario }) => {
      const np = db.zomatik_np.find((x) => x.id === p_np)
      if (!np || ["anulada", "vaciar", "vaciando", "vaciada"].includes(np.estado)) return 0
      const uso = db.zomatik_np_uso.find((u) => u.np_id === p_np && u.scheduled_dispatch_id === p_pedido && u.activo)
      const libre = saldoFalso(np).libre
      if (uso) {
        uso.m3 = r3(Math.max(0, p_m3 <= uso.m3 ? p_m3 : Math.min(p_m3, uso.m3 + Math.max(libre, 0))))
        return uso.m3
      }
      if (["devolver", "cerrada"].includes(np.saldo_decision)) return 0
      const m = r3(Math.min(Math.max(p_m3, 0), Math.max(libre, 0)))
      if (m > 0) {
        db.zomatik_np_uso.push({ id: `uso-${db.zomatik_np_uso.length + 1}`, np_id: p_np, scheduled_dispatch_id: p_pedido, m3: m, activo: true, motivo: null, despachado_fijo: null, created_at: new Date(Date.now() + db.zomatik_np_uso.length).toISOString(), created_by: p_usuario })
        Object.assign(np, { saldo_desde: null, saldo_decision: null, saldo_mensaje: null })
      }
      return m
    },
    // Como la función SQL: la NP y su uso en una sola transacción (si falla el uso, no queda la NP)
    zomatik_np_crear_con_uso: ({ p }) => {
      if (db.zomatik_np.some((x) => x.marca === p.marca || (x.scheduled_dispatch_id === p.scheduled_dispatch_id && x.n === p.n))) return null
      if (fallaAltaUso) throw new Error("falló el alta del uso")
      const id = `np-${db.zomatik_np.length + 1}`
      db.zomatik_np.push({ id, intentos: 0, paso: null, mensaje: null, numero: null, zomatik_codigo: null, sucursal: null, disponible_m3: null, en_curso_desde: null, saldo_decision: null, saldo_desde: null, estado: "pendiente", created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...p })
      db.zomatik_np_uso.push({ id: `uso-${db.zomatik_np_uso.length + 1}`, np_id: id, scheduled_dispatch_id: p.scheduled_dispatch_id, m3: p.m3, activo: true, motivo: null, despachado_fijo: null, created_at: new Date(Date.now() + db.zomatik_np_uso.length).toISOString() })
      return id
    },
    zomatik_np_desvincular: ({ p_uso, p_motivo }) => {
      const u = db.zomatik_np_uso.find((x) => x.id === p_uso && x.activo)
      if (!u) return null
      const ped = db.scheduled_dispatches.find((x) => x.id === u.scheduled_dispatch_id)
      const delPedido = db.zomatik_np_uso.filter((x) => x.scheduled_dispatch_id === u.scheduled_dispatch_id)
      u.despachado_fijo = ped ? N.despachadoPorUso(delPedido, ped.dispatched_m3 || 0).get(u.id) || 0 : u.despachado_fijo || 0
      Object.assign(u, { activo: false, motivo: p_motivo })
      return null
    },
    zomatik_np_devolver: ({ p_np, p_usuario }) => {
      const np = db.zomatik_np.find((x) => x.id === p_np)
      if (!np || np.estado !== "ok") return { error: "La NP ya no está en Zomatik o se está trabajando. Actualizá la pantalla." }
      const sd = saldoFalso(np)
      if (sd.conPedidoActivo) return { error: "La NP la está usando un pedido activo." }
      if (sd.libre <= 0.001) return { error: "La NP no tiene saldo." }
      if (sd.comprometido > 0.001) {
        const mensaje = `Tuvo despachos: hace falta una devolución de pedido (DEVOL) por ${sd.libre} m³.`
        Object.assign(np, { saldo_decision: "devolver", saldo_decision_por: p_usuario, saldo_mensaje: mensaje })
        return { modo: "devol", libre: sd.libre, mensaje }
      }
      Object.assign(np, { estado: "vaciar", proximo_intento: new Date().toISOString(), saldo_decision: "devolver", saldo_mensaje: "Se vacía en Zomatik (sin despachos)." })
      return { modo: "vaciar", libre: sd.libre, mensaje: "Se vacía en Zomatik (sin despachos)." }
    },
  }
  const r3 = (n) => Math.round(Number(n) * 1000) / 1000
  /** Saldo de una NP con los datos de la base simulada (misma cuenta que zomatik_np_saldo). */
  function saldoFalso(np) {
    const deNp = db.zomatik_np_uso.filter((u) => u.np_id === np.id)
    const peds = new Set(deNp.map((u) => u.scheduled_dispatch_id).filter(Boolean))
    const usos = db.zomatik_np_uso.filter((u) => u.np_id === np.id || peds.has(u.scheduled_dispatch_id)).map((u) => {
      const p = db.scheduled_dispatches.find((x) => x.id === u.scheduled_dispatch_id)
      return { ...u, pedido: p ? { id: p.id, status: p.status, dispatched_m3: p.dispatched_m3 || 0 } : null }
    })
    return N.saldoNp({ id: np.id, m3: np.m3 }, usos)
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

/** Cada NP de prueba con su uso por el pedido que la generó (como deja la migración 202610231000). */
const conUsos = (t) => ({ ...t, zomatik_np_uso: t.zomatik_np_uso?.length ? t.zomatik_np_uso : (t.zomatik_np || []).filter((n) => n.scheduled_dispatch_id).map((n, i) => ({ id: `uso-${i + 1}`, np_id: n.id, scheduled_dispatch_id: n.scheduled_dispatch_id, m3: n.m3, activo: true, motivo: null, created_at: n.created_at })) })
const tablas = (activo, extra = {}) => conUsos({
  plants: [{ id: CAN, name: "Canning" }],
  zomatik_np_config: activo === null ? [] : [{ plant_id: CAN, activo, desde: "2026-10-01T00:00:00.000Z", deposito: 116, exigir_np: "aviso", aviso_hasta: "2026-11-06" }],
  scheduled_dispatches: [{ id: PED, status: "scheduled", quantity_m3: 8, plant_id: CAN, client_id: "c1", construction_site_id: "o1", formula_id: "f1", scheduled_arrival_time: "2026-10-23T11:00:00.000Z", created_at: "2026-10-22T12:00:00.000Z", created_by: "Juan Oreguy" }],
  clients: [{ id: "c1", name: "OBRA PROPIA", zomatik_codigo: 15893 }, { id: "c2", name: "OTRO", zomatik_codigo: 999 }],
  formulas: [{ id: "f1", code: "H21", zomatik_articulo_codigo: 10090020, zomatik_articulo_nombre: "H21-620-10 C (CAN)" }],
  zomatik_articulos: [{ codigo: 10090020, nombre: "H21-620-10 C (CAN)", codigo_sistema: 1000015959 }],
  zomatik_proyectos: [{ codigo: 576, cliente_codigo: 15893, estado: "abierto" }, { codigo: 577, cliente_codigo: 999, estado: "abierto" }],
  zomatik_np: [], zomatik_np_uso: [], zomatik_np_pedido: [], zomatik_np_excepciones: [], zomatik_vendedores: [], app_users: [{ id: "u-juan", name: "Juan Oreguy" }],
  construction_sites: [{ id: "o1" }], activity_log: [], integraciones: [],
  ...extra,
})

const depFalsas = (nav) => {
  const llamadas = { navegador: 0, avisos: [] }
  return {
    llamadas,
    dep: {
      navegador: async () => { llamadas.navegador++; return nav },
      remitos: async () => false,
      avisar: async (_sb, t) => { llamadas.avisos.push(t); return { enviado: false } },
    },
  }
}

const npPendiente = (extra = {}) => ({
  id: "np-1", scheduled_dispatch_id: PED, n: 1, marca: N.marcaNp(PED, 1), tipo: "nueva", es_adicional: false, proyecto_codigo: null, plant_id: CAN, client_id: "c1", formula_id: "f1",
  fecha: "2026-10-23", m3: 8, estado: "pendiente", paso: null, mensaje: null, numero: null, zomatik_codigo: null, sucursal: null, disponible_m3: null, intentos: 0,
  proximo_intento: new Date(Date.now() - 1000).toISOString(), en_curso_desde: null, created_at: "2026-10-22T12:00:00.000Z", updated_at: "2026-10-22T12:00:00.000Z", ...extra,
})

test("llave apagada (o sin fila de config): sincronizar no crea NP y el robot nunca arma el navegador", async () => {
  for (const activo of [false, null]) {
    const sb = baseFalsa(tablas(activo, { zomatik_np: [npPendiente()] }))
    const s = await S.sincronizarPedido(PED, "Juan", { tipo: "nueva" }, sb)
    assert.equal(s.activo, false)
    const { dep, llamadas } = depFalsas({})
    const r = await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
    assert.equal(llamadas.navegador, 0, "no se llamó a Zomatik")
    assert.equal(sb.db.zomatik_np[0].estado, "pendiente")
    assert.equal(r.hechas.length, 0) // con la llave apagada ni siquiera se toma el turno
    assert.equal((sb.db.integraciones || []).filter((x) => x.clave === "zomatik_robot").length, 0)
  }
})

test("sincronizar con la llave prendida: una NP pendiente con su marca; la segunda vez no se repite", async () => {
  const sb = baseFalsa(tablas(true))
  const a = await S.sincronizarPedido(PED, "Juan", { tipo: "nueva" }, sb)
  assert.equal(a.creadas, 1)
  const b = await S.sincronizarPedido(PED, "Juan", null, sb)
  assert.equal(b.creadas, 0)
  assert.equal(sb.db.zomatik_np.length, 1)
  assert.equal(sb.db.zomatik_np[0].marca, N.marcaNp(PED, 1))
  assert.ok(sb.db.activity_log.some((x) => x.entity === "zomatik_np"))
})

test("la elección se valida en el servidor: un proyecto de otro cliente no se guarda; uno del cliente, sí (en zomatik_np_pedido)", async () => {
  const sb = baseFalsa(tablas(true))
  const mal = await S.sincronizarPedido(PED, "Juan", { tipo: "proyecto", proyecto_codigo: 577 }, sb)
  assert.match(mal.error, /otro cliente/)
  assert.equal(sb.db.zomatik_np_pedido.length, 0)
  assert.equal(sb.db.zomatik_np.length, 0)
  const bien = await S.sincronizarPedido(PED, "Juan", { tipo: "proyecto", proyecto_codigo: 576 }, sb)
  assert.equal(bien.error, undefined)
  assert.deepEqual(sb.db.zomatik_np_pedido[0].tipo, "proyecto")
  assert.equal(sb.db.zomatik_np[0].tipo, "proyecto")
  assert.equal(sb.db.construction_sites[0].zomatik_proyecto_codigo, 576)
})

test("carrera: dos robots a la vez → el segundo queda 'ocupado' y no toca nada", async () => {
  const sb = baseFalsa(tablas(true, { zomatik_np: [npPendiente()] }))
  await sb.rpc("zomatik_robot_tomar", { p_quien: "otro", p_segundos: 60 })
  const { dep, llamadas } = depFalsas({})
  const r = await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  assert.equal(r.ocupado, true)
  assert.equal(llamadas.navegador, 0)
})

test("carrera: la NP se anula mientras el robot la genera → se corta antes de grabar y no se pisa", async () => {
  const sb = baseFalsa(tablas(true, { zomatik_np: [npPendiente()] }))
  const pedidos = []
  const nav = {
    sucursal: async () => { sb.db.zomatik_np[0].estado = "anulada"; return true }, // otro proceso la anula en el medio
    get: async (ruta) => { pedidos.push(ruta); return { status: 200, location: null, html: "<form name=\"frm_pedido\" action=\"grabar_pedidos.php?codigo=0\"></form>" } },
    post: async (ruta) => { pedidos.push(`POST ${ruta}`); return { status: 302, location: "listado_pedidos.php", html: "" } },
  }
  const { dep } = depFalsas(nav)
  const r = await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  assert.equal(sb.db.zomatik_np[0].estado, "anulada")
  assert.ok(!pedidos.some((p) => /^POST grabar_/.test(p)), "nunca se grabó")
  assert.equal(r.hechas[0].estado, "cambió")
})

test("tiempo: con menos de 30 s no se arranca ninguna NP; el turno se suelta", async () => {
  const sb = baseFalsa(tablas(true, { zomatik_np: [npPendiente()] }))
  const { dep, llamadas } = depFalsas({})
  const r = await S.procesarNp({ usuario: "test", inicio: Date.now() - 30_000, sb, dep })
  assert.equal(r.sinTiempo, true)
  assert.equal(llamadas.navegador, 0)
  assert.equal(sb.db.zomatik_np[0].estado, "pendiente")
  assert.equal(N.quedaTiempo(0, 24_000), true)
  assert.equal(N.quedaTiempo(0, 26_000), false)
})

test("revisar: si la NP ya no está para revisar (otro la resolvió), no se pisa", async () => {
  const sb = baseFalsa(tablas(true, { zomatik_np: [npPendiente({ estado: "ok", numero: "NP 0001-00001176" })] }))
  const r = await S.revisarNp("np-1", "otra", "Bautista", sb)
  assert.equal(r.ok, false)
  assert.equal(sb.db.zomatik_np[0].estado, "ok")
})

test("qué se trabaja: reintento llegado, colgadas de más de 3 min; sin fecha no; con el botón también las de error", () => {
  const ahora = Date.parse("2026-10-23T12:00:00Z")
  assert.equal(N.trabajoPendiente({ estado: "pendiente", proximo_intento: "2026-10-23T11:59:00Z" }, ahora, false), true)
  assert.equal(N.trabajoPendiente({ estado: "pendiente", proximo_intento: "2026-10-23T12:05:00Z" }, ahora, false), false)
  assert.equal(N.trabajoPendiente({ estado: "pendiente", proximo_intento: null }, ahora, false), false)
  assert.equal(N.trabajoPendiente({ estado: "error", proximo_intento: null }, ahora, false), false)
  assert.equal(N.trabajoPendiente({ estado: "error", proximo_intento: null }, ahora, true), true)
  assert.equal(N.trabajoPendiente({ estado: "generando", en_curso_desde: "2026-10-23T11:58:00Z" }, ahora, false), false)
  assert.equal(N.trabajoPendiente({ estado: "generando", en_curso_desde: "2026-10-23T11:56:00Z" }, ahora, false), true)
})

test("trigger del despacho (misma lógica que la migración): llave, manual, prueba, excepción, aviso y duro", () => {
  const base = { llave: true, manual: false, pedidoAntesDeLaLlave: false, tieneOk: false, prueba: false, excepcion: false, modo: "duro" }
  assert.equal(N.decisionTrigger({ ...base, llave: false }), "pasa")
  assert.equal(N.decisionTrigger({ ...base, manual: true }), "anota")
  assert.equal(N.decisionTrigger({ ...base, pedidoAntesDeLaLlave: true }), "pasa")
  assert.equal(N.decisionTrigger({ ...base, tieneOk: true }), "pasa")
  assert.equal(N.decisionTrigger({ ...base, prueba: true }), "anota")
  assert.equal(N.decisionTrigger({ ...base, excepcion: true }), "anota")
  assert.equal(N.decisionTrigger({ ...base, modo: "aviso" }), "anota")
  assert.equal(N.decisionTrigger(base), "frena")
})

test("carrera al rehacer: la sincronización lee 'pendiente', el robot la toma, la sincronización anula → no crea otra", async () => {
  // El pedido pasó de 8 a 12 m³: la NP pendiente se rehace (anular + crear). Justo antes de anular, el robot la toma.
  const t = tablas(true, { zomatik_np: [npPendiente()] })
  t.scheduled_dispatches[0].quantity_m3 = 12
  const sb = baseFalsa(t, {
    antesDeUpdate: (tabla, vals, db) => {
      if (tabla === "zomatik_np" && vals.estado === "anulada") Object.assign(db.zomatik_np[0], { estado: "generando", en_curso_desde: new Date().toISOString() })
    },
  })
  const r = await S.sincronizarPedido(PED, "Juan", null, sb)
  assert.equal(r.creadas, 0, "no se crea la nueva")
  assert.equal(r.anuladas, 0)
  assert.equal(sb.db.zomatik_np.length, 1)
  assert.equal(sb.db.zomatik_np[0].estado, "generando")
  assert.match(r.avisos.join(" "), /próxima pasada/)
})

test("NP trabada: colgada en 'generando' por cuarta vez → 'revisar' con aviso, sin tocar Zomatik", async () => {
  const sb = baseFalsa(tablas(true, { zomatik_np: [npPendiente({ estado: "generando", en_curso_desde: new Date(Date.now() - 5 * 60_000).toISOString(), intentos: 3, paso: "grabar" })] }))
  const { dep, llamadas } = depFalsas({})
  const r = await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  assert.equal(sb.db.zomatik_np[0].estado, "revisar")
  assert.equal(r.hechas[0].estado, "revisar")
  assert.equal(llamadas.navegador, 0)
  assert.deepEqual(llamadas.avisos, ["NP trabada: para revisar"])
})

// ── Sección 25: cancelar no vacía, NP con saldo pendiente, reprogramar y devolver ──
const PED2 = "2b2b2b2b-0000-4000-8000-000000000002"
const npOk = (extra = {}) => npPendiente({ estado: "ok", numero: "NP 0001-00001176", zomatik_codigo: 157704, m3: 8, proximo_intento: null, ...extra })

test("cancelar el pedido: la NP NO se vacía; queda 'NP con saldo: pendiente' en Programación desde ese momento", async () => {
  const t = tablas(true, { zomatik_np: [npOk()] })
  t.scheduled_dispatches[0].status = "cancelled"
  const sb = baseFalsa(t)
  const r = await S.sincronizarPedido(PED, "Juan", null, sb)
  assert.equal(sb.db.zomatik_np[0].estado, "ok", "no se vacía")
  assert.ok(sb.db.zomatik_np[0].saldo_desde, "pendiente desde ahora")
  assert.match(r.avisos.join(" "), /queda pendiente en Programación/)
  const lista = await S.npsConSaldo({ sb })
  assert.equal(lista.length, 1)
  assert.equal(lista[0].libre, 8)
  assert.ok(lista[0].pendiente_desde)
})

test("reprogramar: el pedido nuevo usa la NP con saldo (no genera otra) y la NP deja de estar pendiente", async () => {
  const t = tablas(true, { zomatik_np: [npOk({ saldo_desde: "2026-10-20T10:00:00.000Z" })] })
  t.scheduled_dispatches[0].status = "cancelled"
  t.scheduled_dispatches.push({ ...t.scheduled_dispatches[0], id: PED2, status: "scheduled", quantity_m3: 6, scheduled_arrival_time: "2026-10-28T11:00:00.000Z", created_at: "2026-10-24T09:00:00.000Z" })
  const sb = baseFalsa(t)
  const r = await S.sincronizarPedido(PED2, "Juan", { tipo: "saldo", np_id: "np-1" }, sb)
  assert.equal(r.error, undefined)
  assert.equal(r.usadas, 1)
  assert.equal(r.creadas, 0)
  assert.equal(sb.db.zomatik_np.length, 1)
  assert.equal(sb.db.zomatik_np_uso.filter((u) => u.scheduled_dispatch_id === PED2 && u.activo)[0].m3, 6)
  assert.equal(sb.db.zomatik_np[0].saldo_desde, null)
  // otro cliente no puede usarla
  const t2 = tablas(true, { zomatik_np: [npOk({ client_id: "c2" })] })
  t2.scheduled_dispatches[0].status = "cancelled"
  t2.scheduled_dispatches.push({ ...t2.scheduled_dispatches[0], id: PED2, status: "scheduled" })
  const r2 = await S.sincronizarPedido(PED2, "Juan", { tipo: "saldo", np_id: "np-1" }, baseFalsa(t2))
  assert.match(r2.error, /otro cliente/)
})

test("devolver el saldo: sin despachos se vacía (robot); con despachos queda la devolución (DEVOL) a mano", async () => {
  const t = tablas(true, { zomatik_np: [npOk()] })
  t.scheduled_dispatches[0].status = "cancelled"
  const sb = baseFalsa(t)
  const a = await S.decidirSaldo("np-1", "devolver", "Juan", sb)
  assert.equal(a.ok, true)
  assert.equal(sb.db.zomatik_np[0].estado, "vaciar")
  const t2 = tablas(true, { zomatik_np: [npOk()] })
  Object.assign(t2.scheduled_dispatches[0], { status: "completed", dispatched_m3: 5 })
  const sb2 = baseFalsa(t2)
  const b = await S.decidirSaldo("np-1", "devolver", "Juan", sb2)
  assert.equal(sb2.db.zomatik_np[0].estado, "ok")
  assert.equal(sb2.db.zomatik_np[0].saldo_decision, "devolver")
  assert.match(b.mensaje, /DEVOL.*3 m³/)
  await S.decidirSaldo("np-1", "cerrada", "Juan", sb2)
  assert.equal((await S.npsConSaldo({ sb: sb2 })).length, 0)
  // con un pedido activo usándola, no se devuelve
  const sb3 = baseFalsa(tablas(true, { zomatik_np: [npOk()] }))
  assert.equal((await S.decidirSaldo("np-1", "devolver", "Juan", sb3)).ok, false)
})


test("decisión 16: con un ajuste a lo despachado en marcha la NP no va a 'NP con saldo' y no se devuelve ni se reserva", async () => {
  const MSJ = "La NP se está ajustando a lo despachado: esperá unos minutos."
  const conAjuste = (estado, extra = {}) => {
    const t = tablas(true, { zomatik_np: [npOk(extra.np || {})], zomatik_np_ajustes: [{ id: "aj-1", np_id: "np-1", scheduled_dispatch_id: PED, estado, paso: extra.paso ?? null }] })
    t.scheduled_dispatches[0].status = "completed"
    t.scheduled_dispatches.push({ ...t.scheduled_dispatches[0], id: PED2, status: "scheduled", quantity_m3: 2, scheduled_arrival_time: "2026-10-28T11:00:00.000Z", created_at: "2026-10-24T09:00:00.000Z" })
    return baseFalsa(t)
  }
  for (const estado of ["pendiente", "generando", "revisar"]) {
    const sb = conAjuste(estado)
    assert.equal((await S.npsConSaldo({ sb })).length, 0, estado)
    assert.deepEqual(await S.decidirSaldo("np-1", "devolver", "Juan", sb), { ok: false, error: MSJ })
    assert.equal(sb.db.zomatik_np[0].saldo_decision ?? null, null)
    const r = await S.sincronizarPedido(PED2, "Juan", { tipo: "saldo", np_id: "np-1" }, sb)
    assert.equal(r.error, MSJ)
    assert.equal(sb.db.zomatik_np_uso.filter((u) => u.scheduled_dispatch_id === PED2).length, 0)
  }
  // terminado (ok / nada / a_mano), o la NP que quedó sin uso (15.5, la decide una persona desde "NP con saldo"): como siempre
  for (const [estado, paso] of [["ok", "ok"], ["a_mano", "a_mano"], ["revisar", "np_sin_uso"]]) {
    const sb = conAjuste(estado, { paso })
    assert.equal((await S.npsConSaldo({ sb })).length, 1, `${estado}/${paso}`)
  }
  // ya "para devolver": sigue en la lista (falta «Ya la devolví»)
  assert.equal((await S.npsConSaldo({ sb: conAjuste("revisar", { np: { saldo_decision: "devolver" } }) })).length, 1)
})

// ── Revisión de 5548ecc ──
const PED3 = "3c3c3c3c-0000-4000-8000-000000000003"

test("B2: pedido de 10 con NP1 sin despachos, cambia la fórmula (NP2), se despachan 10 y se finaliza → NP1 10 libres, NP2 0", async () => {
  const t = tablas(true, { zomatik_np: [npOk({ m3: 10 })] })
  t.scheduled_dispatches[0].quantity_m3 = 10
  t.formulas.push({ id: "f2", code: "H30", zomatik_articulo_codigo: 10090027, zomatik_articulo_nombre: "H30-620-10 C (CAN)" })
  const sb = baseFalsa(t)
  t.scheduled_dispatches[0].formula_id = "f2"
  sb.db.scheduled_dispatches[0].formula_id = "f2"
  const r = await S.sincronizarPedido(PED, "Juan", null, sb)
  assert.equal(r.desvinculadas, 1)
  assert.equal(r.creadas, 1)
  const np2 = sb.db.zomatik_np.find((x) => x.id !== "np-1")
  Object.assign(np2, { estado: "ok", numero: "NP 0001-00001177" }) // el robot la generó
  Object.assign(sb.db.scheduled_dispatches[0], { dispatched_m3: 10, status: "completed" })
  const s = await S.saldosDe(sb, sb.db.zomatik_np)
  assert.equal(s.get("np-1").libre, 10)
  assert.equal(s.get(np2.id).libre, 0)
  assert.equal(sb.db.zomatik_np_uso.find((u) => u.np_id === "np-1").despachado_fijo, 0, "foto al desvincular")
})

test("B1: dos reprogramaciones de la misma NP con saldo → la segunda solo toma lo que queda y el resto queda diferido (30/11)", async () => {
  const t = tablas(true, { zomatik_np: [npOk({ m3: 10 })] })
  t.scheduled_dispatches[0].status = "cancelled"
  for (const id of [PED2, PED3]) t.scheduled_dispatches.push({ ...t.scheduled_dispatches[0], id, status: "scheduled", quantity_m3: 8, created_at: "2026-10-24T09:00:00.000Z" })
  const sb = baseFalsa(t)
  const a = await S.sincronizarPedido(PED2, "Juan", { tipo: "saldo", np_id: "np-1" }, sb)
  const b = await S.sincronizarPedido(PED3, "Felipe", { tipo: "saldo", np_id: "np-1" }, sb)
  assert.equal(a.usadas, 1)
  assert.equal(b.usadas, 1)
  const usos = sb.db.zomatik_np_uso.filter((u) => u.np_id === "np-1" && u.activo && [PED2, PED3].includes(u.scheduled_dispatch_id))
  assert.deepEqual(usos.map((u) => u.m3), [8, 2], "nunca más que el saldo")
  // 30/11: la adicional sale recién cuando lo despachado pasa los 2 m³ reservados
  assert.deepEqual([b.creadas, b.diferida], [0, 6])
  assert.ok(!sb.db.zomatik_np.some((x) => x.scheduled_dispatch_id === PED3))
  assert.deepEqual(b.avisos, ["Faltan 6 m³: la NP adicional sale sola si se despachan más de 2 m³."])
})

test("B1: reprogramar y devolver a la vez → si se reservó primero, devolver no deja; si se devolvió primero, reprogramar no toma nada", async () => {
  const base = () => {
    const t = tablas(true, { zomatik_np: [npOk({ m3: 10 })] })
    t.scheduled_dispatches[0].status = "cancelled"
    t.scheduled_dispatches.push({ ...t.scheduled_dispatches[0], id: PED2, status: "scheduled", quantity_m3: 8 })
    return baseFalsa(t)
  }
  const sb = base()
  await S.sincronizarPedido(PED2, "Juan", { tipo: "saldo", np_id: "np-1" }, sb)
  const d = await S.decidirSaldo("np-1", "devolver", "Fernando", sb)
  assert.equal(d.ok, false)
  assert.match(d.error, /pedido activo/)
  const sb2 = base()
  assert.equal((await S.decidirSaldo("np-1", "devolver", "Fernando", sb2)).ok, true)
  const r = await S.sincronizarPedido(PED2, "Juan", { tipo: "saldo", np_id: "np-1" }, sb2)
  assert.ok(r.error || r.usadas === 0, "no usa una NP que se está devolviendo")
  assert.equal(sb2.db.zomatik_np_uso.filter((u) => u.scheduled_dispatch_id === PED2).length, 0)
})

test("I1: la pasada no mira pedidos cancelados ni NP cerradas, y un aviso no se graba dos veces", async () => {
  const t = tablas(true, { zomatik_np: [npOk()] })
  t.scheduled_dispatches[0].status = "cancelled"
  const sb = baseFalsa(t)
  await S.sincronizarPedido(PED, "Juan", null, sb)
  await S.sincronizarPedido(PED, "Juan", null, sb)
  assert.equal(sb.db.activity_log.filter((x) => x.details?.Aviso).length, 1)
  const p = await S.pasadaNp("sistema", { inicio: Date.now(), sb })
  assert.equal(p.pedidos, 0)
})

test("I2: con todas las llaves apagadas el job no toma el turno (no tapa la lectura diaria)", async () => {
  const sb = baseFalsa(tablas(false, { zomatik_np: [npPendiente()] }))
  const { dep, llamadas } = depFalsas({})
  await S.procesarNp({ usuario: "cron", inicio: Date.now(), sb, dep })
  assert.equal((sb.db.integraciones || []).filter((x) => x.clave === "zomatik_robot").length, 0)
  assert.equal(llamadas.navegador, 0)
})

test("'Ya la devolví' solo si la NP espera la devolución; queda con el motivo", async () => {
  const t = tablas(true, { zomatik_np: [npOk()] })
  Object.assign(t.scheduled_dispatches[0], { status: "completed", dispatched_m3: 5 })
  const sb = baseFalsa(t)
  assert.equal((await S.decidirSaldo("np-1", "cerrada", "Bautista", sb, "DP 0001-00000003")).ok, false, "todavía no se pidió devolver")
  await S.decidirSaldo("np-1", "devolver", "Juan", sb)
  const r = await S.decidirSaldo("np-1", "cerrada", "Bautista", sb, "DP 0001-00000003")
  assert.equal(r.ok, true)
  assert.match(sb.db.zomatik_np[0].saldo_mensaje, /DP 0001-00000003/)
})

test("vendedor: la NP nueva guarda el usuario de la sesión que guarda el pedido (no created_by)", async () => {
  const sb = baseFalsa(tablas(true))
  await S.sincronizarPedido(PED, "Felipe Calvo", { tipo: "nueva" }, sb, { usuarioId: "u-felipe" })
  assert.equal(sb.db.zomatik_np[0].vendedor_usuario_id, "u-felipe")
})

test("I-1: falla el alta del uso → no queda la NP (va junta, en una función); y una NP propia sin uso no genera una NP2", async () => {
  // a) el alta es una sola transacción: si el uso falla, no queda ninguna NP
  const sb = baseFalsa(tablas(true), { fallaAltaUso: true })
  await assert.rejects(() => S.sincronizarPedido(PED, "Juan", { tipo: "nueva" }, sb))
  assert.equal(sb.db.zomatik_np.length, 0)
  // b) resguardo: una NP propia viva sin uso (un alta a medias de antes) cuenta como usada: no aparece NP2
  const t = tablas(true, { zomatik_np: [npPendiente({ m3: 8 })] })
  t.zomatik_np_uso = []
  const sb2 = baseFalsa(t)
  const r = await S.sincronizarPedido(PED, "Juan", null, sb2)
  assert.equal(r.creadas, 0)
  assert.equal(sb2.db.zomatik_np.length, 1, "no hay NP2")
  assert.equal(sb2.db.zomatik_np_uso.filter((u) => u.np_id === "np-1" && u.activo).length, 1, "se repuso el uso")
})

// ── Aviso de errores a Bautista (04/11): un mail por episodio ──
test("NP en 'error': un aviso a Bautista; otro error seguido (botón) no repite; un error después de salir de 'error', sí", async () => {
  // El cliente no está vinculado con Zomatik: el robot frena antes de tocar nada y la NP queda en "error"
  const t = tablas(true, { zomatik_np: [npPendiente({ client_id: "c3" })] })
  t.clients.push({ id: "c3", name: "SIN VINCULAR", zomatik_codigo: null })
  const sb = baseFalsa(t)
  const { dep, llamadas } = depFalsas({})
  const errores = []
  dep.avisarError = async (_sb, titulo, lineas) => { errores.push({ titulo, lineas }); return { enviado: true } }
  // 1) pendiente → error: un aviso, con el pedido, el mensaje, el paso y si se reintenta
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  assert.equal(sb.db.zomatik_np[0].estado, "error")
  assert.equal(errores.length, 1)
  assert.match(errores[0].titulo, /Zomatik no generó la NP · Pedido 1a2b3c4d/)
  const texto = errores[0].lineas.join("\n")
  assert.match(texto, /Pedido 1a2b3c4d · SIN VINCULAR · 8 m³ · 2026-10-23 · Canning/)
  assert.match(texto, /Mensaje: El cliente no está vinculado con Zomatik/)
  assert.match(texto, /Paso: inicio/)
  // Falta de vínculo (04/11): se vincula desde el pedido y la NP se reintenta
  assert.ok(texto.includes("Vinculalo desde el pedido (⋯ › Vincular con Zomatik) y la NP se reintenta sola; si lo vincula un gerencial en Vínculos, tocá Generar NP ahora."))
  assert.doesNotMatch(texto, /No se reintenta sola/)
  // 2) "Generar NP ahora" y vuelve a fallar: ya estaba en "error", no se repite el mail
  await S.procesarNp({ usuario: "test", inicio: Date.now(), pedidoId: PED, sb, dep })
  assert.equal(sb.db.zomatik_np[0].estado, "error")
  assert.equal(sb.db.zomatik_np[0].intentos, 2, "se reintentó")
  assert.equal(errores.length, 1)
  // 3) salió de "error" (por ejemplo, un reintento cortado la dejó pendiente) y vuelve a fallar: otro episodio, un aviso
  Object.assign(sb.db.zomatik_np[0], { estado: "pendiente", proximo_intento: new Date(Date.now() - 1000).toISOString() })
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  assert.equal(errores.length, 2)
  // los gerenciales no reciben nada por un "error" (solo por "revisar")
  assert.deepEqual(llamadas.avisos, [])
})

test("avisarErrorZomatik: solo a Bautista (por nombre en app_users) y nunca corta la operación", async (t) => {
  const sb = baseFalsa(tablas(true, { app_users: [
    { id: "u1", name: "Bautista Caputo", email: "bautista@x.com", active: true },
    { id: "u2", name: "Juan Oreguy", email: "juan@x.com", active: true },
    { id: "u3", name: "Fernando Maldonado", email: "fer@x.com", active: true },
  ] }))
  const antes = process.env.RESEND_API_KEY
  process.env.RESEND_API_KEY = "re_prueba"
  const mandados = []
  t.mock.method(globalThis, "fetch", async (_url, o) => { mandados.push(JSON.parse(o.body)); return { ok: true, status: 200 } })
  try {
    const r = await S.avisarErrorZomatik(sb, "Zomatik no generó la NP", ["Mensaje: <x>"])
    assert.equal(r.enviado, true)
    assert.deepEqual(mandados[0].to, ["bautista@x.com"])
    assert.match(mandados[0].from, /^Rebucret - Zomatik </)
    assert.equal(mandados[0].subject, "Rebucret · Zomatik no generó la NP")
    assert.match(mandados[0].html, /Mensaje: &lt;x&gt;/)
    // si Resend se cae, no tira: devuelve el motivo
    globalThis.fetch.mock.mockImplementation(async () => { throw new Error("sin red") })
    assert.deepEqual(await S.avisarErrorZomatik(sb, "x", []), { enviado: false, motivo: "sin red" })
    // sin Bautista con mail, tampoco
    const sb2 = baseFalsa(tablas(true, { app_users: [{ id: "u2", name: "Juan Oreguy", email: "juan@x.com", active: true }] }))
    assert.equal((await S.avisarErrorZomatik(sb2, "x", [])).enviado, false)
  } finally {
    if (antes === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = antes
  }
})

// ── Revisión del 04/11: caídas del robot, entrada a Zomatik y pendientes largos ──
const avisosA = (dep) => {
  const errores = []
  dep.avisarError = async (_sb, titulo, lineas) => { errores.push({ titulo, lineas }); return { enviado: true } }
  return errores
}
const vencerNp = (sb) => Object.assign(sb.db.zomatik_np[0], { proximo_intento: new Date(Date.now() - 1000).toISOString() })

test("caída del robot (vuelve a 'pendiente'): el mail dice el error interno real; mismo tipo y paso con otro texto no repite; otro tipo, sí", async (t) => {
  t.mock.method(console, "error", () => {})
  // recién creada (si no, al segundo intento también llega el de "más de 1 hora")
  const sb = baseFalsa(tablas(true, { zomatik_np: [npPendiente({ created_at: new Date().toISOString() })] }))
  const { dep, llamadas } = depFalsas({})
  const errores = avisosA(dep)
  let n = 0
  dep.navegador = async () => { n++; throw new TypeError(`x.y is not a function (${n})`) }
  // 1) se cae: queda pendiente y llega un aviso con el error interno (no "Error leyendo Zomatik")
  await S.procesarNp({ usuario: "cron", inicio: Date.now(), sb, dep })
  assert.equal(sb.db.zomatik_np[0].estado, "pendiente")
  assert.equal(sb.db.zomatik_np[0].mensaje, "Error interno: x.y is not a function (1)")
  assert.equal(errores.length, 1)
  assert.equal(errores[0].titulo, "El robot de Zomatik se cayó generando la NP · Pedido 1a2b3c4d")
  const texto = errores[0].lineas.join("\n")
  assert.match(texto, /Mensaje: Error interno: x\.y is not a function \(1\)/)
  assert.doesNotMatch(texto, /Error leyendo Zomatik/)
  assert.match(texto, /próxima pasada/)
  assert.equal(sb.db.activity_log.filter((x) => x.details?.Firma === "interno|inicio").length, 1)
  // 2) la pasada la vuelve a tomar y cae igual (mismo tipo y paso, otro texto): no se repite
  vencerNp(sb)
  await S.procesarNp({ usuario: "cron", inicio: Date.now(), sb, dep })
  assert.equal(sb.db.zomatik_np[0].intentos, 2, "se reintentó")
  assert.equal(errores.length, 1)
  // 3) otro tipo de falla: otro episodio, un aviso
  vencerNp(sb)
  dep.navegador = async () => { throw Object.assign(new Error("Zomatik cambió el buscador"), { codigo: "formato" }) }
  await S.procesarNp({ usuario: "cron", inicio: Date.now(), sb, dep })
  assert.equal(errores.length, 2)
  assert.deepEqual(llamadas.avisos, [], "a los gerenciales no")
})

test("no se puede entrar a Zomatik: varias pasadas con textos distintos → un solo mail para todo el robot, y uno de 'volvió' al entrar", async (t) => {
  t.mock.method(console, "error", () => {})
  // login() dejó el bloqueo de una entrada que falló de verdad (el login_bloqueado cuenta como falla de entrada)
  const t0 = tablas(true, { zomatik_np: [npPendiente({ client_id: "c3" })], integraciones: [{ clave: "zomatik_login_bloqueado", valor: new Date(Date.now() + 20 * 60_000).toISOString() }] })
  t0.clients.push({ id: "c3", name: "SIN VINCULAR", zomatik_codigo: null })
  const sb = baseFalsa(t0)
  const { dep } = depFalsas({})
  const errores = avisosA(dep)
  const fallas = [
    { codigo: "login_bloqueado", message: "Hace poco falló la entrada a Zomatik. No se reintenta hasta las 10:40" },
    { codigo: "login_bloqueado", message: "Hace poco falló la entrada a Zomatik. No se reintenta hasta las 10:50" },
    { codigo: "sin_respuesta", message: "No se pudo conectar con Zomatik" },
    { codigo: "login_rechazado", message: "Zomatik rechazó el usuario" },
  ]
  for (const f of fallas) {
    dep.navegador = async () => { throw Object.assign(new Error(f.message), { codigo: f.codigo }) }
    vencerNp(sb)
    await S.procesarNp({ usuario: "cron", inicio: Date.now(), sb, dep })
    assert.equal(sb.db.zomatik_np[0].estado, "pendiente")
  }
  assert.deepEqual(errores.map((x) => x.titulo), ["Zomatik: el robot no puede entrar"], "un solo mail, sin el de 'más de 1 hora' por fila")
  assert.ok(sb.db.integraciones.some((x) => x.clave === S.CLAVE_AVISO_ENTRADA))
  // vuelve a entrar: mail corto de "volvió" y se borra la marca (la NP sigue con su error de datos, aparte)
  dep.navegador = async () => ({})
  vencerNp(sb)
  await S.procesarNp({ usuario: "cron", inicio: Date.now(), sb, dep })
  assert.equal(errores[1].titulo, "Zomatik volvió a andar")
  assert.ok(!sb.db.integraciones.some((x) => x.clave === S.CLAVE_AVISO_ENTRADA))
  assert.equal(errores.filter((x) => x.titulo === "Zomatik volvió a andar").length, 1)
})

test("NP pendiente por red más de 1 hora: un aviso a Bautista, una sola vez; una NP recién creada, no", async (t) => {
  t.mock.method(console, "error", () => {})
  // El robot entra, pero Zomatik no responde en el medio: el robot devuelve "pendiente" (reintento)
  const nav = { sucursal: async () => { throw Object.assign(new Error("Zomatik no respondió a tiempo"), { codigo: "sin_respuesta" }) }, get: async () => ({}), post: async () => ({}) }
  const sb = baseFalsa(tablas(true, { zomatik_np: [npPendiente()] })) // creada hace días
  const { dep } = depFalsas(nav)
  const errores = avisosA(dep)
  for (let i = 0; i < 4; i++) {
    vencerNp(sb)
    await S.procesarNp({ usuario: "cron", inicio: Date.now(), sb, dep })
    assert.equal(sb.db.zomatik_np[0].estado, "pendiente")
  }
  assert.deepEqual(errores.map((x) => x.titulo), ["NP pendiente hace más de 1 hora · Pedido 1a2b3c4d"])
  assert.match(errores[0].lineas.join("\n"), /Último mensaje: Zomatik no respondió a tiempo/)
  // recién creada: aunque reintente, no avisa
  const sb2 = baseFalsa(tablas(true, { zomatik_np: [npPendiente({ created_at: new Date().toISOString() })] }))
  const d2 = depFalsas(nav)
  const e2 = avisosA(d2.dep)
  for (let i = 0; i < 3; i++) {
    vencerNp(sb2)
    await S.procesarNp({ usuario: "cron", inicio: Date.now(), sb: sb2, dep: d2.dep })
  }
  assert.deepEqual(e2, [])
})

// ── Revisión final del 04/11 ──
test("si el mail de la caída o del pendiente largo no sale, queda 'Avisado: no' y se vuelve a probar en el próximo intento", async (t) => {
  t.mock.method(console, "error", () => {})
  // caída: Resend falla la primera vez → la segunda (misma caída) se vuelve a mandar; la tercera ya no
  const sb = baseFalsa(tablas(true, { zomatik_np: [npPendiente({ created_at: new Date().toISOString() })] }))
  const { dep } = depFalsas({})
  const mandados = []
  let sale = false
  dep.avisarError = async (_sb, titulo) => { mandados.push({ titulo, sale }); return sale ? { enviado: true } : { enviado: false, motivo: "Resend respondió 500" } }
  dep.navegador = async () => { throw new TypeError("x.y is not a function") }
  await S.procesarNp({ usuario: "cron", inicio: Date.now(), sb, dep })
  assert.equal(sb.db.activity_log.filter((x) => x.details?.Firma).at(-1).details.Avisado, "no")
  sale = true
  vencerNp(sb)
  await S.procesarNp({ usuario: "cron", inicio: Date.now(), sb, dep })
  vencerNp(sb)
  await S.procesarNp({ usuario: "cron", inicio: Date.now(), sb, dep })
  assert.deepEqual(mandados.map((x) => x.sale), [false, true], "se reintentó una vez y después no se repitió")
  assert.equal(sb.db.activity_log.filter((x) => x.details?.Firma).at(-1).details.Avisado, "sí")
  // pendiente largo: lo mismo (una vez por fila, contando solo el que salió)
  const filas = { usuario: "cron", pedidoId: PED, plantId: CAN, ref: "Pedido 1a2b3c4d", marca: "M-1", titulo: "NP pendiente", lineas: [], creada: "2026-10-01T00:00:00Z", intentos: 5 }
  const sb2 = baseFalsa(tablas(true))
  sale = false
  mandados.length = 0
  assert.equal(await S.avisarPendienteLargo(sb2, dep.avisarError, filas), false)
  sale = true
  assert.equal(await S.avisarPendienteLargo(sb2, dep.avisarError, filas), true)
  assert.equal(await S.avisarPendienteLargo(sb2, dep.avisarError, filas), false)
  assert.equal(mandados.length, 2)
})

test("la marca de una fila se busca por Marca: muchas entradas del mismo pedido no la dejan afuera (un solo aviso por fila)", async () => {
  const otras = Array.from({ length: 150 }, (_, i) => ({ id: `a${i}`, entity: "zomatik_np", reference: "Pedido 1a2b3c4d", details: { "Qué pasó": "otra cosa", Marca: "M-2" }, created_at: new Date(Date.now() - 1000 + i).toISOString() }))
  const sb = baseFalsa(tablas(true, { activity_log: [
    { id: "viejo", entity: "zomatik_np", reference: "Pedido 1a2b3c4d", details: { "Qué pasó": S.QUE_PENDIENTE_LARGO, Marca: "M-1", Avisado: "sí" }, created_at: "2026-10-01T00:00:00Z" },
    ...otras,
  ] }))
  let n = 0
  const r = await S.avisarPendienteLargo(sb, async () => { n++; return { enviado: true } }, { usuario: "cron", pedidoId: PED, ref: "Pedido 1a2b3c4d", marca: "M-1", titulo: "x", lineas: [], creada: "2026-10-01T00:00:00Z", intentos: 9 })
  assert.equal(r, false)
  assert.equal(n, 0)
})

test("entrada a Zomatik: un error al grabar la clave que no es 'repetida' manda el mail igual; la repetida (23505), no", async () => {
  const llamadas = []
  const avisar = async (_sb, titulo) => { llamadas.push(titulo); return { enviado: true } }
  // la clave ya la grabó otro proceso en el medio: el insert choca (23505) → ya avisado
  const sb = baseFalsa(tablas(true))
  const orig = sb.from
  let primera = true
  sb.from = (t) => {
    const q = orig(t)
    if (t === "integraciones" && primera) { primera = false; const sel = q.select.bind(q); q.select = (...a) => { const r = sel(...a); r.maybeSingle = () => Promise.resolve({ data: null, error: null }); return r } }
    return q
  }
  sb.db.integraciones = [{ clave: S.CLAVE_AVISO_ENTRADA, valor: new Date().toISOString(), actualizado: new Date().toISOString() }]
  assert.equal(await S.avisarFallaAcceso(sb, avisar, { que: "x", mensaje: "No se pudo conectar", codigo: "sin_respuesta" }), "ya")
  assert.deepEqual(llamadas, [])
  // otro error de la base al grabar: el mail sale igual
  const sb2 = baseFalsa(tablas(true))
  const orig2 = sb2.from
  sb2.from = (t) => {
    const q = orig2(t)
    if (t === "integraciones") q.insert = () => ({ then: (ok) => Promise.resolve({ data: null, error: { code: "42501", message: "permission denied" } }).then(ok) })
    return q
  }
  assert.equal(await S.avisarFallaAcceso(sb2, avisar, { que: "x", mensaje: "No se pudo conectar", codigo: "sin_respuesta" }), "enviado")
  assert.deepEqual(llamadas, ["Zomatik: el robot no puede entrar"])
})

test("entrada a Zomatik: con la clave de más de 24 h, un recordatorio y se renueva; antes de las 24 h, nada", async () => {
  const llamadas = []
  const avisar = async (_sb, titulo) => { llamadas.push(titulo); return { enviado: true } }
  const desde = new Date(Date.now() - 30 * 3600_000).toISOString()
  const sb = baseFalsa(tablas(true, { integraciones: [{ clave: S.CLAVE_AVISO_ENTRADA, valor: desde, actualizado: desde }] }))
  assert.equal(await S.avisarFallaAcceso(sb, avisar, { que: "generar la NP", mensaje: "Zomatik rechazó el usuario", codigo: "login_rechazado" }), "enviado")
  assert.equal(llamadas.length, 1)
  assert.match(llamadas[0], /^Zomatik sigue sin dejar entrar \(desde /)
  const fila = sb.db.integraciones.find((x) => x.clave === S.CLAVE_AVISO_ENTRADA)
  assert.equal(fila.valor, desde, "el 'desde' no cambia")
  assert.ok(Date.now() - Date.parse(fila.actualizado) < 60_000, "se renovó")
  // la próxima falla (antes de otras 24 h): nada
  assert.equal(await S.avisarFallaAcceso(sb, avisar, { que: "x", mensaje: "y", codigo: "sin_respuesta" }), "ya")
  assert.equal(llamadas.length, 1)
})

test("login_bloqueado solo por la espera de 10 min entre entradas (sin bloqueo de login ni clave): no es falla de entrada", async () => {
  const llamadas = []
  const avisar = async (_sb, titulo) => { llamadas.push(titulo); return { enviado: true } }
  const sb = baseFalsa(tablas(true))
  assert.equal(await S.avisarFallaAcceso(sb, avisar, { que: "x", mensaje: "Ya se intentó entrar a Zomatik hace menos de 10 min", codigo: "login_bloqueado" }), "no")
  assert.deepEqual(llamadas, [])
  assert.ok(!(sb.db.integraciones || []).some((x) => x.clave === S.CLAVE_AVISO_ENTRADA))
  // con el bloqueo de una entrada que falló de verdad, sí
  sb.db.integraciones = [{ clave: "zomatik_login_bloqueado", valor: new Date(Date.now() + 20 * 60_000).toISOString() }]
  assert.equal(await S.avisarFallaAcceso(sb, avisar, { que: "x", mensaje: "Hace poco falló la entrada", codigo: "login_bloqueado" }), "enviado")
})

// ── Vincular con Zomatik desde el pedido (04/11/2026, docs/specs/2026-11-04-vincular-al-programar.md) ──
const CLI_LIBRE = "c4c4c4c4-0000-4000-8000-000000000004"
const CLI_SINPAR = "c5c5c5c5-0000-4000-8000-000000000005"
const CLI_OTRO = "c6c6c6c6-0000-4000-8000-000000000006"
const FORM_LIBRE = "f2f2f2f2-0000-4000-8000-000000000002"
const PED_V = "5e5e5e5e-0000-4000-8000-000000000005"

const tablasVincular = (extra = {}) => {
  const t = tablas(true, extra)
  t.clients.push(
    { id: CLI_LIBRE, name: "LA TERCERA", cuit: null, zomatik_codigo: null, zomatik_vinculo: null },
    { id: CLI_SINPAR, name: "MARCADO SIN PAR", cuit: null, zomatik_codigo: null, zomatik_vinculo: "sin_par", zomatik_vinculado_por: "Bautista Caputo" },
    { id: CLI_OTRO, name: "Fideicomiso La Tercera", zomatik_codigo: 22812, zomatik_vinculo: "manual", zomatik_vinculado_por: "Bautista Caputo" },
  )
  t.formulas.push({ id: FORM_LIBRE, name: "H21-620-10 (CAN)", code: "H21-620-10 (CAN)", plant_id: CAN, zomatik_articulo_codigo: null, zomatik_articulo_nombre: null, zomatik_vinculo: null })
  t.zomatik_clientes = [
    { codigo: 22812, razon_social: "FIDEICOMISO LA TERCERA", cuit: null, estado: "Activo" },
    { codigo: 30000, razon_social: "LA TERCERA OBRAS", cuit: null, estado: "Activo" },
    { codigo: 30001, razon_social: "CONSUMIDOR FINAL", cuit: null, estado: "Activo" },
  ]
  t.zomatik_articulos.push({ codigo: 10090007, nombre: "H8-620-10 C (HUD)", codigo_sistema: 1000015000 }, { codigo: 10090030, nombre: "H21-620-10 B (CAN)", codigo_sistema: null })
  t.scheduled_dispatches.push({ id: PED_V, status: "scheduled", quantity_m3: 8, plant_id: CAN, client_id: CLI_LIBRE, construction_site_id: "o1", formula_id: FORM_LIBRE, scheduled_arrival_time: "2026-10-23T11:00:00.000Z", created_at: "2026-10-22T12:00:00.000Z", created_by: "Juan Oreguy" })
  return t
}
const vincular = (sb, tipo, id, codigo, pedidoId = null, accion = "vincular") => VS.aplicarDesdePedido({ tipo, id, accion, codigo }, { usuario: "Juan Oreguy", pedidoId }, sb)

test("esFaltaDeVinculo: los textos exactos del robot (sí) y otros errores de dato (no)", async () => {
  const sinTocar = { sucursal: async () => { throw new Error("no tenía que tocar Zomatik") }, get: async () => { throw new Error("no") }, post: async () => { throw new Error("no") } }
  const base = { marca: "m", tipo: "nueva", comprobante: "15", clienteCodigo: 15893, clienteNombre: "X", deposito: 116, fecha: "2026-10-23", m3: 8, articuloCodigoSistema: 1, articuloCodigo: 1, articuloNombre: "H8-620-15 (CAN)", proyectoCodigo: null, entrega: "", buscarAntes: false }
  const msj = async (d) => (await R.generarNp(sinTocar, { ...base, ...d }, { hoy: "2026-10-23" })).mensaje
  const sinCliente = await msj({ clienteCodigo: null })
  const sinArticulo = await msj({ articuloCodigoSistema: null })
  const sinArticuloNiNombre = await msj({ articuloCodigoSistema: null, articuloNombre: "" })
  assert.equal(sinCliente, "El cliente no está vinculado con Zomatik (Vínculos con Zomatik).")
  assert.equal(sinArticulo, "La fórmula no está vinculada con un artículo de Zomatik (H8-620-15 (CAN)).")
  assert.equal(sinArticuloNiNombre, "La fórmula no está vinculada con un artículo de Zomatik.")
  for (const m of [sinCliente, sinArticulo, sinArticuloNiNombre]) assert.equal(N.esFaltaDeVinculo(m), true, m)
  for (const m of [await msj({ deposito: null }), await msj({ comprobante: null }), "Zomatik dijo: cliente bloqueado", null, ""]) assert.equal(N.esFaltaDeVinculo(m), false, String(m))
})

test("modo pedido: solo vincular cliente o fórmula (quitar, sin_par y proyecto, no)", async () => {
  const sb = baseFalsa(tablasVincular())
  for (const [tipo, accion] of [["cliente", "quitar"], ["cliente", "sin_par"], ["formula", "quitar"], ["proyecto", "vincular"]]) {
    const r = await vincular(sb, tipo, CLI_LIBRE, 30000, null, accion)
    assert.equal(r.ok, false, `${tipo} ${accion}`)
    assert.match(r.error, /solo se vincula un cliente o una fórmula/)
  }
  assert.equal(sb.db.clients.find((c) => c.id === CLI_LIBRE).zomatik_codigo, null)
  assert.equal(sb.db.activity_log.length, 0)
})

test("modo pedido: no pisa un vínculo hecho (antes de leer o en el medio) y no cambia la base", async () => {
  const sb = baseFalsa(tablasVincular())
  const r = await vincular(sb, "cliente", CLI_OTRO, 30000)
  assert.equal(r.ok, false)
  assert.equal(r.error, "Ya lo vinculó Bautista Caputo: desde el pedido no se cambia. Si está mal, lo corrige un gerencial en Vínculos.")
  assert.equal(sb.db.clients.find((c) => c.id === CLI_OTRO).zomatik_codigo, 22812)
  // Otro lo vincula entre que se lee y se graba: la condición del UPDATE no deja pisarlo
  const sb2 = baseFalsa(tablasVincular(), {
    antesDeUpdate: (t, _v, db) => { if (t === "formulas") Object.assign(db.formulas.find((f) => f.id === FORM_LIBRE), { zomatik_articulo_codigo: 10090020, zomatik_vinculo: "manual", zomatik_vinculado_por: "Fernando Maldonado" }) },
  })
  const r2 = await vincular(sb2, "formula", FORM_LIBRE, 10090020)
  assert.equal(r2.ok, false)
  assert.match(r2.error, /^Ya lo vinculó Fernando Maldonado/)
  assert.equal(sb2.db.formulas.find((f) => f.id === FORM_LIBRE).zomatik_vinculado_por, "Fernando Maldonado")
  assert.equal(sb2.db.activity_log.length, 0)
})

test("modo pedido: un código que ya es de otro cliente se rechaza; un 23505 (dos a la vez) se contesta con texto claro", async () => {
  const sb = baseFalsa(tablasVincular())
  const r = await vincular(sb, "cliente", CLI_LIBRE, 22812)
  assert.equal(r.ok, false)
  assert.equal(r.error, "Ese cliente de Zomatik ya es «Fideicomiso La Tercera» acá: usá ese cliente en el pedido.")
  assert.equal(sb.db.clients.find((c) => c.id === CLI_LIBRE).zomatik_codigo, null)
  // Dos a la vez: el control previo no lo ve, pero otro lo grabó justo antes → el índice único
  const sb2 = baseFalsa(tablasVincular(), {
    antesDeUpdate: (t, v, db) => { if (t === "clients" && v.zomatik_codigo === 30000) db.clients.find((c) => c.id === CLI_SINPAR).zomatik_codigo = 30000 },
  })
  const r2 = await vincular(sb2, "cliente", CLI_LIBRE, 30000)
  assert.equal(r2.ok, false)
  assert.equal(r2.error, "Ese cliente de Zomatik ya es «MARCADO SIN PAR» acá: usá ese cliente en el pedido.")
  assert.equal(sb2.db.clients.find((c) => c.id === CLI_LIBRE).zomatik_codigo, null)
})

test("modo pedido: vincula sobre 'No está en Zomatik' (Antes: No está en Zomatik); genéricos, otra planta y sin código de sistema, no", async () => {
  const sb = baseFalsa(tablasVincular())
  const r = await vincular(sb, "cliente", CLI_SINPAR, 30000)
  assert.equal(r.ok, true, r.error)
  const c = sb.db.clients.find((x) => x.id === CLI_SINPAR)
  assert.deepEqual([c.zomatik_codigo, c.zomatik_vinculo, c.zomatik_vinculado_por], [30000, "manual", "Juan Oreguy"])
  const a = sb.db.activity_log.find((x) => x.entity === "cliente")
  assert.equal(a.details.Antes, "No está en Zomatik")
  assert.equal(a.details.Desde, "Programación · pedido nuevo")
  assert.match((await vincular(sb, "cliente", CLI_LIBRE, 30001)).error, /genérico/)
  assert.equal((await vincular(sb, "formula", FORM_LIBRE, 10090007)).error, "Es un artículo de Hudson: desde el pedido no se vincula.")
  assert.match((await vincular(sb, "formula", FORM_LIBRE, 10090030)).error, /no se puede usar en la NP/)
  assert.equal(sb.db.formulas.find((f) => f.id === FORM_LIBRE).zomatik_articulo_codigo, null)
})

test("modo pedido con pedido: dos entradas de Actividad; un pedido de otro cliente (o fórmula) se rechaza", async () => {
  const sb = baseFalsa(tablasVincular())
  const mal = await vincular(sb, "cliente", CLI_SINPAR, 30000, PED_V)
  assert.equal(mal.error, "Ese cliente no es el del pedido.")
  assert.equal((await vincular(sb, "formula", "f2f2f2f2-0000-4000-8000-0000000000ff", 10090020, PED_V)).error, "Esa fórmula no es la del pedido.")
  assert.equal(sb.db.clients.find((c) => c.id === CLI_SINPAR).zomatik_codigo, null)
  const r = await vincular(sb, "formula", FORM_LIBRE, 10090020, PED_V)
  assert.equal(r.ok, true, r.error)
  const f = sb.db.formulas.find((x) => x.id === FORM_LIBRE)
  assert.deepEqual([f.zomatik_articulo_codigo, f.zomatik_articulo_nombre, f.zomatik_vinculo, f.zomatik_vinculado_por], [10090020, "H21-620-10 C (CAN)", "manual", "Juan Oreguy"])
  const deFormula = sb.db.activity_log.filter((x) => x.entity === "formula")
  const delPedido = sb.db.activity_log.filter((x) => x.entity === "zomatik_np" && x.entity_id === PED_V)
  assert.equal(deFormula.length, 1)
  assert.equal(deFormula[0].details.Desde, "Programación · pedido 5e5e5e5e")
  assert.equal(deFormula[0].details.Antes, "Sin revisar")
  assert.equal(delPedido.length, 1)
  assert.equal(delPedido[0].details["Qué pasó"], "Vinculó la fórmula «H21-620-10 (CAN)» con H21-620-10 C (CAN) (10090020)")
})

// Zomatik simulado para una NP nueva (las mismas respuestas que zomatik-np.test.mjs, lib/__fixtures__/zomatik-np)
const fx = (f) => readFileSync(new URL(`../__fixtures__/zomatik-np/${f}`, import.meta.url), "latin1")
function navNpNueva() {
  const resp = (html, status = 200, location = null) => ({ status, location, html })
  const lst = (suc, html) => resp(`<form method="post" action="" name="frm_selsuc"><select name="selsuc"><option value="${suc}" selected>S</option></select></form>${html}`)
  const marca = N.marcaNp(PED, 1)
  const estado = { grabadaEn: null }
  const rutas = [
    ["GET", /^modificar_pedidos\.php$/, () => resp(fx("alta.html"))],
    ["GET", /^traerdatossecundarios\.php\?fcliente=15893/, () => resp(fx("secundarios.txt"))],
    ["GET", /^listado_listas\.php$/, () => resp(fx("listas.html"))],
    ["GET", /^manage_pedidos\.php\?.*farticulo=1000015959/, () => resp(fx("detalle-articulo.html"))],
    ["GET", /^manage_pedidos\.php\?/, () => resp(fx("detalle-vacio.html"))],
    ["GET", /^_getnumerofactura\.php\?fcomprobante=15/, ({ suc }) => resp(suc === "18" ? "0001-00001176" : "0001-00007707")],
    ["POST", /^grabar_pedidos\.php\?codigo=0$/, ({ suc }) => { estado.grabadaEn = suc; return resp("", 302, "listado_pedidos.php") }],
    ["GET", /^listado_pedidos\.php$/, () => resp(fx("listado-buscador.html"))],
    ["POST", /^listado_pedidos\.php\?enviado=1$/, ({ cuerpo, suc }) => lst(suc, fx(/bus_numero=0001-00001176/.test(cuerpo) && suc === "18" && estado.grabadaEn === "18" ? "listado-1176.html" : "listado-vacio.html"))],
    ["GET", /^modificar_pedidos\.php\?codigo=157704$/, () => resp(fx("np-abierta.html").replaceAll("{{CODIGO}}", "157704").replace("{{OBS}}", marca).replace("{{NUMERO}}", "0001-00001176").replace("{{RENGLONES}}", fx("renglon-np.html")))],
  ]
  const nav = {
    suc: "18",
    async sucursal(id) { nav.suc = id; return true },
    async get(ruta) { return responder("GET", ruta, null) },
    async post(ruta, cuerpo) { return responder("POST", ruta, cuerpo ? Buffer.from(cuerpo).toString("latin1") : "") },
  }
  function responder(m, ruta, cuerpo) {
    const r = rutas.find(([mm, re]) => mm === m && re.test(ruta))
    if (!r) throw new Error(`ruta no simulada: ${m} ${ruta}`)
    return r[2]({ ruta, cuerpo, suc: nav.suc })
  }
  return nav
}

test("NP en error por una fórmula sin vínculo: se vincula desde el pedido, 'Generar NP ahora' la deja ok y no hay un segundo mail", async () => {
  const t = tablasVincular({ zomatik_np: [npPendiente({ formula_id: FORM_LIBRE })] })
  t.scheduled_dispatches[0].formula_id = FORM_LIBRE
  const sb = baseFalsa(t)
  const { dep } = depFalsas(navNpNueva())
  const errores = []
  dep.avisarError = async (_sb, titulo, lineas) => { errores.push({ titulo, lineas }); return { enviado: true } }
  dep.autorizar = async () => ({ estado: "autorizada", mensaje: null })
  // 1) Guardar sin vincular: la NP queda en error con el mensaje de hoy y un mail con la línea nueva
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  assert.equal(sb.db.zomatik_np[0].estado, "error")
  assert.equal(sb.db.zomatik_np[0].mensaje, "La fórmula no está vinculada con un artículo de Zomatik (H21-620-10 (CAN)).")
  assert.equal(errores.length, 1)
  assert.match(errores[0].lineas.join("\n"), /Vinculalo desde el pedido/)
  // 2) Se vincula desde el pedido (⋯ › Vincular con Zomatik): la fila de la NP no se toca
  const v = await vincular(sb, "formula", FORM_LIBRE, 10090020, PED)
  assert.equal(v.ok, true, v.error)
  assert.equal(sb.db.zomatik_np[0].estado, "error")
  // 3) Al terminar, el cartel reintenta ("Generar NP ahora"): queda ok, sin otro mail
  const r = await S.procesarNp({ usuario: "Juan Oreguy", pedidoId: PED, inicio: Date.now(), sb, dep })
  assert.equal(sb.db.zomatik_np[0].estado, "ok", sb.db.zomatik_np[0].mensaje)
  assert.equal(r.hechas[0].numero, "NP 0001-00001176")
  assert.equal(errores.length, 1, "no hay un segundo mail")
  const quePaso = sb.db.activity_log.filter((x) => x.entity === "zomatik_np" && x.entity_id === PED).map((x) => x.details["Qué pasó"])
  assert.ok(quePaso.some((x) => /^Vinculó la fórmula «H21-620-10 \(CAN\)»/.test(x)))
  assert.ok(quePaso.includes("NP generada en Zomatik: NP 0001-00001176"))
})

// ── NP anulada que nunca llegó a Zomatik (10/11, A.A. ARQUITECTURA y SANTA RITA) ──
// En modo aviso se despacha con la NP pendiente. Si después se anula (rehacer, cancelar, revisar → otra), contra ella
// no se remitió nada: su uso queda con foto 0 y todo lo despachado del pedido es de la NP nueva.
const usoDe = (sb, npId) => sb.db.zomatik_np_uso.find((u) => u.np_id === npId)

test("anulada sin número (rehacer): el uso queda con foto 0 y la NP nueva ve todo lo despachado (caso A.A.: 6 → 7 m³)", async () => {
  const t = tablas(true, { zomatik_np: [npPendiente({ estado: "error", m3: 6, mensaje: "Falta el tipo de remito (R o X)" })] })
  Object.assign(t.scheduled_dispatches[0], { quantity_m3: 7, dispatched_m3: 3, status: "in_progress" }) // 3 m³ en modo aviso y el pedido pasa a 7
  const sb = baseFalsa(t)
  const r = await S.sincronizarPedido(PED, "Titan", null, sb)
  assert.equal(r.anuladas, 1)
  assert.equal(r.creadas, 1)
  assert.equal(sb.db.zomatik_np[0].estado, "anulada")
  const viejo = usoDe(sb, "np-1")
  assert.equal(viejo.activo, false)
  assert.equal(viejo.despachado_fijo, 0, "contra una NP que nunca existió no se remitió nada")
  assert.equal(viejo.motivo, "NP anulada")
  const np2 = sb.db.zomatik_np.find((x) => x.id !== "np-1")
  assert.equal(Number(np2.m3), 7)
  Object.assign(np2, { estado: "ok", numero: "NP2 0001-00002099", zomatik_codigo: 157800 }) // el robot la generó
  Object.assign(sb.db.scheduled_dispatches[0], { dispatched_m3: 7, status: "completed" })
  const s = await S.saldosDe(sb, sb.db.zomatik_np)
  assert.equal(s.get(np2.id).comprometido, 7, "la NP nueva ve los 7 m³ despachados")
  assert.equal(s.get(np2.id).libre, 0, "sin saldo falso")
  assert.equal(s.get("np-1").comprometido, 0)
  const desp = N.despachadoPorUso(sb.db.zomatik_np_uso.filter((u) => u.scheduled_dispatch_id === PED), 7)
  assert.equal(desp.get(usoDe(sb, np2.id).id), 7)
  // Ya no está en "NP con saldo"
  assert.equal((await S.npsConSaldo({ sb })).length, 0)
})

test("anulada sin número dos veces (caso SANTA RITA): 40 → 40 → 26,5 con 24 despachados en el medio, la última ve los 26,5", async () => {
  const t = tablas(true, { zomatik_np: [npPendiente({ estado: "error", m3: 40 })] })
  Object.assign(t.scheduled_dispatches[0], { quantity_m3: 40, dispatched_m3: 24, status: "in_progress", formula_id: "f2" }) // cambió la fórmula: se rehace
  t.formulas.push({ id: "f2", code: "H8", zomatik_articulo_codigo: null, zomatik_articulo_nombre: null })
  const sb = baseFalsa(t)
  await S.sincronizarPedido(PED, "Titan", null, sb)
  const np2 = sb.db.zomatik_np.find((x) => x.id !== "np-1")
  np2.estado = "error" // fórmula sin vincular
  Object.assign(sb.db.scheduled_dispatches[0], { quantity_m3: 26.5, dispatched_m3: 26.5, status: "completed" })
  // completado: no se rehace; el pedido se vuelve a abrir con 26,5 y se rehace
  sb.db.scheduled_dispatches[0].status = "in_progress"
  await S.sincronizarPedido(PED, "Titan", null, sb)
  for (const id of ["np-1", np2.id]) {
    assert.equal(sb.db.zomatik_np.find((x) => x.id === id).estado, "anulada")
    assert.equal(usoDe(sb, id).despachado_fijo, 0)
  }
  const np3 = sb.db.zomatik_np.find((x) => !["np-1", np2.id].includes(x.id))
  assert.equal(Number(np3.m3), 26.5)
  Object.assign(np3, { estado: "ok", numero: "NP 0001-00002110", zomatik_codigo: 157900 })
  sb.db.scheduled_dispatches[0].status = "completed"
  const s = await S.saldosDe(sb, [np3])
  assert.equal(s.get(np3.id).comprometido, 26.5)
  assert.equal(s.get(np3.id).libre, 0)
})

test("NP en Zomatik (con número) que el pedido deja de usar: la foto de lo despachado queda como siempre", async () => {
  const t = tablas(true, { zomatik_np: [npOk({ m3: 10 })] })
  Object.assign(t.scheduled_dispatches[0], { quantity_m3: 10, dispatched_m3: 3, status: "in_progress", formula_id: "f2" })
  t.formulas.push({ id: "f2", code: "H30", zomatik_articulo_codigo: 10090027, zomatik_articulo_nombre: "H30-620-10 C (CAN)" })
  const sb = baseFalsa(t)
  const r = await S.sincronizarPedido(PED, "Juan", null, sb)
  assert.equal(r.desvinculadas, 1)
  assert.equal(sb.db.zomatik_np[0].estado, "ok")
  assert.equal(usoDe(sb, "np-1").despachado_fijo, 3, "lo despachado contra la NP grabada")
})

test("revisar → 'se genera otra' de una NP sin número: su uso queda con foto 0 y la nueva ve todo lo despachado", async () => {
  const t = tablas(true, { zomatik_np: [npPendiente({ estado: "revisar", paso: "grabar_cortado" })] })
  Object.assign(t.scheduled_dispatches[0], { dispatched_m3: 3, status: "in_progress" })
  const sb = baseFalsa(t)
  const r = await S.revisarNp("np-1", "otra", "Bautista", sb)
  assert.equal(r.ok, true)
  assert.equal(sb.db.zomatik_np[0].estado, "anulada")
  assert.equal(usoDe(sb, "np-1").activo, false)
  assert.equal(usoDe(sb, "np-1").despachado_fijo, 0)
  const np2 = sb.db.zomatik_np.find((x) => x.id !== "np-1")
  assert.equal(Number(np2.m3), 8)
  Object.assign(np2, { estado: "ok", numero: "NP 0001-00001180", zomatik_codigo: 157810 })
  Object.assign(sb.db.scheduled_dispatches[0], { dispatched_m3: 8, status: "completed" })
  const s = await S.saldosDe(sb, [np2])
  assert.equal(s.get(np2.id).comprometido, 8)
  assert.equal(s.get(np2.id).libre, 0)
})

test("revisar → 'se genera otra' de una NP con número: el uso queda inactivo con lo REMITIDO por el sistema (no el reparto)", async () => {
  const rem = (id, m3, extra) => ({ id, np_id: "np-1", scheduled_dispatch_id: PED, m3, estado: "ok", remito_estado: "ok", paso: "ok", ...extra })
  const t = tablas(true, {
    zomatik_np: [npPendiente({ estado: "revisar", numero: "NP 0001-00001176", zomatik_codigo: 157704 })],
    zomatik_remitos: [
      rem("r1", 3), // grabado: cuenta
      rem("r2", 1, { estado: "revisar", remito_estado: "revisar", paso: "grabar_remito" }), // cortado en Grabar: puede estar, cuenta
      rem("r3", 2, { estado: "revisar", remito_estado: "revisar", paso: "formulario_remito" }), // no llegó a Grabar: no cuenta
      rem("r4", 5, { estado: "anulado", remito_estado: "ok" }), // anulado: no cuenta
      rem("r5", 4, { estado: "pendiente", remito_estado: "pendiente", paso: null }), // pendiente: no cuenta
      rem("r6", 7, { scheduled_dispatch_id: "otro-pedido" }), // de otro pedido: no cuenta
      rem("r7", 6, { np_id: "otra-np" }), // de otra NP: no cuenta
    ],
  })
  Object.assign(t.scheduled_dispatches[0], { dispatched_m3: 8, status: "in_progress" }) // el reparto le daría 8
  const sb = baseFalsa(t)
  const r = await S.revisarNp("np-1", "otra", "Bautista", sb)
  assert.equal(r.ok, true)
  assert.equal(usoDe(sb, "np-1").activo, false)
  assert.equal(usoDe(sb, "np-1").despachado_fijo, 4)
})

test("el pedido se cancela mientras la NP espera al robot: se anula y su uso queda con foto 0", async () => {
  const t = tablas(true, { zomatik_np: [npPendiente()] })
  Object.assign(t.scheduled_dispatches[0], { dispatched_m3: 2, status: "cancelled" })
  const sb = baseFalsa(t)
  const { dep, llamadas } = depFalsas({})
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  assert.equal(sb.db.zomatik_np[0].estado, "anulada")
  assert.equal(llamadas.navegador, 0, "no se abrió Zomatik")
  assert.equal(usoDe(sb, "np-1").activo, false)
  assert.equal(usoDe(sb, "np-1").despachado_fijo, 0)
})

test("autocorrección: un uso activo colgado de una NP anulada se suelta al sincronizar (sin número 0; con número, lo remitido)", async () => {
  const t = tablas(true, {
    zomatik_np: [
      npPendiente({ estado: "anulada", m3: 6 }),
      npPendiente({ id: "np-2", n: 2, marca: N.marcaNp(PED, 2), estado: "anulada", numero: "NP 0001-00001190", zomatik_codigo: 157750, m3: 4, created_at: "2026-10-22T12:00:01.000Z" }),
    ],
    zomatik_remitos: [{ id: "r1", np_id: "np-2", scheduled_dispatch_id: PED, m3: 2.5, estado: "ok", remito_estado: "ok", paso: "ok" }],
  })
  Object.assign(t.scheduled_dispatches[0], { quantity_m3: 10, dispatched_m3: 9, status: "in_progress" })
  const sb = baseFalsa(t)
  assert.equal(sb.db.zomatik_np_uso.filter((u) => u.activo).length, 2, "los dos usos colgados (activos)")
  const r = await S.sincronizarPedido(PED, "Juan", null, sb)
  assert.equal(usoDe(sb, "np-1").activo, false)
  assert.equal(usoDe(sb, "np-1").despachado_fijo, 0)
  assert.equal(usoDe(sb, "np-2").activo, false)
  assert.equal(usoDe(sb, "np-2").despachado_fijo, 2.5)
  assert.equal(r.creadas, 1)
  const np3 = sb.db.zomatik_np.find((x) => !["np-1", "np-2"].includes(x.id))
  assert.equal(Number(np3.m3), 10)
  const avisos = () => sb.db.activity_log.filter((x) => /estaba anulada y el pedido la seguía usando/.test(x.details?.["Qué pasó"] || ""))
  assert.equal(avisos().length, 2)
  // Otra vez: ya no hay nada colgado, no se repite
  await S.sincronizarPedido(PED, "Juan", null, sb)
  assert.equal(avisos().length, 2)
})

test("anular: una NP que el robot cortó en Grabar en el medio no se anula (puede estar en Zomatik) y no se crea otra", async () => {
  for (const paso of ["grabar", "verificar", "grabar_cortado", "buscar_marca"]) {
    const t = tablas(true, { zomatik_np: [npPendiente({ estado: "error", m3: 6 })] })
    t.scheduled_dispatches[0].quantity_m3 = 7 // se rehace
    const sb = baseFalsa(t, {
      // Entre que se planeó (paso nulo) y el update, el robot llegó a Grabar y se cortó
      antesDeUpdate: (tabla, vals, db) => { if (tabla === "zomatik_np" && vals.estado === "anulada") Object.assign(db.zomatik_np[0], { estado: "pendiente", paso }) },
    })
    const r = await S.sincronizarPedido(PED, "Juan", null, sb)
    assert.equal(r.anuladas, 0, paso)
    assert.equal(r.creadas, 0, paso)
    assert.equal(sb.db.zomatik_np[0].estado, "pendiente", paso)
    assert.equal(usoDe(sb, "np-1").activo, true, paso)
  }
  // Sin paso (nulo) o con un paso de antes de Grabar, sí se anula
  for (const paso of [null, "inicio"]) {
    const t = tablas(true, { zomatik_np: [npPendiente({ estado: "error", m3: 6, paso })] })
    t.scheduled_dispatches[0].quantity_m3 = 7
    const sb = baseFalsa(t)
    const r = await S.sincronizarPedido(PED, "Juan", null, sb)
    assert.equal(r.anuladas, 1, String(paso))
    assert.equal(r.creadas, 1, String(paso))
  }
})

test("cancelado con la NP cortada en Grabar: no se anula; va a 'revisar' (al sincronizar y con el robot)", async () => {
  const t = tablas(true, { zomatik_np: [npPendiente({ paso: "grabar_cortado" })] })
  t.scheduled_dispatches[0].status = "cancelled"
  const sb = baseFalsa(t, { antesDeUpdate: (tabla, vals) => assert.ok(!(tabla === "zomatik_np" && vals.estado === "anulada"), "nunca se anula") })
  await S.sincronizarPedido(PED, "Juan", null, sb)
  assert.equal(sb.db.zomatik_np[0].estado, "revisar")
  // Por el robot (la carrera: el pedido se canceló sin sincronizar)
  const t2 = tablas(true, { zomatik_np: [npPendiente({ paso: "grabar" })] })
  t2.scheduled_dispatches[0].status = "cancelled"
  const sb2 = baseFalsa(t2)
  const { dep, llamadas } = depFalsas({})
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb: sb2, dep })
  assert.equal(sb2.db.zomatik_np[0].estado, "revisar")
  assert.equal(llamadas.navegador, 0)
  assert.equal(usoDe(sb2, "np-1").activo, true, "el uso no se toca: puede estar en Zomatik")
})


// ---------------------------------------------------------------------------
// Control de NP eliminadas a mano en Zomatik (pasada de la noche, solo lectura)
// ---------------------------------------------------------------------------

/**
 * Zomatik simulado: el listado de pedidos de REBUCRET con estas filas [codigo, numero]. bus_numero filtra "contiene";
 * cualquier otro filtro con valor (fechas, Pendientes, depósito) no deja pasar nada. `ignoraNumero`: devuelve todo.
 * `exacta`: lo que devuelve la búsqueda por un número completo (si no, filtra igual que el bloque).
 */
function navListado(filas, { suc = "18", falla = null, buscador = fx("listado-buscador.html"), ignoraNumero = false, exacta = null } = {}) {
  const pedidos = []
  const cuerpos = []
  const resp = (html) => ({ status: 200, location: null, html })
  const fila = ([codigo, numero]) => `<tr><td class="itemlistado"><a href="modificar_pedidos.php?codigo=${codigo}">2026-11-01</a></td><td class="itemlistado"><a href="modificar_pedidos.php?codigo=${codigo}">${numero}</a></td><td class="itemlistado"><a href="modificar_pedidos.php?codigo=${codigo}">CLIENTE</a></td><td class="itemlistado">$ 176.500</td><td class="itemlistado"><b>PEN</b></td></tr>`
  const nav = {
    filas,
    async sucursal() { return true },
    async get(ruta) {
      pedidos.push(["GET", ruta])
      if (falla) throw falla
      if (/^listado_pedidos\.php$/.test(ruta)) return resp(buscador)
      throw new Error(`ruta no simulada: GET ${ruta}`)
    },
    async post(ruta, cuerpo) {
      pedidos.push(["POST", ruta])
      if (!/^listado_pedidos\.php\?enviado=1$/.test(ruta)) throw new Error(`ruta no simulada: POST ${ruta}`)
      const q = new URLSearchParams(Buffer.from(cuerpo).toString("latin1"))
      cuerpos.push(q)
      const busca = q.get("bus_numero") || ""
      const otros = [...q.entries()].some(([k, v]) => /^bus_/.test(k) && !["bus_numero", "bus_sucursal"].includes(k) && v && v !== "0")
      let suyas = otros ? [] : ignoraNumero ? nav.filas : nav.filas.filter(([, n]) => N.numeroNormalizado(n).includes(busca))
      if (exacta && busca.length === 13) suyas = exacta
      return resp(`<form method="post" action="" name="frm_selsuc"><select name="selsuc"><option value="${suc}" selected>S</option></select></form><table><tr><td>Fecha</td></tr>${suyas.map(fila).join("")}</table>`)
    },
  }
  return { nav, pedidos, cuerpos }
}

const hace = (dias) => new Date(Date.now() - dias * 86_400_000).toISOString().slice(0, 10)
const npEnZ = (extra = {}) => npPendiente({ estado: "ok", numero: "NP2 0001-00002095", zomatik_codigo: 157800, sucursal: "18", paso: "autorizada", fecha: hace(5), proximo_intento: null, ...extra })
/** Las vecinas de la serie que siguen en Zomatik (la 2095 no). */
const VECINAS = [[157799, "NP2 0001-00002094"], [157801, "NP2 0001-00002096"]]
const LLAVE_CONTROL = { clave: "np_control_eliminadas", valor: "1" }
/** Tablas con la llave del control prendida. */
const tablasCtl = (nps, extra = {}) => {
  const t = tablas(true, { zomatik_np: [].concat(nps), integraciones: [{ ...LLAVE_CONTROL }], ...extra })
  t.scheduled_dispatches[0].scheduled_arrival_time = `${hace(5)}T15:00:00.000Z` // el mismo día de la NP
  return t
}
const depControl = (nav, { falla = 0 } = {}) => {
  const mails = []
  let fallan = falla
  return { mails, dep: { navegador: async () => nav, avisarError: async (_sb, titulo, lineas) => { mails.push({ titulo, lineas }); if (fallan > 0) { fallan--; return { enviado: false, motivo: "Resend respondió 500" } } return { enviado: true } } } }
}
/** Pasa el tiempo: las lecturas anteriores quedan de otra pasada. */
const otraPasada = (sb) => sb.db.activity_log.forEach((x) => { x.created_at = new Date(Date.parse(x.created_at) - S.ENTRE_LECTURAS_MS - 60_000).toISOString() })
const controles = (sb) => sb.db.activity_log.filter((x) => x.details?.Control === S.CONTROL_ELIMINADA).map((x) => x.details.Lectura)
const controlar = (sb, dep, inicio = Date.now()) => S.controlarNpEliminadas("sistema (control de NP)", { inicio, sb, dep })
/** Dos pasadas en noches distintas. */
const dosPasadas = async (sb, dep) => { const a = await controlar(sb, dep); otraPasada(sb); const b = await controlar(sb, dep); return [a, b] }

test("control de NP eliminadas: sin la fila de la llave en integraciones no hace nada (arranca apagado)", async () => {
  const sb = baseFalsa(tablas(true, { zomatik_np: [npEnZ()] }))
  let abrio = 0
  const r = await controlar(sb, { navegador: async () => { abrio++; return navListado(VECINAS).nav } })
  assert.equal(r.apagado, true)
  assert.equal(abrio, 0)
  assert.deepEqual(controles(sb), [])
})

test("NP eliminada con el pedido completo: 1.ª lectura sospechosa, en otra pasada se anula, el uso queda con lo remitido y sin mail", async () => {
  const t = tablasCtl(npEnZ(), { zomatik_remitos: [{ id: "r1", np_id: "np-1", scheduled_dispatch_id: PED, m3: 3, estado: "ok", remito_estado: "ok", paso: "ok" }] })
  Object.assign(t.scheduled_dispatches[0], { status: "completed", dispatched_m3: 8 })
  const sb = baseFalsa(t)
  const { nav, pedidos } = navListado(VECINAS)
  const { dep, mails } = depControl(nav)
  const a = await controlar(sb, dep)
  assert.equal(a.sospechosas, 1)
  assert.equal(sb.db.zomatik_np[0].estado, "ok", "una sola lectura no alcanza")
  // La misma pasada repetida (o un reintento al rato): no confirma
  await controlar(sb, dep)
  assert.equal(sb.db.zomatik_np[0].estado, "ok")
  assert.deepEqual(controles(sb), ["sospecha"])
  otraPasada(sb)
  const b = await controlar(sb, dep)
  assert.equal(b.anuladas, 1)
  const np = sb.db.zomatik_np[0]
  assert.equal(np.estado, "anulada")
  assert.match(np.mensaje, /^Eliminada en Zomatik \(detectado el \d{2}\/\d{2}\)$/)
  assert.equal(np.mensaje, S.msjEliminadaAnulada(N.hoyAR()))
  assert.equal(usoDe(sb, "np-1").activo, false)
  assert.equal(usoDe(sb, "np-1").despachado_fijo, 3, "lo remitido de verdad, no el reparto (8)")
  assert.deepEqual(controles(sb), ["sospecha", "anulada"])
  assert.equal(mails.length, 0)
  // Solo lectura: la sucursal y el listado de pedidos, nada más
  assert.ok(pedidos.length > 0)
  for (const [m, ruta] of pedidos) assert.ok(W.rutaPermitida(ruta, m), `${m} ${ruta}`)
  assert.equal(sb.db.integraciones.filter((x) => x.clave === "zomatik_robot").length, 0, "el turno se soltó")
})

test("NP eliminada con el pedido activo: 'revisar' (no se anula ni se genera otra) y un solo mail a Bautista", async () => {
  const sb = baseFalsa(tablasCtl(npEnZ()))
  const { nav } = navListado(VECINAS)
  const { dep, mails } = depControl(nav)
  const [, r] = await dosPasadas(sb, dep)
  assert.equal(r.revisar, 1)
  assert.equal(r.avisos, 1)
  const np = sb.db.zomatik_np[0]
  assert.equal(np.estado, "revisar")
  assert.equal(np.mensaje, "La NP fue eliminada en Zomatik: ¿la hicieron a mano? Revisá antes de generar otra")
  assert.equal(usoDe(sb, "np-1").activo, true, "el pedido la sigue usando")
  assert.equal(mails.length, 1)
  assert.match(mails[0].titulo, /NP2 0001-00002095/)
  // El pedido no genera otra NP sola
  const s = await S.sincronizarPedido(PED, "sistema", null, sb)
  assert.equal(s.creadas, 0)
  assert.equal(sb.db.zomatik_np.length, 1)
  // Otra pasada con la NP en "revisar": no hay otro mail
  await controlar(sb, dep)
  assert.equal(mails.length, 1)
  // Si alguien la deja "buena" otra vez y sigue sin estar: vuelve a "revisar" sin otro mail
  sb.db.zomatik_np[0].estado = "ok"
  await dosPasadas(sb, dep)
  assert.equal(sb.db.zomatik_np[0].estado, "revisar")
  assert.equal(mails.length, 1, "uno solo por NP")
})

test("si el mail de 'revisar' no sale, se reintenta en la pasada siguiente (lo que salió se ve en Actividad)", async () => {
  const sb = baseFalsa(tablasCtl(npEnZ()))
  const { nav } = navListado(VECINAS)
  const { dep, mails } = depControl(nav, { falla: 1 })
  const [, r] = await dosPasadas(sb, dep)
  assert.equal(r.revisar, 1)
  assert.equal(r.avisos, 0)
  assert.equal(mails.length, 1)
  const avisos = () => sb.db.activity_log.filter((x) => x.details?.Lectura === "aviso").map((x) => x.details.Avisado)
  assert.deepEqual(avisos(), ["no"])
  const r2 = await controlar(sb, dep)
  assert.equal(r2.avisos, 1)
  assert.equal(mails.length, 2)
  assert.deepEqual(avisos(), ["no", "sí"])
  await controlar(sb, dep)
  assert.equal(mails.length, 2, "ya salió: no se repite")
})

test("NP con saldo cerrado: con un pedido activo que la usa va a 'revisar'; sin pedido activo, se anula", async () => {
  const sb = baseFalsa(tablasCtl(npEnZ({ saldo_decision: "cerrada" })))
  const { nav } = navListado(VECINAS)
  await dosPasadas(sb, depControl(nav).dep)
  assert.equal(sb.db.zomatik_np[0].estado, "revisar")
  const t = tablasCtl(npEnZ({ saldo_decision: "cerrada" }))
  t.scheduled_dispatches[0].status = "cancelled"
  const sb2 = baseFalsa(t)
  const { dep, mails } = depControl(navListado(VECINAS).nav)
  await dosPasadas(sb2, dep)
  assert.equal(sb2.db.zomatik_np[0].estado, "anulada")
  assert.equal(usoDe(sb2, "np-1").activo, false)
  assert.equal(mails.length, 0)
})

test("buscador precargado (fechas, Pendientes, depósito): todos los bus_* van en blanco salvo el número y la sucursal", async () => {
  const buscador = `<html><body><form method="post" action="" name="frm_selsuc"><select name="selsuc"><option value="18" selected>REBUCRET</option></select></form>
<form action="listado_pedidos.php?enviado=1" method="POST" name="formulario"><input type="hidden" name="nota_tabla" value="pedidos"><input type="hidden" name="exportar" value="0">
<input type="text" name="bus_numero" value=""><input type="text" name="bus_fechad" value="2026-11-01"><input type="text" name="bus_fechah" value="2026-11-12">
<select name="bus_pendrem"><option value="0">--Opiones--</option><option value="1" selected>Pendientes</option></select>
<select name="bus_deposito"><option value="">--</option><option value="116" selected>CANNING</option></select>
<select name="bus_sucursal"><option value="">--Sucursal--</option><option value="18">REBUCRET</option></select></form></body></html>`
  const sb = baseFalsa(tablasCtl(npEnZ()))
  const { nav, cuerpos } = navListado(VECINAS, { buscador })
  const r = await controlar(sb, depControl(nav).dep)
  assert.equal(r.sospechosas, 1, "con los filtros en blanco la búsqueda trae las vecinas")
  assert.ok(cuerpos.length >= 2)
  for (const q of cuerpos) {
    for (const k of ["bus_fechad", "bus_fechah", "bus_pendrem", "bus_deposito"]) assert.equal(q.get(k), "", k)
    assert.equal(q.get("bus_sucursal"), "18")
    assert.equal(q.get("nota_tabla"), "pedidos", "lo que no es bus_* queda como viene")
  }
  assert.deepEqual(cuerpos.map((q) => q.get("bus_numero")), ["0001-000020", "0001-00002095"])
})

test("listado ilegible (otra sucursal, sin NP de la serie, filtro ignorado, más de una página, sesión caída): no se concluye nada", async () => {
  const conPaginas = navListado(VECINAS).nav
  const post = conPaginas.post
  conPaginas.post = async (...a) => { const r = await post(...a); return { ...r, html: `${r.html}<a href="listado_pedidos.php?pagina=2">Siguiente</a>` } }
  const casos = [
    navListado(VECINAS, { suc: "17" }).nav, // el listado vino de RUTA 25
    navListado([]).nav, // la búsqueda no trae ninguna NP de esa serie
    navListado([[157799, "NP 0001-00002094"]]).nav, // trae del bloque pero de otro comprobante (NP, no NP2)
    navListado([...VECINAS, [150000, "NP2 0001-00001999"]], { ignoraNumero: true }).nav, // bus_numero se ignora: filas de otro bloque
    navListado(VECINAS, { exacta: [[157799, "NP2 0001-00002094"]] }).nav, // la búsqueda exacta trae otro número
    conPaginas,
    navListado(VECINAS, { falla: Object.assign(new Error("La sesión de Zomatik se cerró"), { codigo: "sesion_caida" }) }).nav,
  ]
  for (const nav of casos) {
    const sb = baseFalsa(tablasCtl(npEnZ()))
    const { dep, mails } = depControl(nav)
    const [a, b] = await dosPasadas(sb, dep)
    assert.equal(a.ilegibles + b.ilegibles, 2)
    assert.equal(sb.db.zomatik_np[0].estado, "ok")
    assert.deepEqual(controles(sb), [], "ni siquiera queda sospechosa")
    assert.equal(mails.length, 0)
  }
  // Sin navegador (no se pudo entrar): tampoco
  const sb = baseFalsa(tablasCtl(npEnZ()))
  const r = await controlar(sb, { navegador: async () => { throw Object.assign(new Error("Zomatik no respondió a tiempo"), { codigo: "sin_respuesta" }) } })
  assert.equal(r.ilegibles, 1)
  assert.equal(sb.db.zomatik_np[0].estado, "ok")
})

test("freno: si en una pasada faltan más de 2 NP no se marca ninguna y llega un mail de posible falla de lectura", async () => {
  const nps = ["2095", "2097", "2098"].map((n, i) => npEnZ({ id: `np-${i + 1}`, n: i + 1, marca: N.marcaNp(PED, i + 1), numero: `NP2 0001-0000${n}`, zomatik_codigo: 157900 + i }))
  const sb = baseFalsa(tablasCtl(nps))
  const { nav } = navListado(VECINAS)
  const { dep, mails } = depControl(nav)
  const [a, b] = await dosPasadas(sb, dep)
  assert.equal(a.freno, true)
  assert.equal(b.freno, true)
  assert.equal(a.ilegibles, 3)
  assert.deepEqual(controles(sb), [])
  assert.ok(sb.db.zomatik_np.every((x) => x.estado === "ok"))
  assert.equal(mails.length, 2)
  assert.match(mails[0].titulo, /posible falla de lectura/)
  assert.match(mails[0].lineas.join(" "), /NP2 0001-00002095.*NP2 0001-00002097.*NP2 0001-00002098/)
  // Con 2 que faltan, sí se marcan
  const sb2 = baseFalsa(tablasCtl(nps.slice(0, 2)))
  const r = await controlar(sb2, depControl(navListado(VECINAS).nav).dep)
  assert.equal(r.freno, undefined)
  assert.equal(r.sospechosas, 2)
})

test("3 noches seguidas con todo ilegible: un mail a Bautista, uno solo; una noche que lee bien vuelve a cero", async () => {
  const clave = S.CLAVE_CONTROL_ILEGIBLE
  const noches = [hace(2), hace(1)]
  const sb = baseFalsa(tablasCtl(npEnZ(), { integraciones: [{ ...LLAVE_CONTROL }, { clave, valor: JSON.stringify({ noches, avisado: false }) }] }))
  const ilegible = depControl(navListado(VECINAS, { suc: "17" }).nav)
  await controlar(sb, ilegible.dep)
  assert.equal(ilegible.mails.length, 1)
  assert.match(ilegible.mails[0].titulo, /no puede leer Zomatik/)
  assert.equal(JSON.parse(sb.db.integraciones.find((x) => x.clave === clave).valor).avisado, true)
  await controlar(sb, ilegible.dep)
  assert.equal(ilegible.mails.length, 1, "uno solo")
  // Lee bien: se borra la cuenta
  await controlar(sb, depControl(navListado(VECINAS).nav).dep)
  assert.equal(sb.db.integraciones.some((x) => x.clave === clave), false)
  // Con dos noches, todavía no
  const sb2 = baseFalsa(tablasCtl(npEnZ(), { integraciones: [{ ...LLAVE_CONTROL }, { clave, valor: JSON.stringify({ noches: [hace(1)], avisado: false }) }] }))
  const d2 = depControl(navListado(VECINAS, { suc: "17" }).nav)
  await controlar(sb2, d2.dep)
  assert.equal(d2.mails.length, 0)
  assert.deepEqual(JSON.parse(sb2.db.integraciones.find((x) => x.clave === clave).valor).noches, [hace(1), N.hoyAR()].sort())
})

test("tiempo: con menos de 25 s no se lee; las lecturas paran con 20 s de margen", async () => {
  const sb = baseFalsa(tablasCtl(npEnZ()))
  const { nav, pedidos } = navListado(VECINAS)
  const r = await controlar(sb, depControl(nav).dep, Date.now() - 31_000)
  assert.equal(r.sinTiempo, true)
  assert.equal(pedidos.length, 0)
  // El corte de las lecturas: `seguir` devuelve false con menos de 20 s
  let seguir = null
  const inicio = Date.now() - 29_000 // quedan 26 s: arranca
  const sb2 = baseFalsa(tablasCtl(npEnZ()))
  await S.controlarNpEliminadas("x", { inicio, sb: sb2, dep: { navegador: async () => nav, buscar: async (_n, _nps, o) => { seguir = o.seguir; return new Map() } } })
  const real = Date.now
  try {
    Date.now = () => inicio + 34_000 // quedan 21 s
    assert.equal(seguir(), true)
    Date.now = () => inicio + 35_500 // quedan 19,5 s
    assert.equal(seguir(), false)
  } finally {
    Date.now = real
  }
})

test("sospechosa que vuelve a aparecer: se cierra la sospecha y una nueva falta empieza de cero (no se anula)", async () => {
  const sb = baseFalsa(tablasCtl(npEnZ()))
  const { nav } = navListado(VECINAS)
  const { dep } = depControl(nav)
  await controlar(sb, dep) // sospecha
  otraPasada(sb)
  nav.filas = [...VECINAS, [157800, "NP2 0001-00002095"]]
  await controlar(sb, dep) // está: se cierra
  assert.deepEqual(controles(sb), ["sospecha", "aparece"])
  otraPasada(sb)
  nav.filas = VECINAS
  await controlar(sb, dep) // vuelve a faltar: sospecha nueva, no anulada
  assert.equal(sb.db.zomatik_np[0].estado, "ok")
  assert.deepEqual(controles(sb), ["sospecha", "aparece", "sospecha"])
  // La NP que aparece en el bloque no se busca otra vez por número; la que falta, sí (segunda mirada)
  const { nav: n2, pedidos } = navListado([...VECINAS, [157800, "NP2 0001-00002095"]])
  await controlar(baseFalsa(tablasCtl(npEnZ())), depControl(n2).dep)
  assert.equal(pedidos.filter(([m]) => m === "POST").length, 1)
})

test("solo NP 'ok' con número de REBUCRET de los últimos 60 días", async () => {
  const sb = baseFalsa(tablasCtl([
    npEnZ({ id: "np-1", fecha: hace(65) }), // vieja
    npEnZ({ id: "np-2", n: 2, marca: N.marcaNp(PED, 2), numero: "NP 0001-00007706", sucursal: "17" }), // RUTA 25
    npEnZ({ id: "np-3", n: 3, marca: N.marcaNp(PED, 3), estado: "revisar" }),
    npEnZ({ id: "np-4", n: 4, marca: N.marcaNp(PED, 4), numero: null }),
  ]))
  const { nav, pedidos } = navListado(VECINAS)
  const r = await controlar(sb, depControl(nav).dep)
  assert.equal(r.controladas, 0)
  assert.equal(pedidos.length, 0, "no se habló con Zomatik")
})


// ── Precio por m³ de la NP (docs/specs/2026-11-16-precio-en-programacion.md) ──
const GER = { id: "u-juan", name: "Juan Oreguy", tipo: "gerencial", permisos: {} }
const TITAN = { id: "u-titan", name: "Titan Concretus", tipo: "operario", permisos: { programacion: { ver: true, cargar: true } } }
const listasCopia = {
  zomatik_listas: [{ codigo: 10248, nombre: "0 - Lista OCTUBRE 2026", desde: "2026-10-28", estado: "Activo", leida_at: "2026-11-16T06:10:00.000Z" }, { codigo: 10247, nombre: "0 - Lista SEPTIEMBRE 26 en 1 (013)", desde: "2026-10-16", estado: "Invisible", leida_at: "2026-11-16T06:10:00.000Z" }],
  zomatik_lista_precios: [{ lista_codigo: 10248, articulo_codigo: 10090020, articulo_nombre: "H21-620-10 C (CAN)", precio: 176500 }],
}
const conPrecio = (extra = {}) => tablas(true, { ...listasCopia, zomatik_np_precio: [], ...extra })
const filaPrecioDe = (sb) => (sb.db.zomatik_np_precio || []).find((x) => x.scheduled_dispatch_id === PED) || null
const actividadPrecio = (sb) => sb.db.activity_log.filter((x) => x.entity === "zomatik_np").map((x) => x.details["Qué pasó"]).filter((t) => /precio/i.test(t))
/** El Zomatik simulado de la NP nueva, anotando el cuerpo de cada Grabar. */
function navConGrabados() {
  const nav = navNpNueva()
  const post = nav.post
  nav.grabados = []
  nav.post = async (ruta, cuerpo, tipo) => {
    if (/^grabar_pedidos/.test(ruta)) nav.grabados.push(Buffer.from(cuerpo).toString("latin1"))
    return post(ruta, cuerpo, tipo)
  }
  return nav
}
const costoGrabado = (cuerpo) => cuerpo.match(/name="costo5349423"\r\n\r\n([^\r]*)\r\n/)?.[1]

test("precio: con el permiso se guarda antes de crear la NP (lista y precio de lista) y queda en Actividad con montos", async () => {
  const sb = baseFalsa(conPrecio())
  const r = await S.sincronizarPedido(PED, "Juan Oreguy", { tipo: "nueva" }, sb, { precio: 170000, usuario: GER })
  assert.equal(r.creadas, 1)
  const f = filaPrecioDe(sb)
  assert.equal(f.precio_m3, 170000)
  assert.equal(f.origen, "manual")
  assert.equal(f.formula_id, "f1")
  assert.equal(f.lista_codigo, 10248)
  assert.equal(f.precio_lista_m3, 176500)
  assert.deepEqual(actividadPrecio(sb), ["Precio de la NP: $ 176.500 → $ 170.000 /m³ (lista 0 - Lista OCTUBRE 2026: $ 176.500)"])
  // el de la lista exacto = vacío; vaciarlo = vuelve a la lista
  await S.sincronizarPedido(PED, "Juan Oreguy", null, sb, { precio: 176500, usuario: GER })
  assert.equal(filaPrecioDe(sb).precio_m3, null)
  assert.equal(filaPrecioDe(sb).origen, null)
  assert.match(actividadPrecio(sb).at(-1), /^Precio de la NP: vuelve a la lista/)
})

test("precio: sin el permiso (Titan) o sin poder ajustar el pedido se ignora y el pedido se sincroniza igual", async () => {
  const sb = baseFalsa(conPrecio())
  const r = await S.sincronizarPedido(PED, "Titan Concretus", { tipo: "nueva" }, sb, { precio: 1, usuario: TITAN })
  assert.equal(r.creadas, 1)
  assert.equal(filaPrecioDe(sb), null)
  // Felipe con la casilla pero el pedido es de otro y no tiene programacion.editar
  const felipe = { name: "Felipe", tipo: "operario", permisos: { programacion: { ver: true, cargar: true }, precios_np: { editar: true } } }
  await S.sincronizarPedido(PED, "Felipe", null, sb, { precio: 170000, usuario: felipe })
  assert.equal(filaPrecioDe(sb), null)
  assert.deepEqual(actividadPrecio(sb), [])
})

test("precio: NP ok, generando o cortada en Grabar → bloqueado (no cambia, aviso sin montos); en error sin grabar sí cambia", async () => {
  for (const x of [{ estado: "ok", numero: "NP 0001-00001176" }, { estado: "generando", paso: "articulo" }, { estado: "pendiente", paso: "grabar_cortado" }]) {
    const sb = baseFalsa(conPrecio({ zomatik_np: [npPendiente(x)], zomatik_np_precio: [{ scheduled_dispatch_id: PED, precio_m3: 170000, origen: "manual", formula_id: "f1", lista_codigo: 10248, precio_lista_m3: 176500, proyecto_precio_m3: null }] }))
    const r = await S.sincronizarPedido(PED, "Juan Oreguy", null, sb, { precio: 150000, usuario: GER })
    assert.equal(filaPrecioDe(sb).precio_m3, 170000, x.estado)
    assert.ok(r.avisos.includes(N.MSJ_PRECIO_BLOQUEADO), x.estado)
    assert.ok(!r.avisos.some((a) => /\$|\d{3}\.\d{3}/.test(a)), "avisos sin montos")
    assert.deepEqual(actividadPrecio(sb), ["No se cambió el precio: la NP ya salió"])
  }
  const sb = baseFalsa(conPrecio({ zomatik_np: [npPendiente({ estado: "error", paso: "lista", mensaje: "Revisar las listas en Zomatik" })] }))
  await S.sincronizarPedido(PED, "Juan Oreguy", null, sb, { precio: 150000, usuario: GER })
  assert.equal(filaPrecioDe(sb).precio_m3, 150000)
})

test("precio: el pedido cambió de fórmula → el precio vuelve a la lista (aunque lo edite alguien sin el permiso)", async () => {
  const t = conPrecio({ zomatik_np_precio: [{ scheduled_dispatch_id: PED, precio_m3: 170000, origen: "manual", formula_id: "f-vieja", lista_codigo: 10248, precio_lista_m3: 176500, proyecto_precio_m3: null }] })
  const sb = baseFalsa(t)
  await S.sincronizarPedido(PED, "Titan Concretus", { tipo: "nueva" }, sb, { usuario: TITAN })
  const f = filaPrecioDe(sb)
  assert.equal(f.precio_m3, null)
  assert.equal(f.origen, null)
  assert.equal(f.formula_id, "f1")
  assert.deepEqual(actividadPrecio(sb), ["El pedido cambió de fórmula: el precio vuelve a la lista"])
})

test("precio: la primera NP ok congela el de la lista y la adicional sale con ese (aunque la lista cambie)", async () => {
  const sb = baseFalsa(conPrecio({ zomatik_np: [npPendiente()] }))
  const nav = navConGrabados()
  const { dep } = depFalsas(nav)
  dep.autorizar = async () => ({ estado: "autorizada", mensaje: null })
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  assert.equal(sb.db.zomatik_np[0].estado, "ok", sb.db.zomatik_np[0].mensaje)
  assert.equal(costoGrabado(nav.grabados[0]), "176500.000", "sin precio: el renglón de la lista, tal cual")
  assert.deepEqual([filaPrecioDe(sb).precio_m3, filaPrecioDe(sb).origen], [176500, "np"])
  const gen = sb.db.activity_log.find((x) => /^NP generada/.test(x.details["Qué pasó"]))
  assert.equal(gen.details.Precio, "$ 176.500/m³, de la lista")
  // el pedido se agranda: la NP adicional (otra marca) sale con el precio congelado
  sb.db.zomatik_np.push(npPendiente({ id: "np-2", n: 2, marca: N.marcaNp(PED, 2), es_adicional: true, m3: 4 }))
  const nav2 = navConGrabados()
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep: { ...depFalsas(nav2).dep, autorizar: dep.autorizar } })
  assert.equal(costoGrabado(nav2.grabados[0]), "176500", "con el precio congelado (conCosto)")
})

test("precio: puesto a mano, el robot lo manda; si Zomatik muestra otro costo queda ok, aviso a Bautista con montos y el manual no se pisa", async () => {
  const sb = baseFalsa(conPrecio({ zomatik_np: [npPendiente()], zomatik_np_precio: [{ scheduled_dispatch_id: PED, precio_m3: 170000, origen: "manual", formula_id: "f1", lista_codigo: 10248, precio_lista_m3: 176500, proyecto_precio_m3: null }] }))
  const nav = navConGrabados()
  const { dep } = depFalsas(nav)
  const errores = []
  dep.avisarError = async (_sb, titulo, lineas) => { errores.push({ titulo, lineas }); return { enviado: true } }
  dep.autorizar = async () => ({ estado: "autorizada", mensaje: null })
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  const np = sb.db.zomatik_np[0]
  assert.equal(costoGrabado(nav.grabados[0]), "170000")
  assert.equal(np.estado, "ok")
  assert.equal(np.mensaje, N.MSJ_PRECIO_DISTINTO) // la página simulada muestra 176500
  assert.ok(!/\$|170/.test(np.mensaje))
  assert.deepEqual([filaPrecioDe(sb).precio_m3, filaPrecioDe(sb).origen], [170000, "manual"])
  const otro = sb.db.activity_log.find((x) => x.details["Qué pasó"] === "La NP quedó con otro precio en Zomatik")
  assert.equal(otro.details.Mandado, "$ 170.000/m³")
  assert.equal(otro.details["En Zomatik"], "$ 176.500")
  assert.equal(errores.length, 1)
  assert.match(errores[0].lineas.join(" "), /\$ 170\.000.*\$ 176\.500/)
  assert.equal(sb.db.activity_log.find((x) => /^NP generada/.test(x.details["Qué pasó"])).details.Precio, "$ 170.000/m³, puesto a mano")
})

test("precio: nunca va a zomatik_np ni a lo que lee la pantalla de la NP (columnas, mensajes, avisos)", async () => {
  assert.ok(!/precio|costo/i.test(S.COLUMNAS_NP))
  const sb = baseFalsa(conPrecio())
  const r = await S.sincronizarPedido(PED, "Juan Oreguy", { tipo: "nueva" }, sb, { precio: 170000, usuario: GER })
  assert.ok(!/170000|precio/i.test(JSON.stringify(r)))
  assert.ok(!/170000|precio/i.test(JSON.stringify(sb.db.zomatik_np)))
  assert.ok(!/170000|precio/i.test(JSON.stringify(sb.db.scheduled_dispatches)))
})

test("precio: al elegir NP con saldo o proyecto sin tope, el puesto a mano se borra (el resto en NP nueva sale con la lista)", async () => {
  for (const eleccion of [{ tipo: "proyecto", proyecto_codigo: 576 }, { tipo: "proyecto", proyecto_codigo: 576, tope_m3: 5 }]) {
    const sb = baseFalsa(conPrecio({ zomatik_np_precio: [{ scheduled_dispatch_id: PED, precio_m3: 170000, origen: "manual", formula_id: "f1", lista_codigo: 10248, precio_lista_m3: 176500, proyecto_precio_m3: null }] }))
    await S.sincronizarPedido(PED, "Titan Concretus", eleccion, sb, { usuario: TITAN })
    const conTope = eleccion.tope_m3 !== undefined
    assert.equal(filaPrecioDe(sb).precio_m3, conTope ? 170000 : null, conTope ? "con tope el resto va con ese precio" : "sin tope se borra")
    if (!conTope) assert.match(actividadPrecio(sb).at(-1), /^Precio de la NP: vuelve a la lista/)
  }
  // con la NP nueva de esa fórmula ya en Zomatik no se toca (ni se anota cada pasada)
  const sb = baseFalsa(conPrecio({ zomatik_np: [npPendiente({ estado: "ok", numero: "NP 0001-00001176" })], zomatik_np_precio: [{ scheduled_dispatch_id: PED, precio_m3: 170000, origen: "manual", formula_id: "f1", lista_codigo: 10248, precio_lista_m3: 176500, proyecto_precio_m3: null }] }))
  await S.sincronizarPedido(PED, "Juan Oreguy", { tipo: "proyecto", proyecto_codigo: 576 }, sb, { usuario: GER })
  assert.equal(filaPrecioDe(sb).precio_m3, 170000)
  assert.deepEqual(actividadPrecio(sb), [])
})

test("precio: el R/X que manda la pantalla es el que usa el servidor para la lista (sin él, el del pedido)", async () => {
  const dos = { ...listasCopia, zomatik_listas: [{ codigo: 1, nombre: "Lista en 1", estado: "Activo" }, { codigo: 2, nombre: "Lista en 2", estado: "Activo" }], zomatik_lista_precios: [{ lista_codigo: 1, articulo_codigo: 10090020, precio: 100 }, { lista_codigo: 2, articulo_codigo: 10090020, precio: 200 }] }
  let sb = baseFalsa(conPrecio(dos))
  await S.sincronizarPedido(PED, "Juan Oreguy", { tipo: "nueva" }, sb, { precio: 150, usuario: GER, remito: "X" })
  assert.deepEqual([filaPrecioDe(sb).lista_codigo, filaPrecioDe(sb).precio_lista_m3], [2, 200])
  sb = baseFalsa(conPrecio(dos))
  await S.sincronizarPedido(PED, "Juan Oreguy", { tipo: "nueva" }, sb, { precio: 150, usuario: GER }) // remito_tipo_para → R
  assert.deepEqual([filaPrecioDe(sb).lista_codigo, filaPrecioDe(sb).precio_lista_m3], [1, 100])
  // la pantalla sin R/X y con dos listas distintas: el aviso del servidor
  const P = await import("../zomatik/precio-servidor.ts")
  const info = await P.precioParaPedido({ formulaId: "f1", remito: null }, baseFalsa(conPrecio(dos)))
  assert.equal(info.estado, "sin_lista")
  assert.equal(info.aviso, N.MSJ_LISTA_SIN_REMITO)
  assert.equal((await P.precioParaPedido({ formulaId: "f1", remito: "X" }, baseFalsa(conPrecio(dos)))).precio_lista, 200)
})

// ===========================================================================
// Editar la NP cuando el pedido cambia de m³ (docs/specs/2026-11-18-editar-np-al-cambiar-pedido.md, 5.1 y 9)
// ===========================================================================

/** Cordones: el pedido de 8 con su NP 0001-00001194 en Zomatik (autorizada) y la llave de la edición prendida. */
const cordones = ({ editar = true, m3 = 8, np = {}, extra = {} } = {}) => {
  const t = tablas(true, {
    zomatik_np: [npOk({ m3: 8, numero: "NP 0001-00001194", sucursal: "18", paso: "autorizada", ...np })],
    zomatik_np_ajustes: [], zomatik_remitos: [],
    ...extra,
  })
  t.zomatik_np_config[0].editar_activo = editar
  t.scheduled_dispatches[0].quantity_m3 = m3
  return baseFalsa(t)
}
const ediciones = (sb) => (sb.db.zomatik_np_ajustes || []).filter((x) => x.origen === "pedido")
const aM3 = (sb, m3) => { sb.db.scheduled_dispatches[0].quantity_m3 = m3 }

test("edición: 8 → 9 crea UNA edición 'pendiente' de la misma NP (espera 2 min), sin NP adicional y sin tocar todavía la reserva", async () => {
  const sb = cordones({ m3: 9 })
  const antes = Date.now()
  const r = await S.sincronizarPedido(PED, "Titan Concretus", null, sb)
  assert.deepEqual([r.creadas, r.editadas, r.edicion], [0, 1, { numero: "NP 0001-00001194", m3: 9 }])
  const [e] = ediciones(sb)
  assert.deepEqual([e.tipo, e.estado, e.m3_np, e.m3_objetivo, e.m3_uso_objetivo, e.np_id, e.scheduled_dispatch_id], ["editar", "pendiente", 8, 9, 9, "np-1", PED])
  assert.equal(e.marca, "Sistema Rebucret - pedido 1a2b3c4d - edicion NP 0001-00001194 - 1")
  const espera = Date.parse(e.proximo_intento) - antes
  assert.ok(espera >= 115_000 && espera <= 125_000, `espera ${espera}`)
  assert.equal(sb.db.zomatik_np.length, 1) // sin NP adicional
  assert.equal(sb.db.zomatik_np_uso[0].m3, 8) // la reserva cambia cuando Zomatik confirma
  assert.ok(sb.db.activity_log.some((x) => x.details?.["Qué pasó"] === "La NP 0001-00001194 pasa a 9 m³ en Zomatik (pendiente)"))
  // "NP con saldo" ve la edición en curso (no se muestra ni se reserva)
  assert.equal((await S.npsAjustandose(sb, ["np-1"])).has("np-1"), true)
})

test("edición: 8 → 9 → 10 antes de la pasada = una sola fila, con 10; una pasada sin cambios no posterga la espera", async () => {
  const sb = cordones({ m3: 9 })
  await S.sincronizarPedido(PED, "Titan", null, sb)
  aM3(sb, 10)
  const r = await S.sincronizarPedido(PED, "Titan", null, sb)
  assert.equal(r.editadas, 1)
  assert.deepEqual(ediciones(sb).map((x) => [x.estado, x.m3_objetivo, x.m3_uso_objetivo]), [["pendiente", 10, 10]])
  // la pasada de cada 10 min (sin cambios): no toca proximo_intento
  const vencido = new Date(Date.now() - 1000).toISOString()
  ediciones(sb)[0].proximo_intento = vencido
  const p = await S.sincronizarPedido(PED, "sistema (pasada de NP)", null, sb)
  assert.equal(p.editadas, 0)
  assert.equal(ediciones(sb)[0].proximo_intento, vencido)
  assert.equal(sb.db.zomatik_np.length, 1)
})

test("edición: vuelve a 8 antes de que la tome el robot → 'anulado' (Zomatik no se abre); pedido cancelado → 'anulado'", async () => {
  const sb = cordones({ m3: 9 })
  await S.sincronizarPedido(PED, "Titan", null, sb)
  aM3(sb, 8)
  await S.sincronizarPedido(PED, "Titan", null, sb)
  assert.deepEqual(ediciones(sb).map((x) => [x.estado, x.mensaje]), [["anulado", "El pedido ya no necesita este cambio."]])
  // vuelve a 9: nace otra (k = 2)
  aM3(sb, 9)
  await S.sincronizarPedido(PED, "Titan", null, sb)
  assert.equal(ediciones(sb)[1].marca, "Sistema Rebucret - pedido 1a2b3c4d - edicion NP 0001-00001194 - 2")
  sb.db.scheduled_dispatches[0].status = "cancelled"
  await S.sincronizarPedido(PED, "Titan", null, sb)
  assert.deepEqual(ediciones(sb)[1].estado, "anulado")
  assert.equal(ediciones(sb)[1].mensaje, "El pedido se canceló.")
})

test("edición: una fija (el robot la está grabando, cortada o para revisar) no se cambia ni se anula; el pedido que pide más espera", async () => {
  for (const fija of [{ estado: "generando", paso: "grabar_np" }, { estado: "pendiente", paso: "grabar_np" }, { estado: "revisar", paso: "verificar_np" }]) {
    const sb = cordones({ m3: 9 })
    await S.sincronizarPedido(PED, "Titan", null, sb)
    Object.assign(ediciones(sb)[0], fija)
    aM3(sb, 10)
    const r = await S.sincronizarPedido(PED, "Titan", null, sb)
    assert.deepEqual([r.editadas, ediciones(sb).length, ediciones(sb)[0].m3_objetivo, ediciones(sb)[0].estado], [0, 1, 9, fija.estado], JSON.stringify(fija))
    assert.equal(sb.db.zomatik_np.length, 1) // sin NP adicional
    assert.ok(r.avisos.includes("La NP se está actualizando: el cambio a 10 m³ va después."))
    sb.db.scheduled_dispatches[0].status = "cancelled"
    await S.sincronizarPedido(PED, "Titan", null, sb)
    assert.equal(ediciones(sb)[0].estado, fija.estado)
  }
})

test("edición: llave apagada → NP adicional como hoy y ninguna fila 'pedido'", async () => {
  const sb = cordones({ m3: 9, editar: false })
  const r = await S.sincronizarPedido(PED, "Titan", null, sb)
  assert.deepEqual([r.creadas, r.editadas], [1, 0])
  assert.equal(sb.db.zomatik_np[1].es_adicional, true)
  assert.equal(sb.db.zomatik_np[1].m3, 1)
  assert.equal(ediciones(sb).length, 0)
  // sin la columna en la config (42703): la edición queda apagada, lo demás como siempre
  const sin = cordones({ m3: 9 })
  delete sin.db.zomatik_np_config[0].editar_activo // la columna no existe
  const from = sin.from
  sin.from = (t) => {
    const q = from(t)
    if (t !== "zomatik_np_config") return q
    const select = q.select.bind(q)
    q.select = (c) => (/editar_activo/.test(String(c)) ? { then: (ok) => Promise.resolve({ data: null, error: { code: "42703", message: "column zomatik_np_config.editar_activo does not exist" } }).then(ok) } : select(c))
    return q
  }
  const r2 = await S.sincronizarPedido(PED, "Titan", null, sin)
  assert.deepEqual([r2.activo, r2.creadas, r2.editadas], [true, 1, 0])
})

test("edición: NP con factura conocida, traída o compartida con otro pedido activo → NP adicional (como hoy)", async () => {
  const conFactura = cordones({ m3: 9, extra: { zomatik_np_ajustes: [{ id: "x", np_id: "np-1", scheduled_dispatch_id: PED, origen: "pedido", estado: "nada", tipo: "adicional", con_factura: true, marca: "m", created_at: "2026-11-18T10:00:00Z" }] } })
  assert.deepEqual([(await S.sincronizarPedido(PED, "Titan", null, conFactura)).creadas, ediciones(conFactura).length], [1, 1])
  const traida = cordones({ m3: 9, np: { marca: "Traida de Zomatik - NP 0001-00001194" } })
  assert.deepEqual([(await S.sincronizarPedido(PED, "Titan", null, traida)).creadas, ediciones(traida).length], [1, 0])
  const OTRO = "9f9f9f9f-0000-4000-8000-000000000002"
  const compartida = cordones({ m3: 9, np: { m3: 20 } })
  compartida.db.zomatik_np_uso[0].m3 = 8
  compartida.db.zomatik_np_uso.push({ id: "uso-9", np_id: "np-1", scheduled_dispatch_id: OTRO, m3: 12, activo: true, motivo: null, created_at: "2026-10-22T13:00:00.000Z" })
  compartida.db.scheduled_dispatches.push({ ...compartida.db.scheduled_dispatches[0], id: OTRO, quantity_m3: 12 })
  const rc = await S.sincronizarPedido(PED, "Titan", null, compartida)
  assert.deepEqual([rc.creadas, ediciones(compartida).length], [1, 0])
})

test("edición: dos procesos crean la edición de la misma NP a la vez → 23505, se relee y se actualiza la que quedó (una sola)", async () => {
  const sb = cordones({ m3: 9 })
  const from = sb.from
  let primera = true
  sb.from = (t) => {
    const q = from(t)
    if (t === "zomatik_np_ajustes") {
      const insert = q.insert.bind(q)
      q.insert = (v) => {
        if (primera) {
          primera = false
          // el otro proceso la creó recién (con lo que veía él)
          sb.db.zomatik_np_ajustes.push({ ...v, id: "otra", marca: "Sistema Rebucret - pedido 1a2b3c4d - edicion NP 0001-00001194 - 1", m3_objetivo: 8.5, m3_uso_objetivo: 8.5, intentos: 0, paso: null, aplicado_at: null, created_at: new Date().toISOString() })
        }
        return insert(v)
      }
    }
    return q
  }
  const r = await S.sincronizarPedido(PED, "Titan", null, sb)
  assert.equal(r.editadas, 1)
  assert.deepEqual(ediciones(sb).map((x) => [x.id, x.estado, x.m3_objetivo]), [["otra", "pendiente", 9]])
})

test("edición: 9 → 6 sin despachos → editar a 6 (sin saldo); con 7 despachados → la NP queda en 7", async () => {
  const sb = cordones({ m3: 6, np: { m3: 9 } })
  sb.db.zomatik_np_uso[0].m3 = 9
  await S.sincronizarPedido(PED, "Titan", null, sb)
  assert.deepEqual(ediciones(sb).map((x) => [x.m3_np, x.m3_objetivo, x.m3_uso_objetivo]), [[9, 6, 6]])
  assert.equal(sb.db.zomatik_np_uso[0].m3, 9) // la reserva no baja hasta que Zomatik confirma
  const d = cordones({ m3: 6, np: { m3: 9 } })
  d.db.zomatik_np_uso[0].m3 = 9
  d.db.scheduled_dispatches[0].dispatched_m3 = 7
  await S.sincronizarPedido(PED, "Titan", null, d)
  assert.deepEqual(ediciones(d).map((x) => [x.m3_objetivo, x.m3_uso_objetivo]), [[7, 6]])
})

test("vaciar sin poder (I-2): zomatik_np.mensaje SIN montos; el total va a Actividad y al mail", async () => {
  const resp = (html, status = 200, location = null) => ({ status, location, html })
  const lst = (suc, html) => resp(`<form method="post" action="" name="frm_selsuc"><select name="selsuc"><option value="${suc}" selected>S</option></select></form>${html}`)
  const fila = `<table><tr height="20"><td class="itemlistado"><a href="modificar_pedidos.php?codigo=157704">2026-10-28</a></td><td class="itemlistado"><a href="modificar_pedidos.php?codigo=157704">NP 0001-00001176</a></td><td class="itemlistado"><a href="modificar_pedidos.php?codigo=157704">OBRA PROPIA</a></td><td class="itemlistado" align="right"><a href="modificar_pedidos.php?codigo=157704">$ 176.500</a></td><td class="itemlistado"><b>PEN</b></td></tr></table>`
  const rutas = [
    ["GET", /^modificar_pedidos\.php\?codigo=157704$/, () => resp(fx("np-abierta.html").replaceAll("{{CODIGO}}", "157704").replace("{{OBS}}", N.marcaNp(PED, 1)).replace("{{NUMERO}}", "0001-00001176").replace("{{RENGLONES}}", ""))],
    // el detalle carga bien pero sin renglones, y el listado dice $ 176.500: no se toca
    ["GET", /^manage_pedidos\.php\?/, () => resp(fx("detalle-vacio.html"))],
    ["GET", /^listado_pedidos\.php$/, () => resp(fx("listado-buscador.html"))],
    ["POST", /^listado_pedidos\.php\?enviado=1$/, ({ suc }) => lst(suc, fila)],
  ]
  const nav = {
    suc: "18",
    async sucursal(id) { nav.suc = id; return true },
    async get(ruta) { return responder("GET", ruta) },
    async post(ruta) { return responder("POST", ruta) },
  }
  function responder(m, ruta) {
    assert.ok(W.rutaEscrituraNp(ruta, m) || W.rutaPermitida(ruta, m), `ruta fuera de la lista cerrada: ${m} ${ruta}`)
    const r = rutas.find(([mm, re]) => mm === m && re.test(ruta))
    if (!r) throw new Error(`ruta no simulada: ${m} ${ruta}`)
    return r[2]({ ruta, suc: nav.suc })
  }
  const sb = baseFalsa(tablas(true, { zomatik_np: [npOk({ estado: "vaciar", proximo_intento: new Date(Date.now() - 1000).toISOString() })] }))
  const avisos = []
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep: { navegador: async () => nav, remitos: async () => false, avisar: async (_s, t, l) => (avisos.push([t, l]), { enviado: true }) } })
  const np = sb.db.zomatik_np[0]
  assert.equal(np.estado, "revisar")
  assert.doesNotMatch(np.mensaje, /\$|176/)
  const act = sb.db.activity_log.find((x) => x.details?.["Qué pasó"] === "No se pudo vaciar la NP")
  assert.equal(act.details["Total antes"], "$ 176.500")
  assert.ok(avisos[0][1].includes("Total antes: $ 176.500"))
})

// ── Tope de la NP "ok" sin autorizar (20/11, NP 0001-00001200 y NP2 0001-00002127 en $0) ──
test("pasada: una NP 'ok' que no muestra ni Autorizar ni REMITO se reintenta 5 veces y a la sexta pasa a 'autorizar_revisar' con un aviso a gerenciales; el botón no cuenta", async () => {
  const sb = baseFalsa(tablas(true, { zomatik_np: [npPendiente({ estado: "ok", paso: "sin_autorizar", numero: "NP 0001-00001200", zomatik_codigo: 157940, sucursal: "18", proximo_intento: null })] }))
  const { dep, llamadas } = depFalsas({})
  let miradas = 0
  dep.autorizar = async () => (miradas++, { estado: "sin_autorizar", mensaje: N.MSJ_NI_AUTORIZAR_NI_REMITO })
  const np = () => sb.db.zomatik_np[0]
  for (let i = 1; i <= 5; i++) {
    await S.procesarNp({ usuario: "sistema (pasada de NP)", inicio: Date.now(), sb, dep })
    assert.deepEqual([np().estado, np().paso, N.intentosAutorizar(np().mensaje)], ["ok", "sin_autorizar", i])
  }
  // "Generar NP ahora" (con el pedido): la mira pero no suma
  await S.procesarNp({ usuario: "Juan Oreguy", pedidoId: PED, inicio: Date.now(), sb, dep })
  assert.deepEqual([np().paso, N.intentosAutorizar(np().mensaje)], ["sin_autorizar", 5])
  assert.equal(miradas, 6)
  assert.equal(llamadas.avisos.length, 0)
  await S.procesarNp({ usuario: "sistema (pasada de NP)", inicio: Date.now(), sb, dep })
  assert.deepEqual([np().estado, np().paso], ["ok", "autorizar_revisar"])
  assert.equal(np().mensaje, "La NP 0001-00001200 no muestra ni Autorizar ni REMITO en Zomatik: revisala (¿quedó en $0?, ¿ya está remitida?).")
  assert.deepEqual(llamadas.avisos, ["NP sin autorizar: NP 0001-00001200"])
  // ya no se reintenta: la pasada no la vuelve a mirar
  await S.procesarNp({ usuario: "sistema (pasada de NP)", inicio: Date.now(), sb, dep })
  assert.equal(miradas, 7)
  assert.equal(llamadas.avisos.length, 1)
})

// ── Traer de Zomatik con un parecido nuestro sin código (caso real 30/11/2026: «Juan Pereyra » ↔ 23299) ──
const CLI_JP = "c7c7c7c7-0000-4000-8000-000000000007"
const CLI_JP2 = "c8c8c8c8-0000-4000-8000-000000000008"
const tablasTraer = () => ({
  clients: [
    { id: CLI_JP, name: "Juan Pereyra ", razon_social: null, cuit: "2320", active: true, zomatik_codigo: null, zomatik_vinculo: null },
    { id: CLI_JP2, name: "Antonucci Juan", razon_social: null, cuit: null, active: true, zomatik_codigo: null, zomatik_vinculo: null },
  ],
  zomatik_clientes: [{ codigo: 23299, razon_social: "JUAN CRUZ PEREYRA ELCANO", cuit: "453", estado: "Activo", ficha_leida_at: new Date().toISOString(), remitos_r_12m: 0, remitos_x_12m: 0 }],
  activity_log: [],
})
const traer = (sb, extra = {}) => T.traerCliente({ codigo: 23299, usuario: "Juan Oreguy", ...extra }, sb)

test("Traer de Zomatik: con «Juan Pereyra» sin código no crea otro: pregunta «¿es el mismo?»", async () => {
  const sb = baseFalsa(tablasTraer())
  const r = await traer(sb)
  assert.equal(r.ok, false)
  assert.equal(r.status, 409)
  assert.equal(r.error, "Ya tenés a «Juan Pereyra» en Rebucret: ¿es el mismo?")
  assert.deepEqual(r.parecidos.map((p) => p.id), [CLI_JP], "Antonucci Juan no se parece")
  assert.equal(sb.db.clients.length, 2)
  assert.equal(sb.db.activity_log.length, 0)
})

test("Traer de Zomatik: «Sí, vincularlo» le pone el código al existente, con su actividad; «No, es otro» lo crea", async () => {
  const sb = baseFalsa(tablasTraer())
  const r = await traer(sb, { vincularA: CLI_JP })
  assert.equal(r.ok, true)
  assert.equal(r.vinculado, true)
  assert.equal(r.cliente.id, CLI_JP)
  const jp = sb.db.clients.find((c) => c.id === CLI_JP)
  assert.equal(jp.zomatik_codigo, 23299)
  assert.equal(jp.zomatik_vinculo, "manual")
  assert.equal(jp.zomatik_vinculado_por, "Juan Oreguy")
  assert.equal(sb.db.clients.length, 2, "no se creó otro")
  assert.equal(sb.db.activity_log.length, 1)
  assert.deepEqual(sb.db.activity_log[0].details, { "Vínculo con Zomatik": "JUAN CRUZ PEREYRA ELCANO (23299)", Desde: "Alta de cliente · Traer de Zomatik", Antes: "Sin revisar" })
  // Ahora ya está: el próximo Traer devuelve ese
  const r2 = await traer(sb)
  assert.equal(r2.ok, true)
  assert.equal(r2.cliente.id, CLI_JP)
  // Solo a uno de los parecidos
  const sb2 = baseFalsa(tablasTraer())
  const r3 = await traer(sb2, { vincularA: CLI_JP2 })
  assert.equal(r3.ok, false)
  assert.equal(sb2.db.clients.find((c) => c.id === CLI_JP2).zomatik_codigo, null)
  // «No, es otro: crear nuevo»
  const sb3 = baseFalsa(tablasTraer())
  const r4 = await traer(sb3, { crearNuevo: true })
  assert.equal(r4.ok, true)
  assert.equal(r4.yaEstaba, false)
  assert.equal(sb3.db.clients.length, 3)
  assert.equal(sb3.db.clients.find((c) => c.id === CLI_JP).zomatik_codigo, null)
  assert.equal(sb3.db.clients.find((c) => c.zomatik_codigo === 23299).zomatik_vinculo, "traido")
})

// ── 30/11 · La NP adicional, recién cuando hace falta (docs/specs/2026-11-30-np-sin-abiertas.md, 4) ──
const PED_OTRO = "aaaa1111-0000-4000-8000-000000000002"
/** La 9001 (46 m³), traída de Zomatik: no la generó ningún pedido. */
const np9001 = (extra = {}) => npPendiente({ id: "np-9001", scheduled_dispatch_id: null, marca: "Traida de Zomatik - NP2 0001-00009001", estado: "ok", paso: "autorizada", numero: "NP2 0001-00009001", zomatik_codigo: 990010, sucursal: "18", m3: 46, proximo_intento: null, ...extra })
/** Pedido de 50 que usa la 9001. `despachos`: los m³ de cada camión. */
function pedidoAjena({ despachos = [], status = "scheduled", quantity_m3 = 50, usos, nps = [], extra = {}, opciones } = {}) {
  const t = tablas(true, {
    zomatik_np: [np9001(), ...nps],
    zomatik_np_uso: usos ?? [{ id: "u-9001", np_id: "np-9001", scheduled_dispatch_id: PED, m3: 46, activo: true, motivo: null, despachado_fijo: null, created_at: "2026-10-22T12:00:00.000Z" }],
    dispatches: despachos.map((m, i) => ({ id: `d${i + 1}`, scheduled_dispatch_id: PED, quantity_m3: m, is_test_dispatch: false, created_at: new Date().toISOString(), dispatch_date: new Date().toISOString() })),
    zomatik_remito_despachos: [], zomatik_np_ajustes: [], zomatik_remitos: [],
    app_users: [{ id: "u-vend", name: " vendedor DEMO ", active: true }, { id: "u-oper", name: "OPERARIO DEMO", active: true }],
    ...extra,
  })
  Object.assign(t.zomatik_np_config[0], { remitir_activo: true, remitir_desde: null })
  Object.assign(t.scheduled_dispatches[0], { status, quantity_m3, dispatched_m3: despachos.reduce((s, x) => s + x, 0), created_by: "VENDEDOR DEMO" })
  return baseFalsa(t, opciones)
}
/** Deja el pedido con un solo despacho de esos m³ (y `dispatched_m3` igual). */
const despachar = (sb, m3) => {
  sb.db.dispatches = [{ id: "d1", scheduled_dispatch_id: PED, quantity_m3: m3, is_test_dispatch: false, created_at: new Date().toISOString(), dispatch_date: new Date().toISOString() }]
  sb.db.scheduled_dispatches[0].dispatched_m3 = m3
}
const nuevas = (sb) => sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED)
const vivas = (sb) => nuevas(sb).filter((x) => x.estado !== "anulada")

test("30/11 sincronizar: 50 sobre la 9001 de 46 → 0 NP nuevas hasta 46; con 48, en la pasada UNA por 4, con el vendedor de quien programó", async () => {
  const sb = pedidoAjena({ usos: [] })
  const a = await S.sincronizarPedido(PED, "VENDEDOR DEMO", { tipo: "saldo", np_id: "np-9001" }, sb, { usuarioId: "u-vend" })
  assert.deepEqual([a.creadas, a.usadas, a.diferida], [0, 1, 4])
  assert.deepEqual(a.avisos, ["Faltan 4 m³: la NP adicional sale sola si se despachan más de 46 m³."])
  assert.equal(nuevas(sb).length, 0)
  for (const d of [38.5, 46]) {
    despachar(sb, d)
    const r = await S.sincronizarPedido(PED, "sistema (pasada de NP)", null, sb)
    assert.deepEqual([r.creadas, r.diferida], [0, 4])
  }
  despachar(sb, 48)
  const b = await S.sincronizarPedido(PED, "sistema (pasada de NP)", null, sb)
  assert.deepEqual([b.creadas, b.diferida], [1, 0])
  assert.deepEqual(nuevas(sb).map((x) => [x.m3, x.estado, x.es_adicional, x.vendedor_usuario_id]), [[4, "pendiente", true, "u-vend"]])
  assert.ok(sb.db.activity_log.some((x) => x.details["Qué pasó"] === "NP adicional por 4 m³ (lo despachado pasó la NP)"))
  // otra pasada: ni la anula ni crea otra
  const c = await S.sincronizarPedido(PED, "sistema (pasada de NP)", null, sb)
  assert.deepEqual([c.creadas, c.anuladas, nuevas(sb).length], [0, 0, 1])
  // y por la pasada de 10 min (el disparador normal)
  const sb2 = pedidoAjena({ despachos: [8, 8, 8, 8, 8, 8] })
  await S.pasadaNp("sistema (pasada de NP)", { inicio: Date.now(), sb: sb2 })
  assert.deepEqual(nuevas(sb2).map((x) => x.m3), [4])
})

test("30/11 vendedor de la adicional: nombre repetido o inactivo → el de quien guarda; las demás NP, como hoy", async () => {
  for (const app_users of [[{ id: "a", name: "VENDEDOR DEMO", active: true }, { id: "b", name: "vendedor demo", active: true }], [{ id: "a", name: "VENDEDOR DEMO", active: false }], []]) {
    const sb = pedidoAjena({ despachos: [48], extra: { app_users } })
    await S.sincronizarPedido(PED, "OPERARIO DEMO", null, sb, { usuarioId: "u-oper" })
    assert.equal(nuevas(sb)[0].vendedor_usuario_id, "u-oper")
  }
  // NP propia que crece (sin ajena): el de quien guarda, en el momento
  const t = tablas(true, { zomatik_np: [npPendiente({ estado: "ok", numero: "NP 0001-00001176", zomatik_codigo: 1, sucursal: "18" })], app_users: [{ id: "u-vend", name: "VENDEDOR DEMO", active: true }] })
  t.scheduled_dispatches[0].quantity_m3 = 9
  const sb = baseFalsa(t)
  const r = await S.sincronizarPedido(PED, "OTRO DEMO", null, sb, { usuarioId: "u-otro" })
  assert.deepEqual([r.creadas, r.diferida, sb.db.zomatik_np[1].m3, sb.db.zomatik_np[1].vendedor_usuario_id], [1, 0, 1, "u-otro"])
})

test("30/11 carrera por el saldo: con 0 reservado → UNA NP por el total (no queda sin NP); con algo reservado → diferida por lo que falte", async () => {
  // Otro pedido se lleva todo justo antes de reservar
  const tomar = (m3) => {
    let sb
    const real = { ...pedidoAjena({ usos: [] }) }
    sb = { ...real, rpc: async (n, a) => {
      if (n === "zomatik_np_reservar" && !real.db.zomatik_np_uso.length) {
        real.db.scheduled_dispatches.push({ ...real.db.scheduled_dispatches[0], id: PED_OTRO })
        real.db.zomatik_np_uso.push({ id: "u-otro", np_id: "np-9001", scheduled_dispatch_id: PED_OTRO, m3, activo: true, motivo: null, despachado_fijo: null, created_at: "2026-10-22T11:00:00.000Z" })
      }
      return real.rpc(n, a)
    } }
    return sb
  }
  const a = tomar(46)
  const ra = await S.sincronizarPedido(PED, "VENDEDOR DEMO", { tipo: "saldo", np_id: "np-9001" }, a, { usuarioId: "u-vend" })
  assert.deepEqual([ra.creadas, ra.usadas, ra.diferida], [1, 0, 0])
  assert.deepEqual(nuevas(a).map((x) => x.m3), [50])
  assert.ok(!ra.avisos.some((x) => /sale sola/.test(x)))
  const b = tomar(16)
  const rb = await S.sincronizarPedido(PED, "VENDEDOR DEMO", { tipo: "saldo", np_id: "np-9001" }, b, { usuarioId: "u-vend" })
  assert.deepEqual([rb.creadas, rb.usadas, rb.diferida, rb.avisos], [0, 1, 20, ["Faltan 20 m³: la NP adicional sale sola si se despachan más de 30 m³."]])
})

test("30/11 asegurarNpDespachada: completo con 47,5 → crea la adicional exacta (1,5) y espera; ok → deja de esperar", async () => {
  const sb = pedidoAjena({ despachos: [8, 8, 8, 8, 8, 7.5], status: "completed" })
  const r = await S.asegurarNpDespachada(PED, "OPERARIO DEMO", sb)
  assert.deepEqual([r.espera, r.completo], ["Esperando la NP adicional (1,5 m³).", true])
  assert.deepEqual(vivas(sb).map((x) => [x.m3, x.estado, x.vendedor_usuario_id]), [[1.5, "pendiente", "u-vend"]])
  // otra vez: no duplica
  await S.asegurarNpDespachada(PED, "OPERARIO DEMO", sb)
  assert.equal(nuevas(sb).length, 1)
  Object.assign(nuevas(sb)[0], { estado: "error", mensaje: "El artículo no tiene precio en la lista de Zomatik." })
  assert.equal((await S.asegurarNpDespachada(PED, "OPERARIO DEMO", sb)).espera, "La NP adicional no salió: El artículo no tiene precio en la lista de Zomatik. Corregila y tocá «Generar NP ahora».")
  Object.assign(nuevas(sb)[0], { estado: "ok", numero: "NP2 0001-00009004", zomatik_codigo: 990004 })
  assert.equal((await S.asegurarNpDespachada(PED, "OPERARIO DEMO", sb)).espera, null)
  // la pendiente de 4 que salió por la pasada se rehace en 1,5 al finalizar
  const sb2 = pedidoAjena({ despachos: [40, 7.5] })
  await S.sincronizarPedido(PED, "OPERARIO DEMO", null, sb2)
  assert.deepEqual(vivas(sb2).map((x) => x.m3), [4])
  sb2.db.scheduled_dispatches[0].status = "completed"
  assert.equal((await S.asegurarNpDespachada(PED, "OPERARIO DEMO", sb2)).espera, "Esperando la NP adicional (1,5 m³).")
  assert.deepEqual(vivas(sb2).map((x) => x.m3), [1.5])
})

test("30/11 asegurarNpDespachada: no hace nada sin NP ajena, con la llave apagada, cancelado, con el ajuste empezado o con todo remitido", async () => {
  const quieto = async (sb, que) => {
    const antes = JSON.stringify(sb.db.zomatik_np)
    assert.equal((await S.asegurarNpDespachada(PED, "OPERARIO DEMO", sb)).espera, null, que)
    assert.equal(JSON.stringify(sb.db.zomatik_np), antes, que)
  }
  const con = (extra, f = () => {}) => {
    const sb = pedidoAjena({ despachos: [48], status: "completed", extra })
    f(sb.db)
    return sb
  }
  await quieto(con({}, (db) => { db.zomatik_np[0].scheduled_dispatch_id = PED }), "sin ajena")
  await quieto(con({}, (db) => { db.zomatik_np_config[0].activo = false }), "llave apagada")
  await quieto(con({}, (db) => { db.scheduled_dispatches[0].status = "cancelled" }), "cancelado")
  await quieto(con({ zomatik_np_ajustes: [{ id: "aj", np_id: "np-9001", scheduled_dispatch_id: PED, estado: "revisar", paso: "adicional_a_mano", origen: "finalizar" }] }), "adicional_a_mano")
  await quieto(con({ zomatik_remito_despachos: [{ remito_id: "r1", dispatch_id: "d1", m3: 48 }] }), "todo remitido")
  // y `sincronizar` directo (p. ej. "Generar NP ahora" de un pedido viejo) tampoco crea otra
  const viejo = con({ zomatik_np_ajustes: [{ id: "aj", np_id: "np-9001", scheduled_dispatch_id: PED, estado: "a_mano", paso: "adicional_a_mano", origen: "finalizar" }] })
  assert.equal((await S.sincronizarPedido(PED, "OPERARIO DEMO", null, viejo)).creadas, 0)
  // un ajuste anulado (pedido reabierto) no cuenta: sí la crea
  const anulado = con({ zomatik_np_ajustes: [{ id: "aj", np_id: "np-9001", scheduled_dispatch_id: PED, estado: "anulado", origen: "finalizar" }] })
  assert.match((await S.asegurarNpDespachada(PED, "OPERARIO DEMO", anulado)).espera, /^Esperando la NP adicional \(2 m³\)/)
  // si los m³ del pedido están cubiertos es tolerancia: la resuelve el ajuste
  const tol = pedidoAjena({ despachos: [46.4], status: "completed", quantity_m3: 46 })
  await quieto(tol, "tolerancia")
})

test("30/11 asegurarNpDespachada: una adicional en error a la que no le toca nada no hace esperar; la que sobra, se anula", async () => {
  const ad = (extra = {}) => npPendiente({ id: "np-ad", n: 2, marca: N.marcaNp(PED, 2), es_adicional: true, m3: 4, estado: "error", mensaje: "x", proximo_intento: null, ...extra })
  const usos = [
    { id: "u-9001", np_id: "np-9001", scheduled_dispatch_id: PED, m3: 46, activo: true, motivo: null, despachado_fijo: null, created_at: "2026-10-22T12:00:00.000Z" },
    { id: "u-ad", np_id: "np-ad", scheduled_dispatch_id: PED, m3: 4, activo: true, motivo: null, despachado_fijo: null, created_at: "2026-10-22T13:00:00.000Z" },
  ]
  // cortada en Grabar (no se anula) y sin nada despachado encima
  const a = pedidoAjena({ despachos: [38.5], status: "completed", nps: [ad({ paso: "grabar_cortado" })], usos })
  assert.equal((await S.asegurarNpDespachada(PED, "OPERARIO DEMO", a)).espera, null)
  assert.equal(a.db.zomatik_np[1].estado, "error")
  // sin grabar: ya no hace falta, se anula y su uso queda con foto 0
  const b = pedidoAjena({ despachos: [38.5], status: "completed", nps: [ad()], usos })
  assert.equal((await S.asegurarNpDespachada(PED, "OPERARIO DEMO", b)).espera, null)
  assert.deepEqual([b.db.zomatik_np[1].estado, b.db.zomatik_np_uso[1].activo, b.db.zomatik_np_uso[1].despachado_fijo], ["anulada", false, 0])
})

test("30/11 estadoPedidos.diferida_m3: lo que falta de un pedido activo con NP ajena; 0 si está cubierto, completo, con una edición abierta o sin ajena", async () => {
  const dif = async (sb) => (await S.estadoPedidos([PED], sb)).porPedido[PED].diferida_m3
  assert.equal(await dif(pedidoAjena()), 4)
  assert.equal(await dif(pedidoAjena({ quantity_m3: 46 })), 0)
  assert.equal(await dif(pedidoAjena({ status: "completed" })), 0)
  const propia = pedidoAjena()
  propia.db.zomatik_np[0].scheduled_dispatch_id = PED
  assert.equal(await dif(propia), 0)
  const ed = pedidoAjena({ extra: { zomatik_np_ajustes: [{ id: "ed", np_id: "np-9001", scheduled_dispatch_id: PED, origen: "pedido", estado: "pendiente", created_at: "2026-10-22T12:00:00.000Z" }] } })
  assert.equal(await dif(ed), 0)
  // modo duro: el control no bloquea con la ajena ok
  const duro = pedidoAjena()
  duro.db.zomatik_np_config[0].exigir_np = "duro"
  assert.deepEqual((await S.estadoPedidos([PED], duro)).porPedido[PED].control, { bloquea: false, aviso: null })
})

test("30/11 lo despachado es la suma de los despachos (no de prueba), no dispatched_m3: el mismo número que el ajuste", async () => {
  // dispatched_m3 quedó corrido (44) y los camiones suman 48: la adicional sale igual, en la pasada y al finalizar
  for (const status of ["scheduled", "completed"]) {
    const sb = pedidoAjena({ despachos: [40, 8], status })
    sb.db.scheduled_dispatches[0].dispatched_m3 = 44
    if (status === "scheduled") await S.sincronizarPedido(PED, "x", null, sb)
    else assert.equal((await S.asegurarNpDespachada(PED, "x", sb)).espera, "Esperando la NP adicional (2 m³).")
    assert.deepEqual(vivas(sb).map((x) => x.m3), [status === "scheduled" ? 4 : 2])
  }
  // al revés (dispatched_m3 de más) y los de prueba no cuentan
  const sb = pedidoAjena({ despachos: [40] })
  sb.db.dispatches.push({ id: "dp", scheduled_dispatch_id: PED, quantity_m3: 8, is_test_dispatch: true, created_at: new Date().toISOString(), dispatch_date: new Date().toISOString() })
  sb.db.scheduled_dispatches[0].dispatched_m3 = 48
  assert.deepEqual([(await S.sincronizarPedido(PED, "x", null, sb)).creadas, nuevas(sb).length], [0, 0])
})

test("30/11 un pedido completo remitido a mano no crea la adicional (llave de remitir apagada, de antes de prenderla, o fuera de la ventana)", async () => {
  const viejo = new Date(Date.now() - 12 * 86_400_000).toISOString()
  const casos = {
    "remitir apagado": (db) => { db.zomatik_np_config[0].remitir_activo = false },
    "sin la columna": (db) => { delete db.zomatik_np_config[0].remitir_activo },
    "de antes de la llave": (db) => { db.zomatik_np_config[0].remitir_desde = new Date(Date.now() + 60_000).toISOString() },
    "fuera de la ventana": (db) => { db.dispatches.forEach((d) => Object.assign(d, { created_at: viejo, dispatch_date: viejo })) },
    "uno remitido y el otro de antes de la llave": (db) => {
      db.zomatik_remito_despachos = [{ remito_id: "r1", dispatch_id: "d2", m3: 8 }]
      db.dispatches[0].created_at = viejo
      db.zomatik_np_config[0].remitir_desde = new Date(Date.now() - 86_400_000).toISOString()
    },
  }
  for (const [que, f] of Object.entries(casos)) {
    const sb = pedidoAjena({ despachos: [40, 8], status: "completed" })
    f(sb.db)
    assert.equal((await S.asegurarNpDespachada(PED, "x", sb)).espera, null, que)
    assert.equal((await S.sincronizarPedido(PED, "x", null, sb)).creadas, 0, que)
    // activo no cambia: la adicional es para lo que viene
    sb.db.scheduled_dispatches[0].status = "scheduled"
    assert.equal((await S.asegurarNpDespachada(PED, "x", sb)).espera, "Esperando la NP adicional (4 m³).", que)
    assert.deepEqual(vivas(sb).map((x) => x.m3), [4], que)
  }
  // con UNO viejo no alcanza (R1): mientras falte algo de estos días, sigue; con todo lo que falta viejo, nada más se toca
  const sb = pedidoAjena({ despachos: [40, 8] })
  await S.sincronizarPedido(PED, "x", null, sb)
  sb.db.scheduled_dispatches[0].status = "completed"
  Object.assign(sb.db.dispatches[0], { created_at: viejo, dispatch_date: viejo })
  assert.equal(await S.fueraDeVentana(sb, sb.db.scheduled_dispatches[0]), false)
  assert.equal((await S.asegurarNpDespachada(PED, "x", sb)).espera, "Esperando la NP adicional (2 m³).")
  Object.assign(sb.db.dispatches[1], { created_at: viejo, dispatch_date: viejo })
  // sin nada que falte remitir, no está fuera de la ventana (está todo remitido)
  assert.equal(await S.fueraDeVentana(sb, sb.db.scheduled_dispatches[0], []), false)
  assert.equal(await S.fueraDeVentana(sb, sb.db.scheduled_dispatches[0]), true)
  const antes = JSON.stringify([sb.db.zomatik_np, sb.db.zomatik_np_uso])
  assert.equal((await S.asegurarNpDespachada(PED, "x", sb)).espera, null)
  await S.sincronizarPedido(PED, "x", null, sb)
  assert.equal(JSON.stringify([sb.db.zomatik_np, sb.db.zomatik_np_uso]), antes)
})

/** B1 y B2: completo hace `dias` días, NP ajena 46, adicional 4, despachados 48 (el último camión se remitió a mano), sin ajuste. */
function viejoCompleto({ dias = 20, estado = "error", actualizada, np = {} } = {}) {
  const t = new Date(Date.now() - dias * 86_400_000).toISOString()
  const sb = pedidoAjena({
    despachos: [40, 8], status: "completed",
    nps: [npPendiente({ id: "np-ad", n: 2, marca: N.marcaNp(PED, 2), es_adicional: true, m3: 4, estado, mensaje: "Falta el precio", proximo_intento: null, updated_at: actualizada ?? t, created_at: t, ...np })],
    usos: [["u-9001", "np-9001", 46, 12], ["u-ad", "np-ad", 4, 13]].map(([id, np_id, m3, h]) => ({ id, np_id, scheduled_dispatch_id: PED, m3, activo: true, motivo: null, despachado_fijo: null, created_at: `2026-10-22T${h}:00:00.000Z` })),
    extra: { zomatik_remitos: [{ id: "r1", np_id: "np-9001", scheduled_dispatch_id: PED, m3: 40, estado: "ok", remito_estado: "ok" }], zomatik_remito_despachos: [{ remito_id: "r1", dispatch_id: "d1", m3: 40 }] },
  })
  sb.db.dispatches.forEach((d) => Object.assign(d, { created_at: t, dispatch_date: t }))
  return sb
}
// `saldo_desde` lo pone `marcarPendientes` como siempre (solo para «NP con saldo»)
const foto = (sb) => JSON.stringify([sb.db.zomatik_np, sb.db.zomatik_np_uso, sb.db.zomatik_remitos, sb.db.zomatik_remito_despachos, sb.db.zomatik_np_ajustes, sb.db.activity_log], (k, v) => (k === "saldo_desde" ? undefined : v))

test("B1: pedido de 20 días con la adicional en cualquier estado → sincronizar, asegurar y la pasada de 10 min: 0 cambios (ni crear, ni anular, ni rehacer)", async () => {
  for (const estado of ["error", "revisar", "pendiente", "ok"]) for (const despachado of [48, 40]) {
    const sb = viejoCompleto({ estado })
    sb.db.dispatches[1].quantity_m3 = despachado - 40 || 0.5
    const antes = foto(sb)
    assert.equal((await S.asegurarNpDespachada(PED, "x", sb)).espera, null)
    await S.pasadaNp("sistema", { inicio: Date.now(), sb })
    await S.sincronizarPedido(PED, "x", null, sb) // «Generar NP ahora», vincular, finalizar
    assert.equal(foto(sb), antes, `${estado} ${despachado}`)
  }
})

test("B1: «Generar NP ahora» o la pasada sobre la adicional de un pedido de 20 días no abre Zomatik: error claro", async () => {
  for (const [estado, pedidoId] of [["error", PED], ["pendiente", null]]) {
    const sb = viejoCompleto({ estado, np: { proximo_intento: new Date(Date.now() - 1000).toISOString() } })
    const { dep, llamadas } = depFalsas({})
    const r = await S.procesarNp({ usuario: "x", inicio: Date.now(), pedidoId, sb, dep })
    assert.equal(llamadas.navegador, 0)
    assert.deepEqual([r.hechas[0].estado, sb.db.zomatik_np[1].estado, sb.db.zomatik_np[1].mensaje, sb.db.zomatik_np[1].proximo_intento], ["error", "error", S.MSJ_OTRA_A_MANO, null])
  }
})

test("B1: una adicional cortada en Grabar de un pedido de 20 días sí se busca en Zomatik por la marca (puede estar): no se da por perdida", async () => {
  for (const paso of ["grabar", "verificar", "grabar_cortado", "buscar_marca"]) {
    const sb = viejoCompleto({ estado: "pendiente", np: { paso, proximo_intento: new Date(Date.now() - 1000).toISOString() } })
    const pedidas = []
    const { dep, llamadas } = depFalsas({ sucursal: async (x) => (pedidas.push(x), true), get: async (r) => (pedidas.push(r), { status: 200, location: null, html: "<html></html>" }), post: async (r) => (pedidas.push(r), { status: 200, location: null, html: "" }) })
    await S.procesarNp({ usuario: "x", inicio: Date.now(), sb, dep })
    assert.equal(llamadas.navegador, 1, paso)
    assert.ok(pedidas.length > 0 && !pedidas.some((r) => /^grabar_/.test(r)), paso)
    assert.notEqual(sb.db.zomatik_np[1].mensaje, S.MSJ_OTRA_A_MANO)
  }
})

test("B2: «Ya la vacié: generar otra» sobre la adicional de un pedido completo fuera de los 7 días → error claro y 0 cambios", async () => {
  const sb = viejoCompleto({ estado: "revisar" })
  const antes = foto(sb)
  assert.deepEqual(await S.revisarNp("np-ad", "otra", "OTRO DEMO", sb), { ok: false, error: S.MSJ_OTRA_A_MANO })
  assert.equal(foto(sb), antes)
  assert.match(S.MSJ_OTRA_A_MANO, /No se genera otra/)
  // dentro de los 7 días sí genera la otra
  const b = viejoCompleto({ estado: "revisar", dias: 1 })
  assert.deepEqual(await S.revisarNp("np-ad", "otra", "OTRO DEMO", b), { ok: true })
  assert.deepEqual(nuevas(b).map((x) => [x.estado, x.m3]), [["anulada", 4], ["pendiente", 2]])
  // con el ajuste empezado tampoco; la de un pedido sin NP ajena, como siempre
  const c = viejoCompleto({ estado: "revisar", dias: 1 })
  c.db.zomatik_np_ajustes = [{ id: "aj", np_id: "np-9001", scheduled_dispatch_id: PED, estado: "a_mano", paso: "adicional_a_mano", origen: "finalizar" }]
  // se anula (no queda para siempre en la bandeja) y se contesta que no se genera otra; con todo remitido, igual
  const todo = viejoCompleto({ estado: "revisar" })
  todo.db.zomatik_remito_despachos.push({ remito_id: "r2", dispatch_id: "d2", m3: 8 })
  for (const x of [c, todo]) {
    assert.deepEqual(await S.revisarNp("np-ad", "otra", "OTRO DEMO", x), { ok: true, mensaje: S.MSJ_SIN_OTRA })
    assert.deepEqual([nuevas(x).length, x.db.zomatik_np[1].estado, x.db.zomatik_np_uso[1].activo], [1, "anulada", false])
    assert.match(x.db.zomatik_np[1].mensaje, /no se genera otra$/)
    assert.equal(x.db.activity_log.at(-1).details["Qué pasó"], "NP revisada: anulada, no se genera otra")
  }
  const d = viejoCompleto({ estado: "revisar" })
  d.db.zomatik_np[0].scheduled_dispatch_id = PED
  assert.deepEqual(await S.revisarNp("np-ad", "otra", "x", d), { ok: true })
  assert.equal(d.db.zomatik_np[1].estado, "anulada")
})

test("30/11 aviso de la espera: un mail con hasta 5 pedidos, una vez por pedido, solo esperas anotadas con este código de hace más de 2 días", async () => {
  const mails = []
  const avisar = (sb, o = {}) => S.avisarAdicionalesQueEsperan("sistema", { inicio: Date.now(), sb, avisarError: async (_s, t, l) => (mails.push([t, l]), { enviado: o.enviado ?? true }), ...o })
  const hace = (d) => new Date(Date.now() - d * 86_400_000).toISOString()
  // empieza a esperar: se anota UNA vez
  const sb = pedidoAjena({ despachos: [40, 8], status: "completed" })
  for (let i = 0; i < 3; i++) await S.asegurarNpDespachada(PED, "x", sb)
  const notas = () => sb.db.activity_log.filter((a) => a.details?.Control === "adicional_espera")
  assert.deepEqual([notas().length, notas()[0].entity_id], [1, PED])
  assert.deepEqual([await avisar(sb), mails.length], [0, 0]) // recién empieza
  notas()[0].created_at = hace(1.9)
  assert.equal(await avisar(sb), 0)
  notas()[0].created_at = hace(2.1)
  // sin tiempo o con el mail caído: nada, y la noche siguiente se vuelve a probar
  assert.deepEqual([await avisar(sb, { inicio: Date.now() - 50_000 }), mails.length], [0, 0])
  assert.deepEqual([await avisar(sb, { enviado: false }), mails.length], [0, 1])
  assert.deepEqual([await avisar(sb), mails.length], [1, 2])
  assert.equal(mails[1][0], "El remito espera la NP adicional · Pedido 1a2b3c4d")
  assert.ok(mails[1][1].some((l) => /Esperando la NP adicional \(2 m³\)/.test(l)) && mails[1][1].some((l) => /«Generar NP ahora»/.test(l)) && mails[1][1].some((l) => /a mano en Zomatik/.test(l)))
  assert.ok(mails[1][1].every((l) => !/\$/.test(l)))
  assert.deepEqual([await avisar(sb), mails.length], [0, 2]) // una sola vez
  // no cambia nada: ni NP, ni usos, ni remitos
  assert.deepEqual(vivas(sb).map((x) => [x.m3, x.estado]), [[2, "pendiente"]])

  // pedidos de antes de la publicación (sin la nota), fuera de los 7 días o ya resueltos: nada
  mails.length = 0
  assert.equal(await avisar(viejoCompleto({ dias: 4 })), 0)
  const conNota = (b) => (b.db.activity_log.push({ entity: "zomatik_np", entity_id: PED, created_at: hace(3), details: { Control: "adicional_espera" } }), b)
  assert.equal(await avisar(conNota(viejoCompleto({ dias: 4 }))), 1)
  assert.equal(await avisar(conNota(viejoCompleto({ dias: 20 }))), 0)
  assert.equal(await avisar(conNota(viejoCompleto({ dias: 4, estado: "ok" }))), 0)
  const reabierto = conNota(viejoCompleto({ dias: 4 }))
  reabierto.db.scheduled_dispatches[0].status = "scheduled"
  assert.equal(await avisar(reabierto), 0)

  // 7 pedidos: 5 esta noche (un solo mail), 2 la siguiente
  mails.length = 0
  const m = viejoCompleto({ dias: 4 })
  for (let i = 2; i <= 7; i++) {
    const id = `${i}a2b3c4d-0000-4000-8000-000000000001`
    m.db.scheduled_dispatches.push({ ...m.db.scheduled_dispatches[0], id })
    m.db.zomatik_np.push({ ...m.db.zomatik_np[1], id: `ad${i}`, scheduled_dispatch_id: id, marca: `m${i}` })
    for (const u of m.db.zomatik_np_uso.filter((x) => x.scheduled_dispatch_id === PED)) m.db.zomatik_np_uso.push({ ...u, id: `${u.id}-${i}`, scheduled_dispatch_id: id, np_id: u.np_id === "np-ad" ? `ad${i}` : u.np_id })
    m.db.dispatches.push({ ...m.db.dispatches[0], id: `da${i}`, scheduled_dispatch_id: id }, { ...m.db.dispatches[1], id: `db${i}`, scheduled_dispatch_id: id })
    m.db.zomatik_remito_despachos.push({ remito_id: "r1", dispatch_id: `da${i}`, m3: 40 })
  }
  for (const p of m.db.scheduled_dispatches) m.db.activity_log.push({ entity: "zomatik_np", entity_id: p.id, created_at: hace(3), details: { Control: "adicional_espera" } })
  assert.deepEqual([await avisar(m), await avisar(m), await avisar(m), mails.length], [5, 2, 0, 2])
  assert.equal(mails[0][0], "5 pedidos esperan la NP adicional para remitir")
  // una falla de la base no tira
  assert.equal(await S.avisarAdicionalesQueEsperan("x", { inicio: Date.now(), sb: { from: () => { throw new Error("base") } } }), 0)
})
