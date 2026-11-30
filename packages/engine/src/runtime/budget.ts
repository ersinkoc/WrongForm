export const MAX_EVALUATION_STEPS = 200_000

export class EvaluationBudget {
  private remainingSteps: number
  private stopped = false

  constructor(limit = MAX_EVALUATION_STEPS) {
    this.remainingSteps = Number.isSafeInteger(limit) && limit >= 0 ? Math.min(limit, MAX_EVALUATION_STEPS) : MAX_EVALUATION_STEPS
  }

  get exhausted(): boolean {
    return this.stopped
  }

  spend(steps = 1): boolean {
    if (this.stopped) return false
    if (Number.isSafeInteger(steps) && steps >= 0 && steps <= this.remainingSteps) {
      this.remainingSteps -= steps
      return true
    }
    this.remainingSteps = 0
    this.stopped = true
    return false
  }
}
