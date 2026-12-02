// Pruebas del proyecto de la obra en el formulario del pedido (lib/zomatik/np-aviso-proyecto.ts, 02/12/2026): qué se
// propone solo en el alta (y al editar, como antes) y los avisos de «NP nueva» con proyectos abiertos y de proyecto que
// no es el de la obra. Sin base ni red. Clientes y obras inventados.
import { test } from "node:test"
import assert from "node:assert/strict"
import * as A from "../zomatik/np-aviso-proyecto.ts"

const proy = (codigo, numero, obra, de_la_obra = false) => ({ codigo, numero, obra, de_la_obra })
const NUEVA = { tipo: "nueva", proyecto_codigo: null, tope_m3: null, np_id: null }
const deProyecto = (codigo, o = {}) => ({ tipo: "proyecto", proyecto_codigo: codigo, tope_m3: null, np_id: null, ...o })
const base = { activo: true, lista: true, clientId: "c1", clienteNombre: "Constructora Ejemplo SA", yaTieneNp: false }

// --- Propuesta en el alta ---

test("alta: la obra con un solo proyecto vinculado arranca con ese proyecto", () => {
  const ps = [proy(10, "P-0010", "Barrio Los Álamos", true), proy(11, "P-0011", "Barrio El Ceibo")]
  assert.deepEqual(A.propuestaDeProyecto({ proponer: true, alta: true, valor: NUEVA, proyectos: ps, obraProyecto: null }), { tipo: "proyecto", proyecto_codigo: 10 })
})

test("alta: el proyecto guardado en la obra va antes que los vinculados", () => {
  const ps = [proy(10, "P-0010", "A", true), proy(11, "P-0011", "B", true)]
  assert.deepEqual(A.propuestaDeProyecto({ proponer: true, alta: true, valor: NUEVA, proyectos: ps, obraProyecto: 11 }), { tipo: "proyecto", proyecto_codigo: 11 })
})

test("alta: dos proyectos vinculados a la obra y ninguno guardado: no se elige solo", () => {
  const ps = [proy(10, "P-0010", "A", true), proy(11, "P-0011", "B", true)]
  assert.equal(A.propuestaDeProyecto({ proponer: true, alta: true, valor: NUEVA, proyectos: ps, obraProyecto: null }), null)
})

test("alta: sin obra (ninguno de la obra) no se propone; el guardado en la obra pero cerrado tampoco", () => {
  const ps = [proy(10, "P-0010", "A"), proy(11, "P-0011", "B")]
  assert.equal(A.propuestaDeProyecto({ proponer: true, alta: true, valor: NUEVA, proyectos: ps, obraProyecto: null }), null)
  assert.equal(A.propuestaDeProyecto({ proponer: true, alta: true, valor: NUEVA, proyectos: ps, obraProyecto: 99 }), null)
})

test("alta: si la persona ya eligió (proponer = false) no se toca nada", () => {
  const ps = [proy(10, "P-0010", "A", true)]
  assert.equal(A.propuestaDeProyecto({ proponer: false, alta: true, valor: NUEVA, proyectos: ps, obraProyecto: 10 }), null)
})

test("alta: no pisa otra elección que no propuso el bloque", () => {
  const ps = [proy(10, "P-0010", "A", true), proy(11, "P-0011", "B")]
  assert.equal(A.propuestaDeProyecto({ proponer: true, alta: true, valor: deProyecto(11), proyectos: ps, obraProyecto: null, propuestoAntes: null }), null)
  assert.equal(A.propuestaDeProyecto({ proponer: true, alta: true, valor: { tipo: "saldo", proyecto_codigo: null, tope_m3: null, np_id: "x" }, proyectos: ps, obraProyecto: null }), null)
})

test("alta: cambió la obra y el proyecto lo había propuesto el bloque: el de la obra nueva o vuelve a NP nueva", () => {
  const otraObra = [proy(10, "P-0010", "A"), proy(11, "P-0011", "B", true)]
  assert.deepEqual(A.propuestaDeProyecto({ proponer: true, alta: true, valor: deProyecto(10), proyectos: otraObra, obraProyecto: null, propuestoAntes: 10 }), { tipo: "proyecto", proyecto_codigo: 11 })
  const sinProyecto = [proy(10, "P-0010", "A"), proy(11, "P-0011", "B")]
  assert.deepEqual(A.propuestaDeProyecto({ proponer: true, alta: true, valor: deProyecto(10), proyectos: sinProyecto, obraProyecto: null, propuestoAntes: 10 }), { tipo: "nueva" })
  // El mismo proyecto: nada que cambiar
  assert.equal(A.propuestaDeProyecto({ proponer: true, alta: true, valor: deProyecto(10), proyectos: [proy(10, "P-0010", "A", true)], obraProyecto: null, propuestoAntes: 10 }), null)
})

test("falló la consulta de proyectos (lista vacía, sin proyecto guardado): el que puso el bloque solo vuelve a NP nueva", () => {
  const falla = { proyectos: [], obraProyecto: null }
  assert.deepEqual(A.propuestaDeProyecto({ proponer: true, alta: true, valor: deProyecto(10), ...falla, propuestoAntes: 10 }), { tipo: "nueva" })
  // Elegido por la persona, NP nueva o al editar: no se toca
  assert.equal(A.propuestaDeProyecto({ proponer: false, alta: true, valor: deProyecto(10), ...falla, propuestoAntes: 10 }), null)
  assert.equal(A.propuestaDeProyecto({ proponer: true, alta: true, valor: deProyecto(11), ...falla, propuestoAntes: 10 }), null)
  assert.equal(A.propuestaDeProyecto({ proponer: true, alta: true, valor: NUEVA, ...falla, propuestoAntes: null }), null)
  assert.equal(A.propuestaDeProyecto({ proponer: true, alta: false, valor: deProyecto(10), ...falla, propuestoAntes: 10 }), null)
})

test("editar: como antes, solo el proyecto guardado en la obra y solo con NP nueva sin tocar", () => {
  const ps = [proy(10, "P-0010", "A", true)]
  // Vinculado por la obra del proyecto pero no guardado en la obra: al editar no se propone
  assert.equal(A.propuestaDeProyecto({ proponer: true, alta: false, valor: NUEVA, proyectos: ps, obraProyecto: null }), null)
  assert.deepEqual(A.propuestaDeProyecto({ proponer: true, alta: false, valor: NUEVA, proyectos: ps, obraProyecto: 10 }), { tipo: "proyecto", proyecto_codigo: 10 })
  assert.equal(A.propuestaDeProyecto({ proponer: true, alta: false, valor: deProyecto(12), proyectos: ps, obraProyecto: 10, propuestoAntes: 12 }), null)
  assert.equal(A.propuestaDeProyecto({ proponer: false, alta: false, valor: NUEVA, proyectos: ps, obraProyecto: 10 }), null)
})

// --- Avisos ---

test("NP nueva y la obra tiene proyecto: aviso con número y obra", () => {
  const a = A.avisoProyectoNp({ ...base, valor: NUEVA, proyectos: [proy(10, "P-0010", "Barrio Los Álamos", true), proy(11, "P-0011", "Barrio El Ceibo")] })
  assert.equal(a.tipo, "obra_con_proyecto")
  assert.equal(a.texto, "Esta obra tiene el proyecto P-0010 «Barrio Los Álamos» abierto. Con NP nueva sale a precio de lista y queda como deuda.")
})

test("NP nueva y la obra con dos proyectos: los nombra a los dos, el guardado en la obra primero", () => {
  const a = A.avisoProyectoNp({ ...base, valor: NUEVA, proyectos: [proy(10, "P-0010", "A", true), proy(11, "P-0011", null, true)], obraProyecto: 11 })
  assert.equal(a.texto, "Esta obra tiene proyectos abiertos: P-0011, P-0010 «A». Con NP nueva sale a precio de lista y queda como deuda.")
})

test("NP nueva, la obra sin proyecto y el cliente con proyectos: aviso con lista corta", () => {
  const ps = [proy(1, "P-0001", "Uno"), proy(2, "P-0002", "Dos"), proy(3, "P-0003", null), proy(4, "P-0004", "Cuatro"), proy(5, "P-0005", "Cinco")]
  const a = A.avisoProyectoNp({ ...base, valor: NUEVA, proyectos: ps })
  assert.equal(a.tipo, "cliente_con_proyectos")
  assert.equal(a.texto, "Constructora Ejemplo SA tiene proyectos abiertos en Zomatik. ¿Va con NP nueva (precio de lista)?")
  assert.deepEqual(a.lista, ["P-0001 «Uno»", "P-0002 «Dos»", "P-0003"])
  assert.equal(a.resto, 2)
  // Sin nombre del cliente
  assert.match(A.avisoProyectoNp({ ...base, clienteNombre: "  ", valor: NUEVA, proyectos: ps }).texto, /^El cliente tiene proyectos abiertos/)
})

test("sin proyectos, sin cliente, llave apagada, solo lectura, pedido con NP o proyectos sin llegar: no hay aviso", () => {
  const ps = [proy(10, "P-0010", "A", true)]
  assert.equal(A.avisoProyectoNp({ ...base, valor: NUEVA, proyectos: [] }), null)
  assert.equal(A.avisoProyectoNp({ ...base, valor: NUEVA, proyectos: null }), null)
  assert.equal(A.avisoProyectoNp({ ...base, clientId: "", valor: NUEVA, proyectos: ps }), null)
  assert.equal(A.avisoProyectoNp({ ...base, activo: false, valor: NUEVA, proyectos: ps }), null)
  assert.equal(A.avisoProyectoNp({ ...base, lista: false, valor: NUEVA, proyectos: ps }), null)
  assert.equal(A.avisoProyectoNp({ ...base, soloLectura: true, valor: NUEVA, proyectos: ps }), null)
  assert.equal(A.avisoProyectoNp({ ...base, yaTieneNp: true, valor: NUEVA, proyectos: ps }), null)
  assert.equal(A.avisoProyectoNp({ ...base, fueraDeNp: true, valor: NUEVA, proyectos: ps }), null)
})

test("con el proyecto de la obra elegido o con «Traer NP de Zomatik»: no hay aviso", () => {
  const ps = [proy(10, "P-0010", "A", true), proy(11, "P-0011", "B")]
  assert.equal(A.avisoProyectoNp({ ...base, valor: deProyecto(10), proyectos: ps }), null)
  assert.equal(A.avisoProyectoNp({ ...base, valor: { tipo: "saldo", proyecto_codigo: null, tope_m3: null, np_id: "x" }, proyectos: ps }), null)
})

test("proyecto elegido que no es el de la obra: aviso con los dos", () => {
  const ps = [proy(10, "P-0010", "Barrio Los Álamos", true), proy(11, "P-0011", "Barrio El Ceibo")]
  const a = A.avisoProyectoNp({ ...base, valor: deProyecto(11), proyectos: ps })
  assert.equal(a.tipo, "otro_proyecto")
  assert.equal(a.texto, "La obra está vinculada al P-0010 «Barrio Los Álamos». Elegiste P-0011 «Barrio El Ceibo».")
  // También con parte a una NP nueva (tope)
  assert.equal(A.avisoProyectoNp({ ...base, valor: deProyecto(11, { tope_m3: 4 }), proyectos: ps }).tipo, "otro_proyecto")
})

test("proyecto elegido y la obra sin proyecto vinculado: no hay aviso", () => {
  const ps = [proy(10, "P-0010", "A"), proy(11, "P-0011", "B")]
  assert.equal(A.avisoProyectoNp({ ...base, valor: deProyecto(11), proyectos: ps }), null)
})

test("textoProyecto: sin obra, solo el número", () => {
  assert.equal(A.textoProyecto({ numero: "P-0007", obra: null }), "P-0007")
  assert.equal(A.textoProyecto({ numero: "P-0007", obra: "Barrio Las Lomas" }), "P-0007 «Barrio Las Lomas»")
})
