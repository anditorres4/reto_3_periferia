import { stat } from "node:fs/promises"
import { join } from "node:path"
import type { z } from "zod"
import { error, exito, mensajeDe, type Resultado } from "../resultado"
import {
  AprobacionCorreo,
  CentrosCosto,
  CondicionesPago,
  Correo,
  IndicadoresIva,
  Proveedores,
  Solicitud,
  type Maestros,
} from "../schemas"

export const RUTA_MAESTROS = "fixtures/reto-03/maestros"
export const RUTA_SOLICITUDES = "fixtures/reto-03/solicitudes"

const NOMBRE_CASO = /^[a-z0-9][a-z0-9-]{0,63}$/

export const formatearErrorZod = (etiqueta: string, e: z.ZodError): string => {
  const detalles = e.issues.map((i) => `${i.path.length ? i.path.join(".") : "(raíz)"}: ${i.message}`)
  return `${etiqueta} no cumple el esquema: ${detalles.join("; ")}`
}

export const validarCon = <T>(esquema: z.ZodType<T>, valor: unknown, etiqueta: string): Resultado<T> => {
  const r = esquema.safeParse(valor)
  return r.success ? exito(r.data) : error(formatearErrorZod(etiqueta, r.error))
}

// Las rutas relativas en los mensajes evitan filtrar la ruta absoluta del servidor al modelo o al front.
export const leerTexto = async (directory: string, relativa: string): Promise<Resultado<string | null>> => {
  try {
    const archivo = Bun.file(join(directory, relativa))
    if (!(await archivo.exists())) return exito(null)
    return exito(await archivo.text())
  } catch (e) {
    return error(`No se pudo leer ${relativa}: ${mensajeDe(e)}`)
  }
}

export const leerJson = async (directory: string, relativa: string): Promise<Resultado<unknown>> => {
  const texto = await leerTexto(directory, relativa)
  if (!texto.ok) return texto
  if (texto.data === null) return error(`No existe el archivo ${relativa}`)
  try {
    return exito(JSON.parse(texto.data) as unknown)
  } catch (e) {
    return error(`JSON malformado en ${relativa}: ${mensajeDe(e)}`)
  }
}

export const cargarJsonValidado = async <T>(
  directory: string,
  relativa: string,
  esquema: z.ZodType<T>,
): Promise<Resultado<T>> => {
  const crudo = await leerJson(directory, relativa)
  return crudo.ok ? validarCon(esquema, crudo.data, relativa) : crudo
}

export const cargarMaestros = async (directory: string): Promise<Resultado<Maestros>> => {
  const [proveedores, centrosCosto, indicadoresIva, condicionesPago] = await Promise.all([
    cargarJsonValidado(directory, `${RUTA_MAESTROS}/proveedores.json`, Proveedores),
    cargarJsonValidado(directory, `${RUTA_MAESTROS}/centros-costo.json`, CentrosCosto),
    cargarJsonValidado(directory, `${RUTA_MAESTROS}/indicadores-iva.json`, IndicadoresIva),
    cargarJsonValidado(directory, `${RUTA_MAESTROS}/condiciones-pago.json`, CondicionesPago),
  ])
  const errores = [proveedores, centrosCosto, indicadoresIva, condicionesPago].flatMap((r) =>
    r.ok ? [] : [r.error],
  )
  if (!proveedores.ok || !centrosCosto.ok || !indicadoresIva.ok || !condicionesPago.ok) {
    return error(errores.join(" | "))
  }
  return exito({
    proveedores: proveedores.data,
    centrosCosto: centrosCosto.data,
    indicadoresIva: indicadoresIva.data,
    condicionesPago: condicionesPago.data,
  })
}

export const rutaCaso = (caso: string): Resultado<string> =>
  NOMBRE_CASO.test(caso)
    ? exito(`${RUTA_SOLICITUDES}/${caso}`)
    : error(`Nombre de caso inválido "${caso}": solo minúsculas, dígitos y guiones (ej. sol-001)`)

export const existeCaso = async (directory: string, caso: string): Promise<Resultado<boolean>> => {
  const ruta = rutaCaso(caso)
  if (!ruta.ok) return ruta
  try {
    return exito((await stat(join(directory, ruta.data))).isDirectory())
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ENOENT") return exito(false)
    return error(`No se pudo acceder al caso ${caso}: ${mensajeDe(e)}`)
  }
}

export const leerTextoCaso = async (
  directory: string,
  caso: string,
  archivo: string,
): Promise<Resultado<string | null>> => {
  const ruta = rutaCaso(caso)
  return ruta.ok ? leerTexto(directory, `${ruta.data}/${archivo}`) : ruta
}

export const cargarJsonCaso = async <T>(
  directory: string,
  caso: string,
  archivo: string,
  esquema: z.ZodType<T>,
): Promise<Resultado<T | null>> => {
  const ruta = rutaCaso(caso)
  if (!ruta.ok) return ruta
  const relativa = `${ruta.data}/${archivo}`
  const texto = await leerTexto(directory, relativa)
  if (!texto.ok) return texto
  if (texto.data === null) return exito(null)
  try {
    return validarCon(esquema, JSON.parse(texto.data) as unknown, relativa)
  } catch (e) {
    return error(`JSON malformado en ${relativa}: ${mensajeDe(e)}`)
  }
}

export const cargarSolicitud = (directory: string, caso: string) =>
  cargarJsonCaso(directory, caso, "solicitud.json", Solicitud)

export const cargarCorreo = (directory: string, caso: string) =>
  cargarJsonCaso(directory, caso, "correo.json", Correo)

export const cargarAprobacion = (directory: string, caso: string) =>
  cargarJsonCaso(directory, caso, "aprobacion.json", AprobacionCorreo)

export const cargarCotizacionTexto = (directory: string, caso: string) =>
  leerTextoCaso(directory, caso, "cotizacion.txt")

export const cargarFacturaTexto = (directory: string, caso: string) =>
  leerTextoCaso(directory, caso, "factura.txt")
