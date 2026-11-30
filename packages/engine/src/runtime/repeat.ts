import { v } from '@oxog/vld'

const repeatLimit = v.number().int().min(0).max(500)

export function repeatLimits(props: Record<string, unknown>): { min: number; max: number; dynamic: boolean } {
  const min = repeatLimit.safeParse(props.min).data ?? 0
  const max = Math.max(min, repeatLimit.safeParse(props.max).data ?? 50)
  return { min, max, dynamic: typeof props.count === 'string' }
}

export function repeatCount(count: unknown, limits: { min: number; max: number }): number {
  const rounded = typeof count === 'number' && Number.isFinite(count) ? Math.trunc(count) : limits.min
  return Math.max(limits.min, Math.min(limits.max, rounded))
}
