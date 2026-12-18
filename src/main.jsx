import React from 'react'
import { createRoot } from 'react-dom/client'

function OceanGame() {
  React.useEffect(() => {
    // Keep the original FFT renderer available if either modern path fails.
    const start = async () => {
      const requested = new URLSearchParams(location.search).get('renderer')
      if (requested !== 'legacy') {
        let startCinematic
        try {
          const module = await import('./cinematic/start.js')
          startCinematic = module.startCinematic
        } catch (error) {
          console.warn('Modern renderer could not be loaded, trying the original renderer', error)
        }
        if (startCinematic && requested !== 'webgl' && navigator.gpu) {
          try {
            await startCinematic('webgpu')
            return
          } catch (error) {
            console.warn('WebGPU startup failed, trying WebGL2', error)
          }
        }
        if (startCinematic) {
          try {
            await startCinematic('webgl')
            return
          } catch (error) {
            console.warn('WebGL2 Gerstner startup failed, trying the original renderer', error)
          }
        }
      }
      await import('./fft/app/main.ts')
    }
    void start().catch(error => {
      console.error(error)
      const message = document.createElement('div')
      message.className = 'loading is-failed'
      message.textContent = 'Unable to start the ocean renderer. ' + String(error)
      document.getElementById('app')?.appendChild(message)
    })
  }, [])

  return <div id="app"><div id="ui" /></div>
}

createRoot(document.getElementById('root')).render(
  <OceanGame />,
)
