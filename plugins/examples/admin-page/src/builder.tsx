import { defineBuilder } from '@wrongform/plugin-sdk/client'
import type { AdminPageProps } from '@wrongform/plugin-sdk/client'

const steps = {
  en: ['Preview the form and check required fields.', 'Submit a test response from the published link.', 'Check the response and its next step in the inbox.'],
  tr: ['Formu önizleyin ve zorunlu alanları kontrol edin.', 'Yayımlanan bağlantıdan bir deneme yanıtı gönderin.', 'Yanıtı ve sonraki adımını gelen kutusunda kontrol edin.'],
}

function LaunchChecklist({ locale }: AdminPageProps) {
  const language = locale.toLowerCase().split('-')[0] === 'tr' ? 'tr' : 'en'
  return <ol>{steps[language].map(step => <li key={step}>{step}</li>)}</ol>
}

export default defineBuilder(ctx => {
  ctx.adminPages.register({ id: 'form-checklist', component: LaunchChecklist })
})
