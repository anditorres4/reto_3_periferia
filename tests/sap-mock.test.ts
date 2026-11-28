import { afterAll, expect, test } from "bun:test"
import { cp, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { RUTA_MAESTROS } from "../src/datos/carga"
import type { OrdenCompra } from "../src/schemas"
import { SapMock } from "../src/sap/mock"

const RAIZ = join(import.meta.dir, "..")
let dir = ""

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
})

const orden = (solicitud_id: string): OrdenCompra => ({
  referencia: { solicitud_id, correo_id: "c", cotizacion_ref: null },
  sociedad: "1000",
  organizacion_compras: "1000",
  proveedor: { codigo_sap: "100234", nit: "900555111", nombre: "TecnoSuministros S.A.S." },
  moneda: "COP",
  condiciones_pago: "Z030",
  aprobador: { email: "a@b.com", fecha_aprobacion: "2026-08-21T10:02:00-05:00", evidencia_sha256: "0".repeat(64) },
  posiciones: [
    {
      numero: 10,
      descripcion: "x",
      cantidad: 1,
      unidad: "UN",
      precio_unitario: 1,
      centro_costo: "CC-1010",
      subarea: "Soporte",
      indicador_iva: "C1",
    },
  ],
  excepciones: [],
})

test("numera desde 4500000001, busca por referencia y consulta proveedores", async () => {
  dir = await mkdtemp(join(tmpdir(), "reto03-sap-"))
  await cp(join(RAIZ, RUTA_MAESTROS), join(dir, RUTA_MAESTROS), { recursive: true })
  const sap = new SapMock(dir, () => new Date("2026-09-01T00:00:00Z"))

  const [a, b] = await Promise.all([sap.crearOrden(orden("SOL-A")), sap.crearOrden(orden("SOL-B"))])
  expect([a.numero_oc, b.numero_oc]).toEqual(["4500000001", "4500000002"])
  expect(a.fecha).toBe("2026-09-01T00:00:00.000Z")

  expect(await sap.buscarOrdenPorReferencia("SOL-B")).toEqual({ numero_oc: "4500000002" })
  expect(await sap.buscarOrdenPorReferencia("SOL-Z")).toBeNull()

  expect(await sap.consultarProveedor("901777888")).toEqual({ codigo_sap: "100402", activo: false })
  expect(await sap.consultarProveedor("901999000")).toBeNull()
})
