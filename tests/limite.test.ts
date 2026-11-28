import { describe, expect, test } from "bun:test"
import { ipDe, LimitadorPorIp } from "../src/limite"

describe("LimitadorPorIp", () => {
  test("permite hasta el máximo por ventana y luego indica cuándo reintentar", () => {
    let t = 0
    const l = new LimitadorPorIp(2, 60_000, () => t)
    expect(l.registrar("1.1.1.1")).toEqual({ permitido: true })
    expect(l.registrar("1.1.1.1")).toEqual({ permitido: true })
    expect(l.registrar("1.1.1.1")).toEqual({ permitido: false, reintentarEnS: 60 })
    expect(l.registrar("2.2.2.2")).toEqual({ permitido: true })
    t = 30_000
    expect(l.registrar("1.1.1.1")).toEqual({ permitido: false, reintentarEnS: 30 })
    t = 60_000
    expect(l.registrar("1.1.1.1")).toEqual({ permitido: true })
  })

  test("toma la IP del cliente desde x-forwarded-for", () => {
    const cab = (h: Record<string, string>) => (n: string) => h[n]
    expect(ipDe(cab({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe("203.0.113.7")
    expect(ipDe(cab({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2")
    expect(ipDe(cab({}))).toBe("local")
  })
})
