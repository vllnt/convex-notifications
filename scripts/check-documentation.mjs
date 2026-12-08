// Agent-first documentation contract shared by every @vllnt package (ported
// from vllnt/convex-buckets). test-package.mjs runs it on the installed
// tarball: what consumers receive. Each failure message names what to fix.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import console from "node:console";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import ts from "typescript";

/** README `##` sections, in this order, in every @vllnt package. */
export const SECTIONS = [
  "For coding agents",
  "When to use",
  "Install",
  "Quick start",
  "API",
  "Common tasks",
  "Errors and fixes",
  "Limits and gotchas",
  "Compatibility",
  "Testing",
  "Security",
  "Related packages",
  "Contributing",
  "Links",
  "License",
];
const FIRST_LINES = 40;
const OSS = "https://oss.vllnt.com";

/**
 * @typedef {{ code: string, lang: string, line: number }} Block
 * @typedef {{ lang: string, line: number, lines: string[] }} OpenBlock
 * @typedef {{ body: string, line: number, name: string }} Section
 * @typedef {{ name: string, target: ts.Symbol }} Export
 * @typedef {{ checker: ts.TypeChecker, entry: string, symbols: Export[] }} Entry
 * @typedef {{ headings: Set<string>, table: string }} Documented
 * @typedef {string | { url?: unknown }} Repository
 */

/** @param {string} name package name without the scope */
export const footer = (name) =>
  `---\n\nPart of [vllnt open source](${OSS}) · [Package page](${OSS}/packages/${name}) · [vllnt.com](https://vllnt.com) · Built by [bntvllnt](https://bntvllnt.com)\n`;

/** @param {string} name package name without the scope */
export const ecosystem = (name) =>
  [
    "## Ecosystem\n",
    `- [Package page](${OSS}/packages/${name})`,
    `- [Release feed](${OSS}/packages/${name}/rss.xml)`,
    `- [All @vllnt packages](${OSS}/llms.txt)`,
    "- [Search vllnt packages and docs](https://index.vllnt.com)",
    "- [vllnt](https://vllnt.com/llms.txt)",
    "- [Author](https://bntvllnt.com)\n",
  ].join("\n");

/**
 * Body of the README `## Links` section.
 * @param {string} name package name without the scope
 * @param {string} repository GitHub repository URL without `.git`
 */
export const links = (name, repository) =>
  [
    `- Docs and changelog: [oss.vllnt.com/packages/${name}](${OSS}/packages/${name}) · [release feed](${OSS}/packages/${name}/rss.xml)`,
    `- All @vllnt packages: [oss.vllnt.com](${OSS}) · [search packages and docs on index.vllnt.com](https://index.vllnt.com)`,
    `- Source and issues: [GitHub](${repository}) · [issues](${repository}/issues) · [npm](https://www.npmjs.com/package/@vllnt/${name})`,
    "- Questions and updates: [Discord](https://bntvllnt.com/discord) · [X @bntvllnt](https://x.com/bntvllnt)",
    "- Company and author: [vllnt.com](https://vllnt.com) · [bntvllnt.com](https://bntvllnt.com) · [GitHub @bntvllnt](https://github.com/bntvllnt) · [LinkedIn](https://linkedin.com/in/bntvllnt)",
    "- Sponsor: [GitHub Sponsors](https://github.com/sponsors/bntvllnt)",
  ].join("\n");

/** GitHub heading anchor. @param {string} heading */
export const slug = (heading) =>
  heading
    .trim()
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}\s_-]/gu, "")
    .replaceAll(/\s/gu, "-");

/** Heading anchors, skipping `#` lines in code blocks. @param {string} text @returns {Set<string>} */
function anchors(text) {
  /** @type {Map<string, number>} */
  const seen = new Map();
  const headings = linesOutsideCode(text).flatMap(
    ({ content }) => /^#{1,6}\s+(.+)$/u.exec(content)?.slice(1) ?? [],
  );
  return new Set(
    headings.map((heading) => {
      const base = slug(heading);
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      return count === 0 ? base : `${base}-${String(count)}`;
    }),
  );
}

/** Fenced code blocks with 1-based start lines. @param {string} text */
export function codeBlocks(text) {
  /** @type {{ blocks: Block[], open: OpenBlock | undefined }} */
  const start = { blocks: [], open: undefined };
  const state = text.split("\n").reduce((current, line, index) => {
    if (!line.startsWith("```")) {
      current.open?.lines.push(line);
      return current;
    }
    if (current.open === undefined) {
      const open = { lang: line.slice(3).trim(), line: index + 1, lines: [] };
      return { ...current, open };
    }
    const { lang, line: at, lines } = current.open;
    const block = { code: lines.join("\n"), lang, line: at };
    return { blocks: [...current.blocks, block], open: undefined };
  }, start);
  assert.equal(state.open, undefined, "unclosed code block");
  return state.blocks;
}

/** Lines outside code blocks with 1-based line numbers. @param {string} text */
function linesOutsideCode(text) {
  const inCode = new Set(
    codeBlocks(text).flatMap(({ code, line }) =>
      Array.from(
        { length: code.split("\n").length + 2 },
        (_, offset) => line + offset,
      ),
    ),
  );
  return text
    .split("\n")
    .map((content, index) => ({ content, line: index + 1 }))
    .filter(({ line }) => !inCode.has(line));
}

/** `##` sections outside code blocks. @param {string} text @returns {Section[]} */
function sections(text) {
  const lines = text.split("\n");
  const heads = linesOutsideCode(text).filter(({ content }) =>
    content.startsWith("## "),
  );
  return heads.map((head, index) => ({
    body: lines
      .slice(head.line, (heads[index + 1]?.line ?? lines.length + 1) - 1)
      .join("\n"),
    line: head.line,
    name: head.content.slice(3).trim(),
  }));
}

/** @param {string} directory */
const filesUnder = (directory) =>
  readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

/** @param {Section[]} parts @param {string} name */
function section(parts, name) {
  const found = parts.find((part) => part.name === name);
  assert.ok(found, `README has no section ${name}`);
  return found;
}

/** Title, fixed sections in order, no empty section, short agent note. @param {string} readme @param {string} packageName */
function checkStructure(readme, packageName) {
  assert.ok(
    readme.startsWith(`# ${packageName}\n\n`),
    "README starts with # <package name> and one sentence",
  );
  const intro = readme.split("\n\n")[1] ?? "";
  const stops = intro.match(/[!.?](?=\s|$)/gu) ?? [];
  assert.ok(stops.length === 1 && /[!.?]$/u.test(intro), "title: one sentence");
  const parts = sections(readme);
  assert.deepEqual(
    parts.map(({ name }) => name),
    SECTIONS,
    `README ## sections must be, in order: ${SECTIONS.join(", ")}`,
  );
  parts.forEach((part) => {
    assert.ok(
      part.body.trim().length > 0,
      `section ${part.name} is empty; say in one line why it does not apply`,
    );
  });
  const note = section(parts, "For coding agents").body.trim();
  assert.ok(note.split("\n").length <= 3, "For coding agents: 3 lines at most");
  return parts;
}

/** 2-4 "Use it when" bullets, then 1-3 "Do not use it" bullets naming the alternative. @param {Section[]} parts */
function checkWhenToUse(parts) {
  const bullets = section(parts, "When to use")
    .body.replaceAll(/\n {2,}/gu, " ")
    .split("\n")
    .filter((line) => line.startsWith("- "));
  const use = bullets.filter((line) => line.startsWith("- Use it when "));
  const avoid = bullets.filter((line) =>
    line.startsWith("- Do not use it when "),
  );
  assert.ok(use.length >= 2 && use.length <= 4, "2 to 4 'Use it when' bullets");
  assert.ok(
    avoid.length > 0 && avoid.length <= 3,
    "1 to 3 'Do not use it when'",
  );
  assert.deepEqual(bullets, [...use, ...avoid], "'Use it when' bullets first");
  avoid.forEach((line) => {
    assert.match(line, /`[^`]+`/u, "'Do not use it' names the better choice");
  });
}

/** Install and first example near the top; badges below Quick start. @param {string} readme @param {string} packageName */
function checkTop(readme, packageName) {
  const lines = readme.split("\n");
  const name = packageName.replaceAll(/[$()*+./?[\\\]^{|}]/gu, String.raw`\$&`);
  const pattern = new RegExp(String.raw`\b(?:add|install)\s+${name}\b`, "u");
  const install = lines.findIndex((line) => pattern.test(line));
  assert.ok(
    install !== -1 && install < FIRST_LINES,
    "README: put the install command in the first 40 lines",
  );
  const quick = section(sections(readme), "Quick start").line;
  const example = codeBlocks(readme).find((block) => block.line > quick);
  assert.ok(
    example && example.line <= FIRST_LINES,
    "README: start the Quick start example in the first 40 lines",
  );
  lines.forEach((line, index) => {
    if (/img\.shields\.io|badge\.svg/u.test(line))
      assert.ok(index + 1 > quick, "README: move badges below the Quick start");
  });
}

/**
 * Every block in every shipped doc is tagged and has no `...` gap. README `ts`
 * blocks are complete examples placed by a `// <path>.ts` comment (returned to
 * be compiled and run); `ts` blocks elsewhere start with `// Signature:` and
 * are the only ones allowed to omit imports.
 * @param {Record<string, string>} texts
 */
function checkCode(texts) {
  const gap = /^\s*(?:\/\/\s*)?(?:\.\.\.|…)\s*$/mu;
  Object.entries(texts).forEach(([file, text]) => {
    codeBlocks(text).forEach((block) => {
      const where = `${file}:${String(block.line)}`;
      assert.ok(block.lang, `${where} has no language`);
      assert.doesNotMatch(block.code, gap, `${where} has a ... gap`);
      if (file === "README.md" || block.lang !== "ts") return;
      const signature = block.code.startsWith("// Signature:\n");
      assert.ok(
        signature,
        `${where}: start with // Signature: or move the example to the README`,
      );
    });
  });
  return codeBlocks(String(texts["README.md"]))
    .filter((block) => block.lang === "ts")
    .map((block) => {
      const where = `README.md:${String(block.line)}`;
      const path = /^\/\/ (\S+\.m?ts)\n/u.exec(block.code)?.[1];
      assert.ok(path, `${where} must start with a // <path>.ts comment`);
      return { code: block.code, path };
    });
}

/** Relative links and their anchors resolve inside the package. @param {string} installed @param {Record<string, string>} texts */
function checkLinks(installed, texts) {
  Object.entries(texts).forEach(([file, text]) => {
    const links = text.matchAll(/\]\((?!https?:|mailto:)([^)\s]+)\)/gu);
    [...links].forEach((match) => {
      const link = String(match[1]);
      const [target = "", anchor] = link.split("#");
      const here = join(installed, file);
      const resolved = target ? join(dirname(here), target) : here;
      assert.ok(existsSync(resolved), `${file}: ${link} does not resolve`);
      if (anchor !== undefined) {
        const found = anchors(readFileSync(resolved, "utf8")).has(anchor);
        assert.ok(found, `${file}: ${link} has no such anchor`);
      }
    });
  });
}

/** @param {string} consumer @param {string} packageName @param {string[]} entries */
function probe(consumer, packageName, entries) {
  const file = join(consumer, "documentation-probe.ts");
  const imports = entries.map(
    (key, index) =>
      `import * as e${String(index)} from "${packageName}${key.slice(1)}";`,
  );
  writeFileSync(file, imports.join("\n"));
  const program = ts.createProgram([file], {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    types: [],
  });
  const source = program.getSourceFile(file);
  assert.ok(source, "the export probe did not compile");
  return { checker: program.getTypeChecker(), source };
}

/** Public exports of each entry point, from the installed types. @param {string} consumer @param {string} packageName @param {string[]} entries @returns {Entry[]} */
function exportsOf(consumer, packageName, entries) {
  const { checker, source } = probe(consumer, packageName, entries);
  const statements = source.statements.filter((node) =>
    ts.isImportDeclaration(node),
  );
  return statements.map((statement, index) => {
    const entry = String(entries[index]);
    const module = checker.getSymbolAtLocation(statement.moduleSpecifier);
    assert.ok(module, `cannot resolve ${entry}`);
    const symbols = checker.getExportsOfModule(module).map((symbol) => ({
      name: symbol.name,
      target:
        symbol.flags & ts.SymbolFlags.Alias
          ? checker.getAliasedSymbol(symbol)
          : symbol,
    }));
    assert.ok(symbols.length > 0, `${entry} exports nothing`);
    return { checker, entry, symbols };
  });
}

/** @param {ts.TypeChecker} checker @param {ts.Symbol} symbol */
const hasSummary = (checker, symbol) =>
  ts.displayPartsToString(symbol.getDocumentationComment(checker)).trim()
    .length > 0;

/** Public methods of a class symbol. @param {ts.TypeChecker} checker @param {ts.Symbol} symbol */
const publicMethods = (checker, symbol) =>
  checker
    .getDeclaredTypeOfSymbol(symbol)
    .getProperties()
    .filter((member) => {
      const declaration = member.declarations?.[0];
      if (!(member.flags & ts.SymbolFlags.Method) || !declaration) return false;
      const hidden = ts.ModifierFlags.NonPublicAccessibilityModifier;
      return !(ts.getCombinedModifierFlags(declaration) & hidden);
    });

/** TSDoc summary, README API row and reference heading. @param {Documented} documented @param {Entry} entry @param {Export} item */
function checkExport({ headings, table }, { checker, entry }, item) {
  const label = item.name === "default" ? entry.slice(2) : item.name;
  const row = item.name === "default" ? "`default" : `\`${label}\``;
  assert.ok(hasSummary(checker, item.target), `${label} has no TSDoc summary`);
  assert.ok(table.includes(row), `README API table lacks ${label}`);
  assert.ok(headings.has(slug(label)), `docs/API.md lacks a ${label} heading`);
  if (!(item.target.flags & ts.SymbolFlags.Class)) return;
  publicMethods(checker, item.target).forEach((method) => {
    const { name } = method;
    assert.ok(hasSummary(checker, method), `${name} has no TSDoc summary`);
    assert.ok(table.includes(`\`${name}(`), `README API table lacks ${name}`);
    assert.ok(headings.has(slug(name)), `docs/API.md lacks a ${name} heading`);
  });
}

/** A main-entry export carries `@see <package page>`. @param {Entry[]} entries @param {string} page */
function checkSee(entries, page) {
  const main = entries.find(({ entry }) => entry === ".");
  assert.ok(main, "package has no main entry");
  const linked = main.symbols.some(({ target }) =>
    target
      .getJsDocTags(main.checker)
      .some(
        (tag) =>
          tag.name === "see" &&
          ts.displayPartsToString(tag.text).includes(page),
      ),
  );
  assert.ok(linked, `a main-entry export needs TSDoc @see ${page}`);
}

/**
 * Every thrown error code, and every non-`ConvexError` class thrown, is in the
 * errors table and the reference. Codes are `code: "X"` literals and any
 * UPPER_SNAKE string literal in a source file that throws a `ConvexError`
 * (codes passed through a helper such as `requireText(value, "X", name)`).
 * @param {string} installed @param {string} errors @param {string} reference
 */
function checkErrorCodes(installed, errors, reference) {
  const sources = filesUnder(join(installed, "src"))
    .filter((file) => file.endsWith(".ts") && !file.includes("_generated"))
    .map((file) => readFileSync(file, "utf8"));
  const codes = errorCodes(sources);
  assert.ok(codes.size > 0, "found no error codes; update the pattern");
  assertDocumented(codes, errors, reference);
  assertDocumented(errorClasses(sources), errors, reference);
}

/** Thrown error codes in the given sources. @param {string[]} sources */
function errorCodes(sources) {
  const coded = /\b(?:fail\(|code:)\s*"([A-Z][\dA-Z_]+)"/gu;
  const snake = /"([A-Z][\dA-Z]*(?:_[\dA-Z]+)+)"/gu;
  return new Set(
    sources.flatMap((text) => [
      ...[...text.matchAll(coded)].map((match) => String(match[1])),
      ...(text.includes("new ConvexError")
        ? [...text.matchAll(snake)].map((match) => String(match[1]))
        : []),
    ]),
  );
}

/** Source text without its comment lines. @param {string} text */
const withoutComments = (text) =>
  text
    .split("\n")
    .filter((line) => !/^\s*(?:\*|\/\/|\/\*)/u.test(line))
    .join("\n");

/** Error classes thrown in the given sources, other than `ConvexError`. @param {string[]} sources */
function errorClasses(sources) {
  return new Set(
    sources.flatMap((text) =>
      [...withoutComments(text).matchAll(/\bthrow new (\w*Error)\(/gu)]
        .map((match) => String(match[1]))
        .filter((name) => name !== "ConvexError"),
    ),
  );
}

/**
 * Each name has a row in the errors table and an entry in the reference.
 * @param {Set<string>} names @param {string} errors @param {string} reference
 */
function assertDocumented(names, errors, reference) {
  names.forEach((name) => {
    assert.ok(
      errors.includes(`\`${name}\``),
      `Errors and fixes lacks ${name}; add a row for it`,
    );
    assert.ok(reference.includes(name), `docs/API.md lacks ${name}`);
  });
}

/** Hosts that answer every scripted request with 403; checked with `npm view`. */
const NPM_SITE =
  /^https:\/\/(?:www\.)?npmjs\.com\/package\/((?:@[\w.-]+\/)?[\w.-]+)/u;
const ATTEMPTS = 5;

/**
 * HTTP status after redirects. Retries only network errors, 429 and 5xx, with
 * exponential backoff (2, 4, 8, 16 s) or the server's `Retry-After` (up to 30 s);
 * a link that still fails after the last attempt fails the check.
 * @param {string} url @param {number} [attempt]
 * @returns {Promise<{ ok: boolean, status: string }>}
 */
async function statusOf(url, attempt = 1) {
  const { done, ok, status, wait } = await attemptOnce(url, attempt);
  if (done || attempt >= ATTEMPTS) return { ok, status };
  await sleep(wait);
  return statusOf(url, attempt + 1);
}

/**
 * One request: a final answer, or the wait before the next attempt.
 * @param {string} url @param {number} attempt
 * @returns {Promise<{ done: boolean, ok: boolean, status: string, wait: number }>}
 */
async function attemptOnce(url, attempt) {
  const wait = 2000 * 2 ** (attempt - 1);
  try {
    const response = await globalThis.fetch(url, {
      headers: { "user-agent": "vllnt-docs-link-check" },
      redirect: "follow",
      signal: AbortSignal.timeout(20_000),
    });
    await response.body?.cancel();
    const status = String(response.status);
    if (response.ok) return { done: true, ok: true, status, wait };
    const done = response.status !== 429 && response.status < 500;
    const after = Number(response.headers.get("retry-after"));
    const retryWait =
      Number.isFinite(after) && after > 0 ? Math.min(after, 30) * 1000 : wait;
    return { done, ok: false, status: `HTTP ${status}`, wait: retryWait };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { done: false, ok: false, status: `network error: ${reason}`, wait };
  }
}

/** External `http(s)` URLs outside code blocks, without fragments. @param {Record<string, string>} texts */
export function externalUrls(texts) {
  /** @type {Map<string, string>} */
  const found = new Map();
  Object.entries(texts).forEach(([file, text]) => {
    linesOutsideCode(text).forEach(({ content, line }) => {
      const matches = content.matchAll(/https?:\/\/[^\s<>()`"'\]]+/gu);
      [...matches].forEach(([raw]) => {
        const url = raw.replace(/[.,;:!?]+$/u, "").split("#")[0] ?? "";
        if (!found.has(url)) found.set(url, `${file}:${String(line)}`);
      });
    });
  });
  return found;
}

/**
 * Exact URLs from the shared Links block on hosts that answer 403 to CI
 * runners (a bot check on datacenter IPs; x.com answers 200 from other
 * networks). Printed as unchecked, never skipped without a note.
 */
const BOT_CHECKED = new Set(["https://x.com/bntvllnt"]);

/**
 * Every external link answers 2xx after redirects (retrying transient
 * failures). npmjs.com is exempt from fetching; its package must exist on the
 * registry (`npm view`). URLs in `BOT_CHECKED` are listed as unchecked.
 * @param {Record<string, string>} texts
 */
export async function checkExternalLinks(texts) {
  const failures = await failuresFrom([...externalUrls(texts)], 0);
  assert.deepEqual(
    failures,
    [],
    "external links must resolve; fix or remove them",
  );
}

/**
 * Failures for `entries[index]` onward, checked one at a time, in order.
 * @param {[string, string][]} entries @param {number} index
 * @returns {Promise<string[]>}
 */
async function failuresFrom(entries, index) {
  const entry = entries[index];
  if (entry === undefined) return [];
  const failure = await linkFailure(...entry);
  const rest = await failuresFrom(entries, index + 1);
  return failure === undefined ? rest : [failure, ...rest];
}

/**
 * Why one external link fails, or undefined when it passes or is unchecked.
 * @param {string} url @param {string} where
 * @returns {Promise<string | undefined>}
 */
async function linkFailure(url, where) {
  if (BOT_CHECKED.has(url)) {
    console.info(
      `UNCHECKED ${url} (${where}): bot check blocks CI; verify by hand`,
    );
    return;
  }
  const npm = NPM_SITE.exec(url);
  if (npm) return npmFailure(String(npm[1]), where);
  const { ok, status } = await statusOf(url);
  return ok ? undefined : `${where}: ${url} answered ${status}`;
}

/**
 * Why an npmjs.com package link fails: the package is not on the registry.
 * @param {string} name @param {string} where
 */
function npmFailure(name, where) {
  try {
    const out = execFileSync("npm", ["view", name, "name"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return out === name ? undefined : `${where}: ${name} is not on npm`;
  } catch {
    return `${where}: npm view ${name} failed`;
  }
}

/** Summary, when to use, links to the reference and errors, ecosystem block. @param {string} llms @param {string} name */
function checkLlms(llms, name) {
  assert.match(llms, /^> \S/mu, "llms.txt needs a > summary line");
  assert.ok(llms.includes("\n## When to use\n"), "llms.txt: ## When to use");
  assert.ok(llms.includes("](./docs/API.md)"), "llms.txt: link ./docs/API.md");
  const errors = "](./README.md#errors-and-fixes)";
  assert.ok(llms.includes(errors), "llms.txt: link the errors table");
  assert.ok(
    llms.endsWith(ecosystem(name)),
    "llms.txt must end with the exact ## Ecosystem block (see ecosystem())",
  );
  const index = llms.split(`${OSS}/llms.txt`).length - 1;
  assert.equal(index, 1, "llms.txt links the package index once");
}

/** @vllnt names under "Related packages" link their package page; no retired vllnt domain anywhere. @param {string} installed @param {Record<string, string>} texts */
function checkBacklinks(installed, texts) {
  Object.entries(texts).forEach(([file, text]) => {
    const related =
      sections(text).find((part) => part.name === "Related packages")?.body ??
      "";
    const names = related.matchAll(/\[`?@vllnt\/([\w-]+)`?\]\(([^)]+)\)/gu);
    [...names].forEach(([, other = "", url]) => {
      const page = `${OSS}/packages/${other}`;
      assert.equal(url, page, `${file}: link @vllnt/${other} to ${page}`);
    });
  });
  filesUnder(installed).forEach((file) => {
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(
      text,
      /vllnt\.ai/iu,
      `${file} mentions the retired vllnt domain; use vllnt.com`,
    );
  });
}

/**
 * Docs cover every export of every entry point; the main entry links its page.
 * @param {string} consumer
 * @param {{ exports: Record<string, unknown>, name: string }} metadata
 * @param {Documented} documented
 */
function checkApi(consumer, metadata, documented) {
  const keys = Object.keys(metadata.exports).filter(
    (key) => key !== "./package.json" && !key.endsWith(".js"),
  );
  const entries = exportsOf(consumer, metadata.name, keys);
  entries.forEach((entry) => {
    entry.symbols.forEach((item) => {
      checkExport(documented, entry, item);
    });
  });
  const name = metadata.name.split("/").at(-1) ?? metadata.name;
  checkSee(entries, `${OSS}/packages/${name}`);
}

/**
 * Search metadata: a description of 160 characters at most that does not
 * mention vllnt, and 8 to 12 unique keywords.
 * @param {{ description?: unknown, keywords?: unknown }} metadata
 */
function checkMetadata({ description, keywords }) {
  assert.ok(typeof description === "string", "package.json needs description");
  assert.ok(description.length <= 160, "description: 160 characters at most");
  assert.doesNotMatch(description, /vllnt/iu, "description: not 'for vllnt'");
  assert.ok(Array.isArray(keywords), "package.json needs keywords");
  const unique = new Set(keywords);
  assert.equal(unique.size, keywords.length, "keywords repeat");
  assert.ok(unique.size >= 8 && unique.size <= 12, "8 to 12 keywords");
}

/**
 * The package.json description opens the README and is the llms.txt summary;
 * the README Links section and footer match the shared blocks.
 * @param {Record<string, string>} texts
 * @param {Section[]} parts
 * @param {{ description?: unknown, name: string, repository?: Repository }} metadata
 */
function checkIdentity(texts, parts, metadata) {
  const description = String(metadata.description);
  const readme = String(texts["README.md"]);
  assert.equal(
    introSentence(readme),
    description,
    "README line under the title must equal package.json description",
  );
  const summary = String(texts["llms.txt"]).split("\n");
  assert.ok(summary.includes(`> ${description}`), "llms.txt: > <description>");
  const url = repositoryUrl(metadata.repository);
  const name = metadata.name.split("/").at(-1) ?? metadata.name;
  const body = section(parts, "Links").body.trim();
  assert.equal(
    body,
    links(name, url),
    "README ## Links must be exactly the shared block (see links())",
  );
  assert.ok(
    readme.endsWith(footer(name)),
    "README must end with the exact vllnt footer (see footer())",
  );
}

/** The README text between the title and the first section, on one line. @param {string} readme */
function introSentence(readme) {
  const title = readme.indexOf("\n");
  return readme
    .slice(title, readme.indexOf("\n## ", title))
    .replaceAll(
      /!\[[^\]]*\]\(https:\/\/raw\.githubusercontent\.com\/vllnt\/[^)]+\/\.github\/assets\/thumbnail\.png\)/g,
      "",
    )
    .trim()
    .replaceAll(/\s*\n\s*/gu, " ");
}

/** The repository web URL from package.json. @param {Repository | undefined} repository */
function repositoryUrl(repository) {
  const source = typeof repository === "object" ? repository.url : repository;
  assert.ok(typeof source === "string", "package.json needs repository.url");
  return source.replace(/^git\+/u, "").replace(/\.git$/u, "");
}

/** Shipped docs keyed by package-relative path. @param {string} installed */
function readTexts(installed) {
  const references = readdirSync(join(installed, "docs")).map(
    (file) => `docs/${file}`,
  );
  const files = ["README.md", "llms.txt", "CHANGELOG.md", ...references];
  return Object.fromEntries(
    files.map((file) => [file, readFileSync(join(installed, file), "utf8")]),
  );
}

/** The markdown table rows of a section body. @param {string} body */
const tableRows = (body) =>
  body
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .join("\n");

/**
 * Checks README.md, llms.txt and docs/ of an installed package and returns
 * the README `ts` blocks for the caller to compile and run.
 * @param {string} installed package directory inside node_modules
 * @param {string} consumer project that has the package installed
 * @param {{ network?: boolean }} [options] `network: false` skips external links
 */
export async function checkDocumentation(installed, consumer, options = {}) {
  /** @type {{ description?: unknown, exports: Record<string, unknown>, keywords?: unknown, name: string, repository?: Repository }} */
  const metadata = JSON.parse(
    readFileSync(join(installed, "package.json"), "utf8"),
  );
  const name = metadata.name.split("/").at(-1) ?? metadata.name;
  checkMetadata(metadata);
  const texts = readTexts(installed);
  const readme = String(texts["README.md"]);
  const reference = String(texts["docs/API.md"]);
  const parts = checkStructure(readme, metadata.name);
  checkWhenToUse(parts);
  checkIdentity(texts, parts, metadata);
  checkTop(readme, metadata.name);
  checkLinks(installed, texts);
  checkApi(consumer, metadata, {
    headings: anchors(reference),
    table: tableRows(section(parts, "API").body),
  });
  checkErrorCodes(
    installed,
    section(parts, "Errors and fixes").body,
    reference,
  );
  checkLlms(String(texts["llms.txt"]), name);
  checkBacklinks(installed, texts);
  const examples = checkCode(texts);
  if (options.network !== false) await checkExternalLinks(texts);
  return examples;
}

/**
 * Writes stub host files and the README examples under `consumer`, renaming
 * repeated paths, and returns the written paths.
 * @param {string} consumer @param {Record<string, string>} stubs @param {{ code: string, path: string }[]} examples
 */
export function writeHost(consumer, stubs, examples) {
  /** @type {string[]} */
  const seen = [];
  /** @type {string[]} */
  const written = [];
  const files = [
    ...Object.entries(stubs),
    ...examples.map(({ code, path }) => [path, code]),
  ];
  files.forEach(([path = "", code = ""]) => {
    const copies = seen.filter((file) => file === path).length;
    const target =
      copies === 0 ? path : path.replace(/\.ts$/u, `.${String(copies)}.ts`);
    seen.push(path);
    written.push(target);
    mkdirSync(dirname(join(consumer, target)), { recursive: true });
    writeFileSync(join(consumer, target), code);
  });
  return written;
}

/**
 * Component mount names used by the README's `convex.config.ts` blocks.
 * @param {string} installed @param {{ code: string, path: string }[]} examples
 */
function mountsOf(installed, examples) {
  const config = join(installed, "src/component/convex.config.ts");
  const definition = /defineComponent\(\s*"([^"]+)"/u;
  const component = definition.exec(readFileSync(config, "utf8"))?.[1];
  assert.ok(component, "cannot read the component name");
  const use = /app\.use\(\s*\w+\s*(?:,\s*\{\s*name:\s*"([^"]+)"\s*\})?\s*\)/gu;
  const names = examples
    .filter(({ path }) => path.endsWith("convex.config.ts"))
    .flatMap(({ code }) => [...code.matchAll(use)])
    .map((match) => match[1] ?? component);
  return [...new Set(names)];
}

/** README modules that define functions, as `api` keys. @param {{ path: string }[]} examples */
const modulesOf = (examples) =>
  [...new Set(examples.map(({ path }) => path))]
    .filter(
      (path) =>
        path.startsWith("convex/") &&
        !/convex\.config|\.test\.|_generated|schema/u.test(path),
    )
    .map((path) => path.slice("convex/".length, -".ts".length));

/**
 * The stub `convex/_generated/api.ts`: `api` and `internal` typed from the
 * example modules, `components` from their mounts.
 * @param {string} name @param {string[]} modules @param {string[]} mountNames
 */
function apiStub(name, modules, mountNames) {
  const fields = modules.map(
    (module, index) => `"${module}": typeof m${String(index)};`,
  );
  const mounts = mountNames.map((mount) => `"${mount}": ComponentApi;`);
  const api = [
    `import type { ComponentApi } from "${name}/_generated/component.js";`,
    `import { anyApi, componentsGeneric, type ApiFromModules, type FilterApi, type FunctionReference } from "convex/server";`,
    ...modules.map(
      (module, index) =>
        `import type * as m${String(index)} from "../${module}.js";`,
    ),
    `type FullApi = ApiFromModules<{ ${fields.join(" ")} }>;`,
    `export const api = anyApi as unknown as FilterApi<FullApi, FunctionReference<any, "public">>;`,
    `export const internal = anyApi as unknown as FilterApi<FullApi, FunctionReference<any, "internal">>;`,
    `export const components = componentsGeneric() as unknown as { ${mounts.join(" ")} };`,
  ];
  return `${api.join("\n")}\n`;
}

/**
 * Stub `convex/_generated` files typed from the README examples: `api` and
 * `internal` from the example modules, `components` from their mounts.
 * @param {string} installed @param {{ code: string, path: string }[]} examples
 * @returns {Record<string, string>}
 */
export function convexHost(installed, examples) {
  /** @type {{ name: string }} */
  const { name } = JSON.parse(
    readFileSync(join(installed, "package.json"), "utf8"),
  );
  const modules = modulesOf(examples);
  const mounts = mountsOf(installed, examples);
  const stubs = {
    "convex/_generated/api.ts": apiStub(name, modules, mounts),
    "convex/_generated/server.ts": `export { internalMutationGeneric as internalMutation, internalQueryGeneric as internalQuery, mutationGeneric as mutation, queryGeneric as query } from "convex/server";\n`,
  };
  // A README that shows its own host schema uses it; otherwise one with a host
  // table, so `register(t)` is always checked against a schema that is not
  // the component's (an empty schema would hide a too-narrow signature).
  return examples.some(({ path }) => path === "convex/schema.ts")
    ? stubs
    : {
        ...stubs,
        "convex/schema.ts": `import { defineSchema, defineTable } from "convex/server";\nimport { v } from "convex/values";\nexport default defineSchema({ hostOnly: defineTable({ key: v.string() }) });\n`,
      };
}
