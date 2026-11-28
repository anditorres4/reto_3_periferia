import { cargarMaestros } from "../datos/carga"
import { CONFIRMADO_POR } from "../knowledge/reglas"
import { error, exito, mensajeDe, type Resultado } from "../resultado"
import type { SapAdapter } from "../sap/adapter"
import { OrdenCompra } from "../schemas"
import { registrarIntento, type FilaControl, type ResultadoIntento } from "./control"
import { escribirEvidencia } from "./evidencia"
import { leerPaquete } from "./paquete"
import { prepararOrden } from "./payload"
import { evaluarReglas, type Hallazgo } from "./reglas"

export type OcCreada = {
  numero_oc: string
  fecha: string | null
  idempotente: boolean
  retroactiva: boolean
  evidencia: string | null
}

const listar = (hallazgos: Hallazgo[]): string => hallazgos.map((h) => `${h.regla}: ${h.detalle}`).join(" | ")

const sinConfirmador = (o: OrdenCompra): OrdenCompra => ({
  ...o,
  excepciones: o.excepciones.map((x) => ({ ...x, confirmado_por: null })),
})

export const diferencias = (recibido: unknown, esperado: unknown, ruta = ""): string[] => {
  if (Bun.deepEquals(recibido, esperado, true)) return []
  const sonObjetos = typeof recibido === "object" && recibido !== null && typeof esperado === "object" && esperado !== null
  if (!sonObjetos) return [`${ruta || "(raíz)"}: recibido ${JSON.stringify(recibido)}, esperado ${JSON.stringify(esperado)}`]
  const r = recibido as Record<string, unknown>
  const e = esperado as Record<string, unknown>
  return [...new Set([...Object.keys(r), ...Object.keys(e)])].flatMap((k) =>
    diferencias(r[k], e[k], ruta ? `${ruta}.${k}` : k),
  )
}

export const crearOrdenCompra = async (
  directory: string,
  caso: string,
  payloadRecibido: unknown,
  confirmado: boolean,
  sap: SapAdapter,
  ahora: () => Date = () => new Date(),
): Promise<Resultado<OcCreada>> => {
  const fila: Omit<FilaControl, "resultado" | "numero_oc" | "ts"> = {
    solicitud_id: caso,
    retroactiva: false,
    bloqueos: [],
    confirmaciones: [],
  }
  const registrar = (resultado: ResultadoIntento, numero_oc: string | null = null) =>
    registrarIntento(directory, { ...fila, resultado, numero_oc, ts: ahora().toISOString() })
  const fallar = async (resultado: ResultadoIntento, mensaje: string): Promise<Resultado<OcCreada>> => {
    await registrar(resultado)
    return error(mensaje)
  }

  const paquete = await leerPaquete(directory, caso)
  if (!paquete.ok) return fallar("error", paquete.error)
  const maestros = await cargarMaestros(directory)
  if (!maestros.ok) return fallar("error", `No se pudieron cargar los maestros: ${maestros.error}`)

  const v = evaluarReglas(paquete.data, maestros.data)
  fila.solicitud_id = paquete.data.solicitud.solicitud_id
  fila.retroactiva = v.retroactiva
  fila.bloqueos = v.bloqueos.map((h) => h.regla)
  fila.confirmaciones = v.confirmaciones.map((h) => h.regla)

  const existente = await sap.buscarOrdenPorReferencia(fila.solicitud_id)
  if (existente) {
    await registrar("existente", existente.numero_oc)
    return exito({ numero_oc: existente.numero_oc, fecha: null, idempotente: true, retroactiva: v.retroactiva, evidencia: null })
  }

  if (!v.apta) return fallar("bloqueada", `No se puede crear la OC de ${caso}. Bloqueos: ${listar(v.bloqueos)}`)
  if (v.confirmaciones.length > 0 && !confirmado) {
    return fallar(
      "pendiente_confirmacion",
      `La OC de ${caso} requiere confirmación de la analista antes de crearse: ${listar(v.confirmaciones)}`,
    )
  }

  const esperada = await prepararOrden(directory, caso, paquete.data, v.derivados, maestros.data)
  if (!esperada.ok) return fallar("error", esperada.error)

  const recibida = OrdenCompra.safeParse(payloadRecibido)
  const difs = recibida.success
    ? diferencias(sinConfirmador(recibida.data), sinConfirmador(esperada.data.orden))
    : ["el payload no cumple el esquema OrdenCompra"]
  if (difs.length > 0) {
    return fallar(
      "rechazada",
      `El payload recibido no coincide con el que construye oc_construir_payload para ${caso}; no se crea la OC. ` +
        `Diferencias: ${difs.join("; ")}. Vuelve a llamar a oc_construir_payload y pasa su payload sin modificarlo`,
    )
  }

  const evidencia = await escribirEvidencia(directory, caso)
  if (!evidencia.ok) return fallar("error", evidencia.error)

  const confirmadas = new Set<string>(v.confirmaciones.map((h) => h.regla))
  const base = esperada.data.orden
  const final: OrdenCompra = {
    ...base,
    aprobador: { ...base.aprobador, evidencia_sha256: evidencia.data.sha256 },
    excepciones: base.excepciones.map((x) => (confirmadas.has(x.codigo) ? { ...x, confirmado_por: CONFIRMADO_POR } : x)),
  }

  try {
    const creada = await sap.crearOrden(final)
    await registrar("creada", creada.numero_oc)
    return exito({ ...creada, idempotente: false, retroactiva: v.retroactiva, evidencia: evidencia.data.ruta })
  } catch (e) {
    return fallar("error", `SAP no pudo crear la OC de ${caso}: ${mensajeDe(e)}`)
  }
}
