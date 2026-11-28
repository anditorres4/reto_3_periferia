import { createHash } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { PDFDocument, StandardFonts, type PDFFont } from "pdf-lib"
import { cargarAprobacion, rutaCaso } from "../datos/carga"
import { error, exito, mensajeDe, type Resultado } from "../resultado"
import type { AprobacionCorreo } from "../schemas"

export type Evidencia = { contenido: string; sha256: string }

export const contenidoEvidencia = (caso: string, a: AprobacionCorreo): string =>
  [
    "EVIDENCIA DE APROBACIÓN",
    `Caso: ${caso}`,
    "",
    `De: ${a.de}`,
    `Para: ${a.para}`,
    `Fecha: ${a.fecha}`,
    `Asunto: ${a.asunto}`,
    "",
    a.cuerpo,
    "",
  ].join("\n")

export const sha256 = (texto: string): string => createHash("sha256").update(texto, "utf8").digest("hex")

export const documentoEvidencia = (e: Evidencia): string => `${e.contenido}\nSHA-256: ${e.sha256}\n`

export const calcularEvidencia = async (directory: string, caso: string): Promise<Resultado<Evidencia>> => {
  const a = await cargarAprobacion(directory, caso)
  if (!a.ok) return a
  if (a.data === null) return error(`No hay correo de aprobación en el caso ${caso}; no se puede generar la evidencia`)
  const contenido = contenidoEvidencia(caso, a.data)
  return exito({ contenido, sha256: sha256(contenido) })
}

// Helvetica estándar solo codifica WinAnsi; cualquier otro carácter haría fallar pdf-lib.
const aWinAnsi = (s: string): string => s.replace(/[^\x20-\x7E -ÿ]/g, "?")

const partirLinea = (linea: string, font: PDFFont, tamano: number, ancho: number): string[] => {
  const palabras = linea.split(" ")
  const lineas: string[] = []
  let actual = ""
  for (const p of palabras) {
    const candidata = actual === "" ? p : `${actual} ${p}`
    if (actual !== "" && font.widthOfTextAtSize(candidata, tamano) > ancho) {
      lineas.push(actual)
      actual = p
    } else {
      actual = candidata
    }
  }
  return [...lineas, actual]
}

export const generarPdf = async (texto: string, fecha: Date): Promise<Uint8Array> => {
  const pdf = await PDFDocument.create()
  pdf.setTitle("Evidencia de aprobación")
  pdf.setProducer("reto-03-ordenes-compra")
  pdf.setCreator("reto-03-ordenes-compra")
  pdf.setCreationDate(fecha)
  pdf.setModificationDate(fecha)
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const [ancho, alto, margen, tamano, interlinea] = [595, 842, 50, 10, 14]
  const lineas = aWinAnsi(texto)
    .split("\n")
    .flatMap((l) => partirLinea(l, font, tamano, ancho - 2 * margen))
  let pagina = pdf.addPage([ancho, alto])
  let y = alto - margen
  for (const linea of lineas) {
    if (y < margen) {
      pagina = pdf.addPage([ancho, alto])
      y = alto - margen
    }
    pagina.drawText(linea, { x: margen, y, size: tamano, font })
    y -= interlinea
  }
  return pdf.save()
}

export type EvidenciaEscrita = { ruta: string; sha256: string; pdf: string | null }

export const escribirEvidencia = async (directory: string, caso: string): Promise<Resultado<EvidenciaEscrita>> => {
  const ruta = rutaCaso(caso)
  if (!ruta.ok) return ruta
  const evidencia = await calcularEvidencia(directory, caso)
  if (!evidencia.ok) return evidencia
  const a = await cargarAprobacion(directory, caso)
  const fecha = a.ok && a.data ? new Date(a.data.fecha) : new Date(0)
  const carpeta = `out/${caso}`
  const documento = documentoEvidencia(evidencia.data)
  await mkdir(join(directory, carpeta), { recursive: true })
  await writeFile(join(directory, carpeta, "aprobacion.txt"), documento, "utf8")
  try {
    await writeFile(join(directory, carpeta, "aprobacion.pdf"), await generarPdf(documento, fecha))
    return exito({ ruta: `${carpeta}/aprobacion.txt`, sha256: evidencia.data.sha256, pdf: `${carpeta}/aprobacion.pdf` })
  } catch (e) {
    console.error(`PDF de evidencia no generado para ${caso}: ${mensajeDe(e)}`)
    return exito({ ruta: `${carpeta}/aprobacion.txt`, sha256: evidencia.data.sha256, pdf: null })
  }
}
