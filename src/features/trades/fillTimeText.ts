import { marketTime, tradeDate, type CalMarket } from '../../core/calendar'
import { BAR_SECONDS, type Session } from '../../core/chartData'
import { formatPrice } from '../../core/format'
import { currencyOf, shortDateTime } from '../../ui/tradeText'

const SESSION: Record<Session, string> = { pre: '프리마켓', regular: '정규장', post: '애프터마켓', closed: '장외' }

const iso = (sec: number) => new Date(sec * 1000).toISOString()
export const localTime = (sec: number) => shortDateTime(iso(sec))
export const shortDate = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`

export const priceText = (price: number, market: CalMarket) => `${market === 'KR' ? '₩' : '$'}${formatPrice(price, currencyOf(market))}`

/** 12/30 02:25–03:05 in local time; `last` is the start of the last bar. */
export function rangeText(first: number, last: number): string {
  const a = localTime(first)
  const b = localTime(last + BAR_SECONDS)
  const [day, time] = b.split(' ')
  return `${a}–${a.startsWith(day + ' ') ? time : b}`
}

/** Where the exchange was: "뉴욕 12/29 12:25 정규장"; KR needs only the session. */
export function exchangeText(sec: number, market: CalMarket, session: Session): string {
  return market === 'KR' ? SESSION[session] : `뉴욕 ${shortDate(tradeDate(iso(sec), market))} ${marketTime(sec, market)} ${SESSION[session]}`
}
