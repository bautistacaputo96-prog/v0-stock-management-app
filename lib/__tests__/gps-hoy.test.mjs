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

// ── Correcciones de la revisión (17/12) ──
test("B2: con zona de obra, una parada en el camino no es la obra (sigue yendo); sin zona, la parada principal sí", () => {
  // Remito con una parada de 7 min a 5 km de la planta (la obra está a 12)
  const m = camion().quieto(P, "09:30", "10:00").va(P, pos(5), "10:00", "10:08").quieto(pos(5), "10:08", "10:15").va(pos(5), pos(8), "10:15", "10:20").msgs()
  const vs = H.viajesDelDia(m, PLANTAS, ms("10:20"))
  const x = vs[vs.length - 1]
  assert.ok(x.v.principal >= 0, "reconstruirViajes ve la parada")
  assert.deepEqual(H.estadoViaje(x, OBRA_A, PLANTAS), { llegadaObra: null, salidaObra: null, estado: "yendo", faltanMin: minutosEstimados(G.distanciaKm(x.ultimo, OBRA_A)), medidoZona: false })
  // Sin ubicación de la obra: la parada principal
  assert.equal(H.estadoViaje(x, null, PLANTAS).estado, "volviendo")
  assert.equal(hh(H.estadoViaje(x, null, PLANTAS).llegadaObra), "10:08")
  // Obra cerca de la planta (sin zona): también
  assert.equal(hh(H.estadoViaje(x, pos(0.6), PLANTAS).llegadaObra), "10:08")
  // Obra a 6 km: la parada está dentro de su zona (la ve la estadía)
  const enZona = H.estadoViaje(x, pos(6), PLANTAS)
  assert.deepEqual([hh(enZona.llegadaObra), enZona.medidoZona], ["10:08", true])
})

test("M1: una descarga de menos de 5 min (salió enseguida de que se fue el anterior) no se mide", () => {
  const V = (o) => ({ mixerId: "c", plantId: P.id, pedidoId: "a", obraId: "o", dispatchId: null, m3Remito: null, salida: "", llegadaObra: null, salidaObra: null, llegadaPlanta: null, estado: "hecho", sinSenal: false, faltanMin: null, medidoZona: true, ultimoMsg: "", ...o })
  const I = (h) => new Date(ms(h)).toISOString()
  const ds = H.descargasDeHoy([
    V({ mixerId: "c1", salida: I("07:58"), llegadaObra: I("08:20"), salidaObra: I("08:40") }),
    V({ mixerId: "c2", salida: I("08:10"), llegadaObra: I("08:30"), salidaObra: I("08:42") }), // 2 min después del anterior
    V({ mixerId: "c3", salida: I("08:20"), llegadaObra: I("08:45"), salidaObra: I("09:05") }),
  ]).get("o")
  assert.deepEqual(ds.map((x) => [x.viaje.mixerId, x.medida, x.descarga]), [["c1", true, 20], ["c2", false, null], ["c3", true, 20]])
})

// D7 bis: el camión que salió sin remito y todavía no llegó
const OBRA_B2 = pos(13.5, 0.5) // en el mismo camino que la obra A
test("D7 bis: por dirección de marcha (caso del 17/12 a las 10:25), una sola obra, vence y al llegar manda D7", () => {
  const ped = [pedido("a", OBRA_A, { ida: 22 })]
  const de = (hasta, o = {}) => H.asociarViajesHoy({
    camiones: [["c1", camion1().msgs(hasta)], ["c2", camion2().msgs(hasta)]].map(([mixerId, m]) => ({ mixerId, viajes: H.viajesDelDia(m, PLANTAS, ms(hasta)) })),
    despachos: [], pedidos: ped, plantas: PLANTAS, ahora: ms(hasta), ...o,
  })
  const r = de("10:25")
  assert.equal(r.viajes.length, 3)
  const prov = r.viajes[2]
  assert.deepEqual([prov.mixerId, prov.pedidoId, prov.provisorio, prov.estado, prov.llegadaObra, prov.medidoZona], ["c1", "a", true, "yendo", null, false])
  assert.equal(prov.faltanMin, 10)
  assert.deepEqual([r.sinPedido, r.enCalleSinPedido], [0, 0])
  // No mide ida ni descarga
  assert.equal(H.descargasDeHoy(r.viajes).get("o-a").some((x) => x.viaje === prov), false)
  // A menos de 2 km de la planta todavía no
  assert.deepEqual([de("10:14").viajes.length, de("10:14").enCalleSinPedido], [2, 1])
  // Vencido: a salida + 2 × ida (10:11 + 44) no llegó
  const vencido = de("10:25", { ahora: ms("10:56") })
  assert.deepEqual([vencido.viajes.length, vencido.sinPedido], [2, 1])
  assert.equal(vencido.enCalleSinPedido, 0) // sin señal desde 10:25 (31 min): no cuenta «en la calle»
  // Vencido con señal (ida 6: vence 10:23:30): sin pedido y en la calle
  const vencido2 = de("10:25", { pedidos: [pedido("a", OBRA_A, { ida: 6 })] })
  assert.deepEqual([vencido2.viajes.length, vencido2.sinPedido, vencido2.enCalleSinPedido], [2, 1, 1])
  // Dos obras acercándose: no se asocia
  const dos = de("10:25", { pedidos: [...ped, pedido("b", OBRA_B2)] })
  assert.deepEqual([dos.viajes.length, dos.enCalleSinPedido], [2, 1])
  // Otra planta o pedido completo: no
  assert.equal(de("10:25", { pedidos: [pedido("a", OBRA_A, { plant_id: HUD.id })] }).viajes.length, 0)
  assert.equal(de("10:25", { pedidos: [pedido("a", OBRA_A, { quantity_m3: 16 })] }).viajes.length, 2)
  // Al llegar a la zona manda D7 (ya no es provisorio)
  const llego = de("10:45").viajes[2]
  assert.deepEqual([llego.provisorio, llego.estado, hh(llego.llegadaObra), llego.medidoZona], [undefined, "en_obra", "10:33", true])
})

test("D7 bis: contra el plan guardado (mismo camión, misma planta, ± 60 min) antes que la dirección de marcha", () => {
  const ped = [pedido("a", OBRA_A, { ida: 22 }), pedido("b", pos(6, -6), { ida: 20 })]
  const de = (planificados) => H.asociarViajesHoy({
    camiones: [{ mixerId: "c1", viajes: H.viajesDelDia(camion1().msgs("10:25"), PLANTAS, ms("10:25")) }],
    despachos: [], pedidos: ped, plantas: PLANTAS, planificados, ahora: ms("10:25"),
  })
  // El plan dice obra B aunque vaya hacia A: manda el plan
  const r = de([{ pedido_id: "b", plant_id: P.id, mixer_id: "c1", hora_salida: new Date(ms("10:05")).toISOString() }])
  assert.deepEqual(r.viajes.filter((v) => v.provisorio).map((v) => v.pedidoId), ["b"])
  // Otro camión, otra planta o a más de 60 min: no es su plan (y va por dirección de marcha a A)
  for (const pl of [{ mixer_id: "c2" }, { plant_id: HUD.id }, { hora_salida: new Date(ms("11:30")).toISOString() }]) {
    const x = de([{ pedido_id: "b", plant_id: P.id, mixer_id: "c1", hora_salida: new Date(ms("10:05")).toISOString(), ...pl }])
    assert.deepEqual(x.viajes.filter((v) => v.provisorio).map((v) => v.pedidoId), ["a"], JSON.stringify(pl))
  }
  // Con plan pero el pedido ya tiene todos sus viajes: no se asocia (ni por dirección)
  const lleno = H.asociarViajesHoy({
    camiones: [{ mixerId: "c1", viajes: H.viajesDelDia(camion1().msgs("10:25"), PLANTAS, ms("10:25")) }],
    despachos: [], pedidos: [pedido("a", OBRA_A, { ida: 22 }), pedido("b", pos(6, -6), { quantity_m3: 8 })], plantas: PLANTAS,
    planificados: [{ pedido_id: "b", plant_id: P.id, mixer_id: "c1", hora_salida: new Date(ms("10:05")).toISOString() }], ahora: ms("10:25"),
  })
  // (b tiene 1 viaje y ningún remito: entra; con un remito de b ya cargado, no)
  assert.deepEqual(lleno.viajes.filter((v) => v.provisorio).map((v) => v.pedidoId), ["b"])
  const conRemito = H.asociarViajesHoy({
    camiones: [{ mixerId: "c1", viajes: H.viajesDelDia(camion1().msgs("10:25"), PLANTAS, ms("10:25")) }],
    despachos: [despacho("r1", "c9", "b")], pedidos: [pedido("a", OBRA_A, { ida: 22 }), pedido("b", pos(6, -6), { quantity_m3: 8 })], plantas: PLANTAS,
    planificados: [{ pedido_id: "b", plant_id: P.id, mixer_id: "c1", hora_salida: new Date(ms("10:05")).toISOString() }], ahora: ms("10:25"),
  })
  assert.equal(conRemito.viajes.filter((v) => v.provisorio).length, 0)
})

// ── Segunda revisión (17/12) ──
test("§12 R12: obra mal ubicada con remito: una parada larga fuera de la zona es la obra; una corta del camino, no", () => {
  const OBRA_MAL = pos(12, 6) // la cargada está a 6 km de donde descarga de verdad (pos(12))
  const c = () => camion().quieto(P, "07:30", "08:00").va(P, pos(12), "08:00", "08:22").quieto(pos(12), "08:22", "09:00").va(pos(12), P, "09:00", "09:22").quieto(P, "09:22", "09:40")
  const rem = despacho("r1", "c1", "a", { dispatch_date: new Date(ms("07:58")).toISOString() })
  const en = (h) => H.asociarViajesHoy({ camiones: [{ mixerId: "c1", viajes: H.viajesDelDia(c().msgs(h), PLANTAS, ms(h)) }], despachos: [rem], pedidos: [pedido("a", OBRA_MAL, { descargaNormal: 18 })], plantas: PLANTAS, ahora: ms(h) }).viajes[0]
  assert.deepEqual([en("08:40").estado, hh(en("08:40").llegadaObra), en("08:40").medidoZona], ["en_obra", "08:22", false])
  assert.deepEqual([en("09:10").estado, hh(en("09:10").salidaObra)], ["volviendo", "09:00"])
  assert.equal(en("09:40").estado, "hecho")
  // Recién parado (menos de 10 min): todavía «yendo»
  assert.equal(en("08:28").estado, "yendo")
  // El umbral sube con la descarga normal: max(10, 50 % de 30) = 15
  const m = camion().quieto(P, "07:30", "08:00").va(P, pos(12), "08:00", "08:22").quieto(pos(12), "08:22", "08:34").va(pos(12), pos(13), "08:34", "08:40").msgs()
  const [x] = H.viajesDelDia(m, PLANTAS, ms("08:40"))
  assert.equal(H.estadoViaje(x, OBRA_MAL, PLANTAS, H.GPS_HOY, 18).estado, "volviendo") // 12 min ≥ 10
  assert.equal(H.estadoViaje(x, OBRA_MAL, PLANTAS, H.GPS_HOY, 30).estado, "yendo") // 12 min < 15
  // Una parada corta que después vuelve a planta: vale (el viaje terminó)
  const corta = viaje("08:00", [[pos(12), "08:22", "08:29"]], "08:50")
  const [y] = H.viajesDelDia(corta, PLANTAS, ms("09:00"))
  assert.deepEqual([H.estadoViaje(y, OBRA_MAL, PLANTAS, H.GPS_HOY, 18).estado, hh(H.estadoViaje(y, OBRA_MAL, PLANTAS, H.GPS_HOY, 18).llegadaObra)], ["hecho", "08:22"])
})

test("D7 bis (segunda revisión): plan solo si va yendo y no hacia otra planta; sin obra ni ida vence a las 2 h; en la calle sin señal ni en planta", () => {
  const plan = (pedido_id, h = "10:05") => [{ pedido_id, plant_id: P.id, mixer_id: "c1", hora_salida: new Date(ms(h)).toISOString() }]
  const de = (m, hasta, o = {}) => H.asociarViajesHoy({ camiones: [{ mixerId: "c1", viajes: H.viajesDelDia(m, PLANTAS, ms(hasta)) }], despachos: [], plantas: PLANTAS, ahora: ms(hasta), ...o })
  // Plan de una obra al sur, pero el camión va hacia la otra planta (traslado): no
  const traslado = camion().quieto(P, "09:40", "10:11").va(P, HUD, "10:11", "10:51").msgs("10:25")
  const tr = de(traslado, "10:25", { pedidos: [pedido("b", pos(6, -6))], planificados: plan("b") })
  assert.deepEqual([tr.viajes.length, tr.sinPedido, tr.enCalleSinPedido], [0, 1, 1])
  // El mismo plan con el camión yendo para el sur: sí
  const sur = camion().quieto(P, "09:40", "10:11").va(P, pos(6, -6), "10:11", "10:35").msgs("10:25")
  assert.deepEqual(de(sur, "10:25", { pedidos: [pedido("b", pos(6, -6))], planificados: plan("b") }).viajes.map((v) => [v.pedidoId, v.provisorio]), [["b", true]])
  // Plan, pero el camión ya paró 15 min en otro lado y sigue: no va «yendo», no se asocia
  const paro = camion().quieto(P, "09:40", "10:00").va(P, pos(5, 5), "10:00", "10:10").quieto(pos(5, 5), "10:10", "10:25").va(pos(5, 5), pos(4, 8), "10:25", "10:35").msgs("10:32")
  assert.equal(de(paro, "10:32", { pedidos: [pedido("b", pos(6, -6))], planificados: plan("b", "10:00") }).viajes.length, 0)
  // Sin obra ubicada ni ida: vale hasta las 2 h de la salida
  const sinObra = [pedido("b", null)]
  assert.equal(de(camion1().msgs("10:25"), "10:25", { pedidos: sinObra, planificados: plan("b") }).viajes.length, 1)
  assert.equal(de(camion1().msgs("10:25"), "10:25", { pedidos: sinObra, planificados: plan("b"), ahora: ms("12:12") }).viajes.length, 0)
  assert.equal(de(camion1().msgs("10:25"), "10:25", { pedidos: sinObra, planificados: plan("b"), ahora: ms("12:10") }).viajes.length, 1)
  // En la calle sin pedido: no cuenta el que no tiene señal hace más de 30 min ni el que está en una planta
  const lejos = camion().quieto(P, "09:40", "10:00").va(P, pos(4, 8), "10:00", "10:15").msgs("10:15")
  assert.equal(de(lejos, "10:15", { pedidos: [] }).enCalleSinPedido, 1)
  assert.equal(de(lejos, "10:15", { pedidos: [], ahora: ms("10:46") }).enCalleSinPedido, 0)
  const puerta = { lat: HUD.lat - 0.3 / 111.195, lng: HUD.lng } // a 300 m de la otra planta (fuera de su geocerca de 250 m)
  const enPlanta = camion().quieto(P, "09:00", "09:20").va(P, puerta, "09:20", "10:00").quieto(puerta, "10:00", "10:15").msgs("10:15")
  const ep = de(enPlanta, "10:15", { pedidos: [] })
  assert.deepEqual([ep.sinPedido, ep.enCalleSinPedido], [1, 0])
})

test("estática (segunda revisión): los viajes planificados se leen en el mismo Promise.all", () => {
  const src = readFileSync(new URL("../gps-hoy-servidor.ts", import.meta.url), "utf8")
  const i = src.indexOf("await Promise.all([")
  const bloque = src.slice(i, src.indexOf("\n  ])", i))
  assert.ok(i > 0 && bloque.includes('.from("viajes")') && bloque.includes('.from("dispatches")'), bloque)
  assert.equal(src.split('.from("viajes")').length, 2)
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
