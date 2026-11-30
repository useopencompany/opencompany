import { isObservabilityEnabled } from "@opencompany/observability";
import * as Sentry from "@sentry/nextjs";
import {
  installSentryExceptionReporter,
  scrubSentryBreadcrumb,
  scrubSentryEvent,
  sentryDataCollection,
} from "@/lib/sentry-reporter";

const dsn = process.env.NEXT_PUBLIC_BETTER_STACK_ERRORS_DSN?.trim();

if (isObservabilityEnabled() && dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_OBSERVABILITY_ENV ?? "development",
    release: process.env.NEXT_PUBLIC_OBSERVABILITY_RELEASE,
    dataCollection: sentryDataCollection,
    tracesSampleRate: 0,
    beforeSend: scrubSentryEvent,
    beforeBreadcrumb: scrubSentryBreadcrumb,
  });
  installSentryExceptionReporter();
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
