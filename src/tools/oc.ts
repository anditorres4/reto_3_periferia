import { z } from "zod"
import { cargarMaestros, validarCon } from "../datos/carga"
import { mensajeDe } from "../resultado"
import { Paquete } from "../schemas"
import { leerPaquete } from "./paquete"
import { evaluarReglas } from "./reglas"
import { fail, herramienta, ok } from "./types"

export const leer_paquete = herramienta({
  description:
    "Reads and normalizes a purchase request package (email, request, supplier quote, leader approval and invoice if present) for one case; call it first for any case.",
  args: {
    caso: z.string().describe("Case folder name under fixtures/reto-03/solicitudes/, e.g. sol-001"),
  },
  async execute({ caso }, ctx) {
    try {
      const r = await leerPaquete(ctx.directory, caso)
      return r.ok ? ok(r.data) : fail(r.error)
    } catch (e) {
      return fail(`Error inesperado leyendo el caso ${caso}: ${mensajeDe(e)}`)
    }
  },
})

export const validar = herramienta({
  description:
    "Validates a package from oc_leer_paquete against master data and control rules RC1-RC10; returns apta, blocks, confirmations, derived values and the retroactive flag.",
  args: {
    caso: z.string().describe("Case folder name under fixtures/reto-03/solicitudes/, e.g. sol-001"),
    paquete: Paquete.describe("The exact data object returned by oc_leer_paquete for this case"),
  },
  async execute({ caso, paquete }, ctx) {
    try {
      const p = validarCon(Paquete, paquete, `Paquete del caso ${caso}`)
      if (!p.ok) return fail(`${p.error}. Vuelve a llamar a oc_leer_paquete y pasa su resultado sin modificarlo.`)
      const maestros = await cargarMaestros(ctx.directory)
      if (!maestros.ok) return fail(`No se pudieron cargar los maestros: ${maestros.error}`)
      return ok(evaluarReglas(p.data, maestros.data))
    } catch (e) {
      return fail(`Error inesperado validando el caso ${caso}: ${mensajeDe(e)}`)
    }
  },
})
