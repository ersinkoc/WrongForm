import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import { WorkflowTasks } from './workflow-tasks.js'

export default function MyTasks() {
  const { t } = useMessages()
  return <section className="grid gap-5">
    <PageHeading>{t('workflows.myTasks')}</PageHeading>
    <WorkflowTasks />
  </section>
}
