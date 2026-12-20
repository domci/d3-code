import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as DateTime from "effect/DateTime";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import {
  ProviderAdapterProtocolError,
  type ProviderAdapter,
} from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderNativeSyncService from "./ProviderNativeSyncService.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";

const instanceId = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };

/** Which outbox effects the commands enqueue; no worker runs them. */
{
  const adapter = {
    instanceId,
    driver,
    getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
    openSession: () => Effect.die("No provider here"),
  } as ProviderAdapter["Service"];
  const layerDatabase = SqlitePersistence.layerMemory;
  const layerTest = ThreadManagementService.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        ServerSettings.layerTest(),
        CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase)),
        layerDatabase,
        ProjectionStore.layer.pipe(
          Layer.provide(layerDatabase),
          Layer.provide(NodeCrypto.layerDigest),
        ),
        ProviderReplayHarness.layerWithRegistry(
          { name: "provider-native-sync-effects" },
          ProviderAdapterRegistry.layerFromAdapters([adapter]),
          { databaseLayer: layerDatabase, runEffectWorker: false },
        ),
      ),
    ),
  );

  const syncEffects = (commandId: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{ readonly request_json: string }>`
        SELECT payload_json AS request_json FROM orchestration_v2_effect_outbox
        WHERE command_id = ${commandId} AND effect_type = 'provider-native.sync'
      `;
      return rows.map((row) => (JSON.parse(row.request_json) as { aspects: string[] }).aspects);
    });

  it.effect("enqueues a native sync for a title change and for settle state changes", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("thread:native-sync-effects");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create:native-sync-effects"),
        threadId,
        projectId: ProjectId.make("project:native-sync-effects"),
        title: "New thread",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      const dispatch = (
        type: "thread.settle" | "thread.unsettle" | "thread.metadata.update",
        name: string,
        extra: { readonly title?: string } = {},
      ) =>
        orchestrator.dispatch({
          type,
          commandId: CommandId.make(name),
          threadId,
          ...extra,
        } as never);

      yield* dispatch("thread.metadata.update", "rename", { title: "Fix the login bug" });
      yield* dispatch("thread.metadata.update", "same-title", { title: "Fix the login bug" });
      yield* dispatch("thread.settle", "settle");
      yield* dispatch("thread.unsettle", "unsettle");

      assert.deepEqual(yield* syncEffects("rename"), [["title"]]);
      // Re-saving the same title changes nothing, so there is nothing to mirror.
      assert.deepEqual(yield* syncEffects("same-title"), []);
      assert.deepEqual(yield* syncEffects("settle"), [["archive"]]);
      assert.deepEqual(yield* syncEffects("unsettle"), [["archive"]]);
    }).pipe(Effect.provide(layerTest)),
  );
}

const providerSessionId = ProviderSessionId.make("provider-session:native-sync");
// One thread per session, so detaching the thread releases the session and `isLive` shows it.
const singleThreadCapabilities = {
  ...CodexProviderCapabilities,
  sessions: {
    ...CodexProviderCapabilities.sessions,
    supportsMultipleProviderThreadsPerSession: false,
  },
};

/**
 * Runs one sync through the real projection, session manager and registry, with a provider
 * that records what it was asked to do. `liveAfter` says whether the session is still attached.
 */
const runSync = (input: {
  readonly aspects: ReadonlyArray<"title" | "archive">;
  readonly title?: string;
  readonly settled?: boolean;
  readonly live?: boolean;
  readonly controls?: ProviderAdapter["Service"]["nativeThreadControls"];
  readonly failProvider?: boolean;
}) => {
  const calls: Array<string> = [];
  const providerCall = (call: string) =>
    Effect.sync(() => void calls.push(call)).pipe(
      Effect.andThen(
        input.failProvider === true
          ? Effect.fail(
              new ProviderAdapterProtocolError({
                driver,
                detail: "provider refused",
                payload: call,
              }),
            )
          : Effect.void,
      ),
    );
  const unused = () => Effect.die("unused in native sync");
  const adapter: ProviderAdapter["Service"] = {
    instanceId,
    driver,
    nativeThreadControls: input.controls ?? { title: true, archive: true },
    getCapabilities: () => Effect.succeed(singleThreadCapabilities),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
    openSession: (session) =>
      Effect.gen(function* () {
        calls.push("open");
        const now = yield* DateTime.now;
        return {
          instanceId,
          driver,
          providerSessionId: session.providerSessionId,
          providerSession: {
            id: session.providerSessionId,
            driver,
            providerInstanceId: instanceId,
            status: "ready",
            cwd: session.runtimePolicy.cwd ?? "/work",
            model: session.modelSelection.model,
            capabilities: singleThreadCapabilities,
            createdAt: now,
            updatedAt: now,
            lastError: null,
          },
          events: Stream.never,
          ensureThread: unused,
          resumeThread: unused,
          startTurn: unused,
          steerTurn: unused,
          interruptTurn: unused,
          respondToRuntimeRequest: unused,
          readThreadSnapshot: unused,
          rollbackThread: unused,
          forkThread: unused,
          applyThreadTitle: ({ title }) => providerCall(`live-title:${title}`),
          setThreadTitle: ({ title }) => providerCall(`title:${title}`),
          setThreadArchived: ({ archived }) => providerCall(`archived:${archived}`),
        };
      }),
  };
  const layer = ProviderNativeSyncService.layer.pipe(
    Layer.provideMerge(
      ProviderReplayHarness.layerWithRegistry(
        { name: "provider-native-sync" },
        ProviderAdapterRegistry.layerFromAdapters([adapter]),
        { runEffectWorker: false },
      ),
    ),
  );
  return Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
    const now = yield* DateTime.now;
    const worktreePath = yield* FileSystem.FileSystem.use((fs) =>
      fs.makeTempDirectoryScoped({ prefix: "t3-native-sync-" }),
    );
    const threadId = ThreadId.make("thread:native-sync");
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("create:native-sync"),
      threadId,
      projectId: ProjectId.make("project:native-sync"),
      title: input.title ?? "Fix the login bug",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath,
      createdBy: "user",
      creationSource: "web",
    });
    if (input.settled === true) {
      yield* orchestrator.dispatch({
        type: "thread.settle",
        commandId: CommandId.make("settle:native-sync"),
        threadId,
      });
    }
    yield* sink.write({
      events: [
        {
          id: EventId.make("event:native-sync-provider-thread"),
          type: "provider-thread.updated",
          threadId,
          driver,
          providerInstanceId: instanceId,
          occurredAt: now,
          payload: {
            id: ProviderThreadId.make("provider-thread:native-sync"),
            driver,
            providerInstanceId: instanceId,
            providerSessionId,
            appThreadId: threadId,
            ownerNodeId: null,
            nativeThreadRef: { driver, nativeId: "native-thread-1", strength: "strong" },
            nativeConversationHeadRef: null,
            status: "idle",
            firstRunOrdinal: null,
            lastRunOrdinal: null,
            handoffIds: [],
            forkedFrom: null,
            createdAt: now,
            updatedAt: now,
          },
        },
      ],
    });
    if (input.live === true) {
      yield* sessions.open({
        threadId,
        providerSessionId,
        modelSelection,
        runtimePolicy: {
          runtimeMode: "full-access",
          interactionMode: "default",
          cwd: worktreePath,
        },
      });
      calls.length = 0;
    }

    yield* ProviderNativeSyncService.ProviderNativeSyncService.use((service) =>
      service.sync({ threadId, aspects: input.aspects }),
    );
    return { calls, liveAfter: yield* sessions.isLive(providerSessionId) };
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(layer, NodeServices.layer)));
};

it.effect("names the provider thread through a session it opens, then lets it go", () =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* runSync({ aspects: ["title"] }), {
      calls: ["open", "title:Fix the login bug"],
      liveAfter: false,
    });
  }),
);

it.effect("leaves a live session's rename to its own title path", () =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* runSync({ aspects: ["title"], live: true }), {
      calls: [],
      liveAfter: true,
    });
  }),
);

it.effect("does not push the placeholder title", () =>
  Effect.gen(function* () {
    const { calls } = yield* runSync({ aspects: ["title"], title: "New thread" });
    assert.deepStrictEqual(calls, []);
  }),
);

it.effect("archives or restores with no live session, then lets the session go", () =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* runSync({ aspects: ["archive"], settled: true }), {
      calls: ["open", "archived:true"],
      liveAfter: false,
    });
    assert.deepStrictEqual(yield* runSync({ aspects: ["archive"], settled: false }), {
      calls: ["open", "archived:false"],
      liveAfter: false,
    });
  }),
);

it.effect("leaves a live session attached after archiving", () =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* runSync({ aspects: ["archive"], settled: true, live: true }), {
      calls: ["archived:true"],
      liveAfter: true,
    });
  }),
);

it.effect("never opens a session for a driver without the control", () =>
  Effect.gen(function* () {
    const none = yield* runSync({ aspects: ["title", "archive"], settled: true, controls: {} });
    assert.deepStrictEqual(none.calls, []);
    // Only the supported half runs.
    const titleOnly = yield* runSync({
      aspects: ["title", "archive"],
      settled: true,
      controls: { title: true },
    });
    assert.deepStrictEqual(titleOnly.calls, ["open", "title:Fix the login bug"]);
  }),
);

it.effect("swallows a provider failure and still releases the session it opened", () =>
  Effect.gen(function* () {
    assert.deepStrictEqual(
      yield* runSync({ aspects: ["title", "archive"], settled: true, failProvider: true }),
      { calls: ["open", "title:Fix the login bug", "archived:true"], liveAfter: false },
    );
  }),
);
