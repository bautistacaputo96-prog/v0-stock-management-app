# Proyecto de la obra en el pedido: arranque y avisos (02/12/2026)

Rama `feat/aviso-np-proyecto`. Sin cambios de base. Lógica en `lib/zomatik/np-aviso-proyecto.ts` (funciones puras),
pruebas en `lib/__tests__/zomatik-np-aviso-proyecto.test.mjs` (dentro de `test:zomatik-np`).

## Problema

Un cliente con proyectos abiertos en Zomatik (precio pactado) tuvo pedidos programados con «NP nueva» (NP de lista)
aunque la obra estaba vinculada a su proyecto: los remitos quedan como deuda en la cuenta corriente y hay que rehacerlos
a mano. También pasó al revés: un pedido de una obra del proyecto A salió contra el proyecto B del mismo cliente.

Hasta ahora el bloque de la NP solo proponía el proyecto **guardado en la obra** (`construction_sites.zomatik_proyecto_codigo`).
Una obra vinculada desde el proyecto (`zomatik_proyectos.construction_site_id`) no se proponía.

## Qué cambia (formulario del pedido, Programación)

### 1. Arranque con el proyecto de la obra (solo en el alta)

Al llegar los proyectos abiertos del cliente y la obra (`/api/zomatik/np/proyectos?client_id=&site_id=`), si la persona
todavía no eligió el tipo de NP, el pedido pasa a «NP de un proyecto» con el proyecto de la obra:

- el guardado en la obra, si está abierto; si no,
- el **único** proyecto abierto vinculado a la obra (`de_la_obra`). Con dos o más vinculados, no se elige solo.

"Eligió" = contestó «¿Qué NP?» o tocó cualquier opción del bloque de la NP (tipo, proyecto, NP con saldo, «Usar esta
NP», etc.). La propuesta automática avisa con `onCambio(v, true)` y no cuenta como elección.

Si la persona cambia la obra (o el cliente) y el proyecto lo había puesto el bloque solo, se pasa al proyecto de la obra
nueva o vuelve a «NP nueva»; nunca queda el proyecto de otra obra. Si falla la consulta de proyectos, lo mismo que una
obra sin proyecto: el proyecto que había puesto el bloque solo vuelve a «NP nueva».

**Al editar** no cambia nada: como hasta ahora, solo el proyecto guardado en la obra y solo si el pedido no tiene
elección guardada.

### 2. Aviso si va con «NP nueva» y hay proyecto (ámbar, no frena el guardado)

- La obra tiene proyecto abierto: «Esta obra tiene el proyecto {número} «{obra}» abierto. Con NP nueva sale a precio de
  lista y queda como deuda.» (con varios: «Esta obra tiene proyectos abiertos: …»).
- La obra no tiene, pero el cliente sí: «{Cliente} tiene proyectos abiertos en Zomatik. ¿Va con NP nueva (precio de
  lista)?» y abajo hasta 3 proyectos (número y obra), «Y N más.» si hay más.

### 3. Aviso si eligió un proyecto que no es el de la obra (ámbar, no frena el guardado)

«La obra está vinculada al {número} «{obra}». Elegiste {otro número} «{otra obra}».»

### 4. Aviso de NP con saldo también con «NP de un proyecto»

El aviso «NP con saldo sin remitir» (30/11, `np-aviso-saldo`) aparece también con «NP de un proyecto» y el proyecto
elegido, pero solo con las NP con saldo **de nuestra base de ese mismo proyecto** (`zomatik_np.proyecto_codigo`): para no
generar otra NP del proyecto teniendo una con m³ libres. Título: «Este proyecto ya tiene NP con saldo sin remitir.
¿Usarla?». Las pendientes de Zomatik (copia nocturna) no se muestran en ese caso: no se sabe de qué proyecto son. Con
«NP nueva», igual que antes. Para esto, la lista de NP con saldo (`npsConSaldo`, `/api/zomatik/np/saldos`) devuelve
también `proyecto_codigo` (columna que ya existía; sin cambios de base).

### 5. NP con saldo de un proyecto que no alcanza: el resto contra el mismo proyecto

Antes, un pedido con «Traer NP de Zomatik» (o «Usar esta NP» del aviso) tomaba lo libre de esa NP y **el resto iba en una
NP nueva de lista**, aunque la NP fuera de un proyecto: el mismo problema de deuda. Ahora, si la NP elegida tiene
`proyecto_codigo` y ese proyecto sigue abierto y es del cliente (`validarProyecto`), el resto va en una **NP de proyecto
adicional contra ese mismo proyecto**, sin tope (`planificarNp`, nuevo `saldo_proyecto`). Vale también para lo que falta
cuando otro pedido tomó parte del saldo en el mismo momento, y cuando el pedido se agranda después.

- El control de lo disponible del proyecto es el que ya existe en el robot de la NP de proyecto (si no alcanza, la NP
  queda en error con «Al proyecto le quedan … m³»). En el formulario no hay aviso previo de disponible para este caso.
- Si el proyecto ya no está abierto (o es de otro cliente), como antes: NP nueva, con el aviso «La NP es del proyecto …,
  que ya no está abierto (o es de otro cliente): lo que falta va en una NP nueva, a precio de lista.».
- Solo mientras el pedido siga usando esa NP (`saldoProyectoEnUso`): si se soltó porque el pedido cambió de fórmula,
  cliente, planta o de fecha sin mover la NP, lo que falta va como antes (NP nueva de lista).
- Si la consulta del proyecto da error de base, la sincronización falla y se reintenta (no se toma como proyecto cerrado).
- El robot no cambia: crea una NP de proyecto como cualquier otra (`tipo: "proyecto"`, `es_adicional: true`).
- En el bloque, la línea dice «… m³ van en otra NP del mismo proyecto» (si el proyecto está entre los abiertos del
  cliente) en vez de «en una NP nueva».

### Cuándo se muestran los avisos

Las mismas condiciones que el aviso de NP con saldo: llave de la planta prendida, elección leída, no solo lectura, con
cliente, y el pedido todavía sin NP propia (al editar un pedido que ya tiene NP, no). Mientras llegan los proyectos del
cliente y la obra, no se avisa nada (no se muestra lo del cliente u obra anterior).

## Conocidos (sin arreglar)

Menores de la revisión, quedan como están:

- (3) Si la persona toca «NP de un proyecto» en el bloque antes de elegir la obra, se elige el proyecto más reciente del
  cliente y cuenta como elección; al elegir después la obra no cambia al proyecto de la obra, solo aparece el aviso
  «otro proyecto».
- (5) Con «NP nueva», cliente con proyectos abiertos y NP con saldo, se ven dos avisos ámbar juntos.
- (6) La pestaña elegida en «¿Qué NP?» (`np-pregunta`) es estado local y no sigue a `valor`: si el bloque propone el
  proyecto solo, arriba puede quedar marcada otra pestaña.

## Archivos

- `lib/zomatik/np-aviso-proyecto.ts`: `proyectoDeLaObra`, `propuestaDeProyecto`, `avisoProyectoNp`, `textoProyecto`.
- `components/zomatik/np-bloque.tsx`: usa la propuesta y muestra el aviso; nuevas props `clienteNombre` y `alta`;
  `onCambio(v, auto?)`.
- `lib/zomatik/np-aviso-saldo.ts` y `components/zomatik/np-aviso-saldo.tsx`: el aviso de NP con saldo con proyecto.
- `lib/zomatik/np-servidor.ts` y `lib/zomatik/np-cliente.ts`: `proyecto_codigo` en la NP con saldo; en
  `sincronizarPedido`, el proyecto de la NP con saldo elegida (`saldo_proyecto`) para el resto.
- `lib/zomatik/np.ts`: `planificarNp` con `saldo_proyecto`.
- `components/dispatch-scheduling.tsx`: pasa `clienteNombre` y `alta`; lo elegido a mano en el bloque marca «¿Qué NP?»
  como contestado.

## Criterios de aceptación

- Alta, cliente con obra vinculada a un solo proyecto abierto: al elegir la obra, queda «NP de un proyecto» con ese
  proyecto.
- Alta, la persona tocó «NP nueva» (arriba o en el bloque) y después elige la obra: queda «NP nueva» y aparece el aviso.
- Alta, cambia a una obra sin proyecto: vuelve a «NP nueva» (y el aviso del cliente, si tiene proyectos).
- Proyecto B elegido en una obra vinculada al A: aviso con los dos.
- Editar un pedido: la elección no cambia sola (salvo el caso de antes: sin elección guardada y proyecto guardado en la obra).
- Con «NP de un proyecto» y una NP con saldo de ese proyecto: aviso «Este proyecto ya tiene NP con saldo…»; con NP de
  otro proyecto o de lista, no.
- Pedido de 12 m³ con una NP de proyecto con 8 libres: usa los 8 y genera una NP de proyecto adicional por 4 contra el
  mismo proyecto. Con el proyecto cerrado: NP nueva y el aviso.
- Ningún aviso frena el guardado.
