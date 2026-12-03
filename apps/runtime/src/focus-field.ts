const focusable = 'input:not([type="hidden"]):enabled, button:enabled, select:enabled, textarea:enabled, [contenteditable="true"], [tabindex]:not([aria-disabled="true"])'

export function focusFirstInvalid(panel: HTMLElement | null): void {
  if (!panel) return
  for (const invalid of panel.querySelectorAll<HTMLElement>('[aria-invalid="true"]')) {
    const target = invalid.matches(focusable) ? invalid : invalid.querySelector<HTMLElement>(focusable)
    if (target?.getClientRects().length) {
      target.focus()
      return
    }
  }
  panel.focus()
}
