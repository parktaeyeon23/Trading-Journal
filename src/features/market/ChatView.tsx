import { useEffect, useRef, useState } from 'react'
import { mcdCall, readChat, saveChat, type ChatMessage } from '../../data/marketCondition'
import { MiniMarkdown } from './MiniMarkdown'

const SUGGEST = ['지금 진입해도 돼?', '옵션 포지션 쉽게 설명해줘', '등급이 오르려면 뭐가 바뀌어야 해?']

/** 직전 판정과 계좌 상태를 기준으로 MCD 에이전트에게 묻는다. 대화는 이 기기에 최근 20개만 남긴다. */
export function ChatView() {
  const [msgs, setMsgs] = useState<ChatMessage[]>(() => readChat())
  const [input, setInput] = useState('')
  const [waiting, setWaiting] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [msgs, waiting])

  async function ask(q: string) {
    q = q.trim()
    if (!q || waiting) return
    const next: ChatMessage[] = [...msgs, { role: 'user', content: q }]
    setMsgs(next)
    setInput('')
    setWaiting(true)
    let reply: string
    try {
      reply = (await mcdCall<{ reply: string }>('chat', { messages: next })).reply
    } catch (e) {
      reply = `답을 받지 못했습니다: ${(e as Error).message}`
    }
    const done: ChatMessage[] = [...next, { role: 'assistant', content: reply }]
    setMsgs(done)
    saveChat(done)
    setWaiting(false)
  }

  return (
    <div className="stack">
      <p className="help">직전 판정과 계좌 상태를 기준으로 답합니다.</p>
      {msgs.length === 0 && (
        <div className="row wrap">
          {SUGGEST.map((s) => (
            <button key={s} type="button" className="pill" onClick={() => void ask(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
      <div className="mcd-chat" aria-live="polite">
        {msgs.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="mcd-msg me">
              {m.content}
            </div>
          ) : (
            <div key={i} className="mcd-msg ai">
              <MiniMarkdown text={m.content} />
            </div>
          ),
        )}
        {waiting && <div className="mcd-msg ai faint">생각 중…</div>}
        <div ref={endRef} />
      </div>
      <form
        className="mcd-composer"
        onSubmit={(e) => {
          e.preventDefault()
          void ask(input)
        }}
      >
        <textarea
          className="input"
          rows={1}
          placeholder="질문 입력"
          aria-label="질문"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void ask(input)
            }
          }}
        />
        <button type="submit" className="btn btn-primary" disabled={waiting || !input.trim()}>
          보내기
        </button>
        {msgs.length > 0 && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setMsgs([])
              saveChat([])
            }}
          >
            지우기
          </button>
        )}
      </form>
    </div>
  )
}
