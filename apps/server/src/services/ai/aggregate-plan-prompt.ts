const detailPhrases = / (?:by|per|break down|breakdown|and how many|each status|each month|blank|empty|missing|unanswered|boş|başina|göre|gruplandir|kirilim) /u

function normalizedWords(value: string) {
  const words = value.normalize('NFKC').toLocaleLowerCase('tr').replaceAll('ı', 'i').match(/[\p{L}\p{N}]+/gu) ?? []
  return ' ' + words.join(' ') + ' '
}

export function aggregatePlanVersion(question: string, statuses?: ReadonlyMap<string, string>): 6 | 7 {
  const words = normalizedWords(question)
  if (detailPhrases.test(words)) return 7
  for (const [value, label] of statuses ?? []) {
    if ([value, label].some(candidate => candidate.trim() && words.includes(normalizedWords(candidate)))) return 7
  }
  return 6
}
