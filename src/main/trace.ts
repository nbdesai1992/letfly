import type { Trace } from '../core/session'
import { Follower } from '../host/follow'

/** The longest part of a session file we read. Longer sessions show their latest part. */
const MOST = 48 * 1024 * 1024
/** Files being followed for an open trace, so a growing one is never read twice. */
const open = new Map<string, Follower>()

export async function readTrace(file: string, folder: string): Promise<Trace> {
  let f = open.get(file)
  if (f) open.delete(file)
  else f = new Follower(file, folder, MOST)
  open.set(file, f)
  if (open.size > 4) open.delete(open.keys().next().value!)
  await f.catchUp()
  return f.reader.trace()
}
