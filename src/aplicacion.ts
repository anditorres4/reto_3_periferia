import { cp, mkdir, readdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { Hono } from "hono"
import { serveStatic } from "hono/bun"
import { createMiddleware } from "hono/factory"
import { z } from "zod"
import { clienteRedis, vaciarRedis } from "./almacen/redis"
import { persistenciaRedis } from "./almacen/sesiones-redis"
import { cargarSistema } from "./agent/contexto"
import { ocultarSecretos } from "./agent/log"
import { ejecutarTurno } from "./agent/loop"
import { Sesiones, vistaSesion } from "./agent/sesiones"
import type { Configuracion } from "./config"
import type { LlmAdapter } from "./llm/adapter"
import { ipDe, LimitadorPorIp } from "./limite"
import { AnthropicAdapter } from "./llm/anthropic"
import { mensajeDe } from "./resultado"
import { leerControl } from "./tools/control"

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

const DIRECTORIO_ESCRITURA_VERCEL = "/tmp/reto-03"
const CARPETAS_DE_LECTURA = ["fixtures", "agent", "src/knowledge", "web"]

// En Vercel el código desplegado es de solo lectura: se copia lo que leen las herramientas a /tmp y out/ vive ahí.
export const prepararDirectorioDeTrabajo = async (): Promise<string> => {
  if (process.env.VERCEL !== "1") return DIRECTORIO_PROYECTO
  for (const carpeta of CARPETAS_DE_LECTURA) {
    await cp(join(DIRECTORIO_PROYECTO, carpeta), join(DIRECTORIO_ESCRITURA_VERCEL, carpeta), { recursive: true, force: true })
  }
  return DIRECTORIO_ESCRITURA_VERCEL
}

export const prepararOut = async (directory: string): Promise<void> => {
  await mkdir(join(directory, "out"), { recursive: true })
}

// En el contenedor la app no es dueña de /app, así que se vacía out/ en lugar de borrar la carpeta.
export const vaciarOut = async (directory: string): Promise<void> => {
  await prepararOut(directory)
  const out = join(directory, "out")
  await Promise.all((await readdir(out)).map((n) => rm(join(out, n), { recursive: true, force: true })))
}

export const crearApp = (deps: DependenciasApp): Hono => {
  const redis = clienteRedis()
  const sesiones = deps.sesiones ?? new Sesiones(redis ? persistenciaRedis(redis) : null)
  const limitador = new LimitadorPorIp(deps.config.limiteSolicitudes, deps.config.ventanaLimiteMs)
  const app = new Hono()

  const limitar = createMiddleware(async (c, next) => {
    const d = limitador.registrar(ipDe((n) => c.req.header(n)))
    if (d.permitido) return next()
    c.header("Retry-After", String(d.reintentarEnS))
    return c.json({ error: `Demasiadas solicitudes desde esta IP. Intenta de nuevo en ${d.reintentarEnS} s.` }, 429)
  })
  app.use("/api/chat", limitar)
  app.use("/api/reiniciar", limitar)

  app.onError((e, c) => c.json({ error: ocultarSecretos(`Error interno del servidor: ${mensajeDe(e)}`) }, 500))

  app.get("/api/health", (c) =>
    c.json({
      ok: true,
      provider: deps.adapter?.proveedor ?? "sin-configurar",
      model: deps.config.modelo,
      storage: redis ? "redis" : "memoria",
    }),
  )

  app.post("/api/chat", async (c) => {
    const cuerpo = CuerpoChat.safeParse(await c.req.json().catch(() => null))
    if (!cuerpo.success) {
      return c.json({ error: "El cuerpo debe ser JSON { sessionId: string, message: string } con ambos campos no vacíos." }, 400)
    }
    const { sessionId, message } = cuerpo.data
    const respuesta = await sesiones.enSerie(sessionId, async () => {
      const sesion = await sesiones.obtenerOCrear(sessionId)
      const r = await ejecutarTurno(sesion, message, {
        adapter: deps.adapter,
        directory: deps.directory,
        sistema: await cargarSistema(deps.directory),
        maxIteraciones: deps.config.maxIteraciones,
        maxTokensSesion: deps.config.maxTokensSesion,
      })
      await sesiones.guardar(sesion)
      return r
    })
    return c.json(respuesta)
  })

  app.post("/api/reiniciar", async (c) => {
    if (deps.config.tokenReinicio !== null && c.req.header("x-reiniciar-token") !== deps.config.tokenReinicio) {
      return c.json({ error: "Falta el encabezado x-reiniciar-token o no es válido." }, 401)
    }
    await vaciarOut(deps.directory)
    await sesiones.limpiar()
    if (redis) await vaciarRedis(redis)
    return c.json({ ok: true, mensaje: "out/ quedó vacío y se cerraron las sesiones: la próxima OC será la 4500000001." })
  })

  app.get("/api/control", async (c) => c.text(await leerControl(deps.directory), 200, { "content-type": "text/csv; charset=utf-8" }))

  app.get("/api/sessions/:id", async (c) => {
    const s = await sesiones.obtener(c.req.param("id"))
    return s ? c.json(vistaSesion(s)) : c.json({ error: "No existe esa sesión." }, 404)
  })

  app.use("/*", serveStatic({ root: join(deps.directory, "web") }))
  return app
}

export const crearAdapterDesdeEntorno = (config: Configuracion): LlmAdapter | null => {
  const clave = process.env.ANTHROPIC_API_KEY?.trim()
  return clave ? new AnthropicAdapter(config.modelo, config.timeoutLlmMs, clave) : null
}
