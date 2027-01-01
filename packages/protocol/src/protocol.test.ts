import { describe, expect, it } from "vitest";
import { V1_BROWSER_REQUEST_HEADERS } from "./browser-transport";
import { createApiClient } from "./client";
import { decodeEventCursor, encodeEventCursor, RunEventSchema } from "./events";
import { createOpenApiDocument } from "./routes";
import {
  ChatReadModelSchema,
  CreateMessageBodySchema,
  CreateTaskBodySchema,
  CreateTaskCommentBodySchema,
  InvokeWorkflowBodySchema,
  MessageEngineSchema,
  MessageReadModelSchema,
  MessageSummaryReadModelSchema,
  ReadModelSchema,
  ResolveApprovalBodySchema,
  TaskActivityReadModelSchema,
  UpdateWorkflowBodySchema,
} from "./schemas";

describe("headless protocol", () => {
  it("accepts Ultracode for Claude Code and rejects it for Codex", () => {
    expect(
      MessageEngineSchema.safeParse({
        type: "claude_code",
        schemaVersion: 1,
        settings: { reasoningEffort: "ultracode" },
      }).success,
    ).toBe(true);
    expect(
      MessageEngineSchema.safeParse({
        type: "codex",
        schemaVersion: 1,
        settings: { reasoningEffort: "ultracode" },
      }).success,
    ).toBe(false);
  });

  it("accepts Task comments with text, attachments, or both", () => {
    expect(
      CreateTaskCommentBodySchema.safeParse({
        id: "comment_1",
        body: "Review this",
        attachmentIds: ["attachment_1"],
        skillIds: ["decision-brief"],
      }).success,
    ).toBe(true);
    expect(
      CreateTaskCommentBodySchema.safeParse({
        id: "comment_2",
        body: "",
        attachmentIds: ["attachment_1"],
      }).success,
    ).toBe(true);
    expect(CreateTaskCommentBodySchema.safeParse({ id: "comment_3", body: " " }).success).toBe(
      false,
    );
    expect(
      CreateTaskCommentBodySchema.safeParse({
        id: "comment_4",
        body: "Use these Skills",
        skillIds: Array.from({ length: 17 }, (_, index) => `skill-${index + 1}`),
      }).success,
    ).toBe(false);
  });

  it("keeps the browser request-header contract aligned with every OpenAPI operation", () => {
    type HeaderParameter = { in?: string; name?: string } | { $ref: string };
    type Operation = { parameters?: HeaderParameter[] };
    const methods = ["get", "post", "put", "patch", "delete", "head", "options"] as const;
    const document = createOpenApiDocument() as unknown as {
      paths?: Record<
        string,
        Partial<Record<(typeof methods)[number], Operation>> & {
          parameters?: HeaderParameter[];
        }
      >;
    };
    const declaredHeaders = new Set<string>();
    const collectHeaders = (parameters: HeaderParameter[] | undefined) => {
      for (const parameter of parameters ?? []) {
        if (!("$ref" in parameter) && parameter.in === "header" && parameter.name) {
          declaredHeaders.add(parameter.name.toLowerCase());
        }
      }
    };
    for (const path of Object.values(document.paths ?? {})) {
      collectHeaders(path.parameters);
      for (const method of methods) collectHeaders(path[method]?.parameters);
    }

    const expectedHeaders = new Set([
      // Fetch metadata and JSON request bodies are represented by OpenAPI media types rather than
      // operation header parameters. Bearer auth is represented by the security scheme.
      "accept",
      "authorization",
      "content-type",
      ...declaredHeaders,
    ]);
    const browserHeaders = new Set(
      V1_BROWSER_REQUEST_HEADERS.map((header) => header.toLowerCase()),
    );

    expect(browserHeaders).toEqual(expectedHeaders);
  });

  it("publishes every canonical /v1 operation in OpenAPI", () => {
    const document = createOpenApiDocument();
    expect(Object.keys(document.paths ?? {})).toEqual([
      "/v1/tasks",
      "/v1/tasks/{taskId}/comments",
      "/v1/tasks/{taskId}",
      "/v1/tasks/{taskId}/summary",
      "/v1/compatibility/tasks",
      "/v1/compatibility/tasks/{taskId}/history",
      "/v1/workflows",
      "/v1/workflows/{workflowId}",
      "/v1/workflows/{workflowId}/archive",
      "/v1/workflows/{workflowId}/invoke",
      "/v1/workflows/{workflowId}/run-now",
      "/v1/workflows/{workflowId}/memory",
      "/v1/workflows/{workflowId}/slack-avatar",
      "/v1/agents",
      "/v1/agents/{agentId}",
      "/v1/agents/{agentId}/archive",
      "/v1/agents/{agentId}/run",
      "/v1/agents/{agentId}/runs",
      "/v1/agents/{agentId}/photo",
      "/v1/agents/{agentId}/slack",
      "/v1/browser-profiles",
      "/v1/browser-profiles/{profileId}",
      "/v1/browser-profiles/{profileId}/login-sessions",
      "/v1/browser-profiles/{profileId}/login-sessions/{sessionId}/complete",
      "/v1/browser-profiles/{profileId}/live-view",
      "/v1/capabilities",
      "/v1/capabilities/session-budget",
      "/v1/capabilities/{source}",
      "/v1/capability-approvals/by-tool-call/{toolCallId}",
      "/v1/capability-approvals/{runId}",
      "/v1/identity",
      "/v1/identity/sync",
      "/v1/workspace",
      "/v1/workspace/sandbox-size",
      "/v1/workspace/invitations",
      "/v1/workspace/invitations/{invitationId}",
      "/v1/workspace/members/{userId}",
      "/v1/workspaces",
      "/v1/workspaces/{workspaceId}/switch",
      "/v1/onboarding",
      "/v1/onboarding/profile",
      "/v1/onboarding/workspace",
      "/v1/onboarding/repository-scan",
      "/v1/onboarding/complete",
      "/v1/wikis",
      "/v1/wikis/{wikiId}",
      "/v1/wikis/{wikiId}/access",
      "/v1/wiki/pages",
      "/v1/wiki/pages/{id}",
      "/v1/wiki/pages/{id}/delete",
      "/v1/wiki/pages/{id}/timeline",
      "/v1/wiki/imports",
      "/v1/wiki/imports/{importRunId}/confirm",
      "/v1/wiki/imports/{importRunId}/cancel",
      "/v1/wiki/imports/{importRunId}/retry",
      "/v1/wiki/sources",
      "/v1/wiki/sources/activity",
      "/v1/wiki/sources/{sourceId}",
      "/v1/skills",
      "/v1/skills/imports/preview",
      "/v1/skills/imports",
      "/v1/skills/catalog",
      "/v1/skills/{slug}",
      "/v1/skills/{slug}/scope",
      "/v1/skills/{slug}/archive",
      "/v1/skills/{slug}/enable",
      "/v1/skills/{slug}/disable",
      "/v1/skills/{slug}/replace",
      "/v1/skills/{slug}/files/read",
      "/v1/bots",
      "/v1/bots/{botId}",
      "/v1/projects",
      "/v1/projects/{projectId}",
      "/v1/projects/{projectId}/conversations",
      "/v1/projects/{projectId}/conversations/{conversationId}",
      "/v1/conversations",
      "/v1/session-pull-requests",
      "/v1/conversations/{conversationId}",
      "/v1/conversations/{conversationId}/share",
      "/v1/conversations/{conversationId}/title",
      "/v1/conversations/{conversationId}/messages",
      "/v1/messages",
      "/v1/attachments",
      "/v1/chat-artifacts/{artifactId}",
      "/v1/chat-artifacts/{artifactId}/versions",
      "/v1/chat-artifacts/{artifactId}/versions/{versionId}",
      "/v1/chat-attachments/{messageId}/{attachmentId}",
      "/v1/conversations/{conversationId}/messages/{messageId}/presentation",
      "/v1/chat-screenshots/{conversationId}/{filename}",
      "/public/chat-shares/{shareId}",
      "/public/chat-shares/{shareId}/metadata",
      "/public/chat-shares/{shareId}/attachments/{messageId}/{attachmentId}",
      "/public/chat-shares/{shareId}/artifacts/{artifactId}/versions/{versionId}",
      "/public/workflow-avatars/{workflowId}/{assetId}",
      "/v1/conversations/{conversationId}/engine-session/runtime",
      "/v1/conversations/{conversationId}/engine-session/runtime-access",
      "/v1/runs/{runId}",
      "/v1/runs/{runId}/events",
      "/v1/runs/{runId}/cancel",
      "/v1/runs/{runId}/steer",
      "/v1/runs/{runId}/approvals/{approvalId}",
      "/v1/read-models/{readModel}",
      "/v1/me/preferences",
      "/v1/me/mcp-setup",
      "/v1/me/imessage",
      "/v1/me/whatsapp",
      "/v1/me/imessage/link",
      "/v1/me/whatsapp/link",
      "/v1/feedback",
      "/v1/repo-configs",
      "/v1/repo-configs/{repositoryExternalId}/env",
      "/v1/repo-configs/{repositoryExternalId}/setup",
      "/v1/repo-configs/{repositoryExternalId}",
      "/v1/integration-accounts/attio",
      "/v1/integration-accounts/attio/{integrationId}",
      "/v1/integration-accounts/fathom",
      "/v1/integration-accounts/granola",
      "/v1/integration-accounts/posthog-events",
      "/v1/integration-accounts/posthog-events/{integrationId}/events",
      "/v1/integration-accounts/jamie-events/endpoint",
      "/v1/integration-accounts/jamie-events",
      "/v1/integration-accounts/convex",
      "/v1/integration-accounts/convex-events",
      "/v1/integration-accounts/render",
      "/v1/integration-accounts/stripe",
      "/v1/integration-states",
      "/v1/integration-accounts",
      "/v1/workspace/slack-provisioning",
      "/v1/workspace/slack-provisioning/start",
      "/v1/workspace/slack-provisioning/complete",
      "/v1/workspace/slack-provisioning/confirm",
      "/v1/workspace/slack-bot",
      "/v1/company-plugins/sentry",
      "/v1/company-plugins/sentry/projects",
      "/v1/company-plugins/sentry/connect",
      "/v1/company-plugins/sentry/settings",
      "/v1/company-plugins/sentry/validate-fix",
      "/v1/company-plugins/github",
      "/v1/company-plugins/github/available-installations",
      "/v1/company-plugins/github/installations",
      "/v1/company-plugins/github/installations/{integrationId}",
      "/v1/integrations/{integrationId}/resource-options",
      "/v1/integration-accounts/{integrationId}/capability-modes/{capabilityId}",
      "/v1/integration-accounts/{integrationId}/tool-modes/{toolId}",
      "/v1/actions/{actionId}/permissions/always-allow",
      "/v1/integration-accounts/{integrationId}",
      "/v1/engine-auth/claude-code",
      "/v1/engine-auth/claude-code/usage",
      "/v1/engine-auth/codex",
      "/v1/engine-auth/codex/usage",
      "/v1/engine-auth/codex/workspace",
      "/v1/engine-auth/codex/device",
      "/v1/engine-auth/codex/device/{flowId}/poll",
      "/v1/engine-auth/infisical",
      "/v1/engine-auth/doppler",
      "/v1/engine-auth/doppler/start",
      "/v1/engine-auth/doppler/{flowId}/poll",
      "/v1/engine-auth/doppler/cancel",
      "/v1/engine-auth/infisical/start",
      "/v1/engine-auth/infisical/{flowId}/complete",
      "/v1/billing",
      "/v1/billing/usage",
      "/v1/billing/balance",
      "/v1/billing/top-ups",
      "/v1/billing/subscription-checkouts",
      "/v1/billing/portal-sessions",
      "/v1/billing/auto-refill",
      "/v1/plugins",
      "/v1/plugins/custom/preview",
      "/v1/plugins/custom",
      "/v1/plugins/{name}/custom-mcp",
      "/v1/plugins/{name}/custom-mcp/connect",
      "/v1/plugins/{name}/custom-mcp/refresh",
      "/v1/plugins/{name}/custom-mcp/disconnect",
      "/v1/plugins/{name}/custom-mcp/permissions",
      "/v1/plugins/imports/preview",
      "/v1/plugins/imports",
      "/v1/plugins/{name}",
      "/v1/plugins/{name}/archive",
      "/v1/plugins/{name}/enable",
      "/v1/plugins/{name}/disable",
      "/v1/plugins/{name}/mcp/approve",
      "/v1/plugins/{name}/mcp/revoke",
      "/v1/plugins/{name}/mcp/refresh",
      "/v1/plugins/{name}/data/delete",
      "/v1/plugins/{name}/events/{eventId}",
      "/v1/plugins/{name}/billing",
      "/v1/plugins/{name}/billing/daily-limit",
    ]);
    expect(document.components?.securitySchemes).toHaveProperty("bearerAuth");
  });

  it("rejects adapter and physical persistence names from client commands", () => {
    expect(
      CreateMessageBodySchema.safeParse({
        content: "Hello",
        engine: { type: "opencompany", schemaVersion: 1 },
        model: "provider/model",
        workspaceId: "workspace_1",
        sessionId: "goat_chat_1",
        turnId: "goat_codex_chat_turn_1",
        workosUserId: "user_1",
      }).success,
    ).toBe(false);
    expect(
      CreateTaskBodySchema.safeParse({
        goal: "Research the market",
        engine: "opencompany",
        workspaceId: "workspace_1",
        sessionId: "goat_chat_1",
        harnessSpec: {},
      }).success,
    ).toBe(false);
  });

  it("validates skill mentions and keeps physical read-model fields server-side", () => {
    expect(
      CreateMessageBodySchema.safeParse({
        content: "Use the sales skill",
        engine: { type: "opencompany", schemaVersion: 1 },
        mentions: [{ kind: "skill", id: "sales" }],
      }).success,
    ).toBe(true);
    expect(ChatReadModelSchema.safeParse("goat.chat_messages").success).toBe(false);
    expect(
      MessageReadModelSchema.safeParse({
        id: "message_1",
        conversationId: "conversation_1",
        role: "assistant",
        content: "Done",
        taskId: null,
        presentation: null,
        attachments: null,
        createdAt: "2026-08-10T00:00:00.000Z",
        updatedAt: "2026-08-10T00:00:00.000Z",
        actor_id: "must-not-cross",
      }).success,
    ).toBe(false);
    expect(
      MessageSummaryReadModelSchema.safeParse({
        id: "message_1",
        conversationId: "conversation_1",
        role: "assistant",
        content: "Done",
        taskId: null,
        presentationSummary: {
          uiMessageParts: [{ type: "reasoning", text: "Preview" }],
        },
        attachments: null,
        createdAt: "2026-08-10T00:00:00.000Z",
        updatedAt: "2026-08-10T00:00:00.000Z",
      }).success,
    ).toBe(true);
    expect(ChatReadModelSchema.safeParse("chat-messages-v2").success).toBe(true);
    expect(ReadModelSchema.safeParse("workflows-v1").success).toBe(true);
    expect(ReadModelSchema.safeParse("task-activities-v1").success).toBe(true);
    expect(ReadModelSchema.safeParse("workflow-schedules-v1").success).toBe(true);
    expect(ReadModelSchema.safeParse("task-schedules-v1").success).toBe(false);
    expect(ReadModelSchema.safeParse("integration-accounts-v1").success).toBe(true);
    expect(ReadModelSchema.safeParse("goat.workflow_read_model_v1").success).toBe(false);
    expect(
      TaskActivityReadModelSchema.safeParse({
        id: "task_activity_1",
        taskId: "task_1",
        author: "orchestrator",
        authorWorkosId: null,
        kind: "comment",
        body: "Ready for review.",
        metadata: { runId: "run_1" },
        createdAt: "2026-08-11T10:00:00.000Z",
      }).success,
    ).toBe(true);
  });

  it("requires optimistic versions without accepting tenancy or planner state", () => {
    const command = {
      expectedVersion: 2,
      name: "Weekly research",
      description: "Track changes",
      steps: [
        {
          id: "step_1",
          title: "Research",
          model: "provider/model",
          instructions: "Find material changes.",
        },
      ],
      status: "active",
      trigger: { type: "manual" },
    };
    expect(UpdateWorkflowBodySchema.safeParse(command).success).toBe(true);
    expect(
      UpdateWorkflowBodySchema.safeParse({
        ...command,
        workspaceId: "workspace_1",
        scheduleHarnessSpec: { secret: true },
      }).success,
    ).toBe(false);
  });

  it("accepts opaque skill references on Workflow invocation without persistence fields", () => {
    expect(
      InvokeWorkflowBodySchema.safeParse({
        description: "Focus on competitors.",
        attachmentIds: ["attachment_1"],
        skillIds: ["market-research"],
      }).success,
    ).toBe(true);
    expect(
      InvokeWorkflowBodySchema.safeParse({
        description: "Focus on competitors.",
        skillIds: ["market-research"],
        workspaceId: "workspace_1",
      }).success,
    ).toBe(false);
    expect(
      InvokeWorkflowBodySchema.safeParse({
        description: "Focus on competitors.",
        skillIds: Array.from({ length: 17 }, (_, index) => `skill-${index + 1}`),
      }).success,
    ).toBe(false);
  });

  it("limits invocation overrides to model settings on existing step references", () => {
    const command = {
      description: "Ship it.",
      stepModelOverrides: [
        {
          id: "step_1",
          model: "codex",
          runtimeModel: "openai/gpt-5.6-sol",
          reasoningEffort: "high",
        },
      ],
    };
    expect(InvokeWorkflowBodySchema.safeParse(command).success).toBe(true);
    expect(
      InvokeWorkflowBodySchema.safeParse({
        ...command,
        stepModelOverrides: [
          { ...command.stepModelOverrides[0], instructions: "Replace the saved instructions." },
        ],
      }).success,
    ).toBe(false);
    expect(
      InvokeWorkflowBodySchema.safeParse({
        ...command,
        stepModelOverrides: Array.from({ length: 21 }, () => command.stepModelOverrides[0]),
      }).success,
    ).toBe(false);
  });

  it("round-trips opaque versioned event cursors", () => {
    expect(encodeEventCursor(42)).toBe("v1:42");
    expect(decodeEventCursor("v1:42")).toBe(42);
    expect(() => decodeEventCursor("42")).toThrow(/cursor/i);
  });

  it("validates semantic event payloads without raw provider events", () => {
    expect(
      RunEventSchema.safeParse({
        id: "event_1",
        runId: "run_1",
        attemptId: "attempt_1",
        cursor: "v1:1",
        schemaVersion: 1,
        occurredAt: "2026-08-10T00:00:00.000Z",
        type: "tool.started",
        payload: { toolCallId: "tool_1", name: "wiki.read", rawEvent: {} },
      }).success,
    ).toBe(false);
  });

  it("accepts enriched and legacy tool event payloads", () => {
    const base = {
      id: "event_1",
      runId: "run_1",
      attemptId: "attempt_1",
      cursor: "v1:1",
      schemaVersion: 1,
      occurredAt: "2026-08-10T00:00:00.000Z",
      type: "tool.started" as const,
    };

    expect(
      RunEventSchema.safeParse({
        ...base,
        payload: { toolCallId: "tool_1", name: "codex_command" },
      }).success,
    ).toBe(true);
    expect(
      RunEventSchema.safeParse({
        ...base,
        payload: {
          toolCallId: "tool_2",
          name: "codex_command",
          label: "Run tests",
          detail: "bun test",
          kind: "execute",
          parentToolCallId: "subagent_1",
        },
      }).success,
    ).toBe(true);
  });

  it("accepts sanitized approval inputs while preserving legacy approvals", () => {
    const base = {
      id: "event_1",
      runId: "run_1",
      attemptId: "attempt_1",
      cursor: "v1:1",
      schemaVersion: 1 as const,
      occurredAt: "2026-08-10T00:00:00.000Z",
      type: "approval.requested" as const,
    };

    expect(
      RunEventSchema.safeParse({
        ...base,
        payload: {
          approvalId: "approval_1",
          kind: "use_action",
          prompt: "Approve?",
        },
      }).success,
    ).toBe(true);
    expect(
      RunEventSchema.safeParse({
        ...base,
        payload: {
          approvalId: "approval_2",
          toolCallId: "tool_2",
          kind: "use_action",
          prompt: "Approve gmail.send?",
          action: "gmail.send",
          input: {
            action: "gmail.send",
            params: { to: "customer@example.com", subject: "Hello" },
          },
        },
      }).success,
    ).toBe(true);
  });

  it("keeps approval answers exclusive to answered resolutions", () => {
    expect(
      ResolveApprovalBodySchema.safeParse({ resolution: "answered", answer: "continue" }).success,
    ).toBe(true);
    expect(
      ResolveApprovalBodySchema.safeParse({ resolution: "answered", answer: "   " }).success,
    ).toBe(false);
    expect(
      ResolveApprovalBodySchema.safeParse({ resolution: "approved", answer: "unexpected" }).success,
    ).toBe(false);
  });

  it("exposes an inferred Hono client rooted at the canonical version", () => {
    const client = createApiClient("https://api.example.test");
    expect(client.v1.messages.$url().pathname).toBe("/v1/messages");
    expect(client.v1.tasks[":taskId"].$url({ param: { taskId: "task_1" } }).pathname).toBe(
      "/v1/tasks/task_1",
    );
    expect(client.v1.runs[":runId"].events.$url({ param: { runId: "run_1" } }).pathname).toBe(
      "/v1/runs/run_1/events",
    );
  });
});
