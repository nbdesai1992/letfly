import { HostServer, type HostConfig } from './server'

/**
 * The terminal host. Started once by the app and left running, so shells
 * survive the app quitting, crashing or being replaced.
 */
const raw = process.env.LETFLY_HOST_CONFIG
if (!raw) {
  console.error('This program is started by Letfly.')
  process.exit(2)
}
const cfg = JSON.parse(raw) as HostConfig
for (const k of Object.keys(process.env)) if (k.startsWith('LETFLY_') || k.startsWith('ELECTRON_')) delete process.env[k]
process.title = 'letfly-terminals'

const host = new HostServer(cfg)
// Closing the window that started us must not close us.
process.on('SIGHUP', () => {})
process.on('SIGINT', () => {})
process.on('SIGTERM', () => host.leave())
process.on('uncaughtException', (e) => {
  // One bad terminal must not take the others down. Nothing from a terminal is logged.
  console.error('host error:', e.name)
})
host.start().catch(() => process.exit(3))
