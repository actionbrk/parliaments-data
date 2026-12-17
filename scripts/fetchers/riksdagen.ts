/**
 * Sweden's Riksdag, from the Riksdag's open data (source riksdagen-opendata):
 * its API's list of members, which gives by default the members serving now,
 * substitutes serving in place of a member included, each with their party.
 * The members of a party make up its group in the Riksdag.
 */
import {
  type Fetcher,
  requestJson,
  type SourceGroup,
  tally,
} from "./fetcher.ts";

const MEMBERS_URL = "https://data.riksdagen.se/personlista/?utformat=json";

export interface Member {
  /** The member's party, as its abbreviation: "S", "M", "SD"... */
  parti?: string | null;
}

/**
 * The API's answer: the XML list turned into JSON, which gives a single
 * member as an object rather than a list of one.
 */
export interface MemberList {
  personlista?: { person?: Member[] | Member | null } | null;
}

/** Seats per party, keyed by its abbreviation: one per member serving. */
export function countMembers(data: MemberList): SourceGroup[] {
  const people = data?.personlista?.person;
  if (!people || typeof people !== "object") {
    throw new Error('unexpected answer: no list of members ("personlista")');
  }
  return tally(
    Array.isArray(people) ? people : [people],
    (member) => member.parti ?? "",
    (member) => member.parti ?? "no party",
  );
}

export const riksdagen: Fetcher = {
  source: "riksdagen-opendata",
  groups: {
    S: "s",
    M: "m",
    SD: "sd",
    V: "v",
    C: "c",
    KD: "kd",
    MP: "mp",
    L: "l",
  },
  async read() {
    return countMembers(await requestJson(MEMBERS_URL) as MemberList);
  },
};
