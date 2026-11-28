# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
  `llms.txt` links shipped files relatively, and a test fails CI when one is missing from the
  tarball.
- Agent-first docs: the README follows the shared @vllnt section order (For coding agents, When
  to use, Install, Quick start, API, Common tasks, Errors and fixes, Limits and gotchas,
  Compatibility, Testing, Security, Related packages, Contributing, Links, License), with an API
  table of every export and an errors table of every error code. `docs/API.md` has one heading
  per export, and `llms.txt` adds When to use, a link to the errors table and the vllnt
  Ecosystem block.
- A docs contract test runs on the packed package in CI and before every publish.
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
- Releases are tag-driven through `.github/workflows/publish.yml` (trusted publishing with
  provenance); actions are pinned to commit SHAs and local publish scripts are removed.
- Every push to `main` publishes a `canary` build; the repository-variable gate on canary
  publishing is removed.
- `homepage` points to https://oss.vllnt.com/packages/convex-notifications.
- `package.json` `description` and README and `llms.txt` summaries are one sentence: "TypeScript
  Convex component for in-app notification inboxes: fan-out delivery, read/unread state, unread
  counts, paginated lists and retention purge." `keywords` add `typescript` and
  `in-app-notifications`.
- Docs corrections: `unreadCount` reads the nested aggregate, not an index; the built-in purge
  cron cannot be lengthened, so a custom `before` only deletes sooner; `markAllRead` shares one
  `readAt` per batch, not per call; Related packages lists only `@convex-dev/aggregate`, the one
  package this component uses in code. Runtime code and the peer range are unchanged; `dist`
  differs only in comments and source maps.
- CI type-checks test files and the example app, and every publish first installs the packed
  tarball in a consumer on `convex` 1.45.0 and runs a host-app `convex-test` through `register(t)`.
- Upgrade development dependencies (`vitest` and `@vitest/coverage-v8` 5.1.1, `vite` 8.3.8,
  `convex-test` 0.0.73, `convex` 1.51, `prettier` 3.10.1, `eslint` 10.15.0,
  `@vllnt/typescript` 3.0.0) and `@convex-dev/aggregate` to 0.3.4, and the package manager to
  pnpm 10.34.9.
- Patch the `deepmerge-ts` advisory in the lint toolchain through `pnpm.overrides`.
- The 7-day release-age gate for dependency installs is read from `pnpm-workspace.yaml`, where
  pnpm 10 applies it.
- Internal: CI and publish set up pnpm through Corepack (the `packageManager` pnpm), so every
  action in `ci.yml` and `publish.yml` is GitHub's own and pinned to a commit; superseded pull
  request CI runs are cancelled; the package test's consumer uses the repo's pnpm; there is no
  update bot, and dependency updates are a manual pass under the 7-day rule.

### Fixed

- `deliver` rejects an empty `type` or `subjectRef`, and `markAllRead` rejects an empty
  `subjectRef`, instead of writing unaddressable rows. This can break a host that sent empty
  values; they now fail with `INVALID_TYPE` / `INVALID_SUBJECT_REF`.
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
