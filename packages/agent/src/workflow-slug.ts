export const WORKFLOW_NAME_MAX_LENGTH = 64;

// Slugs are the stable identity behind workflow mentions and URLs, so they stay
// lowercase, hyphenated, and bounded even when the workflow's display name changes.
const WORKFLOW_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/u;

export function isValidWorkflowSlug(value: unknown): value is string {
  return typeof value === "string" && WORKFLOW_SLUG_PATTERN.test(value);
}

export function workflowSlugFromName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+/u, "")
    .slice(0, WORKFLOW_NAME_MAX_LENGTH)
    .replace(/-+$/u, "");
  return slug || "workflow";
}
