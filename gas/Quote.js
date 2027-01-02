/**
 * Daily quotes for the calculator. The data source lives behind one function,
 * fetchDailyBars_(), so swapping Yahoo for another source touches nothing else.
 *
 * Request:  { action: "getQuote", symbol: "042700" | "CRDO" | "KOSPI", market: "KR" | "US" | "IDX" }
 *   IDX = index or FX series from MARKET_SERIES (KOSPI, KOSDAQ, SPX, NASDAQ, USDKRW).
 * Response: { ok, symbol, name, currency, price, asOf, bars: [{date, open, high, low, close}] }
 * Bars (last ~3 months) are also written to MarketCache so every device gets them by sync.
 */

var QUOTE_RANGE = '3mo'
var QUOTE_MAX_BARS = 70

/** Index and FX series the calendar uses. Key = app name (cached as IDX:<key>), value = Yahoo symbol. */
var MARKET_SERIES = { KOSPI: '^KS11', KOSDAQ: '^KQ11', SPX: '^GSPC', NASDAQ: '^IXIC', USDKRW: 'KRW=X' }
var QUOTE_MARKETS = ['KR', 'US', 'IDX']
var SERIES_HOUR = 7
var SERIES_MINUTE = 30
/** After the KR close (15:30, quotes ~20 min late). */
var KR_CLOSE_HOUR = 16
var KR_CLOSE_MINUTE = 15

var BARS_MAX_DAYS = 800

/**
 * Daily bars for a date window (MFE/MAE of a closed trade), cached in MarketCache.
 * Request: { action: "getBars", symbol, market: "KR" | "US", from: "YYYY-MM-DD", to: "YYYY-MM-DD" }
 * Response: { ok, cacheSymbol, count, bars }
 */
function getBars_(symbol, market, from, to) {
  if (typeof symbol !== 'string' || !symbol.trim()) throw apiError_('bad_request', 'symbol is required.')
  if (market !== 'KR' && market !== 'US') throw apiError_('bad_request', 'market must be KR or US.')
  var re = /^\d{4}-\d{2}-\d{2}$/
  if (!re.test(from || '') || !re.test(to || '') || from > to) throw apiError_('bad_request', 'from/to must be YYYY-MM-DD with from <= to.')
  var p1 = Date.parse(from + 'T00:00:00Z') / 1000 - 86400
  var p2 = Date.parse(to + 'T00:00:00Z') / 1000 + 2 * 86400
  if ((p2 - p1) / 86400 > BARS_MAX_DAYS) throw apiError_('bad_request', 'window is too long (max ' + BARS_MAX_DAYS + ' days).')
  var candidates = yahooSymbols_(symbol.trim().toUpperCase(), market)
  var data = null
  for (var i = 0; i < candidates.length && !data; i++) data = fetchDailyBars_(candidates[i], { period1: p1, period2: p2 })
  if (!data) throw apiError_('quote_not_found', '시세를 찾지 못했습니다: ' + symbol)
  var bars = data.bars
    .filter(function (b) {
      return b.date >= from && b.date <= to
    })
    .map(ohlc_)
  var cacheSymbol = market + ':' + symbol.trim().toUpperCase()
  withLock_(function () {
    cacheBars_(cacheSymbol, bars)
  })
  return { ok: true, cacheSymbol: cacheSymbol, count: bars.length, bars: bars }
}

/** Bar sizes the chartbook pictures use, and the longest window each may ask for. */
var CHART_INTERVALS = { '1d': 800, '5m': 7, '15m': 7, '60m': 30 }

/**
 * Bars with volume for drawing a chart picture (not cached: the picture is what
 * gets kept). Intraday bars exist only for recent sessions (Yahoo keeps 5m for
 * about 60 days); older windows answer quote_not_found.
 * Request: { action: "getChartBars", symbol, market: "KR"|"US", from, to, interval: "1d"|"5m"|"15m"|"60m", extended?: true }
 *   extended = also pre-market and after-hours bars (US 04:00–20:00; there are none for the overnight market).
 * Response: { ok, interval, extended, gmtoffset, bars: [{ t, date, open, high, low, close, volume }] }
 */
function getChartBars_(symbol, market, from, to, interval, extended) {
  if (typeof symbol !== 'string' || !symbol.trim()) throw apiError_('bad_request', 'symbol is required.')
  if (market !== 'KR' && market !== 'US') throw apiError_('bad_request', 'market must be KR or US.')
  if (!CHART_INTERVALS[interval]) throw apiError_('bad_request', 'interval must be 1d, 5m, 15m or 60m.')
  var re = /^\d{4}-\d{2}-\d{2}$/
  if (!re.test(from || '') || !re.test(to || '') || from > to) throw apiError_('bad_request', 'from/to must be YYYY-MM-DD with from <= to.')
  var p1 = Date.parse(from + 'T00:00:00Z') / 1000 - 86400
  var p2 = Date.parse(to + 'T00:00:00Z') / 1000 + 2 * 86400
  if ((p2 - p1) / 86400 > CHART_INTERVALS[interval] + 3) throw apiError_('bad_request', 'window is too long for ' + interval + '.')
  var withExtended = extended === true && interval !== '1d'
  var candidates = yahooSymbols_(symbol.trim().toUpperCase(), market)
  var data = null
  for (var i = 0; i < candidates.length && !data; i++) data = fetchDailyBars_(candidates[i], { period1: p1, period2: p2 }, interval, withExtended)
  var bars = data
    ? data.bars.filter(function (b) {
        return b.date >= from && b.date <= to
      })
    : []
  if (!bars.length) throw apiError_('quote_not_found', interval === '1d' ? '시세를 찾지 못했습니다: ' + symbol : '이 날짜의 분봉이 없습니다 (Yahoo는 분봉을 약 60일만 보관): ' + symbol + ' ' + from)
  return { ok: true, interval: interval, extended: withExtended, gmtoffset: data.gmtoffset, bars: bars }
}

function getQuote_(symbol, market, range) {
  if (typeof symbol !== 'string' || !symbol.trim()) throw apiError_('bad_request', 'symbol is required.')
  if (QUOTE_MARKETS.indexOf(market) < 0) throw apiError_('bad_request', 'market must be KR, US or IDX.')
  var candidates = yahooSymbols_(symbol.trim().toUpperCase(), market)
  var data = null
  for (var i = 0; i < candidates.length && !data; i++) data = fetchDailyBars_(candidates[i], range || QUOTE_RANGE)
  if (!data) throw apiError_('quote_not_found', '시세를 찾지 못했습니다: ' + symbol + (market === 'KR' ? ' (KR은 6자리 종목코드로 입력)' : ''))

  var bars = (range ? data.bars : data.bars.slice(-QUOTE_MAX_BARS)).map(ohlc_)
  var cacheSymbol = market + ':' + symbol.trim().toUpperCase()
  withLock_(function () {
    cacheBars_(cacheSymbol, bars)
  })
  var last = bars[bars.length - 1]
  return {
    ok: true,
    symbol: data.symbol,
    cacheSymbol: cacheSymbol,
    name: data.name,
    currency: data.currency,
    price: data.price != null ? data.price : last ? last.close : null,
    asOf: last ? last.date : null,
    bars: bars,
  }
}

/** KR codes are tried on KOSPI (.KS) first, then KOSDAQ (.KQ). */
function yahooSymbols_(symbol, market) {
  if (market === 'IDX') return MARKET_SERIES[symbol] ? [MARKET_SERIES[symbol]] : []
  if (market === 'US') return [symbol]
  if (/\.(KS|KQ)$/.test(symbol)) return [symbol]
  if (!/^[0-9A-Z]{6}$/.test(symbol)) return []
  return [symbol + '.KS', symbol + '.KQ']
}

/**
 * The only function that knows about the data source.
 * @return {{symbol, name, currency, price, bars: Array<{date, open, high, low, close}>} | null}
 *   null when the source has no such symbol; throws quote_failed when the source is unreachable.
 */
/** @param {string|{period1: number, period2: number}=} range a Yahoo range ('3mo') or an epoch-second window. */
function fetchDailyBars_(yahooSymbol, range, interval, extended) {
  var span = range && typeof range === 'object' ? 'period1=' + Math.floor(range.period1) + '&period2=' + Math.floor(range.period2) : 'range=' + (range || QUOTE_RANGE)
  var url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(yahooSymbol) + '?' + span + '&interval=' + (interval || '1d') + (extended ? '&includePrePost=true' : '')
  var res
  try {
    res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: { 'User-Agent': 'Mozilla/5.0' } })
  } catch (e) {
    throw apiError_('quote_failed', '시세 서버에 연결하지 못했습니다.')
  }
  var code = res.getResponseCode()
  if (code === 404) return null
  if (code !== 200) throw apiError_('quote_failed', '시세 서버 오류 (HTTP ' + code + ')')
  var body
  try {
    body = JSON.parse(res.getContentText())
  } catch (e) {
    throw apiError_('quote_failed', '시세 응답을 읽지 못했습니다.')
  }
  var result = body && body.chart && body.chart.result && body.chart.result[0]
  if (!result || !result.timestamp || !result.indicators || !result.indicators.quote) return null
  var q = result.indicators.quote[0]
  var meta = result.meta || {}
  var offsetSec = meta.gmtoffset || 0
  var bars = []
  result.timestamp.forEach(function (t, i) {
    if (q.close[i] == null) return
    bars.push({
      // Exchange-local calendar date of the bar.
      date: new Date((t + offsetSec) * 1000).toISOString().slice(0, 10),
      open: round_(q.open[i]),
      high: round_(q.high[i]),
      low: round_(q.low[i]),
      close: round_(q.close[i]),
      // Bar start (epoch seconds) and volume: used by chart pictures, not stored in MarketCache.
      t: t,
      volume: q.volume && typeof q.volume[i] === 'number' ? q.volume[i] : null,
    })
  })
  if (!bars.length) return null
  return {
    gmtoffset: offsetSec,
    symbol: yahooSymbol,
    name: meta.longName || meta.shortName || null,
    currency: meta.currency || null,
    price: typeof meta.regularMarketPrice === 'number' ? round_(meta.regularMarketPrice) : null,
    bars: bars,
  }
}

/** Daily bar as getQuote/getBars have always answered it (date + OHLC). */
function ohlc_(b) {
  return { date: b.date, open: b.open, high: b.high, low: b.low, close: b.close }
}

function round_(v) {
  return typeof v === 'number' ? Math.round(v * 10000) / 10000 : null
}

/** Upserts bars into MarketCache with deterministic ids so repeated lookups never duplicate. */
function cacheBars_(cacheSymbol, bars) {
  // Under the script lock like every other sheet write: two writers appending at
  // once would overwrite each other's rows, and pullAll must not see a half-written sheet.
  return withLock_(function () {
    cacheBarsLocked_(cacheSymbol, bars)
  })
}

function cacheBarsLocked_(cacheSymbol, bars) {
  var ss = getSpreadsheet_()
  var table = openTable_(ss, 'MarketCache')
  var now = nowIso_()
  var rows = bars.map(function (b) {
    return validateRow('MarketCache', {
      id: cacheSymbol + '|' + b.date,
      created_at: now,
      updated_at: now,
      symbol: cacheSymbol,
      date: b.date,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
    }).row
  })
  var existing = {}
  Object.keys(table.index).forEach(function (id) {
    existing[id] = rowAt_(table, id)
  })
  // The server owns these rows, so it writes them directly instead of going
  // through last-write-wins: a revised bar must land even when two lookups
  // share a millisecond. Unchanged bars (same OHLC) are left alone so they do
  // not re-sync to every device.
  var plan = { inserts: [], updates: [], unchanged: [], conflicts: [] }
  rows.forEach(function (r) {
    var cur = existing[r.id]
    if (!cur) {
      r.synced_at = now
      plan.inserts.push(r)
    } else if (cur.open !== r.open || cur.high !== r.high || cur.low !== r.low || cur.close !== r.close) {
      var bumped = Math.max(Date.parse(now), Date.parse(cur.updated_at) + 1)
      r.created_at = cur.created_at
      r.updated_at = new Date(bumped).toISOString()
      r.synced_at = r.updated_at
      plan.updates.push(r)
    }
  })
  applyPlan_(table, plan)
}

/**
 * Trigger target: refreshes every MARKET_SERIES entry into MarketCache, so the
 * calendar has index moves and USD/KRW even on days the app was not opened.
 * One failing series does not stop the others.
 * @param {string=} range Yahoo range, e.g. '1y' for the first fill.
 */
function refreshMarketSeries(range) {
  var done = []
  var failed = []
  Object.keys(MARKET_SERIES).forEach(function (key) {
    try {
      getQuote_(key, 'IDX', typeof range === 'string' ? range : '1mo')
      done.push(key)
    } catch (e) {
      failed.push(key + ': ' + (e && e.message))
    }
  })
  // The same morning run covers both markets' last close.
  var held = refreshHoldings()
  Logger.log('시장 시세 갱신: ' + done.join(', ') + (failed.length ? ' / 실패: ' + failed.join('; ') : ''))
  return { done: done, failed: failed, holdings: held }
}

/**
 * Refreshes the daily bars of every open position, so the app shows unrealized
 * P&L at the last close on all devices. One failing symbol does not stop the others.
 * @param {string=} market only this market ('KR' | 'US').
 */
function refreshHoldings(market) {
  var only = market === 'KR' || market === 'US' ? market : null
  var table = openTable_(getSpreadsheet_(), 'Positions')
  var seen = {}
  var out = { done: [], failed: [] }
  table.rows.forEach(function (p) {
    var ticker = String(p.ticker || '').trim().toUpperCase()
    var key = p.market + ':' + ticker
    if (p.deleted === true || p.status !== 'open' || !ticker || seen[key] || (only && p.market !== only)) return
    seen[key] = true
    try {
      getQuote_(ticker, p.market)
      out.done.push(key)
    } catch (e) {
      out.failed.push(key + ': ' + (e && e.message))
    }
  })
  Logger.log('보유 종목 시세 갱신: ' + (out.done.join(', ') || '없음') + (out.failed.length ? ' / 실패: ' + out.failed.join('; ') : ''))
  return out
}

/** Trigger target: KR positions right after the KR close. */
function refreshKrClose() {
  return refreshHoldings('KR')
}

/**
 * Run once from the editor. Fills the last year of index/FX bars now, then
 * refreshes them and the open positions every morning around 07:30 Asia/Seoul
 * (after the US close), and KR positions again around 16:15 (after the KR close).
 * Safe to run again: there is always exactly one trigger of each.
 */
function installMarketTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['refreshMarketSeries', 'refreshKrClose'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t)
  })
  ScriptApp.newTrigger('refreshMarketSeries').timeBased().everyDays(1).atHour(SERIES_HOUR).nearMinute(SERIES_MINUTE).create()
  ScriptApp.newTrigger('refreshKrClose').timeBased().everyDays(1).atHour(KR_CLOSE_HOUR).nearMinute(KR_CLOSE_MINUTE).create()
  refreshMarketSeries('1y')
  Logger.log('매일 ' + SERIES_HOUR + '시 ' + SERIES_MINUTE + '분 무렵 지수·환율·보유 종목, ' + KR_CLOSE_HOUR + '시 ' + KR_CLOSE_MINUTE + '분 무렵 한국 보유 종목 갱신이 예약됐습니다.')
}
