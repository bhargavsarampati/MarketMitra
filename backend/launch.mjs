import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

export function startBackend(env = {}) {
  const local = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python'
  const api = spawn(existsSync(local) ? local : 'python', ['backend/app.py'], {
    stdio: 'inherit',
    env: { ...process.env, ...env },
  })
  process.on('exit', () => api.kill())
  return api
}

if (import.meta.main) {
  startBackend().once('exit', (code) => { process.exitCode = code ?? 1 })
}
