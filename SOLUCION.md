# SOLUCIÓN · Reto 03 · Agente "Órdenes de Compra SAP"

## 1. Problema en una frase

_Pendiente._

## 2. Arquitectura

_Pendiente: diagrama y ubicación de prompt, conocimiento y ejecución._

### Dependencias

| Dependencia | Para qué | Alternativa descartada |
|---|---|---|
| `zod` | Obligatoria por el PRD: argumentos de herramientas, fixtures, maestros y `OrdenCompra`. Trae mensajes en español (`z.locales.es`) y JSON Schema nativo para declarar herramientas al modelo. | — |
| `hono` | API HTTP y archivos estáticos del front en un solo proceso, sin dependencias transitivas y con adaptador nativo para Bun. | `Bun.serve` a mano: obliga a escribir enrutamiento y archivos estáticos. Express: más pesado y pensado para Node. |
| `pdf-lib` | Evidencia de aprobación en PDF (HU-4, P1). Puro JavaScript, sin binarios nativos ni navegador, y permite fijar las fechas del documento para que el PDF sea determinista. | `puppeteer` o Chrome headless: un navegador entero para un PDF de texto. `pdfkit`: depende de streams de Node y fuentes en disco. |
| `@anthropic-ai/sdk` | Cliente oficial de Anthropic para el adaptador LLM: tipos de mensajes y herramientas, errores tipados (timeout, autenticación, límite de tasa) y reintentos. Solo lo importa `src/llm/anthropic.ts`. | `fetch` directo a la API: obliga a reimplementar tipos, errores y reintentos. Frameworks de agentes (LangChain, Agent SDK): imponen su propio ciclo, y el PRD exige uno propio con adaptador intercambiable. |
| `typescript` (dev) | `tsc --noEmit` para la verificación de tipos estricta. | — |
| `@types/bun` (dev) | Tipos de `Bun.*` y `bun:test`. | — |

## 3. Ciclo del agente

El ciclo vive en `src/agent/loop.ts` y solo conoce la interfaz propia `LlmAdapter.enviar(mensajes, herramientas, opciones)` (`src/llm/adapter.ts`). El proveedor concreto está en `src/llm/anthropic.ts`: cambiar de proveedor es escribir otra implementación de esa interfaz, sin tocar el ciclo.

Un turno de `POST /api/chat`:

1. El mensaje de la analista se agrega al historial de la sesión (en memoria) y a `out/log.jsonl`.
2. El backend arma el contexto del sistema leyendo `agent/prompt.md` (comportamiento) y `src/knowledge/ordenes-compra.md` (conocimiento) en cada turno, así un cambio en esos archivos aplica sin reiniciar el servidor. Las definiciones de herramientas salen del registro `src/agent/herramientas.ts`: cada export de `src/tools/oc.ts` se publica como `oc_<export>` y sus args zod se convierten a JSON Schema con `z.toJSONSchema`.
3. Se llama al modelo. Si pide herramientas, cada llamada se valida con zod antes de ejecutarse. Si los argumentos no cumplen, o la herramienta no existe, el error vuelve al modelo como resultado de herramienta para que corrija, y el ciclo sigue. Las herramientas se ejecutan en orden y cada resultado se agrega al historial.
4. El ciclo repite hasta que el modelo responde sin pedir herramientas.

Controles:

- **Tope de iteraciones (CA1).** `MAX_ITERACIONES` (25 por defecto) llamadas al modelo por turno. Al alcanzarlo, el backend no hace otra llamada al modelo: responde con un resumen armado de lo que se ejecutó (cada herramienta con su resultado) y lo que falta, y la analista puede escribir "continúa".
- **Tope de tokens por sesión.** Antes de cada llamada se compara el acumulado de la sesión (entrada + salida) con `MAX_TOKENS_SESION`. Al superarlo, el turno termina con un mensaje claro y no se llama más al modelo.
- **El modelo no afirma valores (CA2).** El prompt lo prohíbe. Además, los valores no dependen del modelo: los calculan las herramientas, y `oc_crear` vuelve a construir el payload y rechaza cualquier diferencia.
- **Confirmación humana (CA3).** El prompt exige terminar el turno con una pregunta explícita. El backend lo hace cumplir: un caso queda *pendiente* cuando `oc_construir_payload` arma su OC, y deja de estarlo cuando `oc_crear` la crea. `needsConfirmation` es `true` si el turno terminó normalmente con algún caso pendiente. `oc_crear` con `confirmado: true` solo se acepta para un caso que ya estaba pendiente al empezar el turno, es decir, después de que la analista respondió a la pregunta. Si el modelo intenta confirmar en el mismo turno en que descubrió las confirmaciones, recibe un error y debe preguntar.
- **Trazabilidad (CA4).** Cada turno guarda en la sesión las llamadas a herramientas (nombre, argumentos resumidos, ok, resumen del resultado, duración). `out/log.jsonl` registra cada mensaje, cada llamada al modelo con sus tokens y motivo de fin, y cada llamada a herramienta con sus argumentos completos.
- **Errores (CA5).** Un error del proveedor (timeout, autenticación, límite de tasa, conexión) se traduce a un mensaje en español y el turno termina sin perder la sesión. Una herramienta que falla devuelve `{ ok: false, error }` al modelo, que lo explica. Sin `ANTHROPIC_API_KEY` el servidor arranca y el chat responde que falta la clave.
- **La clave nunca sale.** Solo la lee `src/server.ts` desde el entorno para construir el adaptador. Las respuestas de la API y cada línea de `out/log.jsonl` pasan por un filtro que reemplaza la clave (y cualquier `sk-ant-…`) por `***`. `/api/health` solo devuelve proveedor y modelo.
- **Límite por IP.** Además de los topes de iteraciones y tokens, `/api/chat` y `/api/reiniciar` aceptan como máximo `LIMITE_SOLICITUDES` solicitudes por IP en `LIMITE_VENTANA_MS` (30 cada 10 minutos por defecto) y responden 429 con `Retry-After` al superarlo, para que nadie gaste la clave sin límite desde el link público.
- **Sesiones.** En memoria, con los mensajes de una misma sesión atendidos en orden, para que dos solicitudes simultáneas no mezclen su historial.

## 4. Elección del modelo

- **Proveedor:** Anthropic, con el SDK oficial (`@anthropic-ai/sdk`) sobre la Messages API y un ciclo propio, como exige el PRD (6.1 y 6.3).
- **Modelo:** `claude-opus-5-5` por defecto, configurable con `MODEL`. El caso exige seguir un flujo de cinco herramientas, pasar objetos grandes (el paquete y el payload) sin alterarlos y respetar reglas de confirmación; ahí importa más la precisión en el uso de herramientas que el costo por token. Para bajar costo se puede usar `MODEL=claude-sonnet-5-5` sin cambiar código.
- **Configuración:** esfuerzo `medium` (el valor por defecto de Opus 5.5, fijado de forma explícita); el razonamiento adaptativo viene siempre activo en este modelo. El contenido del asistente, incluidos sus bloques de razonamiento, se reenvía tal cual en cada llamada, como pide la API. El prompt del sistema y la lista de herramientas llevan `cache_control`, para que las llamadas siguientes del mismo turno lean el prefijo desde caché. Está activado el *fallback* del lado del servidor (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`): si el modelo declina una solicitud por sus clasificadores de seguridad, la API la reintenta en otro modelo en la misma llamada. Se envía solo a los modelos que lo admiten.
- **Costo estimado por caso:** medido con sol-004 de punta a punta (el prompt de la sección 11 y luego "confirmo"): 6 llamadas al modelo, 77.835 tokens de entrada y 3.938 de salida. A precio de lista de Opus 5.5 (USD 4 por millón de tokens de entrada y 20 por millón de salida) son como máximo **USD 0,39 por caso**. El costo real es menor, porque el prompt del sistema y las herramientas se leen desde caché a una décima del precio y el contador de entrada incluye esas lecturas. Un caso sin confirmaciones ahorra el segundo turno. Con `MODEL=claude-sonnet-5-5` el mismo flujo costaría la mitad.

## 5. Matriz de controles

_Pendiente: implementación de RC1–RC10 y cuál fue la más difícil._

### RC3 · Tope del aprobador: caso sol-003

RC3 solo se evalúa cuando RC2 confirma que el remitente es aprobador del `centro_costo`, porque el tope se define por pareja aprobador–centro. En sol-003 el remitente (fvargas) es aprobador de CC-3030, no de CC-2020, así que no tiene tope en ese centro. El bloqueo se reporta solo como RC2 y RC3 no se marca, para que cada bloqueo tenga una sola causa y una sola acción correctiva.

Aun así, sol-003 tampoco pasaría RC3 con el aprobador correcto: el único aprobador de CC-2020 (rtorres) tiene tope de 30.000.000 y la solicitud es de 74.000.000. Ningún aprobador de CC-2020 puede aprobar esta compra. Por eso el detalle del bloqueo RC2 incluye el tope máximo disponible en el centro.

El correo de aprobación dice que la compra es "para el equipo de preventa", y Preventa es subárea de CC-3030, donde fvargas tiene tope de 80.000.000. Lo más probable es que la solicitud esté imputada al centro equivocado. El agente no corrige el centro por su cuenta: la acción sugerida pide a la analista confirmar con el solicitante si la imputación correcta es CC-3030 / Preventa.

## 6. Diseño del adaptador SAP real

_Pendiente._

## 7. Lectura del proceso

_Pendiente._

## 8. Decisiones y trade-offs

- **`modulo/` sin copias divergentes.** Las herramientas de `modulo/tools/oc.ts` reexportan `src/tools/oc.ts`, así que no hay nada que pueda divergir. `agent.md` y `SKILL.md` necesitan un frontmatter que el prompt y el conocimiento de la app no llevan; un script (`bun run modulo`) los genera desde `agent/prompt.md` y `src/knowledge/ordenes-compra.md`, y una prueba falla si el archivo generado difiere de su fuente. *Descartado:* que la app leyera directamente los archivos de `modulo/`, porque sacaría el comportamiento de `agent/prompt.md` y el conocimiento de `src/knowledge/`, que es la separación que pide el PRD (6.5); y los enlaces simbólicos, que se rompen en Windows y en algunos clones de git.

_Pendiente: las demás decisiones._

## 9. Supuestos

Interpretaciones tomadas donde el PRD deja margen. Cada una está cubierta por pruebas en `tests/` y por `tests/esperados.json`.

### 9.1 Lectura del paquete

1. **Adjuntos obligatorios y opcionales.** Sin `correo.json` o `solicitud.json` no hay paquete y se devuelve error. Si falta la cotización, la aprobación o la factura, el campo queda en `null` y su nombre se agrega a `faltantes`. La factura también: en los 5 casos que no la traen, `faltantes = ["factura.txt"]`. Un adjunto presente pero ilegible (JSON malformado, cotización sin TOTAL, monto no numérico) es un error, no un `null`. El mensaje dice qué pedirle al solicitante.
2. **Dos campos agregados al Paquete de 7.2.** `faltantes: string[]` cumple HU-1 ("se reporta como `null` con el nombre de lo que falta"). `cotizacion.referencia` (por ejemplo `COT-TS-2026-0451`, de la primera línea de la cotización) se agrega porque `OrdenCompra.referencia.cotizacion_ref` la necesita y no hay otra fuente.
3. **Formatos de los textos.** Los montos se leen en formato colombiano (`11.400.000`, `1.234,50`), también con separadores anglosajones (`1,234.50`) y sin separadores. Cualquier otra forma es "monto no numérico". Las fechas se aceptan como `YYYY-MM-DD` o `DD/MM/YYYY`, se verifica que existan en el calendario y se pasan a ISO. El total sale de la línea que empieza por `TOTAL`, nunca del subtotal del ítem.
4. **NIT.** Se compara solo la parte numérica, sin puntos ni dígito de verificación (`900.555.111-2` → `900555111`), y el dígito de verificación no se valida. En la cotización se toma el NIT de la línea `NIT:` del proveedor, no el del cliente.
5. **Validez de la cotización.** `validez_hasta` es la fecha de la cotización más N días calendario. Se calcula y queda en el paquete, pero ninguna regla de 7.3 la usa: no bloquea ni pide confirmación. Las 6 cotizaciones estaban vigentes en su `fecha_solicitud`.
6. **Emails normalizados.** Al cargarlo, a todo email se le quitan tildes y espacios y se pasa a minúsculas (`sofía.herrera@` → `sofia.herrera@`); después se valida como email estándar. Así los remitentes con tilde de los fixtures no rompen la validación ni la comparación de RC2. Riesgo aceptado: dos buzones que solo difieran en una tilde se tratarían como el mismo.
7. **Detección de "Aprobado".** `aprobado = true` si el cuerpo, sin tildes y en minúsculas, contiene `aprobado`, como dice el PRD. No se analizan negaciones. Riesgo aceptado: "No aprobado" daría `true`. Lo mitigan dos cosas: RC2 exige además que el remitente sea aprobador del centro, y la OC lleva la evidencia con el texto completo. Ninguno de los fixtures contiene una negación.

### 9.2 Proveedor y aprobación (RC1–RC3)

8. **Resolución del proveedor (RC1).** Si la solicitud trae NIT, se busca solo por NIT; si ese NIT no existe, se bloquea sin intentar por nombre. Sin NIT (sol-006), se busca el nombre normalizado con coincidencia exacta: sin tildes, sin mayúsculas, sin puntuación y sin sufijos societarios finales (`S.A.S.`, `S.A.`, `Ltda.`, `BIC`, `S en C`…, también con espacios como `S. A. S.`). Si hay varios candidatos, se bloquea por ambigüedad. Se descartó la coincidencia aproximada porque un falso positivo crea la OC a un acreedor equivocado. El NIT de la cotización se extrae al paquete, pero no interviene en RC1.
9. **Aprobador (RC2).** El remitente de la aprobación se compara contra los aprobadores del `centro_costo` de la solicitud.
10. **Tope (RC3).** Se usa el tope del aprobador remitente en ese centro, y la regla solo se evalúa si RC2 lo identificó como aprobador del centro. Ver el caso sol-003 en la sección 5.

### 9.3 Montos, fechas y derivados (RC5–RC10)

11. **Valores de la OC.** Cantidad, precio y total salen de la solicitud, porque es lo que el líder aprobó; la cotización solo se compara (RC5). En sol-004 el líder aprobó "por 25 millones según la solicitud" y la cotización dice 26,5 millones: la OC sale por 25 millones, y la confirmación muestra ambos valores.
12. **Precios con IVA incluido.** Las cotizaciones dicen "Precio unitario (IVA incl.)" y la OC registra el valor de la solicitud tal cual. En SAP real, precio neto + indicador de IVA calcula el impuesto, así que el adaptador real debe convertir a base (`precio / (1 + tasa)`); ver la sección 6.
13. **RC5.** La tolerancia es inclusiva: una diferencia de exactamente 2 % pasa. Si solicitud y cotización vienen en monedas distintas, se pide confirmación en lugar de comparar montos.
14. **Fechas en RC8 y RC9.** Las fechas con hora (`2026-08-21T10:02:00-05:00`) se comparan por su fecha local. RC9 acepta una aprobación del mismo día de la solicitud (`≥`). RC8 marca retroactiva solo si la factura es estrictamente anterior (`<`).
15. **RC10.** `|cantidad × valor_unitario − valor_total| ≤ 1` en la moneda de la solicitud: una diferencia de exactamente 1 pasa.
16. **Derivados.** Solo RC6 (`indicador_iva`) y RC7 (`condiciones_pago`) producen derivados, y los toman del maestro de proveedores.
17. **Una sola causa por bloqueo.** Ninguna regla genera errores en cadena:
    - si RC1 falla (proveedor inexistente, ambiguo o inactivo), RC6 y RC7 no se evalúan;
    - si el centro de costo no existe en el maestro, solo bloquea RC4; RC2 sigue verificando que exista la aprobación y diga "Aprobado";
    - RC3 depende de RC2 (supuesto 10);
    - RC9 no se evalúa sin aprobación, porque ya bloquea RC2.

### 9.4 Construcción de la OC

18. **Constantes.** `sociedad` y `organizacion_compras` son `"1000"` (7.4). Cada solicitud tiene un ítem, así que la OC lleva una posición, la número 10.
19. **Descripción.** Se recorta a 40 caracteres en el último espacio antes del límite y sin puntuación final (por ejemplo, "Renovación licencias antivirus"). El texto completo queda en `trazabilidad.json`; en SAP real iría como texto largo de la posición.
20. **Unidad.** Se deriva del inicio del primer ítem de la cotización: "Hora(s)…" → `H`; "Mes", "Meses" o "Mensualidad…" → `MES`; en otro caso, o sin cotización, `UN`. Se mira solo el inicio para que "Licencia … 12 meses" (sol-001) no quede en `MES`. sol-004 queda en `H` y el resto en `UN`.
21. **No se arma la OC de un caso bloqueado.** Si `oc_validar` tiene bloqueos, `oc_construir_payload` devuelve los bloqueos en vez de un payload, para que una OC que no puede crearse nunca se muestre como lista para SAP. sol-003 tiene proveedor válido, pero RC2 lo bloquea, así que no hay payload.
22. **Excepciones.** El payload incluye en `excepciones` las confirmaciones y el derivado de RC7, todas con `confirmado_por: null`. Al crear la OC, las confirmaciones pasan a `confirmado_por: "analista"`; RC7 queda en `null` porque solo informa. Como no hay autenticación (no-objetivo 3.2), no se registra quién es la analista.
23. **Fuentes de trazabilidad.** Además de `solicitud`, `cotizacion`, `maestro.<nombre>` y `derivado` (HU-3), `trazabilidad.json` usa tres fuentes más para no atribuir valores a una fuente que no les corresponde: `correo` (id del correo), `aprobacion` (email y fecha del aprobador, verificados contra el maestro de centros de costo) y `constante` (sociedad, organización de compras, número de posición). El archivo no lleva timestamp, así que es idéntico entre ejecuciones.

### 9.5 Evidencia, creación y control

24. **Contenido de la evidencia.** `aprobacion.txt` contiene título, caso, `De`, `Para`, `Fecha`, `Asunto`, el cuerpo y una última línea `SHA-256: <hash>`; el hash cubre todo lo anterior a esa línea. `oc_construir_payload` y `oc_generar_evidencia` calculan el hash con la misma función, así que coincide sin importar el orden de las llamadas. `aprobacion.pdf` lleva el mismo texto y la fecha del correo como fecha del documento, para que el PDF sea idéntico entre ejecuciones. Si el PDF falla (es P1), se entrega igual el txt con `pdf: null`.
25. **`oc_crear` no confía en el modelo.** Vuelve a leer el paquete, a validar y a construir el payload, y lo compara con el recibido (sin tener en cuenta `confirmado_por`). Cualquier diferencia rechaza la creación e indica el campo, por ejemplo `posiciones.0.precio_unitario: recibido 3300000, esperado 3200000`. `oc_construir_payload` también rechaza derivados que no coincidan con los de `oc_validar`.
26. **Orden de verificación en `oc_crear`.** Primero revisa si la OC ya existe, luego los bloqueos, luego las confirmaciones y al final compara el payload. La idempotencia va primero para que repetir una OC ya creada devuelva su número aunque no se reenvíe `confirmado`.
27. **Idempotencia.** La clave es `solicitud_id` (`SOL-2026-001`), no el nombre de la carpeta. La respuesta es `{ numero_oc, fecha: null, idempotente: true }`: `fecha` es `null` porque `buscarOrdenPorReferencia` (interfaz fija de 7.4) solo devuelve el número.
28. **Log de control.** `oc_crear` es lo único que escribe `out/control.csv`, una fila por intento. `resultado` puede ser `creada`, `existente`, `bloqueada`, `pendiente_confirmacion`, `rechazada` (payload alterado) o `error` (paquete ilegible o falla de SAP). `bloqueos` y `confirmaciones` van como códigos separados por `|`. Si el paquete no se pudo leer, `solicitud_id` registra el nombre del caso.

### 9.6 Implementación y operación

29. **Maestros completos.** Los maestros de `fixtures/` se toman como completos y vigentes (PRD §10).
30. **Parámetros de negocio fuera del código de ejecución.** Las tolerancias de RC5 (2 %) y RC10 (1), los sufijos societarios, el mapeo de unidades y las acciones sugeridas viven en `src/knowledge/reglas.ts`. Cambiarlos no toca `src/tools/` ni el servidor.
31. **Idioma.** Lo que lee el modelo (`agent/prompt.md`, `src/knowledge/`, descripciones de herramientas) está en inglés, para ganar precisión y gastar menos tokens. Las respuestas a la analista, los mensajes de error y los datos de negocio están en español.
32. **Orden de la demo.** `demo.ts` corre primero los 6 casos completos sin confirmar, después repite sol-001 (idempotencia) y al final confirma sol-004, sol-005 y sol-006. Resultado: 10 intentos en `out/control.csv`, 4 OC (4500000001 a 4500000004) y sol-005 retroactiva.

### 9.7 Cambios respecto al planteamiento inicial

Decisiones que se revisaron durante el desarrollo, con la versión inicial y el motivo del cambio:

| Tema | Versión inicial | Versión final | Motivo |
|---|---|---|---|
| sol-003: RC2 y RC3 | Bloqueo doble RC2 + RC3, con tope 0 para un remitente que no aprueba en el centro. | Solo RC2; RC3 se evalúa únicamente si RC2 identificó al aprobador (supuesto 10). | Una sola causa y una sola acción por bloqueo. El hecho de que ningún aprobador de CC-2020 alcance 74 M se documenta en la sección 5 y aparece en el detalle de RC2. |
| Emails con tilde | Validación permisiva que aceptaba tildes en la parte local. | Normalización sin tildes y en minúsculas, y luego validación estándar (supuesto 6). | La comparación de RC2 y la evidencia quedan con direcciones ASCII consistentes. |
| Factura en `faltantes` | Solo se reportaba si el correo declaraba una factura entre sus adjuntos. | Todo adjunto opcional ausente va a `faltantes`, incluida la factura (supuesto 1). | Cumplir HU-1 tal como está escrita. Para no pedir facturas que no aplican, el prompt indica que una factura ausente es lo normal y nunca se solicita. |
| Detección de "Aprobado" | Palabra completa, y se descartaba si iba precedida de una negación ("no", "sin", "pendiente"…). | Basta con contener `aprobado`, sin mayúsculas ni tildes (supuesto 7). | Ajuste a la regla literal del PRD; el riesgo de las negaciones quedó explícito y mitigado por RC2 y la evidencia. Una prueba deja fijado ese comportamiento. |
| `confirmado_por` | `"analista:<sessionId>"`. | `"analista"` (supuesto 22). | Especificación de HU-5. |
| Payload de casos bloqueados | `oc_construir_payload` armaba la OC de sol-003 porque su proveedor es válido. | Devuelve los bloqueos y no arma payload (supuesto 21). | Lo detectó `demo.ts` al comparar contra `tests/esperados.json`: una OC bloqueada no debe mostrarse como lista para SAP. |
| Orden de la demo | Cada caso se confirmaba justo después de su intento pendiente. | Primero los 6 casos, después la idempotencia y al final las confirmaciones (supuesto 32). | Sigue la sección 6.6. Los números de OC no cambian; solo el orden de las filas en `control.csv`. |

## 10. Cobertura

_Pendiente._

## 11. Uso de IA

_Pendiente._

## 12. Riesgos

_Pendiente._
