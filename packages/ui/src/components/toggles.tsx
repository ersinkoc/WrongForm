import { cx } from '@oxog/classix'
import * as RadixCheckbox from '@radix-ui/react-checkbox'
import * as RadixRadio from '@radix-ui/react-radio-group'
import * as RadixSwitch from '@radix-ui/react-switch'
import { useId } from 'react'
import type { ComponentPropsWithRef, CSSProperties } from 'react'
import type { ChoiceOption } from './select.js'
import styles from './choices.module.css'

export type CheckboxProps = Omit<ComponentPropsWithRef<typeof RadixCheckbox.Root>, 'asChild' | 'children'>
export type SwitchProps = Omit<ComponentPropsWithRef<typeof RadixSwitch.Root>, 'asChild' | 'children'>
export type RadioGroupProps = Omit<ComponentPropsWithRef<typeof RadixRadio.Root>, 'asChild' | 'children'> & {
  readonly options: readonly ChoiceOption[]
  readonly appearance?: 'buttons'
  readonly columns?: number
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

interface RadioLayout extends CSSProperties {
  readonly '--wf-radio-columns': number
}

export function RadioGroup({ className, options, appearance, columns, style, ...props }: RadioGroupProps) {
  const id = useId()
  const layout: RadioLayout | CSSProperties | undefined = columns ? { ...style, '--wf-radio-columns': columns } : style
  return (
    <RadixRadio.Root {...props} className={cx(styles.radioGroup, className)} data-appearance={appearance} data-columns={columns} style={layout}>
      {options.map(({ value, label, disabled }, index) => {
        const optionId = `${id}-${index}`
        return (
          <label key={value} className={styles.radioLabel} htmlFor={optionId}>
            <RadixRadio.Item id={optionId} value={value} disabled={disabled ?? false} className={styles.radio}>
              <RadixRadio.Indicator className={styles.radioIndicator} />
            </RadixRadio.Item>
            {label}
          </label>
        )
      })}
    </RadixRadio.Root>
  )
}
