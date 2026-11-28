import { quitarDiacriticos } from "../normalizacion"
import { error, exito, type Resultado } from "../resultado"
import type { CotizacionNormalizada, FacturaNormalizada } from "../schemas"

const FORMATOS_MONTO: Array<{ patron: RegExp; normalizar: (s: string) => string }> = [
  { patron: /^\d+$/, normalizar: (s) => s },
  { patron: /^\d{1,3}(\.\d{3})+(,\d+)?$/, normalizar: (s) => s.replaceAll(".", "").replace(",", ".") },
  { patron: /^\d{1,3}(,\d{3})+(\.\d+)?$/, normalizar: (s) => s.replaceAll(",", "") },
  { patron: /^\d+,\d{1,2}$/, normalizar: (s) => s.replace(",", ".") },
  { patron: /^\d+\.\d{1,2}$/, normalizar: (s) => s },
]

export const parsearMonto = (crudo: string): Resultado<number> => {
  const s = crudo.replace(/\s/g, "")
  const formato = FORMATOS_MONTO.find((f) => f.patron.test(s))
  const n = formato ? Number(formato.normalizar(s)) : Number.NaN
  return Number.isFinite(n) ? exito(n) : error(`Monto no numérico: "${crudo.trim()}"`)
}

const fechaIso = (anio: number, mes: number, dia: number): string | null => {
  const d = new Date(Date.UTC(anio, mes - 1, dia))
  const valida = d.getUTCFullYear() === anio && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia
  return valida ? d.toISOString().slice(0, 10) : null
}

export const parsearFecha = (crudo: string): Resultado<string> => {
  const s = crudo.trim()
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s)
  const latina = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s)
  const partes = iso
    ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    : latina
      ? [Number(latina[3]), Number(latina[2]), Number(latina[1])]
      : null
  const resultado = partes ? fechaIso(partes[0] ?? 0, partes[1] ?? 0, partes[2] ?? 0) : null
  return resultado ? exito(resultado) : error(`Fecha no reconocida: "${s}"`)
}

export const sumarDias = (fecha: string, dias: number): string => {
  const d = new Date(`${fecha}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

const capturar = (texto: string, patron: RegExp): string | null => patron.exec(texto)?.[1]?.trim() ?? null

const soloDigitos = (s: string): string => s.replace(/\D/g, "")

const RE_TOTAL = /^\s*TOTAL\b[^:\n]*:\s*([A-Z]{3})?\s*\$?\s*([\d.,]+)/im
const RE_FECHA = /^\s*Fecha(?: de emisi[oó]n)?:\s*(\S+)/im

const extraerTotal = (texto: string, archivo: string): Resultado<{ total: number; moneda: string | null }> => {
  const m = RE_TOTAL.exec(texto)
  if (!m?.[2]) return error(`No se encontró la línea TOTAL en ${archivo}`)
  const total = parsearMonto(m[2])
  return total.ok ? exito({ total: total.data, moneda: m[1] ?? null }) : error(`${total.error} en el TOTAL de ${archivo}`)
}

const extraerNitProveedor = (texto: string, lineaProveedor: string): string | null => {
  const propio = capturar(texto, /^\s*NIT:?\s*([\d.\s]+?)(?:\s*-\s*\d)?\s*$/im)
  const enLinea = capturar(lineaProveedor, /NIT:?\s*([\d.]+)/i)
  const nit = propio ?? enLinea
  return nit ? soloDigitos(nit) : null
}

const extraerValidez = (texto: string, fecha: string | null): string | null => {
  const dias = capturar(texto, /^\s*Validez[^:\n]*:\s*(\d+)\s*d[ií]as/im)
  if (dias !== null && fecha !== null) return sumarDias(fecha, Number(dias))
  const hasta = capturar(texto, /^\s*V[aá]lid[ao]s? hasta:?\s*(\S+)/im)
  if (hasta === null) return null
  const f = parsearFecha(hasta)
  return f.ok ? f.data : null
}

export const parsearCotizacion = (texto: string): Resultado<CotizacionNormalizada> => {
  const archivo = "cotizacion.txt"
  const lineaProveedor = capturar(texto, /^\s*Proveedor:\s*(.+)$/im)
  if (lineaProveedor === null) return error(`No se encontró el proveedor en ${archivo}`)
  const total = extraerTotal(texto, archivo)
  if (!total.ok) return total
  if (total.data.moneda === null) return error(`No se identificó la moneda del TOTAL en ${archivo}`)
  const fechaCruda = capturar(texto, RE_FECHA)
  const fecha = fechaCruda === null ? null : parsearFecha(fechaCruda)
  if (fecha !== null && !fecha.ok) return error(`${fecha.error} en ${archivo}`)
  return exito({
    referencia: capturar(texto, /^\s*COTIZACI[OÓ]N\s+(?:No\.?\s*)?([A-Z0-9][A-Z0-9-]*)/im),
    proveedor: lineaProveedor.replace(/\s*-\s*NIT\b.*$/i, "").trim(),
    nit: extraerNitProveedor(texto, lineaProveedor),
    total: total.data.total,
    moneda: total.data.moneda,
    validez_hasta: extraerValidez(texto, fecha?.data ?? null),
    texto,
  })
}

export const parsearFactura = (texto: string): Resultado<FacturaNormalizada> => {
  const archivo = "factura.txt"
  const numero = capturar(texto, /^\s*FACTURA\b.*?No\.?\s*([A-Z0-9][A-Z0-9-]*)/im)
  if (numero === null) return error(`No se encontró el número de factura en ${archivo}`)
  const fechaCruda = capturar(texto, RE_FECHA)
  if (fechaCruda === null) return error(`No se encontró la fecha de emisión en ${archivo}`)
  const fecha = parsearFecha(fechaCruda)
  if (!fecha.ok) return error(`${fecha.error} en ${archivo}`)
  const total = extraerTotal(texto, archivo)
  if (!total.ok) return total
  return exito({ numero, fecha: fecha.data, total: total.data.total })
}

export const contieneAprobado = (cuerpo: string): boolean =>
  quitarDiacriticos(cuerpo).toLowerCase().includes("aprobado")

export const extraerPrimerItem = (texto: string): string | null => capturar(texto, /^\s*1\.\s*([^|\n]+)/m)
