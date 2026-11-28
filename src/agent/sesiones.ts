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

export interface PersistenciaSesiones {
  leer(id: string): Promise<string | null>
  escribir(id: string, contenido: string): Promise<void>
  borrarTodo(): Promise<void>
}

const serializar = (s: Sesion): string => JSON.stringify({ ...s, pendientes: [...s.pendientes] })

const deserializar = (texto: string): Sesion => {
  const crudo = JSON.parse(texto) as Omit<Sesion, "pendientes"> & { pendientes: string[] }
  return { ...crudo, pendientes: new Set(crudo.pendientes) }
}

const nuevaSesion = (id: string, ahora: Date): Sesion => ({
  id,
  creada: ahora.toISOString(),
  mensajes: [],
  turnos: [],
  tokens: { entrada: 0, salida: 0 },
  pendientes: new Set(),
})

// Sin persistencia las sesiones viven en memoria; con persistencia (Redis) se leen en cada turno,
// porque otra instancia pudo haberlas actualizado.
export class Sesiones {
  private readonly memoria = new Map<string, Sesion>()
  private readonly colas = new Map<string, Promise<unknown>>()

  constructor(private readonly persistencia: PersistenciaSesiones | null = null) {}

  async limpiar(): Promise<void> {
    this.memoria.clear()
    this.colas.clear()
    await this.persistencia?.borrarTodo()
  }

  async obtener(id: string): Promise<Sesion | undefined> {
    if (this.persistencia === null) return this.memoria.get(id)
    const texto = await this.persistencia.leer(id)
    return texto === null ? undefined : deserializar(texto)
  }

  async obtenerOCrear(id: string, ahora: Date = new Date()): Promise<Sesion> {
    const existente = await this.obtener(id)
    if (existente) return existente
    const nueva = nuevaSesion(id, ahora)
    if (this.persistencia === null) this.memoria.set(id, nueva)
    return nueva
  }

  async guardar(s: Sesion): Promise<void> {
    if (this.persistencia === null) this.memoria.set(s.id, s)
    else await this.persistencia.escribir(s.id, serializar(s))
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
