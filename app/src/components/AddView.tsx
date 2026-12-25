import { GROUPS } from '../lib/catalog'
import { Camera, Check, Mic, Pencil } from './icons'
import { Lid } from './parts'
import { Picture } from './Picture'

interface Props {
  /** Names that are on the list and still to buy. */
  wanted: Set<string>
  onPhoto: () => void
  onTalk: () => void
  onType: () => void
  onAdd: (name: string) => void
}

export function AddView({ wanted, onPhoto, onTalk, onType, onAdd }: Props) {
  return (
    <div className="scroll">
      <Lid title="要買什麼？">
        <div className="ways">
          <button className="way" onClick={onPhoto}>
            <Camera />
            拍照
          </button>
          <button className="way" onClick={onTalk}>
            <Mic />
            用說的
          </button>
          <button className="way" onClick={onType}>
            <Pencil />
            打字
          </button>
        </div>
      </Lid>
      {GROUPS.map(([title, things]) => (
        <section key={title}>
          <h2>{title}</h2>
          <div className="tiles">
            {things.map(([name]) => {
              const on = wanted.has(name)
              return (
                <button
                  key={name}
                  className={`tile${on ? ' on' : ''}`}
                  aria-label={on ? `${name}，已在清單上` : name}
                  onClick={() => onAdd(name)}
                >
                  <Picture item={{ name }} />
                  {name}
                  {on && (
                    <span className="badge">
                      <Check />
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
