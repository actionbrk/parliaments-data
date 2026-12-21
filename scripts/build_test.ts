import { assert, assertEquals, assertStringIncludes } from "@std/assert";

import { renderIndex, toPublicDataset } from "./build.ts";
import type { Dataset } from "./validate.ts";

const DATASET: Dataset = {
  sources: [{
    id: "official",
    name: "Official <open> data",
    url: "https://example.org/open-data",
    license: "CC BY 4.0",
    license_url: "https://creativecommons.org/licenses/by/4.0/",
  }],
  countries: [{
    code: "xyz",
    country: {
      name: "Xyzland",
      parties: [{
        id: "a",
        name: "Party A",
        abbreviation: "A",
        color: "#000000",
        polpal_id: 1,
      }],
    },
    chambers: [{
      type: "lower",
      chamber: {
        name: "Assembly",
        wikipedia: "https://en.wikipedia.org/wiki/Assembly",
        seats: 10,
        source: "official",
        updated: "2026-11-01",
        groups: [
          {
            id: "a",
            name: "Group A",
            color: "#000000",
            seats: 10,
            parties: ["a"],
            parties_source: "https://example.org/members",
          },
        ],
      },
    }],
  }],
};

const META = {
  commit: "4f7cb2e4355cd5e04f0c2c1915ae9f8d48857aee",
  generatedAt: new Date("2026-11-03T12:00:00Z"),
};

Deno.test("the JSON document carries its version, commit and build time", () => {
  const data = toPublicDataset(DATASET, META);
  assertEquals(data.version, 2);
  assertEquals(data.commit, META.commit);
  assertEquals(data.generated_at, "2026-11-03T12:00:00.000Z");
});

Deno.test("vacant is always present in the JSON document", () => {
  const chamber = toPublicDataset(DATASET, META).countries[0].chambers[0];
  assertEquals(chamber.type, "lower");
  assertEquals(chamber.vacant, 0);
});

Deno.test("a chamber carries its Wikipedia article", () => {
  const chamber = toPublicDataset(DATASET, META).countries[0].chambers[0];
  assertEquals(chamber.wikipedia, "https://en.wikipedia.org/wiki/Assembly");
});

/** DATASET, and the same country as France, whose lower chamber has a fetcher. */
const WITH_FETCHER: Dataset = {
  ...DATASET,
  countries: [
    ...DATASET.countries,
    { ...DATASET.countries[0], code: "fra" },
  ],
};

Deno.test("a chamber says whether a program or a person updates its seats", () => {
  const { countries } = toPublicDataset(WITH_FETCHER, META);
  assertEquals(
    countries.map(({ code, chambers }) => [code, chambers[0].update_method]),
    [["xyz", "manual"], ["fra", "automatic"]],
  );
});

Deno.test("parties carry their colour, as groups do", () => {
  const country = toPublicDataset(DATASET, META).countries[0];
  assertEquals(country.parties[0].color, "#000000");
  assertEquals(country.chambers[0].groups[0].color, "#000000");
});

Deno.test("parties carry their PolPaL id", () => {
  const party = toPublicDataset(DATASET, META).countries[0].parties[0];
  assertEquals(party.polpal_id, 1);
});

Deno.test("a group carries the source of its link to its parties", () => {
  const group = toPublicDataset(DATASET, META).countries[0].chambers[0]
    .groups[0];
  assertEquals(group.parties_source, "https://example.org/members");
});

Deno.test("absent optional fields stay out of the JSON", () => {
  const json = JSON.stringify(toPublicDataset(DATASET, META));
  assert(!json.includes("name_local"));
  assert(!json.includes("description"));
  assert(!json.includes("citation"));
});

Deno.test("a source's description is also under citation, its first name in version 2", () => {
  const [source] = DATASET.sources;
  const described = {
    ...DATASET,
    sources: [{ ...source, description: "What it is." }],
  };
  const [published] = toPublicDataset(described, META).sources;
  assertEquals(published.description, "What it is.");
  assertEquals(published.citation, "What it is.");
});

Deno.test("the landing page links the JSON and escapes what it shows", () => {
  const page = renderIndex(
    toPublicDataset(DATASET, META),
    "https://github.com/owner/parliaments-data",
  );
  assertStringIncludes(page, '<a href="v2/parliaments.json">');
  assertStringIncludes(
    page,
    '<a href="https://en.wikipedia.org/wiki/Assembly">Assembly</a>',
  );
  assertStringIncludes(page, "<code>4f7cb2e</code>");
  assertStringIncludes(page, "Official &lt;open&gt; data");
  assertStringIncludes(
    page,
    "https://github.com/owner/parliaments-data/blob/main/LICENSE-DATA.md",
  );
  assertStringIncludes(
    page,
    "https://github.com/owner/parliaments-data/commits/main/data",
  );
  assertStringIncludes(
    page,
    "https://github.com/owner/parliaments-data/blob/main/SOURCES.md",
  );
});

Deno.test("the landing page shows each chamber's update method as an icon", () => {
  const page = renderIndex(toPublicDataset(WITH_FETCHER, META));
  const [, byHand, daily] = page.split('<td class="date">');
  assertStringIncludes(byHand, "<title>entered by hand</title>");
  assertStringIncludes(daily, "<title>read daily by a program</title>");
});
