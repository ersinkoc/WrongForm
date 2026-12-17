import { useEffect, useState } from 'react'
import { Button, DirectionProvider, Select, themeAttributes } from '@wrongform/ui'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { DataExamples, FormExample, IconExamples, NavigationExamples, OverlayExamples } from './examples.js'
import styles from './gallery.module.css'

const modes = [
  { value: 'system', label: 'Sistem' }, { value: 'light', label: 'Açık' }, { value: 'dark', label: 'Koyu' },
] as const

const sections = [
  ['forms', 'Form kontrolleri'], ['overlays', 'Modal ve açılır içerik'], ['navigation', 'Menüler ve gezinme'],
  ['data', 'Tablo ve bildirimler'], ['icons', 'SVG ikonlar'],
] as const

export function Gallery() {
  const [mode, setMode] = useState<(typeof modes)[number]['value']>('system')
  const [direction, setDirection] = useState<'ltr' | 'rtl'>('ltr')
  useEffect(() => {
    const root = document.documentElement
    const previous = root.dir
    root.dir = direction
    return () => { root.dir = previous }
  }, [direction])
  return (
    <div {...themeAttributes({ mode })} dir={direction} className={styles.gallery}>
      <DirectionProvider dir={direction}>
        <a className={styles.skip} href="#gallery-main">İçeriğe geç</a>
        <header className={styles.header}>
          <div className={styles.headerInner}>
            <a className={styles.wordmark} href="#gallery-main">WrongForm</a>
            <div className={styles.toolbar}>
              <a href="./?lang=tr">Rehberler</a>
              <a href="./api.html?lang=tr">HTTP API</a>
              <a href="./sdk.html?lang=tr">Eklenti SDK’sı</a>
              <div className={styles.mode}>
                <Select options={modes} value={mode} triggerProps={{ 'aria-label': 'Renk modu' }} onValueChange={value => {
                  const selected = modes.find(option => option.value === value)
                  if (selected) setMode(selected.value)
                }} />
              </div>
              <Button variant="secondary" aria-pressed={direction === 'rtl'} onClick={() => setDirection(dir => dir === 'ltr' ? 'rtl' : 'ltr')}>
                Sağdan sola
              </Button>
            </div>
          </div>
        </header>
        <div className={styles.layout}>
          <nav className={styles.nav} aria-label="Bileşen bölümleri">
            <ul>{sections.map(([id, label]) => <li key={id}><a href={`#${id}`}>{label}</a></li>)}</ul>
          </nav>
          <main id="gallery-main" tabIndex={-1} className={styles.main}>
            <div className={styles.intro}>
              <h1>Bileşen galerisi</h1>
              <p>WrongForm arayüzlerinde kullanılan bileşenleri klavye, renk modu ve yön seçenekleriyle deneyin.</p>
            </div>
            <section id="forms" aria-labelledby="forms-title" className={styles.section}>
              <h2 id="forms-title">Form kontrolleri</h2>
              <FormExample />
            </section>
            <section id="overlays" aria-labelledby="overlays-title" className={styles.section}>
              <h2 id="overlays-title">Modal ve açılır içerik</h2>
              <OverlayExamples />
            </section>
            <section id="navigation" aria-labelledby="navigation-title" className={styles.section}>
              <h2 id="navigation-title">Menüler ve gezinme</h2>
              <NavigationExamples />
            </section>
            <section id="data" aria-labelledby="data-title" className={styles.section}>
              <h2 id="data-title">Tablo ve bildirimler</h2>
              <DataExamples direction={direction} />
            </section>
            <section id="icons" aria-labelledby="icons-title" className={styles.section}>
              <h2 id="icons-title">SVG ikonlar</h2>
              <IconExamples />
            </section>
          </main>
        </div>
      </DirectionProvider>
    </div>
  )
}
