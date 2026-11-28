import type { z } from "zod"

export type Ctx = { directory: string; sessionId: string }

export type ArgsShape = Record<string, z.ZodType>

export type ArgsDe<S extends ArgsShape> = z.infer<z.ZodObject<S>>

export type Herramienta<S extends ArgsShape = ArgsShape> = {
  description: string
  args: S
  execute(args: ArgsDe<S>, ctx: Ctx): Promise<string>
}

export type RespuestaHerramienta<T> = { ok: true; data: T } | { ok: false; error: string }

export const ok = <T>(data: T): string => JSON.stringify({ ok: true, data } satisfies RespuestaHerramienta<T>)

export const fail = (error: string): string =>
  JSON.stringify({ ok: false, error } satisfies RespuestaHerramienta<never>)

export const herramienta = <S extends ArgsShape>(definicion: Herramienta<S>): Herramienta<S> => definicion
