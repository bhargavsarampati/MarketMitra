import { randomBytes } from 'node:crypto'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const directory = new URL('../monitoring/secrets/', import.meta.url)
await mkdir(directory, { recursive: true, mode: 0o700 })
// Private host directory; individual bind-mounted files must be readable by
// Prometheus (nobody) and Grafana (uid 472) inside their containers.
if (process.platform !== 'win32') await chmod(directory, 0o700)
for (const name of ['metrics_token', 'grafana_admin_password']) {
  const target = new URL(name, directory)
  try {
    await writeFile(target, randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o444 })
    console.log(`Created ${fileURLToPath(target)}`)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    console.log(`Kept existing ${fileURLToPath(target)}`)
  }
  if (process.platform !== 'win32') await chmod(target, 0o444)
}
console.log('Set METRICS_TOKEN on the Render backend to the contents of metrics_token, then redeploy.')
console.log('Start monitoring with: docker compose -f monitoring/compose.yaml up -d')
console.log('Grafana: http://localhost:3000 (admin; password in monitoring/secrets/grafana_admin_password)')
