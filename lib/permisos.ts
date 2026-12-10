/**
 * Permisos por persona (fase 0c-1).
 *
 * Una sola fuente para el navegador y el servidor: sin React, sin Supabase y sin imports en tiempo de
 * ejecución (se prueba con `node --test`). Especificación: docs/migracion-loop/fase-0c.md (4.2 a 4.4 y 18).
 *
 * - Cada persona tiene un `tipo` (gerencial / operario / consulta) y una matriz `permisos`
 *   sección × acción (ver · cargar · editar · borrar).
 * - Gerencial puede todo SALVO lo que se le saque a mano en Usuarios (22/10/2026): en su matriz, solo un `false`
 *   explícito le quita la acción; lo que falta vale `true`.
 * - `usuarios` sale solo del tipo (solo gerencial): no se habilita por persona ni se le saca a un gerencial (así
 *   nunca queda nadie afuera de Usuarios).
 * - Para operario y consulta, lo que falta o no es booleano vale `false`. Las acciones que no existen en la sección,
 *   `false` siempre.
 */

export type Tipo = "gerencial" | "operario" | "consulta"
export type Accion = "ver" | "cargar" | "editar" | "borrar"
export type SeccionClave =
  | "programacion"
  | "despacho"
  | "carga"
  | "historial"
  | "materia_prima"
  | "recuentos"
  | "precios_np"
  | "laboratorio"
  | "mantenimiento"
  | "clientes"
  | "formulas"
  | "flota"
  | "usuarios"

export type PermisosSeccion = Record<Accion, boolean>
export type Permisos = Record<SeccionClave, PermisosSeccion>

/** Lo mínimo que hace falta saber de la persona para decidir. */
export type UsuarioPermisos = { name?: string | null; tipo: Tipo | string | null | undefined; permisos?: unknown } | null | undefined

export type Seccion = {
  clave: SeccionClave
  nombre: string
  acciones: Accion[]
  /** Rutas de la sección (la primera es la principal). Sin ruta: no tiene pantalla propia. */
  rutas: string[]
  /** Qué significa cada acción en esta sección (para la pantalla Usuarios). */
  descripcion: Partial<Record<Accion, string>>
}

export const ACCIONES: Accion[] = ["ver", "cargar", "editar", "borrar"]

export const NOMBRE_ACCION: Record<Accion, string> = {
  ver: "Ver",
  cargar: "Cargar",
  editar: "Editar",
  borrar: "Borrar",
}

export const NOMBRE_TIPO: Record<Tipo, string> = {
  gerencial: "Gerencial",
  operario: "Operario",
  consulta: "Consulta",
}

export const TIPOS: Tipo[] = ["gerencial", "operario", "consulta"]

export const SECCIONES: Seccion[] = [
  {
    clave: "programacion",
    nombre: "Programación del día",
    acciones: ["ver", "cargar", "editar", "borrar"],
    rutas: ["/programacion"],
    descripcion: {
      cargar: "Crear pedidos y ajustar los propios: hora y método, viajes, confirmar, el formulario del pedido",
      editar: "Ajustar y corregir todos los pedidos, ordenar el día, editar total, tiempos de la planta, reparto de camiones del día, guardar y confirmar el día, mandar el mail del armado",
      borrar: "Cancelar o eliminar pedidos",
    },
  },
  {
    clave: "despacho",
    nombre: "Despacho",
    acciones: ["ver", "cargar"],
    rutas: ["/plantista"],
    descripcion: { cargar: "Despachar (desde pedido y manual), finalizar pedido, camión entregado, reparto de camiones del día" },
  },
  {
    clave: "carga",
    nombre: "Carga de planta",
    acciones: ["ver", "cargar", "editar"],
    rutas: ["/carga"],
    descripcion: {
      ver: "La pantalla de carga, la cola, las recetas leídas de la planta, la auditoría y las alertas",
      cargar: "En la PC de la planta: Cargar, Suspender, Bocina, Extra agua, cambiar la Tolva 1, qué pasó con una carga parada",
      editar: "Configurar el puesto (etapa, recetas de la planta), marcar la auditoría revisada",
    },
  },
  {
    clave: "historial",
    nombre: "Historial de despachos",
    acciones: ["ver", "cargar", "editar", "borrar"],
    rutas: ["/historial-despachos"],
    descripcion: {
      cargar: "Agregar muestra después del despacho",
      editar: "Editar despacho, agregar fibra o superfluidificante después",
      borrar: "Eliminar o anular despacho",
    },
  },
  {
    clave: "materia_prima",
    nombre: "Materia prima",
    acciones: ["ver", "cargar", "editar", "borrar"],
    rutas: ["/materias-primas"],
    descripcion: {
      cargar: "Ingresos, humedad del acopio, transferencias, proveedores y transportistas nuevos",
      editar: "Editar ingresos y proveedores",
      borrar: "Borrar ingresos y proveedores",
    },
  },
  {
    clave: "recuentos",
    nombre: "Recuentos y ajustes de stock",
    acciones: ["cargar"],
    rutas: [],
    descripcion: { cargar: "Hacer un recuento o ajuste de stock (\"Ajustar\")" },
  },
  {
    // Precio por m³ al programar (16/11/2026): sin pantalla propia, como recuentos. Gerenciales sí (lo que falta vale
    // true); operarios y consulta no (su plantilla es solo "ver" y esta sección no tiene "ver"): se tilda por persona.
    clave: "precios_np",
    nombre: "Precio en la NP",
    acciones: ["editar"],
    rutas: [],
    descripcion: { editar: "Ver y cambiar los precios de la NP: hormigón, bombeo y fibra (al programar y en la NP sin programar)" },
  },
  {
    clave: "laboratorio",
    nombre: "Laboratorio",
    acciones: ["ver", "cargar", "editar", "borrar"],
    rutas: ["/calidad"],
    descripcion: {
      cargar: "Cargar rotura, calibración de la prensa, granulometría nueva",
      editar: "Corregir probetas y granulometrías",
      borrar: "Descartar o eliminar probetas y resultados",
    },
  },
  {
    clave: "mantenimiento",
    nombre: "Mantenimiento",
    acciones: ["ver", "cargar", "borrar"],
    rutas: ["/mantenimiento"],
    descripcion: { cargar: "Reportar fallas y trabajar las órdenes", borrar: "Cancelar órdenes de trabajo" },
  },
  {
    clave: "clientes",
    nombre: "Clientes y obras",
    acciones: ["ver", "cargar", "editar", "borrar"],
    rutas: ["/clientes"],
    descripcion: {
      cargar: "Cliente u obra nuevos (también el alta rápida en el pedido)",
      editar: "Editar cliente u obra",
      borrar: "Dar de baja cliente, eliminar obra",
    },
  },
  {
    clave: "formulas",
    nombre: "Fórmulas y materiales",
    acciones: ["ver", "cargar", "editar", "borrar"],
    rutas: ["/formulas"],
    descripcion: { cargar: "Fórmula nueva, material nuevo", editar: "Editar fórmula", borrar: "Eliminar fórmula" },
  },
  {
    clave: "flota",
    nombre: "Camiones, choferes y bombas",
    acciones: ["ver", "cargar", "editar", "borrar"],
    rutas: ["/camiones"],
    descripcion: {
      cargar: "Camión, chofer o empresa de bombeo nuevos",
      editar: "Editar, cambiar estado del camión",
      borrar: "Dar de baja",
    },
  },
  {
    clave: "usuarios",
    nombre: "Usuarios",
    acciones: ["ver"],
    rutas: ["/usuarios", "/actividad"],
    descripcion: { ver: "Usuarios y Actividad (solo gerenciales)" },
  },
]

const POR_CLAVE = Object.fromEntries(SECCIONES.map((s) => [s.clave, s])) as Record<SeccionClave, Seccion>

export function existeAccion(seccion: SeccionClave, accion: Accion): boolean {
  return POR_CLAVE[seccion]?.acciones.includes(accion) ?? false
}

function vacia(): Permisos {
  const p = {} as Permisos
  for (const s of SECCIONES) p[s.clave] = { ver: false, cargar: false, editar: false, borrar: false }
  return p
}

function armar(fn: (s: Seccion, a: Accion) => boolean): Permisos {
  const p = vacia()
  for (const s of SECCIONES) for (const a of s.acciones) p[s.clave][a] = fn(s, a)
  return p
}

/** Plantillas por tipo (4.4 + respuesta 18.3: "agregar muestra" = historial.cargar en gerencial y operario). */
export const PLANTILLAS: Record<Tipo, Permisos> = {
  gerencial: armar(() => true),
  operario: armar((s, a) => (s.clave !== "usuarios" && a === "ver") || (s.clave === "historial" && a === "cargar")),
  consulta: armar((s, a) => s.clave !== "usuarios" && a === "ver"),
}

export function esTipo(t: unknown): t is Tipo {
  return t === "gerencial" || t === "operario" || t === "consulta"
}

/** Copia de la plantilla del tipo (si el tipo no es válido, la de consulta). */
export function plantilla(tipo: unknown): Permisos {
  const base = PLANTILLAS[esTipo(tipo) ? tipo : "consulta"]
  return JSON.parse(JSON.stringify(base))
}

/**
 * Matriz completa y limpia: todas las secciones y acciones; las acciones que no existen en la sección, `false`.
 * Lo que falta o no es booleano vale `false`, salvo para un gerencial (`tipo`), que vale `true`: a un gerencial solo
 * lo frena un `false` explícito, y `usuarios` no se le puede sacar. Además: si carga, edita o borra, ve (regla 5).
 */
export function normalizarPermisos(raw: unknown, tipo?: unknown): Permisos {
  const ger = tipo === "gerencial"
  const p = vacia()
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  for (const s of SECCIONES) {
    const r = obj[s.clave]
    const rs = r && typeof r === "object" && !Array.isArray(r) ? (r as Record<string, unknown>) : {}
    for (const a of s.acciones) p[s.clave][a] = ger ? s.clave === "usuarios" || rs[a] !== false : rs[a] === true
    if (s.acciones.includes("ver") && (p[s.clave].cargar || p[s.clave].editar || p[s.clave].borrar)) p[s.clave].ver = true
  }
  return p
}

/** Lo que se guarda en `app_users.permisos` para un gerencial: solo lo que se le sacó a mano. */
export type Restricciones = Partial<Record<SeccionClave, Partial<Record<Accion, false>>>>

/**
 * Cómo se guarda la matriz en la base. Gerencial: solo los `false` de acciones que existen (lo que se le sacó a
 * mano; `{}` = todo), así una acción nueva le queda habilitada sola y no se le sacan cosas que nadie destildó.
 * Operario y consulta: la matriz completa, como siempre.
 */
export function permisosParaGuardar(permisos: unknown, tipo: unknown): Permisos | Restricciones {
  if (tipo !== "gerencial") return normalizarPermisos(permisos, tipo)
  const n = normalizarPermisos(permisos, "gerencial")
  const out: Restricciones = {}
  for (const s of SECCIONES) {
    if (s.clave === "usuarios") continue
    for (const a of s.acciones) if (n[s.clave][a] === false) out[s.clave] = { ...(out[s.clave] || {}), [a]: false }
  }
  return out
}

/**
 * Tildar o destildar una casilla en la pantalla Usuarios (regla 5): tildar cargar, editar o borrar tilda
 * "ver"; destildar "ver" destilda las demás. Devuelve una matriz nueva.
 */
export function cambiarPermiso(permisos: Permisos, seccion: SeccionClave, accion: Accion, valor: boolean, tipo?: unknown): Permisos {
  const p = normalizarPermisos(permisos, tipo)
  if (!existeAccion(seccion, accion)) return p
  if (seccion === "usuarios") return p // sale del tipo
  p[seccion][accion] = valor
  const tieneVer = existeAccion(seccion, "ver")
  if (valor && accion !== "ver" && tieneVer) p[seccion].ver = true
  if (!valor && accion === "ver") {
    p[seccion].cargar = false
    p[seccion].editar = false
    p[seccion].borrar = false
  }
  return p
}

export function tipoDe(usuario: UsuarioPermisos): Tipo {
  return esTipo(usuario?.tipo) ? (usuario!.tipo as Tipo) : "consulta"
}

/** ¿La persona puede hacer `accion` en `seccion`? */
export function puedeCon(usuario: UsuarioPermisos, seccion: SeccionClave, accion: Accion): boolean {
  if (!usuario) return false
  if (!existeAccion(seccion, accion)) return false
  const tipo = tipoDe(usuario)
  if (seccion === "usuarios") return tipo === "gerencial" // solo del tipo: no se da ni se saca por persona
  return normalizarPermisos(usuario.permisos, tipo)[seccion][accion] === true
}

/** Igual que el login: minúsculas, sin tildes, sin espacios a los costados ni dobles. */
export function normalizarNombre(nombre: unknown): string {
  return String(nombre ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * Respuesta 18.4: con `programacion.editar` se ajusta cualquier pedido; con solo `programacion.cargar`,
 * únicamente los pedidos que creó la persona (`scheduled_dispatches.created_by`). Los ajenos, en lectura.
 */
export function puedeAjustarPedido(usuario: UsuarioPermisos, pedido: { created_by?: string | null } | null | undefined): boolean {
  if (!usuario || !pedido) return false
  if (puedeCon(usuario, "programacion", "editar")) return true
  if (!puedeCon(usuario, "programacion", "cargar")) return false
  const propio = normalizarNombre(pedido.created_by)
  return propio !== "" && propio === normalizarNombre(usuario.name)
}

/**
 * Vincular un cliente o una fórmula con Zomatik desde el pedido (04/11/2026, docs/specs/2026-11-04-vincular-al-programar.md):
 * quien programa (`programacion.cargar`) o corrige pedidos (`programacion.editar`). También "Generar NP ahora".
 */
export function puedeVincularDesdePedido(usuario: UsuarioPermisos): boolean {
  return puedeCon(usuario, "programacion", "cargar") || puedeCon(usuario, "programacion", "editar")
}

/**
 * Elegir para una fórmula el artículo de Zomatik de la otra planta (10/12/2026, docs/specs/2026-12-10-formula-sin-articulo.md,
 * decisión 1): quien corrige pedidos (`programacion.editar`) o un gerencial. Con solo `programacion.cargar`, no.
 */
export function puedeVincularOtraPlanta(usuario: UsuarioPermisos): boolean {
  if (!usuario) return false
  return tipoDe(usuario) === "gerencial" || puedeCon(usuario, "programacion", "editar")
}

/**
 * Vincular el artículo de una fórmula sin artículo desde Fórmulas (10/12/2026): los mismos que pueden usar el cartel
 * (quien vincula desde el pedido o un gerencial). `formulas.editar` solo no alcanza (revisión del 10/12).
 */
export function puedeVincularFormula(usuario: UsuarioPermisos): boolean {
  if (!usuario) return false
  return puedeVincularDesdePedido(usuario) || tipoDe(usuario) === "gerencial"
}

export type Diferencia = { seccion: SeccionClave; accion: Accion; valor: boolean; plantilla: boolean }

/** Casillas distintas de la plantilla del tipo ("agregado a mano" / "quitado a mano"; en gerencial, solo quitado). */
export function diferenciasConPlantilla(tipo: unknown, permisos: unknown): Diferencia[] {
  const base = plantilla(tipo)
  const p = normalizarPermisos(permisos, tipo)
  const out: Diferencia[] = []
  for (const s of SECCIONES)
    for (const a of s.acciones) if (p[s.clave][a] !== base[s.clave][a]) out.push({ seccion: s.clave, accion: a, valor: p[s.clave][a], plantilla: base[s.clave][a] })
  return out
}

/** Sección a la que pertenece una ruta (para el menú y `SeccionProtegida`). Sin sección: la ven todos. */
export function seccionDeRuta(pathname: string): SeccionClave | null {
  const ruta = (pathname || "/").split("?")[0]
  for (const s of SECCIONES)
    for (const r of s.rutas) if (ruta === r || ruta.startsWith(r + "/")) return s.clave
  return null
}

export function nombreSeccion(clave: SeccionClave): string {
  return POR_CLAVE[clave]?.nombre || clave
}

/**
 * Cambios de permisos para la Actividad de la pantalla Usuarios: {"Historial · editar": "no → sí"}.
 */
export function cambiosDePermisos(antes: unknown, despues: unknown, tipoAntes?: unknown, tipoDespues?: unknown): Record<string, string> {
  const a = normalizarPermisos(antes, tipoAntes)
  const d = normalizarPermisos(despues, tipoDespues)
  const out: Record<string, string> = {}
  for (const s of SECCIONES)
    for (const ac of s.acciones)
      if (a[s.clave][ac] !== d[s.clave][ac])
        out[`${s.nombre} · ${NOMBRE_ACCION[ac].toLowerCase()}`] = `${a[s.clave][ac] ? "sí" : "no"} → ${d[s.clave][ac] ? "sí" : "no"}`
  return out
}

/** "Carga en: …" para la lista de Usuarios. */
export function seccionesCon(usuario: UsuarioPermisos, accion: Accion): string[] {
  return SECCIONES.filter((s) => s.clave !== "usuarios" && existeAccion(s.clave, accion) && puedeCon(usuario, s.clave, accion)).map((s) => s.nombre)
}

/**
 * Precio por m³ de la NP (16/11/2026): verlo y cambiarlo al programar. Hace falta precios_np.editar y ver Programación;
 * con un pedido, además poder ajustarlo (como cualquier cambio del pedido). Titan y David no la tienen.
 */
export function puedeVerPrecioNp(usuario: UsuarioPermisos, pedido?: { created_by?: string | null } | null): boolean {
  if (!puedeCon(usuario, "precios_np", "editar") || !puedeCon(usuario, "programacion", "ver")) return false
  return pedido ? puedeAjustarPedido(usuario, pedido) : true
}

/**
 * NP sin programar (08/12/2026, docs/specs/2026-12-08-np-sin-programar.md, D16 y decisión del dueño): la generan los
 * gerenciales y quien tiene «Precio en la NP» (precios_np.editar). Programarla es programacion.cargar, como siempre.
 */
export function puedeGenerarNpSinProgramar(usuario: UsuarioPermisos): boolean {
  return tipoDe(usuario) === "gerencial" || puedeCon(usuario, "precios_np", "editar")
}
