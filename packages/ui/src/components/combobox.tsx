import { cx } from '@oxog/classix'
import { useComposedRefs } from '@radix-ui/react-compose-refs'
import { DismissableLayer } from '@radix-ui/react-dismissable-layer'
import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Input } from './input.js'
import type { InputProps } from './input.js'
import type { ChoiceOption } from './select.js'
import styles from './combobox.module.css'

export interface ComboboxProps extends Omit<InputProps,
  'type' | 'pattern' | 'role' | 'defaultValue' | 'value' | 'aria-autocomplete' | 'aria-controls' | 'aria-expanded' | 'aria-activedescendant'> {
  readonly options: readonly ChoiceOption[]
  readonly listLabel: string
  readonly emptyMessage: string
  readonly locale?: string
  readonly value?: string
  readonly defaultValue?: string
  readonly onValueChange?: (value: string) => void
  readonly onQueryChange?: (query: string) => void
}

interface ComboboxPopup {
  readonly query: string | undefined
  readonly active: string | undefined
}

// Keep native validation active while the user types an uncommitted required value.
const missingSelectionPattern = '(?!)'

export function Combobox({
  options, listLabel, emptyMessage, locale, value, defaultValue = '', onValueChange, onQueryChange, name, form, required,
  readOnly, disabled, ref, className, onBlur, onClick, onChange, onKeyDown, ...props
}: ComboboxProps) {
  const [internalValue, setInternalValue] = useState(defaultValue)
  const [popup, setPopup] = useState<ComboboxPopup | null>(null)
  const listId = useId()
  const input = useRef<HTMLInputElement>(null)
  const inputRef = useComposedRefs(input, ref)
  const editable = !disabled && !readOnly
  const open = editable && popup !== null
  const selected = options.find(option => option.value === (value ?? internalValue))
  const query = open ? popup.query : undefined
  const search = query?.trim().toLocaleLowerCase(locale) ?? ''
  const matches = search ? options.filter(option => option.label.toLocaleLowerCase(locale).includes(search)) : options
  const activeIndex = open ? matches.findIndex(option => option.value === popup.active && !option.disabled) : -1
  const activeId = activeIndex < 0 ? undefined : `${listId}-${activeIndex}`
  const hasOptions = open && matches.length > 0

  useEffect(() => {
    const owner = input.current?.form
    if (!owner) return
    function reset(event: Event) {
      queueMicrotask(() => {
        if (event.defaultPrevented) return
        setInternalValue(defaultValue)
        setPopup(null)
        onQueryChange?.('')
      })
    }
    owner.addEventListener('reset', reset)
    return () => owner.removeEventListener('reset', reset)
  }, [defaultValue, form, onQueryChange])

  useEffect(() => {
    if (activeId) input.current?.ownerDocument.getElementById(activeId)?.scrollIntoView({ block: 'nearest' })
  }, [activeId])

  function close() {
    setPopup(null)
    if (popup?.query !== undefined) onQueryChange?.('')
  }

  function choose(option: ChoiceOption) {
    if (option.disabled) return
    if (value === undefined) setInternalValue(option.value)
    close()
    if (option.value !== selected?.value) onValueChange?.(option.value)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    onKeyDown?.(event)
    if (!editable || event.defaultPrevented || event.nativeEvent.isComposing) return
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault()
        const enabled = matches.filter(option => !option.disabled)
        const current = enabled.findIndex(option => option.value === popup?.active)
        const next = event.key === 'ArrowDown'
          ? Math.min(current + 1, enabled.length - 1)
          : current < 0 ? enabled.length - 1 : Math.max(current - 1, 0)
        const active = enabled[next]?.value
        setPopup({ query, active })
        break
      }
      case 'Enter': {
        if (!open) break
        event.preventDefault()
        const active = matches[activeIndex]
        if (active) choose(active)
        break
      }
      case 'Escape':
        if (!open) break
        event.preventDefault()
        event.stopPropagation()
        close()
        break
    }
  }

  return (
    <div className={styles.root}>
      <Input
        {...props} ref={inputRef} form={form} disabled={disabled} readOnly={readOnly} required={required}
        className={className} type="text" value={query ?? selected?.label ?? ''}
        pattern={required && !selected ? missingSelectionPattern : undefined}
        role="combobox" aria-autocomplete="list" aria-expanded={hasOptions}
        aria-controls={hasOptions ? listId : undefined} aria-activedescendant={activeId}
        onBlur={event => { onBlur?.(event); close() }}
        onClick={event => {
          onClick?.(event)
          if (editable && !event.defaultPrevented) setPopup(current => current ?? { query: undefined, active: undefined })
        }}
        onChange={event => {
          onChange?.(event)
          if (editable && !event.defaultPrevented) {
            setPopup({ query: event.currentTarget.value, active: undefined })
            onQueryChange?.(event.currentTarget.value)
          }
        }}
        onKeyDown={handleKeyDown}
      />
      {name !== undefined && <input type="hidden" name={name} form={form} disabled={disabled} value={selected?.value ?? ''} />}
      {open && <DismissableLayer asChild onEscapeKeyDown={event => {
        event.preventDefault()
        close()
      }}>
        {hasOptions ? <ul id={listId} role="listbox" aria-label={listLabel} className={styles.popup}>
          {matches.map((option, index) => (
            <li
              key={option.value} id={`${listId}-${index}`} role="option" className={styles.option}
              aria-disabled={option.disabled || undefined}
              aria-selected={index === activeIndex || (activeIndex < 0 && option.value === selected?.value)}
              onMouseDown={event => event.preventDefault()}
              onClick={() => choose(option)}
            >{option.label}</li>
          ))}
        </ul> : <div role="status" className={cx(styles.popup, styles.empty)}>{emptyMessage}</div>}
      </DismissableLayer>}
    </div>
  )
}
