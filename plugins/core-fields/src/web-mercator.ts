export interface MapPoint {
  readonly latitude: number
  readonly longitude: number
}

export const tileSize = 256
const maxLatitude = 85.05112878

/** Position in pixels on the square world map of a zoom level. */
export function project({ latitude, longitude }: MapPoint, zoom: number) {
  const world = tileSize * 2 ** zoom
  const angle = Math.max(-maxLatitude, Math.min(maxLatitude, latitude)) * Math.PI / 180
  return { x: (longitude + 180) / 360 * world, y: (1 - Math.asinh(Math.tan(angle)) / Math.PI) / 2 * world }
}

export function unproject({ x, y }: { readonly x: number; readonly y: number }, zoom: number): MapPoint {
  const world = tileSize * 2 ** zoom
  const wrapped = ((x % world) + world) % world
  const inside = Math.max(0, Math.min(world, y))
  return { latitude: Math.atan(Math.sinh(Math.PI * (1 - 2 * inside / world))) * 180 / Math.PI, longitude: wrapped / world * 360 - 180 }
}

/** Moves the center by screen pixels and keeps it on the map. */
export function shift(center: MapPoint, zoom: number, x: number, y: number): MapPoint {
  const point = project(center, zoom)
  return unproject({ x: point.x + x, y: point.y + y }, zoom)
}

/** The tiles that cover the visible area, with their place on the screen. */
export function visibleTiles(center: MapPoint, zoom: number, width: number, height: number) {
  const count = 2 ** zoom
  const middle = project(center, zoom)
  const left = middle.x - width / 2
  const top = middle.y - height / 2
  const tiles = []
  for (let row = Math.max(0, Math.floor(top / tileSize)); row <= Math.min(count - 1, Math.floor((top + height - 1) / tileSize)); row++) {
    for (let column = Math.floor(left / tileSize); column <= Math.floor((left + width - 1) / tileSize); column++) {
      tiles.push({ z: zoom, x: ((column % count) + count) % count, y: row, left: column * tileSize - left, top: row * tileSize - top })
    }
  }
  return tiles
}
