import { crearAdapterDesdeEntorno, crearApp, prepararDirectorioDeTrabajo, prepararOut } from "./aplicacion"
import { leerConfiguracion } from "./config"

const config = leerConfiguracion()
const adapter = crearAdapterDesdeEntorno(config)
const directorio = await prepararDirectorioDeTrabajo()
await prepararOut(directorio)
const app = crearApp({ directory: directorio, config, adapter })

Bun.serve({ port: config.puerto, fetch: app.fetch, idleTimeout: 255 })
console.log(`Agente OC en http://localhost:${config.puerto} · modelo ${config.modelo}${adapter ? "" : " · sin ANTHROPIC_API_KEY"}`)
