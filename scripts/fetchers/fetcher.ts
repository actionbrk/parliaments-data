/**
 * What every fetcher under scripts/fetchers/ provides, and the helpers they
 * share. A fetcher reads one chamber's seat counts from its source; writing
 * them into the chamber file is scripts/fetch.ts's job.
 */

/** A parliamentary group as a source reports it. */
export interface SourceGroup {
  /**
   * How the source identifies the group: a code where it has one, its name
   * otherwise. The fetcher's `groups` maps it to the group's id.
   */
  key: string;
  /** The group's name as the source gives it, for messages about a key nobody mapped yet. */
  label: string;
  seats: number;
}

export interface Fetcher {
  /** Id in data/sources.yaml. The chamber file must name the same source. */
  source: string;
  /**
   * The id, in the chamber file, of the group each of the source's keys
   * stands for. Several keys may share an id. A key missing here stops the
   * update: the group it stands for needs details only a person can give
   * (CONTRIBUTING.md, "Adding a chamber").
   */
  groups: Readonly<Record<string, string>>;
  /** The chamber's current seat counts, as the source reports them. */
  read(): Promise<SourceGroup[]>;
}

/**
 * A list as a source answered it, `total` being how many entries the source
 * says it holds. Fails when some are missing, since the seats of members left
 * out would pass for vacant ones, or when there is no list at all. `what`
 * names the entries in the messages.
 */
export function completeList<T>(
  list: T[] | undefined,
  total: number | undefined,
  what: string,
): T[] {
  if (!Array.isArray(list)) {
    throw new Error(`unexpected answer: no list of ${what}`);
  }
  if (list.length !== total) {
    throw new Error(
      `incomplete answer: ${list.length} ${what} out of ${total}`,
    );
  }
  return list;
}

/** One seat per member, counted under the key `keyOf` gives the member. */
export function tally<T>(
  members: Iterable<T>,
  keyOf: (member: T) => string,
  labelOf: (member: T) => string,
): SourceGroup[] {
  const groups = new Map<string, SourceGroup>();
  for (const member of members) {
    const key = keyOf(member);
    const group = groups.get(key);
    if (group) group.seats += 1;
    else groups.set(key, { key, label: labelOf(member), seats: 1 });
  }
  return [...groups.values()];
}

/**
 * For the whole answer, body included. Long enough for the Austrian export
 * (about 3 MB), short of a hung run.
 */
const TIMEOUT_MS = 90_000;

/**
 * The pauses before each new attempt at a request whose connection failed: a
 * request gets one attempt more than there are pauses. Sources cut a
 * connection now and then, which would otherwise fail a whole run. Exported
 * so that the tests need not wait.
 */
export const RETRY = { delaysMs: [1_000, 3_000] };

/** A request that failed before the source had answered completely. */
class Unreadable extends Error {
  constructor(message: string, readonly transient: boolean) {
    super(message);
  }
}

/** Why reading `url` failed, with the URL: fetch's own errors name neither. */
function unreadable(url: string, error: unknown): Unreadable {
  if (error instanceof DOMException && error.name === "TimeoutError") {
    // Not transient: trying again would only multiply the wait.
    return new Unreadable(
      `${url} could not be read (no complete answer within ${
        TIMEOUT_MS / 1000
      } s)`,
      false,
    );
  }
  const cause = error instanceof Error && error.cause instanceof Error
    ? `: ${error.cause.message}`
    : "";
  const message = error instanceof Error ? error.message : String(error);
  return new Unreadable(`${url} could not be read (${message}${cause})`, true);
}

/** The most of a source's explanation an error quotes. */
const MAX_EXPLANATION = 200;

/**
 * What a source that refused a request says about it, when it says it in
 * plain text: the first line, such as the maintenance notice dati.camera.it
 * answers with while its SPARQL endpoint is down. An HTML error page is left
 * out, having nothing short to quote. "" when there is nothing to add.
 */
async function explanation(response: Response): Promise<string> {
  const type = response.headers.get("Content-Type") ?? "";
  if (!type.toLowerCase().startsWith("text/plain")) {
    await response.body?.cancel();
    return "";
  }
  const text = await response.text().catch(() => "");
  const line = text.trim().split("\n")[0].trim();
  if (!line) return "";
  const quoted = line.length > MAX_EXPLANATION
    ? `${line.slice(0, MAX_EXPLANATION)}…`
    : line;
  return `: ${quoted}`;
}

/**
 * A source's answer other than a 2xx, as requestText, requestBytes and the
 * requests built on them fail with it: what the source answered, for a
 * fetcher that handles some answers (an HTTP 429, too many requests, say).
 */
export class Refusal extends Error {
  constructor(
    message: string,
    /** The HTTP status the source answered. */
    readonly status: number,
    /**
     * How long the source asks to be left alone before the next request (its
     * Retry-After header), in milliseconds; undefined when it doesn't say.
     */
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

/**
 * A Retry-After header's wait in milliseconds: it gives a number of seconds
 * or an HTTP date. Undefined for no header, or one that says neither.
 */
export function retryAfterMs(
  header: string | null,
  now: number = Date.now(),
): number | undefined {
  const value = header?.trim();
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/**
 * The body of `url`, read with `read`, failing on any answer but a 2xx (a
 * Refusal) and on a source that hangs. Every failure, the body's included,
 * names the URL; a refusal also quotes what the source says about it, when it
 * says it in plain text.
 */
async function requestOnce<T>(
  url: string,
  init: RequestInit,
  read: (response: Response) => Promise<T>,
): Promise<T> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal });
  } catch (error) {
    throw unreadable(url, error);
  }
  if (!response.ok) {
    const wait = retryAfterMs(response.headers.get("Retry-After"));
    throw new Refusal(
      `${url} answered HTTP ${response.status}${await explanation(response)}`,
      response.status,
      wait,
    );
  }
  try {
    return await read(response);
  } catch (error) {
    throw unreadable(url, error);
  }
}

/**
 * `requestOnce`, tried again after a pause (RETRY) when the connection failed.
 * What the source answered, a refusal included, and a timeout are final.
 */
async function request<T>(
  url: string,
  init: RequestInit,
  read: (response: Response) => Promise<T>,
): Promise<T> {
  for (let attempt = 0;; attempt++) {
    try {
      return await requestOnce(url, init, read);
    } catch (error) {
      const pause = RETRY.delaysMs[attempt];
      if (
        pause === undefined || !(error instanceof Unreadable && error.transient)
      ) throw error;
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
}

/** The body of `url` as text: see `request`. */
export function requestText(
  url: string,
  init: RequestInit = {},
): Promise<string> {
  return request(url, init, (response) => response.text());
}

/** The body of `url` as bytes: see `request`. */
export function requestBytes(
  url: string,
  init: RequestInit = {},
): Promise<Uint8Array> {
  return request(
    url,
    init,
    async (response) => new Uint8Array(await response.arrayBuffer()),
  );
}

/**
 * The body of `url` as text, read with curl instead of fetch, sending
 * `headers`. For two kinds of sources: one whose bot protection refuses Deno's
 * fetch whatever headers it sends, telling clients apart by their TLS and
 * HTTP/2 handshakes, but lets curl through; and one whose server drops the
 * connection as soon as it has answered, without closing TLS (close_notify),
 * which fetch often reports as a failure and curl doesn't, the answer being
 * complete. Follows redirects and fails as requestText does, on any answer
 * but a 2xx and on a source that hangs, naming the URL; it makes a single
 * attempt.
 */
export async function requestTextWithCurl(
  url: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<string> {
  const command = new Deno.Command("curl", {
    args: [
      "--silent",
      "--show-error",
      "--fail",
      "--location",
      "--compressed",
      "--max-time",
      String(TIMEOUT_MS / 1000),
      ...Object.entries(headers).flatMap(([name, value]) => [
        "--header",
        `${name}: ${value}`,
      ]),
      url,
    ],
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
  });

  let result: Deno.CommandOutput;
  try {
    result = await command.output();
  } catch (error) {
    const message = error instanceof Deno.errors.NotFound
      ? "curl is not installed"
      : error instanceof Error
      ? error.message
      : String(error);
    throw new Error(`${url} could not be read (${message})`);
  }
  if (result.success) return new TextDecoder().decode(result.stdout);

  // curl's exit codes: 22 for an HTTP error under --fail, 28 for a timeout.
  const stderr = new TextDecoder().decode(result.stderr).trim();
  const status = stderr.match(/returned error: (\d{3})/)?.[1];
  if (result.code === 22 && status) {
    throw new Error(`${url} answered HTTP ${status}`);
  }
  if (result.code === 28) {
    throw new Error(
      `${url} could not be read (no complete answer within ${
        TIMEOUT_MS / 1000
      } s)`,
    );
  }
  throw new Error(
    `${url} could not be read (${
      stderr.replace(/^curl: /, "") || `curl exited with ${result.code}`
    })`,
  );
}

/** `text` parsed as JSON, or an error naming `url`, the address it came from. */
export function parseJson(url: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${url} did not answer JSON (${message})`);
  }
}

/**
 * The body of `url` parsed as JSON, failing as requestText does, and on an
 * answer that is not JSON (an error or bot-check page served with HTTP 200).
 * Its shape is the caller's to check.
 */
export async function requestJson(
  url: string,
  init: RequestInit = {},
): Promise<unknown> {
  return parseJson(url, await requestText(url, init));
}

/**
 * The rows of a SPARQL SELECT on `endpoint`, each variable's value as a
 * string. Fails as requestJson does, and on an answer that isn't SPARQL JSON
 * results (a firewall's error page served with HTTP 200, say).
 */
export async function requestSparql(
  endpoint: string,
  query: string,
): Promise<Record<string, string>[]> {
  const url = `${endpoint}?${new URLSearchParams({ query })}`;
  const answer = await requestJson(url, {
    headers: { Accept: "application/sparql-results+json" },
  }) as { results?: { bindings?: Record<string, { value?: string }>[] } };

  const bindings = answer?.results?.bindings;
  if (!Array.isArray(bindings)) {
    throw new Error(`${endpoint} did not answer SPARQL results`);
  }
  return bindings.map((binding) =>
    Object.fromEntries(
      Object.entries(binding).map(([name, term]) => [name, term.value ?? ""]),
    )
  );
}
