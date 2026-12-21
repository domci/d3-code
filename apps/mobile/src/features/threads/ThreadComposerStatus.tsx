import { useGT } from "gt-react-native";
import { memo, useState } from "react";
import { ScrollView, View } from "react-native";
import type { ThreadTaskProgress } from "@t3tools/client-runtime/state/thread-plans";
import type { RunId } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTiming";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { formatContextWindowTokens } from "./contextWindowFormat";
import { AppText as Text } from "../../components/ui/AppText";
import { ComposerInlineControl } from "../../components/ComposerToolbar";

export const ThreadComposerStatus = memo(function ThreadComposerStatus(props: {
  readonly contextWindow: ContextWindowSnapshot | null;
  readonly taskProgress: ThreadTaskProgress | null;
  readonly connected: boolean;
}) {
  const [contextExpanded, setContextExpanded] = useState(false);
  const [expandedTaskRunId, setExpandedTaskRunId] = useState<RunId | null>(null);
  const gt = useGT();
  const usage = props.contextWindow;
  const progress = props.taskProgress;
  if (usage === null && progress === null) return null;
  const taskExpanded = progress !== null && expandedTaskRunId === progress.runId;
  const tokens = `${formatContextWindowTokens(usage?.usedTokens ?? null)}${
    usage?.maxTokens == null ? "" : `/${formatContextWindowTokens(usage.maxTokens)}`
  }`;
  const percentage = usage?.usedPercentage == null ? "" : ` · ${Math.round(usage.usedPercentage)}%`;
  const label = props.connected
    ? gt`Context ${{ tokens }}${{ percentage }}`
    : gt`Last context ${{ tokens }}${{ percentage }}`;
  const reportedAt = usage === null ? null : new Date(usage.updatedAt).toLocaleString();

  return (
    <View>
      <View className="flex-row flex-wrap items-center justify-end">
        {progress !== null ? (
          <View className="min-w-0 grow basis-40">
            <ComposerInlineControl
              label={`${props.connected ? "" : "Last task · "}${progress.completedSteps}/${progress.totalSteps} · ${progress.step}`}
              maxWidth="100%"
              accessibilityLabel={[
                taskExpanded ? gt`Hide task checklist.` : gt`Show task checklist.`,
                gt`${{ completed: progress.completedSteps }} of ${{ total: progress.totalSteps }} steps completed.`,
                gt`Current step: ${{ step: progress.step }}.`,
                ...(props.connected ? [] : [gt`Disconnected; last reported progress.`]),
              ].join(" ")}
              expanded={taskExpanded}
              selected={taskExpanded}
              chevronDirection={taskExpanded ? "down" : "right"}
              onPress={() => setExpandedTaskRunId(taskExpanded ? null : progress.runId)}
            />
          </View>
        ) : null}
        {usage !== null ? (
          <ComposerInlineControl
            label={label}
            maxWidth="100%"
            accessibilityLabel={[
              contextExpanded ? gt`Hide context details.` : gt`Show context details.`,
              usage.maxTokens === null
                ? gt`${{ used: usage.usedTokens }} tokens used${{ percentage }}.`
                : gt`${{ used: usage.usedTokens }} tokens used out of ${{ max: usage.maxTokens }}${{ percentage }}.`,
              ...(props.connected ? [] : [gt`Disconnected; last reported usage.`]),
            ].join(" ")}
            accessibilityHint={
              contextExpanded
                ? gt`Collapse the last provider report`
                : gt`Show when the provider last reported context usage`
            }
            selected={contextExpanded}
            expanded={contextExpanded}
            chevronDirection={contextExpanded ? "down" : "right"}
            onPress={() => setContextExpanded((expanded) => !expanded)}
          />
        ) : null}
      </View>
      {progress !== null && taskExpanded ? (
        <ScrollView className="max-h-40" keyboardShouldPersistTaps="handled">
          <View className="gap-2 px-2 pb-2">
            {progress.steps.map((step, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- the checklist is positional and step texts can repeat
              <Text key={`${index}:${step.step}`} className="text-xs text-foreground-muted">
                {step.status === "inProgress"
                  ? gt({ context: "task step status" })`Running: ${{ step: step.step }}`
                  : step.status === "completed"
                    ? gt({ context: "task step status" })`Completed: ${{ step: step.step }}`
                    : gt({ context: "task step status" })`Pending: ${{ step: step.step }}`}
                {step.durationMs === undefined ? "" : ` · ${formatDuration(step.durationMs)}`}
              </Text>
            ))}
          </View>
        </ScrollView>
      ) : null}
      {usage !== null && contextExpanded ? (
        <View className="px-2 pb-2">
          <Text className="text-xs text-foreground-muted">
            {props.connected
              ? gt`Last provider report: ${{ reportedAt }}`
              : gt`Disconnected · last provider report: ${{ reportedAt }}`}
          </Text>
          {usage.maxTokens === null ? (
            <Text className="text-xs text-foreground-muted">{gt`Context limit unavailable.`}</Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});
