# NP reservada por un pedido viejo que no se despachó

Rama `feat/np-reservada-vieja`. Spec del arquitecto (08/12/2026). Sin montos ni clientes (repo público).

## 1. Objetivo

Hoy el aviso, el freno y la caja del saldo solo ven las NP con `libre > 0`. Si un pedido de un día que ya pasó no se
despachó, su NP sigue **comprometida** por ese pedido. Entonces no se avisa nada y sale una NP nueva duplicada. Caso real:
una NP de proyecto de 40 m³ tomada por un pedido del sábado anterior que nunca salió.

Con este cambio esas NP se muestran, frenan la NP nueva y se pueden pasar al pedido nuevo de forma atómica.

## 2. Alcance

- Un solo criterio de «pedido viejo sin despachar», compartido con «Pendientes de días anteriores».
- El aviso, el freno (NP nueva y NP de un proyecto) y la caja «Saldo a favor de … en Zomatik» muestran la NP reservada vieja.
- «Usar esta NP» la pasa al pedido nuevo. El pedido viejo queda sin esa NP, lo que se anota en Actividad de los dos pedidos.
  El pedido viejo sigue en Pendientes y no se cancela solo.
- Función SQL nueva `zomatik_np_pasar_de_pedido_viejo`. Sin la migración, el aviso queda solo como información: no se
  ofrece usarla y no frena.
- El pedido viejo, al reprogramarlo, vuelve a armar su NP por el flujo normal, con aviso y freno.

## 3. Fuera de alcance

- La lista «NP con saldo: pendiente» de Programación (modo sin cliente de `npsConSaldo`): no cambia.
- El reparto automático del saldo del cliente (`saldosParaPedido` / `saldo_nps`) **no** toma NP reservadas viejas. Solo
  se toma la que la persona elige con «Usar esta NP».
- Las NP del mismo hormigón de la otra planta (equivalentes) que estén reservadas por pedidos viejos.
- Una NP reservada vieja de **otra fórmula** del mismo artículo: sigue la regla de hoy (`usadaConSuFormula` → «es de otra
  fórmula», no se usa).
- Cancelar o reprogramar solo el pedido viejo.
- Cambiar `zomatik_np.scheduled_dispatch_id` de la NP: sigue apuntando al pedido que la generó, como cuando se usa
  cualquier NP con saldo.

## 4. Decisiones

| # | Decisión | Por qué / alternativa descartada |
|---|---|---|
| D1 | **Pedido viejo sin despachar** = `status NOT IN ('completed','cancelled','delivered')`, `coalesce(dispatched_m3,0) = 0`, `scheduled_departure_time` ≥ 00:00 AR de hoy − 30 días y < 00:00 AR de hoy. Es exactamente la consulta de `components/dispatch-scheduling.tsx` (≈ línea 461), que pasa a usar el mismo módulo. | Lo que el aviso ofrece sale de la misma lista que Pendientes muestra para cancelar. Se descartó «solo `scheduled`/`confirmed`»: armaría dos criterios distintos. |
| D2 | **Pedidos de hoy no cuentan**, aunque sean las 23 h. Tampoco cuentan los de salida nula. | Un pedido de hoy todavía puede salir. Se descartó «hora de salida + X h»: confunde. |
| D3 | **Suspendidos cuentan** (están en Pendientes con ⏸). El texto agrega «(suspendido)». | Un suspendido de un día pasado está igual de trabado. Si se reprograma, D7 le arma NP. Un suspendido **de hoy** no cuenta (D2). |
| D4 | El pedido viejo pierde **todo** su uso de la NP (`activo=false`, `despachado_fijo=0`, motivo), aunque el nuevo use menos. Lo que sobra queda libre en la NP. Si hay varios pedidos viejos, se sueltan del más viejo al más nuevo, solo los necesarios. | Lo pide el dueño («queda sin esa NP»). Se descartó repartir un uso parcial: dejaría al viejo con una reserva rara. |
| D5 | Disponible para el pedido nuevo = libre real + Σ m³ de los usos activos de pedidos viejos (excluido el pedido que se guarda). `libre` sigue siendo el libre real. Se suma el campo `reservada_vieja`. | Así no cambia ninguna cuenta existente que lea `libre`. |
| D6 | Atómico en la base: con la NP bloqueada, se sueltan los usos viejos y se reserva en el nuevo (vía `zomatik_np_reservar`). Si otro pedido tomó saldo en el medio o el viejo se despachó, se reserva menos y el resto va en NP nueva (el `falta` de hoy). | Es el mismo patrón que `zomatik_np_reservar`. |
| D7 | Al reprogramar el pedido viejo no hay que hacer nada especial. No tiene uso activo y la pasada no lo mira (fecha pasada y sin uso vivo). Recién al guardarlo corre `sincronizarPedido`, con aviso y freno. Hay que corregir el freno del servidor: hoy se saltea si el pedido tiene una NP **propia** vigente, y la NP pasada sigue siendo «propia» del viejo. | Sin el arreglo, el pedido viejo reprogramado sacaría NP nueva sin freno. |
| D8 | Si la elección guardada del pedido viejo es `tipo='saldo'` con esa `np_id`, la función la pasa a `'nueva'` (`np_id=null`). | Si no, al reprogramarlo intentaría usar una NP que ya tiene dueño. |
| D9 | Sin la migración, la NP reservada vieja se muestra como información, sin «Usar esta NP», y **no frena**. | No se puede frenar con algo que no se deja usar. |

## 5. Archivos y cambios

| Archivo | Cambio |
|---|---|
| `lib/zomatik/np-reservada.ts` **(nuevo, puro)** | `DIAS_PENDIENTES_ANTERIORES = 30`, `rangoPendientesAnteriores(ahora)` → `{ desde, hasta }` en ISO (00:00 AR de hoy − 30 d y 00:00 AR de hoy), `pedidoViejoSinDespachar(p, ahora)` (D1–D3), `reservaViejaDe(np, usos, pedidos, { excluirPedido, ahora })` → `{ m3, pedidos: [{ id, dia, m3, suspendido }] }` y los textos (§7). Patrón: funciones puras como `np-aviso-saldo.ts`. |
| `components/dispatch-scheduling.tsx` | La consulta de Pendientes usa `rangoPendientesAnteriores` y la misma lista de estados del módulo. El resultado tiene que ser el mismo de hoy. |
| `lib/zomatik/np-servidor.ts` | `npsConSaldo`: nueva opción `conReservadaVieja?: boolean` y `excluirPedido?: string`. Con cliente y la opción, entra una NP si `libre + reservada > 0.001`, y vuelve `reservada_vieja` (o null). `NpSaldo` suma `reservada_vieja`. `saldosParaPedido` **no** pasa la opción. `hayPasarVieja(sb)`: prueba la función con argumentos nulos (devuelve 0). Error PGRST202/42883 → false, con memoria de 5 min. `frenoPorSaldo`: pide `conReservadaVieja` solo si `hayPasarVieja`, y la condición de salida pasa a «tiene usos activos o una NP propia vigente que **ningún otro** pedido usa activo» (D7). `sincronizarPedido`, con `el.tipo==='saldo'`: si la NP elegida tiene reservada vieja (excluido `ped.id`), `saldo_np.libre` = libre + reservada. En el bucle `plan.usar`, para esa NP se llama `zomatik_np_pasar_de_pedido_viejo` en vez de `zomatik_np_reservar` (mismo cálculo de `falta`). Si falta la función → `zomatik_np_reservar` y el aviso «No se pudo pasar…». Después escribe Actividad en los dos pedidos (§7). |
| `app/api/zomatik/np/saldos/route.ts` | Con `client_id`, pasa `conReservadaVieja` y `excluirPedido` (nuevo parámetro `pedido_id`). La respuesta suma `pasarVieja: boolean`. |
| `lib/zomatik/np-cliente.ts` | `NpSaldo` con `reservada_vieja`. La lectura de saldos manda `pedido_id` y devuelve `pasarVieja`. |
| `lib/zomatik/np-aviso-saldo.ts` | `CandidatoAvisoNp` suma `reservadaVieja: {m3, pedidos[]} \| null` y `usable: boolean`. `candidatosAvisoNp`: entra si `libre>0` **o** tiene reservada vieja, y `libre` del candidato = disponible (D5). Recibe `pasarVieja` (sin él, `usable=false` para las que solo tienen reserva vieja). `npsQueFrenan`: además exige `usable`. `textoCandidato`, `msjNoGuardaHaySaldo` y `bloqueoDe` usan los textos de §7. |
| `components/zomatik/np-aviso-saldo.tsx`, `components/zomatik/np-bloque.tsx` | Muestran el texto nuevo. «Usar esta NP» solo si `usable` (si no, la línea informativa). Pasan `pasarVieja` y `pedidoId` a la lectura. |
| `lib/zomatik/saldo-cliente.ts` + `lib/zomatik/saldo-cliente-servidor.ts` | `FilaEnSistema` suma `reservada` (`{m3, pedidos[]}`) y `pasarVieja`. En `enSis`: con reserva vieja y `pasarVieja` → `en_sistema` usable con `libre` = disponible y texto §7. Sin `pasarVieja` y sin libre → nuevo estado `reservada_vieja` (no usable, texto informativo). El servidor la calcula con `reservaViejaDe` (excluye `pedidoId`, parámetro nuevo opcional de `cargarSaldoCliente`). |
| `supabase/migrations/202612081200_np_pasar_de_pedido_viejo.sql` **(nuevo)** | §6. |
| `lib/__tests__/zomatik-np-reservada.test.mjs` **(nuevo)** y ampliar `zomatik-np-servidor.test.mjs`, `zomatik-saldo-cliente.test.mjs` | §8. |

## 6. Base de datos

Migración nueva, sin columnas nuevas: solo una función. Se puede correr dos veces (`CREATE OR REPLACE`). Usa
`SET lock_timeout='3s'` / `statement_timeout='60s'`, como las otras.

`zomatik_np_pasar_de_pedido_viejo(p_np uuid, p_pedido uuid, p_m3 numeric, p_usuario text) RETURNS jsonb`, `LANGUAGE
plpgsql`, `SET search_path = public` (sin SECURITY DEFINER, como `zomatik_np_reservar`). `REVOKE ALL … FROM PUBLIC, anon,
authenticated` y `GRANT EXECUTE … TO service_role`.

1. Con algún argumento nulo → `{"m3":0,"liberados":[]}` (sirve de prueba para `hayPasarVieja`).
2. `SELECT … FROM zomatik_np WHERE id=p_np FOR UPDATE`. Si el estado no es `ok`, o `saldo_decision` es `devolver`/`cerrada`
   → `{"m3":0}`.
3. Libre = `zomatik_np_saldo(p_np).libre`. Si `libre ≥ p_m3`, no suelta nada.
4. Si no alcanza: los usos activos de la NP de **otros** pedidos, con el pedido bloqueado (`FOR UPDATE OF sd`), que cumplan
   D1 **dentro de la transacción**. Hoy = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date` y su 00:00 AR.
   Orden: `scheduled_departure_time`, `created_at`. Se sueltan de a uno mientras `libre < p_m3`: `activo=false`,
   `despachado_fijo=0`, `motivo='Pasó al pedido <id8> (este no se despachó)'`, `updated_at=now()`. Si su
   `zomatik_np_pedido` dice `tipo='saldo' AND np_id=p_np`, pasa a `tipo='nueva', np_id=NULL` (D8).
5. `v_m := zomatik_np_reservar(p_np, p_pedido, p_m3, p_usuario)` (misma transacción; el candado ya es nuestro).
6. Devuelve `{"m3": v_m, "liberados": [{"pedido_id", "m3", "dia"}]}`.

**Datos ya cargados:** al aplicar no cambia ninguna fila. Solo actúa cuando alguien toca «Usar esta NP» sobre una NP
reservada vieja. El caso real (NP de proyecto de 40 m³) aparece en el aviso apenas se publica. Para deshacer: `DROP
FUNCTION` (el código vuelve al modo informativo, D9).

## 7. Textos

- Aviso / caja (fecha dd/mm del pedido viejo):
  - solo reservada: `NP2 0001-00001830 · 40 m³ · reservada por el pedido del 21/11, que no se despachó. ¿Usarla?`
  - suspendido: `… reservada por el pedido del 21/11 (suspendido), que no se despachó. ¿Usarla?`
  - varios: `… reservada por pedidos del 21/11 y 22/11, que no se despacharon. ¿Usarla?`
  - con libre: `NP … · 40 m³ (12 libres + 28 del pedido del 21/11, que no se despachó). ¿Usarla?`
  - sin migración: `NP … · 40 m³ · reservada por el pedido del 21/11, que no se despachó. Cancelá ese pedido para liberarla.`
  - en la caja (columna corta): `reservada por el pedido del 21/11 (no salió)`.
- Freno, al tocar Guardar: `Hay una NP con saldo de este hormigón (NP …, 40 m³, reservada por el pedido del 21/11 que no
  salió): tocá «Usar esta NP» o «No sirve» con el motivo.`
- Actividad del pedido nuevo: `Usa 30 m³ de NP …, que estaba reservada por el pedido del 21/11 (no se despachó)`, con
  `Pedido viejo: <id8>`.
- Actividad del pedido viejo: `NP … pasó al pedido <id8> del 05/12: este pedido queda sin esa NP. Si lo reprogramás, al
  guardarlo se arma la NP de nuevo.`
- Se reservó menos (carrera): el aviso de hoy, `Otro pedido tomó parte del saldo en el mismo momento: N m³ van en una NP nueva.`
- Sin la función en el servidor: `No se pudo pasar la NP del pedido viejo: N m³ van en una NP nueva.`

## 8. Casos de prueba

1. `pedidoViejoSinDespachar` (con `ahora` fijo, AR):
   - Cuentan: salida ayer 23:59 AR; salida hace 30 días; suspendido de ayer.
   - No cuentan: hoy 00:01; hoy 23:00 con ahora = 23:30; hace 31 días; `dispatched_m3 = 0,5`; `cancelled`, `completed` o
     `delivered`; salida nula.
2. Paridad: `rangoPendientesAnteriores` da el mismo desde/hasta que la consulta vieja de Pendientes.
3. `candidatosAvisoNp`:
   - NP con libre 0 y 40 reservados por un pedido viejo → entra con `libre=40`, `usable` según `pasarVieja`, y el texto de §7.
   - Con proyecto: solo si es de ese proyecto.
   - `npsQueFrenan`: frena con `pasarVieja`; sin él, no.
4. `clasificarSaldo`: reservada con `pasarVieja` → `en_sistema` usable con 40. Sin `pasarVieja` → `reservada_vieja`, no usable.
5. Servidor (mock, patrón `zomatik-np-servidor.test.mjs`):
   - NP de 40 con uso activo del pedido V (sábado, 0 despachado) y pedido N de 30 con `saldo`=NP: V queda con uso inactivo
     (`despachado_fijo` 0, motivo), N con uso de 30, NP libre 10, sin NP nueva y Actividad en V y en N.
   - Mismo caso con N de 50: toma 40 y sale NP adicional nueva por 10.
   - Carrera: la función devuelve 25 → `falta` 5 → NP nueva por 5 con el aviso.
   - Sin la función (PGRST202): usa `zomatik_np_reservar` (0 libre) → NP nueva por 30 con el aviso.
   - V se despacha antes de pasar (`dispatched_m3 > 0`) → no se suelta.
   - V de hoy → no aparece ni frena.
   - El pedido que se guarda es V mismo → no se ofrece su propia NP.
   - Pedido viejo con elección `saldo`=NP → queda `nueva`.
6. Reprogramar V después: la pasada no lo sincroniza mientras tenga fecha pasada. Al guardarlo, `frenoPorSaldo` corre (ya
   no se saltea por la NP propia regalada). Si no hay saldo → NP nueva.
7. `tsc` sobre los archivos tocados y `node --test lib/__tests__/*.mjs` en verde.

## 9. Criterios de aceptación

- Un pedido nuevo de la obra o proyecto con «NP nueva» o «de un proyecto», con una NP del mismo hormigón reservada por un
  pedido de un día pasado sin despachar: aparece la línea de §7 y Guardar frena hasta «Usar esta NP» o «No sirve».
- «Usar esta NP» y Guardar: el pedido nuevo usa la NP (hasta libre + reservado viejo). El viejo queda «NP: ninguna» en
  Pendientes, con su línea en Actividad, y sigue en Pendientes con Reprogramar y Cancelar.
- Pedidos de hoy (a cualquier hora) nunca se ofrecen. La lista de Pendientes de días anteriores muestra lo mismo que antes.
- Sin la migración: la línea es informativa, sin botón ni freno, y nada más cambia.
- El reparto automático del saldo y la lista «NP con saldo: pendiente» quedan igual.

## 10. Riesgos

- **Ventana de 30 días:** un pedido trabado hace más de 30 días no se ofrece (como no aparece en Pendientes). Si molesta,
  se agranda la constante en un solo lugar.
- **Freno del servidor (D7):** cambiar la condición de las propias toca a todos los pedidos. Probar que un pedido con su NP
  propia viva no se frene.
- **Candados:** la función bloquea la NP y después el pedido viejo. Un despacho de ese pedido en el mismo instante espera
  lo que diga la sesión (el `lock_timeout` 3 s de la migración solo vale mientras se corre el script). Es improbable (es de
  un día pasado).
- **D4:** el pedido viejo pierde toda la reserva aunque el nuevo use una parte. El sobrante queda como saldo libre de la NP
  (y en «NP con saldo» si nadie más la usa).

## Desvíos de la implementación (obrero, 08/12)

- `cargarNpSaldos` no cambia de firma (la usan seis pantallas): delega en la nueva `cargarNpSaldosConVieja`, que devuelve
  `{ nps, pasarVieja }`. La ruta `/api/zomatik/np/saldos` con `client_id` siempre trae las reservadas viejas (no con
  `equivalentes=1`). `cargarSaldoCliente` / `saldoDelCliente` / la ruta del saldo suman `pedido_id` opcional.
- D9, caso NP con libre **y** reserva vieja sin la función: queda como hoy (entra por su libre, usable y frena por ese
  libre), sin mencionar la reserva. Solo la NP sin libre pasa a línea informativa.
- La lista de «Traer NP de Zomatik» del bloque muestra las que tienen libre y, si está elegida, la reservada vieja (con
  «m³ · reservada por …»). El reparto en pantalla (bloque y caja) suma lo reservado solo a la elegida/primera, como el
  servidor; las demás cuentan su libre de verdad.
- `msjNoSePudoPasar` dice «contra el proyecto N» si el resto va contra el proyecto de la NP (mismo criterio que el aviso
  de la carrera).
- `hayPasarVieja`: un error que no sea PGRST202/42883 devuelve false sin guardarlo en la memoria. Si `sincronizarPedido`
  descubre que falta la función, la memoria pasa a false. `olvidarPasarVieja()` exportada para las pruebas.
- Función SQL: también pone `updated_by`/`updated_at` en la elección del viejo (D8); candado `FOR UPDATE OF sd`.
- Actividad del viejo suma los campos `NP`, `Pedido nuevo` y `m³`.
- Revisión (08/12): `sincronizarPedido` suma lo reservado a la elegida **solo si `hayPasarVieja`**; sin la función, la
  elegida vale su libre de verdad y el resto se reparte entre las demás NP con saldo como siempre. Si la memoria dice que
  está pero la llamada falla (PGRST202), va `zomatik_np_reservar` y el aviso «No se pudo pasar…».
- Caja del saldo: una NP **equivalente** (mismo hormigón de la otra planta) reservada por un pedido viejo también sale
  usable con lo reservado (`clasificarSaldo` usa el mismo `enSis`). El servidor solo pasa la elegida: si la equivalente no
  es la primera, toma solo su libre (como el reparto de la caja).
- El pie «Sirven N m³» de la caja suma lo reservado solo a la primera del orden (`orden[0]`), igual que el reparto.
- La Actividad de «No sirve» (`Libres`) muestra lo disponible (libre + reservado viejo) de cada NP.
- `zomatik-np-reservada.test.mjs` se agregó al script `test:zomatik-np`. Las pruebas del servidor usan un simulacro de la
  función SQL (mismas reglas): la función real no se probó contra una base.
