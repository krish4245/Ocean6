import React, { useEffect } from 'react'
import { Leva, useControls } from 'leva'
import { useGameStore } from './store/gameStore.js'

export default function DebugControls() {
  const setDebugTuning = useGameStore((state) => state.setDebugTuning)
  const values = useControls('Boat physics', {
    enginePower: { value: 7200, min: 3000, max: 12000, step: 100 },
    buoyancy: { value: 8200, min: 4000, max: 15000, step: 100 },
  })
  useEffect(() => setDebugTuning(values), [values.enginePower, values.buoyancy, setDebugTuning])
  return <Leva collapsed />
}
