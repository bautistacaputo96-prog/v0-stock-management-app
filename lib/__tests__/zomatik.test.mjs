// Pruebas de Zomatik Z0 (docs/migracion-loop/zomatik.md): parseo de listados y fichas, vínculo por nombre,
// CUIT, fórmulas y obras, saldo de los acopios en m³ y la lista cerrada de rutas. Sin red ni base: HTML y filas
// armadas a mano (no se usan datos reales de clientes).
import { test } from "node:test"
import assert from "node:assert/strict"
import * as P from "../zomatik/parseo.ts"
import * as V from "../zomatik/vinculos.ts"
import * as A from "../zomatik/acopios.ts"
import * as F from "../zomatik/foto.ts"

// ── Números, fechas y nombres ──
test("parseNumero: formatos de Zomatik", () => {
  assert.equal(P.parseNumero("$ 72.176.801,00"), 72176801)
  assert.equal(P.parseNumero("$ 7,986,362.92"), 7986362.92)
  assert.equal(P.parseNumero("$ 0,00"), 0)
  assert.equal(P.parseNumero("1.234.567"), 1234567)
  assert.equal(P.parseNumero(12.5), 12.5)
  assert.equal(P.parseNumero(""), null)
})

test("parseFecha: dd/mm/aaaa, ISO y serie de Excel", () => {
  assert.equal(P.parseFecha("3/7/2026"), "2026-07-03")
  assert.equal(P.parseFecha("2026-10-19"), "2026-10-19")
  assert.equal(P.parseFecha(46000), "2025-12-09")
  assert.equal(P.parseFecha("—"), null)
})

test("nombreNormalizado: sin tildes, S.A., ARQ, ING, FIDEICOMISO y en cualquier orden", () => {
  assert.equal(P.nombreNormalizado("Fideicomiso Los Robles"), P.nombreNormalizado("FIDEICOMISO LOS ROBLES S.A."))
  assert.equal(P.nombreNormalizado("García, Juan"), P.nombreNormalizado("JUAN GARCIA"))
  assert.equal(P.nombreNormalizado("Ing. Ramón Pérez"), P.nombreNormalizado("PEREZ ING RAMON "))
  assert.equal(P.nombreNormalizado("Construcciones S.R.L."), "CONSTRUCCIONES")
  assert.notEqual(P.nombreNormalizado("LOS ROBLES CAMINO REAL"), P.nombreNormalizado("LOS ROBLES"))
})

test("parecidoNombres: tokens en común sobre el menor", () => {
  assert.equal(P.parecidoNombres("Educación Popular", "ASOCIACION CIVIL EDUCACION POPULAR"), 1)
  assert.equal(P.parecidoNombres("Barrio Parque Laura", "BARRIO PARQUE GISELLA"), 2 / 3)
  assert.equal(P.parecidoNombres("", "X"), 0)
})

test("cuitValido: dígito verificador", () => {
  assert.equal(P.cuitValido("20-12345678-6"), true)
  assert.equal(P.cuitValido("30-71234567-1"), true)
  assert.equal(P.cuitValido("20-12345678-5"), false)
  assert.equal(P.cuitValido("2201"), false)
  assert.equal(P.cuitValido("11111111111"), false)
})

test("condición de IVA y de pago de Zomatik → las nuestras", () => {
  assert.equal(P.condIvaDeZomatik("Responsable Inscripto"), "Responsable Inscripto")
  assert.equal(P.condIvaDeZomatik("Monotributo"), "Monotributista")
  assert.equal(P.condIvaDeZomatik("Consumidor Final"), "Consumidor Final")
  assert.equal(P.condIvaDeZomatik(""), null)
  assert.equal(P.condPagoDeZomatik("Cuenta Corriente"), "Cuenta Corriente")
  assert.equal(P.condPagoDeZomatik(""), null)
})

// ── Ficha del cliente ──
const FICHA = `<html><body><form name="frm_clientes" action="grabar_clientes.php?codigo=123" method="post">
<input type="text" name="cuit" value="20-12345678-6">
<select name="tipo_documento"><option value="1" selected>CUIT</option><option value="3">DNI</option></select>
<select name="tipo_iva"><option value="">--IVA--</option><option value="3" selected="selected">Responsable Inscripto</option></select>
<input type="text" name="razon_social" value="PRUEBA &amp; HIJOS S.A.">
<input type="text" name="direccion" value="Calle 1">
<select name="provincia"><option value="1" selected>Buenos Aires</option></select>
<select name="condicion_pago"><option value="0" selected>--Condicion--</option><option value="2">Contado</option></select>
<select name="vendedor"><option value="100" selected>MALDONADO FERNANDO</option></select>
<!-- <input name="razon_social" value="COMENTADO"> -->
<textarea name="comentarios">nota</textarea>
<input type="submit" name="aceptar" value="Grabar">
</form></body></html>`

test("parseFichaCliente: inputs, select elegido, entidades y sin comentarios", () => {
  const f = P.parseFichaCliente(FICHA)
  assert.equal(f.razon_social, "PRUEBA & HIJOS S.A.")
  assert.equal(f.cuit, "20-12345678-6")
  assert.equal(f.tipo_documento, "CUIT")
  assert.equal(f.tipo_iva, "Responsable Inscripto")
  assert.equal(f.provincia, "Buenos Aires")
  assert.equal(f.condicion_pago, "") // "--Condicion--" con valor 0 = vacío
  assert.equal(f.vendedor, "MALDONADO FERNANDO")
  assert.equal(P.parseFichaCliente("<form name='login'><input name='usuario'></form>"), null)
})

// ── Listados ──
test("clientesDeListado: código, razón social y sin repetidos", () => {
  const filas = [
    { "Razon Social": "Pérez Juan ", Codigo: 10, Vendedor: "FERNANDO MALDONADO", "Ultimp Ped": "2026-10-01", Estado: "Activo" },
    { "Razon Social": "Pérez Juan ", Codigo: 10 },
    { "Razon Social": " ", Apellido: "Gómez", Nombre: "Ana", Codigo: 11 },
    { "Razon Social": "Sin código", Codigo: "" },
  ]
  const c = P.clientesDeListado(filas)
  assert.equal(c.length, 2)
  assert.equal(c[0].razon_social, "Pérez Juan")
  assert.equal(c[0].nombre_norm, "JUAN PEREZ")
  assert.equal(c[0].ultimo_pedido, "2026-10-01")
  assert.equal(c[1].razon_social, "Gómez Ana")
})

test("renglones de remito: R/X, proyecto, m³ y resumen por cliente", () => {
  const filas = [
    { Fecha: "20/10/2026", "N Remito": "RM2 0099-00002744", "N Pedido": "NP2 0001-00002079", Cliente: "PRUEBA SA", Codigo: 10000500, Articulo: "H30-620-10 C (CAN)", Cantidad: 32, Comprobante: "RM2", Deposito: "Canning", Proyecto: "PRO2 0001-00000014" },
    { Fecha: "20/10/2026", "N Remito": "RM2 0099-00002744", "N Pedido": "NP2 0001-00002079", Cliente: "PRUEBA SA", Codigo: 10099001, Articulo: "BOMBA PLUMA", Cantidad: 32, Comprobante: "RM2", Deposito: "Canning", Proyecto: "PRO2 0001-00000014" },
    { Fecha: "18/10/2026", "N Remito": "RM 0001-00002300", "N Pedido": "NP 0001-00001100", Cliente: "Prueba S.A.", Codigo: 10000500, Articulo: "H30-620-10 C (CAN)", Cantidad: "8,5", Comprobante: "RM", Deposito: "REBUCRET", Proyecto: "" },
    { Fecha: "", "N Remito": "", Cliente: "Totales" },
  ]
  const r = P.renglonesRemitos(filas)
  assert.equal(r.length, 3)
  assert.equal(r[0].comprobante, "X")
  assert.equal(r[2].comprobante, "R")
  assert.equal(r[2].m3, 8.5)
  const res = P.resumenRemitosPorCliente(r).get(P.nombreNormalizado("PRUEBA SA"))
  assert.deepEqual(res, { r: 1, x: 1, ultimo: "2026-10-20" })
  assert.equal(P.remitoSugerido(res.r, res.x), null)
  assert.equal(P.remitoSugerido(0, 5), "X")
  assert.equal(P.remitoSugerido(3, 0), "R")
  const lineas = new Map([[10099001, "Servicios"], [10000500, "Hormigon"]])
  const movs = P.movimientosDeProyectos(r, new Set(["PRO2 0001-00000014"]), (c) => lineas.get(c))
  assert.equal(movs.length, 2)
  assert.equal(movs.find((m) => m.articulo === "BOMBA PLUMA").es_hormigon, false)
  assert.equal(movs.find((m) => m.articulo.startsWith("H30")).es_hormigon, true)
})

const PROYECTOS = `<table><tr><td>menu</td></tr></table><table>
<tr><td class="titulo">Codigo</td><td></td><td>Cliente</td><td></td><td>Fecha</td><td></td><td>Entrega Aprobada</td><td></td><td>Monto S/IVA</td><td></td><td style="display:none">Material + Flete C/IVA</td><td></td><td>Certif</td><td></td><td>Restan Material S/IVA</td><td></td><td>Restan Certif</td><td></td><td>Certificados</td><td></td><td>Pend FC S/IVA</td><td></td><!-- <td>A Fact Mat C/IVA</td><td></td> --><td>Rep</td><td></td><td>ACCIONES</td><td></td><td></td><td></td><td></td></tr>
<tr><td><a href="modificar_proyectos.php?codigo=576">PRO 0001-00000030</a></td><td></td><td><a href="modificar_proyectos.php?codigo=576">EMPRESA DE PRUEBA (12345)<br>PAVIMENTO LT 1</a></td><td></td><td>03/07/2026</td><td></td><td>Si</td><td></td><td>$ 583.414.000,00</td><td></td><td style="display: none">$ 359.024.000,00</td><td></td><td>$ 224.390.000,00</td><td></td><td>$ 163.516.781,56</td><td></td><td>$ 1,00</td><td></td><td>0 / 1</td><td></td><td>$ 1,00</td><td></td><!-- <td><a href="modificar_facturasventa.php?proyecto=576">$ 7,986,362.92</a></td><td></td> --><td><a href="reporte_detalleproyecto.php?proyecto=576">VER</a></td><td></td><td><a href="modificar_pedidos.php?proyecto=576&tipo=1">MATERIAL</a></td><td></td><td> Abierto </td><td></td><td></td></tr>
<tr><td><a href="modificar_proyectos.php?codigo=577">PRO2 0001-00000009</a></td><td></td><td><a href="modificar_proyectos.php?codigo=577">OTRA EMPRESA (100)</a></td><td></td><td>26/05/2026</td><td></td><td>Si</td><td></td><td>$ 10,00</td><td></td><td>$ 100,00</td><td></td><td>$ 0,00</td><td></td><td>$ 0,00</td><td></td><td>$ 0,00</td><td></td><td></td><td></td><td></td><td></td><td>VER</td><td></td><td>MATERIAL</td><td></td><td>Abierto</td><td></td><td></td></tr>
<tr><td>Totales:</td><td></td><td>$ 1</td><td></td><td>$ 2</td></tr>
</table>`

test("parseProyectosHtml: código interno, cliente, obra, saldo en % (sin pesos) y estado", () => {
  const ps = P.parseProyectosHtml(PROYECTOS)
  assert.equal(ps.length, 2)
  const p = ps[0]
  assert.equal(p.codigo, 576)
  assert.equal(p.numero, "PRO 0001-00000030")
  assert.equal(p.comprobante, "PRO")
  assert.equal(p.cliente_codigo, 12345)
  assert.equal(p.cliente_nombre, "EMPRESA DE PRUEBA")
  assert.equal(p.obra, "PAVIMENTO LT 1")
  assert.equal(p.fecha, "2026-07-03")
  assert.equal(p.saldo_pct, 45.5) // 163.516.781,56 ÷ 359.024.000
  assert.equal(p.estado_zomatik, "Abierto")
  assert.equal(ps[1].obra, null)
  assert.equal(ps[1].saldo_pct, 0)
  assert.ok(!Object.keys(p).some((k) => /monto|importe|precio/i.test(k)), "no guarda montos")
})

test("pactadoDeAcopio: vacío = por monto; con artículos = m³ de hormigón", () => {
  assert.deepEqual(P.pactadoDeAcopio([]), { tipo: "monto", m3: null })
  assert.deepEqual(P.pactadoDeAcopio([{ Articulo: "H30-620-10 C (CAN)", Cantidad: 300 }, { Articulo: "m3 BOMBEADOS", Cantidad: 300 }]), { tipo: "cantidades", m3: 300 })
})

test("npPendientesDeListado: solo NP y NP2, sin el total en pesos", () => {
  const n = P.npPendientesDeListado([
    { Codigo: "NP2 0001-00002079", Cliente: "X", Total: 2590000, Fecha: "2026-10-19", "F.Entrega": "2026-10-20", Estado: "PEND", Deposito: "Canning", Origen: "Lista" },
    { Codigo: "DP2 0001-00000005", Cliente: "X", Estado: "PEND" },
    { Codigo: "Total", Cliente: "" },
  ])
  assert.equal(n.length, 1)
  assert.equal(n[0].fecha_entrega, "2026-10-20")
  assert.ok(!("Total" in n[0]) && !("total" in n[0]))
})

// ── Vínculos ──
test("clientes: CUIT válido igual o nombre igual = seguro; parecido = dudoso; único de los dos lados", () => {
  const nuestros = [
    { id: "a", name: "Fideicomiso Las Lomas", cuit: "2201" }, // CUIT de relleno: no cuenta
    { id: "b", name: "OBRA DE PRUEBA", cuit: "20-12345678-6" },
    { id: "c", name: "Educación Popular" },
    { id: "d", name: "Ferretería Norte" },
    { id: "e", name: "FERRETERIA NORTE S.A." },
    { id: "f", name: "Nadie Igual" },
  ]
  const z = [
    { codigo: 1, razon_social: "FIDEICOMISO LAS LOMAS", cuit: "2201" },
    { codigo: 2, razon_social: "OTRO NOMBRE", cuit: "20123456786" },
    { codigo: 3, razon_social: "ASOCIACION CIVIL EDUCACION POPULAR" },
    { codigo: 4, razon_social: "FERRETERIA NORTE" },
  ]
  const p = V.proponerClientes(nuestros, z)
  assert.equal(p.get("a").certeza, "seguro")
  assert.equal(p.get("a").candidato.codigo, 1)
  assert.equal(p.get("b").certeza, "seguro")
  assert.equal(p.get("b").motivo, "CUIT igual")
  assert.equal(p.get("c").certeza, "dudoso")
  assert.equal(p.get("d").certeza, "dudoso") // dos nuestros con el mismo nombre
  assert.equal(p.get("e").certeza, "dudoso")
  assert.equal(p.has("f"), false)
})

test("clientes: dos en Zomatik con el mismo nombre → dudoso con el más usado", () => {
  const p = V.proponerClientes([{ id: "a", name: "Juan Pérez" }], [
    { codigo: 1, razon_social: "PEREZ JUAN", remitos_12m: 1 },
    { codigo: 2, razon_social: "JUAN PEREZ", remitos_12m: 9 },
  ])
  assert.equal(p.get("a").certeza, "dudoso")
  assert.equal(p.get("a").candidato.codigo, 2)
})

test("yaEstaEnRebucret y buscarEnZomatik: nunca duplica", () => {
  const nuestros = [{ id: "x", name: "Constructora Sur", zomatik_codigo: null }, { id: "y", name: "Otro", zomatik_codigo: 7 }]
  assert.equal(V.yaEstaEnRebucret({ codigo: 9, razon_social: "CONSTRUCTORA SUR S.R.L." }, nuestros)?.id, "x")
  assert.equal(V.yaEstaEnRebucret({ codigo: 7, razon_social: "Cualquiera" }, nuestros)?.id, "y")
  assert.equal(V.yaEstaEnRebucret({ codigo: 8, razon_social: "Nuevo Cliente" }, nuestros), null)
  const z = [{ codigo: 1, razon_social: "CONSTRUCTORA DEL SUR", cuit: "30712345671" }, { codigo: 2, razon_social: "SUR VIAL" }]
  assert.deepEqual(V.buscarEnZomatik("constr sur", z).map((x) => x.codigo), [1])
  assert.deepEqual(V.buscarEnZomatik("71234567", z).map((x) => x.codigo), [1])
  assert.deepEqual(V.buscarEnZomatik("su", z), [])
})

test("fórmulas: nombre igual, reglas de la spec y dudosas", () => {
  const arts = [
    { codigo: 1, nombre: "H21-620-15 B (HUD)", linea: "Hormigon" },
    { codigo: 2, nombre: "H30-620-10 C (CAN)", linea: "Hormigon" },
    { codigo: 3, nombre: "H25-612-15 B (CAN)", linea: "Hormigon" },
    { codigo: 4, nombre: "H25-GUNITADO 10 (CAN)", linea: "Hormigon" },
    { codigo: 5, nombre: "H21-620-15 B (HUD) PELQUE", linea: "Hormigon" },
    { codigo: 6, nombre: "H17-620-15 B (CAN)", linea: "Hormigon" },
    { codigo: 7, nombre: "BOMBA PLUMA", linea: "Servicios" },
  ]
  const fs = [
    { id: "a", name: "H30-620-10 C (CAN)", planta: "Canning" },
    { id: "b", name: "H21-620-15 B", planta: "Hudson" },
    { id: "c", name: "H25-6/12-15 B", planta: "Canning" },
    { id: "d", name: "H25-GUN 10", planta: "Canning" },
    { id: "e", name: "H21-620-15 B PELQUE", planta: "Hudson" },
    { id: "f", name: "H17-6/20 B", planta: "Canning" },
    { id: "g", name: "Cordones", planta: "Canning" },
  ]
  const p = V.proponerFormulas(fs, arts)
  assert.equal(p.get("a").candidato.codigo, 2)
  assert.equal(p.get("a").motivo, "Nombre igual")
  assert.equal(p.get("b").candidato.codigo, 1)
  assert.equal(p.get("b").certeza, "seguro")
  assert.equal(p.get("c").candidato.codigo, 3)
  assert.equal(p.get("d").candidato.codigo, 4)
  assert.equal(p.get("e").candidato.codigo, 5)
  assert.equal(p.get("f").certeza, "dudoso")
  assert.equal(p.get("f").candidato.codigo, 6)
  assert.equal(p.has("g"), false)
})

test("proyectos ↔ obras: solo entre las obras del cliente vinculado", () => {
  const obras = [
    { id: "o1", name: "PAVIMENTO", client_id: "c1" },
    { id: "o2", name: "Cordones", client_id: "c1" },
    { id: "o3", name: "Única", client_id: "c2" },
  ]
  const clientes = new Map([[10, "c1"], [20, "c2"]])
  const p = V.proponerProyectos(
    [
      { codigo: 1, numero: "PRO 1", cliente_codigo: 10, obra: "Cordones" },
      { codigo: 2, numero: "PRO 2", cliente_codigo: 10, obra: "PAVIMENTO LT 1" },
      { codigo: 3, numero: "PRO 3", cliente_codigo: 20, obra: null },
      { codigo: 4, numero: "PRO 4", cliente_codigo: 99, obra: "Cordones" },
    ],
    obras,
    clientes,
  )
  assert.equal(p.get(1).certeza, "seguro")
  assert.equal(p.get(1).candidato.id, "o2")
  assert.equal(p.get(2).certeza, "dudoso")
  assert.equal(p.get(2).candidato.id, "o1")
  assert.equal(p.get(3).certeza, "dudoso")
  assert.equal(p.has(4), false) // cliente sin vincular
})

// ── Acopios (solo m³) ──
test("saldo por monto: ≈ m³ = remitido × saldo % ÷ consumido %", () => {
  const s = A.saldoAcopio({ saldo_pct: 2.6, remitido_m3: 682 })
  assert.equal(s.estimado, true)
  assert.equal(s.consumidoPct, 97.4)
  assert.equal(s.saldoM3, 18.2)
  assert.equal(A.saldoAcopio({ saldo_pct: 100, remitido_m3: 0 }).saldoM3, null) // sin entregas no se puede estimar
  assert.equal(A.saldoAcopio({ saldo_pct: -1, remitido_m3: 404 }).saldoM3, 0)
})

test("saldo por cantidades: exacto", () => {
  const s = A.saldoAcopio({ tipo: "cantidades", pactado_m3: 300, saldo_pct: null, remitido_m3: 180 })
  assert.equal(s.estimado, false)
  assert.equal(s.saldoM3, 120)
  assert.equal(s.saldoPct, 40)
})

test("avisos: bajo con 7 días o 15 %, agotado con saldo 0", () => {
  assert.equal(A.estadoAcopio({ saldo_pct: 2.6, remitido_m3: 682 }, 0), "bajo") // menos del 15 %
  assert.equal(A.estadoAcopio({ saldo_pct: 40, remitido_m3: 180 }, 0), "abierto") // ≈ 120 m³
  assert.equal(A.estadoAcopio({ saldo_pct: 40, remitido_m3: 180 }, 130), "bajo") // no alcanza para lo de 7 días
  assert.equal(A.estadoAcopio({ saldo_pct: 0, remitido_m3: 400 }, 0), "agotado")
  assert.equal(A.estadoAcopio({ saldo_pct: 50, remitido_m3: 1, estado: "cerrado" }, 0), "cerrado")
  assert.equal(A.estadoAcopio({ saldo_pct: null, remitido_m3: 0 }, 0), "abierto")
})

test("programado: total a futuro y próximos 7 días; detalle por día con acumulado", () => {
  const p = A.programadoDesde([{ fecha: "2026-10-20", m3: 10 }, { fecha: "2026-10-21", m3: 24 }, { fecha: "2026-10-27", m3: 8 }, { fecha: "2026-10-28", m3: 30 }], "2026-10-21")
  assert.deepEqual(p, { total: 62, proximos: 32 })
  const d = A.detallePorDia([
    { fecha: "2026-10-10", remito: "R1", articulo: "H30", m3: 47 },
    { fecha: "2026-10-14", remito: "R2", articulo: "H30", m3: 36.5 },
    { fecha: "2026-10-14", remito: "R2", articulo: "BOMBA", m3: 36.5, es_hormigon: false },
  ])
  assert.equal(d.length, 2)
  assert.equal(d[0].remito, "R2")
  assert.equal(d[0].acumulado, 83.5)
})

// ── Foto: lo que falta leer de a poco ──
test("tramos de historia y pendientes de ficha y tipo", () => {
  const abiertos = [{ codigo: 1, fecha: "2023-05-01" }, { codigo: 2, fecha: "2026-09-01" }]
  const t = F.tramosHistoria([], abiertos, "2025-10-21")
  assert.equal(t[0].hasta, "2025-10-20")
  assert.equal(t[t.length - 1].desde, "2023-05-01")
  assert.ok(t.every((x) => x.desde <= x.hasta))
  assert.deepEqual(F.tramosHistoria([{ codigo: 1, numero: "", fecha: "2023-05-01", estado: "abierto", historia_leida_at: "2026-10-01", tipo: null }], abiertos, "2025-10-21"), [])
  assert.deepEqual(F.proyectosSinTipo([{ codigo: 2, numero: "", fecha: null, estado: "abierto", historia_leida_at: null, tipo: "monto" }], abiertos), [1])
  const clientes = P.clientesDeListado([{ "Razon Social": "PRUEBA", Codigo: 5 }, { "Razon Social": "OTRO", Codigo: 6 }])
  const renglones = P.renglonesRemitos([{ Fecha: "01/10/2026", "N Remito": "RM 1", Cliente: "Prueba", Cantidad: 1, Comprobante: "RM" }])
  assert.deepEqual(F.fichasPendientes(clientes, renglones, []), [5])
  assert.deepEqual(F.fichasPendientes(clientes, renglones, [{ codigo: 5, ficha_leida_at: new Date().toISOString() }]), [])
})

test("filas a grabar: mismas claves en todo el lote y sin montos", () => {
  const foto = {
    inicio: "2026-10-21T06:30:00Z", hoy: "2026-10-21", desde12: "2025-10-21",
    clientes: P.clientesDeListado([{ "Razon Social": "A", Codigo: 1 }, { "Razon Social": "B", Codigo: 2, Vendedor: "X" }]),
    articulos: [], renglones12: P.renglonesRemitos([{ Fecha: "01/10/2026", "N Remito": "RM2 1", Cliente: "A", Cantidad: 4, Comprobante: "RM2", Proyecto: "PRO 1", Codigo: 9, Articulo: "H21" }]),
    proyectos: P.parseProyectosHtml(PROYECTOS), historia: { renglones: [], completaPara: [] }, tipos: [], fichas: [], npPendientes: [],
  }
  const cli = F.filasClientes(foto)
  assert.deepEqual(Object.keys(cli[0]).sort(), Object.keys(cli[1]).sort())
  assert.equal(cli[0].remitos_x_12m, 1)
  const pr = F.filasProyectos(foto)
  assert.deepEqual(Object.keys(pr[0]).sort(), Object.keys(pr[1]).sort())
  for (const fila of [...cli, ...pr]) assert.ok(!Object.keys(fila).some((k) => /monto|importe|precio|total/i.test(k)))
  const m = F.filasMovimientos(foto, ["PRO 1"], () => "Hormigon")
  assert.equal(m.delAnio.length, 1)
  assert.equal(F.totalesPorProyecto(m.delAnio.map((x) => ({ ...x }))).get("PRO 1").m3, 4)
})

// ── Lista cerrada de rutas: en Z0 nada que escriba ──
test("rutaPermitida: solo lectura", async () => {
  const { rutaPermitida } = await import("../zomatik/cliente.ts")
  for (const ok of [["listado_clientes.php", "GET"], ["listado_clientes.php?enviado=1", "POST"], ["reporte_remitosventa.php?enviado=1", "POST"], ["modificar_clientes.php?codigo=12345", "GET"], ["exportar_acopio.php?acopio=590", "GET"], ["home.php", "POST"], ["index.php?a=1", "POST"]])
    assert.equal(rutaPermitida(ok[0], ok[1]), true, ok.join(" "))
  for (const no of [
    ["grabar_clientes.php?codigo=0", "POST"], ["manage_pedidos.php?pedidos_unico=1", "GET"], ["modificar_pedidos.php?proyecto=576&tipo=1", "GET"],
    ["modificar_remitos.php?pedido=1", "GET"], ["modificar_clientes.php", "GET"], ["modificar_clientes.php?codigo=1", "POST"], ["generar_acopio.php?acopio=1", "GET"],
    ["set_pedidos_destacado.php?codigo=1", "GET"], ["_getnumerofactura.php?fcomprobante=7", "GET"], ["_validarcuit.php?fcuit=1", "GET"], ["listado_clientes.php", "POST"],
  ])
    assert.equal(rutaPermitida(no[0], no[1]), false, no.join(" "))
})

test("lista cerrada: solo los 7 listados que se usan; redirecciones validadas", async () => {
  const { rutaPermitida, rutaDeLocation } = await import("../zomatik/cliente.ts")
  for (const l of ["listado_clientes.php", "listado_articulos.php", "reporte_remitosventa.php", "listado_proyectos.php", "listado_pedidos.php", "reporte_remitoscompra.php", "reporte_movimientosdestock.php"]) {
    assert.equal(rutaPermitida(l, "GET"), true, l)
    assert.equal(rutaPermitida(`${l}?enviado=1`, "POST"), true, l)
  }
  for (const l of ["listado_remitos.php", "listado_obras.php", "reporte_entrega.php", "listado_tipos_factura.php"]) {
    assert.equal(rutaPermitida(l, "GET"), false, l)
    assert.equal(rutaPermitida(`${l}?enviado=1`, "POST"), false, l)
  }
  assert.equal(rutaDeLocation("home.php", "index.php?a=1"), "home.php")
  assert.equal(rutaDeLocation("/listado_clientes.php?enviado=1", "listado_clientes.php"), "listado_clientes.php?enviado=1")
  assert.equal(rutaDeLocation("https://concretus.zomatik.com/grabar_pedidos.php?codigo=0", "home.php"), "grabar_pedidos.php?codigo=0")
  assert.equal(rutaPermitida(rutaDeLocation("grabar_pedidos.php?codigo=0", "home.php"), "GET"), false)
  assert.equal(rutaDeLocation("https://otro.sitio.com/home.php", "home.php"), null)
})

test("saldo % acotado y última entrega solo con hormigón; no borrar si la lectura cae mucho", () => {
  assert.equal(P.saldoPorcentaje(1, 1e9), 999)
  assert.equal(P.saldoPorcentaje(1, -1e9), -999)
  assert.equal(P.saldoPorcentaje(0, 5), null)
  const t = F.totalesPorProyecto([
    { proyecto_numero: "PRO 1", fecha: "2026-10-01", m3: 10, es_hormigon: true },
    { proyecto_numero: "PRO 1", fecha: "2026-10-05", m3: 10, es_hormigon: false },
  ]).get("PRO 1")
  assert.deepEqual(t, { m3: 10, ultima: "2026-10-01" })
  assert.equal(F.puedeBorrarViejos(140, 147), true)
  assert.equal(F.puedeBorrarViejos(20, 147), false)
  assert.equal(F.puedeBorrarViejos(0, 3), false)
  assert.equal(F.puedeBorrarViejos(3, 5), true)
})

test("export: se permite bajar el archivo generado solo de los listados que se usan", async () => {
  const { rutaPermitida } = await import("../zomatik/cliente.ts")
  assert.equal(rutaPermitida("output/reporte_remitosventa.xlsx", "GET"), true)
  assert.equal(rutaPermitida("output/exportar_acopio.xlsx", "GET"), true)
  assert.equal(rutaPermitida("output/listado_remitos.xlsx", "GET"), false)
  assert.equal(rutaPermitida("output/../grabar_pedidos.xlsx", "GET"), false)
  assert.equal(rutaPermitida("output/listado_clientes.xlsx", "POST"), false)
})

// ── Reporte de producción (control del despacho contra Zomatik, 20/11): solo el GET y el POST exacto ──
test("reporte_produccion.php: pasan el GET y el POST exactos; ni ?enviado=1, ni el export, ni nada que escriba", async () => {
  const { rutaPermitida } = await import("../zomatik/cliente.ts")
  const { cuerpoReporteProduccionValido, LISTADOS } = await import("../zomatik/web.ts")
  assert.equal(rutaPermitida("reporte_produccion.php", "GET"), true)
  assert.equal(rutaPermitida("reporte_produccion.php", "POST"), true)
  assert.equal(LISTADOS.includes("reporte_produccion.php"), false, "no es un listado: no habilita ?enviado=1 ni el export")
  for (const no of [
    ["reporte_produccion.php?enviado=1", "POST"], ["reporte_produccion.php?enviado=1", "GET"], ["reporte_produccion.php?exportar=1", "GET"],
    ["output/reporte_produccion.xlsx", "GET"], ["output/reporte_produccion.xlsx", "POST"], ["Reporte_Produccion.php", "POST"],
    ["grabar_produccion.php", "POST"], ["grabar_ordenfabricacion.php?codigo=0", "POST"], ["manage_produccion.php?x=1", "GET"], ["manage_ordenfabricacion.php?ordenfabricacion_unico=1", "GET"],
    ["modificar_ordenfabricacion.php", "GET"], ["listado_ordenfabricacion.php", "GET"],
  ])
    assert.equal(rutaPermitida(no[0], no[1]), false, no.join(" "))
  // El cuerpo: solo la búsqueda desde una fecha
  assert.equal(cuerpoReporteProduccionValido("enviado=1&exportar=0&bus_fechad=2026-11-13"), true)
  for (const malo of [
    "enviado=1&exportar=1&bus_fechad=2026-11-13", // exportar
    "enviado=1&exportar=0&bus_fechad=2026-11-13&otro=1", // un campo de más
    "exportar=0&enviado=1&bus_fechad=2026-11-13", // otro orden
    "enviado=1&exportar=0&bus_fechad=13/11/2026",
    "enviado=1&exportar=0&bus_fechad=2026-11-13\nexportar=1",
    "enviado=1&exportar=0",
    "",
    null,
    undefined,
  ])
    assert.equal(cuerpoReporteProduccionValido(malo), false, String(malo))
})

test("reporte_produccion.php: un cuerpo que no es el exacto no sale; el exacto sale una vez y exige la sucursal 18 en la respuesta", async (t) => {
  const { fetchRaw, fetchReporteProduccion, exigirSucursalDePagina, ZomatikError } = await import("../zomatik/cliente.ts")
  const { readFileSync } = await import("node:fs")
  // Sin el comentario de arriba (Zomatik sirve ISO-8859-1; el resto de la página es ASCII)
  const html = readFileSync(new URL("../__fixtures__/control-produccion/reporte-produccion.html", import.meta.url), "utf8").replace(/<!--[\s\S]*?-->/, "")
  const en17 = html.replace('<option value="17">', '<option value="17" selected>').replace('<option value="18" selected>', '<option value="18">')
  const pedidos = []
  let respuesta = html
  t.mock.method(globalThis, "fetch", async (url, init) => {
    pedidos.push({ url: String(url), metodo: init?.method, cuerpo: init?.body ?? null })
    return new Response(/home\.php$/.test(String(url)) ? "<html>home</html>" : respuesta, { status: 200 })
  })
  const s = { cookie: "PHPSESSID=prueba" }
  for (const malo of ["enviado=1&exportar=1&bus_fechad=2026-11-13", "enviado=1&exportar=0&bus_fechad=2026-11-13&x=1", new URLSearchParams({ enviado: "1", exportar: "0", bus_fechad: "2026-11-13" })])
    await assert.rejects(fetchRaw(s, "reporte_produccion.php", { method: "POST", body: malo }), (e) => e instanceof ZomatikError && e.codigo === "ruta_no_permitida")
  await assert.rejects(fetchRaw(s, "reporte_produccion.php?enviado=1", { method: "POST", body: "enviado=1&exportar=0&bus_fechad=2026-11-13" }), (e) => e.codigo === "ruta_no_permitida")
  assert.equal(pedidos.length, 0, "nada salió a Zomatik")
  // El pedido bueno: elegir la sucursal 18 y UN solo POST con el cuerpo exacto
  const r = await fetchReporteProduccion(s, "2026-11-13")
  assert.equal(r, html)
  assert.deepEqual(pedidos.map((p) => `${p.metodo} ${p.url.split("/").pop()} ${p.cuerpo}`), ["POST home.php selsuc=18", "POST reporte_produccion.php enviado=1&exportar=0&bus_fechad=2026-11-13"])
  await assert.rejects(fetchReporteProduccion(s, "13/11/2026"), /fecha inválida/)
  // La respuesta muestra otra sucursal (la 17 de Concretus): se rechaza
  respuesta = en17
  await assert.rejects(fetchReporteProduccion(s, "2026-11-13"), /otra sucursal \(17\)/)
  assert.throws(() => exigirSucursalDePagina(en17, "18", "el reporte de producción"), /otra sucursal/)
  assert.throws(() => exigirSucursalDePagina("<html><table></table></html>", "18", "el reporte de producción"), /No se ve la sucursal/)
  assert.doesNotThrow(() => exigirSucursalDePagina(html, "18", "el reporte de producción"))
})

// ── Cruce por fechas, m³ y planta (idea de Bautista) ──
const C = await import("../zomatik/cruce.ts")
const PR = await import("../zomatik/propuestas.ts")
const dias = (pares) => { const m = new Map(); for (const [f, pl, m3] of pares) C.agregarDia(m, f, pl, m3); return m }

test("cruzar: mismos días y m³ en la misma planta; Zomatik remite hasta 3 días después y junta días", () => {
  const n = dias([["2026-05-04", "Canning", 8], ["2026-05-05", "Canning", 8], ["2026-05-12", "Canning", 16], ["2026-06-01", "Hudson", 7]])
  const z = dias([["2026-05-06", "Canning", 16], ["2026-05-12", "Canning", 16], ["2026-06-01", "Hudson", 7]])
  const e = C.cruzar(z, n)
  assert.equal(e.comunes, 3)
  assert.equal(e.ratio, 1)
  assert.equal(e.pct, 1) // 16 (dos días juntos) + 16 + 7 contra 8 + 8 + 16 + 7
  assert.equal(e.cubre, 1)
  assert.match(C.textoEvidencia(e), /^3 días en común de 3, 100 % de los m³/)
  assert.equal(C.confianza(e, 0), "alta")
  assert.equal(e.pares.length, 3)
})

test("cruzar: otra planta no cuenta; sin coincidencias con movimiento de los dos lados = baja", () => {
  const n = dias([["2026-05-04", "Hudson", 8], ["2026-05-20", "Hudson", 8]])
  const z = dias([["2026-05-04", "Canning", 8], ["2026-05-20", "Canning", 8]])
  const e = C.cruzar(z, n)
  assert.equal(e.comunes, 0)
  assert.equal(e.otraPlanta, 2)
  assert.equal(C.contradice(e), true)
  assert.equal(C.confianza(e, 1), "baja")
  assert.equal(C.cruzar(dias([["2026-03-01", "Canning", 8]]), dias([["2026-03-01", "Canning", 8]])).zd, 0) // antes del 13/04 no cuenta
})

test("confianza: un solo día = media; m³ muy distintos no es alta; nombre igual sin datos = media", () => {
  const uno = C.cruzar(dias([["2026-05-04", "Canning", 10]]), dias([["2026-05-04", "Canning", 10]]))
  assert.equal(C.confianza(uno, 1), "media")
  const lejos = C.cruzar(dias([["2026-05-04", "Canning", 40], ["2026-05-08", "Canning", 40], ["2026-05-09", "Canning", 40]]), dias([["2026-05-04", "Canning", 8], ["2026-05-08", "Canning", 8], ["2026-05-09", "Canning", 8]]))
  assert.equal(lejos.comunes, 3)
  assert.notEqual(C.confianza(lejos, 0), "alta")
  assert.equal(C.confianza(C.cruzar(new Map(), new Map()), 1, 2), "media")
})

test("genéricos y duplicados nuestros", () => {
  assert.equal(C.esGenerico("MOSTRADOR FABRICA"), true)
  assert.equal(C.esGenerico("Consumidor Final"), true)
  assert.equal(C.esGenerico("VARIOS"), true)
  assert.equal(C.esGenerico(" "), true)
  assert.equal(C.esGenerico("Constructora Sur"), false)
  const dup = C.duplicadosNuestros([{ id: "a", name: "LA TERCERA" }, { id: "b", name: "Fideicomiso La Tercera" }, { id: "c", name: "Otro" }, { id: "d", name: "Otro", active: false }])
  assert.match(dup.get("a"), /posible duplicado de «Fideicomiso La Tercera»/)
  assert.equal(dup.has("c"), false)
  assert.equal(C.plantaDeDeposito("REBUCRET"), "Hudson")
  assert.equal(C.plantaDeDeposito("Canning"), "Canning")
})

// Datos de prueba inventados para armarPropuestas
const RD = (cn, f, pl, m3, arts = [500]) => ({ cliente_norm: cn, fecha: f, planta: pl, m3, articulos: arts })
const DESP = (cid, f, pl, m3, fid = "f1", obra = "o1") => ({ client_id: cid, construction_site_id: obra, formula_id: fid, planta: pl, fecha: f, m3, obra: "Obra", formula: "H30" })
function datosPrueba() {
  const zcli = [
    { codigo: 1, razon_social: "CONSTRUCTORA DEL OESTE SRL", remitos_r_12m: 4, remitos_x_12m: 0, estado: "Activo" },
    { codigo: 2, razon_social: "JUAN PEREZ", remitos_r_12m: 0, remitos_x_12m: 2, estado: "Activo" },
    { codigo: 3, razon_social: "MOSTRADOR FABRICA", remitos_r_12m: 9, remitos_x_12m: 0, estado: "Activo" },
    { codigo: 4, razon_social: "ACME SA", remitos_r_12m: 1, remitos_x_12m: 0, estado: "Activo" },
  ]
  const remitosDia = [
    RD(P.nombreNormalizado("CONSTRUCTORA DEL OESTE SRL"), "2026-05-04", "Canning", 16), RD(P.nombreNormalizado("CONSTRUCTORA DEL OESTE SRL"), "2026-05-11", "Canning", 24), RD(P.nombreNormalizado("CONSTRUCTORA DEL OESTE SRL"), "2026-06-02", "Canning", 8),
    RD(P.nombreNormalizado("JUAN PEREZ"), "2026-07-01", "Hudson", 6), RD(P.nombreNormalizado("JUAN PEREZ"), "2026-07-09", "Hudson", 6),
    RD(P.nombreNormalizado("MOSTRADOR FABRICA"), "2026-05-04", "Canning", 16), RD(P.nombreNormalizado("MOSTRADOR FABRICA"), "2026-05-11", "Canning", 24),
  ]
  const despachos = [
    DESP("x", "2026-05-04", "Canning", 8), DESP("x", "2026-05-04", "Canning", 8), DESP("x", "2026-05-11", "Canning", 24), DESP("x", "2026-06-02", "Canning", 8),
    DESP("p", "2026-07-01", "Hudson", 6, "f2", "o2"), DESP("p", "2026-07-09", "Hudson", 6, "f2", "o2"),
  ]
  return {
    clientes: [{ id: "x", name: "Obra Barrio Norte", active: true }, { id: "p", name: "Pérez Juan", active: true }, { id: "q", name: "PEREZ JUAN", active: true }],
    zcli, despachos, remitosDia,
    formulas: [{ id: "f1", name: "H30-620-10 C (CAN)", planta: "Canning" }, { id: "f2", name: "H21 especial", planta: "Hudson" }],
    articulos: [{ codigo: 500, nombre: "H30-620-10 C (CAN)", linea: "Hormigon" }, { codigo: 501, nombre: "H21-620-15 B (HUD)", linea: "Hormigon" }],
    proyectos: [{ codigo: 9, numero: "PRO 0001-00000009", cliente_codigo: 1, cliente_nombre: "CONSTRUCTORA DEL OESTE SRL", obra: "Barrio Norte" }],
    movimientos: [{ proyecto_numero: "PRO 0001-00000009", fecha: "2026-05-11", m3: 24, deposito: "Canning" }, { proyecto_numero: "PRO 0001-00000009", fecha: "2026-06-02", m3: 8, deposito: "Canning" }],
    obras: [{ id: "o1", name: "Barrio Norte", client_id: "x" }, { id: "o2", name: "Casa", client_id: "p" }],
  }
}

test("armarPropuestas: candidato solo por fechas aunque el nombre no se parezca; genéricos fuera; duplicados marcados", () => {
  const d = datosPrueba()
  const r = PR.armarPropuestas(d)
  const x = r.clientes.find((c) => c.id === "x")
  assert.equal(x.propuesta.codigo, 1) // "Obra Barrio Norte" ↔ CONSTRUCTORA DEL OESTE: solo por fechas
  assert.equal(x.propuesta.confianza, "alta")
  assert.match(x.propuesta.evidencia, /3 días en común de 3, 100 % de los m³/)
  assert.match(x.propuesta.evidencia, /artículo igual a la fórmula/)
  assert.ok(!x.candidatos.some((k) => k.codigo === 3), "el genérico no se propone")
  const p = r.clientes.find((c) => c.id === "p"), q = r.clientes.find((c) => c.id === "q")
  assert.match(p.duplicado, /posible duplicado/)
  assert.equal([p, q].filter((c) => c.propuesta?.codigo === 2 && c.propuesta.confianza !== "baja").length, 1) // un código, un cliente nuestro
  const yo = r.zomatikAnio.find((z) => z.codigo === 3)
  assert.equal(yo.generico, true)
  assert.equal(yo.cubre, null)
  assert.equal(r.zomatikAnio.find((z) => z.codigo === 1).cubre.id, "x") // al revés: quién cubre sus días
  assert.equal(r.conteos.clientes.faltan, 3)
})

test("armarPropuestas: fórmulas por el artículo de los remitos y proyectos ↔ obra por los despachos", () => {
  const r = PR.armarPropuestas(datosPrueba())
  const f1 = r.formulas.find((f) => f.id === "f1")
  assert.equal(f1.propuesta.codigo, 500)
  assert.equal(f1.propuesta.confianza, "alta") // nombre igual
  assert.equal(f1.ranking[0].codigo, 500)
  assert.equal(f1.ranking[0].pct, 100)
  const pr = r.proyectos.find((p) => p.codigo === 9)
  assert.equal(pr.propuesta.id, "o1")
  assert.match(pr.propuesta.evidencia, /2 días en común de 2/)
})

test("Ver días: lado a lado con los días que coinciden marcados", () => {
  const d = datosPrueba()
  const v = PR.diasCliente(d, "x", 1)
  assert.equal(v.nuestros.length, 4)
  assert.ok(v.nuestros.every((n) => n.coincide))
  assert.equal(v.zomatik.length, 3)
  assert.ok(v.zomatik.every((z) => z.coincide))
  assert.equal(v.zomatik[0].deposito, "Canning (116)")
  const vp = PR.diasProyecto(d, 9, "o1")
  assert.equal(vp.zomatik.filter((z) => z.coincide).length, 2)
  assert.equal(vp.nuestros.filter((n) => n.coincide).length, 2)
  const vf = PR.diasFormula(d, "f1", 500, new Map([["x", P.nombreNormalizado("CONSTRUCTORA DEL OESTE SRL")]]))
  assert.match(vf.evidencia, /3 de 3 días \(100 %\)/)
})

test("remitosPorDia: suma m³ de hormigón por cliente, día y planta; sin bombeo", () => {
  const ren = P.renglonesRemitos([
    { Fecha: "04/05/2026", "N Remito": "RM 1", Cliente: "Acme SA", Codigo: 500, Articulo: "H30-620-10 C (CAN)", Cantidad: 8, Comprobante: "RM", Deposito: "Canning" },
    { Fecha: "04/05/2026", "N Remito": "RM 2", Cliente: "ACME S.A.", Codigo: 500, Articulo: "H30-620-10 C (CAN)", Cantidad: 8, Comprobante: "RM", Deposito: "Canning" },
    { Fecha: "04/05/2026", "N Remito": "RM 2", Cliente: "ACME S.A.", Codigo: 10099001, Articulo: "BOMBA PLUMA", Cantidad: 16, Comprobante: "RM", Deposito: "Canning" },
  ])
  const r = C.remitosPorDia(ren)
  assert.equal(r.length, 1)
  assert.equal(r[0].m3, 16)
  assert.equal(r[0].remitos, 2)
  assert.deepEqual(r[0].articulos, [500])
})

// ── Buscador unificado y duplicados (regla de Bautista del 21/10/2026) ──
const B = await import("../clientes-buscar.ts")
const NUESTROS = [
  { id: "t", name: "Fideicomiso La Tercera", cuit: "30-71234567-1", obras: ["Pavimento LT 1", "Cordones"], active: true, zomatik_codigo: 22 },
  { id: "m", name: "MERVA SA", cuit: "2203", phone: "11 4567-8901", alias: ["Merva Construcciones"], active: true },
  { id: "v", name: "Viejo Cliente", active: false },
]
const ZOM = [
  { codigo: 22, razon_social: "FIDEICOMISO LA TERCERA", cuit: "30712345671" },
  { codigo: 30, razon_social: "CONSTRUCTORA DEL OESTE SRL", cuit: "20-12345678-6", telefono: "2215550000", remitos_12m: 4 },
  { codigo: 31, razon_social: "VIEJO CLIENTE", estado: "Activo" },
]

test("buscar: sin tildes, por partes de palabra, en cualquier orden", () => {
  const r = B.buscarClientes("terc fide", NUESTROS, ZOM)
  assert.deepEqual(r.rebucret.map((x) => x.id), ["t"])
  assert.equal(r.zomatik.length, 0) // el de Zomatik está vinculado: aparece como nuestro, nunca para traer
  assert.equal(B.buscarClientes("CONSTRUC oest", NUESTROS, ZOM).zomatik[0].codigo, 30)
})

test("buscar: por CUIT o DNI con o sin guiones, por obra, por alias y por teléfono", () => {
  assert.equal(B.buscarClientes("30712345671", NUESTROS, ZOM).rebucret[0].id, "t")
  assert.equal(B.buscarClientes("12345678", NUESTROS, ZOM).zomatik[0].codigo, 30) // DNI dentro del CUIT
  const o = B.buscarClientes("cordones", NUESTROS, ZOM).rebucret[0]
  assert.equal(o.id, "t")
  assert.match(o.via, /obra/)
  assert.match(B.buscarClientes("merva constr", NUESTROS, ZOM).rebucret[0].via, /alias/)
  assert.equal(B.buscarClientes("4567-8901", NUESTROS, ZOM).rebucret[0].id, "m")
  assert.equal(B.buscarClientes("221 555 0000", NUESTROS, ZOM).zomatik[0].codigo, 30)
})

test("buscar: dados de baja marcados; mismo nombre en Zomatik no se ofrece para traer; parecidos con errores de tipeo", () => {
  const v = B.buscarClientes("viejo", NUESTROS, ZOM)
  assert.equal(v.rebucret[0].dado_de_baja, true)
  assert.equal(v.zomatik.length, 0)
  const p = B.buscarClientes("merba", NUESTROS, ZOM)
  assert.equal(p.rebucret.length, 0)
  assert.equal(p.parecidos[0].id, "m")
})

test("documento: CUIT con verificador o DNI; mismo documento aunque cambie el formato", () => {
  assert.equal(B.documentoValido("20-12345678-6").tipo, "CUIT")
  assert.equal(B.documentoValido("20-12345678-5"), null)
  assert.equal(B.documentoValido("12.345.678").tipo, "DNI")
  assert.equal(B.documentoValido("1111111"), null)
  assert.equal(B.mismoDocumento("20-12345678-6", "20123456786"), true)
  assert.equal(B.mismoDocumento("12345678", "20-12345678-6"), true)
  assert.equal(B.mismoDocumento("2203", "2203"), false) // CUIT de relleno: no cuenta
})

test("alta: mismo CUIT en Rebucret o Zomatik no deja crear; nombres parecidos piden confirmar", () => {
  const a = B.verificarAlta({ nombre: "Otro nombre", cuit: "20-12345678-6" }, NUESTROS, ZOM)
  assert.equal(a.mismoDoc[0].tipo, "zomatik")
  assert.equal(a.mismoDoc[0].id, "30")
  const b = B.verificarAlta({ nombre: "Merva S.A.", cuit: "30-70000000-7" }, NUESTROS, ZOM)
  assert.equal(b.mismoDoc.length, 0)
  assert.equal(b.parecidos[0].id, "m")
  assert.match(b.parecidos[0].motivo, /mismo nombre/)
  assert.equal(B.verificarAlta({ nombre: "Panadería Nueva", cuit: null }, NUESTROS, ZOM).parecidos.length, 0)
})

test("duplicados nuestros: mismo CUIT, nombre muy parecido, mismas obras (no las genéricas)", () => {
  const d = B.detectarDuplicados([
    { id: "1", name: "MERVA", obras: ["Casa"] },
    { id: "2", name: "MERVA SA", obras: ["Casa"] },
    { id: "3", name: "Juan Pérez", cuit: "20-12345678-6" },
    { id: "4", name: "Pérez Construcciones", cuit: "20123456786", obras: ["Barrio El Ombú", "Torre Sur"] },
    { id: "5", name: "Otra Empresa", obras: ["Barrio El Ombu", "Torre Sur"] },
    { id: "7", name: "Contratista Tres", obras: ["Torre Sur"] },
    { id: "6", name: "Dado de baja", active: false, cuit: "20123456786" },
  ])
  const par = (a, b) => d.find((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a))
  assert.match(par("1", "2").motivos.join(), /mismo nombre/)
  assert.ok(!par("1", "2").motivos.join().includes("obras"), "Casa es genérica")
  assert.match(par("3", "4").motivos.join(), /mismo CUIT/)
  assert.match(par("4", "5").motivos.join(), /mismas obras/)
  assert.equal(par("5", "7"), undefined) // una sola obra igual y nombres distintos: no alcanza
  assert.equal(d.some((p) => p.a === "6" || p.b === "6"), false)
  assert.equal(B.normalizarAlias("  Merva   Construcciónes "), "merva construcciones")
})

test("alta: el CUIT de Zomatik de un cliente ya vinculado es conflicto con el nuestro (también inactivos de Zomatik)", () => {
  const nuestros = [{ id: "n1", name: "Obra Lopez", zomatik_codigo: 40, active: true }]
  const zom = [{ codigo: 40, razon_social: "LOPEZ HNOS SA", cuit: "30-71234567-1" }, { codigo: 41, razon_social: "VIEJA SA", cuit: "20-12345678-6", estado: "Invisible" }]
  const a = B.verificarAlta({ nombre: "Lopez Hermanos", cuit: "30712345671" }, nuestros, zom)
  assert.equal(a.mismoDoc.length, 1)
  assert.equal(a.mismoDoc[0].tipo, "rebucret")
  assert.equal(a.mismoDoc[0].id, "n1")
  assert.match(a.mismoDoc[0].motivo, /cliente de Zomatik/)
  const b = B.verificarAlta({ nombre: "Otra", cuit: "20-12345678-6" }, nuestros, zom)
  assert.equal(b.mismoDoc[0].tipo, "zomatik")
  assert.match(b.mismoDoc[0].motivo, /inactivo/)
  assert.equal(B.verificarAlta({ nombre: "Otra", cuit: "12345678" }, nuestros, zom).mismoDoc.length, 1) // con DNI también se controla
})

test("unificados: el buscador y el alta ofrecen el cliente que quedó, no «reactivalo»", () => {
  const nuestros = [
    { id: "q", name: "MERVA SA", active: true },
    { id: "s", name: "Merva vieja", active: false, unificado_en: "q", cuit: "30-71234567-1" },
  ]
  const r = B.buscarClientes("merva vieja", nuestros, [])
  assert.deepEqual(r.rebucret.map((x) => x.id), ["q"])
  assert.match(r.rebucret[0].via, /se unificó en este/)
  assert.equal(r.rebucret[0].dado_de_baja, false)
  const a = B.verificarAlta({ nombre: "X", cuit: "30-71234567-1" }, nuestros, [])
  assert.equal(a.mismoDoc[0].id, "q")
  assert.match(a.mismoDoc[0].motivo, /se unificó en «MERVA SA»/)
  assert.equal(B.detectarDuplicados(nuestros).length, 0)
})

test("CUIT de un cliente: dígito verificador, no DNI, no repetido acá ni en Zomatik (el suyo vinculado sí)", () => {
  const nuestros = [
    { id: "a", name: "Cliente A", cuit: "2201", zomatik_codigo: 50, active: true },
    { id: "b", name: "Cliente B", cuit: "30-71234567-1", active: true },
  ]
  const zom = [{ codigo: 50, razon_social: "A SA", cuit: "20-12345678-6" }, { codigo: 51, razon_social: "OTRA SRL", cuit: "27-23456789-1" }]
  assert.deepEqual(B.controlarCuit("20123456786", "a", nuestros, zom), { ok: true, cuit: "20-12345678-6" }) // el de su vinculado
  assert.match(B.controlarCuit("20-12345678-5", "a", nuestros, zom).error, /dígito verificador/)
  assert.match(B.controlarCuit("12345678", "a", nuestros, zom).error, /no DNI/)
  assert.match(B.controlarCuit("30712345671", "a", nuestros, zom).error, /ya es de «Cliente B»/)
  const z = B.controlarCuit("20-12345678-6", "b", nuestros, zom)
  assert.equal(z.ok, false)
  assert.equal(z.conflicto.id, "a") // es del de Zomatik vinculado a otro nuestro
  assert.equal(B.formatearCuit("20123456786"), "20-12345678-6")
})

test("clientes sin CUIT: por m³ y con el CUIT del cliente de Zomatik vinculado", () => {
  const d = datosPrueba()
  d.clientes[0].zomatik_codigo = 1
  d.zcli[0].cuit = "30-71234567-1"
  const r = PR.armarPropuestas(d)
  assert.equal(r.sinCuit[0].id, "x") // el de más m³
  assert.equal(r.sinCuit[0].cuit_zomatik, "30-71234567-1")
  assert.equal(r.sinCuit.length, 3)
})

// ── Vincular desde el pedido (04/11/2026, docs/specs/2026-11-04-vincular-al-programar.md) ──
const CUIT_A = "20-12345678-6"
const CUIT_B = "30-71234567-1"

test("sugerenciasCliente: el CUIT igual va primero; después nombre igual y parecido, con desempate por remitos", () => {
  assert.ok(P.cuitValido(CUIT_A) && P.cuitValido(CUIT_B))
  const yo = { id: "a", name: "CONSTRUCTORA DEL SUR", cuit: CUIT_A }
  const zcli = [
    { codigo: 1, razon_social: "CONSTRUCTORA SUR NORTE", remitos_12m: 90 },
    { codigo: 2, razon_social: "OTRO NOMBRE SA", cuit: CUIT_A, remitos_12m: 1 },
    { codigo: 3, razon_social: "Constructora del Sur S.A.", remitos_12m: 5 },
    { codigo: 4, razon_social: "CONSTRUCTORA SUR", remitos_12m: 20 },
  ]
  const r = V.sugerenciasCliente(yo, zcli, [yo])
  assert.deepEqual(r.sugerencias.map((s) => s.codigo), [2, 4, 3, 1])
  assert.equal(r.sugerencias[0].motivo, "CUIT igual")
  assert.equal(r.sugerencias[0].cuit_coincide, "igual")
  assert.equal(r.sugerencias[1].motivo, "nombre igual")
  assert.match(r.sugerencias[3].motivo, /^nombre parecido \d+ %$/)
})

test("sugerenciasCliente: LA TERCERA queda con duplicadoDe = Fideicomiso, y 22812 con vinculado_a", () => {
  const yo = { id: "lt", name: "LA TERCERA" }
  const fide = { id: "fi", name: "Fideicomiso La Tercera", zomatik_codigo: 22812 }
  const r = V.sugerenciasCliente(yo, [{ codigo: 22812, razon_social: "FIDEICOMISO LA TERCERA", remitos_12m: 43, ultimo_remito: "2026-10-20" }], [yo, fide, { id: "x", name: "NADA QUE VER" }])
  assert.equal(r.sugerencias[0].codigo, 22812)
  assert.deepEqual(r.sugerencias[0].vinculado_a, { id: "fi", name: "Fideicomiso La Tercera", se_puede_usar: true })
  assert.deepEqual(r.duplicadoDe.map((d) => [d.id, d.zomatik_codigo]), [["fi", 22812]])
})

test("sugerenciasCliente: salen los genéricos y los inactivos; se marca el CUIT distinto", () => {
  const yo = { id: "a", name: "PEREZ JUAN", cuit: CUIT_A }
  const zcli = [
    { codigo: 1, razon_social: "CONSUMIDOR FINAL PEREZ JUAN" },
    { codigo: 2, razon_social: "PEREZ JUAN", estado: "Inactivo" },
    { codigo: 3, razon_social: "PEREZ JUAN", cuit: CUIT_B, estado: "Activo" },
  ]
  const r = V.sugerenciasCliente(yo, zcli, [yo])
  assert.deepEqual(r.sugerencias.map((s) => s.codigo), [3])
  assert.equal(r.sugerencias[0].cuit_coincide, "distinto")
  assert.equal(V.zomatikActivo({ estado: "Inactivo" }), false)
  assert.equal(V.zomatikActivo({ estado: null }), true)
})

const ARTS = [
  { codigo: 10, nombre: "H8-620-10 C (HUD)", codigo_sistema: 100 },
  { codigo: 11, nombre: "H8-620-10 C (CAN)", codigo_sistema: 101 },
  { codigo: 12, nombre: "H8-620-15 C (CAN)", codigo_sistema: 102 },
  { codigo: 13, nombre: "H8-612-15 C", codigo_sistema: 103 },
  { codigo: 14, nombre: "H8-620-15 B (CAN)", codigo_sistema: null },
  { codigo: 15, nombre: "H21-620-15 C (CAN)", codigo_sistema: 105 },
  { codigo: 16, nombre: "BOMBEO H8", linea: "Servicios", codigo_sistema: 106 },
]

test("sugerenciasArticulo: H8-620-15 (CAN) → solo H8; Canning/sin sufijo por piedra, asentamiento y método; Hudson al final", () => {
  const f = { id: "f", name: "H8-620-15 (CAN)", code: "H8-620-15 (CAN)", planta: "Canning" }
  const r = V.sugerenciasArticulo(f, "Canning", ARTS)
  assert.ok(r.every((s) => s.nombre.startsWith("H8-")), "solo H8, sin servicios")
  assert.deepEqual(r.map((s) => s.codigo), [12, 14, 11, 13, 10], "15 antes que 10; la de otra piedra después; Hudson al final")
  assert.equal(r.at(-1).otra_planta, true)
  assert.ok(r.slice(0, -1).every((s) => !s.otra_planta))
  assert.equal(r[0].motivo, "misma resistencia, piedra y asentamiento")
  assert.equal(r[2].motivo, "misma resistencia y piedra, asentamiento 10 en vez de 15")
  assert.equal(r.find((s) => s.codigo === 14).sin_codigo_sistema, true)
  assert.equal(r[0].sin_codigo_sistema, false)
  // con el método en la fórmula, el mismo C/B va antes
  const c = V.sugerenciasArticulo({ ...f, name: "H8-620-15 B (CAN)", code: "H8-620-15 B (CAN)" }, "Canning", ARTS)
  assert.deepEqual(c.slice(0, 2).map((s) => s.codigo), [14, 12])
})

test("sugerenciasArticulo: el nombre igual va primero; plan B de tokens para RDC", () => {
  const igual = V.sugerenciasArticulo({ id: "f", name: "H8-620-10 C (CAN)", code: "H8-620-10 C (CAN)", planta: "Canning" }, "Canning", ARTS)
  assert.equal(igual[0].codigo, 11)
  assert.equal(igual[0].motivo, "nombre igual")
  const arts = [{ codigo: 30, nombre: "RDC 200 (CAN)", codigo_sistema: 1 }, { codigo: 31, nombre: "RDC 300 (CAN)", codigo_sistema: 2 }, { codigo: 32, nombre: "H8-620-10 C (CAN)", codigo_sistema: 3 }]
  const r = V.sugerenciasArticulo({ id: "r", name: "RDC-200", code: "RDC-200", planta: "Canning" }, "Canning", arts)
  assert.deepEqual(r.map((s) => s.codigo), [30, 31])
  assert.equal(r[0].motivo, "nombre parecido 100 %")
})

test("controlVinculoPedido: una regla por caso", () => {
  const cli = (z, cuit = CUIT_A) => V.controlVinculoPedido({ tipo: "cliente", cuitNuestro: cuit, zomatik: z })
  assert.equal(cli({ razon_social: "PEREZ JUAN", cuit: CUIT_A }), null)
  assert.equal(cli({ razon_social: "PEREZ JUAN", cuit: null }), null, "sin CUIT allá no bloquea")
  assert.equal(cli({ razon_social: "PEREZ JUAN", cuit: CUIT_B }, "123"), null, "sin CUIT válido acá no bloquea")
  assert.equal(cli({ razon_social: "PEREZ JUAN", cuit: CUIT_B }), "El CUIT no coincide (acá 20-12345678-6, en Zomatik 30-71234567-1): lo vincula un gerencial en Vínculos.")
  assert.equal(cli({ razon_social: "CONSUMIDOR FINAL" }), "Es un cliente genérico de Zomatik: no se vincula.")
  assert.match(cli({ razon_social: "PEREZ JUAN", estado: "Inactivo" }), /inactivo/)
  const art = (a, planta = "Canning") => V.controlVinculoPedido({ tipo: "formula", plantaNombre: planta, articulo: a })
  assert.equal(art({ nombre: "H8-620-15 C (CAN)", codigo_sistema: 1 }), null)
  assert.equal(art({ nombre: "H8-620-15 C", codigo_sistema: 1 }), null, "sin sufijo, sí")
  assert.equal(art({ nombre: "H8-620-10 C (HUD)", codigo_sistema: 1 }), "Es un artículo de Hudson: desde el pedido no se vincula.")
  assert.match(art({ nombre: "H8-620-15 C (CAN)", codigo_sistema: null }), /no se puede usar en la NP/)
  assert.match(art({ nombre: "BOMBEO", linea: "Servicios", codigo_sistema: 1 }), /servicio/)
})

test("sugerenciasArticulo (10/12): el mismo nombre de la otra planta va justo después del nombre igual, con 6/12 y PELQUE", () => {
  const hud = { id: "h", name: "H30-6/12-10 C (HUD)", code: "H30-612-10 C (HUD)", planta: "Hudson" }
  const arts = [
    { codigo: 10090029, nombre: "H30-612-10 C (CAN)", codigo_sistema: 1 },
    { codigo: 10090050, nombre: "H30-620-10 C (HUD)", codigo_sistema: 2 },
    { codigo: 10090051, nombre: "H30-612-15 C (CAN)", codigo_sistema: 3 },
  ]
  // Sin el (HUD) en la copia: la primera es la de Canning, con su motivo
  const r = V.sugerenciasArticulo(hud, "Hudson", arts)
  assert.equal(r[0].codigo, 10090029)
  assert.equal(r[0].motivo, "mismo hormigón, artículo de Canning")
  assert.equal(r[0].otra_planta, true)
  // Con el (HUD) igual en la copia: ese primero y el de Canning segundo
  const r2 = V.sugerenciasArticulo(hud, "Hudson", [...arts, { codigo: 10090060, nombre: "H30-612-10 C (HUD)", codigo_sistema: 4 }])
  assert.deepEqual(r2.slice(0, 2).map((s) => [s.codigo, s.motivo]), [[10090060, "nombre igual"], [10090029, "mismo hormigón, artículo de Canning"]])
  // PELQUE después de la planta, y al revés (Canning → Hudson)
  const pel = V.sugerenciasArticulo({ id: "p", name: "H25-620-15 B (HUD) PELQUE", code: "H25-620-15 B (HUD) PELQUE", planta: "Hudson" }, "Hudson", [{ codigo: 70, nombre: "H25-620-15 B (CAN) PELQUE", codigo_sistema: 7 }, { codigo: 71, nombre: "H25-620-15 B (CAN)", codigo_sistema: 8 }])
  assert.deepEqual([pel[0].codigo, pel[0].motivo], [70, "mismo hormigón, artículo de Canning"])
  const can = V.sugerenciasArticulo({ id: "c", name: "H8-620-10 C (CAN)", code: "H8-620-10 C (CAN)", planta: "Canning" }, "Canning", [{ codigo: 10, nombre: "H8-620-10 C (HUD)", codigo_sistema: 100 }, { codigo: 12, nombre: "H8-620-15 C (CAN)", codigo_sistema: 102 }])
  assert.deepEqual([can[0].codigo, can[0].motivo], [10, "mismo hormigón, artículo de Hudson"])
})

test("controlVinculoPedido (10/12): permitirOtraPlanta deja pasar la otra planta; servicio y sin código de sistema siguen bloqueados", () => {
  const art = (a, permitirOtraPlanta) => V.controlVinculoPedido({ tipo: "formula", plantaNombre: "Hudson", articulo: a, permitirOtraPlanta })
  assert.equal(art({ nombre: "H30-612-10 C (CAN)", codigo_sistema: 1 }, true), null)
  assert.equal(art({ nombre: "H30-612-10 C (CAN)", codigo_sistema: 1 }, false), "Es un artículo de Canning: desde el pedido no se vincula.")
  assert.equal(art({ nombre: "H30-612-10 C (CAN)", codigo_sistema: 1 }), "Es un artículo de Canning: desde el pedido no se vincula.")
  assert.match(art({ nombre: "H30-612-10 C (CAN)", codigo_sistema: null }, true), /no se puede usar en la NP/)
  assert.match(art({ nombre: "BOMBEO (CAN)", linea: "Servicios", codigo_sistema: 1 }, true), /servicio/)
})

test("vinculado_a: un cliente dado de baja o unificado bloquea el código, pero no se ofrece usarlo en el pedido", () => {
  const yo = { id: "lt", name: "LA TERCERA" }
  const z = [{ codigo: 1, razon_social: "LA TERCERA SA" }, { codigo: 2, razon_social: "LA TERCERA SRL" }]
  const r = V.sugerenciasCliente(yo, z, [yo, { id: "baja", name: "La Tercera vieja", zomatik_codigo: 1, active: false }, { id: "unif", name: "La Tercera 2", zomatik_codigo: 2, unificado_en: "lt" }])
  const por = Object.fromEntries(r.sugerencias.map((s) => [s.codigo, s.vinculado_a]))
  assert.deepEqual(por[1], { id: "baja", name: "La Tercera vieja", se_puede_usar: false })
  assert.deepEqual(por[2], { id: "unif", name: "La Tercera 2", se_puede_usar: false })
  assert.deepEqual(r.duplicadoDe, [], "los dados de baja y los unificados no se ofrecen como duplicados")
})

// ── Caso real 30/11/2026: «Juan Pereyra » (sin código, CUIT basura) ↔ «JUAN CRUZ PEREYRA ELCANO» (23299) ──
const JP = { id: "jp", name: "Juan Pereyra ", cuit: "2320", active: true, zomatik_codigo: null }
const ZJP = { codigo: 23299, razon_social: "JUAN CRUZ PEREYRA ELCANO", cuit: "453", remitos_r_12m: 0, remitos_x_12m: 0, estado: "Activo" }
const ZANT = { codigo: 18001, razon_social: "ANTONUCCI JUAN IGNACIO MARTIN", cuit: null, remitos_r_12m: 3, remitos_x_12m: 0, estado: "Activo" }
const ZMPP = { codigo: 18002, razon_social: "MARIANO PARQUE PEREYRA", cuit: null, remitos_r_12m: 2, remitos_x_12m: 0, estado: "Activo" }
/** Juan Pereyra con 2 despachos; ANTONUCCI con un remito el mismo día (m³ distintos): antes le ganaba por fechas. */
function datosPereyra(extra = []) {
  return {
    clientes: [JP, ...extra],
    zcli: [ZJP, ZANT, ZMPP],
    despachos: [DESP("jp", "2026-11-10", "Hudson", 8, "f1", "o1"), DESP("jp", "2026-11-20", "Hudson", 6, "f1", "o1")],
    remitosDia: [RD(P.nombreNormalizado(ZANT.razon_social), "2026-11-10", "Hudson", 20)],
    formulas: [], articulos: [], proyectos: [], movimientos: [], obras: [],
  }
}

test("nombre contenido: todas las palabras (≥ 2, de 3 letras o más) del nuestro en el de Zomatik", () => {
  assert.equal(P.parecidoNombres("Juan Pereyra", "JUAN CRUZ PEREYRA ELCANO"), 1)
  assert.equal(V.contieneTodas("Juan Pereyra ", "JUAN CRUZ PEREYRA ELCANO"), true)
  assert.equal(V.contieneTodas("Juan Pereyra", "ANTONUCCI JUAN IGNACIO MARTIN"), false)
  assert.equal(V.contieneTodas("Juan Pereyra", "MARIANO PARQUE PEREYRA"), false)
  assert.equal(V.contieneTodas("ALEX", "ALEX GOMEZ"), false, "una sola palabra no alcanza")
  assert.equal(V.unicoQueContiene(JP, [ZJP, ZANT, ZMPP]).codigo, 23299)
  assert.equal(V.unicoQueContiene(JP, [ZJP, { codigo: 5, razon_social: "PEREYRA JUAN MANUEL" }]), null, "dos que lo contienen: no se elige por el nombre")
  assert.equal(V.unicoQueContiene({ id: "a", name: "ALEX" }, [{ codigo: 6, razon_social: "ALEX GOMEZ" }]), null)
})

test("Traer de Zomatik: parecidos nuestros sin código (activos, no unificados) para preguntar «¿es el mismo?»", () => {
  const nuestros = [
    JP,
    { id: "jp-baja", name: "Juan Pereyra", active: false },
    { id: "jp-unif", name: "Juan Pereyra", active: true, unificado_en: "jp" },
    { id: "jp-cod", name: "Pereyra Juan", active: true, zomatik_codigo: 777 },
    { id: "mp", name: "Mariano Pereyra", active: true },
    { id: "ant", name: "Antonucci Juan", active: true },
  ]
  const r = V.parecidosEnRebucret(ZJP, nuestros)
  assert.deepEqual(r.map((x) => x.id), ["jp"])
  assert.equal(r[0].name, "Juan Pereyra")
  assert.match(r[0].motivo, /todas sus palabras/)
  // CUIT válido igual primero; nombre parecido ≥ 0,66 con 2 palabras o más; hasta 3
  const cuit = { id: "c", name: "Otra Razón", cuit: "20-12345678-6", active: true }
  const r2 = V.parecidosEnRebucret({ codigo: 1, razon_social: "CONSTRUCTORA DEL OESTE SUR", cuit: "20123456786" }, [
    { id: "a", name: "Constructora Oeste Norte", active: true }, cuit, { id: "b", name: "Constructora del Oeste", active: true },
    { id: "d", name: "Oeste Sur Construcciones", active: true }, { id: "e", name: "Constructora Sur", active: true },
  ])
  assert.equal(r2.length, 3)
  assert.equal(r2[0].id, "c")
  assert.equal(r2[0].motivo, "mismo CUIT")
  // Una sola palabra («ALEX») no trae cualquier cosa
  assert.deepEqual(V.parecidosEnRebucret({ codigo: 2, razon_social: "ALEX" }, [{ id: "x", name: "Alex Gomez", active: true }, { id: "y", name: "Alex", active: true }]), [])
  assert.deepEqual(V.parecidosEnRebucret({ codigo: 3, razon_social: "ALEX GOMEZ" }, [{ id: "y", name: "Alex", active: true }]), [])
})

test("Vínculos: el único de Zomatik que contiene todas las palabras va primero (media o más), por encima del candidato por fechas", () => {
  const r = PR.armarPropuestas(datosPereyra())
  const jp = r.clientes.find((c) => c.id === "jp")
  assert.equal(jp.propuesta.codigo, 23299)
  assert.notEqual(jp.propuesta.confianza, "baja")
  assert.match(jp.propuesta.motivo, /todas las palabras/)
  assert.equal(jp.propuesta.ya_vinculado_a, null)
  assert.ok(jp.candidatos.some((k) => k.codigo === 18001), "ANTONUCCI sigue a la vista entre los de fechas")
})

test("Vínculos: si ese código ya es de otro cliente nuestro (el duplicado traído), se muestra igual con el aviso para unificar", () => {
  const dup = { id: "dup", name: "JUAN CRUZ PEREYRA ELCANO", active: true, zomatik_codigo: 23299, zomatik_vinculo: "traido" }
  const r = PR.armarPropuestas(datosPereyra([dup]))
  const jp = r.clientes.find((c) => c.id === "jp")
  assert.equal(jp.propuesta.codigo, 23299)
  assert.equal(jp.propuesta.confianza, "media", "no entra en «Confirmar todas las de confianza alta»")
  assert.deepEqual(jp.propuesta.ya_vinculado_a, { id: "dup", name: "JUAN CRUZ PEREYRA ELCANO" })
  assert.equal(r.clientes.find((c) => c.id === "dup").zomatik_codigo, 23299, "el vinculado no cambia")
})

test("Vínculos: los seguros no cambian; dos que contienen o una sola palabra no fuerzan nada", () => {
  // Nombre igual (seguro) gana aunque haya otro que contenga las palabras
  const igual = { codigo: 23300, razon_social: "PEREYRA JUAN", cuit: null, remitos_r_12m: 0, remitos_x_12m: 0, estado: "Activo" }
  const d1 = { ...datosPereyra(), zcli: [ZJP, ZANT, igual] }
  const p1 = PR.armarPropuestas(d1).clientes.find((c) => c.id === "jp").propuesta
  assert.equal(p1.codigo, 23300)
  assert.doesNotMatch(p1.motivo, /todas las palabras/)
  // «ALEX»: una sola palabra, nunca sube a media por el nombre
  const d2 = { ...datosPereyra(), clientes: [{ id: "al", name: "ALEX", active: true }], despachos: [], remitosDia: [], zcli: [{ codigo: 9, razon_social: "ALEX GOMEZ", estado: "Activo" }, { codigo: 10, razon_social: "ALEX MARTINEZ", estado: "Activo" }] }
  const al = PR.armarPropuestas(d2).clientes.find((c) => c.id === "al")
  assert.ok(!al.propuesta || (al.propuesta.confianza === "baja" && !/todas las palabras/.test(al.propuesta.motivo)))
})
