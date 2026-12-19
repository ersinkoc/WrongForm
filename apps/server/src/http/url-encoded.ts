export function parseUrlEncoded(input: string): URLSearchParams {
  const fields = new URLSearchParams()
  for (const field of input.split('&')) {
    if (field === '') continue
    const equals = field.indexOf('=')
    const name = equals < 0 ? field : field.slice(0, equals)
    const value = equals < 0 ? '' : field.slice(equals + 1)
    fields.append(decodeURIComponent(name.replaceAll('+', ' ')), decodeURIComponent(value.replaceAll('+', ' ')))
  }
  return fields
}
