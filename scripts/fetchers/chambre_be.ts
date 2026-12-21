/**
 * Belgium's Chamber of Representatives, from its website (source chambre-be):
 * its page of the 150 deputies, which gives the political group of each. The
 * Chamber has no open data service.
 */
import {
  type Fetcher,
  requestBytes,
  type SourceGroup,
  tally,
} from "./fetcher.ts";

/** "Les 150 Députés". */
const DEPUTIES_URL =
  "https://www.lachambre.be/kvvcr/showpage.cfm?section=/depute&language=fr&cfm=/site/wwwcfm/depute/cvlist54.cfm";

/**
 * Seats per political group, keyed by its name on the page: one per deputy.
 * Each deputy has a table row, with a link to their own page
 * (cvview54.cfm?key=07757) and one to their group's (namegroup=Ecolo%2DGroen),
 * whose text is the group's name.
 */
export function countDeputies(html: string): SourceGroup[] {
  const seen = new Set<string>();
  const groups: string[] = [];
  for (const row of html.split(/<tr[\s>]/i)) {
    const deputy = row.match(/cvview54\.cfm\?key=(\w+)/)?.[1];
    if (!deputy) continue;
    if (seen.has(deputy)) {
      throw new Error(`unexpected page: deputy ${deputy} is listed twice`);
    }
    seen.add(deputy);

    const group = row.match(/<a [^>]*namegroup=[^>]*>([^<]*)<\/a>/i)?.[1]
      .replaceAll("&amp;", "&").trim();
    if (!group) {
      throw new Error(`unexpected page: deputy ${deputy} has no group`);
    }
    groups.push(group);
  }
  if (groups.length === 0) {
    throw new Error(`no deputy is listed on ${DEPUTIES_URL}`);
  }
  return tally(groups, (group) => group, (group) => group);
}

export const chambreBe: Fetcher = {
  source: "chambre-be",
  groups: {
    "N-VA": "n-va",
    VB: "vb",
    MR: "mr",
    PS: "ps",
    "Les Engagés": "les-engages",
    "PVDA-PTB": "pvda-ptb",
    Vooruit: "vooruit",
    "cd&v": "cd-v",
    "Ecolo-Groen": "ecolo-groen",
    "Anders.": "anders",
    // The deputies who belong to no political group: the independents, and
    // the one elected for DéFI, whom the page lists under their party.
    INDEP: "ni",
    DéFI: "ni",
  },
  async read() {
    const page = await requestBytes(DEPUTIES_URL);
    // Served in ISO-8859-1, though its own <meta> tag says UTF-8.
    return countDeputies(new TextDecoder("iso-8859-1").decode(page));
  },
};
