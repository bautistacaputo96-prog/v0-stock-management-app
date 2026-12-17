// Avisos dentro del sistema (campanita, 17/12/2026). Sin base ni red: una base SIMULADA en memoria y controles estáticos
// sobre la ruta y la migración. Nombres de usuario: los que ya están en el código; ids inventados.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as AV from "../avisos-servidor.ts"

const RAIZ = new URL("../../", import.meta.url)
const leer = (p) => readFileSync(new URL(p, RAIZ), "utf8")

function base(tablas = {}, o = {}) {
  const db = JSON.parse(JSON.stringify(tablas))
  let n = 0
  class Q {
    constructor(t) { this.t = t; this.f = []; this.op = "select"; this.vals = null }
    select() { return this }
    eq(c, v) { this.f.push((r) => r[c] === v); return this }
    is(c, v) { this.f.push((r) => (r[c] ?? null) === v); return this }
    not(c, op, v) { this.f.push((r) => (r[c] ?? null) !== v); return this }
    order() { return this }
    limit(x) { this.lim = x; return this }
    insert(v) { this.op = "insert"; this.vals = v; return this }
    update(v) { this.op = "update"; this.vals = v; return this }
    then(ok, mal) { return Promise.resolve(this.correr()).then(ok, mal) }
    correr() {
      if (o.sinTabla?.includes(this.t)) return { data: null, error: { code: "PGRST205", message: `Could not find the table 'public.${this.t}' in the schema cache` } }
      const filas = (db[this.t] ||= [])
      const pasa = (r) => this.f.every((f) => f(r))
      if (this.op === "insert") {
        for (const v of [].concat(this.vals)) filas.push({ id: `${this.t}-${++n}`, creado_at: new Date(Date.UTC(2026, 11, 17, 13, 0, n)).toISOString(), leido_at: null, ...v })
        return { data: null, error: null }
      }
      if (this.op === "update") {
        const t = filas.filter(pasa)
        for (const r of t) Object.assign(r, this.vals)
        return { data: t.map((r) => ({ id: r.id })), error: null }
      }
      let r = filas.filter(pasa).map((x) => ({ ...x }))
      if (this.lim != null) r = r.slice(0, this.lim)
      return { data: r, error: null }
    }
  }
  return { db, from: (t) => new Q(t) }
}

const USUARIOS = [
  { id: "u-1", name: "Juan Oreguy", active: true },
  { id: "u-2", name: "felipe calvo", active: true },
  { id: "u-3", name: "Otra Persona", active: true },
  { id: "u-4", name: "Juan Oreguy", active: false },
]
const AVISO = { tipo: "prueba", titulo: "Título", texto: "Texto", link: "/carga" }

test("notificar: un aviso por usuario activo encontrado (sin mayúsculas), los que no están vuelven en sinUsuario", async () => {
  const sb = base({ app_users: USUARIOS, avisos_usuario: [] })
  const r = await AV.notificar(sb, ["Juan Oreguy", "Felipe Calvo", "Nadie Todavía"], AVISO)
  assert.equal(r.ok, true)
  assert.deepEqual(r.enviados.sort(), ["Juan Oreguy", "felipe calvo"])
  assert.deepEqual(r.sinUsuario, ["Nadie Todavía"])
  assert.deepEqual(sb.db.avisos_usuario.map((a) => a.usuario_id).sort(), ["u-1", "u-2"], "el inactivo no recibe")
  const a = sb.db.avisos_usuario[0]
  assert.equal(a.titulo, "Título")
  assert.equal(a.link, "/carga")
  assert.equal(a.datos, null)
  // lista vacía: no consulta nada
  assert.deepEqual(await AV.notificar(sb, [], AVISO), { ok: true, enviados: [], sinUsuario: [] })
})

test("notificar: sin la tabla (migración sin correr) no tira y no graba", async () => {
  const sb = base({ app_users: USUARIOS }, { sinTabla: ["avisos_usuario"] })
  const r = await AV.notificar(sb, ["Juan Oreguy"], AVISO)
  assert.equal(r.ok, false)
  assert.match(r.error, /202612171500/)
  // ni con un cliente que tira
  const roto = { from: () => { throw new Error("se cayó") } }
  const r2 = await AV.notificar(roto, ["Juan Oreguy"], AVISO)
  assert.equal(r2.ok, false)
})

test("avisosDe y marcarLeidos: solo los propios; sin la tabla, disponible false y 0", async () => {
  const sb = base({ app_users: USUARIOS, avisos_usuario: [] })
  await AV.notificar(sb, ["Juan Oreguy", "Otra Persona"], AVISO)
  await AV.notificar(sb, ["Juan Oreguy"], AVISO)
  const mio = await AV.avisosDe(sb, "u-1")
  assert.equal(mio.disponible, true)
  assert.equal(mio.noLeidos, 2)
  assert.ok(mio.avisos.every((a) => a.usuario_id === "u-1"))
  const ajeno = sb.db.avisos_usuario.find((a) => a.usuario_id === "u-3")
  assert.equal(await AV.marcarLeidos(sb, "u-1", { id: ajeno.id }), 0, "un id de otra persona no toca nada")
  assert.equal(ajeno.leido_at, null)
  assert.equal(await AV.marcarLeidos(sb, "u-1", { id: mio.avisos[0].id }), 1)
  assert.equal((await AV.avisosDe(sb, "u-1")).noLeidos, 1)
  assert.equal(await AV.marcarLeidos(sb, "u-1", { todos: true }), 1)
  assert.equal(ajeno.leido_at, null, "«todos» son solo los propios")
  assert.equal(await AV.marcarLeidos(sb, "u-1", {}), 0)
  const sin = base({}, { sinTabla: ["avisos_usuario"] })
  assert.deepEqual(await AV.avisosDe(sin, "u-1"), { disponible: false, avisos: [], noLeidos: 0 })
  assert.equal(await AV.marcarLeidos(sin, "u-1", { todos: true }), 0)
})

test("ruta /api/avisos: GET y POST exigen sesión y solo usan el usuario de la sesión; modo local no graba", () => {
  const ruta = leer("app/api/avisos/route.ts")
  const get = ruta.slice(ruta.indexOf("export async function GET"), ruta.indexOf("export async function POST"))
  const post = ruta.slice(ruta.indexOf("export async function POST"))
  for (const h of [get, post]) {
    assert.match(h, /const r = await exigirSesion\(\)\s*\n\s*if \(r\.respuesta\) return r\.respuesta/)
    assert.ok(h.indexOf("exigirSesion") < h.indexOf("sbServicio"), "la sesión se pide antes de tocar la base")
    assert.doesNotMatch(h, /usuario_id|cuerpo\??\.usuario/, "el usuario nunca sale del cuerpo")
  }
  assert.match(get, /avisosDe\(sbServicio\(\), r\.sesion\.usuario\.id\)/)
  assert.equal((post.match(/marcarLeidos\(sbServicio\(\), r\.sesion\.usuario\.id,/g) || []).length, 2)
  assert.match(post, /if \(r\.sesion\.local\) return respuestaModoLocal\(\)/)
  assert.match(post, /RE_UUID\.test\(id\)/)
  // marcarLeidos filtra siempre por la persona
  const srv = leer("lib/avisos-servidor.ts")
  const marcar = srv.slice(srv.indexOf("export async function marcarLeidos"))
  assert.match(marcar, /\.update\(\{ leido_at: [^}]+\}\)\.eq\("usuario_id", usuarioId\)/)
})

test("migración 202612171500: tabla avisos_usuario solo del servidor (RLS, sin anon/authenticated) e índice", () => {
  const sql = leer("supabase/migrations/202612171500_avisos_usuario.sql")
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.avisos_usuario/)
  assert.match(sql, /usuario_id\s+uuid NOT NULL REFERENCES public\.app_users\(id\)/)
  assert.match(sql, /ALTER TABLE public\.avisos_usuario ENABLE ROW LEVEL SECURITY/)
  assert.match(sql, /REVOKE ALL ON TABLE public\.avisos_usuario FROM PUBLIC, anon, authenticated/)
  assert.doesNotMatch(sql, /CREATE POLICY/i)
  assert.match(sql, /ON public\.avisos_usuario \(usuario_id, leido_at\)/)
  // el navegador no la toca directo
  assert.doesNotMatch(leer("components/campanita-avisos.tsx"), /\.from\(/)
})
