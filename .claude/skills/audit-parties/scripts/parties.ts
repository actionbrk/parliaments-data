/**
 * Compares every party in data/<iso3>/country.yaml with what Party Facts and
 * Wikidata say of it today, for the audit-parties skill (../SKILL.md). It
 * changes nothing: it prints, country by country, each party's details and
 * the points to look into ("⚑"), in Markdown.
 *
 *   deno run --allow-read=. --allow-net --allow-env=LOG_STREAM,LOG_TOKENS \
 *     .claude/skills/audit-parties/scripts/parties.ts [--flagged] [fra deu ...]
 *
 * Run it from the repository's root. With country codes (or chamber paths
 * such as fra/upper), only those countries; with --flagged, only the parties
 * with a point to look into. For each party it gives:
 *
 * - the groups that list it, or that none does, and the comment above it;
 * - its Party Facts entry: name, years, and the datasets linked to the id,
 *   marking those the Parliaments app reads through it; whether Party Facts
 *   says the party ended, and then the entries that may be its successor;
 *   for a party with no Party Facts id, the entries that may be it;
 * - its Wikidata item, reached through the Wikipedia article Party Facts
 *   links (or, failing that, an article named after the party: a guess, said
 *   as such): official and short names, colour (P465, best rank only, as
 *   CONTRIBUTING.md asks), dissolution and successor. When the item was
 *   dissolved (Party Facts often links a predecessor), the party is compared
 *   with its successor, or else with the item named after it.
 *
 * Its points are leads for a person or Claude to check, not verdicts: a
 * name Wikidata gives differently may be the one that is out of date. A
 * source that cannot be read is reported, and the rest carries on.
 */
import { parse as parseCsv } from "@std/csv";

import type { Party } from "../../../../scripts/validate.ts";
import {
  commentsOf,
  type CountryEntry,
  loose,
  mapLimit,
  messageOf,
  readScope,
  request,
} from "./common.ts";

const PARTY_FACTS = {
  core: "https://partyfacts.herokuapp.com/download/core-parties-csv/",
  external: "https://partyfacts.herokuapp.com/download/external-parties-csv/",
};
const WIKIDATA_SPARQL = "https://query.wikidata.org/sparql";

/**
 * The Party Facts datasets the Parliaments app joins on partyfacts_id:
 * changing a party's id changes which of their rows it shows. CHES is not
 * among them: the app links it through its own curated ches_id, which it
 * fills from Party Facts only for a party it creates, so a new id leaves it
 * unchanged.
 */
const READ_BY_APP: Record<string, string> = {
  gps: "GPS 2019",
  populist: "PopuList",
  wptags: "Wikipedia tags",
};

/**
 * The Wikipedias, and label languages, to try for each country's parties.
 * A country missing here falls back to English: add it when adding one.
 */
const LANGUAGES: Record<string, string[]> = {
  aut: ["de"],
  bel: ["nl", "fr", "de"],
  che: ["de", "fr", "it"],
  deu: ["de"],
  esp: ["es", "ca", "eu", "gl"],
  fra: ["fr"],
  ita: ["it", "de"],
  nld: ["nl"],
  prt: ["pt"],
};

// ---------------------------------------------------------------------------
// Party Facts

interface PartyFactsEntry {
  id: number;
  country: string;
  short: string;
  name: string;
  english: string;
  other: string;
  first: string;
  last: string;
  wikipedia: string;
  /** Its names and abbreviations, compared loosely (`loose`). */
  names: string[];
  shorts: string[];
}

interface PartyFacts {
  entries: Map<number, PartyFactsEntry>;
  /** The dataset keys linked to each Party Facts id. */
  datasets: Map<number, Set<string>>;
}

async function readPartyFacts(): Promise<PartyFacts> {
  const [core, external] = await Promise.all(
    [PARTY_FACTS.core, PARTY_FACTS.external].map(async (url) => {
      const response = await request(url);
      if (!response) throw new Error(`${url} answered HTTP 404`);
      return parseCsv(await response.text(), { skipFirstRow: true });
    }),
  );

  const entries = new Map<number, PartyFactsEntry>();
  for (const row of core) {
    const id = Number(row.partyfacts_id);
    if (!Number.isInteger(id)) continue;
    const [short, name, english, other] = [
      row.name_short,
      row.name,
      row.name_english,
      row.name_other,
    ].map((value) => value ?? "");
    entries.set(id, {
      id,
      country: row.country ?? "",
      short,
      name,
      english,
      other,
      first: row.year_first ?? "",
      last: row.year_last ?? "",
      wikipedia: row.wikipedia ?? "",
      names: [name, english, ...other.split(/\s*\/\s*/)].map(loose)
        .filter((text) => text.length >= 4),
      // "FN / RN" goes by both.
      shorts: short.split(/\s*(?:\/|—|–|\|)\s*/).map(loose).filter(Boolean),
    });
  }
  if (entries.size === 0) {
    throw new Error(`${PARTY_FACTS.core} holds no party: has it changed?`);
  }

  const datasets = new Map<number, Set<string>>();
  for (const row of external) {
    const id = Number(row.partyfacts_id);
    if (!row.partyfacts_id || !Number.isInteger(id)) continue;
    const keys = datasets.get(id) ?? new Set<string>();
    keys.add(row.dataset_key ?? "");
    datasets.set(id, keys);
  }
  return { entries, datasets };
}

/**
 * The Party Facts entries of `country` that may be `party`: its abbreviation
 * among theirs, or one name containing the other. Abbreviations of one or
 * two letters only match one exactly.
 */
function candidates(
  partyFacts: PartyFacts,
  country: string,
  party: Party,
  except?: number,
): PartyFactsEntry[] {
  const abbreviation = loose(party.abbreviation);
  const name = loose(party.name);
  const found: PartyFactsEntry[] = [];
  for (const entry of partyFacts.entries.values()) {
    if (entry.country !== country.toUpperCase() || entry.id === except) {
      continue;
    }
    const byAbbreviation = entry.shorts.includes(abbreviation);
    const byName = name.length >= 4 &&
      entry.names.some((other) => other.includes(name) || name.includes(other));
    if (byAbbreviation || byName) found.push(entry);
  }
  // Current entries first, then the most recent.
  return found.sort((a, b) =>
    Number(Boolean(a.last)) - Number(Boolean(b.last)) ||
    Number(b.first || 0) - Number(a.first || 0)
  );
}

function describeEntry(partyFacts: PartyFacts, entry: PartyFactsEntry): string {
  const years = `${entry.first || "?"}–${entry.last}`;
  const names = [entry.name, entry.english].filter(Boolean);
  return `${entry.id} ${names[0] ?? ""}${
    entry.short ? ` (${entry.short})` : ""
  }, ${years} · ${describeDatasets(partyFacts.datasets.get(entry.id))}`;
}

function describeDatasets(keys: Set<string> | undefined): string {
  if (!keys || keys.size === 0) return "no dataset linked";
  const read = [...keys].filter((key) => key in READ_BY_APP).sort()
    .map((key) => READ_BY_APP[key]);
  const others = keys.size - read.length;
  return `app reads: ${
    read.length ? read.join(", ") : "none"
  }; ${others} other dataset${others === 1 ? "" : "s"} linked`;
}

// ---------------------------------------------------------------------------
// Wikipedia and Wikidata

interface ItemFound {
  qid: string;
  /** How it was reached, for the report. */
  via: string;
  /** Found from the party's name rather than from Party Facts. */
  guessed: boolean;
}

/**
 * The Wikidata item of a Wikipedia article, redirects followed, if there is
 * one. Wikidata's Special:ItemByTitle answers with a redirect to the item;
 * Wikipedia's own APIs turn busy clients away (HTTP 429) far sooner.
 */
async function itemOfArticle(
  language: string,
  title: string,
): Promise<{ qid: string; title: string } | undefined> {
  const path = encodeURIComponent(title.replaceAll(" ", "_"))
    .replaceAll("%2F", "/");
  const response = await request(
    `https://www.wikidata.org/wiki/Special:ItemByTitle/${language}wiki/${path}`,
    { redirect: "manual" },
  );
  await response?.body?.cancel();
  const qid = response?.headers.get("location")?.match(/\/(Q\d+)$/)?.[1];
  return qid ? { qid, title: title.replaceAll("_", " ") } : undefined;
}

/** The language and title of a Wikipedia article's URL, and its #section. */
function parseArticleUrl(
  address: string,
): { language: string; title: string; section: string } | undefined {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return undefined;
  }
  const host = url.hostname.match(/^([a-z-]+)\.(?:m\.)?wikipedia\.org$/);
  if (!host || !url.pathname.startsWith("/wiki/")) return undefined;
  let title = url.pathname.slice("/wiki/".length);
  try {
    title = decodeURIComponent(title);
  } catch {
    // Left as it is: the summary endpoint will say whether it exists.
  }
  return { language: host[1], title, section: url.hash.slice(1) };
}

interface ItemDetails {
  labels: { text: string; lang: string }[];
  official: { text: string; lang: string }[];
  short: { text: string; lang: string }[];
  /** Hex, uppercase, without "#". Best rank only. */
  colours: string[];
  dissolved: string[];
  successors: string[];
  isParty: boolean;
}

function emptyDetails(): ItemDetails {
  return {
    labels: [],
    official: [],
    short: [],
    colours: [],
    dissolved: [],
    successors: [],
    isParty: false,
  };
}

/** What Wikidata says of `qids`, in one query. */
async function readItems(
  qids: readonly string[],
  languages: readonly string[],
): Promise<Map<string, ItemDetails>> {
  const details = new Map<string, ItemDetails>();
  if (qids.length === 0) return details;
  const query = `SELECT ?item ?prop ?value (LANG(?value) AS ?lang) WHERE {
  VALUES ?item { ${qids.map((qid) => `wd:${qid}`).join(" ")} }
  { ?item wdt:P465 ?value . BIND("colour" AS ?prop) }
  UNION { ?item wdt:P1448 ?value . BIND("official" AS ?prop) }
  UNION { ?item wdt:P1813 ?value . BIND("short" AS ?prop) }
  UNION { ?item rdfs:label ?value .
          FILTER(LANG(?value) IN (${
    languages.map((lang) => JSON.stringify(lang)).join(", ")
  }))
          BIND("label" AS ?prop) }
  UNION { ?item wdt:P576 ?value . BIND("dissolved" AS ?prop) }
  UNION { ?item wdt:P1366|wdt:P156 ?value . BIND("successor" AS ?prop) }
  UNION { FILTER EXISTS { ?item wdt:P31/wdt:P279* wd:Q7278 }
          BIND("party" AS ?prop) BIND("yes" AS ?value) }
}`;
  const response = await request(WIKIDATA_SPARQL, {
    method: "POST",
    headers: {
      Accept: "application/sparql-results+json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ query }),
  });
  if (!response) throw new Error(`${WIKIDATA_SPARQL} answered HTTP 404`);
  const answer = await response.json() as {
    results?: {
      bindings?: Record<string, { value?: string } | undefined>[];
    };
  };
  const rows = answer.results?.bindings;
  if (!Array.isArray(rows)) {
    throw new Error(`${WIKIDATA_SPARQL} did not answer SPARQL results`);
  }

  for (const row of rows) {
    const qid = row.item?.value?.split("/").pop() ?? "";
    const value = row.value?.value ?? "";
    const lang = row.lang?.value ?? "";
    const item = details.get(qid) ?? emptyDetails();
    details.set(qid, item);
    switch (row.prop?.value) {
      case "colour":
        item.colours.push(value.replace(/^#/, "").toUpperCase());
        break;
      case "official":
        item.official.push({ text: value, lang });
        break;
      case "short":
        item.short.push({ text: value, lang });
        break;
      case "label":
        item.labels.push({ text: value, lang });
        break;
      case "dissolved":
        item.dissolved.push(value.slice(0, 10));
        break;
      case "successor":
        item.successors.push(value.split("/").pop() ?? value);
        break;
      case "party":
        item.isParty = true;
        break;
    }
  }
  for (const item of details.values()) {
    item.colours = [...new Set(item.colours)];
    item.dissolved = [...new Set(item.dissolved)];
    item.successors = [...new Set(item.successors)];
  }
  return details;
}

// ---------------------------------------------------------------------------
// Report

interface Entry {
  country: string;
  party: Party;
  /** "lower/soc": the groups listing the party. */
  groups: string[];
  /** The comment above the party in country.yaml, if any. */
  comment?: string;
  partyFacts?: PartyFactsEntry;
  /** The item Party Facts' article is about, or one guessed from the name. */
  item?: ItemFound;
  /**
   * When `item` was dissolved and Wikidata names no single active successor:
   * the item of an article named after the party, if there is one.
   */
  current?: ItemFound;
  lines: string[];
  flags: string[];
}

type Text = { text: string; lang: string };

function quoted(values: Text[]): string {
  return [
    ...new Set(values.map((v) => `«${v.text}»${v.lang ? `@${v.lang}` : ""}`)),
  ]
    .join(", ");
}

/** `values` in `languages` (or with no language), or all of them if none is. */
function inLanguages(values: Text[], languages: readonly string[]): Text[] {
  const kept = values.filter((v) =>
    !v.lang || v.lang === "mul" || languages.includes(v.lang)
  );
  return kept.length ? kept : values;
}

/**
 * The names to compare a party's with: its official names (P1448) and its
 * labels in the country's languages. Official names are often registered in
 * capitals («PARTI SOCIALISTE»), hence the loose comparisons.
 */
function namesOf(item: ItemDetails, languages: readonly string[]): Text[] {
  return [
    ...item.official,
    ...item.labels.filter((l) =>
      l.lang === "mul" || languages.includes(l.lang)
    ),
  ];
}

function describeItem(
  qid: string,
  item: ItemDetails | undefined,
  languages: readonly string[],
): string {
  if (!item) return `${qid}: Wikidata said nothing of it`;
  const parts = [qid];
  const names = namesOf(item, languages);
  if (names.length) parts.push(`names ${quoted(names)}`);
  else if (item.labels.length) parts.push(`label ${quoted(item.labels)}`);
  if (item.short.length) {
    parts.push(`short names ${quoted(inLanguages(item.short, languages))}`);
  }
  parts.push(
    item.colours.length
      ? `colour ${item.colours.map((c) => `#${c}`).join(", ")}`
      : "no colour",
  );
  if (item.dissolved.length) {
    parts.push(`dissolved ${item.dissolved.join(", ")}`);
  }
  if (!item.isParty) parts.push("not an instance of political party (Q7278)");
  return parts.join(" · ");
}

/** The points on which the entry's party and Wikidata's `item` disagree. */
function compare(
  entry: Entry,
  item: ItemDetails,
  label: string,
  languages: readonly string[],
): string[] {
  const { party } = entry;
  const flags: string[] = [];
  const names = namesOf(item, languages);
  // Some parties go by their short name ("Les Vert-e-s"), and it matches.
  const known = [...names, ...item.short];
  if (names.length && !known.some((n) => loose(n.text) === loose(party.name))) {
    flags.push(`name: ${label} names it ${quoted(names)}`);
  }
  if (
    item.short.length &&
    !item.short.some((s) => loose(s.text) === loose(party.abbreviation))
  ) {
    flags.push(
      `abbreviation: ${label}'s short names are ${
        quoted(inLanguages(item.short, languages))
      }`,
    );
  }
  const colour = party.color.replace(/^#/, "").toUpperCase();
  if (item.colours.length === 0) {
    // CONTRIBUTING.md: the party then takes its group's colour, and a
    // comment above it says so.
    if (!/P465|colou?r/i.test(entry.comment ?? "")) {
      flags.push(
        `colour: ${label} gives none, and no comment above the party says where ${party.color} comes from`,
      );
    }
  } else if (!item.colours.includes(colour)) {
    flags.push(
      `colour: ${label}'s P465 is ${
        item.colours.map((c) => `#${c}`).join(", ")
      }, not ${party.color}`,
    );
  } else if (item.colours.length > 1) {
    flags.push(
      `colour: ${label} gives several, none preferred (${
        item.colours.map((c) => `#${c}`).join(", ")
      })`,
    );
  }
  return flags;
}

/** The parties of `countries`, each with the groups listing it. */
function partiesOf(countries: CountryEntry[]): Entry[] {
  return countries.flatMap(({ code, country, chambers }) => {
    const comments = commentsOf(`data/${code}/country.yaml`, "parties");
    return country.parties.map((party) => {
      const groups = chambers.flatMap(({ type, chamber }) =>
        chamber.groups.filter((group) => group.parties.includes(party.id))
          .map((group) => `${type}/${group.id}`)
      );
      const comment = comments.get(party.id);
      return {
        country: code,
        party,
        groups,
        comment,
        lines: comment ? [`comment: «${comment}»`] : [],
        flags: groups.length ? [] : [
          "no group lists it, though country.yaml holds the parties groups are made of",
        ],
      };
    });
  });
}

function checkPartyFacts(entry: Entry, partyFacts: PartyFacts) {
  const id = entry.party.partyfacts_id;
  if (id === undefined) {
    // A party sitting now is not one Party Facts saw end long ago.
    const recent = new Date().getUTCFullYear() - 5;
    const found = candidates(partyFacts, entry.country, entry.party)
      .filter((e) => !e.last || Number(e.last) >= recent).slice(0, 5);
    entry.lines.push("Party Facts: no id in country.yaml");
    if (found.length) {
      entry.flags.push(
        `Party Facts may list it now: ${
          found.map((e) => describeEntry(partyFacts, e)).join("; ")
        }`,
      );
    }
    return;
  }

  const pf = partyFacts.entries.get(id);
  if (!pf) {
    entry.flags.push(`Party Facts has no entry ${id}`);
    return;
  }
  entry.partyFacts = pf;
  entry.lines.push(`Party Facts ${describeEntry(partyFacts, pf)}`);
  if (pf.country !== entry.country.toUpperCase()) {
    entry.flags.push(`Party Facts files ${id} under ${pf.country}`);
  }
  if (pf.last) {
    const others = candidates(partyFacts, entry.country, entry.party, id)
      .filter((e) => !e.last || Number(e.last) >= Number(pf.last))
      .slice(0, 5);
    entry.flags.push(
      `Party Facts says ${id} ended in ${pf.last}${
        others.length
          ? `. Entries that may be the party now: ${
            others.map((e) => describeEntry(partyFacts, e)).join("; ")
          }`
          : ""
      }`,
    );
  }
}

/**
 * The item of a Wikipedia article named after the party, in one of its
 * country's languages: a guess, which the report says.
 */
async function guessItem(entry: Entry): Promise<ItemFound | undefined> {
  // Titles are case-sensitive after their first letter, and party articles
  // mostly in sentence case ("Gauche républicaine et socialiste").
  const name = entry.party.name;
  const titles = [
    ...new Set([name, name.charAt(0) + name.slice(1).toLowerCase()]),
  ];
  for (const language of LANGUAGES[entry.country] ?? ["en"]) {
    for (const title of titles) {
      const found = await itemOfArticle(language, title);
      if (found) {
        return {
          qid: found.qid,
          via:
            `${language}.wikipedia «${found.title}», found by the party's name: a guess`,
          guessed: true,
        };
      }
    }
  }
  return undefined;
}

/**
 * Sets `entry.item`: the Wikidata item of the article Party Facts links or,
 * failing that, of an article named after the party. A link to a section of
 * an article (a party's national branch within a European party, say) is
 * about another party: it is used only when no article bears the name.
 */
async function findItem(entry: Entry) {
  try {
    const article = entry.partyFacts?.wikipedia
      ? parseArticleUrl(entry.partyFacts.wikipedia)
      : undefined;
    if (article && !article.section) {
      const found = await itemOfArticle(article.language, article.title);
      if (found) {
        entry.item = {
          qid: found.qid,
          via:
            `${article.language}.wikipedia «${found.title}», linked by Party Facts`,
          guessed: false,
        };
        return;
      }
    }

    entry.item = await guessItem(entry);
    if (!article?.section) return;
    const linked = `«${
      article.title.replaceAll("_", " ")
    }» #${article.section}`;
    if (entry.item) {
      entry.lines.push(
        `Party Facts links a section of an article, ${linked}: the party's own article was looked for instead`,
      );
      return;
    }
    const found = await itemOfArticle(article.language, article.title);
    if (found) {
      entry.item = {
        qid: found.qid,
        via: `${article.language}.wikipedia ${linked}, linked by Party Facts`,
        guessed: false,
      };
      entry.flags.push(
        `Party Facts links a section of an article, ${linked}: its item is likely another party's, and no article bears the party's name`,
      );
    }
  } catch (error) {
    entry.flags.push(`Wikipedia could not be read (${messageOf(error)})`);
  }
}

/** A dissolved item's successor when Wikidata names just one, still active. */
function activeSuccessor(
  item: ItemDetails,
  items: Map<string, ItemDetails>,
): [string, ItemDetails] | undefined {
  if (item.successors.length !== 1) return undefined;
  const [qid] = item.successors;
  const successor = items.get(qid);
  return successor && successor.dissolved.length === 0
    ? [qid, successor]
    : undefined;
}

/** `items` with what Wikidata says of `qids` it lacks. */
async function readMore(
  items: Map<string, ItemDetails>,
  qids: string[],
  languages: readonly string[],
) {
  const missing = [...new Set(qids)].filter((qid) => !items.has(qid));
  for (const [qid, item] of await readItems(missing, languages)) {
    items.set(qid, item);
  }
}

/**
 * What Wikidata says of the entries' items, of a dissolved item's
 * successors and, where Party Facts links a predecessor Wikidata names no
 * single active successor for, of the item named after the party.
 */
async function readAllItems(
  entries: Entry[],
  languages: readonly string[],
): Promise<Map<string, ItemDetails>> {
  const items = new Map<string, ItemDetails>();
  await readMore(
    items,
    entries.flatMap((e) => e.item ? [e.item.qid] : []),
    languages,
  );
  await readMore(
    items,
    [...items.values()].flatMap((item) =>
      item.dissolved.length ? item.successors : []
    ),
    languages,
  );

  const stale = entries.filter((entry) => {
    const item = entry.item && !entry.item.guessed
      ? items.get(entry.item.qid)
      : undefined;
    return item !== undefined && item.dissolved.length > 0 &&
      !activeSuccessor(item, items);
  });
  await mapLimit(stale, 4, async (entry) => {
    try {
      entry.current = await guessItem(entry);
    } catch (error) {
      entry.flags.push(`Wikipedia could not be read (${messageOf(error)})`);
    }
  });
  await readMore(
    items,
    stale.flatMap((e) => e.current ? [e.current.qid] : []),
    languages,
  );
  return items;
}

function checkWikidata(entry: Entry, items: Map<string, ItemDetails>) {
  if (!entry.item) {
    entry.flags.push(
      "no Wikidata item found: look the party up by hand (its colour comes from there)",
    );
    return;
  }
  const languages = LANGUAGES[entry.country] ?? ["en"];
  const item = items.get(entry.item.qid);
  entry.lines.push(
    `Wikidata ${
      describeItem(entry.item.qid, item, languages)
    } (via ${entry.item.via})`,
  );
  if (!item) return;
  if (entry.item.guessed && !item.isParty) {
    entry.flags.push(
      "the item guessed from the party's name is not a political party: look it up by hand",
    );
    return;
  }
  if (item.dissolved.length === 0) {
    entry.flags.push(...compare(entry, item, "Wikidata", languages));
    return;
  }

  // A dissolved item is usually a predecessor Party Facts still links to.
  // The party is compared with its successor when there is just one, itself
  // active, or else with the item named after it; a predecessor's names and
  // colour would only be noise.
  const successors = item.successors.map((qid) =>
    describeItem(qid, items.get(qid), languages)
  );
  entry.flags.push(
    `Wikidata says ${entry.item.qid} was dissolved (${
      item.dissolved.join(", ")
    })${successors.length ? `; replaced by ${successors.join("; ")}` : ""}`,
  );
  const successor = activeSuccessor(item, items);
  if (successor) {
    const [qid, details] = successor;
    entry.flags.push(
      ...compare(entry, details, `its successor ${qid}`, languages),
    );
    return;
  }
  const current = entry.current ? items.get(entry.current.qid) : undefined;
  if (!entry.current || entry.current.qid === entry.item.qid) {
    entry.flags.push(
      "names and colour not compared: find the party's current item by hand",
    );
    return;
  }
  const active = current?.isParty && current.dissolved.length === 0;
  entry.lines.push(
    `Wikidata ${
      describeItem(entry.current.qid, current, languages)
    } (via ${entry.current.via})${
      active ? "" : ": not an active political party, so not compared"
    }`,
  );
  entry.flags.push(
    ...(active && current
      ? compare(
        entry,
        current,
        `the guessed item ${entry.current.qid}`,
        languages,
      )
      : [
        "names and colour not compared: find the party's current item by hand",
      ]),
  );
}

function render(entries: Entry[], scope: CountryEntry[], flaggedOnly: boolean) {
  const lines = [
    `# Parties against Party Facts and Wikidata (${
      new Date().toISOString().slice(0, 10)
    })`,
    "",
  ];
  for (const { code, country } of scope) {
    const own = entries.filter((entry) => entry.country === code);
    const flagged = own.filter((entry) => entry.flags.length);
    lines.push(
      `## ${code}: ${country.name} (${own.length} parties, ${flagged.length} with points to check)`,
      "",
    );
    for (const entry of flaggedOnly ? flagged : own) {
      const { party } = entry;
      const id = party.partyfacts_id
        ? `Party Facts ${party.partyfacts_id}`
        : "no Party Facts id";
      const groups = entry.groups.length
        ? `groups: ${entry.groups.join(", ")}`
        : "in no group";
      lines.push(
        `- **${party.id}**: ${party.name} · ${party.abbreviation} · ${party.color} · ${id} · ${groups}`,
      );
      for (const line of entry.lines) lines.push(`  - ${line}`);
      for (const flag of entry.flags) lines.push(`  - ⚑ ${flag}`);
    }
    lines.push("");
  }
  const flagged = entries.filter((entry) => entry.flags.length).length;
  lines.push(`${entries.length} parties, ${flagged} with points to check.`);
  return lines.join("\n");
}

async function main(args: string[]) {
  const { countries, flaggedOnly } = await readScope(args);
  const entries = partiesOf(countries);

  try {
    const partyFacts = await readPartyFacts();
    for (const entry of entries) checkPartyFacts(entry, partyFacts);
  } catch (error) {
    console.log(
      `> Party Facts could not be read (${
        messageOf(error)
      }): its checks are skipped.\n`,
    );
  }

  await mapLimit(entries, 4, findItem);
  const languages = [
    ...new Set(
      countries.flatMap(({ code }) => LANGUAGES[code] ?? []).concat([
        "en",
        "mul",
      ]),
    ),
  ];
  try {
    const items = await readAllItems(entries, languages);
    for (const entry of entries) checkWikidata(entry, items);
  } catch (error) {
    console.log(
      `> Wikidata could not be read (${
        messageOf(error)
      }): names and colours are not compared.\n`,
    );
  }

  console.log(render(entries, countries, flaggedOnly));
}

if (import.meta.main) {
  await main(Deno.args);
}
