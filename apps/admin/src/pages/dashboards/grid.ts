export const columns = 12
export const rows = 256
export const widgetLimit = 48

export interface GridBox {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export interface DashboardCell extends GridBox {
  readonly widgetId: string
}

export function fitsGrid(cells: readonly DashboardCell[], candidate: GridBox, movingId?: string) {
  const { x, y, w, h } = candidate
  return x >= 0 && y >= 0 && w >= 1 && h >= 1 && x + w <= columns && y + h <= rows &&
    !cells.some(cell => cell.widgetId !== movingId &&
      x < cell.x + cell.w && cell.x < x + w && y < cell.y + cell.h && cell.y < y + h)
}

export function firstFreeCell(cells: readonly DashboardCell[], w: number, h: number) {
  if (cells.length >= widgetLimit) return undefined
  for (let y = 0; y + h <= rows; y++) {
    for (let x = 0; x + w <= columns; x++) {
      const box = { x, y, w, h }
      if (fitsGrid(cells, box)) return box
    }
  }
}
