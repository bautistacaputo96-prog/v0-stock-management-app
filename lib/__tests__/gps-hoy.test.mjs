// Pruebas del GPS de hoy (docs/specs/2026-12-17-dia-camiones-gps-hoy.md, 9.2 a 9.4 y 9.6): zona de la obra, estadía,
// viajes en curso y asociación camión ↔ pedido. Sin base ni red. Coordenadas, camiones y obras inventados: una planta,
// obras a 10–15 km, camiones AA901AA…, mensajes cada 30 s en movimiento y cada 60 s parados.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as H from "../gps-hoy.ts"
import * as G from "../gps-viajes.ts"
import { minutosEstimados } from "../geo.ts"

const FECHA = "2026-12-17"
const t = (hhmm) => (typeof hhmm === "number" ? hhmm : Math.floor(Date.parse(`${FECHA}T${hhmm}:00-03:00`) / 1000))
const ms = (hhmm) => t(hhmm) * 1000
const hh = (iso) => (iso ? new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(11, 16) : null)
// Planta inventada y un punto a `sur` km al sur y `este` km al este de ella
const P = { id: "can", lat: -34.9, lng: -58.4 }
const HUD = { id: "hud", lat: -34.8, lng: -58.1 }
const PLANTAS = [P, HUD]
const pos = (sur, este = 0, o = P) => ({ lat: o.lat - sur / 111.195, lng: o.lng + este / (111.195 * Math.cos((o.lat * Math.PI) / 180)) })
const OBRA_A = pos(12)
/** e(x): a x km al este del punto de la obra A (la obra de pavimento ocupa varias cuadras) */
const e = (x) => pos(12, x)

/** Arma los mensajes de un camión: quieto [t0, t1] cada 60 s; va (t0, t1) cada 30 s (horas "HH:MM" o segundos) */
function camion() {
  const M = []
  const api = {
    quieto(p, a, b) { for (let s = t(a); s <= t(b); s += 60) M.push({ t: s, lat: p.lat, lng: p.lng, vel: 0, ign: true, odo: null }); return api },
    va(p1, p2, a, b) {
      const s0 = t(a), s1 = t(b), vel = G.distanciaKm(p1, p2) / ((s1 - s0) / 3600)
      for (let s = s0 + 30; s < s1; s += 30) { const f = (s - s0) / (s1 - s0); M.push({ t: s, lat: p1.lat + (p2.lat - p1.lat) * f, lng: p1.lng + (p2.lng - p1.lng) * f, vel, ign: true, odo: null }) }
      return api
    },
    msgs(hasta) {
      const xs = [...M].sort((x, y) => x.t - y.t).filter((m, k, a) => k === 0 || m.t !== a[k - 1].t)
      return hasta ? xs.filter((m) => m.t <= t(hasta)) : xs
    },
  }
  return api
}

// El caso del 17/12 (anonimizado): el camión 1 esperó al cliente 70 min; el camión 2 esperó al 1 y descargó 21
const camion1 = () => camion()
  .quieto(P, "07:30", "08:04").va(P, pos(11), "08:04", "08:15")
  .quieto(pos(11), "08:15", "08:16") // semáforo de 1 min dentro de la zona
  .va(pos(11), e(0.6), "08:16", "08:18")
  .quieto(e(0.6), "08:18", "08:30").va(e(0.6), e(0.8), "08:30", "08:31")
  .quieto(e(0.8), "08:31", "08:44").va(e(0.8), e(1.0), "08:44", "08:45")
  .quieto(e(1.0), "08:45", "08:58").va(e(1.0), e(1.2), "08:58", "08:59")
  .quieto(e(1.2), "08:59", "09:12").va(e(1.2), e(1.4), "09:12", "09:13")
  .quieto(e(1.4), "09:13", "09:28").va(e(1.4), P, "09:28", "09:44")
  .quieto(P, "09:44", "10:11").va(P, e(0.3), "10:11", "10:33")
  .quieto(e(0.3), "10:33", "10:50").va(e(0.3), P, "10:50", "11:06")
  .quieto(P, "11:06", "11:20")
const camion2 = () => camion()
  .quieto(P, "07:30", "08:45").va(P, e(1.6), "08:45", "09:03")
  .quieto(e(1.6), "09:03", "09:28").va(e(1.6), e(1.4), "09:28", "09:29")
  .quieto(e(1.4), "09:29", "09:49").va(e(1.4), P, "09:49", "10:03")
  .quieto(P, "10:03", "10:30")

test("9.2 radio de la zona: escala con la distancia, mínimo 0,4 km, sin zona a menos de 0,8 km de una planta", () => {
  assert.equal(H.radioZona(pos(0.6), P), null)
  assert.ok(Math.abs(H.radioZona(pos(3), P) - 1.2) < 0.01)
  assert.equal(H.radioZona(OBRA_A, P), 2.5)
  assert.ok(Math.abs(H.radioZona(pos(1), P) - 0.4) < 0.01) // 0,4 × 1 = 0,4 (el mínimo)
  assert.equal(H.radioZona(pos(5), P, [P, pos(5.5)]), null) // cerca de otra planta
})

test("9.2 estadía en la zona de la obra (el caso del 17/12): con 400 m no hay; con la zona, 08:18–09:28 y 09:03–09:49", () => {
  const m1 = camion1().msgs(), m2 = camion2().msgs()
  const [v1] = H.viajesDelDia(m1, PLANTAS, ms("11:20"))
  const [v2] = H.viajesDelDia(m2, PLANTAS, ms("10:30"))
  // Radio de 400 m: las detenciones están a 0,6–1,4 km del punto de la obra
  assert.equal(H.estadiaEnZona(v1.v._msgs, OBRA_A, 0.4, PLANTAS), null)
  assert.equal(H.estadiaEnZona(v2.v._msgs, OBRA_A, 0.4, PLANTAS), null)
  const radio = H.radioZona(OBRA_A, P, PLANTAS)
  const e1 = H.estadiaEnZona(v1.v._msgs, OBRA_A, radio, PLANTAS)
  const e2 = H.estadiaEnZona(v2.v._msgs, OBRA_A, radio, PLANTAS)
  const cerca = (s, hhmm) => Math.abs(s - t(hhmm)) <= 60
  assert.ok(cerca(e1.desde, "08:18"), "el semáforo de 1 min no adelanta la llegada")
  assert.ok(cerca(e1.hasta, "09:28"))
  assert.ok(e1.completa)
  assert.ok(cerca(e2.desde, "09:03"))
  assert.ok(cerca(e2.hasta, "09:49"))
  assert.ok(e1.cercaKm >= 0.55 && e1.cercaKm <= 0.65)
})

test("9.2 dos visitas a la zona (sale más de 10 min): vale la más larga", () => {
  const m = camion()
    .quieto(P, "07:00", "07:30").va(P, e(0.5), "07:30", "07:50")
    .quieto(e(0.5), "07:50", "07:57") // 7 min
    .va(e(0.5), pos(6), "07:57", "08:05").quieto(pos(6), "08:05", "08:20").va(pos(6), e(0.5), "08:20", "08:28") // afuera 30 min
    .quieto(e(0.5), "08:28", "08:50").va(e(0.5), P, "08:50", "09:10").quieto(P, "09:10", "09:20").msgs()
  const [v] = H.viajesDelDia(m, PLANTAS, ms("09:20"))
  const est = H.estadiaEnZona(v.v._msgs, OBRA_A, 2.5, PLANTAS)
  assert.equal(est.desde, t("08:28"))
  assert.equal(est.hasta, t("08:50"))
  assert.equal(est.enZonaMin, 7 + 22)
  assert.equal(est.fueraMin, 15)
})

test("9.3 viaje en curso: yendo con lo que le falta, en obra, volviendo y sin señal", () => {
  const radio = H.radioZona(OBRA_A, P, PLANTAS)
  assert.equal(radio, 2.5)
  const de = (hasta, ahora = hasta) => {
    const vs = H.viajesDelDia(camion1().msgs(hasta), PLANTAS, ms(ahora))
    const x = vs[vs.length - 1]
    return { x, e: H.estadoViaje(x, OBRA_A, PLANTAS) }
  }
  // 10:20: salió 10:11 y va en ruta (sin parada todavía): el tramo en curso
  const a = de("10:20")
  assert.equal(a.x.v.salida_planta, new Date(t("10:11") * 1000 + 30_000).toISOString())
  assert.equal(a.x.estado, "yendo")
  assert.equal(a.e.estado, "yendo")
  assert.equal(a.e.faltanMin, minutosEstimados(G.distanciaKm(a.x.ultimo, OBRA_A)))
  assert.ok(a.e.faltanMin > 5)
  assert.equal(a.x.sinSenal, false)
  // 10:40: detenido en la zona desde 10:33
  const b = de("10:40")
  assert.equal(b.e.estado, "en_obra")
  assert.equal(hh(b.e.llegadaObra), "10:33")
  assert.equal(b.e.salidaObra, null)
  assert.equal(b.e.faltanMin, null)
  // 10:55: salió de la zona y vuelve a planta
  const c = de("10:55")
  assert.equal(c.e.estado, "volviendo")
  assert.equal(hh(c.e.salidaObra), "10:50")
  assert.equal(c.e.faltanMin, minutosEstimados(G.distanciaKm(c.x.ultimo, P)))
  assert.ok(c.e.medidoZona)
  // Sin mensajes desde 10:20 y son las 10:40: sin señal
  assert.equal(de("10:20", "10:40").x.sinSenal, true)
  // Volvió: hecho
  const d = de("11:20")
  assert.equal(d.e.estado, "hecho")
  assert.equal(d.x.sinSenal, false)
})

// ── 9.4 asociación ──
const pedido = (id, obra, o = {}) => ({ id, plant_id: P.id, construction_site_id: `o-${id}`, scheduled_arrival_time: new Date(ms("08:00")).toISOString(), quantity_m3: 48, m3_por_viaje: 8, status: "scheduled", obra, ...o })
const despacho = (id, mixer, pedidoId, o = {}) => ({ id, mixer_id: mixer, dispatch_date: new Date(ms("08:00")).toISOString(), created_at: null, remito: null, plant_id: P.id, construction_site_id: `o-${pedidoId}`, scheduled_dispatch_id: pedidoId, quantity_m3: 8, is_test_dispatch: false, ...o })
const asociar = (camiones, pedidos, despachos = [], ahora = "11:20") => H.asociarViajesHoy({
  camiones: camiones.map(([mixerId, m]) => ({ mixerId, viajes: H.viajesDelDia(m, PLANTAS, ms(ahora)) })), despachos, pedidos, plantas: PLANTAS,
})
/** Un viaje: sale de `planta` a las `sale`, para en `donde` [[punto, desde, hasta], …] y vuelve */
const viaje = (sale, paradas, vuelve, planta = P) => {
  const c = camion().quieto(planta, t(sale) - 1800, sale)
  let ult = planta, hora = sale
  for (const [p, a, b] of paradas) { c.va(ult, p, hora, a).quieto(p, a, b); ult = p; hora = b }
  return c.va(ult, planta, hora, vuelve).quieto(planta, vuelve, t(vuelve) + 600).msgs()
}

test("9.4 sin remitos, los 3 viajes del caso del 17/12 van al pedido de la obra A; la descarga es sin esperas", () => {
  const r = asociar([["c1", camion1().msgs()], ["c2", camion2().msgs()]], [pedido("a", OBRA_A)])
  assert.equal(r.viajes.length, 3)
  assert.equal(r.sinPedido, 0)
  assert.ok(r.viajes.every((v) => v.pedidoId === "a" && v.dispatchId === null && v.obraId === "o-a" && v.medidoZona && v.estado === "hecho"))
  assert.deepEqual(r.viajes.map((v) => [v.mixerId, hh(v.llegadaObra), hh(v.salidaObra)]), [["c1", "08:18", "09:28"], ["c2", "09:03", "09:49"], ["c1", "10:33", "10:50"]])
  // Sin coordenadas en lo que sale
  assert.ok(r.viajes.every((v) => !("lat" in v) && !("lng" in v) && !JSON.stringify(v).includes("-34.")))
  // D9: el camión 2 esperó al 1 (09:03–09:28) y descargó 21
  const ds = H.descargasDeHoy(r.viajes).get("o-a")
  assert.deepEqual(ds.map((x) => [x.viaje.mixerId, x.primero, x.estadia, x.espera, x.descarga]), [["c1", true, 70, 0, 70], ["c2", false, 46, 25, 21], ["c1", false, 17, 0, 17]])
  // D10: la del 1.er camión no cuenta; 21 y 17 contra 18 no cambian; aviso informativo del 1.er camión
  const th = H.tiempoDeHoy({ pedidoId: "a", plantId: P.id, descargas: ds, normalDescarga: 18, normalIda: 22 })
  assert.deepEqual(th.descarga.muestras, [21, 17])
  assert.equal(th.descarga.aplica, false)
  assert.deepEqual(th.primerCamion, { min: 70, normal: 18 })
  assert.equal(H.textoPrimerCamion(th.primerCamion), "El 1.er camión estuvo 70 min en la obra (lo normal 18).")
  assert.equal(H.textoDetalleHoy(th), "Hoy (GPS): descargas 21 y 17 min (sin contar el 1.er camión)")
})

test("9.4 asociación: remito manda, árido se descarta, la obra donde paró de verdad, frenos contra falsos positivos", () => {
  const OBRA_B = pos(12, 5), OBRA_C = pos(12, -5), OBRA_D = pos(12.15, -5)
  const ps = [pedido("a", OBRA_A), pedido("b", OBRA_B), pedido("c", OBRA_C), pedido("d", OBRA_D)]
  // Con remito de A aunque pare en B
  const conRemito = asociar([["c3", viaje("08:00", [[OBRA_B, "08:25", "08:50"]], "09:15")]], ps, [despacho("r1", "c3", "a")])
  assert.deepEqual(conRemito.viajes.map((v) => [v.pedidoId, v.dispatchId, v.m3Remito]), [["a", "r1", 8]])
  // Remito de árido: consume su viaje y no aparece
  const arido = asociar([["c4", viaje("08:00", [[OBRA_A, "08:25", "08:50"]], "09:15")]], ps, [despacho("r2", "c4", null, { is_test_dispatch: true, scheduled_dispatch_id: null })])
  assert.deepEqual([arido.viajes.length, arido.sinPedido], [0, 0])
  // 20 min a 1,5 km de A pero 46 min en B: B
  const ab = asociar([["c5", viaje("08:00", [[e(1.5), "08:25", "08:45"], [OBRA_B, "08:50", "09:36"]], "10:00")]], ps)
  assert.deepEqual(ab.viajes.map((v) => v.pedidoId), ["b"])
  // Parada larga fuera de toda zona: sin pedido
  const fuera = asociar([["c6", viaje("08:00", [[pos(6, -6), "08:15", "08:55"]], "09:10")]], ps)
  assert.deepEqual([fuera.viajes.length, fuera.sinPedido], [0, 1])
  // Dos obras a menos de 300 m de diferencia: sin pedido
  const dudosa = asociar([["c7", viaje("08:00", [[pos(12.07, -5), "08:25", "08:55"]], "09:20")]], ps)
  assert.deepEqual([dudosa.viajes.length, dudosa.sinPedido], [0, 1])
  // Sale de la otra planta: no va a un pedido de esta
  const otra = asociar([["c8", viaje("08:00", [[OBRA_A, "08:40", "09:10"]], "09:50", HUD)]], ps)
  assert.deepEqual([otra.viajes.length, otra.sinPedido], [0, 1])
  // Llega más de 2 h antes de la hora pedida: no
  const temprano = asociar([["c9", viaje("05:00", [[OBRA_A, "05:25", "05:50"]], "06:15")]], [pedido("a", OBRA_A)])
  assert.deepEqual([temprano.viajes.length, temprano.sinPedido], [0, 1]) // el viaje existe, pero no entra
  const aTiempo = asociar([["c9", viaje("06:10", [[OBRA_A, "06:35", "07:00"]], "07:25")]], [pedido("a", OBRA_A)])
  assert.equal(aTiempo.viajes.length, 1) // desde 06:00 sí
  // Un pedido de 2 viajes no recibe un 3.º
  const dos = pedido("e", OBRA_A, { quantity_m3: 16 })
  const tres = asociar([
    ["c1", viaje("08:00", [[OBRA_A, "08:25", "08:45"]], "09:10")],
    ["c2", viaje("08:20", [[OBRA_A, "08:46", "09:05"]], "09:30")],
    ["c3", viaje("08:40", [[OBRA_A, "09:06", "09:25"]], "09:50")],
  ], [dos])
  assert.deepEqual([tres.viajes.map((v) => v.mixerId), tres.sinPedido], [["c1", "c2"], 1])
  // Con un remito ya cargado del pedido, solo entra uno más sin remito
  const conUno = asociar([["c1", viaje("08:00", [[OBRA_A, "08:25", "08:45"]], "09:10")], ["c2", viaje("08:20", [[OBRA_A, "08:46", "09:05"]], "09:30")]], [dos], [despacho("r9", "c9", "e")])
  assert.deepEqual([conUno.viajes.map((v) => v.mixerId), conUno.sinPedido], [["c1"], 1])
})

test("9.4 un remito sin coordenadas de la obra usa la parada principal (no cuenta para medir la descarga)", () => {
  const sinUbicar = pedido("x", null)
  const r = asociar([["c1", viaje("08:00", [[OBRA_A, "08:25", "08:50"]], "09:15")]], [sinUbicar], [despacho("r1", "c1", "x")])
  assert.equal(r.viajes.length, 1)
  assert.equal(r.viajes[0].medidoZona, false)
  assert.equal(hh(r.viajes[0].llegadaObra), "08:25")
  assert.equal(r.viajes[0].estado, "hecho")
})

test("D10: se usa solo si se repite (≥ 2 sin el 1.er camión y ≥ max(10, 35 %)); la ida con ≥ 2 (todas cuentan)", () => {
  const V = (o) => ({ mixerId: "c", plantId: P.id, pedidoId: "a", obraId: "o", dispatchId: null, m3Remito: null, salida: "", llegadaObra: null, salidaObra: null, llegadaPlanta: null, estado: "hecho", sinSenal: false, faltanMin: null, medidoZona: true, ultimoMsg: "", ...o })
  const serie = (llegadas) => llegadas.map(([sale, llega, va], i) => V({ mixerId: `c${i}`, salida: new Date(ms(sale)).toISOString(), llegadaObra: new Date(ms(llega)).toISOString(), salidaObra: new Date(ms(va)).toISOString() }))
  const de = (vs, normalDescarga = 18, normalIda = 22) => H.tiempoDeHoy({ pedidoId: "a", plantId: P.id, descargas: H.descargasDeHoy(vs).get("o"), normalDescarga, normalIda })
  // 1.º normal y 3 de 45 seguidas: se usa 45
  const r = de(serie([["07:58", "08:20", "08:40"], ["08:23", "08:45", "09:30"], ["09:08", "09:30", "10:15"], ["09:53", "10:15", "11:00"]]))
  assert.deepEqual([r.descarga.min, r.descarga.aplica, r.ida.aplica, r.primerCamion], [45, true, false, null])
  assert.equal(H.textoDescargaHoy(r.descarga, true), "Hoy cada camión está ~45 min descargando (lo normal 18): el plan lo usa para los que faltan")
  assert.equal(H.textoDescargaHoy(r.descarga, false), "Hoy ~45 min descargando (lo normal 18)")
  // 24 y 25 contra 18: no alcanza (diferencia < 10)
  assert.equal(de(serie([["07:58", "08:20", "08:38"], ["08:23", "08:45", "09:09"], ["09:08", "09:30", "09:55"]])).descarga.aplica, false)
  // Una sola descarga (sin el 1.º) de 45: no
  assert.equal(de(serie([["07:58", "08:20", "08:38"], ["08:23", "08:45", "09:30"]])).descarga.aplica, false)
  // Obra de 60: necesita ≥ 81 o ≤ 39
  assert.equal(de(serie([["07:58", "08:20", "09:20"], ["09:00", "09:22", "10:42"], ["10:20", "10:42", "12:02"]]), 60).descarga.aplica, false) // 80
  assert.equal(de(serie([["07:58", "08:20", "09:20"], ["09:00", "09:22", "10:44"], ["10:20", "10:44", "12:06"]]), 60).descarga.aplica, true) // 82
  // Ida: 2 de 36 contra 22 sí; 1 sola no
  const ida2 = de(serie([["07:44", "08:20", "08:38"], ["08:02", "08:38", "08:56"]]))
  assert.deepEqual([ida2.ida.min, ida2.ida.aplica], [36, true])
  assert.equal(H.textoIdaHoy(ida2.ida, true), "Hoy el viaje tarda ~36 min (lo normal 22): el plan lo usa para los que faltan")
  assert.equal(de(serie([["07:44", "08:20", "08:38"], ["08:16", "08:38", "08:56"]])).ida.aplica, false)
  assert.equal(H.textoTiempoHoyActividad("obra A", r, true, false), "obra A ~45 min en obra (lo normal 18)")
})

test("9.6 estática: lo del GPS de hoy no escribe nada y la ruta pide sesión", () => {
  const leer = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8")
  for (const f of ["../gps-hoy.ts", "../gps-hoy-servidor.ts", "../../app/api/gps/hoy/route.ts"]) {
    const src = leer(f)
    for (const x of [".insert(", ".update(", ".upsert(", ".delete(", ".rpc(", "guardarViajesCamion", "leerPosicionesCamiones", "leerToken", "console."]) {
      assert.ok(!src.includes(x), `${f} contiene ${x}`)
    }
  }
  const ruta = leer("../../app/api/gps/hoy/route.ts")
  assert.match(ruta, /await exigirSesion\(\)/)
  assert.match(ruta, /export const maxDuration = 30/)
  assert.match(ruta, /export const dynamic = "force-dynamic"/)
  // Wialon con sesión propia y cerrada siempre
  const srv = leer("../gps-hoy-servidor.ts")
  assert.match(srv, /abrirSesion\(\)/)
  assert.match(srv, /finally \{\n\s*await cerrarSesion\(sid\)/)
})
