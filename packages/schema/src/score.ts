import { v } from '@oxog/vld'

const limit = 1_000_000
const amount = v.number().min(-limit).max(limit).refine(Number.isFinite, 'Expected a finite number.')
const pointMap = v.record(v.string(), amount)

/** Points for a numeric answer. A missing bound leaves that side open. */
export const scoreRangeSchema = v.strictObject({ min: amount.exactOptional(), max: amount.exactOptional(), points: amount })
/** How one answer adds to a score. `points` reads option keys, `cells` reads matrix rows, `ranges` and `multiply` read numbers. */
export const scoreQuestionSchema = v.strictObject({
  value: v.string().min(1).max(64), source: v.string().min(1).max(2_000),
  points: pointMap.exactOptional(), cells: v.record(v.string(), pointMap).exactOptional(),
  ranges: v.array(scoreRangeSchema).max(50).exactOptional(), multiply: amount.exactOptional(),
})
export const scoreQuestionsSchema = v.array(scoreQuestionSchema).max(200)
export type ScoreRange = v.infer<typeof scoreRangeSchema>
export type ScoreQuestion = v.infer<typeof scoreQuestionSchema>
