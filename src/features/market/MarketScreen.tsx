import { useCallback, useEffect, useRef, useState } from 'react'
import { defaultSession, isRunning, needsLatest, shortStamp, type McdSession } from '../../core/marketCondition'
import {
  judgedAt,
  mcdCall,
  readCachedLatest,
  readMcdConfig,
  saveCachedLatest,
  shrinkImage,
  type McdAccount,
  type McdLatest,
  type McdOptionValues,
  type McdStatus,
  type McdStatusResponse,
} from '../../data/marketCondition'
import { hrefFor, navigate } from '../../ui/routes'
import { useRoute } from '../../ui/useRoute'
import { ChatView } from './ChatView'
import { InputView, type Ticker } from './InputView'
import { VerdictView } from './VerdictView'

type View = 'verdict' | 'input' | 'chat'
const VIEWS: [View, string][] = [
  ['verdict', '판정'],
  ['input', '입력'],
  ['chat', '대화'],
]
type Msg = { text: string; bad?: boolean } | null

/** 마켓 컨디션: 별도 MCD 서버의 판정을 보여주고 계좌·옵션 입력과 대화를 한다. */
export function MarketScreen() {
  const route = useRoute()
  const view: View = route.param === 'input' || route.param === 'chat' ? route.param : 'verdict'
  const [hasToken, setHasToken] = useState(() => !!readMcdConfig().token)
  // 마지막 판정은 기기에 저장돼 있다: 열자마자 그대로 보여주고, 서버에 새 판정이 있을 때만 바꾼다.
  const [data, setData] = useState<McdLatest | null>(() => readCachedLatest())
  const [account, setAccount] = useState<McdAccount | null>(() => readCachedLatest()?.account ?? null)
  const [options, setOptions] = useState<Record<string, McdOptionValues>>(() => readCachedLatest()?.options ?? {})
  const cachedAt = useRef<string | null>(judgedAt(readCachedLatest()))
  const [session, setSession] = useState<McdSession>(() => defaultSession(new Date()))
  const [msg, setMsg] = useState<Msg>(() => (readMcdConfig().token && !readCachedLatest() ? { text: '불러오는 중…' } : null))
  const [busy, setBusy] = useState(false)
  const [running, setRunning] = useState(false)
  const [canRule, setCanRule] = useState(false)
  const [ticker, setTicker] = useState<Ticker>('SPY')
  const [read, setRead] = useState<{ seq: number; values: McdOptionValues } | null>(null)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    const onCfg = () => setHasToken(!!readMcdConfig().token)
    window.addEventListener('mcd-config', onCfg)
    return () => {
      alive.current = false
      window.removeEventListener('mcd-config', onCfg)
    }
  }, [])

  const showStatus = useCallback((st?: McdStatus) => {
    if (!st) return setMsg(null)
    if (isRunning(st.state)) {
      setRunning(true)
      setMsg({ text: `판정 진행 중: ${st.step || '대기 중'} (보통 3~5분)` })
    } else if (st.state === 'error') setMsg({ text: `직전 실행 실패(${st.step ?? ''}): ${st.error ?? ''}`, bad: true })
    else setMsg(null)
  }, [])

  // 계좌·옵션 입력은 다른 기기에서 바뀌었을 수 있다. 내용이 같으면 state를 바꾸지 않는다 (입력 중인 폼 유지).
  const applyShared = useCallback((a?: McdAccount, o?: Record<string, McdOptionValues>) => {
    if (a) setAccount((p) => (JSON.stringify(p) === JSON.stringify(a) ? p : a))
    if (o) setOptions((p) => (JSON.stringify(p) === JSON.stringify(o) ? p : o))
  }, [])

  const applyLatest = useCallback(
    (j: McdLatest) => {
      saveCachedLatest(j)
      cachedAt.current = judgedAt(j)
      setData(j)
      applyShared(j.account, j.options)
      showStatus(j.status)
    },
    [applyShared, showStatus],
  )
  const fail = useCallback((e: unknown) => setMsg({ text: (e as Error).message, bad: true }), [])

  const load = useCallback(async () => {
    try {
      const j = await mcdCall<McdLatest>('latest')
      if (alive.current) applyLatest(j)
    } catch (e) {
      if (alive.current) fail(e)
    }
  }, [applyLatest, fail])

  /** 가벼운 확인: 서버의 마지막 판정 시각이 저장된 것과 다를 때만 전체 판정을 받는다. */
  const sync = useCallback(async () => {
    const r = await mcdCall<McdStatusResponse>('status')
    if (!alive.current) return
    setCanRule(!!r.can_rule)
    applyShared(r.account, r.options)
    if (needsLatest(cachedAt.current, r.latest_at)) {
      const j = await mcdCall<McdLatest>('latest')
      if (alive.current) applyLatest(j)
    } else showStatus(r.status)
  }, [applyShared, applyLatest, showStatus])

  // 탭을 열 때, 비밀번호가 새로 저장됐을 때, 앱으로 다시 돌아왔을 때 확인한다 (다른 기기에서 한 판정을 받아 옴).
  useEffect(() => {
    if (!hasToken) return
    let live = true
    const check = () => {
      sync().catch((e) => live && fail(e))
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') check()
    }
    const id = setTimeout(check, 0)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      live = false
      clearTimeout(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [hasToken, sync, fail])

  // 판정 진행 중이면 15초마다 상태를 본다. 끝나면 새 판정을 불러온다.
  useEffect(() => {
    if (!running) return
    const t = setInterval(async () => {
      try {
        const st = (await mcdCall<{ status: McdStatus }>('status')).status ?? {}
        if (st.state === 'done') {
          setRunning(false)
          setMsg({ text: '새 판정을 불러오는 중…' })
          await load()
          if (alive.current) setMsg({ text: '새 판정이 나왔습니다.' })
        } else if (st.state === 'error') {
          setRunning(false)
          setMsg({ text: `판정 실패(${st.step ?? ''}): ${st.error ?? ''}`, bad: true })
        } else setMsg({ text: `판정 진행 중: ${st.step || '대기 중'} (보통 3~5분)` })
      } catch {
        /* 다음 주기에 다시 */
      }
    }, 15_000)
    return () => clearInterval(t)
  }, [running, load])

  async function run() {
    setMsg({ text: '판정을 요청하는 중…' })
    try {
      const j = await mcdCall<{ queued: boolean }>('run')
      setMsg({ text: j.queued ? '판정을 시작했습니다. 3~5분 걸립니다.' : '이미 판정이 진행 중입니다.' })
      setRunning(true)
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true })
    }
  }

  /** 지수 종가로 등급만 다시 계산한다 (AI를 쓰지 않아 몇 초면 끝난다). */
  async function runRule() {
    setBusy(true)
    setMsg({ text: '지수 종가로 등급을 계산하는 중…' })
    try {
      const j = await mcdCall<McdLatest & { result?: { updated?: boolean; reason?: string } }>('rule')
      applyLatest(j)
      setMsg({ text: j.result?.updated ? '새 종가로 등급을 계산했습니다.' : `바뀐 것이 없습니다 (${j.result?.reason ?? '새 종가 없음'}).` })
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true })
    } finally {
      setBusy(false)
    }
  }

  async function saveAccount(patch: McdAccount, done: string) {
    setBusy(true)
    setMsg({ text: '저장 중…' })
    try {
      const j = await mcdCall<{ account: McdAccount }>('account', { account: patch })
      setAccount(j.account)
      const c = readCachedLatest()
      if (c) saveCachedLatest({ ...c, account: j.account })
      setMsg({ text: done })
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true })
    } finally {
      setBusy(false)
    }
  }

  function quick(field: 'today_new_trades' | 'today_stopouts') {
    const s = session === 'KR' ? 'kr' : 'us'
    const cur = Number(account?.[s]?.[field]) || 0
    void saveAccount({ [s]: { [field]: cur + 1 } }, `${field === 'today_stopouts' ? '손절' : '진입'} 1건을 기록했습니다.`)
  }

  async function saveOptions(ticker: string, values: Record<string, string>) {
    setBusy(true)
    setMsg({ text: '저장 중…' })
    try {
      const j = await mcdCall<{ options: Record<string, McdOptionValues> }>('options_save', { ticker, values })
      setOptions(j.options ?? {})
      const c = readCachedLatest()
      if (c) saveCachedLatest({ ...c, options: j.options ?? {} })
      setMsg({ text: `${ticker} 옵션 값을 저장했습니다. 다음 판정부터 반영됩니다.` })
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true })
    } finally {
      setBusy(false)
    }
  }

  const readShot = useCallback(async (f: File) => {
    if (!/^image\//.test(f.type)) {
      setMsg({ text: '이미지가 아니에요. 캡처한 이미지를 붙여넣어 주세요.', bad: true })
      return
    }
    if (route.param !== 'input') navigate('market', 'input')
    setBusy(true)
    setMsg({ text: '스크린샷을 읽는 중… (10~20초)' })
    try {
      const b64 = await shrinkImage(f)
      const j = await mcdCall<{ values: McdOptionValues }>('options_read', { image: b64, media_type: 'image/jpeg' })
      const v = j.values ?? {}
      if (v.ticker === 'SPY' || v.ticker === 'QQQ') setTicker(v.ticker)
      setRead((p) => ({ seq: (p?.seq ?? 0) + 1, values: v }))
      setMsg(null)
    } catch (e) {
      setMsg({ text: `스크린샷을 읽지 못했습니다: ${(e as Error).message}`, bad: true })
    } finally {
      setBusy(false)
    }
  }, [route.param])

  // 화면 어디서든 Ctrl+V로 캡처를 붙여넣으면 옵션 값을 읽는다 (글 입력 칸에 붙인 글자는 그대로 둔다).
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = Array.from(e.clipboardData?.items ?? [])
      const img = items.find((it) => /^image\//.test(it.type))
      if (!img) return
      const f = img.getAsFile()
      if (!f) return
      e.preventDefault()
      void readShot(f)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [readShot])

  const dash = data?.latest?.dashboard
  return (
    <div className="stack mcd">
      <div className="row wrap">
        <div>
          <h1 className="page-title">마켓 컨디션</h1>
          <p className="help num">{dash?.judged_at ? `${shortStamp(dash.judged_at)} 판정` : '판정 기록 없음'}</p>
        </div>
        <div className="row tight push-right">
          {canRule && (
            <button type="button" className="btn btn-secondary" disabled={!hasToken || running || busy} onClick={() => void runRule()}>
              등급만 갱신
            </button>
          )}
          <button type="button" className="btn btn-primary" disabled={!hasToken || running} onClick={() => void run()}>
            {running ? '판정 중…' : '지금 판정'}
          </button>
        </div>
      </div>

      <div className="seg" role="tablist" aria-label="마켓 화면">
        {VIEWS.map(([v, label]) => (
          <button key={v} type="button" role="tab" aria-selected={view === v} aria-pressed={view === v} onClick={() => navigate('market', v === 'verdict' ? undefined : v)}>
            {label}
          </button>
        ))}
      </div>

      {msg && (
        <p className={`notice ${msg.bad ? 'notice-bad' : 'mcd-status'}`} role={msg.bad ? 'alert' : 'status'}>
          {msg.text}
        </p>
      )}

      {!hasToken ? (
        <section className="card stack-tight">
          <h2 className="section-title">마켓 컨디션 서버 연결이 필요해요</h2>
          <p className="help">설정 → 마켓 컨디션 연결에 비밀번호(MCD_TOKEN)를 넣으면 판정을 불러옵니다.</p>
          <div className="row">
            <a className="btn btn-primary" href={hrefFor('settings')}>
              설정 열기
            </a>
          </div>
        </section>
      ) : view === 'input' ? (
        <InputView
          account={account}
          options={options}
          ticker={ticker}
          onTicker={(t) => {
            setTicker(t)
            setRead(null)
          }}
          read={read}
          busy={busy}
          onSaveAccount={(p) => void saveAccount(p, '계좌 상태를 저장했습니다.')}
          onSaveOptions={(t, v) => void saveOptions(t, v)}
          onShot={(f) => void readShot(f)}
        />
      ) : view === 'chat' ? (
        <ChatView />
      ) : dash ? (
        <VerdictView
          dash={dash}
          briefing={data?.latest?.briefing ?? ''}
          session={session}
          account={account}
          options={options}
          onSession={setSession}
          onQuick={quick}
          busy={busy}
        />
      ) : (
        data && (
          <section className="card stack-tight">
            <h2 className="section-title">아직 판정이 없습니다</h2>
            <p className="help">‘지금 판정’을 누르면 3~5분 뒤 결과가 나옵니다.</p>
          </section>
        )
      )}
    </div>
  )
}
