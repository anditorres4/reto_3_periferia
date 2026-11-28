import { join } from "node:path"

export const RUTA_PROMPT = "agent/prompt.md"
export const RUTA_CONOCIMIENTO = "src/knowledge/ordenes-compra.md"

export const cargarSistema = async (directory: string): Promise<string> => {
  const [prompt, conocimiento] = await Promise.all([
    Bun.file(join(directory, RUTA_PROMPT)).text(),
    Bun.file(join(directory, RUTA_CONOCIMIENTO)).text(),
  ])
  return `${prompt.trim()}\n\n---\n\n${conocimiento.trim()}\n`
}
