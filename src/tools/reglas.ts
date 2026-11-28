import { ACCIONES, TOLERANCIA_COTIZACION, TOLERANCIA_TOTAL } from "../knowledge/reglas"
import { normalizarNombre } from "../normalizacion"
import type { CentroCosto, Maestros, Paquete, Proveedor } from "../schemas"

export type CodigoRegla = "RC1" | "RC2" | "RC3" | "RC4" | "RC5" | "RC6" | "RC7" | "RC8" | "RC9" | "RC10"

export type Hallazgo = {
  regla: CodigoRegla
  tipo: "bloqueo" | "confirmacion" | "derivado"
  detalle: string
  valores: Record<string, unknown>
}

export type ResolucionProveedor =
  | { estado: "encontrado"; proveedor: Proveedor; resuelto_por: "nit" | "nombre" }
  | { estado: "no_encontrado"; buscado: string; resuelto_por: "nit" | "nombre" }
  | { estado: "ambiguo"; buscado: string; candidatos: string[] }

export type Entrada = {
  paquete: Paquete
  maestros: Maestros
  resolucion: ResolucionProveedor
  centro: CentroCosto | null
}

export type Validacion = {
  apta: boolean
  bloqueos: Hallazgo[]
  confirmaciones: Hallazgo[]
  derivados: { indicador_iva?: string; condiciones_pago?: string }
  retroactiva: boolean
}

const EPSILON = 1e-9

const fechaLocal = (fechaHora: string): string => fechaHora.slice(0, 10)

export const resolverProveedor = (paquete: Paquete, proveedores: Proveedor[]): ResolucionProveedor => {
  const nit = paquete.solicitud.proveedor_nit
  if (nit !== undefined) {
    const p = proveedores.find((x) => x.nit === nit)
    return p
      ? { estado: "encontrado", proveedor: p, resuelto_por: "nit" }
      : { estado: "no_encontrado", buscado: nit, resuelto_por: "nit" }
  }
  const buscado = normalizarNombre(paquete.solicitud.proveedor_nombre)
  const candidatos = proveedores.filter((x) => normalizarNombre(x.nombre) === buscado)
  const [unico] = candidatos
  if (candidatos.length > 1) return { estado: "ambiguo", buscado, candidatos: candidatos.map((c) => c.codigo_sap) }
  return unico
    ? { estado: "encontrado", proveedor: unico, resuelto_por: "nombre" }
    : { estado: "no_encontrado", buscado, resuelto_por: "nombre" }
}

export const prepararEntrada = (paquete: Paquete, maestros: Maestros): Entrada => ({
  paquete,
  maestros,
  resolucion: resolverProveedor(paquete, maestros.proveedores),
  centro: maestros.centrosCosto.find((c) => c.centro_costo === paquete.solicitud.centro_costo) ?? null,
})

const proveedorValido = (e: Entrada): Proveedor | null =>
  e.resolucion.estado === "encontrado" && e.resolucion.proveedor.activo ? e.resolucion.proveedor : null

const aprobadorDelCentro = (e: Entrada) => {
  const de = e.paquete.aprobacion?.de
  return de === undefined ? undefined : e.centro?.aprobadores.find((a) => a.email === de)
}

export const rc1 = (e: Entrada): Hallazgo | null => {
  const r = e.resolucion
  const nombre = e.paquete.solicitud.proveedor_nombre
  if (r.estado === "ambiguo") {
    return {
      regla: "RC1",
      tipo: "bloqueo",
      detalle: `El nombre "${nombre}" coincide con varios proveedores del maestro. ${ACCIONES.RC1_AMBIGUO}`,
      valores: { proveedor_nombre: nombre, nombre_normalizado: r.buscado, candidatos: r.candidatos },
    }
  }
  if (r.estado === "no_encontrado") {
    const criterio = r.resuelto_por === "nit" ? `NIT ${r.buscado}` : `nombre normalizado "${r.buscado}"`
    return {
      regla: "RC1",
      tipo: "bloqueo",
      detalle: `El proveedor "${nombre}" (${criterio}) no existe en el maestro de proveedores. ${ACCIONES.RC1_NO_EXISTE}`,
      valores: { proveedor_nombre: nombre, criterio: r.resuelto_por, buscado: r.buscado },
    }
  }
  if (!r.proveedor.activo) {
    return {
      regla: "RC1",
      tipo: "bloqueo",
      detalle: `El proveedor ${r.proveedor.nombre} (código SAP ${r.proveedor.codigo_sap}) está inactivo. ${ACCIONES.RC1_INACTIVO}`,
      valores: { codigo_sap: r.proveedor.codigo_sap, nit: r.proveedor.nit, activo: false },
    }
  }
  return null
}

export const rc2 = (e: Entrada): Hallazgo | null => {
  const a = e.paquete.aprobacion
  const cc = e.paquete.solicitud.centro_costo
  if (a === null) {
    return { regla: "RC2", tipo: "bloqueo", detalle: `No hay correo de aprobación. ${ACCIONES.RC2_SIN_APROBACION}`, valores: {} }
  }
  if (!a.aprobado) {
    return {
      regla: "RC2",
      tipo: "bloqueo",
      detalle: `El correo de aprobación de ${a.de} no contiene "Aprobado". ${ACCIONES.RC2_NO_APROBADO}`,
      valores: { aprobador: a.de },
    }
  }
  if (e.centro === null || aprobadorDelCentro(e) !== undefined) return null
  const topeMaximo = Math.max(...e.centro.aprobadores.map((x) => x.tope))
  return {
    regla: "RC2",
    tipo: "bloqueo",
    detalle:
      `${a.de} no es aprobador del centro de costo ${cc}. ` +
      `Aprobadores de ${cc}: ${e.centro.aprobadores.map((x) => x.email).join(", ")} (tope máximo ${topeMaximo}). ` +
      ACCIONES.RC2_NO_AUTORIZADO,
    valores: {
      aprobador: a.de,
      centro_costo: cc,
      aprobadores_centro: e.centro.aprobadores.map((x) => ({ email: x.email, tope: x.tope })),
      tope_maximo_centro: topeMaximo,
    },
  }
}

export const rc3 = (e: Entrada): Hallazgo | null => {
  const aprobador = aprobadorDelCentro(e)
  const valor = e.paquete.solicitud.valor_total
  if (aprobador === undefined || e.paquete.aprobacion?.aprobado !== true || valor <= aprobador.tope) return null
  return {
    regla: "RC3",
    tipo: "bloqueo",
    detalle:
      `El valor total ${valor} supera el tope de ${aprobador.email} en ${e.paquete.solicitud.centro_costo} (${aprobador.tope}). ` +
      ACCIONES.RC3,
    valores: { valor_total: valor, aprobador: aprobador.email, tope: aprobador.tope },
  }
}

export const rc4 = (e: Entrada): Hallazgo | null => {
  const { centro_costo, subarea } = e.paquete.solicitud
  if (e.centro === null) {
    return {
      regla: "RC4",
      tipo: "bloqueo",
      detalle: `El centro de costo ${centro_costo} no existe en el maestro. ${ACCIONES.RC4}`,
      valores: { centro_costo, subarea },
    }
  }
  if (e.centro.subareas.includes(subarea)) return null
  return {
    regla: "RC4",
    tipo: "bloqueo",
    detalle: `La subárea "${subarea}" no pertenece a ${centro_costo} (${e.centro.subareas.join(", ")}). ${ACCIONES.RC4}`,
    valores: { centro_costo, subarea, subareas_validas: e.centro.subareas },
  }
}

export const rc5 = (e: Entrada): Hallazgo | null => {
  const s = e.paquete.solicitud
  const c = e.paquete.cotizacion
  if (c === null) {
    return {
      regla: "RC5",
      tipo: "confirmacion",
      detalle: `No hay cotización para comparar con la solicitud (${s.moneda} ${s.valor_total}). ${ACCIONES.RC5_SIN_COTIZACION}`,
      valores: { solicitud: s.valor_total, cotizacion: null },
    }
  }
  if (c.moneda !== s.moneda) {
    return {
      regla: "RC5",
      tipo: "confirmacion",
      detalle: `La cotización está en ${c.moneda} y la solicitud en ${s.moneda}; no se pueden comparar. ${ACCIONES.RC5}`,
      valores: { solicitud: s.valor_total, cotizacion: c.total, moneda_solicitud: s.moneda, moneda_cotizacion: c.moneda },
    }
  }
  const diferencia = Math.abs(c.total - s.valor_total)
  if (diferencia <= TOLERANCIA_COTIZACION * s.valor_total + EPSILON) return null
  const diferenciaPct = s.valor_total === 0 ? null : Math.round((diferencia / s.valor_total) * 10000) / 100
  return {
    regla: "RC5",
    tipo: "confirmacion",
    detalle:
      `La cotización (${c.moneda} ${c.total}) difiere de la solicitud (${s.moneda} ${s.valor_total}) en ${diferencia}` +
      `${diferenciaPct === null ? "" : ` (${diferenciaPct} %)`}, por encima del ${TOLERANCIA_COTIZACION * 100} % permitido. ${ACCIONES.RC5}`,
    valores: { solicitud: s.valor_total, cotizacion: c.total, diferencia, diferencia_pct: diferenciaPct },
  }
}

export const rc6 = (e: Entrada): Hallazgo | null => {
  const p = proveedorValido(e)
  if (e.paquete.solicitud.indicador_iva !== undefined || p === null) return null
  const iva = e.maestros.indicadoresIva.find((x) => x.codigo === p.indicador_iva_default)
  return {
    regla: "RC6",
    tipo: "confirmacion",
    detalle:
      `La solicitud no trae indicador de IVA; se toma ${p.indicador_iva_default}` +
      `${iva ? ` (${iva.descripcion})` : ""} del proveedor ${p.nombre} (${p.codigo_sap}). ${ACCIONES.RC6}`,
    valores: { indicador_iva: p.indicador_iva_default, descripcion: iva?.descripcion ?? null, fuente: "maestro.proveedores" },
  }
}

export const rc7 = (e: Entrada): Hallazgo | null => {
  const p = proveedorValido(e)
  if (e.paquete.solicitud.condiciones_pago !== undefined || p === null) return null
  const cond = e.maestros.condicionesPago.find((x) => x.codigo === p.condiciones_pago_default)
  return {
    regla: "RC7",
    tipo: "derivado",
    detalle:
      `La solicitud no trae condiciones de pago; se toman ${p.condiciones_pago_default}` +
      `${cond ? ` (${cond.descripcion})` : ""} del proveedor ${p.nombre} (${p.codigo_sap}). ${ACCIONES.RC7}`,
    valores: { condiciones_pago: p.condiciones_pago_default, descripcion: cond?.descripcion ?? null, fuente: "maestro.proveedores" },
  }
}

export const rc8 = (e: Entrada): Hallazgo | null => {
  const f = e.paquete.factura
  const fechaSolicitud = e.paquete.solicitud.fecha_solicitud
  if (f === null || f.fecha >= fechaSolicitud) return null
  return {
    regla: "RC8",
    tipo: "confirmacion",
    detalle: `La factura ${f.numero} es del ${f.fecha}, anterior a la solicitud del ${fechaSolicitud}. ${ACCIONES.RC8}`,
    valores: { factura: f.numero, fecha_factura: f.fecha, fecha_solicitud: fechaSolicitud, retroactiva: true },
  }
}

export const rc9 = (e: Entrada): Hallazgo | null => {
  const a = e.paquete.aprobacion
  const fechaSolicitud = e.paquete.solicitud.fecha_solicitud
  if (a === null || fechaLocal(a.fecha) >= fechaSolicitud) return null
  return {
    regla: "RC9",
    tipo: "confirmacion",
    detalle: `La aprobación es del ${fechaLocal(a.fecha)}, anterior a la solicitud del ${fechaSolicitud}. ${ACCIONES.RC9}`,
    valores: { fecha_aprobacion: a.fecha, fecha_solicitud: fechaSolicitud },
  }
}

export const rc10 = (e: Entrada): Hallazgo | null => {
  const { cantidad, valor_unitario, valor_total } = e.paquete.solicitud
  const calculado = cantidad * valor_unitario
  const diferencia = Math.abs(calculado - valor_total)
  if (diferencia <= TOLERANCIA_TOTAL + EPSILON) return null
  return {
    regla: "RC10",
    tipo: "bloqueo",
    detalle:
      `Cantidad × valor unitario (${cantidad} × ${valor_unitario} = ${calculado}) no coincide con el valor total ${valor_total}. ` +
      ACCIONES.RC10,
    valores: { cantidad, valor_unitario, calculado, valor_total, diferencia },
  }
}

export const REGLAS = [rc1, rc2, rc3, rc4, rc5, rc6, rc7, rc8, rc9, rc10] as const

export const evaluarHallazgos = (paquete: Paquete, maestros: Maestros): Hallazgo[] => {
  const e = prepararEntrada(paquete, maestros)
  return REGLAS.map((r) => r(e)).filter((h): h is Hallazgo => h !== null)
}

export const evaluarReglas = (paquete: Paquete, maestros: Maestros): Validacion => {
  const hallazgos = evaluarHallazgos(paquete, maestros)
  const bloqueos = hallazgos.filter((h) => h.tipo === "bloqueo")
  const derivado = (regla: CodigoRegla, campo: "indicador_iva" | "condiciones_pago") => {
    const v = hallazgos.find((h) => h.regla === regla)?.valores[campo]
    return typeof v === "string" ? { [campo]: v } : {}
  }
  return {
    apta: bloqueos.length === 0,
    bloqueos,
    confirmaciones: hallazgos.filter((h) => h.tipo === "confirmacion"),
    derivados: { ...derivado("RC6", "indicador_iva"), ...derivado("RC7", "condiciones_pago") },
    retroactiva: hallazgos.some((h) => h.regla === "RC8"),
  }
}
