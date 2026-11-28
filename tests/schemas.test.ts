import { describe, expect, test } from "bun:test"
import { normalizarEmail } from "../src/normalizacion"
import { OrdenCompra, Solicitud } from "../src/schemas"
import { fail, ok } from "../src/tools/types"

const posicion = (numero: number, descripcion = "Licencias antivirus") => ({
  numero,
  descripcion,
  cantidad: 1,
  unidad: "UN",
  precio_unitario: 1000,
  centro_costo: "CC-1010",
  subarea: "Soporte",
  indicador_iva: "C1",
})

const orden = (cambios: Record<string, unknown> = {}) => ({
  referencia: { solicitud_id: "SOL-1", correo_id: "c-1", cotizacion_ref: null },
  sociedad: "1000",
  organizacion_compras: "1000",
  proveedor: { codigo_sap: "100234", nit: "900555111", nombre: "TecnoSuministros S.A.S." },
  moneda: "COP",
  condiciones_pago: "Z030",
  aprobador: {
    email: "mlopez@periferia-ficticia.com",
    fecha_aprobacion: "2026-08-21T10:02:00-05:00",
    evidencia_sha256: "a".repeat(64),
  },
  posiciones: [posicion(10)],
  excepciones: [],
  ...cambios,
})

describe("OrdenCompra", () => {
  test("una orden válida pasa", () => {
    expect(OrdenCompra.safeParse(orden()).success).toBe(true)
  })

  test("posiciones 10, 20, 30 pasan; 10, 30 no", () => {
    expect(OrdenCompra.safeParse(orden({ posiciones: [posicion(10), posicion(20), posicion(30)] })).success).toBe(true)
    expect(OrdenCompra.safeParse(orden({ posiciones: [posicion(10), posicion(30)] })).success).toBe(false)
  })

  test("descripción de más de 40 caracteres falla", () => {
    expect(OrdenCompra.safeParse(orden({ posiciones: [posicion(10, "x".repeat(41))] })).success).toBe(false)
    expect(OrdenCompra.safeParse(orden({ posiciones: [posicion(10, "x".repeat(40))] })).success).toBe(true)
  })

  test.each([
    ["sociedad", { sociedad: "2000" }],
    ["organizacion_compras", { organizacion_compras: "2000" }],
    ["moneda", { moneda: "EUR" }],
    ["posiciones vacías", { posiciones: [] }],
  ])("rechaza %s inválido", (_, cambios) => {
    expect(OrdenCompra.safeParse(orden(cambios)).success).toBe(false)
  })

  test("rechaza unidad fuera de UN | H | MES", () => {
    expect(OrdenCompra.safeParse(orden({ posiciones: [{ ...posicion(10), unidad: "KG" }] })).success).toBe(false)
  })
})

describe("Solicitud", () => {
  test("monto no numérico falla con mensaje en español", () => {
    const r = Solicitud.safeParse({
      solicitud_id: "SOL-1",
      solicitante: "A",
      proveedor_nombre: "P",
      descripcion: "D",
      centro_costo: "CC-1010",
      subarea: "Soporte",
      cantidad: 1,
      valor_unitario: 10,
      valor_total: "11.400.000",
      moneda: "COP",
      fecha_solicitud: "2026-08-20",
    })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0]?.path).toEqual(["valor_total"])
    expect(r.error?.issues[0]?.message).toMatch(/número/i)
  })
})

describe("normalización de email", () => {
  test.each([
    ["  Natalia.Ríos@Periferia-Ficticia.com ", "natalia.rios@periferia-ficticia.com"],
    ["ANDRÉS.BELTRÁN@periferia-ficticia.com", "andres.beltran@periferia-ficticia.com"],
    ["muñoz@periferia-ficticia.com", "munoz@periferia-ficticia.com"],
  ])("%p → %p", (entrada, esperado) => {
    expect(normalizarEmail(entrada)).toBe(esperado)
  })

  test("un email inválido tras normalizar falla el esquema", () => {
    expect(OrdenCompra.safeParse(orden({ aprobador: { email: "sin arroba", fecha_aprobacion: "2026-08-21T10:02:00-05:00", evidencia_sha256: "a".repeat(64) } })).success).toBe(false)
  })
})

describe("helpers de herramienta", () => {
  test("ok y fail serializan el contrato 6.2", () => {
    expect(JSON.parse(ok({ a: 1 }))).toEqual({ ok: true, data: { a: 1 } })
    expect(JSON.parse(fail("x"))).toEqual({ ok: false, error: "x" })
  })
})
