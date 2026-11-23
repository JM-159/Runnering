// Tests run with Vite's own module handling (so import.meta.glob works), without the dev-server
// plugin that serves your Garmin data.
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
