#!/usr/bin/env node
// Puente FALSO: manda al sistema estados, eventos y (si la llave está prendida) reportes INVENTADOS, como si fuera el
// puente de la PC de la planta. Sirve para probar las pantallas de /carga sin la planta (spec 2026-12-17, D18 y 17.1).
//
// OJO: escribe de verdad en la base que use el sistema al que apunta (el puesto "Canning · Indumix": su estado en vivo,
// cargas con origen 'indumix', eventos y alertas). No toca Indumix, el despacho ni el stock.
// - Probalo FUERA DE HORARIO de planta: pisa el estado en vivo del puesto real mientras corre.
// - Todo lo que crea queda MARCADO: las cargas con created_by "Puente falso" y la nota "Puente falso (…)", los eventos
//   con pedido "falso-…" (el servidor lo reconoce por la instancia "falso…"). Después se borra con --limpiar.
// - Por defecto cada carga es de 0,7 m³, que no coincide con ningún despacho real: el emparejador automático no la une
//   sola a un despacho de verdad. La «Próxima carga» la elegís vos en /carga.
// Sin --si no manda (ni borra) nada: solo muestra qué haría.
//
// Uso:
//   PUENTE_CODIGO='rbp1.<puesto>.<secreto>' node scripts/puente-falso.mjs --base https://<preview> --si
// Opciones:
//   --base URL         sistema (por defecto http://localhost:3000)
//   --cada S           segundos entre envíos (por defecto 3)
//   --reposo S         segundos libre entre cargas (por defecto 40)
//   --ciclo S          segundos por ciclo (por defecto 20; la planta real tarda ~110)
//   --m3 N             m³ de cada carga (por defecto 0,7: no coincide con despachos reales)
//   --cargas N         cuántas cargas hace y termina (por defecto 3)
//   --cortar S         deja de mandar a los S segundos (para ver la señal ámbar y roja)
//   --indumix-caido    manda "Indumix no responde"
//   --contador-al fin  el contador sube al terminar (por defecto, al arrancar)
//   --textos           (modo sombra) manda en cada carga camión y remito tipeados como en Indumix (inventados: patentes
//                      «AA 90n AA», remitos 990n): una corrección del remito y, antes del fin, el camión de la carga
//                      siguiente (un corrimiento). Las fotos del modo sombra quedan con pedido "falso-sombra-…".
//   --si               mandar (o borrar) de verdad
//   --limpiar          lista lo que creó el puente falso (cargas, eventos y alertas) y, con --si, lo borra. Usa la
//                      base directo: PGCONN = POSTGRES_URL_NON_POOLING de .env.rebucret (sin imprimirla), como
//                      scripts/probar-seguridad-rls.mjs. No necesita el código del puesto.
// Si el preview está protegido: PUENTE_BYPASS=<token de "Protection Bypass" de Vercel> (va en x-vercel-protection-bypass).
// El código del puesto va por variable de entorno (no queda en el historial de la consola) o con --codigo.
import { randomBytes } from "node:crypto"
import pg from "pg"

const arg = (k, def = null) => { const i = process.argv.indexOf(k); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : def }
const flag = (k) => process.argv.includes(k)

const BASE = String(arg("--base", "http://localhost:3000")).replace(/\/+$/, "")
const CODIGO = arg("--codigo", process.env.PUENTE_CODIGO || "")
const CADA = Number(arg("--cada", 3)) * 1000
const REPOSO = Number(arg("--reposo", 40)) * 1000
const CICLO = Number(arg("--ciclo", 20)) * 1000
const M3 = Number(arg("--m3", 0.7))
const CARGAS = Number(arg("--cargas", 3))
const CORTAR = arg("--cortar") ? Number(arg("--cortar")) * 1000 : null
const CAIDO = flag("--indumix-caido")
const SUBE_AL = arg("--contador-al", "inicio") === "fin" ? "fin" : "inicio"
const TEXTOS = flag("--textos")
// Inventados (repo público): ni patentes ni remitos reales
const patenteFalsa = (n) => `AA ${String(901 + (n % 9)).padStart(3, "0")} AA`
const remitoFalso = (n) => String(9901 + n)
const SI = flag("--si")
const ORIGEN = "http://192.168.0.10"
// Las mismas marcas que lib/carga/emparejar-servidor.ts (USUARIO_FALSO, NOTA_FALSO, PREFIJO_FALSO)
const USUARIO_FALSO = "Puente falso"
const NOTA_FALSO = "Puente falso (scripts/puente-falso.mjs): prueba, se borra con --limpiar"
const PREFIJO_FALSO = "falso-"

if (flag("--limpiar")) {
  await limpiar()
  process.exit(0)
}

/** Lista (y con --si borra) SOLO lo que creó el puente falso. Todo en una transacción. */
async function limpiar() {
  if (!process.env.PGCONN) { console.error("Falta PGCONN (POSTGRES_URL_NON_POOLING de .env.rebucret)."); process.exit(1) }
  const cli = new pg.Client({ connectionString: process.env.PGCONN.replace(/[?&]sslmode=[^&]*/, ""), ssl: { rejectUnauthorized: false } })
  await cli.connect()
  try {
    await cli.query("BEGIN")
    const cargas = (await cli.query("SELECT id, contador_planta, created_at, dispatch_id FROM public.cargas WHERE created_by = $1 OR nota = $2 ORDER BY created_at", [USUARIO_FALSO, NOTA_FALSO])).rows
    const ids = cargas.map((c) => c.id)
    const eventos = (await cli.query("SELECT count(*)::int AS n FROM public.cargas_eventos WHERE pedido LIKE $1 OR carga_id = ANY($2::uuid[])", [PREFIJO_FALSO + "%", ids])).rows[0].n
    const alertas = (await cli.query("SELECT count(*)::int AS n FROM public.alertas_carga WHERE carga_id = ANY($1::uuid[])", [ids])).rows[0].n
    const fotos = (await cli.query("SELECT count(*)::int AS n FROM public.cargas_eventos WHERE pedido LIKE $1", [PREFIJO_FALSO + "sombra-%"])).rows[0].n
    console.log(`Cargas del puente falso: ${cargas.length}`)
    for (const c of cargas) console.log(`  N° ${c.contador_planta ?? "—"} · ${new Date(c.created_at).toLocaleString("es-AR")}${c.dispatch_id ? " · unida a un despacho (se borra solo la carga)" : ""}`)
    console.log(`Eventos: ${eventos} (fotos del modo sombra: ${fotos}) · Alertas: ${alertas}`)
    if (!SI) { await cli.query("ROLLBACK"); console.log("Sin --si no se borró nada."); return }
    await cli.query("DELETE FROM public.alertas_carga WHERE carga_id = ANY($1::uuid[])", [ids])
    await cli.query("DELETE FROM public.cargas_eventos WHERE pedido LIKE $1 OR carga_id = ANY($2::uuid[])", [PREFIJO_FALSO + "%", ids])
    await cli.query("DELETE FROM public.cargas WHERE id = ANY($1::uuid[])", [ids]) // materiales y agua extra se van en cascada
    await cli.query("COMMIT")
    console.log("Borrado.")
  } catch (e) {
    await cli.query("ROLLBACK").catch(() => {})
    throw e
  } finally {
    await cli.end()
  }
}

console.log("Puente falso: probalo FUERA DE HORARIO de planta (pisa el estado en vivo del puesto real). Al terminar: --limpiar.")

if (!/^rbp1\.[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/.test(CODIGO)) {
  console.error("Falta el código del puesto (PUENTE_CODIGO o --codigo). Se genera en /carga › Recetas de la planta › Puente de la planta.")
  process.exit(1)
}

const id = () => randomBytes(16).toString("hex")
const INSTANCIA = "falso" + randomBytes(5).toString("hex")
const ciclos = Math.max(1, Math.ceil(M3 / 2))
let contador = 100 + Math.floor(Math.random() * 50)
let eventos = []
const t0 = Date.now()

function valores(estado) {
  return {
    "@GV.nReceta": "1", "@GV.Registro.m3Carga": String(M3), "@GV.Cliente": "Cliente", "@GV.Camion": "Camion", "@GV.Observacion": "Observacion",
    "@GV.Registro.NCiclo": String(ciclos), "@GV.Registro.NaCiclo": String(estado.ciclo), "@GV.Registro.m3Ciclo": String(M3 / ciclos),
    "Receta.Proceso": estado.cargando ? "Descarga" : "Fin", "@GV.PB_INICIO": "0", "@GV.PB_PARADA": "0", "@GV.PB_SUSPENCION": "0", "@GV.Cont_Ciclo": String(contador),
  }
}

async function pedir(ruta, metodo, cuerpo) {
  const headers = { Origin: ORIGEN, Authorization: `Bearer ${CODIGO}` }
  if (cuerpo) headers["Content-Type"] = "application/json"
  if (process.env.PUENTE_BYPASS) headers["x-vercel-protection-bypass"] = process.env.PUENTE_BYPASS
  if (!SI) { console.log(`(sin --si) ${metodo} ${ruta}`, cuerpo ? JSON.stringify(cuerpo).slice(0, 300) : ""); return { status: 0, json: {} } }
  const r = await fetch(BASE + ruta, { method: metodo, headers, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
  const json = await r.json().catch(() => ({}))
  return { status: r.status, json }
}

const espera = (ms) => new Promise((ok) => setTimeout(ok, ms))
const ev = (tipo, extra = {}) => eventos.push({ id: id(), tipo, at_pc: new Date().toISOString(), contador: contador, fin_estimado: false, datos: {}, ...extra })

async function enviar(estado) {
  if (CORTAR != null && Date.now() - t0 > CORTAR) return
  const lote = eventos.slice(0, 10)
  const cuerpo = {
    v: 1, version: 1, instancia: INSTANCIA, pc_at: new Date().toISOString(), indumix_ok: !CAIDO, indumix_error: CAIDO ? "Indumix respondió 503 (puente falso)" : null,
    valores: CAIDO ? {} : valores(estado), actividad: CAIDO ? "desconocido" : estado.cargando ? "cargando" : "libre", carga_abierta: estado.cargando ? contador : null,
    por_subir: eventos.length, eventos: lote,
  }
  const r = await pedir("/api/carga/puente/estado", "POST", cuerpo)
  if (r.status === 200 || !SI) { eventos = eventos.slice(lote.length); if (lote.length) console.log(new Date().toLocaleTimeString("es-AR"), "eventos:", lote.map((e) => `${e.tipo} ${e.contador ?? ""}`).join(", "), SI ? JSON.stringify(r.json.eventos) : "") }
  else console.log(new Date().toLocaleTimeString("es-AR"), "estado →", r.status, r.json?.error || "")
}

async function quieto(ms, estado) {
  const fin = Date.now() + ms
  while (Date.now() < fin) { await enviar(estado); await espera(CADA) }
}

const cfg = await pedir("/api/carga/puente/config", "GET")
console.log("config:", cfg.status, SI ? JSON.stringify({ puesto: cfg.json.puesto, lee_reportes: cfg.json.lee_reportes, contador_sube_al: cfg.json.contador_sube_al }) : "")
if (SI && cfg.status !== 200) process.exit(1)
ev("puente_arranco", { contador: null, datos: { modo: "falso", version: 1 } })
await quieto(REPOSO, { cargando: false, ciclo: ciclos })
for (let n = 0; n < CARGAS; n++) {
  // Con --textos: la carga arranca con el camión que el plantista ya había tipeado (el de la anterior lo corrió)
  const camionInicial = TEXTOS && n > 0 ? patenteFalsa(n) : null
  const datos = { receta: 1, m3: M3, ciclos, m3_ciclo: M3 / ciclos, cliente: null, camion: camionInicial, observacion: null }
  if (SUBE_AL === "inicio") { contador++; ev("carga_nueva", { datos }) }
  console.log(`Carga N° ${SUBE_AL === "inicio" ? contador : contador + 1} · ${M3} m³ en ${ciclos} ciclos${TEXTOS ? ` · ${patenteFalsa(n)} · remito ${remitoFalso(n)}` : ""}`)
  let txt = { camion: camionInicial, observacion: null }
  const tipear = (cambios) => { txt = { ...txt, ...cambios }; if (SUBE_AL === "inicio") ev("datos_carga", { datos: { ...txt } }) }
  for (let c = 1; c <= ciclos; c++) {
    if (TEXTOS && c === 1) {
      tipear({ camion: patenteFalsa(n) })
      tipear({ observacion: `${remitoFalso(n)}-1` }) // se equivoca…
      tipear({ observacion: remitoFalso(n) }) // …y lo corrige
    }
    await quieto(CICLO, { cargando: true, ciclo: c })
  }
  // Corrimiento: antes del fin tipea el camión de la carga siguiente
  if (TEXTOS && n + 1 < CARGAS) tipear({ camion: patenteFalsa(n + 1) })
  if (SUBE_AL === "fin") { contador++; ev("carga_terminada", { datos }) }
  else ev("fin_sospechado", { fin_estimado: true, datos: { por: "ciclos", ...(TEXTOS ? txt : {}) } })
  await quieto(REPOSO, { cargando: false, ciclo: ciclos })
}
if (cfg.json?.lee_reportes) console.log("La llave de reportes está prendida: el puente falso no manda reportes (eso se prueba con la planta).")
console.log("Listo. Cortá el puente falso para ver «Sin señal de la planta» a los 60 s.")
