import { Component, type ReactNode } from 'react'

/** If something inside cannot be drawn, say so here, and leave everything around it alone. */
interface Props {
  what: string
  /** Names what is inside. When it changes, drawing is tried again. */
  on: string
  children: ReactNode
}
export class Guard extends Component<Props, { broken: boolean; on: string }> {
  override state = { broken: false, on: this.props.on }
  static getDerivedStateFromError(): { broken: boolean } {
    return { broken: true }
  }
  static getDerivedStateFromProps(props: Props, state: { on: string }): { broken: boolean; on: string } | null {
    return props.on === state.on ? null : { broken: false, on: props.on }
  }
  override render(): ReactNode {
    return this.state.broken ? <p className="empty">{this.props.what}</p> : this.props.children
  }
}
