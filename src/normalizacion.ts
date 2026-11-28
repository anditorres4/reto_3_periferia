import { SUFIJOS_SOCIETARIOS } from "./knowledge/reglas"

export const quitarDiacriticos = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "")

export const normalizarEmail = (s: string): string => quitarDiacriticos(s).trim().toLowerCase()

const RE_SUFIJO = new RegExp(`\\s(?:${SUFIJOS_SOCIETARIOS.join("|")})$`)

const quitarSufijos = (s: string): string => {
  const sin = s.replace(RE_SUFIJO, "")
  return sin === s || sin === "" ? s : quitarSufijos(sin)
}

export const normalizarNombre = (s: string): string =>
  quitarSufijos(
    quitarDiacriticos(s)
      .toLowerCase()
      .replace(/\./g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .replace(/\b([a-z])\s(?=[a-z]\b)/g, "$1")
      .trim(),
  )
