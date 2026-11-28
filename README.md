# Reto 03 · Agente "Órdenes de Compra SAP"

Agente conversacional que lee el paquete de una solicitud de compra, lo valida contra los maestros, construye la OC y la crea en un SAP simulado. Especificación: PRD del Reto 03 de Periferia IT Group. Planteamiento: [SOLUCION.md](SOLUCION.md).

## Requisitos

- [Bun](https://bun.sh) 1.1 o superior.

## Levantar en local

```bash
bun install
cp .env.example .env    # completa LLM_PROVIDER, LLM_MODEL y LLM_API_KEY
bun run dev
```

`bun run dev` levanta el backend y sirve el front (`web/`) en el mismo proceso: http://localhost:3000.

## Variables de entorno

| Variable | Uso | Por defecto |
|---|---|---|
| `LLM_PROVIDER` | Proveedor del modelo. | — |
| `LLM_MODEL` | Modelo. | — |
| `LLM_API_KEY` | Clave del proveedor. Solo la lee el backend; nunca se expone. | — |
| `PORT` | Puerto HTTP. | `3000` |
| `MAX_ITERACIONES_TURNO` | Tope de iteraciones herramienta → modelo por turno. | `25` |
| `MAX_TOKENS_SESION` | Tope de tokens por sesión. | `200000` |
| `LLM_TIMEOUT_MS` | Timeout de cada llamada al modelo. | `60000` |

## Verificación sin modelo

```bash
bun run demo.ts     # procesa los 6 casos de fixtures/ llamando a las herramientas
bun test
bunx tsc --noEmit
```

`demo.ts` limpia `out/` al inicio y no necesita clave.

## API

| Método | Ruta | Respuesta |
|---|---|---|
| `GET` | `/api/health` | `{ ok, provider, model }` |

## Estructura

```
agent/prompt.md            comportamiento (system prompt)
src/knowledge/             conocimiento del proceso y reglas
src/tools/                 herramientas (contrato PRD 6.2)
src/schemas.ts             esquemas zod de maestros, paquete y OrdenCompra
src/datos/carga.ts         carga y validación de fixtures sin lanzar
src/sap/                   interfaz SapAdapter y mock sobre out/sap/
src/llm/adapter.ts         interfaz propia del proveedor LLM
src/server.ts              API HTTP (Hono)
web/                       front de chat
fixtures/                  datos entregados (solo lectura)
out/                       generado en ejecución
```

## Link de prueba

_Pendiente de despliegue._
