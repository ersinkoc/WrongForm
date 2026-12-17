export type Frequency = 'daily' | 'weekly' | 'custom'
export const weekdays = ['1', '2', '3', '4', '5', '6', '0'] as const

export function readTiming(cron?: string): { frequency: Frequency; time: string; weekday: string } {
  const match = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6])$/u.exec(cron ?? '')
  if (!match) return { frequency: cron ? 'custom' : 'daily', time: '09:00', weekday: '1' }
  const [, minutes = '0', hours = '9', day = '*'] = match
  return { frequency: day === '*' ? 'daily' : 'weekly', time: `${hours.padStart(2, '0')}:${minutes.padStart(2, '0')}`, weekday: day === '*' ? '1' : day }
}

export function writeTiming(frequency: Frequency, time: string, weekday: string, custom: string) {
  if (frequency === 'custom') return custom.trim()
  const [hours, minutes] = time.split(':').map(Number)
  return hours === undefined || minutes === undefined ? '' : `${minutes} ${hours} * * ${frequency === 'weekly' ? weekday : '*'}`
}
