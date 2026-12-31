import type { BuyRule } from '../../core/buyChecks'
import { BUY_RULE_ENTITIES, buyRulesFor } from '../../data/setups'
import { useRepoQuery } from '../../ui/useRepoQuery'

/** The setup's rules asked right before buying; undefined while loading. */
export function useBuyRules(setup: string): BuyRule[] | undefined {
  return useRepoQuery((r) => buyRulesFor(r, setup), [setup], { on: BUY_RULE_ENTITIES })
}
