import { z } from "zod"
import { cargarMaestros, rutaCaso, validarCon } from "../datos/carga"
import { mensajeDe } from "../resultado"
import { obtenerSap } from "../sap"
import { OrdenCompra, Paquete } from "../schemas"
import { crearOrdenCompra, diferencias } from "./crear"
import { escribirEvidencia } from "./evidencia"
import { leerPaquete } from "./paquete"
import { escribirTrazabilidad, prepararOrden } from "./payload"
import { evaluarReglas } from "./reglas"
import { fail, herramienta, ok } from "./types"

const ARG_CASO = z.string().describe("Case folder name under fixtures/reto-03/solicitudes/, e.g. sol-001")

const Derivados = z
  .object({
    indicador_iva: z.string().optional().describe("VAT code derived by oc_validar (RC6), if any"),
    condiciones_pago: z.string().optional().describe("Payment terms code derived by oc_validar (RC7), if any"),
  })
  .strict()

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

export const construir_payload = herramienta({
  description:
    "Builds the SAP purchase order payload (OrdenCompra) for a validated case and writes its field traceability; show it to the user before creating.",
  args: {
    caso: ARG_CASO,
    paquete: Paquete.describe("The exact data object returned by oc_leer_paquete for this case"),
    derivados: Derivados.describe("The exact derivados object returned by oc_validar for this case"),
  },
  async execute({ caso, paquete, derivados }, ctx) {
    try {
      const ruta = rutaCaso(caso)
      if (!ruta.ok) return fail(ruta.error)
      const p = validarCon(Paquete, paquete, `Paquete del caso ${caso}`)
      if (!p.ok) return fail(`${p.error}. Vuelve a llamar a oc_leer_paquete y pasa su resultado sin modificarlo.`)
      const maestros = await cargarMaestros(ctx.directory)
      if (!maestros.ok) return fail(`No se pudieron cargar los maestros: ${maestros.error}`)
      const validacion = evaluarReglas(p.data, maestros.data)
      if (!validacion.apta) {
        const bloqueos = validacion.bloqueos.map((h) => `${h.regla}: ${h.detalle}`).join(" | ")
        return fail(`No se construye la OC de ${caso} porque tiene bloqueos. ${bloqueos}`)
      }
      const esperados = validacion.derivados
      const difs = diferencias(derivados, esperados)
      if (difs.length > 0) {
        return fail(`Los derivados no coinciden con los de oc_validar (${difs.join("; ")}). Pasa los derivados sin modificarlos.`)
      }
      const construida = await prepararOrden(ctx.directory, caso, p.data, esperados, maestros.data)
      if (!construida.ok) return fail(construida.error)
      const trazabilidad = await escribirTrazabilidad(ctx.directory, caso, construida.data)
      return ok({ payload: construida.data.orden, trazabilidad })
    } catch (e) {
      return fail(`Error inesperado construyendo la OC de ${caso}: ${mensajeDe(e)}`)
    }
  },
})

export const generar_evidencia = herramienta({
  description:
    "Writes the approval email evidence for a case (out/<caso>/aprobacion.txt and .pdf) and returns its path and sha256.",
  args: { caso: ARG_CASO },
  async execute({ caso }, ctx) {
    try {
      const r = await escribirEvidencia(ctx.directory, caso)
      return r.ok ? ok(r.data) : fail(`${r.error}. Pide al solicitante que reenvíe el correo de aprobación de su líder.`)
    } catch (e) {
      return fail(`Error inesperado generando la evidencia de ${caso}: ${mensajeDe(e)}`)
    }
  },
})

export const crear = herramienta({
  description:
    "Creates the purchase order in SAP after re-validating the case; set confirmado=true only after the user explicitly confirmed every pending confirmation.",
  args: {
    caso: ARG_CASO,
    payload: OrdenCompra.describe("The exact payload returned by oc_construir_payload for this case, unmodified"),
    confirmado: z
      .boolean()
      .optional()
      .describe("true only if the user explicitly confirmed the pending confirmations in their last message"),
  },
  async execute({ caso, payload, confirmado }, ctx) {
    try {
      const r = await crearOrdenCompra(ctx.directory, caso, payload, confirmado === true, obtenerSap(ctx.directory))
      return r.ok ? ok(r.data) : fail(r.error)
    } catch (e) {
      return fail(`Error inesperado creando la OC de ${caso}: ${mensajeDe(e)}`)
    }
  },
})
