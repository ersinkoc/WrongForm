export function equalWidths(count: number): number[] {
  const part = 100 / count
  return Array.from({ length: count }, (_, index) => index === count - 1 ? 100 - part * (count - 1) : part)
}

export function changeWidth(widths: readonly number[], index: number, value: number): number[] {
  const current = widths[index]
  if (current === undefined || widths.length < 2 || value <= 0 || value >= 100 || !Number.isFinite(value)) return [...widths]
  const scale = (100 - value) / (100 - current)
  return widths.map((width, column) => column === index ? value : width * scale)
}
