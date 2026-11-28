import type { LlmAdapter, LlamadaHerramienta, Tokens } from "../llm/adapter"
import { mensajeDe } from "../resultado"
import type { Ctx } from "../tools/types"
import { definiciones, validarArgumentos } from "./herramientas"
import { ocultarSecretos, registrarEvento } from "./log"
import type { LlamadaVisible, Sesion } from "./sesiones"

export type DependenciasCiclo = {
  adapter: LlmAdapter | null
  directory: string
  sistema: string
  maxIteraciones: number
  maxTokensSesion: number
  ahora?: () => Date
}

export type RespuestaTurno = {
  reply: string
  toolCalls: LlamadaVisible[]
  needsConfirmation: boolean
  tokens: { turno: Tokens; sesion: Tokens; maxSesion: number }
}

type ResultadoJson = { ok: true; data: unknown } | { ok: false; error: string }

const SIN_CLAVE =
  "El backend no tiene configurada la clave del proveedor del modelo (ANTHROPIC_API_KEY), así que no puedo conversar todavía. " +
  "Las herramientas siguen disponibles sin modelo con `bun run demo.ts`."

const total = (t: Tokens): number => t.entrada + t.salida

// El botón "No crear" del front y las negativas explícitas descartan lo pendiente: crear después exige volver a confirmar.
export const declinaCreacion = (mensaje: string): boolean =>
  /^\s*(no\s+(crear|la\s+crees|las\s+crees|la\s+crear)|cancelar?)\b/i.test(mensaje)

// El front pinta validación, payload, evidencia y OC creada; el paquete no se envía porque trae el texto completo.
const CON_DATOS_VISIBLES = new Set(["oc_validar", "oc_construir_payload", "oc_generar_evidencia", "oc_crear"])

const leerResultado = (texto: string): ResultadoJson => {
  try {
    const v = JSON.parse(texto) as ResultadoJson
    return typeof v === "object" && v !== null && "ok" in v ? v : { ok: false, error: "Respuesta de herramienta inválida" }
  } catch {
    return { ok: false, error: "Respuesta de herramienta no es JSON" }
  }
}

const campo = (v: unknown, ...ruta: string[]): unknown =>
  ruta.reduce<unknown>((acc, k) => (typeof acc === "object" && acc !== null ? (acc as Record<string, unknown>)[k] : undefined), v)

const codigos = (v: unknown): string => {
  const lista = Array.isArray(v) ? v.map((h) => String(campo(h, "regla"))) : []
  return lista.length === 0 ? "—" : lista.join(", ")
}

export const resumirResultado = (nombre: string, r: ResultadoJson): string => {
  if (!r.ok) return r.error.length > 400 ? `${r.error.slice(0, 400)}…` : r.error
  const d = r.data
  switch (nombre) {
    case "oc_leer_paquete":
      return `${String(campo(d, "solicitud", "solicitud_id"))} · faltantes: ${JSON.stringify(campo(d, "faltantes"))}`
    case "oc_validar":
      return `apta: ${String(campo(d, "apta"))} · bloqueos: ${codigos(campo(d, "bloqueos"))} · confirmaciones: ${codigos(campo(d, "confirmaciones"))} · retroactiva: ${String(campo(d, "retroactiva"))}`
    case "oc_construir_payload":
      return `payload listo · trazabilidad en ${String(campo(d, "trazabilidad"))}`
    case "oc_generar_evidencia":
      return `${String(campo(d, "ruta"))} · sha256 ${String(campo(d, "sha256")).slice(0, 12)}…`
    case "oc_crear":
      return `OC ${String(campo(d, "numero_oc"))} · idempotente: ${String(campo(d, "idempotente"))} · retroactiva: ${String(campo(d, "retroactiva"))}`
    default:
      return JSON.stringify(d).slice(0, 200)
  }
}

const resumirArgumentos = (args: unknown): unknown =>
  typeof args === "object" && args !== null
    ? Object.fromEntries(
        Object.entries(args).map(([k, v]) => [k, typeof v === "object" && v !== null ? "{…}" : v]),
      )
    : args

const casoDe = (args: unknown): string | null => {
  const c = campo(args, "caso")
  return typeof c === "string" ? c : null
}

const actualizarPendientes = (sesion: Sesion, nombre: string, args: unknown, r: ResultadoJson): void => {
  const caso = casoDe(args)
  if (caso === null || !r.ok) return
  if (nombre === "oc_construir_payload") sesion.pendientes.add(caso)
  if (nombre === "oc_crear") sesion.pendientes.delete(caso)
  if (nombre === "oc_validar" && campo(r.data, "apta") === false) sesion.pendientes.delete(caso)
}

const ejecutarLlamada = async (
  l: LlamadaHerramienta,
  sesion: Sesion,
  pendientesAlInicio: ReadonlySet<string>,
  ctx: Ctx,
): Promise<string> => {
  const v = validarArgumentos(l.nombre, l.argumentos)
  if (!v.ok) return JSON.stringify({ ok: false, error: v.error })
  const caso = casoDe(v.data.args)
  if (l.nombre === "oc_crear" && campo(v.data.args, "confirmado") === true && (caso === null || !pendientesAlInicio.has(caso))) {
    return JSON.stringify({
      ok: false,
      error:
        "confirmado: true solo se acepta cuando la analista confirmó en un mensaje posterior a tu pregunta. " +
        "Muestra las confirmaciones, termina el turno preguntando y espera su respuesta.",
    })
  }
  try {
    return await v.data.h.execute(v.data.args, { ...ctx, sessionId: sesion.id })
  } catch (e) {
    return JSON.stringify({ ok: false, error: `La herramienta ${l.nombre} falló: ${mensajeDe(e)}` })
  }
}

const resumenTope = (max: number, llamadas: LlamadaVisible[]): string => {
  const hechas = llamadas.map((l) => `- ${l.nombre}: ${l.ok ? "ok" : "error"} · ${l.resumen}`).join("\n")
  return (
    `Alcancé el tope de ${max} pasos con herramientas en este turno y me detuve.\n\n` +
    `Lo que tengo:\n${hechas || "- (ninguna herramienta completada)"}\n\n` +
    "Lo que falta: completar el flujo del caso. Escribe \"continúa\" para seguir desde aquí."
  )
}

export const ejecutarTurno = async (sesion: Sesion, mensaje: string, deps: DependenciasCiclo): Promise<RespuestaTurno> => {
  const ahora = deps.ahora ?? (() => new Date())
  const ctx: Ctx = { directory: deps.directory, sessionId: sesion.id }
  const tokensTurno: Tokens = { entrada: 0, salida: 0 }
  const llamadas: LlamadaVisible[] = []
  if (declinaCreacion(mensaje)) sesion.pendientes.clear()
  const pendientesAlInicio = new Set(sesion.pendientes)
  let reply = ""
  let terminoNormal = false

  sesion.mensajes.push({ rol: "user", contenido: mensaje })
  sesion.turnos.push({ rol: "user", texto: mensaje, toolCalls: [], needsConfirmation: false, tokens: { entrada: 0, salida: 0 }, ts: ahora().toISOString() })
  await registrarEvento(deps.directory, { sessionId: sesion.id, tipo: "usuario", mensaje }, ahora())

  if (deps.adapter === null) {
    reply = SIN_CLAVE
  } else {
    const herramientas = definiciones()
    let iteracion = 0
    for (; iteracion < deps.maxIteraciones; iteracion++) {
      if (total(sesion.tokens) >= deps.maxTokensSesion) {
        reply = `Esta sesión alcanzó su tope de ${deps.maxTokensSesion} tokens. Inicia una sesión nueva para continuar.`
        break
      }
      const r = await deps.adapter.enviar(sesion.mensajes, herramientas, { sistema: deps.sistema })
      if (!r.ok) {
        await registrarEvento(deps.directory, { sessionId: sesion.id, tipo: "modelo", iteracion, error: r.error }, ahora())
        reply = `No pude obtener respuesta del modelo: ${r.error} La sesión sigue activa; puedes reenviar tu mensaje.`
        break
      }
      const { texto, tokens, motivoFin } = r.data
      tokensTurno.entrada += tokens.entrada
      tokensTurno.salida += tokens.salida
      sesion.tokens.entrada += tokens.entrada
      sesion.tokens.salida += tokens.salida
      await registrarEvento(
        deps.directory,
        {
          sessionId: sesion.id,
          tipo: "modelo",
          modelo: deps.adapter.modelo,
          iteracion,
          motivoFin,
          tokens,
          desgloseEntrada: r.data.desgloseEntrada ?? null,
          llamadas: r.data.llamadas.map((l) => l.nombre),
        },
        ahora(),
      )
      sesion.mensajes.push({ rol: "assistant", contenido: texto, llamadas: r.data.llamadas, nativo: r.data.nativo })

      if (motivoFin === "rechazo") {
        reply = "El modelo declinó responder esta solicitud. Reformúlala o procesa el caso con `bun run demo.ts`."
        break
      }
      if (r.data.llamadas.length === 0) {
        reply = texto ?? (motivoFin === "limite_tokens" ? "La respuesta del modelo se cortó por longitud. Pídeme que continúe." : "")
        terminoNormal = true
        break
      }
      for (const l of r.data.llamadas) {
        const inicio = performance.now()
        const salida = await ejecutarLlamada(l, sesion, pendientesAlInicio, ctx)
        const resultado = leerResultado(salida)
        actualizarPendientes(sesion, l.nombre, l.argumentos, resultado)
        const visible: LlamadaVisible = {
          id: l.id,
          nombre: l.nombre,
          argumentos: resumirArgumentos(l.argumentos),
          datos: resultado.ok && CON_DATOS_VISIBLES.has(l.nombre) ? resultado.data : null,
          ok: resultado.ok,
          resumen: resumirResultado(l.nombre, resultado),
          duracionMs: Math.round(performance.now() - inicio),
        }
        llamadas.push(visible)
        sesion.mensajes.push({ rol: "tool", llamadaId: l.id, nombre: l.nombre, contenido: salida, esError: !resultado.ok })
        await registrarEvento(
          deps.directory,
          { sessionId: sesion.id, tipo: "herramienta", iteracion, nombre: l.nombre, argumentos: l.argumentos, ok: visible.ok, resumen: visible.resumen, duracionMs: visible.duracionMs },
          ahora(),
        )
      }
    }
    if (iteracion >= deps.maxIteraciones) reply = resumenTope(deps.maxIteraciones, llamadas)
  }

  reply = ocultarSecretos(reply)
  const needsConfirmation = terminoNormal && sesion.pendientes.size > 0
  sesion.turnos.push({ rol: "assistant", texto: reply, toolCalls: llamadas, needsConfirmation, tokens: tokensTurno, ts: ahora().toISOString() })
  await registrarEvento(
    deps.directory,
    { sessionId: sesion.id, tipo: "respuesta", needsConfirmation, tokensTurno, tokensSesion: sesion.tokens },
    ahora(),
  )
  return {
    reply,
    toolCalls: llamadas,
    needsConfirmation,
    tokens: { turno: tokensTurno, sesion: { ...sesion.tokens }, maxSesion: deps.maxTokensSesion },
  }
}
