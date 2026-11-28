import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { cargarMaestros } from "../src/datos/carga"
import type { Paquete } from "../src/schemas"
import { leer_paquete, validar } from "../src/tools/oc"
import { resolverProveedor, type Validacion } from "../src/tools/reglas"
import esperados from "./esperados.json"

const ctx = { directory: join(import.meta.dir, ".."), sessionId: "test" }
const CASOS = ["sol-001", "sol-002", "sol-003", "sol-004", "sol-005", "sol-006"] as const

type Respuesta<T> = { ok: true; data: T } | { ok: false; error: string }

const leer = async (caso: string): Promise<Paquete> => {
  const r = JSON.parse(await leer_paquete.execute({ caso }, ctx)) as Respuesta<Paquete>
  if (!r.ok) throw new Error(r.error)
  return r.data
}

const maestros = await cargarMaestros(ctx.directory)
if (!maestros.ok) throw new Error(maestros.error)

describe("oc_validar sobre los 6 casos", () => {
  test.each(CASOS)("%s coincide con tests/esperados.json", async (caso) => {
    const paquete = await leer(caso)
    const r = JSON.parse(await validar.execute({ caso, paquete }, ctx)) as Respuesta<Validacion>
    if (!r.ok) throw new Error(r.error)
    const v = r.data
    const esperado = esperados.casos[caso].validacion

    expect(v.apta).toBe(esperado.apta)
    expect(v.bloqueos.map((h): string => h.regla).sort()).toEqual([...esperado.bloqueos].sort())
    expect(v.confirmaciones.map((h): string => h.regla).sort()).toEqual([...esperado.confirmaciones].sort())
    expect(v.derivados).toEqual(esperado.derivados)
    expect(v.retroactiva).toBe(esperado.retroactiva)

    const resolucion = resolverProveedor(paquete, maestros.data.proveedores)
    const resueltoPor: string | null = resolucion.estado === "encontrado" ? resolucion.resuelto_por : null
    expect(resueltoPor).toBe(esperado.proveedor_resuelto_por)
  })

  test("sol-004: RC5 trae ambos valores y la diferencia", async () => {
    const paquete = await leer("sol-004")
    const r = JSON.parse(await validar.execute({ caso: "sol-004", paquete }, ctx)) as Respuesta<Validacion>
    if (!r.ok) throw new Error(r.error)
    expect(r.data.confirmaciones[0]?.valores).toMatchObject(esperados.casos["sol-004"].validacion.confirmacion_valores.RC5)
  })

  test("un paquete alterado devuelve error legible, no excepción", async () => {
    const paquete = await leer("sol-001")
    const alterado = { ...paquete, solicitud: { ...paquete.solicitud, valor_total: "once millones" } } as unknown as Paquete
    const r = JSON.parse(await validar.execute({ caso: "sol-001", paquete: alterado }, ctx)) as Respuesta<Validacion>
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain("solicitud.valor_total")
    expect(r.error).toContain("oc_leer_paquete")
  })
})
