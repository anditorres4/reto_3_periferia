import type { Resultado } from "../resultado"

export type LlamadaHerramienta = {
  id: string
  nombre: string
  argumentos: unknown
}

export type Mensaje =
  | { rol: "system"; contenido: string }
  | { rol: "user"; contenido: string }
  | { rol: "assistant"; contenido: string | null; llamadas: LlamadaHerramienta[] }
  | { rol: "tool"; llamadaId: string; nombre: string; contenido: string }

export type DefinicionHerramienta = {
  nombre: string
  descripcion: string
  parametros: Record<string, unknown>
}

export type Tokens = { entrada: number; salida: number }

export type RespuestaLlm = {
  texto: string | null
  llamadas: LlamadaHerramienta[]
  tokens: Tokens
  motivoFin: "fin" | "herramientas" | "limite_tokens" | "otro"
}

export type OpcionesEnvio = {
  maxTokens?: number
  signal?: AbortSignal
}

export interface LlmAdapter {
  readonly proveedor: string
  readonly modelo: string
  enviar(
    mensajes: Mensaje[],
    herramientas: DefinicionHerramienta[],
    opciones?: OpcionesEnvio,
  ): Promise<Resultado<RespuestaLlm>>
}
