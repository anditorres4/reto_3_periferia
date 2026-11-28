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
| `typescript` (dev) | `tsc --noEmit` para la verificación de tipos estricta. | — |
| `@types/bun` (dev) | Tipos de `Bun.*` y `bun:test`. | — |

## 3. Ciclo del agente

_Pendiente._

## 4. Elección del modelo

_Pendiente._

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

_Pendiente._

## 9. Supuestos

_Pendiente._

## 10. Cobertura

_Pendiente._

## 11. Uso de IA

_Pendiente._

## 12. Riesgos

_Pendiente._
