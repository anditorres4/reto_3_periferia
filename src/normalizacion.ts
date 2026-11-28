export const quitarDiacriticos = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "")

export const normalizarEmail = (s: string): string => quitarDiacriticos(s).trim().toLowerCase()
