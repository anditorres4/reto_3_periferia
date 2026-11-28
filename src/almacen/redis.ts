import { RedisClient } from "bun"

export const PREFIJO = "reto03:"
export const CLAVES = {
  sesion: (id: string) => `${PREFIJO}sesion:${id}`,
  contadorOc: `${PREFIJO}oc:contador`,
  orden: (solicitudId: string) => `${PREFIJO}oc:${solicitudId}`,
  control: `${PREFIJO}control`,
} as const

export const urlRedis = (): string | null => process.env.REDIS_URL?.trim() || process.env.KV_URL?.trim() || null

let compartido: RedisClient | null = null

// En Vercel cada instancia tiene su propia memoria; con Redis configurado, sesiones, OC y control se comparten.
export const clienteRedis = (): RedisClient | null => {
  const url = urlRedis()
  if (url === null) return null
  compartido ??= new RedisClient(url)
  return compartido
}

export const vaciarRedis = async (cliente: RedisClient): Promise<number> => {
  const claves = await cliente.keys(`${PREFIJO}*`)
  return claves.length === 0 ? 0 : cliente.del(...claves)
}
