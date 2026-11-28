import { afterAll, describe, expect, test } from "bun:test"
import { cp, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as moduloOc from "../modulo/tools/oc"
import { contenidoModulo, RUTA_AGENTE_MODULO, RUTA_SKILL_MODULO } from "../scripts/generar-modulo"
import * as appOc from "../src/tools/oc"

const RAIZ = join(import.meta.dir, "..")
let dir = ""

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
})

type Respuesta<T> = { ok: true; data: T } | { ok: false; error: string }
const datos = <T>(s: string): T => {
  const r = JSON.parse(s) as Respuesta<T>
  if (!r.ok) throw new Error(r.error)
  return r.data
}

describe("modulo/ es la misma fuente que la app", () => {
  test.each([RUTA_AGENTE_MODULO, RUTA_SKILL_MODULO])("%s coincide con lo que genera la fuente", async (ruta) => {
    const esperado = (await contenidoModulo(RAIZ))[ruta]
    const enDisco = await Bun.file(join(RAIZ, ruta)).text()
    if (enDisco !== esperado) {
      throw new Error(`${ruta} difiere de agent/prompt.md o src/knowledge/ordenes-compra.md. Corre: bun run modulo`)
    }
  })

  test("agent.md declara mode primary y permisos de edición y bash denegados", async () => {
    const agente = await Bun.file(join(RAIZ, RUTA_AGENTE_MODULO)).text()
    const frontmatter = agente.split("---")[1] ?? ""
    expect(frontmatter).toContain("description:")
    expect(frontmatter).toContain("mode: primary")
    expect(frontmatter).toMatch(/permission:\s*\n\s+edit: deny\s*\n\s+bash: deny/)
  })

  test("SKILL.md declara name y description", async () => {
    const skill = await Bun.file(join(RAIZ, RUTA_SKILL_MODULO)).text()
    const frontmatter = skill.split("---")[1] ?? ""
    expect(frontmatter).toContain("name: ordenes-compra")
    expect(frontmatter).toContain("description:")
  })

  test("modulo/tools/oc.ts expone exactamente las herramientas de la app, sin copiarlas", () => {
    expect(Object.keys(moduloOc).sort()).toEqual(Object.keys(appOc).sort())
    for (const nombre of Object.keys(appOc) as Array<keyof typeof appOc>) expect(moduloOc[nombre]).toBe(appOc[nombre])
  })
})

describe("modulo/tools/oc.ts sin servidor", () => {
  test("procesa sol-001 de punta a punta y crea la OC 4500000001", async () => {
    dir = await mkdtemp(join(tmpdir(), "reto03-modulo-"))
    await cp(join(RAIZ, "fixtures"), join(dir, "fixtures"), { recursive: true })
    const ctx = { directory: dir, sessionId: "modulo" }
    const caso = "sol-001"

    const paquete = datos<Parameters<typeof moduloOc.validar.execute>[0]["paquete"]>(await moduloOc.leer_paquete.execute({ caso }, ctx))
    const v = datos<{ apta: boolean; confirmaciones: unknown[]; derivados: Record<string, string> }>(
      await moduloOc.validar.execute({ caso, paquete }, ctx),
    )
    expect(v.apta).toBe(true)
    expect(v.confirmaciones).toEqual([])

    const evidencia = datos<{ ruta: string }>(await moduloOc.generar_evidencia.execute({ caso }, ctx))
    expect(evidencia.ruta).toBe("out/sol-001/aprobacion.txt")

    const { payload } = datos<{ payload: Parameters<typeof moduloOc.crear.execute>[0]["payload"] }>(
      await moduloOc.construir_payload.execute({ caso, paquete, derivados: v.derivados }, ctx),
    )
    const creada = datos<{ numero_oc: string; idempotente: boolean }>(await moduloOc.crear.execute({ caso, payload }, ctx))
    expect(creada).toMatchObject({ numero_oc: "4500000001", idempotente: false })
  })
})
