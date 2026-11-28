import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { RUTA_CONOCIMIENTO, RUTA_PROMPT } from "../src/agent/contexto"

export const RUTA_AGENTE_MODULO = "modulo/agent.md"
export const RUTA_SKILL_MODULO = "modulo/skill/ordenes-compra/SKILL.md"

const FRONTMATTER_AGENTE = `---
description: Prepares, validates and creates SAP purchase orders from a purchase request package (request, supplier quote, leader approval, optional invoice), asking the analyst to confirm exceptions before creating.
mode: primary
permission:
  edit: deny
  bash: deny
---
`

const FRONTMATTER_SKILL = `---
name: ordenes-compra
description: Periferia's purchase order process - master data, control rules RC1-RC10, retroactive POs and how the PO maps to SAP. Use when preparing, validating or explaining a purchase order.
---
`

const conFrontmatter = (frontmatter: string, cuerpo: string): string => `${frontmatter}\n${cuerpo.trim()}\n`

export const contenidoModulo = async (directory: string): Promise<Record<string, string>> => {
  const [prompt, conocimiento] = await Promise.all([
    Bun.file(join(directory, RUTA_PROMPT)).text(),
    Bun.file(join(directory, RUTA_CONOCIMIENTO)).text(),
  ])
  return {
    [RUTA_AGENTE_MODULO]: conFrontmatter(FRONTMATTER_AGENTE, prompt),
    [RUTA_SKILL_MODULO]: conFrontmatter(FRONTMATTER_SKILL, conocimiento),
  }
}

if (import.meta.main) {
  const directory = join(import.meta.dir, "..")
  for (const [ruta, contenido] of Object.entries(await contenidoModulo(directory))) {
    await mkdir(dirname(join(directory, ruta)), { recursive: true })
    await writeFile(join(directory, ruta), contenido, "utf8")
    console.log(`Generado ${ruta}`)
  }
}
