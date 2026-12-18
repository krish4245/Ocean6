import { create } from 'zustand'

const initialSettings = {
  quality: 'high',
  timeOfDay: 0.88,
  weather: 'clear',
  waveScale: 1,
  volume: 0.68,
}

export const useGameStore = create((set) => ({
  settings: initialSettings,
  debugTuning: { enginePower: 7200, buoyancy: 8200 },
  settingsOpen: false,
  hudVisible: true,
  debugVisible: false,
  cameraMode: 'chase',
  setSetting: (key, value) => set((state) => ({ settings: { ...state.settings, [key]: value } })),
  setDebugTuning: (value) => set((state) => ({ debugTuning: { ...state.debugTuning, ...value } })),
  setSettingsOpen: (value) => set({ settingsOpen: value }),
  toggleHud: () => set((state) => ({ hudVisible: !state.hudVisible })),
  toggleDebug: () => set((state) => ({ debugVisible: !state.debugVisible })),
  cycleCamera: () => set((state) => ({ cameraMode: state.cameraMode === 'chase' ? 'bow' : 'chase' })),
}))
