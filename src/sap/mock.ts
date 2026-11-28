import { appendFile, mkdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { cargarMaestros } from "../datos/carga"
import { OrdenCompra } from "../schemas"
import type { SapAdapter } from "./adapter"

export const PRIMER_NUMERO_OC = 4500000001
export const RUTA_ORDENES = "out/sap/ordenes.jsonl"

type Registro = { numero_oc: string; fecha: string; orden: OrdenCompra }

export class SapMock implements SapAdapter {
  private cola: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly directory: string,
    private readonly ahora: () => Date = () => new Date(),
  ) {}

  async consultarProveedor(nit: string): Promise<{ codigo_sap: string; activo: boolean } | null> {
    const maestros = await cargarMaestros(this.directory)
    if (!maestros.ok) throw new Error(maestros.error)
    const p = maestros.data.proveedores.find((x) => x.nit === nit)
    return p ? { codigo_sap: p.codigo_sap, activo: p.activo } : null
  }

  crearOrden(orden: OrdenCompra): Promise<{ numero_oc: string; fecha: string }> {
    return this.enSerie(async () => {
      const valida = OrdenCompra.parse(orden)
      const registros = await this.leerRegistros()
      const numero_oc = String(PRIMER_NUMERO_OC + registros.length)
      const fecha = this.ahora().toISOString()
      const registro: Registro = { numero_oc, fecha, orden: valida }
      await mkdir(join(this.directory, "out/sap"), { recursive: true })
      await appendFile(join(this.directory, RUTA_ORDENES), `${JSON.stringify(registro)}\n`, "utf8")
      return { numero_oc, fecha }
    })
  }

  async buscarOrdenPorReferencia(solicitud_id: string): Promise<{ numero_oc: string } | null> {
    await this.cola
    const r = (await this.leerRegistros()).find((x) => x.orden.referencia.solicitud_id === solicitud_id)
    return r ? { numero_oc: r.numero_oc } : null
  }

  // Serializa escrituras: dos creaciones concurrentes no deben leer el mismo conteo y repetir número.
  private enSerie<T>(tarea: () => Promise<T>): Promise<T> {
    const siguiente = this.cola.then(tarea, tarea)
    this.cola = siguiente.catch(() => undefined)
    return siguiente
  }

  private async leerRegistros(): Promise<Registro[]> {
    let contenido: string
    try {
      contenido = await readFile(join(this.directory, RUTA_ORDENES), "utf8")
    } catch (e) {
      if (e instanceof Error && "code" in e && e.code === "ENOENT") return []
      throw e
    }
    return contenido
      .split("\n")
      .filter((l) => l.trim() !== "")
      .map((l) => JSON.parse(l) as Registro)
  }
}
