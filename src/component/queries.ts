import { DirectAggregate } from "@convex-dev/aggregate";
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import { components } from "./_generated/api.js";
import type { Doc } from "./_generated/dataModel.js";
import { query } from "./_generated/server.js";
import { notificationView } from "./validators.js";

// eslint-disable-next-line @typescript-eslint/naming-convention -- DirectAggregate requires these key names in its type parameter
type UnreadAggregate = { Id: string; Key: number; Namespace: string };
const unreadAggregate = new DirectAggregate<UnreadAggregate>(
  components.aggregate,
);

/** Project a stored notification row to its public view (drops internal fields). */
function view(row: Doc<"notifications">) {
  return {
    notificationId: row.notificationId,
    subjectRef: row.subjectRef,
    type: row.type,
    ...(row.payload === undefined ? {} : { payload: row.payload }),
    ...(row.readAt === undefined ? {} : { readAt: row.readAt }),
    createdAt: row.createdAt,
  };
}

/**
 * The current notification for `notificationId`, or `null` if none is held.
 * With `subjectRef`, a notification addressed to a different recipient is
 * reported as `null`, never returned.
 */
export const get = query({
  args: { notificationId: v.string(), subjectRef: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("notifications")
      .withIndex("by_notification_id", (q) =>
        q.eq("notificationId", args.notificationId),
      )
      .unique();
    if (
      row === null ||
      (args.subjectRef !== undefined && row.subjectRef !== args.subjectRef)
    ) {
      return null;
    }
    return view(row);
  },
  returns: v.union(v.null(), notificationView),
});

/**
 * Page a subject's inbox, newest first. With `unreadOnly` set, only unread
 * notifications are returned via the `by_subject_read_created` index
 * (`read == false`); otherwise the whole inbox is paged via `by_subject_created`.
 * Takes the standard Convex `paginationOpts` and returns the standard paginated
 * envelope (`page`, `isDone`, `continueCursor`) so the host renders an inbox
 * reactively. A read for one subject never spans another subject's rows — the
 * index is subject-bounded.
 */
export const list = query({
  args: {
    subjectRef: v.string(),
    unreadOnly: v.boolean(),
    // eslint-disable-next-line perfectionist/sort-objects -- member order is emitted into the published .d.ts; reordering waits for the next major
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const result = args.unreadOnly
      ? await ctx.db
          .query("notifications")
          .withIndex("by_subject_read_created", (q) =>
            q.eq("subjectRef", args.subjectRef).eq("read", false),
          )
          .order("desc")
          .paginate(args.paginationOpts)
      : await ctx.db
          .query("notifications")
          .withIndex("by_subject_created", (q) =>
            q.eq("subjectRef", args.subjectRef),
          )
          .order("desc")
          .paginate(args.paginationOpts);
    return { ...result, page: result.page.map(view) };
  },
  returns: v.object({
    continueCursor: v.string(),
    isDone: v.boolean(),
    page: v.array(notificationView),
    pageStatus: v.optional(
      v.union(
        v.literal("SplitRecommended"),
        v.literal("SplitRequired"),
        v.null(),
      ),
    ),
    splitCursor: v.optional(v.union(v.string(), v.null())),
  }),
});

// eslint-disable-next-line write-good-comments/write-good-comments -- this TSDoc ships in the published .d.ts; rewording waits for the next major
/**
 * Count a subject's unread notifications in logarithmic time through the nested
 * official aggregate component. The aggregate namespace is the opaque subjectRef,
 * so one subject's count never spans another inbox.
 */
export const unreadCount = query({
  args: { subjectRef: v.string() },
  handler: (ctx, args) =>
    unreadAggregate.count(ctx, { namespace: args.subjectRef }),
  returns: v.number(),
});
