import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { canSnooze, effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";

import type { AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { useThreadListActions } from "../home/useThreadListActions";
import { CustomSnoozeSheet } from "./CustomSnoozeSheet";
import { resolveThreadListV2SnoozePresets } from "./threadListV2";
import { useThreadListNow } from "./use-thread-list-now";

/** The thread list's long-press actions, as overflow items for the open thread's header. */
export function useThreadMenuActions(
  thread: EnvironmentThreadShell | null,
  onLeaveThread: () => void,
): { readonly menu: AppBarMenu | null; readonly sheet: ReactNode } {
  const list = useThreadListActions((action) => {
    if (action === "archive" || action === "delete") onLeaveThread();
  });
  const environments = useAtomValue(threadListEnvironmentsAtom);
  const [customSnoozeOpen, setCustomSnoozeOpen] = useState(false);
  const gt = useGT();
  const now = useThreadListNow(thread === null ? [] : [thread]);
  if (thread === null) return { menu: null, sheet: null };

  const environmentId = thread.environmentId;
  const snoozed =
    environments.snoozeEnvironmentIds.has(environmentId) && effectiveSnoozed(thread, { now });
  const snoozePresets = resolveThreadListV2SnoozePresets({
    secondary:
      environments.snoozeEnvironmentIds.has(environmentId) && !snoozed && canSnooze(thread, { now })
        ? "snooze"
        : null,
    now,
    presets: environments.snoozePresetsByEnvironmentId.get(environmentId),
  });

  const actions: AppBarMenuItem[] = [];
  const add = (action: Omit<Extract<AppBarMenuItem, { readonly onPress: () => void }>, "id">) =>
    actions.push({ ...action, id: String(actions.length) });

  if (environments.settlementEnvironmentIds.has(environmentId)) {
    if (thread.settledOverride === "settled") {
      add({
        title: gt`Un-settle`,
        icon: "arrow.uturn.backward",
        onPress: () => void list.unsettleThread(thread),
      });
    } else {
      add({
        title: gt({ context: "verb, marks the thread done" })`Settle`,
        icon: "checkmark",
        onPress: () => void list.settleThread(thread),
      });
    }
  }
  if (snoozed) {
    add({
      title: gt`Wake thread`,
      icon: "clock",
      onPress: () => void list.unsnoozeThread(thread),
    });
  } else if (snoozePresets.length > 0) {
    actions.push({
      id: "snooze",
      title: gt({ context: "verb" })`Snooze`,
      icon: "clock",
      items: [
        ...snoozePresets.map((preset, index) => ({
          id: `snooze-${index}`,
          title: preset.label,
          subtitle: preset.whenLabel,
          onPress: () => void list.snoozeThread(thread, preset.snoozedUntil),
        })),
        { id: "snooze-custom", title: gt`Custom…`, onPress: () => setCustomSnoozeOpen(true) },
      ],
    });
  }
  if (environments.pinningEnvironmentIds.has(environmentId)) {
    add(
      thread.pinnedAt != null
        ? {
            title: gt({ context: "verb" })`Unpin`,
            icon: "pin.slash",
            onPress: () => void list.unpinThread(thread),
          }
        : {
            title: gt({ context: "verb" })`Pin`,
            icon: "pin",
            onPress: () => void list.pinThread(thread),
          },
    );
  }
  add({
    title: gt({ context: "verb" })`Rename`,
    icon: "square.and.pencil",
    onPress: () => list.renameThread(thread),
  });
  if (environments.titleRegenerationEnvironmentIds.has(environmentId)) {
    const regenerating = thread.titleRegeneration != null;
    add({
      title: regenerating ? gt`Regenerating…` : gt`Regenerate title`,
      icon: "arrow.clockwise",
      disabled: regenerating,
      onPress: () => void list.regenerateThreadTitle(thread),
    });
  }
  if (environments.autoSettleOptOutEnvironmentIds.has(environmentId)) {
    const autoSettle = thread.autoSettleDisabledAt == null;
    add({
      title: gt`Auto-settle`,
      icon: "timer",
      selected: autoSettle,
      onPress: () => void list.setThreadAutoSettle(thread, !autoSettle),
    });
  }
  add({
    title: gt`Copy thread ID`,
    icon: "doc.on.doc",
    onPress: () => copyTextWithHaptic(thread.id, { target: "thread-id" }),
  });
  add({
    title: gt({ context: "verb" })`Archive`,
    icon: "archivebox",
    onPress: () => void list.archiveThread(thread),
  });
  add({
    title: gt({ context: "verb" })`Delete`,
    icon: "trash",
    destructive: true,
    onPress: () => list.confirmDeleteThread(thread),
  });

  return {
    menu: { title: gt`Thread actions`, icon: "ellipsis", items: actions },
    sheet: customSnoozeOpen ? (
      <CustomSnoozeSheet
        onClose={() => setCustomSnoozeOpen(false)}
        onSnooze={(snoozedUntil) => void list.snoozeThread(thread, snoozedUntil)}
      />
    ) : null,
  };
}
