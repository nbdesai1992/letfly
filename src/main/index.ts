import { app, BrowserWindow, Notification } from 'electron'
import { Hosts, sourceOf } from './hosts'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
if (process.env.LETFLY_DATA) app.setPath('userData', process.env.LETFLY_DATA)
void app.whenReady().then(async () => {
  const dir = app.getPath('userData')
  const hosts = new Hosts(dir, sourceOf(app.getAppPath(), process.execPath, app.isPackaged, app.getVersion()))
  const terms = await hosts.adopt()
  if (!terms.length) await hosts.create({ id: 'one', cwd: process.env.HOME!, cols: 100, rows: 30 })
  writeFileSync(join(dir, 'proof.json'), JSON.stringify({ terms: hosts.terms, packaged: app.isPackaged, exe: process.execPath }))
  new BrowserWindow({ width: 500, height: 300 })
  if (process.env.LETFLY_NOTE) {
    const n = new Notification({ title: 'Letfly test', body: 'Checking whether notifications work.' })
    n.on('show', () => writeFileSync(join(dir, 'note.txt'), 'shown'))
    n.on('failed', (_e, err) => writeFileSync(join(dir, 'note.txt'), 'failed: ' + err))
    n.show()
  }
})
app.on('window-all-closed', () => app.quit())
