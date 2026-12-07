import { CheckIcon, ChevronEndIcon, FileIcon, LayersIcon, UsersIcon } from '@wrongform/ui/icons'
import { useEffect } from 'react'
import { Brand, LanguagePicker } from '../../app-shell.js'
import { useMessages } from '../../i18n.js'
import { loginPath, platformHomePath } from '../../router.js'
import styles from './installation-home.module.css'

export default function InstallationHome() {
  const { t, locale } = useMessages()
  useEffect(() => { document.documentElement.lang = locale }, [locale])
  return <div className={styles.page}>
    <header className={styles.header}>
      <Brand href="/" />
      <LanguagePicker />
    </header>
    <main className={styles.hero}>
      <div className={styles.intro}>
        <h1>{t('installation.title')}</h1>
        <p>{t('installation.description')}</p>
        <a className={styles.signIn} href={loginPath()}>
          {t('installation.organizationSignIn')}<ChevronEndIcon width={19} height={19} />
        </a>
        <a className={styles.platform} href={loginPath(platformHomePath)}>{t('installation.platformSignIn')}</a>
      </div>
      <section className={styles.example} aria-label={t('installation.example')}>
        <div className={styles.frame}>
          <div className={styles.previewBar}>
            <span className={styles.file}><FileIcon width={21} height={21} /></span>
            <div className="min-w-0">
              <p>{t('installation.example')}</p>
              <h2>{t('installation.request')}</h2>
            </div>
          </div>
          <div className={styles.fields}>
            <div><span>{t('installation.fieldEquipment')}</span><strong>{t('installation.equipment')}</strong></div>
            <div><span>{t('installation.fieldTeam')}</span><strong>{t('installation.team')}</strong></div>
            <div><span>{t('installation.fieldReason')}</span><strong>{t('installation.reason')}</strong></div>
          </div>
          <div className={styles.process}>
            <div><CheckIcon width={17} height={17} /><span>{t('installation.received')}</span></div>
            <div><UsersIcon width={17} height={17} /><span>{t('installation.review')}</span></div>
            <div><LayersIcon width={17} height={17} /><span>{t('installation.archive')}</span></div>
          </div>
        </div>
      </section>
    </main>
  </div>
}
