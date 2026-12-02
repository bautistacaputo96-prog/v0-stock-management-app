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

### Cuándo se muestran los avisos

Las mismas condiciones que el aviso de NP con saldo: llave de la planta prendida, elección leída, no solo lectura, con
cliente, y el pedido todavía sin NP propia (al editar un pedido que ya tiene NP, no). Mientras llegan los proyectos del
cliente y la obra, no se avisa nada (no se muestra lo del cliente u obra anterior).

## Archivos

- `lib/zomatik/np-aviso-proyecto.ts`: `proyectoDeLaObra`, `propuestaDeProyecto`, `avisoProyectoNp`, `textoProyecto`.
- `components/zomatik/np-bloque.tsx`: usa la propuesta y muestra el aviso; nuevas props `clienteNombre` y `alta`;
  `onCambio(v, auto?)`.
- `lib/zomatik/np-aviso-saldo.ts` y `components/zomatik/np-aviso-saldo.tsx`: el aviso de NP con saldo con proyecto.
- `lib/zomatik/np-servidor.ts` y `lib/zomatik/np-cliente.ts`: `proyecto_codigo` en la NP con saldo.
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
- Ningún aviso frena el guardado.
