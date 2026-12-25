import React from 'react'
import ReactDOM from 'react-dom/client'
import '../assets/main.css'
// Side effect: applies the system theme to <html> before anything renders.
import '../lib/theme'
import { UpdateWindow } from './UpdateWindow'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <UpdateWindow />
  </React.StrictMode>
)
