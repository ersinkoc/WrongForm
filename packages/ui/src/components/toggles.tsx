import { cx } from '@oxog/classix'
import * as RadixCheckbox from '@radix-ui/react-checkbox'
import * as RadixRadio from '@radix-ui/react-radio-group'
import * as RadixSwitch from '@radix-ui/react-switch'
import { useId } from 'react'
import type { ComponentPropsWithRef, CSSProperties, ReactNode } from 'react'
import type { ChoiceOption } from './select.js'
import styles from './choices.module.css'

export type CheckboxProps = Omit<ComponentPropsWithRef<typeof RadixCheckbox.Root>, 'asChild' | 'children'>
export type SwitchProps = Omit<ComponentPropsWithRef<typeof RadixSwitch.Root>, 'asChild' | 'children'>
export type RadioGroupProps = Omit<ComponentPropsWithRef<typeof RadixRadio.Root>, 'asChild' | 'children'> & {
  readonly options: readonly ChoiceOption[]
  readonly appearance?: 'buttons' | 'icons' | 'images' | undefined
  readonly columns?: number | undefined
  /** Picture above an option, inside its label. */
  readonly renderMedia?: ((option: ChoiceOption) => ReactNode) | undefined
  readonly renderLabel?: (option: ChoiceOption) => ReactNode
  /** Content below an option, outside its label. */
  readonly renderDetail?: ((option: ChoiceOption) => ReactNode) | undefined
}

export function Checkbox({ className, ...props }: CheckboxProps) {
  return (
    <RadixCheckbox.Root {...props} className={cx(styles.checkbox, className)}>
      <RadixCheckbox.Indicator className={styles.checkboxIndicator} aria-hidden="true" />
    </RadixCheckbox.Root>
  )
}

export function Switch({ className, ...props }: SwitchProps) {
  return (
    <RadixSwitch.Root {...props} className={cx(styles.switch, className)}>
      <RadixSwitch.Thumb className={styles.switchThumb} />
    </RadixSwitch.Root>
  )
}

interface ChoiceLayout extends CSSProperties {
  readonly '--wf-choice-columns': number
}

function choiceLayout(style: CSSProperties | undefined, columns: number | undefined): ChoiceLayout | CSSProperties | undefined {
  return columns ? { ...style, '--wf-choice-columns': columns } : style
}

export function RadioGroup({ className, options, appearance, columns, renderLabel, renderMedia, renderDetail, style, ...props }: RadioGroupProps) {
  const id = useId()
  return (
    <RadixRadio.Root {...props} className={cx(styles.radioGroup, className)} data-appearance={appearance} data-columns={columns}
      style={choiceLayout(style, columns)}>
      {options.map((option, index) => {
        const { value, label, disabled } = option
        const optionId = `${id}-${index}`
        const choice = (
          <label key={value} className={styles.radioLabel} htmlFor={optionId}>
            {renderMedia?.(option)}
            <RadixRadio.Item id={optionId} value={value} disabled={disabled ?? false} aria-label={renderLabel ? label : undefined} className={styles.radio}>
              <RadixRadio.Indicator className={styles.radioIndicator} />
            </RadixRadio.Item>
            {renderLabel ? renderLabel(option) : renderMedia ? <span>{label}</span> : label}
          </label>
        )
        return renderDetail ? <div key={value} className={styles.choiceDetail}>{choice}{renderDetail(option)}</div> : choice
      })}
    </RadixRadio.Root>
  )
}

export interface CheckboxGroupProps extends Omit<ComponentPropsWithRef<'div'>, 'children' | 'role'> {
  readonly options: readonly ChoiceOption[]
  readonly value: readonly string[]
  readonly appearance?: 'buttons' | 'images' | undefined
  readonly columns?: number | undefined
  /** Picture above an option, inside its label. */
  readonly renderMedia?: ((option: ChoiceOption) => ReactNode) | undefined
  readonly renderDetail?: ((option: ChoiceOption) => ReactNode) | undefined
  readonly onValueChange: (value: string[]) => void
}

export function CheckboxGroup({ options, value, appearance, columns, renderMedia, renderDetail, onValueChange, className, style, ...props }: CheckboxGroupProps) {
  const id = useId()
  return <div {...props} role="group" className={cx(styles.checkboxGroup, className)} data-appearance={appearance} data-columns={columns} style={choiceLayout(style, columns)}>
    {options.map((option, index) => {
      const optionId = `${id}-${index}`
      const selected = value.includes(option.value)
      const choice = <label key={option.value} className={styles.checkboxLabel} htmlFor={optionId}>
        {renderMedia?.(option)}
        <Checkbox id={optionId} checked={selected} disabled={option.disabled ?? false} onCheckedChange={checked => {
          if (checked === true && !selected) onValueChange([...value, option.value])
          else if (checked === false && selected) onValueChange(value.filter(item => item !== option.value))
        }} />
        {renderMedia ? <span>{option.label}</span> : option.label}
      </label>
      return renderDetail ? <div key={option.value} className={styles.choiceDetail}>{choice}{renderDetail(option)}</div> : choice
    })}
  </div>
}
