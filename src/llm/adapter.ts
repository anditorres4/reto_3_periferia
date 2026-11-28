import type { Resultado } from "../resultado"

export type LlamadaHerramienta = {
  id: string
  nombre: string
  argumentos: unknown
}

// `nativo` guarda el contenido del asistente en el formato del proveedor para reenviarlo sin cambios;
// el ciclo del agente lo transporta pero nunca lo interpreta.
export type Mensaje =
  | { rol: "user"; contenido: string }
  | { rol: "assistant"; contenido: string | null; llamadas: LlamadaHerramienta[]; nativo?: unknown }
  | { rol: "tool"; llamadaId: string; nombre: string; contenido: string; esError: boolean }

export type DefinicionHerramienta = {
  nombre: string
  descripcion: string
  parametros: Record<string, unknown>
}

export type Tokens = { entrada: number; salida: number }

export type DesgloseEntrada = { sinCache: number; lecturaCache: number; escrituraCache: number }

export type RespuestaLlm = {
  texto: string | null
  llamadas: LlamadaHerramienta[]
  tokens: Tokens
  desgloseEntrada?: DesgloseEntrada
  motivoFin: "fin" | "herramientas" | "limite_tokens" | "rechazo" | "otro"
  nativo?: unknown
}

export type OpcionesEnvio = {
  sistema: string
  maxTokens?: number
  signal?: AbortSignal
}

export interface LlmAdapter {
  readonly proveedor: string
  readonly modelo: string
  enviar(
    mensajes: Mensaje[],
    herramientas: DefinicionHerramienta[],
    opciones: OpcionesEnvio,
  ): Promise<Resultado<RespuestaLlm>>
}
