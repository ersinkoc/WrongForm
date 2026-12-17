import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { SdkReference } from './sdk-reference.js'

const root = document.getElementById('root')
if (root) createRoot(root).render(<StrictMode><SdkReference /></StrictMode>)
