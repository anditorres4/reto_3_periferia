import { appendFile, mkdir } from "node:fs/promises"
import { join } from "node:path"

export const RUTA_LOG = "out/log.jsonl"

export const ocultarSecretos = (texto: string): string => {
  const clave = process.env.ANTHROPIC_API_KEY?.trim()
  const sinClave = clave ? texto.split(clave).join("***") : texto
  return sinClave.replace(/sk-ant-[A-Za-z0-9_-]{8,}/g, "sk-ant-***")
}

export type EventoLog = { sessionId: string; tipo: "usuario" | "modelo" | "herramienta" | "respuesta" } & Record<string, unknown>

export const registrarEvento = async (directory: string, evento: EventoLog, ahora: Date = new Date()): Promise<void> => {
  await mkdir(join(directory, "out"), { recursive: true })
  const linea = ocultarSecretos(JSON.stringify({ ts: ahora.toISOString(), ...evento }))
  await appendFile(join(directory, RUTA_LOG), `${linea}\n`, "utf8")
}
