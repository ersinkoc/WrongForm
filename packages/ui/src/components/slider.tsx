import { cx } from '@oxog/classix'
import * as RadixSlider from '@radix-ui/react-slider'
import type { ComponentPropsWithRef } from 'react'
import styles from './choices.module.css'

export type SliderProps = Omit<ComponentPropsWithRef<typeof RadixSlider.Root>, 'asChild'>
export type SliderThumbProps = Omit<ComponentPropsWithRef<typeof RadixSlider.Thumb>, 'aria-label' | 'asChild' | 'children'> & {
  readonly label: string
}

export function Slider({ className, children, ...props }: SliderProps) {
  return (
    <RadixSlider.Root {...props} className={cx(styles.slider, className)}>
      <RadixSlider.Track className={styles.sliderTrack}><RadixSlider.Range className={styles.sliderRange} /></RadixSlider.Track>
      {children}
    </RadixSlider.Root>
  )
}

export function SliderThumb({ label, className, ...props }: SliderThumbProps) {
  return <RadixSlider.Thumb {...props} aria-label={label} className={cx(styles.sliderThumb, className)} />
}
