import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))

// The UI is a plain web build; Tauri serves it from dist/ in release and
// from this dev server during `npm run dev`.
export default defineConfig({
  root: here('./src/renderer'),
  publicDir: false,
  clearScreen: false,
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': here('./src/shared'),
      '@': here('./src/renderer/src')
    }
  },
  server: {
    port: 5173,
    strictPort: true
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    outDir: here('./dist'),
    emptyOutDir: true,
    target: 'es2021',
    sourcemap: false
  }
})
