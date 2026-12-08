import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import { query } from "./_generated/server";
import { alerts, inbox, strictInbox } from "./clients";
import { notificationView, paginated } from "./validators";

export const get = query({
  args: { notificationId: v.string(), subjectRef: v.optional(v.string()) },
  handler: (ctx, a) =>
    inbox.get(
      ctx,
      a.notificationId,
      a.subjectRef === undefined ? {} : { subjectRef: a.subjectRef },
    ),
  returns: v.union(v.null(), notificationView),
});

export const list = query({
  args: {
    paginationOpts: paginationOptsValidator,
    subjectRef: v.string(),
    unreadOnly: v.optional(v.boolean()),
  },
  handler: (ctx, a) =>
    inbox.list(
      ctx,
      a.subjectRef,
      a.paginationOpts,
      a.unreadOnly === undefined ? {} : { unreadOnly: a.unreadOnly },
    ),
  returns: paginated,
});

export const unreadCount = query({
  args: { subjectRef: v.string() },
  handler: (ctx, a) => inbox.unreadCount(ctx, a.subjectRef),
  returns: v.number(),
});

export const unreadCountAlert = query({
  args: { subjectRef: v.string() },
  handler: (ctx, a) => alerts.unreadCount(ctx, a.subjectRef),
  returns: v.number(),
});

export const getStrict = query({
  args: { notificationId: v.string() },
  handler: (ctx, a) => strictInbox.get(ctx, a.notificationId),
  returns: v.union(v.null(), notificationView),
});

export const listStrict = query({
  args: { paginationOpts: paginationOptsValidator, subjectRef: v.string() },
  handler: (ctx, a) => strictInbox.list(ctx, a.subjectRef, a.paginationOpts),
  returns: paginated,
});

export const getPref = query({
  args: { subjectRef: v.string() },
  handler: async (ctx, { subjectRef }) => {
    const row = await ctx.db
      .query("prefs")
      .withIndex("by_subject", (q) => q.eq("subjectRef", subjectRef))
      .unique();
    return row?.channel ?? null;
  },
  returns: v.union(v.null(), v.string()),
});
