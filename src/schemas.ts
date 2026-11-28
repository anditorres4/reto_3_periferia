import { z } from "zod"
import { normalizarEmail } from "./normalizacion"

z.config(z.locales.es())

const Email = z.string().transform(normalizarEmail).pipe(z.email())
const Fecha = z.iso.date()
const FechaHora = z.iso.datetime({ offset: true })
const Digitos = z.string().regex(/^\d+$/, "Solo dígitos, sin puntos ni dígito de verificación")
const Monto = z.number().finite().nonnegative()
const Texto = z.string().trim().min(1)

export const Proveedor = z.object({
  codigo_sap: Digitos,
  nit: Digitos,
  nombre: Texto,
  condiciones_pago_default: Texto,
  indicador_iva_default: Texto,
  activo: z.boolean(),
})

export const Aprobador = z.object({
  email: Email,
  nombre: Texto.optional(),
  tope: Monto,
})

export const CentroCosto = z.object({
  centro_costo: Texto,
  nombre: Texto.optional(),
  subareas: z.array(Texto).min(1),
  aprobadores: z.array(Aprobador).min(1),
})

export const IndicadorIva = z.object({
  codigo: Texto,
  descripcion: Texto,
  tasa: z.number().min(0).max(1),
})

export const CondicionPago = z.object({
  codigo: Texto,
  descripcion: Texto,
  dias: z.number().int().nonnegative(),
})

export const Proveedores = z.array(Proveedor).min(1)
export const CentrosCosto = z.array(CentroCosto).min(1)
export const IndicadoresIva = z.array(IndicadorIva).min(1)
export const CondicionesPago = z.array(CondicionPago).min(1)

export const Correo = z.object({
  id: Texto,
  de: Email,
  para: Email.optional(),
  asunto: z.string(),
  fecha: FechaHora,
  cuerpo: z.string(),
  adjuntos: z.array(z.string()),
})

export const Solicitud = z.object({
  solicitud_id: Texto,
  solicitante: Texto,
  proveedor_nombre: Texto,
  proveedor_nit: Digitos.optional(),
  descripcion: Texto,
  centro_costo: Texto,
  subarea: Texto,
  cantidad: z.number().finite().positive(),
  valor_unitario: Monto,
  valor_total: Monto,
  moneda: z.string().regex(/^[A-Z]{3}$/, "Código ISO de 3 letras"),
  indicador_iva: Texto.optional(),
  condiciones_pago: Texto.optional(),
  fecha_solicitud: Fecha,
})

export const AprobacionCorreo = z.object({
  de: Email,
  para: Email,
  cc: z.array(Email).optional(),
  fecha: FechaHora,
  asunto: z.string(),
  cuerpo: z.string(),
})

export const CotizacionNormalizada = z.object({
  referencia: Texto.nullable(),
  proveedor: Texto,
  nit: Digitos.nullable(),
  total: Monto,
  moneda: z.string().regex(/^[A-Z]{3}$/),
  validez_hasta: Fecha.nullable(),
  texto: z.string(),
})

export const AprobacionNormalizada = z.object({
  de: Email,
  fecha: FechaHora,
  aprobado: z.boolean(),
  texto: z.string(),
})

export const FacturaNormalizada = z.object({
  numero: Texto,
  fecha: Fecha,
  total: Monto,
})

export const Paquete = z.object({
  correo: Correo.pick({ id: true, de: true, asunto: true, fecha: true }),
  solicitud: Solicitud,
  cotizacion: CotizacionNormalizada.nullable(),
  aprobacion: AprobacionNormalizada.nullable(),
  factura: FacturaNormalizada.nullable(),
  faltantes: z.array(z.string()),
})

export const Posicion = z.object({
  numero: z.number().int().positive(),
  descripcion: Texto.max(40),
  cantidad: z.number().finite().positive(),
  unidad: z.enum(["UN", "H", "MES"]),
  precio_unitario: Monto,
  centro_costo: Texto,
  subarea: Texto,
  indicador_iva: Texto,
})

export const Excepcion = z.object({
  codigo: Texto,
  detalle: Texto,
  confirmado_por: z.string().nullable(),
})

export const OrdenCompra = z.object({
  referencia: z.object({
    solicitud_id: Texto,
    correo_id: Texto,
    cotizacion_ref: Texto.nullable(),
  }),
  sociedad: z.literal("1000"),
  organizacion_compras: z.literal("1000"),
  proveedor: z.object({ codigo_sap: Digitos, nit: Digitos, nombre: Texto }),
  moneda: z.enum(["COP", "USD"]),
  condiciones_pago: Texto,
  aprobador: z.object({
    email: Email,
    fecha_aprobacion: FechaHora,
    evidencia_sha256: z.string().regex(/^[a-f0-9]{64}$/, "sha256 en hexadecimal"),
  }),
  posiciones: z
    .array(Posicion)
    .min(1)
    .superRefine((posiciones, ctx) => {
      posiciones.forEach((p, i) => {
        const esperado = (i + 1) * 10
        if (p.numero !== esperado) {
          ctx.addIssue({
            code: "custom",
            path: [i, "numero"],
            message: `La posición ${i + 1} debe numerarse ${esperado}, no ${p.numero}`,
          })
        }
      })
    }),
  excepciones: z.array(Excepcion),
})

export type Proveedor = z.infer<typeof Proveedor>
export type CentroCosto = z.infer<typeof CentroCosto>
export type IndicadorIva = z.infer<typeof IndicadorIva>
export type CondicionPago = z.infer<typeof CondicionPago>
export type Correo = z.infer<typeof Correo>
export type Solicitud = z.infer<typeof Solicitud>
export type AprobacionCorreo = z.infer<typeof AprobacionCorreo>
export type CotizacionNormalizada = z.infer<typeof CotizacionNormalizada>
export type AprobacionNormalizada = z.infer<typeof AprobacionNormalizada>
export type FacturaNormalizada = z.infer<typeof FacturaNormalizada>
export type Paquete = z.infer<typeof Paquete>
export type Posicion = z.infer<typeof Posicion>
export type Excepcion = z.infer<typeof Excepcion>
export type OrdenCompra = z.infer<typeof OrdenCompra>

export type Maestros = {
  proveedores: Proveedor[]
  centrosCosto: CentroCosto[]
  indicadoresIva: IndicadorIva[]
  condicionesPago: CondicionPago[]
}
