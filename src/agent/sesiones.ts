import type { Mensaje, Tokens } from "../llm/adapter"

export type LlamadaVisible = {
  id: string
  nombre: string
  argumentos: unknown
  datos: unknown
  ok: boolean
  resumen: string
  duracionMs: number
}

export type Turno = {
  rol: "user" | "assistant"
  texto: string
  toolCalls: LlamadaVisible[]
  needsConfirmation: boolean
  tokens: Tokens
  ts: string
}

export type Sesion = {
  id: string
  creada: string
  mensajes: Mensaje[]
  turnos: Turno[]
  tokens: Tokens
  pendientes: Set<string>
}

export class Sesiones {
  private readonly sesiones = new Map<string, Sesion>()
  private readonly colas = new Map<string, Promise<unknown>>()

  limpiar(): void {
    this.sesiones.clear()
    this.colas.clear()
  }

  obtener(id: string): Sesion | undefined {
    return this.sesiones.get(id)
  }

  obtenerOCrear(id: string, ahora: Date = new Date()): Sesion {
    const existente = this.sesiones.get(id)
    if (existente) return existente
    const nueva: Sesion = {
      id,
      creada: ahora.toISOString(),
      mensajes: [],
      turnos: [],
      tokens: { entrada: 0, salida: 0 },
      pendientes: new Set(),
    }
    this.sesiones.set(id, nueva)
    return nueva
  }

  // Dos mensajes simultáneos de la misma sesión intercalarían su historial; se atienden en orden.
  enSerie<T>(id: string, tarea: () => Promise<T>): Promise<T> {
    const previa = this.colas.get(id) ?? Promise.resolve()
    const siguiente = previa.then(tarea, tarea)
    this.colas.set(
      id,
      siguiente.catch(() => undefined),
    )
    return siguiente
  }
}

export const vistaSesion = (s: Sesion) => ({
  id: s.id,
  creada: s.creada,
  tokens: s.tokens,
  pendientesConfirmacion: [...s.pendientes],
  turnos: s.turnos,
})
