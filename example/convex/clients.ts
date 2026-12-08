import { Notifications } from "../../src/client";

import { components } from "./_generated/api";

/**
 * Host-app wrappers. The host owns auth: resolve identity here, then pass opaque
 * `subjectRef`s, a `type` tag, and opaque `payload` into the client. Time is
 * server-sourced inside the component — there is no `now` override to pass.
 */
export const inbox = new Notifications<number | string | { actor: string }>(
  components.notifications,
  {
    payloadValidator: (value) => {
      if (typeof value === "string" || typeof value === "number") return value;
      if (
        typeof value === "object" &&
        value !== null &&
        typeof (value as { actor?: unknown }).actor === "string"
      ) {
        return value as { actor: string };
      }
      throw new Error("invalid payload");
    },
  },
);

/** A second client on the named `alerts` mount — proves mount-safe isolation. */
export const alerts = new Notifications(components.alerts);

/**
 * A strict client that validates the payload against a host parser and caps
 * fan-out low — proves the `payloadValidator` boundary and the `maxFanOut` cap.
 */
export const strictInbox = new Notifications<{ actor: string }>(
  components.notifications,
  {
    maxFanOut: 2,
    payloadValidator: (value) => {
      if (
        typeof value !== "object" ||
        value === null ||
        typeof (value as { actor?: unknown }).actor !== "string"
      ) {
        throw new Error("invalid payload: expected { actor: string }");
      }
      return value as { actor: string };
    },
  },
);
