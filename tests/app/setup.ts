import { mkdtempSync, rmSync } from 'node:fs'
import { App } from './kit'

/** On the packaged app, let macOS check one copy once, before the clock starts for any test. */
export default async function setup(): Promise<(() => void) | undefined> {
  if (!process.env.LETFLY_APP) return undefined
  const dir = (process.env.LETFLY_TEST_COPIES = mkdtempSync('/tmp/lf-copies-'))
  const app = new App()
  await app.open()
  await app.shell(app.home)
  await app.end()
  return () => rmSync(dir, { recursive: true, force: true })
}
