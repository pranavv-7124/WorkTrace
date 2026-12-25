/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'
import { existsSync, readFileSync } from 'node:fs'

// Ports come from the project's .env (Start.cmd moves them when another program already uses one).
const rootEnv = fileURLToPath(new URL('../.env', import.meta.url))
const fromEnv = (key: string, fallback: number) => {
  if (process.env[key]) return Number(process.env[key])
  if (!existsSync(rootEnv)) return fallback
  const m = readFileSync(rootEnv, 'utf8').match(new RegExp(`^${key}=(\\d+)`, 'm'))
  return m ? Number(m[1]) : fallback
}
const apiPort = fromEnv('SERVER_PORT', 8080)
const aiPort = fromEnv('AI_SERVICE_PORT', 8000)
const webPort = fromEnv('WEB_PORT', 5173)

// The dev server and `vite preview` (the production build, needed to install WorkTrace as an app)
// both proxy API calls so the browser talks to one origin.
const proxy = {
  '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: true },
  '/ai': {
    target: `http://127.0.0.1:${aiPort}`,
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/ai/, ''),
  },
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: { port: webPort, strictPort: true, proxy },
  preview: { port: 4173, proxy },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
  },
})
