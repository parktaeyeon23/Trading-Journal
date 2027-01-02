import { useState } from 'react'
import { formatPrice, parseAmount } from '../../core/format'
import { entrySide } from '../../core/pnl'
import { splitRatio, type SplitKind, type SplitResult } from '../../core/split'
import { useData } from '../../data/dataStore'
import { applySplit, previewSplit, SplitError } from '../../data/splits'
import type { TradeBundle } from '../../data/trades'
import { Sheet } from '../../ui/Sheet'
import { currencyOf, localDateTimeValue } from '../../ui/tradeText'

const KINDS: { v: SplitKind; label: string; before: string; after: string }[] = [
  { v: 'bonus', label: '무상증자', before: '1주당', after: '주 배정' },
  { v: 'split', label: '분할', before: '1주 →', after: '주' },
  { v: 'reverse', label: '병합', before: '', after: '주 → 1주' },
]

/** Restates fills, plan and stops recorded before the ex-date in the new share count. */
export function SplitSheet({ trade, onClose }: { trade: TradeBundle; onClose: () => void }) {
  const repo = useData((s) => s.repo)
  const { position: p } = trade
  const currency = currencyOf(p.market)
  const today = localDateTimeValue().slice(0, 10)
  const [kind, setKind] = useState<SplitKind>('bonus')
  const [text, setText] = useState('')
  const [date, setDate] = useState(today)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const ratio = splitRatio(kind, parseAmount(text))
  let preview: SplitResult | null = null
  let problem: string | null = null
  if (ratio && date) {
    try {
      preview = previewSplit(trade, date, ratio)
    } catch (err) {
      problem = err instanceof SplitError ? err.message : String(err)
    }
  }
  const k = KINDS.find((x) => x.v === kind)!

  async function save() {
    if (!repo || !ratio || !preview) return setError('비율과 날짜를 입력하세요.')
    setSaving(true)
    try {
      await applySplit(repo, p.id, date, ratio)
      onClose()
    } catch (err) {
      setError(err instanceof SplitError ? err.message : String(err))
      setSaving(false)
    }
  }

  return (
    <Sheet title={`${p.ticker} 주식 수 환산`} onClose={onClose}>
      <div className="stack">
        <p className="help" style={{ margin: 0 }}>
          권리락일(분할 기준일) 전에 기록한 체결·계획·손절을 바뀐 주식 수로 고칩니다. 금액은 그대로라 손익과 R은 변하지 않고, 되돌릴 수 있습니다.
        </p>
        <div className="seg" role="group" aria-label="종류">
          {KINDS.map((x) => (
            <button key={x.v} type="button" aria-pressed={kind === x.v} onClick={() => setKind(x.v)}>
              {x.label}
            </button>
          ))}
        </div>
        <div className="field-pair">
          <label className="field">
            <span className="field-label">비율</span>
            <span className="input-affix">
              {k.before && <span className="affix">{k.before}</span>}
              <input className="input num" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} placeholder={kind === 'reverse' ? '10' : '2'} />
              <span className="affix">{k.after}</span>
            </span>
          </label>
          <label className="field">
            <span className="field-label">권리락일·분할 기준일</span>
            <input className="input num" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
        {problem && <p className="notice notice-warn">{problem}</p>}
        {preview && (
          <dl className="kv split-preview" aria-label="환산 결과">
            {preview.fills.map((f) => {
              const old = trade.fills.find((x) => x.id === f.id)!
              return (
                <Row
                  key={f.id}
                  label={old.side === entrySide(p.direction) ? '진입' : '청산'}
                  from={`${old.qty.toLocaleString()}주 @ ${formatPrice(old.price, currency)}`}
                  to={`${f.qty.toLocaleString()}주 @ ${formatPrice(f.price, currency)}`}
                />
              )
            })}
            {p.original_stop && preview.originalStop && <Row label="원 손절" from={formatPrice(p.original_stop, currency)} to={formatPrice(preview.originalStop, currency)} />}
            {trade.plan?.plan_qty && preview.plan?.plan_qty && <Row label="계획 수량" from={`${trade.plan.plan_qty.toLocaleString()}주`} to={`${preview.plan.plan_qty.toLocaleString()}주`} />}
          </dl>
        )}
        {error && (
          <p className="notice notice-bad" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="btn btn-primary btn-block" onClick={() => void save()} disabled={!preview || saving}>
          환산하기
        </button>
      </div>
    </Sheet>
  )
}

function Row({ label, from, to }: { label: string; from: string; to: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className="num">
        {from} → <b>{to}</b>
      </dd>
    </>
  )
}
