/**
 * Lists, chamber by chamber, the parties each group's members belong or
 * attach to, as the parliament's own records give them, next to the parties
 * the group lists in data/, for the audit-parties skill (../SKILL.md). It
 * changes nothing: it prints, in Markdown, each group's members counted by
 * party and the points to look into ("⚑").
 *
 *   deno run --allow-read=. --allow-net --allow-run=curl,pdftotext \
 *     --allow-env=LOG_STREAM,LOG_TOKENS \
 *     .claude/skills/audit-parties/scripts/members.ts [--flagged] [fra fra/upper ...]
 *
 * Run it from the repository's root. With country codes or chamber paths,
 * only those chambers; with --flagged, only the groups with a point to look
 * into. What a member's "party" is depends on the record:
 *
 * - fra/lower: the party each deputy attaches to for public funding, from
 *   the Assemblée nationale's open data (AMO10, PARPOL bodies);
 * - fra/upper: the same, from the list the Sénat's Bureau publishes each
 *   December (a PDF, read with pdftotext), matched by name to the senators
 *   sitting now, whose current group the Sénat's API gives;
 * - deu/lower: the party in the Bundestag's master data (PARTEI_KURZ);
 * - che/lower, che/upper: the party the Federal Assembly's OData gives;
 * - aut/lower, aut/upper: the party list (Wahlpartei) the member was elected on;
 * - esp/lower: the electoral list (formación electoral) the deputy was
 *   elected on;
 * - ita/lower: the list the deputy was elected on, none for a single-member
 *   seat.
 *
 * Electoral lists name alliances, and parties that have since split or
 * merged: like every point here, what they show is a lead to check, not a
 * verdict. The other chambers have no such record here: the report says so,
 * and references/chambers.md where to look.
 */
import type { Group, Party } from "../../../../scripts/validate.ts";
import {
  findArchiveUrl,
  OPEN_DATA_URL as BUNDESTAG_URL,
  unzip,
} from "../../../../scripts/fetchers/bundestag.ts";
import { ENDPOINT as CAMERA_SPARQL } from "../../../../scripts/fetchers/camera.ts";
import {
  findExportUrl,
  HEADERS as CONGRESO_HEADERS,
  LISTING_URL as CONGRESO_URL,
} from "../../../../scripts/fetchers/congreso.ts";
import {
  parseJson,
  requestBytes,
  requestJson,
  requestSparql,
  requestText,
  requestTextWithCurl,
} from "../../../../scripts/fetchers/fetcher.ts";
import { FETCHERS } from "../../../../scripts/fetchers/mod.ts";
import { API_URL as AUSTRIA_API } from "../../../../scripts/fetchers/parlament_at.ts";
import { SERVICE_URL as SWISS_ODATA } from "../../../../scripts/fetchers/parlament_ch.ts";
import { API_URL as SENAT_API } from "../../../../scripts/fetchers/senat.ts";
import {
  commentsOf,
  type CountryEntry,
  loose,
  messageOf,
  readScope,
} from "./common.ts";

/** A sitting member, as a chamber's record gives them. */
interface Member {
  /** The record's key for the member's group: the one the chamber's fetcher maps to a group id. */
  group: string;
  /** The group's name in the record. */
  groupName: string;
  /** The member's party as the record names it: "" for none, null where the record does not say. */
  party: string | null;
}

/** A chamber's sitting members and their parties, as a record gives them. */
interface Roll {
  /** What the record's "party" is: a membership, a funding declaration, a list. */
  meaning: string;
  /** Where it was read. */
  source: string;
  members: Member[];
  /** Why a member's party may be null in this record. */
  unknown?: string;
  notes?: string[];
}

const READERS: Readonly<Record<string, () => Promise<Roll>>> = {
  "aut/lower": () => readAustria("NR"),
  "aut/upper": () => readAustria("BR"),
  "che/lower": () => readSwitzerland(1),
  "che/upper": () => readSwitzerland(2),
  "deu/lower": readBundestag,
  "esp/lower": readCongreso,
  "fra/lower": readAssemblee,
  "fra/upper": readSenat,
  "ita/lower": readCamera,
};

// ---------------------------------------------------------------------------
// France

const ASSEMBLEE_PAGE =
  "https://data.assemblee-nationale.fr/acteurs/deputes-en-exercice";

interface Mandat {
  typeOrgane?: string;
  dateFin?: string | null;
  organes?: { organeRef?: string | string[] };
}

/**
 * The Assemblée's sitting deputies (AMO10: active deputies, their active
 * mandates and the bodies these refer to), each with their group (GP) and
 * the party they attach to for public funding (PARPOL).
 */
async function readAssemblee(): Promise<Roll> {
  const page = await requestText(ASSEMBLEE_PAGE);
  const href = page.match(/href="([^"]*\/AMO10_[^"]*\.json\.zip)"/)?.[1];
  if (!href) {
    throw new Error(`no AMO10 JSON archive is linked from ${ASSEMBLEE_PAGE}`);
  }
  const url = new URL(href, ASSEMBLEE_PAGE).href;

  const bodies = new Map<string, { abbreviation: string; name: string }>();
  const deputies: Mandat[][] = [];
  for (const file of await unzipAll(await requestBytes(url))) {
    if (!file.name.endsWith(".json")) continue;
    const json = JSON.parse(new TextDecoder().decode(file.data));
    if (json.organe?.uid) {
      bodies.set(json.organe.uid, {
        abbreviation: json.organe.libelleAbrev ?? "",
        name: json.organe.libelle ?? "",
      });
    } else if (json.acteur) {
      deputies.push([json.acteur.mandats?.mandat ?? []].flat());
    }
  }
  if (deputies.length === 0) throw new Error(`${url} holds no deputy`);

  const members = deputies.map((mandats) => {
    const open = (type: string) => {
      const mandat = mandats.find((m) => m.typeOrgane === type && !m.dateFin);
      const ref = [mandat?.organes?.organeRef ?? []].flat()[0];
      return ref ? bodies.get(ref) : undefined;
    };
    const group = open("GP");
    return {
      group: group?.abbreviation ?? "",
      groupName: group?.name ?? "no group",
      party: open("PARPOL")?.name ?? "",
    };
  });
  return {
    meaning:
      "the party each deputy attaches to for public funding (rattachement financier)",
    source: url,
    members,
  };
}

const SENAT_DECLARATIONS =
  "https://www.senat.fr/vos-senateurs/declarations/declarations-de-rattachement.html";

/**
 * The senators sitting now (the Sénat's API, which gives their current
 * group), each with the party they attached to in the latest list of
 * declarations. Senators elected since that list have none there.
 */
async function readSenat(): Promise<Roll> {
  const page = await requestText(SENAT_DECLARATIONS);
  const href = page.match(/href="([^"]*\/Liste_au_[^"]*\.pdf)"/i)?.[1];
  if (!href) {
    throw new Error(
      `no list of declarations is linked from ${SENAT_DECLARATIONS}`,
    );
  }
  const url = new URL(href, SENAT_DECLARATIONS).href;
  const date = href.match(/Liste_au_(\d+_[^_.]+_\d{4})/i)?.[1]
    .replaceAll("_", " ") ?? "the latest list";

  const list = readDeclarations(await pdfToBbox(await requestBytes(url)));
  const parties = new Map(
    list.rows.map((row) => [loose(`${row.name} ${row.firstName}`), row.party]),
  );
  const senators = await requestJson(SENAT_API) as {
    nom?: string;
    prenom?: string;
    groupe?: { code?: string; libelle?: string } | null;
  }[];
  if (!Array.isArray(senators)) {
    throw new Error(`${SENAT_API}: not an array of senators`);
  }
  const members = senators.map((senator) => ({
    group: senator.groupe?.code ?? "",
    groupName: senator.groupe?.libelle ?? "no group",
    party: parties.get(loose(`${senator.nom} ${senator.prenom}`)) ?? null,
  }));

  const notes = [
    `${list.rows.length} senators on the list of ${date}; ${
      members.filter((m) => m.party === null).length
    } of the ${members.length} sitting now are not on it (elected since, or named differently there).`,
  ];
  if (list.unread > 0) {
    notes.push(
      `${list.unread} rows of the list could not be read cleanly: check them in the PDF.`,
    );
  }
  return {
    meaning:
      `the party each senator attaches to for public funding, from the list of ${date}; the group is the one they sit in now`,
    source: url,
    members,
    unknown: `not on the list of ${date}`,
    notes,
  };
}

interface Declaration {
  name: string;
  firstName: string;
  group: string;
  party: string;
}

type Column = "name" | "firstName" | "group" | "party";

interface Cell {
  /** Centre, in points from the left. */
  x: number;
  /** Top, in points from the top of the page. */
  y: number;
  text: string;
}

/**
 * Words closer than this, in points, belong to one cell: words are a space
 * (about 3 points) apart, cells at least 7.
 */
const CELL_GAP = 5;
/**
 * Lines of one cell are 12.8 points apart, more than that when they belong
 * to cells of different rows.
 */
const LINE_SPACING = 13.3;

/**
 * The rows of the Sénat's list of declarations, from `pdftotext -bbox`: a
 * table of name, first name, group and party, whose cells span one to three
 * lines, centred on their row. Each row is found from its name, and every
 * other cell goes to the row whose name it is centred on. `unread` counts
 * the rows that did not get exactly one cell of each column.
 */
export function readDeclarations(
  bbox: string,
): { rows: Declaration[]; unread: number } {
  const rows: Declaration[] = [];
  let unread = 0;
  let centres: Record<Column, number> | undefined;
  for (const page of bbox.split("<page ").slice(1)) {
    let cells = cellsOf(page);
    const header = findHeader(cells);
    if (header) {
      centres = header.centres;
      cells = cells.filter((cell) => cell.y > header.y + 15);
    }
    if (!centres) {
      throw new Error(
        "the list's first page has no table header (Nom, Prénom, Libellé groupe politique, Parti…): has its layout changed?",
      );
    }
    const columns: Record<Column, Cell[]> = {
      name: [],
      firstName: [],
      group: [],
      party: [],
    };
    for (const cell of cells) {
      if (/^\d+$/.test(cell.text)) continue; // a page number
      columns[nearest(centres, cell.x)].push(cell);
    }

    const found = blocksOf(columns.name).map((block) => ({
      y: middle(block),
      name: block.map((cell) => cell.text).join(" "),
      firstName: [] as string[],
      group: [] as string[],
      party: [] as string[],
    }));
    if (found.length === 0) continue;
    for (const column of ["firstName", "group", "party"] as const) {
      for (const block of blocksOf(columns[column])) {
        const y = middle(block);
        const row = found.reduce((best, row) =>
          Math.abs(row.y - y) < Math.abs(best.y - y) ? row : best
        );
        row[column].push(block.map((cell) => cell.text).join(" "));
      }
    }
    for (const row of found) {
      if ([row.firstName, row.group, row.party].some((c) => c.length !== 1)) {
        unread++;
      }
      rows.push({
        name: row.name,
        firstName: row.firstName.join(" "),
        group: row.group.join(" / "),
        party: row.party.join(" / "),
      });
    }
  }
  return { rows, unread };
}

function cellsOf(page: string): Cell[] {
  const words = [
    ...page.matchAll(
      /<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="[\d.]+">([^<]*)<\/word>/g,
    ),
  ].map((match) => ({
    left: Number(match[1]),
    top: Number(match[2]),
    right: Number(match[3]),
    text: unescapeXml(match[4]),
  }));
  const lines = new Map<number, typeof words>();
  for (const word of words) {
    const key = Math.round(word.top);
    lines.set(key, [...(lines.get(key) ?? []), word]);
  }

  const cells: Cell[] = [];
  for (const line of lines.values()) {
    line.sort((a, b) => a.left - b.left);
    let run: typeof words = [];
    const close = () => {
      cells.push({
        x: (run[0].left + run[run.length - 1].right) / 2,
        y: run[0].top,
        text: run.map((word) => word.text).join(" "),
      });
      run = [];
    };
    for (const word of line) {
      if (run.length && word.left - run[run.length - 1].right > CELL_GAP) {
        close();
      }
      run.push(word);
    }
    if (run.length) close();
  }
  return cells;
}

/** The header row's position and the centre of each column's heading. */
function findHeader(
  cells: Cell[],
): { y: number; centres: Record<Column, number> } | undefined {
  const name = cells.find((cell) => cell.text === "Nom");
  if (!name) return undefined;
  const near = cells.filter((cell) => Math.abs(cell.y - name.y) <= 10);
  const firstName = near.find((cell) => cell.text === "Prénom");
  const group = near.find((cell) => cell.text.startsWith("Libellé"));
  const party = near.find((cell) => cell.text.startsWith("Parti"));
  if (!firstName || !group || !party) return undefined;
  return {
    y: Math.max(...[name, firstName, group, party].map((cell) => cell.y)),
    centres: {
      name: name.x,
      firstName: firstName.x,
      group: group.x,
      party: party.x,
    },
  };
}

function nearest(centres: Record<Column, number>, x: number): Column {
  return (Object.keys(centres) as Column[]).reduce((best, column) =>
    Math.abs(centres[column] - x) < Math.abs(centres[best] - x) ? column : best
  );
}

/** The column's cells, top to bottom, grouped into the cells of the table. */
function blocksOf(cells: Cell[]): Cell[][] {
  const blocks: Cell[][] = [];
  for (const cell of [...cells].sort((a, b) => a.y - b.y)) {
    const last = blocks[blocks.length - 1];
    if (last && cell.y - last[last.length - 1].y <= LINE_SPACING) {
      last.push(cell);
    } else blocks.push([cell]);
  }
  return blocks;
}

function middle(block: Cell[]): number {
  return (block[0].y + block[block.length - 1].y) / 2;
}

function unescapeXml(text: string): string {
  return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"').replaceAll("&apos;", "'")
    .replaceAll("&#39;", "'").replaceAll("&amp;", "&");
}

/** The words of a PDF with their positions, as `pdftotext -bbox` gives them. */
async function pdfToBbox(pdf: Uint8Array): Promise<string> {
  let child: Deno.ChildProcess;
  try {
    child = new Deno.Command("pdftotext", {
      args: ["-bbox", "-", "-"],
      stdin: "piped",
      stdout: "piped",
      stderr: "piped",
    }).spawn();
  } catch (error) {
    throw new Error(
      error instanceof Deno.errors.NotFound
        ? "pdftotext (poppler-utils) is not installed"
        : messageOf(error),
    );
  }
  const writer = child.stdin.getWriter();
  await writer.write(pdf);
  await writer.close();
  const { success, stdout, stderr } = await child.output();
  if (!success) {
    throw new Error(
      `pdftotext failed (${new TextDecoder().decode(stderr).trim()})`,
    );
  }
  return new TextDecoder().decode(stdout);
}

/**
 * Every file in a ZIP archive. Like unzip in scripts/fetchers/bundestag.ts,
 * which returns the first match only: files stored or deflated, no
 * encryption, no ZIP64.
 */
async function unzipAll(
  archive: Uint8Array,
): Promise<{ name: string; data: Uint8Array }[]> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.length);
  let end = archive.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not a ZIP archive");

  const files: { name: string; data: Uint8Array }[] = [];
  let offset = view.getUint32(end + 16, true);
  for (let entries = view.getUint16(end + 10, true); entries > 0; entries--) {
    if (view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error("corrupt ZIP archive: bad central directory");
    }
    const method = view.getUint16(offset + 10, true);
    const size = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const local = view.getUint32(offset + 42, true);
    const name = new TextDecoder().decode(
      archive.subarray(offset + 46, offset + 46 + nameLength),
    );
    offset += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith("/")) continue;

    if (view.getUint32(local, true) !== 0x04034b50) {
      throw new Error("corrupt ZIP archive: bad local header");
    }
    const start = local + 30 + view.getUint16(local + 26, true) +
      view.getUint16(local + 28, true);
    const data = archive.subarray(start, start + size);
    if (method === 0) {
      files.push({ name, data });
      continue;
    }
    if (method !== 8) throw new Error(`ZIP compression method ${method}`);
    const inflated = new Blob([data as BlobPart]).stream().pipeThrough(
      new DecompressionStream("deflate-raw"),
    );
    files.push({
      name,
      data: new Uint8Array(await new Response(inflated).arrayBuffer()),
    });
  }
  return files;
}

// ---------------------------------------------------------------------------
// Austria, Germany, Spain, Italy, Switzerland

interface AustrianMandate {
  mand_code?: string;
  mandat_bis?: string | null;
  fraktionscode?: string;
  fraktion?: string;
  wahlpartei_txt?: string;
}

/** As scripts/fetchers/parlament_at.ts reads the chamber, with each member's Wahlpartei. */
async function readAustria(chamber: "NR" | "BR"): Promise<Roll> {
  const data = await requestJson(AUSTRIA_API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      "ATTR_JSON.mandate_detail.gremium_name": [
        chamber === "NR" ? "Nationalrat" : "Bundesrat",
      ],
    }),
  }) as { header?: { label: string }[]; rows?: unknown[][] };
  const column = data.header?.findIndex((h) => h.label === "Attribute") ?? -1;
  if (column === -1 || !Array.isArray(data.rows)) {
    throw new Error(`${AUSTRIA_API}: unexpected response`);
  }
  const members = data.rows.flatMap((row) => {
    const attributes = row[column] as
      | { mandate_detail?: AustrianMandate[] }
      | null;
    const mandate = attributes?.mandate_detail?.find((m) =>
      m.mand_code === chamber && !m.mandat_bis
    );
    return mandate
      ? [{
        group: mandate.fraktionscode ?? "",
        groupName: mandate.fraktion ?? "no Klub/Fraktion",
        party: mandate.wahlpartei_txt ?? null,
      }]
      : [];
  });
  return {
    meaning: "the party list (Wahlpartei) each member was elected on",
    source: AUSTRIA_API,
    members,
    unknown: "the record names no list",
  };
}

/** As scripts/fetchers/bundestag.ts reads the chamber, with each member's party. */
async function readBundestag(): Promise<Roll> {
  const archiveUrl = findArchiveUrl(await requestText(BUNDESTAG_URL));
  const xml = new TextDecoder().decode(
    await unzip(
      await requestBytes(archiveUrl),
      (name) => name.endsWith(".XML"),
    ),
  );
  const text = (block: string, tag: string) =>
    block.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1].trim() ?? "";
  const blocks = (block: string, tag: string) =>
    [...block.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))]
      .map((match) => match[1]);

  const people = blocks(xml, "MDB").map((person) => ({
    party: text(person, "PARTEI_KURZ"),
    terms: blocks(person, "WAHLPERIODE").map((term) => ({
      number: Number(text(term, "WP")),
      open: text(term, "MDBWP_BIS") === "",
      group: blocks(term, "INSTITUTION").find((institution) =>
        text(institution, "INSART_LANG") === "Fraktion/Gruppe" &&
        text(institution, "MDBINS_BIS") === ""
      ),
    })),
  }));
  const latest = Math.max(
    0,
    ...people.flatMap((p) => p.terms.map((t) => t.number)),
  );
  const members = people.flatMap((person) => {
    const term = person.terms.find((t) => t.number === latest && t.open);
    if (!term) return [];
    const group = term.group ? text(term.group, "INS_LANG") : "";
    return [{ group, groupName: group || "no Fraktion", party: person.party }];
  });
  return {
    meaning: "each member's party in the Bundestag's master data (PARTEI_KURZ)",
    source: archiveUrl,
    members,
  };
}

/** As scripts/fetchers/congreso.ts reads the chamber, with each deputy's list. */
async function readCongreso(): Promise<Roll> {
  const url = findExportUrl(
    await requestTextWithCurl(CONGRESO_URL, CONGRESO_HEADERS),
  );
  const deputies = parseJson(
    url,
    await requestTextWithCurl(url, CONGRESO_HEADERS),
  ) as { GRUPOPARLAMENTARIO?: string | null; FORMACIONELECTORAL?: string }[];
  if (!Array.isArray(deputies)) throw new Error(`${url}: not an array`);
  return {
    meaning:
      "the electoral list (formación electoral) each deputy was elected on",
    source: url,
    members: deputies.map((deputy) => ({
      group: deputy.GRUPOPARLAMENTARIO ?? "",
      groupName: deputy.GRUPOPARLAMENTARIO ?? "no group",
      party: deputy.FORMACIONELECTORAL ?? null,
    })),
    unknown: "the record names no list",
  };
}

/** As scripts/fetchers/camera.ts reads the chamber, with each deputy's list. */
async function readCamera(): Promise<Roll> {
  const rows = await requestSparql(
    CAMERA_SPARQL,
    `PREFIX ocd: <http://dati.camera.it/ocd/>
PREFIX dcterms: <http://purl.org/dc/terms/>
SELECT DISTINCT ?deputy ?code ?lista
WHERE {
  ?deputy a ocd:deputato ; ocd:rif_mandatoCamera ?mandate ; ocd:aderisce ?membership .
  FILTER NOT EXISTS { ?mandate ocd:endDate ?mandateEnd }
  ?membership ocd:rif_gruppoParlamentare ?group .
  FILTER NOT EXISTS { ?membership ocd:endDate ?membershipEnd }
  ?group dcterms:alternative ?code .
  OPTIONAL { ?mandate ocd:rif_elezione ?election . ?election ocd:lista ?lista . }
}`,
  );
  const seen = new Set<string>();
  const members = rows.filter((row) =>
    !seen.has(row.deputy) && seen.add(row.deputy)
  ).map((row) => ({
    group: row.code,
    groupName: row.code,
    party: row.lista || null,
  }));
  return {
    meaning:
      "the list each deputy was elected on, in 2022 or at a by-election since",
    source: CAMERA_SPARQL,
    members,
    unknown: "elected in a single-member constituency: no list",
    notes: [
      "The Gruppo misto's political components are on the Camera's website, not in this record: see references/chambers.md.",
    ],
  };
}

/** As scripts/fetchers/parlament_ch.ts reads the council, with each member's party. */
async function readSwitzerland(council: 1 | 2): Promise<Roll> {
  const url =
    `${SWISS_ODATA}MemberCouncil?$filter=Active%20eq%20true%20and%20Language%20eq%20'FR'%20and%20Council%20eq%20${council}&$format=json&$select=ID,ParlGroupAbbreviation,ParlGroupName,PartyAbbreviation,PartyName`;
  const data = await requestJson(url) as {
    d?: SwissMember[] | { results?: SwissMember[] };
  };
  const members = Array.isArray(data?.d) ? data.d : data?.d?.results;
  if (!Array.isArray(members)) throw new Error(`${url}: no list of members`);
  return {
    meaning: "each member's party, as the Federal Assembly records it",
    source: url,
    members: members.map((member) => ({
      group: member.ParlGroupAbbreviation ?? "",
      groupName: member.ParlGroupName ?? "no group",
      party: member.PartyName
        ? `${member.PartyName}${
          member.PartyAbbreviation ? ` (${member.PartyAbbreviation})` : ""
        }`
        : "",
    })),
  };
}

interface SwissMember {
  ParlGroupAbbreviation?: string | null;
  ParlGroupName?: string | null;
  PartyAbbreviation?: string | null;
  PartyName?: string | null;
}

// ---------------------------------------------------------------------------
// Report

/**
 * Labels, compared loosely, that records give a member of no party: "Plos"
 * (parteilos) in the Bundestag's, "Non rattaché(s)" in the Assemblée's.
 */
const NO_PARTY = new Set([
  "",
  "plos",
  "parteilos",
  "aucun parti",
  "sans",
  "sans parti",
  "non rattache s",
  "non declare s",
  "none",
]);

/**
 * The party of country.yaml a record's label names: by name or abbreviation,
 * the label's own or the one in brackets after it ("Union Démocratique du
 * Centre (UDC)"); else by its abbreviation among the label's words
 * ("PSC-PSOE"); else by one name containing the other.
 */
function partyNamed(label: string, parties: Party[]): Party | undefined {
  const bracketed = label.match(/^(.*?)\s*\(([^()]+)\)$/);
  const texts = [label, ...(bracketed ? [bracketed[1], bracketed[2]] : [])]
    .map(loose).filter(Boolean);
  const text = loose(label);
  const words = text.split(" ");
  return parties.find((p) =>
    texts.includes(loose(p.name)) || texts.includes(loose(p.abbreviation))
  ) ??
    parties.find((p) => {
      const abbreviation = loose(p.abbreviation);
      return abbreviation.length >= 2 && !abbreviation.includes(" ") &&
        words.includes(abbreviation);
    }) ??
    parties.find((p) => {
      const name = loose(p.name);
      return Math.min(name.length, text.length) >= 6 &&
        (text.includes(name) || name.includes(text));
    });
}

function seats(count: number): string {
  return `${count} seat${count === 1 ? "" : "s"}`;
}

interface Tally {
  label: string;
  count: number;
  party?: Party;
  /** A member of no party, or one the record says nothing of. */
  none: boolean;
}

function tallyOf(
  members: Member[],
  parties: Party[],
  unknown: string,
): Tally[] {
  const counts = new Map<string, Tally>();
  for (const member of members) {
    const none = member.party === null || NO_PARTY.has(loose(member.party));
    const label = member.party === null
      ? `(${unknown})`
      : none
      ? `(no party: «${member.party}»)`.replace(": «»", "")
      : member.party;
    const entry = counts.get(label) ??
      {
        label,
        count: 0,
        none,
        party: none ? undefined : partyNamed(label, parties),
      };
    entry.count++;
    counts.set(label, entry);
  }
  return [...counts.values()].sort((a, b) =>
    b.count - a.count || a.label.localeCompare(b.label)
  );
}

/** The points to look into in a group's link to its parties. */
function flagsOf(group: Group, tallies: Tally[], total: number): string[] {
  const flags: string[] = [];
  const share = (t: Tally) => `${t.count} of ${total}`;
  if (group.parties.length === 0) {
    // Listing no party is right for groups no party makes up (CONTRIBUTING.md).
    for (const t of tallies) {
      if (!t.none && t.count >= 2 && t.count * 2 >= total) {
        flags.push(
          `«${t.label}»${t.party ? ` (${t.party.id})` : ""} holds ${
            share(t)
          } members: does it make up the group, which lists no party?`,
        );
      }
    }
    return flags;
  }
  for (const id of group.parties) {
    if (!tallies.some((t) => t.party?.id === id)) {
      flags.push(`${id} is listed, but no member's party in this record is it`);
    }
  }
  for (const t of tallies) {
    if (t.none) continue;
    if (t.party && !group.parties.includes(t.party.id)) {
      flags.push(
        `«${t.label}» (${
          share(t)
        }) is ${t.party.id}, which the group does not list`,
      );
    } else if (!t.party && (t.count >= 2 || t.count * 10 >= total)) {
      flags.push(
        `«${t.label}» (${share(t)}) is no party of country.yaml`,
      );
    }
  }
  return flags;
}

function renderChamber(
  path: string,
  entry: CountryEntry,
  roll: Roll,
  flaggedOnly: boolean,
): string[] {
  const type = path.split("/")[1];
  const { chamber } = entry.chambers.find((c) => c.type === type)!;
  const ids = new Map(
    Object.entries(FETCHERS[path]?.groups ?? {}).map((
      [key, id],
    ) => [key.toUpperCase(), id]),
  );
  const comments = commentsOf(`data/${path}.yaml`, "groups");
  const parties = entry.country.parties;
  const notes = [...(roll.notes ?? [])];
  const filled = chamber.seats - (chamber.vacant ?? 0);
  if (roll.members.length < 0.9 * filled) {
    notes.unshift(
      `The record lists ${roll.members.length} members for the ${filled} seats filled: the chamber may have been dissolved (only the members of a standing committee stay in office until the election) or the record be incomplete. The counts below cover the members listed only; see references/chambers.md.`,
    );
  }
  const lines = [
    `Party here means ${roll.meaning}. Read from ${roll.source}.`,
    "",
    ...notes.map((note) => `> ${note}`),
    ...(notes.length ? [""] : []),
  ];

  const byGroup = new Map<string, Member[]>();
  const strays = new Map<string, Member[]>();
  for (const member of roll.members) {
    const id = ids.get(member.group.toUpperCase());
    const into = id ? byGroup : strays;
    const key = id ?? `${member.group} (${member.groupName})`;
    into.set(key, [...(into.get(key) ?? []), member]);
  }

  for (const group of chamber.groups) {
    const members = byGroup.get(group.id) ?? [];
    const tallies = tallyOf(members, parties, roll.unknown ?? "not given");
    const flags = members.length
      ? flagsOf(group, tallies, members.length)
      : ["the record has no member in this group"];
    if (flaggedOnly && flags.length === 0) continue;
    lines.push(
      `### ${group.id}: ${group.name}${
        group.abbreviation ? ` (${group.abbreviation})` : ""
      } · ${seats(group.seats)} · lists ${
        group.parties.length ? group.parties.join(", ") : "no party ([])"
      }`,
    );
    const comment = comments.get(group.id);
    if (comment) lines.push(`- comment: «${comment}»`);
    if (group.parties_source) {
      lines.push(`- parties_source: ${group.parties_source}`);
    }
    lines.push(
      `- members by party (${members.length} in the record): ${
        tallies.map((t) =>
          `${t.label}${t.party ? ` → ${t.party.id}` : ""}: ${t.count}`
        ).join(" · ") || "none"
      }`,
    );
    for (const flag of flags) lines.push(`- ⚑ ${flag}`);
    lines.push("");
  }

  for (const [key, members] of strays) {
    lines.push(
      `### ⚑ ${key}: a group of the record the chamber file does not map (${members.length} members)`,
      `- members by party: ${
        tallyOf(members, parties, roll.unknown ?? "not given")
          .map((t) => `${t.label}: ${t.count}`).join(" · ")
      }`,
      "",
    );
  }
  return lines;
}

async function main(args: string[]) {
  const { countries, chambers, flaggedOnly } = await readScope(args);
  const lines = [
    `# Members' parties against the groups' (${
      new Date().toISOString().slice(0, 10)
    })`,
    "",
  ];
  for (const path of chambers) {
    const entry = countries.find(({ code }) => code === path.split("/")[0])!;
    const type = path.split("/")[1];
    const { chamber } = entry.chambers.find((c) => c.type === type)!;
    lines.push(`## ${path}: ${chamber.name}`, "");
    const reader = READERS[path];
    if (!reader) {
      lines.push(
        "No record of its members' parties is read here: see references/chambers.md for where to look.",
        "",
      );
      continue;
    }
    try {
      lines.push(...renderChamber(path, entry, await reader(), flaggedOnly));
    } catch (error) {
      lines.push(
        `> Its record could not be read (${
          messageOf(error)
        }): see references/chambers.md for where else to look.`,
        "",
      );
    }
  }
  console.log(lines.join("\n"));
}

if (import.meta.main) {
  await main(Deno.args);
}
