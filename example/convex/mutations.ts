import { v } from "convex/values";

import { components } from "./_generated/api";
import { mutation } from "./_generated/server";
import { alerts, inbox, strictInbox } from "./clients";
import { payloadValue } from "./validators";

export const deliver = mutation({
  args: {
    payload: v.optional(payloadValue),
    subjectRefs: v.array(v.string()),
    type: v.string(),
  },
  // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- passes raw host data on purpose, so the client's payloadValidator is what accepts or rejects it
  handler: (ctx, a) => inbox.deliver(ctx, a.subjectRefs, a.type, a.payload),
  returns: v.object({ notificationIds: v.array(v.string()) }),
});

export const deliverRaw = mutation({
  args: {
    maxFanOut: v.number(),
    subjectRefs: v.array(v.string()),
    type: v.string(),
  },
  handler: (ctx, args) =>
    ctx.runMutation(components.notifications.mutations.deliver, args),
  returns: v.object({ notificationIds: v.array(v.string()) }),
});

export const deliverOne = mutation({
  args: {
    payload: v.optional(payloadValue),
    subjectRef: v.string(),
    type: v.string(),
  },
  // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- passes raw host data on purpose, so the client's payloadValidator is what accepts or rejects it
  handler: (ctx, a) => inbox.deliver(ctx, a.subjectRef, a.type, a.payload),
  returns: v.object({ notificationIds: v.array(v.string()) }),
});

export const markRead = mutation({
  args: { notificationId: v.string(), subjectRef: v.optional(v.string()) },
  handler: (ctx, a) =>
    inbox.markRead(
      ctx,
      a.notificationId,
      a.subjectRef === undefined ? {} : { subjectRef: a.subjectRef },
    ),
  returns: v.null(),
});

export const markAllRead = mutation({
  args: { batch: v.optional(v.number()), subjectRef: v.string() },
  handler: (ctx, a) =>
    inbox.markAllRead(
      ctx,
      a.subjectRef,
      a.batch === undefined ? {} : { batch: a.batch },
    ),
  returns: v.number(),
});

export const purge = mutation({
  args: { batch: v.optional(v.number()), before: v.optional(v.number()) },
  handler: (ctx, a) =>
    inbox.purge(ctx, {
      ...(a.batch === undefined ? {} : { batch: a.batch }),
      ...(a.before === undefined ? {} : { before: a.before }),
    }),
  returns: v.number(),
});

/** Named-mount variants — prove a second instance is independent. */
export const deliverAlert = mutation({
  args: { subjectRef: v.string(), type: v.string() },
  handler: (ctx, a) => alerts.deliver(ctx, a.subjectRef, a.type),
  returns: v.object({ notificationIds: v.array(v.string()) }),
});

export const purgeAlert = mutation({
  args: {},
  handler: (ctx) => alerts.purge(ctx),
  returns: v.number(),
});

/** Strict-client variants — exercise the payload validator and the fan-out cap. */
export const deliverStrict = mutation({
  args: { payload: payloadValue, subjectRefs: v.array(v.string()) },
  handler: (ctx, a) =>
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- passes raw host data on purpose, so the client's payloadValidator is what accepts or rejects it
    strictInbox.deliver(ctx, a.subjectRefs, "mention", a.payload),
  returns: v.object({ notificationIds: v.array(v.string()) }),
});

/**
 * Host-side preference helper — writes the host's own `prefs` table, outside the component's sandbox, proving host/component table isolation.
 */
export const setPref = mutation({
  args: { channel: v.string(), subjectRef: v.string() },
  handler: async (ctx, { channel, subjectRef }) => {
    await ctx.db.insert("prefs", { channel, subjectRef });
    return null;
  },
  returns: v.null(),
});
