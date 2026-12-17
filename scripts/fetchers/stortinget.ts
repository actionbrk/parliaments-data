/**
 * Norway's Storting, from the Storting's open data (source
 * stortinget-opendata): the representatives who sit today, substitutes
 * sitting in place of a representative on leave or in the government
 * included, each with their party. The representatives of a party make up its
 * group in the Storting.
 */
import {
  type Fetcher,
  requestJson,
  type SourceGroup,
  tally,
} from "./fetcher.ts";

const REPRESENTATIVES_URL =
  "https://data.stortinget.no/eksport/dagensrepresentanter?format=json";

export interface Representative {
  parti?: { id?: string | null; navn?: string | null } | null;
}

export interface RepresentativeList {
  dagensrepresentanter_liste?: Representative[] | null;
}

/** Seats per party, keyed by its id ("A", "FrP"): one per representative. */
export function countRepresentatives(data: RepresentativeList): SourceGroup[] {
  const representatives = data?.dagensrepresentanter_liste;
  if (!Array.isArray(representatives)) {
    throw new Error(
      'unexpected answer: no list of representatives ("dagensrepresentanter_liste")',
    );
  }
  return tally(
    representatives,
    (representative) => representative.parti?.id ?? "",
    (representative) => representative.parti?.navn ?? "no party",
  );
}

export const stortinget: Fetcher = {
  source: "stortinget-opendata",
  groups: {
    A: "a",
    FrP: "frp",
    H: "h",
    SV: "sv",
    Sp: "sp",
    R: "r",
    MDG: "mdg",
    KrF: "krf",
    V: "v",
  },
  async read() {
    return countRepresentatives(
      await requestJson(REPRESENTATIVES_URL) as RepresentativeList,
    );
  },
};
