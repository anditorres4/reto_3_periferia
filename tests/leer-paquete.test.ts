import { afterAll, describe, expect, test } from "bun:test"
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { RUTA_SOLICITUDES } from "../src/datos/carga"
import { Paquete } from "../src/schemas"
import { leer_paquete } from "../src/tools/oc"
import esperados from "./esperados.json"

const RAIZ = join(import.meta.dir, "..")
const CASOS = ["sol-001", "sol-002", "sol-003", "sol-004", "sol-005", "sol-006"] as const
const temporales: string[] = []

type Respuesta = { ok: true; data: unknown } | { ok: false; error: string }

const ejecutar = async (caso: string, directory = RAIZ): Promise<Respuesta> =>
  JSON.parse(await leer_paquete.execute({ caso }, { directory, sessionId: "test" })) as Respuesta

const copiaDeCaso = async (caso: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "reto03-paq-"))
  temporales.push(dir)
  await cp(join(RAIZ, RUTA_SOLICITUDES, caso), join(dir, RUTA_SOLICITUDES, caso), { recursive: true })
  return dir
}

const escribir = (dir: string, caso: string, archivo: string, contenido: string) =>
  writeFile(join(dir, RUTA_SOLICITUDES, caso, archivo), contenido, "utf8")

afterAll(async () => {
  await Promise.all(temporales.map((d) => rm(d, { recursive: true, force: true })))
})

describe("oc_leer_paquete con los fixtures", () => {
  test.each(CASOS)("%s devuelve un paquete válido y coincide con esperados.json", async (caso) => {
    const r = await ejecutar(caso)
    if (!r.ok) throw new Error(r.error)
    const paquete = Paquete.parse(r.data)
    const esperado = esperados.casos[caso].paquete

    expect(paquete.faltantes).toEqual(esperado.factura === null ? ["factura.txt"] : [])
    expect(paquete.cotizacion).toMatchObject(esperado.cotizacion)
    expect(paquete.aprobacion?.de).toBe(esperado.aprobacion.de)
    expect(paquete.aprobacion?.fecha.slice(0, 10)).toBe(esperado.aprobacion.fecha)
    expect(paquete.aprobacion?.aprobado).toBe(esperado.aprobacion.aprobado)
    expect(paquete.factura).toEqual(esperado.factura)
    expect(paquete.solicitud.solicitud_id).toBe(esperados.casos[caso].solicitud_id)
    expect(paquete.cotizacion?.texto).toContain("COTIZACIÓN")
  })
})

describe("oc_leer_paquete con errores", () => {
  test("caso inexistente devuelve error legible", async () => {
    const r = await ejecutar("sol-999")
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('No existe el caso "sol-999"')
    expect(r.error).toMatch(/pide al solicitante/i)
  })

  test("nombre de caso con ruta relativa se rechaza", async () => {
    const r = await ejecutar("../maestros")
    expect(r.ok).toBe(false)
  })

  test("JSON malformado devuelve error legible con qué pedir", async () => {
    const dir = await copiaDeCaso("sol-001")
    await escribir(dir, "sol-001", "solicitud.json", '{ "solicitud_id": "SOL-2026-001", ')
    const r = await ejecutar("sol-001", dir)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain("JSON malformado en fixtures/reto-03/solicitudes/sol-001/solicitud.json")
    expect(r.error).toContain("Pide al solicitante que reenvíe la solicitud (solicitud.xlsx)")
    expect(r.error).not.toContain(dir)
  })

  test("monto no numérico en la solicitud devuelve error con el campo", async () => {
    const dir = await copiaDeCaso("sol-001")
    const original = JSON.parse(await Bun.file(join(dir, RUTA_SOLICITUDES, "sol-001/solicitud.json")).text()) as Record<string, unknown>
    await escribir(dir, "sol-001", "solicitud.json", JSON.stringify({ ...original, valor_total: "11.400.000" }))
    const r = await ejecutar("sol-001", dir)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain("valor_total")
    expect(r.error).toContain("Pide al solicitante")
  })

  test("monto no numérico en la cotización devuelve error", async () => {
    const dir = await copiaDeCaso("sol-004")
    const cot = await Bun.file(join(dir, RUTA_SOLICITUDES, "sol-004/cotizacion.txt")).text()
    await escribir(dir, "sol-004", "cotizacion.txt", cot.replace(/^TOTAL.*$/m, "TOTAL (IVA incluido): COP veintiséis millones"))
    const r = await ejecutar("sol-004", dir)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain("cotizacion.txt")
    expect(r.error).toContain("Pide al solicitante que envíe la cotización")
  })

  test("adjuntos ausentes quedan en null y se listan en faltantes", async () => {
    const dir = await copiaDeCaso("sol-005")
    await Promise.all(
      ["cotizacion.txt", "aprobacion.json", "factura.txt"].map((a) => rm(join(dir, RUTA_SOLICITUDES, "sol-005", a))),
    )
    const r = await ejecutar("sol-005", dir)
    if (!r.ok) throw new Error(r.error)
    const paquete = Paquete.parse(r.data)
    expect(paquete.cotizacion).toBeNull()
    expect(paquete.aprobacion).toBeNull()
    expect(paquete.factura).toBeNull()
    expect(paquete.faltantes).toEqual(["cotizacion.txt", "aprobacion.json", "factura.txt"])
  })

  test("sin solicitud.json devuelve error, no excepción", async () => {
    const dir = await copiaDeCaso("sol-002")
    await rm(join(dir, RUTA_SOLICITUDES, "sol-002", "solicitud.json"))
    const r = await ejecutar("sol-002", dir)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain("Falta solicitud.json")
  })
})
