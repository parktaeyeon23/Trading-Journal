import { gradeSetup, SETUP_GRADES, splitName, type GradeRule, type SetupCheck } from '../../core/setupGrade'
import { SetupGradeChip } from '../../ui/TradeBits'
import { useRepoQuery } from '../../ui/useRepoQuery'

interface Props {
  setup: string
  rules: GradeRule[]
  ticked: Record<string, boolean>
  onTick: (id: string, on: boolean) => void
}

/** "셋업 등급": tick what the chart shows, the number of ticks is the grade. Ticks live in the caller until it saves. */
export function SetupChecklist({ setup, rules, ticked, onTick }: Props) {
  if (!setup) return null
  const r = gradeSetup(rules, ticked)
  return (
    <fieldset className="buy-checks setup-checks">
      <legend className="field-label">셋업 등급 · {setup}</legend>
      {rules.map((x) => (
        <label key={x.id} className="buy-check">
          <input type="checkbox" checked={!!ticked[x.id]} onChange={(e) => onTick(x.id, e.target.checked)} />
          <span className="check-label">
            {x.name && (
              <b>
                {x.name}
                {x.key && ' ★'}
              </b>
            )}
            <span>
              {x.text}
              {!x.name && x.key && ' ★'}
            </span>
          </span>
        </label>
      ))}
      {rules.length ? (
        <div className="setup-result" role="status" aria-label="셋업 등급">
          <span className={`setup-mark setup-grade-${r.grade === 'A+' ? 'top' : (r.grade ?? 'none')}`}>{r.grade ?? '–'}</span>
          <span className="help">{resultText(r)}</span>
        </div>
      ) : (
        <p className="help">이 셋업에는 등급 항목이 없습니다. 설정 → 규칙에서 추가할 수 있습니다.</p>
      )}
    </fieldset>
  )
}

function resultText({ grade, met, total, cappedBy }: ReturnType<typeof gradeSetup>): string {
  // "5개 A+ · 4개 A · 3개 B"
  if (!grade) return `맞는 것만 체크하세요. ${SETUP_GRADES.slice(0, Math.min(3, total)).map((g, i) => `${total - i}개 ${g}`).join(' · ')}`
  if (cappedBy) return `★ ${cappedBy.name || '핵심 항목'} 없이는 최고 B`
  if (grade === 'A+') return `${total}개 모두 충족`
  return `${met}/${total} 충족${grade === 'C' ? ' · 거래 보류 권장' : ''}`
}

/** What was ticked, on the trade's page. */
export function SetupCheckSummary({ check }: { check: SetupCheck }) {
  const rules = useRepoQuery((r) => r.list('Rules', { includeDeleted: true }), [], { on: ['Rules'] })
  const ids = Object.keys(check.items)
  if (!rules || !ids.length) return null
  const text = new Map(rules.map((r) => [r.id, splitName(r.text)]))
  const label = (id: string) => {
    const t = text.get(id)
    return t ? t.name || t.text : '삭제한 항목'
  }
  return (
    <div className="setup-summary" role="group" aria-label="셋업 등급">
      <SetupGradeChip grade={check.grade} />
      {!check.at && <span className="help">매수 전</span>}
      <ul>
        {ids.map((id) => (
          <li key={id} className={check.items[id] ? '' : 'missed'}>
            <span aria-label={check.items[id] ? '충족' : '미충족'}>{check.items[id] ? '✓' : '–'}</span> {label(id)}
          </li>
        ))}
      </ul>
    </div>
  )
}
