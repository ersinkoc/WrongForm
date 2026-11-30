import axe from 'axe-core'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { Gallery } from './gallery.js'

test('renders the public component gallery and its live theme and direction controls', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<Gallery />))
    const title = page.getByRole('heading', { name: 'Bileşen galerisi' })
    const main = page.getByRole('main')
    await expect.element(title).toBeVisible()
    expect(getComputedStyle(page.getByRole('combobox', { name: 'Varsayılan ekip' }).element()).alignItems).toBe('center')
    expect(getComputedStyle(page.getByRole('region', { name: 'Örnek formlar' }).element()).overflowY).toBe('auto')
    await expect.element(page.getByRole('table', { name: 'Örnek formlar' })).toHaveAttribute('aria-rowcount', '10001')
    await userEvent.tab()
    await expect.element(page.getByRole('link', { name: 'İçeriğe geç' })).toHaveFocus()

    await page.getByRole('combobox', { name: 'Renk modu' }).click()
    await page.getByRole('option', { name: 'Koyu' }).click()
    await page.getByRole('button', { name: 'Sağdan sola' }).click()
    expect(getComputedStyle(main.element()).colorScheme).toBe('dark')
    expect(document.documentElement.dir).toBe('rtl')

    const edit = page.getByRole('button', { name: 'Başlığı düzenle' })
    await edit.click()
    await expect.element(page.getByRole('dialog', { name: 'Form başlığı' })).toBeVisible()
    await page.getByRole('textbox', { name: 'Başlık' }).fill('Onay talebi')
    await page.getByRole('button', { name: 'Kaydet' }).click()
    await expect.element(edit).toHaveFocus()
    await expect.element(page.getByText('Onay talebi', { exact: true })).toBeVisible()

    await page.getByRole('tab', { name: 'Geçmiş' }).click()
    await expect.element(page.getByRole('tabpanel', { name: 'Geçmiş' })).toHaveTextContent('Henüz bir sürüm kaydı yok.')
    await page.getByRole('button', { name: 'Bildirim göster' }).click()
    await expect.element(page.getByRole('region', { name: 'Bildirimler (F8)' })).toBeInTheDocument()
    await page.getByRole('button', { name: 'Bildirimi kapat' }).click()
    await page.getByRole('button', { name: 'Yükleme görünümü' }).click()
    await expect.element(page.getByRole('status', { name: 'Yükleniyor' })).toBeVisible()
    expect((await axe.run(host, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })).violations).toEqual([])
    expect({
      direction: document.documentElement.dir,
      headings: page.getByRole('heading', { level: 2 }).elements().map(element => element.textContent),
      links: page.getByRole('navigation', { name: 'Bileşen bölümleri' }).element().querySelectorAll('a').length,
      formats: page.getByRole('tab').elements().map(element => element.getAttribute('aria-selected')),
    }).toMatchSnapshot()
  } finally {
    root.unmount()
    host.remove()
  }
})
