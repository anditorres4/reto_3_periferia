import { join } from "node:path"
import { Hono } from "hono"
import { serveStatic } from "hono/bun"
import { z } from "zod"
import { cargarSistema } from "./agent/contexto"
import { ocultarSecretos } from "./agent/log"
import { ejecutarTurno } from "./agent/loop"
import { Sesiones, vistaSesion } from "./agent/sesiones"
import { leerConfiguracion, type Configuracion } from "./config"
import type { LlmAdapter } from "./llm/adapter"
import { AnthropicAdapter } from "./llm/anthropic"
import { mensajeDe } from "./resultado"

export const DIRECTORIO_PROYECTO = join(import.meta.dir, "..")

const CuerpoChat = z.object({
  sessionId: z.string().trim().min(1).max(100),
  message: z.string().trim().min(1).max(8000),
})

export type DependenciasApp = {
  directory: string
  config: Configuracion
  adapter: LlmAdapter | null
  sesiones?: Sesiones
}

export const crearApp = (deps: DependenciasApp): Hono => {
  const sesiones = deps.sesiones ?? new Sesiones()
  const app = new Hono()

  app.onError((e, c) => c.json({ error: ocultarSecretos(`Error interno del servidor: ${mensajeDe(e)}`) }, 500))

  app.get("/api/health", (c) =>
    c.json({ ok: true, provider: deps.adapter?.proveedor ?? "sin-configurar", model: deps.config.modelo }),
  )

  app.post("/api/chat", async (c) => {
    const cuerpo = CuerpoChat.safeParse(await c.req.json().catch(() => null))
    if (!cuerpo.success) {
      return c.json({ error: "El cuerpo debe ser JSON { sessionId: string, message: string } con ambos campos no vacíos." }, 400)
    }
    const { sessionId, message } = cuerpo.data
    const respuesta = await sesiones.enSerie(sessionId, async () =>
      ejecutarTurno(sesiones.obtenerOCrear(sessionId), message, {
        adapter: deps.adapter,
        directory: deps.directory,
        sistema: await cargarSistema(deps.directory),
        maxIteraciones: deps.config.maxIteraciones,
        maxTokensSesion: deps.config.maxTokensSesion,
      }),
    )
    return c.json(respuesta)
  })

  app.get("/api/sessions/:id", (c) => {
    const s = sesiones.obtener(c.req.param("id"))
    return s ? c.json(vistaSesion(s)) : c.json({ error: "No existe esa sesión." }, 404)
  })

  app.use("/*", serveStatic({ root: join(deps.directory, "web") }))
  return app
}

export const crearAdapterDesdeEntorno = (config: Configuracion): LlmAdapter | null => {
  const clave = process.env.ANTHROPIC_API_KEY?.trim()
  return clave ? new AnthropicAdapter(config.modelo, config.timeoutLlmMs, clave) : null
}

if (import.meta.main) {
  const config = leerConfiguracion()
  const adapter = crearAdapterDesdeEntorno(config)
  const app = crearApp({ directory: DIRECTORIO_PROYECTO, config, adapter })
  Bun.serve({ port: config.puerto, fetch: app.fetch, idleTimeout: 255 })
  console.log(`Agente OC en http://localhost:${config.puerto} · modelo ${config.modelo}${adapter ? "" : " · sin ANTHROPIC_API_KEY"}`)
}
