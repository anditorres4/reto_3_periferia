const CASOS = ["sol-001", "sol-002", "sol-003", "sol-004", "sol-005", "sol-006"]
const CLAVE_SESION = "oc-sap-sesion"
const ETIQUETA_VALOR = {
  solicitud: "solicitud",
  cotizacion: "cotización",
  diferencia: "diferencia",
  diferencia_pct: "diferencia %",
  proveedor_nombre: "proveedor",
  buscado: "buscado",
  criterio: "criterio",
  valor_total: "valor total",
  tope: "tope",
  fecha_factura: "fecha de factura",
  fecha_solicitud: "fecha de solicitud",
  fecha_aprobacion: "fecha de aprobación",
  indicador_iva: "indicador de IVA",
  condiciones_pago: "condiciones de pago",
}
const REGLA_DERIVADO = { indicador_iva: "RC6", condiciones_pago: "RC7" }
const ETIQUETA_DERIVADO = { indicador_iva: "Indicador de IVA", condiciones_pago: "Condiciones de pago" }

const $ = (id) => document.getElementById(id)
const historial = $("historial")
const formulario = $("formulario")
const campo = $("mensaje")
const botonEnviar = $("enviar")
const pensando = $("pensando")

const numero = new Intl.NumberFormat("es-CO")
const sesionGuardada = localStorage.getItem(CLAVE_SESION)
let sesionId = sesionGuardada ?? nuevaSesion()
let enviando = false

function nuevaSesion() {
  const id = crypto.randomUUID()
  localStorage.setItem(CLAVE_SESION, id)
  return id
}

function el(etiqueta, props = {}, ...hijos) {
  const nodo = document.createElement(etiqueta)
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue
    if (k === "clase") nodo.className = v
    else if (k === "texto") nodo.textContent = v
    else if (k.startsWith("on")) nodo.addEventListener(k.slice(2), v)
    else nodo.setAttribute(k, v === true ? "" : v)
  }
  for (const h of hijos.flat()) if (h !== null && h !== undefined && h !== false) nodo.append(h)
  return nodo
}

const monto = (v) => (typeof v === "number" ? numero.format(v) : String(v ?? "—"))

/* Markdown mínimo: párrafos, títulos, listas, tablas, negrita y código. */

function enLinea(texto) {
  return texto
    .split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
    .filter(Boolean)
    .map((parte) => {
      if (parte.startsWith("**") && parte.endsWith("**")) return el("strong", { texto: parte.slice(2, -2) })
      if (parte.startsWith("`") && parte.endsWith("`")) return el("code", { texto: parte.slice(1, -1) })
      return document.createTextNode(parte)
    })
}

const celdas = (linea) =>
  linea
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim())

function tablaMarkdown(lineas) {
  const [cabecera, , ...filas] = lineas
  return el(
    "div",
    { clase: "tabla-envoltura" },
    el(
      "table",
      {},
      el("thead", {}, el("tr", {}, celdas(cabecera).map((c) => el("th", {}, enLinea(c))))),
      el("tbody", {}, filas.map((f) => el("tr", {}, celdas(f).map((c) => el("td", {}, enLinea(c)))))),
    ),
  )
}

function markdown(texto) {
  const contenedor = el("div", { clase: "texto" })
  const lineas = texto.replace(/\r/g, "").split("\n")
  let parrafo = []
  const cerrarParrafo = () => {
    if (parrafo.length) contenedor.append(el("p", {}, enLinea(parrafo.join(" "))))
    parrafo = []
  }
  for (let i = 0; i < lineas.length; i++) {
    const linea = lineas[i]
    if (linea.trim().startsWith("|") && /^\s*\|?\s*:?-{2,}/.test(lineas[i + 1] ?? "")) {
      cerrarParrafo()
      const bloque = []
      while (i < lineas.length && lineas[i].trim().startsWith("|")) bloque.push(lineas[i++])
      i--
      contenedor.append(tablaMarkdown(bloque))
      continue
    }
    const titulo = /^(#{1,4})\s+(.*)$/.exec(linea)
    if (titulo) {
      cerrarParrafo()
      contenedor.append(el(`h${Math.min(titulo[1].length + 1, 4)}`, {}, enLinea(titulo[2])))
      continue
    }
    const item = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(linea)
    if (item) {
      cerrarParrafo()
      const ordenada = /^\s*\d+\./.test(linea)
      const lista = el(ordenada ? "ol" : "ul")
      while (i < lineas.length && /^\s*(?:[-*]|\d+\.)\s+/.test(lineas[i])) {
        lista.append(el("li", {}, enLinea(lineas[i].replace(/^\s*(?:[-*]|\d+\.)\s+/, ""))))
        i++
      }
      i--
      contenedor.append(lista)
      continue
    }
    if (linea.trim() === "") cerrarParrafo()
    else parrafo.push(linea.trim())
  }
  cerrarParrafo()
  return contenedor
}

/* Bloques del turno del asistente */

function tarjetaHerramienta(t) {
  return el(
    "details",
    { clase: `herramienta${t.ok ? "" : " error"}` },
    el(
      "summary",
      {},
      el("span", { clase: "herramienta-nombre", texto: t.nombre }),
      el("span", { clase: "herramienta-estado", texto: t.ok ? "ok" : "error" }),
      el("span", { clase: "herramienta-resumen", texto: t.resumen }),
    ),
    el(
      "div",
      { clase: "herramienta-detalle" },
      el("h4", { texto: "Argumentos" }),
      el("pre", { texto: JSON.stringify(t.argumentos, null, 2) }),
      el("h4", { texto: "Resultado" }),
      el("pre", { texto: t.resumen }),
      el("p", { clase: "oc-excepciones", texto: `Duración: ${t.duracionMs} ms` }),
    ),
  )
}

function valoresHallazgo(valores) {
  const pares = Object.entries(valores ?? {}).filter(([, v]) => v !== null && typeof v !== "object")
  if (pares.length === 0) return null
  return el("div", { clase: "hallazgo-valores", texto: pares.map(([k, v]) => `${ETIQUETA_VALOR[k] ?? k.replaceAll("_", " ")}: ${monto(v)}`).join("; ") })
}

function hallazgo(clase, regla, tipo, detalle, valores) {
  return el(
    "div",
    { clase: `hallazgo ${clase}` },
    el("span", { clase: "hallazgo-regla", texto: regla }),
    el("span", { clase: "hallazgo-tipo", texto: tipo }),
    el("p", { texto: detalle }),
    valores ? valoresHallazgo(valores) : null,
  )
}

function panelValidacion(v, caso) {
  const derivados = Object.entries(v.derivados ?? {})
  const limpio = v.bloqueos.length === 0 && v.confirmaciones.length === 0
  return el(
    "section",
    { clase: "validacion", "aria-label": `Validación de ${caso}` },
    el("h3", { clase: "validacion-titulo", texto: `Validación de ${caso}: ${v.apta ? "apta para crear" : "bloqueada"}` }),
    limpio && derivados.length === 0 ? el("p", { clase: "validacion-ok", texto: "Pasó las reglas RC1 a RC10 sin excepciones." }) : null,
    v.bloqueos.map((h) => hallazgo("bloqueo", h.regla, "Bloqueo", h.detalle, h.valores)),
    v.confirmaciones.map((h) => hallazgo("confirmacion", h.regla, "Requiere tu confirmación", h.detalle, h.valores)),
    derivados.map(([k, valor]) =>
      hallazgo("derivado", REGLA_DERIVADO[k] ?? "—", "Tomado del maestro de proveedores", `${ETIQUETA_DERIVADO[k] ?? k}: ${valor}`),
    ),
  )
}

function avisoRetroactiva() {
  return el(
    "p",
    { clase: "aviso-retroactiva", role: "note" },
    el("strong", { texto: "OC retroactiva. " }),
    "La factura llegó antes que la solicitud. Si la creas, quedará marcada en el log de control para que la dirección la mida.",
  )
}

function hojaOrden(payload, sello) {
  const p = payload
  const fila = (etiqueta, valor) => el("div", {}, el("dt", { texto: etiqueta }), el("dd", { texto: valor }))
  return el(
    "section",
    { clase: "oc", "aria-label": "Orden de compra como quedaría en SAP" },
    sello ? el("span", { clase: `sello ${sello.clase}`, texto: sello.texto }) : null,
    el(
      "header",
      { clase: "oc-encabezado" },
      el("h3", { clase: "oc-titulo", texto: "Orden de compra" }),
      el("p", {
        clase: "oc-ref",
        texto: `Solicitud ${p.referencia.solicitud_id}${p.referencia.cotizacion_ref ? `, cotización ${p.referencia.cotizacion_ref}` : ""}`,
      }),
    ),
    el(
      "dl",
      { clase: "oc-datos" },
      fila("Proveedor", `${p.proveedor.nombre} (SAP ${p.proveedor.codigo_sap}, NIT ${p.proveedor.nit})`),
      fila("Sociedad y organización de compras", `${p.sociedad} / ${p.organizacion_compras}`),
      fila("Moneda", p.moneda),
      fila("Condiciones de pago", p.condiciones_pago),
      fila("Aprobador", `${p.aprobador.email}, ${p.aprobador.fecha_aprobacion.slice(0, 10)}`),
      fila("Evidencia (sha256)", `${p.aprobador.evidencia_sha256.slice(0, 16)}…`),
    ),
    el(
      "div",
      { clase: "tabla-envoltura" },
      el(
        "table",
        { clase: "oc-tabla" },
        el(
          "thead",
          {},
          el(
            "tr",
            {},
            ["Pos.", "Descripción", "Cantidad", "Unidad", "Precio unitario", "Centro de costo", "Subárea", "IVA"].map((c) =>
              el("th", { scope: "col", texto: c }),
            ),
          ),
        ),
        el(
          "tbody",
          {},
          p.posiciones.map((x) =>
            el(
              "tr",
              {},
              el("td", { clase: "num", texto: String(x.numero) }),
              el("td", { texto: x.descripcion }),
              el("td", { clase: "num", texto: monto(x.cantidad) }),
              el("td", { texto: x.unidad }),
              el("td", { clase: "num", texto: monto(x.precio_unitario) }),
              el("td", { texto: x.centro_costo }),
              el("td", { texto: x.subarea }),
              el("td", { texto: x.indicador_iva }),
            ),
          ),
        ),
      ),
    ),
    p.excepciones.length
      ? el("p", { clase: "oc-excepciones", texto: `Excepciones registradas en la OC: ${p.excepciones.map((x) => x.codigo).join(", ")}` })
      : null,
  )
}

function ocCreada(d) {
  return el(
    "section",
    { clase: "oc-creada", "aria-label": "Orden de compra creada" },
    el("p", { texto: d.idempotente ? "Esta OC ya existía; no se creó otra." : "OC creada en SAP" }),
    el("p", { clase: "oc-creada-numero", texto: d.numero_oc }),
    d.evidencia ? el("p", {}, "Evidencia de aprobación: ", el("code", { texto: d.evidencia })) : null,
    d.retroactiva ? el("p", {}, el("strong", { texto: "Retroactiva: " }), "quedó marcada en el log de control.") : null,
  )
}

function bloquesEstructurados(toolCalls, needsConfirmation) {
  const bloques = []
  const creada = toolCalls.find((t) => t.nombre === "oc_crear" && t.ok && t.datos)
  for (const t of toolCalls) {
    if (!t.ok || !t.datos) continue
    const caso = t.argumentos?.caso ?? ""
    if (t.nombre === "oc_validar") {
      bloques.push(panelValidacion(t.datos, caso))
      if (t.datos.retroactiva) bloques.push(avisoRetroactiva())
    }
    if (t.nombre === "oc_construir_payload") {
      const sello = creada
        ? { clase: "creada", texto: `Creada ${creada.datos.numero_oc}` }
        : needsConfirmation
          ? { clase: "pendiente", texto: "Por confirmar" }
          : null
      bloques.push(hojaOrden(t.datos.payload, sello))
    }
  }
  if (creada) bloques.push(ocCreada(creada.datos))
  return bloques
}

/* Historial */

function quitarConfirmacionesAnteriores() {
  for (const m of historial.querySelectorAll(".pide-confirmacion")) m.classList.remove("pide-confirmacion")
  for (const a of historial.querySelectorAll(".acciones-confirmacion")) a.remove()
}

function agregarUsuario(texto) {
  $("vacio")?.remove()
  historial.append(el("div", { clase: "mensaje mensaje-usuario", texto }))
}

function agregarAsistente(turno, { error = false } = {}) {
  $("vacio")?.remove()
  quitarConfirmacionesAnteriores()
  const toolCalls = turno.toolCalls ?? []
  const mensaje = el(
    "article",
    { clase: `mensaje mensaje-agente${turno.needsConfirmation ? " pide-confirmacion" : ""}${error ? " con-error" : ""}` },
    toolCalls.length ? el("div", { clase: "herramientas", "aria-label": "Herramientas usadas" }, toolCalls.map(tarjetaHerramienta)) : null,
    bloquesEstructurados(toolCalls, turno.needsConfirmation),
    turno.reply ? markdown(turno.reply) : null,
    turno.needsConfirmation
      ? el(
          "div",
          { clase: "acciones-confirmacion" },
          el("button", { type: "button", clase: "boton-primario", texto: "Confirmo", onclick: () => enviar("Confirmo") }),
          el("button", { type: "button", clase: "boton-secundario", texto: "No crear", onclick: () => enviar("No crear") }),
        )
      : null,
  )
  historial.append(mensaje)
  mensaje.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
}

function bloquear(estado) {
  enviando = estado
  pensando.hidden = !estado
  for (const b of document.querySelectorAll("button.caso, #enviar, .acciones-confirmacion button")) b.disabled = estado
  campo.disabled = estado
}

async function enviar(texto) {
  const mensaje = texto.trim()
  if (!mensaje || enviando) return
  agregarUsuario(mensaje)
  quitarConfirmacionesAnteriores()
  bloquear(true)
  try {
    const r = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId: sesionId, message: mensaje }),
    })
    const cuerpo = await r.json().catch(() => ({}))
    if (!r.ok) agregarAsistente({ reply: cuerpo.error ?? `El servidor respondió ${r.status}.`, toolCalls: [] }, { error: true })
    else agregarAsistente(cuerpo)
  } catch {
    agregarAsistente(
      { reply: "No se pudo contactar el backend. Revisa que el servidor esté corriendo e intenta de nuevo.", toolCalls: [] },
      { error: true },
    )
  } finally {
    bloquear(false)
    campo.focus()
  }
}

async function restaurar() {
  if (!sesionGuardada) return
  const r = await fetch(`/api/sessions/${encodeURIComponent(sesionId)}`).catch(() => null)
  if (!r?.ok) return
  const sesion = await r.json()
  for (const t of sesion.turnos) {
    if (t.rol === "user") agregarUsuario(t.texto)
    else agregarAsistente({ reply: t.texto, toolCalls: t.toolCalls, needsConfirmation: t.needsConfirmation })
  }
}

async function mostrarEstado() {
  const estado = $("estado-modelo")
  try {
    const h = await (await fetch("/api/health")).json()
    const sinClave = h.provider === "sin-configurar"
    estado.textContent = sinClave
      ? "El backend no tiene la clave del modelo: el chat no podrá responder."
      : `Modelo ${h.model} (${h.provider})`
    estado.classList.toggle("sin-clave", sinClave)
  } catch {
    estado.textContent = "No se pudo contactar el backend."
    estado.classList.add("sin-clave")
  }
}

/* Arranque */

$("casos").append(
  ...CASOS.map((c) =>
    el(
      "li",
      {},
      el(
        "button",
        { type: "button", clase: "caso", onclick: () => enviar(`Procesa la solicitud ${c}`) },
        el("span", { clase: "caso-id", texto: c }),
        el("span", { clase: "caso-accion", texto: "Procesar" }),
      ),
    ),
  ),
)

formulario.addEventListener("submit", (e) => {
  e.preventDefault()
  const texto = campo.value
  campo.value = ""
  campo.style.height = ""
  enviar(texto)
})

campo.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault()
    formulario.requestSubmit()
  }
})

campo.addEventListener("input", () => {
  campo.style.height = "auto"
  campo.style.height = `${Math.min(campo.scrollHeight, 160)}px`
})

$("nueva").addEventListener("click", () => {
  sesionId = nuevaSesion()
  historial.replaceChildren(
    el(
      "div",
      { id: "vacio", clase: "vacio" },
      el("p", { clase: "vacio-titulo", texto: "Conversación nueva." }),
      el("p", { texto: "Elige una solicitud o escribe qué necesitas." }),
    ),
  )
  campo.focus()
})

mostrarEstado()
restaurar()
