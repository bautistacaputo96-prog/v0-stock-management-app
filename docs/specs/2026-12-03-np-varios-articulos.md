# NP de Zomatik con varios hormigones, y no hacer NP nueva cuando hay una que sirve (03/12/2026)

Estado: **aprobada fase 1** (decisiones del dueño del 03/12 en la sección 2.1). Rama `feat/np-varios-articulos` (desde `origin/main` 6de4331).
Se apoya en `docs/specs/2026-11-17-traer-np-de-zomatik.md`, `2026-12-02-traer-np-primero.md` (sección 11) y
`2026-12-02-aviso-np-proyecto.md`. Tiene que convivir con `feat/bombeo-np` (sin publicar,
`docs/specs/2026-12-02-bombeo-en-np.md` en esa rama): ver sección 7.
Va como sección 34 de `docs/migracion-loop/zomatik.md` (texto en la sección 12; si `feat/bombeo-np` ya tomó el 34, el
número libre siguiente).

---

## 0. El caso (02/12) y qué hay hoy

Un vendedor carga en Zomatik la **NP X** del **cliente A** con precio especial: renglón 10090021 (H21) 108 m³, renglón
10090028 (H30) 66 m³, más 10099003 (m³ bombeados) y 10099004 (bomba de arrastre). Se trae al sistema con «Traer NP de
Zomatik»: queda **una** fila en `zomatik_np` (fórmula H21, 108 m³). Después se cargan dos pedidos (H21 87 m³ y H30 66 m³)
con «NP nueva» y el sistema genera dos NP de lista. Resultado: NP duplicadas en Zomatik.

Relevado en el código (lo que asume "una fila = una NP de Zomatik, un hormigón"):

| Pieza | Dónde | Qué asume |
|---|---|---|
| Fila de la NP | `zomatik_np` | Un `formula_id` y un `m3` por fila. `marca` **UNIQUE**; `numero` y `zomatik_codigo` **sin** unique |
| Saldo, reservas, usos | `saldoNp` (np.ts), `zomatik_np_saldo` / `_reservar` / `_devolver` (SQL), `zomatik_np_uso` | Todo por `np_id` (fila). No mira el número |
| Traer | `traerNp` (`np-traer-servidor.ts`) | Paso 4 y 6: busca por `numero` / `zomatik_codigo` y toma **una** fila (`find(ok) || [0]`); si es de otro artículo → `otro_articulo` sin salida (sección 11.3 de la spec del 02/12). Paso 8: inserta una fila con `marcaTraida(comp, numero)` |
| Usar una NP con saldo | `npUsable`, `validarSaldo` | Mismo cliente, **misma fórmula o mismo artículo**, misma planta |
| Planificar | `planificarNp` (np.ts ~980) | Si `np.formula_id ≠ pedido.formula_id` → desvincula ("cambió de fórmula"), **aunque sea el mismo artículo** |
| Remito Z1 | `planificarRemitos` (z1.ts 139) | El despacho va a la NP de **la misma fórmula** |
| Remito Z1 | `remitosNuestros(np_id)` (z1-servidor.ts 424) | Antes de grabar relee los comprobantes de la NP en Zomatik: **cualquier remito que no sea de esa fila frena** |
| Autorización | `registrarAutorizacion`, marcas `sin_autorizar` (z1, ajuste, edición) | `paso` por fila, aunque autorizar es de la NP entera |
| Ajuste al finalizar | `leerNpParaAjuste` (np-robot.ts 937) | Un renglón (+ fibra; en `feat/bombeo-np`, + bombeo). Con más → "revisar" ("La NP tiene N renglones") |
| Edición al cambiar el pedido | `npEditable` (ajuste.ts 401) | Una traída **nunca** se edita |
| Vaciar / Devolver | `decidirSaldo` → `devolverTraida` | Una traída **nunca** se vacía: queda "devolver" a mano. Por fila |
| Control de NP eliminadas | `controlarNpEliminadas` | Una lectura por fila; freno si faltan > 2 |
| Aviso de NP con saldo | `np-aviso-saldo.ts/.tsx` | Informativo: «No, hacer una nueva» lo cierra y se guarda igual |
| Pendientes de la copia nocturna | `pendientesDelCliente` | Descarta las que están en `zomatik_np` por número (sirve con varias filas) |

---

## 1. Objetivo

- **A.** Que una NP de Zomatik con varios hormigones se use para pedidos de cada uno, cada uno con su cantidad.
- **B.** Que no se pueda guardar un pedido con «NP nueva» cuando el cliente tiene, en esa planta, una NP con saldo libre del
  mismo hormigón, sin elegir explícitamente «Usar esta NP» o «No sirve» con motivo.
- **C.** Definir qué hace el script que corrige el caso real.

## 2. Decisiones

| # | Decisión | Por qué | Descartado |
|---|---|---|---|
| D1 | **Una fila de `zomatik_np` por renglón de hormigón** de la NP ("hermanas": mismo `numero` y `zomatik_codigo`, marca distinta). Cada una con su fórmula y sus m³ | Saldo, reservas, usos, ajuste (por renglón del artículo) y remito (por fórmula) ya trabajan por fila: casi todo anda sin tocar. **Sin migración** para esto (`marca` ya es UNIQUE; `numero`/`zomatik_codigo` no lo son) | (a) Tabla hija `zomatik_np_renglon` con usos por renglón: reescribe `zomatik_np_saldo`, `_reservar`, `_devolver`, el trigger del despacho, Z1 y el ajuste. (b) "Cambiar de fórmula" la fila única al pedir el H30: pierde el saldo del H21 y se rompe si los dos se usan a la vez. (c) No dejar traer NP con varios hormigones: el vendedor las hace así a propósito (precio especial) |
| D2 | Al traer, se registran **todas** las hermanas de una vez (cada renglón de hormigón con alguna fórmula de la planta que pase los controles), no solo la elegida | Así el H30 aparece en «NP con saldo» y en el aviso de B **antes** de que alguien lo busque (en el caso real, el H30 no estaba en ningún lado) | Registrar solo la elegida y las otras "cuando se pidan": B no las ve |
| D3 | Marca: NP con **un** solo hormigón → `marcaTraida` como hoy. Con varios (o si se agrega una hermana a una NP ya traída) → `«marcaTraida» - «código del artículo»` (ASCII, p. ej. `Traida de Zomatik - NP 0001-0000XXXX - 10090028`) | `esNpTraida` sigue andando (es por prefijo); la marca sigue siendo la clave contra la carrera (23505); la NP de un hormigón queda idéntica | Cambiar la marca de todas: las traídas ya cargadas quedarían con otro formato |
| D4 | La fórmula de una hermana cuyo artículo tiene varias fórmulas: la elegida por quien programa (la del pedido); para las otras, **la primera por código**. Al usarla un pedido con **otra fórmula del mismo artículo**, la fila **toma la fórmula del pedido** si nadie más la usa (activo) ni tiene remitos; si otro pedido activo la usa, se rechaza | Z1 y `planificarNp` comparan por `formula_id`: con una fórmula distinta el remito no encuentra NP y la siguiente sincronización la desvincula. Ya pasa hoy (latente) con cualquier NP; con D2 sería frecuente | Comparar por artículo en Z1 y en `planificarNp`: toca el remito, el reparto y las pruebas de Z1 |
| D5 | B se controla **en la pantalla y en el servidor**. El descarte («No sirve» + motivo) se guarda por pedido en `zomatik_np_pedido` con las NP descartadas | El pedido se guarda desde el navegador antes de sincronizar la NP, y la pasada de cada 10 min vuelve a sincronizar: sin el control en el servidor, la pasada generaría la NP nueva igual | Solo en la pantalla (la pasada la genera igual); guardar el descarte en Actividad y buscarlo ahí (frágil) |
| D6 | B solo frena la **primera** NP del pedido (el pedido no tiene ninguna NP viva ni usos). Lo que falta cuando la NP con saldo no alcanza va en NP adicional, como hoy | Es el caso que duplicó. Frenar los agrandados rompe la edición y la NP adicional de siempre | Frenar cualquier NP nueva |
| D7 | Bombeo de NP traídas: **remito final** al cerrarse la NP (regla del dueño). Va en una **fase 2**, encima de `feat/bombeo-np` | Necesita los artículos de bombeo de `zomatik_np_config` y las columnas de bombeo de `zomatik_remitos` que crea esa rama; hacerlo acá choca con su reescritura de `leerNpParaAjuste` y del remito | Hacerlo en esta rama (choque seguro de archivos y de migraciones) |

### 2.1 Decisiones del dueño (03/12)

| # | Pregunta | Decisión |
|---|---|---|
| E1 | ¿La regla B vale también para «NP de un proyecto» cuando hay una NP con saldo de ese mismo proyecto? | **Sí** (como dice 3.7) |
| E2 | Hasta la fase 2, ¿el ajuste a lo despachado de una NP con varios hormigones queda en "revisar" y un gerencial toca «Remitir sin ajustar»? | **Sí** (3.6) |
| E3 | ¿Quién puede tocar «No sirve»? | **Cualquiera que programe**, con motivo obligatorio que queda en Actividad |
| E4 | ¿El pedido H21 del caso va en el script? | **No**: ya se pasó a mano a la NP traída. El script es solo para el H30 |
| E5 | Bombeo de NP traídas (remito final) | **Fuera de esta fase** (fase 2) |

## 3. Alcance — fase 1 (esta rama)

### 3.1 Traer (`lib/zomatik/np-traer-servidor.ts`)

**Grupo**: las filas de `zomatik_np` con el mismo número (paso 4) o el mismo `zomatik_codigo`/número (paso 6), no
anuladas/vaciadas. Función nueva `hermanaDelArticulo(grupo, articulo)` (por la fórmula de cada fila → su artículo).

Paso 4 (ya en el sistema, sin Zomatik):
1. **Con fórmula:** si una fila del grupo es del artículo de la fórmula → `usarExistente(esa fila)` (como hoy). Si
   ninguna y **todas** las del grupo son traídas (`esNpTraida`) → seguir al paso 5 (leer Zomatik) para **agregar la
   hermana** (3.1.1). Si el grupo es del sistema → `otro_articulo` como hoy (las NP del sistema tienen un solo hormigón).
2. **Sin fórmula** (alta, solo el número): con una sola fila usable → esa (como hoy). Con varias filas usables (libre >
   0) → `elegir_formula` con `elegirFormula` armado **desde las filas** (sin leer Zomatik): por cada fila, las fórmulas de
   la planta con ese artículo; `m3` = **libre** de la fila. El texto: `msjElegirFormula` de hoy. Nada se registra.
3. Grupo con filas de más de un número (NP y NP2) → `ambigua` (hoy).

Paso 6-8 (leída en Zomatik):
- Candidatas = `candidatasDeNp` filtradas por `quePasan` (hoy). Al registrar (con la fórmula final elegida):
  - se inserta **una fila por artículo** candidato que pasa `evaluarNpTraida` con su artículo (D2), con los m³ de su
    renglón, la fórmula de D4, y el resto de los campos igual que hoy (`fecha`, `tipo`/`proyecto_codigo`,
    `paso: autorizada`, `saldo_desde`, etc.);
  - **una por una** (no en lote), cada una con su manejo de 23505 (por la marca → esa fila);
  - devuelve la fila del artículo elegido (`yaEstaba: false`). Actividad: una entrada «NP traída de Zomatik» con
    `Hormigones: H21 108 m³ · H30 66 m³` (sin montos).
- Un renglón de hormigón sin fórmula vinculada en la planta, o con renglón doble: no se registra; aviso
  `«La NP tiene {artículo} sin fórmula en {planta}: ese renglón no se programa desde el sistema.»`.
- Aviso nuevo (gris) si se registró más de una: `«La NP tiene 2 hormigones: quedan los dos para programar (H21 108 m³,
  H30 66 m³).»`.
- NP de un solo hormigón: **todo igual que hoy** (una fila, misma marca, mismos avisos).

#### 3.1.1 Agregar una hermana a una NP ya traída

(Caso real: la NP X ya está como H21 y alguien busca con la fórmula H30.) Se lee Zomatik (pasos 5-6) y:
- `evaluarNpTraida` recibe `remitosPropios: string[]` = números de `zomatik_remitos` (no anulados, grabados) con
  `np_id` en el grupo. **Los remitos propios no cuentan para `con_remitos`**; cualquier otro remito sí (hoy).
- Se insertan las hermanas que falten (marca con sufijo, D3); la fila vieja no se toca.

### 3.2 Usar la NP (`np-servidor.ts`)

- `npUsable`: motivo nuevo `otra_formula` cuando la fórmula difiere (mismo artículo) **y** la fila tiene otro uso
  activo de un pedido activo o remitos: `«Esa NP la usa otro pedido con la fórmula {código}: elegí esa fórmula.»`
  (y `MSJ_TRAER.otra_formula`).
- `sincronizarPedido`, después de un `usar` con `dado > 0` (donde hoy la traída toma la fecha): si la fila tiene otra
  fórmula del mismo artículo, sin otros usos activos y sin remitos → `formula_id = pedido.formula_id` + Actividad
  `«La NP toma la fórmula del pedido ({antes} → {después}, mismo artículo)»`. Vale para cualquier NP (D4).

### 3.3 Remito Z1 (`z1-servidor.ts`)

- `remitosNuestros(sb, npId, filaId)`: suma los remitos de **todas las hermanas** (mismo `zomatik_codigo`, sin anuladas).
  Sin esto, el segundo hormigón que se remite frena por "remito ajeno". Lo mismo para la lista que recibe
  `remitoAManoEnNp`.
- El remito de cada hormigón va con su renglón (ya lo hace: «¿El renglón es del artículo?»); los demás renglones
  (la hermana, el bombeo) en 0, como hoy. **Fase 1 no remite bombeo de traídas.**

### 3.4 Autorización por NP, no por fila

`registrarAutorizacion` (np-servidor 1368/1374) y las tres marcas de `sin_autorizar` (z1-servidor 992,
ajuste-servidor 454, edicion-servidor 260): el update de `paso`/`mensaje` va sobre **las hermanas**
(`.eq("zomatik_codigo", x).eq("estado", "ok")`, y con `.eq("paso", PASO_AUTORIZADA)` donde hoy está). Helper
`hermanas(sb, np)` en np-servidor. Con una sola fila, idéntico a hoy.

### 3.5 Control de NP eliminadas

`controlarNpEliminadas`: se lee **una vez por `zomatik_codigo`** (la primera fila del grupo) y el resultado vale para las
hermanas; el freno (`MAX_NO_ESTA`) cuenta **NP distintas**, no filas. `npEliminada` sigue por fila.

### 3.6 Ajuste y devolver (fase 1: sin cambios de lógica)

- El ajuste de una NP con varios hormigones queda **"revisar"** como hoy con cualquier traída de varios renglones
  (`leerNpParaAjuste` no toca nada). Eso ya cumple "no cerrar el renglón de otro hormigón ni el bombeo". El remito del
  último día del pedido espera el «Remitir sin ajustar la NP» de un gerencial (hoy pasa igual con las traídas con
  bombeo). El arreglo va en fase 2 (8.1).
- `zomatik_ajuste_aplicar` y `zomatik_np_devolver` ya son por fila: cierran solo esa hermana.
- `MSJ_TRAIDA_DEVOLVER` con varias hermanas: `«La NP la cargaron a mano en Zomatik: el sistema no la vacía. Devolvé o
  anulá a mano SOLO el renglón de {artículo} ({libre} m³) y tocá «Ya la devolví». No toques los otros hormigones ni el
  bombeo.»` (función `msjTraidaDevolver(articulo, libre, hermanas)`).

### 3.7 B — No hacer NP nueva si hay una que sirve

**Qué NP frenan** (`npsQueFrenan`, pura en `lib/zomatik/np-aviso-saldo.ts`): NP del sistema (`origen: "sistema"`) del
mismo cliente, **mismo artículo**, misma planta (o sin planta), `libre > 0,001`, sin `devolver`/`cerrada`, no
ajustándose (lo que ya devuelve `npsConSaldo` con `clientId`+`formulaId`+`plantId`), y que no estén en el descarte del
pedido. Con «NP de un proyecto», solo las de ese mismo proyecto (como el aviso de hoy). Las pendientes de la copia
nocturna (no se sabe artículo ni m³) **no frenan**: siguen informativas.

**Cuándo**: el pedido no tiene NP propia viva ni usos activos (`yaTieneNp === false`, igual que
`debeAvisarNpConSaldo`), con elección «NP nueva» o «NP de un proyecto», llave de la planta prendida, pedido ni
cancelado ni completo.

**Pantalla** (`np-aviso-saldo.tsx`, `np-bloque.tsx`, `dispatch-scheduling.tsx`):
- El aviso ámbar pasa a rojo claro cuando hay NP que frenan. Título: `«Este cliente tiene NP con saldo de este hormigón.
  Usala o decí por qué no sirve.»`.
- «Usar esta NP» como hoy. «No, hacer una nueva» pasa a **«No sirve»**: abre un campo `Motivo` (obligatorio, 5 a 200
  caracteres) y «Confirmar». Confirmado, el aviso queda colapsado en una línea gris `«NP nueva aunque había NP X con
  saldo. Motivo: …»` con «Cambiar».
- Prop nueva del bloque `onBloqueoSaldo(b: { np_ids: string[]; numeros: string[] } | null, descarte: { motivo: string;
  np_ids: string[] } | null)`. `dispatch-scheduling` guarda las dos cosas; en `handleSubmit`, antes de insertar el
  pedido: si hay bloqueo sin descarte que cubra todos sus `np_ids` → toast `«Hay una NP con saldo de este hormigón (NP
  X, 21 m³ libres): tocá «Usar esta NP» o «No sirve» con el motivo.»` y **no guarda**.
- `avisarNp(…, descarte?)` manda `descarte_saldo: { motivo, np_ids }`.

**Servidor** (`sincronizarPedido`, ruta `app/api/zomatik/np/route.ts` acción `sincronizar`):
- `opciones.descarteSaldo` (validado: motivo 5-200, ids uuid). Si viene: se guarda en `zomatik_np_pedido`
  (`descarte_motivo`, `descarte_np_ids`, `descarte_por`, `descarte_at`) y Actividad
  `«NP nueva aunque había NP con saldo»` con `NP`, `Libres`, `Motivo`.
- Control (después de validar la elección y antes de planificar): si se cumple "cuándo" y `npsQueFrenan` no está vacía →
  `vacio(propias, { error: msjHaySaldo(numeros) })`, sin crear nada. Actividad una vez por pedido y por conjunto de NP
  (mismo criterio de "no repetir" que los avisos). La pasada da el mismo error: el pedido queda sin NP hasta que alguien
  lo abra y elija (en modo duro no se despacha; en aviso, como cualquier pedido sin NP).
- Texto: `msjHaySaldo = «Hay NP con saldo de este hormigón (NP X): abrí el pedido y tocá «Usar esta NP» o «No sirve»
  con el motivo.»`.

**NP con saldo que no alcanza**: «Usar esta NP» toma lo libre y el resto va en NP adicional (de lista, o contra el mismo
proyecto si la NP es de un proyecto abierto: spec del 02/12, punto 5). Sin cambios. La línea del bloque ya lo dice
(«Toma X m³ de esa NP y Y m³ van en una NP nueva.»).

### 3.8 Fuera de alcance (fase 1)

- Remitir el bombeo de las traídas y ajustar NP con varios hormigones (fase 2, sección 8).
- NP del sistema con varios hormigones (el sistema las genera de a uno).
- Fibra en NP traídas (igual que hoy: no se remite).
- Frenar por las pendientes de la copia nocturna (no se sabe el artículo).
- Pedido que usa una NP con saldo y además había **otra** NP con saldo del mismo hormigón: el resto va en NP adicional sin
  preguntar (conocido).
- Cambiar `evaluarNpTraida` salvo `remitosPropios`; el robot de la NP nueva; precios.

## 4. Archivos (fase 1)

| Archivo | Qué cambia |
|---|---|
| `lib/zomatik/np-traer-servidor.ts` | Grupo de hermanas en pasos 4 y 6; elegir desde filas; registrar una fila por artículo (D2, D3, D4); agregar hermana (3.1.1) |
| `lib/zomatik/np.ts` | `marcaTraida(comp, numero, articulo?)`; `hermanaDelArticulo`; `evaluarNpTraida` con `remitosPropios`; `MSJ_TRAER.otra_formula`, `msjVariosHormigones`, `msjRenglonSinFormula`, `msjTraidaDevolver`, `msjHaySaldo` |
| `lib/zomatik/np-servidor.ts` | `hermanas()`; `npUsable` (`otra_formula`); `sincronizarPedido` (la fila toma la fórmula; control B; guardar descarte); autorización por hermanas; control de eliminadas por `zomatik_codigo`; `devolverTraida` con el texto nuevo |
| `lib/zomatik/z1-servidor.ts` | `remitosNuestros` por hermanas; marca `sin_autorizar` por hermanas |
| `lib/zomatik/ajuste-servidor.ts`, `lib/zomatik/edicion-servidor.ts` | Solo la marca `sin_autorizar` por hermanas (una línea cada uno) |
| `lib/zomatik/np-aviso-saldo.ts` | `npsQueFrenan`, textos |
| `components/zomatik/np-aviso-saldo.tsx` | «No sirve» + motivo; modo que frena |
| `components/zomatik/np-bloque.tsx` | `onBloqueoSaldo` |
| `components/dispatch-scheduling.tsx` | No guardar con bloqueo sin descarte; mandar el descarte |
| `lib/zomatik/np-cliente.ts`, `app/api/zomatik/np/route.ts` | `descarte_saldo` en `sincronizar` |
| `supabase/migrations/202612031200_np_descarte_saldo.sql` (nuevo) | Sección 5 |
| `lib/__tests__/zomatik-np-traer.test.mjs`, `zomatik-np-servidor.test.mjs`, `zomatik-np-aviso-saldo.test.mjs`, `zomatik-z1.test.mjs` | Sección 9 |

Patrones: la carrera por marca de hoy (`23505` → leer por marca); los botones de «¿Qué hormigón?» (`np-elegir-formula`);
`debeAvisarNpConSaldo`; el "toma la fecha" de la traída (np-servidor ~944). Sin dependencias nuevas.
**No tocar** `np-robot.ts` ni `z1-robot.ts` en fase 1 (los reescribe `feat/bombeo-np`).

## 5. Base de datos (fase 1)

Hermanas (A): **sin cambios de schema**.

B: `supabase/migrations/202612031200_np_descarte_saldo.sql` (correr con el OK del dueño, antes de publicar):

```sql
-- Zomatik · NP con saldo: «No sirve» con motivo (spec docs/specs/2026-12-03-np-varios-articulos.md, 3.7). SIN APLICAR.
-- Se puede correr dos veces. Qué pasa con los datos ya cargados: las elecciones guardadas quedan con las columnas nuevas
-- en NULL (sin descarte). Ningún pedido cambia: el control solo actúa sobre pedidos que todavía no tienen ninguna NP.
SET lock_timeout = '3s';
SET statement_timeout = '60s';
BEGIN;
ALTER TABLE public.zomatik_np_pedido ADD COLUMN IF NOT EXISTS descarte_motivo text;
ALTER TABLE public.zomatik_np_pedido ADD COLUMN IF NOT EXISTS descarte_np_ids uuid[];
ALTER TABLE public.zomatik_np_pedido ADD COLUMN IF NOT EXISTS descarte_por text;
ALTER TABLE public.zomatik_np_pedido ADD COLUMN IF NOT EXISTS descarte_at timestamptz;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zomatik_np_pedido_descarte_check' AND conrelid = 'public.zomatik_np_pedido'::regclass) THEN
    ALTER TABLE public.zomatik_np_pedido ADD CONSTRAINT zomatik_np_pedido_descarte_check
      CHECK (descarte_motivo IS NULL OR char_length(btrim(descarte_motivo)) BETWEEN 5 AND 200);
  END IF;
END;
$$;
COMMENT ON COLUMN public.zomatik_np_pedido.descarte_motivo IS 'Por qué el pedido va con NP nueva aunque había NP con saldo del mismo hormigón (03/12/2026). Solo el servidor.';
COMMENT ON COLUMN public.zomatik_np_pedido.descarte_np_ids IS 'Las NP con saldo que se descartaron con ese motivo (otra NP con saldo vuelve a frenar).';
COMMIT;
RESET lock_timeout;
RESET statement_timeout;
```

- `zomatik_np_pedido` ya es solo del servidor (REVOKE anon/authenticated): no hay GRANT ni RLS nuevos.
- Sin la migración: el control B del servidor no puede guardar el descarte → `faltaMigracion` lo detecta y el control B
  del servidor **no corre** (queda solo el de la pantalla), para no frenar todos los pedidos.
- Plantas: `plant_id` uuid de `plants` (Canning / Hudson); no hay códigos de planta en texto.
- **Datos ya cargados (A):** las traídas existentes no cambian. Las de varios hormigones traídas antes (como la NP X)
  quedan con una sola fila; la hermana que falte se agrega sola la próxima vez que alguien la busque con esa fórmula
  (3.1.1), o con el script (sección 10).

## 6. Casos

| Caso | Qué pasa |
|---|---|
| Traer NP de un solo hormigón (con o sin bombeo) | Igual que hoy: una fila, misma marca, mismos avisos |
| Traer NP X (H21 108, H30 66, bombeo) con fórmula H21 | Dos filas: H21 108 (la devuelta) y H30 66, marcas con sufijo. Aviso «La NP tiene 2 hormigones…» |
| Alta, solo el número, NP X ya registrada con dos filas con saldo | «La NP tiene más de un hormigón: ¿cuál programás?» con «10090021 · H21… · 108 m³» y «10090028 · H30… · 66 m³» (libres), sin leer Zomatik |
| NP X registrada solo como H21 (antes del cambio), buscar con H30 | Lee Zomatik; los remitos del H21 (nuestros) no cuentan; agrega la fila H30 66 |
| Ídem, pero Zomatik tiene un remito que no es nuestro | `con_remitos` (hoy) |
| Pedido H30 con «NP nueva», cliente A con la fila H30 libre 66 | No guarda: «Hay una NP con saldo de este hormigón (NP X, 66 m³ libres)…» |
| Ídem, «No sirve» + «el cliente pidió otra condición» | Guarda; NP nueva; Actividad con el motivo |
| Pedido H30 de 80 m³ con «Usar esta NP» (66 libres) | Usa 66 de la NP X y 14 en NP adicional de lista (o del proyecto, si es de proyecto abierto) |
| Pedido H21 de 87 m³ con fórmula H21-B (la fila tiene H21-A, nadie más la usa) | Usa 87; la fila pasa a H21-B (Actividad); el remito la encuentra |
| Ídem, pero otro pedido activo usa la fila con H21-A | `otra_formula`: «Esa NP la usa otro pedido con la fórmula H21-A…» |
| Remito del H30 después de remitir el H21 en la NP X | Sale: el remito del H21 es de una hermana (nuestro) |
| Cliente con NP de otro hormigón con saldo | No frena; el aviso dice «Es de otro hormigón…» (hoy) |
| Cliente con NP pendiente en la copia nocturna (no registrada) | No frena; aviso informativo (hoy) |
| Pedido que ya tiene NP y se agranda | No frena: NP adicional como hoy |
| La pasada con un pedido sin NP y con NP con saldo sin descarte | No crea NP; error en la sincronización; Actividad una vez |
| Finaliza el pedido H21 (ajuste prendido) | Ajuste "revisar" (la NP tiene 4 renglones); el remito del último día espera «Remitir sin ajustar». La fila H30 no se toca |
| «Devolver» la fila H21 | Queda "devolver" con el texto que pide devolver SOLO el renglón H21 |
| NP X eliminada en Zomatik | Una lectura; sospecha/eliminada en las dos filas; el freno cuenta 1 NP |

## 7. Convivencia con `feat/bombeo-np` y regla del bombeo de traídas

Regla del dueño (03/12), criterio por defecto para **NP traídas con renglones de bombeo** (10099003 m³ bombeados,
10099004 bomba de arrastre): se trae la NP, se programa y despacha cada hormigón contra su renglón y **cada remito lleva
solo su hormigón**. Cuando la NP **se cierra**, un **remito final** lleva la bomba y los m³ bombeados **que quedan
pendientes en la NP**.

Cómo conviven:

| Situación | `feat/bombeo-np` | Esta spec |
|---|---|---|
| Pedido **sin** bombeo marcado, NP traída con bombeo | Remito con bombeo en 0 | Igual. El bombeo queda pendiente hasta el remito final (fase 2) |
| Pedido **con** bomba de arrastre de Rebucret, NP traída con bombeo | 6.6: cada remito lleva lo bombeado del pedido, hasta el pendiente del renglón | Igual. El remito final lleva **lo que quede** pendiente (si no queda nada, no se hace) |
| NP nueva o de proyecto del sistema | Bombeo por pedido + ajuste | No cambia: el remito final es solo para traídas |
| Ajuste de una traída | 6.5: ajusta el hormigón, el bombeo no se toca; varios hormigones → "revisar" | Fase 1 igual. Fase 2: las hermanas se mantienen (8.1) |
| Llave | `zomatik_np_config.bombeo_activo` | El remito final usa la misma llave |

Consecuencia a aceptar: lo que el vendedor cargó de bombeo en la NP se cobra entero al cerrar (p. ej. bomba 3 y se
usaron 2 días con remitos de 1: el final cobra 1).

**Mientras no esté la fase 2**, el bombeo de las traídas queda pendiente en Zomatik (como hoy): facturación lo remite a
mano.

## 8. Fase 2 (después de publicar `feat/bombeo-np`; otra rama, otra revisión)

### 8.1 Ajuste de NP con varios hormigones

- `leerNpParaAjuste` recibe `mantener: { codigo, nombre }[]` = artículos de las hermanas + los de bombeo (de
  `zomatik_np_config`) cuando la NP es traída. Acepta a lo sumo un renglón de cada uno; edita **solo** el renglón del
  artículo de la fila; los de `mantener` se mandan en el Grabar **con la cantidad leída** y `verificar_np` controla que
  sigan iguales (si no: "revisar" + mail, como un renglón de bombeo que no queda).
- Generaliza los "servicios" de `feat/bombeo-np` (renglones extra) con objetivo = la cantidad leída. Sin copiar bloques.
- El objetivo de cada fila sigue la decisión 16 (lo despachado contra esa fila + lo que comprometen otros pedidos
  activos de **esa** fila). Nunca toca otra hermana ni el bombeo, haya o no pedidos que las usen.

### 8.2 NP cerrada (`npTerminada`, pura en np.ts)

Una NP traída está cerrada si **todas** sus hermanas no anuladas: estado `ok`, sin pedido activo que la use, sin remitos
pendientes/generando/revisar/error, sin ajustes abiertos, y (`libre ≤ 0,001` o `saldo_decision = 'cerrada'`). Una en
`devolver` no está cerrada hasta «Ya la devolví».

### 8.3 Remito final del bombeo

- Se arma cuando `npTerminada` da true, NP traída, llave `bombeo_activo` de la planta, y la NP tiene renglones de
  bombeo: después de `zomatik_ajuste_aplicar`, de «Ya la devolví», de un remito ok, y en la pasada de la noche (red).
- Fila en `zomatik_remitos` con `tipo = 'cierre'`, `np_id` = la primera hermana, `m3 = 0`, sin despachos, sin OF
  (`of_estado = 'ok'`, paso `sin_of`), marca `Sistema Rebucret - cierre NP 0001-0000XXXX` (UNIQUE = no se repite).
- El robot abre el remito de la NP, **lee el pendiente** de cada renglón: si algún renglón de hormigón tiene pendiente >
  0 → "revisar" (`«La NP todavía tiene {m³} de {artículo} pendientes: devolvelos o remitilos antes del remito final del
  bombeo.»`). Si no: m³ bombeados = su pendiente, bomba = su pendiente, hormigones en 0. Todo en 0 → `nada`, sin grabar.
  Guarda `bombeo_m3` / `bomba_unidades` del remito (columnas de `feat/bombeo-np`).
- Migración de fase 2 (archivo `supabase/migrations/AAAAMMDDHHMM_remito_cierre_bombeo.sql`, va después de
  `202612021200_bombeo_np.sql`):

```sql
-- Remito final del bombeo de NP traídas (spec 2026-12-03, 8.3). SIN APLICAR. Datos cargados: no cambia ninguna fila
-- (todas son 'pedido' o 'suelto' con m3 > 0).
BEGIN;
ALTER TABLE public.zomatik_remitos DROP CONSTRAINT IF EXISTS zomatik_remitos_tipo_check;
ALTER TABLE public.zomatik_remitos ADD CONSTRAINT zomatik_remitos_tipo_check CHECK (tipo IN ('pedido', 'suelto', 'cierre'));
ALTER TABLE public.zomatik_remitos DROP CONSTRAINT IF EXISTS zomatik_remitos_m3_check;
ALTER TABLE public.zomatik_remitos ADD CONSTRAINT zomatik_remitos_m3_check CHECK (m3 > 0 OR (tipo = 'cierre' AND m3 = 0));
COMMIT;
```

  (Verificar antes los nombres reales de los dos CHECK en la base: se crearon en línea en
  `202610291000_zomatik_z1_remitos.sql`.)
- Confirmar en Zomatik: que deje grabar un remito con solo renglones de servicio (hormigones en 0).

## 9. Pruebas (fase 1)

`zomatik-np-traer.test.mjs` (base y robot simulados, como hoy):
1. NP con un hormigón → una fila, marca sin sufijo, avisos de hoy (las pruebas existentes pasan sin cambios).
2. NP con H21 + H30 + bombeo, fórmula H21 → dos inserts (H21 108 y H30 66), marcas con sufijo, devuelve la H21.
3. Ídem con dos fórmulas para el H30 → la fila H30 con la primera por código.
4. Paso 4 sin fórmula con dos filas libres → `elegir_formula` con m³ = libres, sin llamar al navegador.
5. Paso 4 con fórmula H30 y solo la fila H21 (traída) → lee Zomatik, inserta H30; con un remito de la H21 en
   `zomatik_remitos` y en los comprobantes → no da `con_remitos`; con un remito ajeno → `con_remitos`.
6. Paso 4 con fórmula H30 y la fila es del sistema → `otro_articulo` (hoy).
7. Carrera: el insert de la H30 da 23505 → usa la de esa marca.
8. Renglón de hormigón sin fórmula en la planta → no se registra, aviso.

`zomatik-np-servidor.test.mjs`:
9. `npUsable`: otra fórmula del mismo artículo, sin otros usos → ok; con uso activo de otro pedido → `otra_formula`.
10. `sincronizarPedido` con «saldo» sobre fila de otra fórmula del mismo artículo → reserva y `formula_id` cambia.
11. Control B: pedido sin NP, «nueva», NP con saldo del mismo artículo → error, nada creado; con descarte que la incluye →
    crea la NP nueva y guarda el descarte; con descarte de otra NP → error; pedido con NP propia → no frena;
    «proyecto» con NP de otro proyecto → no frena; sin la migración (`faltaMigracion`) → no frena.
12. Autorización: `registrarAutorizacion` en una hermana deja `autorizada` las dos.
13. Control de eliminadas: dos hermanas → una lectura; tres NP con dos filas cada una faltando → freno por 3 NP, no 6.

`zomatik-np-aviso-saldo.test.mjs`: `npsQueFrenan` (mismo artículo sí, otro no, Zomatik no, descartadas no, proyecto).
`zomatik-z1.test.mjs`: `remitosNuestros` incluye los de hermanas (si se prueba por la función pura de la lista).

Todas las existentes de `test:zomatik-np`, `test:zomatik-z1`, `test:zomatik-ajuste`, `test:zomatik-edicion` pasan
(solo cambian las de textos que se actualizan a propósito). `tsc` sin errores nuevos en los archivos tocados.

## 10. C — Script del caso real (lo corre el dueño, después de publicar y aplicar la migración)

> **Actualizado 03/12:** el dueño corrió un arreglo urgente que dejó la fila traída sin fórmula y con 174 m³, con los
> dos pedidos encima y la NP duplicada mandada a vaciar. El script que vale es el de
> `docs/specs/2026-12-03-np-varios-articulos-script.md` (partir esa fila en hermanas H21 108 / H30 66). Lo de abajo
> queda como historia.

Con el modelo D1, el script **no** reescribe la fila H21: el H30 pasa a ser una fila hermana.

1. **Crear la fila H30** (preferido, por la app): en el pedido H30, bloque de la NP, «Traer NP de Zomatik» → `X` →
   «Buscar» (fórmula H30). Registra la hermana H30 66 m³ leyendo Zomatik (3.1.1). Cerrar sin guardar o guardar: da
   igual (con su NP nueva cubriendo los 66, la sincronización no cambia nada).
   Plan B si no se puede: insertar copiando la fila H21 (`numero`, `zomatik_codigo`, `sucursal`, `client_id`,
   `plant_id`, `tipo`, `proyecto_codigo`, `fecha`, `fecha_zomatik`, `paso`, `estado = 'ok'`), con
   `marca = 'Traida de Zomatik - NP 0001-0000XXXX - 10090028'`, `formula_id` = la del pedido H30, `m3 = 66`,
   `scheduled_dispatch_id = NULL`, `n = 1`, `saldo_desde = now()`.
2. **Controles (solo lectura; si alguno falla, frena sin escribir):**
   - el pedido H30 está activo y su único uso activo es la NP duplicada **D** (estado `ok`, del sistema);
   - **ningún `zomatik_remitos` no anulado contra D** (si ya hay remitos grabados contra D en Zomatik, no se mueve: se
     resuelve a mano);
   - ningún ajuste/edición abierto sobre D (`zomatik_np_ajustes`);
   - D no la usa otro pedido;
   - la fila H30 tiene libre ≥ m³ del pedido (`zomatik_np_saldo`).
3. **En una transacción:**
   1. el uso del pedido sobre D: `activo = false`, `despachado_fijo = 0` (no se remitió nada contra D), `motivo` =
      «pasa a la NP traída X (renglón H30)». **No** usar `zomatik_np_desvincular`: guardaría lo despachado del pedido
      como despachado contra D y D no se podría vaciar.
   2. `zomatik_np_reservar(fila H30, pedido, m³ del pedido, usuario)` → tiene que devolver los m³ del pedido.
   3. `zomatik_np_pedido` del pedido: `tipo = 'saldo'`, `np_id` = fila H30, `proyecto_codigo`/`tope_m3` NULL.
   4. `zomatik_np_devolver(D, usuario)` → tiene que devolver `modo = 'vaciar'` (si da `devol` o `error`, ROLLBACK).
   5. `activity_log` (entity `zomatik_np`, entity_id = pedido) con qué se hizo y por qué.
4. **Después:** la pasada vacía D en Zomatik (tiene la marca del sistema); controlar que D llegue a `vaciada`. Los
   despachos del pedido se remiten contra la fila H30.

**Decidido (E4):** el pedido H21 (87 m³) ya se pasó a mano a la NP traída: el script es solo para el H30.

## 11. Criterios de aceptación (preview)

1. Traer una NP de un solo hormigón: idéntico a hoy (una fila, mismos textos).
2. Traer la NP X: «Lista: NP X, 108 m³ libres.» y «La NP tiene 2 hormigones: quedan los dos para programar…». En «NP con
   saldo» aparecen dos líneas (H21 108, H30 66).
3. Pedido H30 del cliente A con «NP nueva»: no guarda y dice qué NP usar. Con «Usar esta NP» guarda, no se genera NP, y el
   chip del pedido muestra la NP X. Con «No sirve» + motivo guarda, se genera NP nueva y Actividad muestra el motivo.
4. Remitos del H21 y del H30 contra la NP X salen los dos, cada uno con su hormigón y el bombeo en 0.
5. Finalizar un pedido de la NP X: la otra fila y el bombeo no cambian en Zomatik (el ajuste queda "revisar").
6. La pasada no genera NP para un pedido frenado por B.
7. Ninguna respuesta, pantalla ni Actividad muestra montos.
8. `npm run test:zomatik-np`, `test:zomatik-z1`, `test:zomatik-ajuste`, `test:zomatik-edicion` pasan; `tsc` sin errores
   nuevos en lo tocado; `next build --webpack` bien (borrar `.next` después).

## 12. Riesgos

- **Choque con `feat/bombeo-np`:** fase 1 no toca `np-robot.ts` ni `z1-robot.ts`; las líneas de `sin_autorizar` en
  ajuste/edición/z1 sí: el que publique segundo resuelve el conflicto (cambio de una línea). Migraciones distintas.
- **D4 cambia `formula_id` de una NP ya usada**: solo sin otros usos activos ni remitos; queda en Actividad.
- **B frena en la pasada** pedidos sin NP: un pedido viejo sin NP (de antes de prender la llave queda afuera por
  `pedidoConNp`) con una NP con saldo del cliente quedaría sin NP hasta que alguien elija. Se ve en el chip y en
  Actividad.
- **Ajuste en "revisar"** para NP de varios hormigones hasta la fase 2: más trabajo del gerencial («Remitir sin ajustar»).
- **Bombeo de traídas** sin remitir hasta la fase 2 (como hoy).
- El ajuste (decisión 16) baja el renglón a lo despachado al finalizar el último pedido activo de esa fila: el saldo de
  una NP "para varios días" se pierde si no hay otro pedido programado (pasa hoy con cualquier traída).

## 13. Texto para `docs/migracion-loop/zomatik.md` (sección 34)

```markdown
## 34. NP de Zomatik con varios hormigones y NP nueva con saldo disponible (03/12/2026) — cambia 28 y 33

Spec: `docs/specs/2026-12-03-np-varios-articulos.md`. Motivo: una NP traída con H21 y H30 quedó registrada solo como
H21; los pedidos salieron con NP nuevas de lista (duplicadas en Zomatik).

- **Una fila de `zomatik_np` por renglón de hormigón** ("hermanas": mismo número y código, marca con el código del
  artículo). Se registran todas al traer. Una NP de un hormigón queda como antes.
- Una fila toma la fórmula del pedido si es otra del mismo artículo y nadie más la usa.
- Remitos: los de las hermanas cuentan como nuestros. Autorización y control de eliminadas, por NP.
- **No se puede guardar «NP nueva»** si el cliente tiene en la planta una NP con saldo del mismo hormigón: «Usar esta
  NP» o «No sirve» con motivo (queda en el pedido y en Actividad). Lo controla también el servidor (la pasada no la
  genera).
- Bombeo de traídas: remito final al cerrarse la NP (fase 2, sobre `feat/bombeo-np`).
- Descartado: tabla de renglones con usos por renglón (reescribe saldo, Z1 y ajuste); cambiar la fórmula de la fila
  única; no dejar traer NP con varios hormigones.
```

## 14. Desvíos de la implementación (fase 1, 03/12)

- **Sección de `zomatik.md`:** main ya tenía la 34 (arena de la OF): esta va como **35**. Si `feat/bombeo-np` toma la
  35, renumerar al publicar.
- **Renglón de hormigón sin fórmula (3.1):** para saber si un renglón sin fórmula es de hormigón (y no bombeo ni fibra)
  se mira `zomatik_articulos.linea` (empieza con «Hormig»). Si el artículo no está en la copia, no se avisa.
- **Renglón doble de otra hermana:** aviso propio `msjRenglonDobleHermana` («La NP tiene dos renglones de {artículo}: ese
  hormigón no se programa desde el sistema.»), en vez de reusar el de "sin fórmula".
- **Registrar hermanas:** si la elegida choca con la marca (23505) se usa esa y no se insertan las otras (las insertó el
  que ganó). Una hermana que choca se saltea.
- **Actividad al traer:** además de `Hormigones`, si se agregó una hermana a una NP ya traída lleva `Ya estaban` (las
  marcas de las filas que ya estaban). Con un solo hormigón, la entrada es idéntica a la de antes.
- **Fila traída sin fórmula** (el arreglo urgente del caso): «Traer NP de Zomatik» no le agrega hermanas (no se sabe su
  artículo; duplicaría el saldo) y sigue como antes (`otro_articulo`). Prueba en `zomatik-np-traer.test.mjs`.
- **`npUsable` / `otra_formula`:** recibe el `id` del pedido (opcional) para no contar su propio uso. Desde «Traer NP»
  (sin pedido) cuenta cualquier uso activo de un pedido activo, o cualquier remito no anulado.
- **Freno B, Actividad:** «No se generó la NP: hay NP con saldo de este hormigón» (con `NP` y `Libres`), una vez por
  pedido y conjunto de NP (mismo criterio que los avisos). El descarte se registra en Actividad solo cuando cambia.
  Sin la migración, el motivo va igual a Actividad con `Guardado: no (falta la migración)`.
- **Pantalla:** el toast al guardar dice «Hay una NP…» o «Hay NP…» según cuántas frenan. El campo del motivo no tiene
  "cancelar": «Usar esta NP» sigue disponible. «No sirve» y el freno solo aparecen con la fórmula elegida (sin fórmula no
  se sabe el artículo). La función del guardado es `handleSave` (la spec decía `handleSubmit`).
- **Control de eliminadas:** las filas se agrupan por `zomatik_codigo` (sin código, por número).

### 14.1 Arreglos de la revisión (03/12)

- **El freno solo exige NP que se pueden usar.** Una NP con saldo de otra fórmula del mismo artículo que ya usa otro
  pedido activo (o tiene remitos) no frena: `npsConSaldo` la marca `formula_fija` y el aviso la muestra al final del
  mismo artículo con «Es de otra fórmula (X): para usarla, cambiá la fórmula del pedido a X.», sin «Usar esta NP».
  `otra_formula` con solo remitos dice «Esa NP ya tiene remitos con la fórmula X: elegí esa fórmula.».
- **Ajuste en "revisar" (cambia la decisión 16 solo para ese caso):** SOLO el "revisar" de la NP con varios renglones
  (paso `leer_np` y mensaje «La NP tiene N renglones…», que no tocó Zomatik: el de E2) deja la NP en «NP con saldo» con su
  libre según lo despachado; frena y se puede usar (`npUsable`). Al reintentar ese ajuste, el plan se vuelve a armar con lo
  que comprometen los otros pedidos (decisión 16). Cualquier otro "revisar" (`devol_a_mano`, `adicional_a_mano`, un
  Grabar cortado, otro motivo de `leer_np`), `pendiente` y `generando` siguen bloqueando como antes (segunda revisión: con
  `devol_a_mano`, «Ya hice la devolución» aplica un objetivo calculado antes de la reserva y dejaría saldo negativo).
  «Devolver el saldo» sigue bloqueado con cualquier ajuste en curso.
- **Aviso:** las claves y los errores van por NP (id; las hermanas comparten el número). Si frena, el aviso aparece
  apenas llegan las NP del sistema, sin esperar las pendientes de Zomatik. Las que se pueden usar van primero (son las
  que frenan).
- Pruebas nuevas: freno con otra fórmula fija (por pedido y por remito), freno con ajuste en "revisar", freno en
  `pasadaNp` (no genera, Actividad una vez, con el descarte guardado sí genera) y las del aviso.
