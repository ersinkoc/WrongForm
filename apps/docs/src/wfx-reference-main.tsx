import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { WfxReference } from './wfx-reference.js'

const root = document.getElementById('root')
if (root) createRoot(root).render(<StrictMode><WfxReference /></StrictMode>)
