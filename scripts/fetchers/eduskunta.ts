/**
 * Finland's Parliament (Eduskunta), from its open data (source
 * eduskunta-opendata): the seating of the plenary hall, which gives each of
 * the 200 seats with the member who holds it and the code of their
 * parliamentary group.
 */
import {
  type Fetcher,
  requestJson,
  type SourceGroup,
  tally,
} from "./fetcher.ts";

const SEATING_URL = "https://avoindata.eduskunta.fi/api/v1/seating/";

export interface Seat {
  /** The member's id; none for a seat nobody holds. */
  hetekaId?: number | null;
  /** The code of the member's parliamentary group: "kok", "sd", "r"... */
  party?: string | null;
}

/**
 * Seats per parliamentary group, keyed by its code: one per seat held. The
 * API names groups by their code alone, which serves as their label too.
 */
export function countSeats(seats: unknown): SourceGroup[] {
  if (!Array.isArray(seats)) {
    throw new Error("unexpected answer: no list of seats");
  }
  const held = (seats as (Seat | null)[]).filter((seat) =>
    seat?.hetekaId != null
  ) as Seat[];
  return tally(
    held,
    (seat) => seat.party ?? "",
    (seat) => seat.party ?? "no parliamentary group",
  );
}

export const eduskunta: Fetcher = {
  source: "eduskunta-opendata",
  groups: {
    kok: "kok",
    ps: "ps",
    sd: "sdp",
    kesk: "kesk",
    vihr: "vihr",
    vas: "vas",
    // The Swedish group (Ruotsalainen eduskuntaryhmä).
    r: "rkp",
    kd: "kd",
    liik: "liik",
    // Timo Vornanen's group (Eduskuntaryhmä Timo Vornanen).
    tv: "vornanen",
  },
  async read() {
    return countSeats(await requestJson(SEATING_URL));
  },
};
