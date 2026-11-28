export type Decision = { permitido: true } | { permitido: false; reintentarEnS: number }

export class LimitadorPorIp {
  private readonly marcas = new Map<string, number[]>()

  constructor(
    private readonly maximo: number,
    private readonly ventanaMs: number,
    private readonly ahora: () => number = () => Date.now(),
  ) {}

  registrar(ip: string): Decision {
    const t = this.ahora()
    const vigentes = (this.marcas.get(ip) ?? []).filter((m) => t - m < this.ventanaMs)
    if (vigentes.length >= this.maximo) {
      this.marcas.set(ip, vigentes)
      const masAntigua = vigentes[0] ?? t
      return { permitido: false, reintentarEnS: Math.max(1, Math.ceil((masAntigua + this.ventanaMs - t) / 1000)) }
    }
    vigentes.push(t)
    this.marcas.set(ip, vigentes)
    if (this.marcas.size > 10_000) this.purgar(t)
    return { permitido: true }
  }

  private purgar(t: number): void {
    for (const [ip, marcas] of this.marcas) {
      if (marcas.every((m) => t - m >= this.ventanaMs)) this.marcas.delete(ip)
    }
  }
}

// Detrás del proxy de la plataforma la IP real llega en x-forwarded-for; el primer valor es el cliente.
export const ipDe = (cabecera: (nombre: string) => string | undefined): string =>
  cabecera("x-forwarded-for")?.split(",")[0]?.trim() || cabecera("x-real-ip")?.trim() || "local"
