/**
 * The United Kingdom's House of Commons and House of Lords, from the UK
 * Parliament's Members API (source parliament-uk-api): its "State of the
 * Parties", the number of members each party has in a House on a given day.
 */
import { type Fetcher, requestJson, type SourceGroup } from "./fetcher.ts";

/** The service sources.yaml cites; the address below is built on it. */
const SERVICE_URL = "https://members-api.parliament.uk/";

/** House 1 is the Commons, 2 the Lords. */
export type House = 1 | 2;

/** `day` is written YYYY-MM-DD. */
function partiesUrl(house: House, day: string): string {
  return `${SERVICE_URL}api/Parties/StateOfTheParties/${house}/${day}`;
}

/**
 * The parties, by the number the API gives each, the same in both Houses.
 * Labour's covers its members who sit as Labour (Co-op).
 */
const PARTIES = {
  "15": "lab",
  "4": "con",
  "17": "ld",
  "1036": "ruk",
  "29": "snp",
  "30": "sf",
  "44": "green",
  "7": "dup",
  "22": "pc",
  "31": "sdlp",
  "1": "apni",
  "1117": "rb",
  "158": "tuv",
  "38": "uup",
  "1115": "yp",
};

/** The API numbers what is no party (independents, the Speaker...) like one. */
const GROUPS: Record<House, Record<string, string>> = {
  1: { ...PARTIES, "8": "ind", "47": "speaker" },
  2: {
    ...PARTIES,
    "6": "xb",
    "3": "bishops",
    "283": "lord-speaker",
    "49": "non-affiliated",
    // Members who sit on their own as independents of some party, or did in
    // the past ten years, none of them with that party's group: Conservative
    // Independent, Independent Labour, Labour Independent, Independent Liberal
    // Democrat, Independent Ulster Unionist, Independent Social Democrat.
    "5": "non-affiliated",
    "10": "non-affiliated",
    "43": "non-affiliated",
    "50": "non-affiliated",
    "52": "non-affiliated",
    "53": "non-affiliated",
  },
};

export interface StateOfTheParties {
  items?: {
    value?: { total?: number; party?: { id?: number; name?: string } };
  }[];
}

/** Seats per party with members, as the API counts them, keyed by its number. */
export function countParties(data: StateOfTheParties): SourceGroup[] {
  if (!Array.isArray(data?.items)) {
    throw new Error('unexpected answer: no list of parties ("items")');
  }
  return data.items.flatMap(({ value }) => {
    const id = value?.party?.id;
    const label = value?.party?.name ?? "";
    const seats = value?.total;
    if (typeof id !== "number" || typeof seats !== "number") {
      throw new Error(
        `unexpected answer: party "${label}" has no number, or no total`,
      );
    }
    return seats > 0 ? [{ key: String(id), label, seats }] : [];
  });
}

export function parliamentUk(house: House): Fetcher {
  return {
    source: "parliament-uk-api",
    groups: GROUPS[house],
    // The Lords have no fixed number of seats: their members are as many as
    // have been appointed.
    sizeVaries: house === 2,
    async read() {
      const today = new Date().toISOString().slice(0, 10);
      return countParties(
        await requestJson(partiesUrl(house, today)) as StateOfTheParties,
      );
    },
  };
}
