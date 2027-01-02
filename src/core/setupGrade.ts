/**
 * 셋업 등급 (A+ … C): how many boxes of the setup's short list are ticked before
 * buying. Separate from the execution grade, which is about keeping rules. Pure.
 */
import type { RuleMetaMap } from './buyChecks'

export type SetupGrade = 'A+' | 'A' | 'B' | 'C'
export const SETUP_GRADES: SetupGrade[] = ['A+', 'A', 'B', 'C']

export interface GradeRule {
  id: string
  /** The word before the colon ("주도주"); empty when the text has none. */
  name: string
  text: string
  /** ★ What makes it this setup at all. Missing it, the grade stops at B. */
  key: boolean
}

export interface SetupCheck {
  setup: string | null
  items: Record<string, boolean>
  grade: SetupGrade | null
  /** When the first buy was saved and the grade fixed; null while it is still a plan. */
  at: string | null
}

export function gradeRules(rules: { id: string; text: string }[], meta: RuleMetaMap): GradeRule[] {
  return rules
    .filter((r) => meta[r.id]?.grade)
    .sort((a, b) => (meta[a.id].sort ?? 99) - (meta[b.id].sort ?? 99) || (a.id < b.id ? -1 : 1))
    .map((r) => ({ id: r.id, ...splitName(r.text), key: !!meta[r.id].must }))
}

/** "주도주: 상대강도 상위" → name and the rest. */
export function splitName(text: string): { name: string; text: string } {
  const m = /^([^:：]{1,8})[:：]\s*(.+)$/.exec(text.trim())
  return m ? { name: m[1].trim(), text: m[2].trim() } : { name: '', text: text.trim() }
}

export interface SetupGradeResult {
  /** null until something is ticked: an untouched list is no answer, not a C. */
  grade: SetupGrade | null
  met: number
  total: number
  /** The ★ item that held the grade down to B. */
  cappedBy: GradeRule | null
}

/** All → A+, one short → A, two short → B, else C. Without the ★ item at most B. */
export function gradeSetup(rules: GradeRule[], ticked: Record<string, boolean>): SetupGradeResult {
  const total = rules.length
  const met = rules.filter((r) => ticked[r.id]).length
  if (!met) return { grade: null, met, total, cappedBy: null }
  const grade = SETUP_GRADES[Math.min(total - met, SETUP_GRADES.length - 1)]
  const missingKey = rules.find((r) => r.key && !ticked[r.id])
  return missingKey && grade === 'A' ? { grade: 'B', met, total, cappedBy: missingKey } : { grade, met, total, cappedBy: null }
}

/** Reads the saved answers out of a plan's pre_condition. */
export function readSetupCheck(preCondition: unknown): SetupCheck | null {
  const c = (preCondition as { setup_check?: unknown } | null | undefined)?.setup_check as Partial<SetupCheck> | undefined
  if (!c || typeof c !== 'object' || !c.items || typeof c.items !== 'object') return null
  return { setup: c.setup ?? null, items: c.items, grade: SETUP_GRADES.includes(c.grade as SetupGrade) ? (c.grade as SetupGrade) : null, at: c.at ?? null }
}

/** The saved grade, unless the trade was moved to another setup since: it was judged by that list. */
export function setupCheckFor(preCondition: unknown, setup: string | null | undefined): SetupCheck | null {
  const c = readSetupCheck(preCondition)
  return c && c.setup === (setup ?? null) ? c : null
}

/** What to save for the rules on screen; null when nothing was ticked. */
export function setupCheckOf(setup: string, rules: GradeRule[], ticked: Record<string, boolean>, at: string | null): SetupCheck | null {
  const { grade } = gradeSetup(rules, ticked)
  if (!grade) return null
  return { setup, items: Object.fromEntries(rules.map((r) => [r.id, ticked[r.id] === true])), grade, at }
}
