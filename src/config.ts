const entero = (nombre: string, porDefecto: number): number => {
  const n = Number(process.env[nombre])
  return Number.isInteger(n) && n > 0 ? n : porDefecto
}

const texto = (nombre: string, porDefecto: string): string => {
  const v = process.env[nombre]?.trim()
  return v ? v : porDefecto
}

export type Configuracion = {
  puerto: number
  modelo: string
  maxIteraciones: number
  maxTokensSesion: number
  timeoutLlmMs: number
  limiteSolicitudes: number
  ventanaLimiteMs: number
  tokenReinicio: string | null
}

export const leerConfiguracion = (): Configuracion => ({
  puerto: entero("PORT", 3000),
  modelo: texto("MODEL", "claude-opus-5-5"),
  maxIteraciones: entero("MAX_ITERACIONES", 25),
  maxTokensSesion: entero("MAX_TOKENS_SESION", 3_000_000),
  timeoutLlmMs: entero("LLM_TIMEOUT_MS", 120_000),
  limiteSolicitudes: entero("LIMITE_SOLICITUDES", 30),
  ventanaLimiteMs: entero("LIMITE_VENTANA_MS", 600_000),
  tokenReinicio: process.env.REINICIAR_TOKEN?.trim() || null,
})
