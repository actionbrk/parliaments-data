/**
 * Denmark's Folketing, from the Folketing's open data (source
 * folketinget-oda): its OData API, which records the parliamentary groups
 * (Folketingsgruppe) of each session and who belongs to them, and when. A
 * member on leave is replaced by the substitute who holds the membership
 * meanwhile. Each member outside the groups is recorded as a group of their
 * own, all of them under the short name UFG.
 */
import {
  type Fetcher,
  requestJson,
  type SourceGroup,
  tally,
} from "./fetcher.ts";

const SERVICE_URL = "https://oda.ft.dk/api/";

/** The type of actor (Aktørtype) of a parliamentary group. */
const GROUP_TYPE = 4;

/** The role (AktørAktørRolle) of a group's member: "medlem". */
const MEMBER_ROLE = 15;

/** More pages than a reading needs (two of 100 rows): a bound, so a loop cannot spin. */
const MAX_PAGES = 20;

export interface Group {
  id: number;
  /** The group's short name: "S", "SF", "UFG"... */
  gruppenavnkort: string | null;
  navn: string | null;
}

export interface Membership {
  /** The member. */
  fraaktørid: number;
  /** The group. */
  tilaktørid: number;
  startdato: string;
}

interface Page<T> {
  value?: T[];
  "odata.nextLink"?: string;
}

/** Every row of `entity` the query `params` selects, following the API's paging. */
async function readAll<T>(
  entity: string,
  params: Record<string, string>,
): Promise<T[]> {
  let url: string | undefined = `${SERVICE_URL}${
    encodeURIComponent(entity)
  }?${new URLSearchParams({ ...params, $format: "json" })}`;
  const all: T[] = [];
  for (let pages = 0; url; pages++) {
    if (pages === MAX_PAGES) {
      throw new Error(`${entity} has more than ${MAX_PAGES} pages`);
    }
    const page = await requestJson(url) as Page<T>;
    if (!Array.isArray(page?.value)) {
      throw new Error(`unexpected answer for ${entity}: no "value" list`);
    }
    all.push(...page.value);
    url = page["odata.nextLink"];
  }
  return all;
}

/** The date (YYYY-MM-DD) it is in Copenhagen at `instant`. */
export function dayInCopenhagen(instant: Date): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Copenhagen",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const part = (type: string) =>
    parts.find((candidate) => candidate.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/**
 * A group's name, less the member's name that each group of one outside the
 * groups adds to it ("Uden for folketingsgrupperne - Jane Doe").
 */
function groupName(group: Group): string {
  return (group.navn ?? "").replace(/ - .*$/, "");
}

/**
 * Seats per group, keyed by its short name (gruppenavnkort): one per member,
 * counted in the group they joined last should two of their memberships
 * overlap. A membership of a group not listed is an error.
 */
export function countMembers(
  groups: Group[],
  memberships: Membership[],
): SourceGroup[] {
  const byId = new Map(groups.map((group) => [group.id, group]));
  const latest = new Map<number, Membership>();
  for (const membership of memberships) {
    const known = latest.get(membership.fraaktørid);
    if (!known || membership.startdato > known.startdato) {
      latest.set(membership.fraaktørid, membership);
    }
  }
  const members = [...latest.values()].map((membership) => {
    const group = byId.get(membership.tilaktørid);
    if (!group?.gruppenavnkort) {
      throw new Error(
        "unexpected answer: a membership of a group that is not current",
      );
    }
    return group;
  });
  return tally(
    members,
    (group) => group.gruppenavnkort ?? "",
    groupName,
  );
}

export const folketinget: Fetcher = {
  source: "folketinget-oda",
  groups: {
    S: "s",
    SF: "sf",
    V: "v",
    DF: "df",
    LA: "la",
    M: "m",
    KF: "kf",
    EL: "el",
    DD: "dd",
    RV: "rv",
    ALT: "alt",
    BP: "bp",
    IA: "ia",
    N: "n",
    JF: "jf",
    SP: "sp",
    // The members outside the groups ("Uden for folketingsgrupperne").
    UFG: "ufg",
  },
  async read() {
    const day = `datetime'${dayInCopenhagen(new Date())}T00:00:00'`;
    const current =
      `startdato le ${day} and (slutdato eq null or slutdato ge ${day})`;
    const groups = await readAll<Group>("Aktør", {
      $filter: `typeid eq ${GROUP_TYPE} and ${current}`,
      $select: "id,gruppenavnkort,navn",
    });
    if (groups.length === 0) {
      throw new Error("the Folketing has no parliamentary group on this day");
    }
    const ofGroups = groups.map((group) => `tilaktørid eq ${group.id}`);
    const memberships = await readAll<Membership>("AktørAktør", {
      $filter: `rolleid eq ${MEMBER_ROLE} and ${current} and (${
        ofGroups.join(" or ")
      })`,
      $select: "fraaktørid,tilaktørid,startdato",
    });
    return countMembers(groups, memberships);
  },
};
