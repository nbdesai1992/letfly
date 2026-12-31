/** Endings that people read as a website. Others, such as .sh or .rs, are more often files. */
const SITE = /(?:^|[\s(<"'])(?:https?:\/\/|www\.)([^\s/:?#)>"']+)|(?:^|[\s(<"'@/])((?:[\w-]+\.)+(?:com|org|net|edu|gov|io|ai|app|dev|co|uk|de|fr|jp|eu|info|cloud|page|link|site|online|xyz))(?=$|[\s/:?#)>"',])/i

/**
 * A program can print one address and link to another. When what is shown reads like a website and
 * the link goes to a different one, this is where it really goes. Otherwise null.
 */
export function disguised(shown: string, target: string): string | null {
  let host: string
  try {
    const u = new URL(target)
    host = u.host.toLowerCase()
    // Everything before the @ is a name, and a favorite place to hide.
    if (u.username || u.password) return host
  } catch {
    return target
  }
  const m = SITE.exec(shown)
  const says = (m?.[1] ?? m?.[2])?.toLowerCase().replace(/^www\./, '')
  return !says || host === says || host === `www.${says}` || host.endsWith(`.${says}`) || (target.startsWith('mailto:') && target.toLowerCase().includes(says)) ? null : host || target
}
