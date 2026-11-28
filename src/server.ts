import { join } from "node:path"
import { Hono } from "hono"
import { serveStatic } from "hono/bun"

export const DIRECTORIO_PROYECTO = join(import.meta.dir, "..")

const leerEntero = (nombre: string, porDefecto: number): number => {
  const n = Number(process.env[nombre])
  return Number.isInteger(n) && n > 0 ? n : porDefecto
}

export const configuracion = {
  puerto: leerEntero("PORT", 3000),
  proveedor: process.env.LLM_PROVIDER ?? "sin-configurar",
  modelo: process.env.LLM_MODEL ?? "sin-configurar",
  maxIteracionesTurno: leerEntero("MAX_ITERACIONES_TURNO", 25),
  maxTokensSesion: leerEntero("MAX_TOKENS_SESION", 200_000),
  timeoutLlmMs: leerEntero("LLM_TIMEOUT_MS", 60_000),
}

export const app = new Hono()

app.get("/api/health", (c) =>
  c.json({ ok: true, provider: configuracion.proveedor, model: configuracion.modelo }),
)

app.use("/*", serveStatic({ root: "./web" }))

if (import.meta.main) {
  process.chdir(DIRECTORIO_PROYECTO)
  Bun.serve({ port: configuracion.puerto, fetch: app.fetch })
  console.log(`Agente OC escuchando en http://localhost:${configuracion.puerto}`)
}
