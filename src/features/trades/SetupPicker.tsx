import { useState } from 'react'
import { useRepoQuery } from '../../ui/useRepoQuery'

interface Props {
  label: string
  value: string
  onChange: (setup: string) => void
}

/** Setup tags as buttons, or a name typed by hand. */
export function SetupPicker({ label, value, onChange }: Props) {
  const tags = useRepoQuery((r) => r.list('Tags'), [], { on: ['Tags'] })
  // Typing a setup that is not a tag; null until the user decides, then as chosen.
  const [custom, setCustom] = useState<boolean | null>(null)
  const setups = [...new Set((tags ?? []).filter((t) => t.family === 'setup').map((t) => t.name))].sort((a, b) => a.localeCompare(b, 'ko'))
  const typing = custom ?? (!!tags && !!value && !setups.includes(value))

  return (
    <div className="field">
      <span className="field-label" id="setup-label">
        {label}
      </span>
      <div className="row wrap" role="group" aria-labelledby="setup-label">
        {setups.map((s) => (
          <button
            key={s}
            type="button"
            className="pill"
            aria-pressed={!typing && value === s}
            onClick={() => {
              setCustom(false)
              onChange(s)
            }}
          >
            {s}
          </button>
        ))}
        <button
          type="button"
          className="pill pill-dashed"
          aria-pressed={typing}
          onClick={() => {
            setCustom(true)
            if (setups.includes(value)) onChange('')
          }}
        >
          직접 입력
        </button>
      </div>
      {typing && <input className="input" value={value} onChange={(e) => onChange(e.target.value)} placeholder="셋업 이름" aria-label="셋업 직접 입력" />}
    </div>
  )
}
