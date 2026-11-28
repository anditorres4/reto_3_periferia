import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { RedisClient } from "bun"
import { cp, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Sesiones } from "../src/agent/sesiones"
import { vaciarRedis } from "../src/almacen/redis"
import { persistenciaRedis } from "../src/almacen/sesiones-redis"
import { crearApp } from "../src/aplicacion"
import { leerConfiguracion } from "../src/config"
import type { LlmAdapter, Mensaje, RespuestaLlm } from "../src/llm/adapter"
import { exito, type Resultado } from "../src/resultado"
import { SapRedis } from "../src/sap/redis"
import type { OrdenCompra } from "../src/schemas"

// Solo corre contra un Redis de pruebas explícito; nunca usa REDIS_URL para no vaciar un almacén real.
const URL_PRUEBA = process.env.REDIS_URL_PRUEBA?.trim()
const RAIZ = join(import.meta.dir, "..")

const orden = (solicitud_id: string): OrdenCompra => ({
  referencia: { solicitud_id, correo_id: "c", cotizacion_ref: null },
  sociedad: "1000",
  organizacion_compras: "1000",
  proveedor: { codigo_sap: "100234", nit: "900555111", nombre: "TecnoSuministros S.A.S." },
  moneda: "COP",
  condiciones_pago: "Z030",
  aprobador: { email: "a@b.com", fecha_aprobacion: "2026-08-21T10:02:00-05:00", evidencia_sha256: "0".repeat(64) },
  posiciones: [
    { numero: 10, descripcion: "x", cantidad: 1, unidad: "UN", precio_unitario: 1, centro_costo: "CC-1010", subarea: "Soporte", indicador_iva: "C1" },
  ],
  excepciones: [],
})

describe.skipIf(!URL_PRUEBA)("almacenamiento en Redis", () => {
  const redis = new RedisClient(URL_PRUEBA ?? "")
  let dir = ""
  const urlOriginal = process.env.REDIS_URL

  beforeAll(async () => {
    await vaciarRedis(redis)
    dir = await mkdtemp(join(tmpdir(), "reto03-redis-"))
    for (const d of ["fixtures", "agent", "src/knowledge", "web"]) await cp(join(RAIZ, d), join(dir, d), { recursive: true })
  })

  afterAll(async () => {
    await vaciarRedis(redis)
    delete process.env.ALMACEN
    if (urlOriginal === undefined) delete process.env.REDIS_URL
    else process.env.REDIS_URL = urlOriginal
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  test("SapRedis numera desde 4500000001, es idempotente y no duplica con creaciones simultáneas", async () => {
    const sap = new SapRedis(dir, redis)
    expect((await sap.crearOrden(orden("SOL-A"))).numero_oc).toBe("4500000001")
    expect((await sap.crearOrden(orden("SOL-B"))).numero_oc).toBe("4500000002")
    expect((await sap.crearOrden(orden("SOL-A"))).numero_oc).toBe("4500000001")
    const [x, y] = await Promise.all([sap.crearOrden(orden("SOL-C")), new SapRedis(dir, redis).crearOrden(orden("SOL-C"))])
    expect(x.numero_oc).toBe(y.numero_oc)
    expect(await sap.buscarOrdenPorReferencia("SOL-B")).toEqual({ numero_oc: "4500000002" })
    expect(await sap.buscarOrdenPorReferencia("SOL-Z")).toBeNull()
  })

  test("una sesión guardada por una instancia se lee igual desde otra", async () => {
    const a = new Sesiones(persistenciaRedis(redis))
    const s = await a.obtenerOCrear("compartida")
    s.turnos.push({ rol: "user", texto: "hola", toolCalls: [], needsConfirmation: false, tokens: { entrada: 0, salida: 0 }, ts: "t" })
    s.pendientes.add("sol-004")
    await a.guardar(s)
    const leida = await new Sesiones(persistenciaRedis(redis)).obtener("compartida")
    expect(leida?.turnos.map((t) => t.texto)).toEqual(["hola"])
    expect(leida?.pendientes.has("sol-004")).toBe(true)
  })

  test("el turno 1 en una instancia y el \"confirmo\" en otra crean la OC (el fallo visto en Vercel)", async () => {
    await vaciarRedis(redis)
    process.env.REDIS_URL = URL_PRUEBA
    process.env.ALMACEN = "redis"
    const ultimo = (m: Mensaje[], nombre: string): unknown => {
      const t = [...m].reverse().find((x): x is Extract<Mensaje, { rol: "tool" }> => x.rol === "tool" && x.nombre === nombre)
      return t ? (JSON.parse(t.contenido) as { data: unknown }).data : undefined
    }
    const campo = (v: unknown, k: string): unknown => (v as Record<string, unknown>)[k]
    let n = 0
    const llamar = (nombre: string, argumentos: unknown): Resultado<RespuestaLlm> =>
      exito({ texto: null, llamadas: [{ id: `t${++n}`, nombre, argumentos }], tokens: { entrada: 1, salida: 1 }, motivoFin: "herramientas" })
    const decir = (texto: string): Resultado<RespuestaLlm> => exito({ texto, llamadas: [], tokens: { entrada: 1, salida: 1 }, motivoFin: "fin" })

    // El guion decide por el estado de la conversación, no por un contador: así sirve igual en cualquier instancia.
    const adapter: LlmAdapter = {
      proveedor: "guion",
      modelo: "guion-1",
      async enviar(m) {
        const ultimoUsuario = [...m].reverse().find((x) => x.rol === "user")
        const confirma = ultimoUsuario?.rol === "user" && ultimoUsuario.contenido === "Confirmo"
        if (confirma && ultimo(m, "oc_crear") === undefined) {
          return llamar("oc_crear", { caso: "sol-004", payload: campo(ultimo(m, "oc_construir_payload"), "payload"), confirmado: true })
        }
        if (confirma) return decir("OC creada.")
        if (ultimo(m, "oc_leer_paquete") === undefined) return llamar("oc_leer_paquete", { caso: "sol-004" })
        if (ultimo(m, "oc_validar") === undefined) return llamar("oc_validar", { caso: "sol-004", paquete: ultimo(m, "oc_leer_paquete") })
        if (ultimo(m, "oc_construir_payload") === undefined) {
          return llamar("oc_construir_payload", {
            caso: "sol-004",
            paquete: ultimo(m, "oc_leer_paquete"),
            derivados: campo(ultimo(m, "oc_validar"), "derivados"),
          })
        }
        return decir("¿Confirmas?")
      },
    }
    const instancia = () => crearApp({ directory: dir, config: leerConfiguracion(), adapter })
    const chat = (app: ReturnType<typeof crearApp>, message: string) =>
      app.request("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId: "dos-instancias", message }),
      })

    const t1 = (await (await chat(instancia(), "Procesa la solicitud sol-004 y no la crees hasta que confirme")).json()) as {
      needsConfirmation: boolean
    }
    expect(t1.needsConfirmation).toBe(true)

    const otra = instancia()
    const t2 = (await (await chat(otra, "Confirmo")).json()) as { toolCalls: Array<{ nombre: string; ok: boolean; resumen: string }> }
    expect(t2.toolCalls[0]).toMatchObject({ nombre: "oc_crear", ok: true })
    expect(t2.toolCalls[0]?.resumen).toContain("OC 4500000001")

    const historial = (await (await otra.request("/api/sessions/dos-instancias")).json()) as { turnos: unknown[] }
    expect(historial.turnos).toHaveLength(4)
    const control = await (await otra.request("/api/control")).text()
    expect(control).toContain("SOL-2026-004,creada,4500000001")
    expect((await (await otra.request("/api/health")).json()) as { storage: string }).toMatchObject({ storage: "redis" })
  })
})
