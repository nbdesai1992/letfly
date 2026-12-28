import { execFileSync } from 'node:child_process'

/**
 * Which start of the Mac, and which login, this is. A host left over from an
 * earlier login keeps running but its shells can no longer open apps or reach
 * the keychain, so new terminals must not go to it.
 */
export function sessionIdentity(env: NodeJS.ProcessEnv = process.env): string {
  if (env.LETFLY_TEST_IDENTITY) return env.LETFLY_TEST_IDENTITY
  let boot = 'unknown'
  let login = 'unknown'
  try {
    boot = execFileSync('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], { encoding: 'utf8' }).trim()
  } catch {}
  try {
    const user = execFileSync('/usr/bin/id', ['-un'], { encoding: 'utf8' }).trim()
    const rows = execFileSync('/bin/ps', ['-axo', 'user=,pid=,lstart=,comm='], { encoding: 'utf8' }).split('\n')
    const row = rows.find((r) => r.trim().startsWith(user) && r.trim().endsWith('/loginwindow'))
    if (row) login = row.trim().replace(/\s+/g, ' ')
  } catch {}
  return `${boot}|${login}`
}

/** Just the boot part, which decides whether shells could still be alive at all. */
export function bootOf(identity: string): string {
  return identity.split('|')[0] ?? ''
}
