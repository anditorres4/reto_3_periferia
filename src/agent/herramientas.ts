import { z } from "zod"
import { formatearErrorZod } from "../datos/carga"
import type { DefinicionHerramienta } from "../llm/adapter"
import { error, exito, type Resultado } from "../resultado"
import * as oc from "../tools/oc"
import type { ArgsDe, ArgsShape, Herramienta } from "../tools/types"

const MODULOS: Record<string, Record<string, Herramienta>> = { oc }

export const REGISTRO: ReadonlyMap<string, Herramienta> = new Map(
  Object.entries(MODULOS).flatMap(([archivo, exportaciones]) =>
    Object.entries(exportaciones).map(([nombre, h]): [string, Herramienta] => [`${archivo}_${nombre}`, h]),
  ),
)

export const esquemaJson = (h: Herramienta): Record<string, unknown> => {
  const { $schema: _, ...esquema } = z.toJSONSchema(z.object(h.args), { io: "input", unrepresentable: "any" })
  return esquema
}

export const definiciones = (): DefinicionHerramienta[] =>
  [...REGISTRO.entries()].map(([nombre, h]) => ({ nombre, descripcion: h.description, parametros: esquemaJson(h) }))

export const validarArgumentos = (nombre: string, argumentos: unknown): Resultado<{ h: Herramienta; args: ArgsDe<ArgsShape> }> => {
  const h = REGISTRO.get(nombre)
  if (!h) return error(`La herramienta ${nombre} no existe. Herramientas disponibles: ${[...REGISTRO.keys()].join(", ")}`)
  const r = z.object(h.args).safeParse(argumentos)
  return r.success
    ? exito({ h, args: r.data })
    : error(`${formatearErrorZod(`Argumentos de ${nombre}`, r.error)}. Corrige los argumentos y vuelve a llamar.`)
}
