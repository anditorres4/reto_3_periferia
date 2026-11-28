import {
  cargarAprobacion,
  cargarCorreo,
  cargarCotizacionTexto,
  cargarFacturaTexto,
  cargarSolicitud,
  existeCaso,
  RUTA_SOLICITUDES,
  validarCon,
} from "../datos/carga"
import { error, type Resultado } from "../resultado"
import { Paquete, type AprobacionCorreo, type CotizacionNormalizada, type FacturaNormalizada } from "../schemas"
import { contieneAprobado, parsearCotizacion, parsearFactura } from "./parsers"

type Adjunto = "correo.json" | "solicitud.json" | "cotizacion.txt" | "aprobacion.json" | "factura.txt"

const QUE_PEDIR: Record<Adjunto, string> = {
  "correo.json": "reenvíe el correo de solicitud con sus adjuntos",
  "solicitud.json": "reenvíe la solicitud (solicitud.xlsx) con todos los campos completos y los montos como números",
  "cotizacion.txt": "envíe la cotización del proveedor (cotizacion.pdf) legible, con proveedor, NIT y total",
  "aprobacion.json": "reenvíe el correo de aprobación de su líder",
  "factura.txt": "reenvíe la factura (factura.pdf) legible, con número, fecha de emisión y total",
}

const conAccion = (adjunto: Adjunto, detalle: string): string =>
  `${detalle}. Pide al solicitante que ${QUE_PEDIR[adjunto]}.`

const leerTextoParseado = async <T>(
  lectura: Promise<Resultado<string | null>>,
  adjunto: Adjunto,
  parsear: (texto: string) => Resultado<T>,
): Promise<Resultado<T | null>> => {
  const texto = await lectura
  if (!texto.ok) return error(conAccion(adjunto, texto.error))
  if (texto.data === null) return { ok: true, data: null }
  const parseado = parsear(texto.data)
  return parseado.ok ? parseado : error(conAccion(adjunto, parseado.error))
}

const normalizarAprobacion = (a: AprobacionCorreo) => ({
  de: a.de,
  fecha: a.fecha,
  aprobado: contieneAprobado(a.cuerpo),
  texto: a.cuerpo,
})

const calcularFaltantes = (
  cotizacion: CotizacionNormalizada | null,
  aprobacion: AprobacionCorreo | null,
  factura: FacturaNormalizada | null,
): Adjunto[] => [
  ...(cotizacion === null ? (["cotizacion.txt"] as const) : []),
  ...(aprobacion === null ? (["aprobacion.json"] as const) : []),
  ...(factura === null ? (["factura.txt"] as const) : []),
]

export const leerPaquete = async (directory: string, caso: string): Promise<Resultado<Paquete>> => {
  const existe = await existeCaso(directory, caso)
  if (!existe.ok) return existe
  if (!existe.data) {
    return error(
      `No existe el caso "${caso}" en ${RUTA_SOLICITUDES}. Verifica el nombre (ej. sol-001). ` +
        `Si es correcto, pide al solicitante que reenvíe el paquete completo.`,
    )
  }

  const [correo, solicitud, aprobacion, cotizacion, factura] = await Promise.all([
    cargarCorreo(directory, caso),
    cargarSolicitud(directory, caso),
    cargarAprobacion(directory, caso),
    leerTextoParseado(cargarCotizacionTexto(directory, caso), "cotizacion.txt", parsearCotizacion),
    leerTextoParseado(cargarFacturaTexto(directory, caso), "factura.txt", parsearFactura),
  ])

  if (!correo.ok) return error(conAccion("correo.json", correo.error))
  if (correo.data === null) return error(conAccion("correo.json", `Falta correo.json en el caso ${caso}`))
  if (!solicitud.ok) return error(conAccion("solicitud.json", solicitud.error))
  if (solicitud.data === null) return error(conAccion("solicitud.json", `Falta solicitud.json en el caso ${caso}`))
  if (!aprobacion.ok) return error(conAccion("aprobacion.json", aprobacion.error))
  if (!cotizacion.ok) return cotizacion
  if (!factura.ok) return factura

  const { id, de, asunto, fecha } = correo.data
  return validarCon(
    Paquete,
    {
      correo: { id, de, asunto, fecha },
      solicitud: solicitud.data,
      cotizacion: cotizacion.data,
      aprobacion: aprobacion.data === null ? null : normalizarAprobacion(aprobacion.data),
      factura: factura.data,
      faltantes: calcularFaltantes(cotizacion.data, aprobacion.data, factura.data),
    },
    `Paquete del caso ${caso}`,
  )
}
