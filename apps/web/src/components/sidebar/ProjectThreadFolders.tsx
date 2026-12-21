import { T, useGT, Var } from "gt-react";
import { ChevronRightIcon, FolderIcon, MoreHorizontalIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { create } from "zustand";
import {
  AuthOrchestrationOperateScope,
  type ContextMenuItem,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
  type ProjectThreadFolder,
  type ProjectThreadFolderOperation,
} from "@t3tools/contracts";
import { scopedProjectKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { Project } from "../../types";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { projectEnvironment } from "../../state/projects";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { ensureLocalApi } from "../../localApi";
import { cn, randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { toastManager } from "../ui/toast";

interface SidebarThreadFolder {
  key: string;
  project: Project;
  folder: ProjectThreadFolder;
}

// Shared with keyboard navigation; collapse state stays local to this client.
export const useThreadFolderExpansion = create<{
  collapsed: ReadonlySet<string>;
  setExpanded: (key: string, expanded: boolean) => void;
}>((set) => ({
  collapsed: new Set(),
  setExpanded: (key, expanded) =>
    set((state) => {
      if (state.collapsed.has(key) === !expanded) return state;
      const collapsed = new Set(state.collapsed);
      if (expanded) collapsed.delete(key);
      else collapsed.add(key);
      return { collapsed };
    }),
}));

export function buildSidebarThreadFolders(projects: readonly Project[]) {
  const folders = projects.flatMap((project) =>
    (project.threadFolders ?? []).map((folder) => ({
      key: JSON.stringify([
        scopedProjectKey({ environmentId: project.environmentId, projectId: project.id }),
        folder.id,
      ]),
      project,
      folder,
    })),
  );
  const folderByThreadKey = new Map(
    folders.flatMap((entry) =>
      entry.folder.threadIds.map(
        (threadId) =>
          [
            scopedThreadKey({ environmentId: entry.project.environmentId, threadId }),
            entry.key,
          ] as const,
      ),
    ),
  );
  return { folders, folderByThreadKey };
}

export function useProjectThreadFolders() {
  const gt = useGT();
  const update = useOrchestrationCommand(projectEnvironment.update, { reportFailure: false });
  const [editor, setEditor] = useState<{ project: Project; folder?: ProjectThreadFolder } | null>(
    null,
  );
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const run = async (
    project: Pick<Project, "environmentId" | "id">,
    operation: ProjectThreadFolderOperation,
  ) => {
    const result = await update({
      environmentId: project.environmentId,
      input: { projectId: project.id, threadFolderOperation: operation },
    });
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`Could not update folder`,
        description: error instanceof Error ? error.message : gt`Please try again.`,
      });
    }
    return false;
  };
  const edit = (project: Project, folder?: ProjectThreadFolder) => {
    setName(folder?.name ?? "");
    setEditor({ project, ...(folder ? { folder } : {}) });
  };
  const save = async () => {
    if (!editor || saving || !name.trim()) return;
    setSaving(true);
    // React Compiler cannot compile try/finally yet, so cleanup rides on the promise.
    const saved = await run(
      editor.project,
      editor.folder
        ? { type: "rename", id: editor.folder.id, name: name.trim() }
        : { type: "create", id: randomUUID(), name: name.trim() },
    ).finally(() => setSaving(false));
    if (saved) setEditor(null);
  };
  const newFolderPrefix = "new-thread-folder:";
  const projectMenuItems = (
    members: readonly SidebarProjectGroupMember[],
  ): ContextMenuItem<string>[] => {
    const item = (member: SidebarProjectGroupMember, label: string): ContextMenuItem<string> => ({
      id: `${newFolderPrefix}${member.physicalProjectKey}`,
      label,
      disabled:
        member.threadFolders === undefined ||
        !readEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope),
    });
    const [only] = members;
    if (members.length === 1 && only) return [item(only, gt`New folder`)];
    return [
      {
        id: "new-thread-folder:submenu",
        label: gt`New folder`,
        children: members.map((member) =>
          item(member, member.environmentLabel ?? member.workspaceRoot),
        ),
      },
    ];
  };
  const runProjectMenuItem = (members: readonly SidebarProjectGroupMember[], id: string) => {
    if (!id.startsWith(newFolderPrefix)) return false;
    const member = members.find(
      (candidate) => candidate.physicalProjectKey === id.slice(newFolderPrefix.length),
    );
    if (member) edit(member);
    return true;
  };
  const collapsed = useThreadFolderExpansion((state) => state.collapsed);
  const setExpanded = useThreadFolderExpansion((state) => state.setExpanded);
  return {
    collapsed,
    setExpanded,
    run,
    edit,
    projectMenuItems,
    runProjectMenuItem,
    dialog: (
      <Dialog
        open={editor !== null}
        onOpenChange={(open) => {
          if (!open && !saving) setEditor(null);
        }}
      >
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{editor?.folder ? gt`Rename folder` : gt`New folder`}</DialogTitle>
            <DialogDescription>
              <T>
                Organize threads in <Var>{editor?.project.title}</Var>.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Input
              autoFocus
              aria-label={gt`Folder name`}
              maxLength={100}
              value={name}
              disabled={saving}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void save();
                }
              }}
            />
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setEditor(null)}>
              <T>Cancel</T>
            </Button>
            <Button disabled={saving || !name.trim()} onClick={() => void save()}>
              <T>Save</T>
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    ),
  };
}

type ListedThread = { readonly environmentId: EnvironmentId; readonly id: ThreadId };
const listedThreadKey = (thread: ListedThread) =>
  scopedThreadKey({ environmentId: thread.environmentId, threadId: thread.id });

/**
 * Lists a project folder's filed threads first, in folder order, so they are never cut off by
 * the preview limit and the keyboard order matches the rows `renderProjectFolderThreads` draws.
 */
export function foldersFirst<T extends ListedThread>(
  group: { readonly memberProjects: readonly Project[] },
  threads: readonly T[],
) {
  const { folders, folderByThreadKey } = buildSidebarThreadFolders(group.memberProjects);
  if (folders.length === 0) return { threads, filedCount: 0 };
  const order = new Map(folders.map((entry, index) => [entry.key, index]));
  const folderIndex = (thread: T) => order.get(folderByThreadKey.get(listedThreadKey(thread))!);
  const filed = threads
    .filter((thread) => folderIndex(thread) !== undefined)
    .toSorted((a, b) => folderIndex(a)! - folderIndex(b)!);
  if (filed.length === 0) return { threads, filedCount: 0 };
  const unfiled = threads.filter((thread) => folderIndex(thread) === undefined);
  return { threads: [...filed, ...unfiled], filedCount: filed.length };
}

/** A project folder's thread rows, with its thread folders as headers above the unfiled rows. */
export function renderProjectFolderThreads<T extends ListedThread>(input: {
  group: { readonly memberProjects: readonly Project[] };
  threads: readonly T[];
  collapsed: boolean;
  folderRow: string;
  openThreadKey: string | null;
  actions: ReturnType<typeof useProjectThreadFolders>;
  renderThread: (thread: T, parentRow: string) => ReactNode;
}): ReactNode[] {
  const { folders, folderByThreadKey } = buildSidebarThreadFolders(input.group.memberProjects);
  if (input.collapsed || folders.length === 0) {
    return input.threads.map((thread) => input.renderThread(thread, input.folderRow));
  }
  const items: ReactNode[] = [];
  for (const entry of folders) {
    const members = input.threads.filter(
      (thread) => folderByThreadKey.get(listedThreadKey(thread)) === entry.key,
    );
    const expanded = !input.actions.collapsed.has(entry.key);
    const rowId = threadFolderRowId(entry.key);
    items.push(
      <ProjectThreadFolderHeader
        key={rowId}
        entry={entry}
        parentRow={input.folderRow}
        expanded={expanded}
        count={members.length}
        onToggle={() => input.actions.setExpanded(entry.key, !expanded)}
        onRename={() => input.actions.edit(entry.project, entry.folder)}
        onDelete={() =>
          void input.actions.run(entry.project, { type: "delete", id: entry.folder.id })
        }
      />,
    );
    for (const thread of members) {
      if (expanded || listedThreadKey(thread) === input.openThreadKey) {
        items.push(input.renderThread(thread, rowId));
      }
    }
  }
  for (const thread of input.threads) {
    if (!folderByThreadKey.has(listedThreadKey(thread))) {
      items.push(input.renderThread(thread, input.folderRow));
    }
  }
  return items;
}

const threadFolderRowId = (key: string) => `thread-folder:${key}`;

function ProjectThreadFolderHeader({
  entry,
  parentRow,
  expanded,
  count,
  onToggle,
  onRename,
  onDelete,
}: {
  entry: SidebarThreadFolder;
  parentRow: string;
  expanded: boolean;
  count: number;
  onToggle: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const gt = useGT();
  const canOperate = useEnvironmentScope(
    entry.project.environmentId,
    AuthOrchestrationOperateScope,
  );
  const rowId = threadFolderRowId(entry.key);
  const menu = async (position: { x: number; y: number }) => {
    const action = await ensureLocalApi().contextMenu.show(
      [
        { id: "rename", label: gt`Rename folder`, disabled: !canOperate },
        { id: "delete", label: gt`Delete folder (keep threads)`, disabled: !canOperate },
      ],
      position,
    );
    if (action === "rename") onRename();
    if (action === "delete") onDelete();
  };
  return (
    <li className="group/thread-folder relative list-none">
      <button
        type="button"
        data-sidebar-row={rowId}
        data-sidebar-parent={parentRow}
        data-thread-folder={entry.folder.id}
        data-thread-folder-project={scopedProjectKey({
          environmentId: entry.project.environmentId,
          projectId: entry.project.id,
        })}
        aria-expanded={expanded}
        onClick={onToggle}
        onContextMenu={(event) => {
          event.preventDefault();
          void menu({ x: event.clientX, y: event.clientY });
        }}
        className="flex h-7 w-full cursor-pointer items-center gap-2 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-thread-move-over:bg-sidebar-row-hover data-thread-move-over:ring-1 data-thread-move-over:ring-inset data-thread-move-over:ring-primary/70"
      >
        <FolderIcon aria-hidden className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-sm text-sidebar-foreground/90">
          {entry.folder.name}
        </span>
        <span className="text-xs tabular-nums text-sidebar-muted-foreground group-hover/thread-folder:invisible pointer-coarse:invisible">
          {count}
        </span>
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
            expanded && "rotate-90",
          )}
        />
      </button>
      <span className="absolute inset-y-0 right-6 flex items-center opacity-0 focus-within:opacity-100 group-hover/thread-folder:opacity-100 pointer-coarse:opacity-100">
        <Button
          data-sidebar-action-for={rowId}
          variant="ghost-muted"
          size="icon-xs"
          aria-label={gt`Actions for folder ${{ name: entry.folder.name }}`}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            void menu({ x: rect.left, y: rect.bottom });
          }}
        >
          <MoreHorizontalIcon aria-hidden />
        </Button>
      </span>
    </li>
  );
}

/**
 * Where a dragged thread would be filed: a thread folder of its project, or its own project
 * folder to take it out again. Null leaves the drop to the project-move path.
 */
export function resolveThreadFolderDrop<T extends ListedThread & { readonly projectId: ProjectId }>(
  point: { x: number; y: number },
  thread: T,
  groups: ReadonlyArray<{
    readonly projectKey: string;
    readonly memberProjects: readonly Project[];
  }>,
) {
  if (!readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)) return null;
  const target = document.elementFromPoint(point.x, point.y);
  const folderRow = target?.closest<HTMLElement>("[data-thread-folder]");
  if (folderRow) {
    const sameProject =
      folderRow.dataset.threadFolderProject ===
      scopedProjectKey({ environmentId: thread.environmentId, projectId: thread.projectId });
    return sameProject
      ? { row: folderRow, thread, folderId: folderRow.dataset.threadFolder ?? null }
      : null;
  }
  const projectRow = target?.closest<HTMLElement>("[data-project-folder]");
  const project = groups
    .find((group) => group.projectKey === projectRow?.dataset.projectFolder)
    ?.memberProjects.find(
      (member) => member.environmentId === thread.environmentId && member.id === thread.projectId,
    );
  const filed = project?.threadFolders?.some((folder) => folder.threadIds.includes(thread.id));
  return projectRow && filed ? { row: projectRow, thread, folderId: null } : null;
}
