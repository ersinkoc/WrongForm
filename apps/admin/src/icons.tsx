import type { IconProps } from '@wrongform/ui'

/** Draws an icon that only the management pages use, so it stays out of the shared respondent bundle. */
function drawing(path: string) {
  return function AdminIcon(props: IconProps) {
    return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
      strokeLinecap="round" strokeLinejoin="round" {...props} focusable="false" aria-hidden="true"><path d={path} /></svg>
  }
}

export const BellIcon = drawing('M6 9a6 6 0 0 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9Zm4 11a2.3 2.3 0 0 0 4 0')
export const ChartIcon = drawing('M4 4v16h16M8.5 16v-4m4 4V8m4 8v-6')
export const CodeIcon = drawing('m8 7-5 5 5 5m8-10 5 5-5 5M14 4l-4 16')
export const CoinsIcon = drawing('M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm3 6.2c-.6-.8-1.7-1.2-3-1.2-1.7 0-3 .8-3 2s1.3 1.7 3 2 3 .8 3 2-1.3 2-3 2c-1.3 0-2.4-.4-3-1.2M12 6.5v11')
export const DatabaseIcon = drawing('M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3Zm0 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3')
export const GaugeIcon = drawing('M4.9 18a9 9 0 1 1 14.2 0M12 14l4-5')
export const GlobeIcon = drawing('M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-9 9h18M12 3c2.5 2.5 3.7 5.5 3.7 9s-1.2 6.5-3.7 9c-2.5-2.5-3.7-5.5-3.7-9S9.5 5.5 12 3Z')
export const HistoryIcon = drawing('M3.5 5v4.5H8M4 9a8.5 8.5 0 1 1-.5 4M12 7.5V12l3 2')
export const KeyIcon = drawing('M8 11.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Zm3.2 1.3L20 4m-4 4 3 3m-5.5-.5 2 2')
export const LockIcon = drawing('M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Zm2 0V7.5a4 4 0 0 1 8 0V11')
export const PaletteIcon = drawing('M12 3a9 9 0 0 0 0 18c1.5 0 2-.9 2-1.8 0-1.3-1-1.5-1-2.7 0-1 .8-1.5 2-1.5h2a4 4 0 0 0 4-4c0-4.5-4-8-9-8ZM7.5 12h.01M9.5 7.5h.01M15 7.5h.01')
export const PuzzleIcon = drawing('M9.5 5a2.2 2.2 0 1 1 4.4 0v1.5H18a1 1 0 0 1 1 1V11h-1.3a2.2 2.2 0 1 0 0 4.4H19V19a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1h3.5V5Z')
export const SparkleIcon = drawing('m11 4 1.8 5.2L18 11l-5.2 1.8L11 18l-1.8-5.2L4 11l5.2-1.8L11 4Zm7.5 11 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z')
export const WebhookIcon = drawing('M12 4a3.5 3.5 0 0 1 3 5.3l3 5.2M12 7.5 8.5 14M5.5 13.5a3.5 3.5 0 1 0 3.5 4h7m2-3.5a3.5 3.5 0 1 1-2 6.3')
