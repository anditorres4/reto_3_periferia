import type { RedisClient } from "bun"
import type { PersistenciaSesiones } from "../agent/sesiones"
import { CLAVES, PREFIJO } from "./redis"

const DURACION_SESION_S = 24 * 60 * 60

export const persistenciaRedis = (redis: RedisClient): PersistenciaSesiones => ({
  leer: (id) => redis.get(CLAVES.sesion(id)),
  escribir: async (id, contenido) => {
    await redis.set(CLAVES.sesion(id), contenido, "EX", DURACION_SESION_S)
  },
  borrarTodo: async () => {
    const claves = await redis.keys(`${PREFIJO}sesion:*`)
    if (claves.length > 0) await redis.del(...claves)
  },
})
