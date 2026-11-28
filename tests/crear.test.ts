import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { cp, mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ENCABEZADO_CONTROL } from "../src/tools/control"
import { sha256 } from "../src/tools/evidencia"
import { construir_payload, crear, generar_evidencia, leer_paquete, validar } from "../src/tools/oc"
import { recortarDescripcion } from "../src/tools/payload"
import type { OrdenCompra, Paquete } from "../src/schemas"
import type { Validacion } from "../src/tools/reglas"
import esperados from "./esperados.json"

const RAIZ = join(import.meta.dir, "..")
let ctx = { directory: "", sessionId: "test" }

type Respuesta<T> = { ok: true; data: T } | { ok: false; error: string }
type Construido = { payload: OrdenCompra; trazabilidad: string }
type Creada = { numero_oc: string; fecha: string | null; idempotente: boolean; retroactiva: boolean; evidencia: string | null }
type EvidenciaEscrita = { ruta: string; sha256: string; pdf: string | null }

const parse = <T>(s: string): Respuesta<T> => JSON.parse(s) as Respuesta<T>
const datos = <T>(r: Respuesta<T>): T => {
  if (!r.ok) throw new Error(r.error)
  return r.data
}

const preparar = async (caso: string) => {
  const paquete = datos(parse<Paquete>(await leer_paquete.execute({ caso }, ctx)))
  const v = datos(parse<Validacion>(await validar.execute({ caso, paquete }, ctx)))
  const construido = parse<Construido>(await construir_payload.execute({ caso, paquete, derivados: v.derivados }, ctx))
  return { paquete, v, construido }
}

const crearCaso = async (caso: string, payload: OrdenCompra, confirmado?: boolean) =>
  parse<Creada>(await crear.execute({ caso, payload, ...(confirmado === undefined ? {} : { confirmado }) }, ctx))

const leerOut = (relativa: string) => readFile(join(ctx.directory, relativa), "utf8")
const ordenes = async (): Promise<Array<{ numero_oc: string; orden: OrdenCompra }>> =>
  (await leerOut("out/sap/ordenes.jsonl").catch(() => ""))
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { numero_oc: string; orden: OrdenCompra })
const filasControl = async () => (await leerOut("out/control.csv")).trim().split("\n")

beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), "reto03-crear-"))
  await cp(join(RAIZ, "fixtures"), join(dir, "fixtures"), { recursive: true })
  ctx = { directory: dir, sessionId: "test" }
})

afterAll(async () => {
  if (ctx.directory) await rm(ctx.directory, { recursive: true, force: true })
})

describe("recortarDescripcion", () => {
  test.each([
    ["Renovación licencias antivirus corporativo 120 puestos, vigencia 12 meses", "Renovación licencias antivirus"],
    ["Mobiliario para nueva sede: 40 puestos de trabajo con silla ergonómica", "Mobiliario para nueva sede: 40 puestos"],
    ["Papelería y tóner para el trimestre", "Papelería y tóner para el trimestre"],
    ["x".repeat(50), "x".repeat(40)],
  ])("%p", (entrada, esperado) => {
    const r = recortarDescripcion(entrada)
    expect(r).toBe(esperado)
    expect(r.length).toBeLessThanOrEqual(40)
  })
})

describe("oc_generar_evidencia", () => {
  test("escribe txt con encabezados y sha256 del contenido, y un pdf determinista", async () => {
    const r1 = datos(parse<EvidenciaEscrita>(await generar_evidencia.execute({ caso: "sol-001" }, ctx)))
    expect(r1.ruta).toBe("out/sol-001/aprobacion.txt")
    const txt = await leerOut(r1.ruta)
    for (const h of ["De: mlopez@periferia-ficticia.com", "Para: juan.camargo@periferia-ficticia.com", "Fecha: 2026-08-21T10:02:00-05:00", "Asunto: RE: Solicitud de orden de compra SOL-001", "Aprobado, proceder"]) {
      expect(txt).toContain(h)
    }
    const [contenido, lineaHash] = txt.split("\nSHA-256: ")
    expect(lineaHash?.trim()).toBe(r1.sha256)
    expect(sha256(contenido ?? "")).toBe(r1.sha256)

    if (r1.pdf === null) throw new Error("PDF no generado")
    const pdf1 = await readFile(join(ctx.directory, r1.pdf))
    expect(pdf1.subarray(0, 5).toString()).toBe("%PDF-")
    const r2 = datos(parse<EvidenciaEscrita>(await generar_evidencia.execute({ caso: "sol-001" }, ctx)))
    expect(r2.sha256).toBe(r1.sha256)
    expect(Buffer.compare(pdf1, await readFile(join(ctx.directory, r1.pdf)))).toBe(0)
  })

  test("caso inexistente devuelve error", async () => {
    expect(parse(await generar_evidencia.execute({ caso: "sol-999" }, ctx)).ok).toBe(false)
  })
})

describe("oc_construir_payload", () => {
  test.each(["sol-001", "sol-004", "sol-005", "sol-006"] as const)("%s coincide con esperados.json", async (caso) => {
    const { construido } = await preparar(caso)
    const { payload, trazabilidad } = datos(construido)
    const esperado = esperados.casos[caso].payload
    expect(payload.sociedad).toBe("1000")
    expect(payload.organizacion_compras).toBe("1000")
    expect(payload.proveedor).toEqual(esperado.proveedor)
    expect<string>(payload.moneda).toBe(esperado.moneda)
    expect(payload.condiciones_pago).toBe(esperado.condiciones_pago)
    expect(payload.aprobador.email).toBe(esperado.aprobador_email)
    expect(payload.posiciones).toMatchObject(esperado.posiciones)
    expect(payload.posiciones[0]?.descripcion.length).toBeLessThanOrEqual(40)
    expect(payload.excepciones.map((x) => x.codigo)).toEqual(esperado.excepciones)
    expect(payload.excepciones.every((x) => x.confirmado_por === null)).toBe(true)
    expect(trazabilidad).toBe(`out/${caso}/trazabilidad.json`)
  })

  test("sol-006: la trazabilidad marca IVA y condiciones como derivados y el proveedor como maestro", async () => {
    await preparar("sol-006")
    const t = JSON.parse(await leerOut("out/sol-006/trazabilidad.json")) as { campos: Array<{ campo: string; fuente: string }> }
    const fuente = (campo: string) => t.campos.find((c) => c.campo === campo)?.fuente
    expect(fuente("posiciones.0.indicador_iva")).toBe("derivado")
    expect(fuente("condiciones_pago")).toBe("derivado")
    expect(fuente("proveedor.codigo_sap")).toBe("maestro.proveedores")
    expect(fuente("posiciones.0.precio_unitario")).toBe("solicitud")
    expect(fuente("referencia.cotizacion_ref")).toBe("cotizacion")
  })

  test("sol-002: sin proveedor válido no construye", async () => {
    const { construido } = await preparar("sol-002")
    expect(construido.ok).toBe(false)
  })

  test("derivados alterados se rechazan", async () => {
    const paquete = datos(parse<Paquete>(await leer_paquete.execute({ caso: "sol-006" }, ctx)))
    const r = parse(await construir_payload.execute({ caso: "sol-006", paquete, derivados: { indicador_iva: "C0", condiciones_pago: "Z030" } }, ctx))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain("indicador_iva")
  })
})

describe("oc_crear", () => {
  test("sol-001 crea 4500000001 y al repetir devuelve el mismo con idempotente: true", async () => {
    const { payload } = datos((await preparar("sol-001")).construido)
    const primera = datos(await crearCaso("sol-001", payload))
    expect(primera).toMatchObject({ numero_oc: "4500000001", idempotente: false, retroactiva: false, evidencia: "out/sol-001/aprobacion.txt" })
    const segunda = datos(await crearCaso("sol-001", payload))
    expect(segunda).toMatchObject({ numero_oc: "4500000001", idempotente: true })
    expect((await ordenes()).length).toBe(1)
  })

  test("sol-002 y sol-003 nunca crean, ni con confirmado", async () => {
    const { payload } = datos((await preparar("sol-001")).construido)
    for (const caso of ["sol-002", "sol-003"]) {
      const r = await crearCaso(caso, { ...payload, referencia: { ...payload.referencia, solicitud_id: caso } }, true)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.error).toContain("Bloqueos")
    }
    const r2 = await crearCaso("sol-002", payload, true)
    if (!r2.ok) expect(r2.error).toContain("RC1")
    expect((await ordenes()).length).toBe(1)
  })

  test("sol-004 sin confirmado queda pendiente y con confirmado se crea", async () => {
    const { payload } = datos((await preparar("sol-004")).construido)
    const pendiente = await crearCaso("sol-004", payload)
    expect(pendiente.ok).toBe(false)
    if (!pendiente.ok) {
      expect(pendiente.error).toContain("requiere confirmación")
      expect(pendiente.error).toContain("RC5")
    }
    expect((await ordenes()).length).toBe(1)

    const creada = datos(await crearCaso("sol-004", payload, true))
    expect(creada).toMatchObject({ numero_oc: "4500000002", idempotente: false })
    const registro = (await ordenes()).find((o) => o.numero_oc === "4500000002")
    expect(registro?.orden.excepciones).toEqual([expect.objectContaining({ codigo: "RC5", confirmado_por: "analista" })])
    const evidencia = await leerOut("out/sol-004/aprobacion.txt")
    expect(evidencia).toContain(`SHA-256: ${registro?.orden.aprobador.evidencia_sha256}`)
  })

  test("un payload con monto alterado se rechaza y no crea", async () => {
    const { payload } = datos((await preparar("sol-005")).construido)
    const [pos] = payload.posiciones
    if (!pos) throw new Error("sin posiciones")
    const alterado: OrdenCompra = { ...payload, posiciones: [{ ...pos, precio_unitario: pos.precio_unitario + 100000 }] }
    const r = await crearCaso("sol-005", alterado, true)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain("posiciones.0.precio_unitario: recibido 3300000, esperado 3200000")
    expect((await ordenes()).length).toBe(2)
  })

  test("sol-005 y sol-006 se crean con confirmación; sol-005 queda retroactiva", async () => {
    const p5 = datos((await preparar("sol-005")).construido).payload
    expect(datos(await crearCaso("sol-005", p5, true))).toMatchObject({ numero_oc: "4500000003", retroactiva: true })
    const p6 = datos((await preparar("sol-006")).construido).payload
    expect(datos(await crearCaso("sol-006", p6, true))).toMatchObject({ numero_oc: "4500000004" })
    const o6 = (await ordenes()).find((o) => o.numero_oc === "4500000004")
    expect(o6?.orden.excepciones.map((x) => [x.codigo, x.confirmado_por])).toEqual([["RC6", "analista"], ["RC7", null]])
  })

  test("cada intento quedó en out/control.csv", async () => {
    const [encabezado, ...filas] = await filasControl()
    expect(encabezado).toBe(ENCABEZADO_CONTROL)
    const resumen = filas.map((f) => f.split(",").slice(0, 6).join(","))
    expect(resumen).toEqual([
      "SOL-2026-001,creada,4500000001,false,,",
      "SOL-2026-001,existente,4500000001,false,,",
      "SOL-2026-002,bloqueada,,false,RC1,",
      "SOL-2026-003,bloqueada,,false,RC2,",
      "SOL-2026-002,bloqueada,,false,RC1,",
      "SOL-2026-004,pendiente_confirmacion,,false,,RC5",
      "SOL-2026-004,creada,4500000002,false,,RC5",
      "SOL-2026-005,rechazada,,true,,RC8",
      "SOL-2026-005,creada,4500000003,true,,RC8",
      "SOL-2026-006,creada,4500000004,false,,RC6",
    ])
    expect(filas.every((f) => /,\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(f))).toBe(true)
  })
})

describe("oc_construir_payload con bloqueos", () => {
  test("sol-003: el proveedor existe pero RC2 bloquea, así que no construye", async () => {
    const { construido } = await preparar("sol-003")
    expect(construido.ok).toBe(false)
    if (!construido.ok) expect(construido.error).toContain("RC2")
  })
})
