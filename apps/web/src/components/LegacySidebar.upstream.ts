// Every upstream sidebar helper the fork tree sidebar uses. Upstream reshapes these on most
// merges; keeping the coupling here makes the breakage show up in one small file.
import { useAtomValue } from "@effect/atom-react";
import type { ScopedProjectRef } from "@t3tools/contracts";

import { sortLogicalProjectsByRanks, useProjectSortRanks } from "../hooks/useSidebarProjectGroups";
import { environmentThreadShells } from "../state/threads";
import type { SidebarRouteReveal } from "./sidebar/routeReveal";

export {
  deleteSelectedThreadEntries,
  isSidebarNestedLinkClick,
  isTrailingDoubleClick,
  orderItemsByPreferredIds,
  resolveAdjacentThreadId,
  resolveThreadLastVisitedAt,
  resolveThreadStatusPill,
  useSidebarRowSubscriptionLease,
  useSnoozeWakeClock,
  useThreadJumpHintsVisible,
  type ThreadStatusPill,
} from "./Sidebar.logic";
export { sortLogicalProjectsByRanks, useProjectSortRanks };
export { useQuietThreadShells as useThreadShells } from "../state/entities";

/** Upstream dropped this hook; the atom still backs it. */
export function useThreadShellsForProjectRefs(refs: ReadonlyArray<ScopedProjectRef>) {
  return useAtomValue(environmentThreadShells.threadShellsForProjectRefsAtom(refs));
}

export { SidebarChromeFooter, SidebarChromeHeader } from "./sidebar/SidebarChrome";
export type { SidebarRouteReveal } from "./sidebar/routeReveal";

// Upstream made these private to its row-ref reveal; the tree sidebar still reveals by query.
export function pendingSidebarRouteReveal(
  reveal: SidebarRouteReveal,
  routeKey: string | null,
): string | null {
  if (routeKey === null) return null;
  if (reveal.observedKey !== routeKey) {
    reveal.observedKey = routeKey;
    reveal.pendingKey = routeKey;
    reveal.pendingInPlace = false;
  }
  return reveal.pendingKey;
}

export function completeSidebarRouteReveal(reveal: SidebarRouteReveal): void {
  reveal.pendingKey = null;
}
