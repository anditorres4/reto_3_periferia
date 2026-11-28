import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { cargarMaestros } from "../src/datos/carga"
import { normalizarNombre } from "../src/normalizacion"
import type { Maestros, Paquete, Solicitud } from "../src/schemas"
import {
  evaluarReglas,
  prepararEntrada,
  rc1,
  rc10,
  rc2,
  rc3,
  rc4,
  rc5,
  rc6,
  rc7,
  rc8,
  rc9,
  resolverProveedor,
} from "../src/tools/reglas"

const cargados = await cargarMaestros(join(import.meta.dir, ".."))
if (!cargados.ok) throw new Error(cargados.error)
const MAESTROS: Maestros = cargados.data

type Cambios = {
  solicitud?: Partial<Solicitud> & { quitar?: Array<keyof Solicitud> }
  cotizacion?: Partial<NonNullable<Paquete["cotizacion"]>> | null
  aprobacion?: Partial<NonNullable<Paquete["aprobacion"]>> | null
  factura?: NonNullable<Paquete["factura"]> | null
}

const paquete = (c: Cambios = {}): Paquete => {
  const { quitar = [], ...sol } = c.solicitud ?? {}
  const solicitud: Solicitud = {
    solicitud_id: "SOL-T",
    solicitante: "Prueba",
    proveedor_nombre: "TecnoSuministros S.A.S.",
    proveedor_nit: "900555111",
    descripcion: "Licencias",
    centro_costo: "CC-1010",
    subarea: "Infraestructura",
    cantidad: 100,
    valor_unitario: 250000,
    valor_total: 25000000,
    moneda: "COP",
    indicador_iva: "C1",
    condiciones_pago: "Z030",
    fecha_solicitud: "2026-08-20",
    ...sol,
  }
  for (const k of quitar) delete solicitud[k]
  return {
    correo: { id: "c", de: "a@periferia-ficticia.com", asunto: "x", fecha: "2026-08-20T09:00:00-05:00" },
    solicitud,
    cotizacion:
      c.cotizacion === null
        ? null
        : { referencia: "COT", proveedor: "TecnoSuministros S.A.S.", nit: "900555111", total: 25000000, moneda: "COP", validez_hasta: null, texto: "", ...c.cotizacion },
    aprobacion:
      c.aprobacion === null
        ? null
        : { de: "mlopez@periferia-ficticia.com", fecha: "2026-08-21T10:00:00-05:00", aprobado: true, texto: "Aprobado", ...c.aprobacion },
    factura: c.factura ?? null,
    faltantes: [],
  }
}

const e = (c: Cambios = {}, maestros: Maestros = MAESTROS) => prepararEntrada(paquete(c), maestros)

describe("base", () => {
  test("el paquete base no dispara ninguna regla", () => {
    const v = evaluarReglas(paquete(), MAESTROS)
    expect(v).toEqual({ apta: true, bloqueos: [], confirmaciones: [], derivados: {}, retroactiva: false })
  })
})

describe("normalizarNombre", () => {
  test.each([
    ["TecnoSuministros S.A.S.", "tecnosuministros"],
    ["TECNOSUMINISTROS S. A. S.", "tecnosuministros"],
    ["Tecnosuministros SAS", "tecnosuministros"],
    ["Papelería Central Ltda.", "papeleria central"],
    ["Mobiliario Andino S.A.", "mobiliario andino"],
    ["Consultores Ágiles S.A.S. BIC", "consultores agiles"],
    ["Grupo S en C", "grupo"],
    ["SAS", "sas"],
  ])("%p → %p", (entrada, esperado) => {
    expect(normalizarNombre(entrada)).toBe(esperado)
  })
})

describe("RC1 proveedor", () => {
  test("por NIT existente y activo pasa", () => {
    expect(rc1(e())).toBeNull()
  })

  test("NIT inexistente bloquea aunque el nombre exista", () => {
    const h = rc1(e({ solicitud: { proveedor_nit: "901999000" } }))
    expect(h?.tipo).toBe("bloqueo")
    expect(h?.valores).toMatchObject({ criterio: "nit", buscado: "901999000" })
  })

  test("sin NIT resuelve por nombre normalizado", () => {
    const r = resolverProveedor(
      paquete({ solicitud: { quitar: ["proveedor_nit"], proveedor_nombre: "TECNOSUMINISTROS SAS" } }),
      MAESTROS.proveedores,
    )
    expect(r).toMatchObject({ estado: "encontrado", resuelto_por: "nombre", proveedor: { codigo_sap: "100234" } })
  })

  test("sin NIT y nombre inexistente bloquea", () => {
    const h = rc1(e({ solicitud: { quitar: ["proveedor_nit"], proveedor_nombre: "Proveedor Fantasma S.A.S." } }))
    expect(h?.valores).toMatchObject({ criterio: "nombre", buscado: "proveedor fantasma" })
  })

  test("nombre ambiguo bloquea", () => {
    const base = MAESTROS.proveedores[0]
    if (!base) throw new Error("sin proveedores")
    const maestros = { ...MAESTROS, proveedores: [...MAESTROS.proveedores, { ...base, codigo_sap: "999", nit: "1" }] }
    const h = rc1(e({ solicitud: { quitar: ["proveedor_nit"] } }, maestros))
    expect(h?.valores).toMatchObject({ candidatos: ["100234", "999"] })
  })

  test("proveedor inactivo bloquea", () => {
    const h = rc1(e({ solicitud: { proveedor_nit: "901777888" } }))
    expect(h?.valores).toMatchObject({ codigo_sap: "100402", activo: false })
  })

  test("si RC1 falla, RC6 y RC7 no generan hallazgos en cadena", () => {
    const v = evaluarReglas(
      paquete({ solicitud: { proveedor_nit: "901999000", quitar: ["indicador_iva", "condiciones_pago"] } }),
      MAESTROS,
    )
    expect(v.bloqueos.map((h) => h.regla)).toEqual(["RC1"])
    expect(v.confirmaciones).toEqual([])
    expect(v.derivados).toEqual({})
  })

  test("proveedor inactivo tampoco deriva", () => {
    const v = evaluarReglas(paquete({ solicitud: { proveedor_nit: "901777888", quitar: ["indicador_iva"] } }), MAESTROS)
    expect(v.confirmaciones).toEqual([])
  })
})

describe("RC2 aprobación", () => {
  test("sin aprobación bloquea", () => {
    expect(rc2(e({ aprobacion: null }))?.tipo).toBe("bloqueo")
  })

  test("aprobado = false bloquea", () => {
    expect(rc2(e({ aprobacion: { aprobado: false } }))?.valores).toMatchObject({ aprobador: "mlopez@periferia-ficticia.com" })
  })

  test("remitente que no es aprobador del centro bloquea e informa el tope máximo", () => {
    const h = rc2(e({ aprobacion: { de: "fvargas@periferia-ficticia.com" } }))
    expect(h?.valores).toMatchObject({ centro_costo: "CC-1010", tope_maximo_centro: 200000000 })
  })

  test("aprobador del centro pasa", () => {
    expect(rc2(e({ aprobacion: { de: "dgarcia@periferia-ficticia.com" } }))).toBeNull()
  })
})

describe("RC3 tope", () => {
  test("monto igual al tope pasa", () => {
    expect(rc3(e({ solicitud: { cantidad: 1, valor_unitario: 50000000, valor_total: 50000000 } }))).toBeNull()
  })

  test("monto un peso sobre el tope bloquea", () => {
    const h = rc3(e({ solicitud: { cantidad: 1, valor_unitario: 50000001, valor_total: 50000001 } }))
    expect(h?.valores).toMatchObject({ tope: 50000000, valor_total: 50000001 })
  })

  test("usa el tope del aprobador remitente, no el mayor del centro", () => {
    const sobreMlopez = { cantidad: 1, valor_unitario: 60000000, valor_total: 60000000 }
    expect(rc3(e({ solicitud: sobreMlopez }))?.regla).toBe("RC3")
    expect(rc3(e({ solicitud: sobreMlopez, aprobacion: { de: "dgarcia@periferia-ficticia.com" } }))).toBeNull()
  })

  test("si el remitente no es aprobador del centro, RC3 no se evalúa", () => {
    const v = evaluarReglas(
      paquete({ aprobacion: { de: "rtorres@periferia-ficticia.com" }, solicitud: { cantidad: 1, valor_unitario: 9e8, valor_total: 9e8 } }),
      MAESTROS,
    )
    expect(v.bloqueos.map((h) => h.regla)).toEqual(["RC2"])
  })
})

describe("RC4 subárea", () => {
  test("subárea de otro centro bloquea", () => {
    expect(rc4(e({ solicitud: { subarea: "Preventa" } }))?.valores).toMatchObject({ subareas_validas: ["Infraestructura", "Soporte", "Desarrollo"] })
  })

  test("centro inexistente bloquea en RC4 y no en cadena en RC2", () => {
    const v = evaluarReglas(paquete({ solicitud: { centro_costo: "CC-9999" } }), MAESTROS)
    expect(v.bloqueos.map((h) => h.regla)).toEqual(["RC4"])
  })
})

describe("RC5 cotización", () => {
  test("exactamente 2 % por encima pasa", () => {
    expect(rc5(e({ cotizacion: { total: 25500000 } }))).toBeNull()
  })

  test("exactamente 2 % por debajo pasa", () => {
    expect(rc5(e({ cotizacion: { total: 24500000 } }))).toBeNull()
  })

  test("un peso sobre el 2 % pide confirmación con ambos valores", () => {
    const h = rc5(e({ cotizacion: { total: 25500001 } }))
    expect(h?.tipo).toBe("confirmacion")
    expect(h?.valores).toMatchObject({ solicitud: 25000000, cotizacion: 25500001, diferencia: 500001 })
  })

  test("6 % de diferencia (sol-004)", () => {
    expect(rc5(e({ cotizacion: { total: 26500000 } }))?.valores).toMatchObject({ diferencia_pct: 6 })
  })

  test("sin cotización pide confirmación", () => {
    expect(rc5(e({ cotizacion: null }))?.valores).toEqual({ solicitud: 25000000, cotizacion: null })
  })

  test("moneda distinta pide confirmación", () => {
    expect(rc5(e({ cotizacion: { moneda: "USD" } }))?.tipo).toBe("confirmacion")
  })
})

describe("RC6 indicador de IVA", () => {
  test("ausente: deriva del proveedor y pide confirmación", () => {
    const v = evaluarReglas(paquete({ solicitud: { quitar: ["indicador_iva"] } }), MAESTROS)
    expect(v.confirmaciones.map((h) => h.regla)).toEqual(["RC6"])
    expect(v.derivados).toEqual({ indicador_iva: "C1" })
    expect(v.apta).toBe(true)
  })

  test("presente: no dispara", () => {
    expect(rc6(e())).toBeNull()
  })
})

describe("RC7 condiciones de pago", () => {
  test("ausentes: deriva del proveedor, solo informativo", () => {
    const v = evaluarReglas(paquete({ solicitud: { quitar: ["condiciones_pago"] } }), MAESTROS)
    expect(v.confirmaciones).toEqual([])
    expect(v.bloqueos).toEqual([])
    expect(v.derivados).toEqual({ condiciones_pago: "Z030" })
    expect(rc7(e({ solicitud: { quitar: ["condiciones_pago"] } }))?.tipo).toBe("derivado")
  })

  test("presentes: no dispara", () => {
    expect(rc7(e())).toBeNull()
  })
})

describe("RC8 factura retroactiva", () => {
  const factura = (fecha: string) => ({ numero: "F-1", fecha, total: 25000000 })

  test("factura anterior a la solicitud: retroactiva y confirmación", () => {
    const v = evaluarReglas(paquete({ factura: factura("2026-08-19") }), MAESTROS)
    expect(v.retroactiva).toBe(true)
    expect(v.confirmaciones.map((h) => h.regla)).toEqual(["RC8"])
  })

  test("factura del mismo día no es retroactiva", () => {
    expect(rc8(e({ factura: factura("2026-08-20") }))).toBeNull()
  })

  test("factura posterior o ausente no dispara", () => {
    expect(rc8(e({ factura: factura("2026-08-21") }))).toBeNull()
    expect(rc8(e())).toBeNull()
  })
})

describe("RC9 fecha de aprobación", () => {
  test("aprobación del mismo día pasa, incluso tarde en la noche local", () => {
    expect(rc9(e({ aprobacion: { fecha: "2026-08-20T00:00:00-05:00" } }))).toBeNull()
    expect(rc9(e({ aprobacion: { fecha: "2026-08-20T23:30:00-05:00" } }))).toBeNull()
  })

  test("aprobación anterior pide confirmación", () => {
    const h = rc9(e({ aprobacion: { fecha: "2026-08-19T18:00:00-05:00" } }))
    expect(h?.tipo).toBe("confirmacion")
  })

  test("sin aprobación no dispara (lo cubre RC2)", () => {
    expect(rc9(e({ aprobacion: null }))).toBeNull()
  })
})

describe("RC10 cantidad × valor unitario", () => {
  test("diferencia de exactamente 1 pasa", () => {
    expect(rc10(e({ solicitud: { valor_total: 25000001 } }))).toBeNull()
    expect(rc10(e({ solicitud: { valor_total: 24999999 } }))).toBeNull()
  })

  test("diferencia mayor a 1 bloquea", () => {
    const h = rc10(e({ solicitud: { valor_total: 25000002 } }))
    expect(h?.tipo).toBe("bloqueo")
    expect(h?.valores).toMatchObject({ calculado: 25000000, diferencia: 2 })
  })

  test("decimales sin error de coma flotante", () => {
    expect(rc10(e({ solicitud: { cantidad: 3, valor_unitario: 0.1, valor_total: 0.3 } }))).toBeNull()
  })
})
