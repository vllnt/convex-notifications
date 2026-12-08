# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Internal: code meets @vllnt/eslint-config 2.4.0 and @vllnt/typescript with no loosening; no API change.

## [0.2.1] - 2026-12-02

### Changed

- Internal: the privacy check gives the same result on macOS as on Linux (unsupported pattern
  forms are refused instead of silently missing); scripts run on macOS bash 3.2; CI fails red on
  an invalid private-pattern secret line. No effect on the published code.
- Internal: the dev-only minimatch override moves to 11.0.9 (fixes GHSA-cf2h-pxjq-68xw in dev
  tooling; the published package is unchanged).

### Fixed

- `deliver` now throws `ConvexError` `PAYLOAD_TOO_LARGE` (a new error code) before writing anything
  when the rows it would write (each with its own copy of the payload) pass Convex's 16 MiB write
  limit for one transaction. Before, `maxFanOut` capped only the recipient count, so a moderate
  payload (over about 64 KB at the default 256 recipients) failed with Convex's uncoded "Wrote too
  much data" error. Only calls that already failed get the new code. README and docs/API.md now
  explain the byte budget next to `maxFanOut`.

## [0.2.0] - 2026-11-28

### Added

- `markRead(ctx, notificationId, { subjectRef })` and `get(ctx, notificationId, { subjectRef })`
  accept an optional recipient. When passed, a notification addressed to a different recipient is
  reported as `NOT_FOUND` / `null`, so a host forwarding the authenticated recipient can never
  read or mark another recipient's notification by id. Omitting it keeps the previous
  id-only behavior.
- `INVALID_TYPE` and `INVALID_SUBJECT_REF` error codes.
- The npm package ships `docs/API.md`, `CHANGELOG.md` and `llms.txt`, so coding agents can read
  docs that match the installed version under `node_modules/@vllnt/convex-notifications/`.
  `llms.txt` links shipped files relatively.
- Agent-first docs: the README follows the shared @vllnt section order (For coding agents, When
  to use, Install, Quick start, API, Common tasks, Errors and fixes, Limits and gotchas,
  Compatibility, Testing, Security, Related packages, Contributing, Links, License), with an API
  table of every export and an errors table of every error code. `docs/API.md` has one heading
  per export, and `llms.txt` adds When to use, a link to the errors table and the vllnt
  Ecosystem block.
- TSDoc `@see https://oss.vllnt.com/packages/convex-notifications` on `Notifications`, and a
  summary on the `convex.config` default export.

### Changed

- **Breaking:** `deliver` rejects a `type` longer than 512 characters with `INVALID_TYPE` and a
  `subjectRef` longer than 512 characters with `INVALID_SUBJECT_REF`, so oversized refs never
  reach storage, the inbox indexes or the unread aggregate. Characters are Unicode code points (an
  emoji counts as one). Shorten or hash refs and types over 512 characters before calling
  `deliver`. Rows stored by 0.1.x with a longer ref stay readable and can be marked read and
  purged (`markRead`, `markAllRead`, `get`, `list`, `unreadCount` and `purge` do not check the
  length); a new `deliver` with such a ref throws.
- **Breaking:** `deliver` rejects an empty `type` (`INVALID_TYPE`) or `subjectRef`
  (`INVALID_SUBJECT_REF`), and `markAllRead` rejects an empty `subjectRef`
  (`INVALID_SUBJECT_REF`); 0.1.0 wrote rows no recipient could be addressed by. Skip the call, or
  pass a real recipient and type tag. Rows that 0.1.0 stored with an empty `subjectRef` stay
  readable with `get` and `list`, and `markRead` by id and `purge` still work on them.
- `engines.node` is `>=20` (was `>=18`), because `convex` 1.45, the lowest supported peer,
  declares Node.js `>=20`. Use Node.js 20 or newer (22 or newer for `convex` 1.49 and newer).
- The peer range stays `convex@^1.45.0`. The runtime dependency `@convex-dev/aggregate` moves
  from `^0.3.0` to `^0.3.4`.
- Every push to `main` publishes a build under the `canary` dist-tag, and stable releases are
  published from a version tag with npm provenance.
- `homepage` points to https://oss.vllnt.com/packages/convex-notifications.
- `package.json` `description` and README and `llms.txt` summaries are one sentence: "TypeScript
  Convex component for in-app notification inboxes: fan-out delivery, read/unread state, unread
  counts, paginated lists and retention purge." `keywords` add `typescript` and
  `in-app-notifications`.
- Docs corrections: `unreadCount` reads the nested aggregate, not an index; the built-in purge
  cron cannot be lengthened, so a custom `before` only deletes sooner; `markAllRead` shares one
  `readAt` per batch, not per call; only `deliver` and `markAllRead` check refs (`get`, `list` and
  `unreadCount` accept an empty or long ref); Related packages lists only
  `@convex-dev/aggregate`, the one package this component uses in code.
- Internal: CI type-checks tests and the example app and runs a docs contract test; every publish
  first tests the packed tarball in a consumer on `convex` 1.45.0; development dependencies,
  pnpm and the 7-day release-age gate are updated; more behaviour tests.

### Fixed

- `@vllnt/convex-notifications/test` and the component sources use `.js` relative imports and
  reference Vite's types, so they type-check for consumers on `moduleResolution` `bundler` and
  `nodenext`.
- `register(t)` from `@vllnt/convex-notifications/test` accepts a host app's
  `convexTest(schema, modules)` instance for any host schema; it was typed to the component's own
  schema, so a host schema with its own tables failed with TS2345.

## [0.1.0] - 2026-09-01

### Fixed

- Apply the documented 30-day default retention window instead of deleting newly read
  notifications on the next daily sweep.
- Reject invalid maintenance batches and fan-out limits, with absolute 500-row transaction caps,
  to prevent scheduler loops and unbounded write amplification.
- Maintain unread counts transactionally with the official aggregate component instead of an
  unbounded inbox scan.
- Require a payload parser for typed clients so stored opaque values cannot violate `TPayload`.

### Changed

- Treat Convex `_generated` output as CLI-owned, exclude it from formatting, and expose a
  dedicated codegen script.
- Require `convex@^1.45.0` and update `convex-test` to `^0.0.56`.

### Added

- First release of `@vllnt/convex-notifications` — a per-subject directed inbox
  with read/unread state and fan-out.
- `deliver(subjectRef | subjectRefs[], type, payload?)` fans one notification out
  to each recipient, minting a `notificationId` per row and inserting it unread;
  rejects an empty fan-out (`EMPTY_FANOUT`) and one over `maxFanOut`
  (`FANOUT_TOO_LARGE`).
- `markRead(notificationId)` marks one notification read (idempotent), stamping
  `readAt`; `markAllRead(subjectRef)` marks a subject's whole unread inbox in
  bounded, self-rescheduling batches.
- `get(notificationId)` returns the current notification (or `null`);
  `list(subjectRef, paginationOpts, { unreadOnly? })` pages a subject's inbox
  newest-first via the standard Convex pagination envelope; `unreadCount(subjectRef)`
  returns the unread total.
- Subject-bounded reads: a `list`/`unreadCount` for one subject never spans
  another subject's rows (the indexes are subject-keyed).
- Server-sourced time: every handler stamps `createdAt`/`readAt` from `Date.now()`
  inside the mutation — no caller-supplied clock.
- Typed generics: `Notifications<TPayload>` with an optional `payloadValidator`
  host parser narrowing the opaque stored `payload` at the client boundary on
  write and read — no `v.any()` dump, no unchecked cast.
- Bounded, self-rescheduling `purge` (`take(batch)` + scheduler) that removes only
  **read** notifications past their `createdAt` cutoff, plus a built-in daily purge
  cron (`crons.ts`); unread notifications are never purged. Default retention 30
  days.
- Mount-safe: correct under multiple `app.use(component, { name })` mounts — each
  instance is sandboxed, the cron is registered per instance.
