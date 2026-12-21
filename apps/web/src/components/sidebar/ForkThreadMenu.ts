import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  type ContextMenuItem,
} from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";

import { useForkThread } from "../../hooks/useForkThread";
import { readProjects } from "../../state/entities";
import { readEnvironmentScope } from "../../state/session";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  buildSidebarThreadMenuItems,
  type SidebarThreadMenuState,
  type ThreadActionMenuId,
} from "../threadActionMenu.logic";
import type { MessageResolver } from "../../i18n/messages";
import type { useProjectThreadFolders } from "./ProjectThreadFolders";

// D3 fork additions to upstream's sidebar thread menu: fork a thread, and file it in a folder.

type ThreadFolderActions = Pick<ReturnType<typeof useProjectThreadFolders>, "run">;

const projectOf = (thread: EnvironmentThreadShell) =>
  readProjects().find(
    (candidate) =>
      candidate.environmentId === thread.environmentId && candidate.id === thread.projectId,
  );

export function useForkThreadMenu(folders: ThreadFolderActions) {
  const m = useMessages();
  const forkThread = useForkThread();

  const failure = (title: string, message: string) =>
    toastManager.add(stackedThreadToast({ type: "error", title, description: message }));

  const worktreeBaseBranchOf = (thread: EnvironmentThreadShell) =>
    readEnvironmentScope(thread.environmentId, AuthSourceControlWriteScope)
      ? (thread.branch ?? null)
      : null;

  /** Upstream's sidebar thread menu plus fork items, and Move to folder ahead of the last group. */
  const buildThreadMenuItems = (
    thread: EnvironmentThreadShell,
    state: SidebarThreadMenuState,
    resolve: MessageResolver,
  ) => {
    const items = buildSidebarThreadMenuItems(
      {
        ...state,
        fork: {
          canFork: thread.latestRun !== null,
          worktreeBaseBranch: worktreeBaseBranchOf(thread),
        },
      },
      resolve,
    );
    const threadFolders = projectOf(thread)?.threadFolders;
    if (!threadFolders?.length) return items;
    const folderItem: ContextMenuItem<ThreadActionMenuId> = {
      id: "move-to-folder",
      label: m(msg("Move to folder")),
      disabled: !readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope),
      children: [
        { id: "move-to-project-root", label: m(msg("Project root")) },
        ...threadFolders.map((folder) => ({
          id: `folder:${folder.id}` as const,
          label: folder.name,
        })),
      ],
    };
    const at = items.findIndex((item) => item.id === "archive" || item.id === "delete");
    return at === -1
      ? [...items, folderItem]
      : [...items.slice(0, at), folderItem, ...items.slice(at)];
  };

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
    if (action === "move-to-project-root" || action.startsWith("folder:")) {
      void folders.run(
        { environmentId: thread.environmentId, id: thread.projectId },
        {
          type: "move",
          folderId: action === "move-to-project-root" ? null : action.slice("folder:".length),
          threadId: thread.id,
        },
      );
      return true;
    }
    return false;
  };

  return { buildThreadMenuItems, run };
}
