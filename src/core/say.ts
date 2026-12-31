import type { Update } from './update'

/** What to tell someone who asked. Nobody is told about a failure they did not ask about, since it will be tried again. */
export function inWords(u: Update, have: string): string {
  switch (u.at) {
    case 'none': return `You have the newest version, ${have}.`
    case 'looking': return 'Looking for a newer version.'
    case 'fetching': return `Getting Letfly ${u.version}. ${Math.floor(u.part * 100)}% so far.`
    case 'ready': return `Letfly ${u.version} is ready. Your terminals keep running while it restarts.`
    case 'failed': return u.why
  }
}
