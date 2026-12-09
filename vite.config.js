import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Served by GitHub Pages at ghostoutfit.github.io/enamel/ — base must match (the toolbar icons and
// favicon are referenced as /enamel/…).
export default defineConfig({
  plugins: [react()],
  base: '/enamel/',
})
