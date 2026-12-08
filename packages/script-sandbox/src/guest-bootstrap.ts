export const guestBootstrap = `(() => {
  const freeze = Object.freeze
  const getPrototypeOf = Object.getPrototypeOf
  const apply = Reflect.apply
  const functionSource = Function.prototype.toString
  const regexMatches = RegExp.prototype.test
  const classSource = /^class(?:\\s|\\{|\\/)/u
  const asyncFunction = getPrototypeOf(async function () {})
  const generatorFunction = getPrototypeOf(function * () {})
  const asyncGeneratorFunction = getPrototypeOf(async function * () {})
  const define = Object.defineProperty
  const parse = JSON.parse
  const stringify = JSON.stringify
  const finite = Number.isFinite
  const integer = Number.isInteger
  const round = Math.round
  const PromiseType = Promise
  const DateType = Date
  const datePattern = /^\\d{4}-\\d{2}-\\d{2}$/

  function disable(target, key) {
    define(target, key, { value: undefined, writable: false, configurable: false })
  }

  disable(Function.prototype, 'constructor')
  disable(asyncFunction, 'constructor')
  disable(generatorFunction, 'constructor')
  disable(asyncGeneratorFunction, 'constructor')
  for (const key of ['Date', 'eval', 'Function', 'Promise', 'WebAssembly', 'SharedArrayBuffer', 'Atomics', 'WeakRef', 'FinalizationRegistry']) {
    disable(globalThis, key)
  }
  disable(Math, 'random')

  function decimal(value, digits = 0) {
    if (!finite(value) || !integer(digits) || digits < 0 || digits > 12) throw new TypeError('Invalid rounding arguments')
    const factor = 10 ** digits
    const rounded = round(value * factor) / factor
    if (!finite(rounded)) throw new TypeError('Rounded number is out of range')
    return rounded
  }

  function day(value) {
    if (typeof value !== 'string' || !datePattern.test(value)) throw new TypeError('Use a calendar date')
    const date = new DateType(value + 'T00:00:00.000Z')
    if (!finite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new TypeError('Invalid calendar date')
    return date.getTime()
  }

  function run(entry, inputJson, locale) {
    const ctx = freeze({ locale, round: decimal, dateDiff: (from, to) => (day(to) - day(from)) / 86400000 })
    const result = entry(parse(inputJson), ctx)
    if (result instanceof PromiseType) return undefined
    return stringify(result)
  }

  function check(entry) {
    const prototype = getPrototypeOf(entry)
    return prototype !== asyncFunction && prototype !== generatorFunction && prototype !== asyncGeneratorFunction &&
      !apply(regexMatches, classSource, [apply(functionSource, entry, [])])
  }

  return freeze({ run, check })
})()`
