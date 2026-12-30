/** What disappears from the numbers when trades are deleted — pure. */
export interface DeletionInput {
  market: 'KR' | 'US'
  fills: number
  openQty: number
  /** Realized net in the market's own currency. */
  net: number
}

export interface DeletionImpact {
  trades: number
  /** Plans that never got a fill. */
  plansOnly: number
  fills: number
  /** Trades that still hold shares. */
  open: number
  netKRW: number
  netUSD: number
}

export function deletionImpact(items: DeletionInput[]): DeletionImpact {
  const net = (m: 'KR' | 'US') => items.filter((t) => t.market === m).reduce((s, t) => s + t.net, 0)
  return {
    trades: items.length,
    plansOnly: items.filter((t) => t.fills === 0).length,
    fills: items.reduce((s, t) => s + t.fills, 0),
    open: items.filter((t) => t.openQty > 0).length,
    netKRW: net('KR'),
    netUSD: net('US'),
  }
}
