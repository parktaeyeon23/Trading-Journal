/**
 * Header-based access to entity sheets. Never depends on column order:
 * every read maps by the header row, every write builds rows from it.
 */

function getSpreadsheet_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID')
  if (!id) throw apiError_('not_setup', 'Run setupSheets() first.')
  return SpreadsheetApp.openById(id)
}

/**
 * Loads one entity sheet into memory.
 * @return {{ entity, sheet, headers: string[], raw: any[][], rows: Object[], index: Object<string, number> }}
 *   rows are API-shaped objects (blank rows skipped); index maps id → 0-based position in raw.
 */
function openTable_(ss, entity) {
  var sheet = ss.getSheetByName(entity)
  if (!sheet) throw apiError_('not_setup', 'Missing sheet ' + entity + '. Run setupSheets().')
  var values = sheet.getDataRange().getValues()
  var headers = (values[0] || []).map(String)
  var fields = fieldsOf(entity)
  // raw keeps blank rows so raw[i] is always sheet row i + 2.
  var raw = values.slice(1)
  var rows = []
  var index = {}
  raw.forEach(function (r, i) {
    var blank = !r.some(function (c) {
      return c !== '' && c !== null
    })
    if (blank) return
    var obj = {}
    headers.forEach(function (h, c) {
      if (fields[h]) obj[h] = fromCell(fields[h], r[c])
    })
    rows.push(obj)
    if (obj.id) index[obj.id] = i
  })
  return { entity: entity, sheet: sheet, headers: headers, raw: raw, rows: rows, index: index }
}

function toCellValue_(v) {
  if (v === null || v === undefined) return ''
  return v
}

/**
 * Applies a planUpsert() result to the sheet in as few range writes as possible:
 * neighbouring updated rows go out as one block, and when updates are scattered
 * widely (a restore) the whole span is rewritten at once from the in-memory copy.
 */
function applyPlan_(table, plan) {
  var width = table.headers.length
  if (plan.updates.length) {
    var byRow = {}
    plan.updates.forEach(function (row) {
      var i = table.index[row.id]
      var next = (byRow[i] || table.raw[i]).slice()
      table.headers.forEach(function (h, c) {
        if (Object.prototype.hasOwnProperty.call(row, h)) next[c] = toCellValue_(row[h])
      })
      byRow[i] = next
    })
    var idx = Object.keys(byRow)
      .map(Number)
      .sort(function (a, b) {
        return a - b
      })
    var runs = []
    idx.forEach(function (i) {
      var last = runs[runs.length - 1]
      if (last && i === last.end + 1) last.end = i
      else runs.push({ start: i, end: i })
    })
    if (runs.length > MAX_UPDATE_RUNS) runs = [{ start: idx[0], end: idx[idx.length - 1] }]
    runs.forEach(function (run) {
      var block = []
      for (var i = run.start; i <= run.end; i++) {
        var r = byRow[i] || table.raw[i]
        table.raw[i] = r
        block.push(r)
      }
      table.sheet.getRange(run.start + 2, 1, block.length, width).setValues(block)
    })
  }
  if (plan.inserts.length) {
    var block = plan.inserts.map(function (row) {
      return table.headers.map(function (h) {
        return toCellValue_(row[h])
      })
    })
    var start = table.raw.length + 2
    table.sheet.getRange(start, 1, block.length, width).setValues(block)
  }
  if (plan.updates.length || plan.inserts.length) markChanged_(table.entity)
}

/** Separate range writes allowed before an update falls back to one span write. */
var MAX_UPDATE_RUNS = 20

// ---------- change stamps ----------
// Script property "changed:<Entity>" = when that sheet was last written. pullAll
// skips sheets not written since the client's checkpoint instead of reading them.
// Writes and pulls both run under the script lock, so a stamp is never behind a row.

var CHANGED_PREFIX_ = 'changed:'

function markChanged_(entity) {
  PropertiesService.getScriptProperties().setProperty(CHANGED_PREFIX_ + entity, nowIso_())
}

/** @return {Object<string, string>} entity -> last write time, for sheets that have a stamp. */
function changeStamps_() {
  var all = PropertiesService.getScriptProperties().getProperties()
  var out = {}
  Object.keys(all).forEach(function (k) {
    if (k.indexOf(CHANGED_PREFIX_) === 0) out[k.slice(CHANGED_PREFIX_.length)] = all[k]
  })
  return out
}
