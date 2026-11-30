import { type LogFields, setExceptionReporter } from "@opencompany/observability";
import * as Sentry from "@sentry/nextjs";

type SentryEvent = Parameters<NonNullable<Parameters<typeof Sentry.init>[0]["beforeSend"]>>[0];
type SentryBreadcrumb = Parameters<
  NonNullable<Parameters<typeof Sentry.init>[0]["beforeBreadcrumb"]>
>[0];
type SentryDataCollection = NonNullable<Parameters<typeof Sentry.init>[0]["dataCollection"]>;

export const sentryDataCollection = {
  userInfo: false,
  cookies: false,
  httpHeaders: {
    request: { deny: ["forwarded", "-ip", "remote-", "via", "-user"] },
    response: { deny: ["forwarded", "-ip", "remote-", "via", "-user"] },
  },
  httpBodies: [],
  urlQueryParams: { deny: ["forwarded", "-ip", "remote-", "via", "-user"] },
  genAI: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  graphQL: { document: false, variables: false },
} satisfies SentryDataCollection;

export function scrubSentryEvent(event: SentryEvent): SentryEvent | null {
  if (hasOnlyInjectedBrowserScriptFrames(event)) return null;

  if (event.request) {
    const { method, url } = event.request;
    event.request = {
      ...(method ? { method } : {}),
      ...(url ? { url: url.split(/[?#]/, 1)[0] } : {}),
    };
  }

  const userId = event.user?.id;
  event.user = {
    ...(userId ? { id: userId } : {}),
    // Better Stack replaces null with the ingest connection IP; an explicit zero address remains
    // anonymous and also prevents Sentry's post-beforeSend {{auto}} inference.
    ip_address: "0.0.0.0",
  };

  return event;
}

function hasOnlyInjectedBrowserScriptFrames(event: SentryEvent): boolean {
  const filenames =
    event.exception?.values?.flatMap((exception) =>
      (exception.stacktrace?.frames ?? [])
        .map((frame) => frame.filename)
        .filter((filename): filename is string => Boolean(filename)),
    ) ?? [];

  return filenames.length > 0 && filenames.every(isInjectedBrowserScriptFilename);
}

function isInjectedBrowserScriptFilename(filename: string): boolean {
  return (
    /^(?:chrome|moz|safari-web)-extension:\/\//i.test(filename) ||
    /^app:\/\/\/userscript\.html(?:[?#]|$)/i.test(filename)
  );
}

export function scrubSentryBreadcrumb(breadcrumb: SentryBreadcrumb): SentryBreadcrumb | null {
  return breadcrumb.category === "console" ? null : breadcrumb;
}

export function installSentryExceptionReporter() {
  setExceptionReporter({
    captureException(error, fields) {
      Sentry.withScope((scope) => {
        applyFields(scope, fields);
        Sentry.captureException(error);
      });
    },
    flush() {
      return Sentry.flush(2_000);
    },
  });
}

function applyFields(scope: Sentry.Scope, fields: LogFields) {
  if (typeof fields.user_id === "string" && fields.user_id) {
    scope.setUser({ id: fields.user_id });
  }

  scope.setContext("opencompany", fields);
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      scope.setTag(key, String(value));
    }
  }
}
