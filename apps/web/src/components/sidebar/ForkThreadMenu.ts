import { AuthSourceControlWriteScope } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";

import { useForkThread } from "../../hooks/useForkThread";
import { readProjects } from "../../state/entities";
import { readEnvironmentScope } from "../../state/session";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  buildSidebarThreadMenuItems,
  type SidebarThreadMenuState,
} from "../threadActionMenu.logic";
import type { MessageResolver } from "../../i18n/messages";

// D3 fork additions to upstream's sidebar thread menu: fork a thread.

const projectOf = (thread: EnvironmentThreadShell) =>
  readProjects().find(
    (candidate) =>
      candidate.environmentId === thread.environmentId && candidate.id === thread.projectId,
  );

export function useForkThreadMenu() {
  const m = useMessages();
  const forkThread = useForkThread();

  const failure = (title: string, message: string) =>
    toastManager.add(stackedThreadToast({ type: "error", title, description: message }));

  const worktreeBaseBranchOf = (thread: EnvironmentThreadShell) =>
    readEnvironmentScope(thread.environmentId, AuthSourceControlWriteScope)
      ? (thread.branch ?? null)
      : null;

  /** Upstream's sidebar thread menu plus fork items. */
  const buildThreadMenuItems = (
    thread: EnvironmentThreadShell,
    state: SidebarThreadMenuState,
    resolve: MessageResolver,
  ) =>
    buildSidebarThreadMenuItems(
      {
        ...state,
        fork: {
          canFork: thread.latestRun !== null,
          worktreeBaseBranch: worktreeBaseBranchOf(thread),
        },
      },
      resolve,
    );

  /** Runs the actions above; false leaves the click to the sidebar. */
  const run = (action: string, thread: EnvironmentThreadShell) => {
    const project = projectOf(thread);
    if (action === "fork-here" || action === "fork-in-worktree") {
      const worktreeBaseBranch = worktreeBaseBranchOf(thread);
      void forkThread({
        environmentId: thread.environmentId,
        sourceThreadId: thread.id,
        title: m(msg`${{ title: thread.title }} fork`),
        projectCwd: project?.workspaceRoot,
        ...(action === "fork-in-worktree" && worktreeBaseBranch
          ? { newWorktree: { baseBranch: worktreeBaseBranch } }
          : {}),
        reportError: (message) =>
          failure(
            m(msg("Failed to fork thread")),
            message ?? m(msg("Could not fork this thread.")),
          ),
      });
      return true;
    }
    return false;
  };

  return { buildThreadMenuItems, run };
}
