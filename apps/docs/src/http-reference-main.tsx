import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HttpReference } from './http-reference.js'

const root = document.getElementById('root')
if (root) createRoot(root).render(<StrictMode><HttpReference /></StrictMode>)
