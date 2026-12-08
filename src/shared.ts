/** Shared constants used by both `client/` and `component/`. */

export const COMPONENT_NAME = "notifications";

// eslint-disable-next-line write-good-comments/write-good-comments -- this TSDoc ships in the published .d.ts; rewording waits for the next major
/**
 * Default retention (ms) for read notifications before the purge cron sweeps
 * them: 30 days. Bounds unbounded growth of a subject's inbox while leaving a
 * generous window to surface recently-read items. Unread notifications are
 * never removed by the retention sweep. A host can purge read rows sooner by
 * calling `purge` with a later `before` cutoff; the built-in cron still applies
 * this window every 24 hours, so read rows are deleted within about a day of
 * passing it.
 */
export const DEFAULT_RETENTION_MS = 2_592_000_000;

/** Default page size for a `purge` pass before the sweep self-reschedules. */
export const DEFAULT_PURGE_BATCH = 200;

// eslint-disable-next-line write-good-comments/write-good-comments -- this TSDoc ships in the published .d.ts; rewording waits for the next major
/**
 * Default hard cap on how many `subjectRef`s a single `deliver` fan-out may
 * target. Bounds the rows one mutation writes (Convex caps writes per
 * transaction); the payload bytes those rows copy are checked separately
 * against `MAX_DELIVER_WRITE_BYTES`. A host fanning out wider batches its own
 * calls. Override per-client with `maxFanOut`.
 */
export const DEFAULT_MAX_FANOUT = 256;

/** Absolute write-amplification ceiling enforced even when a client overrides the default. */
export const MAX_FANOUT = 500;

/**
 * Most row bytes one `deliver` may write: Convex's per-transaction write limit
 * (16 MiB). Each recipient's row stores its own copy of the payload, so a call
 * whose rows alone pass this is rejected up front with a coded error instead of
 * failing at the limit after writing.
 */
export const MAX_DELIVER_WRITE_BYTES = 16 * 1024 * 1024;

// eslint-disable-next-line write-good-comments/write-good-comments -- this TSDoc ships in the published .d.ts; rewording waits for the next major
/** Maximum rows mutated by one maintenance transaction. */
export const MAX_PURGE_BATCH = 500;

// eslint-disable-next-line write-good-comments/write-good-comments -- this TSDoc ships in the published .d.ts; rewording waits for the next major
/**
 * Maximum length of a `subjectRef` or `type` that `deliver` stores, in Unicode
 * code points (an emoji counts as one). Bounds the key size each delivered row
 * adds to the inbox indexes and the unread aggregate. Read paths and
 * `markAllRead` accept longer refs, so rows stored before the cap stay usable.
 */
export const MAX_REF_LENGTH = 512;
