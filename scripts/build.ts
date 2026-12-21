/**
 * Builds the site GitHub Pages serves, into dist/:
 *
 * - dist/v2/parliaments.json: everything under data/ in one JSON document,
 *   the format other programs read (the Parliaments app's sync among them);
 * - dist/index.html: a short page pointing at it, listing the chambers.
 *
 * It refuses to build while data/ has problems, so an invalid state is never
 * published. Run with `deno task build`; CI runs it on every pull request
 * (to catch a failure early) and publishes its output on every push to main.
 */
import { dirname, join } from "@std/path";

import { FETCHERS } from "./fetchers/mod.ts";
import {
  type ChamberType,
  type Dataset,
  formatProblem,
  type Group,
  type Party,
  type Source,
  summarize,
  validateRepository,
} from "./validate.ts";

/**
 * Version of the JSON format, also in its URL (/v2/). Within a version,
 * fields are only ever added; removing a field or changing its meaning means a
 * new version, under its own URL. Version 2 replaced version 1 when parties
 * were linked to other datasets through PolPaL rather than Party Facts: it
 * carries `polpal_id` where version 1 carried `partyfacts_id`, and version 1 is
 * no longer published.
 */
export const FORMAT_VERSION = 2;

/** A party as in its country file; toPublicDataset sets its keys' order. */
export type PublicParty = Party;

/** A group as in its chamber file; toPublicDataset sets its keys' order. */
export type PublicGroup = Group;

/**
 * How a chamber's seat counts are kept up to date: read from its source every
 * day by a program, its fetcher, or entered by hand.
 */
export type UpdateMethod = "automatic" | "manual";

export interface PublicChamber {
  type: ChamberType;
  name: string;
  name_local?: string;
  wikipedia: string;
  seats: number;
  /** Always present in the JSON, 0 when the chamber file leaves it out. */
  vacant: number;
  source: string;
  /**
   * Not in the chamber file: it follows from the chamber having a fetcher or
   * not. "automatic" doesn't say that the last reading succeeded.
   */
  update_method: UpdateMethod;
  updated: string;
  groups: PublicGroup[];
}

/** A source as in data/sources.yaml, its keys' order set by toPublicDataset. */
export interface PublicSource extends Source {
  /**
   * `description` under its first name, a misnomer: the credit a source asks
   * for is its `name`. Fields are only added within a version, so it stays
   * until version 3.
   */
  citation?: string;
}

export interface PublicCountry {
  code: string;
  name: string;
  parties: PublicParty[];
  chambers: PublicChamber[];
}

export interface PublicDataset {
  version: typeof FORMAT_VERSION;
  /** The commit of this repository the document was built from. */
  commit: string | null;
  generated_at: string;
  sources: PublicSource[];
  countries: PublicCountry[];
}

/**
 * The JSON document for a dataset. Fields are copied one by one, so the
 * document's shape and key order are set here rather than by whatever the YAML
 * files happen to contain.
 */
export function toPublicDataset(
  dataset: Dataset,
  meta: { commit: string | null; generatedAt: Date },
): PublicDataset {
  return {
    version: FORMAT_VERSION,
    commit: meta.commit,
    generated_at: meta.generatedAt.toISOString(),
    sources: dataset.sources.map((source) => ({
      id: source.id,
      name: source.name,
      url: source.url,
      description: source.description,
      citation: source.description,
      license: source.license,
      license_url: source.license_url,
    })),
    countries: dataset.countries.map(({ code, country, chambers }) => ({
      code,
      name: country.name,
      parties: country.parties.map((party) => ({
        id: party.id,
        name: party.name,
        abbreviation: party.abbreviation,
        color: party.color,
        polpal_id: party.polpal_id,
      })),
      chambers: chambers.map(({ type, chamber }) => ({
        type,
        name: chamber.name,
        name_local: chamber.name_local,
        wikipedia: chamber.wikipedia,
        seats: chamber.seats,
        vacant: chamber.vacant ?? 0,
        source: chamber.source,
        update_method: Object.hasOwn(FETCHERS, `${code}/${type}`)
          ? "automatic"
          : "manual",
        updated: chamber.updated,
        groups: chamber.groups.map((group) => ({
          id: group.id,
          name: group.name,
          abbreviation: group.abbreviation,
          color: group.color,
          seats: group.seats,
          parties: group.parties,
          parties_source: group.parties_source,
        })),
      })),
    })),
  };
}

function escapeHtml(value: string | number): string {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** What the landing page says of each update method, and the icon it shows. */
const METHODS: Readonly<
  Record<UpdateMethod, { meaning: string; paths: string }>
> = {
  // A circular arrow.
  automatic: {
    meaning: "read daily by a program",
    paths: '<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M18 2v4.5h-4.5"/>',
  },
  // A pencil.
  manual: {
    meaning: "entered by hand",
    paths: '<path d="m4 20 1-4L16 5l3 3L8 19z"/><path d="m13.5 7.5 3 3"/>',
  },
};

/** An update method's icon; its title is its tooltip and its accessible name. */
function methodIcon(method: UpdateMethod): string {
  const { meaning, paths } = METHODS[method];
  return `<svg class="icon" role="img" viewBox="0 0 24 24"><title>${meaning}</title>${paths}</svg>`;
}

/** The landing page: where the JSON is, and what it covers. */
export function renderIndex(data: PublicDataset, repoUrl?: string): string {
  const sources = new Map(data.sources.map((source) => [source.id, source]));

  const rows = data.countries.flatMap((country) =>
    country.chambers.map((chamber) => {
      const source = sources.get(chamber.source);
      const local = chamber.name_local
        ? ` <span class="muted">${escapeHtml(chamber.name_local)}</span>`
        : "";
      const credit = source
        ? `<a href="${escapeHtml(source.url)}">${
          escapeHtml(source.name)
        }</a> · <a href="${escapeHtml(source.license_url)}">${
          escapeHtml(source.license)
        }</a>`
        : "";
      return `        <tr>
          <td>
            <div><strong>${escapeHtml(country.name)}</strong> · <a href="${
        escapeHtml(chamber.wikipedia)
      }">${escapeHtml(chamber.name)}</a>${local}</div>
            <div class="muted small">${credit}</div>
          </td>
          <td class="date">${methodIcon(chamber.update_method)} ${
        escapeHtml(chamber.updated)
      }</td>
        </tr>`;
    })
  );

  const commit = data.commit
    ? ` from commit <code>${escapeHtml(data.commit.slice(0, 7))}</code>`
    : "";
  const repoLinks = repoUrl
    ? ` The rest of the data is under <a href="${
      escapeHtml(`${repoUrl}/blob/main/LICENSE-DATA.md`)
    }">CC BY 4.0</a> and the code under <a href="${
      escapeHtml(`${repoUrl}/blob/main/LICENSE`)
    }">MIT</a>. <a href="${
      escapeHtml(repoUrl)
    }">Source repository</a>, where corrections are welcome.`
    : "";
  const howRead = repoUrl
    ? `
    <p>How each chamber is read from its source is explained in <a href="${
      escapeHtml(`${repoUrl}/blob/main/SOURCES.md`)
    }">SOURCES.md</a>.</p>`
    : "";
  // The meanings are written out next to the icons, hence hidden here from
  // screen readers, which would read them twice.
  const legend = (["automatic", "manual"] as const).map((method) =>
    `<span aria-hidden="true">${methodIcon(method)}</span> ${
      METHODS[method].meaning
    }`
  ).join(" · ");
  const history = repoUrl
    ? ` Earlier states are kept in <a href="${
      escapeHtml(`${repoUrl}/commits/main/data`)
    }">the repository's history</a>.`
    : "";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>parliaments-data</title>
    <meta name="description" content="Open data on the current composition of national parliaments, by parliamentary group.">
    <style>
      :root {
        color-scheme: light dark;
        --fg: #1f1f1f;
        --muted: #5f6368;
        --border: #dadce0;
        --bg: #ffffff;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --fg: #e8eaed;
          --muted: #9aa0a6;
          --border: #3c4043;
          --bg: #121212;
        }
      }
      body {
        margin: 0 auto;
        max-width: 56rem;
        padding: 2rem 1rem;
        font: 16px/1.5 system-ui, sans-serif;
        color: var(--fg);
        background: var(--bg);
      }
      a { color: inherit; }
      code { font-family: ui-monospace, monospace; }
      .muted { color: var(--muted); }
      .table { overflow-x: auto; }
      table { border-collapse: collapse; width: 100%; }
      th, td { padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
      .date { white-space: nowrap; font-variant-numeric: tabular-nums; }
      .small { font-size: 0.875rem; }
      .icon { width: 1em; height: 1em; vertical-align: -0.125em; fill: none; stroke: var(--muted); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    </style>
  </head>
  <body>
    <h1>parliaments-data</h1>
    <p>Open data on the current composition of national parliaments: how many seats each parliamentary group holds, which parties those groups are made of, and where the numbers come from. Most chambers are read daily from their parliament's open data, and every change is reviewed before it is published here.${history}</p>

    <h2>Data</h2>
    <p><a href="v${FORMAT_VERSION}/parliaments.json"><code>v${FORMAT_VERSION}/parliaments.json</code></a> holds every chamber below, its groups and their parties, and the source of each seat count, in one JSON document. Built${commit} on ${
    escapeHtml(data.generated_at.slice(0, 10))
  }.</p>

    <h2>Chambers</h2>${howRead}
    <p class="muted small">${legend}</p>
    <div class="table">
      <table>
        <thead>
          <tr><th>Chamber and source</th><th>Updated</th></tr>
        </thead>
        <tbody>
${rows.join("\n")}
        </tbody>
      </table>
    </div>

    <p class="muted">Seat counts are reused under the terms of their source, linked above.${repoLinks}</p>
  </body>
</html>
`;
}

async function writeFile(path: string, content: string) {
  await Deno.mkdir(dirname(path), { recursive: true });
  await Deno.writeTextFile(path, content);
}

if (import.meta.main) {
  const root = Deno.cwd();
  const githubActions = Deno.env.get("GITHUB_ACTIONS") === "true";
  const report = await validateRepository(root);

  if (report.problems.length > 0) {
    for (const problem of report.problems) {
      console.error(formatProblem(problem, githubActions));
    }
    console.error("\nNot building: data/ has problems.");
    Deno.exit(1);
  }

  const server = Deno.env.get("GITHUB_SERVER_URL");
  const repository = Deno.env.get("GITHUB_REPOSITORY");
  const repoUrl = server && repository ? `${server}/${repository}` : undefined;

  const data = toPublicDataset(report.dataset, {
    commit: Deno.env.get("GITHUB_SHA") ?? null,
    generatedAt: new Date(),
  });

  const dist = join(root, "dist");
  await Deno.remove(dist, { recursive: true }).catch((error) => {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  });
  await writeFile(
    join(dist, `v${FORMAT_VERSION}`, "parliaments.json"),
    `${JSON.stringify(data, null, 2)}\n`,
  );
  await writeFile(join(dist, "index.html"), renderIndex(data, repoUrl));

  console.log(`Built dist/: ${summarize(report.dataset)}.`);
}
