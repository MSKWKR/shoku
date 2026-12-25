import type { ReactNode } from 'react'
import type { Undo } from '../lib/items'

export function Lid({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="lid">
      <h1>{title}</h1>
      {children}
    </header>
  )
}

/** Stays until the next action: nobody has to be quick. */
export function UndoBar({ undo, onUndo }: { undo: Undo | null; onUndo: () => void }) {
  if (!undo) return null
  return (
    <div className="undo" role="status">
      <span>{undo.text}</span>
      {undo.steps.length > 0 && <button onClick={onUndo}>復原</button>}
    </div>
  )
}

export function Foot({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <div className="foot">
      <button className="big" onClick={onClick}>
        {children}
      </button>
    </div>
  )
}
