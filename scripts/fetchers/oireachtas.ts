/**
 * Ireland's Dáil and Seanad, from the open data API of the Houses of the
 * Oireachtas (source oireachtas-opendata): the members of the current House,
 * each with the party they belong to.
 *
 * Seats are counted by party: the API doesn't give the technical groups that
 * members too few to form a group of their own join in the Dáil, to share
 * speaking time.
 */
import {
  type Fetcher,
  requestJson,
  type SourceGroup,
  tally,
} from "./fetcher.ts";

/** The service sources.yaml cites; the addresses below are built on it. */
const SERVICE_URL = "https://api.oireachtas.ie/v1/";

/** More than there are Houses, or members of one, so as to get them all. */
const LIMIT = 1000;

export type IrishChamber = "dail" | "seanad";

function requestUrl(
  list: "houses" | "members",
  parameters: Record<string, string>,
): string {
  const query = new URLSearchParams({ ...parameters, limit: String(LIMIT) });
  return `${SERVICE_URL}${list}?${query}`;
}

/** Days, written YYYY-MM-DD. */
interface DateRange {
  start: string;
  /** Null while it lasts. */
  end: string | null;
}

/** One Dáil or Seanad, from its first day to its dissolution. */
interface House {
  houseCode: string;
  /** "34" for the 34th Dáil, but "1934" for one of the Irish Free State's Seanads. */
  houseNo: string;
}

interface Party {
  /** The party's name, words joined by underscores: "Fianna_Fáil". */
  partyCode: string;
  showAs: string;
  dateRange: DateRange;
}

/** The API's lists all count what they hold in full, whatever the limit. */
interface List<T> {
  head?: { counts?: { resultCount?: number } };
  results?: T[];
}

export type HouseList = List<
  { house: House & { showAs: string; dateRange: DateRange } }
>;

export type MemberList = List<{
  member: {
    memberships: {
      membership: {
        house: House;
        dateRange: DateRange;
        /** Every party the member has belonged to in that House. */
        parties: { party: Party }[];
      };
    }[];
  };
}>;

/** What `list` holds, failing on an answer that leaves some of it out. */
function allOf<T>(list: List<T>, what: string): T[] {
  if (!Array.isArray(list?.results)) {
    throw new Error(`unexpected answer: no list of ${what}`);
  }
  const total = list.head?.counts?.resultCount;
  if (list.results.length !== total) {
    throw new Error(
      `incomplete answer: ${list.results.length} ${what} out of ${total}`,
    );
  }
  return list.results;
}

/**
 * The number of the current House ("34"): the last to have begun, since the
 * numbers don't tell. Fails between its dissolution and the first day of the
 * next, when it has no member.
 */
export function currentHouse(list: HouseList, chamber: IrishChamber): string {
  const latest = allOf(list, "Houses")
    .map(({ house }) => house)
    .filter((house) => house.houseCode === chamber)
    .sort((a, b) => a.dateRange.start < b.dateRange.start ? -1 : 1)
    .at(-1);
  if (!latest) throw new Error(`unexpected answer: no House is a ${chamber}`);
  if (latest.dateRange.end !== null) {
    throw new Error(
      `the ${latest.showAs} ended on ${latest.dateRange.end}, and the source doesn't list the next one yet`,
    );
  }
  return latest.houseNo;
}

/**
 * Seats per party in a House, keyed by its code: one per member whose
 * membership of that House has no end date, for the party they belong to now.
 * The list also holds the members who have left since it began, and, for each
 * member, the parties they have left.
 */
export function countMembers(list: MemberList, house: House): SourceGroup[] {
  const parties = allOf(list, "members").flatMap(({ member }) => {
    const seat = member.memberships
      .map(({ membership }) => membership)
      .find((membership) =>
        membership.house.houseCode === house.houseCode &&
        membership.house.houseNo === house.houseNo &&
        membership.dateRange.end === null
      );
    if (!seat) return [];
    // The one joined last, should two of them have no end date.
    const current = seat.parties
      .map(({ party }) => party)
      .filter((party) => party.dateRange.end === null)
      .sort((a, b) => a.dateRange.start < b.dateRange.start ? -1 : 1)
      .at(-1);
    return [current];
  });
  return tally(
    parties,
    (party) => party?.partyCode ?? "",
    (party) => party?.showAs ?? "no current party",
  );
}

export function oireachtas(chamber: IrishChamber): Fetcher {
  return {
    source: "oireachtas-opendata",
    groups: {
      "Fianna_Fáil": "ff",
      "Sinn_Féin": "sf",
      "Fine_Gael": "fg",
      "Social_Democrats": "sd",
      "Labour_Party": "lab",
      "Independent_Ireland": "ii",
      "People_Before_Profit_Solidarity": "pbp-solidarity",
      "Aontú": "aontu",
      // 100% Redress.
      "100%_RDR": "100-rdr",
      "Green_Party": "gp",
      "Independent": "ind",
    },
    async read() {
      const houseNo = currentHouse(
        await requestJson(requestUrl("houses", { chamber })) as HouseList,
        chamber,
      );
      const members = await requestJson(
        requestUrl("members", { chamber, house_no: houseNo }),
      ) as MemberList;
      return countMembers(members, { houseCode: chamber, houseNo });
    },
  };
}
