# NP sin programar: precio a mano por renglón (09/12/2026)

Rama `feat/np-sp-bombeo` (sobre lo de `2026-12-08-np-sin-programar.md` y `2026-12-09-np-sp-bombeo.md`). Spec del arquitecto.
Sin montos, clientes ni CUIT en código, fixtures ni pruebas (repo público). Migración nueva **sin aplicar** (sección 7).

Pedido del dueño (09/12): «Es importantísimo que cuando se hace una NP sin programar se pueda poner el precio (Fernando,
Felipe y Juan) por ítem». Motivo: una NP salió a precio de lista con un precio pactado más alto y hubo que borrarla en
Zomatik. El precio tiene que estar puesto **antes** de que el robot genere la NP.

## 0. Qué hay hoy (relevado en el código)

| Pieza | Estado | Dónde |
|---|---|---|
| Precio por m³ del hormigón en la NP sin programar | Hecho: «Poner otro» con `precios_np.editar`, se guarda en `zomatik_np_sin_programar.precio_m3`, el robot lo lee con `precioDeNp` → `DatosNp.precioM3` → `conCosto` en el renglón; después de grabar, `controlarPrecio` | `np-sin-programar.tsx` 264, `precio-servidor.ts` `precioSinProgramar`/`precioDeSinProgramar`, `np-robot.ts` 545 y 709 |
| Fibra, m³ BOMBEADOS, BOMBA DE ARRASTRE, BOMBA PLUMA | Siempre a precio de la copia de la lista (`x.precios[lista]`); sin precio en la lista → error antes de grabar | `np-robot.ts` `extrasDe` 408, `nueva` 554–573 |
| Línea de bombeo en el diálogo | `LineaBombeo` (de `np-bloque.tsx`), solo lectura | `np-sin-programar.tsx` 350 |
| Quién ve precios | `puedeVerPrecioNp` = `precios_np.editar` + `programacion.ver`. Ruta única con precios: `GET /api/zomatik/np/precio` | `lib/permisos.ts` 372 |
| Quién genera la NP sin programar | `puedeGenerarNpSinProgramar` = gerencial **o** `precios_np.editar` | `lib/permisos.ts` 381 |
| Dónde vive el precio | `zomatik_np_sin_programar` (RLS, solo `service_role`). `COLUMNAS_PUBLICAS` no lo incluye | `sin-programar-servidor.ts` 33 |

**Conclusión:** el camino del precio del hormigón ya está de punta a punta. Falta lo mismo para los renglones extra: un
precio opcional por renglón que el robot use en vez del de la lista. No hace falta tabla nueva ni ruta nueva.

## 1. Objetivo

Que quien tiene «Precio en la NP» ponga, al generar una NP sin programar, el precio neto de cada renglón (hormigón,
m³ bombeados, bomba, fibra), viendo el de lista al lado, y que la NP salga en Zomatik con esos precios.

## 2. Alcance

1. Diálogo «Generar NP sin programar»: bloque «Precios de la NP (sin IVA)» con una fila por renglón que va a la NP.
2. Guardar esos precios en `zomatik_np_sin_programar` (columnas nuevas, solo servidor).
3. Robot: el renglón extra usa el precio puesto si lo hay; si no, el de la lista (como hoy). Control después de grabar.
4. Actividad con lista → puesto. Texto del permiso actualizado.
5. Migración nueva sin aplicar.

## 3. Fuera de alcance

- **Pedido normal de Programación** (renglones de bombeo/fibra con precio a mano): fase 2, spec aparte (sección 10).
- NP de proyecto: sale con los precios del proyecto (sin cambio).
- Cambiar el precio de una NP sin programar ya creada: se devuelve/anula y se genera otra (como hoy).
- NP adicional por exceso al programarla: a lista de hoy (decisión 2 del 04/12, sin cambio).
- Superfluidificante u otros artículos.
- Freno por precio «raro»: solo aviso en pantalla (D6).
- Cambios de permisos en la base (sección 5: lo revisa Bautista en Usuarios).

## 4. Decisiones

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| D1 | **Tres columnas nuevas en `zomatik_np_sin_programar`**: `precio_bombeo_m3` (por m³), `precio_bomba` (por unidad, de la bomba de `bomba_tipo`), `precio_fibra_kg` (por kg). NULL = lista | La tabla ya es solo `service_role` y ya tiene `precio_m3`; una sola bomba por NP (D3 de np-sp-bombeo) → una columna | `zomatik_np_precio` (su clave es el pedido: D2 de np-sin-programar). JSONB `precios` (sin CHECK, más difícil de auditar). Una columna por tipo de bomba (la NP nunca lleva las dos) |
| D2 | **Robot genérico**: `FibraNp` y `ServicioNp` suman `precioManual?: number \| null`; `ExtraNp` lo hereda. En `nueva`: precio = manual si es válido, si no el de la lista. Un renglón con precio manual **no** necesita precio en la lista | Mismo mecanismo que `d.precioM3` → `conCosto`. Queda listo para la fase 2 (pedido normal) sin tocar el robot otra vez | Pisar `x.precios` con el manual (mezcla lista con dato del usuario y rompe Actividad) |
| D3 | **Un solo punto de lectura**: `preciosItemsDeNp(sb, np)` en `precio-servidor.ts` → `{ bombeo_m3, bomba, fibra_kg }` o null. Solo `tipo = "nueva"`; hoy solo NP sin programar (sin pedido + `esNpSinProgramar`). 42703/42P01/PGRST20x → null (lista) | Igual que `precioDeNp`. La fase 2 agrega la rama del pedido acá | Leerlo en `datosParaRobotSinProgramar` (esa función es «sin precio») |
| D4 | **Alta atómica**: los precios viajan en el `p jsonb` de `zomatik_np_crear_sin_programar` (se reemplaza la función) y `zomatik_np_rehacer_sin_programar` los copia | Un UPDATE después del RPC deja una ventana en la que la pasada del robot (cada 10 min) toma la NP a lista: justo el error que se quiere evitar | UPDATE aparte |
| D5 | **Nunca se pierde un precio en silencio**: si llegan precios de renglón y la tabla no tiene las columnas (sondeo `hayPreciosItemsSinProgramar`), `crear` responde 503 «Falta la migración de precios por renglón: no se generó la NP» y no crea nada. Sin precios de renglón, crea como hoy | La función vieja ignora claves de más del jsonb: la NP saldría a lista sin aviso | Ignorarlos (repite el incidente) |
| D6 | **Aviso, no freno**: al lado de cada input, `diferenciaConLista` («−11 % de la lista»), en ámbar si la diferencia es > 25 % | Atajar un cero de más o de menos sin frenar precios pactados reales | Bloquear arriba de X % (precios especiales legítimos) |
| D7 | **Igual a la lista = vacío** (como `precioSinProgramar`): se guarda NULL y sale con la lista | Mismo criterio que el hormigón | — |
| D8 | **Solo se guarda el precio de un renglón que va a la NP**: bombeo con `llevaBombeo` + llave `bombeo_activo` de la planta + cantidad > 0; fibra con llave de fibra + kg/m³ > 0; nunca en NP de proyecto. Si no va, NULL aunque venga | Que la fila no diga un precio que la NP no tiene | Guardarlo igual |
| D9 | **Control después de grabar** para todo renglón con precio manual (hormigón y extras), leyendo el detalle **una** vez (`costosGrabados(nav, codigo, arts)` reemplaza a `costoGrabado`). Distinto → `precioControl: "distinto"` con `MSJ_PRECIO_DISTINTO` (sin montos); montos por renglón en el resultado para Actividad. También en el camino `buscarAntes` | Hoy solo se controla el hormigón | Controlar solo el hormigón |
| D10 | **Sin cambio de permisos en código**: ver y editar = `puedeVerPrecioNp` (como el hormigón). Solo cambia el texto de la casilla | Ya es lo que pidió el dueño; las personas son dato de `app_users` | Permiso nuevo «precios de renglón» |

## 5. Permisos (quién lo ve)

- Código: el bloque se muestra con `puedeCon(usuario, "precios_np", "editar")` (como hoy la línea del hormigón); la ruta
  `GET /api/zomatik/np/precio` ya exige `puedeVerPrecioNp`; `crear` ignora precios sin `precios_np.editar`.
- `lib/permisos.ts` 133, texto de la casilla: «Ver y cambiar los precios de la NP: hormigón, bombeo y fibra (al programar y
  en la NP sin programar)».
- **Dato de usuarios (paso aparte, lo hace Bautista en la pantalla Usuarios, sin SQL):**
  - **Juan y Fernando** son gerenciales: tienen «Precio en la NP» salvo que alguien se la haya destildado. Revisar que no
    figure «quitado a mano».
  - **Felipe** es operario: la casilla se tilda por persona (spec 16/11 lo preveía). Revisar que esté tildada; si no,
    tampoco puede generar la NP sin programar (`puedeGenerarNpSinProgramar`).
  - Titan y David: sin tildar (no ven precios).

## 6. Archivos

| Archivo | Cambio |
|---|---|
| `lib/zomatik/np.ts` | `preciosItemsDelCuerpo(body, conPermiso)` (puro): lee `precios_items: { bombeo_m3?, bomba?, fibra_kg? }`; cada uno número válido (`precioValido`), `null` o ausente; si no, `{ error: MSJ_PRECIO_INVALIDO }`. Sin permiso → `{}` |
| `lib/bombeo.ts` (o `np.ts`) | `conPreciosManuales(servicios, fibra, items)` (puro): `bombeo_m3` → `items.bombeo_m3`; `bomba_arrastre` y `bomba_pluma` → `items.bomba`; fibra → `items.fibra_kg` |
| `lib/zomatik/precio-servidor.ts` | `preciosItemsDeNp` (D3). `precioSinProgramar` pasa a `preciosSinProgramar(sb, { precio, items, formulaId, remito, fibraArticulo, bombeoArticulos, va })`: contra la lista de la copia (D7), solo los que van (D8); devuelve las columnas y los precios de lista (para Actividad) |
| `lib/zomatik/sin-programar-servidor.ts` | `hayPreciosItemsSinProgramar(sb)` (sondeo `select("precio_bomba").limit(0)`, patrón `hayBombeoSinProgramar`). `crearSinProgramar`: recibe `preciosItems`; D5; mete las columnas en `p`; Actividad «Precios: m³ bombeados $ X/m³ (lista $ Y) · bomba pluma $ Z c/u (lista) · fibra $ W/kg (lista $ V)» solo de lo puesto a mano. **`COLUMNAS_PUBLICAS` no cambia** |
| `app/api/zomatik/np/sin-programar/route.ts` | `crear`: `preciosItemsDelCuerpo(body, conPrecio)` (400 si error). `GET`: + `preciosItems: boolean` (las columnas existen; no es un precio) |
| `lib/zomatik/np-robot.ts` | D2 y D9. `nueva`: en el control previo, error de «sin precio» solo si no hay manual **ni** lista. `deProyecto`: ignora `precioManual`. Condición de `controlarPrecio` (474 y 491): hay precio manual en el hormigón **o** en algún extra. Resultado: + `controlExtras?: { paso, mandado, grabado }[]` |
| `lib/zomatik/np-servidor.ts` | `datosParaRobot`: con `sp` y `tipo = "nueva"`, `preciosItemsDeNp` → `conPreciosManuales` sobre `fibra` y `servicios`. `detalleFibra` / `detalleBombeo`: «puesto a mano» si el renglón traía `precioManual`, si no «de la lista». Actividad del control con los montos por renglón |
| `lib/zomatik/np-cliente.ts` | `crearNpSinProgramar` + `preciosItems?`; tipo de `GET` + `preciosItems` |
| `components/zomatik/np-sin-programar.tsx` | Reemplaza la línea «Precio por m³» y, en NP nueva, la `LineaBombeo` por el bloque de la sección 6.1. NP de proyecto: `LineaBombeo` como hoy |
| `lib/permisos.ts` | Solo el texto de la casilla (sección 5) |
| `supabase/migrations/202612091600_np_sp_precio_items.sql` **(nuevo, SIN APLICAR)** | Sección 7 |
| Pruebas | Sección 8 |

**No se toca:** `np-bloque.tsx` (pedido normal), `zomatik_np_precio` y sus RPC, ajuste, edición, Z1.

### 6.1 Bloque en el diálogo (solo con «Precio en la NP» y NP nueva)

```
Precios de la NP (sin IVA) · vacío = el de la lista                          [Actualizar lista]
Hormigón H30       40 m³      lista $ …/m³     $ [__________]
m³ bombeados       40 m³      lista $ …/m³     $ [__________]   ← con bombeo que va a la NP (D8)
Bomba pluma        1          lista $ … c/u    $ [__________]   ← arrastre o pluma, según el tipo
Macro fibra        120 kg     lista $ …/kg     $ [__________]   ← con fibra que va a la NP
                                               −11 % de la lista  (ámbar si > 25 %, D6)
```

- Inputs de ancho fijo (`w-28`), `inputMode="decimal"`, `precioDeTexto`. Cantidades: m³ de la NP, `bombeoNp`, `kgDeFibra`.
- Renglón sin precio en la lista: «no está en la lista: poné uno o la NP no sale» (ámbar); con precio puesto, sale.
- `listo` exige que todo input no vacío se entienda («El precio no se entiende.»).
- Sin las columnas (`preciosItems` false): solo la fila del hormigón (como hoy) y la `LineaBombeo` de solo lectura.

## 7. Base de datos — `supabase/migrations/202612091600_np_sp_precio_items.sql` (SIN APLICAR)

Va **después** de `202612091200_bombeo_pluma_sin_programar.sql` (esa ya está aplicada en producción desde el 09/12: esta va sola). Una
transacción, un `COMMIT`. Se puede correr dos veces. Sin funciones `rebucret_*` / `_rebucret_*`. Sin tablas ni RPC nuevas.

```sql
-- Zomatik · NP sin programar: precio a mano por renglón (bombeo y fibra) — SIN APLICAR.
-- Spec: docs/specs/2026-12-09-np-sp-precio-items.md. Va DESPUÉS de 202612091200_bombeo_pluma_sin_programar.sql.
-- Datos ya cargados: no se cambia ninguna fila. Las tres columnas quedan NULL (= lista) en las NP sin programar que ya
--   haya; esas NP ya salieron (o salen) a lista en esos renglones, como hasta hoy.
-- Las dos funciones se reemplazan con la misma firma y los mismos permisos (solo service_role).
SET lock_timeout = '3s';
SET statement_timeout = '60s';
BEGIN;

ALTER TABLE public.zomatik_np_sin_programar ADD COLUMN IF NOT EXISTS precio_bombeo_m3 numeric(14,2);
ALTER TABLE public.zomatik_np_sin_programar ADD COLUMN IF NOT EXISTS precio_bomba numeric(14,2);
ALTER TABLE public.zomatik_np_sin_programar ADD COLUMN IF NOT EXISTS precio_fibra_kg numeric(14,2);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_sin_programar_precio_bombeo_m3_check' AND conrelid = 'public.zomatik_np_sin_programar'::regclass) THEN
    ALTER TABLE public.zomatik_np_sin_programar ADD CONSTRAINT zomatik_np_sin_programar_precio_bombeo_m3_check
      CHECK (precio_bombeo_m3 IS NULL OR (precio_bombeo_m3 > 0 AND bomba_tipo IS NOT NULL AND tipo = 'nueva'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_sin_programar_precio_bomba_check' AND conrelid = 'public.zomatik_np_sin_programar'::regclass) THEN
    ALTER TABLE public.zomatik_np_sin_programar ADD CONSTRAINT zomatik_np_sin_programar_precio_bomba_check
      CHECK (precio_bomba IS NULL OR (precio_bomba > 0 AND bomba_tipo IS NOT NULL AND tipo = 'nueva'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_sin_programar_precio_fibra_kg_check' AND conrelid = 'public.zomatik_np_sin_programar'::regclass) THEN
    ALTER TABLE public.zomatik_np_sin_programar ADD CONSTRAINT zomatik_np_sin_programar_precio_fibra_kg_check
      CHECK (precio_fibra_kg IS NULL OR (precio_fibra_kg > 0 AND fiber_kg_per_m3 > 0 AND tipo = 'nueva'));
  END IF;
END;
$$;
COMMENT ON COLUMN public.zomatik_np_sin_programar.precio_bombeo_m3 IS 'Precio neto por m³ bombeado puesto a mano (NULL = lista). Solo servidor (spec 2026-12-09-np-sp-precio-items).';
COMMENT ON COLUMN public.zomatik_np_sin_programar.precio_bomba IS 'Precio neto por bomba (la de bomba_tipo) puesto a mano (NULL = lista).';
COMMENT ON COLUMN public.zomatik_np_sin_programar.precio_fibra_kg IS 'Precio neto por kg de fibra puesto a mano (NULL = lista).';

-- zomatik_np_crear_sin_programar(p jsonb): igual que en 202612091200 + precio_bombeo_m3, precio_bomba, precio_fibra_kg
--   (nullif(p->>'…','')::numeric).
-- zomatik_np_rehacer_sin_programar(…): igual que en 202612091200 + copia las tres.
-- Las dos: CREATE OR REPLACE, LANGUAGE plpgsql, SET search_path = public, sin SECURITY DEFINER;
-- REVOKE ALL … FROM PUBLIC, anon, authenticated; GRANT EXECUTE … TO service_role.

COMMIT;
RESET lock_timeout;
RESET statement_timeout;
```

- La tabla sigue con RLS y sin GRANT a `anon`/`authenticated` (no se toca): el navegador no puede leer los precios.
- Plantas por `plant_id` uuid: no hay textos de planta.
- Después: regenerar `types/database.ts`; mientras, `as never`.
- Deshacer: `DROP COLUMN` de las tres + volver a correr las funciones de `202612091200`.
- Orden de publicación: el código puede ir antes que la migración (D5 y sondeo); la migración no puede ir antes que
  `202612091200`.

## 8. Pruebas

Puras (`zomatik-sin-programar.test.mjs` / `zomatik-bombeo.test.mjs`):
1. `preciosItemsDelCuerpo`: sin permiso → `{}`; `0`, negativo, texto → error; `null` → null; ausente → no viene.
2. `conPreciosManuales`: arrastre y pluma toman `bomba`; `bombeo_m3`; fibra; sin items → sin `precioManual`.

Robot (`zomatik-np.test.mjs` / `zomatik-bombeo.test.mjs`, navegador falso):
3. NP nueva con hormigón manual, m³ bombeados manual, pluma vacía y fibra manual → el Grabar lleva esos costos y la pluma
   con el de la lista.
4. Extra con precio manual y **sin** precio en la lista → se graba. Sin manual y sin lista → error de hoy, sin grabar.
5. Control: Zomatik deja otro costo en la bomba → `precioControl: "distinto"`, mensaje sin montos, `controlExtras` con lo
   mandado y lo grabado. Todo igual → `"ok"`. Solo extras manuales (hormigón a lista) → se controla igual.
6. NP de proyecto con `precioManual` en los extras → se ignoran (renglones del proyecto).
7. `buscarAntes` (corte después de grabar) con precios manuales → controla.

Servidor (`zomatik-np-servidor.test.mjs`, base falsa):
8. Crear con `precios_np`: la RPC recibe las tres columnas; igual a la lista → null; Actividad «lista → puesto».
9. Crear sin `precios_np` con precios en el cuerpo → los tres null.
10. D8: directo, «La trae el cliente», llave del bombeo apagada, fibra 0, NP de proyecto → null aunque vengan.
11. D5: sondeo 42703 y precios de renglón en el cuerpo → 503 y no hay NP; sin precios de renglón → crea como hoy.
12. `GET /api/zomatik/np/sin-programar`, `npsConSaldo` y `datosSinProgramar`: el JSON no contiene `precio` en ninguna clave.
13. `rehacerSinProgramar` → la nueva fila tiene los mismos tres precios.
14. `trabajarGenerar` de una NP sin programar con precios → `generarNp` recibe `precioManual` en fibra y servicios.

Pasan sin cambios: `test:zomatik-np`, `test:zomatik-bombeo`, `test:zomatik-z1`, `test:zomatik-ajuste`,
`test:zomatik-edicion`, `test:zomatik-np-traer`, `test:programacion`, `test:seguridad`, `sesion-permisos` (salvo el texto de
la casilla si alguna prueba lo compara). `tsc` sin errores nuevos en lo tocado; borrar `.next` y `next build --webpack`.

## 9. Criterios de aceptación (preview; migraciones 1200 y 1600 aplicadas; llaves de bombeo y fibra prendidas en una planta de prueba)

1. Felipe (con la casilla) genera una NP sin programar de 40 m³, pluma 1, 40 m³ bombeados, fibra: ve cuatro filas con el
   precio de lista y el input vacío. Pone solo el hormigón: en Zomatik el hormigón sale con ese precio y los otros tres con
   el de lista.
2. Pone también m³ bombeados y bomba: en Zomatik esos renglones tienen esos costos (netos; el IVA lo suma Zomatik).
3. Pone un precio con un cero de menos: ve «−90 % de la lista» en ámbar; puede generar igual.
4. Un renglón que no está en la lista con precio puesto: la NP sale. Sin precio puesto: el cartel de hoy y no sale.
5. Titan: no ve el bloque. En la pestaña Red, ninguna respuesta de `/api/zomatik/np/sin-programar` ni `/api/zomatik/np`
   trae precios.
6. NP de proyecto: no hay inputs; «con el precio del proyecto».
7. Llave del bombeo apagada: no hay filas de bombeo; la NP sale sin bombeo, como hoy.
8. Actividad de la NP: los precios puestos a mano con su lista; «NP generada» dice «puesto a mano» o «de la lista» por renglón.
9. Sin la migración 1600: solo la fila del hormigón; generar sin tocar renglones funciona igual que hoy.
10. El pedido normal de Programación se ve y genera igual que hoy.
11. Ningún texto, fixture ni prueba tiene nombres de clientes, CUIT ni montos reales.

## 10. Pedido normal de Programación (recomendación)

**Recomiendo fase 2, spec aparte, no en esta rama.** Motivos:
- El precio del pedido vive en `zomatik_np_precio` (clave = pedido) con `zomatik_np_precio_guardar`, `_congelar`, bloqueo
  cuando sale la NP, NP adicionales y cambio de fórmula: sumar tres precios toca esas tres piezas y el bloque de la NP.
- El bombeo todavía no va a la NP en ningún pedido (`bombeo_activo` apagada hasta «Remitir bombeo», P4 de np-sp-bombeo).
- El flujo comercial que pidió el dueño ya queda cubierto: quien vende genera la NP sin programar con precio y Titan la
  programa.
- Lo de esta spec queda reusable: el robot (D2) y `preciosItemsDeNp` (D3) no cambian; la fase 2 solo agrega columnas en
  `zomatik_np_precio` con los mismos nombres, la rama del pedido en D3 y la UI en `np-bloque.tsx`.

## 11. Preguntas para el dueño

1. **(P1) Umbral del aviso (D6):** (A, recomendado) ámbar arriba de 25 % de diferencia con la lista, sin frenar. (B) Frenar
   arriba de 50 % con «Generar igual».
2. **(P2) Pedido normal:** (A, recomendado) fase 2 cuando se prenda el bombeo en la NP. (B) Ahora, en esta rama.
3. **(P3) Incidente de la NP a lista:** ¿la generó un pedido programado por alguien sin «Precio en la NP»? Si sí, además del
   flujo «NP sin programar» se puede evaluar (otra spec) que un pedido de ciertos clientes no genere NP hasta que alguien
   con el permiso confirme el precio.
