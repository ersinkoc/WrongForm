import { v } from '@oxog/vld'

const seconds = v.number().int().positive().max(86_400)
export const timeLimitSecondsSchema = seconds
export const timingSettingsSchema = v.strictObject({
  limitSeconds: seconds.exactOptional(),
  onTimeout: v.enum(['submit', 'flag', 'block']).exactOptional(),
  warnAt: v.array(seconds).max(5).exactOptional(),
  trackQuestions: v.boolean().exactOptional(),
})
export type TimingSettings = v.infer<typeof timingSettingsSchema>
export const defaultTimeWarnings: readonly number[] = [60, 30]

interface TimedForm {
  readonly settings: { readonly mode: 'single' | 'wizard'; readonly timing?: TimingSettings | undefined }
  readonly pages: readonly { readonly id: string; readonly timeLimitSeconds?: number | undefined }[]
}

/** Page limits apply only while pages are shown one by one. */
export function pageTimeLimits({ settings, pages }: TimedForm): ReadonlyMap<string, number> {
  return new Map(settings.mode === 'wizard'
    ? pages.flatMap(page => page.timeLimitSeconds === undefined ? [] : [[page.id, page.timeLimitSeconds] as const]) : [])
}
