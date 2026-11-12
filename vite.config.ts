import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { garminSync } from './garmin-plugin'

export default defineConfig({
  plugins: [react(), garminSync()],
  server: { port: 5173, strictPort: true },
})
