/**
 * What the audit-parties skill's scripts share: reading the repository's
 * data for the scope asked, the comments above its entries, and patient
 * requests to sources that turn busy clients away.
 */
import { isMap, isSeq, parseDocument } from "yaml";

import {
  type Dataset,
  formatProblem,
  validateRepository,
} from "../../../../scripts/validate.ts";

export type CountryEntry = Dataset["countries"][number];

export interface Scope {
  dataset: Dataset;
  /** The countries asked for, all of them when none was. */
  countries: CountryEntry[];
  /** The chambers asked for ("fra/upper"); a bare country asks for all its chambers. */
  chambers: string[];
  /** Whether --flagged was given: only what needs a look is printed. */
  flaggedOnly: boolean;
}

/**
 * The scope the command line asks for: country codes (fra) or chamber paths
 * (fra/upper), and --flagged. Validates the data first, as everything else
 * assumes it is sound, and exits on a problem or an unknown name.
 */
export async function readScope(args: string[]): Promise<Scope> {
  const report = await validateRepository(Deno.cwd());
  if (report.problems.length > 0) {
    for (const problem of report.problems) {
      console.error(formatProblem(problem, false));
    }
    console.error("\ndata/ has problems: fix them (deno task validate) first.");
    Deno.exit(1);
  }
  const { dataset } = report;
  const asked = args.filter((arg) => !arg.startsWith("--"))
    .map((arg) => arg.toLowerCase().replace(/\.yaml$/, ""));
  const known = dataset.countries.flatMap(({ code, chambers }) => [
    code,
    ...chambers.map(({ type }) => `${code}/${type}`),
  ]);
  const unknown = asked.filter((name) => !known.includes(name));
  if (unknown.length > 0) {
    console.error(
      `Not in data/: ${unknown.join(", ")}. Known: ${known.join(", ")}.`,
    );
    Deno.exit(2);
  }

  const countries = dataset.countries.filter(({ code }) =>
    asked.length === 0 ||
    asked.some((name) => name === code || name.startsWith(`${code}/`))
  );
  const chambers = countries.flatMap(({ code, chambers }) =>
    chambers.map(({ type }) => `${code}/${type}`)
  ).filter((path) =>
    asked.length === 0 ||
    asked.some((name) => name === path || name === path.split("/")[0])
  );
  return {
    dataset,
    countries,
    chambers,
    flaggedOnly: args.includes("--flagged"),
  };
}

/**
 * The comment above each entry of the list `key` (parties, groups) in a
 * data file, by the entry's id: the reasons a party's colour or a group's
 * parties are what they are.
 */
export function commentsOf(path: string, key: string): Map<string, string> {
  const comments = new Map<string, string>();
  const document = parseDocument(Deno.readTextFileSync(path));
  const list = document.get(key, true);
  if (!isSeq(list)) return comments;
  list.items.forEach((item, index) => {
    if (!isMap(item)) return;
    const comment = item.commentBefore ??
      (index === 0 ? list.commentBefore : undefined);
    const id = item.get("id");
    if (comment && typeof id === "string") {
      comments.set(
        id,
        comment.split("\n").map((line) => line.trim()).join(" ").trim(),
      );
    }
  });
  return comments;
}

/** Lowercase, without accents or punctuation: for loose comparisons. */
export function loose(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const TIMEOUT_MS = 90_000;

/**
 * `url`'s answer, a redirect included (with `redirect: "manual"`), tried
 * again after a pause when the server says it is busy (HTTP 429 or 503) or
 * the connection fails. Undefined for a 404.
 */
export async function request(
  url: string,
  init: RequestInit = {},
): Promise<Response | undefined> {
  const pauses = [2_000, 5_000, 15_000];
  for (let attempt = 0;; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      if (attempt >= pauses.length) {
        throw new Error(`${url} could not be read (${messageOf(error)})`);
      }
      await sleep(pauses[attempt]);
      continue;
    }
    if (response.ok || (response.status >= 300 && response.status < 400)) {
      return response;
    }
    await response.body?.cancel();
    if (response.status === 404) return undefined;
    if (
      (response.status === 429 || response.status === 503) &&
      attempt < pauses.length
    ) {
      const asked = Number(response.headers.get("retry-after"));
      await sleep(
        Number.isFinite(asked) && asked > 0
          ? Math.min(asked * 1000, 30_000)
          : pauses[attempt],
      );
      continue;
    }
    throw new Error(`${url} answered HTTP ${response.status}`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** `work` over `items`, `limit` at a time, in order. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await work(items[index]);
      }
    },
  );
  await Promise.all(workers);
  return results;
}
