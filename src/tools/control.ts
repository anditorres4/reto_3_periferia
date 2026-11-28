import { appendFile, mkdir } from "node:fs/promises"
import { join } from "node:path"
import { CLAVES, clienteRedis } from "../almacen/redis"

export const RUTA_CONTROL = "out/control.csv"

export type ResultadoIntento = "creada" | "existente" | "bloqueada" | "pendiente_confirmacion" | "rechazada" | "error"

export type FilaControl = {
  solicitud_id: string
  resultado: ResultadoIntento
  numero_oc: string | null
  retroactiva: boolean
  bloqueos: string[]
  confirmaciones: string[]
  ts: string
}

export const ENCABEZADO_CONTROL = "solicitud_id,resultado,numero_oc,retroactiva,bloqueos,confirmaciones,ts"

const celda = (v: string): string => (/[",\n\r]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)

export const filaCsv = (f: FilaControl): string =>
  [f.solicitud_id, f.resultado, f.numero_oc ?? "", String(f.retroactiva), f.bloqueos.join("|"), f.confirmaciones.join("|"), f.ts]
    .map(celda)
    .join(",")

export const registrarIntento = async (directory: string, fila: FilaControl): Promise<void> => {
  const redis = clienteRedis()
  if (redis) {
    await redis.rpush(CLAVES.control, filaCsv(fila))
    return
  }
  const ruta = join(directory, RUTA_CONTROL)
  await mkdir(join(directory, "out"), { recursive: true })
  const nuevo = !(await Bun.file(ruta).exists())
  await appendFile(ruta, `${nuevo ? `${ENCABEZADO_CONTROL}\n` : ""}${filaCsv(fila)}\n`, "utf8")
}

export const leerControl = async (directory: string): Promise<string> => {
  const redis = clienteRedis()
  if (redis) return `${[ENCABEZADO_CONTROL, ...(await redis.lrange(CLAVES.control, 0, -1))].join("\n")}\n`
  const archivo = Bun.file(join(directory, RUTA_CONTROL))
  return (await archivo.exists()) ? archivo.text() : `${ENCABEZADO_CONTROL}\n`
}
