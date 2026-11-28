import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { validarCon } from "../datos/carga"
import {
  LARGO_DESCRIPCION_SAP,
  ORGANIZACION_COMPRAS,
  SOCIEDAD,
  UNIDAD_POR_DEFECTO,
  UNIDADES_POR_ITEM,
} from "../knowledge/reglas"
import { error, exito, type Resultado } from "../resultado"
import { OrdenCompra, type Maestros, type Paquete, type Posicion } from "../schemas"
import { calcularEvidencia } from "./evidencia"
import { extraerPrimerItem } from "./parsers"
import { evaluarHallazgos, resolverProveedor, type Validacion } from "./reglas"

export type Fuente =
  | "solicitud"
  | "cotizacion"
  | "correo"
  | "aprobacion"
  | "constante"
  | "derivado"
  | `maestro.${"proveedores" | "centros-costo" | "indicadores-iva" | "condiciones-pago"}`

export type Traza = { campo: string; valor: unknown; fuente: Fuente; detalle?: string }

export type Derivados = Validacion["derivados"]

export type OrdenConstruida = { orden: OrdenCompra; trazas: Traza[] }

export const recortarDescripcion = (texto: string, largo = LARGO_DESCRIPCION_SAP): string => {
  const t = texto.trim()
  if (t.length <= largo) return t
  const corte = t.slice(0, largo + 1)
  const espacio = corte.lastIndexOf(" ")
  const base = espacio > 0 ? corte.slice(0, espacio) : t.slice(0, largo)
  return base.replace(/[\s,;:.-]+$/u, "")
}

export const derivarUnidad = (paquete: Paquete): { unidad: Posicion["unidad"]; item: string | null } => {
  const item = paquete.cotizacion ? extraerPrimerItem(paquete.cotizacion.texto) : null
  const regla = item === null ? undefined : UNIDADES_POR_ITEM.find((u) => u.patron.test(item))
  return { unidad: regla?.unidad ?? UNIDAD_POR_DEFECTO, item }
}

const desde = <T>(
  valorSolicitud: T | undefined,
  valorDerivado: T | undefined,
): { valor: T; fuente: "solicitud" | "derivado" } | null =>
  valorSolicitud !== undefined
    ? { valor: valorSolicitud, fuente: "solicitud" }
    : valorDerivado !== undefined
      ? { valor: valorDerivado, fuente: "derivado" }
      : null

export const construirOrden = (
  caso: string,
  paquete: Paquete,
  derivados: Derivados,
  maestros: Maestros,
  evidenciaSha256: string,
): Resultado<OrdenConstruida> => {
  const s = paquete.solicitud
  const resolucion = resolverProveedor(paquete, maestros.proveedores)
  if (resolucion.estado !== "encontrado" || !resolucion.proveedor.activo) {
    return error(`No se puede construir la OC de ${caso}: el proveedor no es válido (RC1). Revisa el resultado de oc_validar`)
  }
  const a = paquete.aprobacion
  if (a === null) return error(`No se puede construir la OC de ${caso}: no hay correo de aprobación (RC2)`)
  if (s.moneda !== "COP" && s.moneda !== "USD") {
    return error(`No se puede construir la OC de ${caso}: la moneda ${s.moneda} no está soportada (COP o USD)`)
  }
  const iva = desde(s.indicador_iva, derivados.indicador_iva)
  const pago = desde(s.condiciones_pago, derivados.condiciones_pago)
  if (iva === null) return error(`Falta el indicador de IVA de ${caso}: pasa los derivados que devolvió oc_validar`)
  if (pago === null) return error(`Faltan las condiciones de pago de ${caso}: pasa los derivados que devolvió oc_validar`)

  const p = resolucion.proveedor
  const { unidad, item } = derivarUnidad(paquete)
  const descripcion = recortarDescripcion(s.descripcion)
  const excepciones = evaluarHallazgos(paquete, maestros)
    .filter((h) => h.tipo !== "bloqueo")
    .map((h) => ({ codigo: h.regla, detalle: h.detalle, confirmado_por: null }))

  const orden = {
    referencia: { solicitud_id: s.solicitud_id, correo_id: paquete.correo.id, cotizacion_ref: paquete.cotizacion?.referencia ?? null },
    sociedad: SOCIEDAD,
    organizacion_compras: ORGANIZACION_COMPRAS,
    proveedor: { codigo_sap: p.codigo_sap, nit: p.nit, nombre: p.nombre },
    moneda: s.moneda,
    condiciones_pago: pago.valor,
    aprobador: { email: a.de, fecha_aprobacion: a.fecha, evidencia_sha256: evidenciaSha256 },
    posiciones: [
      {
        numero: 10,
        descripcion,
        cantidad: s.cantidad,
        unidad,
        precio_unitario: s.valor_unitario,
        centro_costo: s.centro_costo,
        subarea: s.subarea,
        indicador_iva: iva.valor,
      },
    ],
    excepciones,
  }

  const proveedorPor = resolucion.resuelto_por === "nit" ? `NIT ${s.proveedor_nit}` : `nombre normalizado "${s.proveedor_nombre}"`
  const trazas: Traza[] = [
    { campo: "referencia.solicitud_id", valor: s.solicitud_id, fuente: "solicitud" },
    { campo: "referencia.correo_id", valor: paquete.correo.id, fuente: "correo" },
    { campo: "referencia.cotizacion_ref", valor: orden.referencia.cotizacion_ref, fuente: "cotizacion" },
    { campo: "sociedad", valor: SOCIEDAD, fuente: "constante", detalle: "PRD 7.4" },
    { campo: "organizacion_compras", valor: ORGANIZACION_COMPRAS, fuente: "constante", detalle: "PRD 7.4" },
    ...(["codigo_sap", "nit", "nombre"] as const).map(
      (k): Traza => ({ campo: `proveedor.${k}`, valor: p[k], fuente: "maestro.proveedores", detalle: `Resuelto por ${proveedorPor}` }),
    ),
    { campo: "moneda", valor: s.moneda, fuente: "solicitud" },
    {
      campo: "condiciones_pago",
      valor: pago.valor,
      fuente: pago.fuente,
      ...(pago.fuente === "derivado" ? { detalle: "RC7: condiciones_pago_default de maestro.proveedores" } : {}),
    },
    { campo: "aprobador.email", valor: a.de, fuente: "aprobacion", detalle: "Verificado contra maestro.centros-costo (RC2)" },
    { campo: "aprobador.fecha_aprobacion", valor: a.fecha, fuente: "aprobacion" },
    { campo: "aprobador.evidencia_sha256", valor: evidenciaSha256, fuente: "derivado", detalle: "sha256 del contenido de la evidencia de aprobación" },
    { campo: "posiciones.0.numero", valor: 10, fuente: "constante", detalle: "Una posición por solicitud" },
    {
      campo: "posiciones.0.descripcion",
      valor: descripcion,
      fuente: "solicitud",
      ...(descripcion === s.descripcion ? {} : { detalle: `Recortada a ${LARGO_DESCRIPCION_SAP} caracteres. Original: "${s.descripcion}"` }),
    },
    { campo: "posiciones.0.cantidad", valor: s.cantidad, fuente: "solicitud" },
    {
      campo: "posiciones.0.unidad",
      valor: unidad,
      fuente: "derivado",
      detalle: item === null ? "Sin ítem de cotización: unidad por defecto" : `Desde el ítem de la cotización: "${item}"`,
    },
    { campo: "posiciones.0.precio_unitario", valor: s.valor_unitario, fuente: "solicitud" },
    { campo: "posiciones.0.centro_costo", valor: s.centro_costo, fuente: "solicitud" },
    { campo: "posiciones.0.subarea", valor: s.subarea, fuente: "solicitud" },
    {
      campo: "posiciones.0.indicador_iva",
      valor: iva.valor,
      fuente: iva.fuente,
      ...(iva.fuente === "derivado" ? { detalle: "RC6: indicador_iva_default de maestro.proveedores" } : {}),
    },
    ...excepciones.map((x, i): Traza => ({ campo: `excepciones.${i}`, valor: x.codigo, fuente: "derivado", detalle: "Hallazgo de oc_validar" })),
  ]

  const valida = validarCon(OrdenCompra, orden, `OrdenCompra del caso ${caso}`)
  return valida.ok ? exito({ orden: valida.data, trazas }) : valida
}

export const prepararOrden = async (
  directory: string,
  caso: string,
  paquete: Paquete,
  derivados: Derivados,
  maestros: Maestros,
): Promise<Resultado<OrdenConstruida>> => {
  const evidencia = await calcularEvidencia(directory, caso)
  if (!evidencia.ok) return evidencia
  return construirOrden(caso, paquete, derivados, maestros, evidencia.data.sha256)
}

export const escribirTrazabilidad = async (directory: string, caso: string, c: OrdenConstruida): Promise<string> => {
  const ruta = `out/${caso}/trazabilidad.json`
  await mkdir(join(directory, "out", caso), { recursive: true })
  const contenido = { caso, solicitud_id: c.orden.referencia.solicitud_id, campos: c.trazas }
  await writeFile(join(directory, ruta), `${JSON.stringify(contenido, null, 2)}\n`, "utf8")
  return ruta
}
