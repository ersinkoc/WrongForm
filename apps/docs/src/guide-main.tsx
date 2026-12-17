import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { GuideDirectory } from './guide-directory.js'

const galleryFragments = new Set(['#gallery-main', '#forms', '#overlays', '#navigation', '#data', '#icons'])
if (galleryFragments.has(location.hash)) {
  location.replace(`./components.html${location.hash}`)
} else {
  const root = document.getElementById('root')
  if (root) createRoot(root).render(<StrictMode><GuideDirectory /></StrictMode>)
}
