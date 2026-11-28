import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { cp, mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { definiciones } from "../src/agent/herramientas"
import { declinaCreacion, ejecutarTurno, type DependenciasCiclo } from "../src/agent/loop"
import { Sesiones } from "../src/agent/sesiones"
import type { LlmAdapter, LlamadaHerramienta, Mensaje, RespuestaLlm } from "../src/llm/adapter"
import { aMensajesAnthropic } from "../src/llm/anthropic"
import { error, exito, type Resultado } from "../src/resultado"

const RAIZ = join(import.meta.dir, "..")
let dir = ""

type Paso = (mensajes: Mensaje[]) => Resultado<RespuestaLlm>

class AdapterGuion implements LlmAdapter {
  readonly proveedor = "guion"
  readonly modelo = "guion-1"
  llamadas = 0
  constructor(private readonly pasos: Paso[]) {}
  async enviar(mensajes: Mensaje[]): Promise<Resultado<RespuestaLlm>> {
    const paso = this.pasos[this.llamadas++]
    return paso ? paso(mensajes) : error("guion agotado")
  }
}

let n = 0
const llamar = (nombre: string, argumentos: unknown): Resultado<RespuestaLlm> => {
  const llamada: LlamadaHerramienta = { id: `t${++n}`, nombre, argumentos }
  return exito({ texto: null, llamadas: [llamada], tokens: { entrada: 1000, salida: 50 }, motivoFin: "herramientas" })
}
const decir = (texto: string): Resultado<RespuestaLlm> =>
  exito({ texto, llamadas: [], tokens: { entrada: 1200, salida: 300 }, motivoFin: "fin" })

const ultimoResultado = (mensajes: Mensaje[], nombre: string): unknown => {
  const m = [...mensajes].reverse().find((x): x is Extract<Mensaje, { rol: "tool" }> => x.rol === "tool" && x.nombre === nombre)
  if (!m) throw new Error(`sin resultado de ${nombre}`)
  return (JSON.parse(m.contenido) as { data: unknown }).data
}
const de = (v: unknown, k: string): unknown => (v as Record<string, unknown>)[k]

const deps = (adapter: LlmAdapter | null, extra: Partial<DependenciasCiclo> = {}): DependenciasCiclo => ({
  adapter,
  directory: dir,
  sistema: "test",
  maxIteraciones: 25,
  maxTokensSesion: 1_000_000,
  ...extra,
})

const guionSol004: Paso[] = [
  () => llamar("oc_leer_paquete", { caso: "sol-004" }),
  (m) => llamar("oc_validar", { caso: "sol-004", paquete: ultimoResultado(m, "oc_leer_paquete") }),
  (m) =>
    llamar("oc_construir_payload", {
      caso: "sol-004",
      paquete: ultimoResultado(m, "oc_leer_paquete"),
      derivados: de(ultimoResultado(m, "oc_validar"), "derivados"),
    }),
  () => llamar("oc_generar_evidencia", { caso: "sol-004" }),
  () => decir("| Proveedor | Cloud Andina |\nRC5: 25.000.000 vs 26.500.000. ¿Confirmas que cree la OC?"),
  (m) => llamar("oc_crear", { caso: "sol-004", payload: de(ultimoResultado(m, "oc_construir_payload"), "payload"), confirmado: true }),
  () => decir("OC 4500000001 creada."),
]

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "reto03-agente-"))
  await cp(join(RAIZ, "fixtures"), join(dir, "fixtures"), { recursive: true })
})

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
})

describe("ciclo del agente", () => {
  test("sol-004: pide confirmación (CA3) y crea solo tras \"confirmo\"", async () => {
    const sesiones = new Sesiones()
    const s = await sesiones.obtenerOCrear("s-004")
    const adapter = new AdapterGuion(guionSol004)

    const t1 = await ejecutarTurno(s, "Procesa sol-004 y no la crees hasta que confirme", deps(adapter))
    expect(t1.needsConfirmation).toBe(true)
    expect(t1.toolCalls.map((c) => c.nombre)).toEqual(["oc_leer_paquete", "oc_validar", "oc_construir_payload", "oc_generar_evidencia"])
    expect(t1.toolCalls.every((c) => c.ok)).toBe(true)
    expect(t1.toolCalls[1]?.resumen).toContain("confirmaciones: RC5")
    expect(t1.toolCalls[1]?.argumentos).toEqual({ caso: "sol-004", paquete: "{…}" })
    expect(t1.tokens.turno).toEqual({ entrada: 5200, salida: 500 })

    const t2 = await ejecutarTurno(s, "confirmo", deps(adapter))
    expect(t2.needsConfirmation).toBe(false)
    expect(t2.toolCalls[0]).toMatchObject({ nombre: "oc_crear", ok: true })
    expect(t2.toolCalls[0]?.resumen).toContain("OC 4500000001")
    expect(t2.tokens.sesion).toEqual({ entrada: 7400, salida: 850 })
    expect(s.turnos.map((x) => x.rol)).toEqual(["user", "assistant", "user", "assistant"])

    const log = (await readFile(join(dir, "out/log.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>)
    const herramientas = log.filter((e) => e.tipo === "herramienta").map((e) => e.nombre)
    expect(herramientas).toEqual(["oc_leer_paquete", "oc_validar", "oc_construir_payload", "oc_generar_evidencia", "oc_crear"])
    expect(log.filter((e) => e.tipo === "modelo").every((e) => typeof e.tokens === "object")).toBe(true)
  })

  test("\"No crear\" descarta la confirmación pendiente y un \"confirmo\" posterior no crea sin volver a confirmar", async () => {
    const s = await new Sesiones().obtenerOCrear("s-no-crear")
    const adapter = new AdapterGuion([
      ...guionSol004.slice(0, 5),
      () => decir("De acuerdo, no la creo."),
      (m) => llamar("oc_crear", { caso: "sol-004", payload: de(ultimoResultado(m, "oc_construir_payload"), "payload"), confirmado: true }),
      () => decir("Para crearla, primero la vuelvo a preparar."),
    ])
    expect((await ejecutarTurno(s, "Procesa sol-004 y no la crees hasta que confirme", deps(adapter))).needsConfirmation).toBe(true)
    const t2 = await ejecutarTurno(s, "No crear", deps(adapter))
    expect(t2.needsConfirmation).toBe(false)
    expect(s.pendientes.size).toBe(0)
    const t3 = await ejecutarTurno(s, "Confirmo", deps(adapter))
    expect(t3.toolCalls[0]).toMatchObject({ nombre: "oc_crear", ok: false })
    expect(t3.toolCalls[0]?.resumen).toContain("confirmado: true solo se acepta")
  })

  test.each([
    ["No crear", true],
    ["no la crees todavía", true],
    ["Cancelar", true],
    ["Confirmo", false],
    ["Procesa la solicitud sol-004 y no la crees hasta que confirme", false],
  ])("declinaCreacion(%p) = %p", (mensaje, esperado) => {
    expect(declinaCreacion(mensaje)).toBe(esperado)
  })

  test("el modelo no puede confirmar en el mismo turno en que aparecen las confirmaciones", async () => {
    const s = await new Sesiones().obtenerOCrear("s-auto")
    const guion: Paso[] = [
      ...guionSol004.slice(0, 4).map((p): Paso => (m) => {
        const r = p(m)
        if (r.ok) for (const l of r.data.llamadas) l.argumentos = JSON.parse(JSON.stringify(l.argumentos).replaceAll("sol-004", "sol-006"))
        return r
      }),
      (m) => llamar("oc_crear", { caso: "sol-006", payload: de(ultimoResultado(m, "oc_construir_payload"), "payload"), confirmado: true }),
      () => decir("¿Confirmas?"),
    ]
    const t = await ejecutarTurno(s, "procesa sol-006", deps(new AdapterGuion(guion)))
    const crear = t.toolCalls.find((c) => c.nombre === "oc_crear")
    expect(crear?.ok).toBe(false)
    expect(crear?.resumen).toContain("confirmado: true solo se acepta")
    expect(t.needsConfirmation).toBe(true)
  })

  test("argumentos inválidos vuelven al modelo como error y el ciclo sigue", async () => {
    const s = await new Sesiones().obtenerOCrear("s-args")
    let visto = ""
    const t = await ejecutarTurno(
      s,
      "procesa",
      deps(
        new AdapterGuion([
          () => llamar("oc_leer_paquete", { caso: 4 }),
          (m) => {
            const r = m.at(-1)
            visto = r?.rol === "tool" ? r.contenido : ""
            return decir("Corrijo.")
          },
        ]),
      ),
    )
    expect(t.toolCalls[0]?.ok).toBe(false)
    expect(visto).toContain("Argumentos de oc_leer_paquete")
    expect(visto).toContain("caso")
    expect(t.reply).toBe("Corrijo.")
  })

  test("herramienta inexistente devuelve error legible", async () => {
    const s = await new Sesiones().obtenerOCrear("s-nada")
    const t = await ejecutarTurno(s, "x", deps(new AdapterGuion([() => llamar("oc_borrar_todo", {}), () => decir("ok")])))
    expect(t.toolCalls[0]?.resumen).toContain("no existe")
  })

  test("CA1: al alcanzar el tope de iteraciones responde con lo que tiene y lo que falta", async () => {
    const s = await new Sesiones().obtenerOCrear("s-tope")
    const siempre: Paso = () => llamar("oc_leer_paquete", { caso: "sol-001" })
    const t = await ejecutarTurno(s, "procesa", deps(new AdapterGuion([siempre, siempre, siempre, siempre]), { maxIteraciones: 3 }))
    expect(t.reply).toContain("tope de 3 pasos")
    expect(t.reply).toContain("Lo que tengo")
    expect(t.reply).toContain("Lo que falta")
    expect(t.toolCalls).toHaveLength(3)
    expect(t.needsConfirmation).toBe(false)
  })

  test("tope de tokens por sesión", async () => {
    const s = await new Sesiones().obtenerOCrear("s-tokens")
    const siempre: Paso = () => llamar("oc_leer_paquete", { caso: "sol-001" })
    const t = await ejecutarTurno(s, "procesa", deps(new AdapterGuion([siempre, siempre, siempre]), { maxTokensSesion: 1000 }))
    expect(t.reply).toContain("tope de 1000 tokens")
    expect(t.toolCalls).toHaveLength(1)
  })

  test("CA5: un error del proveedor se informa en claro y la sesión sigue", async () => {
    const s = await new Sesiones().obtenerOCrear("s-error")
    const adapter = new AdapterGuion([() => error("El modelo no respondió en 120 s."), () => decir("Hola de nuevo.")])
    const t1 = await ejecutarTurno(s, "hola", deps(adapter))
    expect(t1.reply).toContain("El modelo no respondió en 120 s.")
    expect(t1.reply).toContain("La sesión sigue activa")
    const t2 = await ejecutarTurno(s, "hola otra vez", deps(adapter))
    expect(t2.reply).toBe("Hola de nuevo.")
  })

  test("sin clave del proveedor responde con un mensaje claro", async () => {
    const t = await ejecutarTurno(await new Sesiones().obtenerOCrear("s-sin"), "hola", deps(null))
    expect(t.reply).toContain("ANTHROPIC_API_KEY")
  })
})

describe("definiciones de herramientas", () => {
  test("expone las 5 herramientas con nombre <archivo>_<export> y JSON Schema de objeto", () => {
    const d = definiciones()
    expect(d.map((x) => x.nombre).sort()).toEqual(["oc_construir_payload", "oc_crear", "oc_generar_evidencia", "oc_leer_paquete", "oc_validar"])
    for (const x of d) {
      expect(x.parametros.type).toBe("object")
      expect(x.parametros.$schema).toBeUndefined()
      expect(x.descripcion.length).toBeGreaterThan(20)
    }
  })

  test("cada argumento tiene descripción (.describe())", () => {
    for (const x of definiciones()) {
      const props = x.parametros.properties as Record<string, { description?: string }>
      for (const [k, v] of Object.entries(props)) expect(`${x.nombre}.${k}: ${v.description ?? ""}`).not.toEndWith(": ")
    }
  })
})

describe("traducción de mensajes a Anthropic", () => {
  test("agrupa resultados consecutivos en un solo mensaje user y reenvía el contenido nativo", () => {
    const nativo = [{ type: "thinking", thinking: "", signature: "x" }, { type: "tool_use", id: "a", name: "oc_validar", input: {} }]
    const r = aMensajesAnthropic([
      { rol: "user", contenido: "hola" },
      { rol: "assistant", contenido: null, llamadas: [], nativo },
      { rol: "tool", llamadaId: "a", nombre: "oc_validar", contenido: "{}", esError: false },
      { rol: "tool", llamadaId: "b", nombre: "oc_crear", contenido: "{}", esError: true },
      { rol: "user", contenido: "confirmo" },
    ])
    expect(r.map((m) => m.role)).toEqual(["user", "assistant", "user", "user"])
    expect(Object.is(r[1]?.content, nativo)).toBe(true)
    expect(r[2]?.content).toEqual([
      { type: "tool_result", tool_use_id: "a", content: "{}", is_error: false },
      { type: "tool_result", tool_use_id: "b", content: "{}", is_error: true },
    ])
  })
})
