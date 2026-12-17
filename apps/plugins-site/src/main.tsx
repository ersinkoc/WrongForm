import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { Directory } from './directory.js'

const root = document.getElementById('root')
if (root) createRoot(root).render(<StrictMode><Directory /></StrictMode>)
