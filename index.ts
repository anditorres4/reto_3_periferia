import type { Hono } from "hono"
import { crearAdapterDesdeEntorno, crearApp, prepararDirectorioDeTrabajo, prepararOut } from "./src/aplicacion"
import { leerConfiguracion } from "./src/config"

// Punto de entrada solo para Vercel (preset Hono): exporta la app en lugar de llamar a Bun.serve,
// que en local y en Docker hace src/server.ts.
const config = leerConfiguracion()
const directorio = await prepararDirectorioDeTrabajo()
await prepararOut(directorio)
const app: Hono = crearApp({ directory: directorio, config, adapter: crearAdapterDesdeEntorno(config) })

export default app
