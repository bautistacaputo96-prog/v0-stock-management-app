"use server"

import { Suspense } from "react"
import { ClientsManagement } from "@/components/clients-management"
import { SeccionProtegida } from "@/components/seccion-protegida"

export default async function ClientesPage() {
  return (
    <SeccionProtegida seccion="clientes">
      <div className="container mx-auto py-6 px-4">
        <div className="mb-6">
          <h1 className="text-2xl font-bold">Clientes y Obras</h1>
          <p className="text-muted-foreground">Gestiona los clientes y sus obras con tiempos de viaje y descarga</p>
        </div>
        {/* Suspense: ClientsManagement lee ?cliente=<id> (useSearchParams), para abrir el cliente desde Materias Primas › Consumo */}
        <Suspense fallback={<div className="flex items-center justify-center py-8">Cargando...</div>}>
          <ClientsManagement />
        </Suspense>
      </div>
    </SeccionProtegida>
  )
}
