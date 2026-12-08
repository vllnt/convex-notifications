import { DirectAggregate } from "@convex-dev/aggregate";
import type { FunctionReference } from "convex/server";
import { ConvexError, v } from "convex/values";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { Notifications } from "../../src/client";
import { components as componentInternals } from "../../src/component/_generated/api";
import { mutation as componentMutation } from "../../src/component/_generated/server";
import crons, { PURGE_BATCH, PURGE_INTERVAL } from "../../src/component/crons";
import componentSchema from "../../src/component/schema";
import { DEFAULT_RETENTION_MS, MAX_REF_LENGTH } from "../../src/shared";
import { register } from "../../src/test";

import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

/** The first id `deliver` returned; throws (failing the test) when there is none. */
function firstId(ids: string[]): string {
  const [id] = ids;
  if (id === undefined) throw new Error("deliver returned no notification id");
  return id;
}

/** Asserts that `promise` rejects with a `ConvexError` whose `data.code` is `code`. */
async function expectErrorCode(
  promise: Promise<unknown>,
  code: string,
): Promise<void> {
  const error: unknown = await promise.then(
    () => "no error",
    (error_: unknown) => error_,
  );
  if (!(error instanceof ConvexError)) {
    throw new Error(
      `expected a ConvexError with code ${code}, got ${String(error)}`,
    );
  }
  expect(error.data).toMatchObject({ code });
}

/**
 * Test-only stand-in for an older component version (0.1.x) that stored any
 * `subjectRef` / `type` length: writes the row and its unread-count entry
 * the way that version's `deliver` did, with no length check.
 */
// eslint-disable-next-line @typescript-eslint/naming-convention -- DirectAggregate requires these key names in its type parameter
type LegacyAggregate = { Id: string; Key: number; Namespace: string };
const legacyAggregate = new DirectAggregate<LegacyAggregate>(
  componentInternals.aggregate,
);
const legacySeed = componentMutation({
  args: {
    notificationId: v.string(),
    subjectRef: v.string(),
    type: v.string(),
  },
  handler: async (ctx, args) => {
    const createdAt = Date.now();
    await ctx.db.insert("notifications", { ...args, createdAt, read: false });
    await legacyAggregate.insert(ctx, {
      id: args.notificationId,
      key: createdAt,
      namespace: args.subjectRef,
    });
    return null;
  },
  returns: v.null(),
});
const componentModules = import.meta.glob("../../src/component/**/*.ts");
type LegacySeedApi = {
  legacySeed: {
    seed: FunctionReference<
      "mutation",
      "public",
      { notificationId: string; subjectRef: string; type: string },
      null
    >;
  };
};

/** Like `setup()`, with the test-only `legacySeed:seed` module added to the default mount. */
function setupWithLegacySeed() {
  const t = setup();
  const mount = t.registerComponent<LegacySeedApi>(
    "notifications",
    componentSchema,
    {
      ...componentModules,
      // eslint-disable-next-line @typescript-eslint/naming-convention -- convex-test keys its module map by file path
      "../../src/component/legacySeed.ts": () =>
        Promise.resolve({ seed: legacySeed }),
    },
  );
  return { legacySeedRef: mount.legacySeed.seed, t };
}

function setup() {
  const t = convexTest(schema, modules);
  register(t); // default "notifications" mount
  register(t, "alerts"); // second named mount — proves mount-safety
  return t;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("notifications — deliver + read (the directed inbox)", () => {
  test("deliver to one subject, then read it, walks the lifecycle", async () => {
    const t = setup();
    const { notificationIds } = await t.mutation(api.mutations.deliverOne, {
      payload: { actor: "u9" },
      subjectRef: "u1",
      type: "mention",
    });
    expect(notificationIds).toHaveLength(1);
    const id = firstId(notificationIds);

    const unread = await t.query(api.queries.get, { notificationId: id });
    expect(unread?.subjectRef).toBe("u1");
    expect(unread?.type).toBe("mention");
    expect(unread?.payload).toEqual({ actor: "u9" });
    expect(unread?.readAt).toBeUndefined();
    expect(unread?.createdAt).toBe(0);
    expect(await t.query(api.queries.unreadCount, { subjectRef: "u1" })).toBe(
      1,
    );

    vi.setSystemTime(1000);
    await t.mutation(api.mutations.markRead, { notificationId: id });
    const read = await t.query(api.queries.get, { notificationId: id });
    expect(read?.readAt).toBe(1000);
    expect(await t.query(api.queries.unreadCount, { subjectRef: "u1" })).toBe(
      0,
    );
  });

  test("deliver with no payload records an undefined payload", async () => {
    const t = setup();
    const { notificationIds } = await t.mutation(api.mutations.deliverOne, {
      subjectRef: "u1",
      type: "ping",
    });
    const n = await t.query(api.queries.get, {
      notificationId: firstId(notificationIds),
    });
    expect(n?.payload).toBeUndefined();
  });

  test("markRead is idempotent — re-reading does not churn readAt", async () => {
    const t = setup();
    const { notificationIds } = await t.mutation(api.mutations.deliverOne, {
      subjectRef: "u1",
      type: "t",
    });
    const id = firstId(notificationIds);
    await t.mutation(api.mutations.markRead, { notificationId: id });
    const first = await t.query(api.queries.get, { notificationId: id });
    vi.setSystemTime(500);
    await t.mutation(api.mutations.markRead, { notificationId: id });
    const n = await t.query(api.queries.get, { notificationId: id });
    expect(first?.readAt).toBeLessThan(500);
    expect(n?.readAt).toBe(first?.readAt); // second markRead was a no-op
  });
});

describe("notifications — fan-out", () => {
  test("deliver fans out one notification per recipient", async () => {
    const t = setup();
    const { notificationIds } = await t.mutation(api.mutations.deliver, {
      payload: "hello",
      subjectRefs: ["a", "b", "c"],
      type: "broadcast",
    });
    expect(notificationIds).toHaveLength(3);
    expect(new Set(notificationIds).size).toBe(3); // distinct ids
    expect(await t.query(api.queries.unreadCount, { subjectRef: "a" })).toBe(1);
    expect(await t.query(api.queries.unreadCount, { subjectRef: "b" })).toBe(1);
    expect(await t.query(api.queries.unreadCount, { subjectRef: "c" })).toBe(1);
  });

  test("deliver returns ids in recipient order and the rows share one createdAt", async () => {
    const t = setup();
    vi.setSystemTime(5000);
    const { notificationIds } = await t.mutation(api.mutations.deliver, {
      subjectRefs: ["c", "a", "b"],
      type: "t",
    });
    const rows = await Promise.all(
      notificationIds.map((notificationId) =>
        t.query(api.queries.get, { notificationId }),
      ),
    );
    expect(rows.map((row) => row?.subjectRef)).toEqual(["c", "a", "b"]);
    expect(rows.every((row) => row?.createdAt === 5000)).toBe(true);
  });

  test("a fan-out of exactly maxFanOut is accepted, and maxFanOut 1 and 500 construct", async () => {
    const t = setup();
    const { notificationIds } = await t.mutation(api.mutations.deliverStrict, {
      payload: { actor: "x" },
      subjectRefs: ["a", "b"],
    });
    expect(notificationIds).toHaveLength(2);
    expect(
      () => new Notifications({} as never, { maxFanOut: 1 }),
    ).not.toThrow();
    expect(
      () => new Notifications({} as never, { maxFanOut: 500 }),
    ).not.toThrow();
  });

  test("an empty fan-out is rejected", async () => {
    const t = setup();
    await expect(
      t.mutation(api.mutations.deliver, { subjectRefs: [], type: "t" }),
    ).rejects.toThrow(/at least one subjectRef/);
  });

  test.each([Number.NaN, 0, -1, 1.5, 501])(
    "rejects invalid maxFanOut %s",
    async (maxFanOut) => {
      const t = setup();
      await expect(
        t.mutation(api.mutations.deliverRaw, {
          maxFanOut,
          subjectRefs: ["u"],
          type: "t",
        }),
      ).rejects.toThrow(/INVALID_MAX_FANOUT|integer between/);
      expect(() => new Notifications({} as never, { maxFanOut })).toThrow(
        /integer between/,
      );
    },
  );

  test("an explicitly unvalidated unknown client passes opaque payloads through", async () => {
    const runMutation = vi.fn(
      (_reference: unknown, args: { payload?: unknown }) =>
        Promise.resolve({ notificationIds: [String(args.payload)] }),
    );
    const client = new Notifications({
      mutations: { deliver: "deliver" },
    } as never);
    const result = await client.deliver(
      { runMutation } as never,
      "u",
      "opaque",
      "payload",
    );
    expect(result).toEqual({ notificationIds: ["payload"] });
  });

  test("rows over Convex's 16 MiB write limit throw PAYLOAD_TOO_LARGE before writing", async () => {
    // transactionLimits: convex-test enforces Convex's 16 MiB per-transaction write limit.
    const t = convexTest({ modules, schema, transactionLimits: true });
    register(t);
    // The default maxFanOut, 256, times a 70 KB payload is over 16 MiB.
    const subjectReferences = Array.from(
      { length: 256 },
      (_, index) => `user-${index}`,
    );
    await expectErrorCode(
      t.mutation(api.mutations.deliver, {
        payload: "x".repeat(70_000),
        subjectRefs: subjectReferences,
        type: "announcement",
      }),
      "PAYLOAD_TOO_LARGE",
    );
    expect(
      await t.query(api.queries.unreadCount, { subjectRef: "user-0" }),
    ).toBe(0);
    // 256 copies of a 65,450-character payload stay under 16 MiB, but the rows do not:
    // the row fields are counted too, so this gets the coded error, not Convex's uncoded one.
    await expectErrorCode(
      t.mutation(api.mutations.deliver, {
        payload: "x".repeat(65_450),
        subjectRefs: subjectReferences,
        type: "announcement",
      }),
      "PAYLOAD_TOO_LARGE",
    );
    expect(
      await t.query(api.queries.unreadCount, { subjectRef: "user-0" }),
    ).toBe(0);
    // A payload close to the real limit still fits: the check rejects only calls
    // that cannot succeed.
    const { notificationIds } = await t.mutation(api.mutations.deliver, {
      payload: "x".repeat(64_700),
      subjectRefs: subjectReferences,
      type: "announcement",
    });
    expect(notificationIds).toHaveLength(256);
  }, 60_000);

  test("a fan-out over the cap is rejected (strict client maxFanOut=2)", async () => {
    const t = setup();
    await expect(
      t.mutation(api.mutations.deliverStrict, {
        payload: { actor: "x" },
        subjectRefs: ["a", "b", "c"],
      }),
    ).rejects.toThrow(/exceeds maxFanOut/);
    // nothing landed
    expect(await t.query(api.queries.unreadCount, { subjectRef: "a" })).toBe(0);
  });
});

describe("notifications — adversarial", () => {
  test("get on a missing id returns null", async () => {
    const t = setup();
    expect(
      await t.query(api.queries.get, { notificationId: "ghost" }),
    ).toBeNull();
  });

  test("markRead on a missing id throws NOT_FOUND", async () => {
    const t = setup();
    await expect(
      t.mutation(api.mutations.markRead, { notificationId: "ghost" }),
    ).rejects.toThrow(/not found/);
  });

  test("list for a subject with no notifications returns an empty done page", async () => {
    const t = setup();
    const r = await t.query(api.queries.list, {
      paginationOpts: { cursor: null, numItems: 10 },
      subjectRef: "nobody",
    });
    expect(r.page).toEqual([]);
    expect(r.isDone).toBe(true);
  });

  test("unreadCount for a subject with none is 0", async () => {
    const t = setup();
    expect(
      await t.query(api.queries.unreadCount, { subjectRef: "nobody" }),
    ).toBe(0);
  });

  test("list, get and unreadCount accept an empty subjectRef and return empty results", async () => {
    const t = setup();
    const { notificationIds } = await t.mutation(api.mutations.deliverOne, {
      subjectRef: "u1",
      type: "t",
    });
    expect(await t.query(api.queries.unreadCount, { subjectRef: "" })).toBe(0);
    const page = await t.query(api.queries.list, {
      paginationOpts: { cursor: null, numItems: 10 },
      subjectRef: "",
    });
    expect(page.page).toEqual([]);
    expect(page.isDone).toBe(true);
    expect(
      await t.query(api.queries.get, {
        notificationId: firstId(notificationIds),
        subjectRef: "",
      }),
    ).toBeNull();
  });
});

describe("notifications — recipient scoping", () => {
  test("markRead with another recipient's subjectRef is NOT_FOUND and leaves the row unread", async () => {
    const t = setup();
    const { notificationIds } = await t.mutation(api.mutations.deliverOne, {
      subjectRef: "u1",
      type: "t",
    });
    const id = firstId(notificationIds);
    await expect(
      t.mutation(api.mutations.markRead, {
        notificationId: id,
        subjectRef: "u2",
      }),
    ).rejects.toThrow(/not found/);
    expect(await t.query(api.queries.unreadCount, { subjectRef: "u1" })).toBe(
      1,
    );
    const unreadView = await t.query(api.queries.get, { notificationId: id });
    expect(unreadView?.readAt).toBeUndefined();

    await t.mutation(api.mutations.markRead, {
      notificationId: id,
      subjectRef: "u1",
    });
    expect(await t.query(api.queries.unreadCount, { subjectRef: "u1" })).toBe(
      0,
    );
  });

  test("get with another recipient's subjectRef is null; the owner sees it", async () => {
    const t = setup();
    const { notificationIds } = await t.mutation(api.mutations.deliverOne, {
      subjectRef: "u1",
      type: "t",
    });
    const id = firstId(notificationIds);
    expect(
      await t.query(api.queries.get, { notificationId: id, subjectRef: "u2" }),
    ).toBeNull();
    const ownView = await t.query(api.queries.get, {
      notificationId: id,
      subjectRef: "u1",
    });
    expect(ownView?.notificationId).toBe(id);
  });

  test("markAllRead only touches the named recipient", async () => {
    const t = setup();
    await t.mutation(api.mutations.deliverOne, { subjectRef: "u1", type: "t" });
    await t.mutation(api.mutations.deliverOne, { subjectRef: "u2", type: "t" });
    expect(
      await t.mutation(api.mutations.markAllRead, { subjectRef: "u1" }),
    ).toBe(1);
    expect(await t.query(api.queries.unreadCount, { subjectRef: "u2" })).toBe(
      1,
    );
  });
});

describe("notifications — empty-string input", () => {
  test("deliver rejects an empty type and an empty subjectRef without writing", async () => {
    const t = setup();
    await expect(
      t.mutation(api.mutations.deliverOne, { subjectRef: "u1", type: "" }),
    ).rejects.toThrow(/INVALID_TYPE/);
    await expect(
      t.mutation(api.mutations.deliver, { subjectRefs: ["u1", ""], type: "t" }),
    ).rejects.toThrow(/INVALID_SUBJECT_REF/);
    expect(await t.query(api.queries.unreadCount, { subjectRef: "u1" })).toBe(
      0,
    );
  });

  test("markAllRead rejects an empty subjectRef", async () => {
    const t = setup();
    await expect(
      t.mutation(api.mutations.markAllRead, { subjectRef: "" }),
    ).rejects.toThrow(/INVALID_SUBJECT_REF/);
  });
});

const ascii = (n: number): string => "x".repeat(n);
/** U+1F600 is one character (code point) but two UTF-16 code units. */
const emoji = (n: number): string => "\u{1F600}".repeat(n);

describe("notifications — ref length cap (512 Unicode code points, deliver only)", () => {
  test("deliver accepts a type and subjectRef of exactly 512 characters (ASCII and emoji)", async () => {
    const t = setup();
    for (const ref of [ascii(MAX_REF_LENGTH), emoji(MAX_REF_LENGTH)]) {
      const { notificationIds } = await t.mutation(api.mutations.deliverOne, {
        subjectRef: ref,
        type: ref,
      });
      const row = await t.query(api.queries.get, {
        notificationId: firstId(notificationIds),
      });
      expect(row?.subjectRef).toBe(ref);
      expect(row?.type).toBe(ref);
      expect(await t.query(api.queries.unreadCount, { subjectRef: ref })).toBe(
        1,
      );
    }
    expect(emoji(MAX_REF_LENGTH)).toHaveLength(2 * MAX_REF_LENGTH);
  });

  test("deliver rejects a 513-character type with INVALID_TYPE and subjectRef with INVALID_SUBJECT_REF (ASCII and emoji)", async () => {
    const t = setup();
    for (const long of [ascii(MAX_REF_LENGTH + 1), emoji(MAX_REF_LENGTH + 1)]) {
      await expectErrorCode(
        t.mutation(api.mutations.deliverOne, { subjectRef: "u1", type: long }),
        "INVALID_TYPE",
      );
      await expectErrorCode(
        t.mutation(api.mutations.deliver, {
          subjectRefs: ["u1", long],
          type: "t",
        }),
        "INVALID_SUBJECT_REF",
      );
    }
    expect(await t.query(api.queries.unreadCount, { subjectRef: "u1" })).toBe(
      0,
    );
    const page = await t.query(api.queries.list, {
      paginationOpts: { cursor: null, numItems: 10 },
      subjectRef: "u1",
    });
    expect(page.page).toHaveLength(0);
  });

  test("an inbox stored by an older version with refs over the cap stays readable, markable and purgeable", async () => {
    const { legacySeedRef, t } = setupWithLegacySeed();
    const longRef = ascii(MAX_REF_LENGTH + 100);
    const longType = emoji(MAX_REF_LENGTH + 1);
    const seed = (notificationId: string) =>
      t.mutation(legacySeedRef, {
        notificationId,
        subjectRef: longRef,
        type: longType,
      });
    await seed("old-1");
    await seed("old-2");

    expect(
      await t.query(api.queries.unreadCount, { subjectRef: longRef }),
    ).toBe(2);
    const page = await t.query(api.queries.list, {
      paginationOpts: { cursor: null, numItems: 10 },
      subjectRef: longRef,
    });
    expect(page.page.map((n) => n.notificationId).sort()).toEqual([
      "old-1",
      "old-2",
    ]);
    expect(page.page.every((n) => n.type === longType)).toBe(true);
    const one = await t.query(api.queries.get, {
      notificationId: "old-1",
      subjectRef: longRef,
    });
    expect(one?.subjectRef).toBe(longRef);

    vi.setSystemTime(1000);
    await t.mutation(api.mutations.markRead, {
      notificationId: "old-1",
      subjectRef: longRef,
    });
    expect(
      await t.query(api.queries.unreadCount, { subjectRef: longRef }),
    ).toBe(1);
    expect(
      await t.mutation(api.mutations.markAllRead, { subjectRef: longRef }),
    ).toBe(1);
    expect(
      await t.query(api.queries.unreadCount, { subjectRef: longRef }),
    ).toBe(0);
    const oldView = await t.query(api.queries.get, { notificationId: "old-2" });
    expect(oldView?.readAt).toBe(1000);

    vi.setSystemTime(1000 + DEFAULT_RETENTION_MS);
    expect(await t.mutation(api.mutations.purge, {})).toBe(2);
    expect(
      await t.query(api.queries.get, { notificationId: "old-1" }),
    ).toBeNull();
    expect(
      await t.query(api.queries.get, { notificationId: "old-2" }),
    ).toBeNull();

    await expectErrorCode(
      t.mutation(api.mutations.deliverOne, { subjectRef: longRef, type: "t" }),
      "INVALID_SUBJECT_REF",
    );
  });
});

describe("notifications — concurrency", () => {
  test("two readers marking the same notification yield a consistent read", async () => {
    const t = setup();
    const { notificationIds } = await t.mutation(api.mutations.deliverOne, {
      subjectRef: "u1",
      type: "t",
    });
    const id = firstId(notificationIds);
    const results = await Promise.allSettled([
      t.mutation(api.mutations.markRead, { notificationId: id }),
      t.mutation(api.mutations.markRead, { notificationId: id }),
    ]);
    // both calls succeed (idempotent), and the notification ends up read once
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect(await t.query(api.queries.unreadCount, { subjectRef: "u1" })).toBe(
      0,
    );
  });
});

describe("notifications — list (paginated, newest first, unread filter)", () => {
  test("lists a subject's inbox newest first; unreadOnly hides read", async () => {
    const t = setup();
    await t.mutation(api.mutations.deliverOne, {
      subjectRef: "u1",
      type: "t1",
    });
    vi.setSystemTime(10);
    const second = await t.mutation(api.mutations.deliverOne, {
      subjectRef: "u1",
      type: "t2",
    });
    vi.setSystemTime(20);
    await t.mutation(api.mutations.deliverOne, {
      subjectRef: "u1",
      type: "t3",
    });
    // read the middle one
    await t.mutation(api.mutations.markRead, {
      notificationId: firstId(second.notificationIds),
    });

    const all = await t.query(api.queries.list, {
      paginationOpts: { cursor: null, numItems: 10 },
      subjectRef: "u1",
    });
    expect(all.page.map((n) => n.type)).toEqual(["t3", "t2", "t1"]);

    const unread = await t.query(api.queries.list, {
      paginationOpts: { cursor: null, numItems: 10 },
      subjectRef: "u1",
      unreadOnly: true,
    });
    expect(unread.page.map((n) => n.type)).toEqual(["t3", "t1"]);
  });

  test("respects the page size and returns a continue cursor", async () => {
    const t = setup();
    for (const index of [0, 1, 2]) {
      vi.setSystemTime(index);
      await t.mutation(api.mutations.deliverOne, {
        subjectRef: "u1",
        type: `t${index}`,
      });
    }
    const first = await t.query(api.queries.list, {
      paginationOpts: { cursor: null, numItems: 2 },
      subjectRef: "u1",
    });
    expect(first.page).toHaveLength(2);
    expect(first.isDone).toBe(false);
    const second = await t.query(api.queries.list, {
      paginationOpts: { cursor: first.continueCursor, numItems: 2 },
      subjectRef: "u1",
    });
    expect(second.page).toHaveLength(1);
    expect(second.isDone).toBe(true);
  });

  test("unreadOnly pages newest first with a continue cursor", async () => {
    const t = setup();
    for (const index of [0, 1, 2, 3]) {
      vi.setSystemTime(index);
      const { notificationIds } = await t.mutation(api.mutations.deliverOne, {
        subjectRef: "u1",
        type: `t${index}`,
      });
      if (index === 2) {
        await t.mutation(api.mutations.markRead, {
          notificationId: firstId(notificationIds),
        });
      }
    }
    const first = await t.query(api.queries.list, {
      paginationOpts: { cursor: null, numItems: 2 },
      subjectRef: "u1",
      unreadOnly: true,
    });
    expect(first.page.map((n) => n.type)).toEqual(["t3", "t1"]);
    expect(first.isDone).toBe(false);
    const second = await t.query(api.queries.list, {
      paginationOpts: { cursor: first.continueCursor, numItems: 2 },
      subjectRef: "u1",
      unreadOnly: true,
    });
    expect(second.page.map((n) => n.type)).toEqual(["t0"]);
    expect(second.isDone).toBe(true);
  });

  test("a subject's list never spans another subject's rows", async () => {
    const t = setup();
    await t.mutation(api.mutations.deliverOne, {
      subjectRef: "u1",
      type: "mine",
    });
    await t.mutation(api.mutations.deliverOne, {
      subjectRef: "u2",
      type: "theirs",
    });
    const u1 = await t.query(api.queries.list, {
      paginationOpts: { cursor: null, numItems: 10 },
      subjectRef: "u1",
    });
    expect(u1.page.map((n) => n.type)).toEqual(["mine"]);
  });
});

describe("notifications — markAllRead", () => {
  test.each([Number.NaN, 0, -1, 1.5, 501])(
    "rejects invalid batch %s",
    async (batch) => {
      const t = setup();
      await expect(
        t.mutation(api.mutations.markAllRead, { batch, subjectRef: "u" }),
      ).rejects.toThrow(/INVALID_BATCH|integer between/);
    },
  );

  test("marks every unread for one subject and leaves others alone", async () => {
    const t = setup();
    await t.mutation(api.mutations.deliver, {
      subjectRefs: ["u1", "u1", "u1"],
      type: "t",
    });
    await t.mutation(api.mutations.deliverOne, { subjectRef: "u2", type: "t" });
    expect(await t.query(api.queries.unreadCount, { subjectRef: "u1" })).toBe(
      3,
    );

    vi.setSystemTime(1000);
    const marked = await t.mutation(api.mutations.markAllRead, {
      subjectRef: "u1",
    });
    expect(marked).toBe(3);
    expect(await t.query(api.queries.unreadCount, { subjectRef: "u1" })).toBe(
      0,
    );
    // a shared readAt stamp from the one server-clock read
    const page = await t.query(api.queries.list, {
      paginationOpts: { cursor: null, numItems: 10 },
      subjectRef: "u1",
    });
    expect(page.page.every((n) => n.readAt === 1000)).toBe(true);
    // u2 is untouched
    expect(await t.query(api.queries.unreadCount, { subjectRef: "u2" })).toBe(
      1,
    );
  });

  test("markAllRead on an empty unread inbox marks nothing", async () => {
    const t = setup();
    expect(
      await t.mutation(api.mutations.markAllRead, { subjectRef: "nobody" }),
    ).toBe(0);
  });

  test("markAllRead above the batch self-reschedules and clears the whole tail", async () => {
    const t = setup();
    const references = Array.from({ length: 5 }, () => "u1");
    await t.mutation(api.mutations.deliver, {
      subjectRefs: references,
      type: "t",
    });
    const firstPass = await t.mutation(api.mutations.markAllRead, {
      batch: 2,
      subjectRef: "u1",
    });
    expect(firstPass).toBe(2);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.query(api.queries.unreadCount, { subjectRef: "u1" })).toBe(
      0,
    );
  });
});

describe("notifications — payload validator (strict client)", () => {
  test("a valid payload round-trips through the strict client", async () => {
    const t = setup();
    const { notificationIds } = await t.mutation(api.mutations.deliverStrict, {
      payload: { actor: "u9" },
      subjectRefs: ["u1"],
    });
    const n = await t.query(api.queries.getStrict, {
      notificationId: firstId(notificationIds),
    });
    expect(n?.payload).toEqual({ actor: "u9" });
  });

  test("a payload failing the host validator is rejected before storage", async () => {
    const t = setup();
    await expect(
      t.mutation(api.mutations.deliverStrict, {
        payload: { actor: 123 },
        subjectRefs: ["u1"],
      }),
    ).rejects.toThrow(/invalid payload/);
    expect(await t.query(api.queries.unreadCount, { subjectRef: "u1" })).toBe(
      0,
    );
  });

  test("a stored payload failing the host validator makes get and list throw", async () => {
    const t = setup();
    const { notificationIds } = await t.mutation(api.mutations.deliverOne, {
      payload: "not an actor object",
      subjectRef: "u1",
      type: "t",
    });
    await expect(
      t.query(api.queries.getStrict, {
        notificationId: firstId(notificationIds),
      }),
    ).rejects.toThrow(/invalid payload/);
    await expect(
      t.query(api.queries.listStrict, {
        paginationOpts: { cursor: null, numItems: 10 },
        subjectRef: "u1",
      }),
    ).rejects.toThrow(/invalid payload/);
  });
});

describe("notifications — mount-safety (independent named mount)", () => {
  test("the same subjectRef in two mounts is independent", async () => {
    const t = setup();
    await t.mutation(api.mutations.deliverOne, {
      subjectRef: "shared",
      type: "main",
    });
    await t.mutation(api.mutations.deliverAlert, {
      subjectRef: "shared",
      type: "alert",
    });
    expect(
      await t.query(api.queries.unreadCount, { subjectRef: "shared" }),
    ).toBe(1);
    expect(
      await t.query(api.queries.unreadCountAlert, { subjectRef: "shared" }),
    ).toBe(1);
    expect(await t.mutation(api.mutations.purgeAlert, {})).toBe(0);
  });
});

describe("notifications — purge (bounded + self-rescheduling)", () => {
  test("purges only read notifications past the cutoff", async () => {
    const t = setup();
    // read + old
    const oldRead = await t.mutation(api.mutations.deliverOne, {
      subjectRef: "u1",
      type: "old",
    });
    await t.mutation(api.mutations.markRead, {
      notificationId: firstId(oldRead.notificationIds),
    });
    // unread + old (never purged)
    await t.mutation(api.mutations.deliverOne, {
      subjectRef: "u1",
      type: "unread",
    });
    // read but fresh (after the cutoff)
    vi.setSystemTime(1000);
    const fresh = await t.mutation(api.mutations.deliverOne, {
      subjectRef: "u1",
      type: "fresh",
    });
    await t.mutation(api.mutations.markRead, {
      notificationId: firstId(fresh.notificationIds),
    });

    const removed = await t.mutation(api.mutations.purge, {
      batch: 200,
      before: 100,
    });
    expect(removed).toBe(1);
    expect(
      await t.query(api.queries.get, {
        notificationId: firstId(oldRead.notificationIds),
      }),
    ).toBeNull();
    // unread + fresh survive
    expect(await t.query(api.queries.unreadCount, { subjectRef: "u1" })).toBe(
      1,
    );
    expect(
      await t.query(api.queries.get, {
        notificationId: firstId(fresh.notificationIds),
      }),
    ).not.toBeNull();
  });

  test("purge with no cutoff honors the 30-day retention window", async () => {
    const t = setup();
    const d = await t.mutation(api.mutations.deliverOne, {
      subjectRef: "u1",
      type: "t",
    });
    await t.mutation(api.mutations.markRead, {
      notificationId: firstId(d.notificationIds),
    });
    vi.setSystemTime(30 * 24 * 60 * 60 * 1000);
    expect(await t.mutation(api.mutations.purge, {})).toBe(0);
    vi.setSystemTime(30 * 24 * 60 * 60 * 1000 + 1);
    expect(await t.mutation(api.mutations.purge, {})).toBe(1);
  });

  test.each([Number.NaN, 0, -1, 1.5, 501])(
    "rejects invalid batch %s",
    async (batch) => {
      const t = setup();
      await expect(t.mutation(api.mutations.purge, { batch })).rejects.toThrow(
        /INVALID_BATCH|integer between/,
      );
    },
  );

  test("rejects a non-finite cutoff", async () => {
    const t = setup();
    await expect(
      t.mutation(api.mutations.purge, { before: Number.NaN }),
    ).rejects.toThrow(/INVALID_BEFORE|finite/);
  });

  test("purge on an empty table returns 0", async () => {
    const t = setup();
    expect(
      await t.mutation(api.mutations.purge, { batch: 200, before: 9_999_999 }),
    ).toBe(0);
  });

  test("purge above the batch size self-reschedules and clears the whole tail", async () => {
    const t = setup();
    for (const type of ["t", "t", "t", "t", "t"]) {
      const d = await t.mutation(api.mutations.deliverOne, {
        subjectRef: "u1",
        type,
      });
      await t.mutation(api.mutations.markRead, {
        notificationId: firstId(d.notificationIds),
      });
    }
    vi.setSystemTime(1000);
    const firstPass = await t.mutation(api.mutations.purge, {
      batch: 2,
      before: 1000,
    });
    expect(firstPass).toBe(2);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    // every read row is gone; the table holds no read rows
    const r = await t.query(api.queries.list, {
      paginationOpts: { cursor: null, numItems: 10 },
      subjectRef: "u1",
    });
    expect(r.page).toEqual([]);
  });
});

describe("notifications — built-in purge cron", () => {
  test("registers a daily self-rescheduling purge job with the default page size", () => {
    expect(PURGE_INTERVAL).toEqual({ hours: 24 });
    expect(PURGE_BATCH).toBe(200);
    expect(Object.keys(crons.crons)).toContain("notifications:purge");
    const job = crons.crons["notifications:purge"];
    expect(job?.name).toBe("mutations:purge");
    expect(job?.args).toEqual([{ batch: 200 }]);
  });
});

describe("notifications — host/component table isolation", () => {
  test("a host pref lives in the host table, separate from the component", async () => {
    const t = setup();
    await t.mutation(api.mutations.deliverOne, { subjectRef: "u1", type: "t" });
    await t.mutation(api.mutations.setPref, {
      channel: "email",
      subjectRef: "u1",
    });
    // the host pref is readable from the host table
    expect(await t.query(api.queries.getPref, { subjectRef: "u1" })).toBe(
      "email",
    );
    // the component inbox is unaffected
    expect(await t.query(api.queries.unreadCount, { subjectRef: "u1" })).toBe(
      1,
    );
    // a pref for a subject with no notifications is fine — fully decoupled
    await t.mutation(api.mutations.setPref, {
      channel: "push",
      subjectRef: "orphan",
    });
    expect(await t.query(api.queries.getPref, { subjectRef: "orphan" })).toBe(
      "push",
    );
    expect(
      await t.query(api.queries.unreadCount, { subjectRef: "orphan" }),
    ).toBe(0);
  });
});
