import { isPlusOnly, missingMust, type BuyCheck, type BuyRule } from '../../core/buyChecks'
import { BUY_RULE_ENTITIES, readRuleMeta } from '../../data/setups'
import { useRepoQuery } from '../../ui/useRepoQuery'

interface Props {
  setup: string
  rules: BuyRule[]
  ticked: Record<string, boolean>
  onTick: (id: string, on: boolean) => void
}

/** "매수 직전" checklist of a setup. Ticks live in the caller until it saves. */
export function BuyChecklist({ setup, rules, ticked, onTick }: Props) {
  const done = rules.filter((r) => ticked[r.id]).length
  return (
    <fieldset className="buy-checks">
      <legend className="field-label">
        매수 직전 체크리스트{setup && ` · ${setup}`}
        {rules.length > 0 && (
          <span className="num">
            {' '}
            {done}/{rules.length}
          </span>
        )}
      </legend>
      {rules.map((r) => (
        <label key={r.id} className="buy-check">
          <input type="checkbox" checked={!!ticked[r.id]} onChange={(e) => onTick(r.id, e.target.checked)} />
          <span className="check-label">
            {r.text}
            {!r.must && <span className="chip chip-auto">가점</span>}
          </span>
        </label>
      ))}
      {!rules.length && <p className="help">{setup ? '이 셋업에는 매수 직전 항목이 없습니다. 설정 → 규칙에서 추가할 수 있습니다.' : '셋업을 고르면 나옵니다.'}</p>}
    </fieldset>
  )
}

/** Names what is still unticked. It warns only; saving is never blocked. */
export function MissingNotice({ rules, ticked }: { rules: BuyRule[]; ticked: Record<string, boolean> }) {
  const missing = missingMust(rules, ticked)
  if (!missing.length) return null
  return (
    <p className="notice notice-warn" role="status">
      필수 {missing.length}개를 아직 체크하지 않았습니다. 그대로 저장하면 지키지 못한 항목으로 남습니다.
    </p>
  )
}

/** What was ticked, on the trade's page. */
export function BuyCheckSummary({ check }: { check: BuyCheck }) {
  const data = useRepoQuery(async (r) => ({ rules: await r.list('Rules', { includeDeleted: true }), meta: await readRuleMeta(r) }), [], { on: BUY_RULE_ENTITIES })
  const ids = Object.keys(check.items)
  if (!data || !ids.length) return null
  const text = new Map(data.rules.map((r) => [r.id, r.text]))
  return (
    <div className="buy-summary">
      <div className="field-label">
        {check.at ? '매수 직전 체크' : '매수 직전 체크 (매수 전)'}{' '}
        <span className="num">
          {ids.filter((id) => check.items[id]).length}/{ids.length}
        </span>
      </div>
      <ul>
        {ids.map((id) => (
          <li key={id} className={check.items[id] ? '' : 'missed'}>
            <span className="mark" aria-label={check.items[id] ? '충족' : '미충족'}>
              {check.items[id] ? '✓' : '–'}
            </span>
            <span>
              {text.get(id) ?? '삭제한 항목'}
              {isPlusOnly(data.meta[id]) && <span className="chip chip-auto">가점</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
