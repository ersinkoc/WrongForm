import type { FormSchema, Page, PageId } from '@wrongform/schema'
import type { AnalyzedExpression, FormAnalysis } from '../analysis/analyze-form.js'
import { EvaluationBudget } from './budget.js'
import type { EvaluationResult } from './interpreter.js'

type Target = PageId | '$submit'

export class Navigation {
  readonly #rules = new Map<string, AnalyzedExpression>()
  readonly #positions: ReadonlyMap<PageId, number>
  readonly #stack: PageId[] = []
  readonly #visited = new Set<PageId>()

  readonly #schema: FormSchema
  readonly #visible: (page: PageId) => boolean
  readonly #evaluate: (expression: AnalyzedExpression, budget: EvaluationBudget) => EvaluationResult

  constructor(
    schema: FormSchema,
    analysis: FormAnalysis,
    visible: (page: PageId) => boolean,
    evaluate: (expression: AnalyzedExpression, budget: EvaluationBudget) => EvaluationResult,
  ) {
    this.#schema = schema
    this.#visible = visible
    this.#evaluate = evaluate
    for (const rule of analysis.inline) {
      if (rule.path[0] === 'pages' && rule.path[2] === 'next') this.#rules.set(rule.path.join('.'), rule)
    }
    this.#positions = new Map(schema.pages.map((page, index) => [page.id, index]))
    const first = this.#nextVisible(0)
    if (first !== '$submit') this.#record(first)
  }

  #nextVisible(start: number): Target {
    for (let index = start; index < this.#schema.pages.length; index++) {
      const page = this.#schema.pages[index]
      if (page && this.#visible(page.id)) return page.id
    }
    return '$submit'
  }

  current(): PageId | undefined {
    return this.#stack.at(-1)
  }

  hasVisited(page: PageId): boolean {
    return this.#visited.has(page)
  }

  #record(page: PageId): void {
    this.#visited.add(page)
    this.#stack.push(page)
  }

  #ruleTarget(page: Page, index: number, budget: EvaluationBudget): Target {
    if (!this.#visible(page.id)) return this.#nextVisible(index + 1)
    for (const [ruleIndex, rule] of (page.next ?? []).entries()) {
      const expression = this.#rules.get(`pages.${index}.next.${ruleIndex}.when`)
      if (!expression || this.#evaluate(expression, budget).value !== true) continue
      if (rule.goto === '$submit') return '$submit'
      const destination = this.#positions.get(rule.goto)
      return destination === undefined ? '$submit' : this.#nextVisible(destination)
    }
    return this.#nextVisible(index + 1)
  }

  #target(from: PageId | undefined, budget = new EvaluationBudget()): Target {
    const index = from === undefined ? undefined : this.#positions.get(from)
    const page = index === undefined ? undefined : this.#schema.pages[index]
    return page && index !== undefined ? this.#ruleTarget(page, index, budget) : this.#nextVisible(0)
  }

  enter(page: PageId, validateCurrent: () => boolean): boolean {
    if (!this.#visible(page) || this.current() === page) return false
    const previous = this.#stack.lastIndexOf(page)
    if (previous !== -1) {
      if (this.#schema.settings.wizard?.allowBack === false) return false
      this.#stack.length = previous + 1
      return true
    }
    if (this.#target(this.current()) !== page || !validateCurrent()) return false
    this.#record(page)
    return true
  }

  nextTarget(): Target | null {
    const budget = new EvaluationBudget()
    const destination = this.#target(this.current(), budget)
    if (budget.exhausted || (destination !== '$submit' && this.#stack.includes(destination))) return null
    return destination
  }

  getProgress() {
    return { current: this.current(), next: this.nextTarget(), previous: this.#previousTarget(), history: [...this.#stack] }
  }

  next(validateCurrent: () => boolean): Target {
    const current = this.current()
    if (current && !validateCurrent()) return current
    const destination = this.nextTarget()
    if (destination === null) return current ?? '$submit'
    if (destination !== '$submit') this.#record(destination)
    return destination
  }

  #previousTarget(): PageId | null {
    if (this.#schema.settings.wizard?.allowBack === false) return null
    for (let index = this.#stack.length - 2; index >= 0; index--) {
      const candidate = this.#stack[index]
      if (candidate && this.#visible(candidate)) return candidate
    }
    return null
  }

  previous(): PageId | null {
    const target = this.#previousTarget()
    if (target !== null) this.#stack.length = this.#stack.lastIndexOf(target) + 1
    return target
  }

  restore(page: PageId): void {
    if (page === this.current()) return
    const route = this.replay().pages
    if (!route.has(page)) return
    for (const step of route) {
      if (step !== this.current()) this.#record(step)
      if (step === page) break
    }
  }

  replay(): { pages: ReadonlySet<PageId>; cycle?: PageId; exhausted: boolean } {
    const budget = new EvaluationBudget()
    const pages = new Set<PageId>()
    for (let current = this.#nextVisible(0); current !== '$submit'; current = this.#target(current, budget)) {
      if (budget.exhausted) return { pages, exhausted: true }
      if (pages.has(current)) return { pages, cycle: current, exhausted: false }
      pages.add(current)
    }
    return { pages, exhausted: budget.exhausted }
  }
}
