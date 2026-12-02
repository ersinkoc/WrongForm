import { cx } from '@oxog/classix'
import kairos from '@oxog/kairos'
import type { KairosInstance } from '@oxog/kairos'
import { useDirection } from '@radix-ui/react-direction'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentPropsWithRef, KeyboardEvent, RefObject } from 'react'
import { CalendarIcon, ChevronEndIcon, CloseIcon } from '../icons/index.js'
import { formattingLocale } from '../intl.js'
import { IconButton } from './button.js'
import { Input } from './input.js'
import { Popover } from './popups.js'
import choices from './choices.module.css'
import styles from './date-picker.module.css'

const iso = 'YYYY-MM-DD'
const localeOptions = { timeZone: 'UTC', calendar: 'gregory' } as const

export interface DatePickerLabels {
  readonly calendar: string
  readonly previousMonth: string
  readonly nextMonth: string
  readonly year: string
  readonly clear: string
}

export interface DatePickerProps {
  readonly value: string | null
  readonly locale: string
  readonly label: DatePickerLabels
  readonly placeholder?: string
  readonly disableWeekends?: boolean
  readonly min?: string
  readonly max?: string
  readonly clearable?: boolean
  readonly onValueChange: (value: string | null) => void
  readonly onClose?: () => void
  readonly triggerProps: Omit<ComponentPropsWithRef<typeof Popover.Trigger>, 'asChild' | 'children' | 'ref'>
}

export interface CalendarDateRange {
  readonly start: string
  readonly end: string
}

export interface DateRangePickerProps extends Pick<DatePickerProps, 'locale' | 'placeholder' | 'clearable' | 'onClose' | 'triggerProps'> {
  readonly value: CalendarDateRange | null
  readonly label: DatePickerLabels & { readonly chooseStart: string; readonly chooseEnd: string }
  readonly onValueChange: (value: CalendarDateRange | null) => void
}

export function DatePicker({ value, locale, label, placeholder, disableWeekends = false, min, max, clearable, onValueChange, onClose, triggerProps }: DatePickerProps) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const cursor = useRef<HTMLButtonElement>(null)
  const caption = useId()
  const { className, 'aria-describedby': description, ...control } = triggerProps
  const formatLocale = formattingLocale(locale)
  const date = value ? kairos.utc(value) : undefined
  const formatted = date?.isValid() ? new Intl.DateTimeFormat(formatLocale, { ...localeOptions, dateStyle: 'medium' }).format(date.toDate()) : undefined
  function changeOpen(next: boolean) {
    setOpen(next)
    if (!next) onClose?.()
  }
  return <div className={styles.dateField}>
    <Popover.Root open={open} onOpenChange={changeOpen}>
      <Popover.Trigger {...control} ref={trigger} className={cx(choices.selectTrigger, className)}
        data-placeholder={formatted ? undefined : ''} aria-describedby={formatted ? [description, caption].filter(Boolean).join(' ') : description}>
        <span id={caption}>{formatted ?? placeholder ?? label.calendar}</span><CalendarIcon width={18} height={18} />
      </Popover.Trigger>
      <Popover.Content align="start" className={styles.popover} aria-label={label.calendar} onOpenAutoFocus={event => {
        event.preventDefault()
        cursor.current?.focus()
      }}>
        <Calendar value={formatted ? value : null} locale={formatLocale} label={label} disableWeekends={disableWeekends}
          min={min} max={max} cursor={cursor} select={next => {
          onValueChange(next)
          changeOpen(false)
        }} />
      </Popover.Content>
    </Popover.Root>
    {clearable && value && !control.disabled && <IconButton label={label.clear} onClick={() => {
      onValueChange(null)
      onClose?.()
      trigger.current?.focus()
    }}><CloseIcon width={16} height={16} /></IconButton>}
  </div>
}

export function DateRangePicker({ value, locale, label, placeholder, clearable, onValueChange, onClose, triggerProps }: DateRangePickerProps) {
  const [open, setOpen] = useState(false)
  const [start, setStart] = useState<string | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const cursor = useRef<HTMLButtonElement>(null)
  const caption = useId()
  const { className, 'aria-describedby': description, ...control } = triggerProps
  const formatLocale = formattingLocale(locale)
  const from = value ? kairos.utc(value.start) : undefined
  const until = value ? kairos.utc(value.end) : undefined
  const formatted = value && value.start <= value.end && from?.isValid() && until?.isValid()
    ? new Intl.DateTimeFormat(formatLocale, { ...localeOptions, dateStyle: 'medium' }).formatRange(from.toDate(), until.toDate())
    : undefined

  function changeOpen(next: boolean) {
    setOpen(next)
    setStart(null)
    if (!next) onClose?.()
  }

  function select(date: string) {
    if (!start) { setStart(date); return }
    onValueChange(date < start ? { start: date, end: start } : { start, end: date })
    changeOpen(false)
  }

  return <div className={styles.dateField}>
    <Popover.Root open={open} onOpenChange={changeOpen}>
      <Popover.Trigger {...control} ref={trigger} className={cx(choices.selectTrigger, className)}
        data-placeholder={formatted ? undefined : ''} aria-describedby={formatted ? [description, caption].filter(Boolean).join(' ') : description}>
        <span id={caption}>{formatted ?? placeholder ?? label.calendar}</span><CalendarIcon width={18} height={18} />
      </Popover.Trigger>
      <Popover.Content align="start" className={styles.popover} aria-label={label.calendar} onOpenAutoFocus={event => {
        event.preventDefault()
        cursor.current?.focus()
      }}>
        <p role="status" className={styles.rangeStatus}>{start ? label.chooseEnd : label.chooseStart}</p>
        <Calendar value={start ?? (formatted ? value?.start ?? null : null)}
          through={start || !formatted ? null : value?.end ?? null} locale={formatLocale} label={label}
          disableWeekends={false} cursor={cursor} select={select} />
      </Popover.Content>
    </Popover.Root>
    {clearable && value && !control.disabled && <IconButton label={label.clear} onClick={() => {
      onValueChange(null)
      onClose?.()
      trigger.current?.focus()
    }}><CloseIcon width={16} height={16} /></IconButton>}
  </div>
}

function Calendar({ value, through, locale, label, disableWeekends, min, max, cursor, select }: {
  readonly value: string | null
  readonly through?: string | null
  readonly locale: string
  readonly label: DatePickerLabels
  readonly disableWeekends: boolean
  readonly min?: string | undefined
  readonly max?: string | undefined
  readonly cursor: RefObject<HTMLButtonElement | null>
  readonly select: (date: string) => void
}) {
  const [today] = useState(() => kairos().format(iso))
  const [focused, setFocused] = useState(() => {
    const initial = value ?? today
    if (min && max && max < min) return initial
    if (min && initial < min) return min
    if (max && initial > max) return max
    return initial
  })
  const [yearDraft, setYearDraft] = useState<string | null>(null)
  const refocus = useRef(false)
  const direction = useDirection()
  const current = kairos.utc(focused)
  const month = current.startOf('month')
  const firstDay = month.subtract((month.day() + 6) % 7, 'day')
  const monthLabel = new Intl.DateTimeFormat(locale, { ...localeOptions, month: 'long' }).format(month.toDate())
  const gridLabel = new Intl.DateTimeFormat(locale, { ...localeOptions, month: 'long', year: 'numeric' }).format(month.toDate())
  const dayLabel = new Intl.DateTimeFormat(locale, { ...localeOptions, dateStyle: 'full' })
  const weekdayLabel = new Intl.DateTimeFormat(locale, { ...localeOptions, weekday: 'short' })
  const weeks = Array.from({ length: 6 }, (_week, row) => Array.from({ length: 7 }, (_day, col) => firstDay.add(row * 7 + col, 'day')))
  const dayNumber = new Intl.NumberFormat(locale)

  useLayoutEffect(() => {
    if (!refocus.current) return
    refocus.current = false
    cursor.current?.focus()
  }, [cursor, focused])

  function navigate(day: KairosInstance, focus = false) {
    const key = day.format(iso)
    if (day.year() < 1 || day.year() > 9999 || key === focused) return
    refocus.current = focus
    setFocused(key)
  }

  function commitYear(focus = false) {
    const year = yearDraft === null ? current.year() : Number(yearDraft)
    setYearDraft(null)
    if (!Number.isInteger(year) || year < 1 || year > 9999) return
    if (year !== current.year()) navigate(current.year(year), focus)
    else if (focus) cursor.current?.focus()
  }

  function navigateWithKey(event: KeyboardEvent<HTMLButtonElement>, day: KairosInstance) {
    const forward = direction === 'rtl' ? -1 : 1
    const offset = (day.day() + 6) % 7
    const steps: Readonly<Record<string, number>> = {
      ArrowLeft: -forward, ArrowRight: forward, ArrowUp: -7, ArrowDown: 7, Home: -offset, End: 6 - offset,
    }
    const step = Object.hasOwn(steps, event.key) ? steps[event.key] : undefined
    const page = event.key === 'PageUp' ? -1 : event.key === 'PageDown' ? 1 : 0
    if (step === undefined && page === 0) return
    event.preventDefault()
    navigate(step === undefined ? day.add(page, event.shiftKey ? 'year' : 'month') : day.add(step, 'day'), true)
  }

  const previous = current.subtract(1, 'month')
  const next = current.add(1, 'month')
  return <>
    <div className={styles.header}>
      <IconButton label={label.previousMonth} disabled={previous.year() < 1} onClick={() => navigate(previous)}>
        <ChevronEndIcon className={styles.previous} width={16} height={16} />
      </IconButton>
      <div className={styles.month}>
        <strong aria-live="polite">{monthLabel}</strong>
        <Input aria-label={label.year} type="number" min={1} max={9999} step={1} inputMode="numeric" value={yearDraft ?? current.year()}
          onChange={event => setYearDraft(event.currentTarget.value)} onBlur={() => commitYear()}
          onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); commitYear(true) }
          }} />
      </div>
      <IconButton label={label.nextMonth} disabled={next.year() > 9999} onClick={() => navigate(next)}><ChevronEndIcon width={16} height={16} /></IconButton>
    </div>
    <table className={styles.days} role="grid" aria-label={gridLabel} aria-multiselectable={through !== undefined || undefined}>
      <thead><tr>{weeks[0]?.map(day => <th scope="col" key={day.day()}>{weekdayLabel.format(day.toDate())}</th>)}</tr></thead>
      <tbody>{weeks.map(week => <tr key={week[0]?.format(iso)}>{week.map(day => {
        const key = day.format(iso)
        const unavailable = day.year() < 1 || day.year() > 9999 || Boolean(min && key < min || max && key > max)
          || disableWeekends && (day.day() === 0 || day.day() === 6)
        const between = value !== null && through != null && value < key && key < through
        return <td key={key} aria-selected={value === key || through === key || between} data-in-range={between || undefined}>
          <button type="button" className={styles.day} data-adjacent={day.month() !== month.month() || undefined}
            aria-label={dayLabel.format(day.toDate())} aria-current={key === today ? 'date' : undefined}
            aria-disabled={unavailable || undefined} tabIndex={key === focused ? 0 : -1} ref={key === focused ? cursor : undefined}
            onKeyDown={event => navigateWithKey(event, day)} onClick={() => { if (!unavailable) select(key) }}>
            {dayNumber.format(day.date())}
          </button>
        </td>
      })}</tr>)}</tbody>
    </table>
  </>
}
