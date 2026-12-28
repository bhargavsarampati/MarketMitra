
import { spawn } from 'node:child_process'
import { createServer } from 'vite'

const api = spawn('python', ['backend/app.py'], {
  stdio: 'inherit',
  env: { ...process.env, PORT: '4174' },
})

const vite = await createServer({
  root: 'frontend',
  server: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
    fs: {
      strict: true,
      allow: [process.cwd()],
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4174',
        changeOrigin: true,
        headers: { Origin: 'http://127.0.0.1:4174' },
      },
    },
  },
})

api.once('exit', () => vite.close())
process.on('exit', () => api.kill())
process.on('SIGINT', () => process.exit())

await vite.listen()
vite.printUrls()
