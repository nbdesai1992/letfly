import type { ReactNode } from 'react'
import type { Icon } from '../core/tree'

const svg = (d: ReactNode) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    {d}
  </svg>
)
export const I = {
  term: svg(<><rect x="1.7" y="2.7" width="12.6" height="10.6" rx="1.6" /><path d="M4.4 6l2.2 2-2.2 2M8.4 10.2h3" /></>),
  files: svg(<><path d="M5.6 4V2.2h5l2.7 2.7v6.4H10.5" /><path d="M2.7 4.7h5l2.7 2.7v6.4H2.7z" /></>),
  newFile: svg(<path d="M8 13.8H3.3V2.2h5.4l2.8 2.8v2.6M8.4 2.4v3h3M12 9.8v4.4M9.8 12h4.4" />),
  newFolder: svg(<path d="M8 12.8H1.8V3.2h4l1.5 1.7h6.9v3M12 9.8v4.4M9.8 12h4.4" />),
  add: svg(<path d="M1.8 12.8V3.2h4l1.5 1.7h6.9v7.9zM8 6.9v4M6 8.9h4" />),
  right: svg(<path d="M6.5 4.5l4 4-4 4" />),
  down: svg(<path d="M4.5 6.5l4 4 4-4" />),
  up: svg(<path d="M4.5 10.5l4-4 4 4" />),
  check: svg(<path d="M3 8.6l3.3 3.2L13 4.6" />),
  close: svg(<path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />)
}
export const FILE: Record<Icon, ReactNode> = {
  code: svg(<path d="M6 5L3 8.5 6 12M11 5l3 3.5L11 12" />),
  gear: svg(<><circle cx="8.5" cy="8.5" r="2" /><path d="M8.5 3v1.6M8.5 12.4V14M3 8.5h1.6M12.4 8.5H14M4.6 4.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 4.6l-1.1 1.1M5.7 11.3l-1.1 1.1" /></>),
  pic: svg(<><rect x="3.5" y="4" width="10" height="9" rx="1" /><path d="M4 11.6l2.8-2.8 2 2 1.6-1.6 2.8 2.6" /></>),
  grid: svg(<><rect x="3.5" y="4" width="10" height="9" rx="1" /><path d="M3.5 7h10M3.5 10h10M7.5 4v9" /></>),
  text: svg(<path d="M4 5h9M4 8.5h9M4 12h5.5" />)
}
