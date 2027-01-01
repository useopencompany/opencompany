import { describe, expect, it, vi } from "vitest";
import { wikis, workspaceMembers, workspaces } from "./product-schema";
import { createWorkspaceForUser } from "./workspaces";

describe("opencompany workspace creation", () => {
  it("creates the workspace, its creator membership, and its default wiki in one transaction", async () => {
    const insertedRows: Array<{ table: unknown; values: Record<string, unknown> }> = [];
    const insert = vi.fn((table: unknown) => ({
      values: vi.fn((values: Record<string, unknown>) => {
        insertedRows.push({ table, values });
        if (table === workspaces) {
          return { returning: vi.fn(async () => [values]) };
        }
        return Promise.resolve();
      }),
    }));
    const transaction = vi.fn(async (callback: (tx: { insert: typeof insert }) => unknown) =>
      callback({ insert }),
    );
    const execute = vi.fn(async () => []);

    const result = await createWorkspaceForUser(
      {
        workspaceId: "workspace_new",
        workosOrganizationId: "org_new",
        userWorkosId: "user_123",
        name: "  Analytical Co  ",
        slug: "analytical-co",
      },
      { db: { transaction, execute } },
    );

    expect(result.workspace).toEqual(
      expect.objectContaining({
        id: "workspace_new",
        workosOrganizationId: "org_new",
        name: "Analytical Co",
        slug: "analytical-co",
      }),
    );
    expect(transaction).toHaveBeenCalledOnce();
    expect(insertedRows.some((row) => row.table === workspaceMembers)).toBe(true);
    // The default wiki is created in the same transaction, so no entry point can ever resolve a
    // workspace with no wiki to write to.
    expect(insertedRows.find((row) => row.table === wikis)?.values).toMatchObject({
      workspaceId: "workspace_new",
      name: "Company",
      slug: "company",
      access: "workspace",
      isDefault: true,
    });
    expect(execute).toHaveBeenCalledTimes(2);
  });
});
