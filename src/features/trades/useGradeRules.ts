import type { GradeRule } from '../../core/setupGrade'
import { BUY_RULE_ENTITIES, gradeRulesFor } from '../../data/setups'
import { useRepoQuery } from '../../ui/useRepoQuery'

/** The setup's 등급 list; undefined while loading. */
export function useGradeRules(setup: string): GradeRule[] | undefined {
  return useRepoQuery((r) => gradeRulesFor(r, setup), [setup], { on: BUY_RULE_ENTITIES })
}
