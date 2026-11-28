# Reto 03 · Agente "Órdenes de Compra SAP"

Agente conversacional que lee el paquete de una solicitud de compra, lo valida contra los maestros, construye la OC y la crea en un SAP simulado. Especificación: PRD del Reto 03 de Periferia IT Group. Planteamiento: [SOLUCION.md](SOLUCION.md).

**Link de prueba:** https://reto-03-ordenes-compra.vercel.app (sin clave de acceso).

## Requisitos

- [Bun](https://bun.sh) 1.4 o superior (probado con 1.4.5). Docker es opcional.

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
| `MAX_TOKENS_SESION` | Tope de tokens (entrada + salida, incluidos los leídos de caché) por conversación. | `3000000` |
| `LLM_TIMEOUT_MS` | Timeout de cada llamada al modelo. | `120000` |
| `PORT` | Puerto HTTP. | `3000` |
| `LIMITE_SOLICITUDES` | Solicitudes por IP a `/api/chat` y `/api/reiniciar` dentro de la ventana. | `30` |
| `LIMITE_VENTANA_MS` | Ventana del límite por IP. | `600000` (10 min) |
| `REDIS_URL` (o `KV_URL`) | Redis compartido para sesiones, OC y log de control. Se usa solo en Vercel (`VERCEL=1`) o con `ALMACEN=redis`; en local, en la demo y en Docker todo vive en `out/` y en memoria aunque la variable exista. | — |
| `ALMACEN` | `redis` para usar Redis fuera de Vercel (por ejemplo, Docker con varias réplicas). | — |
| `REINICIAR_TOKEN` | Si se define, `POST /api/reiniciar` exige el encabezado `x-reiniciar-token`. | — |

## Con Docker

```bash
docker compose up --build        # lee ANTHROPIC_API_KEY y demás variables de .env
```

La imagen (`oven/bun:1-slim`) instala dependencias de producción, copia `agent/`, `src/`, `web/` y `fixtures/`, y crea `out/` al arrancar. `.env` nunca entra en la imagen (`.dockerignore`). En una máquina con Docker la construcción tarda unos 20 s y el contenedor responde `/api/health` en menos de 2 s.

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
| `GET` | `/api/health` | `{ ok, provider, model, storage }`, sin claves. `storage` es `redis` o `memoria`. |
| `GET` | `/api/control` | El log de control (`control.csv`) que consume contabilidad, desde `out/` o desde Redis. |
| `POST` | `/api/reiniciar` | Vacía `out/` y cierra las sesiones para empezar la demo desde cero (la siguiente OC vuelve a ser 4500000001). |

`/api/chat` y `/api/reiniciar` tienen límite de solicitudes por IP; al superarlo responden 429 con `Retry-After`.

Cada `toolCalls[]` trae `{ id, nombre, argumentos (resumidos), ok, resumen, duracionMs }`. `needsConfirmation` es `true` cuando el turno termina con una OC armada pendiente de confirmación. Las sesiones viven en memoria. Cada mensaje, llamada al modelo (con tokens) y llamada a herramienta queda en `out/log.jsonl`.

Ejemplo:

```bash
curl -s -X POST localhost:3000/api/chat -H 'content-type: application/json'   -d '{"sessionId":"s1","message":"Procesa la solicitud sol-004 y no la crees hasta que yo lo confirme."}'
curl -s -X POST localhost:3000/api/chat -H 'content-type: application/json'   -d '{"sessionId":"s1","message":"confirmo"}'
```

## Módulo reutilizable (`modulo/`)

El agente empaquetado para otras plataformas, sin el servidor:

| Archivo | Qué es | Fuente |
|---|---|---|
| `modulo/agent.md` | Frontmatter (`description`, `mode: primary`, `permission: { edit: deny, bash: deny }`) y el system prompt. | Generado desde `agent/prompt.md`. |
| `modulo/skill/ordenes-compra/SKILL.md` | Frontmatter (`name`, `description`) y el conocimiento del proceso. | Generado desde `src/knowledge/ordenes-compra.md`. |
| `modulo/tools/oc.ts` | Las cinco herramientas `oc_*`. | Reexporta `src/tools/oc.ts`: son los mismos objetos que usa la app. |

Después de cambiar el prompt o el conocimiento, corre `bun run modulo`. `tests/modulo.test.ts` falla si `modulo/` no coincide con su fuente, y además procesa sol-001 de punta a punta importando solo `modulo/tools/oc.ts`.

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
modulo/                    agente empaquetado (bonus 9.4)
scripts/generar-modulo.ts  genera modulo/agent.md y SKILL.md desde su fuente
fixtures/                  datos entregados (solo lectura)
out/                       generado en ejecución
```

## Link de prueba

**https://reto-03-ordenes-compra.vercel.app**

Sin clave de acceso. `POST /api/reiniciar` está protegido con `REINICIAR_TOKEN` (el valor se entrega aparte, no está en el repositorio).

## Despliegue en Vercel (activo)

Vercel detecta Hono y usa `index.ts` (raíz) como punto de entrada: exporta la app en lugar de llamar a `Bun.serve`, que en local y en Docker hace `src/server.ts`. `vercel.json` fija el runtime Bun 1.4, copia `web/` a `public/` en el build (Vercel sirve los estáticos desde su CDN e ignora `serveStatic`), incluye `fixtures/`, `agent/` y `src/knowledge/` en la función y sube el tiempo máximo a 300 s. Como el código desplegado es de solo lectura, al arrancar se copian esas carpetas a `/tmp/reto-03` y `out/` vive ahí.

```bash
vercel link --yes --project reto-03-ordenes-compra --scope <tu-equipo>
grep '^ANTHROPIC_API_KEY=' .env | cut -d= -f2- | tr -d '
' | vercel env add ANTHROPIC_API_KEY production --force
printf '%s' '<un valor secreto>' | vercel env add REINICIAR_TOKEN production --force
vercel deploy --prod --yes
curl https://reto-03-ordenes-compra.vercel.app/api/health
```

Estado compartido: en Vercel cada instancia de la función tiene su propia memoria y su propio `/tmp`, y un mensaje puede caer en una instancia distinta a la del anterior (por un despliegue nuevo, inactividad o tráfico). Por eso, con `REDIS_URL` configurado (Upstash Redis del Marketplace de Vercel, plan gratis), las sesiones, la numeración e idempotencia de OC y el log de control viven en Redis y cualquier instancia continúa la conversación. `out/<caso>/` (evidencia y trazabilidad) se regenera de forma determinista en cada instancia. Para crear el almacén: `vercel integration add upstash/upstash-kv --plan free -m primaryRegion=iad1` (la primera vez pide aceptar los términos de Upstash en el navegador).

## Despliegue alternativo en Railway

El repositorio incluye `railway.json`: construye con el `Dockerfile`, revisa salud en `/api/health` y corre una sola réplica (las sesiones viven en memoria). Railway asigna `PORT`.

Requisitos: CLI de Railway (`npm i -g @railway/cli`) y una cuenta con plan activo (el periodo de prueba no permite crear proyectos).

```bash
railway login
railway init --name reto-03-ordenes-compra
railway add --service agente
grep '^ANTHROPIC_API_KEY=' .env | cut -d= -f2- | railway variable set ANTHROPIC_API_KEY --stdin --service agente --skip-deploys
railway variable set REINICIAR_TOKEN=<un valor secreto> --service agente --skip-deploys
railway up --service agente --detach
railway domain --service agente          # genera la URL pública
```

La clave se lee de `.env` y entra por stdin, así no queda en el historial de la terminal.

Verificación:

```bash
curl https://<dominio>/api/health        # { ok: true, provider: "anthropic", model: ... }
curl -X POST https://<dominio>/api/reiniciar -H "x-reiniciar-token: <el valor secreto>"
```
