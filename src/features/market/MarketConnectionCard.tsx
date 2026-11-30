import { useState } from 'react'
import { MCD_DEFAULT_URL, isMcdUrl, mcdCall, readMcdConfig, saveMcdConfig } from '../../data/marketCondition'

type Test = { kind: 'idle' } | { kind: 'testing' } | { kind: 'ok'; text: string } | { kind: 'fail'; text: string }

/** 설정 화면: 마켓 컨디션(MCD) 서버 주소·비밀번호. 이 기기에만 저장한다. */
export function MarketConnectionCard() {
  const init = readMcdConfig()
  const [url, setUrl] = useState(init.url)
  const [token, setToken] = useState(init.token)
  const [show, setShow] = useState(false)
  const [saved, setSaved] = useState(false)
  const [test, setTest] = useState<Test>({ kind: 'idle' })
  const urlOk = url.trim() === '' || isMcdUrl(url)
  const dirty = url.replace(/\s+/g, '') !== init.url || token.trim() !== init.token

  function save() {
    saveMcdConfig({ url: url.trim() || MCD_DEFAULT_URL, token })
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  async function runTest() {
    save()
    setTest({ kind: 'testing' })
    try {
      const j = await mcdCall<{ status?: { state?: string; at?: string } }>('status')
      setTest({ kind: 'ok', text: `연결됨 · 마지막 판정 상태 ${j.status?.state ?? '없음'}${j.status?.at ? ` (${j.status.at.replace('T', ' ')})` : ''}` })
    } catch (e) {
      setTest({ kind: 'fail', text: (e as Error).message })
    }
  }

  return (
    <section className="card stack" aria-labelledby="mcd-conn-title">
      <div>
        <h2 id="mcd-conn-title" className="section-title">
          마켓 컨디션 연결
        </h2>
        <p className="help">마켓 탭이 판정을 불러오는 별도 서버입니다. 저널 백엔드와 따로 저장되며, 이 기기에만 남습니다.</p>
      </div>
      <label className="field">
        <span className="field-label">서버 주소</span>
        <input
          className="input"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-invalid={!urlOk}
        />
        {!urlOk && <span className="field-error">…/macros/s/…/exec 형태여야 합니다. 비워 두면 기본 서버를 씁니다.</span>}
      </label>
      <label className="field">
        <span className="field-label">비밀번호 (MCD_TOKEN)</span>
        <span className="input-group">
          <input
            className="input num"
            type={show ? 'text' : 'password'}
            autoComplete="off"
            spellCheck={false}
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
          <button type="button" className="btn btn-secondary" onClick={() => setShow((v) => !v)} aria-pressed={show}>
            {show ? '숨기기' : '보기'}
          </button>
        </span>
      </label>
      <div className="row wrap">
        <button type="button" className="btn btn-secondary" onClick={() => void runTest()} disabled={!token.trim() || !urlOk || test.kind === 'testing'}>
          {test.kind === 'testing' ? '확인 중…' : '연결 확인'}
        </button>
        <button type="button" className="btn btn-primary" onClick={save} disabled={!dirty || !urlOk}>
          저장
        </button>
        {saved && (
          <span className="help" role="status">
            저장했습니다
          </span>
        )}
      </div>
      {test.kind === 'ok' && (
        <p className="notice notice-good" role="status">
          {test.text}
        </p>
      )}
      {test.kind === 'fail' && (
        <p className="notice notice-bad" role="alert">
          {test.text}
        </p>
      )}
    </section>
  )
}
