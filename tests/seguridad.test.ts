import { describe, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { join, relative } from "node:path"

const RAIZ = join(import.meta.dir, "..")

const archivosTs = async (carpeta: string): Promise<string[]> => {
  const entradas = await readdir(join(RAIZ, carpeta), { recursive: true, withFileTypes: true })
  return entradas
    .filter((e) => e.isFile() && e.name.endsWith(".ts"))
    .map((e) => relative(RAIZ, join(e.parentPath, e.name)).replaceAll("\\", "/"))
}

const leer = (ruta: string) => Bun.file(join(RAIZ, ruta)).text()

describe("reglas de seguridad del código", () => {
  test("la única llamada a SapAdapter.crearOrden está en oc_crear, después de revalidar", async () => {
    const llamadas: string[] = []
    for (const archivo of [...(await archivosTs("src")), ...(await archivosTs("modulo")), "demo.ts", "index.ts"]) {
      if ((await leer(archivo)).includes(".crearOrden(")) llamadas.push(archivo)
    }
    expect(llamadas).toEqual(["src/tools/crear.ts"])

    const crear = await leer("src/tools/crear.ts")
    const posicion = (fragmento: string) => crear.indexOf(fragmento)
    const llamada = posicion("sap.crearOrden(")
    for (const paso of ["leerPaquete(", "evaluarReglas(", "if (!v.apta)", "v.confirmaciones.length > 0 && !confirmado", "diferencias("]) {
      expect(posicion(paso)).toBeGreaterThan(-1)
      expect(posicion(paso)).toBeLessThan(llamada)
    }
  })

  test("las herramientas no ejecutan comandos de shell", async () => {
    for (const archivo of await archivosTs("src/tools")) {
      expect(await leer(archivo)).not.toMatch(/child_process|Bun\.spawn|Bun\.\$|\bexecSync\b/)
    }
  })

  test("ningún archivo de código usa any", async () => {
    const archivos = [...(await archivosTs("src")), ...(await archivosTs("tests")), ...(await archivosTs("scripts")), "demo.ts", "index.ts"].filter(
      (a) => a !== "tests/seguridad.test.ts",
    )
    for (const archivo of archivos) {
      const texto = (await leer(archivo)).replace(/"[^"\n]*"|`[^`]*`|\/\/.*$/gm, "")
      expect(`${archivo}: ${texto}`).not.toMatch(/:\s*any\b|\bas any\b|<any>/)
    }
  })
})
