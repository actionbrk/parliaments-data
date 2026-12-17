/**
 * Iceland's Althing, from the Althing's open data (source althingi-xml): XML
 * files it updates about once a day. The seating plan lists the members who
 * sit now, substitutes sitting in place of a member included, and each
 * member's record gives the parliamentary group (þingflokkur) of their
 * current seat: one request for the plan, then one per member.
 */
import {
  type Fetcher,
  requestText,
  type SourceGroup,
  tally,
} from "./fetcher.ts";

const XML_URL = "https://www.althingi.is/altext/xml/";

/** The seating plan as it stands (sætaskipun). */
const SEATING_URL = `${XML_URL}saetaskipan/`;

/** How many members' records are read at a time, to spare the Althing's server. */
const PARALLEL = 4;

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

/** `work` done for each item, `PARALLEL` at a time; results in the items' order. */
async function inParallel<T, R>(
  items: readonly T[],
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const index = next++;
      try {
        results[index] = await work(items[index]);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, items.length) }, worker),
  );
  return results;
}

/** The parliamentary group of member `id`, read from their record. */
async function readGroup(id: string): Promise<MemberGroup> {
  const url = memberUrl(id);
  const record = await requestText(url);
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
    const ids = parseSeating(await requestText(SEATING_URL));
    return countMembers(await inParallel(ids, readGroup));
  },
};
