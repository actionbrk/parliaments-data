/**
 * Iceland's Althing, from the Althing's open data (source althingi-xml): XML
 * files it updates about once a day. The seating plan lists the members who
 * sit now, substitutes sitting in place of a member included, and each
 * member's record gives the parliamentary group (þingflokkur) of their
 * current seat: one request for the plan, then one per member, at the pace
 * the Althing's server holds clients to (PACE).
 */
import {
  type Fetcher,
  Refusal,
  requestText,
  type SourceGroup,
  tally,
} from "./fetcher.ts";

const XML_URL = "https://www.althingi.is/altext/xml/";

/** The seating plan as it stands (sætaskipun). */
const SEATING_URL = `${XML_URL}saetaskipan/`;

/**
 * The pace of the requests. The Althing's server answers HTTP 429 (too many
 * requests) to a burst of them: read four at a time from GitHub's runners,
 * the 64th was refused. So they go one at a time, a pause apart, and an HTTP
 * 429 is waited out, as long as the server asks (Retry-After) or `waitMs` when
 * it doesn't say. Exported so that the tests need not wait.
 */
export const PACE = {
  /** The pause before each request but the first. */
  pauseMs: 1_000,
  /** The wait after an HTTP 429 that doesn't say how long to wait. */
  waitMs: 60_000,
  /** A longer wait asked for fails the run: the Fetch job would time out. */
  maxWaitMs: 120_000,
  /** The HTTP 429s a run waits out; the next one fails it. */
  maxWaits: 3,
};

function memberUrl(id: string): string {
  return `${XML_URL}thingmenn/thingmadur/?nr=${id}`;
}

/** The ids of the members in a seating plan. */
export function parseSeating(xml: string): string[] {
  if (!/<sætaskipun[\s>]/.test(xml)) {
    throw new Error("unexpected answer: no seating plan (sætaskipun)");
  }
  return [...xml.matchAll(/<þingmaður id=['"](\d+)['"]/g)].map((match) =>
    match[1]
  );
}

/** A parliamentary group, as a member's record gives it. */
export interface MemberGroup {
  /** The Althing's short code for the group: "S", "Sf", "U"... */
  key: string;
  label: string;
}

/** The parliamentary group of a member's current seat, from their record. */
export function parseGroup(xml: string): MemberGroup {
  const seat = xml.match(
    /<núverandiþingseta>([\s\S]*?)<\/núverandiþingseta>/,
  )?.[1];
  const group = seat?.match(
    /<þingflokkur skammstöfun=['"]([^'"]*)['"]\s*>([^<]*)<\/þingflokkur>/,
  );
  if (!group) {
    throw new Error(
      "unexpected answer: no parliamentary group for the member's current seat",
    );
  }
  return { key: group[1].trim(), label: group[2].trim() };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * A reader of the Althing's files at PACE, one request at a time, for one
 * run. Any failure but an HTTP 429 it may wait out is final, as requestText
 * makes it.
 */
export function pacedReader(): (url: string) => Promise<string> {
  let first = true;
  let waits = 0;
  return async (url) => {
    if (!first) await sleep(PACE.pauseMs);
    first = false;
    for (;;) {
      try {
        return await requestText(url);
      } catch (error) {
        if (!(error instanceof Refusal) || error.status !== 429) throw error;
        const wait = error.retryAfterMs ?? PACE.waitMs;
        if (waits === PACE.maxWaits || wait > PACE.maxWaitMs) throw error;
        waits++;
        await sleep(wait);
      }
    }
  };
}

/** The parliamentary group of member `id`, read from their record. */
async function readGroup(
  read: (url: string) => Promise<string>,
  id: string,
): Promise<MemberGroup> {
  const url = memberUrl(id);
  const record = await read(url);
  try {
    return parseGroup(record);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${url}: ${message}`);
  }
}

/** Seats per parliamentary group, keyed by the Althing's short code. */
export function countMembers(groups: readonly MemberGroup[]): SourceGroup[] {
  return tally(groups, (group) => group.key, (group) => group.label);
}

export const althingi: Fetcher = {
  source: "althingi-xml",
  // Keyed by the Althing's codes, not by the parties' list letters that the
  // chamber file's ids follow: its S is the Sjálfstæðisflokkur (D), its Sf
  // the Samfylkingin (S).
  groups: {
    S: "d",
    Sf: "s",
    V: "c",
    Flf: "f",
    M: "m",
    F: "b",
    // The members of no group ("utan þingflokka").
    U: "utan-thfl",
  },
  async read() {
    const read = pacedReader();
    const ids = parseSeating(await read(SEATING_URL));
    const groups: MemberGroup[] = [];
    for (const id of ids) groups.push(await readGroup(read, id));
    return countMembers(groups);
  },
};
