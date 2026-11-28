export type Resultado<T> = { ok: true; data: T } | { ok: false; error: string }

export const exito = <T>(data: T): Resultado<T> => ({ ok: true, data })
export const error = <T = never>(mensaje: string): Resultado<T> => ({ ok: false, error: mensaje })

export const mensajeDe = (e: unknown): string => (e instanceof Error ? e.message : String(e))
