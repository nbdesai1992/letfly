import { execFile } from 'node:child_process'

/** Ask the system where a process is. Only used when a shell does not report its own folder. */
export function processCwd(pid: number): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { timeout: 3000 }, (_err, out) => {
      const line = String(out ?? '').split('\n').find((l) => l.startsWith('n/'))
      resolve(line ? line.slice(1) : null)
    })
  })
}
