import { useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PagedTable } from '../paged-table.js'

export default function Audit() {
  const client = useApi()
  const { t, locale } = useMessages()
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return <PagedTable title={t('navigation.audit')} empty={t('audit.empty')} load={client.audit} columns={[
    { id: 'time', header: t('audit.time'), cell: entry => <time dateTime={entry.occurredAt}>{dates.format(new Date(entry.occurredAt))}</time> },
    { id: 'action', header: t('audit.action'), rowHeader: true, cell: entry => entry.action },
    { id: 'actor', header: t('audit.actor'), cell: entry => entry.actor.id ?? entry.actor.type },
    { id: 'subject', header: t('audit.subject'), cell: entry => entry.subject.id ?? entry.subject.type },
  ]} />
}
