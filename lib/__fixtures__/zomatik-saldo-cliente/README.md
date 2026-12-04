# Fixtures · Saldo del cliente (PEND ENT DET)

Spec: `docs/specs/2026-12-04-saldo-cliente.md` (fases 1 y 1b).

| Archivo | Qué es |
|---|---|
| `pend-det.html` | **ARMADO a mano** con la forma que relevó el dueño el 04/12 (no es una captura): el selector de sucursal (18), el formulario de búsqueda, los títulos de columnas, una fila de encabezado por NP («NP 0001-00001051, Fecha: 23/04/2026, CLIENTE, , , F.Entrega: …, RM 1-2178 \| …») y sus renglones («código, descripción, cantidad, entregados, diferencia»), y al final «Total: N». |

**Repo público:** cliente ficticio («CLIENTE FICTICIO SA»), números de NP, remitos, fechas y cantidades inventados. Los
códigos de artículo son de ejemplo. Sin precios (el reporte no los trae).

Las NP del archivo arman el caso de la spec (sección 0):

| NP | Qué es |
|---|---|
| NP 0001-00001051 (abril) | H30-620-10 C (HUD), 63 pedidos, 48 entregados (RM 1-2178 y RM 1-2190), 15 pendientes: **con remitos de antes** (fase 1b) |
| NP 0001-00001700 (agosto) | H30-620-10 C (CAN), 2 pendientes: el mismo hormigón de la otra planta |
| NP 0001-00002050 (noviembre) | H30-620-10 C (HUD), 1 pendiente: ya traída al sistema en las pruebas |
| NP 0001-00001400 | Solo bombeo (BOMBEO 88 y BOMBA 1) |
| NP2 0001-00002090 | H30-620-10 C (HUD), 5 pendientes, pero es NP2 (remito X) |

Cuando haya una captura real, reemplazarla (anonimizada) y ajustar `parsearPendDet` si hace falta.
