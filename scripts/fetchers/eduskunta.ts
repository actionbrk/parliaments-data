/**
 * Finland's Parliament (Eduskunta), from its open data API (source
 * eduskunta-opendata): the members in office, each with the parliamentary
 * group they joined last.
 */
import {
  type Fetcher,
  requestJson,
  type SourceGroup,
  tally,
} from "./fetcher.ts";

/**
 * The members in office ("Nykyinen"), with their latest group alone: neither
 * the former ones nor those whose mandate is suspended, while they sit in the
 * European Parliament say. It asks for more members than there are seats, so
 * as to get them all.
 */
const QUERY = {
  category: "kansanedustaja",
  expression: { property: "edustajantoimenTila", stringValue: "Nykyinen" },
  fields: { operation: "include", list: ["viimeisinEduskuntaryhma"] },
  maxResults: 300,
  // The expression alone, with no text search on top of it.
  combinedSearch: false,
};

const PARAMETERS = new URLSearchParams({ q: JSON.stringify(QUERY) });
const MEMBERS_URL = `https://api.eduskunta.fi/api/v1/search?${PARAMETERS}`;

/** A member's time in a parliamentary group. */
interface Membership {
  /** The group's code and name: "SD01~SOSIALIDEMOKRAATTINEN EDUSKUNTARYHMÄ". */
  tunnus: string;
  nimi: { fi: string | null };
  /** The day it ended, null while it lasts. */
  loppupvm: string | null;
}

interface Member {
  viimeisinEduskuntaryhma: Membership | null;
}

export interface SearchAnswer {
  searchMetadata: { totalResultCount: number };
  results: { kansanedustaja: Member }[];
}

/**
 * Seats per parliamentary group, one per member, keyed by the group's code:
 * the name that follows it changes when the group is renamed, the code stays.
 * A member whose latest membership has ended belongs to no group.
 */
export function countMembers(answer: SearchAnswer): SourceGroup[] {
  if (!Array.isArray(answer?.results)) {
    throw new Error("unexpected answer: no list of members");
  }
  const total = answer.searchMetadata?.totalResultCount;
  if (answer.results.length !== total) {
    throw new Error(
      `incomplete answer: ${answer.results.length} members out of ${total}`,
    );
  }
  const memberships = answer.results.map((result) => {
    const latest = result.kansanedustaja?.viimeisinEduskuntaryhma;
    return latest && !latest.loppupvm ? latest : undefined;
  });
  return tally(
    memberships,
    (membership) => membership?.tunnus.split("~")[0] ?? "",
    (membership) =>
      membership?.nimi.fi ?? membership?.tunnus ?? "no parliamentary group",
  );
}

export const eduskunta: Fetcher = {
  source: "eduskunta-opendata",
  groups: {
    KOK01: "kok",
    PS01: "ps",
    SD01: "sdp",
    KESK01: "kesk",
    VIHR01: "vihr",
    VAS01: "vas",
    // The Swedish group (Ruotsalainen eduskuntaryhmä).
    R01: "rkp",
    KD01: "kd",
    LIIK01: "liik",
    // Timo Vornanen's group (Eduskuntaryhmä Timo Vornanen).
    PG61: "vornanen",
  },
  async read() {
    return countMembers(await requestJson(MEMBERS_URL) as SearchAnswer);
  },
};
