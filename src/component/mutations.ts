import { DirectAggregate } from "@convex-dev/aggregate";
import { ConvexError, getConvexSize, v, type Value } from "convex/values";

import {
  DEFAULT_RETENTION_MS,
  MAX_DELIVER_WRITE_BYTES,
  MAX_FANOUT,
  MAX_PURGE_BATCH,
  MAX_REF_LENGTH,
} from "../shared.js";

import { api, components } from "./_generated/api.js";
import { mutation } from "./_generated/server.js";
import { jsonValue } from "./validators.js";

// eslint-disable-next-line @typescript-eslint/naming-convention -- DirectAggregate requires these key names in its type parameter
type UnreadAggregate = { Id: string; Key: number; Namespace: string };
const unreadAggregate = new DirectAggregate<UnreadAggregate>(
  components.aggregate,
);

/** Rejects a bad `maxFanOut`, an empty recipient list, or one over `maxFanOut`. */
function assertFanOut(recipients: number, maxFanOut: number): void {
  if (
    !Number.isFinite(maxFanOut) ||
    !Number.isInteger(maxFanOut) ||
    maxFanOut < 1 ||
    maxFanOut > MAX_FANOUT
  ) {
    throw new ConvexError({
      code: "INVALID_MAX_FANOUT",
      message: `maxFanOut must be an integer between 1 and ${MAX_FANOUT}`,
    });
  }
  if (recipients === 0) {
    throw new ConvexError({
      code: "EMPTY_FANOUT",
      message: "deliver requires at least one subjectRef",
    });
  }
  if (recipients > maxFanOut) {
    throw new ConvexError({
      code: "FANOUT_TOO_LARGE",
      message: `deliver fan-out of ${recipients} exceeds maxFanOut ${maxFanOut}`,
    });
  }
}

/**
 * Rejects rows whose own bytes pass Convex's write limit for one transaction.
 * Convex also counts system fields, indexes and the unread counter, so this
 * never exceeds what the insert writes. The payload field is the same in every
 * row, so the check measures it once, from `payloadOnly` (`{ payload }`).
 */
function assertWriteSize(rows: readonly Value[], payloadOnly: Value): void {
  const payloadField = getConvexSize(payloadOnly) - getConvexSize({});
  let rowBytes = 0;
  for (const row of rows) {
    rowBytes += getConvexSize(row) + payloadField;
  }
  if (rowBytes > MAX_DELIVER_WRITE_BYTES) {
    throw new ConvexError({
      code: "PAYLOAD_TOO_LARGE",
      message: `deliver to ${rows.length} recipients would write ${rowBytes} bytes, over the ${MAX_DELIVER_WRITE_BYTES}-byte limit`,
    });
  }
}

function validateBatch(batch: number): void {
  if (
    !Number.isFinite(batch) ||
    !Number.isInteger(batch) ||
    batch < 1 ||
    batch > MAX_PURGE_BATCH
  ) {
    throw new ConvexError({
      code: "INVALID_BATCH",
      message: `batch must be an integer between 1 and ${MAX_PURGE_BATCH}`,
    });
  }
}

function requireText(value: string, code: string, name: string): void {
  if (value === "") {
    throw new ConvexError({
      code,
      message: `${name} must be a non-empty string`,
    });
  }
}

/**
 * Whether `value` is longer than `MAX_REF_LENGTH` Unicode code points. A code
 * point is at most two UTF-16 code units, so only lengths between the cap and
 * twice the cap need counting.
 */
function exceedsRefLength(value: string): boolean {
  if (value.length <= MAX_REF_LENGTH) return false;
  if (value.length > 2 * MAX_REF_LENGTH) return true;
  // eslint-disable-next-line @typescript-eslint/no-misused-spread -- counts Unicode code points on purpose; the documented limit is in code points
  return [...value].length > MAX_REF_LENGTH;
}

/** `requireText` plus the stored-ref cap; only `deliver` writes refs, so only it calls this. */
function requireStoredRef(value: string, code: string, name: string): void {
  requireText(value, code, name);
  if (exceedsRefLength(value)) {
    throw new ConvexError({
      code,
      message: `${name} must be at most ${MAX_REF_LENGTH} characters (Unicode code points)`,
    });
  }
}

/**
 * Deliver one notification to each of `subjectRefs` — the directed-inbox
 * fan-out. Every recipient gets its own freshly-minted `notificationId`
 * (component-generated via `crypto.randomUUID()`; the host names the recipient,
 * not the row) inserted unread (`read: false`) with `createdAt` stamped from the
 * server clock (`Date.now()` inside the handler — never caller-supplied). The
 * host owns the meaning of `type` and the opaque `payload`.
 *
 * `subjectRefs` must be non-empty and within `maxFanOut`; an empty list throws
 * `ConvexError({ code: "EMPTY_FANOUT" })` and an over-cap list throws
 * `ConvexError({ code: "FANOUT_TOO_LARGE" })` so a runaway fan-out cannot
 * write an unbounded number of rows in one mutation.
 *
 * Rejects an empty `type` (`INVALID_TYPE`) or `subjectRef`
 * (`INVALID_SUBJECT_REF`), or one over `MAX_REF_LENGTH` (512) Unicode code
 * points, before writing anything. Every row stores its own copy of `payload`,
 * so a call whose rows alone pass Convex's 16 MiB write limit
 * (`MAX_DELIVER_WRITE_BYTES`) throws `PAYLOAD_TOO_LARGE`, also before writing.
 *
 * @returns the minted `notificationId`s, one per recipient, in `subjectRefs`
 *   order.
 */
export const deliver = mutation({
  args: {
    subjectRefs: v.array(v.string()),
    type: v.string(),
    // eslint-disable-next-line perfectionist/sort-objects -- member order is emitted into the published .d.ts; reordering waits for the next major
    payload: v.optional(jsonValue),
    // eslint-disable-next-line perfectionist/sort-objects -- member order is emitted into the published .d.ts; reordering waits for the next major
    maxFanOut: v.number(),
  },
  handler: async (ctx, args) => {
    assertFanOut(args.subjectRefs.length, args.maxFanOut);
    requireStoredRef(args.type, "INVALID_TYPE", "type");
    for (const subjectRef of args.subjectRefs) {
      requireStoredRef(subjectRef, "INVALID_SUBJECT_REF", "subjectRef");
    }
    const now = Date.now();
    const rows = args.subjectRefs.map((subjectRef) => ({
      createdAt: now,
      notificationId: crypto.randomUUID(),
      read: false,
      subjectRef,
      type: args.type,
    }));
    assertWriteSize(rows, { payload: args.payload });
    for (const row of rows) {
      await ctx.db.insert("notifications", { ...row, payload: args.payload });
      await unreadAggregate.insert(ctx, {
        id: row.notificationId,
        key: now,
        namespace: row.subjectRef,
      });
    }
    return { notificationIds: rows.map((row) => row.notificationId) };
  },
  returns: v.object({ notificationIds: v.array(v.string()) }),
});

/**
 * Mark one notification read, stamping `readAt` from the server clock. Marking
 * an already-read notification is a no-op (idempotent) so a double-tap or a
 * replayed client call never churns the timestamp.
 *
 * Pass `subjectRef` to scope the mark to a recipient: a notification addressed
 * to anyone else is treated as absent, so a host that forwards the caller's own
 * `subjectRef` can never mark another recipient's notification by id.
 *
 * @throws `ConvexError({ code: "NOT_FOUND" })` when no notification has
 *   `notificationId` (or, with `subjectRef`, none addressed to that recipient).
 */
export const markRead = mutation({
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
      throw new ConvexError({
        code: "NOT_FOUND",
        message: `notification "${args.notificationId}" not found`,
      });
    }
    if (row.read) {
      return null;
    }
    await unreadAggregate.delete(ctx, {
      id: row.notificationId,
      key: row.createdAt,
      namespace: row.subjectRef,
    });
    await ctx.db.patch("notifications", row._id, {
      read: true,
      readAt: Date.now(),
    });
    return null;
  },
  returns: v.null(),
});

/**
 * Mark every unread notification for `subjectRef` read in bounded batches,
 * oldest first via the `by_subject_read_created` index (the unread slice is
 * `read == false`). Stamps each `readAt` from one server-clock read so a single
 * mark-all pass shares a timestamp. If a full batch was marked there may be more,
 * so the pass self-reschedules through `ctx.scheduler` until the unread tail is
 * clean. Idempotent — an already-empty unread inbox marks nothing.
 *
 * @returns the count marked in this pass.
 */
export const markAllRead = mutation({
  // eslint-disable-next-line perfectionist/sort-objects -- member order is emitted into the published .d.ts; reordering waits for the next major
  args: { subjectRef: v.string(), batch: v.number() },
  handler: async (ctx, args) => {
    validateBatch(args.batch);
    requireText(args.subjectRef, "INVALID_SUBJECT_REF", "subjectRef");
    const now = Date.now();
    const unread = await ctx.db
      .query("notifications")
      .withIndex("by_subject_read_created", (q) =>
        q.eq("subjectRef", args.subjectRef).eq("read", false),
      )
      .take(args.batch);

    for (const row of unread) {
      await unreadAggregate.delete(ctx, {
        id: row.notificationId,
        key: row.createdAt,
        namespace: row.subjectRef,
      });
      await ctx.db.patch("notifications", row._id, { read: true, readAt: now });
    }

    if (unread.length === args.batch) {
      await ctx.scheduler.runAfter(0, api.mutations.markAllRead, {
        batch: args.batch,
        subjectRef: args.subjectRef,
      });
    }
    return unread.length;
  },
  returns: v.number(),
});

/**
 * Delete up to `batch` **read** notifications whose `createdAt < before`, oldest
 * first across all subjects via the `by_read_created` index. `before` defaults
 * to the server clock minus the 30-day retention window when omitted. Unread
 * notifications are never purged. If a full batch was removed there may be more,
 * so the sweep self-reschedules through `ctx.scheduler` until the read tail is
 * clean. Idempotent — only ever removes
 * already-read, past-retention rows. The built-in daily cron drives this
 * automatically.
 */
export const purge = mutation({
  // eslint-disable-next-line perfectionist/sort-objects -- member order is emitted into the published .d.ts; reordering waits for the next major
  args: { before: v.optional(v.number()), batch: v.number() },
  handler: async (ctx, args) => {
    validateBatch(args.batch);
    if (args.before !== undefined && !Number.isFinite(args.before)) {
      throw new ConvexError({
        code: "INVALID_BEFORE",
        message: "before must be finite",
      });
    }
    const before = args.before ?? Date.now() - DEFAULT_RETENTION_MS;

    const stale = await ctx.db
      .query("notifications")
      .withIndex("by_read_created", (q) =>
        q.eq("read", true).lt("createdAt", before),
      )
      .take(args.batch);

    for (const row of stale) {
      await ctx.db.delete("notifications", row._id);
    }
    const removed = stale.length;

    if (removed === args.batch) {
      await ctx.scheduler.runAfter(0, api.mutations.purge, {
        batch: args.batch,
        before,
      });
    }
    return removed;
  },
  returns: v.number(),
});
