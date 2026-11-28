# Reto 03 · Agente "Órdenes de Compra SAP"

Agente conversacional que lee el paquete de una solicitud de compra, lo valida contra los maestros, construye la OC y la crea en un SAP simulado. Especificación: PRD del Reto 03 de Periferia IT Group. Planteamiento: [SOLUCION.md](SOLUCION.md).

## Requisitos

- [Bun](https://bun.sh) 1.1 o superior.

## Levantar en local

```bash
bun install
cp .env.example .env    # completa ANTHROPIC_API_KEY
bun run dev
```

`bun run dev` levanta el backend y sirve el front (`web/`) en el mismo proceso: http://localhost:3000. Bun carga `.env` automáticamente. Sin `ANTHROPIC_API_KEY` el servidor arranca igual y el chat responde que falta la clave.

## Variables de entorno

| Variable | Uso | Por defecto |
|---|---|---|
| `ANTHROPIC_API_KEY` | Clave del proveedor. Solo la lee el backend; nunca aparece en respuestas, logs ni en el front. | — |
| `MODEL` | Modelo de Anthropic. | `claude-opus-5-5` |
| `MAX_ITERACIONES` | Tope de iteraciones herramienta → modelo por turno (CA1). | `25` |
| `MAX_TOKENS_SESION` | Tope de tokens (entrada + salida) por sesión. | `400000` |
| `LLM_TIMEOUT_MS` | Timeout de cada llamada al modelo. | `120000` |
| `PORT` | Puerto HTTP. | `3000` |

## Verificación sin modelo

```bash
bun run demo.ts     # procesa los 6 casos de fixtures/ llamando a las herramientas
bun test
bunx tsc --noEmit
```

`demo.ts` limpia `out/` al inicio y no necesita clave.

## Front

`web/` es HTML, CSS y JavaScript sin paso de build; el mismo backend lo sirve en `/`. Tiene accesos rápidos a los 6 casos y muestra cada llamada a herramienta como una fila plegable (verde si salió bien, roja si falló). La validación aparece con bloqueos en rojo, confirmaciones en amarillo y derivados en gris, la OC como formulario SAP y el número de OC creada con la ruta de la evidencia. Cuando el agente pide confirmación, el mensaje queda resaltado y aparecen los botones "Confirmo" y "No crear", que envían ese texto como un mensaje más. La conversación se guarda en el navegador y se recupera al recargar.

## API

| Método | Ruta | Cuerpo / respuesta |
|---|---|---|
| `POST` | `/api/chat` | `{ sessionId, message }` → `{ reply, toolCalls[], needsConfirmation, tokens: { turno, sesion, maxSesion } }` |
| `GET` | `/api/sessions/:id` | Historial de la sesión: turnos con texto, llamadas a herramientas y tokens; casos pendientes de confirmación. |
| `GET` | `/api/health` | `{ ok, provider, model }`, sin claves. |

Cada `toolCalls[]` trae `{ id, nombre, argumentos (resumidos), ok, resumen, duracionMs }`. `needsConfirmation` es `true` cuando el turno termina con una OC armada pendiente de confirmación. Las sesiones viven en memoria. Cada mensaje, llamada al modelo (con tokens) y llamada a herramienta queda en `out/log.jsonl`.

Ejemplo:

```bash
curl -s -X POST localhost:3000/api/chat -H 'content-type: application/json'   -d '{"sessionId":"s1","message":"Procesa la solicitud sol-004 y no la crees hasta que yo lo confirme."}'
curl -s -X POST localhost:3000/api/chat -H 'content-type: application/json'   -d '{"sessionId":"s1","message":"confirmo"}'
```

## Estructura

```
agent/prompt.md            comportamiento (system prompt)
src/knowledge/             conocimiento del proceso y reglas
src/tools/                 herramientas (contrato PRD 6.2)
src/schemas.ts             esquemas zod de maestros, paquete y OrdenCompra
src/datos/carga.ts         carga y validación de fixtures sin lanzar
src/sap/                   interfaz SapAdapter y mock sobre out/sap/
src/llm/adapter.ts         interfaz propia del proveedor LLM
src/llm/anthropic.ts       implementación con el SDK oficial de Anthropic
src/agent/                 ciclo del agente, registro de herramientas, sesiones y log
src/server.ts              API HTTP (Hono)
web/                       front de chat
fixtures/                  datos entregados (solo lectura)
out/                       generado en ejecución
```

## Link de prueba

_Pendiente de despliegue._
