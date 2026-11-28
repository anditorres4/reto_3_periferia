import { afterAll, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  cargarAprobacion,
  cargarCorreo,
  cargarCotizacionTexto,
  cargarFacturaTexto,
  cargarMaestros,
  cargarSolicitud,
  RUTA_MAESTROS,
} from "../src/datos/carga"

const RAIZ = join(import.meta.dir, "..")
const CASOS = ["sol-001", "sol-002", "sol-003", "sol-004", "sol-005", "sol-006"]
const temporales: string[] = []

const proyectoTemporal = async (maestros: Record<string, string>): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "reto03-"))
  temporales.push(dir)
  await mkdir(join(dir, RUTA_MAESTROS), { recursive: true })
  const base: Record<string, string> = {
    "proveedores.json": await Bun.file(join(RAIZ, RUTA_MAESTROS, "proveedores.json")).text(),
    "centros-costo.json": await Bun.file(join(RAIZ, RUTA_MAESTROS, "centros-costo.json")).text(),
    "indicadores-iva.json": await Bun.file(join(RAIZ, RUTA_MAESTROS, "indicadores-iva.json")).text(),
    "condiciones-pago.json": await Bun.file(join(RAIZ, RUTA_MAESTROS, "condiciones-pago.json")).text(),
  }
  for (const [nombre, contenido] of Object.entries({ ...base, ...maestros })) {
    await writeFile(join(dir, RUTA_MAESTROS, nombre), contenido, "utf8")
  }
  return dir
}

afterAll(async () => {
  await Promise.all(temporales.map((d) => rm(d, { recursive: true, force: true })))
})

describe("cargarMaestros", () => {
  test("los 4 maestros de fixtures cargan y validan", async () => {
    const r = await cargarMaestros(RAIZ)
    if (!r.ok) throw new Error(r.error)
    expect(r.data.proveedores).toHaveLength(5)
    expect(r.data.centrosCosto).toHaveLength(3)
    expect(r.data.indicadoresIva).toHaveLength(3)
    expect(r.data.condicionesPago).toHaveLength(4)
    expect(r.data.proveedores.find((p) => p.codigo_sap === "100402")?.activo).toBe(false)
  })

  test("JSON malformado devuelve error legible con la ruta relativa, sin lanzar", async () => {
    const dir = await proyectoTemporal({ "proveedores.json": '[{"codigo_sap": "100234",' })
    const r = await cargarMaestros(dir)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain("JSON malformado en fixtures/reto-03/maestros/proveedores.json")
    expect(r.error).not.toContain(dir)
  })

  test("JSON válido que no cumple el esquema indica el campo", async () => {
    const dir = await proyectoTemporal({
      "centros-costo.json": JSON.stringify([
        { centro_costo: "CC-1", subareas: ["A"], aprobadores: [{ email: "x@y.com", tope: "mucho" }] },
      ]),
    })
    const r = await cargarMaestros(dir)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain("centros-costo.json no cumple el esquema")
    expect(r.error).toContain("0.aprobadores.0.tope")
  })

  test("archivo faltante devuelve error, no excepción", async () => {
    const dir = await proyectoTemporal({})
    await rm(join(dir, RUTA_MAESTROS, "indicadores-iva.json"))
    const r = await cargarMaestros(dir)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain("No existe el archivo fixtures/reto-03/maestros/indicadores-iva.json")
  })
})

describe("archivos de caso", () => {
  test.each(CASOS)("%s: solicitud, correo y aprobación validan", async (caso) => {
    for (const r of [
      await cargarSolicitud(RAIZ, caso),
      await cargarCorreo(RAIZ, caso),
      await cargarAprobacion(RAIZ, caso),
    ]) {
      if (!r.ok) throw new Error(r.error)
      expect(r.data).not.toBeNull()
    }
    const cot = await cargarCotizacionTexto(RAIZ, caso)
    expect(cot.ok && cot.data !== null).toBe(true)
  })

  test("sol-006 no trae NIT, IVA ni condiciones de pago", async () => {
    const r = await cargarSolicitud(RAIZ, "sol-006")
    if (!r.ok || r.data === null) throw new Error("sol-006 no cargó")
    expect(r.data.proveedor_nit).toBeUndefined()
    expect(r.data.indicador_iva).toBeUndefined()
    expect(r.data.condiciones_pago).toBeUndefined()
  })

  test("la factura solo existe en sol-005; su ausencia es null", async () => {
    const con = await cargarFacturaTexto(RAIZ, "sol-005")
    const sin = await cargarFacturaTexto(RAIZ, "sol-001")
    expect(con.ok && con.data?.includes("FC-88231")).toBe(true)
    expect(sin).toEqual({ ok: true, data: null })
  })

  test("los emails se normalizan sin tildes y en minúsculas", async () => {
    const r = await cargarCorreo(RAIZ, "sol-002")
    if (!r.ok || r.data === null) throw new Error("sol-002 no cargó")
    expect(r.data.de).toBe("sofia.herrera@periferia-ficticia.com")
    const a = await cargarAprobacion(RAIZ, "sol-006")
    if (!a.ok || a.data === null) throw new Error("sol-006 no cargó")
    expect(a.data.para).toBe("andres.beltran@periferia-ficticia.com")
  })

  test.each(["../maestros", "sol-001/../../x", "SOL-001", ""])("rechaza el caso %p", async (caso) => {
    const r = await cargarSolicitud(RAIZ, caso)
    expect(r.ok).toBe(false)
  })

  test("caso inexistente devuelve null, no excepción", async () => {
    expect(await cargarSolicitud(RAIZ, "sol-999")).toEqual({ ok: true, data: null })
  })
})
