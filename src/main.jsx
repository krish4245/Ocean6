import React from 'react'
import { createRoot } from 'react-dom/client'

function OceanGame() {
  React.useEffect(() => {
    // The WebGL2 ocean engine creates its canvas inside this React-owned shell.
    import('./fft/app/main.ts')
  }, [])

  return <div id="app"><div id="ui" /></div>
}

createRoot(document.getElementById('root')).render(
  <OceanGame />,
)
