import { defineServer } from '@wrongform/plugin-sdk'

export default defineServer(ctx => {
  ctx.adminPages.register({
    id: 'form-checklist',
    path: '/settings/form-checklist',
    title: { en: 'Form launch checklist', tr: 'Form yayın kontrol listesi' },
    permission: 'forms:edit',
    nav: { label: { en: 'Form checklist', tr: 'Form kontrol listesi' } },
  })
})
