// Pruebas de "Traer NP de Zomatik" (docs/specs/2026-11-17-traer-np-de-zomatik.md, sección 12): las funciones puras, la
// lista cerrada de lectura, el robot de solo lectura con un navegador SIMULADO (lib/__fixtures__/zomatik-np-traer, ver su
// README: REAL / ARMADO) y el servidor con una base SIMULADA en memoria (la misma de zomatik-np-servidor.test.mjs).
// Sin red, sin Zomatik, sin la base real.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as N from "../zomatik/np.ts"
import * as R from "../zomatik/np-robot.ts"
import * as W from "../zomatik/web.ts"
import * as S from "../zomatik/np-servidor.ts"
import * as T from "../zomatik/np-traer-servidor.ts"
import { MSJ_NP_AJUSTANDOSE } from "../zomatik/ajuste.ts"

const fxT = (f) => readFileSync(new URL(`../__fixtures__/zomatik-np-traer/${f}`, import.meta.url), "latin1")
const fxN = (f) => readFileSync(new URL(`../__fixtures__/zomatik-np/${f}`, import.meta.url), "latin1")
const fxA = (f) => readFileSync(new URL(`../__fixtures__/zomatik-ajuste/${f}`, import.meta.url), "latin1")
const resp = (html, status = 200, location = null) => ({ status, location, html })
const conSuc = (suc, html) => resp(`<form method="post" action="" name="frm_selsuc"><select name="selsuc"><option value="${suc}" selected>S</option></select></form>${html}`)
/** Ninguna respuesta lleva montos (punto 4 de la spec). */
const sinMontos = (x) => {
  const j = JSON.stringify(x)
  assert.doesNotMatch(j, /total|costo|\$/i, `tiene montos: ${j.slice(0, 300)}`)
}

/** Base en memoria con lo justo del cliente de Supabase que usa np-servidor (select/update/insert/upsert + rpc). */
function baseFalsa(tablas, { antesDeUpdate, antesDeInsert, fallaAltaUso } = {}) {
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
    delete() { this.op = "delete"; return this }
    update(v) { this.op = "update"; this.vals = v; return this }
    insert(v) { this.op = "insert"; this.vals = v; return this }
    upsert(v, o) { this.op = "upsert"; this.vals = v; this.clave = o?.onConflict; return this }
    then(ok, mal) { return Promise.resolve(this.correr()).then(ok, mal) }
    correr() {
      const filas = (db[this.t] ||= [])
      const pasa = (r) => this.f.every((f) => f(r))
      if (this.op === "insert") {
        antesDeInsert?.(this.t, this.vals, db)
        const nuevas = []
        for (const v of [].concat(this.vals)) {
          if (this.t === "zomatik_np" && filas.some((r) => r.marca === v.marca)) return { data: null, error: { code: "23505", message: "duplicate" } }
          if (this.t === "integraciones" && filas.some((r) => r.clave === v.clave)) return { data: null, error: { code: "23505", message: "duplicate" } }
          const base = this.t === "zomatik_np"
            ? { id: `np-${filas.length + 1}`, intentos: 0, paso: null, mensaje: null, numero: null, zomatik_codigo: null, sucursal: null, disponible_m3: null, en_curso_desde: null, saldo_decision: null, saldo_desde: null }
            : this.t === "zomatik_np_uso" ? { id: `uso-${filas.length + 1}`, activo: true } : { id: `${this.t}-${filas.length + 1}` }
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
    // Como la función SQL zomatik_np_saldo (RETURNS TABLE: un arreglo con una fila)
    zomatik_np_saldo: ({ p_np }) => {
      const np = db.zomatik_np.find((x) => x.id === p_np)
      if (!np) return []
      const s = saldoFalso(np)
      return [{ libre: s.libre, comprometido: s.comprometido, con_pedido_activo: s.conPedidoActivo }]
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
  const llamadas = []
  return {
    db,
    llamadas,
    from: (t) => new Q(t),
    rpc: async (n, a) => {
      llamadas.push(n)
      try {
        return { data: rpcs[n] ? rpcs[n](a) : null, error: null }
      } catch (e) {
        return { data: null, error: { message: e.message } }
      }
    },
  }
}

// ===========================================================================
// 1. Funciones puras
// ===========================================================================

test("numeroNpTipeado: los 7 formatos de 8.1 y lo que no se entiende", () => {
  assert.deepEqual(N.numeroNpTipeado("1195"), { numero: "0001-00001195", comprobante: null })
  assert.deepEqual(N.numeroNpTipeado("0001-00001195"), { numero: "0001-00001195", comprobante: null })
  assert.deepEqual(N.numeroNpTipeado(" 1-1195 "), { numero: "0001-00001195", comprobante: null })
  assert.deepEqual(N.numeroNpTipeado("NP 0001-00001195"), { numero: "0001-00001195", comprobante: "15" })
  assert.deepEqual(N.numeroNpTipeado("NP1195"), { numero: "0001-00001195", comprobante: "15" })
  assert.deepEqual(N.numeroNpTipeado("np2 2086"), { numero: "0001-00002086", comprobante: "16" })
  assert.deepEqual(N.numeroNpTipeado("NP2 0001-00002086"), { numero: "0001-00002086", comprobante: "16" })
  // NP2 con guion o espacio (revisión del 17/11)
  assert.deepEqual(N.numeroNpTipeado("NP2-2086"), { numero: "0001-00002086", comprobante: "16" })
  assert.deepEqual(N.numeroNpTipeado("NP2 2086"), { numero: "0001-00002086", comprobante: "16" })
  assert.deepEqual(N.numeroNpTipeado("np2-0001-00002086"), { numero: "0001-00002086", comprobante: "16" })
  assert.deepEqual(N.numeroNpTipeado("2086"), { numero: "0001-00002086", comprobante: null })
  assert.deepEqual(N.numeroNpTipeado("NP-1195"), { numero: "0001-00001195", comprobante: "15" })
  // "NP2086" sin separador es la NP 2086 (NP2 lleva un espacio o un guion después)
  assert.deepEqual(N.numeroNpTipeado("NP2086"), { numero: "0001-00002086", comprobante: "15" })
  for (const malo of ["", "   ", "abc", "NP", "NP3 1", "123456789", "0000-00001195", "NP 12a", "1195-", null, undefined]) assert.equal(N.numeroNpTipeado(malo), null, String(malo))
})

test("esNpTraida / marcaTraida: las dos marcas sí (la de MERVA del 17/11 también); las del sistema no", () => {
  assert.equal(N.marcaTraida("15", "0001-00001195"), "Traida de Zomatik - NP 0001-00001195")
  assert.equal(N.marcaTraida("16", "0001-00002086"), "Traida de Zomatik - NP2 0001-00002086")
  assert.equal(N.esNpTraida(N.marcaTraida("15", "1195")), true)
  assert.equal(N.esNpTraida("A mano - NP 0001-00001195"), true)
  assert.equal(N.esNpTraida("Sistema Rebucret - pedido 1a2b3c4d - NP 1"), false)
  assert.equal(N.esNpTraida(N.marcaNp("1a2b3c4d-0000", 2)), false)
  assert.equal(N.esNpTraida(null), false)
  // ASCII, como las otras marcas (el "í" llegaba mal a Zomatik)
  assert.match(N.marcaTraida("15", "1195"), /^[\x20-\x7e]+$/)
})

test("MSJ_TRAER: textos de 3.3 sin montos; ajustandose es el mismo de ajuste.ts", () => {
  assert.equal(N.MSJ_TRAER.ajustandose, MSJ_NP_AJUSTANDOSE)
  assert.equal(N.MSJ_TRAER.ok("NP 0001-00001195", 25), "Lista: NP 0001-00001195, 25 m³ libres.")
  assert.equal(N.MSJ_TRAER.ya_estaba("NP 0001-00001195", 12.5), "Ya estaba en el sistema: NP 0001-00001195, 12,5 m³ libres.")
  assert.equal(N.MSJ_TRAER.otro_remito("X"), "Es NP2 (remito X) y el pedido dice R.")
  assert.equal(N.MSJ_TRAER.otro_remito("R"), "Es NP (remito R) y el pedido dice X.")
  assert.equal(N.MSJ_TRAER.con_remitos(["RM2 0099-00002758"]), "Ya tiene remitos en Zomatik (RM2 0099-00002758): por ahora no se puede traer.")
  for (const v of Object.values(N.MSJ_TRAER)) if (typeof v === "string") assert.doesNotMatch(v, /\$/)
})

test("MSJ_TRAER: los textos de traer NP primero (02/12), sin montos", () => {
  assert.equal(N.MSJ_TRAER.deposito_sin_planta("PILAR"), "Es del depósito PILAR, que no es de ninguna planta: corregilo en Zomatik.")
  assert.equal(N.MSJ_TRAER.otro_deposito_planta("Canning", "Hudson"), "La NP es de Canning y el pedido de Hudson: cambiá la planta y la fórmula, o corregí la NP en Zomatik.")
  assert.equal(N.MSJ_TRAER.apagada_planta("Canning"), "La NP es de Canning: ahí las NP se cargan a mano en Zomatik.")
  assert.equal(N.MSJ_TRAER.cliente_no_esta("CLIENTE DE PRUEBA S.A."), "El cliente de la NP (CLIENTE DE PRUEBA S.A.) no está en el sistema: buscalo en «Cliente» y elegilo de Zomatik. Después buscá la NP de nuevo.")
  for (const t of [N.MSJ_TRAER.deposito_sin_planta("X"), N.MSJ_TRAER.otro_deposito_planta("A", "B"), N.MSJ_TRAER.apagada_planta("A"), N.MSJ_TRAER.cliente_no_esta("A")]) assert.doesNotMatch(t, /\$/)
})

test("plantaDelDepositoNp: la única planta con ese depósito; ninguna, vacío o repetido → null", () => {
  const plantas = [{ id: "p-hud", name: "Hudson", zomatik_deposito: 113 }, { id: "p-can", name: "Canning", zomatik_deposito: 116 }, { id: "p-sin", name: "Sin depósito", zomatik_deposito: null }]
  assert.equal(N.plantaDelDepositoNp(plantas, "116")?.name, "Canning")
  assert.equal(N.plantaDelDepositoNp(plantas, 113)?.name, "Hudson")
  assert.equal(N.plantaDelDepositoNp(plantas, " 113 ")?.name, "Hudson")
  assert.equal(N.plantaDelDepositoNp(plantas, "104"), null)
  assert.equal(N.plantaDelDepositoNp(plantas, ""), null)
  assert.equal(N.plantaDelDepositoNp(plantas, null), null)
  assert.equal(N.plantaDelDepositoNp(plantas, undefined), null)
  assert.equal(N.plantaDelDepositoNp(plantas, "abc"), null)
  assert.equal(N.plantaDelDepositoNp([...plantas, { id: "p-otra", name: "Otra", zomatik_deposito: 116 }], "116"), null)
})

test("fechaEntregaDeNp: hoy o después → esa fecha; antes, vacía o inválida → null", () => {
  const hoy = "2026-12-02"
  assert.equal(N.fechaEntregaDeNp("2026-12-02", hoy), "2026-12-02")
  assert.equal(N.fechaEntregaDeNp("2026-12-03", hoy), "2026-12-03")
  assert.equal(N.fechaEntregaDeNp("2026-12-05 00:00:00", hoy), "2026-12-05")
  assert.equal(N.fechaEntregaDeNp("2026-12-01", hoy), null)
  assert.equal(N.fechaEntregaDeNp(null, hoy), null)
  assert.equal(N.fechaEntregaDeNp(undefined, hoy), null)
  assert.equal(N.fechaEntregaDeNp("", hoy), null)
  assert.equal(N.fechaEntregaDeNp("2026-13-40", hoy), null)
  assert.equal(N.fechaEntregaDeNp("2026-02-30", hoy), null)
})

test("agruparPorArticulo / textoArticuloNp: un grupo por artículo de la NP (código, nombre, m³) con sus fórmulas", () => {
  const H21 = { articulo: "H21-620-15 B (CAN)", m3: 108, articuloCodigo: "10090021" }
  const H30 = { articulo: "H30-620-15 B (CAN)", m3: 66, articuloCodigo: "10090028" }
  const c = [{ id: "a", code: "H21-612-15 B (CAN)", ...H21 }, { id: "b", code: "H21-620-15 B (CAN)", ...H21 }, { id: "c", code: "H30-620-15 B (CAN)", ...H30 }]
  const g = N.agruparPorArticulo([c[2], c[0], c[1]])
  assert.deepEqual(g.map((x) => [x.codigo, x.articulo, x.m3, x.formulas.map((f) => f.id)]), [["10090021", "H21-620-15 B (CAN)", 108, ["a", "b"]], ["10090028", "H30-620-15 B (CAN)", 66, ["c"]]])
  assert.equal(N.textoArticuloNp(g[0]), "10090021 · H21-620-15 B (CAN) · 108 m³")
  assert.equal(N.textoArticuloNp(g[1]), "10090028 · H30-620-15 B (CAN) · 66 m³")
  assert.equal(N.textoArticuloNp({ codigo: "10090021", articulo: "10090021", m3: 12.5 }), "10090021 · 12,5 m³")
  assert.equal(N.textoArticuloNp({ codigo: "", articulo: "H21 (CAN)", m3: null }), "H21 (CAN)")
  assert.equal(N.claveArticulo(g[0]), "10090021")
  assert.equal(N.claveArticulo({ codigo: "", articulo: "H21 (CAN)" }), "H21 (CAN)")
})

test("pasoElegir: primero el artículo; si tiene varias fórmulas, «¿Con qué fórmula?» con solo el código; si tiene una, directa", () => {
  const H21 = { articulo: "H21-620-15 B (CAN)", m3: 108, articuloCodigo: "10090021" }
  const H30 = { articulo: "H30-620-15 B (CAN)", m3: 66, articuloCodigo: "10090028" }
  const c = [{ id: "a", code: "H21-612-15 B (CAN)", ...H21 }, { id: "b", code: "H21-620-15 B (CAN)", ...H21 }, { id: "c", code: "H30-620-15 B (CAN)", ...H30 }]
  const texto = N.MSJ_TRAER.elegir_hormigon
  // Dos artículos: un botón por artículo, con el texto del servidor
  let p = N.pasoElegir({ candidatas: c, articulo: null, texto, motivo: "elegir_formula" })
  assert.deepEqual([p.texto, p.articulos.map((g) => g.codigo), p.formulas, p.directa], [texto, ["10090021", "10090028"], undefined, undefined])
  // Elegido el H21 (dos fórmulas): «¿Con qué fórmula?» y sus fórmulas
  p = N.pasoElegir({ candidatas: c, articulo: "10090021", texto, motivo: "elegir_formula" })
  assert.deepEqual([p.texto, p.formulas.map((f) => f.code), p.articulos], ["¿Con qué fórmula?", ["H21-612-15 B (CAN)", "H21-620-15 B (CAN)"], undefined])
  // Elegido el H30 (una fórmula): directa
  p = N.pasoElegir({ candidatas: c, articulo: "10090028", texto, motivo: "elegir_formula" })
  assert.equal(p.directa.id, "c")
  // Un solo artículo con varias fórmulas: directo a las fórmulas
  p = N.pasoElegir({ candidatas: c.slice(0, 2), articulo: null, texto: N.MSJ_TRAER.elegir_formula, motivo: "elegir_formula" })
  assert.deepEqual([p.texto, p.formulas.map((f) => f.id)], ["¿Con qué fórmula?", ["a", "b"]])
  // ... con la fórmula del pedido que no estaba en la NP, queda el texto del servidor
  const noTiene = N.MSJ_TRAER.no_tiene_formula("H25 CAN")
  p = N.pasoElegir({ candidatas: c.slice(0, 2), articulo: null, texto: noTiene, motivo: "otro_articulo" })
  assert.deepEqual([p.texto, p.formulas.map((f) => f.id)], [noTiene, ["a", "b"]])
  // otro_articulo con un solo artículo y una fórmula: el botón del artículo (no se cambia sin tocarlo)
  p = N.pasoElegir({ candidatas: [c[2]], articulo: null, texto: noTiene, motivo: "otro_articulo" })
  assert.deepEqual([p.texto, p.articulos.map((g) => g.codigo)], [noTiene, ["10090028"]])
  // Un artículo que ya no está entre las candidatas: vuelve al primer paso
  p = N.pasoElegir({ candidatas: c, articulo: "99999999", texto, motivo: "elegir_formula" })
  assert.deepEqual(p.articulos.map((g) => g.codigo), ["10090021", "10090028"])
})

test("fechaEntregaPasada: válida y anterior a hoy → esa fecha; hoy, después, vacía o inválida → null", () => {
  const hoy = "2026-12-02"
  assert.equal(N.fechaEntregaPasada("2026-11-19", hoy), "2026-11-19")
  assert.equal(N.fechaEntregaPasada("2026-11-19 00:00:00", hoy), "2026-11-19")
  assert.equal(N.fechaEntregaPasada("2026-12-02", hoy), null)
  assert.equal(N.fechaEntregaPasada("2026-12-05", hoy), null)
  for (const malo of [null, undefined, "", "2026-13-40", "2026-02-30"]) assert.equal(N.fechaEntregaPasada(malo, hoy), null, String(malo))
})

test("fechaDelPedidoPorNp: solo la NP traída recién con «Buscar»; elegida de la lista o del sistema, no cambia la fecha", () => {
  const hoy = "2026-12-02"
  const traida = { traida: true, fecha_zomatik: "2026-12-05" }
  assert.equal(N.fechaDelPedidoPorNp(traida, true, hoy), "2026-12-05")
  assert.equal(N.fechaDelPedidoPorNp(traida, false, hoy), null) // elegida de la lista de NP con saldo
  assert.equal(N.fechaDelPedidoPorNp({ traida: false, fecha_zomatik: "2026-12-05" }, true, hoy), null) // del sistema
  assert.equal(N.fechaDelPedidoPorNp({ traida: true, fecha_zomatik: "2026-11-19" }, true, hoy), null) // ya pasó
  assert.equal(N.fechaDelPedidoPorNp({ traida: true, fecha_zomatik: null }, true, hoy), null)
})

test("completarConNpTraida: sin fórmula pone planta, fórmula y R/X de la NP; con fórmula (elegida mientras buscaba) no pisa nada", () => {
  const np = { plant_id: "p-can", formula_id: "f-can" }
  const vacio = { plant_id: "p-hud", formula_id: "", remito_tipo: "", client_id: "c1", quantity_m3: "8", arrival_date: "2026-12-03" }
  assert.deepEqual(N.completarConNpTraida(vacio, np, "X"), { ...vacio, plant_id: "p-can", formula_id: "f-can", remito_tipo: "X" })
  // R/X ya puesto: queda
  assert.equal(N.completarConNpTraida({ ...vacio, remito_tipo: "R" }, np, "X").remito_tipo, "R")
  // NP sin planta: queda la del pedido
  assert.equal(N.completarConNpTraida(vacio, { plant_id: null, formula_id: "f-can" }, "R").plant_id, "p-hud")
  // Ya eligieron fórmula: el mismo objeto, sin cambios
  const conFormula = { ...vacio, formula_id: "f-hud" }
  assert.equal(N.completarConNpTraida(conFormula, np, "X"), conFormula)
})

test("msjOtroDepositoPlanta: otra planta prendida → cambiá la planta; apagada → se cargan a mano; misma o ninguna → null", () => {
  const hud = { id: "p-hud", name: "Hudson" }
  assert.equal(N.msjOtroDepositoPlanta({ id: "p-can", name: "Canning", activo: true }, hud), "La NP es de Canning y el pedido de Hudson: cambiá la planta y la fórmula, o corregí la NP en Zomatik.")
  assert.equal(N.msjOtroDepositoPlanta({ id: "p-can", name: "Canning", activo: false }, hud), "La NP es de Canning: ahí las NP se cargan a mano en Zomatik.")
  assert.equal(N.msjOtroDepositoPlanta({ id: "p-hud", name: "Hudson", activo: true }, hud), null)
  assert.equal(N.msjOtroDepositoPlanta(null, hud), null)
})

test("candidatasDeNp: las fórmulas de la planta con renglón en la NP, con artículo y m³; bombeo y bomba no son candidatas", () => {
  const renglones = [
    { codigoArticulo: "10090020", nombreArticulo: "H21-620-15 B (CAN)", cantidad: 108 },
    { codigoArticulo: "10090030", nombreArticulo: "H30-620-15 B (CAN)", cantidad: 66 },
    { codigoArticulo: "20010010", nombreArticulo: "M3 BOMBEADOS", cantidad: 174 },
    { codigoArticulo: "20010001", nombreArticulo: "BOMBA DE ARRASTRE", cantidad: 3 },
  ]
  const formulas = [
    { id: "f-h21-620", code: "H21-620-15 B", zomatik_articulo_codigo: 10090020 },
    { id: "f-h21-612", code: "H21-612-15 B", zomatik_articulo_codigo: 10090020 },
    { id: "f-h30", code: "H30-620-15 B", zomatik_articulo_codigo: 10090030 },
    { id: "f-otra", code: "H30-620-10 C", zomatik_articulo_codigo: 10090014 },
    { id: "f-sin", code: "H8", zomatik_articulo_codigo: null },
  ]
  const c = N.candidatasDeNp(formulas, renglones)
  assert.deepEqual(c, [
    { id: "f-h21-612", code: "H21-612-15 B", articulo: "H21-620-15 B (CAN)", m3: 108, articuloCodigo: "10090020" },
    { id: "f-h21-620", code: "H21-620-15 B", articulo: "H21-620-15 B (CAN)", m3: 108, articuloCodigo: "10090020" },
    { id: "f-h30", code: "H30-620-15 B", articulo: "H30-620-15 B (CAN)", m3: 66, articuloCodigo: "10090030" },
  ])
  // De más de un artículo: «¿cuál programás?»; todas del mismo: «¿Qué fórmula?»
  assert.equal(N.msjElegirFormula(c), "La NP tiene más de un hormigón: ¿cuál programás?")
  assert.equal(N.msjElegirFormula(c.slice(0, 2)), "¿Qué fórmula?")
  // La ya elegida no se ofrece; sin renglones de fórmulas, ninguna
  assert.deepEqual(N.candidatasDeNp(formulas, renglones, "f-h30").map((x) => x.id), ["f-h21-612", "f-h21-620"])
  assert.deepEqual(N.candidatasDeNp(formulas, renglones.slice(2)), [])
  assert.equal(N.MSJ_TRAER.no_tiene_formula("H30-620-10 C"), "La NP no tiene H30-620-10 C. ¿Programás alguno de estos?")
})

const ART = { codigo: 10090014, nombre: "H30-620-10 C (HUD)" }
/** Lo leído de la NP 1195 (como lo devuelve el robot) y el pedido de MERVA en Hudson. */
const leida = (extra = {}) => ({
  fila: { codigo: 157919, numero: "NP 0001-00001195", cliente: "MERVA S.A.", estado: "PEN", autorizacion: { porAutorizar: false, conRemito: true }, ...(extra.fila || {}) },
  campos: { idcliente: "24644", numero: "0001-00001195", comprobante: "15", deposito: "113", depositoNombre: "REBUCRET", fecha_entrega: "2026-11-19", estado: "1", proyecto: 0, marcaSistema: false, ...(extra.campos || {}) },
  renglones: extra.renglones || [{ codigoArticulo: "10090014", nombreArticulo: "H30-620-10 C (HUD)", cantidad: 25 }],
  comprobantes: "comprobantes" in extra ? extra.comprobantes : { remitos: [], facturas: [] },
  pedido: { clienteCodigo: 24644, articulo: ART, depositoPlanta: 113, nombrePlanta: "Hudson", remito: null, ...(extra.pedido || {}) },
})

test("evaluarNpTraida: lista con los m³ del renglón y el R/X de la NP", () => {
  assert.deepEqual(N.evaluarNpTraida(leida()), { ok: true, m3: 25, avisos: [], remito: "R", proyecto: null })
  assert.deepEqual(N.evaluarNpTraida(leida({ campos: { comprobante: "16", numero: "0001-00002086" }, pedido: { remito: "X" } })).remito, "X")
})

test("evaluarNpTraida: un caso por motivo (8.3)", () => {
  const motivo = (x) => {
    const r = N.evaluarNpTraida(x)
    assert.equal(r.ok, false)
    return [r.motivo, r.error]
  }
  assert.deepEqual(motivo(leida({ fila: { estado: "ANU" } })), ["anulada", "Está anulada en Zomatik."])
  assert.deepEqual(motivo(leida({ campos: { estado: "0" } })), ["inactiva", "No está activa en Zomatik."])
  assert.deepEqual(motivo(leida({ campos: { estado: "" } }))[0], "inactiva") // sin el campo: falla cerrado
  assert.deepEqual(motivo(leida({ fila: { autorizacion: { porAutorizar: true, conRemito: false } } }))[0], "sin_autorizar")
  assert.deepEqual(motivo(leida({ fila: { autorizacion: { porAutorizar: false, conRemito: false } } }))[0], "sin_autorizar")
  assert.deepEqual(motivo(leida({ fila: { autorizacion: null } }))[0], "sin_autorizar")
  assert.deepEqual(motivo(leida({ campos: { idcliente: "99999" }, fila: { cliente: "OTRO SA" } })), ["otro_cliente", "Es de otro cliente: OTRO SA."])
  assert.deepEqual(motivo(leida({ renglones: [{ codigoArticulo: "10090020", nombreArticulo: "H21-620-10 C (CAN)", cantidad: 25 }] })), ["otro_articulo", "Es de otro hormigón: H21-620-10 C (CAN)."])
  assert.deepEqual(motivo(leida({ renglones: [{ codigoArticulo: "10090014", nombreArticulo: "H30-620-10 C (HUD)", cantidad: 10 }, { codigoArticulo: "10090014", nombreArticulo: "H30-620-10 C (HUD)", cantidad: 15 }] })), ["renglon_doble", "Tiene dos renglones de H30-620-10 C (HUD): no se puede traer."])
  assert.deepEqual(motivo(leida({ campos: { deposito: "104", depositoNombre: "PILAR" } })), ["otro_deposito", "Es del depósito PILAR y el pedido es de Hudson: corregilo en Zomatik."])
  assert.deepEqual(motivo(leida({ pedido: { depositoPlanta: null } }))[0], "otro_deposito")
  assert.deepEqual(motivo(leida({ campos: { comprobante: "16" }, pedido: { remito: "R" } })), ["otro_remito", "Es NP2 (remito X) y el pedido dice R."])
  assert.deepEqual(motivo(leida({ comprobantes: null })), ["comprobantes_ilegibles", "No se pudo saber si tiene remitos. Probá en un rato."])
  assert.deepEqual(motivo(leida({ comprobantes: { remitos: [{ numero: "RM 0099-00001000" }], facturas: [] } }))[0], "con_remitos")
  assert.deepEqual(motivo(leida({ renglones: [{ codigoArticulo: "10090014", nombreArticulo: "H30-620-10 C (HUD)", cantidad: 0 }] })), ["sin_m3", "No le quedan m³ en Zomatik."])
  assert.deepEqual(motivo(leida({ campos: { comprobante: "" } }))[0], "no_se_entiende")
  // Una NP del sistema (con su marca) no se trae, aunque todo lo demás esté bien
  assert.deepEqual(motivo(leida({ campos: { marcaSistema: true } })), ["del_sistema", N.MSJ_TRAER.del_sistema])
})

test("tieneMarcaDelSistema: la marca de hoy y la vieja con '·'; otras observaciones no", () => {
  assert.equal(N.tieneMarcaDelSistema(N.marcaNp("1a2b3c4d-0000-4000-8000-000000000001", 1)), true)
  assert.equal(N.tieneMarcaDelSistema("Obra X · Sistema Rebucret · pedido 1a2b3c4d · NP 2"), true)
  assert.equal(N.tieneMarcaDelSistema("Para facturar"), false)
  assert.equal(N.tieneMarcaDelSistema("Traida de Zomatik - NP 0001-00001195"), false)
  assert.equal(N.tieneMarcaDelSistema(null), false)
})

test("evaluarNpTraida: el orden (anulada gana a otro cliente; sin autorizar gana a otro hormigón)", () => {
  assert.equal(N.evaluarNpTraida(leida({ fila: { estado: "ANULADA" }, campos: { idcliente: "1" } })).motivo, "anulada")
  assert.equal(N.evaluarNpTraida(leida({ fila: { autorizacion: { porAutorizar: true, conRemito: false } }, renglones: [] })).motivo, "sin_autorizar")
  assert.equal(N.evaluarNpTraida(leida({ campos: { idcliente: "1", deposito: "104" } })).motivo, "otro_cliente")
})

test("evaluarNpTraida: avisos (proyecto, factura, otros renglones) y el alta sin cliente ni artículo", () => {
  const r = N.evaluarNpTraida(leida({
    campos: { proyecto: 576 },
    comprobantes: { remitos: [], facturas: [{ numero: "F2 0001-00002455" }] },
    renglones: [{ codigoArticulo: "10090014", nombreArticulo: "H30-620-10 C (HUD)", cantidad: 25 }, { codigoArticulo: "20010001", nombreArticulo: "BOMBA", cantidad: 1 }],
  }))
  assert.equal(r.ok, true)
  assert.equal(r.proyecto, 576)
  assert.equal(r.m3, 25)
  assert.deepEqual(r.avisos, ["Es de un proyecto.", "Tiene factura: al terminar, el ajuste lo hace Juan a mano.", "Tiene otros renglones: al terminar, el ajuste lo revisa una persona."])
  // Alta: sin cliente ni artículo se controla lo demás (y no hay m³ todavía)
  const alta = N.evaluarNpTraida(leida({ pedido: { clienteCodigo: null, articulo: null }, campos: { idcliente: "1" } }))
  assert.deepEqual([alta.ok, alta.m3], [true, null])
})

test("esLaNpTraida: mismo número y cliente; otro número, otro cliente o NP vs NP2 no", () => {
  const t = { clienteCodigo: 24644, numero: "NP 0001-00001195", comprobante: "15" }
  assert.equal(N.esLaNpTraida({ numero: "0001-00001195", idcliente: "24644", comprobante: "15" }, t), true)
  assert.equal(N.esLaNpTraida({ numero: "1-1195", idcliente: "24644" }, t), true) // sin comprobante en el form
  assert.equal(N.esLaNpTraida({ numero: "0001-00001196", idcliente: "24644", comprobante: "15" }, t), false)
  assert.equal(N.esLaNpTraida({ numero: "0001-00001195", idcliente: "15893", comprobante: "15" }, t), false)
  assert.equal(N.esLaNpTraida({ numero: "0001-00001195", idcliente: "24644", comprobante: "16" }, t), false)
  assert.equal(N.esLaNpTraida({ numero: "", idcliente: "24644" }, t), false)
})

test("textoOpcionElegida: el nombre del depósito elegido", () => {
  assert.equal(N.textoOpcionElegida(fxT("np-abierta-1195.html"), "deposito"), "REBUCRET")
  assert.equal(N.textoOpcionElegida(fxT("np-abierta-otro-deposito.html"), "deposito"), "PILAR")
  assert.equal(N.textoOpcionElegida(fxN("np-abierta.html"), "deposito"), "Canning")
  assert.equal(N.textoOpcionElegida("<html></html>", "deposito"), "")
})

// ===========================================================================
// 2. Lista cerrada (7.1 y 17): solo lectura y atada a una NP
// ===========================================================================

test("rutaLecturaNp: acepta abrir la NP, su detalle y sus comprobantes (con ESA NP); nada más", () => {
  const N1 = 157919
  assert.equal(W.rutaLecturaNp("modificar_pedidos.php?codigo=157919", "GET", N1), true)
  assert.equal(W.rutaLecturaNp("/modificar_pedidos.php?codigo=157919", "GET", N1), true)
  assert.equal(W.rutaLecturaNp("manage_pedidos.php?pedidos=157919&fcomprobante=15&fcuit=30&pedidos_unico=1731850000123456789&fdeposito=113&fproyecto=0&fcliente=24644&facopio=&forigen=1&flista=10251&rnd=7", "GET", N1), true)
  assert.equal(W.rutaLecturaNp("_comprobantes.php?ftarget=pedidos&ftargetid=157919", "GET", N1), true)
  assert.equal(W.rutaLecturaNp("_comprobantes.php?ftarget=pedidos&ftargetid=157919&rnd=7", "GET", N1), true)
  const rechazadas = [
    ["modificar_pedidos.php?codigo=157920", "GET"], // otro N
    ["modificar_pedidos.php?codigo=1579190", "GET"],
    ["modificar_pedidos.php", "GET"],
    ["_comprobantes.php?ftarget=pedidos&ftargetid=157920", "GET"],
    ["manage_pedidos.php?pedidos=157920&pedidos_unico=1", "GET"],
    ["manage_pedidos.php?pedidos=157919&pedidos=157920&pedidos_unico=1", "GET"],
    ["manage_pedidos.php?pedidos=157919&pedidos_unico=abc", "GET"],
    ["manage_pedidos.php?pedidos=157919&pedidos_unico=1&codigo=157919", "GET"],
    ["manage_pedidos.php?pedidos=157919&pedidos_unico=1&fborrar=5349824", "GET"],
    ["manage_pedidos.php?pedidos=157919&pedidos_unico=1&farticulo=1000015959", "GET"],
    ["manage_pedidos.php?pedidos=157919&pedidos_unico=1&fautorizar=1", "GET"],
    ["manage_pedidos.php?pedidos=157919&pedidos_unico=1&faccion=1", "GET"],
    ["grabar_pedidos.php?codigo=157919", "GET"],
    ["grabar_pedidos.php?codigo=157919", "POST"],
    ["modificar_pedidos.php?codigo=157919", "POST"], // cualquier POST
    ["_comprobantes.php?ftarget=pedidos&ftargetid=157919", "POST"],
    [W.RUTA_AUTORIZAR_NP, "POST"],
    ["_autorizarpedido.php?autorizar=157919", "GET"],
    ["remitir_ordenfabricacion.php?codigo=157919", "GET"],
    ["listado_pedidosdevolucion.php?pedido=157919", "GET"],
    // Links de ACCIÓN de la fila del listado (REAL 17/11): un GET ejecuta
    ["set_pedidos_entregaaprobada.php?codigo=157919", "GET"],
    ["borrar_pedidos.php?codigo=157919", "GET"],
    ["generar_pedido.php?codigo=157919", "GET"],
    ["modificar_remitos.php?pedido=157919", "GET"],
    ["listado_pedidos.php?enviado=1", "POST"], // el listado va por la lectura de siempre, no por este grupo
  ]
  for (const [r, m] of rechazadas) assert.equal(W.rutaLecturaNp(r, m, N1), false, `${m} ${r}`)
  // Sin una NP válida, nada
  assert.equal(W.rutaLecturaNp("modificar_pedidos.php?codigo=0", "GET", 0), false)
  assert.equal(W.rutaLecturaNp("modificar_pedidos.php?codigo=1.5", "GET", 1.5), false)
  // Y la lectura de siempre sigue sin dejar ninguno de los links de acción
  for (const r of ["set_pedidos_entregaaprobada.php?codigo=157919", "borrar_pedidos.php?codigo=157919", "generar_pedido.php?codigo=157919", "remitir_ordenfabricacion.php?codigo=157919", "modificar_pedidos.php?codigo=157919"]) assert.equal(W.rutaPermitida(r, "GET"), false, r)
})

// ===========================================================================
// 3. Robot de solo lectura (navegador simulado)
// ===========================================================================

/** Navegador simulado: cada ruta tiene que pasar la lista cerrada (la lectura de siempre o, con `codigo`, la de esa NP). */
function navFalso(rutas, { codigo = null } = {}) {
  const nav = {
    suc: "18",
    llamadas: [],
    async sucursal(id) { nav.llamadas.push({ m: "SUC", ruta: id }); nav.suc = id; return true },
    async get(ruta) { return responder("GET", ruta) },
    async post(ruta, cuerpo) { return responder("POST", ruta, cuerpo ? Buffer.from(cuerpo).toString("latin1") : "") },
  }
  async function responder(m, ruta, cuerpo = null) {
    nav.llamadas.push({ m, ruta, suc: nav.suc, cuerpo })
    assert.ok(W.rutaPermitida(ruta, m) || (codigo !== null && W.rutaLecturaNp(ruta, m, codigo)), `ruta fuera de la lista cerrada: ${m} ${ruta}`)
    const r = rutas.find(([mm, re]) => mm === m && re.test(ruta))
    if (!r) throw new Error(`ruta no simulada: ${m} ${ruta}`)
    return typeof r[2] === "function" ? r[2]({ ruta, cuerpo, suc: nav.suc }) : r[2]
  }
  return nav
}
const navListado = (html) => navFalso([
  ["GET", /^listado_pedidos\.php$/, resp(fxN("listado-buscador.html"))],
  ["POST", /^listado_pedidos\.php\?enviado=1$/, typeof html === "function" ? html : resp(html)],
])
const navNp = (codigo, { pagina = fxT("np-abierta-1195.html"), detalle = fxT("detalle-1195.html"), comprobantes = fxA("comprobantes-sin-nada.html") } = {}) => navFalso([
  ["GET", new RegExp(`^modificar_pedidos\\.php\\?codigo=${codigo}$`), resp(pagina)],
  ["GET", /^manage_pedidos\.php\?/, resp(detalle)],
  ["GET", new RegExp(`^_comprobantes\\.php\\?ftarget=pedidos&ftargetid=${codigo}`), comprobantes === null ? resp("<html>Error</html>", 500) : resp(comprobantes)],
], { codigo })

test("buscarNpPorNumero: una fila (autorizada), sin total; el filtro es solo el número", async () => {
  const nav = navListado(fxT("listado-1195.html"))
  const r = await R.buscarNpPorNumero(nav, { numero: "0001-00001195", comprobante: null })
  assert.deepEqual(r.filas, [{ codigo: 157919, numero: "NP 0001-00001195", cliente: "MERVA S.A.", estado: "PEN", autorizacion: { porAutorizar: false, conRemito: true } }])
  sinMontos(r)
  const post = nav.llamadas.find((l) => l.m === "POST")
  const q = new URLSearchParams(post.cuerpo)
  assert.equal(q.get("bus_numero"), "0001-00001195")
  assert.equal(q.get("bus_sucursal"), "18")
  assert.equal(q.get("bus_fechad"), "")
  // Solo la sucursal 18 y lectura
  assert.ok(nav.llamadas.filter((l) => l.m === "SUC").every((l) => l.ruta === "18"))
  assert.ok(nav.llamadas.every((l) => l.m !== "GET" || !/set_|borrar_|generar_|remitir_/.test(l.ruta)))
})

test("buscarNpPorNumero: NP y NP2 con el mismo número (dos filas; con el prefijo, una); ninguna; sin autorizar", async () => {
  let r = await R.buscarNpPorNumero(navListado(fxT("listado-np-y-np2.html")), { numero: "0001-00002086", comprobante: null })
  assert.deepEqual(r.filas.map((f) => f.numero), ["NP2 0001-00002086", "NP 0001-00002086"])
  r = await R.buscarNpPorNumero(navListado(fxT("listado-np-y-np2.html")), { numero: "0001-00002086", comprobante: "16" })
  assert.deepEqual(r.filas.map((f) => [f.codigo, f.numero]), [[157767, "NP2 0001-00002086"]])
  r = await R.buscarNpPorNumero(navListado(fxN("listado-vacio.html").replace("<html>", `<html><form name="frm_selsuc"><select name="selsuc"><option value="18" selected>R</option></select></form>`)), { numero: "0001-00001195", comprobante: null })
  assert.deepEqual(r.filas, [])
  r = await R.buscarNpPorNumero(navListado(fxT("listado-sin-autorizar.html")), { numero: "0001-00001195", comprobante: null })
  assert.deepEqual(r.filas[0].autorizacion, { porAutorizar: true, conRemito: false })
  // Otro número en el listado (el filtro no anduvo): no se toma
  r = await R.buscarNpPorNumero(navListado(fxN("listado-1176.html").replace("<html>", `<html><form name="frm_selsuc"><select name="selsuc"><option value="18" selected>R</option></select></form>`)), { numero: "0001-00001195", comprobante: null })
  assert.deepEqual(r.filas, [])
})

test("buscarNpPorNumero: el listado de otra sucursal (frm_selsuc ≠ 18) o paginado → formato", async () => {
  await assert.rejects(R.buscarNpPorNumero(navListado(({ }) => conSuc("17", fxT("listado-1195.html").replace(/<form method="post" action="" name="frm_selsuc">[\s\S]*?<\/form>/, ""))), { numero: "0001-00001195", comprobante: null }), (e) => e.codigo === "formato" && /otra sucursal/.test(e.message))
  await assert.rejects(R.buscarNpPorNumero(navListado(fxT("listado-1195.html").replace("</table>", "</table>Pagina 1 de 3")), { numero: "0001-00001195", comprobante: null }), (e) => e.codigo === "formato")
  // Sin el buscador (Zomatik cambió la página): formato, no un error nuestro
  const sinBuscador = navFalso([["GET", /^listado_pedidos\.php$/, resp("<html><body>Mantenimiento</body></html>")]])
  await assert.rejects(R.buscarNpPorNumero(sinBuscador, { numero: "0001-00001195", comprobante: null }), (e) => e.codigo === "formato" && e.paso === "listado" && !("recorte" in e))
})

test("leerNpParaTraer: la NP abierta REAL (28/10) + su detalle + sin comprobantes → cliente, depósito, fecha y un renglón", async () => {
  const pagina = fxN("np-abierta.html").replaceAll("{{CODIGO}}", "157767").replace("{{OBS}}", "").replace("{{NUMERO}}", "0001-00002086").replace("{{RENGLONES}}", "")
  const nav = navNp(157767, { pagina, detalle: fxN("detalle-np-abierta.html") })
  const r = await R.leerNpParaTraer(nav, { codigo: 157767, numero: "NP2 0001-00002086", comprobante: "16" }, { azar: () => 7 })
  assert.deepEqual(r.campos, { idcliente: "15893", numero: "0001-00002086", comprobante: "15", deposito: "116", depositoNombre: "Canning", fecha_entrega: "2026-10-23", estado: "1", proyecto: 0, marcaSistema: false })
  assert.deepEqual(r.renglones, [{ codigoArticulo: "10090020", nombreArticulo: "H21-620-10 C (CAN)", cantidad: 1 }])
  assert.deepEqual(r.comprobantes, { remitos: [], facturas: [] })
  sinMontos(r)
  // El detalle se cargó como la página (pedidos=N), sin agregar ni borrar
  const man = nav.llamadas.find((l) => /^manage_pedidos/.test(l.ruta))
  assert.match(man.ruta, /^manage_pedidos\.php\?pedidos=157767&/)
  assert.doesNotMatch(man.ruta, /fborrar|farticulo|fautorizar/)
  assert.ok(nav.llamadas.every((l) => l.m !== "POST"))
})

test("leerNpParaTraer: la 1195 (captura del 17/11) y con remito + factura", async () => {
  let r = await R.leerNpParaTraer(navNp(157919), { codigo: 157919, numero: "NP 0001-00001195", comprobante: "15" }, { azar: () => 7 })
  assert.deepEqual(r.campos, { idcliente: "24644", numero: "0001-00001195", comprobante: "15", deposito: "113", depositoNombre: "REBUCRET", fecha_entrega: "2026-11-19", estado: "1", proyecto: 0, marcaSistema: false })
  assert.deepEqual(r.renglones, [{ codigoArticulo: "10090014", nombreArticulo: "H30-620-10 C (HUD)", cantidad: 25 }])
  sinMontos(r)
  r = await R.leerNpParaTraer(navNp(157919, { comprobantes: fxA("comprobantes-con-factura.html") }), { codigo: 157919, numero: "NP 0001-00001195", comprobante: "15" })
  assert.deepEqual(r.comprobantes, { remitos: [{ numero: "RM2 0099-00002758" }], facturas: [{ numero: "F2 0001-00002455" }] })
  r = await R.leerNpParaTraer(navNp(157919, { comprobantes: fxT("comprobantes-solo-factura.html") }), { codigo: 157919, numero: "NP 0001-00001195", comprobante: "15" })
  assert.deepEqual(r.comprobantes, { remitos: [], facturas: [{ numero: "F2 0001-00002455" }] })
  r = await R.leerNpParaTraer(navNp(157919, { comprobantes: null }), { codigo: 157919, numero: "NP 0001-00001195", comprobante: "15" })
  assert.equal(r.comprobantes, null)
})

test("leerNpParaTraer: otra NP en la página, otro número, sin form o sin detalle → formato", async () => {
  const leer = (o, d = {}) => R.leerNpParaTraer(navNp(157919, o), { codigo: 157919, numero: "NP 0001-00001195", comprobante: "15", ...d })
  await assert.rejects(leer({ pagina: fxT("np-abierta-1195.html").replace('name="pedidos" value="157919"', 'name="pedidos" value="157920"') }), (e) => e.codigo === "formato")
  await assert.rejects(leer({}, { numero: "NP 0001-00001196" }), (e) => e.codigo === "formato" && /otro número/.test(e.message))
  await assert.rejects(leer({ pagina: "<html>Error</html>" }), (e) => e.codigo === "formato")
  await assert.rejects(leer({ detalle: "<html>Error</html>" }), (e) => e.codigo === "formato")
})

test("leerNpParaAjuste con NP traída (sin la marca): sigue si número y cliente coinciden; 'revisar' con otro cliente", async () => {
  const COD = 157919
  const nav = () => navFalso([
    ["GET", /^modificar_pedidos\.php\?codigo=157919$/, resp(fxT("np-abierta-1195.html"))],
    ["GET", /^manage_pedidos\.php\?/, resp(fxT("detalle-1195.html"))],
    ["GET", /^listado_pedidos\.php$/, resp(fxN("listado-buscador.html"))],
    ["POST", /^listado_pedidos\.php\?enviado=1$/, resp(fxT("listado-1195.html"))],
  ], { codigo: COD })
  const d = { codigo: COD, numero: "NP 0001-00001195", marca: "A mano - NP 0001-00001195", articuloCodigo: 10090014, articuloNombre: "H30-620-10 C (HUD)" }
  // Sin `traida`: como siempre, frena por la marca
  await assert.rejects(R.leerNpParaAjuste(nav(), d), /marca del sistema/)
  const l = await R.leerNpParaAjuste(nav(), { ...d, traida: { clienteCodigo: 24644, numero: "NP 0001-00001195", comprobante: "15" } })
  assert.equal(l.cantidad, 25)
  await assert.rejects(R.leerNpParaAjuste(nav(), { ...d, traida: { clienteCodigo: 15893, numero: "NP 0001-00001195", comprobante: "15" } }), /marca del sistema/)
  await assert.rejects(R.leerNpParaAjuste(nav(), { ...d, traida: { clienteCodigo: 24644, numero: "NP2 0001-00001195", comprobante: "16" } }), /marca del sistema/)
})

// ===========================================================================
// 4. Servidor: traerNp con la base simulada
// ===========================================================================

const HUD = "22222222-2222-4222-8222-222222222222"
const CAN = "11111111-1111-4111-8111-111111111111"
const PED = "1a2b3c4d-0000-4000-8000-000000000001"
const OTRO_PED = "9f9f9f9f-0000-4000-8000-000000000002"
const MERVA = "c-merva"

const tablasTraer = (extra = {}) => ({
  plants: [{ id: HUD, name: "Hudson" }, { id: CAN, name: "Canning" }],
  zomatik_np_config: [{ plant_id: HUD, activo: true, desde: "2026-10-01T00:00:00.000Z", deposito: 113, exigir_np: "aviso", aviso_hasta: null }, { plant_id: CAN, activo: true, desde: "2026-10-01T00:00:00.000Z", deposito: 116, exigir_np: "aviso", aviso_hasta: null }],
  clients: [{ id: MERVA, name: "MERVA S.A.", zomatik_codigo: 24644 }, { id: "c-sin", name: "SIN VINCULO", zomatik_codigo: null }, { id: "c-otro", name: "OTRO", zomatik_codigo: 99999 }],
  formulas: [
    { id: "f-hud", code: "H30 HUD", plant_id: HUD, zomatik_articulo_codigo: 10090014, zomatik_articulo_nombre: "H30-620-10 C (HUD)" },
    { id: "f-can", code: "H21 CAN", plant_id: CAN, zomatik_articulo_codigo: 10090020, zomatik_articulo_nombre: "H21-620-10 C (CAN)" },
    { id: "f-sin", code: "H8 HUD", plant_id: HUD, zomatik_articulo_codigo: null, zomatik_articulo_nombre: null },
  ],
  zomatik_articulos: [{ codigo: 10090014, nombre: "H30-620-10 C (HUD)", codigo_sistema: 1000016000 }],
  scheduled_dispatches: [{ id: PED, status: "scheduled", quantity_m3: 8, plant_id: HUD, client_id: MERVA, construction_site_id: "o1", formula_id: "f-hud", scheduled_arrival_time: "2026-11-20T11:00:00.000Z", created_at: "2026-11-17T12:00:00.000Z", created_by: "Titan" }],
  construction_sites: [{ id: "o1", name: "Las Lomas" }],
  zomatik_np: [], zomatik_np_uso: [], zomatik_np_pedido: [], zomatik_np_excepciones: [], zomatik_np_ajustes: [], activity_log: [], integraciones: [],
  ...extra,
})

/** Dependencias simuladas: Zomatik con la NP 1195 (o lo que se pase) y el reloj del turno. */
function depTraer({ listado = fxT("listado-1195.html"), pagina, detalle, comprobantes, alLeer, falla, demoraLogin = 0 } = {}) {
  const cuenta = { lectura: 0, lecturaNp: [], esperas: 0, requestsNp: 0 }
  let reloj = 1_000_000
  const dep = {
    navegadorLectura: async () => {
      cuenta.lectura++
      reloj += demoraLogin // un login lento (el reloj simulado avanza)
      if (falla) throw falla
      // listado null: Zomatik muestra la página sin el buscador
      return listado === null ? navFalso([["GET", /^listado_pedidos\.php$/, resp("<html><body>Mantenimiento</body></html>")]]) : navListado(listado)
    },
    navegadorLecturaNp: async (codigo) => {
      cuenta.lecturaNp.push(codigo)
      const nav = navNp(codigo, { pagina, detalle, comprobantes })
      const get = nav.get
      nav.get = async (r) => {
        cuenta.requestsNp++
        const x = await get(r)
        if (/^_comprobantes/.test(r)) alLeer?.()
        return x
      }
      return nav
    },
    robot: { buscarNpPorNumero: R.buscarNpPorNumero, leerNpParaTraer: R.leerNpParaTraer },
    ahora: () => reloj,
    esperar: async (ms) => { cuenta.esperas++; reloj += ms },
  }
  return { dep, cuenta }
}

const traer = (sb, dep, extra = {}) => T.traerNp({ numero: "1195", plantId: HUD, clientId: MERVA, formulaId: "f-hud", remito: null, usuario: "Titan", sb, dep, ...extra })

test("traerNp: registra la NP 1195 (fila de 6.8 exacta), Actividad sin montos, turno tomado y soltado", async () => {
  const sb = baseFalsa(tablasTraer())
  const { dep, cuenta } = depTraer()
  const r = await traer(sb, dep)
  assert.equal(r.ok, true, r.error)
  assert.equal(r.yaEstaba, false)
  assert.equal(r.remito, "R")
  assert.deepEqual(r.avisos, [])
  assert.deepEqual([r.np.numero, r.np.libre, r.np.m3, r.np.traida, r.np.remito, r.np.client_id, r.np.formula_id, r.np.plant_id], ["NP 0001-00001195", 25, 25, true, "R", MERVA, "f-hud", HUD])
  sinMontos(r)
  assert.equal(sb.db.zomatik_np.length, 1)
  const f = sb.db.zomatik_np[0]
  const { id, created_at, updated_at, ok_at, saldo_desde, ...resto } = f
  assert.ok(ok_at && saldo_desde)
  assert.deepEqual(resto, {
    scheduled_dispatch_id: null, n: 1, marca: "Traida de Zomatik - NP 0001-00001195", tipo: "nueva", proyecto_codigo: null, es_adicional: false,
    plant_id: HUD, client_id: MERVA, formula_id: "f-hud", fecha: "2026-11-19", fecha_zomatik: "2026-11-19", m3: 25,
    estado: "ok", paso: "autorizada", numero: "NP 0001-00001195", zomatik_codigo: 157919, sucursal: "18",
    created_by: "Titan", intentos: 0, proximo_intento: null, mensaje: null, vendedor_usuario_id: null,
    // los que pone la base simulada al insertar
    disponible_m3: null, en_curso_desde: null, saldo_decision: null,
  })
  // Actividad
  const act = sb.db.activity_log.filter((a) => a.details?.["Qué pasó"] === "NP traída de Zomatik")
  assert.equal(act.length, 1)
  assert.deepEqual(act[0].details, { "Qué pasó": "NP traída de Zomatik", NP: "NP 0001-00001195", Cliente: "MERVA S.A.", Hormigón: "H30-620-10 C (HUD)", "m³": 25, Entrega: "2026-11-19", Planta: "Hudson", Marca: "Traida de Zomatik - NP 0001-00001195" })
  assert.equal(act[0].action, "crear")
  assert.equal(act[0].entity_id, null)
  sinMontos(sb.db.activity_log)
  // Turno: tomado y soltado; Zomatik se leyó una vez, con la NP 157919
  assert.ok(sb.llamadas.includes("zomatik_robot_tomar"))
  assert.ok(sb.llamadas.includes("zomatik_robot_soltar"))
  assert.equal(sb.db.integraciones.filter((x) => x.clave === "zomatik_robot").length, 0)
  assert.deepEqual([cuenta.lectura, cuenta.lecturaNp], [1, [157919]])
})

test("traerNp: buscar dos veces la misma NP no crea dos filas (la segunda, 'ya estaba' sin leer Zomatik)", async () => {
  const sb = baseFalsa(tablasTraer())
  const a = depTraer()
  assert.equal((await traer(sb, a.dep)).ok, true)
  const b = depTraer()
  for (const numero of ["1195", "0001-00001195", "NP 0001-00001195"]) {
    const r = await traer(sb, b.dep, { numero })
    assert.deepEqual([r.ok, r.yaEstaba, r.np.libre], [true, true, 25], numero)
  }
  assert.equal(sb.db.zomatik_np.length, 1)
  assert.deepEqual([b.cuenta.lectura, b.cuenta.lecturaNp.length], [0, 0])
})

/** La fila de MERVA del 17/11 (antecedente de la spec), sin pedido. */
const filaMerva = (extra = {}) => ({
  id: "np-merva", scheduled_dispatch_id: null, n: 1, marca: "A mano - NP 0001-00001195", tipo: "nueva", es_adicional: false, proyecto_codigo: null, plant_id: HUD, client_id: MERVA, formula_id: "f-hud",
  fecha: "2026-11-19", m3: 25, estado: "ok", paso: "a_mano", mensaje: null, numero: "NP 0001-00001195", zomatik_codigo: 157919, sucursal: "18", disponible_m3: null, intentos: 0,
  proximo_intento: null, en_curso_desde: null, created_at: "2026-11-17T12:00:00.000Z", updated_at: "2026-11-17T12:00:00.000Z", saldo_decision: null, saldo_desde: null, fecha_zomatik: "2026-11-19", ...extra,
})

test("traerNp: la fila de MERVA del 17/11 se encuentra sin llamar a Zomatik; si otro pedido la usa entera, 'usada'", async () => {
  let sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva()] }))
  const { dep, cuenta } = depTraer()
  let r = await traer(sb, dep)
  assert.deepEqual([r.ok, r.yaEstaba, r.np.id, r.np.libre, r.np.traida], [true, true, "np-merva", 25, true])
  assert.deepEqual([cuenta.lectura, cuenta.lecturaNp.length], [0, 0])
  assert.ok(!sb.llamadas.includes("zomatik_robot_tomar"))
  // Otro pedido activo usa 10: se ofrece con 15 libres y el aviso
  sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva()], zomatik_np_uso: [{ id: "u1", np_id: "np-merva", scheduled_dispatch_id: PED, m3: 10, activo: true, motivo: null, despachado_fijo: null, created_at: "2026-11-17T13:00:00Z" }] }))
  r = await traer(sb, dep)
  assert.deepEqual([r.ok, r.np.libre, r.avisos], [true, 15, ["Otro pedido ya usa 10 m³."]])
  // La usa entera
  sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva()], zomatik_np_uso: [{ id: "u1", np_id: "np-merva", scheduled_dispatch_id: PED, m3: 25, activo: true, motivo: null, despachado_fijo: null, created_at: "2026-11-17T13:00:00Z" }] }))
  r = await traer(sb, dep)
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "usada", "Ya la usa otro pedido y no le quedan m³ libres."])
  assert.deepEqual([cuenta.lectura, cuenta.lecturaNp.length], [0, 0])
})

test("traerNp: ya en el sistema pero no sirve (anulada, revisar, otra planta, otro cliente, cerrada, NP2 con el pedido en R)", async () => {
  const caso = async (fila, extra = {}) => {
    const sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva(fila)] }))
    const r = await traer(sb, depTraer().dep, extra)
    assert.equal(r.ok, false)
    return [r.motivo, r.error]
  }
  assert.deepEqual((await caso({ estado: "vaciada" }))[0], "anulada_sistema")
  assert.deepEqual((await caso({ estado: "anulada" }))[0], "anulada_sistema")
  assert.deepEqual((await caso({ estado: "revisar" }))[0], "revisar")
  assert.deepEqual(await caso({ plant_id: CAN }), ["otra_planta", "Es de otra planta."])
  assert.deepEqual(await caso({ client_id: "c-otro" }), ["otro_cliente", "Es de otro cliente: OTRO."])
  assert.deepEqual((await caso({ saldo_decision: "devolver" }))[0], "cerrada")
  assert.deepEqual(await caso({ numero: "NP2 0001-00001195", marca: "A mano - NP2 0001-00001195" }, { remito: "R" }), ["otro_remito", "Es NP2 (remito X) y el pedido dice R."])
  // NP y NP2 con ese número en el sistema y sin prefijo: ambigua
  const sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva(), filaMerva({ id: "np-2", numero: "NP2 0001-00001195", marca: "A mano - NP2 0001-00001195" })] }))
  assert.equal((await traer(sb, depTraer().dep)).motivo, "ambigua")
})

test("traerNp: si otro la trajo en el mismo momento (23505 por la marca), se usa esa como 'ya estaba'", async () => {
  let sb
  const { dep } = depTraer({ alLeer: () => sb.db.zomatik_np.push(filaMerva({ id: "np-otro", marca: "Traida de Zomatik - NP 0001-00001195", paso: "autorizada" })) })
  sb = baseFalsa(tablasTraer())
  const r = await traer(sb, dep)
  assert.deepEqual([r.ok, r.yaEstaba, r.np.id], [true, true, "np-otro"])
  assert.equal(sb.db.zomatik_np.length, 1)
  assert.equal(sb.db.activity_log.filter((a) => a.details?.["Qué pasó"] === "NP traída de Zomatik").length, 0)
})

test("traerNp: con el robot ocupado, espera hasta 15 s (reloj simulado) y dice 'ocupado' sin tocar Zomatik ni la base", async () => {
  const sb = baseFalsa(tablasTraer({ integraciones: [{ clave: "zomatik_robot", valor: new Date(Date.now() + 120_000).toISOString(), conectado_por: "otro·robot" }] }))
  const { dep, cuenta } = depTraer()
  const r = await traer(sb, dep)
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "ocupado", "Zomatik está ocupado con otra tarea. Probá en un minuto."])
  assert.equal(cuenta.esperas, 5) // 3 s × 5 = 15 s
  assert.deepEqual([cuenta.lectura, cuenta.lecturaNp.length, sb.db.zomatik_np.length], [0, 0, 0])
  // el turno del otro sigue siendo del otro
  assert.equal(sb.db.integraciones.find((x) => x.clave === "zomatik_robot").conectado_por, "otro·robot")
})

test("traerNp: llave apagada, número de otra serie o mal escrito → sin Zomatik; datos que no sirven → 'datos' o sin vínculo", async () => {
  const apagada = tablasTraer()
  apagada.zomatik_np_config[0].activo = false
  let sb = baseFalsa(apagada)
  const { dep, cuenta } = depTraer()
  assert.deepEqual([(await traer(sb, dep)).motivo, (await traer(sb, dep)).error], ["apagada", "NP: se carga a mano en Zomatik."])
  sb = baseFalsa(tablasTraer())
  assert.deepEqual(await traer(sb, dep, { numero: "7706" }).then((r) => [r.motivo, r.error]), ["otra_serie", "Ese número no es de Rebucret (van del 1000 al 5999)."])
  assert.equal((await traer(sb, dep, { numero: "abc" })).motivo, "formato")
  assert.equal((await traer(sb, dep, { clientId: "c-sin" })).motivo, "cliente_sin_vinculo")
  assert.equal((await traer(sb, dep, { formulaId: "f-sin" })).motivo, "formula_sin_vinculo")
  assert.equal((await traer(sb, dep, { formulaId: "f-can" })).motivo, "datos") // fórmula de otra planta
  assert.equal((await traer(sb, dep, { plantId: "33333333-3333-4333-8333-333333333333" })).motivo, "datos")
  assert.deepEqual([cuenta.lectura, cuenta.lecturaNp.length, sb.db.zomatik_np.length], [0, 0, 0])
  assert.ok(!sb.llamadas.includes("zomatik_robot_tomar"))
})

test("traerNp: cada rechazo de Zomatik no registra nada y suelta el turno", async () => {
  const casos = [
    [{ listado: fxN("listado-vacio.html").replace("<html>", `<html><form name="frm_selsuc"><select name="selsuc"><option value="18" selected>R</option></select></form>`) }, {}, "no_existe"],
    [{ listado: fxT("listado-np-y-np2.html") }, { numero: "2086" }, "ambigua"],
    [{ pagina: fxT("np-abierta-otro-cliente.html") }, {}, "otro_cliente"],
    [{ pagina: fxT("np-abierta-otro-deposito.html") }, {}, "otro_deposito"],
    [{ listado: fxT("listado-sin-autorizar.html") }, {}, "sin_autorizar"],
    [{ comprobantes: fxA("comprobantes-con-factura.html") }, {}, "con_remitos"],
    [{ comprobantes: null }, {}, "comprobantes_ilegibles"],
    [{}, { remito: "X" }, "otro_remito"],
    [{ pagina: fxT("np-abierta-1195.html").replace('<option value="1" selected>Activo</option>', '<option value="1">Activo</option>').replace('<option value="0">Invisible</option>', '<option value="0" selected>Invisible</option>') }, {}, "inactiva"],
    [{ detalle: fxT("detalle-1195.html").replace("10090014", "10090020").replace("H30-620-10 C (HUD)", "H21-620-10 C (CAN)") }, {}, "otro_articulo"],
  ]
  for (const [z, extra, motivo] of casos) {
    const sb = baseFalsa(tablasTraer())
    const r = await traer(sb, depTraer(z).dep, extra)
    assert.equal(r.ok, false, motivo)
    assert.equal(r.motivo, motivo, `${motivo}: ${r.error}`)
    assert.equal(sb.db.zomatik_np.length, 0, motivo)
    assert.equal(sb.db.integraciones.filter((x) => x.clave === "zomatik_robot").length, 0, `${motivo}: turno sin soltar`)
    sinMontos(r)
  }
  const r = await traer(baseFalsa(tablasTraer()), depTraer({ pagina: fxT("np-abierta-otro-cliente.html") }).dep)
  assert.equal(r.error, "Es de otro cliente: MERVA S.A.") // la razón social de la fila del listado
})

test("traerNp: Zomatik no responde → 'zomatik'; no se entiende → 'no_se_entiende' con el recorte en Actividad; nada registrado", async () => {
  let sb = baseFalsa(tablasTraer())
  let r = await traer(sb, depTraer({ falla: Object.assign(new Error("No se pudo conectar con Zomatik"), { codigo: "sin_respuesta" }) }).dep)
  assert.deepEqual([r.motivo, r.error, sb.db.zomatik_np.length], ["zomatik", "Zomatik no responde ahora. Probá en unos minutos.", 0])
  sb = baseFalsa(tablasTraer())
  const raro = "<html><body>Cambió todo $ 225.000</body></html>"
  r = await traer(sb, depTraer({ pagina: raro }).dep)
  assert.deepEqual([r.motivo, sb.db.zomatik_np.length], ["no_se_entiende", 0])
  const a = sb.db.activity_log.find((x) => /no se entendió/.test(x.details?.["Qué pasó"] || ""))
  // En Actividad, solo el paso y el largo: nunca el HTML (puede tener montos)
  assert.deepEqual(a.details, { "Qué pasó": "Traer NP de Zomatik: no se entendió la NP", Paso: "abrir_np", Mensaje: "Zomatik mostró la NP de una forma que no se entiende (no se abrió la NP).", "Largo de la respuesta": raro.length })
  sinMontos(sb.db.activity_log)
  assert.equal(sb.db.integraciones.filter((x) => x.clave === "zomatik_robot").length, 0)
  // Sin el buscador de pedidos: no_se_entiende (no un 500)
  sb = baseFalsa(tablasTraer())
  r = await traer(sb, depTraer({ listado: null }).dep)
  assert.deepEqual([r.motivo, sb.db.zomatik_np.length], ["no_se_entiende", 0])
  assert.equal(sb.db.activity_log.find((x) => /no se entendió/.test(x.details?.["Qué pasó"] || "")).details.Paso, "listado")
  // Una ruta fuera de la lista cerrada es nuestra: se tira (la ruta contesta 500 y avisa)
  sb = baseFalsa(tablasTraer())
  await assert.rejects(traer(sb, depTraer({ falla: Object.assign(new Error("Ruta de Zomatik no permitida"), { codigo: "ruta_no_permitida" }) }).dep), /no permitida/)
  assert.equal(sb.db.integraciones.filter((x) => x.clave === "zomatik_robot").length, 0)
})

test("traerNp: avisos con factura y con otros renglones (se trae igual)", async () => {
  const sb = baseFalsa(tablasTraer())
  const dosRenglones = fxT("detalle-1195.html").replace(/(<tr>\s*<td class="itemformulario" >[\s\S]*?<\/tr>)/, (x) => x + x.replaceAll("5349824", "5349825").replace("10090014", "20010001").replace("H30-620-10 C (HUD)", "SERVICIO DE BOMBA"))
  const r = await traer(sb, depTraer({ detalle: dosRenglones, comprobantes: fxT("comprobantes-solo-factura.html") }).dep)
  assert.equal(r.ok, true, r.error)
  assert.deepEqual(r.avisos, ["Tiene factura: al terminar, el ajuste lo hace Juan a mano.", "Tiene otros renglones: al terminar, el ajuste lo revisa una persona."])
  assert.equal(sb.db.zomatik_np[0].m3, 25) // solo el renglón del artículo de la fórmula
})

test("traerNp en el alta: el cliente y la fórmula salen de la NP; con dos fórmulas, elegir (sin registrar); cliente que no está", async () => {
  // Una sola fórmula de Hudson con ese artículo
  let sb = baseFalsa(tablasTraer())
  let r = await traer(sb, depTraer().dep, { clientId: null, formulaId: null })
  assert.equal(r.ok, true, r.error)
  assert.deepEqual([sb.db.zomatik_np[0].client_id, sb.db.zomatik_np[0].formula_id, r.remito], [MERVA, "f-hud", "R"])
  // Dos fórmulas: elegir, y nada registrado
  const t = tablasTraer()
  t.formulas.push({ id: "f-hud-b", code: "H30 HUD bombeable", plant_id: HUD, zomatik_articulo_codigo: 10090014, zomatik_articulo_nombre: "H30-620-10 C (HUD)" })
  sb = baseFalsa(t)
  r = await traer(sb, depTraer().dep, { clientId: null, formulaId: null })
  assert.deepEqual([r.ok, r.motivo, r.error, r.elegirFormula], [false, "elegir_formula", "¿Qué fórmula?", [{ id: "f-hud", code: "H30 HUD", articulo: "H30-620-10 C (HUD)", m3: 25, articuloCodigo: "10090014" }, { id: "f-hud-b", code: "H30 HUD bombeable", articulo: "H30-620-10 C (HUD)", m3: 25, articuloCodigo: "10090014" }]])
  assert.equal(sb.db.zomatik_np.length, 0)
  assert.equal(sb.db.integraciones.filter((x) => x.clave === "zomatik_robot").length, 0)
  // Elegida: se busca de nuevo con esa fórmula
  r = await traer(sb, depTraer().dep, { clientId: null, formulaId: "f-hud-b" })
  assert.equal(r.ok, true, r.error)
  assert.equal(sb.db.zomatik_np[0].formula_id, "f-hud-b")
  // Ninguna fórmula de la planta con ese artículo
  const sinF = tablasTraer()
  sinF.formulas = sinF.formulas.filter((f) => f.id !== "f-hud")
  r = await traer(baseFalsa(sinF), depTraer().dep, { clientId: null, formulaId: null })
  assert.deepEqual([r.motivo, r.error], ["sin_formula", "Ninguna fórmula de Hudson está vinculada con H30-620-10 C (HUD)."])
  // El cliente de la NP no está en el sistema
  const sinCli = tablasTraer()
  sinCli.clients = sinCli.clients.filter((c) => c.zomatik_codigo !== 99999)
  sb = baseFalsa(sinCli)
  r = await traer(sb, depTraer({ pagina: fxT("np-abierta-otro-cliente.html") }).dep, { clientId: null, formulaId: null })
  assert.deepEqual([r.motivo, r.error], ["cliente_no_esta", "El cliente de la NP (MERVA S.A.) no está en el sistema: buscalo en «Cliente» y elegilo de Zomatik. Después buscá la NP de nuevo."])
  assert.equal(sb.db.zomatik_np.length, 0)
})

// ===========================================================================
// 4b. Traer NP primero (docs/specs/2026-12-02-traer-np-primero.md, sección 7): sin planta, sale de la NP
// ===========================================================================

/** La NP 1195 abierta, pero del depósito que se pide (113 Hudson, 116 Canning, 104 PILAR). */
const paginaDeposito = (d) => fxT("np-abierta-1195.html").replace('<option value="113" selected>', '<option value="113">').replace(`<option value="${d}">`, `<option value="${d}" selected>`)
/** El detalle de la 1195 con el artículo de Canning (el de la fórmula f-can). */
const detalleCan = () => fxT("detalle-1195.html").replace("10090014", "10090020").replace("H30-620-10 C (HUD)", "H21-620-10 C (CAN)")
const sinPlanta = { plantId: null, clientId: null, formulaId: null }
const turnoSuelto = (sb) => assert.equal(sb.db.integraciones.filter((x) => x.clave === "zomatik_robot").length, 0)

test("traerNp sin planta ni fórmula: la planta sale del depósito de la NP (116 → Canning, 113 → Hudson)", async () => {
  let sb = baseFalsa(tablasTraer())
  let r = await traer(sb, depTraer({ pagina: paginaDeposito("116"), detalle: detalleCan() }).dep, sinPlanta)
  assert.equal(r.ok, true, r.error)
  assert.deepEqual([r.np.plant_id, r.np.client_id, r.np.formula_id], [CAN, MERVA, "f-can"])
  assert.deepEqual([sb.db.zomatik_np[0].plant_id, sb.db.zomatik_np[0].client_id, sb.db.zomatik_np[0].formula_id], [CAN, MERVA, "f-can"])
  const act = sb.db.activity_log.find((a) => a.details?.["Qué pasó"] === "NP traída de Zomatik")
  assert.deepEqual([act.details.Planta, act.plant_id], ["Canning", CAN])
  sinMontos(r)
  turnoSuelto(sb)
  sb = baseFalsa(tablasTraer())
  r = await traer(sb, depTraer().dep, sinPlanta)
  assert.equal(r.ok, true, r.error)
  assert.deepEqual([sb.db.zomatik_np[0].plant_id, sb.db.zomatik_np[0].formula_id], [HUD, "f-hud"])
})

test("traerNp sin planta: depósito de ninguna planta → deposito_sin_planta, nada registrado, turno suelto", async () => {
  const sb = baseFalsa(tablasTraer())
  const r = await traer(sb, depTraer({ pagina: fxT("np-abierta-otro-deposito.html") }).dep, sinPlanta)
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "deposito_sin_planta", "Es del depósito PILAR, que no es de ninguna planta: corregilo en Zomatik."])
  assert.equal(sb.db.zomatik_np.length, 0)
  turnoSuelto(sb)
})

test("traerNp sin planta: depósito de una planta con la llave apagada → apagada con el nombre de la planta", async () => {
  const t = tablasTraer()
  t.zomatik_np_config.find((c) => c.plant_id === CAN).activo = false
  const sb = baseFalsa(t)
  const r = await traer(sb, depTraer({ pagina: paginaDeposito("116"), detalle: detalleCan() }).dep, sinPlanta)
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "apagada", "La NP es de Canning: ahí las NP se cargan a mano en Zomatik."])
  assert.equal(sb.db.zomatik_np.length, 0)
  turnoSuelto(sb)
})

test("traerNp sin planta y ninguna planta con la llave → apagada sin abrir Zomatik", async () => {
  const t = tablasTraer()
  for (const c of t.zomatik_np_config) c.activo = false
  const sb = baseFalsa(t)
  const { dep, cuenta } = depTraer()
  const r = await traer(sb, dep, sinPlanta)
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "apagada", "NP: se carga a mano en Zomatik."])
  assert.deepEqual([cuenta.lectura, cuenta.lecturaNp.length, sb.db.zomatik_np.length], [0, 0, 0])
  assert.ok(!sb.llamadas.includes("zomatik_robot_tomar"))
})

test("traerNp sin planta, ya en el sistema: usa la planta de la fila sin leer Zomatik; sin planta en la fila → revisar", async () => {
  let sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva()] }))
  const { dep, cuenta } = depTraer()
  let r = await traer(sb, dep, sinPlanta)
  assert.deepEqual([r.ok, r.yaEstaba, r.np.id, r.np.plant_id], [true, true, "np-merva", HUD])
  assert.deepEqual([cuenta.lectura, cuenta.lecturaNp.length], [0, 0])
  sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva({ plant_id: null })] }))
  r = await traer(sb, dep, sinPlanta)
  assert.deepEqual([r.ok, r.motivo], [false, "revisar"])
  // La planta de la fila con la llave apagada
  const t = tablasTraer({ zomatik_np: [filaMerva({ plant_id: CAN })] })
  t.zomatik_np_config.find((c) => c.plant_id === CAN).activo = false
  r = await traer(baseFalsa(t), dep, sinPlanta)
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "apagada", "La NP es de Canning: ahí las NP se cargan a mano en Zomatik."])
  assert.deepEqual([cuenta.lectura, cuenta.lecturaNp.length], [0, 0])
})

test("traerNp sin planta y con fórmula de Canning: se controla contra Canning (NP de Hudson → otro_deposito con las dos plantas)", async () => {
  const sb = baseFalsa(tablasTraer())
  const r = await traer(sb, depTraer({ detalle: detalleCan() }).dep, { plantId: null, clientId: MERVA, formulaId: "f-can" })
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "otro_deposito", "La NP es de Hudson y el pedido de Canning: cambiá la planta y la fórmula, o corregí la NP en Zomatik."])
  assert.equal(sb.db.zomatik_np.length, 0)
  turnoSuelto(sb)
  // Una fórmula que no existe: datos
  assert.equal((await traer(sb, depTraer().dep, { plantId: null, formulaId: "f-no-existe" })).motivo, "datos")
})

test("traerNp sin planta: dos fórmulas de Canning con el artículo → elegir entre las de Canning; elegida, se registra en Canning", async () => {
  const t = tablasTraer()
  t.formulas.push(
    { id: "f-can-b", code: "H21 CAN bombeable", plant_id: CAN, zomatik_articulo_codigo: 10090020, zomatik_articulo_nombre: "H21-620-10 C (CAN)" },
    { id: "f-hud-x", code: "H21 HUD", plant_id: HUD, zomatik_articulo_codigo: 10090020, zomatik_articulo_nombre: "H21-620-10 C (CAN)" },
  )
  const sb = baseFalsa(t)
  const z = { pagina: paginaDeposito("116"), detalle: detalleCan() }
  let r = await traer(sb, depTraer(z).dep, sinPlanta)
  assert.deepEqual([r.ok, r.motivo, r.elegirFormula], [false, "elegir_formula", [{ id: "f-can", code: "H21 CAN", articulo: "H21-620-10 C (CAN)", m3: 25, articuloCodigo: "10090020" }, { id: "f-can-b", code: "H21 CAN bombeable", articulo: "H21-620-10 C (CAN)", m3: 25, articuloCodigo: "10090020" }]])
  assert.equal(r.error, "¿Qué fórmula?") // las dos del mismo artículo
  assert.equal(sb.db.zomatik_np.length, 0)
  // Elegida (sin planta: el servidor toma la de la fórmula)
  r = await traer(sb, depTraer(z).dep, { ...sinPlanta, formulaId: "f-can-b" })
  assert.equal(r.ok, true, r.error)
  assert.deepEqual([sb.db.zomatik_np[0].plant_id, sb.db.zomatik_np[0].formula_id], [CAN, "f-can-b"])
})

test("traerNp con planta Hudson y NP de Canning: otro_deposito dice la planta de la NP; de ninguna planta, el texto de siempre", async () => {
  let sb = baseFalsa(tablasTraer())
  let r = await traer(sb, depTraer({ pagina: paginaDeposito("116") }).dep)
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "otro_deposito", "La NP es de Canning y el pedido de Hudson: cambiá la planta y la fórmula, o corregí la NP en Zomatik."])
  assert.equal(sb.db.zomatik_np.length, 0)
  sb = baseFalsa(tablasTraer())
  r = await traer(sb, depTraer({ pagina: fxT("np-abierta-otro-deposito.html") }).dep)
  assert.deepEqual([r.motivo, r.error], ["otro_deposito", "Es del depósito PILAR y el pedido es de Hudson: corregilo en Zomatik."])
  // La planta de la NP con la llave apagada: no se sugiere cambiar a esa planta
  const t = tablasTraer()
  t.zomatik_np_config.find((c) => c.plant_id === CAN).activo = false
  sb = baseFalsa(t)
  r = await traer(sb, depTraer({ pagina: paginaDeposito("116") }).dep)
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "otro_deposito", "La NP es de Canning: ahí las NP se cargan a mano en Zomatik."])
  assert.equal(sb.db.zomatik_np.length, 0)
})

// ===========================================================================
// 4c. NP con más de un hormigón (02/12): elegir con los m³; la fórmula elegida que no está en la NP ofrece las que sí
// ===========================================================================

/** El detalle de la 1195 con estos renglones: [código, nombre, m³]. */
const detalleCon = (renglones) => {
  const base = fxT("detalle-1195.html")
  const fila = base.match(/(<tr>\s*<td class="itemformulario" >[\s\S]*?<\/tr>)/)[1]
  const filas = renglones.map(([codigo, nombre, m3], i) => fila
    .replace('id="cantidad5349824" onkeyup="CalcularTotales()" value="25.000"', `id="cantidad5349824" onkeyup="CalcularTotales()" value="${m3}.000"`)
    .replaceAll("5349824", String(5349824 + i)).replace("10090014", codigo).replace("H30-620-10 C (HUD)", nombre))
  return base.replace(fila, filas.join(""))
}
/** NP de Canning con dos hormigones, el bombeo y la bomba (datos inventados). */
const dosHormigones = () => ({
  pagina: paginaDeposito("116"),
  detalle: detalleCon([["10090020", "H21-620-10 C (CAN)", 108], ["10090030", "H30-620-10 C (CAN)", 66], ["20010010", "M3 BOMBEADOS", 174], ["20010001", "BOMBA DE ARRASTRE", 3]]),
})
const tablasDosHormigones = () => {
  const t = tablasTraer()
  t.formulas.push(
    { id: "f-can-b", code: "H21 CAN b", plant_id: CAN, zomatik_articulo_codigo: 10090020, zomatik_articulo_nombre: "H21-620-10 C (CAN)" },
    { id: "f-can-30", code: "H30 CAN", plant_id: CAN, zomatik_articulo_codigo: 10090030, zomatik_articulo_nombre: "H30-620-10 C (CAN)" },
    { id: "f-can-25", code: "H25 CAN", plant_id: CAN, zomatik_articulo_codigo: 10090025, zomatik_articulo_nombre: "H25-620-10 C (CAN)" },
  )
  return t
}
const CANDIDATAS_DOS = [
  { id: "f-can-b", code: "H21 CAN b", articulo: "H21-620-10 C (CAN)", m3: 108, articuloCodigo: "10090020" },
  { id: "f-can", code: "H21 CAN", articulo: "H21-620-10 C (CAN)", m3: 108, articuloCodigo: "10090020" },
  { id: "f-can-30", code: "H30 CAN", articulo: "H30-620-10 C (CAN)", m3: 66, articuloCodigo: "10090030" },
].sort((a, b) => a.code.localeCompare(b.code))

test("traerNp: NP con dos hormigones → «¿cuál programás?» con los m³ de cada renglón (sin bombeo ni bomba), nada registrado", async () => {
  const sb = baseFalsa(tablasDosHormigones())
  const r = await traer(sb, depTraer(dosHormigones()).dep, sinPlanta)
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "elegir_formula", "La NP tiene más de un hormigón: ¿cuál programás?"])
  assert.deepEqual(r.elegirFormula, CANDIDATAS_DOS)
  sinMontos(r)
  assert.equal(sb.db.zomatik_np.length, 0)
  turnoSuelto(sb)
  // Elegida la de H30: se registra con los m³ de su renglón
  const ok = await traer(sb, depTraer(dosHormigones()).dep, { ...sinPlanta, formulaId: "f-can-30" })
  assert.equal(ok.ok, true, ok.error)
  assert.deepEqual([sb.db.zomatik_np[0].formula_id, sb.db.zomatik_np[0].m3, sb.db.zomatik_np[0].plant_id], ["f-can-30", 66, CAN])
})

test("traerNp: la fórmula elegida no está en la NP pero otras de la planta sí → otro_articulo con las candidatas; elegida, se registra", async () => {
  const sb = baseFalsa(tablasDosHormigones())
  const r = await traer(sb, depTraer(dosHormigones()).dep, { plantId: CAN, clientId: MERVA, formulaId: "f-can-25" })
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "otro_articulo", "La NP no tiene H25 CAN. ¿Programás alguno de estos?"])
  assert.deepEqual(r.elegirFormula, CANDIDATAS_DOS)
  sinMontos(r)
  assert.equal(sb.db.zomatik_np.length, 0)
  turnoSuelto(sb)
  // Tocó una: se busca de nuevo con esa fórmula (la planta, la del pedido)
  const ok = await traer(sb, depTraer(dosHormigones()).dep, { plantId: CAN, clientId: MERVA, formulaId: "f-can-b" })
  assert.equal(ok.ok, true, ok.error)
  assert.deepEqual([sb.db.zomatik_np[0].formula_id, sb.db.zomatik_np[0].m3], ["f-can-b", 108])
})

test("traerNp: otro_articulo sin candidatas (la NP no tiene renglones de fórmulas de la planta) queda como antes", async () => {
  // NP de Canning buscada con una fórmula de Hudson: ninguna de Hudson con esos artículos
  let sb = baseFalsa(tablasTraer())
  let r = await traer(sb, depTraer({ detalle: detalleCan() }).dep)
  assert.deepEqual([r.motivo, r.error, r.elegirFormula], ["otro_articulo", "Es de otro hormigón: H21-620-10 C (CAN).", undefined])
  // Solo bombeo y bomba
  sb = baseFalsa(tablasTraer())
  r = await traer(sb, depTraer({ detalle: detalleCon([["20010010", "M3 BOMBEADOS", 20], ["20010001", "BOMBA DE ARRASTRE", 1]]) }).dep)
  assert.deepEqual([r.motivo, r.error, r.elegirFormula], ["otro_articulo", "Es de otro hormigón: M3 BOMBEADOS, BOMBA DE ARRASTRE.", undefined])
  assert.equal(sb.db.zomatik_np.length, 0)
})

test("traerNp: solo se ofrecen las candidatas que pasan los controles con su artículo; si ninguna, el error real de la NP", async () => {
  const conH30En0 = () => ({
    pagina: paginaDeposito("116"),
    detalle: detalleCon([["10090020", "H21-620-10 C (CAN)", 108], ["10090030", "H30-620-10 C (CAN)", 0], ["20010001", "BOMBA DE ARRASTRE", 3]]),
  })
  const soloH21 = CANDIDATAS_DOS.filter((c) => c.articulo.startsWith("H21"))
  // Alta: el H30 sin m³ no se ofrece; quedan las dos del H21 (mismo artículo: «¿Qué fórmula?»)
  let sb = baseFalsa(tablasDosHormigones())
  let r = await traer(sb, depTraer(conH30En0()).dep, sinPlanta)
  assert.deepEqual([r.motivo, r.error, r.elegirFormula], ["elegir_formula", "¿Qué fórmula?", soloH21])
  // Fórmula que no está en la NP: las mismas, sin la del H30
  r = await traer(sb, depTraer(conH30En0()).dep, { plantId: CAN, clientId: MERVA, formulaId: "f-can-25" })
  assert.deepEqual([r.motivo, r.error, r.elegirFormula], ["otro_articulo", "La NP no tiene H25 CAN. ¿Programás alguno de estos?", soloH21])
  // Ninguna pasa (la NP es del depósito de Hudson): el error real, sin pregunta ni botones
  r = await traer(sb, depTraer({ ...dosHormigones(), pagina: paginaDeposito("113") }).dep, { plantId: CAN, clientId: MERVA, formulaId: "f-can-25" })
  assert.deepEqual([r.motivo, r.error, r.elegirFormula], ["otro_deposito", "La NP es de Hudson y el pedido de Canning: cambiá la planta y la fórmula, o corregí la NP en Zomatik.", undefined])
  // Ninguna pasa (el pedido dice X y la NP es NP): otro_remito
  r = await traer(sb, depTraer(dosHormigones()).dep, { plantId: CAN, clientId: MERVA, formulaId: "f-can-25", remito: "X" })
  assert.deepEqual([r.motivo, r.error, r.elegirFormula], ["otro_remito", "Es NP (remito R) y el pedido dice X.", undefined])
  // Alta: el único hormigón sin m³ (dos fórmulas) → sin_m3, no la pregunta
  r = await traer(sb, depTraer({ pagina: paginaDeposito("116"), detalle: detalleCon([["10090020", "H21-620-10 C (CAN)", 0]]) }).dep, sinPlanta)
  assert.deepEqual([r.motivo, r.elegirFormula], ["sin_m3", undefined])
  assert.equal(sb.db.zomatik_np.length, 0)
  turnoSuelto(sb)
  // Una sola pasa entre varias: se usa esa sin preguntar
  const t = tablasTraer()
  t.formulas.push({ id: "f-can-30", code: "H30 CAN", plant_id: CAN, zomatik_articulo_codigo: 10090030, zomatik_articulo_nombre: "H30-620-10 C (CAN)" })
  sb = baseFalsa(t)
  r = await traer(sb, depTraer(conH30En0()).dep, sinPlanta)
  assert.equal(r.ok, true, r.error)
  assert.deepEqual([sb.db.zomatik_np[0].formula_id, sb.db.zomatik_np[0].m3], ["f-can", 108])
})

test("puedeBuscarNp y candidatasParaElegir: el botón no cambia la fórmula si la búsqueda no corre; la pregunta siempre con botones", () => {
  const ok = { numero: "1218", buscando: false, soloLectura: false, formulaId: "f1", plantId: "p1" }
  assert.equal(N.puedeBuscarNp(ok), true)
  assert.equal(N.puedeBuscarNp({ ...ok, formulaId: "", plantId: "" }), true) // sin fórmula, la planta no hace falta
  assert.equal(N.puedeBuscarNp({ ...ok, numero: "  " }), false)
  assert.equal(N.puedeBuscarNp({ ...ok, buscando: true }), false)
  assert.equal(N.puedeBuscarNp({ ...ok, soloLectura: true }), false)
  assert.equal(N.puedeBuscarNp({ ...ok, plantId: "" }), false)
  const c = [{ id: "f1", code: "H21", articulo: "H21 (CAN)", m3: 10, articuloCodigo: "10090021" }]
  assert.deepEqual(N.candidatasParaElegir({ ok: false, elegirFormula: c }), c)
  assert.equal(N.candidatasParaElegir({ ok: false, elegirFormula: [] }), null)
  assert.equal(N.candidatasParaElegir({ ok: false }), null)
  assert.equal(N.candidatasParaElegir({ ok: true }), null)
})

test("traerNp: la NP traída ya registrada con otra fórmula (03/12): se lee Zomatik; sin ese hormigón, otro_articulo con las candidatas", async () => {
  // Antes no leía Zomatik (una fila = un hormigón). Ahora, si todas las filas son traídas, se lee para agregar la hermana
  const t = tablasTraer({ zomatik_np: [filaMerva()] })
  t.formulas.push({ id: "f-hud-25", code: "H25 HUD", plant_id: HUD, zomatik_articulo_codigo: 10090025, zomatik_articulo_nombre: "H25-620-10 C (HUD)" })
  const sb = baseFalsa(t)
  const { dep, cuenta } = depTraer()
  const r = await traer(sb, dep, { formulaId: "f-hud-25" })
  assert.deepEqual([r.ok, r.motivo, r.elegirFormula?.map((c) => c.id)], [false, "otro_articulo", ["f-hud"]])
  assert.deepEqual([cuenta.lectura, cuenta.lecturaNp.length], [1, 1])
  assert.equal(sb.db.zomatik_np.length, 1)
})

// ===========================================================================
// 4d. NP con varios hormigones: una fila por hormigón, "hermanas" (03/12, docs/specs/2026-12-03-np-varios-articulos.md)
// ===========================================================================

/** Una fila traída de Canning de la NP 1195 (datos inventados). */
const filaCan = (extra = {}) => filaMerva({ id: "np-h21", plant_id: CAN, formula_id: "f-can", m3: 108, marca: "Traida de Zomatik - NP 0001-00001195 - 10090020", paso: "autorizada", ...extra })

test("hermanas: traer la NP con H21 + H30 + bombeo con la fórmula del H21 → dos filas con la marca con el artículo; devuelve la del H21", async () => {
  const sb = baseFalsa(tablasDosHormigones())
  const r = await traer(sb, depTraer(dosHormigones()).dep, { plantId: CAN, clientId: MERVA, formulaId: "f-can" })
  assert.equal(r.ok, true, r.error)
  assert.deepEqual([r.yaEstaba, r.np.formula_id, r.np.libre], [false, "f-can", 108])
  assert.deepEqual(sb.db.zomatik_np.map((x) => [x.formula_id, x.m3, x.marca, x.numero, x.zomatik_codigo, x.estado, x.paso, x.scheduled_dispatch_id]), [
    ["f-can", 108, "Traida de Zomatik - NP 0001-00001195 - 10090020", "NP 0001-00001195", 157919, "ok", "autorizada", null],
    ["f-can-30", 66, "Traida de Zomatik - NP 0001-00001195 - 10090030", "NP 0001-00001195", 157919, "ok", "autorizada", null],
  ])
  assert.ok(sb.db.zomatik_np.every((x) => N.esNpTraida(x.marca)))
  assert.ok(r.avisos.includes("La NP tiene 2 hormigones: quedan los dos para programar (H21-620-10 C (CAN) 108 m³, H30-620-10 C (CAN) 66 m³)."), r.avisos.join(" | "))
  // Actividad: una sola entrada, con los dos hormigones, sin montos
  const act = sb.db.activity_log.filter((a) => a.details?.["Qué pasó"] === "NP traída de Zomatik")
  assert.equal(act.length, 1)
  assert.equal(act[0].details.Hormigones, "H21-620-10 C (CAN) 108 m³ · H30-620-10 C (CAN) 66 m³")
  sinMontos(r)
  sinMontos(sb.db.activity_log)
  turnoSuelto(sb)
  // En «NP con saldo» aparecen las dos
  const lista = await S.npsConSaldo({ sb, clientId: MERVA, plantId: CAN })
  assert.deepEqual(lista.map((x) => [x.formula_id, x.libre]).sort(), [["f-can", 108], ["f-can-30", 66]])
  // Buscar de nuevo con la fórmula del H30: la hermana, sin leer Zomatik
  const b = depTraer(dosHormigones())
  const r2 = await traer(sb, b.dep, { plantId: CAN, clientId: MERVA, formulaId: "f-can-30" })
  assert.deepEqual([r2.ok, r2.yaEstaba, r2.np.formula_id, r2.np.libre], [true, true, "f-can-30", 66])
  assert.deepEqual([b.cuenta.lectura, b.cuenta.lecturaNp.length], [0, 0])
})

test("hermanas: el artículo de otra hermana con dos fórmulas → la primera por código", async () => {
  const t = tablasDosHormigones()
  t.formulas.push({ id: "f-can-30-a", code: "H30 AAA", plant_id: CAN, zomatik_articulo_codigo: 10090030, zomatik_articulo_nombre: "H30-620-10 C (CAN)" })
  const sb = baseFalsa(t)
  const r = await traer(sb, depTraer(dosHormigones()).dep, { plantId: CAN, clientId: MERVA, formulaId: "f-can-b" })
  assert.equal(r.ok, true, r.error)
  assert.deepEqual(sb.db.zomatik_np.map((x) => [x.formula_id, x.m3]), [["f-can-b", 108], ["f-can-30-a", 66]])
})

test("hermanas: sin fórmula y con dos filas con saldo → «¿cuál programás?» desde las filas (m³ = libres), sin leer Zomatik", async () => {
  const t = tablasDosHormigones()
  t.zomatik_np = [filaCan(), filaCan({ id: "np-h30", formula_id: "f-can-30", m3: 66, marca: "Traida de Zomatik - NP 0001-00001195 - 10090030" })]
  t.zomatik_np_uso = [{ id: "u1", np_id: "np-h21", scheduled_dispatch_id: PED, m3: 20, activo: true, motivo: null, despachado_fijo: null, created_at: "2026-11-17T13:00:00Z" }]
  const sb = baseFalsa(t)
  const { dep, cuenta } = depTraer(dosHormigones())
  const r = await traer(sb, dep, sinPlanta)
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "elegir_formula", "La NP tiene más de un hormigón: ¿cuál programás?"])
  assert.deepEqual(r.elegirFormula, [
    { id: "f-can", code: "H21 CAN", articulo: "H21-620-10 C (CAN)", m3: 88, articuloCodigo: "10090020" },
    { id: "f-can-b", code: "H21 CAN b", articulo: "H21-620-10 C (CAN)", m3: 88, articuloCodigo: "10090020" },
    { id: "f-can-30", code: "H30 CAN", articulo: "H30-620-10 C (CAN)", m3: 66, articuloCodigo: "10090030" },
  ])
  assert.deepEqual([cuenta.lectura, cuenta.lecturaNp.length], [0, 0])
  assert.ok(!sb.llamadas.includes("zomatik_robot_tomar"))
  // Elegida la del H30: esa fila
  const ok = await traer(sb, dep, { ...sinPlanta, formulaId: "f-can-30" })
  assert.deepEqual([ok.ok, ok.yaEstaba, ok.np.id], [true, true, "np-h30"])
  // Con una sola con saldo, esa (como antes)
  sb.db.zomatik_np_uso.push({ id: "u2", np_id: "np-h30", scheduled_dispatch_id: PED, m3: 66, activo: true, motivo: null, despachado_fijo: null, created_at: "2026-11-17T14:00:00Z" })
  const una = await traer(sb, dep, sinPlanta)
  assert.deepEqual([una.ok, una.np?.id], [true, "np-h21"])
})

test("hermanas: la NP registrada solo como H21 y se busca con el H30 → lee Zomatik y agrega la fila H30; los remitos del H21 son nuestros", async () => {
  const conRemito = () => ({ ...dosHormigones(), comprobantes: fxA("comprobantes-con-factura.html") })
  const tablas = (remitos) => {
    const t = tablasDosHormigones()
    t.zomatik_np = [filaCan({ id: "np-vieja", marca: "Traida de Zomatik - NP 0001-00001195" })]
    t.zomatik_remitos = remitos
    return t
  }
  const remitoH21 = { id: "rem-h21", np_id: "np-vieja", remito_numero: "0099-00002758", comprobante: "19", estado: "ok", remito_estado: "ok", paso: "verificar_remito" }
  let sb = baseFalsa(tablas([remitoH21]))
  const { dep, cuenta } = depTraer(conRemito())
  const r = await traer(sb, dep, { plantId: CAN, clientId: MERVA, formulaId: "f-can-30" })
  assert.equal(r.ok, true, r.error)
  assert.deepEqual([r.yaEstaba, r.np.formula_id, r.np.libre], [false, "f-can-30", 66])
  assert.deepEqual([cuenta.lectura, cuenta.lecturaNp], [1, [157919]])
  assert.equal(sb.db.zomatik_np.length, 2)
  // La fila vieja no se toca; la nueva con la marca con el artículo
  assert.deepEqual([sb.db.zomatik_np[0].marca, sb.db.zomatik_np[0].m3], ["Traida de Zomatik - NP 0001-00001195", 108])
  assert.deepEqual([sb.db.zomatik_np[1].marca, sb.db.zomatik_np[1].m3, sb.db.zomatik_np[1].formula_id], ["Traida de Zomatik - NP 0001-00001195 - 10090030", 66, "f-can-30"])
  assert.ok(r.avisos.includes("La NP tiene 2 hormigones: quedan los dos para programar (H21-620-10 C (CAN) 108 m³, H30-620-10 C (CAN) 66 m³)."), r.avisos.join(" | "))
  sinMontos(r)
  // Un remito en Zomatik que no es nuestro (ninguna fila del grupo lo tiene): con_remitos, como siempre
  sb = baseFalsa(tablas([{ ...remitoH21, estado: "anulado" }]))
  const r2 = await traer(sb, depTraer(conRemito()).dep, { plantId: CAN, clientId: MERVA, formulaId: "f-can-30" })
  assert.deepEqual([r2.ok, r2.motivo], [false, "con_remitos"])
  assert.equal(sb.db.zomatik_np.length, 1)
  // El remito nuestro sin grabar (antes de Grabar) tampoco es nuestro
  sb = baseFalsa(tablas([{ ...remitoH21, remito_estado: "pendiente", paso: "continuar_remito" }]))
  assert.equal((await traer(sb, depTraer(conRemito()).dep, { plantId: CAN, clientId: MERVA, formulaId: "f-can-30" })).motivo, "con_remitos")
})

test("hermanas: una fila traída SIN fórmula (corregida a mano con los m³ de los dos hormigones) no agrega hermanas ni lee Zomatik", async () => {
  const t = tablasDosHormigones()
  t.zomatik_np = [filaCan({ id: "np-x", formula_id: null, m3: 174, marca: "Traida de Zomatik - NP 0001-00001195" })]
  const sb = baseFalsa(t)
  const { dep, cuenta } = depTraer(dosHormigones())
  for (const formulaId of ["f-can", "f-can-30"]) {
    const r = await traer(sb, dep, { plantId: CAN, clientId: MERVA, formulaId })
    assert.deepEqual([r.ok, r.motivo], [false, "otro_articulo"], formulaId)
  }
  assert.deepEqual([cuenta.lectura, cuenta.lecturaNp.length], [0, 0])
  assert.equal(sb.db.zomatik_np.length, 1)
  // La pasada con un pedido que la usa (puesto a mano): no la desvincula ni genera otra
  sb.db.scheduled_dispatches[0] = { ...sb.db.scheduled_dispatches[0], plant_id: CAN, formula_id: "f-can-30", quantity_m3: 66 }
  sb.db.zomatik_np_uso.push({ id: "u1", np_id: "np-x", scheduled_dispatch_id: PED, m3: 66, activo: true, motivo: null, despachado_fijo: null, created_at: "2026-11-17T13:00:00Z" })
  const s2 = await S.sincronizarPedido(PED, "sistema", null, sb)
  assert.deepEqual([s2.error, s2.creadas, s2.desvinculadas], [undefined, 0, 0])
  assert.equal(sb.db.zomatik_np[0].formula_id, null)
})

test("hermanas: la NP del sistema (un solo hormigón) buscada con otra fórmula → otro_articulo sin leer Zomatik (como siempre)", async () => {
  const t = tablasDosHormigones()
  t.zomatik_np = [filaCan({ marca: N.marcaNp(OTRO_PED, 1) })]
  const sb = baseFalsa(t)
  const { dep, cuenta } = depTraer(dosHormigones())
  const r = await traer(sb, dep, { plantId: CAN, clientId: MERVA, formulaId: "f-can-30" })
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "otro_articulo", "Es de otro hormigón: H21-620-10 C (CAN)."])
  assert.deepEqual([cuenta.lectura, cuenta.lecturaNp.length], [0, 0])
})

test("hermanas: si otro registró la misma hermana en el mismo momento (23505 por la marca), se usa esa", async () => {
  let sb
  sb = baseFalsa(tablasDosHormigones(), {
    antesDeInsert: (t, v, db) => {
      if (t === "zomatik_np" && v.marca === "Traida de Zomatik - NP 0001-00001195 - 10090030" && !db.zomatik_np.some((x) => x.id === "np-otro"))
        db.zomatik_np.push(filaCan({ id: "np-otro", formula_id: "f-can-30", m3: 66, marca: v.marca }))
    },
  })
  const r = await traer(sb, depTraer(dosHormigones()).dep, { plantId: CAN, clientId: MERVA, formulaId: "f-can-30" })
  assert.deepEqual([r.ok, r.yaEstaba, r.np.id], [true, true, "np-otro"])
  assert.equal(sb.db.zomatik_np.filter((x) => x.marca.endsWith("10090030")).length, 1)
  assert.equal(sb.db.activity_log.filter((a) => a.details?.["Qué pasó"] === "NP traída de Zomatik").length, 0)
})

test("hermanas: un renglón de hormigón sin fórmula en la planta no se registra y avisa; el bombeo no avisa; un hormigón con dos renglones tampoco se registra", async () => {
  const t = tablasDosHormigones()
  t.zomatik_articulos.push({ codigo: 10090099, nombre: "H17-620-10 C (CAN)", linea: "Hormigón" }, { codigo: 20010010, nombre: "M3 BOMBEADOS", linea: "Servicios" })
  let sb = baseFalsa(t)
  const conH17 = { pagina: paginaDeposito("116"), detalle: detalleCon([["10090020", "H21-620-10 C (CAN)", 108], ["10090099", "H17-620-10 C (CAN)", 10], ["20010010", "M3 BOMBEADOS", 118]]) }
  let r = await traer(sb, depTraer(conH17).dep, { plantId: CAN, clientId: MERVA, formulaId: "f-can" })
  assert.equal(r.ok, true, r.error)
  assert.deepEqual(sb.db.zomatik_np.map((x) => [x.formula_id, x.marca]), [["f-can", "Traida de Zomatik - NP 0001-00001195"]])
  assert.deepEqual(r.avisos.filter((a) => /sin fórmula/.test(a)), ["La NP tiene H17-620-10 C (CAN) sin fórmula en Canning: ese renglón no se programa desde el sistema."])
  // El H30 con dos renglones: no se registra (aviso); el H21 sí, solo (sin sufijo)
  sb = baseFalsa(tablasDosHormigones())
  const doble = { pagina: paginaDeposito("116"), detalle: detalleCon([["10090020", "H21-620-10 C (CAN)", 108], ["10090030", "H30-620-10 C (CAN)", 30], ["10090030", "H30-620-10 C (CAN)", 36]]) }
  r = await traer(sb, depTraer(doble).dep, { plantId: CAN, clientId: MERVA, formulaId: "f-can" })
  assert.equal(r.ok, true, r.error)
  assert.deepEqual(sb.db.zomatik_np.map((x) => x.formula_id), ["f-can"])
  assert.ok(r.avisos.includes("La NP tiene dos renglones de H30-620-10 C (CAN): ese hormigón no se programa desde el sistema."), r.avisos.join(" | "))
})

test("marcaTraida con el artículo; msjVariosHormigones / msjTraidaDevolver / msjHaySaldo sin montos", () => {
  assert.equal(N.marcaTraida("15", "0001-00001195", 10090028), "Traida de Zomatik - NP 0001-00001195 - 10090028")
  assert.equal(N.marcaTraida("16", "0001-00002086", null), "Traida de Zomatik - NP2 0001-00002086")
  assert.match(N.marcaTraida("15", "1195", 10090028), /^[\x20-\x7e]+$/)
  assert.equal(N.msjVariosHormigones([{ articulo: "H21", m3: 108 }, { articulo: "H30", m3: 66 }]), "La NP tiene 2 hormigones: quedan los dos para programar (H21 108 m³, H30 66 m³).")
  assert.equal(N.msjVariosHormigones([{ articulo: "A", m3: 1 }, { articulo: "B", m3: 2.5 }, { articulo: "C", m3: 3 }]), "La NP tiene 3 hormigones: quedan los 3 para programar (A 1 m³, B 2,5 m³, C 3 m³).")
  assert.equal(N.msjTraidaDevolver("H21", 21, 1), N.MSJ_TRAIDA_DEVOLVER)
  assert.equal(N.msjTraidaDevolver("H21", 21.5, 2), "La NP la cargaron a mano en Zomatik: el sistema no la vacía. Devolvé o anulá a mano SOLO el renglón de H21 (21,5 m³) y tocá «Ya la devolví». No toques los otros hormigones ni el bombeo.")
  assert.equal(N.msjHaySaldo(["NP 0001-00001195"]), "Hay NP con saldo de este hormigón (NP 0001-00001195): abrí el pedido y tocá «Usar esta NP» o «No sirve» con el motivo.")
  assert.equal(N.MSJ_TRAER.otra_formula("H21 CAN"), "Esa NP la usa otro pedido con la fórmula H21 CAN: elegí esa fórmula.")
  const art = new Map([["f1", 10090021], ["f2", 10090028]])
  const g = [{ id: "a", formula_id: "f1", estado: "ok" }, { id: "b", formula_id: "f2", estado: "revisar" }, { id: "c", formula_id: "f2", estado: "ok" }]
  assert.equal(N.hermanaDelArticulo(g, art, 10090028)?.id, "c")
  assert.equal(N.hermanaDelArticulo(g, art, 10090099), null)
})

test("evaluarNpTraida con remitosPropios: los remitos de las hermanas no cuentan; otro sí", () => {
  const con = { comprobantes: { remitos: [{ numero: "RM2 0099-00002758" }], facturas: [] } }
  assert.equal(N.evaluarNpTraida({ ...leida(con), remitosPropios: ["RM2 0099-00002758"] }).ok, true)
  assert.equal(N.evaluarNpTraida({ ...leida(con), remitosPropios: ["RM 0099-00002758"] }).motivo, "con_remitos")
  assert.equal(N.evaluarNpTraida({ ...leida({ comprobantes: { remitos: [{ numero: "RM2 0099-00002758" }, { numero: "RM 0001-00000001" }], facturas: [] } }), remitosPropios: ["RM2 0099-00002758"] }).motivo, "con_remitos")
})

// ===========================================================================
// 5. Lo que ya existía, con la NP traída
// ===========================================================================

test("npUsable / validarSaldo: una NP con saldo de otra planta no sirve ('Esa NP es de otra planta.')", async () => {
  const sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva({ plant_id: CAN })] }))
  const u = await S.npUsable(sb, sb.db.zomatik_np[0], { client_id: MERVA, formula_id: "f-hud", plant_id: HUD })
  assert.deepEqual(u, { error: "Esa NP es de otra planta.", motivo: "otra_planta" })
  const ok = await S.npUsable(sb, { ...sb.db.zomatik_np[0], plant_id: HUD }, { client_id: MERVA, formula_id: "f-hud", plant_id: HUD })
  assert.deepEqual(ok, { libre: 25, comprometido: 0, conPedidoActivo: false })
  // Forzarla desde el pedido (sincronizar con la elección)
  const s = await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: "np-merva" }, sb)
  assert.equal(s.error, "Esa NP es de otra planta.")
  assert.equal(sb.db.zomatik_np_uso.length, 0)
})

test("npsConSaldo: con planta solo las de esa planta (o sin planta); las traídas marcadas, con R/X", async () => {
  const sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva(), filaMerva({ id: "np-can", plant_id: CAN, numero: "NP2 0001-00002090", marca: N.marcaNp(OTRO_PED, 1) })] }))
  const todas = await S.npsConSaldo({ sb, clientId: MERVA })
  assert.deepEqual(todas.map((x) => [x.id, x.traida, x.remito]).sort(), [["np-can", false, "X"], ["np-merva", true, "R"]])
  const hud = await S.npsConSaldo({ sb, clientId: MERVA, plantId: HUD })
  assert.deepEqual(hud.map((x) => x.id), ["np-merva"])
})

test("sincronizarPedido con la NP traída: la usa (sin crear otra) y le pasa la fecha del pedido; pidiendo más, NP nueva por la diferencia", async () => {
  let sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva()] }))
  let s = await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: "np-merva" }, sb)
  assert.equal(s.error, undefined)
  assert.deepEqual([s.creadas, s.usadas], [0, 1])
  assert.equal(sb.db.zomatik_np.length, 1)
  assert.deepEqual(sb.db.zomatik_np_uso.map((u) => [u.np_id, u.scheduled_dispatch_id, u.m3, u.activo]), [["np-merva", PED, 8, true]])
  assert.equal(sb.db.zomatik_np[0].fecha, "2026-11-20") // la del pedido (solo en el sistema)
  assert.equal(sb.db.zomatik_np[0].fecha_zomatik, "2026-11-19")
  assert.ok(sb.db.activity_log.some((a) => a.details?.["Qué pasó"] === "El pedido usa 8 m³ de la NP traída de Zomatik"))
  // La sincronización siguiente no pide decidir si se mueve
  s = await S.sincronizarPedido(PED, "Titan", null, sb)
  assert.deepEqual([s.creadas, s.usadas, s.avisos.filter((a) => /fecha/i.test(a))], [0, 0, []])
  // Pedido de 30 m³ con 25 libres: 25 de la traída y 5 en una NP nueva
  const t = tablasTraer({ zomatik_np: [filaMerva()] })
  t.scheduled_dispatches[0].quantity_m3 = 30
  sb = baseFalsa(t)
  s = await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: "np-merva" }, sb)
  assert.deepEqual([s.creadas, s.usadas], [1, 1])
  const nueva = sb.db.zomatik_np.find((x) => x.id !== "np-merva")
  assert.deepEqual([nueva.m3, nueva.estado, nueva.scheduled_dispatch_id], [5, "pendiente", PED])
  assert.deepEqual(sb.db.zomatik_np_uso.filter((u) => u.np_id === "np-merva").map((u) => u.m3), [25])
})

test("sincronizarPedido: la traída que ya usa otro pedido no cambia de fecha", async () => {
  const sb = baseFalsa(tablasTraer({
    zomatik_np: [filaMerva()],
    scheduled_dispatches: [...tablasTraer().scheduled_dispatches, { id: OTRO_PED, status: "scheduled", quantity_m3: 5, plant_id: HUD, client_id: MERVA, construction_site_id: "o1", formula_id: "f-hud", scheduled_arrival_time: "2026-11-19T11:00:00.000Z", created_at: "2026-11-17T12:00:00.000Z", created_by: "Titan" }],
    zomatik_np_uso: [{ id: "u1", np_id: "np-merva", scheduled_dispatch_id: OTRO_PED, m3: 5, activo: true, motivo: null, despachado_fijo: null, created_at: "2026-11-17T13:00:00Z" }],
  }))
  const s = await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: "np-merva" }, sb)
  assert.equal(s.usadas, 1)
  assert.equal(sb.db.zomatik_np[0].fecha, "2026-11-19")
})

test("decidirSaldo('devolver') con NP traída: nunca zomatik_np_devolver; queda 'devolver' con el aviso de hacerlo a mano", async () => {
  const sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva()] }))
  const r = await S.decidirSaldo("np-merva", "devolver", "Titan", sb)
  assert.deepEqual(r, { ok: true, mensaje: N.MSJ_TRAIDA_DEVOLVER })
  assert.ok(!sb.llamadas.includes("zomatik_np_devolver"))
  const np = sb.db.zomatik_np[0]
  assert.deepEqual([np.estado, np.saldo_decision, np.saldo_decision_por, np.saldo_mensaje], ["ok", "devolver", "Titan", N.MSJ_TRAIDA_DEVOLVER])
  // "Ya la devolví" sigue igual
  const c = await S.decidirSaldo("np-merva", "cerrada", "Bautista Caputo", sb, "DEVOL 0001-00000123")
  assert.equal(c.ok, true)
  assert.equal(sb.db.zomatik_np[0].saldo_decision, "cerrada")
  // Una NP del sistema sigue yendo por zomatik_np_devolver (se vacía)
  const sb2 = baseFalsa(tablasTraer({ zomatik_np: [filaMerva({ marca: N.marcaNp(OTRO_PED, 1) })] }))
  await S.decidirSaldo("np-merva", "devolver", "Titan", sb2)
  assert.ok(sb2.llamadas.includes("zomatik_np_devolver"))
  assert.equal(sb2.db.zomatik_np[0].estado, "vaciar")
})

test("decidirSaldo('devolver') con NP traída: con un pedido activo, sin saldo, o si un pedido la toma en el medio → no (y se deshace)", async () => {
  let sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva()], zomatik_np_uso: [{ id: "u1", np_id: "np-merva", scheduled_dispatch_id: PED, m3: 5, activo: true, motivo: null, despachado_fijo: null, created_at: "2026-11-17T13:00:00Z" }] }))
  assert.deepEqual(await S.decidirSaldo("np-merva", "devolver", "Titan", sb), { ok: false, error: "La NP la está usando un pedido activo." })
  sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva()], scheduled_dispatches: [{ ...tablasTraer().scheduled_dispatches[0], status: "completed", dispatched_m3: 25 }], zomatik_np_uso: [{ id: "u1", np_id: "np-merva", scheduled_dispatch_id: PED, m3: 25, activo: true, motivo: null, despachado_fijo: null, created_at: "2026-11-17T13:00:00Z" }] }))
  assert.deepEqual(await S.decidirSaldo("np-merva", "devolver", "Titan", sb), { ok: false, error: "La NP no tiene saldo." })
  // Un pedido la toma justo entre la lectura y el guardado
  let una = true
  sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva()] }), {
    antesDeUpdate: (t, v, db) => {
      if (t === "zomatik_np" && v.saldo_decision === "devolver" && una) {
        una = false
        db.zomatik_np_uso.push({ id: "u9", np_id: "np-merva", scheduled_dispatch_id: PED, m3: 8, activo: true, motivo: null, despachado_fijo: null, created_at: new Date().toISOString() })
      }
    },
  })
  const r = await S.decidirSaldo("np-merva", "devolver", "Titan", sb)
  assert.deepEqual(r, { ok: false, error: "Un pedido la tomó recién. Actualizá la pantalla." })
  assert.deepEqual([sb.db.zomatik_np[0].saldo_decision, sb.db.zomatik_np[0].saldo_mensaje], [null, null])
  assert.ok(!sb.llamadas.includes("zomatik_np_devolver"))
})

// ===========================================================================
// 6. Revisión del 17/11: duplicados, NP del sistema y tiempos
// ===========================================================================

test("traerNp: la NP ya está en el sistema por su CÓDIGO de Zomatik (sin número guardado): no se inserta otra", async () => {
  // Cortada en el medio: "revisar" con el código pero sin el número → mensaje claro, sin insertar
  let sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva({ id: "np-sis", marca: N.marcaNp(PED, 1), scheduled_dispatch_id: PED, estado: "revisar", numero: null, zomatik_codigo: 157919 })] }))
  let r = await traer(sb, depTraer().dep)
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "revisar", "Esa NP es del sistema y está a revisar: avisale a un gerencial."])
  assert.equal(sb.db.zomatik_np.length, 1)
  assert.equal(sb.db.integraciones.filter((x) => x.clave === "zomatik_robot").length, 0)
  for (const estado of ["error", "generando", "pendiente"]) {
    sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva({ id: "np-sis", marca: N.marcaNp(PED, 1), estado, numero: null, zomatik_codigo: 157919 })] }))
    r = await traer(sb, depTraer().dep)
    assert.deepEqual([r.motivo, sb.db.zomatik_np.length], ["revisar", 1], estado)
  }
  // "ok" con el código: se usa esa (ya estaba), sin otra fila
  sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva({ id: "np-sis", numero: null, zomatik_codigo: 157919 })] }))
  r = await traer(sb, depTraer().dep)
  assert.deepEqual([r.ok, r.yaEstaba, r.np.id, sb.db.zomatik_np.length], [true, true, "np-sis", 1])
  // Anulada en el sistema con ese código: anulada_sistema
  sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva({ id: "np-sis", estado: "anulada", numero: null, zomatik_codigo: 157919 })] }))
  r = await traer(sb, depTraer().dep)
  assert.deepEqual([r.motivo, sb.db.zomatik_np.length], ["anulada_sistema", 1])
})

test("traerNp: la NP aparece en el sistema por su número mientras se leía Zomatik: se usa esa, no se inserta", async () => {
  let sb
  const { dep } = depTraer({ alLeer: () => sb.db.zomatik_np.push(filaMerva({ id: "np-sis", marca: N.marcaNp(PED, 1), zomatik_codigo: null })) })
  sb = baseFalsa(tablasTraer())
  const r = await traer(sb, dep)
  assert.deepEqual([r.ok, r.yaEstaba, r.np.id, sb.db.zomatik_np.length], [true, true, "np-sis", 1])
})

test("traerNp: una NP de Zomatik con la marca del sistema en las observaciones no se trae (ni se registra)", async () => {
  const sb = baseFalsa(tablasTraer())
  const pagina = fxT("np-abierta-1195.html").replace("Para facturar", N.marcaNp(OTRO_PED, 1))
  const r = await traer(sb, depTraer({ pagina }).dep)
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "del_sistema", N.MSJ_TRAER.del_sistema])
  assert.equal(sb.db.zomatik_np.length, 0)
  assert.equal(sb.db.integraciones.filter((x) => x.clave === "zomatik_robot").length, 0)
})

test("traerNp: tiempos — con un login lento no se empieza otra lectura si quedan menos de 15 s (zomatik, turno suelto, nada registrado)", async () => {
  const sb = baseFalsa(tablasTraer())
  const { dep, cuenta } = depTraer({ demoraLogin: 40_000 })
  const r = await traer(sb, dep)
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "zomatik", "Zomatik no responde ahora. Probá en unos minutos."])
  assert.equal(cuenta.requestsNp, 0)
  assert.equal(sb.db.zomatik_np.length, 0)
  assert.equal(sb.db.integraciones.filter((x) => x.clave === "zomatik_robot").length, 0)
  // Con 30 s de demora todavía alcanza
  const ok = await traer(baseFalsa(tablasTraer()), depTraer({ demoraLogin: 30_000 }).dep)
  assert.equal(ok.ok, true, ok.error)
  // Los topes
  assert.ok(T.PRESUPUESTO_TRAER_MS <= 50_000 && T.TIMEOUT_REQUEST_TRAER_MS <= 12_000 && T.MARGEN_REQUEST_MS >= T.TIMEOUT_REQUEST_TRAER_MS)
})

test("conLimite: si la lectura no termina a tiempo, corta como 'sin respuesta' (y lo que llegue después se descarta)", async () => {
  await assert.rejects(T.conLimite(new Promise(() => {}), 5), (e) => e.codigo === "sin_respuesta")
  assert.equal(await T.conLimite(Promise.resolve(7), 1000), 7)
  // Una lectura que falla después del corte no deja un rechazo sin manejar
  await assert.rejects(T.conLimite(new Promise((_, no) => setTimeout(() => no(new Error("tarde")), 20)), 5), (e) => e.codigo === "sin_respuesta")
  await new Promise((r) => setTimeout(r, 30))
})

// ---------------------------------------------------------------------------
// Fase 1b (04/12, docs/specs/2026-12-04-saldo-cliente.md 9): NP con remitos de antes
// ---------------------------------------------------------------------------

test("traerNp (1b): NP con remitos de antes → lo pendiente sale de PEND ENT DET; la fila va con esos m³ y guarda los remitos y lo entregado", async () => {
  const sb = baseFalsa(tablasTraer())
  const { dep } = depTraer({ comprobantes: fxA("comprobantes-con-factura.html") })
  let pedido = null
  dep.leerPendDet = async (_nav, o) => {
    pedido = o
    return [{ numero: "NP 0001-00001195", comprobante: "15", fecha: "2026-11-17", fechaEntrega: null, remitos: ["RM2 0099-00002758"], renglones: [{ codigo: "10090014", nombre: "H30-620-10 C (HUD)", cantidad: 25, entregado: 10, pendiente: 15 }] }]
  }
  const r = await traer(sb, dep)
  assert.equal(r.ok, true, r.error)
  assert.deepEqual(pedido, { idcliente: 24644, cliente: "MERVA S.A." })
  assert.equal(r.np.m3, 15)
  const fila = sb.db.zomatik_np[0]
  assert.deepEqual([fila.m3, fila.remitos_previos, fila.m3_entregado_previo], [15, ["RM2 0099-00002758"], 10])
  assert.ok(r.avisos.some((a) => /remitos de antes en Zomatik \(RM2 0099-00002758\): se trae con lo pendiente, 15 m³/.test(a)))
  assert.ok(sb.db.activity_log.some((a) => a.details?.["Remitos de antes"] === "RM2 0099-00002758"))
  sinMontos(r)
})

test("auditoría 10/12: NP con remitos de antes y PEND ENT DET redondeado (25 − 10 = 16 en el reporte) → se trae con lo menor (15), sin pasar la cantidad; 2 de diferencia no", async () => {
  const conPend = (entregado, pendiente) => {
    const sb = baseFalsa(tablasTraer())
    const { dep } = depTraer({ comprobantes: fxA("comprobantes-con-factura.html") })
    dep.leerPendDet = async () => [{ numero: "NP 0001-00001195", comprobante: "15", fecha: "2026-11-17", fechaEntrega: null, remitos: ["RM2 0099-00002758"], renglones: [{ codigo: "10090014", nombre: "H30-620-10 C (HUD)", cantidad: 25, entregado, pendiente }] }]
    return traer(sb, dep).then((r) => ({ r, sb }))
  }
  let { r, sb } = await conPend(10, 16)
  assert.equal(r.ok, true, r.error)
  assert.equal(sb.db.zomatik_np[0].m3, 15, "lo menor entre lo pendiente y la cantidad menos lo entregado (no medio m³ de más)")
  ;({ r, sb } = await conPend(11, 15))
  assert.equal(r.ok, true, r.error)
  assert.equal(sb.db.zomatik_np[0].m3, 14)
  ;({ r, sb } = await conPend(0, 26))
  assert.equal(r.ok, true, r.error)
  assert.equal(sb.db.zomatik_np[0].m3, 25, "lo pendiente no pasa la cantidad del renglón")
  ;({ r } = await conPend(10, 17))
  assert.equal(r.motivo, "con_remitos")
})

test("traerNp (1b): sin el leerPendDet, el reporte que no se entiende o la NP que no está en el reporte → con_remitos como siempre (nada registrado)", async () => {
  for (const leer of [undefined, async () => { throw Object.assign(new Error("PEND ENT DET: x"), { codigo: "formato" }) }, async () => []]) {
    const sb = baseFalsa(tablasTraer())
    const { dep } = depTraer({ comprobantes: fxA("comprobantes-con-factura.html") })
    if (leer) dep.leerPendDet = leer
    const r = await traer(sb, dep)
    assert.equal(r.motivo, "con_remitos")
    assert.equal(sb.db.zomatik_np.length, 0)
  }
  // Sin remitos en Zomatik no se lee el reporte
  const sb = baseFalsa(tablasTraer())
  const { dep } = depTraer()
  let leyo = false
  dep.leerPendDet = async () => { leyo = true; return [] }
  assert.equal((await traer(sb, dep)).ok, true)
  assert.equal(leyo, false)
  assert.equal(sb.db.zomatik_np[0].remitos_previos, undefined, "sin remitos de antes no se escriben las columnas nuevas")
})

// ---------------------------------------------------------------------------
// Saldo del cliente (04/12, prueba real): NP con el renglón del MISMO hormigón de la otra planta
// ---------------------------------------------------------------------------

const tablasEquiv = () => tablasTraer({
  formulas: [
    { id: "f-hud", code: "H30-620-10 C (HUD)", plant_id: HUD, zomatik_articulo_codigo: 10090014, zomatik_articulo_nombre: "H30-620-10 C (HUD)" },
    { id: "f-can30", code: "H30-620-10 C (CAN)", plant_id: CAN, zomatik_articulo_codigo: 10090099, zomatik_articulo_nombre: "H30-620-10 C (CAN)" },
  ],
  zomatik_articulos: [{ codigo: 10090014, nombre: "H30-620-10 C (HUD)" }, { codigo: 10090099, nombre: "H30-620-10 C (CAN)" }],
})
const detalleCanEq = () => fxT("detalle-1195.html").replaceAll("10090014", "10090099").replaceAll("H30-620-10 C (HUD)", "H30-620-10 C (CAN)")

test("traerNp (04/12, caso real): NP de depósito Hudson con el renglón del artículo de Canning → se registra con la planta del depósito (Hudson) y la fórmula equivalente, sin error", async () => {
  const sb = baseFalsa(tablasEquiv())
  const r = await traer(sb, depTraer({ detalle: detalleCanEq() }).dep)
  assert.equal(r.ok, true, r.error)
  assert.deepEqual([r.np.formula_id, r.np.plant_id, r.np.m3], ["f-can30", HUD, 25])
  assert.ok(r.avisos.includes(T.msjTraidaEquivalente("Canning")))
  assert.ok(sb.db.activity_log.some((a) => a.details?.["Qué pasó"] === "NP traída de Zomatik (mismo hormigón de la otra planta)"))
  // Buscarla de nuevo con la fórmula del pedido: ya está en el sistema, se usa esa (sin leer Zomatik)
  const { dep, cuenta } = depTraer({ detalle: detalleCanEq() })
  const r2 = await traer(sb, dep)
  assert.equal(r2.ok, true, r2.error)
  assert.equal(r2.yaEstaba, true)
  assert.equal(cuenta.lectura, 0)
})

test("traerNp (04/12): NP de depósito Canning con el renglón de Canning y pedido de Hudson → se registra en Canning con su fórmula; sin fórmula equivalente, el rechazo de siempre", async () => {
  const sb = baseFalsa(tablasEquiv())
  const r = await traer(sb, depTraer({ detalle: detalleCanEq(), pagina: fxT("np-abierta-1195.html").replace('<option value="113" selected>', '<option value="113">').replace('<option value="116">', '<option value="116" selected>') }).dep)
  assert.equal(r.ok, true, r.error)
  assert.deepEqual([r.np.formula_id, r.np.plant_id], ["f-can30", CAN])
  const t = tablasEquiv()
  t.formulas[1].code = "H30-620-10 B (CAN)"
  const r2 = await traer(baseFalsa(t), depTraer({ detalle: detalleCanEq() }).dep)
  assert.equal(r2.ok, false)
  assert.equal(r2.motivo, "otro_articulo")
})

// ── NP sin programar (08/12, docs/specs/2026-12-08-np-sin-programar.md, prueba 19) ──
test("traerNp: una NP sin programar (su marca en las observaciones) que no está en la base no se trae; si está, se usa esa", async () => {
  const id = "5a5a5a5a-0000-4000-8000-000000000009"
  let sb = baseFalsa(tablasTraer())
  const pagina = fxT("np-abierta-1195.html").replace("Para facturar", N.marcaSinProgramar(id))
  let r = await traer(sb, depTraer({ pagina }).dep)
  assert.deepEqual([r.ok, r.motivo, r.error], [false, "del_sistema", N.MSJ_TRAER.del_sistema])
  assert.equal(sb.db.zomatik_np.length, 0)
  // Ya en el sistema (generada sin pedido): ya_estaba, sin otra fila
  sb = baseFalsa(tablasTraer({ zomatik_np: [filaMerva({ id, marca: N.marcaSinProgramar(id), paso: "autorizada" })] }))
  r = await traer(sb, depTraer().dep)
  assert.deepEqual([r.ok, r.yaEstaba, r.np.id, sb.db.zomatik_np.length], [true, true, id, 1])
})
