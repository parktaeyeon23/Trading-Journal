/**
 * Open positions valued at the latest daily close in MarketCache, and the
 * once-a-session fetch that keeps those closes current. The server refreshes
 * them on a schedule too; the app only asks for what has not arrived by sync.
 */
import { tradeDate } from '../core/calendar'
import { lastPrice, needsQuote, unrealized, type LastPrice, type Unrealized } from '../core/holdings'
import { compareFills, entrySide } from '../core/pnl'
import { sameShareUnits } from '../core/risk'
import { BackendError, type QuoteMarket } from './backend'
import { cacheSymbolOf } from './barBackfill'
import { FX_SYMBOL } from './queries'
import { cachedRead } from './readCache'
import type { LocalRepo } from './repo'
import { loadAllTrades, TRADE_ENTITIES, type TradeBundle } from './trades'

/** Per symbol: when this device last got an answer for it. Kept on the device. */
export const META_ASKED = 'quotes_asked'
export const HOLDING_ENTITIES = [...TRADE_ENTITIES, 'MarketCache'] as const

export interface Holding {
  trade: TradeBundle
  price: LastPrice | null
  /** null when there is no price yet, or the price is in another share count (units). */
  now: Unrealized | null
  /** The cached bars are in another share count than the fills (bonus issue, split): convert first. */
  units: boolean
}

export interface Holdings {
  list: Holding[]
  byId: Map<string, Holding>
  /** date → KRW per 1 USD */
  usdkrw: Record<string, number>
}

export function loadHoldings(repo: LocalRepo): Promise<Holdings> {
  return cachedRead(repo, 'holdings', HOLDING_ENTITIES, readHoldings)
}

const isOpen = (t: TradeBundle) => t.summary.pnl.openQty > 0 && t.position.status === 'open'

async function readHoldings(repo: LocalRepo): Promise<Holdings> {
  const asked = (await repo.getMeta<Record<string, number>>(META_ASKED)) ?? {}
  const list = await Promise.all((await loadAllTrades(repo)).filter(isOpen).map((t) => valueOf(repo, t, asked)))
  const usdkrw: Record<string, number> = {}
  if (list.length) for (const b of await repo.listSymbol(FX_SYMBOL)) if (typeof b.close === 'number') usdkrw[b.date] = b.close
  return { list, byId: new Map(list.map((h) => [h.trade.position.id, h])), usdkrw }
}

async function valueOf(repo: LocalRepo, trade: TradeBundle, asked: Record<string, number>): Promise<Holding> {
  const { market, direction } = trade.position
  const symbol = cacheSymbolOf(trade)
  const bars = await repo.listSymbol(symbol)
  const side = entrySide(direction)
  const first = trade.fills.filter((f) => f.side === side).sort(compareFills)[0]
  const day = first && tradeDate(first.ts, market)
  // Bars from before the entry say nothing about the position.
  const price = lastPrice(bars.filter((b) => !day || b.date >= day), market, asked[symbol])
  const units = !!first && !sameShareUnits(first.price, bars.find((b) => b.date === day))
  const { openQty, avgCost, openFees } = trade.summary.pnl
  return { trade, price, units, now: price && !units ? unrealized({ direction, openQty, avgCost, openFees, oneR: trade.summary.oneR }, price.price) : null }
}

export interface QuoteRun {
  fetched: number
  /** Tickers the quote source does not know. */
  unknown: string[]
  /** Stopped early: no backend, offline, or the backend is struggling. */
  stopped: string | null
}

/** Fetches the missing closes of open positions, one symbol at a time. `force` asks for every open symbol now. */
export async function refreshHoldings(
  repo: LocalRepo,
  getQuote: (symbol: string, market: QuoteMarket) => Promise<unknown>,
  opts: { force?: boolean; now?: () => number } = {},
): Promise<QuoteRun> {
  const now = opts.now ?? Date.now
  const res: QuoteRun = { fetched: 0, unknown: [], stopped: null }
  const { list } = await loadHoldings(repo)
  const done = new Set<string>()
  for (const h of list) {
    const { market, ticker } = h.trade.position
    const symbol = cacheSymbolOf(h.trade)
    if (done.has(symbol)) continue
    done.add(symbol)
    const asked = (await repo.getMeta<Record<string, number>>(META_ASKED)) ?? {}
    if (!opts.force && !needsQuote(market, h.price, asked[symbol] ?? 0, now())) continue
    try {
      await getQuote(ticker.trim().toUpperCase(), market)
      res.fetched++
    } catch (e) {
      const err = e instanceof BackendError ? e : new BackendError('internal', String(e))
      if (err.code !== 'quote_not_found' && err.code !== 'bad_request') return { ...res, stopped: err.message }
      res.unknown.push(ticker)
    }
    await repo.setMeta(META_ASKED, { ...asked, [symbol]: now() })
  }
  return res
}
