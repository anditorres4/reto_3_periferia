import Anthropic from "@anthropic-ai/sdk"
import type {
  BetaContentBlock,
  BetaContentBlockParam,
  BetaMessage,
  MessageCreateParamsNonStreaming,
  BetaMessageParam,
  BetaTool,
  BetaToolResultBlockParam,
} from "@anthropic-ai/sdk/resources/beta/messages/messages"
import { error, exito, type Resultado } from "../resultado"
import type { DefinicionHerramienta, LlmAdapter, Mensaje, OpcionesEnvio, RespuestaLlm } from "./adapter"

const MAX_TOKENS_RESPUESTA = 16_000
const EFFORT = "medium"
const MODELOS_CON_FALLBACK = new Set([
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5",
  "claude-fable-5-2",
  "claude-fable-5-1",
])

const esListaDeBloques = (v: unknown): v is BetaContentBlockParam[] =>
  Array.isArray(v) && v.every((b) => typeof b === "object" && b !== null && "type" in b)

const contenidoAsistente = (m: Extract<Mensaje, { rol: "assistant" }>): BetaContentBlockParam[] => {
  if (esListaDeBloques(m.nativo)) return m.nativo
  return [
    ...(m.contenido ? [{ type: "text" as const, text: m.contenido }] : []),
    ...m.llamadas.map((l) => ({
      type: "tool_use" as const,
      id: l.id,
      name: l.nombre,
      input: l.argumentos,
    })),
  ]
}

export const aMensajesAnthropic = (mensajes: Mensaje[]): BetaMessageParam[] => {
  const salida: BetaMessageParam[] = []
  let resultados: BetaToolResultBlockParam[] = []
  const volcarResultados = () => {
    if (resultados.length > 0) salida.push({ role: "user", content: resultados })
    resultados = []
  }
  for (const m of mensajes) {
    if (m.rol === "tool") {
      resultados.push({ type: "tool_result", tool_use_id: m.llamadaId, content: m.contenido, is_error: m.esError })
      continue
    }
    volcarResultados()
    salida.push(
      m.rol === "user" ? { role: "user", content: m.contenido } : { role: "assistant", content: contenidoAsistente(m) },
    )
  }
  volcarResultados()
  return salida
}

const aHerramientasAnthropic = (herramientas: DefinicionHerramienta[]): BetaTool[] =>
  herramientas.map((h, i) => ({
    name: h.nombre,
    description: h.descripcion,
    input_schema: { type: "object", ...h.parametros },
    ...(i === herramientas.length - 1 ? { cache_control: { type: "ephemeral" as const } } : {}),
  }))

const MOTIVOS: Record<string, RespuestaLlm["motivoFin"]> = {
  end_turn: "fin",
  tool_use: "herramientas",
  max_tokens: "limite_tokens",
  refusal: "rechazo",
}

const aRespuesta = (r: BetaMessage): RespuestaLlm => {
  const bloques: BetaContentBlock[] = r.content
  const texto = bloques
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join("\n")
    .trim()
  const u = r.usage
  return {
    texto: texto === "" ? null : texto,
    llamadas: bloques.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, nombre: b.name, argumentos: b.input }] : [])),
    tokens: {
      entrada: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
      salida: u.output_tokens,
    },
    desgloseEntrada: {
      sinCache: u.input_tokens,
      lecturaCache: u.cache_read_input_tokens ?? 0,
      escrituraCache: u.cache_creation_input_tokens ?? 0,
    },
    motivoFin: MOTIVOS[r.stop_reason ?? ""] ?? "otro",
    nativo: bloques,
  }
}

const describirError = (e: unknown, timeoutMs: number): string => {
  if (e instanceof Anthropic.APIConnectionTimeoutError) {
    return `El modelo no respondió en ${Math.round(timeoutMs / 1000)} s. Intenta de nuevo en un momento.`
  }
  if (e instanceof Anthropic.AuthenticationError) return "El proveedor rechazó la credencial configurada en el backend."
  if (e instanceof Anthropic.RateLimitError) return "El proveedor está limitando las solicitudes. Espera unos segundos e intenta de nuevo."
  if (e instanceof Anthropic.BadRequestError) return `El proveedor rechazó la solicitud: ${e.message}`
  if (e instanceof Anthropic.APIError) return `El proveedor respondió con un error (${e.status ?? "sin estado"}). Intenta de nuevo.`
  if (e instanceof Anthropic.APIConnectionError) return "No se pudo conectar con el proveedor del modelo."
  return "Error inesperado al llamar al modelo."
}

export class AnthropicAdapter implements LlmAdapter {
  readonly proveedor = "anthropic"
  private readonly cliente: Anthropic

  constructor(
    readonly modelo: string,
    private readonly timeoutMs: number,
    apiKey: string,
  ) {
    this.cliente = new Anthropic({ apiKey, timeout: timeoutMs, maxRetries: 1 })
  }

  async enviar(
    mensajes: Mensaje[],
    herramientas: DefinicionHerramienta[],
    opciones: OpcionesEnvio,
  ): Promise<Resultado<RespuestaLlm>> {
    const fallback = MODELOS_CON_FALLBACK.has(this.modelo)
    const params: MessageCreateParamsNonStreaming = {
      model: this.modelo,
      max_tokens: opciones.maxTokens ?? MAX_TOKENS_RESPUESTA,
      system: [{ type: "text", text: opciones.sistema, cache_control: { type: "ephemeral" } }],
      messages: aMensajesAnthropic(mensajes),
      tools: aHerramientasAnthropic(herramientas),
      output_config: { effort: EFFORT },
      ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    }
    try {
      const r = await this.cliente.beta.messages.create(params, opciones.signal ? { signal: opciones.signal } : undefined)
      return exito(aRespuesta(r))
    } catch (e) {
      return error(describirError(e, this.timeoutMs))
    }
  }
}
