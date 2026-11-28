import { describe, expect, test } from "bun:test"
import {
  contieneAprobado,
  parsearCotizacion,
  parsearFactura,
  parsearFecha,
  parsearMonto,
  sumarDias,
} from "../src/tools/parsers"

describe("parsearMonto", () => {
  test.each([
    ["11.400.000", 11400000],
    ["95.000", 95000],
    ["1.234.567,89", 1234567.89],
    ["11400000", 11400000],
    ["1,234,567.89", 1234567.89],
    ["12,5", 12.5],
    ["12.50", 12.5],
    [" 3.200.000 ", 3200000],
  ])("%p → %p", (entrada, esperado) => {
    expect(parsearMonto(entrada)).toEqual({ ok: true, data: esperado })
  })

  test.each(["", "abc", "11.40.000", "1.2.3", "-500", "12,345,6"])("rechaza %p", (entrada) => {
    const r = parsearMonto(entrada)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain("Monto no numérico")
  })
})

describe("parsearFecha", () => {
  test.each([
    ["2026-08-18", "2026-08-18"],
    ["2026-8-5", "2026-08-05"],
    ["10/08/2026", "2026-08-10"],
    ["5-8-2026", "2026-08-05"],
  ])("%p → %p", (entrada, esperado) => {
    expect(parsearFecha(entrada)).toEqual({ ok: true, data: esperado })
  })

  test.each(["2026-02-30", "32/01/2026", "ayer", "2026/08/18"])("rechaza %p", (entrada) => {
    expect(parsearFecha(entrada).ok).toBe(false)
  })

  test("sumarDias cruza meses", () => {
    expect(sumarDias("2026-08-18", 30)).toBe("2026-09-17")
    expect(sumarDias("2026-08-20", 45)).toBe("2026-10-04")
  })
})

describe("contieneAprobado", () => {
  test.each([
    "Aprobado, proceder con la orden de compra.",
    "Aprobado.",
    "aprobado desde comercial",
    "APROBADO por 25 millones",
    "Todo en orden. Aprobádo",
  ])("true: %p", (cuerpo) => {
    expect(contieneAprobado(cuerpo)).toBe(true)
  })

  test.each(["Lo revisaré mañana", "Sin aprobar por ahora", "Queda aprobada la compra"])("false: %p", (cuerpo) => {
    expect(contieneAprobado(cuerpo)).toBe(false)
  })

  test.each(["No aprobado, falta la cotización", "Desaprobado"])(
    "riesgo aceptado (SOLUCION.md, supuesto 7): las negaciones dan true: %p",
    (cuerpo) => {
      expect(contieneAprobado(cuerpo)).toBe(true)
    },
  )
})

describe("parsearCotizacion", () => {
  const base = [
    "COTIZACIÓN X-1",
    "Fecha: 2026-08-18",
    "Proveedor: Acme S.A.S.",
    "NIT: 900.555.111-2",
    "Cliente: Periferia IT Group S.A.S. - NIT 900.123.456-7",
    "1. Ítem | Subtotal: COP 1.000",
    "TOTAL (IVA incluido): COP 1.190,50",
    "Validez de la oferta: 15 días",
  ].join("\n")

  test("extrae campos sin confundir el NIT del cliente ni el subtotal", () => {
    const r = parsearCotizacion(base)
    if (!r.ok) throw new Error(r.error)
    expect(r.data).toMatchObject({
      referencia: "X-1",
      proveedor: "Acme S.A.S.",
      nit: "900555111",
      total: 1190.5,
      moneda: "COP",
      validez_hasta: "2026-09-02",
    })
  })

  test("sin TOTAL devuelve error", () => {
    const r = parsearCotizacion(base.replace(/^TOTAL.*$/m, ""))
    expect(r.ok).toBe(false)
  })

  test("total no numérico devuelve error", () => {
    const r = parsearCotizacion(base.replace("1.190,50", "mil ciento noventa"))
    expect(r.ok).toBe(false)
  })

  test("sin validez ni NIT quedan en null", () => {
    const r = parsearCotizacion(base.replace(/^NIT:.*$/m, "").replace(/^Validez.*$/m, ""))
    if (!r.ok) throw new Error(r.error)
    expect(r.data.nit).toBeNull()
    expect(r.data.validez_hasta).toBeNull()
  })
})

describe("parsearFactura", () => {
  test("extrae número, fecha y total", () => {
    const r = parsearFactura(
      "FACTURA ELECTRÓNICA DE VENTA No. FC-1\nFecha de emisión: 10/08/2026\nBase gravable: COP 100\nTOTAL: COP 3.200.000",
    )
    expect(r).toEqual({ ok: true, data: { numero: "FC-1", fecha: "2026-08-10", total: 3200000 } })
  })

  test("sin fecha devuelve error", () => {
    expect(parsearFactura("FACTURA No. FC-1\nTOTAL: COP 1").ok).toBe(false)
  })
})
