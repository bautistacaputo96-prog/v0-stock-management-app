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
import * as PR from "../zomatik/np-reservada.ts"
import * as SPS from "../zomatik/sin-programar-servidor.ts"
import * as PS from "../zomatik/precio-servidor.ts"
import { readFileSync } from "node:fs"

const CAN = "11111111-1111-4111-8111-111111111111"
const PED = "1a2b3c4d-0000-4000-8000-000000000001"

/** Base en memoria con lo justo del cliente de Supabase que usa np-servidor (select/update/insert/upsert + rpc). */
function baseFalsa(tablas, { antesDeUpdate, fallaAltaUso, sinTablas = [] } = {}) {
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
    // "Sistema Rebucret - NP sin programar %": solo el comodín del final (lo que usa sin-programar-servidor.ts)
    like(c, v) { const pre = String(v).replace(/%$/, ""); this.f.push((r) => String(r[c] ?? "").startsWith(pre)); return this }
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
    limit(n) { this.lim = n; return this }
    range(a, b) { this.rango = [a, b]; return this }
    maybeSingle() { this.uno = true; return this }
    single() { this.uno = true; return this }
    delete() { this.op = "delete"; return this }
    update(v) { this.op = "update"; this.vals = v; return this }
    insert(v) { this.op = "insert"; this.vals = v; return this }
    upsert(v, o) { this.op = "upsert"; this.vals = v; this.clave = o?.onConflict; return this }
    then(ok, mal) { return Promise.resolve(this.correr()).then(ok, mal) }
    correr() {
      // Una tabla de una migración sin aplicar (como responde PostgREST)
      if (sinTablas.includes(this.t)) return { data: null, error: { code: "PGRST205", message: `Could not find the table 'public.${this.t}' in the schema cache` } }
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
      const r1 = this.rango ? r.slice(this.rango[0], this.rango[1] + 1) : r
      const r2 = this.lim !== undefined ? r1.slice(0, this.lim) : r1
      return { data: this.uno ? r2[0] || null : r2, error: null }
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
    // Como la función SQL de la migración 202612151200 (antes 202612111200): por renglón (D5 de 2026-12-15). Si salió
    // cualquier NP nueva: la fibra bloqueada; el bombeo y la bomba, solo si alguna NP del pedido tiene ese renglón del
    // sistema o hay una fila del pedido en `generando`
    zomatik_np_precio_items_guardar: ({ p_pedido, p_items, p_usuario }) => {
      // (la pregunta de la versión, con un pedido que no existe, no cuenta como llamada)
      if (p_pedido !== "00000000-0000-0000-0000-000000000000") llamadasItems.push({ ...p_items })
      for (const k of ["bombeo_m3", "bomba", "fibra_kg"]) if (k in p_items && p_items[k] !== null && !(typeof p_items[k] === "number" && p_items[k] > 0 && p_items[k] < 1e8)) return { ok: false, error: "El precio tiene que ser mayor a 0" }
      if (typeof p_items.bomba === "number" && !["arrastre", "pluma"].includes(p_items.bomba_tipo)) return { ok: false, error: "Falta el tipo de la bomba" }
      const filas = (db.zomatik_np_precio ||= [])
      const f = filas.find((x) => x.scheduled_dispatch_id === p_pedido)
      const antes = { bombeo_m3: f?.precio_bombeo_m3 ?? null, bomba: f?.precio_bomba ?? null, bomba_tipo: f?.precio_bomba_tipo ?? null, fibra_kg: f?.precio_fibra_kg ?? null }
      const grabada = ["grabar", "verificar", "grabar_cortado", "buscar_marca"]
      const propias = (db.zomatik_np || []).filter((n) => n.scheduled_dispatch_id === p_pedido)
      const salio = propias.some((n) => n.tipo === "nueva" && (!["pendiente", "error", "anulada"].includes(n.estado) || grabada.includes(n.paso || "")))
      const generando = (db.zomatik_np_ajustes || []).some((a) => a.scheduled_dispatch_id === p_pedido && a.estado === "generando")
      const vivas = propias.filter((n) => !["anulada", "vaciada"].includes(n.estado))
      const tiene = (c) => vivas.some((n) => Number(n[c]) > 0)
      const tipo = p_items.bomba_tipo ?? antes.bomba_tipo
      const bloq = {
        bombeo_m3: salio && (generando || tiene("bombeo_m3")),
        bomba: salio && (generando || (tipo === "arrastre" ? tiene("bomba_unidades") : tipo === "pluma" ? tiene("bomba_pluma_unidades") : tiene("bomba_unidades") || tiene("bomba_pluma_unidades"))),
        fibra_kg: salio,
      }
      const bloqueadas = ["bombeo_m3", "bomba", "fibra_kg"].filter((k) => k in p_items && bloq[k])
      const va = (k) => k in p_items && !bloq[k]
      const r2 = (v) => (v === null ? null : Math.round(v * 100) / 100)
      const v = {
        precio_bombeo_m3: va("bombeo_m3") ? r2(p_items.bombeo_m3) : antes.bombeo_m3,
        precio_bomba: va("bomba") ? r2(p_items.bomba) : antes.bomba,
        precio_bomba_tipo: va("bomba") ? (p_items.bomba === null ? null : p_items.bomba_tipo) : antes.bomba_tipo,
        precio_fibra_kg: va("fibra_kg") ? r2(p_items.fibra_kg) : antes.fibra_kg,
      }
      if (v.precio_bombeo_m3 === antes.bombeo_m3 && v.precio_bomba === antes.bomba && v.precio_bomba_tipo === antes.bomba_tipo && v.precio_fibra_kg === antes.fibra_kg) return { ok: true, bloqueado: bloqueadas.length > 0, bloqueadas, cambio: false, antes }
      if (f) Object.assign(f, v, { updated_by: p_usuario })
      else filas.push({ scheduled_dispatch_id: p_pedido, precio_m3: null, origen: null, formula_id: null, lista_codigo: null, precio_lista_m3: null, proyecto_precio_m3: null, ...v, updated_by: p_usuario })
      return { ok: true, bloqueado: bloqueadas.length > 0, bloqueadas, cambio: true, antes }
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
    // Como la función SQL de la migración 202612081500: la NP sin pedido y su fila de datos en una transacción
    zomatik_np_crear_sin_programar: ({ p }) => {
      if (sinTablas.includes("zomatik_np_sin_programar")) throw Object.assign(new Error("Could not find the function public.zomatik_np_crear_sin_programar"), { code: "PGRST202" })
      if (db.zomatik_np.some((x) => x.id === p.id)) return db.zomatik_np.some((x) => x.id === p.id && x.marca === p.marca) ? p.id : null
      if (db.zomatik_np.some((x) => x.marca === p.marca)) return null
      db.zomatik_np.push({ id: p.id, scheduled_dispatch_id: null, n: 1, marca: p.marca, tipo: p.tipo, es_adicional: false, proyecto_codigo: p.proyecto_codigo ?? null, plant_id: p.plant_id, client_id: p.client_id, formula_id: p.formula_id, fecha: p.fecha, m3: p.m3, estado: "pendiente", proximo_intento: new Date(Date.now() - 1000).toISOString(), created_by: p.created_by, vendedor_usuario_id: p.vendedor_usuario_id ?? null, intentos: 0, paso: null, mensaje: null, numero: null, zomatik_codigo: null, sucursal: null, disponible_m3: null, en_curso_desde: null, saldo_decision: null, saldo_desde: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      const { id, marca, fecha, vendedor_usuario_id, ...datos } = p
      ;(db.zomatik_np_sin_programar ||= []).push({ np_id: id, ...datos, created_at: new Date().toISOString() })
      return id
    },
    // Como la función SQL de la migración 202612081500: anular la vieja y crear la nueva juntas
    zomatik_np_rehacer_sin_programar: ({ p_vieja, p_nueva, p_marca, p_m3, p_fecha, p_mensaje, p_usuario }) => {
      const v = db.zomatik_np.find((x) => x.id === p_vieja)
      const dv = (db.zomatik_np_sin_programar || []).find((x) => x.np_id === p_vieja)
      if (!v || v.estado !== "revisar" || v.scheduled_dispatch_id || !dv || !(p_m3 > 0)) return null
      Object.assign(v, { estado: "anulada", mensaje: p_mensaje, proximo_intento: null })
      db.zomatik_np.push({ ...v, id: p_nueva, marca: p_marca, m3: p_m3, fecha: p_fecha, estado: "pendiente", mensaje: null, paso: null, numero: null, zomatik_codigo: null, sucursal: null, intentos: 0, proximo_intento: new Date().toISOString(), created_by: p_usuario, created_at: new Date().toISOString() })
      db.zomatik_np_sin_programar.push({ ...dv, np_id: p_nueva, m3: p_m3, created_by: p_usuario })
      return p_nueva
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
  /** Lo que recibió `zomatik_np_precio_items_guardar` en cada llamada (p_items). */
  const llamadasItems = []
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
    llamadasItems,
    from: (t) => new Q(t),
    rpc: async (n, a) => {
      try {
        return { data: rpcs[n] ? rpcs[n](a) : null, error: null }
      } catch (e) {
        return { data: null, error: { message: e.message, ...(e.code ? { code: e.code } : {}) } }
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
  assert.equal(lista[0].proyecto_codigo, null)
})

test("NP con saldo de un proyecto: la lista dice de qué proyecto es (aviso de NP con saldo con «NP de un proyecto»)", async () => {
  const t = tablas(true, { zomatik_np: [npOk({ tipo: "proyecto", proyecto_codigo: 77 })] })
  t.scheduled_dispatches[0].status = "cancelled"
  const sb = baseFalsa(t)
  await S.sincronizarPedido(PED, "Juan", null, sb)
  const lista = await S.npsConSaldo({ sb })
  assert.equal(lista.length, 1)
  assert.equal(lista[0].proyecto_codigo, 77)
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

test("NP con saldo de un proyecto que no alcanza: el resto va contra el mismo proyecto (no NP nueva de lista)", async () => {
  const armar = (proyecto) => {
    const t = tablas(true, { zomatik_np: [npOk({ tipo: "proyecto", proyecto_codigo: proyecto })] })
    t.scheduled_dispatches[0].status = "cancelled"
    t.scheduled_dispatches.push({ ...t.scheduled_dispatches[0], id: PED2, status: "scheduled", quantity_m3: 12, scheduled_arrival_time: "2026-10-28T11:00:00.000Z", created_at: "2026-10-24T09:00:00.000Z" })
    return baseFalsa(t)
  }
  const sb = armar(576)
  const r = await S.sincronizarPedido(PED2, "Juan", { tipo: "saldo", np_id: "np-1" }, sb)
  assert.equal(r.error, undefined)
  assert.equal(r.usadas, 1)
  assert.equal(r.creadas, 1)
  const resto = sb.db.zomatik_np.find((x) => x.scheduled_dispatch_id === PED2)
  assert.equal(resto.tipo, "proyecto")
  assert.equal(resto.proyecto_codigo, 576)
  assert.equal(resto.es_adicional, true)
  assert.equal(Number(resto.m3), 4)
  // Proyecto que ya no sirve (de otro cliente): como antes, NP nueva, con el aviso
  const sb2 = armar(577)
  const r2 = await S.sincronizarPedido(PED2, "Juan", { tipo: "saldo", np_id: "np-1" }, sb2)
  const resto2 = sb2.db.zomatik_np.find((x) => x.scheduled_dispatch_id === PED2)
  assert.equal(resto2.tipo, "nueva")
  assert.equal(resto2.proyecto_codigo, null)
  assert.match(r2.avisos.join(" "), /proyecto 577, que ya no está abierto/)
})

test("NP con saldo de proyecto y después el pedido cambia de fórmula: la NP se suelta y lo nuevo va en NP nueva (no contra el proyecto)", async () => {
  const t = tablas(true, { zomatik_np: [npOk({ tipo: "proyecto", proyecto_codigo: 576 })] })
  t.formulas.push({ id: "f2", code: "H30", zomatik_articulo_codigo: 10090030, zomatik_articulo_nombre: "H30-620-10 C (CAN)" })
  t.scheduled_dispatches[0].status = "cancelled"
  t.scheduled_dispatches.push({ ...t.scheduled_dispatches[0], id: PED2, status: "scheduled", quantity_m3: 12, scheduled_arrival_time: "2026-10-28T11:00:00.000Z", created_at: "2026-10-24T09:00:00.000Z" })
  const sb = baseFalsa(t)
  await S.sincronizarPedido(PED2, "Juan", { tipo: "saldo", np_id: "np-1" }, sb)
  sb.db.scheduled_dispatches.find((x) => x.id === PED2).formula_id = "f2"
  const r = await S.sincronizarPedido(PED2, "Juan", null, sb)
  assert.equal(r.error, undefined)
  assert.equal(r.desvinculadas, 1)
  const vivas = sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED2 && x.estado === "pendiente")
  assert.ok(vivas.length >= 1)
  assert.ok(vivas.every((x) => x.tipo === "nueva" && x.proyecto_codigo === null), JSON.stringify(vivas.map((x) => [x.tipo, x.proyecto_codigo, x.formula_id])))
  assert.doesNotMatch(r.avisos.join(" "), /ya no está abierto/)
})

test("validarProyecto: un error de la base no es «proyecto cerrado»: la sincronización falla", async () => {
  const t = tablas(true, { zomatik_np: [npOk({ tipo: "proyecto", proyecto_codigo: 576 })] })
  t.scheduled_dispatches[0].status = "cancelled"
  t.scheduled_dispatches.push({ ...t.scheduled_dispatches[0], id: PED2, status: "scheduled", quantity_m3: 12, scheduled_arrival_time: "2026-10-28T11:00:00.000Z", created_at: "2026-10-24T09:00:00.000Z" })
  const sb = baseFalsa(t)
  const desde = sb.from.bind(sb)
  const conError = { select: () => conError, eq: () => conError, maybeSingle: () => conError, then: (ok, mal) => Promise.resolve({ data: null, error: { message: "se cortó la conexión" } }).then(ok, mal) }
  sb.from = (tabla) => (tabla === "zomatik_proyectos" ? conError : desde(tabla))
  await assert.rejects(() => S.sincronizarPedido(PED2, "Juan", { tipo: "saldo", np_id: "np-1" }, sb), (e) => e?.message === "se cortó la conexión")
  assert.equal(sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED2).length, 0, "no sale una NP nueva de lista")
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
    const t = tablas(true, { zomatik_np: [npOk(extra.np || {})], zomatik_np_ajustes: [{ id: "aj-1", np_id: "np-1", scheduled_dispatch_id: PED, estado, paso: extra.paso ?? null, mensaje: extra.mensaje ?? null }] })
    t.scheduled_dispatches[0].status = "completed"
    t.scheduled_dispatches.push({ ...t.scheduled_dispatches[0], id: PED2, status: "scheduled", quantity_m3: 2, scheduled_arrival_time: "2026-10-28T11:00:00.000Z", created_at: "2026-10-24T09:00:00.000Z" })
    return baseFalsa(t)
  }
  // 03/12 (spec 2026-12-03, desvíos): un "revisar" que pudo grabar en Zomatik sigue bloqueando todo
  const VARIOS = "La NP tiene 4 renglones: no se toca. Revisala en Zomatik."
  for (const [estado, paso, mensaje] of [["pendiente", null], ["generando", null], ["revisar", "grabar_np"], ["revisar", "verificar_np"], ["revisar", "aplicar"], ["revisar", "devol_a_mano", "Hace falta una DEVOL"], ["revisar", "adicional_a_mano"], ["revisar", "leer_np", "No se pudo leer el detalle de la NP. No se tocó: revisala."], ["revisar", null, VARIOS]]) {
    const sb = conAjuste(estado, { paso, mensaje })
    assert.equal((await S.npsConSaldo({ sb })).length, 0, `${estado}/${paso}`)
    assert.deepEqual(await S.decidirSaldo("np-1", "devolver", "Juan", sb), { ok: false, error: MSJ })
    assert.equal(sb.db.zomatik_np[0].saldo_decision ?? null, null)
    const r = await S.sincronizarPedido(PED2, "Juan", { tipo: "saldo", np_id: "np-1" }, sb)
    assert.equal(r.error, MSJ)
    assert.equal(sb.db.zomatik_np_uso.filter((u) => u.scheduled_dispatch_id === PED2).length, 0)
  }
  // 03/12: un "revisar" que no llegó a Grabar (p. ej. la NP de varios hormigones, E2) va a "NP con saldo" y se puede
  // usar; devolverla, no (sigue la decisión 16)
  {
    const sb = conAjuste("revisar", { paso: "leer_np", mensaje: VARIOS })
    assert.equal((await S.npsConSaldo({ sb })).length, 1)
    assert.deepEqual(await S.decidirSaldo("np-1", "devolver", "Juan", sb), { ok: false, error: MSJ })
    const r = await S.sincronizarPedido(PED2, "Juan", { tipo: "saldo", np_id: "np-1" }, sb)
    assert.equal(r.error, undefined)
    assert.equal(sb.db.zomatik_np_uso.filter((u) => u.scheduled_dispatch_id === PED2 && u.activo).length, 1)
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

test("B1: dos reprogramaciones de la misma NP con saldo → la segunda solo toma lo que queda y el resto va en NP nueva", async () => {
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
  assert.equal(b.creadas, 1)
  assert.equal(sb.db.zomatik_np.find((x) => x.scheduled_dispatch_id === PED3).m3, 6)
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
  // La planta no tiene depósito de Zomatik: el robot frena antes de tocar nada y la NP queda en "error" (un error de dato
  // que no es de vínculo: sigue yendo solo a Bautista)
  const t = tablas(true, { zomatik_np: [npPendiente()] })
  t.zomatik_np_config[0].deposito = null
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
  assert.match(texto, /Pedido 1a2b3c4d · OBRA PROPIA · 8 m³ · 2026-10-23 · Canning/)
  assert.match(texto, /Mensaje: La planta no tiene depósito de Zomatik/)
  assert.match(texto, /Paso: inicio/)
  assert.ok(texto.includes("No se reintenta sola"))
  // 2) "Generar NP ahora" y vuelve a fallar: ya estaba en "error", no se repite el mail
  await S.procesarNp({ usuario: "test", inicio: Date.now(), pedidoId: PED, sb, dep })
  assert.equal(sb.db.zomatik_np[0].estado, "error")
  assert.equal(sb.db.zomatik_np[0].intentos, 2, "se reintentó")
  assert.equal(errores.length, 1)
  // 3) salió de "error" (por ejemplo, un reintento cortado la dejó pendiente) y vuelve a fallar: otro episodio, un aviso
  Object.assign(sb.db.zomatik_np[0], { estado: "pendiente", proximo_intento: new Date(Date.now() - 1000).toISOString() })
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  assert.equal(errores.length, 2)
  // los gerenciales no reciben nada por un "error" que no es de vínculo (solo por "revisar")
  assert.deepEqual(llamadas.avisos, [])
})

// ── NP esperando vínculo (10/12/2026, docs/specs/2026-12-10-formula-sin-articulo.md) ──
test("esperando vínculo: frena sin entrar a Zomatik (paso 'vinculo'), un mail a los gerenciales; el reintento manual no manda otro", async () => {
  const t = tablas(true, { zomatik_np: [npPendiente({ client_id: "c3" })] })
  t.clients.push({ id: "c3", name: "SIN VINCULAR", zomatik_codigo: null })
  const sb = baseFalsa(t)
  const { dep, llamadas } = depFalsas({})
  const gerenciales = []
  dep.avisar = async (_sb, titulo, lineas) => { gerenciales.push({ titulo, lineas }); return { enviado: true } }
  const errores = []
  dep.avisarError = async (_sb, titulo, lineas) => { errores.push({ titulo, lineas }); return { enviado: true } }
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  const np = sb.db.zomatik_np[0]
  assert.deepEqual([np.estado, np.paso, np.mensaje, np.proximo_intento], ["error", "vinculo", "El cliente no está vinculado con Zomatik (Vínculos con Zomatik).", null])
  assert.equal(llamadas.navegador, 0, "no entra a Zomatik")
  assert.equal(errores.length, 0, "no va el mail de error a Bautista")
  assert.equal(gerenciales.length, 1)
  assert.equal(gerenciales[0].titulo, "NP esperando vínculo · Canning · 23/10 · SIN VINCULAR")
  const texto = gerenciales[0].lineas.join("\n")
  assert.match(texto, /Pedido 1a2b3c4d · SIN VINCULAR · 8 m³ · 2026-10-23 · Canning/)
  assert.match(texto, /Vinculalo en Programación › NP esperando vínculo o en el pedido/)
  assert.match(texto, /El pedido está guardado\./)
  const act = sb.db.activity_log.filter((x) => x.entity === "zomatik_np").map((x) => x.details["Qué pasó"])
  assert.ok(act.includes("NP esperando vínculo con Zomatik"))
  // "Generar NP ahora" sin vincular: sigue igual, sin entrar y sin otro mail
  await S.procesarNp({ usuario: "test", inicio: Date.now(), pedidoId: PED, sb, dep })
  assert.equal(sb.db.zomatik_np[0].estado, "error")
  assert.equal(sb.db.zomatik_np[0].intentos, 2)
  assert.equal(llamadas.navegador, 0)
  assert.equal(gerenciales.length, 1)
})

test("esperando vínculo con un artículo sin código de sistema: el mail dice que lo corrige un gerencial en Vínculos (sin sugerencia)", async () => {
  const t = tablas(true, { zomatik_np: [npPendiente({ formula_id: "fs" })] })
  t.formulas.push({ id: "fs", name: "H21-620-10 B (CAN)", code: "H21-620-10 B (CAN)", plant_id: CAN, zomatik_articulo_codigo: 10090030, zomatik_articulo_nombre: "H21-620-10 B (CAN)" })
  t.zomatik_articulos.push({ codigo: 10090030, nombre: "H21-620-10 B (CAN)", codigo_sistema: null })
  const sb = baseFalsa(t)
  const { dep, llamadas } = depFalsas({})
  const gerenciales = []
  dep.avisar = async (_sb, titulo, lineas) => { gerenciales.push({ titulo, lineas }); return { enviado: true } }
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  assert.equal(sb.db.zomatik_np[0].paso, "vinculo")
  assert.equal(llamadas.navegador, 0)
  const texto = gerenciales[0].lineas.join("\n")
  assert.ok(texto.includes("lo corrige un gerencial en Vínculos con Zomatik"), texto)
  assert.ok(!texto.includes("Fórmulas"))
  assert.ok(!texto.includes("Sugerido"))
})

test("esperando vínculo por la fórmula: el mail sugiere el artículo de la otra planta con el mismo nombre", async () => {
  const HUD = "22222222-2222-4222-8222-222222222222"
  const t = tablas(true, { zomatik_np: [npPendiente({ formula_id: "fh", plant_id: HUD })] })
  t.plants.push({ id: HUD, name: "Hudson" })
  t.zomatik_np_config.push({ ...t.zomatik_np_config[0], plant_id: HUD, deposito: 117 })
  t.formulas.push({ id: "fh", name: "H30-6/12-10 C (HUD)", code: "H30-612-10 C (HUD)", plant_id: HUD, zomatik_articulo_codigo: null, zomatik_articulo_nombre: null })
  t.zomatik_articulos.push({ codigo: 10090029, nombre: "H30-612-10 C (CAN)", codigo_sistema: 1000015990 }, { codigo: 10090031, nombre: "H30-620-10 C (HUD)", codigo_sistema: 1000015991 })
  const sb = baseFalsa(t)
  const { dep, llamadas } = depFalsas({})
  const gerenciales = []
  dep.avisar = async (_sb, titulo, lineas) => { gerenciales.push({ titulo, lineas }); return { enviado: true } }
  dep.avisarError = async () => { throw new Error("no tenía que ir a Bautista solo") }
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  assert.equal(sb.db.zomatik_np[0].estado, "error")
  assert.equal(sb.db.zomatik_np[0].paso, "vinculo")
  assert.equal(sb.db.zomatik_np[0].mensaje, "La fórmula no está vinculada con un artículo de Zomatik (H30-612-10 C (HUD)).")
  assert.equal(llamadas.navegador, 0)
  assert.equal(gerenciales.length, 1)
  assert.equal(gerenciales[0].titulo, "NP esperando vínculo · Hudson · 23/10 · OBRA PROPIA")
  const texto = gerenciales[0].lineas.join("\n")
  assert.ok(texto.includes("Fórmula: H30-612-10 C (HUD)"))
  assert.ok(texto.includes("Sugerido: 10090029 H30-612-10 C (CAN) (de Canning)"), texto)
  assert.ok(texto.includes("Vinculalo en Programación › NP esperando vínculo, en el pedido (⋯) o en Fórmulas: la NP sale sola en 10 minutos."))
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
  // (un error de dato que el robot ve recién al entrar: la planta sin depósito. Falta de vínculo ya no entra, spec 2026-12-10)
  const t0 = tablas(true, { zomatik_np: [npPendiente()], integraciones: [{ clave: "zomatik_login_bloqueado", valor: new Date(Date.now() + 20 * 60_000).toISOString() }] })
  t0.zomatik_np_config[0].deposito = null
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

// ── Fórmula sin artículo: elegir el de la otra planta, reencolar y la lista (10/12/2026) ──
test("modo pedido: el artículo de la otra planta pasa solo con la confirmación y el permiso; servicio y sin código de sistema, nunca", async () => {
  const t = tablasVincular()
  t.zomatik_articulos.push({ codigo: 10090041, nombre: "BOMBEO (HUD)", linea: "Servicios", codigo_sistema: 1000016001 }, { codigo: 10090042, nombre: "H21-620-10 (HUD)", codigo_sistema: null })
  const sb = baseFalsa(t)
  const con = (codigo, otraPlanta, permitirOtraPlanta) => VS.aplicarDesdePedido({ tipo: "formula", id: FORM_LIBRE, accion: "vincular", codigo, otraPlanta }, { usuario: "Fernando Maldonado", pedidoId: null, permitirOtraPlanta }, sb)
  // Sin permiso (solo programacion.cargar), aunque mande la confirmación: el error de siempre y la base no cambia
  assert.equal((await con(10090007, true, false)).error, "Es un artículo de Hudson: desde el pedido no se vincula.")
  // Con permiso pero sin la confirmación, tampoco
  assert.equal((await con(10090007, undefined, true)).error, "Es un artículo de Hudson: desde el pedido no se vincula.")
  // Servicio y sin código de sistema: bloqueados con cualquier permiso
  assert.match((await con(10090041, true, true)).error, /Es un servicio/)
  assert.match((await con(10090042, true, true)).error, /no se puede usar en la NP/)
  assert.equal(sb.db.formulas.find((f) => f.id === FORM_LIBRE).zomatik_articulo_codigo, null)
  assert.equal(sb.db.activity_log.length, 0)
  // Con permiso y confirmación: queda vinculada, manual, con quién, y la Actividad dice que es de otra planta
  const r = await con(10090007, true, true)
  assert.equal(r.ok, true, r.error)
  const f = sb.db.formulas.find((x) => x.id === FORM_LIBRE)
  assert.deepEqual([f.zomatik_articulo_codigo, f.zomatik_vinculo, f.zomatik_vinculado_por], [10090007, "manual", "Fernando Maldonado"])
  const a = sb.db.activity_log.find((x) => x.entity === "formula")
  assert.equal(a.details["Artículo de otra planta"], "Hudson — confirmó Fernando Maldonado")
})

const hoyMas = (d) => new Date(Date.parse(`${N.hoyAR()}T12:00:00Z`) + d * 86400_000).toISOString().slice(0, 10)
const tablasEspera = () => {
  const HUD = "22222222-2222-4222-8222-222222222222"
  const ped = (id, status = "scheduled", o = {}) => ({ id, status, quantity_m3: 8, plant_id: CAN, client_id: "c1", construction_site_id: "o1", formula_id: FORM_LIBRE, scheduled_arrival_time: "2026-12-10T11:00:00.000Z", created_at: "2026-12-09T12:00:00.000Z", created_by: "Juan Oreguy", ...o })
  const P = (n) => `a0a0a0a0-0000-4000-8000-00000000000${n}`
  const sinArt = "La fórmula no está vinculada con un artículo de Zomatik (H21-620-10 (CAN))."
  const err = (id, pedido, fecha, o = {}) => npPendiente({ id, scheduled_dispatch_id: pedido, marca: N.marcaNp(pedido, 1), fecha, estado: "error", paso: "vinculo", mensaje: sinArt, formula_id: FORM_LIBRE, proximo_intento: null, ...o })
  const t = tablasVincular({
    zomatik_np: [
      err("np-hoy", P(1), hoyMas(0)),
      err("np-manana", P(2), hoyMas(1)),
      err("np-ayer", P(3), hoyMas(-1)),
      err("np-cancelado", P(4), hoyMas(0)),
      err("np-completo", P(5), hoyMas(0)),
      err("np-otro-error", P(6), hoyMas(0), { mensaje: "La planta no tiene depósito de Zomatik.", paso: "inicio" }),
      err("np-otra-formula", P(7), hoyMas(0), { formula_id: "f1" }),
      err("np-sin-cliente", P(8), hoyMas(0), { client_id: CLI_LIBRE, mensaje: "El cliente no está vinculado con Zomatik (Vínculos con Zomatik)." }),
      err("np-hudson", P(9), hoyMas(0), { plant_id: HUD, formula_id: "f1" }),
      // Más de 60 días: ni en la lista ni se reencola
      err("np-vieja", "a0a0a0a0-0000-4000-8000-000000000010", hoyMas(-61)),
    ],
  })
  t.plants.push({ id: HUD, name: "Hudson" })
  t.scheduled_dispatches.push(ped(P(1)), ped(P(2)), ped(P(3)), ped(P(4), "cancelled"), ped(P(5), "completed"), ped(P(6)), ped(P(7), "scheduled", { formula_id: "f1" }), ped(P(8), "scheduled", { client_id: CLI_LIBRE }), ped(P(9), "scheduled", { plant_id: HUD, formula_id: "f1" }), ped("a0a0a0a0-0000-4000-8000-000000000010"))
  t.formulas[0].name = "H21-620-10 C (CAN)"
  return { t, P }
}

test("npEsperandoVinculo: por planta, una por pedido, sin cancelados, completos, otros errores ni más de 60 días; qué falta y fecha pasada", async () => {
  const { t, P } = tablasEspera()
  const sb = baseFalsa(t)
  const lista = await VS.npEsperandoVinculo(sb, { plantId: CAN })
  const porPedido = Object.fromEntries(lista.map((x) => [x.pedido_id, [x.falta, x.fecha_pasada]]))
  assert.deepEqual(porPedido, {
    [P(1)]: ["formula", false], [P(2)]: ["formula", false], [P(3)]: ["formula", true],
    // Vinculada por script: ya no falta nada («Generar NP ahora»)
    [P(7)]: [null, false],
    [P(8)]: ["cliente", false],
  })
  const x = lista.find((y) => y.pedido_id === P(1))
  assert.deepEqual([x.planta, x.cliente, x.formula, x.fecha], ["Canning", "OBRA PROPIA", "H21-620-10 (CAN)", hoyMas(0)])
  assert.ok(!JSON.stringify(lista).match(/precio|monto/i), "sin montos")
  assert.ok(!lista.some((y) => y.pedido_id === P(5)), "un pedido completo no está en la lista")
  // Sin filtro: también la de Hudson
  assert.ok((await VS.npEsperandoVinculo(sb)).some((y) => y.pedido_id === P(9) && y.planta === "Hudson"))
})

test("reencolarEsperandoVinculo (al vincular desde el pedido o Fórmulas): hoy y mañana a 'pendiente'; ni fecha pasada, ni cancelado/completo, ni otro error, ni otra fórmula, ni si falta el cliente", async () => {
  const { t, P } = tablasEspera()
  const sb = baseFalsa(t)
  const antes = Date.now()
  const r = await VS.aplicarDesdePedido({ tipo: "formula", id: FORM_LIBRE, accion: "vincular", codigo: 10090020 }, { usuario: "Juan Oreguy", desde: "Fórmulas" }, sb)
  assert.equal(r.ok, true, r.error)
  assert.equal(r.reencolados, 2)
  const np = (id) => sb.db.zomatik_np.find((x) => x.id === id)
  for (const id of ["np-hoy", "np-manana"]) {
    assert.equal(np(id).estado, "pendiente", id)
    assert.equal(np(id).paso, null)
    assert.ok(Date.parse(np(id).proximo_intento) >= antes - 1000 && Date.parse(np(id).proximo_intento) <= Date.now(), "sale en la próxima pasada")
    assert.ok(N.trabajoPendiente(np(id), Date.now() + 1, false), "la pasada la toma")
  }
  for (const id of ["np-ayer", "np-cancelado", "np-completo", "np-otro-error", "np-otra-formula", "np-sin-cliente", "np-vieja"]) assert.equal(np(id).estado, "error", id)
  assert.equal(np("np-otro-error").mensaje, "La planta no tiene depósito de Zomatik.")
  const act = sb.db.activity_log.filter((x) => x.entity === "zomatik_np" && x.details["Qué pasó"] === "Se vinculó la fórmula: la NP sale en la próxima pasada")
  assert.deepEqual(act.map((x) => x.entity_id).sort(), [P(1), P(2)])
  assert.equal(sb.db.activity_log.find((x) => x.entity === "formula").details.Desde, "Fórmulas")
})

test("reencolar desde el pedido: las NP de ESE pedido no (las cubre Guardar o «Generar NP ahora»); las de otros pedidos, sí", async () => {
  const { t, P } = tablasEspera()
  const sb = baseFalsa(t)
  const r = await VS.aplicarDesdePedido({ tipo: "formula", id: FORM_LIBRE, accion: "vincular", codigo: 10090020 }, { usuario: "Juan Oreguy", pedidoId: P(1) }, sb)
  assert.equal(r.ok, true, r.error)
  assert.equal(r.reencolados, 1)
  assert.equal(sb.db.zomatik_np.find((x) => x.id === "np-hoy").estado, "error", "la del pedido desde el que se vincula no se toca")
  assert.equal(sb.db.zomatik_np.find((x) => x.id === "np-manana").estado, "pendiente")
  assert.ok(!sb.db.activity_log.some((x) => x.entity_id === P(1) && x.details["Qué pasó"] === "Se vinculó la fórmula: la NP sale en la próxima pasada"))
})

test("reencolar desde Vínculos (gerencial, aplicar): mismo reencolado", async (tt) => {
  tt.mock.method(console, "error", () => {})
  const { t } = tablasEspera()
  const sb = baseFalsa(t)
  const r = await VS.aplicar({ tipo: "formula", id: FORM_LIBRE, accion: "vincular", codigo: 10090020 }, "Bautista Caputo", sb)
  assert.equal(r.ok, true, r.error)
  assert.equal(r.reencolados, 2)
  assert.deepEqual(sb.db.zomatik_np.filter((x) => x.estado === "pendiente").map((x) => x.id).sort(), ["np-hoy", "np-manana"])
  // Quitar o "no está" no reencola nada
  const sb2 = baseFalsa(tablasEspera().t)
  assert.equal((await VS.aplicar({ tipo: "formula", id: FORM_LIBRE, accion: "sin_par" }, "Bautista Caputo", sb2)).reencolados, undefined)
  assert.equal(sb2.db.zomatik_np.filter((x) => x.estado === "pendiente").length, 0)
})

test("chipNp (10/12): esperando vínculo = 'NP: falta vincular' ámbar; otro error = 'NP con error' rojo (y pesa más)", async () => {
  const C = await import("../zomatik/np-cliente.ts")
  const np = (id, mensaje) => ({ id, n: 1, estado: "error", tipo: "nueva", m3: 8, numero: null, zomatik_codigo: null, mensaje, paso: "vinculo", proyecto_codigo: null, es_adicional: false, disponible_m3: null, updated_at: "", m3_uso: 8, libre: 0, fecha: "2026-12-10", fecha_zomatik: null, saldo_mensaje: null })
  const est = (...nps) => ({ activo: true, modo: "aviso", entra: true, nps, cerrado: false, excepcion: null, control: { bloquea: false, aviso: null }, eleccion: null })
  const espera = np("a", "La fórmula no está vinculada con un artículo de Zomatik (H30-612-10 C (HUD)).")
  const otro = np("b", "La planta no tiene depósito de Zomatik.")
  assert.deepEqual([C.chipNp(est(espera)).texto, C.chipNp(est(espera)).clase], ["NP: falta vincular", "aviso"])
  assert.deepEqual([C.chipNp(est(otro)).texto, C.chipNp(est(otro)).clase], ["NP con error", "mal"])
  assert.equal(C.chipNp(est(espera, otro)).texto, "NP con error")
  // Una NP para revisar se ve antes que la que espera el vínculo
  assert.equal(C.chipNp(est(espera, { ...otro, estado: "revisar", mensaje: "Revisar en Zomatik" })).texto, "NP: revisar")
  assert.equal(N.esperandoVinculo(espera), true)
  assert.equal(N.esperandoVinculo({ ...espera, estado: "pendiente" }), false)
  assert.equal(N.esperandoVinculo(otro), false)
})

// Zomatik simulado para una NP nueva (las mismas respuestas que zomatik-np.test.mjs, lib/__fixtures__/zomatik-np)
const fx = (f) => readFileSync(new URL(`../__fixtures__/zomatik-np/${f}`, import.meta.url), "latin1")
function navNpNueva(marca = N.marcaNp(PED, 1)) {
  const resp = (html, status = 200, location = null) => ({ status, location, html })
  const lst = (suc, html) => resp(`<form method="post" action="" name="frm_selsuc"><select name="selsuc"><option value="${suc}" selected>S</option></select></form>${html}`)
  const estado = { grabadaEn: null, cuerpo: null }
  const rutas = [
    ["GET", /^modificar_pedidos\.php$/, () => resp(fx("alta.html"))],
    ["GET", /^traerdatossecundarios\.php\?fcliente=15893/, () => resp(fx("secundarios.txt"))],
    ["GET", /^listado_listas\.php$/, () => resp(fx("listas.html"))],
    ["GET", /^manage_pedidos\.php\?.*farticulo=1000015959/, () => resp(fx("detalle-articulo.html"))],
    ["GET", /^manage_pedidos\.php\?/, () => resp(fx("detalle-vacio.html"))],
    ["GET", /^_getnumerofactura\.php\?fcomprobante=15/, ({ suc }) => resp(suc === "18" ? "0001-00001176" : "0001-00007707")],
    ["POST", /^grabar_pedidos\.php\?codigo=0$/, ({ suc, cuerpo }) => { estado.grabadaEn = suc; estado.cuerpo = cuerpo; return resp("", 302, "listado_pedidos.php") }],
    ["GET", /^listado_pedidos\.php$/, () => resp(fx("listado-buscador.html"))],
    ["POST", /^listado_pedidos\.php\?enviado=1$/, ({ cuerpo, suc }) => lst(suc, fx(/bus_numero=0001-00001176/.test(cuerpo) && suc === "18" && estado.grabadaEn === "18" ? "listado-1176.html" : "listado-vacio.html"))],
    ["GET", /^modificar_pedidos\.php\?codigo=157704$/, () => resp(fx("np-abierta.html").replaceAll("{{CODIGO}}", "157704").replace("{{OBS}}", marca).replace("{{NUMERO}}", "0001-00001176").replace("{{RENGLONES}}", fx("renglon-np.html")))],
  ]
  const nav = {
    suc: "18",
    estado,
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
  // Falta de vínculo (spec 2026-12-10): el mail va a los gerenciales (`dep.avisar`), no el de error a Bautista
  const errores = []
  dep.avisar = async (_sb, titulo, lineas) => { errores.push({ titulo, lineas }); return { enviado: true } }
  dep.avisarError = async () => { throw new Error("no tenía que ir a Bautista solo") }
  dep.autorizar = async () => ({ estado: "autorizada", mensaje: null })
  // 1) Guardar sin vincular: la NP queda en error con el mensaje de hoy y un mail «esperando vínculo»
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  assert.equal(sb.db.zomatik_np[0].estado, "error")
  assert.equal(sb.db.zomatik_np[0].mensaje, "La fórmula no está vinculada con un artículo de Zomatik (H21-620-10 (CAN)).")
  assert.equal(errores.length, 1)
  assert.match(errores[0].titulo, /^NP esperando vínculo/)
  assert.match(errores[0].lineas.join("\n"), /Vinculalo en Programación › NP esperando vínculo/)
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

test("auditoría 10/12: la NP que usa un pedido de un día pasado sin despachar se controla primero, aunque la ventana pase el tope de 500 → sospecha y después 'revisar' con mail", async () => {
  const vieja = npEnZ({ id: "np-vieja", numero: "NP 0001-00001203", zomatik_codigo: 157100, fecha: hace(19) })
  const otras = Array.from({ length: 520 }, (_, i) => npEnZ({ id: `np-o${i}`, scheduled_dispatch_id: null, marca: `otra-${i}`, numero: `NP 0001-0000${String(1300 + i).padStart(4, "0")}`, zomatik_codigo: 160000 + i, fecha: hace(1) }))
  const t = tablasCtl([vieja, ...otras])
  Object.assign(t.scheduled_dispatches[0], { scheduled_arrival_time: `${hace(19)}T15:00:00.000Z`, scheduled_departure_time: `${hace(19)}T14:00:00.000Z`, status: "scheduled", dispatched_m3: 0 })
  const sb = baseFalsa(t)
  const leidas = []
  const { dep, mails } = depControl(null)
  dep.buscar = async (_nav, nps) => {
    leidas.push(nps.map((x) => x.id))
    return new Map(nps.map((x) => [x.id, x.id === "np-vieja" ? { estado: "no_esta" } : { estado: "esta" }]))
  }
  const a = await controlar(sb, dep)
  assert.equal(leidas[0][0], "np-vieja", "la del pedido abierto, primero")
  assert.equal(a.sospechosas, 1)
  otraPasada(sb)
  const b = await controlar(sb, dep)
  assert.equal(b.revisar, 1)
  assert.equal(sb.db.zomatik_np.find((x) => x.id === "np-vieja").estado, "revisar")
  assert.equal(mails.length, 1)
  assert.match(mails[0].titulo, /NP 0001-00001203/)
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

test("solo NP 'ok' con número de REBUCRET de los últimos 60 días (o que use un pedido abierto)", async () => {
  const t = tablasCtl([
    npEnZ({ id: "np-1", fecha: hace(65) }), // vieja
    npEnZ({ id: "np-2", n: 2, marca: N.marcaNp(PED, 2), numero: "NP 0001-00007706", sucursal: "17" }), // RUTA 25
    npEnZ({ id: "np-3", n: 3, marca: N.marcaNp(PED, 3), estado: "revisar" }),
    npEnZ({ id: "np-4", n: 4, marca: N.marcaNp(PED, 4), numero: null }),
  ])
  t.scheduled_dispatches[0].status = "completed"
  const sb = baseFalsa(t)
  const { nav, pedidos } = navListado(VECINAS)
  const r = await controlar(sb, depControl(nav).dep)
  assert.equal(r.controladas, 0)
  assert.equal(pedidos.length, 0, "no se habló con Zomatik")
  // Auditoría 10/12: la vieja con el uso activo en un pedido abierto (de los últimos 60 días) sí se controla
  sb.db.scheduled_dispatches[0].status = "scheduled"
  assert.equal((await controlar(sb, depControl(navListado(VECINAS).nav).dep)).controladas, 1)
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

// ===========================================================================
// NP de Zomatik con varios hormigones y freno a la NP nueva con saldo (03/12, docs/specs/2026-12-03-np-varios-articulos.md)
// ===========================================================================

const OTRO = "9f9f9f9f-0000-4000-8000-000000000002"
const NP_S = "5a5a5a5a-0000-4000-8000-000000000003"
/** Una NP traída con saldo del cliente c1 en Canning (datos inventados). */
const npConSaldoDe = (extra = {}) => ({
  id: NP_S, scheduled_dispatch_id: null, n: 1, marca: "Traida de Zomatik - NP 0001-00001300", tipo: "nueva", es_adicional: false, proyecto_codigo: null, plant_id: CAN, client_id: "c1", formula_id: "f1",
  fecha: "2026-10-20", fecha_zomatik: "2026-10-20", m3: 30, estado: "ok", paso: "autorizada", mensaje: null, numero: "NP 0001-00001300", zomatik_codigo: 158000, sucursal: "18", disponible_m3: null, intentos: 0,
  proximo_intento: null, en_curso_desde: null, created_at: "2026-10-20T12:00:00.000Z", updated_at: "2026-10-20T12:00:00.000Z", saldo_decision: null, saldo_desde: "2026-10-20T12:00:00.000Z", ...extra,
})
const tablasVarios = (extra = {}) => {
  const t = tablas(true, extra)
  t.formulas.push({ id: "f1b", code: "H21 b", zomatik_articulo_codigo: 10090020, zomatik_articulo_nombre: "H21-620-10 C (CAN)" }, { id: "f30", code: "H30", zomatik_articulo_codigo: 10090030, zomatik_articulo_nombre: "H30-620-10 C (CAN)" })
  t.scheduled_dispatches.push({ id: OTRO, status: "scheduled", quantity_m3: 5, plant_id: CAN, client_id: "c1", construction_site_id: "o1", formula_id: "f1b", scheduled_arrival_time: "2026-10-23T11:00:00.000Z", created_at: "2026-10-22T12:00:00.000Z", created_by: "Titan" })
  return t
}

test("npUsable: otra fórmula del mismo artículo, sin otros usos → sirve; con el uso activo de otro pedido → otra_formula", async () => {
  let sb = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe({ formula_id: "f1b" })] }))
  const ped = { id: PED, client_id: "c1", formula_id: "f1", plant_id: CAN }
  assert.deepEqual(await S.npUsable(sb, sb.db.zomatik_np[0], ped), { libre: 30, comprometido: 0, conPedidoActivo: false })
  sb = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe({ formula_id: "f1b" })], zomatik_np_uso: [{ id: "u9", np_id: NP_S, scheduled_dispatch_id: OTRO, m3: 5, activo: true, motivo: null, despachado_fijo: null, created_at: "2026-10-22T13:00:00Z" }] }))
  assert.deepEqual(await S.npUsable(sb, sb.db.zomatik_np[0], ped), { error: "Esa NP la usa otro pedido con la fórmula H21 b: elegí esa fórmula.", motivo: "otra_formula" })
  // El mismo pedido no cuenta como "otro"; un pedido cancelado tampoco
  assert.equal("libre" in (await S.npUsable(sb, sb.db.zomatik_np[0], { ...ped, id: OTRO })), true)
  sb.db.scheduled_dispatches.find((x) => x.id === OTRO).status = "cancelled"
  assert.equal("libre" in (await S.npUsable(sb, sb.db.zomatik_np[0], ped)), true)
  // Con un remito contra la fila: tampoco puede tomar la fórmula del pedido
  sb.db.zomatik_remitos = [{ id: "r1", np_id: NP_S, estado: "ok" }]
  assert.equal((await S.npUsable(sb, sb.db.zomatik_np[0], ped)).motivo, "otra_formula")
  // Misma fórmula: como siempre
  assert.equal("libre" in (await S.npUsable(sb, sb.db.zomatik_np[0], { ...ped, formula_id: "f1b" })), true)
})

test("sincronizarPedido con «saldo» sobre una fila de otra fórmula del mismo artículo → reserva y la fila toma la fórmula del pedido", async () => {
  const sb = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe({ formula_id: "f1b" })] }))
  const r = await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: NP_S }, sb)
  assert.equal(r.error, undefined)
  assert.deepEqual([r.creadas, r.usadas], [0, 1])
  assert.equal(sb.db.zomatik_np[0].formula_id, "f1")
  assert.ok(sb.db.activity_log.some((a) => a.details?.["Qué pasó"] === "La NP toma la fórmula del pedido (H21 b → H21, mismo artículo)"))
  // La sincronización siguiente no la desvincula (la fórmula ya es la del pedido)
  const r2 = await S.sincronizarPedido(PED, "Titan", null, sb)
  assert.deepEqual([r2.desvinculadas, r2.creadas], [0, 0])
})

test("freno B: pedido sin NP con «NP nueva» y NP con saldo del mismo hormigón → error, nada creado, Actividad una vez", async () => {
  const sb = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe()] }))
  const r = await S.sincronizarPedido(PED, "Titan", { tipo: "nueva" }, sb)
  assert.equal(r.error, "Hay NP con saldo de este hormigón (NP 0001-00001300): abrí el pedido y tocá «Usar esta NP» o «No sirve» con el motivo.")
  assert.equal(sb.db.zomatik_np.length, 1)
  assert.equal(sb.db.zomatik_np_uso.length, 0)
  // La pasada da el mismo error y no repite la Actividad
  const r2 = await S.sincronizarPedido(PED, "sistema", null, sb)
  assert.equal(r2.error, r.error)
  const act = sb.db.activity_log.filter((a) => a.details?.["Qué pasó"] === "No se generó la NP: hay NP con saldo de este hormigón")
  assert.equal(act.length, 1)
  assert.deepEqual([act[0].details.NP, act[0].details.Libres], ["NP 0001-00001300", "30 m³"])
  // Otro hormigón (H30): no frena
  const sb30 = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe({ formula_id: "f30" })] }))
  assert.deepEqual([(await S.sincronizarPedido(PED, "Titan", { tipo: "nueva" }, sb30)).error, sb30.db.zomatik_np.length], [undefined, 2])
})

test("freno B: con «No sirve» + motivo que cubre la NP → NP nueva y el descarte guardado; con el descarte de otra NP → frena", async () => {
  const sb = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe()] }))
  const r = await S.sincronizarPedido(PED, "Titan", { tipo: "nueva" }, sb, { descarteSaldo: { motivo: "el cliente pidió otra condición", np_ids: [NP_S] } })
  assert.equal(r.error, undefined)
  assert.equal(r.creadas, 1)
  const el = sb.db.zomatik_np_pedido.find((x) => x.scheduled_dispatch_id === PED)
  assert.deepEqual([el.tipo, el.descarte_motivo, el.descarte_np_ids, el.descarte_por], ["nueva", "el cliente pidió otra condición", [NP_S], "Titan"])
  const act = sb.db.activity_log.filter((a) => a.details?.["Qué pasó"] === "NP nueva aunque había NP con saldo")
  assert.equal(act.length, 1)
  assert.deepEqual([act[0].details.NP, act[0].details.Libres, act[0].details.Motivo], ["NP 0001-00001300", "30 m³", "el cliente pidió otra condición"])
  // Descarte de otra NP (o motivo corto): frena
  const otra = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe()] }))
  assert.match((await S.sincronizarPedido(PED, "Titan", { tipo: "nueva" }, otra, { descarteSaldo: { motivo: "no me sirve, otra obra", np_ids: [OTRO] } })).error, /Hay NP con saldo/)
  const corto = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe()] }))
  assert.match((await S.sincronizarPedido(PED, "Titan", { tipo: "nueva" }, corto, { descarteSaldo: { motivo: "no", np_ids: [NP_S] } })).error, /Hay NP con saldo/)
  // El descarte guardado vale para la pasada (sin volver a mandarlo)
  const g = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe()], zomatik_np_pedido: [{ scheduled_dispatch_id: PED, tipo: "nueva", proyecto_codigo: null, tope_m3: null, np_id: null, descarte_motivo: "otra condición", descarte_np_ids: [NP_S] }] }))
  assert.deepEqual([(await S.sincronizarPedido(PED, "sistema", null, g)).error, g.db.zomatik_np.length], [undefined, 2])
})

test("freno B: pedido con NP propia, «proyecto» con NP de otro proyecto o sin la migración → no frena", async () => {
  // Con NP propia viva (se agranda: NP adicional como siempre)
  const propia = baseFalsa(tablasVarios({ zomatik_np: [npPendiente(), npConSaldoDe()] }))
  propia.db.scheduled_dispatches[0].quantity_m3 = 10
  assert.equal((await S.sincronizarPedido(PED, "Titan", null, propia)).error, undefined)
  // «NP de un proyecto»: la NP con saldo de otro proyecto no frena; la del mismo, sí
  const otroProy = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe({ proyecto_codigo: 999, tipo: "proyecto" })] }))
  assert.equal((await S.sincronizarPedido(PED, "Titan", { tipo: "proyecto", proyecto_codigo: 576 }, otroProy)).error, undefined)
  const mismo = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe({ proyecto_codigo: 576, tipo: "proyecto" })] }))
  assert.match((await S.sincronizarPedido(PED, "Titan", { tipo: "proyecto", proyecto_codigo: 576 }, mismo)).error, /Hay NP con saldo/)
  // «NP nueva» con una NP con saldo de un proyecto: frena (el aviso de «NP nueva» muestra todas)
  const deProy = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe({ proyecto_codigo: 576, tipo: "proyecto" })] }))
  assert.match((await S.sincronizarPedido(PED, "Titan", { tipo: "nueva" }, deProy)).error, /Hay NP con saldo/)
  // Sin la migración (no existen las columnas del descarte): el control del servidor no corre; el motivo va a Actividad
  const sin = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe()] }))
  const from = sin.from
  sin.from = (t) => {
    const q = from(t)
    if (t !== "zomatik_np_pedido") return q
    const select = q.select.bind(q)
    q.select = (c) => (/descarte_/.test(String(c)) ? { eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: { code: "42703", message: "column zomatik_np_pedido.descarte_motivo does not exist" } }) }) } : select(c))
    return q
  }
  const r = await S.sincronizarPedido(PED, "Titan", { tipo: "nueva" }, sin, { descarteSaldo: { motivo: "el cliente pidió otra condición", np_ids: [NP_S] } })
  assert.deepEqual([r.activo, r.error, r.creadas], [true, undefined, 1])
  assert.ok(sin.db.activity_log.some((a) => a.details?.["Qué pasó"] === "NP nueva aunque había NP con saldo" && a.details?.Guardado === "no (falta la migración)"))
  // Un pedido cancelado no frena
  const canc = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe()] }))
  canc.db.scheduled_dispatches[0].status = "cancelled"
  assert.equal((await S.sincronizarPedido(PED, "Titan", null, canc)).error, undefined)
})

test("autorización por NP: registrarAutorizacion en una hermana deja 'autorizada' las dos (y 'sin autorizar' también va a las dos)", async () => {
  const h1 = npConSaldoDe({ paso: "sin_autorizar", mensaje: "NP sin autorizar en Zomatik: x. Se reintenta." })
  const h2 = npConSaldoDe({ id: "np-h2", formula_id: "f30", marca: "Traida de Zomatik - NP 0001-00001300 - 10090030", paso: "sin_autorizar", mensaje: "x" })
  const otra = npConSaldoDe({ id: "np-otra", zomatik_codigo: 158001, numero: "NP 0001-00001301", marca: "Traida de Zomatik - NP 0001-00001301", paso: "sin_autorizar" })
  const sb = baseFalsa(tablasVarios({ zomatik_np: [h1, h2, otra] }))
  const avisar = async () => ({ enviado: true })
  await S.registrarAutorizacion(sb, sb.db.zomatik_np[0], { estado: "autorizada" }, { usuario: "Titan", avisar })
  assert.deepEqual(sb.db.zomatik_np.map((x) => [x.id, x.paso, x.mensaje]), [[NP_S, "autorizada", null], ["np-h2", "autorizada", null], ["np-otra", "sin_autorizar", null]])
  await S.registrarAutorizacion(sb, { ...sb.db.zomatik_np[1] }, { estado: "sin_autorizar", mensaje: "no se pudo" }, { usuario: "Titan", avisar })
  assert.deepEqual(sb.db.zomatik_np.slice(0, 2).map((x) => x.paso), ["sin_autorizar", "sin_autorizar"])
})

test("control de NP eliminadas: dos hermanas → una lectura; el freno cuenta NP distintas (3 NP con 2 filas = 3, no 6)", async () => {
  const filas = (n) => Array.from({ length: n }, (_, i) => [
    npEnZ({ id: `np-${i}a`, n: 1, marca: `Traida de Zomatik - NP2 0001-0000209${i} - 10090020`, numero: `NP2 0001-0000209${i}`, zomatik_codigo: 157900 + i, scheduled_dispatch_id: null }),
    npEnZ({ id: `np-${i}b`, n: 1, marca: `Traida de Zomatik - NP2 0001-0000209${i} - 10090030`, numero: `NP2 0001-0000209${i}`, zomatik_codigo: 157900 + i, scheduled_dispatch_id: null }),
  ]).flat()
  const depBuscar = () => {
    const lecturas = []
    const mails = []
    return {
      lecturas, mails,
      dep: {
        navegador: async () => ({}),
        buscar: async (_nav, lista) => { lecturas.push(lista.map((x) => x.id)); return new Map(lista.map((x) => [x.id, { estado: "no_esta" }])) },
        avisarError: async (_sb, titulo, lineas) => { mails.push({ titulo, lineas }); return { enviado: true } },
      },
    }
  }
  // Dos NP (cuatro filas): una lectura por NP; quedan sospechosas las cuatro filas (sin freno)
  let sb = baseFalsa(tablasCtl(filas(2)))
  let d = depBuscar()
  let r = await controlar(sb, d.dep)
  assert.deepEqual(d.lecturas, [["np-0a", "np-1a"]])
  assert.equal(r.freno, undefined)
  assert.equal(r.sospechosas, 4)
  // Tres NP (seis filas): freno por 3 NP
  sb = baseFalsa(tablasCtl(filas(3)))
  d = depBuscar()
  r = await controlar(sb, d.dep)
  assert.equal(r.freno, true)
  assert.match(d.mails[0].lineas[0], /^Esta noche 3 NP no aparecieron/)
  assert.deepEqual(controles(sb), [])
})

test("freno B (revisión): la NP con saldo de otra fórmula del mismo artículo que ya usa otro pedido (o tiene remitos) no frena", async () => {
  const usoOtro = { id: "u9", np_id: NP_S, scheduled_dispatch_id: OTRO, m3: 5, activo: true, motivo: null, despachado_fijo: null, created_at: "2026-10-22T13:00:00Z" }
  // Otro pedido activo la usa con su fórmula (H21 b): `npUsable` la rechazaría → no se exige
  let sb = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe({ formula_id: "f1b" })], zomatik_np_uso: [usoOtro] }))
  const lista = await S.npsConSaldo({ sb, clientId: "c1", formulaId: "f1", plantId: CAN })
  assert.deepEqual(lista.map((x) => [x.id, x.formula_fija, x.formula]), [[NP_S, true, "H21 b"]])
  let r = await S.sincronizarPedido(PED, "Titan", { tipo: "nueva" }, sb)
  assert.deepEqual([r.error, r.creadas], [undefined, 1])
  // Solo con un remito (sin otro pedido): tampoco frena, y el texto de npUsable habla del remito
  sb = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe({ formula_id: "f1b" })], zomatik_remitos: [{ id: "r1", np_id: NP_S, estado: "ok" }] }))
  assert.deepEqual(await S.npUsable(sb, sb.db.zomatik_np[0], { id: PED, client_id: "c1", formula_id: "f1", plant_id: CAN }), { error: "Esa NP ya tiene remitos con la fórmula H21 b: elegí esa fórmula.", motivo: "otra_formula" })
  r = await S.sincronizarPedido(PED, "Titan", { tipo: "nueva" }, sb)
  assert.deepEqual([r.error, r.creadas], [undefined, 1])
  // Otra fórmula del mismo artículo SIN uso ni remitos: frena (la puede tomar)
  sb = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe({ formula_id: "f1b" })] }))
  assert.match((await S.sincronizarPedido(PED, "Titan", { tipo: "nueva" }, sb)).error, /Hay NP con saldo/)
})

test("freno B (revisión): la NP con el ajuste en 'revisar' sin grabar (varios hormigones, E2) frena con su saldo; si pudo grabar o está en marcha, no", async () => {
  const VARIOS = "La NP tiene 4 renglones: no se toca. Revisala en Zomatik."
  const caso = (estado, paso, mensaje = null) => baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe()], zomatik_np_ajustes: [{ id: "aj", np_id: NP_S, scheduled_dispatch_id: OTRO, estado, paso, mensaje }] }))
  let sb = caso("revisar", "leer_np", VARIOS)
  assert.equal((await S.sincronizarPedido(PED, "Titan", { tipo: "nueva" }, sb)).error, "Hay NP con saldo de este hormigón (NP 0001-00001300): abrí el pedido y tocá «Usar esta NP» o «No sirve» con el motivo.")
  // y se puede usar (no contradice al freno)
  const u = await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: NP_S }, sb)
  assert.deepEqual([u.error, u.usadas, u.creadas], [undefined, 1, 0])
  // Cualquier otro "revisar" (la DEVOL a mano: «Ya hice la devolución» aplicaría un objetivo de antes de la reserva) sigue
  // bloqueando: ni frena ni se puede usar
  for (const [estado, paso, mensaje] of [["revisar", "devol_a_mano", "Hace falta una DEVOL"], ["revisar", "grabar_np"], ["revisar", "leer_np", "No se pudo leer la cantidad de la NP. No se tocó: revisala."], ["pendiente", null], ["generando", null]]) {
    sb = caso(estado, paso, mensaje)
    assert.deepEqual([(await S.sincronizarPedido(PED, "Titan", { tipo: "nueva" }, sb)).error, sb.db.zomatik_np.length], [undefined, 2], `${estado}/${paso}`)
  }
  sb = caso("revisar", "devol_a_mano", "Hace falta una DEVOL")
  assert.equal((await S.npsConSaldo({ sb, clientId: "c1", formulaId: "f1", plantId: CAN })).length, 0)
  const d = await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: NP_S }, sb)
  assert.equal(d.error, "La NP se está ajustando a lo despachado: esperá unos minutos.")
  assert.equal(sb.db.zomatik_np_uso.length, 0)
})

test("freno B (revisión): la pasada no genera la NP de un pedido frenado y deja la Actividad una sola vez", async () => {
  const manana = new Date(Date.now() + 86_400_000).toISOString()
  const sb = baseFalsa(tablasVarios({ zomatik_np: [npConSaldoDe()] }))
  sb.db.scheduled_dispatches[0].scheduled_arrival_time = manana
  const a = await S.pasadaNp("sistema", { inicio: Date.now(), sb })
  assert.ok(a.pedidos >= 1)
  await S.pasadaNp("sistema", { inicio: Date.now(), sb })
  assert.equal(sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED).length, 0)
  assert.equal(sb.db.activity_log.filter((x) => x.entity_id === PED && x.details?.["Qué pasó"] === "No se generó la NP: hay NP con saldo de este hormigón").length, 1)
  // Con el descarte guardado (desde la pantalla), la pasada genera la NP nueva
  sb.db.zomatik_np_pedido.push({ scheduled_dispatch_id: PED, tipo: "nueva", proyecto_codigo: null, tope_m3: null, np_id: null, descarte_motivo: "otra condición", descarte_np_ids: [NP_S] })
  await S.pasadaNp("sistema", { inicio: Date.now(), sb })
  assert.equal(sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED).length, 1)
})

// ---------------------------------------------------------------------------
// Saldo del cliente (04/12, docs/specs/2026-12-04-saldo-cliente.md 11, pruebas 9 a 11): con «saldo» el pedido usa TODAS
// las NP con saldo que sirven (la elegida, el mismo artículo de la más vieja a la más nueva y al final el mismo hormigón
// de la otra planta) y hace NP nueva solo por el resto
// ---------------------------------------------------------------------------

const HUDP = "22222222-2222-4222-8222-222222222222"
const PED_S = "5a5a5a5a-0000-4000-8000-000000000005"
const traidaS = (id, numero, m3, fecha, extra = {}) => ({
  id, scheduled_dispatch_id: null, n: 1, marca: `Traida de Zomatik - ${numero}`, tipo: "nueva", es_adicional: false, proyecto_codigo: null, plant_id: HUDP, client_id: "c1", formula_id: "f-hud",
  fecha, fecha_zomatik: fecha, m3, estado: "ok", paso: "autorizada", mensaje: null, numero, zomatik_codigo: Number(numero.slice(-4)) + 150000, sucursal: "18", disponible_m3: null, intentos: 0,
  proximo_intento: null, en_curso_desde: null, created_at: "2026-11-01T12:00:00.000Z", updated_at: "2026-11-01T12:00:00.000Z", saldo_decision: null, saldo_desde: "2026-11-01T12:00:00.000Z", ...extra,
})
const tablasSaldoCliente = (extra = {}) => tablas(true, {
  plants: [{ id: CAN, name: "Canning" }, { id: HUDP, name: "Hudson" }],
  zomatik_np_config: [
    { plant_id: CAN, activo: true, desde: "2026-10-01T00:00:00.000Z", deposito: 116, exigir_np: "aviso", aviso_hasta: "2026-11-06" },
    { plant_id: HUDP, activo: true, desde: "2026-10-01T00:00:00.000Z", deposito: 113, exigir_np: "aviso", aviso_hasta: "2026-11-06" },
  ],
  scheduled_dispatches: [{ id: PED_S, status: "scheduled", quantity_m3: 24, plant_id: HUDP, client_id: "c1", construction_site_id: "o1", formula_id: "f-hud", scheduled_arrival_time: "2026-12-04T11:00:00.000Z", created_at: "2026-12-04T09:00:00.000Z", created_by: "Juan Oreguy" }],
  formulas: [
    { id: "f-hud", code: "H30-620-10 C (HUD)", plant_id: HUDP, zomatik_articulo_codigo: 10091114, zomatik_articulo_nombre: "H30-620-10 C (HUD)" },
    { id: "f-can", code: "H30-620-10 C (CAN)", plant_id: CAN, zomatik_articulo_codigo: 10091199, zomatik_articulo_nombre: "H30-620-10 C (CAN)" },
    { id: "f-h21", code: "H21-620-10 C (CAN)", plant_id: CAN, zomatik_articulo_codigo: 10091120, zomatik_articulo_nombre: "H21-620-10 C (CAN)" },
  ],
  zomatik_np: [
    traidaS("x1", "NP 0001-00004101", 15, "2026-03-14"),
    traidaS("y", "NP 0001-00004230", 1, "2026-10-09"),
    traidaS("x2", "NP 0001-00004170", 2, "2026-07-11", { plant_id: CAN, formula_id: "f-can" }),
    traidaS("otro", "NP 0001-00004180", 9, "2026-01-05", { plant_id: CAN, formula_id: "f-h21" }),
  ],
  ...extra,
})
/** Los usos activos del pedido en orden: [NP, m³] (la NP nueva del sistema como "nueva"). */
const usosDe = (sb, ped) => sb.db.zomatik_np_uso.filter((u) => u.scheduled_dispatch_id === ped && u.activo).map((u) => [/^np-\d+$/.test(u.np_id) ? "nueva" : u.np_id, u.m3])

test("saldo del cliente (9): «saldo» con X1 elegida → usa X1 15, Y 1 y X2 2 (mismo hormigón de Canning) y una NP nueva por 6; resumen y aviso", async () => {
  const sb = baseFalsa(tablasSaldoCliente())
  const r = await S.sincronizarPedido(PED_S, "Juan", { tipo: "saldo", np_id: "x1" }, sb)
  assert.equal(r.error, undefined)
  assert.deepEqual(usosDe(sb, PED_S), [["x1", 15], ["y", 1], ["x2", 2], ["nueva", 6]])
  assert.equal(r.usadas, 3)
  assert.equal(r.creadas, 1)
  const nueva = sb.db.zomatik_np.find((x) => x.scheduled_dispatch_id === PED_S)
  assert.deepEqual([nueva.m3, nueva.es_adicional, nueva.formula_id, nueva.plant_id], [6, true, "f-hud", HUDP])
  assert.ok(sb.db.activity_log.some((a) => a.details?.["Qué pasó"] === "El pedido usa el saldo de 3 NP: NP 0001-00004101 15 m³ · NP 0001-00004230 1 m³ · NP 0001-00004170 2 m³. Resto en NP nueva: 6 m³."))
  assert.ok(r.avisos.some((a) => /NP 0001-00004170 es de Canning \(mismo hormigón\)/.test(a)))
  // La X2 sigue con su fórmula y planta (no toma la del pedido: es otro artículo)
  assert.deepEqual([sb.db.zomatik_np.find((x) => x.id === "x2").formula_id, sb.db.zomatik_np.find((x) => x.id === "x2").plant_id], ["f-can", CAN])
  // La NP de otro hormigón de Canning no se usa
  assert.equal(usosDe(sb, PED_S).some(([id]) => id === "otro"), false)
  // Otra sincronización (la pasada): nada cambia, la X2 no se desvincula ni se crea otra NP
  const r2 = await S.sincronizarPedido(PED_S, "Juan", null, sb)
  assert.equal(r2.error, undefined)
  assert.deepEqual(usosDe(sb, PED_S), [["x1", 15], ["y", 1], ["x2", 2], ["nueva", 6]])
  assert.equal(r2.desvinculadas, 0)
  // (la NP nueva todavía pendiente se rehace en cada sincronización de un pedido con «saldo»: es lo de antes, no cambia)
  assert.equal(sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED_S && x.estado === "pendiente").length, 1)
})

test("saldo del cliente: tocar Y primero → Y, X1, X2; 10 m³ → solo la elegida y la más vieja; sin la fórmula de Canning equivalente, X2 no cuenta", async () => {
  let sb = baseFalsa(tablasSaldoCliente())
  await S.sincronizarPedido(PED_S, "Juan", { tipo: "saldo", np_id: "y" }, sb)
  assert.deepEqual(usosDe(sb, PED_S), [["y", 1], ["x1", 15], ["x2", 2], ["nueva", 6]])
  const t = tablasSaldoCliente()
  t.scheduled_dispatches[0].quantity_m3 = 10
  sb = baseFalsa(t)
  await S.sincronizarPedido(PED_S, "Juan", { tipo: "saldo", np_id: "y" }, sb)
  assert.deepEqual(usosDe(sb, PED_S), [["y", 1], ["x1", 9]])
  const t2 = tablasSaldoCliente()
  t2.formulas[1].code = "H30-620-10 B (CAN)"
  sb = baseFalsa(t2)
  await S.sincronizarPedido(PED_S, "Juan", { tipo: "saldo", np_id: "x1" }, sb)
  assert.deepEqual(usosDe(sb, PED_S), [["x1", 15], ["y", 1], ["nueva", 8]])
})

test("saldo del cliente (10): «No usar esta» con motivo se guarda y se respeta (también en la pasada); un NP2 no se mezcla con un pedido R", async () => {
  const t = tablasSaldoCliente()
  t.zomatik_np.push(traidaS("x9", "NP2 0001-00004290", 5, "2026-02-02"))
  const sb = baseFalsa(t)
  const r = await S.sincronizarPedido(PED_S, "Juan", { tipo: "saldo", np_id: "y" }, sb, { descarteSaldo: { motivo: "El cliente la quiere devolver", np_ids: ["x1"] } })
  assert.equal(r.error, undefined)
  assert.deepEqual(usosDe(sb, PED_S), [["y", 1], ["x2", 2], ["nueva", 21]])
  const el = sb.db.zomatik_np_pedido.find((e) => e.scheduled_dispatch_id === PED_S)
  assert.deepEqual([el.descarte_motivo, el.descarte_np_ids], ["El cliente la quiere devolver", ["x1"]])
  assert.ok(sb.db.activity_log.some((a) => a.details?.["Qué pasó"] === "No usar estas NP con saldo" && a.details?.Motivo === "El cliente la quiere devolver"))
  // La pasada (pedido agrandado) no usa la X1 descartada: el resto va en la NP propia
  sb.db.scheduled_dispatches[0].quantity_m3 = 30
  await S.sincronizarPedido(PED_S, "Juan", null, sb)
  assert.equal(usosDe(sb, PED_S).some(([id]) => id === "x1"), false)
})

test("saldo del cliente (11): un pedido agrandado en la pasada usa la otra NP con saldo antes de la adicional", async () => {
  const t = tablasSaldoCliente()
  t.scheduled_dispatches[0].quantity_m3 = 1
  const sb = baseFalsa(t)
  await S.sincronizarPedido(PED_S, "Juan", { tipo: "saldo", np_id: "y" }, sb)
  assert.deepEqual(usosDe(sb, PED_S), [["y", 1]])
  sb.db.scheduled_dispatches[0].quantity_m3 = 20
  const r = await S.sincronizarPedido(PED_S, "Juan", null, sb)
  assert.equal(r.error, undefined)
  assert.deepEqual(usosDe(sb, PED_S), [["y", 1], ["x1", 15], ["x2", 2], ["nueva", 2]])
})

test("saldo del cliente: la NP del mismo hormigón de la otra planta se puede elegir directo; la de otro hormigón, no", async () => {
  let sb = baseFalsa(tablasSaldoCliente())
  const r = await S.sincronizarPedido(PED_S, "Juan", { tipo: "saldo", np_id: "x2" }, sb)
  assert.equal(r.error, undefined)
  assert.deepEqual(usosDe(sb, PED_S)[0], ["x2", 2])
  sb = baseFalsa(tablasSaldoCliente())
  const r2 = await S.sincronizarPedido(PED_S, "Juan", { tipo: "saldo", np_id: "otro" }, sb)
  assert.match(r2.error, /otro artículo/)
  // La lista de equivalentes para la pantalla: solo X2, con el nombre de su planta
  const eq = await S.saldosParaPedido(baseFalsa(tablasSaldoCliente()), { clientId: "c1", formulaId: "f-hud", plantId: HUDP, soloEquivalentes: true })
  assert.deepEqual(eq.map((x) => [x.id, x.equivalente, x.planta]), [["x2", true, "Canning"]])
})

test("saldo del cliente (04/12): el equivalente vale solo para NP de saldo; un pedido con NP propia que se pasa de planta se desvincula como siempre", async () => {
  const t = tablasSaldoCliente()
  // El pedido tenía su NP propia de Canning (f-can) y ahora es de Hudson (f-hud)
  t.zomatik_np.push(traidaS("propia", "NP 0001-00004500", 24, "2026-12-01", { scheduled_dispatch_id: PED_S, plant_id: CAN, formula_id: "f-can", marca: N.marcaNp(PED_S, 1) }))
  t.zomatik_np_uso = [{ id: "uso-p", np_id: "propia", scheduled_dispatch_id: PED_S, m3: 24, activo: true, motivo: null, created_at: "2026-12-01T10:00:00.000Z", despachado_fijo: null }]
  const sb = baseFalsa(t)
  const r = await S.sincronizarPedido(PED_S, "Juan", null, sb)
  assert.equal(r.error, undefined)
  assert.equal(r.desvinculadas, 1)
  assert.equal(sb.db.zomatik_np_uso.find((u) => u.id === "uso-p").activo, false)
})

test("saldo del cliente (04/12): en la pasada, con el pedido ya cubierto por lo que usa, no se arma la lista de saldo", async () => {
  const t = tablasSaldoCliente()
  t.scheduled_dispatches[0].quantity_m3 = 1
  const sb = baseFalsa(t)
  await S.sincronizarPedido(PED_S, "Juan", { tipo: "saldo", np_id: "y" }, sb)
  let consultasFormulas = 0
  const from = sb.from
  sb.from = (tabla) => (tabla === "formulas" && consultasFormulas++, from(tabla))
  await S.sincronizarPedido(PED_S, "Juan", null, sb)
  const conLista = consultasFormulas
  sb.db.scheduled_dispatches[0].quantity_m3 = 3
  consultasFormulas = 0
  await S.sincronizarPedido(PED_S, "Juan", null, sb)
  assert.ok(consultasFormulas > conLista, `cubierto: ${conLista} consultas; agrandado: ${consultasFormulas}`)
})

test("saldo del cliente (04/12, caso real): la NP del renglón de Canning registrada en Hudson (su depósito) se usa como equivalente y no se desvincula", async () => {
  const t = tablasSaldoCliente()
  Object.assign(t.zomatik_np.find((x) => x.id === "x2"), { plant_id: HUDP })
  const sb = baseFalsa(t)
  const r = await S.sincronizarPedido(PED_S, "Juan", { tipo: "saldo", np_id: "x1" }, sb)
  assert.equal(r.error, undefined)
  assert.deepEqual(usosDe(sb, PED_S), [["x1", 15], ["y", 1], ["x2", 2], ["nueva", 6]])
  const r2 = await S.sincronizarPedido(PED_S, "Juan", null, sb)
  assert.equal(r2.desvinculadas, 0)
  // La lista de equivalentes para la pantalla la encuentra aunque esté en la planta del pedido, con la planta del artículo
  const eq = await S.saldosParaPedido(baseFalsa(t), { clientId: "c1", formulaId: "f-hud", plantId: HUDP, soloEquivalentes: true })
  assert.deepEqual(eq.map((x) => [x.id, x.planta]), [["x2", "Canning"]])
  // Se puede elegir directo
  const sb2 = baseFalsa(t)
  assert.equal((await S.sincronizarPedido(PED_S, "Juan", { tipo: "saldo", np_id: "x2" }, sb2)).error, undefined)
})

// ---------------------------------------------------------------------------
// NP reservada por un pedido viejo que no se despachó (08/12, docs/specs/2026-12-04-np-reservada-vieja.md 8.5 y 8.6): el
// pedido V (de hace 3 días, sin despachar) tiene reservada su NP de 40 m³; el pedido nuevo N (PED) la usa con «Usar esta NP»
// ---------------------------------------------------------------------------

const PED_VJ = "7a7a7a7a-0000-4000-8000-000000000007"
const NP_VJ = "7b7b7b7b-0000-4000-8000-000000000007"
const haceDias = (d) => new Date(Date.now() - d * 86_400_000).toISOString()
const tablasViejo = ({ m3Nuevo = 30, viejo = {}, np = {} } = {}) => {
  const t = tablas(true)
  Object.assign(t.scheduled_dispatches[0], { quantity_m3: m3Nuevo, scheduled_arrival_time: "2030-12-05T11:00:00.000Z", scheduled_departure_time: "2030-12-05T10:00:00.000Z" })
  t.scheduled_dispatches.push({
    id: PED_VJ, status: "scheduled", quantity_m3: 40, plant_id: CAN, client_id: "c1", construction_site_id: "o1", formula_id: "f1", scheduled_arrival_time: haceDias(3), scheduled_departure_time: haceDias(3),
    created_at: haceDias(10), created_by: "Titan", dispatched_m3: 0, suspendido_at: null, ...viejo,
  })
  t.zomatik_np = [npPendiente({ id: NP_VJ, scheduled_dispatch_id: PED_VJ, marca: N.marcaNp(PED_VJ, 1), estado: "ok", numero: "NP2 0001-00001830", zomatik_codigo: 158100, m3: 40, proximo_intento: null, fecha: haceDias(3).slice(0, 10), saldo_decision: null, saldo_desde: null, ...np })]
  t.zomatik_np_uso = [{ id: "uso-vj", np_id: NP_VJ, scheduled_dispatch_id: PED_VJ, m3: 40, activo: true, motivo: null, despachado_fijo: null, created_at: haceDias(10) }]
  return t
}
/** Lo libre de una NP en la base simulada (misma cuenta que zomatik_np_saldo). */
const libreFalso = (db, npId) => {
  const np = db.zomatik_np.find((x) => x.id === npId)
  const peds = new Set(db.zomatik_np_uso.filter((u) => u.np_id === npId).map((u) => u.scheduled_dispatch_id).filter(Boolean))
  const usos = db.zomatik_np_uso.filter((u) => u.np_id === npId || peds.has(u.scheduled_dispatch_id)).map((u) => {
    const p = db.scheduled_dispatches.find((x) => x.id === u.scheduled_dispatch_id)
    return { ...u, pedido: p ? { id: p.id, status: p.status, dispatched_m3: p.dispatched_m3 || 0 } : null }
  })
  return N.saldoNp({ id: npId, m3: np.m3 }, usos).libre
}
/**
 * La función de la migración 202612081200 en la base simulada (mismas reglas: con la NP bloqueada suelta los usos de
 * pedidos viejos sin despachar, del más viejo al más nuevo, solo los necesarios, y reserva). `falta`: la función no está
 * (PGRST202); "al_pasar": la prueba con nulos anda pero la llamada de verdad falla. `enElMedio`: algo que pasa justo antes (otro pedido toma saldo, el viejo se despacha).
 */
function conPasarVieja(sb, { falta = false, enElMedio = null } = {}) {
  const rpc = sb.rpc
  const llamadas = []
  sb.rpc = async (n, a) => {
    if (n !== "zomatik_np_pasar_de_pedido_viejo") return rpc(n, a)
    llamadas.push(a)
    const prueba = a.p_np == null
    if (falta === true || (falta === "al_pasar" && !prueba)) return { data: null, error: { code: "PGRST202", message: "Could not find the function public.zomatik_np_pasar_de_pedido_viejo in the schema cache" } }
    const nada = { data: { m3: 0, liberados: [] }, error: null }
    if (a.p_np == null || a.p_pedido == null || a.p_m3 == null || a.p_usuario == null) return nada
    const db = sb.db
    const np = db.zomatik_np.find((x) => x.id === a.p_np)
    if (!np || np.estado !== "ok" || ["devolver", "cerrada"].includes(np.saldo_decision)) return nada
    enElMedio?.(db)
    const liberados = []
    if (libreFalso(db, a.p_np) < a.p_m3) {
      const viejos = db.zomatik_np_uso
        .filter((u) => u.np_id === a.p_np && u.activo && u.scheduled_dispatch_id !== a.p_pedido)
        .map((u) => ({ u, p: db.scheduled_dispatches.find((x) => x.id === u.scheduled_dispatch_id) }))
        .filter((x) => PR.pedidoViejoSinDespachar(x.p))
        .sort((x, y) => x.p.scheduled_departure_time.localeCompare(y.p.scheduled_departure_time))
      for (const { u, p } of viejos) {
        if (libreFalso(db, a.p_np) >= a.p_m3) break
        Object.assign(u, { activo: false, despachado_fijo: 0, motivo: PR.motivoPaso(a.p_pedido) })
        const el = (db.zomatik_np_pedido || []).find((e) => e.scheduled_dispatch_id === p.id)
        if (el && el.tipo === "saldo" && el.np_id === a.p_np) Object.assign(el, { tipo: "nueva", np_id: null })
        liberados.push({ pedido_id: p.id, m3: u.m3, dia: N.diaAR(p.scheduled_departure_time) })
      }
    }
    const { data: m3 } = await rpc("zomatik_np_reservar", a)
    return { data: { m3, liberados }, error: null }
  }
  return llamadas
}
const usoDeVJ = (sb, pedido) => sb.db.zomatik_np_uso.find((u) => u.np_id === NP_VJ && u.scheduled_dispatch_id === pedido)
const actDe = (sb, pedido) => sb.db.activity_log.filter((x) => x.entity_id === pedido).map((x) => x.details?.["Qué pasó"])

test("NP reservada vieja: N de 30 usa la NP de V (40, sin despachar): V queda sin la NP, N con 30, libres 10, sin NP nueva y Actividad en los dos", async () => {
  S.olvidarPasarVieja()
  const sb = baseFalsa(tablasViejo())
  const llamadas = conPasarVieja(sb)
  const r = await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: NP_VJ }, sb)
  assert.equal(r.error, undefined)
  assert.deepEqual([r.creadas, r.usadas], [0, 1])
  assert.equal(llamadas.filter((a) => a.p_np === NP_VJ).length, 1)
  const v = sb.db.zomatik_np_uso.find((u) => u.id === "uso-vj")
  assert.deepEqual([v.activo, v.despachado_fijo, v.motivo], [false, 0, "Pasó al pedido 1a2b3c4d (este no se despachó)"])
  assert.deepEqual([usoDeVJ(sb, PED).activo, usoDeVJ(sb, PED).m3], [true, 30])
  assert.equal(libreFalso(sb.db, NP_VJ), 10)
  assert.equal(sb.db.zomatik_np.length, 1)
  const dia = `${haceDias(3).slice(0, 10)}`
  assert.ok(actDe(sb, PED).includes(`Usa 30 m³ de NP2 0001-00001830, que estaba reservada por el pedido del ${N.diaAR(haceDias(3)).slice(8, 10)}/${N.diaAR(haceDias(3)).slice(5, 7)} (no se despachó)`), JSON.stringify(actDe(sb, PED)) + dia)
  assert.equal(sb.db.activity_log.find((x) => x.entity_id === PED && /^Usa 30/.test(x.details?.["Qué pasó"])).details["Pedido viejo"], "7a7a7a7a")
  assert.deepEqual(actDe(sb, PED_VJ), ["NP2 0001-00001830 pasó al pedido 1a2b3c4d del 05/12: este pedido queda sin esa NP. Si lo reprogramás, al guardarlo se arma la NP de nuevo."])
  // La NP sigue apuntando al pedido que la generó
  assert.equal(sb.db.zomatik_np[0].scheduled_dispatch_id, PED_VJ)
  // La sincronización siguiente no vuelve a pasar nada
  const r2 = await S.sincronizarPedido(PED, "Titan", null, sb)
  assert.deepEqual([r2.creadas, r2.usadas, llamadas.filter((a) => a.p_np === NP_VJ).length], [0, 0, 1])
})

test("NP reservada vieja: N de 50 toma los 40 y sale una NP adicional nueva por 10", async () => {
  S.olvidarPasarVieja()
  const sb = baseFalsa(tablasViejo({ m3Nuevo: 50 }))
  conPasarVieja(sb)
  const r = await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: NP_VJ }, sb)
  assert.equal(r.error, undefined)
  assert.equal(usoDeVJ(sb, PED).m3, 40)
  const nuevas = sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED)
  assert.deepEqual(nuevas.map((x) => [x.tipo, x.m3]), [["nueva", 10]])
  assert.equal(usoDeVJ(sb, PED_VJ).activo, false)
})

test("NP reservada vieja (carrera): otro pedido toma 15 en el medio → se reservan 25 y van 5 en una NP nueva con el aviso de siempre", async () => {
  S.olvidarPasarVieja()
  const sb = baseFalsa(tablasViejo())
  conPasarVieja(sb, { enElMedio: (db) => db.zomatik_np_uso.push({ id: "uso-otro", np_id: NP_VJ, scheduled_dispatch_id: "otro-pedido", m3: 15, activo: true, motivo: null, despachado_fijo: null, created_at: new Date().toISOString() }) })
  sb.db.scheduled_dispatches.push({ id: "otro-pedido", status: "scheduled", quantity_m3: 15, plant_id: CAN, client_id: "c1", formula_id: "f1", scheduled_arrival_time: "2030-12-06T11:00:00.000Z", scheduled_departure_time: "2030-12-06T10:00:00.000Z", created_at: new Date().toISOString(), dispatched_m3: 0 })
  const r = await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: NP_VJ }, sb)
  assert.equal(usoDeVJ(sb, PED).m3, 25)
  assert.deepEqual(sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED).map((x) => x.m3), [5])
  assert.deepEqual(r.avisos, ["Otro pedido tomó parte del saldo en el mismo momento: 5 m³ van en una NP nueva."])
})

test("NP reservada vieja sin la función en la base: la elegida vale su libre (0) → NP nueva por 30, sin pasar nada; V no cambia", async () => {
  S.olvidarPasarVieja()
  const sb = baseFalsa(tablasViejo())
  const llamadas = conPasarVieja(sb, { falta: true })
  const r = await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: NP_VJ }, sb)
  assert.equal(r.error, undefined)
  assert.deepEqual(sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED).map((x) => [x.tipo, x.m3]), [["nueva", 30]])
  assert.deepEqual(r.avisos, [])
  assert.equal(llamadas.filter((a) => a.p_np != null).length, 0, "no se intenta pasar")
  assert.equal(usoDeVJ(sb, PED_VJ).activo, true)
  assert.equal(await S.hayPasarVieja(sb), false)
  S.olvidarPasarVieja()
})

test("NP reservada vieja sin la función (revisión): 12 libres + 28 de un pedido viejo y otra NP con 20, pedido de 30 → 12 + 18, sin NP nueva", async () => {
  S.olvidarPasarVieja()
  const t = tablasViejo()
  t.zomatik_np_uso[0].m3 = 28
  t.zomatik_np.push(npConSaldoDe({ m3: 20, fecha: "2026-11-25", fecha_zomatik: "2026-11-25" }))
  const sb = baseFalsa(t)
  conPasarVieja(sb, { falta: true })
  const r = await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: NP_VJ }, sb)
  assert.equal(r.error, undefined)
  assert.deepEqual(sb.db.zomatik_np_uso.filter((u) => u.scheduled_dispatch_id === PED && u.activo).map((u) => [u.np_id, u.m3]), [[NP_VJ, 12], [NP_S, 18]])
  assert.equal(sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED).length, 0)
  assert.equal(usoDeVJ(sb, PED_VJ).activo, true)
  S.olvidarPasarVieja()
})

test("NP reservada vieja: la memoria dice que está la función pero la llamada falla (PGRST202) → zomatik_np_reservar y NP nueva por 30 con su aviso", async () => {
  S.olvidarPasarVieja()
  const sb = baseFalsa(tablasViejo())
  conPasarVieja(sb, { falta: "al_pasar" })
  const r = await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: NP_VJ }, sb)
  assert.equal(r.error, undefined)
  assert.deepEqual(sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED).map((x) => [x.tipo, x.m3]), [["nueva", 30]])
  assert.deepEqual(r.avisos, ["No se pudo pasar la NP del pedido viejo: 30 m³ van en una NP nueva."])
  assert.equal(usoDeVJ(sb, PED_VJ).activo, true)
  assert.equal(usoDeVJ(sb, PED), undefined)
  // Y desde ahí (sin la función) la NP reservada vieja ya no frena: solo información
  assert.equal(await S.hayPasarVieja(sb), false)
  S.olvidarPasarVieja()
})

test("NP reservada vieja: V se despacha justo antes de pasarla → no se suelta (lo que falta va en NP nueva)", async () => {
  S.olvidarPasarVieja()
  const sb = baseFalsa(tablasViejo())
  conPasarVieja(sb, { enElMedio: (db) => { db.scheduled_dispatches.find((x) => x.id === PED_VJ).dispatched_m3 = 2 } })
  await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: NP_VJ }, sb)
  assert.equal(usoDeVJ(sb, PED_VJ).activo, true)
  assert.equal(usoDeVJ(sb, PED), undefined)
  assert.deepEqual(sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED).map((x) => x.m3), [30])
  assert.deepEqual(actDe(sb, PED_VJ), [])
})

test("NP reservada vieja: la lista y el freno (con la función frena; sin ella, no; V de hoy no aparece; V mismo no se ofrece su NP)", async () => {
  // Con la función: aparece con su reserva y frena «NP nueva»
  S.olvidarPasarVieja()
  let sb = baseFalsa(tablasViejo())
  conPasarVieja(sb)
  const lista = await S.npsConSaldo({ sb, clientId: "c1", formulaId: "f1", plantId: CAN, conReservadaVieja: true, excluirPedido: PED })
  assert.deepEqual(lista.map((x) => [x.id, x.libre, x.reservada_vieja?.m3]), [[NP_VJ, 0, 40]])
  assert.equal(lista[0].reservada_vieja.pedidos[0].id, PED_VJ)
  // Sin la opción (reparto automático, lista de Programación): como hoy
  assert.deepEqual(await S.npsConSaldo({ sb, clientId: "c1", formulaId: "f1", plantId: CAN }), [])
  assert.deepEqual((await S.saldosParaPedido(sb, { clientId: "c1", formulaId: "f1", plantId: CAN })).length, 0)
  const r = await S.sincronizarPedido(PED, "Titan", { tipo: "nueva" }, sb)
  assert.equal(r.error, "Hay NP con saldo de este hormigón (NP2 0001-00001830): abrí el pedido y tocá «Usar esta NP» o «No sirve» con el motivo.")
  assert.equal(sb.db.zomatik_np.length, 1)
  // V mismo: no se ofrece su propia NP
  assert.deepEqual(await S.npsConSaldo({ sb, clientId: "c1", formulaId: "f1", plantId: CAN, conReservadaVieja: true, excluirPedido: PED_VJ }), [])
  // Sin la función: no frena (sale la NP nueva)
  S.olvidarPasarVieja()
  sb = baseFalsa(tablasViejo())
  conPasarVieja(sb, { falta: true })
  assert.deepEqual([(await S.sincronizarPedido(PED, "Titan", { tipo: "nueva" }, sb)).error, sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED).length], [undefined, 1])
  // V de hoy (a la madrugada): no aparece ni frena
  S.olvidarPasarVieja()
  const hoy = new Date(`${N.hoyAR()}T03:01:00.000Z`).toISOString()
  sb = baseFalsa(tablasViejo({ viejo: { scheduled_departure_time: hoy, scheduled_arrival_time: hoy } }))
  conPasarVieja(sb)
  assert.deepEqual(await S.npsConSaldo({ sb, clientId: "c1", formulaId: "f1", plantId: CAN, conReservadaVieja: true, excluirPedido: PED }), [])
  assert.deepEqual([(await S.sincronizarPedido(PED, "Titan", { tipo: "nueva" }, sb)).error, sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED).length], [undefined, 1])
  S.olvidarPasarVieja()
})

test("NP reservada vieja: V con la elección «saldo» de esa NP queda en «nueva» (D8)", async () => {
  S.olvidarPasarVieja()
  const t = tablasViejo({ np: { scheduled_dispatch_id: null, marca: "Traida de Zomatik - NP2 0001-00001830" } })
  t.zomatik_np_pedido = [{ scheduled_dispatch_id: PED_VJ, tipo: "saldo", proyecto_codigo: null, tope_m3: null, np_id: NP_VJ }]
  const sb = baseFalsa(t)
  conPasarVieja(sb)
  assert.equal((await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: NP_VJ }, sb)).error, undefined)
  assert.deepEqual(sb.db.zomatik_np_pedido.find((e) => e.scheduled_dispatch_id === PED_VJ), { scheduled_dispatch_id: PED_VJ, tipo: "nueva", proyecto_codigo: null, tope_m3: null, np_id: null })
})

test("auditoría 10/12: NP reservada vieja con V usando además otra NP viva: la pasada no le arma una NP nueva a V (nunca salió)", async () => {
  S.olvidarPasarVieja()
  const t = tablasViejo({ m3Nuevo: 40, viejo: { quantity_m3: 52 } })
  t.zomatik_np.push(npPendiente({ id: "np-vj-b", n: 2, scheduled_dispatch_id: PED_VJ, marca: N.marcaNp(PED_VJ, 2), estado: "ok", numero: "NP2 0001-00001831", zomatik_codigo: 158101, m3: 12, proximo_intento: null, fecha: haceDias(3).slice(0, 10), saldo_decision: null, saldo_desde: null, es_adicional: true }))
  t.zomatik_np_uso.push({ id: "uso-vj-b", np_id: "np-vj-b", scheduled_dispatch_id: PED_VJ, m3: 12, activo: true, motivo: null, despachado_fijo: null, created_at: haceDias(10) })
  const sb = baseFalsa(t)
  conPasarVieja(sb)
  assert.equal((await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: NP_VJ }, sb)).error, undefined)
  const antes = sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED_VJ).length
  await S.pasadaNp("sistema", { inicio: Date.now(), sb })
  await S.pasadaNp("sistema", { inicio: Date.now(), sb })
  assert.equal(sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED_VJ).length, antes, "ninguna NP nueva para V")
  assert.ok(!sb.db.zomatik_np.some((x) => x.scheduled_dispatch_id === PED_VJ && x.estado === "pendiente"))
  S.olvidarPasarVieja()
})

test("NP reservada vieja, después reprogramar V: la pasada no lo mira; al guardarlo el freno corre (la NP propia regalada no lo saltea)", async () => {
  S.olvidarPasarVieja()
  // N usa los 40: la NP queda sin libre → V, al reprogramarlo, saca NP nueva
  let sb = baseFalsa(tablasViejo({ m3Nuevo: 40 }))
  conPasarVieja(sb)
  await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: NP_VJ }, sb)
  const antes = sb.db.activity_log.length
  await S.pasadaNp("sistema", { inicio: Date.now(), sb })
  assert.equal(sb.db.activity_log.filter((x, i) => i >= antes && x.entity_id === PED_VJ).length, 0, "la pasada no sincroniza V")
  assert.equal(sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED_VJ).length, 1)
  const manana = new Date(Date.now() + 86_400_000).toISOString()
  Object.assign(sb.db.scheduled_dispatches.find((x) => x.id === PED_VJ), { scheduled_arrival_time: manana, scheduled_departure_time: manana })
  const rv = await S.sincronizarPedido(PED_VJ, "Titan", { tipo: "nueva" }, sb)
  assert.equal(rv.error, undefined)
  assert.deepEqual(sb.db.zomatik_np.filter((x) => x.scheduled_dispatch_id === PED_VJ).map((x) => [x.n, x.estado, x.m3]), [[1, "ok", 40], [2, "pendiente", 40]])
  // N usa solo 30: quedan 10 libres en la NP → V reprogramado frena (antes se salteaba por su NP propia)
  S.olvidarPasarVieja()
  sb = baseFalsa(tablasViejo())
  conPasarVieja(sb)
  await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: NP_VJ }, sb)
  Object.assign(sb.db.scheduled_dispatches.find((x) => x.id === PED_VJ), { scheduled_arrival_time: manana, scheduled_departure_time: manana })
  assert.match((await S.sincronizarPedido(PED_VJ, "Titan", { tipo: "nueva" }, sb)).error, /Hay NP con saldo de este hormigón \(NP2 0001-00001830\)/)
  // Un pedido con su NP propia viva (que nadie más usa) no se frena
  assert.equal((await S.sincronizarPedido(PED, "Titan", null, sb)).error, undefined)
})

// ── NP sin programar (08/12, docs/specs/2026-12-08-np-sin-programar.md, pruebas 6 a 16) ──
const CLI_SP = "c5c5c5c5-0000-4000-8000-000000000001"
const FOR_SP = "f5f5f5f5-0000-4000-8000-000000000001"
const OBRA_SP = "0b0b0b0b-0000-4000-8000-000000000001"
const ID_SP = "5a5a5a5a-0000-4000-8000-000000000001"
const ID_SP2 = "5b5b5b5b-0000-4000-8000-000000000002"
const tablasSP = (extra = {}) => {
  const t = tablas(true, {
    clients: [{ id: CLI_SP, name: "CLIENTE PRUEBA", zomatik_codigo: 15893 }],
    formulas: [{ id: FOR_SP, code: "H21", plant_id: CAN, zomatik_articulo_codigo: 10090020, zomatik_articulo_nombre: "H21-620-10 C (CAN)" }],
    construction_sites: [{ id: OBRA_SP, client_id: CLI_SP, name: "OBRA UNO", address: "Calle 1", localidad: "Canning" }],
    zomatik_np_sin_programar: [], zomatik_listas: [], zomatik_lista_precios: [],
    ...extra,
  })
  Object.assign(t.scheduled_dispatches[0], { client_id: CLI_SP, formula_id: FOR_SP, construction_site_id: OBRA_SP })
  return t
}
const datosSP = (extra = {}) => ({ plant_id: CAN, client_id: CLI_SP, construction_site_id: OBRA_SP, formula_id: FOR_SP, m3: 40, remito_tipo: "R", tipo: "nueva", metodo_descarga: "bomba", bomba_la_pone: "cliente", observations: "Llamar antes", fecha_tentativa: null, ...extra })
const crearSP = (sb, extra = {}) => SPS.crearSinProgramar({ sb, datos: datosSP(extra.datos), id: extra.id ?? ID_SP, usuario: "Juan Oreguy", usuarioId: "u-juan", puedePrecio: extra.puedePrecio ?? false, ...("precio" in extra ? { precio: extra.precio } : {}), descarte: extra.descarte ?? null })
/** La NP sin programar ya en Zomatik (como la deja el robot). */
const okSP = (sb, id = ID_SP, extra = {}) => Object.assign(sb.db.zomatik_np.find((x) => x.id === id), { estado: "ok", numero: "NP 0001-00001176", zomatik_codigo: 157704, sucursal: "18", paso: "autorizada", proximo_intento: null, ...extra })

test("6. crear: NP pendiente sin pedido con la marca nueva y su fila de datos; el mismo id dos veces no duplica", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasSP())
  const r = await crearSP(sb)
  assert.deepEqual(r, { estado: "ok", np_id: ID_SP, yaEstaba: false })
  const np = sb.db.zomatik_np.find((x) => x.id === ID_SP)
  assert.deepEqual([np.scheduled_dispatch_id, np.n, np.estado, np.marca, np.fecha, np.m3, np.vendedor_usuario_id], [null, 1, "pendiente", N.marcaSinProgramar(ID_SP), N.hoyAR(), 40, "u-juan"])
  assert.equal(sb.db.zomatik_np_sin_programar.length, 1)
  assert.deepEqual([sb.db.zomatik_np_sin_programar[0].observations, sb.db.zomatik_np_sin_programar[0].remito_tipo, sb.db.zomatik_np_sin_programar[0].precio_m3], ["Llamar antes", "R", null])
  const r2 = await crearSP(sb)
  assert.deepEqual(r2, { estado: "ok", np_id: ID_SP, yaEstaba: true })
  assert.equal(sb.db.zomatik_np.length, 1)
  assert.ok(sb.db.activity_log.some((x) => x.reference === "NP sin programar 5a5a5a5a" && /^NP sin programar: 40 m³ de H21/.test(x.details["Qué pasó"])))
  // Llave apagada o datos mal: no se crea
  const apagada = baseFalsa(tablasSP({ zomatik_np_config: [{ plant_id: CAN, activo: false }] }))
  assert.equal((await crearSP(apagada)).estado, "error")
  assert.match((await crearSP(baseFalsa(tablasSP()), { datos: { m3: 0 } })).error, /m³/)
  assert.match((await crearSP(baseFalsa(tablasSP({ clients: [{ id: CLI_SP, name: "SIN VINCULO", zomatik_codigo: null }] })))).error, /Falta vincular/)
})

test("7. freno D7: con NP con saldo del mismo hormigón, planta y R/X no se genera; con motivo, sí (queda en Actividad)", async () => {
  SPS.olvidarSinProgramar()
  const vieja = npPendiente({ id: "np-v", scheduled_dispatch_id: null, marca: "A mano - NP 0001-00001100", client_id: CLI_SP, formula_id: FOR_SP, estado: "ok", numero: "NP 0001-00001100", zomatik_codigo: 157000, m3: 12, proximo_intento: null })
  let sb = baseFalsa(tablasSP({ zomatik_np: [vieja] }))
  const r = await crearSP(sb)
  assert.equal(r.estado, "freno")
  assert.match(r.error, /NP 0001-00001100 \(12 m³\)/)
  assert.deepEqual(r.saldo.map((x) => x.id), ["np-v"])
  assert.equal(sb.db.zomatik_np.length, 1)
  // Otra NP sin programar del mismo hormigón que todavía se está generando también frena
  const sbP = baseFalsa(tablasSP())
  await crearSP(sbP)
  const rP = await crearSP(sbP, { id: ID_SP2 })
  assert.equal(rP.estado, "freno")
  assert.match(rP.error, /una NP sin programar generándose \(40 m³\)/)
  assert.equal((await crearSP(sbP, { id: ID_SP2, descarte: { motivo: "Son dos obras distintas" } })).estado, "ok")
  // Con X no frena (otra serie)
  assert.equal((await crearSP(baseFalsa(tablasSP({ zomatik_np: [vieja] })), { datos: { remito_tipo: "X" } })).estado, "ok")
  // «Generar igual» con motivo
  sb = baseFalsa(tablasSP({ zomatik_np: [vieja] }))
  const ok = await crearSP(sb, { descarte: { motivo: "Es otra obra del cliente" } })
  assert.equal(ok.estado, "ok")
  assert.deepEqual([sb.db.zomatik_np_sin_programar[0].descarte_motivo, sb.db.zomatik_np_sin_programar[0].descarte_np_ids], ["Es otra obra del cliente", ["np-v"]])
  assert.ok(sb.db.activity_log.some((x) => x.details["Qué pasó"] === "Generada igual con saldo del cliente. Motivo: Es otra obra del cliente"))
})

test("8. precio: sin «Precio en la NP» se ignora; con el permiso queda en la fila (no en zomatik_np) y lo lee el robot", async () => {
  SPS.olvidarSinProgramar()
  let sb = baseFalsa(tablasSP())
  await crearSP(sb, { puedePrecio: false, precio: 123456 })
  assert.equal(sb.db.zomatik_np_sin_programar[0].precio_m3, null)
  sb = baseFalsa(tablasSP())
  await crearSP(sb, { puedePrecio: true, precio: 123456 })
  assert.equal(sb.db.zomatik_np_sin_programar[0].precio_m3, 123456)
  assert.equal("precio_m3" in sb.db.zomatik_np[0], false)
  const np = sb.db.zomatik_np[0]
  assert.deepEqual(await PS.precioDeNp(sb, np), { precio: 123456, origen: "manual", lista_codigo: null })
  // Otra fórmula (la NP tomó la de un pedido): sale con la lista
  assert.equal(await PS.precioDeNp(sb, { ...np, formula_id: "otra" }), null)
})

test("9. el robot la genera sin pedido (no la anula): obra, R/X, marca y fecha de la fila; una NP sin pedido común sigue anulándose", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasSP())
  await crearSP(sb)
  const nav = navNpNueva(N.marcaSinProgramar(ID_SP))
  const { dep } = depFalsas(nav)
  dep.autorizar = async () => ({ estado: "autorizada", mensaje: null })
  const r = await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  const np = sb.db.zomatik_np.find((x) => x.id === ID_SP)
  assert.equal(np.estado, "ok", np.mensaje)
  assert.equal(r.hechas[0].numero, "NP 0001-00001176")
  assert.equal(np.fecha_zomatik, N.hoyAR())
  const cuerpo = nav.estado.cuerpo || ""
  assert.match(cuerpo, /Obra: OBRA UNO/)
  assert.match(cuerpo, new RegExp(N.hoyAR()))
  assert.match(cuerpo, /Sistema Rebucret - NP sin programar 5a5a5a5a/)
  assert.ok(sb.db.activity_log.some((x) => x.reference === "NP sin programar 5a5a5a5a" && x.details["Qué pasó"] === "NP generada en Zomatik: NP 0001-00001176"))
  // Una NP sin pedido que no es sin programar (su pedido se borró): se anula como siempre
  const sb2 = baseFalsa(tablas(true, { zomatik_np: [npPendiente({ scheduled_dispatch_id: null })] }))
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb: sb2, dep: depFalsas({}).dep })
  assert.equal(sb2.db.zomatik_np[0].estado, "anulada")
})

test("10. procesarNp({ npId }) toma solo esa NP, también con error", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasSP())
  await crearSP(sb)
  await crearSP(sb, { id: ID_SP2, datos: { remito_tipo: "X" } })
  Object.assign(sb.db.zomatik_np.find((x) => x.id === ID_SP), { estado: "error", proximo_intento: null })
  const nav = navNpNueva(N.marcaSinProgramar(ID_SP))
  const { dep } = depFalsas(nav)
  dep.autorizar = async () => ({ estado: "autorizada", mensaje: null })
  const r = await S.procesarNp({ usuario: "test", npId: ID_SP, inicio: Date.now(), sb, dep })
  assert.deepEqual(r.hechas.map((x) => x.id), [ID_SP])
  assert.equal(sb.db.zomatik_np.find((x) => x.id === ID_SP).estado, "ok")
  assert.equal(sb.db.zomatik_np.find((x) => x.id === ID_SP2).estado, "pendiente")
})

test("11. programar 25 de 40: usa 25, quedan 15 (usada en parte), toma la fecha del pedido; el cliente la ve con 15", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasSP())
  await crearSP(sb)
  okSP(sb)
  sb.db.scheduled_dispatches[0].quantity_m3 = 25
  const s = await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: ID_SP }, sb)
  assert.equal(s.error, undefined)
  assert.deepEqual([s.usadas, s.creadas], [1, 0])
  const np = sb.db.zomatik_np.find((x) => x.id === ID_SP)
  assert.equal(np.fecha, "2026-10-23", "toma la fecha del pedido")
  assert.ok(sb.db.activity_log.some((x) => x.details["Qué pasó"] === "El pedido usa 25 m³ de la NP sin programar NP 0001-00001176"))
  const lista = await SPS.npsSinProgramar({ sb })
  assert.deepEqual(lista.map((x) => [x.id, x.libre, x.comprometido, x.con_pedido_activo]), [[ID_SP, 15, 25, true]])
  assert.equal(lista[0].obra, "OBRA UNO")
  const cli = await S.npsConSaldo({ sb, clientId: CLI_SP, formulaId: FOR_SP, plantId: CAN })
  assert.deepEqual(cli.map((x) => [x.id, x.libre]), [[ID_SP, 15]])
  assert.equal(cli[0].sin_programar.observations, "Llamar antes")
})

test("12. un pedido de 45 con la NP de 40: usa los 40 y una NP adicional por 5", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasSP())
  await crearSP(sb)
  okSP(sb)
  sb.db.scheduled_dispatches[0].quantity_m3 = 45
  const s = await S.sincronizarPedido(PED, "Titan", { tipo: "saldo", np_id: ID_SP }, sb)
  assert.deepEqual([s.usadas, s.creadas], [1, 1])
  const nueva = sb.db.zomatik_np.find((x) => x.scheduled_dispatch_id === PED)
  assert.deepEqual([nueva.m3, nueva.tipo, nueva.es_adicional], [5, "nueva", true])
})

test("13. «NP con saldo» sin cliente no la trae (va a su sección); con cliente sí, con sus datos y sin precio", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasSP())
  await crearSP(sb, { puedePrecio: true, precio: 123456 })
  okSP(sb)
  assert.equal((await S.npsConSaldo({ sb })).length, 0)
  const cli = await S.npsConSaldo({ sb, clientId: CLI_SP, formulaId: FOR_SP })
  assert.equal(cli.length, 1)
  assert.equal(cli[0].sin_programar.remito_tipo, "R")
  assert.doesNotMatch(JSON.stringify(cli), /precio|123456/)
  const sec = await SPS.npsSinProgramar({ sb })
  assert.equal(sec.length, 1)
  assert.doesNotMatch(JSON.stringify(sec), /precio|123456/)
})

test("14. revisar → «Generar otra»: anula la NP y crea otra con lo libre, los mismos datos y el mismo precio (en una transacción)", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasSP())
  await crearSP(sb, { puedePrecio: true, precio: 123456 })
  Object.assign(sb.db.zomatik_np[0], { estado: "revisar", mensaje: "No se pudo confirmar" })
  const r = await S.revisarNp(ID_SP, "otra", "Bautista Caputo", sb, "u-bauti")
  assert.equal(r.ok, true)
  assert.equal(sb.db.zomatik_np.find((x) => x.id === ID_SP).estado, "anulada")
  const otra = sb.db.zomatik_np.find((x) => x.id !== ID_SP)
  assert.ok(otra && N.esNpSinProgramar(otra.marca) && otra.marca !== N.marcaSinProgramar(ID_SP))
  assert.deepEqual([otra.estado, otra.m3, otra.scheduled_dispatch_id], ["pendiente", 40, null])
  const fila = sb.db.zomatik_np_sin_programar.find((x) => x.np_id === otra.id)
  assert.deepEqual([fila.observations, fila.precio_m3], ["Llamar antes", 123456])
  // Ya usada en parte (un pedido terminado despachó 15): la otra sale por lo libre (25) y el uso de la vieja se suelta
  const sb2 = baseFalsa(tablasSP())
  await crearSP(sb2)
  okSP(sb2)
  Object.assign(sb2.db.scheduled_dispatches[0], { status: "completed", dispatched_m3: 15 })
  sb2.db.zomatik_np_uso.push({ id: "uso-sp", np_id: ID_SP, scheduled_dispatch_id: PED, m3: 15, activo: true, motivo: null, despachado_fijo: null, created_at: new Date().toISOString() })
  Object.assign(sb2.db.zomatik_np[0], { estado: "revisar", mensaje: S.MSJ_ELIMINADA_REVISAR })
  assert.equal((await S.revisarNp(ID_SP, "otra", "Bautista Caputo", sb2)).ok, true)
  assert.equal(sb2.db.zomatik_np.find((x) => x.id !== ID_SP).m3, 25)
  assert.equal(sb2.db.zomatik_np_uso.find((u) => u.id === "uso-sp").activo, false)
  // Sin libre: no se genera otra y la NP queda para revisar
  const sb3 = baseFalsa(tablasSP())
  await crearSP(sb3)
  okSP(sb3)
  Object.assign(sb3.db.scheduled_dispatches[0], { status: "completed", dispatched_m3: 40 })
  sb3.db.zomatik_np_uso.push({ id: "uso-sp", np_id: ID_SP, scheduled_dispatch_id: PED, m3: 40, activo: true, motivo: null, despachado_fijo: null, created_at: new Date().toISOString() })
  sb3.db.zomatik_np[0].estado = "revisar"
  const r3 = await S.revisarNp(ID_SP, "otra", "Bautista Caputo", sb3)
  assert.equal(r3.ok, false)
  assert.deepEqual([sb3.db.zomatik_np.length, sb3.db.zomatik_np[0].estado], [1, "revisar"])
})

test("la sección: las cerradas no ocupan lugar en la consulta (salen las vivas aunque haya muchas viejas)", async () => {
  SPS.olvidarSinProgramar()
  const viejas = Array.from({ length: 320 }, (_, i) => npPendiente({ id: `np-c${i}`, scheduled_dispatch_id: null, marca: N.marcaSinProgramar(`c${String(i).padStart(7, "0")}-0000`), client_id: CLI_SP, formula_id: FOR_SP, estado: "ok", saldo_decision: "cerrada", created_at: "2026-01-01T00:00:00.000Z", proximo_intento: null }))
  const sb = baseFalsa(tablasSP({ zomatik_np: viejas }))
  await crearSP(sb)
  assert.deepEqual((await SPS.npsSinProgramar({ sb })).map((x) => x.id), [ID_SP])
})

test("15. anular: pendiente sí; cortada al grabar no; ya en Zomatik no (se devuelve el saldo)", async () => {
  SPS.olvidarSinProgramar()
  let sb = baseFalsa(tablasSP())
  await crearSP(sb)
  assert.deepEqual(await SPS.anularSinProgramar(sb, ID_SP, "Juan Oreguy"), { ok: true })
  assert.equal(sb.db.zomatik_np[0].estado, "anulada")
  assert.equal((await SPS.npsSinProgramar({ sb })).length, 0)
  sb = baseFalsa(tablasSP())
  await crearSP(sb)
  sb.db.zomatik_np[0].paso = "grabar"
  assert.equal((await SPS.anularSinProgramar(sb, ID_SP, "Juan Oreguy")).ok, false)
  sb.db.zomatik_np[0].paso = null
  okSP(sb)
  const r = await SPS.anularSinProgramar(sb, ID_SP, "Juan Oreguy")
  assert.equal(r.ok, false)
  assert.match(r.error, /devolvé el saldo/)
  // Una NP de un pedido no se anula por acá
  const sb2 = baseFalsa(tablas(true, { zomatik_np: [npPendiente()] }))
  assert.equal((await SPS.anularSinProgramar(sb2, "np-1", "Juan Oreguy")).ok, false)
})

test("16. sin la migración: no hay NP sin programar y «NP con saldo» sigue como hoy", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasSP({ zomatik_np: [npPendiente({ id: "np-v", scheduled_dispatch_id: null, marca: "A mano - NP 0001-00001100", client_id: CLI_SP, formula_id: FOR_SP, estado: "ok", numero: "NP 0001-00001100", zomatik_codigo: 157000, m3: 12, proximo_intento: null })] }), { sinTablas: ["zomatik_np_sin_programar"] })
  assert.equal(await SPS.haySinProgramar(sb), false)
  assert.deepEqual(await crearSP(sb, { descarte: { motivo: "Es otra obra del cliente" } }), { estado: "sin_migracion" })
  assert.deepEqual(await SPS.npsSinProgramar({ sb }), [])
  assert.equal((await S.npsConSaldo({ sb })).length, 1)
  const cli = await S.npsConSaldo({ sb, clientId: CLI_SP, formulaId: FOR_SP })
  assert.equal(cli.length, 1)
  assert.equal("sin_programar" in cli[0], false)
  SPS.olvidarSinProgramar()
})

// ── Bombeo: pluma y NP sin programar (09/12, docs/specs/2026-12-09-np-sp-bombeo.md, pruebas 8, 9 y D5) ──
const CFG_BOMBEO = { bombeo_activo: true, bombeo_m3_articulo: 10099003, bomba_arrastre_articulo: 10099004, bomba_pluma_articulo: 10099001 }
const ARTS_BOMBEO = [
  { codigo: 10099003, nombre: "m3 BOMBEADOS", codigo_sistema: 1000099003 },
  { codigo: 10099004, nombre: "BOMBA DE ARRASTRE", codigo_sistema: 1000099004 },
  { codigo: 10099001, nombre: "BOMBA PLUMA", codigo_sistema: 1000099001 },
]
const PRECIOS_BOMBEO = [
  { lista_codigo: 10247, articulo_codigo: 10099003, precio: 9000 },
  { lista_codigo: 10247, articulo_codigo: 10099004, precio: 450000 },
  { lista_codigo: 10247, articulo_codigo: 10099001, precio: 500000 },
]
const PEDIDO_BOMBA = { metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_tipo: "pluma", bomba_unidades: 1, bomba_m3: null, quantity_m3: 40 }
const tablasBombeo = (pedido = {}, extra = {}) => {
  const t = tablas(true, { zomatik_lista_precios: PRECIOS_BOMBEO, ...extra })
  Object.assign(t.zomatik_np_config[0], CFG_BOMBEO)
  t.zomatik_articulos.push(...ARTS_BOMBEO)
  Object.assign(t.scheduled_dispatches[0], PEDIDO_BOMBA, pedido)
  return t
}
/** La base sin la migración de la pluma: leer `bomba_pluma_*` da 42703 (como PostgREST). */
const sinMigracionPluma = (sb) => {
  for (const c of sb.db.zomatik_np_config) delete c.bomba_pluma_articulo
  const from = sb.from
  sb.from = (t) => {
    const q = from(t)
    const select = q.select.bind(q)
    q.select = (c) => (/bomba_pluma/.test(String(c)) ? { then: (ok) => Promise.resolve({ data: null, error: { code: "42703", message: `column ${t}.bomba_pluma does not exist` } }).then(ok), eq() { return this }, in() { return this }, maybeSingle() { return this } } : select(c))
    return q
  }
  return sb
}
const claves = (sv) => (sv || []).map((x) => [x.clave, x.cantidad])

test("8. pluma en la NP: m³ BOMBEADOS + BOMBA PLUMA (nunca la de arrastre); sin la migración de la pluma, un pedido con pluma va sin bombeo y uno de arrastre como siempre", async () => {
  let sb = baseFalsa(tablasBombeo())
  let pl = (await S.plantasNp(sb))[CAN]
  const np = { id: "np-1", scheduled_dispatch_id: PED, m3: 40 }
  const sv = await S.serviciosBombeoParaNp(sb, pl, np)
  assert.deepEqual(claves(sv), [["bombeo_m3", 40], ["bomba_pluma", 1]])
  assert.deepEqual([sv[1].codigo, sv[1].codigoSistema, sv[1].nombre, sv[1].precios], [10099001, 1000099001, "BOMBA PLUMA", { 10247: 500000 }])
  // De arrastre: m³ + BOMBA DE ARRASTRE
  sb = baseFalsa(tablasBombeo({ bomba_tipo: "arrastre" }))
  assert.deepEqual(claves(await S.serviciosBombeoParaNp(sb, (await S.plantasNp(sb))[CAN], np)), [["bombeo_m3", 40], ["bomba_arrastre", 1]])
  // Sin la migración de la pluma (42703 en plantasNp): la pluma no va a la NP; la de arrastre, igual que antes
  sb = sinMigracionPluma(baseFalsa(tablasBombeo()))
  pl = (await S.plantasNp(sb))[CAN]
  assert.equal(pl.bombeo_activo, true)
  assert.equal(pl.bomba_pluma_articulo, null)
  assert.equal(await S.serviciosBombeoParaNp(sb, pl, np), null)
  sb = sinMigracionPluma(baseFalsa(tablasBombeo({ bomba_tipo: "arrastre" })))
  assert.deepEqual(claves(await S.serviciosBombeoParaNp(sb, (await S.plantasNp(sb))[CAN], np)), [["bombeo_m3", 40], ["bomba_arrastre", 1]])
  // Lo que quedó en la NP: la pluma en su columna; sin la columna (PGRST204) se guarda igual sin ella
  sb = baseFalsa(tablasBombeo({}, { zomatik_np: [npPendiente({ m3: 40 })] }))
  await S.guardarBombeoNp(sb, "np-1", S.bombeoDeServicios([{ clave: "bombeo_m3", cantidad: 40 }, { clave: "bomba_pluma", cantidad: 1 }]))
  assert.deepEqual([sb.db.zomatik_np[0].bombeo_m3, sb.db.zomatik_np[0].bomba_unidades, sb.db.zomatik_np[0].bomba_pluma_unidades], [40, null, 1])
  sb = baseFalsa(tablasBombeo({}, { zomatik_np: [npPendiente({ m3: 40 })] }))
  const from = sb.from
  sb.from = (t) => {
    const q = from(t)
    const update = q.update.bind(q)
    q.update = (v) => ("bomba_pluma_unidades" in v ? { eq: () => Promise.resolve({ data: null, error: { code: "PGRST204", message: "Could not find the 'bomba_pluma_unidades' column" } }) } : update(v))
    return q
  }
  await S.guardarBombeoNp(sb, "np-1", { m3: 40, unidades: null, pluma: 1 })
  assert.deepEqual([sb.db.zomatik_np[0].bombeo_m3, "bomba_pluma_unidades" in sb.db.zomatik_np[0]], [40, false])
  // Una NP de arrastre no manda la columna de la pluma
  assert.equal("pluma" in S.bombeoDeServicios([{ clave: "bombeo_m3", cantidad: 40 }, { clave: "bomba_arrastre", cantidad: 1 }]), false)
})

test("9. D8: pedido de 45 que usa 40 de una NP sin programar con 40 m³ bombeados + 1 bomba → la NP adicional de 5 lleva 5 m³ bombeados y 0 bombas", async () => {
  const NP_SP = npPendiente({ id: "np-sp", scheduled_dispatch_id: null, marca: N.marcaSinProgramar("5a5a5a5a-0000-4000-8000-000000000001"), estado: "ok", numero: "NP 0001-00001176", m3: 40, bombeo_m3: 40, bomba_unidades: 1 })
  const ADIC = npPendiente({ id: "np-2", n: 2, es_adicional: true, m3: 5 })
  const sb = baseFalsa(tablasBombeo({ bomba_tipo: "arrastre", quantity_m3: 45 }, {
    zomatik_np: [NP_SP, ADIC],
    zomatik_np_uso: [
      { id: "u1", np_id: "np-sp", scheduled_dispatch_id: PED, m3: 40, activo: true, motivo: null, created_at: "2026-12-09T10:00:00Z" },
      { id: "u2", np_id: "np-2", scheduled_dispatch_id: PED, m3: 5, activo: true, motivo: null, created_at: "2026-12-09T10:00:01Z" },
    ],
  }))
  const pl = (await S.plantasNp(sb))[CAN]
  assert.deepEqual(claves(await S.serviciosBombeoParaNp(sb, pl, ADIC)), [["bombeo_m3", 5], ["bomba_arrastre", 0]])
  // Un uso inactivo (el pedido dejó la NP) no cuenta
  sb.db.zomatik_np_uso[0].activo = false
  assert.deepEqual(claves(await S.serviciosBombeoParaNp(sb, pl, ADIC)), [["bombeo_m3", 5], ["bomba_arrastre", 1]])
})

test("D5 de 2026-12-09: el ajuste toca la pluma solo si el pedido la pide; la de arrastre que puso el sistema va a 0 al pasar a pluma", async () => {
  const NP = npPendiente({ m3: 40, estado: "ok", numero: "NP 0001-00001176", bombeo_m3: 40, bomba_unidades: 1 })
  const obj = (xs) => (xs || []).map((x) => [x.clave, x.cantNp, x.objetivo])
  // NP de arrastre nuestra, pedido de arrastre: la pluma (que el sistema no puso) no se toca
  let sb = baseFalsa(tablasBombeo({ bomba_tipo: "arrastre" }, { zomatik_np: [NP] }))
  assert.deepEqual(obj(await S.bombeoParaAjuste(sb, NP, { pedidoId: PED, m3Objetivo: 32 })), [["bombeo_m3", 40, 32], ["bomba_arrastre", 1, 1], ["bomba_pluma", null, null]])
  // El pedido pasa a pluma: la arrastre a 0, la pluma a 1
  sb = baseFalsa(tablasBombeo({ bomba_tipo: "pluma" }, { zomatik_np: [NP] }))
  const s = await S.bombeoParaAjuste(sb, NP, { pedidoId: PED, m3Objetivo: 40 })
  assert.deepEqual(obj(s), [["bombeo_m3", 40, 40], ["bomba_arrastre", 1, 0], ["bomba_pluma", null, 1]])
  assert.equal(S.bombeoCambia(s), true)
  // Sin la migración de la pluma: solo los dos de siempre
  sb = sinMigracionPluma(baseFalsa(tablasBombeo({ bomba_tipo: "arrastre" }, { zomatik_np: [NP] })))
  assert.deepEqual(obj(await S.bombeoParaAjuste(sb, NP, { pedidoId: PED, m3Objetivo: 32 })), [["bombeo_m3", 40, 32], ["bomba_arrastre", 1, 1]])
})

// ── NP sin programar con bombeo (09/12, docs/specs/2026-12-09-np-sp-bombeo.md, pruebas 12 a 14) ──
const tablasSPB = (extra = {}) => {
  const t = tablasSP({ zomatik_lista_precios: PRECIOS_BOMBEO, ...extra })
  Object.assign(t.zomatik_np_config[0], CFG_BOMBEO)
  t.zomatik_articulos.push(...ARTS_BOMBEO)
  return t
}
const BOMBA_SP = { metodo_descarga: "bomba", bomba_la_pone: "rebucret", bomba_tipo: "pluma", bomba_unidades: "1", bomba_m3: "" }
/** La tabla sin las columnas del bombeo (sondeo y lecturas con `bomba_tipo` → 42703, como PostgREST). */
const sinColumnasBombeoSP = (sb) => {
  const from = sb.from
  sb.from = (t) => {
    const q = from(t)
    if (t !== "zomatik_np_sin_programar") return q
    const select = q.select.bind(q)
    q.select = (c) => (/bomba_tipo/.test(String(c)) ? { limit() { return this }, in() { return this }, then: (ok) => Promise.resolve({ data: null, error: { code: "42703", message: "column zomatik_np_sin_programar.bomba_tipo does not exist" } }).then(ok) } : select(c))
    return q
  }
  return sb
}
/** El renglón de un artículo de lista agregado al detalle (copia del primero con otro id, código y nombre). */
function renglonServicio(html, { id, codigo, nombre }) {
  const tr = html.match(/<tr>\s*<td class="itemformulario" >[\s\S]*?<\/tr>/)[0]
  return tr.replaceAll("5349423", id).replace(/\d{8}(\s*<\/td>)/, `${codigo}$1`).replace(/(<td class="itemformulario">\s*)[^&<]+(&nbsp;)/, `$1${nombre}$2`)
}
/** navNpNueva que además agrega m3 BOMBEADOS y BOMBA PLUMA (como Zomatik: el borrador con los renglones de antes y el nuevo). */
function navNpConServicios(marca) {
  const nav = navNpNueva(marca)
  const art = { 1000099003: { id: "5350001", codigo: 10099003, nombre: "m3 BOMBEADOS" }, 1000099001: { id: "5350003", codigo: 10099001, nombre: "BOMBA PLUMA" }, 1000099004: { id: "5350002", codigo: 10099004, nombre: "BOMBA DE ARRASTRE" } }
  const agregados = []
  nav.estado.agregados = agregados
  const get = nav.get.bind(nav)
  nav.get = async (ruta) => {
    const m = ruta.match(/^manage_pedidos\.php\?.*farticulo=(1000099003|1000099001|1000099004)/)
    if (!m) return get(ruta)
    agregados.push(art[m[1]])
    const base = fx("detalle-articulo.html")
    return { status: 200, location: null, html: base.replace(/(<tr>\s*<td class="itemformulario" >[\s\S]*?<\/tr>)/, (x) => x + agregados.map((a) => renglonServicio(base, a)).join("")) }
  }
  return nav
}

test("12 (bombeo). crear con bombeo: la función recibe tipo, bombas y m³ bombeados y Actividad dice la bomba; sin las columnas, crea igual sin bombeo", async () => {
  SPS.olvidarSinProgramar()
  let sb = baseFalsa(tablasSPB())
  const r = await crearSP(sb, { datos: BOMBA_SP })
  assert.equal(r.estado, "ok", r.error)
  const f = sb.db.zomatik_np_sin_programar[0]
  assert.deepEqual([f.bomba_tipo, f.bomba_unidades, f.bomba_m3], ["pluma", 1, 40])
  assert.ok(sb.db.activity_log.some((x) => x.details.Bomba === "pluma · 1 bomba · 40 m³"))
  assert.equal((await SPS.datosSinProgramar(sb, [ID_SP])).get(ID_SP).bomba_tipo, "pluma")
  // Sin tipo (con las columnas): no se crea
  SPS.olvidarSinProgramar()
  assert.equal((await crearSP(baseFalsa(tablasSPB()), { datos: { ...BOMBA_SP, bomba_tipo: null } })).error, "Falta el tipo de bomba. Elegí si es de arrastre o pluma.")
  // Sin las columnas (42703 en el sondeo): se crea igual, sin bombeo, y los datos se siguen leyendo
  SPS.olvidarSinProgramar()
  sb = sinColumnasBombeoSP(baseFalsa(tablasSPB()))
  assert.equal(await SPS.hayBombeoSinProgramar(sb), false)
  assert.equal((await crearSP(sb, { datos: { ...BOMBA_SP, bomba_tipo: null } })).estado, "ok")
  assert.deepEqual([sb.db.zomatik_np_sin_programar[0].bomba_tipo, sb.db.zomatik_np_sin_programar[0].bomba_unidades], [null, null])
  assert.equal(sb.db.activity_log.some((x) => "Bomba" in x.details), false)
  const d = (await SPS.datosSinProgramar(sb, [ID_SP])).get(ID_SP)
  assert.deepEqual([d.m3, d.metodo_descarga, d.bomba_tipo], [40, "bomba", null])
})

test("13 (bombeo). el robot genera la NP sin programar con m³ BOMBEADOS + BOMBA PLUMA de su fila (D6); con la llave apagada, sin bombeo", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasSPB())
  await crearSP(sb, { datos: { ...BOMBA_SP, bomba_m3: "30", bomba_unidades: "1,5" } })
  const nav = navNpConServicios(N.marcaSinProgramar(ID_SP))
  const { dep } = depFalsas(nav)
  dep.autorizar = async () => ({ estado: "autorizada", mensaje: null })
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  const np = sb.db.zomatik_np.find((x) => x.id === ID_SP)
  assert.equal(np.estado, "ok", np.mensaje)
  assert.deepEqual(nav.estado.agregados.map((a) => a.nombre), ["m3 BOMBEADOS", "BOMBA PLUMA"])
  const campo = (n) => nav.estado.cuerpo.match(new RegExp(`name="${n}"\\r\\n\\r\\n([^\\r]*)\\r\\n`))?.[1]
  assert.deepEqual([campo("cantidad5350001"), campo("cantidad5350003"), campo("cantidad5350002")], ["30", "1.5", undefined])
  assert.deepEqual([np.bombeo_m3, np.bomba_unidades, np.bomba_pluma_unidades], [30, null, 1.5])
  assert.ok(sb.db.activity_log.some((x) => /^30 m³ bombeados \(\$ .+\/m³\) \+ 1,5 bombas pluma \(\$ .+\), de la lista$/.test(x.details.Bombeo || "")))
  // Llave del bombeo apagada: la NP sale sin bombeo (como hoy)
  SPS.olvidarSinProgramar()
  const sb2 = baseFalsa(tablasSPB())
  sb2.db.zomatik_np_config[0].bombeo_activo = false
  await crearSP(sb2, { datos: BOMBA_SP })
  const nav2 = navNpConServicios(N.marcaSinProgramar(ID_SP))
  const d2 = depFalsas(nav2).dep
  d2.autorizar = async () => ({ estado: "autorizada", mensaje: null })
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb: sb2, dep: d2 })
  assert.equal(sb2.db.zomatik_np.find((x) => x.id === ID_SP).estado, "ok")
  assert.deepEqual(nav2.estado.agregados, [])
})

test("14 (bombeo). D7: el ajuste y la edición nunca tocan el bombeo de una NP sin programar (los tres renglones con objetivo nulo)", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasSPB())
  await crearSP(sb, { datos: BOMBA_SP })
  okSP(sb, ID_SP, { bombeo_m3: 40, bomba_pluma_unidades: 1 })
  Object.assign(sb.db.scheduled_dispatches[0], PEDIDO_BOMBA, { quantity_m3: 25 })
  const np = sb.db.zomatik_np.find((x) => x.id === ID_SP)
  const s = await S.bombeoParaAjuste(sb, np, { pedidoId: PED, m3Objetivo: 25 })
  assert.deepEqual(s.map((x) => [x.clave, x.cantNp, x.objetivo]), [["bombeo_m3", 40, null], ["bomba_arrastre", null, null], ["bomba_pluma", 1, null]])
  assert.equal(S.bombeoCambia(s), false)
})

test("M2 (bombeo). sin el artículo de la pluma, un pedido que pasa a pluma: la arrastre a 0 y la pluma «sin artículo» (sale el aviso); la planta no dice bombeo_pluma", async () => {
  const NP = npPendiente({ m3: 40, estado: "ok", numero: "NP 0001-00001176", bombeo_m3: 40, bomba_unidades: 1 })
  const sb = sinMigracionPluma(baseFalsa(tablasBombeo({ bomba_tipo: "pluma" }, { zomatik_np: [NP] })))
  const s = await S.bombeoParaAjuste(sb, NP, { pedidoId: PED, m3Objetivo: 40 })
  assert.deepEqual(s.map((x) => [x.clave, x.cantNp, x.objetivo, !!x.sinArticulo]), [["bombeo_m3", 40, 40, false], ["bomba_arrastre", 1, 0, false], ["bomba_pluma", null, 1, true]])
  assert.equal(S.bombeoCambia(s), true)
  assert.equal((await S.estadoPedidos([PED], sb)).plantas[CAN].bombeo_pluma, undefined)
  // Con la migración: bombeo_pluma
  const sb2 = baseFalsa(tablasBombeo({ bomba_tipo: "pluma" }, { zomatik_np: [NP] }))
  assert.equal((await S.estadoPedidos([PED], sb2)).plantas[CAN].bombeo_pluma, true)
})

test("M3 (bombeo). hayBombeoSinProgramar no recuerda el «no»: apenas aparecen las columnas, el próximo pedido ya las ve", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasSPB())
  const from = sb.from
  sinColumnasBombeoSP(sb)
  assert.equal(await SPS.hayBombeoSinProgramar(sb), false)
  sb.from = from // se aplicó la migración
  assert.equal(await SPS.hayBombeoSinProgramar(sb), true)
})

test("auditoría 10/12: un error de la base al probar las columnas del bombeo o de los precios corta (no es «falta la migración»: la NP no sale sin bombeo)", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasSPB())
  const from = sb.from
  sb.from = (t) => {
    const q = from(t)
    if (t !== "zomatik_np_sin_programar") return q
    q.select = () => ({ limit() { return this }, in() { return this }, then: (ok) => Promise.resolve({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }).then(ok) })
    return q
  }
  await assert.rejects(SPS.hayBombeoSinProgramar(sb), (e) => e.code === "57014")
  await assert.rejects(SPS.hayPreciosItemsSinProgramar(sb), (e) => e.code === "57014")
  await assert.rejects(SPS.datosSinProgramar(sb, ["np-1"]), (e) => e.code === "57014")
  sb.from = from
  assert.equal(await SPS.hayBombeoSinProgramar(sb), true)
})

// ── NP sin programar: precio a mano por renglón (docs/specs/2026-12-09-np-sp-precio-items.md, pruebas 8 a 14) ──
const FIBRA_ART = { codigo: 10099016, nombre: "MACRO FIBRA", codigo_sistema: 1000099016 }
/** Con las llaves del bombeo y de la fibra y la lista activa de la copia (10248) con precio del bombeo y de la fibra. */
const tablasPI = (extra = {}) => {
  const t = tablasSPB({ zomatik_listas: listasCopia.zomatik_listas, ...extra })
  Object.assign(t.zomatik_np_config[0], { fibra_activo: true, fibra_articulo: 10099016 })
  t.zomatik_articulos.push(FIBRA_ART)
  t.zomatik_lista_precios = [
    ...t.zomatik_lista_precios,
    { lista_codigo: 10248, articulo_codigo: 10099003, precio: 9000 },
    { lista_codigo: 10248, articulo_codigo: 10099001, precio: 500000 },
    { lista_codigo: 10248, articulo_codigo: 10099004, precio: 450000 },
    { lista_codigo: 10248, articulo_codigo: 10099016, precio: 25000 },
  ]
  return t
}
const DATOS_PI = { ...BOMBA_SP, fiber_kg_per_m3: "2" }
const ITEMS = { bombeo_m3: 9500, bomba: 500000, fibra_kg: 27000 }
const crearPI = (sb, extra = {}) => SPS.crearSinProgramar({ sb, datos: datosSP({ ...DATOS_PI, ...(extra.datos || {}) }), id: ID_SP, usuario: "Juan Oreguy", usuarioId: "u-juan", puedePrecio: extra.puedePrecio ?? true, preciosItems: extra.items ?? ITEMS, descarte: null })
const preciosFila = (sb) => { const f = sb.db.zomatik_np_sin_programar[0]; return [f.precio_bombeo_m3 ?? null, f.precio_bomba ?? null, f.precio_fibra_kg ?? null] }

test("PI 8. crear con «Precio en la NP»: la función recibe los tres; el igual a la lista queda vacío; Actividad con la lista y lo puesto", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasPI())
  const r = await crearPI(sb)
  assert.equal(r.estado, "ok", r.error)
  assert.deepEqual(preciosFila(sb), [9500, null, 27000]) // la bomba pluma es la de la lista
  const act = sb.db.activity_log.find((x) => x.details.Precios)
  assert.equal(act.details.Precios, "m³ bombeados $ 9.500/m³ (lista $ 9.000) · fibra $ 27.000/kg (lista $ 25.000)")
})

test("PI 9. crear sin «Precio en la NP» con precios en el cuerpo: los tres vacíos", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasPI())
  assert.equal((await crearPI(sb, { puedePrecio: false })).estado, "ok")
  assert.deepEqual(preciosFila(sb), [null, null, null])
})

test("PI 10. D8: solo se guarda el precio de lo que va a la NP (directo, la trae el cliente, llave apagada, sin fibra, NP de proyecto)", async () => {
  const caso = async (datos, cambiar) => {
    SPS.olvidarSinProgramar()
    const t = tablasPI()
    cambiar?.(t)
    const sb = baseFalsa(t)
    const r = await crearPI(sb, { datos })
    assert.equal(r.estado, "ok", r.error)
    return preciosFila(sb)
  }
  assert.deepEqual(await caso({ metodo_descarga: "directo" }), [null, null, 27000])
  assert.deepEqual(await caso({ bomba_la_pone: "cliente" }), [null, null, 27000])
  assert.deepEqual(await caso({}, (t) => { t.zomatik_np_config[0].bombeo_activo = false }), [null, null, 27000])
  assert.deepEqual(await caso({ fiber_kg_per_m3: null }), [9500, null, null])
  assert.deepEqual(await caso({ tipo: "proyecto", proyecto_codigo: 576 }), [null, null, null])
  // Arrastre: la bomba también va a mano
  assert.deepEqual(await caso({ bomba_tipo: "arrastre" }), [9500, 500000, 27000])
})

test("PI 11. D5: sin las columnas de los precios por renglón, con precios de renglón no se genera nada; sin ellos, como hoy", async () => {
  const sinColumnas = (sb) => {
    const from = sb.from
    sb.from = (t) => {
      const q = from(t)
      if (t !== "zomatik_np_sin_programar") return q
      const select = q.select.bind(q)
      q.select = (c) => (/precio_bomba/.test(String(c)) ? { limit() { return this }, eq() { return this }, maybeSingle() { return this }, then: (ok) => Promise.resolve({ data: null, error: { code: "42703", message: "column zomatik_np_sin_programar.precio_bomba does not exist" } }).then(ok) } : select(c))
      return q
    }
    return sb
  }
  SPS.olvidarSinProgramar()
  let sb = sinColumnas(baseFalsa(tablasPI()))
  const r = await crearPI(sb)
  assert.deepEqual(r, { estado: "sin_migracion_precios", error: "Falta la migración de precios por renglón: no se generó la NP." })
  assert.equal(sb.db.zomatik_np.length, 0)
  SPS.olvidarSinProgramar()
  sb = sinColumnas(baseFalsa(tablasPI()))
  assert.equal((await crearPI(sb, { items: { bomba: null } })).estado, "ok")
  assert.equal("precio_bomba" in sb.db.zomatik_np_sin_programar[0], false) // no se manda la columna
  // Y el robot lee la lista (42703 → sin precios por renglón)
  assert.equal(await PS.preciosItemsDeNp(sb, sb.db.zomatik_np[0]), null)
})

test("PI 12. los datos públicos de la NP sin programar no traen precios por renglón", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasPI())
  await crearPI(sb)
  okSP(sb)
  assert.doesNotMatch(JSON.stringify([...(await SPS.datosSinProgramar(sb, [ID_SP])).values()]), /precio|9500|27000/)
  assert.doesNotMatch(JSON.stringify(await S.npsConSaldo({ sb, clientId: CLI_SP, formulaId: FOR_SP })), /precio|9500|27000/)
  assert.doesNotMatch(JSON.stringify(await SPS.npsSinProgramar({ sb })), /precio|9500|27000/)
})

test("PI 13. «Generar otra» copia los tres precios por renglón", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasPI())
  await crearPI(sb)
  Object.assign(sb.db.zomatik_np[0], { estado: "revisar", mensaje: "No se pudo confirmar" })
  assert.equal((await S.revisarNp(ID_SP, "otra", "Bautista Caputo", sb, "u-bauti")).ok, true)
  const nueva = sb.db.zomatik_np_sin_programar.find((x) => x.np_id !== ID_SP)
  assert.deepEqual([nueva.precio_bombeo_m3, nueva.precio_bomba, nueva.precio_fibra_kg], [9500, null, 27000])
})

test("PI 14. el robot genera la NP sin programar con los precios a mano: el Grabar lleva el de m³ bombeados; la pluma, la lista", async () => {
  SPS.olvidarSinProgramar()
  const sb = baseFalsa(tablasPI())
  await crearPI(sb, { datos: { fiber_kg_per_m3: null } })
  assert.equal(await PS.preciosItemsDeNp(sb, { ...sb.db.zomatik_np[0], tipo: "proyecto" }), null)
  assert.deepEqual(await PS.preciosItemsDeNp(sb, sb.db.zomatik_np[0]), { bombeo_m3: 9500, bomba: null, fibra_kg: null })
  const nav = navNpConServicios(N.marcaSinProgramar(ID_SP))
  const { dep } = depFalsas(nav)
  dep.autorizar = async () => ({ estado: "autorizada", mensaje: null })
  await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
  const np = sb.db.zomatik_np.find((x) => x.id === ID_SP)
  assert.equal(np.estado, "ok", np.mensaje)
  const campo = (n) => nav.estado.cuerpo.match(new RegExp(`name="${n}"\\r\\n\\r\\n([^\\r]*)\\r\\n`))?.[1]
  assert.equal(campo("costo5350001"), "9500")
  assert.equal(campo("costo5350003"), "500000")
  assert.ok(sb.db.activity_log.some((x) => /m³ bombeados \(\$ 9\.500\/m³, puesto a mano\) \+ 1 bomba pluma \(\$ 500\.000, de la lista\)/.test(x.details.Bombeo || "")))
})

// ── Pedido: precio a mano por renglón (docs/specs/2026-12-11-pedido-precio-items.md, pruebas 5 a 12 y robot) ──
/** Lista activa de la copia 10248 con el hormigón, los m³ bombeados, la bomba de arrastre y la fibra. La pluma NO está. */
const PRECIOS_PP = [
  { lista_codigo: 10248, articulo_codigo: 10090020, precio: 176500 },
  { lista_codigo: 10248, articulo_codigo: 10099003, precio: 9000 },
  { lista_codigo: 10248, articulo_codigo: 10099004, precio: 450000 },
  { lista_codigo: 10248, articulo_codigo: 10099016, precio: 25000 },
]
/** Pedido de 40 m³ con bomba pluma de Rebucret y 3 kg/m³ de fibra; llaves del bombeo (con pluma) y de la fibra prendidas. */
const tablasPP = (pedido = {}, extra = {}) => {
  const t = tablasBombeo({ fiber_kg_per_m3: 3, ...pedido }, { zomatik_listas: listasCopia.zomatik_listas, zomatik_lista_precios: PRECIOS_PP, zomatik_np_precio: [], ...extra })
  Object.assign(t.zomatik_np_config[0], { fibra_activo: true, fibra_articulo: 10099016 })
  t.zomatik_articulos.push(FIBRA_ART)
  return t
}
const ITEMS_PP = { bombeo_m3: 9500, bomba: 500000, bomba_tipo: "pluma", fibra_kg: 25000 }
const filaPP = (extra = {}) => ({ scheduled_dispatch_id: PED, precio_m3: null, origen: null, formula_id: null, lista_codigo: null, precio_lista_m3: null, proyecto_precio_m3: null, precio_bombeo_m3: 9500, precio_bomba: 500000, precio_bomba_tipo: "pluma", precio_fibra_kg: 27000, ...extra })
const itemsFila = (sb) => { const f = filaPrecioDe(sb); return f && [f.precio_bombeo_m3, f.precio_bomba, f.precio_bomba_tipo, f.precio_fibra_kg] }
/** La base sin la migración 202612111200: leer las columnas nuevas da 42703 y la función no existe (como PostgREST). */
const sinColumnasPrecioPedido = (sb) => {
  const from = sb.from
  sb.from = (t) => {
    const q = from(t)
    if (t !== "zomatik_np_precio") return q
    const select = q.select.bind(q)
    q.select = (c) => (/precio_bomba/.test(String(c)) ? { limit() { return this }, eq() { return this }, maybeSingle() { return this }, then: (ok) => Promise.resolve({ data: null, error: { code: "42703", message: "column zomatik_np_precio.precio_bomba does not exist" } }).then(ok) } : select(c))
    return q
  }
  const rpc = sb.rpc
  sb.rpc = async (n, a) => (n === "zomatik_np_precio_items_guardar" ? { data: null, error: { code: "PGRST202", message: "Could not find the function public.zomatik_np_precio_items_guardar" } } : rpc(n, a))
  return sb
}

test("PP5. sincronizar con «Precio en la NP»: se guardan antes de crear la NP, solo lo que va (D7), el igual a la lista vacío; Actividad con lista → puesto", async () => {
  const sb = baseFalsa(tablasPP())
  // la NP del pedido se crea DESPUÉS de guardar los precios (D9)
  const rpc = sb.rpc
  let filaAlCrear = null
  sb.rpc = async (n, a) => { if (n === "zomatik_np_crear_con_uso") filaAlCrear = itemsFila(sb); return rpc(n, a) }
  const r = await S.sincronizarPedido(PED, "Juan Oreguy", { tipo: "nueva" }, sb, { usuario: GER, preciosItems: ITEMS_PP })
  assert.equal(r.creadas, 1)
  assert.deepEqual(filaAlCrear, [9500, 500000, "pluma", null])
  assert.deepEqual(sb.llamadasItems, [{ bombeo_m3: 9500, bomba: 500000, bomba_tipo: "pluma", fibra_kg: null }])
  const f = filaPrecioDe(sb)
  assert.deepEqual([f.precio_m3, f.origen, f.formula_id], [null, null, null], "el hormigón no se toca")
  assert.deepEqual(actividadPrecio(sb), ["Precios de la NP: m³ bombeados $ 9.500/m³ (lista $ 9.000) · bomba pluma $ 500.000 c/u (no está en la lista)"])
  // vaciar un renglón: vuelve a la lista (ausentes no se tocan)
  await S.sincronizarPedido(PED, "Juan Oreguy", null, sb, { usuario: GER, preciosItems: { bombeo_m3: null } })
  assert.deepEqual(itemsFila(sb), [null, 500000, "pluma", null])
  assert.equal(actividadPrecio(sb).at(-1), "Precios de la NP: m³ bombeados vuelve a la lista")
  // D7: lo que no va a la NP queda vacío aunque venga
  const caso = async (pedido, cambiar, items = { bombeo_m3: 9500, bomba: 480000, bomba_tipo: pedido.bomba_tipo || "pluma", fibra_kg: 27000 }) => {
    const t = tablasPP(pedido)
    cambiar?.(t)
    const s2 = baseFalsa(t)
    await S.sincronizarPedido(PED, "Juan Oreguy", { tipo: "nueva" }, s2, { usuario: GER, preciosItems: items })
    return s2.llamadasItems[0]
  }
  assert.deepEqual(await caso({ metodo_descarga: "directo" }), { bombeo_m3: null, bomba: null, bomba_tipo: null, fibra_kg: 27000 })
  assert.deepEqual(await caso({ bomba_la_pone: "cliente" }), { bombeo_m3: null, bomba: null, bomba_tipo: null, fibra_kg: 27000 })
  assert.deepEqual(await caso({}, (t) => { t.zomatik_np_config[0].bombeo_activo = false }), { bombeo_m3: null, bomba: null, bomba_tipo: null, fibra_kg: 27000 })
  assert.deepEqual(await caso({}, (t) => { t.zomatik_np_config[0].bomba_pluma_articulo = null }), { bombeo_m3: null, bomba: null, bomba_tipo: null, fibra_kg: 27000 }, "pluma sin artículo")
  assert.deepEqual(await caso({ fiber_kg_per_m3: null }), { bombeo_m3: 9500, bomba: 480000, bomba_tipo: "pluma", fibra_kg: null })
  assert.deepEqual(await caso({ bomba_tipo: "arrastre" }), { bombeo_m3: 9500, bomba: 480000, bomba_tipo: "arrastre", fibra_kg: 27000 })
  // la bomba tipeada para la otra (el pedido guardado dice otra): no se toca
  assert.deepEqual(await caso({ bomba_tipo: "arrastre" }, null, { bomba: 480000, bomba_tipo: "pluma" }), undefined)
})

test("PP6. sin «Precio en la NP» (Titan) o sin poder ajustar el pedido, con precios en el cuerpo: la función no se llama y el pedido se sincroniza", async () => {
  const sb = baseFalsa(tablasPP())
  const r = await S.sincronizarPedido(PED, "Titan Concretus", { tipo: "nueva" }, sb, { usuario: TITAN, preciosItems: ITEMS_PP })
  assert.equal(r.creadas, 1)
  const felipe = { name: "Felipe", tipo: "operario", permisos: { programacion: { ver: true, cargar: true }, precios_np: { editar: true } } }
  await S.sincronizarPedido(PED, "Felipe", null, sb, { usuario: felipe, preciosItems: ITEMS_PP })
  assert.deepEqual(sb.llamadasItems, [])
  assert.equal(filaPrecioDe(sb), null)
  // y la ruta, sin el permiso, ni los lee
  assert.deepEqual(N.preciosItemsDelCuerpo({ precios_items: ITEMS_PP }, false), {})
})

test("PP7. D3: una NP nueva del pedido ok (también de otra fórmula) o cortada en Grabar → bloqueado, sin cambio, aviso sin montos", async () => {
  // (2026-12-15, D5: el bombeo se bloquea solo si la NP tiene el bombeo del sistema; acá lo tiene)
  for (const x of [{ estado: "ok", numero: "NP 0001-00001176" }, { estado: "ok", numero: "NP 0001-00001176", formula_id: "f-otra" }, { estado: "pendiente", paso: "grabar_cortado" }]) {
    const sb = baseFalsa(tablasPP({}, { zomatik_np: [npPendiente({ m3: 40, bombeo_m3: 40, bomba_pluma_unidades: 1, ...x })], zomatik_np_precio: [filaPP()] }))
    const r = await S.sincronizarPedido(PED, "Juan Oreguy", null, sb, { usuario: GER, preciosItems: { bombeo_m3: 8000 } })
    assert.deepEqual(itemsFila(sb), [9500, 500000, "pluma", 27000], JSON.stringify(x))
    assert.ok(r.avisos.includes(N.MSJ_PRECIO_BLOQUEADO), JSON.stringify(x))
    assert.ok(!r.avisos.some((a) => /\$|\d{3}\.\d{3}|9500|8000/.test(a)), "avisos sin montos")
    assert.ok(actividadPrecio(sb).includes("No se cambió el precio de m³ bombeados: ya está en la NP"), JSON.stringify(actividadPrecio(sb)))
    // la pantalla lo ve bloqueado
    const info = await PS.precioParaPedido({ formulaId: "f1", remito: "R", pedidoId: PED }, sb)
    assert.equal(info.items.bloqueado, true)
  }
  // el hormigón sigue por fórmula: con la NP de otra fórmula, el del pedido no está bloqueado
  const sb = baseFalsa(tablasPP({}, { zomatik_np: [npPendiente({ m3: 40, estado: "ok", numero: "NP 0001-00001176", formula_id: "f-otra", bombeo_m3: 40, bomba_pluma_unidades: 1 })] }))
  const info = await PS.precioParaPedido({ formulaId: "f1", remito: "R", pedidoId: PED }, sb)
  assert.deepEqual([info.bloqueado, info.items.bloqueado], [false, true])
})

test("PP8. NP en error sin grabar: los precios se guardan y el robot los lee en el reintento", async () => {
  const sb = baseFalsa(tablasPP({}, { zomatik_np: [npPendiente({ m3: 40, estado: "error", paso: "lista", mensaje: N.msjSinPrecio("BOMBA PLUMA") })] }))
  await S.sincronizarPedido(PED, "Juan Oreguy", null, sb, { usuario: GER, preciosItems: { bombeo_m3: 9500, bomba: 500000, bomba_tipo: "pluma" } })
  assert.deepEqual(itemsFila(sb), [9500, 500000, "pluma", null])
  assert.deepEqual(await PS.preciosItemsDeNp(sb, sb.db.zomatik_np[0]), { bombeo_m3: 9500, bomba: 500000, bomba_tipo: "pluma", fibra_kg: null })
  // lo que ve la pantalla al volver a abrir el pedido
  const info = await PS.precioParaPedido({ formulaId: "f1", remito: "R", pedidoId: PED }, sb)
  assert.equal(info.preciosItems, true)
  assert.deepEqual(info.items, { bombeo_m3: 9500, bomba: 500000, bomba_tipo: "pluma", fibra_kg: null, bloqueado: false, bloqueados: { bombeo_m3: false, bomba: false, fibra_kg: false } })
})

test("PP9. D5: cambio de fórmula → el hormigón a la lista, los renglones quedan. D6: proyecto sin tope (como «Usar NP con saldo») → los renglones a la lista", async () => {
  let sb = baseFalsa(tablasPP({}, { zomatik_np_precio: [filaPP({ precio_m3: 170000, origen: "manual", formula_id: "f-vieja", lista_codigo: 10248, precio_lista_m3: 176500 })] }))
  await S.sincronizarPedido(PED, "Titan Concretus", { tipo: "nueva" }, sb, { usuario: TITAN })
  assert.equal(filaPrecioDe(sb).precio_m3, null)
  assert.deepEqual(itemsFila(sb), [9500, 500000, "pluma", 27000])
  // D6, pase quien pase
  sb = baseFalsa(tablasPP({}, { zomatik_np_precio: [filaPP()] }))
  await S.sincronizarPedido(PED, "Titan Concretus", { tipo: "proyecto", proyecto_codigo: 576 }, sb, { usuario: TITAN })
  assert.deepEqual(itemsFila(sb), [null, null, null, null])
  assert.equal(actividadPrecio(sb).at(-1), "Precios de la NP: m³ bombeados vuelve a la lista · bomba pluma vuelve a la lista · fibra vuelve a la lista")
  // con tope, quedan (el resto va a una NP nueva)
  sb = baseFalsa(tablasPP({}, { zomatik_np_precio: [filaPP()] }))
  await S.sincronizarPedido(PED, "Titan Concretus", { tipo: "proyecto", proyecto_codigo: 576, tope_m3: 5 }, sb, { usuario: TITAN })
  assert.deepEqual(itemsFila(sb), [9500, 500000, "pluma", 27000])
  // ya salió una NP nueva del pedido: no se tocan (ni se anota)
  sb = baseFalsa(tablasPP({}, { zomatik_np: [npPendiente({ m3: 40, estado: "ok", numero: "NP 0001-00001176" })], zomatik_np_precio: [filaPP()] }))
  await S.sincronizarPedido(PED, "Juan Oreguy", { tipo: "proyecto", proyecto_codigo: 576 }, sb, { usuario: GER })
  assert.deepEqual(itemsFila(sb), [9500, 500000, "pluma", 27000])
  assert.deepEqual(sb.llamadasItems, [])
})

test("PP10. el robot: la primera NP y la adicional (n = 2) toman los precios del pedido; la de proyecto no; la bomba guardada para arrastre no va a la pluma", async () => {
  const correr = async (t, marca) => {
    const sb = baseFalsa(t)
    const nav = navNpConServicios(marca)
    const { dep } = depFalsas(nav)
    dep.autorizar = async () => ({ estado: "autorizada", mensaje: null })
    await S.procesarNp({ usuario: "test", inicio: Date.now(), sb, dep })
    const campo = (n) => nav.estado.cuerpo?.match(new RegExp(`name="${n}"\\r\\n\\r\\n([^\\r]*)\\r\\n`))?.[1]
    return { sb, campo }
  }
  // Primera NP: m³ bombeados y pluma a mano, sin precio en la lista → graba y controla (no queda en error)
  let { sb, campo } = await correr(tablasPP({ fiber_kg_per_m3: null }, { zomatik_np: [npPendiente({ m3: 40 })], zomatik_np_precio: [filaPP({ precio_fibra_kg: null })] }), N.marcaNp(PED, 1))
  let np = sb.db.zomatik_np[0]
  assert.equal(np.estado, "ok", np.mensaje)
  assert.equal(campo("costo5350001"), "9500")
  assert.equal(campo("costo5350003"), "500000")
  assert.ok(sb.db.activity_log.some((x) => /m³ bombeados \(\$ 9\.500\/m³, puesto a mano\) \+ 1 bomba pluma \(\$ 500\.000, puesto a mano\)/.test(x.details.Bombeo || "")))
  // Adicional (n = 2): los mismos precios del pedido (D4)
  ;({ sb, campo } = await correr(tablasPP({ fiber_kg_per_m3: null }, {
    zomatik_np: [npOk({ m3: 30, estado: "ok", paso: "autorizada", bombeo_m3: 30, bomba_pluma_unidades: 0 }), npPendiente({ id: "np-2", n: 2, marca: N.marcaNp(PED, 2), es_adicional: true, m3: 10 })],
    zomatik_np_precio: [filaPP({ precio_fibra_kg: null })],
  }), N.marcaNp(PED, 2)))
  np = sb.db.zomatik_np.find((x) => x.id === "np-2")
  assert.equal(np.estado, "ok", np.mensaje)
  assert.equal(campo("costo5350001"), "9500")
  // NP de proyecto: sin precios a mano
  assert.equal(await PS.preciosItemsDeNp(sb, { ...np, tipo: "proyecto" }), null)
  // la bomba guardada para arrastre y el pedido ahora es con pluma: los m³ bombeados a mano, la pluma sin precio (no está en la lista)
  ;({ sb, campo } = await correr(tablasPP({ fiber_kg_per_m3: null }, { zomatik_np: [npPendiente({ m3: 40 })], zomatik_np_precio: [filaPP({ precio_bomba: 450000, precio_bomba_tipo: "arrastre", precio_fibra_kg: null })] }), N.marcaNp(PED, 1)))
  assert.deepEqual(await PS.preciosItemsDeNp(sb, sb.db.zomatik_np[0]), { bombeo_m3: 9500, bomba: 450000, bomba_tipo: "arrastre", fibra_kg: null })
  np = sb.db.zomatik_np[0]
  assert.notEqual(np.estado, "ok")
  assert.match(np.mensaje, /BOMBA PLUMA/)
  assert.equal(campo("costo5350003"), undefined, "no se grabó")
})

test("PP11. sin la migración (42703): la pantalla no tiene los renglones, el servidor no los guarda y avisa; el pedido se sincroniza igual", async () => {
  const sb = sinColumnasPrecioPedido(baseFalsa(tablasPP()))
  const info = await PS.precioParaPedido({ formulaId: "f1", remito: "R", pedidoId: PED }, sb)
  assert.equal(info.preciosItems, false)
  assert.equal("items" in info, false)
  assert.equal(info.precio_lista, 176500, "el hormigón como hoy")
  const r = await S.sincronizarPedido(PED, "Juan Oreguy", { tipo: "nueva" }, sb, { usuario: GER, preciosItems: ITEMS_PP })
  assert.equal(r.creadas, 1)
  assert.ok(r.avisos.includes(N.MSJ_SIN_MIGRACION_ITEMS_PEDIDO))
  assert.deepEqual(sb.llamadasItems, [])
  // el robot lee la lista
  assert.equal(await PS.preciosItemsDeNp(sb, sb.db.zomatik_np[0]), null)
  // y el precio por m³ se guarda como siempre
  await S.sincronizarPedido(PED, "Juan Oreguy", null, sb, { usuario: GER, precio: 170000, preciosItems: { bombeo_m3: 9500 } })
  assert.equal(filaPrecioDe(sb).precio_m3, 170000)
})

test("PP12. ningún monto en lo que lee todo Programación: respuesta de sincronizar, zomatik_np, estadoPedidos", async () => {
  const sb = baseFalsa(tablasPP())
  const r = await S.sincronizarPedido(PED, "Juan Oreguy", { tipo: "nueva" }, sb, { usuario: GER, preciosItems: ITEMS_PP })
  const montos = /9500|500000|9\.500|500\.000|precio/i
  assert.doesNotMatch(JSON.stringify(r), montos)
  assert.doesNotMatch(JSON.stringify(sb.db.zomatik_np), montos)
  assert.doesNotMatch(JSON.stringify(sb.db.scheduled_dispatches), montos)
  assert.doesNotMatch(JSON.stringify(await S.estadoPedidos([PED], sb)), montos)
})

test("PP13. la base no guarda los precios por renglón (ok: false): aviso «No se guardaron los precios de la NP: …» sin montos; el pedido se sincroniza igual", async () => {
  const sb = baseFalsa(tablasPP())
  const rpc = sb.rpc
  sb.rpc = async (n, a) => (n === "zomatik_np_precio_items_guardar" ? { data: { ok: false, error: "Falta el tipo de la bomba" }, error: null } : rpc(n, a))
  const r = await S.sincronizarPedido(PED, "Juan Oreguy", { tipo: "nueva" }, sb, { usuario: GER, preciosItems: ITEMS_PP })
  assert.equal(r.creadas, 1)
  assert.ok(r.avisos.includes(N.msjPreciosItemsNoGuardados("Falta el tipo de la bomba")), JSON.stringify(r.avisos))
  assert.equal(N.msjPreciosItemsNoGuardados("Falta el tipo de la bomba"), "No se guardaron los precios de la NP: Falta el tipo de la bomba.")
  assert.ok(!r.avisos.some((a) => /\$|9500|500000/.test(a)))
  assert.equal(itemsFila(sb), null)
})

// ── Agregar el bombeo a una NP que salió sin él (docs/specs/2026-12-15-np-agregar-bombeo.md, pruebas 14 y 15) ──

test("agregar 14. guardarPreciosItems con la NP salida sin bombeo: guarda bombeo y bomba, rechaza la fibra (bloqueadas: ['fibra_kg'])", async () => {
  const sb = baseFalsa(tablasPP({}, { zomatik_np: [npPendiente({ m3: 40, estado: "ok", paso: "autorizada", numero: "NP 0001-00009001" })] }))
  const log = []
  const r = await PS.guardarPreciosItems(sb, {
    pedidoId: PED, items: { bombeo_m3: 9500, bomba: 500000, bomba_tipo: "pluma", fibra_kg: 27000 }, remito: "R", usuario: "Juan Oreguy", bombaTipo: "pluma",
    va: { bombeo_m3: true, bomba: true, fibra_kg: true }, bombeoArticulos: { m3: 10099003, bomba: 10099001 }, fibraArticulo: 10099016,
  }, async (d) => { log.push(d["Qué pasó"]) })
  assert.deepEqual([r.ok, r.bloqueado, r.cambio, r.bloqueadas], [true, true, true, ["fibra_kg"]])
  assert.deepEqual(itemsFila(sb), [9500, 500000, "pluma", null])
  assert.ok(log.includes("No se cambió el precio de fibra: ya está en la NP"), JSON.stringify(log))
  assert.ok(log.some((x) => /^Precios de la NP: m³ bombeados \$ 9\.500\/m³ .* · bomba pluma \$ 500\.000 c\/u/.test(x) && !/fibra/.test(x)), JSON.stringify(log))
  // la pantalla: el bombeo y la bomba libres, la fibra bloqueada
  const info = await PS.precioParaPedido({ formulaId: "f1", remito: "R", pedidoId: PED }, sb)
  assert.deepEqual([info.items.bloqueado, info.items.bloqueados], [false, { bombeo_m3: false, bomba: false, fibra_kg: true }])
  // con el bombeo del sistema en la NP, el de m³ queda bloqueado (y una edición en curso bloquea los dos)
  sb.db.zomatik_np[0].bombeo_m3 = 40
  const r2 = await PS.guardarPreciosItems(sb, { pedidoId: PED, items: { bombeo_m3: 9000 }, remito: "R", usuario: "Juan Oreguy", bombaTipo: "pluma", va: { bombeo_m3: true, bomba: true, fibra_kg: true }, bombeoArticulos: { m3: 10099003, bomba: 10099001 } })
  assert.deepEqual([r2.bloqueado, r2.bloqueadas], [true, ["bombeo_m3"]])
  sb.db.zomatik_np[0].bombeo_m3 = null
  sb.db.zomatik_np_ajustes = [{ id: "ed-1", scheduled_dispatch_id: PED, np_id: "np-1", origen: "pedido", estado: "generando" }]
  const r3 = await PS.guardarPreciosItems(sb, { pedidoId: PED, items: { bomba: 450000, bomba_tipo: "pluma" }, remito: "R", usuario: "Juan Oreguy", bombaTipo: "pluma", va: { bombeo_m3: true, bomba: true, fibra_kg: true }, bombeoArticulos: { m3: 10099003, bomba: 10099001 } })
  assert.deepEqual(r3.bloqueadas, ["bomba"])
  assert.deepEqual(itemsFila(sb), [9500, 500000, "pluma", null])
})

test("agregar 15. guardarBombeoNp después de agregar con un renglón del vendedor de otro artículo: ese no se guarda", async () => {
  const sb = baseFalsa(tablas(true, { zomatik_np: [npPendiente({ estado: "ok", numero: "NP 0001-00009001" })] }))
  const bombeo = [
    { clave: "bombeo_m3", codigo: 10099003, nombre: "m3 BOMBEADOS", cantNp: null, objetivo: 15, agregar: { codigoSistema: 1000099003, precio: 9500 } },
    { clave: "bomba_arrastre", codigo: 10099004, nombre: "BOMBA DE ARRASTRE", cantNp: null, objetivo: 1, agregar: { codigoSistema: 1000099004, precio: 480000 } },
  ]
  // el robot agregó los m³; la arrastre ya estaba (la cargó una persona, D8)
  const servicios = [{ clave: "bombeo_m3", cantidad: 15 }, { clave: "bomba_arrastre", cantidad: 1 }]
  const claves = S.clavesDelSistema(bombeo, ["bombeo_m3"])
  assert.deepEqual(claves, ["bombeo_m3"])
  assert.deepEqual(S.bombeoDeServicios(servicios, claves), { m3: 15 })
  await S.guardarBombeoNp(sb, "np-1", S.bombeoDeServicios(servicios, claves))
  const np = sb.db.zomatik_np[0]
  assert.deepEqual([np.bombeo_m3, np.bomba_unidades ?? null], [15, null])
  // sin `solo` (la NP nueva), como siempre: las dos
  assert.deepEqual(S.bombeoDeServicios(servicios), { m3: 15, unidades: 1 })
})

test("agregar (menor 2). sin la migración 202612151200 (la función de antes no contesta `bloqueadas`): la pantalla ve los tres bloqueados si salió una NP", async () => {
  /** La función de antes: contesta sin `bloqueadas`. */
  const funcionVieja = (x) => {
    const rpc = x.rpc
    x.rpc = async (n, a) => {
      const r = await rpc(n, a)
      if (n === "zomatik_np_precio_items_guardar" && r.data) { const { bloqueadas, ...resto } = r.data; return { ...r, data: resto } }
      return r
    }
    return x
  }
  const sb = funcionVieja(baseFalsa(tablasPP({}, { zomatik_np: [npPendiente({ m3: 40, estado: "ok", paso: "autorizada", numero: "NP 0001-00009001" })] })))
  const info = await PS.precioParaPedido({ formulaId: "f1", remito: "R", pedidoId: PED }, sb)
  assert.deepEqual([info.items.bloqueado, info.items.bloqueados], [true, { bombeo_m3: true, bomba: true, fibra_kg: true }])
  // la pregunta de la versión no cuenta como guardar ni toca la fila
  assert.deepEqual(sb.llamadasItems, [])
  assert.equal(filaPrecioDe(sb), null)
  // con la función nueva, por renglón
  const sb2 = baseFalsa(tablasPP({}, { zomatik_np: [npPendiente({ m3: 40, estado: "ok", paso: "autorizada", numero: "NP 0001-00009001" })] }))
  assert.deepEqual((await PS.precioParaPedido({ formulaId: "f1", remito: "R", pedidoId: PED }, sb2)).items.bloqueados, { bombeo_m3: false, bomba: false, fibra_kg: true })
  // ni pedido salido: nada bloqueado con ninguna de las dos
  const sb3 = funcionVieja(baseFalsa(tablasPP({}, { zomatik_np: [npPendiente({ m3: 40 })] })))
  assert.deepEqual((await PS.precioParaPedido({ formulaId: "f1", remito: "R", pedidoId: PED }, sb3)).items.bloqueados, { bombeo_m3: false, bomba: false, fibra_kg: false })
})
