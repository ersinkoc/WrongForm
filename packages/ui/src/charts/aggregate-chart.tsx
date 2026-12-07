import { useId } from 'react'

export interface ChartPoint {
  readonly label: string
  readonly value: number
}

interface AggregateChartProps {
  readonly kind: 'bar' | 'line' | 'pie'
  readonly title: string
  readonly points: readonly ChartPoint[]
  readonly formatNumber: (value: number) => string
}

const palette = ['#6366f1', '#0891b2', '#059669', '#a855f7', '#d97706', '#db2777'] as const
const width = 640
const height = 220
const top = 18
const bottom = 178
const left = 68
const right = width - 18

export function AggregateChart({ kind, title, points, formatNumber }: AggregateChartProps) {
  const titleId = useId()
  const labels = points.map(({ label, value }) => `${label}: ${formatNumber(value)}`)
  return <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height}
    role="img" aria-labelledby={titleId} style={{ display: 'block', width: '100%', height: 'auto' }}>
    <title id={titleId}>{title}</title>
    <desc>{labels.join('; ')}</desc>
    {kind === 'pie' ? <Pie points={points} labels={labels} /> : <Cartesian kind={kind} points={points} labels={labels} formatNumber={formatNumber} />}
  </svg>
}

interface Marks {
  readonly points: readonly ChartPoint[]
  readonly labels: readonly string[]
}

function Cartesian({ kind, points, labels, formatNumber }: Marks & Pick<AggregateChartProps, 'formatNumber'> & { readonly kind: 'bar' | 'line' }) {
  const scale = Math.max(...points.map(({ value }) => Math.abs(value))) || 1
  const values = points.map(({ value }) => value / scale)
  const min = Math.min(0, ...values)
  const max = Math.max(0, ...values)
  const interval = (right - left) / Math.max(points.length, 1)
  const y = (value: number) => min === max ? bottom : top + (bottom - top) * (max - value) / (max - min)
  const baseline = y(0)
  const positions = values.map((value, index) => ({ x: left + interval * (index + 0.5), y: y(value) }))
  const barWidth = Math.min(44, interval * 0.7)
  const ticks = [...new Set([max, (min + max) / 2, min])]
  const categories = [...new Set([0, Math.floor(points.length / 2), points.length - 1])]
  return <>
    <g fill="var(--wf-color-muted)" fontSize="16" aria-hidden="true">
      {ticks.map(tick => <g key={tick}>
        <line x1={left} x2={right} y1={y(tick)} y2={y(tick)} stroke="var(--wf-color-border)" strokeDasharray="3 5" />
        <text x={left - 10} y={y(tick)} dominantBaseline="middle" textAnchor="end">{formatNumber(tick * scale)}</text>
      </g>)}
      {categories.map(index => {
        const point = points[index]
        if (!point) return null
        const short = [...point.label]
        const display = short.length > 18 ? short.slice(0, 17).join('') + '…' : point.label
        const coordinate = positions[index]?.x ?? left
        return <text key={index} x={Math.max(left, Math.min(right, coordinate))} y={bottom + 29}
          textAnchor={index === 0 && points.length > 1 ? 'start' : index === points.length - 1 && points.length > 1 ? 'end' : 'middle'}>
          {display}
        </text>
      })}
    </g>
    <line x1={left} x2={right} y1={baseline} y2={baseline} stroke="var(--wf-color-border)" />
    {kind === 'line' && <polyline fill="none" stroke="var(--wf-color-primary)" strokeWidth="3" strokeLinejoin="round"
      points={positions.map(point => `${point.x},${point.y}`).join(' ')} />}
    {positions.map(({ x, y }, index) => kind === 'bar'
      ? <rect key={index} x={x - barWidth / 2} y={Math.min(y, baseline)} width={barWidth} height={Math.max(1, Math.abs(baseline - y))}
        rx="3" fill="var(--wf-color-primary)"><title>{labels[index]}</title></rect>
      : <circle key={index} cx={x} cy={y} r={positions.length > 24 ? 2 : 4} fill="var(--wf-color-primary)">
        <title>{labels[index]}</title>
      </circle>)}
  </>
}

function Pie({ points, labels }: Marks) {
  const radius = 72
  const circumference = 2 * Math.PI * radius
  const scale = Math.max(...points.map(({ value }) => value)) || 1
  const fractions = points.map(({ value }) => value / scale)
  const total = fractions.reduce((sum, value) => sum + value, 0)
  const segments = []
  let offset = 0
  for (const [index, fraction] of fractions.entries()) {
    if (fraction <= 0) continue
    const length = circumference * fraction / total
    segments.push({ index, length, offset })
    offset += length
  }
  return <g transform={`rotate(-90 ${width / 2} ${height / 2})`}>
    {segments.map(({ index, length, offset }) => <circle key={index} cx={width / 2} cy={height / 2} r={radius}
      fill="none" stroke={palette[index % palette.length]} strokeWidth="45"
      strokeDasharray={`${length} ${Math.max(0, circumference - length)}`} strokeDashoffset={-offset}>
      <title>{labels[index]}</title>
    </circle>)}
  </g>
}
