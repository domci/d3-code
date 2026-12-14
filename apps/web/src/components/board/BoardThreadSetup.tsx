import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ModelSelection } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";

import type { StartThreadOptions } from "../../hooks/useStartThreadWithPrompt";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useProjects } from "../../state/entities";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { WorktreeBaseBranchPicker } from "../WorktreeBaseBranchPicker";
import { Button } from "../ui/button";

type Project = ReturnType<typeof useProjects>[number];

/**
 * One shared setup per destination environment; provider instance IDs belong to that environment.
 * `start` runs the threads now, otherwise they open as drafts.
 */
export function BoardThreadSetup(props: {
  readonly projects: ReadonlyArray<Project>;
  /** Offers one worktree shared by the threads of a repository. */
  readonly canShareWorktree: boolean;
  readonly onSubmit: (
    options: ReadonlyMap<EnvironmentId, StartThreadOptions>,
    start: boolean,
  ) => void;
}) {
  const [options, setOptions] = useState<ReadonlyMap<EnvironmentId, StartThreadOptions>>(new Map());
  // Child effects report on every render; skipping equal values keeps that from looping.
  const changeOptions = (environmentId: EnvironmentId, value: StartThreadOptions) => {
    setOptions((current) =>
      JSON.stringify(current.get(environmentId)) === JSON.stringify(value)
        ? current
        : new Map(current).set(environmentId, value),
    );
  };
  const environments = [
    ...new Map(props.projects.map((project) => [project.environmentId, project])).values(),
  ];
  return (
    <div className="flex flex-col gap-4">
      {environments.map((project) => (
        <EnvironmentSetup
          key={project.environmentId}
          project={project}
          canShareWorktree={props.canShareWorktree}
          onChange={changeOptions}
        />
      ))}
      <div className="flex justify-end gap-2">
        <Button
          variant="outline"
          disabled={environments.some((project) => !options.has(project.environmentId))}
          onClick={() => props.onSubmit(options, false)}
        >
          <T>Open as draft</T>
        </Button>
        <Button
          disabled={environments.some((project) => !options.has(project.environmentId))}
          onClick={() => props.onSubmit(options, true)}
        >
          <T context="verb, starts the threads">Start</T>
        </Button>
      </div>
    </div>
  );
}

function EnvironmentSetup({
  project,
  canShareWorktree,
  onChange,
}: {
  readonly project: Project;
  readonly canShareWorktree: boolean;
  readonly onChange: (environmentId: EnvironmentId, value: StartThreadOptions) => void;
}) {
  const gt = useGT();
  const settings = useEnvironmentSettings(project.environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(project.environmentId)) ??
    EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, project.id);
  const defaults = resolveProjectSettings(settings, project.id, project).settings;
  const [selection, setSelection] = useState<ModelSelection | null>(null);
  const active =
    selection ??
    defaults.defaultModelSelection ??
    entries.flatMap((entry) =>
      entry.models
        .filter((model) => !model.isLegacy)
        .map((model): ModelSelection => ({ instanceId: entry.instanceId, model: model.slug })),
    )[0];
  const [workspace, setWorkspace] = useState<"local" | "worktree" | "shared">(
    defaults.defaultThreadEnvMode ?? "worktree",
  );
  const sharedWorktree = canShareWorktree && workspace === "shared";
  const envMode = workspace === "local" ? "local" : "worktree";
  const [branch, setBranch] = useState("");
  const [startFromOrigin, setStartFromOrigin] = useState(defaults.newWorktreesStartFromOrigin);
  const activeEntry = entries.find((entry) => entry.instanceId === active?.instanceId);
  const modelOptions = active
    ? getCustomModelOptionsByInstance(settings, providers, active.instanceId, active.model)
    : new Map();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- defaults come from this environment's settings and provider atoms, which the parent cannot read for a dynamic list of environments, so the resolved options are reported up for its Start and Draft buttons
  useEffect(() => {
    if (active)
      onChange(project.environmentId, {
        modelSelection: active,
        envMode,
        branch: branch || null,
        startFromOrigin,
        runtimeMode: defaults.defaultRuntimeMode,
        sharedWorktree,
      });
  }, [
    active,
    envMode,
    sharedWorktree,
    branch,
    startFromOrigin,
    defaults.defaultRuntimeMode,
    project.environmentId,
    onChange,
  ]);
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2 text-sm font-medium">{project.title}</legend>
      {active ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <ProviderModelPicker
            environmentId={project.environmentId}
            activeInstanceId={active.instanceId}
            model={active.model}
            lockedProvider={null}
            instanceEntries={entries}
            modelOptionsByInstance={modelOptions}
            isComposerOwned={false}
            onInstanceModelChange={(instanceId, model) => setSelection({ instanceId, model })}
          />
          {activeEntry ? (
            <TraitsPicker
              provider={activeEntry.driverKind}
              models={activeEntry.models}
              model={active.model}
              modelOptions={active.options ?? []}
              allowPromptInjectedEffort={false}
              onModelOptionsChange={(options) =>
                setSelection(createModelSelection(active.instanceId, active.model, options))
              }
            />
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          <T>No model available in this environment.</T>
        </p>
      )}
      <label className="flex items-center gap-2 text-sm">
        <T>Workspace</T>
        <select
          value={workspace === "shared" && !canShareWorktree ? "worktree" : workspace}
          onChange={(event) =>
            setWorkspace(
              event.target.value === "shared"
                ? "shared"
                : event.target.value === "worktree"
                  ? "worktree"
                  : "local",
            )
          }
          className="h-8 rounded-md border border-input bg-background px-2 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <option value="local">{gt`Project checkout`}</option>
          <option value="worktree">{gt`New worktree per thread`}</option>
          {canShareWorktree ? (
            <option value="shared">{gt`One shared worktree per repository`}</option>
          ) : null}
        </select>
      </label>
      {envMode === "worktree" ? (
        <WorktreeBaseBranchPicker
          environmentId={project.environmentId}
          cwd={project.workspaceRoot}
          value={branch}
          onValueChange={setBranch}
          startFromOrigin={startFromOrigin}
          onStartFromOriginChange={setStartFromOrigin}
        />
      ) : null}
    </fieldset>
  );
}
