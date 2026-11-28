import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { cp, mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { leerConfiguracion } from "../src/config"
import type { LlmAdapter, RespuestaLlm } from "../src/llm/adapter"
import { exito, type Resultado } from "../src/resultado"
import { crearAdapterDesdeEntorno, crearApp } from "../src/aplicacion"

const RAIZ = join(import.meta.dir, "..")
const CLAVE = "clave-falsa-de-prueba-que-no-debe-salir"
let dir = ""
const claveOriginal = process.env.ANTHROPIC_API_KEY

class AdapterQueFiltra implements LlmAdapter {
  readonly proveedor = "prueba"
  readonly modelo = "prueba-1"
  async enviar(): Promise<Resultado<RespuestaLlm>> {
    return exito({ texto: `eco ${CLAVE}`, llamadas: [], tokens: { entrada: 10, salida: 5 }, motivoFin: "fin" })
  }
}

beforeAll(async () => {
  process.env.ANTHROPIC_API_KEY = CLAVE
  dir = await mkdtemp(join(tmpdir(), "reto03-server-"))
  for (const d of ["fixtures", "agent", "src/knowledge", "web"]) await cp(join(RAIZ, d), join(dir, d), { recursive: true })
})

afterAll(async () => {
  if (claveOriginal === undefined) delete process.env.ANTHROPIC_API_KEY
  else process.env.ANTHROPIC_API_KEY = claveOriginal
  if (dir) await rm(dir, { recursive: true, force: true })
})

const app = () => crearApp({ directory: dir, config: leerConfiguracion(), adapter: new AdapterQueFiltra() })

const chat = (a: ReturnType<typeof crearApp>, body: unknown) =>
  a.request("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

describe("API", () => {
  test("GET /api/health devuelve proveedor y modelo sin la clave", async () => {
    const r = await app().request("/api/health")
    const texto = await r.text()
    expect(r.status).toBe(200)
    expect(JSON.parse(texto)).toEqual({ ok: true, provider: "prueba", model: leerConfiguracion().modelo, storage: "memoria" })
    expect(texto).not.toContain(CLAVE)
  })

  test("POST /api/chat responde reply, toolCalls y needsConfirmation, y nunca expone la clave", async () => {
    const a = app()
    const r = await chat(a, { sessionId: "s1", message: "hola" })
    const texto = await r.text()
    expect(r.status).toBe(200)
    const body = JSON.parse(texto) as { reply: string; toolCalls: unknown[]; needsConfirmation: boolean }
    expect(body).toMatchObject({ toolCalls: [], needsConfirmation: false })
    expect(body.reply).toBe("eco ***")
    expect(texto).not.toContain(CLAVE)
    expect(await readFile(join(dir, "out/log.jsonl"), "utf8")).not.toContain(CLAVE)

    const sesion = await a.request("/api/sessions/s1")
    const historial = (await sesion.json()) as { turnos: Array<{ rol: string }>; tokens: { entrada: number } }
    expect(historial.turnos.map((t) => t.rol)).toEqual(["user", "assistant"])
    expect(historial.tokens.entrada).toBe(10)
  })

  test("POST /api/chat con cuerpo inválido devuelve 400 legible", async () => {
    const r = await chat(app(), { sessionId: "", message: 3 })
    expect(r.status).toBe(400)
    expect(((await r.json()) as { error: string }).error).toContain("sessionId")
  })

  test("GET /api/sessions/:id inexistente devuelve 404", async () => {
    expect((await app().request("/api/sessions/nada")).status).toBe(404)
  })

  test("sirve el front en /", async () => {
    const r = await app().request("/")
    expect(r.status).toBe(200)
    expect(await r.text()).toContain("<html")
  })

  test("sin ANTHROPIC_API_KEY no se crea adaptador", () => {
    const c = process.env.ANTHROPIC_API_KEY
    delete process.env.ANTHROPIC_API_KEY
    expect(crearAdapterDesdeEntorno(leerConfiguracion())).toBeNull()
    process.env.ANTHROPIC_API_KEY = c
  })
})

describe("límite por IP y reinicio", () => {
  const conLimite = (limite: number, token: string | null = null) =>
    crearApp({
      directory: dir,
      config: { ...leerConfiguracion(), limiteSolicitudes: limite, tokenReinicio: token },
      adapter: new AdapterQueFiltra(),
    })

  test("POST /api/chat responde 429 con Retry-After al superar el límite de la IP", async () => {
    const a = conLimite(2)
    const enviar = (ip: string) =>
      a.request("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": ip },
        body: JSON.stringify({ sessionId: `lim-${ip}`, message: "hola" }),
      })
    expect((await enviar("9.9.9.9")).status).toBe(200)
    expect((await enviar("9.9.9.9")).status).toBe(200)
    const bloqueada = await enviar("9.9.9.9")
    expect(bloqueada.status).toBe(429)
    expect(bloqueada.headers.get("retry-after")).toBeTruthy()
    expect(((await bloqueada.json()) as { error: string }).error).toContain("Demasiadas solicitudes")
    expect((await enviar("8.8.8.8")).status).toBe(200)
  })

  test("POST /api/reiniciar vacía out/ y cierra las sesiones", async () => {
    const a = conLimite(30)
    await chat(a, { sessionId: "r1", message: "hola" })
    expect(await Bun.file(join(dir, "out/log.jsonl")).exists()).toBe(true)
    const r = await a.request("/api/reiniciar", { method: "POST" })
    expect(r.status).toBe(200)
    expect(await Bun.file(join(dir, "out/log.jsonl")).exists()).toBe(false)
    expect((await a.request("/api/sessions/r1")).status).toBe(404)
  })

  test("con REINICIAR_TOKEN configurado exige el encabezado", async () => {
    const a = conLimite(30, "secreto-demo")
    expect((await a.request("/api/reiniciar", { method: "POST" })).status).toBe(401)
    const ok = await a.request("/api/reiniciar", { method: "POST", headers: { "x-reiniciar-token": "secreto-demo" } })
    expect(ok.status).toBe(200)
  })
})
