# Programación: pendientes, NP sin programar, NP con saldo y acopios con la misma fila (14/12/2026)

Pedido del dueño (14/12): rediseñar cómo se presentan las cuatro secciones de abajo de Programación para que se lean
de un vistazo. Aprobó un boceto. **Solo presentación:** no cambia ninguna consulta, ruta, cálculo ni permiso. Sin base
de datos, sin migración, sin dependencias nuevas.

## 1. Qué hay hoy

| Sección | Dónde |
|---|---|
| Pendientes de días anteriores | `components/dispatch-scheduling.tsx` ~1959–2010 (caja ámbar, fila con ▸, Reprogramar, Cancelar) |
| NP sin programar | `components/zomatik/np-saldos.tsx` ~94–150 |
| NP con saldo | `components/zomatik/np-saldos.tsx` ~151–190 |
| Acopios (proyectos de Zomatik) | `components/zomatik/acopios-bloque.tsx` (tabla; lo usa `components/programacion-tabs.tsx`) |

Problemas: cada sección tiene otro formato; todo el dato va en una línea que se corta (`truncate`); los botones
(incluido «Cancelar» en rojo) quedan todos a la vista; en pantallas angostas (la planta usa ~800 px) la tabla de
acopios corta los nombres.

## 2. Diseño (el boceto aprobado)

### 2.1 Resumen arriba (nuevo, en `dispatch-scheduling.tsx`, justo antes de «Pendientes de días anteriores»)
Una línea de chips, solo con lo que tiene algo (si todo es 0, no se muestra):
- «N pendiente(s) de días anteriores» (ámbar)
- «N NP sin programar · X m³ libres» (azul; X = suma de `libre` de las que están `ok`)
- «N NP con saldo · X m³» (gris; X = suma de `libre`)
Acopios no va en el resumen si complica: los datos viven en otra pestaña/componente. Si `NpSaldos` no expone sus
listas, el resumen de NP puede vivir dentro de `NpSaldos` (arriba de sus secciones); lo importante es que se vea antes
de bajar. Decisión del obrero, sin cambiar las consultas.

### 2.2 Una fila común (componente nuevo `components/zomatik/fila-saldo.tsx` o similar)
Grilla de 4 columnas en pantallas ≥ 640 px (`grid-cols-[110px_minmax(0,1fr)_150px_auto]`), y en una pila en celular:
1. **Estado**: chip de color + debajo una línea chica (fecha · planta o número de NP).
2. **Qué es**: en negrita cliente · obra; debajo, en gris, hormigón · R/X · NP · bombeo. Sin `truncate` que corte la
   información importante: puede ocupar dos líneas.
3. **Barra de m³**: barra fina (6 px) con lo usado y, debajo, el texto («0 de 68 m³ despachados», «68 en pedidos · 62
   libres de 130», «19 m³ libres de 108»). Usar el `components/ui/progress.tsx` existente o un div; nada nuevo.
4. **Acciones**: **un** botón principal + un menú «⋯» (`components/ui/dropdown-menu.tsx`) con el resto.

Encabezado de cada sección: ícono lucide + título + contador en pastilla + una frase corta gris a la derecha.
Mismo borde/fondo blanco para las cuatro (la ámbar de pendientes pasa a borde normal con el ícono ámbar).

### 2.3 Por sección

**Pendientes de días anteriores**
- Estado: «Faltan viajes» (ámbar) si `dispatched_m3` = 0; «A medias» si 0 < despachado < pedido; «Suspendido» (gris)
  si `suspendido_at`. Línea chica: fecha y hora + planta.
- Qué es: cliente · obra; debajo fórmula · R/X · «usa NP …» (lo que hoy muestra `npsPed`).
- Barra: despachado de pedido («0 de 68 m³ despachados»).
- Principal: **«Cargar viajes»** = link a `/plantista?dia=AAAA-MM-DD&planta=<plant_id>` del día del pedido (ver 2.4).
  Menú ⋯: «Reprogramar» (lo de hoy, con la misma condición `ajustaPedido(d)`), «Cancelar» (rojo, con
  `puede("programacion","borrar")`), «Más información» (lo que hoy abre ▸; puede seguir desplegándose debajo).
- La explicación del (?) se mantiene como `title` del encabezado.

**NP sin programar**
- Estado: los de hoy (`estadoSp`): «Lista» / «Usada en parte» (si `comprometido > 0`) / «Devolver» / «Con error» /
  «Revisar» / «Generando». Línea chica: número de NP corto + fecha.
- Qué es: cliente · obra; debajo fórmula · bombeo (`textoBombeoLista`). Los mensajes de error/revisar/saldo, debajo.
- Barra: comprometido vs m³ («68 en pedidos · 62 libres de 130»). Si no está `ok`, sin barra, solo «130 m³».
- Principal: «Programar X m³» (X = libre) con la condición de hoy. Menú ⋯: «Ver en Zomatik», «Devolver el saldo»,
  «Anular», «Generar ahora», «Generar otra» / «Dejar esta», «Ya la devolví» — **todas con las mismas condiciones y
  handlers de hoy**. Si el principal no aplica (p. ej. error), el principal pasa a ser «Generar ahora».
  El input de «Ya la devolví» (motivo + Confirmar) sigue apareciendo en la fila al elegirlo.

**NP con saldo**
- Estado: «Con saldo» (gris), «Devolver» (rojo como hoy) o **«Facturada»** (rojo) cuando `saldo_mensaje` habla de
  factura (`/factura/i`). Línea chica: número de NP (+ «de Zomatik» si `traida`) + «hace N días».
- Qué es: cliente · obra; debajo fórmula y el `saldo_mensaje` si hay.
- Barra: usado vs total («19 m³ libres de 108»).
- Principal: «Reprogramar». Menú ⋯: «Ver en Zomatik», «Devolver el saldo» / «Ya la devolví», con las condiciones de hoy.

**Acopios** (`acopios-bloque.tsx`)
- La tabla pasa a filas con el mismo formato: estado («Abierto» verde / «Saldo bajo» ámbar / lo que hoy diga el
  estado), proyecto + última entrega; cliente · obra con remitido; barra con % usado y «≈ X m³ de saldo (Y %)»;
  a la derecha el «›» que hoy despliega el detalle.
- Se muestran las 3 primeras y «ver todos (N)». El selector de filtro, «Actualizar», «Vínculos» y «+ Crear proyecto»
  quedan en el encabezado como hoy.

### 2.4 Plantista acepta `?dia=` y `?planta=`
`components/despacho/despacho-tablero.tsx`: el estado inicial de `dia` sale de `?dia=AAAA-MM-DD` si viene y es una
fecha válida (si no, hoy, como ahora). `?planta=<uuid>`: si es una de las plantas que el usuario puede ver, se elige al
abrir (con el mecanismo de planta que ya usa la pantalla; no tocar `localStorage` a mano si hay un setter). Si el
tablero viejo (pantalla «vieja» de `selector-pantalla.tsx`) no lo soporta, alcanza con el tablero nuevo.

## 3. Fuera de alcance
- Cualquier cambio de datos, rutas, permisos, cálculos de saldo o textos de `MSJ_*` que usen otros lados.
- El calendario semanal de arriba.
- Acopios: el detalle desplegado queda como está.

## 4. Criterios de aceptación
1. Las cuatro secciones usan la misma fila (estado · qué es · barra · acciones) y el mismo encabezado.
2. Cada fila tiene **un** botón visible + «⋯»; «Cancelar» y «Devolver el saldo» ya no están a la vista.
3. Todas las acciones de hoy siguen existiendo con las mismas condiciones y handlers (revisar una por una).
4. A 800 px de ancho no se corta el cliente ni el hormigón; en celular la fila se apila.
5. «Cargar viajes» abre Plantista en ese día y esa planta.
6. Claro/oscuro: usar clases de Tailwind con variantes `dark:` como el resto de la pantalla.
7. `tsc` sin errores nuevos (hoy son 16), tests `test:programacion`, `test:pantallas`, `test:zomatik-np` en verde,
   `next build --webpack` compila.
8. Repo público: nada de datos de clientes en código ni en esta spec más allá de lo genérico.
