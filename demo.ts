import { readdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { cargarMaestros, cargarSolicitud, RUTA_SOLICITUDES } from "./src/datos/carga"

const directory = import.meta.dir

const principal = async (): Promise<number> => {
  await rm(join(directory, "out"), { recursive: true, force: true })

  const maestros = await cargarMaestros(directory)
  if (!maestros.ok) {
    console.error(`Maestros: ${maestros.error}`)
    return 1
  }
  const m = maestros.data
  console.log(
    `Maestros: ${m.proveedores.length} proveedores, ${m.centrosCosto.length} centros de costo, ` +
      `${m.indicadoresIva.length} indicadores IVA, ${m.condicionesPago.length} condiciones de pago`,
  )

  const casos = (await readdir(join(directory, RUTA_SOLICITUDES))).sort()
  let fallos = 0
  for (const caso of casos) {
    const solicitud = await cargarSolicitud(directory, caso)
    if (!solicitud.ok || solicitud.data === null) {
      fallos++
      console.error(`${caso}: ${solicitud.ok ? "sin solicitud.json" : solicitud.error}`)
      continue
    }
    const s = solicitud.data
    console.log(`${caso}: ${s.solicitud_id} · ${s.proveedor_nombre} · ${s.moneda} ${s.valor_total}`)
  }
  console.log("Ejecución de las herramientas por caso: pendiente.")
  return fallos === 0 ? 0 : 1
}

process.exit(await principal())
