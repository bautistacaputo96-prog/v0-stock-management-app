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
//   --version N        versión del puente que dice ser (por defecto 1; con las opciones del v4 de abajo, 4)
// Opciones del puente v4 (spec 2026-12-23, 15.1). Mandan el estado v2, como el script v4:
//   --humedad          humedad de Indumix por árido (Arena 3 % → 5 % después de la 1ª carga): bloque «Humedad» de /carga
//                      (cargá antes en Humedad de acopios una medida de hoy para ver el aviso ámbar)
//   --alarma           una alarma activa durante la 2ª carga (Entrada I1_PE), en rojo en /carga
//   --manual           en la 1ª carga: suspensión, agua extra a mano (Caudal_Agua_Extra 0 → 12) y reanudación: «Manual»
//   --recetas          las 20 recetas (barrido) al arrancar y, después de la 1ª carga, la 13 con otro cemento (editor).
//                      Contra el SIMULADOR: «Recetas de la planta» y la alerta «La receta 13 cambió» (se llaman «FALSO …»).
//                      Contra un puesto REAL: solo avisar (no guarda versiones ni abre alertas; «Última lectura de
//                      recetas» dice «puente falso: prueba, no se guardó» y la respuesta trae habria_guardado).
//   --reporte-materiales  el reporte de cada carga al terminar, con materiales (mapa de prueba) y 20 L de agua extra
//                      en la 1ª: el detalle de la carga con agua real, agua extra y A/C. Con --textos, el reporte
//                      dice el camión y el remito de ESA carga (criterio 15.1.4: corrige el corrimiento)
// Ninguna de estas pide las llaves del puesto (el servidor reconoce la instancia «falso…»: no escribe en Indumix).
//   --si               mandar (o borrar) de verdad
//   --limpiar          lista lo que creó el puente falso (cargas, eventos, alertas, recetas) y, con --si, lo borra. Usa la
//                      base directo: PGCONN = POSTGRES_URL_NON_POOLING de .env.rebucret (sin imprimirla), como
//                      scripts/probar-seguridad-rls.mjs. No necesita el código del puesto. Si borró versiones de
//                      recetas, vuelve a comparar las recetas que quedan con las fórmulas (abre o cierra «no coincide»,
//                      como la ruta de recetas): para eso corré el script con el cargador del repo y la clave de servicio
//                      (NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY de .env.rebucret):
//                        node --experimental-strip-types --no-warnings --import ./lib/__tests__/alias.mjs \
//                          scripts/puente-falso.mjs --limpiar --si
//                      Sin eso borra igual y te dice que falta recomparar (se puede volver a correr solo eso con
//                      --recomparar).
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
const HUMEDAD = flag("--humedad"), ALARMA = flag("--alarma"), MANUAL = flag("--manual"), RECETAS = flag("--recetas"), REPORTES = flag("--reporte-materiales")
const V4 = HUMEDAD || ALARMA || MANUAL || RECETAS || REPORTES
const VERSION = Number(arg("--version", V4 ? 4 : 1))
const ORIGEN = "http://192.168.0.10"
// Las mismas marcas que lib/carga/emparejar-servidor.ts (USUARIO_FALSO, NOTA_FALSO, PREFIJO_FALSO)
const USUARIO_FALSO = "Puente falso"
const NOTA_FALSO = "Puente falso (scripts/puente-falso.mjs): prueba, se borra con --limpiar"
const PREFIJO_FALSO = "falso-"

if (flag("--limpiar")) {
  await limpiar()
  process.exit(0)
}
if (flag("--recomparar")) {
  await recomparar(arg("--puesto") ? [arg("--puesto")] : null)
  process.exit(0)
}

/**
 * Vuelve a comparar las recetas leídas con las fórmulas (sincronizarAlertasReceta, la misma función que la ruta de
 * recetas) en los puestos dados (o en todos los de Indumix). Hace falta después de borrar versiones del falso: mientras
 * existieron, eran «la receta actual» de esos números. Necesita el cargador del repo y la clave de servicio.
 */
async function recomparar(puestos) {
  const aviso = "Falta recomparar las recetas con las fórmulas: corré con el cargador del repo y la clave de servicio (ver el encabezado del script) y --recomparar."
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) { console.log(aviso); return }
  try {
    const { cargarPuestoPorId } = await import("../lib/carga/datos.ts")
    const { contextoServidor, sincronizarAlertasReceta } = await import("../lib/carga/servidor.ts")
    const { sbServicio } = await import("../lib/auth/servidor.ts")
    const sb = sbServicio()
    let ids = puestos
    if (!ids) ids = ((await sb.from("puestos_carga").select("id").eq("sistema", "indumix")).data || []).map((p) => p.id)
    for (const id of ids) {
      const p = await cargarPuestoPorId(sb, id)
      if (!p) continue
      const r = await sincronizarAlertasReceta(await contextoServidor(p), new Date().toISOString())
      console.log(`Recetas recomparadas en ${p.nombre}: ${r.abiertas} alertas «no coincide» abiertas, ${r.cerradas} cerradas.`)
    }
  } catch (e) {
    console.log(`${aviso} (${String((e && e.message) || e).slice(0, 120)})`)
  }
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
    // Las versiones de recetas que creó el falso (v4): las dice el evento recetas_leidas (pedido «falso-rl:…»)
    const rIds = [...new Set((await cli.query("SELECT detalle FROM public.cargas_eventos WHERE tipo = 'recetas_leidas' AND pedido LIKE $1", [PREFIJO_FALSO + "%"])).rows
      .flatMap((e) => (Array.isArray(e.detalle?.ids_nuevas) ? e.detalle.ids_nuevas : [])).filter((x) => /^[0-9a-f-]{36}$/.test(x)))]
    // Alertas: las de sus cargas, las de sus recetas (o que las tienen como anterior) y las de humedad del falso
    const eventos = (await cli.query("SELECT count(*)::int AS n FROM public.cargas_eventos WHERE pedido LIKE $1 OR carga_id = ANY($2::uuid[])", [PREFIJO_FALSO + "%", ids])).rows[0].n
    const alertas = (await cli.query("SELECT count(*)::int AS n FROM public.alertas_carga WHERE carga_id = ANY($1::uuid[]) OR receta_planta_id::text = ANY($2::text[]) OR (detalle->>'anterior_id') = ANY($2::text[]) OR (tipo = 'humedad' AND detalle->>'falso' = 'true')", [ids, rIds])).rows[0].n
    const fotos = (await cli.query("SELECT count(*)::int AS n FROM public.cargas_eventos WHERE pedido LIKE $1", [PREFIJO_FALSO + "sombra-%"])).rows[0].n
    console.log(`Cargas del puente falso: ${cargas.length}`)
    for (const c of cargas) console.log(`  N° ${c.contador_planta ?? "—"} · ${new Date(c.created_at).toLocaleString("es-AR")}${c.dispatch_id ? " · unida a un despacho (se borra solo la carga)" : ""}`)
    console.log(`Eventos: ${eventos} (fotos del modo sombra: ${fotos}) · Alertas: ${alertas} · Versiones de recetas: ${rIds.length}`)
    if (!SI) { await cli.query("ROLLBACK"); console.log("Sin --si no se borró nada."); return }
    const puestosRecetas = rIds.length ? (await cli.query("SELECT DISTINCT puesto_id FROM public.recetas_planta WHERE id = ANY($1::uuid[])", [rIds])).rows.map((r) => r.puesto_id) : []
    await cli.query("DELETE FROM public.alertas_carga WHERE carga_id = ANY($1::uuid[]) OR receta_planta_id::text = ANY($2::text[]) OR (detalle->>'anterior_id') = ANY($2::text[]) OR (tipo = 'humedad' AND detalle->>'falso' = 'true')", [ids, rIds])
    await cli.query("DELETE FROM public.recetas_planta WHERE id = ANY($1::uuid[])", [rIds]) // vuelve a quedar la versión anterior
    await cli.query("DELETE FROM public.cargas_eventos WHERE pedido LIKE $1 OR carga_id = ANY($2::uuid[])", [PREFIJO_FALSO + "%", ids])
    await cli.query("DELETE FROM public.cargas WHERE id = ANY($1::uuid[])", [ids]) // materiales y agua extra se van en cascada
    await cli.query("COMMIT")
    console.log("Borrado.")
    // Las versiones borradas fueron «la receta actual» mientras existieron: se vuelve a comparar con las fórmulas
    if (puestosRecetas.length) await recomparar(puestosRecetas)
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

// Lo que lee el v4 aparte del núcleo (los nombres de VARIABLES_EXTRA en lib/carga/indumix.ts)
const HUM = { arido_1: 3, arido_2: 0, arido_3: 2.5, arido_4: 0 }
let alarmaOn = false, aguaExtra = 0
function extras() {
  const x = {}
  if (HUMEDAD) Object.values(HUM).forEach((h, i) => { x[`Receta.Parametros.Humedad${i + 1}`] = String(h) })
  if (ALARMA) x["@GV.I1_PE"] = alarmaOn ? "1" : "0"
  if (MANUAL) x["@GV.Caudal_Agua_Extra"] = String(aguaExtra)
  return x
}

function valores(estado) {
  return {
    "@GV.nReceta": "1", "@GV.Registro.m3Carga": String(M3), "@GV.Cliente": "Cliente", "@GV.Camion": "Camion", "@GV.Observacion": "Observacion",
    "@GV.Registro.NCiclo": String(ciclos), "@GV.Registro.NaCiclo": String(estado.ciclo), "@GV.Registro.m3Ciclo": String(M3 / ciclos),
    "Receta.Proceso": estado.cargando ? "Descarga" : "Fin", "@GV.PB_INICIO": "0", "@GV.PB_PARADA": "0", "@GV.PB_SUSPENCION": estado.suspendida ? "1" : "0", "@GV.Cont_Ciclo": String(contador),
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
    v: VERSION >= 4 ? 2 : 1, version: VERSION, instancia: INSTANCIA, pc_at: new Date().toISOString(), indumix_ok: !CAIDO, indumix_error: CAIDO ? "Indumix respondió 503 (puente falso)" : null,
    valores: CAIDO ? {} : valores(estado), actividad: CAIDO ? "desconocido" : estado.cargando ? "cargando" : "libre", carga_abierta: estado.cargando ? contador : null,
    por_subir: eventos.length, eventos: lote,
    ...(VERSION >= 4 ? { extras: CAIDO ? {} : extras(), latencia_ms: { mediana: 120, maxima: 300 }, cuarentena: [], recetas: null } : {}),
  }
  const r = await pedir("/api/carga/puente/estado", "POST", cuerpo)
  if (r.status === 200 || !SI) { eventos = eventos.slice(lote.length); if (lote.length) console.log(new Date().toLocaleTimeString("es-AR"), "eventos:", lote.map((e) => `${e.tipo} ${e.contador ?? ""}`).join(", "), SI ? JSON.stringify(r.json.eventos) : "") }
  else console.log(new Date().toLocaleTimeString("es-AR"), "estado →", r.status, r.json?.error || "")
}

async function quieto(ms, estado) {
  const fin = Date.now() + ms
  while (Date.now() < fin) { await enviar(estado); await espera(CADA) }
}

/** Una receta FALSA en campos del editor de Indumix (Receta_Editar.*, sin el prefijo). */
function recetaFalsa(n, cemento = 300 + n * 5) {
  return { numero: n, campos: { Nombre: `FALSO ${n}`, Arido1: "1000", Arido2: "800", Arido3: "0", Arido4: "0", Cemento1: String(cemento), Cemento2: "0", Agua1: "180", Aditivo1: "3000", Aditivo2: "0", SecArido1: "1", SecArido2: "2", SecArido3: "3", SecArido4: "4", Habilitado: "true" } }
}
async function mandarRecetas(origen, recetas) {
  const r = await pedir("/api/carga/puente/recetas", "POST", { v: 1, instancia: INSTANCIA, pc_at: new Date().toISOString(), origen, completo: origen === "barrido", recetas })
  console.log(new Date().toLocaleTimeString("es-AR"), `recetas (${origen}) →`, r.status, SI ? JSON.stringify(r.json) : "")
}
/** El reporte de la carga N (mapa de prueba: R/T/C 1–9 = Tolva 1..4, Rosca 1, 2, Aditivo 1, 2, Agua). */
async function mandarReporte(numero, ini, fin, aguaExt, textos = null) {
  const P = "Receta.Reporte_WEB."
  const porM3 = [1000, 800, 0, 0, 300, 0, 3000, 0, 180]
  const hora = (t) => new Date(t).toLocaleTimeString("es-AR", { hour12: false })
  const crudo = { [P + "HoraIni"]: hora(ini), [P + "HoraFin"]: hora(fin), [P + "Cliente"]: "Cliente", [P + "Camion"]: textos?.camion || "Camion", [P + "Observacion"]: textos?.observacion || "Observacion",
    [P + "Receta"]: "1", [P + "RecetaT"]: "FALSO 1", [P + "M3"]: String(M3), [P + "NCiclos"]: String(ciclos), [P + "NCarga"]: String(numero), [P + "CAguaExt"]: String(aguaExt) }
  porM3.forEach((r, i) => {
    if (!r) return
    const t = Math.round(r * M3 * (i === 0 || i === 1 ? 1.03 : 1)) // los áridos con 3 % de humedad
    crudo[P + "R" + (i + 1)] = String(r); crudo[P + "T" + (i + 1)] = String(t); crudo[P + "C" + (i + 1)] = String(Math.round(t * (1 + (i % 2 ? 0.01 : -0.005))))
  })
  const r = await pedir("/api/carga/puente/reporte", "POST", { v: 1, instancia: INSTANCIA, pc_at: new Date().toISOString(), leido_pc_at: new Date().toISOString(), crudo, vivo: { inicio_pc: new Date(ini).toISOString(), fin_pc: new Date(fin).toISOString() } })
  console.log(new Date().toLocaleTimeString("es-AR"), `reporte N° ${numero} →`, r.status, SI ? JSON.stringify(r.json) : "")
}

const cfg = await pedir("/api/carga/puente/config", "GET")
console.log("config:", cfg.status, SI ? JSON.stringify({ puesto: cfg.json.puesto, lee_reportes: cfg.json.lee_reportes, contador_sube_al: cfg.json.contador_sube_al }) : "")
if (SI && cfg.status !== 200) process.exit(1)
ev("puente_arranco", { contador: null, datos: { modo: "falso", version: VERSION } })
if (HUMEDAD) ev("humedad", { contador: null, datos: { ...HUM } })
if (RECETAS) await mandarRecetas("barrido", Array.from({ length: 20 }, (_, i) => recetaFalsa(i + 1)))
await quieto(REPOSO, { cargando: false, ciclo: ciclos })
for (let n = 0; n < CARGAS; n++) {
  // Con --textos: la carga arranca con el camión que el plantista ya había tipeado (el de la anterior lo corrió)
  const camionInicial = TEXTOS && n > 0 ? patenteFalsa(n) : null
  const datos = { receta: 1, m3: M3, ciclos, m3_ciclo: M3 / ciclos, cliente: null, camion: camionInicial, observacion: null }
  if (SUBE_AL === "inicio") { contador++; ev("carga_nueva", { datos }) }
  const numero = SUBE_AL === "inicio" ? contador : contador + 1, ini = Date.now()
  console.log(`Carga N° ${numero} · ${M3} m³ en ${ciclos} ciclos${TEXTOS ? ` · ${patenteFalsa(n)} · remito ${remitoFalso(n)}` : ""}`)
  let txt = { camion: camionInicial, observacion: null }
  const tipear = (cambios) => { txt = { ...txt, ...cambios }; if (SUBE_AL === "inicio") ev("datos_carga", { datos: { ...txt } }) }
  if (ALARMA && n === Math.min(1, CARGAS - 1)) { alarmaOn = true; ev("alarma", { contador: numero, datos: { variable: "@GV.I1_PE", texto: "Entrada I1_PE", valor: "1" } }) }
  for (let c = 1; c <= ciclos; c++) {
    if (TEXTOS && c === 1) {
      tipear({ camion: patenteFalsa(n) })
      tipear({ observacion: `${remitoFalso(n)}-1` }) // se equivoca…
      tipear({ observacion: remitoFalso(n) }) // …y lo corrige
    }
    if (MANUAL && n === 0 && c === 1) await intervencionManual(numero)
    await quieto(CICLO, { cargando: true, ciclo: c })
  }
  if (alarmaOn) { alarmaOn = false; ev("alarma_fin", { contador: numero, datos: { variable: "@GV.I1_PE", texto: "Entrada I1_PE", valor: "0" } }) }
  // Corrimiento: antes del fin tipea el camión de la carga siguiente
  if (TEXTOS && n + 1 < CARGAS) tipear({ camion: patenteFalsa(n + 1) })
  if (SUBE_AL === "fin") { contador++; ev("carga_terminada", { datos }) }
  else ev("fin_sospechado", { fin_estimado: true, datos: { por: "ciclos", ...(TEXTOS ? txt : {}) } })
  await quieto(REPOSO, { cargando: false, ciclo: ciclos })
  if (REPORTES) await mandarReporte(numero, ini, Date.now() - REPOSO, n === 0 ? 20 : 0, TEXTOS ? { camion: patenteFalsa(n), observacion: remitoFalso(n) } : null)
  if (n === 0 && HUMEDAD) { ev("humedad", { contador: null, datos: { salida: "arido_1", de: HUM.arido_1, a: 5 } }); HUM.arido_1 = 5 }
  if (n === 0 && RECETAS) await mandarRecetas("editor", [recetaFalsa(13, 390)])
}

/** Lo que hace el operario cuando se interrumpe: suspende, abre el agua extra a mano y reanuda (Bautista, 23/12). */
async function intervencionManual(numero) {
  ev("suspendida", { contador: numero })
  await quieto(CADA * 2, { cargando: true, ciclo: 1, suspendida: true })
  aguaExtra = 12
  ev("manual", { contador: numero, datos: { variable: "@GV.Caudal_Agua_Extra", texto: "Agua extra", de: 0, a: 12, momento: "suspendida" } })
  await quieto(CADA * 2, { cargando: true, ciclo: 1, suspendida: true })
  aguaExtra = 0
  ev("reanudada", { contador: numero })
}
console.log("Listo. Cortá el puente falso para ver «Sin señal de la planta» a los 60 s.")
