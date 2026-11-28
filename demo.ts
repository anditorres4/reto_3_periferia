import { readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import type { OrdenCompra, Paquete } from "./src/schemas"
import { RUTA_CONTROL } from "./src/tools/control"
import type { OcCreada } from "./src/tools/crear"
import type { EvidenciaEscrita } from "./src/tools/evidencia"
import { construir_payload, crear, generar_evidencia, leer_paquete, validar } from "./src/tools/oc"
import type { Hallazgo, Validacion } from "./src/tools/reglas"
import esperados from "./tests/esperados.json"

const directory = import.meta.dir
const ctx = { directory, sessionId: "demo" }
const CASOS = ["sol-001", "sol-002", "sol-003", "sol-004", "sol-005", "sol-006"] as const
type Caso = (typeof CASOS)[number]

type Respuesta<T> = { ok: true; data: T } | { ok: false; error: string }
type Paso = { caso: string; confirmado: boolean; resultado: string; numero_oc: string | null; idempotente?: boolean }

const parse = <T>(s: string): Respuesta<T> => JSON.parse(s) as Respuesta<T>
const diferencias: string[] = []
const pasos: Paso[] = []

const comparar = (contexto: string, obtenido: unknown, esperado: unknown): void => {
  if (!Bun.deepEquals(obtenido, esperado)) {
    diferencias.push(`${contexto}: obtenido ${JSON.stringify(obtenido)}, esperado ${JSON.stringify(esperado)}`)
  }
}

const subconjunto = (obtenido: object | null, esperado: object): Record<string, unknown> | null =>
  obtenido === null
    ? null
    : Object.fromEntries(Object.keys(esperado).map((k) => [k, (obtenido as Record<string, unknown>)[k]]))

const codigos = (hs: Hallazgo[]): string[] => hs.map((h) => h.regla).sort()
const lista = (hs: Hallazgo[]): string => (hs.length === 0 ? "—" : hs.map((h) => h.regla).join(", "))
const sangrar = (texto: string): string => `      ${texto}`

const leerOut = (relativa: string): Promise<string> => readFile(join(directory, relativa), "utf8").catch(() => "")

const ultimaFilaControl = async (): Promise<string[]> => {
  const filas = (await leerOut(RUTA_CONTROL)).trim().split("\n")
  return (filas[filas.length - 1] ?? "").split(",")
}

const intentarCrear = async (caso: Caso, payload: OrdenCompra | null, confirmado: boolean): Promise<void> => {
  // Un caso bloqueado no tiene payload; se envía igual para que oc_crear registre el intento en control.csv.
  const enviado = payload as OrdenCompra
  const r = parse<OcCreada>(await crear.execute({ caso, payload: enviado, ...(confirmado ? { confirmado: true } : {}) }, ctx))
  const [, resultado = "?", numero = ""] = await ultimaFilaControl()
  pasos.push({
    caso,
    confirmado,
    resultado,
    numero_oc: numero === "" ? null : numero,
    ...(r.ok ? { idempotente: r.data.idempotente } : {}),
  })
  const etiqueta = confirmado ? "oc_crear (confirmado: true)" : "oc_crear"
  if (r.ok) {
    console.log(`  → ${etiqueta}: ${resultado} · OC ${r.data.numero_oc} · idempotente: ${r.data.idempotente}`)
  } else {
    console.log(`  → ${etiqueta}: ${resultado}`)
    console.log(sangrar(`motivo: ${r.error}`))
  }
}

const compararPaquete = (caso: Caso, p: Paquete): void => {
  const e = esperados.casos[caso].paquete
  comparar(`${caso} paquete.cotizacion`, subconjunto(p.cotizacion, e.cotizacion), e.cotizacion)
  comparar(
    `${caso} paquete.aprobacion`,
    p.aprobacion && { de: p.aprobacion.de, fecha: p.aprobacion.fecha.slice(0, 10), aprobado: p.aprobacion.aprobado },
    e.aprobacion,
  )
  comparar(`${caso} paquete.factura`, p.factura, e.factura)
}

const compararValidacion = (caso: Caso, v: Validacion): void => {
  const e = esperados.casos[caso].validacion
  comparar(`${caso} apta`, v.apta, e.apta)
  comparar(`${caso} bloqueos`, codigos(v.bloqueos), [...e.bloqueos].sort())
  comparar(`${caso} confirmaciones`, codigos(v.confirmaciones), [...e.confirmaciones].sort())
  comparar(`${caso} derivados`, v.derivados, e.derivados)
  comparar(`${caso} retroactiva`, v.retroactiva, e.retroactiva)
  if ("confirmacion_valores" in e) {
    const rc5 = v.confirmaciones.find((h) => h.regla === "RC5")?.valores ?? null
    comparar(`${caso} RC5 valores`, subconjunto(rc5, e.confirmacion_valores.RC5), e.confirmacion_valores.RC5)
  }
}

const compararPayload = (caso: Caso, payload: OrdenCompra | null): void => {
  const e = esperados.casos[caso].payload
  if (e === null || payload === null) {
    comparar(`${caso} payload construido`, payload !== null, e !== null)
    return
  }
  comparar(`${caso} payload.proveedor`, payload.proveedor, e.proveedor)
  comparar(`${caso} payload.moneda`, payload.moneda, e.moneda)
  comparar(`${caso} payload.condiciones_pago`, payload.condiciones_pago, e.condiciones_pago)
  comparar(`${caso} payload.aprobador.email`, payload.aprobador.email, e.aprobador_email)
  comparar(
    `${caso} payload.posiciones`,
    payload.posiciones.map((p, i) => subconjunto(p, e.posiciones[i] ?? {})),
    e.posiciones,
  )
  comparar(`${caso} payload.excepciones`, payload.excepciones.map((x) => x.codigo), e.excepciones)
  const descripcion = payload.posiciones[0]?.descripcion ?? ""
  if (descripcion.length > 40) diferencias.push(`${caso} descripción de ${descripcion.length} caracteres (máx. 40)`)
}

const procesar = async (caso: Caso): Promise<OrdenCompra | null> => {
  console.log(`\n═══ ${caso} ═══`)
  const paquete = parse<Paquete>(await leer_paquete.execute({ caso }, ctx))
  if (!paquete.ok) {
    diferencias.push(`${caso} oc_leer_paquete falló: ${paquete.error}`)
    console.log(`  oc_leer_paquete: error · ${paquete.error}`)
    return null
  }
  const p = paquete.data
  compararPaquete(caso, p)
  console.log(`  ${p.solicitud.solicitud_id} · ${p.solicitud.proveedor_nombre} · ${p.solicitud.moneda} ${p.solicitud.valor_total}`)

  const validacion = parse<Validacion>(await validar.execute({ caso, paquete: p }, ctx))
  if (!validacion.ok) {
    diferencias.push(`${caso} oc_validar falló: ${validacion.error}`)
    return null
  }
  const v = validacion.data
  compararValidacion(caso, v)
  console.log(`  apta: ${v.apta} · retroactiva: ${v.retroactiva}`)
  console.log(`  bloqueos: ${lista(v.bloqueos)}`)
  for (const h of v.bloqueos) console.log(sangrar(`${h.regla}: ${h.detalle}`))
  console.log(`  confirmaciones: ${lista(v.confirmaciones)}`)
  for (const h of v.confirmaciones) console.log(sangrar(`${h.regla}: ${h.detalle}`))
  const derivados = Object.entries(v.derivados).map(([k, x]) => `${k}=${x}`)
  console.log(`  derivados: ${derivados.length === 0 ? "—" : derivados.join(", ")}`)

  const construido = parse<{ payload: OrdenCompra; trazabilidad: string }>(
    await construir_payload.execute({ caso, paquete: p, derivados: v.derivados }, ctx),
  )
  const payload = construido.ok ? construido.data.payload : null
  compararPayload(caso, payload)
  console.log(
    construido.ok
      ? `  payload: ${construido.data.payload.posiciones.length} posición(es) · trazabilidad en ${construido.data.trazabilidad}`
      : `  payload: no se construye · ${construido.error}`,
  )

  const evidencia = parse<EvidenciaEscrita>(await generar_evidencia.execute({ caso }, ctx))
  console.log(
    evidencia.ok
      ? `  evidencia: ${evidencia.data.ruta}${evidencia.data.pdf ? ` + ${evidencia.data.pdf}` : ""} · sha256 ${evidencia.data.sha256.slice(0, 12)}…`
      : `  evidencia: error · ${evidencia.error}`,
  )

  await intentarCrear(caso, payload, false)
  return payload
}

const compararCierre = async (): Promise<string> => {
  comparar("cantidad de intentos", pasos.length, esperados.secuencia_demo.length)
  esperados.secuencia_demo.forEach(({ paso, ...esperado }, i) => {
    comparar(`intento ${paso} (${esperado.caso})`, pasos[i] ?? null, esperado)
  })
  const control = (await leerOut(RUTA_CONTROL)).trim()
  const filas = control.split("\n").slice(1).map((f) => f.split(","))
  const ordenes = (await leerOut("out/sap/ordenes.jsonl")).split("\n").filter((l) => l.trim() !== "")
  const retroactivas = [...new Set(filas.filter((f) => f[1] === "creada" && f[3] === "true").map((f) => f[0]))]
  comparar("filas en out/control.csv", filas.length, esperados.control_csv.filas)
  comparar("líneas en out/sap/ordenes.jsonl", ordenes.length, esperados.control_csv.ordenes_jsonl_lineas)
  comparar("OC retroactivas en out/control.csv", retroactivas, esperados.control_csv.retroactivas)
  return control
}

const imprimirResumen = (): void => {
  console.log("\n═══ Resumen ═══")
  console.log("  caso     resultado final         OC          retroactiva")
  for (const caso of CASOS) {
    const ultimo = pasos.filter((x) => x.caso === caso).at(-1)
    const retro = esperados.casos[caso].validacion.retroactiva
    console.log(`  ${caso}  ${(ultimo?.resultado ?? "—").padEnd(22)}  ${(ultimo?.numero_oc ?? "—").padEnd(10)}  ${retro}`)
  }
}

const principal = async (): Promise<number> => {
  await rm(join(directory, "out"), { recursive: true, force: true })
  console.log("Demo · Órdenes de Compra SAP · herramientas sin modelo de lenguaje")

  const payloads = new Map<Caso, OrdenCompra | null>()
  for (const caso of CASOS) payloads.set(caso, await procesar(caso))

  console.log("\n═══ Idempotencia: sol-001 por segunda vez ═══")
  await intentarCrear("sol-001", payloads.get("sol-001") ?? null, false)

  for (const caso of ["sol-004", "sol-005", "sol-006"] as const) {
    console.log(`\n═══ Confirmación explícita: ${caso} ═══`)
    console.log('  analista: "Confirmo, créala."')
    await intentarCrear(caso, payloads.get(caso) ?? null, true)
  }

  const control = await compararCierre()
  imprimirResumen()
  console.log(`\n═══ ${RUTA_CONTROL} ═══\n${control}`)

  if (diferencias.length > 0) {
    console.log(`\n✗ ${diferencias.length} diferencia(s) contra tests/esperados.json:`)
    for (const d of diferencias) console.log(`  - ${d}`)
    return 1
  }
  console.log("\n✓ Todo coincide con tests/esperados.json")
  return 0
}

process.exit(await principal())
