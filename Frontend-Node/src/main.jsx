import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import DoctorDirectory from './DoctorDirectory.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
    <DoctorDirectory />
  </StrictMode>,
)
