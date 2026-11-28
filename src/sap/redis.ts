import type { RedisClient } from "bun"
import { CLAVES } from "../almacen/redis"
import { cargarMaestros } from "../datos/carga"
import { OrdenCompra } from "../schemas"
import type { SapAdapter } from "./adapter"
import { PRIMER_NUMERO_OC } from "./mock"

type Registro = { numero_oc: string; fecha: string; orden: OrdenCompra }

export class SapRedis implements SapAdapter {
  constructor(
    private readonly directory: string,
    private readonly redis: RedisClient,
    private readonly ahora: () => Date = () => new Date(),
  ) {}

  async consultarProveedor(nit: string): Promise<{ codigo_sap: string; activo: boolean } | null> {
    const maestros = await cargarMaestros(this.directory)
    if (!maestros.ok) throw new Error(maestros.error)
    const p = maestros.data.proveedores.find((x) => x.nit === nit)
    return p ? { codigo_sap: p.codigo_sap, activo: p.activo } : null
  }

  async crearOrden(orden: OrdenCompra): Promise<{ numero_oc: string; fecha: string }> {
    const valida = OrdenCompra.parse(orden)
    const clave = CLAVES.orden(valida.referencia.solicitud_id)
    const previa = await this.leer(clave)
    if (previa) return { numero_oc: previa.numero_oc, fecha: previa.fecha }
    const numero_oc = String(PRIMER_NUMERO_OC - 1 + (await this.redis.incr(CLAVES.contadorOc)))
    const registro: Registro = { numero_oc, fecha: this.ahora().toISOString(), orden: valida }
    // NX evita que dos instancias creen dos OC para la misma solicitud al mismo tiempo.
    const guardada = await this.redis.set(clave, JSON.stringify(registro), "NX")
    if (guardada === null) {
      const ganadora = await this.leer(clave)
      if (ganadora) return { numero_oc: ganadora.numero_oc, fecha: ganadora.fecha }
    }
    return { numero_oc: registro.numero_oc, fecha: registro.fecha }
  }

  async buscarOrdenPorReferencia(solicitud_id: string): Promise<{ numero_oc: string } | null> {
    const r = await this.leer(CLAVES.orden(solicitud_id))
    return r ? { numero_oc: r.numero_oc } : null
  }

  private async leer(clave: string): Promise<Registro | null> {
    const texto = await this.redis.get(clave)
    return texto === null ? null : (JSON.parse(texto) as Registro)
  }
}
