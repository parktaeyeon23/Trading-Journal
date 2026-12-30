import type { ReactNode } from 'react'
import { signedAmount, type Headline } from '../core/story'
import type { CalUnit } from '../core/calendar'
import { pnlTone } from '../core/format'

/** Infographic page head: the conclusion as the title, the result as one large figure. */
export function StoryHead({ headline, detail, total, unit, exact }: { headline: Headline; detail: ReactNode; total: number | null; unit: CalUnit; exact?: string }) {
  const text = total === null ? '—' : signedAmount(total, unit)
  const [, figure, word] = /^([+−]?[\d.,]*)(.*)$/.exec(text)!
  const tone = total === null ? 'flat' : pnlTone(total)
  return (
    <header className="story">
      <div className="story-text">
        <h1 className="story-title">
          {headline.before}
          {headline.mark && <mark>{headline.mark}</mark>}
          {headline.after}
        </h1>
        <p className="story-detail">{detail}</p>
      </div>
      <div className={`story-total ${tone === 'flat' ? '' : tone}`}>
        <span className="story-figure">
          {figure || word}
          {figure && <small>{word}</small>}
        </span>
        {exact && <span className="story-exact num">{exact}</span>}
      </div>
    </header>
  )
}
