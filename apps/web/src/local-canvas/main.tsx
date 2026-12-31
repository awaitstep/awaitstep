import './local-canvas.css'
import '@xyflow/react/dist/style.css'
import { createRoot } from 'react-dom/client'
import { LocalCanvasApp } from '../components/local-canvas/local-canvas-app'

createRoot(document.getElementById('root')!).render(<LocalCanvasApp />)
