# SOLUCIÓN · Reto 03 · Agente "Órdenes de Compra SAP"

Link de prueba: **https://reto-03-ordenes-compra.vercel.app** · Repositorio: https://github.com/anditorres4/reto_3_periferia

## 1. Problema en una frase

La analista administrativa digita a mano en SAP cada orden de compra a partir de tres documentos y valida de memoria si el aprobador puede aprobar ese monto en ese centro de costo, lo que le cuesta tiempo, deja pasar errores que se corrigen en el cierre contable y le impide a la dirección medir cuántas OC se crean después de la factura.

A quién le duele: a la analista (tiempo y errores de digitación), a contabilidad y auditoría (control del gasto y evidencia de aprobación) y a la dirección (no puede medir el desvío de proceso).

## 2. Arquitectura

```mermaid
flowchart LR
  U([Analista]) --> W["Front de chat<br/>web/ (HTML + JS)"]
  W -- "POST /api/chat" --> H["API Hono<br/>src/aplicacion.ts"]
  H --> L["Ciclo del agente<br/>src/agent/loop.ts"]
  P["agent/prompt.md<br/>(comportamiento)"] --> L
  K["src/knowledge/ordenes-compra.md<br/>(conocimiento)"] --> L
  L -- "enviar(mensajes, herramientas)" --> A["LlmAdapter<br/>src/llm/anthropic.ts"]
  A --> M[("Claude API")]
  L --> R["Registro oc_*<br/>src/agent/herramientas.ts"]
  R --> T["Herramientas (ejecución)<br/>src/tools/oc.ts"]
  T --> Q["Reglas y parámetros<br/>src/knowledge/reglas.ts"]
  T --> F[("fixtures/<br/>solo lectura")]
  T --> S["SapAdapter<br/>src/sap/mock.ts"]
  S --> O1[("out/sap/ordenes.jsonl<br/>o Redis en Vercel")]
  T --> O2[("out/control.csv<br/>out/&lt;caso&gt;/")]
  L --> O3[("out/log.jsonl")]
  H --> RS[("Sesiones<br/>memoria o Redis en Vercel")]
  D["demo.ts"] --> T
  MOD["modulo/tools/oc.ts"] -. reexporta .-> T
```

| Pieza | Dónde vive | Qué contiene |
|---|---|---|
| Comportamiento | `agent/prompt.md` | Cómo conversa el agente, orden de herramientas, cuándo pedir confirmación. En inglés; responde en español. |
| Conocimiento | `src/knowledge/ordenes-compra.md` y `src/knowledge/reglas.ts` | El proceso, los maestros, qué significa cada regla y por qué se miden las retroactivas; tolerancias, sufijos societarios, unidades y acciones sugeridas. |
| Ejecución | `src/tools/` | Las cinco herramientas `oc_*` (contrato 6.2), parsers, reglas RC1–RC10, payload, evidencia, creación y log de control. |
| Ciclo y API | `src/agent/`, `src/aplicacion.ts` | Bucle con topes, sesiones en memoria, log; rutas HTTP. Un cambio de reglas de negocio no toca estos archivos. |
| Proveedor LLM | `src/llm/adapter.ts` (interfaz), `src/llm/anthropic.ts` (implementación) | Cambiar de proveedor es otra implementación de la interfaz. |
| SAP | `src/sap/adapter.ts` (interfaz de 7.4), `src/sap/mock.ts`, `src/sap/redis.ts` | SAP simulado sobre `out/sap/`; en Vercel, la misma interfaz sobre Redis. |
| Estado compartido | `src/almacen/` | En Vercel (o con `ALMACEN=redis`), sesiones, OC y log de control en Upstash Redis; en local, en la demo, en las pruebas y en Docker, memoria y archivos de `out/`. |
| Arranque | `src/server.ts` (local y Docker), `index.ts` (Vercel) | Los dos construyen la misma app con `crearApp`. |

### Dependencias

| Dependencia | Para qué | Alternativa descartada |
|---|---|---|
| `zod` | Obligatoria por el PRD: argumentos de herramientas, fixtures, maestros y `OrdenCompra`. Trae mensajes en español (`z.locales.es`) y convierte los esquemas a JSON Schema para declarar las herramientas al modelo. | — |
| `hono` | API HTTP y archivos estáticos en un solo proceso, sin dependencias transitivas, con adaptador para Bun y despliegue directo en Vercel. | `Bun.serve` a mano: obliga a escribir enrutamiento, middleware y estáticos. Express: más pesado y pensado para Node. |
| `@anthropic-ai/sdk` | Cliente oficial del proveedor: tipos de mensajes y herramientas, errores tipados (timeout, autenticación, límite de tasa) y reintentos. Solo lo importa `src/llm/anthropic.ts`. | `fetch` directo: reimplementar tipos, errores y reintentos. Frameworks de agentes (LangChain, Agent SDK): imponen su propio ciclo y el PRD exige uno propio con adaptador intercambiable. |
| `pdf-lib` | Evidencia de aprobación en PDF (HU-4, P1). JavaScript puro, sin binarios ni navegador, y permite fijar las fechas para que el PDF sea idéntico entre ejecuciones. | Chrome headless o `puppeteer`: un navegador entero para un PDF de texto. `pdfkit`: depende de streams de Node y fuentes en disco. |
| `@types/bun` | Tipos de `Bun.*` y `bun:test`. Está en `dependencies` y no en `devDependencies` porque la compilación de Vercel transpila con TypeScript y no instala dependencias de desarrollo. | — |
| `typescript` (dev) | `bunx tsc --noEmit` para la verificación estricta de tipos. | — |

## 3. Ciclo del agente

El ciclo vive en `src/agent/loop.ts` y solo conoce la interfaz propia `LlmAdapter.enviar(mensajes, herramientas, opciones)`. Un turno de `POST /api/chat`:

1. El mensaje de la analista se agrega al historial de la sesión (en memoria) y a `out/log.jsonl`.
2. El backend arma el contexto del sistema leyendo `agent/prompt.md` y `src/knowledge/ordenes-compra.md` en cada turno, así un cambio en esos archivos aplica sin reiniciar. Las herramientas salen del registro `src/agent/herramientas.ts`: cada export de `src/tools/oc.ts` se publica como `oc_<export>` y sus args zod se convierten a JSON Schema.
3. Se llama al modelo. Si pide herramientas, cada llamada se valida con zod antes de ejecutarse; si no cumple, o la herramienta no existe, el error vuelve al modelo como resultado para que corrija, y el ciclo sigue. Las herramientas se ejecutan en orden y cada resultado se agrega al historial.
4. El ciclo repite hasta que el modelo responde sin pedir herramientas.

Controles:

- **Tope de iteraciones (CA1).** `MAX_ITERACIONES` (25 por defecto) llamadas al modelo por turno. Al alcanzarlo, el backend no vuelve a llamar al modelo: responde con un resumen armado de lo que se ejecutó y lo que falta, y la analista puede escribir "continúa".
- **Tope de tokens por sesión.** Antes de cada llamada se compara el acumulado de la sesión con `MAX_TOKENS_SESION` (3.000.000 por defecto); al superarlo, el turno termina con un mensaje claro. El acumulado incluye los tokens leídos de caché, que cuestan 20 veces menos, porque cada llamada reenvía el historial completo. Un ensayo de la demo completa en una sola conversación llegó a unos 400.000 tokens en el quinto caso, así que el tope inicial de 400.000 cortaba la confirmación de sol-004; con 3.000.000 el guion entra con holgura y el gasto de una conversación queda acotado (unos USD 3,50 en el peor caso).
- **Límite por IP.** `/api/chat` y `/api/reiniciar` aceptan `LIMITE_SOLICITUDES` solicitudes por IP en `LIMITE_VENTANA_MS` (30 cada 10 minutos) y responden 429 con `Retry-After`, para que nadie gaste la clave sin límite desde el link público.
- **El modelo no afirma valores (CA2).** El prompt lo prohíbe, y el diseño lo hace innecesario: los valores los calculan las herramientas y `oc_crear` reconstruye el payload y rechaza cualquier diferencia.
- **Confirmación humana (CA3).** El prompt exige terminar el turno con una pregunta explícita, y el backend lo hace cumplir. Un caso queda *pendiente* cuando `oc_construir_payload` arma su OC y deja de estarlo cuando `oc_crear` la crea; `needsConfirmation` es `true` si el turno terminó con algún caso pendiente. `oc_crear` con `confirmado: true` solo se acepta para un caso que ya estaba pendiente al empezar el turno, es decir, después de que la analista respondió. Si el modelo intenta confirmar en el mismo turno en que encontró las confirmaciones, recibe un error. El front resalta ese estado y los botones "Confirmo" y "No crear" envían ese texto como un mensaje más.
- **Trazabilidad (CA4).** Cada turno guarda las llamadas a herramientas (nombre, argumentos resumidos, ok, resumen, datos para el front, duración). `out/log.jsonl` registra cada mensaje, cada llamada al modelo con tokens (incluido el desglose de caché) y motivo de fin, y cada llamada a herramienta con sus argumentos completos.
- **Errores (CA5).** Un error del proveedor (timeout configurable con `LLM_TIMEOUT_MS`, autenticación, límite de tasa, conexión) se traduce a un mensaje en español y la sesión sigue. Una herramienta que falla devuelve `{ ok: false, error }` y el modelo lo explica. Sin `ANTHROPIC_API_KEY` el servidor arranca y el chat responde que falta la clave.
- **La clave nunca sale.** Solo `crearAdapterDesdeEntorno` (`src/aplicacion.ts`) la lee del entorno. Las respuestas de la API y cada línea de `out/log.jsonl` pasan por un filtro que reemplaza la clave, y cualquier `sk-ant-…`, por `***`. `/api/health` devuelve solo proveedor y modelo.
- **Sesiones.** En memoria o, en Vercel, en Redis con expiración de 24 horas; se leen en cada turno porque otra instancia pudo actualizarlas. Los mensajes de una misma sesión se atienden en orden para que dos solicitudes simultáneas no mezclen el historial. `/api/health` informa el almacenamiento (`storage: "redis"` o `"memoria"`) y `/api/control` devuelve el log de control, desde `out/` o desde Redis.

## 4. Elección del modelo

- **Proveedor:** Anthropic, con el SDK oficial sobre la Messages API y un ciclo propio, como exige el PRD (6.1 y 6.3).
- **Modelo:** `claude-opus-5-5` por defecto, configurable con `MODEL`. El caso exige seguir un flujo de cinco herramientas, pasar objetos grandes (el paquete y el payload) sin alterarlos y respetar las reglas de confirmación; ahí pesa más la precisión con herramientas que el precio por token. Con `MODEL=claude-sonnet-5-5` corre sin cambiar código, a la mitad del precio.
- **Configuración:** esfuerzo `medium` fijado de forma explícita (el razonamiento adaptativo viene siempre activo en este modelo). El contenido del asistente, con sus bloques de razonamiento, se reenvía tal cual en cada llamada. El prompt del sistema y la lista de herramientas llevan `cache_control`, así las llamadas siguientes leen ese prefijo desde caché. Está activado el *fallback* del lado del servidor (`fallbacks: "default"`): si el modelo declina por sus filtros de seguridad, la API reintenta en otro modelo en la misma llamada.
- **Costo por caso,** medido con `out/log.jsonl` (2026-11-27), al precio vigente de Opus 5.5: USD 4 por millón de tokens de entrada, 20 por millón de salida, 0,20 por millón leído de caché y 5 por millón escrito en caché.

| Caso | Llamadas al modelo | Entrada sin caché | Leída de caché | Escrita en caché | Salida | Costo |
|---|---|---|---|---|---|---|
| sol-001 (se crea sola; primera llamada, escribe la caché) | 5 | 10.816 | 40.532 | 10.133 | 2.688 | USD 0,16 |
| sol-002 (bloqueada por RC1) | 3 | 3.162 | 30.399 | 0 | 1.213 | USD 0,04 |
| sol-004 (confirmación en dos turnos) | 6 | 16.677 | 60.798 | 0 | 3.308 | USD 0,15 |

  Un caso cuesta entre **USD 0,04 y 0,16**. Sin la caché, los mismos tokens costarían entre USD 0,16 y 0,38: la caché ahorra entre el 60 y el 75 %.

## 5. Matriz de controles

Cada regla es una función pura en `src/tools/reglas.ts` que devuelve `null` o un hallazgo `{ regla, tipo, detalle, valores }`; `evaluarReglas` arma `{ apta, bloqueos, confirmaciones, derivados, retroactiva }`. Los parámetros (tolerancias, sufijos, acciones sugeridas) viven en `src/knowledge/reglas.ts`. Pruebas por regla con valores límite en `tests/reglas.test.ts`; los 6 casos, en `tests/validar.test.ts`.

| Regla | Implementación | Tipo | Dispara en |
|---|---|---|---|
| RC1 | `resolverProveedor`: por NIT (solo dígitos, sin DV); sin NIT, nombre normalizado (sin tildes, puntuación ni sufijos societarios) con coincidencia exacta; ambiguo o inexistente bloquea; inactivo bloquea. | Bloqueo | sol-002 (NIT 901999000 inexistente) |
| RC2 | La aprobación existe, `aprobado = true` y el remitente está entre los aprobadores del centro. El detalle incluye el tope máximo del centro. | Bloqueo | sol-003 |
| RC3 | `valor_total` ≤ tope del remitente en ese centro; se evalúa solo si RC2 lo identificó. | Bloqueo | — (ver abajo) |
| RC4 | La subárea pertenece al centro; centro inexistente también bloquea aquí. | Bloqueo | — |
| RC5 | `|cotización − solicitud| ≤ 2 % × solicitud` (inclusivo); sin cotización o con monedas distintas, confirmación. Devuelve ambos valores, la diferencia y el porcentaje. | Confirmación | sol-004 (6 %) |
| RC6 | Sin `indicador_iva`: se deriva de `indicador_iva_default` del proveedor y se pide confirmación. | Confirmación + derivado | sol-006 |
| RC7 | Sin `condiciones_pago`: se derivan del proveedor; solo informativo. | Derivado | sol-006 |
| RC8 | Factura con fecha < `fecha_solicitud` → `retroactiva = true` y confirmación; queda en `out/control.csv`. | Confirmación | sol-005 |
| RC9 | Fecha local de la aprobación < `fecha_solicitud` → confirmación. | Confirmación | — |
| RC10 | `|cantidad × valor_unitario − valor_total| > 1` → bloqueo. | Bloqueo | — |

Si RC1 falla, RC6 y RC7 no se evalúan; si falta la aprobación, RC9 tampoco. Así cada bloqueo tiene una sola causa y una sola acción.

### La más difícil: RC3 y su relación con RC2 (caso sol-003)

RC3 solo tiene sentido cuando RC2 confirma que el remitente es aprobador del `centro_costo`, porque el tope se define por pareja aprobador–centro. En sol-003 el remitente (fvargas) aprueba en CC-3030, no en CC-2020, así que no tiene tope en ese centro. La primera versión bloqueaba por RC2 y RC3 a la vez, con un tope 0 artificial; la versión final reporta solo RC2, para que la analista reciba una causa y una acción.

Aun así, sol-003 tampoco pasaría RC3 con el aprobador correcto: el único aprobador de CC-2020 (rtorres) tiene tope de 30.000.000 y la solicitud es de 74.000.000. Por eso el detalle de RC2 incluye el tope máximo del centro. Además, el correo de aprobación dice que la compra es "para el equipo de preventa", y Preventa es subárea de CC-3030, donde fvargas tiene tope de 80.000.000: lo más probable es que la solicitud esté imputada al centro equivocado. El agente no corrige el centro por su cuenta; la acción sugerida pide verificarlo con el solicitante.

## 6. Diseño del adaptador SAP real

**OData V2 `API_PURCHASEORDER_PROCESS_SRV`** (S/4HANA), con la API de adjuntos `API_CV_ATTACHMENT_SRV` para la evidencia, y la carga por archivo como plan B.

Por qué, con una viabilidad no confirmada:

- Es una API liberada y documentada por SAP: estable entre versiones, con autorización estándar y sin desarrollo ABAP.
- Funciona por HTTPS y JSON desde Bun, sin las librerías nativas de RFC que exige `BAPI_PO_CREATE1`.
- Con S/4HANA Cloud se habilita con un *communication arrangement* del escenario de integración de órdenes de compra; on-premise, publicando el servicio en el Gateway.
- Si la empresa está en ECC, la misma interfaz `SapAdapter` se implementa sobre `BAPI_PO_CREATE1` detrás de SAP Integration Suite o de un servicio intermedio, sin tocar el agente. Integration Suite se justifica si ya existe en la empresa, porque suma licencia y operación.

**Mapeo del payload (7.4) a `A_PurchaseOrder` (creación profunda, cabecera y posiciones en una sola llamada):**

| Payload | Campo SAP | Nota |
|---|---|---|
| `sociedad` | `CompanyCode` | "1000" |
| `organizacion_compras` | `PurchasingOrganization` | "1000" |
| — | `PurchaseOrderType`, `PurchasingGroup` | Configuración del adaptador (por ejemplo `NB` y el grupo de compras de administración). |
| `proveedor.codigo_sap` | `Supplier` | |
| `moneda` | `DocumentCurrency` | |
| `condiciones_pago` | `PaymentTerms` | |
| `referencia.solicitud_id` | `CorrespncExternalReference` (o un campo propio de cabecera) | Clave de idempotencia. |
| `aprobador`, `excepciones`, `referencia.cotizacion_ref` | Texto de cabecera | Quién aprobó, cuándo, qué excepciones confirmó la analista. |
| `posiciones[].numero` | `to_PurchaseOrderItem.PurchaseOrderItem` | 10, 20, 30… |
| `posiciones[].descripcion` | `PurchaseOrderItemText` | 40 caracteres; el texto completo como texto largo de la posición. |
| `posiciones[].cantidad`, `unidad` | `OrderQuantity`, `PurchaseOrderQuantityUnit` | `UN`/`H`/`MES` se traducen a las unidades ISO configuradas en SAP. |
| `posiciones[].precio_unitario` | `NetPriceAmount` | **Convertido a neto:** las cotizaciones vienen con IVA incluido, y en SAP precio neto + `TaxCode` calcula el impuesto; `neto = precio / (1 + tasa)`, con la tasa de `indicadores-iva.json`. |
| `posiciones[].indicador_iva` | `TaxCode` | |
| `posiciones[].centro_costo` | `to_AccountAssignment.CostCenter`, con `AccountAssignmentCategory = "K"` | Cuenta de mayor por configuración. |
| `posiciones[].subarea` | Campo de imputación adicional (orden interna o campo propio) | No existe un campo estándar de subárea; se acuerda con contabilidad. |
| `aprobacion.pdf` | `API_CV_ATTACHMENT_SRV`, objeto `BUS2012` | Se adjunta después de crear la OC. |

**Autenticación y credenciales.** OAuth 2.0 *client credentials* (S/4HANA Cloud) o un usuario técnico de comunicación con permisos mínimos (crear y consultar OC, adjuntar documentos). Las credenciales viven solo en el gestor de secretos del backend (variables de entorno del despliegue o un *vault*), nunca en el agente, el prompt, el front ni los logs. Cada escritura OData pide antes su token CSRF.

**Idempotencia y error parcial.**

- Antes de crear, `buscarOrdenPorReferencia(solicitud_id)` consulta `A_PurchaseOrder` filtrando por la referencia. Si existe, devuelve ese número.
- Ante un timeout o un error de red al crear, nunca se reintenta a ciegas: primero se vuelve a consultar por la referencia.
- La creación profunda es atómica (cabecera y posiciones se crean juntas o no se crea nada), así que el error parcial posible es el adjunto. Si la OC se creó pero el adjunto falló, se registra en `control.csv` como "creada sin evidencia" y se reintenta solo el adjunto, sin volver a crear la OC.
- Los errores de negocio de SAP (proveedor bloqueado, período cerrado) se devuelven como `{ ok: false, error }` con el mensaje de SAP.

**Plan B si la conexión no es viable.** El agente ya hace todo el trabajo de validación y armado; lo único que cambia es el último paso:

1. `oc_crear` deja la OC lista para pegar en ME21N, en el orden de los campos de la transacción.
2. Genera un archivo de carga masiva (CSV para SAP S/4HANA Migration Cockpit o LSMW) con las OC aprobadas del día.
3. La analista crea la OC y le escribe al agente el número que asignó SAP, para que `control.csv` siga midiendo resultado y retroactivas.

Aun sin integración, se elimina la validación de memoria y casi toda la digitación.

## 7. Lectura del proceso

*Para la dirección.* Una OC retroactiva es la que se crea cuando la factura ya llegó: la compra se hizo antes de tener orden, cotización comparada y aprobación sobre el monto. En los datos del reto, sol-005 es un caso típico. La factura es del 10 de agosto, la solicitud del 27 y la aprobación del 28, y el correo del líder lo dice: "ya llegó la factura, por favor crear la OC para poder radicarla". Además, la solicitante es la misma analista de compras que crea la OC, de modo que no hay separación de funciones.

El problema no es administrativo. Cuando la OC llega después, el presupuesto no se compromete a tiempo, nadie compara la cotización antes de comprar y la aprobación queda como un trámite para poder pagar, sin control real. Hoy no se sabe cuántas compras siguen ese camino. Desde ahora cada intento queda en `out/control.csv` con la marca `retroactiva`, y el indicador es directo: OC retroactivas sobre OC creadas, por centro de costo y por mes.

Propongo cuatro cambios:

1. **Política "sin OC no hay pago"**, con una excepción explícita para compras menores bajo un monto definido.
2. **Solicitud antes de comprar:** el agente puede procesar la solicitud y la cotización apenas llegan, antes de la factura, así crear la OC a tiempo cuesta menos que saltársela.
3. **Separación de funciones:** quien solicita no crea su propia OC.
4. **Reporte mensual** del porcentaje de retroactivas por centro, enviado a cada líder.

La decisión de tolerarlas con marca o rechazarlas es de la dirección; con este indicador se toma con datos.

## 8. Decisiones y trade-offs

1. **Ciclo propio sobre la Messages API.** El ciclo, los topes y la confirmación están en `src/agent/loop.ts` y hablan con una interfaz propia (`LlmAdapter`). *Descartado:* el Tool Runner del SDK y los frameworks de agentes (LangChain, Agent SDK), porque acoplan el ciclo al proveedor y el PRD exige que cambiar de proveedor no toque el ciclo. *Costo:* mantener a mano el bucle, la validación de argumentos y el reenvío del contenido del asistente.
2. **`oc_crear` no confía en el modelo.** Vuelve a leer el paquete, revalida, reconstruye el payload y lo compara campo por campo con el recibido; cualquier diferencia rechaza la creación. *Descartado:* crear con el payload que manda el modelo después de una validación previa, porque el modelo podría "arreglar" un monto (riesgo explícito del PRD §10). *Costo:* trabajo duplicado en cada creación (milisegundos).
3. **CA3 lo hace cumplir el backend, no solo el prompt.** `confirmado: true` solo se acepta para un caso que quedó pendiente en un turno anterior. *Descartado:* confiar en que el prompt baste, porque un modelo puede interpretar mal "no la crees hasta que confirme". *Costo:* el backend lleva estado de casos pendientes por sesión.
4. **Parseo determinista con expresiones regulares.** Cotización, factura y aprobación se leen con funciones puras probadas contra los 6 textos reales. *Descartado:* extraer los campos con el modelo, porque los montos y fechas son justo lo que el modelo no debe producir (CA2), y la extracción no sería reproducible en `demo.ts`. *Costo:* formatos muy distintos a los de los fixtures requieren ampliar los patrones.
5. **Front en HTML y JavaScript sin paso de build.** *Descartado:* React con Vite, porque agrega build, dependencias y configuración de despliegue para una pantalla de chat. *Costo:* el renderizado se escribe a mano (sin `innerHTML`, para que el texto del modelo no inyecte HTML).
6. **Coincidencia exacta del nombre normalizado en RC1.** *Descartado:* coincidencia aproximada (Levenshtein), porque un falso positivo crea la OC a un acreedor equivocado. *Costo:* un nombre mal escrito bloquea y requiere el NIT.
7. **Despliegue en Vercel con estado en Redis.** Link estable, HTTPS y sin servidor que administrar. Como cada instancia de Vercel tiene su propia memoria y su propio `/tmp`, en Vercel las sesiones, la numeración e idempotencia de OC (`SapRedis`, con `SET NX` para no duplicar) y el log de control van a Upstash Redis (plan gratis del Marketplace de Vercel). Redis solo se activa con `VERCEL=1` o `ALMACEN=redis`: en local, en la demo, en las pruebas y en Docker todo sigue en archivos de `out/`, como pide el PRD, aunque la CLI de Vercel deje `REDIS_URL` en `.env.local`. El cliente es el `RedisClient` que trae Bun, sin dependencias nuevas. *Descartado:* mantener el estado solo en memoria, porque una prueba real mostró que un mensaje que cae en otra instancia (por un despliegue nuevo) pierde la conversación; una base de datos relacional, porque es un no-objetivo del PRD y Redis basta para claves simples con expiración; y Railway como principal (la cuenta no tiene plan activo), que queda listo como alternativa de un solo proceso.
8. **`modulo/` sin copias divergentes.** Las herramientas de `modulo/tools/oc.ts` reexportan `src/tools/oc.ts`. `agent.md` y `SKILL.md` se generan con `bun run modulo` desde `agent/prompt.md` y `src/knowledge/ordenes-compra.md`, y una prueba falla si difieren. *Descartado:* que la app leyera los archivos de `modulo/`, porque sacaría el prompt y el conocimiento de las rutas que pide el PRD (6.5); y los enlaces simbólicos, que se rompen en Windows y en algunos clones de git.
9. **Prompt y conocimiento en inglés.** *Descartado:* escribirlos en español. Lo que lee el modelo en inglés ocupa menos tokens y evita mezclar idiomas en las instrucciones; los datos de negocio y las respuestas siguen en español. *Costo:* el prompt debe insistir en responder siempre en español.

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

| Historia | Estado | Evidencia | Qué falta para producción |
|---|---|---|---|
| HU-1 · Leer el paquete | Hecho | `oc_leer_paquete` (`src/tools/paquete.ts`, `parsers.ts`); `tests/leer-paquete.test.ts`, `tests/parsers.test.ts` | Leer `.xlsx` y PDF reales (la herramienta P1 `oc_leer_excel` no se hizo) y el correo directo desde el buzón. |
| HU-2 · Validar contra maestros | Hecho | `oc_validar`, `src/tools/reglas.ts`; `tests/reglas.test.ts`, `tests/validar.test.ts` | Consultar los maestros en SAP en tiempo real en lugar de los JSON. |
| HU-3 · Construir el payload | Hecho | `oc_construir_payload`, `src/tools/payload.ts`, `out/<caso>/trazabilidad.json`; `tests/crear.test.ts` | Mapeo definitivo de unidades, subárea y cuentas con contabilidad (sección 6). |
| HU-4 · Evidencia de aprobación | Hecho (P0 y P1) | `oc_generar_evidencia`, `src/tools/evidencia.ts`: `aprobacion.txt` con sha256 y `aprobacion.pdf` | Adjuntar el PDF a la OC en SAP (`API_CV_ATTACHMENT_SRV`) y, si auditoría lo exige, firma digital. |
| HU-5 · Crear la OC en SAP simulado | Hecho | `oc_crear`, `src/tools/crear.ts`, `src/sap/mock.ts` y `src/sap/redis.ts`, `out/sap/ordenes.jsonl`, `out/control.csv` (o Redis en Vercel); `tests/crear.test.ts`, `tests/redis.test.ts`, `demo.ts` | Adaptador real (sección 6). |
| HU-6 · Manejo de errores | Hecho | Errores `{ ok: false, error }` con qué pedir al solicitante; `tests/leer-paquete.test.ts`, `tests/agente.test.ts` | Alertas operativas (errores de SAP y del proveedor del modelo) hacia un canal de soporte. |
| Bonus 9.4 · Módulo reutilizable | Hecho | `modulo/`; `tests/modulo.test.ts` | — |

Para producción, además: autenticación de usuarios (no-objetivo del reto), retención y anonimización de `out/log.jsonl`, y monitoreo de costo por caso.

## 11. Uso de IA

| Asistente | Para qué lo usé |
|---|---|
| Claude (chat) | diseño de la solución, análisis del PRD y de los casos, ajuste de prompts |
| Claude Code | construcción del código por etapas (base, HU-1 a HU-6, ciclo del agente, front, despliegue, módulo), pruebas, verificación en navegador headless y en el link público |
| Codex | Contra-agente de desarrollo y validador de código. Agente en calidad de revisor de seguridad e integridad. |

Cómo trabajé con ellos: el PRD como fuente de verdad, un archivo de reglas permanentes para el asistente, un plan con la tabla de casos esperados antes de escribir código, verificación con `bun test`, `bunx tsc --noEmit` y `bun run demo.ts` en cada etapa. Segmenté el desarrollo en diversos bloques auditables y realicé diferentes revisiones de código e integridad para que el auditor, con y sin contexto, pueda validar las acciones.

Qué descarté de lo que me propusieron y por qué:

- El asistente propuso detectar negaciones en "Aprobado" ("No aprobado" → falso); lo descarté para seguir la regla literal del PRD y dejé el riesgo documentado (supuesto 7).
- Propuso reportar la factura como faltante solo cuando el correo la declaraba; lo cambié para cumplir HU-1 tal como está escrita (supuesto 1).
- Propuso el prompt en español; lo pasé a inglés (supuesto 31).

Qué revisé a mano: estructura de código, organización, riesgos y segmentación del desarrollo, uso de metodologías, buenas prácticas y las decisiones específicas en los supuestos.

## 12. Riesgos de producción

| Riesgo | Mitigación |
|---|---|
| La conexión a SAP no es viable a corto plazo. | Plan B de la sección 6: OC lista para pegar en ME21N o archivo de carga masiva; el agente sigue validando y generando la evidencia. |
| El modelo altera un monto o un código para que "cuadre". | Los valores salen de herramientas deterministas; `oc_crear` reconstruye el payload y rechaza cualquier diferencia (`tests/crear.test.ts`, `tests/seguridad.test.ts`). |
| El modelo crea sin confirmación humana. | El backend rechaza `confirmado: true` en el mismo turno en que aparecen las confirmaciones (`tests/agente.test.ts`). |
| Inyección de instrucciones en los textos del paquete (cuerpo del correo, cotización). | Los textos llegan al modelo como datos dentro de resultados de herramientas; aunque el modelo obedeciera, no puede saltarse `oc_validar` ni alterar el payload, y `oc_crear` revalida todo. |
| Un correo dice "No aprobado" y se toma como aprobado (supuesto 7). | RC2 exige además que el remitente sea aprobador del centro, y la evidencia con el texto completo acompaña la OC. En producción: detección de negaciones o confirmación del líder por un flujo propio. |
| En Vercel, un mensaje puede caer en una instancia distinta a la del anterior (despliegue nuevo, inactividad o tráfico). | Sesiones, OC y log de control viven en Redis y cualquier instancia continúa la conversación (`tests/redis.test.ts` simula el turno 1 en una instancia y el "confirmo" en otra; verificado en vivo redesplegando entre dos mensajes). La evidencia y la trazabilidad de `out/<caso>/` se regeneran de forma determinista en cada instancia. |
| Una ejecución local escribe en el Redis de producción. | Redis solo se activa con `VERCEL=1` o `ALMACEN=redis`; las pruebas de Redis usan una variable propia (`REDIS_URL_PRUEBA`) para no tocar el almacén real. |
| Gasto descontrolado de la clave desde el link público. | Límite por IP, tope de iteraciones por turno y de tokens por sesión; en producción, autenticación y tope de gasto diario. |
| Filtración de la clave del modelo. | Solo en variables de entorno del backend; filtro en respuestas y logs; `.env` fuera de git y de la imagen Docker; ninguna clave en el historial del repositorio. |
| Maestros desactualizados (proveedor desactivado, aprobador que cambió de rol). | En producción, consultar proveedores y aprobadores en SAP en tiempo real (`SapAdapter.consultarProveedor`). |
| Datos personales (emails) en `out/log.jsonl`. | Política de retención, acceso restringido al log y anonimización para analítica. |
| El proveedor del modelo no responde o declina. | Timeout configurable con mensaje claro, reintento del SDK, fallback del lado del servidor y `demo.ts` como camino sin modelo. |
