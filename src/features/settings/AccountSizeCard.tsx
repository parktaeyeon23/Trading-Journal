import { useState } from 'react'
import { sizeChanges, type AccountPoint } from '../../core/account'
import { tradeDate } from '../../core/calendar'
import { formatMoney, parseAmount } from '../../core/format'
import { ACCOUNT_ENTITIES, readAllAccountPoints, saveAccountPoints } from '../../data/accounts'
import { useData } from '../../data/dataStore'
import type { Market } from '../../data/types'
import { currencyOf } from '../../ui/tradeText'
import { useRepoQuery } from '../../ui/useRepoQuery'

/** When each market's account size changed — the base of every percent result. */
export function AccountSizeCard() {
  const points = useRepoQuery(readAllAccountPoints, [], { on: ACCOUNT_ENTITIES })
  if (!points) return null
  return (
    <section className="card stack" aria-labelledby="account-title">
      <div>
        <h2 id="account-title" className="section-title">
          계좌 규모 기록
        </h2>
        <p className="help">
          수익률(%)과 최대 낙폭은 그날의 계좌 규모로 계산합니다. 계산기에서 계좌 규모를 바꾸면 그날 날짜로 남습니다. 입출금한 날짜가 다르면 여기서 고치세요.
        </p>
      </div>
      {(['KR', 'US'] as Market[]).map((m) => (
        <MarketSizes key={m} market={m} points={points[m]} />
      ))}
    </section>
  )
}

function MarketSizes({ market, points }: { market: Market; points: AccountPoint[] }) {
  const repo = useData((s) => s.repo)
  const currency = currencyOf(market)
  const [today] = useState(() => tradeDate(new Date().toISOString(), market))
  const [date, setDate] = useState(today)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  const store = (next: AccountPoint[]) => repo && saveAccountPoints(repo, market, sizeChanges(next), today)

  async function add() {
    const size = parseAmount(text)
    if (!date || date > today) return setError('오늘이나 지난 날짜를 고르세요.')
    if (!(size > 0)) return setError('계좌 규모를 0보다 큰 숫자로 넣으세요.')
    await store([...points, { date, size }])
    setText('')
    setError(null)
  }

  return (
    <div className="stack" role="group" aria-label={`${market} 계좌 규모`}>
      <b>{market}</b>
      {points.length ? (
        <ul className="log">
          {points.map((p, i) => (
            <li key={p.date}>
              <span className="num faint">{i === 0 ? `처음부터 (${p.date})` : `${p.date}부터`}</span>
              <b className="num">{formatMoney(p.size, currency, false)}</b>
              {points.length > 1 && (
                <button type="button" className="btn btn-secondary btn-small push-right" aria-label={`${market} ${p.date} 기록 삭제`} onClick={() => void store(points.filter((x) => x.date !== p.date))}>
                  삭제
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="help" style={{ margin: 0 }}>
          아직 없습니다. 넣으면 수익률(%)이 표시됩니다.
        </p>
      )}
      <div className="field-pair">
        <label className="field">
          <span className="field-label">{market} 바뀐 날짜</span>
          <input className="input num" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">{market} 계좌 규모 ({currency})</span>
          <input className="input num" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
      </div>
      <div className="row">
        {error && (
          <span className="field-error" role="alert">
            {error}
          </span>
        )}
        <button type="button" className="btn btn-secondary push-right" disabled={!text.trim()} onClick={() => void add()}>
          {market} 기록 추가
        </button>
      </div>
    </div>
  )
}
