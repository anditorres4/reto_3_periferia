export const TOLERANCIA_COTIZACION = 0.02

export const TOLERANCIA_TOTAL = 1

export const SUFIJOS_SOCIETARIOS = ["sas", "sa", "ltda", "limitada", "sca", "scs", "eu", "bic", "s en c"] as const

export const ACCIONES = {
  RC1_NO_EXISTE: "Solicita el alta del acreedor en SAP o cambia a un proveedor homologado.",
  RC1_AMBIGUO: "Pide al solicitante el NIT del proveedor para identificarlo sin ambigüedad.",
  RC1_INACTIVO: "Consulta con compras si el proveedor puede reactivarse o elige otro proveedor homologado.",
  RC2_SIN_APROBACION: "Pide al solicitante el correo de aprobación de su líder.",
  RC2_NO_APROBADO: "Pide al líder un correo que diga explícitamente \"Aprobado\".",
  RC2_NO_AUTORIZADO:
    "Pide la aprobación a un aprobador del centro de costo, o verifica con el solicitante que el centro de costo sea el correcto.",
  RC3: "Escala la aprobación a un aprobador del centro de costo con tope suficiente.",
  RC4: "Corrige la subárea o el centro de costo con el solicitante.",
  RC5: "Confirma si la OC se crea con el valor de la solicitud o pide una solicitud y aprobación por el valor cotizado.",
  RC5_SIN_COTIZACION: "Confirma si la OC se crea sin cotización o pide al solicitante la cotización del proveedor.",
  RC6: "Confirma el indicador de IVA tomado del maestro de proveedores.",
  RC7: "Se usan las condiciones de pago por defecto del proveedor.",
  RC8: "La factura llegó antes que la solicitud: confirma si se crea la OC retroactiva; quedará marcada en el log de control.",
  RC9: "La aprobación es anterior a la solicitud: confirma que corresponde a esta compra.",
  RC10: "Pide al solicitante corregir cantidad, valor unitario o valor total en la solicitud.",
} as const

export const SOCIEDAD = "1000"
export const ORGANIZACION_COMPRAS = "1000"
export const LARGO_DESCRIPCION_SAP = 40

export const UNIDADES_POR_ITEM: ReadonlyArray<{ patron: RegExp; unidad: "H" | "MES" }> = [
  { patron: /^horas?\b/i, unidad: "H" },
  { patron: /^(mes|meses|mensualidad)\b/i, unidad: "MES" },
]
export const UNIDAD_POR_DEFECTO = "UN"

export const CONFIRMADO_POR = "analista"
