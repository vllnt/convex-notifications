import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
  PaginationOptions,
  PaginationResult,
} from "convex/server";

import {
  DEFAULT_MAX_FANOUT,
  DEFAULT_PURGE_BATCH,
  MAX_FANOUT,
} from "../shared.js";

import type {
  ListOptions,
  NotificationsOptions,
  NotificationView,
  Parser,
} from "./types.js";

/**
 * The component's raw notification view, before the client narrows opaque host
 * data. `payload` is `unknown` here; the {@link Notifications} client runs the
 * host validator over it at its typed boundary.
 */
type RawView = {
  /* eslint-disable perfectionist/sort-object-types -- member order is emitted into the published .d.ts; a one-line disable cannot hold this order because perfectionist pins disabled members */
  notificationId: string;
  subjectRef: string;
  type: string;
  payload?: unknown;
  readAt?: number;
  createdAt: number;
  /* eslint-enable perfectionist/sort-object-types */
};

/**
 * The notifications component's function references, as exposed on the host via
 * `components.notifications`. The host's stored `payload` is opaque here
 * (`unknown`); the {@link Notifications} client narrows it at its own typed
 * boundary.
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- the interface is emitted into the published .d.ts; a type alias would drop declaration merging for consumers
export interface NotificationsComponent {
  mutations: {
    deliver: FunctionReference<
      "mutation",
      "internal",
      {
        subjectRefs: string[];
        type: string;
        // eslint-disable-next-line perfectionist/sort-object-types -- member order is emitted into the published .d.ts; reordering waits for the next major
        payload?: unknown;
        // eslint-disable-next-line perfectionist/sort-object-types -- member order is emitted into the published .d.ts; reordering waits for the next major
        maxFanOut: number;
      },
      { notificationIds: string[] }
    >;
    markRead: FunctionReference<
      "mutation",
      "internal",
      { notificationId: string; subjectRef?: string },
      null
    >;
    // eslint-disable-next-line perfectionist/sort-object-types -- member order is emitted into the published .d.ts; reordering waits for the next major
    markAllRead: FunctionReference<
      "mutation",
      "internal",
      // eslint-disable-next-line perfectionist/sort-object-types -- member order is emitted into the published .d.ts; reordering waits for the next major
      { subjectRef: string; batch: number },
      number
    >;
    purge: FunctionReference<
      "mutation",
      "internal",
      // eslint-disable-next-line perfectionist/sort-object-types -- member order is emitted into the published .d.ts; reordering waits for the next major
      { before?: number; batch: number },
      number
    >;
  };
  queries: {
    get: FunctionReference<
      "query",
      "internal",
      { notificationId: string; subjectRef?: string },
      // eslint-disable-next-line perfectionist/sort-union-types -- member order is emitted into the published .d.ts; reordering waits for the next major
      RawView | null
    >;
    list: FunctionReference<
      "query",
      "internal",
      {
        subjectRef: string;
        unreadOnly: boolean;
        // eslint-disable-next-line perfectionist/sort-object-types -- member order is emitted into the published .d.ts; reordering waits for the next major
        paginationOpts: PaginationOptions;
      },
      PaginationResult<RawView>
    >;
    unreadCount: FunctionReference<
      "query",
      "internal",
      { subjectRef: string },
      number
    >;
  };
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- the interface is emitted into the published .d.ts; a type alias would drop declaration merging for consumers
interface RunQueryCtx {
  // eslint-disable-next-line @typescript-eslint/naming-convention -- the type parameter name is emitted into the published .d.ts; renaming waits for the next major
  runQuery<Q extends FunctionReference<"query", "internal">>(
    reference: Q,
    args: FunctionArgs<Q>,
  ): Promise<FunctionReturnType<Q>>;
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- the interface is emitted into the published .d.ts; a type alias would drop declaration merging for consumers
interface RunMutationCtx {
  // eslint-disable-next-line @typescript-eslint/naming-convention -- the type parameter name is emitted into the published .d.ts; renaming waits for the next major
  runMutation<M extends FunctionReference<"mutation", "internal">>(
    reference: M,
    args: FunctionArgs<M>,
  ): Promise<FunctionReturnType<M>>;
}

// eslint-disable-next-line write-good-comments/write-good-comments -- this TSDoc ships in the published .d.ts; rewording waits for the next major
/**
 * Consumer-facing client for a per-subject directed inbox. A host mutation
 * delivers a notification to one or many opaque `subjectRef`s (fan-out); the
 * recipient's UI lists their inbox (all or unread-only, paginated, reactively in
 * Convex), reads the unread count, and marks notifications read. The host owns
 * meaning and auth — it resolves identity, decides who may deliver or read, and
 * passes opaque `subjectRef`s, a `type` tag, and arbitrary `payload` data the
 * component stores without inspecting. Pass `payloadValidator` to narrow that
 * opaque data to `TPayload` at the boundary — there is no unchecked cast.
 *
 * @typeParam TPayload - The host's notification payload type (defaults to `unknown`).
 *
 * @example
 * ```ts
 * const inbox = new Notifications(components.notifications, {
 *   payloadValidator: (value) => {
 *     if (typeof value !== "object" || value === null || !("actor" in value) || typeof value.actor !== "string") {
 *       throw new Error("Expected an actor string");
 *     }
 *     return { actor: value.actor };
 *   },
 * });
 * const { notificationIds } = await inbox.deliver(ctx, ["u1", "u2"], "mention", { actor: "u9" });
 * const count = await inbox.unreadCount(ctx, "u1");          // 1
 * const page = await inbox.list(ctx, "u1", { cursor: null, numItems: 20 }, { unreadOnly: true });
 * for (const notificationId of notificationIds) await inbox.markRead(ctx, notificationId);
 * ```
 *
 * @see https://oss.vllnt.com/packages/convex-notifications
 */
export class Notifications<TPayload = unknown> {
  private readonly payloadValidator: Parser<TPayload> | undefined;
  private readonly maxFanOut: number;

  constructor(
    private readonly component: NotificationsComponent,
    ...[options]: unknown extends TPayload
      ? [options?: NotificationsOptions<TPayload>]
      : [
          options: NotificationsOptions<TPayload> & {
            payloadValidator: Parser<TPayload>;
          },
        ]
  ) {
    const resolvedOptions = options ?? {};
    this.payloadValidator = resolvedOptions.payloadValidator;
    this.maxFanOut = resolvedOptions.maxFanOut ?? DEFAULT_MAX_FANOUT;
    if (
      !Number.isFinite(this.maxFanOut) ||
      !Number.isInteger(this.maxFanOut) ||
      this.maxFanOut < 1 ||
      this.maxFanOut > MAX_FANOUT
    ) {
      throw new RangeError(
        `maxFanOut must be an integer between 1 and ${MAX_FANOUT}`,
      );
    }
  }

  /** Narrow an opaque value through a host parser; pass `undefined` and unset parsers through. */
  private parse(value: unknown): TPayload | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (this.payloadValidator === undefined) {
      return value as TPayload;
    }
    return this.payloadValidator(value);
  }

  /** Project a raw component view into the typed, validated client view. */
  private view(raw: RawView): NotificationView<TPayload> {
    const payload = this.parse(raw.payload);
    return {
      notificationId: raw.notificationId,
      subjectRef: raw.subjectRef,
      type: raw.type,
      ...(payload === undefined ? {} : { payload }),
      ...(raw.readAt === undefined ? {} : { readAt: raw.readAt }),
      createdAt: raw.createdAt,
    };
  }

  /**
   * Deliver one notification to each recipient — the fan-out. `subjects` is a
   * single opaque `subjectRef` or an array of them; `type` tags the
   * notification; `payload` is opaque host data validated against
   * `payloadValidator` before storage. Returns one minted `notificationId` per
   * recipient, in order. Rejects an empty or over-`maxFanOut` recipient set,
   * and a `type` or `subjectRef` that is empty or over 512 characters (Unicode
   * code points) with `INVALID_TYPE` / `INVALID_SUBJECT_REF`.
   */
  // eslint-disable-next-line max-params -- published positional signature; an options object would break callers, so it waits for the next major
  async deliver(
    ctx: RunMutationCtx,
    subjects: string | string[],
    type: string,
    payload?: TPayload,
  ): Promise<{ notificationIds: string[] }> {
    return ctx.runMutation(this.component.mutations.deliver, {
      maxFanOut: this.maxFanOut,
      payload: payload === undefined ? undefined : this.parse(payload),
      subjectRefs: Array.isArray(subjects) ? subjects : [subjects],
      type,
    });
  }

  /**
   * Mark one notification read (idempotent). Rejects a missing id (`NOT_FOUND`).
   * Pass the authenticated recipient as `opts.subjectRef` so the component only
   * marks a notification addressed to them; any other recipient's id is
   * `NOT_FOUND`. Without it the id alone is trusted (the host must have
   * authorized it).
   */
  markRead(
    ctx: RunMutationCtx,
    notificationId: string,
    // eslint-disable-next-line unicorn/prevent-abbreviations -- the parameter name is emitted into the published .d.ts; renaming waits for the next major
    opts: { subjectRef?: string } = {},
  ): Promise<null> {
    return ctx.runMutation(this.component.mutations.markRead, {
      notificationId,
      ...(opts.subjectRef === undefined ? {} : { subjectRef: opts.subjectRef }),
    });
  }

  /**
   * Mark every unread notification for `subjectRef` read, in bounded batches
   * (the component self-reschedules until the tail is clean). Returns the count
   * marked in the first pass.
   */
  markAllRead(
    ctx: RunMutationCtx,
    subjectRef: string,
    // eslint-disable-next-line unicorn/prevent-abbreviations -- the parameter name is emitted into the published .d.ts; renaming waits for the next major
    opts: { batch?: number } = {},
  ): Promise<number> {
    return ctx.runMutation(this.component.mutations.markAllRead, {
      batch: opts.batch ?? DEFAULT_PURGE_BATCH,
      subjectRef,
    });
  }

  /**
   * The current notification for `notificationId`, or `null` if none is held.
   * With `opts.subjectRef`, a notification addressed to another recipient
   * is also `null`.
   */
  async get(
    ctx: RunQueryCtx,
    notificationId: string,
    // eslint-disable-next-line unicorn/prevent-abbreviations -- the parameter name is emitted into the published .d.ts; renaming waits for the next major
    opts: { subjectRef?: string } = {},
  ): Promise<NotificationView<TPayload> | null> {
    const raw = await ctx.runQuery(this.component.queries.get, {
      notificationId,
      ...(opts.subjectRef === undefined ? {} : { subjectRef: opts.subjectRef }),
    });
    // eslint-disable-next-line unicorn/no-null -- the published return type is `| null`; returning undefined would break callers
    return raw === null ? null : this.view(raw);
  }

  /**
   * Page a subject's inbox, newest first. Pass `{ unreadOnly: true }` to page
   * only unread notifications. Returns the standard Convex pagination envelope
   * with each row narrowed to the typed view.
   */
  // eslint-disable-next-line max-params -- published positional signature; an options object would break callers, so it waits for the next major
  async list(
    ctx: RunQueryCtx,
    subjectRef: string,
    paginationOpts: PaginationOptions,
    // eslint-disable-next-line unicorn/prevent-abbreviations -- the parameter name is emitted into the published .d.ts; renaming waits for the next major
    opts: ListOptions = {},
  ): Promise<PaginationResult<NotificationView<TPayload>>> {
    const result = await ctx.runQuery(this.component.queries.list, {
      paginationOpts,
      subjectRef,
      unreadOnly: opts.unreadOnly ?? false,
    });
    return { ...result, page: result.page.map((raw) => this.view(raw)) };
  }

  /** The number of unread notifications for `subjectRef`. */
  unreadCount(ctx: RunQueryCtx, subjectRef: string): Promise<number> {
    return ctx.runQuery(this.component.queries.unreadCount, { subjectRef });
  }

  /**
   * Delete read notifications whose `createdAt < before` in bounded batches,
   * oldest first. `before` defaults to the server clock minus 30 days; `batch` caps each pass
   * and the sweep self-reschedules until the read tail is clean. Returns the
   * count removed in the first pass. Unread notifications are never purged. The
   * built-in daily cron drives this automatically.
   */
  purge(
    ctx: RunMutationCtx,
    // eslint-disable-next-line perfectionist/sort-object-types, unicorn/prevent-abbreviations -- member order is emitted into the published .d.ts; reordering waits for the next major; the parameter name is emitted into the published .d.ts; renaming waits for the next major
    opts: { before?: number; batch?: number } = {},
  ): Promise<number> {
    return ctx.runMutation(this.component.mutations.purge, {
      batch: opts.batch ?? DEFAULT_PURGE_BATCH,
      ...(opts.before === undefined ? {} : { before: opts.before }),
    });
  }
}

// eslint-disable-next-line unicorn/prefer-export-from -- the re-export form is emitted into the published .d.ts; changing it waits for the next major
export type { ListOptions, NotificationsOptions, NotificationView, Parser };
