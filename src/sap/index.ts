import type { SapAdapter } from "./adapter"
import { SapMock } from "./mock"

// Una instancia por directorio: la cola de escritura del mock solo serializa dentro de la misma instancia.
const instancias = new Map<string, SapAdapter>()

export const obtenerSap = (directory: string): SapAdapter => {
  const existente = instancias.get(directory)
  if (existente) return existente
  const nueva = new SapMock(directory)
  instancias.set(directory, nueva)
  return nueva
}
