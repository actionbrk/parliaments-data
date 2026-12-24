// The fetchers' parsing, on hand-made answers shaped like their sources'.
import { assertEquals, assertRejects, assertThrows } from "@std/assert";

import {
  althingi,
  countMembers as countAlthingi,
  PACE,
  pacedReader,
  parseGroup,
  parseSeating,
} from "./althingi.ts";
import {
  countMembers as countBundestag,
  findArchiveUrl,
  unzip,
} from "./bundestag.ts";
import { countDeputies as countItalianDeputies } from "./camera.ts";
import { countDeputies as countBelgianDeputies } from "./chambre_be.ts";
import { countDeputies, findExportUrl } from "./congreso.ts";
import { countGroups } from "./datan.ts";
import { countMembers as countEduskunta } from "./eduskunta.ts";
import { parseFactions } from "./eerstekamer.ts";
import {
  Refusal,
  requestJson,
  requestSparql,
  requestTextWithCurl,
  RETRY,
  retryAfterMs,
  type SourceGroup,
} from "./fetcher.ts";
import {
  countMembers as countFolketing,
  dayInCopenhagen,
} from "./folketinget.ts";
import {
  countMembers as countOireachtas,
  currentHouse,
  type HouseList,
  type MemberList,
} from "./oireachtas.ts";
import { countMandates } from "./parlament_at.ts";
import { countMembers } from "./parlament_ch.ts";
import { countDeputies as countPortuguese } from "./parlamento_pt.ts";
import { countParties, parliamentUk } from "./parliament_uk.ts";
import { countMembers as countRiksdag } from "./riksdagen.ts";
import { countSenators } from "./senat.ts";
import { countSenators as countItalianSenators } from "./senato.ts";
import { countRepresentatives } from "./stortinget.ts";
import { countSeats } from "./tweedekamer.ts";

/** key → seats, to compare readings regardless of order and labels. */
function bySeats(groups: SourceGroup[]): Record<string, number> {
  return Object.fromEntries(groups.map((group) => [group.key, group.seats]));
}

Deno.test("every failure to read a source names its URL", async () => {
  const url = "https://example.org/export.json";
  const answer = (response: () => Response) => {
    globalThis.fetch = () => Promise.resolve(response());
  };
  const realFetch = globalThis.fetch;
  const realPauses = RETRY.delaysMs;
  RETRY.delaysMs = [0, 0];
  try {
    answer(() => new Response('{"ok": true}'));
    assertEquals(await requestJson(url), { ok: true });

    // A bot-check page served with HTTP 200.
    answer(() => new Response("<!DOCTYPE html><title>Checking</title>"));
    await assertRejects(
      () => requestJson(url),
      Error,
      `${url} did not answer JSON (Unexpected token`,
    );

    answer(() => new Response("Forbidden", { status: 403 }));
    await assertRejects(
      () => requestJson(url),
      Error,
      `${url} answered HTTP 403`,
    );

    // A refusal explained in plain text is quoted, its first line only.
    answer(() =>
      new Response(
        "  Endpoint temporarily suspended for maintenance.\nWrite to us.\n",
        {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        },
      )
    );
    const maintenance = await assertRejects(() => requestJson(url), Error);
    assertEquals(
      maintenance.message,
      `${url} answered HTTP 503: Endpoint temporarily suspended for maintenance.`,
    );

    // An error page is not: it has nothing short to say.
    answer(() =>
      new Response("<!DOCTYPE html><title>Service Unavailable</title>", {
        status: 503,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      })
    );
    const page = await assertRejects(() => requestJson(url), Error);
    assertEquals(page.message, `${url} answered HTTP 503`);

    // Nor is a long explanation in full.
    answer(() =>
      new Response("x".repeat(500), {
        status: 429,
        headers: { "Content-Type": "text/plain" },
      })
    );
    const long = await assertRejects(() => requestJson(url), Error);
    assertEquals(long.message, `${url} answered HTTP 429: ${"x".repeat(200)}…`);

    // The connection drops while the body is read.
    answer(() =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"rows": ['));
            controller.error(new TypeError("connection reset"));
          },
        }),
      )
    );
    await assertRejects(
      () => requestJson(url),
      Error,
      `${url} could not be read (connection reset)`,
    );
  } finally {
    globalThis.fetch = realFetch;
    RETRY.delaysMs = realPauses;
  }
});

Deno.test("a refusal carries its status and the wait it asks for (Retry-After)", async () => {
  const url = "https://example.org/export.json";
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = () =>
      Promise.resolve(
        new Response("", { status: 429, headers: { "Retry-After": "30" } }),
      );
    const refusal = await assertRejects(
      () => requestJson(url),
      Refusal,
      `${url} answered HTTP 429`,
    );
    assertEquals([refusal.status, refusal.retryAfterMs], [429, 30_000]);
  } finally {
    globalThis.fetch = realFetch;
  }

  const now = Date.parse("2026-12-17T10:00:00Z");
  assertEquals(retryAfterMs("Thu, 17 Dec 2026 10:01:30 GMT", now), 90_000);
  assertEquals(retryAfterMs("Thu, 17 Dec 2026 09:59:00 GMT", now), 0);
  assertEquals(retryAfterMs(null), undefined);
  assertEquals(retryAfterMs("later"), undefined);
});

Deno.test("a dropped connection is tried again, an answer or a timeout is not", async () => {
  const url = "https://example.org/export.json";
  const realFetch = globalThis.fetch;
  const realPauses = RETRY.delaysMs;
  RETRY.delaysMs = [0, 0];
  let calls = 0;
  const answerWith = (answer: () => Promise<Response>) => {
    calls = 0;
    globalThis.fetch = () => {
      calls++;
      return answer();
    };
  };
  const reset = () =>
    new Response(
      new ReadableStream({
        start: (controller) => controller.error(new TypeError("reset")),
      }),
    );

  try {
    // Cut twice, whole the third time: the last attempt allowed.
    answerWith(() =>
      calls < 3
        ? Promise.reject(new TypeError("fetch failed"))
        : Promise.resolve(new Response('{"ok": true}'))
    );
    assertEquals(await requestJson(url), { ok: true });
    assertEquals(calls, 3);

    // The body cut while it is read, then whole.
    answerWith(() =>
      Promise.resolve(calls === 1 ? reset() : new Response('{"ok": 1}'))
    );
    assertEquals(await requestJson(url), { ok: 1 });
    assertEquals(calls, 2);

    // Cut every time: out of attempts, and the error names the URL.
    answerWith(() => Promise.reject(new TypeError("fetch failed")));
    await assertRejects(
      () => requestJson(url),
      Error,
      `${url} could not be read (fetch failed)`,
    );
    assertEquals(calls, 3);

    // A refusal is the source's answer: asked once.
    answerWith(() => Promise.resolve(new Response("", { status: 403 })));
    await assertRejects(() => requestJson(url), Error, "answered HTTP 403");
    assertEquals(calls, 1);

    // A timeout is final too: trying again would only multiply the wait.
    answerWith(() =>
      Promise.reject(new DOMException("timed out", "TimeoutError"))
    );
    await assertRejects(
      () => requestJson(url),
      Error,
      `${url} could not be read (no complete answer within 90 s)`,
    );
    assertEquals(calls, 1);
  } finally {
    globalThis.fetch = realFetch;
    RETRY.delaysMs = realPauses;
  }
});

Deno.test("curl: the body with the headers sent, redirects followed, and failures naming the URL", async () => {
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen() {} },
    (request) => {
      const { pathname, origin } = new URL(request.url);
      if (pathname === "/moved") return Response.redirect(`${origin}/page`);
      return pathname === "/page"
        ? new Response(`lang=${request.headers.get("accept-language")}`)
        : new Response("Access Denied", { status: 403 });
    },
  );
  const base = `http://127.0.0.1:${server.addr.port}`;
  try {
    assertEquals(
      await requestTextWithCurl(`${base}/page`, { "Accept-Language": "es" }),
      "lang=es",
    );
    assertEquals(
      await requestTextWithCurl(`${base}/moved`, { "Accept-Language": "pt" }),
      "lang=pt",
    );
    await assertRejects(
      () => requestTextWithCurl(`${base}/denied`),
      Error,
      `${base}/denied answered HTTP 403`,
    );
    // Nothing listens there any more once the server is shut down.
    await server.shutdown();
    await assertRejects(
      () => requestTextWithCurl(`${base}/page`),
      Error,
      `${base}/page could not be read (`,
    );
  } finally {
    await server.shutdown();
  }
});

Deno.test("parlament.gv.at: members with an open mandate in the chamber", () => {
  const person = (...mandates: object[]) => [
    "Name",
    { mandate_detail: mandates },
  ];
  const data = {
    header: [{ label: "Name" }, { label: "Attribute" }],
    rows: [
      person({ mand_code: "BR", fraktionscode: "V", fraktion: "ÖVP" }),
      person({ mand_code: "BR", fraktionscode: "V", mandat_bis: null }),
      // Left the Bundesrat, now in the Nationalrat.
      person(
        { mand_code: "BR", fraktionscode: "S", mandat_bis: "01.01.2025" },
        { mand_code: "NR", fraktionscode: "S" },
      ),
      person({ mand_code: "BR", fraktionscode: "A", fraktion: "ohne" }),
    ],
  };
  assertEquals(bySeats(countMandates(data, "BR")), { V: 2, A: 1 });
  assertEquals(bySeats(countMandates(data, "NR")), { S: 1 });
  assertThrows(() => countMandates({ header: [], rows: [] }, "NR"));
});

Deno.test("data.gouv.fr: Datan's CSV, quoted fields and empty groups included", () => {
  const csv = "﻿id,libelle,libelleAbrev,libelleAbrege,effectif\r\n" +
    'PO1,"Libertés, Indépendants, Outre-mer et Territoires",LIOT,LIOT,23\r\n' +
    'PO2,"Le groupe ""fictif""",FIC,FIC,0\r\n' +
    "PO3,Non inscrit,,NI,11\r\n";
  assertEquals(countGroups(csv), [
    {
      key: "LIOT",
      label: "Libertés, Indépendants, Outre-mer et Territoires",
      seats: 23,
    },
    { key: "NI", label: "Non inscrit", seats: 11 },
  ]);
  assertThrows(() => countGroups("id,libelle\nPO1,Groupe\n"));
  assertThrows(() =>
    countGroups("libelle,libelleAbrev,effectif\nGroupe,G,beaucoup\n")
  );
});

Deno.test("senat.fr: senators by groupe.code", () => {
  const senator = (code: string) => ({ groupe: { code, libelle: code } });
  assertEquals(
    bySeats(countSenators([senator("UMP"), senator("NI"), senator("UMP")])),
    { UMP: 2, NI: 1 },
  );
  assertThrows(() => countSenators([{ groupe: null }]));
});

Deno.test("congreso.es: the export linked from the listing, deputies by group", () => {
  assertEquals(
    findExportUrl(
      '<a href="/webpublica/opendata/diputados/DiputadosActivos__20261103050008.csv">' +
        '<a href="/webpublica/opendata/diputados/DiputadosActivos__20261103050009.json">',
    ),
    "https://www.congreso.es/webpublica/opendata/diputados/DiputadosActivos__20261103050009.json",
  );
  assertThrows(() => findExportUrl("<html></html>"));

  assertEquals(
    bySeats(countDeputies([
      { GRUPOPARLAMENTARIO: "Grupo Parlamentario Mixto" },
      { GRUPOPARLAMENTARIO: null },
      { GRUPOPARLAMENTARIO: "Grupo Parlamentario Mixto" },
    ])),
    { "Grupo Parlamentario Mixto": 2, "": 1 },
  );
});

Deno.test("ws.parlament.ch: members by group code, either shape of answer", () => {
  const member = (code: string) => ({
    ParlGroupAbbreviation: code,
    ParlGroupName: code,
  });
  const members = [member("V"), member("M-E"), member("V")];
  assertEquals(bySeats(countMembers({ d: members })), { V: 2, "M-E": 1 });
  assertEquals(bySeats(countMembers({ d: { results: members } })), {
    V: 2,
    "M-E": 1,
  });
  assertThrows(() => countMembers({ d: {} } as never));
});

Deno.test("SPARQL endpoints: rows of plain values, and a refusal of anything else", async () => {
  const realFetch = globalThis.fetch;
  try {
    let requested = "";
    globalThis.fetch = (input) => {
      requested = String(input);
      return Promise.resolve(
        new Response(JSON.stringify({
          head: { vars: ["a", "b"] },
          results: {
            bindings: [{
              a: { type: "uri", value: "http://example.org/1" },
              b: { type: "literal", value: "x" },
            }, { a: { type: "uri", value: "http://example.org/2" } }],
          },
        })),
      );
    };
    assertEquals(
      await requestSparql("https://example.org/sparql", "SELECT ?a ?b"),
      [{ a: "http://example.org/1", b: "x" }, { a: "http://example.org/2" }],
    );
    assertEquals(
      new URL(requested).searchParams.get("query"),
      "SELECT ?a ?b",
    );

    // A firewall's page served with HTTP 200.
    globalThis.fetch = () => Promise.resolve(new Response("{}"));
    await assertRejects(
      () => requestSparql("https://example.org/sparql", "SELECT ?a"),
      Error,
      "https://example.org/sparql did not answer SPARQL results",
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test("dati.camera.it: deputies by group abbreviation, one group each", () => {
  assertEquals(
    bySeats(countItalianDeputies([
      { deputy: "d/1", code: "FDI" },
      { deputy: "d/2", code: "MISTO" },
      { deputy: "d/3", code: "FDI" },
    ])),
    { FDI: 2, MISTO: 1 },
  );
  // A deputy listed under two groups would be counted twice.
  assertThrows(() =>
    countItalianDeputies([
      { deputy: "d/1", code: "FDI" },
      { deputy: "d/1", code: "PD-IDP" },
    ])
  );
  assertThrows(() => countItalianDeputies([{ deputy: "d/1" }]));
});

Deno.test("dati.senato.it: senators by the number ending their group's URI", () => {
  assertEquals(
    countItalianSenators([
      { senator: "s/1", group: "http://dati.senato.it/gruppo/85", name: "FdI" },
      {
        senator: "s/2",
        group: "http://dati.senato.it/gruppo/9",
        name: "Misto",
      },
      { senator: "s/3", group: "http://dati.senato.it/gruppo/85", name: "FdI" },
    ]),
    [
      { key: "85", label: "FdI", seats: 2 },
      { key: "9", label: "Misto", seats: 1 },
    ],
  );
  assertThrows(() =>
    countItalianSenators([
      { senator: "s/1", group: "http://dati.senato.it/gruppo/85", name: "FdI" },
      {
        senator: "s/1",
        group: "http://dati.senato.it/gruppo/9",
        name: "Misto",
      },
    ])
  );
});

Deno.test("tweedekamer.nl: seat holders by the short name of their active faction", () => {
  const factions = [
    { Id: "f1", Afkorting: "D66", NaamNL: "Democraten 66" },
    { Id: "f2", Afkorting: "Groep Keijzer", NaamNL: "Groep Keijzer" },
  ];
  const holder = (id: string) => ({ FractieZetel: { Fractie_Id: id } });
  assertEquals(
    countSeats(factions, [holder("f1"), holder("f2"), holder("f1")]),
    [
      { key: "D66", label: "Democraten 66", seats: 2 },
      { key: "Groep Keijzer", label: "Groep Keijzer", seats: 1 },
    ],
  );
  // A seat of a faction that is not active, or of none.
  assertThrows(() => countSeats(factions, [holder("gone")]));
  assertThrows(() => countSeats(factions, [{ FractieZetel: null }]));
});

Deno.test("lachambre.be: deputies by the name of their group", () => {
  const row = (key: string, name: string, group: string) => `
    <tr>
      <td class="td1">
        <A HREF="showpage.cfm?section=/depute&language=fr&cfm=cvview54.cfm?key=${key}&lactivity=56">
          <b>${name}</b></A>
      </td>
      <td class="td1">${group}</td>
      <td class="td1"><a class="mail" href="mailto:">eb.elpmaxe@eman</a></td>
    </tr>`;
  const group = (code: string, name: string) =>
    `<A HREF="showpage.cfm?section=/depute&language=fr&cfm=cvlist54.cfm?sorttype=group&namegroup=${code}&legis=56&nohtml">
      ${name}
    </A>`;
  const page = (...rows: string[]) =>
    `<table><tr><td>Les 150 Députés</td></tr></table><table>${
      rows.join("")
    }</table>`;
  assertEquals(
    countBelgianDeputies(page(
      row("07757", "Aerts Staf", group("Ecolo%2DGroen", "Ecolo-Groen")),
      row("O2433", "Yzermans Alain", group("cd%26v", "cd&amp;v")),
      row("01189", "Almaci Meyrem", group("Ecolo%2DGroen", "Ecolo-Groen")),
      row("00954", "Dedecker Jean-Marie", group("ONAFH", "INDEP")),
    )),
    [
      { key: "Ecolo-Groen", label: "Ecolo-Groen", seats: 2 },
      { key: "cd&v", label: "cd&v", seats: 1 },
      { key: "INDEP", label: "INDEP", seats: 1 },
    ],
  );
  const aerts = row("07757", "Aerts Staf", group("VB", "VB"));
  assertThrows(
    () => countBelgianDeputies(page(aerts, aerts)),
    Error,
    "deputy 07757 is listed twice",
  );
  assertThrows(
    () => countBelgianDeputies(page(row("07757", "Aerts Staf", ""))),
    Error,
    "deputy 07757 has no group",
  );
  assertThrows(
    () => countBelgianDeputies(page()),
    Error,
    "no deputy is listed",
  );
});

Deno.test("eerstekamer.nl: factions and their seats from the page's links", () => {
  const link = (slug: string, text: string) =>
    `<li><div><a href="/fractie/${slug}" class="grid-x"><div class="glyph"><svg><use></use></svg></div>${text}</a></div></li>`;
  assertEquals(
    parseFactions(
      '<a href="/fracties">Fracties</a><ul class="ladder">' +
        link("progressief_nederland_pro", "PRO (14 zetels)") +
        link("50plus", "50PLUS (1 zetel)") +
        link("beukering", "Fractie-Beukering (1 zetel)") +
        "</ul>",
    ),
    [
      { key: "progressief_nederland_pro", label: "PRO", seats: 14 },
      { key: "50plus", label: "50PLUS", seats: 1 },
      { key: "beukering", label: "Fractie-Beukering", seats: 1 },
    ],
  );
  assertThrows(() => parseFactions("<html></html>"));
  assertThrows(() => parseFactions(link("pro", "PRO (veel zetels)")));
});

Deno.test("parlamento.pt: the deputies who sit, by their latest group", () => {
  const deputy = (
    situation: string,
    end: string | null,
    ...groups: string[]
  ) => ({
    DepSituacao: [{ sioDes: situation, sioDtFim: end }],
    // The end date of a group is the day the file was made, whoever sits.
    DepGP: groups.map((gpSigla, index) => ({
      gpSigla,
      gpDtInicio: `2025-0${index + 1}-01`,
      gpDtFim: "2026-11-04",
    })),
  });
  const file = {
    DetalheLegislatura: { sigla: "XVII", dtfim: null },
    GruposParlamentares: [{ sigla: "PS", nome: "Partido Socialista" }],
    Deputados: [
      deputy("Efetivo", null, "PS"),
      deputy("Efetivo Temporário", null, "PSD", "PS"),
      deputy("Efetivo Definitivo", null, "PSD"),
      deputy("Suplente", null, "PSD"),
      deputy("Suspenso(Eleito)", null, "PSD"),
      deputy("Renunciou", "2026-01-01", "PSD"),
      deputy("Efetivo", "2026-01-01", "PSD"),
    ],
  };
  assertEquals(countPortuguese(file, "2026-11-06"), [
    { key: "PS", label: "Partido Socialista", seats: 2 },
    { key: "PSD", label: "no group", seats: 1 },
  ]);
  assertThrows(() => countPortuguese({} as never, "2026-11-06"));

  // A file that no longer describes the Assembly: the address is to replace.
  assertThrows(
    () =>
      countPortuguese(
        { ...file, DetalheLegislatura: { sigla: "XVII", dtfim: "2026-11-01" } },
        "2026-11-06",
      ),
    Error,
    "the XVII legislature ended on 2026-11-01: replace FILE_URL",
  );
  assertThrows(
    () => countPortuguese(file, "2027-02-01"),
    Error,
    "the file was last generated on 2026-11-04: replace FILE_URL",
  );
  assertThrows(
    () => countPortuguese({ ...file, Deputados: [] }, "2026-11-06"),
    Error,
    "the file was last generated on an unknown day",
  );
});

/** A one-file ZIP archive, as the Bundestag's: `content` stored or deflated. */
async function zip(name: string, content: string, deflate: boolean) {
  const raw = new TextEncoder().encode(content);
  const data = deflate
    ? new Uint8Array(
      await new Response(
        new Blob([raw]).stream().pipeThrough(
          new CompressionStream("deflate-raw"),
        ),
      ).arrayBuffer(),
    )
    : raw;
  const fileName = new TextEncoder().encode(name);
  const local = new Uint8Array(30 + fileName.length);
  const localView = new DataView(local.buffer);
  localView.setUint32(0, 0x04034b50, true);
  localView.setUint16(8, deflate ? 8 : 0, true);
  localView.setUint32(18, data.length, true);
  localView.setUint32(22, raw.length, true);
  localView.setUint16(26, fileName.length, true);
  local.set(fileName, 30);

  const central = new Uint8Array(46 + fileName.length);
  const centralView = new DataView(central.buffer);
  centralView.setUint32(0, 0x02014b50, true);
  centralView.setUint16(10, deflate ? 8 : 0, true);
  centralView.setUint32(20, data.length, true);
  centralView.setUint32(24, raw.length, true);
  centralView.setUint16(28, fileName.length, true);
  centralView.setUint32(42, 0, true);
  central.set(fileName, 46);

  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, 1, true);
  endView.setUint16(10, 1, true);
  endView.setUint32(12, central.length, true);
  endView.setUint32(16, local.length + data.length, true);

  return Uint8Array.from([...local, ...data, ...central, ...end]);
}

Deno.test("bundestag.de: the archive's link, the file in it, members by Fraktion", async () => {
  assertEquals(
    findArchiveUrl('<a href="/resource/blob/472878/MdB-Stammdaten.zip">'),
    "https://www.bundestag.de/resource/blob/472878/MdB-Stammdaten.zip",
  );
  assertThrows(() => findArchiveUrl("<html></html>"));

  for (const deflate of [false, true]) {
    const archive = await zip("DATA/MDB.XML", "<a>Fraktion äöü</a>", deflate);
    assertEquals(
      new TextDecoder().decode(await unzip(archive, (n) => n.endsWith(".XML"))),
      "<a>Fraktion äöü</a>",
    );
    await assertRejects(() => unzip(archive, (n) => n.endsWith(".DTD")));
  }
  await assertRejects(() => unzip(new Uint8Array(40), () => true));

  const term = (
    wp: number,
    end: string,
    ...groups: [string, string][]
  ) =>
    `<WAHLPERIODE><WP>${wp}</WP><MDBWP_VON>01.01.2000</MDBWP_VON>` +
    (end ? `<MDBWP_BIS>${end}</MDBWP_BIS>` : "<MDBWP_BIS/>") +
    "<INSTITUTIONEN>" +
    groups.map(([kind, name]) =>
      `<INSTITUTION><INSART_LANG>${kind}</INSART_LANG><INS_LANG>${name}</INS_LANG>` +
      (kind === "Fraktion/Gruppe" && name.startsWith("Alt")
        ? "<MDBINS_BIS>01.02.2020</MDBINS_BIS>"
        : "<MDBINS_BIS/>") +
      "</INSTITUTION>"
    ).join("") +
    "</INSTITUTIONEN></WAHLPERIODE>";
  const member = (...terms: string[]) =>
    `<MDB><ID>1</ID><WAHLPERIODEN>${terms.join("")}</WAHLPERIODEN></MDB>`;
  const fraktion = (
    name: string,
  ): [string, string] => ["Fraktion/Gruppe", name];

  const xml = "<DOCUMENT>" +
    // Sits in the latest legislature (2), the Fraktion listed twice.
    member(
      term(1, "01.01.2005", fraktion("Fraktion A")),
      term(
        2,
        "",
        fraktion("Fraktion B"),
        fraktion("Fraktion B"),
        ["Ausschuss", "Ausschuss X"],
      ),
    ) +
    // Changed Fraktion during the term: only the open membership counts.
    member(term(2, "", fraktion("Alt"), fraktion("Fraktionslos"))) +
    // Left, or sat in a past legislature only.
    member(term(2, "05.06.2025", fraktion("Fraktion B"))) +
    member(term(1, "", fraktion("Fraktion A"))) +
    "</DOCUMENT>";
  assertEquals(bySeats(countBundestag(xml)), {
    "Fraktion B": 1,
    "Fraktionslos": 1,
  });

  assertThrows(() => countBundestag("<DOCUMENT></DOCUMENT>"));
  assertThrows(() =>
    countBundestag(
      "<DOCUMENT>" +
        member(term(2, "", fraktion("Fraktion A"), fraktion("Fraktion B"))) +
        "</DOCUMENT>",
    )
  );
});

Deno.test("oda.ft.dk: the day in Copenhagen, members by group, the groups of one outside the groups together", () => {
  // Midnight in Copenhagen is 23:00 UTC in winter, 22:00 in summer.
  assertEquals(dayInCopenhagen(new Date("2026-12-16T22:59:00Z")), "2026-12-16");
  assertEquals(dayInCopenhagen(new Date("2026-12-16T23:00:00Z")), "2026-12-17");
  assertEquals(dayInCopenhagen(new Date("2026-07-01T22:00:00Z")), "2026-07-02");

  const groups = [
    { id: 1, gruppenavnkort: "S", navn: "Socialdemokratiet" },
    { id: 2, gruppenavnkort: "V", navn: "Venstre, Danmarks Liberale Parti" },
    {
      id: 3,
      gruppenavnkort: "UFG",
      navn: "Uden for folketingsgrupperne - Jane Doe",
    },
    {
      id: 4,
      gruppenavnkort: "UFG",
      navn: "Uden for folketingsgrupperne - John Doe",
    },
  ];
  const membership = (member: number, group: number, start: string) => ({
    fraaktørid: member,
    tilaktørid: group,
    startdato: `${start}T00:00:00`,
  });
  assertEquals(
    countFolketing(groups, [
      membership(10, 1, "2026-10-06"),
      membership(11, 1, "2026-10-06"),
      // Left Venstre's group for one of their own the day it started.
      membership(12, 2, "2026-10-06"),
      membership(12, 4, "2026-10-28"),
      membership(13, 3, "2026-10-06"),
    ]),
    [
      { key: "S", label: "Socialdemokratiet", seats: 2 },
      { key: "UFG", label: "Uden for folketingsgrupperne", seats: 2 },
    ],
  );
  // A membership of a group that is not current.
  assertThrows(() => countFolketing(groups, [membership(10, 9, "2026-10-06")]));
});

Deno.test("api.eduskunta.fi: the members in office, by the code of their group", () => {
  const member = (tunnus: string, fi: string, loppupvm: string | null) => ({
    kansanedustaja: {
      viimeisinEduskuntaryhma: { tunnus, nimi: { fi }, loppupvm },
    },
  });
  const answer = (...results: ReturnType<typeof member>[]) => ({
    searchMetadata: { totalResultCount: results.length },
    results,
  });
  assertEquals(
    countEduskunta(answer(
      member("KOK01~KANSALLISEN KOKOOMUKSEN", "Kokoomuksen ryhmä", null),
      member("R01~RUOTSALAINEN", "Ruotsalainen eduskuntaryhmä", null),
      // The same group under an earlier name.
      member("KOK01~KOKOOMUKSEN", "Kokoomuksen eduskuntaryhmä", null),
      // Out of the group they were last in.
      member("R01~RUOTSALAINEN", "Ruotsalainen eduskuntaryhmä", "2026-12-01"),
    )),
    [
      { key: "KOK01", label: "Kokoomuksen ryhmä", seats: 2 },
      { key: "R01", label: "Ruotsalainen eduskuntaryhmä", seats: 1 },
      { key: "", label: "no parliamentary group", seats: 1 },
    ],
  );
  // Fewer members than the search found, or no list at all.
  assertThrows(
    () =>
      countEduskunta({
        searchMetadata: { totalResultCount: 200 },
        results: [],
      }),
    Error,
    "0 members out of 200",
  );
  assertThrows(() => countEduskunta({ message: "Not found" } as never));
});

Deno.test("data.riksdagen.se: the members serving, by party, a list of one included", () => {
  const member = (parti: string) => ({ tilltalsnamn: "A", parti });
  assertEquals(
    bySeats(countRiksdag({
      personlista: { person: [member("S"), member("SD"), member("S")] },
    })),
    { S: 2, SD: 1 },
  );
  assertEquals(
    bySeats(countRiksdag({ personlista: { person: member("C") } })),
    { C: 1 },
  );
  assertThrows(() => countRiksdag({ personlista: { person: null } }));
  assertThrows(() => countRiksdag({}));
});

Deno.test("data.stortinget.no: today's representatives, by party", () => {
  const representative = (id: string, navn: string) => ({
    fornavn: "A",
    parti: { id, navn },
    vara_representant: false,
  });
  assertEquals(
    countRepresentatives({
      dagensrepresentanter_liste: [
        representative("A", "Arbeiderpartiet"),
        representative("FrP", "Fremskrittspartiet"),
        representative("A", "Arbeiderpartiet"),
      ],
    }),
    [
      { key: "A", label: "Arbeiderpartiet", seats: 2 },
      { key: "FrP", label: "Fremskrittspartiet", seats: 1 },
    ],
  );
  assertThrows(() => countRepresentatives({}));
});

Deno.test("althingi.is: the seating plan's members, each by the group of their current seat", () => {
  const seating = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    "<sætaskipun timi='2026-12-16T15:27:14'>" +
    "<þingmaður id='1529'><nafn>A</nafn><sæti>2</sæti></þingmaður>\n" +
    "<þingmaður id='1568'><nafn>B</nafn><sæti>3</sæti></þingmaður>\n" +
    "</sætaskipun>";
  assertEquals(parseSeating(seating), ["1529", "1568"]);
  assertThrows(() => parseSeating("<html><title>Villa</title></html>"));

  const record = (seat: string) =>
    "<þingmaður id='1529'><nafn>A</nafn>\r\n" +
    "<þingsetur><þingseta><þingflokkur id='46'>Flokkur fólksins</þingflokkur>" +
    "</þingseta></þingsetur>\r\n" + seat + "</þingmaður>";
  assertEquals(
    parseGroup(record(
      "<núverandiþingseta>\r\n" +
        "<kjördæmi skammstöfun='SV' kjördæmisnúmer='13'>Suðvesturkjördæmi</kjördæmi>\r\n" +
        "<þingflokkur skammstöfun='S'>Sjálfstæðisflokkur</þingflokkur>\r\n" +
        "</núverandiþingseta>",
    )),
    { key: "S", label: "Sjálfstæðisflokkur" },
  );
  // A record with no current seat.
  assertThrows(() => parseGroup(record("")));

  assertEquals(
    countAlthingi([
      { key: "S", label: "Sjálfstæðisflokkur" },
      { key: "U", label: "utan þingflokka" },
      { key: "S", label: "Sjálfstæðisflokkur" },
    ]),
    [
      { key: "S", label: "Sjálfstæðisflokkur", seats: 2 },
      { key: "U", label: "utan þingflokka", seats: 1 },
    ],
  );
});

Deno.test("althingi.is: one request at a time, an HTTP 429 waited out", async () => {
  const realFetch = globalThis.fetch;
  const realPace = { ...PACE };
  Object.assign(PACE, { pauseMs: 0, waitMs: 0 });
  let inFlight = 0;
  let mostInFlight = 0;
  // Each URL is answered with the next of its answers, in order.
  let answers: Record<string, Response[]> = {};
  globalThis.fetch = async (input) => {
    inFlight++;
    mostInFlight = Math.max(mostInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 0));
    inFlight--;
    const url = String(input);
    const key = Object.keys(answers).find((key) => url.endsWith(key));
    return (key && answers[key].shift()) ||
      new Response(`unexpected request: ${url}`, { status: 500 });
  };
  const tooMany = (retryAfter?: string) =>
    new Response("", {
      status: 429,
      headers: retryAfter ? { "Retry-After": retryAfter } : {},
    });
  const record = (code: string, name: string) =>
    new Response(
      "<þingmaður><núverandiþingseta>" +
        `<þingflokkur skammstöfun='${code}'>${name}</þingflokkur>` +
        "</núverandiþingseta></þingmaður>",
    );
  try {
    answers = {
      "saetaskipan/": [
        new Response(
          "<sætaskipun><þingmaður id='1'/><þingmaður id='2'/>" +
            "<þingmaður id='3'/></sætaskipun>",
        ),
      ],
      "nr=1": [record("S", "Sjálfstæðisflokkur")],
      "nr=2": [tooMany("0"), record("Sf", "Samfylkingin")],
      "nr=3": [tooMany(), record("S", "Sjálfstæðisflokkur")],
    };
    assertEquals(bySeats(await althingi.read()), { S: 2, Sf: 1 });
    assertEquals(mostInFlight, 1);
    assertEquals(Object.values(answers).flat(), []);

    const url = "https://www.althingi.is/altext/xml/saetaskipan/";
    // A wait longer than the Fetch job could last fails the run at once.
    answers = { "saetaskipan/": [tooMany("3600"), new Response("")] };
    await assertRejects(() => pacedReader()(url), Refusal, "HTTP 429");
    assertEquals(answers["saetaskipan/"].length, 1);

    // So does the HTTP 429 after the last a run waits out.
    answers = {
      "saetaskipan/": Array.from(
        { length: PACE.maxWaits + 1 },
        () => tooMany("0"),
      ),
    };
    await assertRejects(() => pacedReader()(url), Refusal, "HTTP 429");
    assertEquals(answers["saetaskipan/"], []);

    // Any other refusal is final.
    answers = {
      "saetaskipan/": [new Response("", { status: 403 }), new Response("")],
    };
    await assertRejects(() => pacedReader()(url), Refusal, "HTTP 403");
    assertEquals(answers["saetaskipan/"].length, 1);
  } finally {
    globalThis.fetch = realFetch;
    Object.assign(PACE, realPace);
  }
});

Deno.test("members-api.parliament.uk: each party's members, by its number", () => {
  const entry = (id: number, name: string, total: number) => ({
    value: { male: 0, female: total, total, party: { id, name } },
    links: [],
  });
  assertEquals(
    countParties({
      items: [
        entry(15, "Labour", 232),
        entry(49, "Non-affiliated", 45),
        entry(5, "Conservative Independent", 1),
        entry(1036, "Reform UK", 0),
      ],
    }),
    [
      { key: "15", label: "Labour", seats: 232 },
      { key: "49", label: "Non-affiliated", seats: 45 },
      { key: "5", label: "Conservative Independent", seats: 1 },
    ],
  );
  // An answer of another shape: not to be read as an empty House.
  assertThrows(() => countParties({}), Error, "no list of parties");
  assertThrows(
    () => countParties({ items: [{ value: { party: { name: "Labour" } } }] }),
    Error,
    'party "Labour" has no number, or no total',
  );
  assertThrows(() => countParties({ items: [{}] }));

  // The Lords alone have no fixed number of seats.
  assertEquals(parliamentUk(1).sizeVaries, false);
  assertEquals(parliamentUk(2).sizeVaries, true);
});

/** The lists api.oireachtas.ie answers, `total` being what it holds in full. */
function oireachtasList<T>(results: T[], total = results.length) {
  return { head: { counts: { resultCount: total } }, results };
}

Deno.test("api.oireachtas.ie: the current House is the last to have begun", () => {
  const house = (
    houseCode: string,
    houseNo: string,
    start: string,
    end: string | null,
  ) => ({
    house: {
      houseCode,
      houseNo,
      showAs: `${houseNo} ${houseCode}`,
      dateRange: { start, end },
    },
  });
  const seanads = [
    house("seanad", "27", "2025-01-29", null),
    house("seanad", "26", "2020-03-30", "2025-01-29"),
    // The Irish Free State's are numbered after the year they began.
    house("seanad", "1934", "1934-12-06", "1936-05-29"),
  ];
  assertEquals(currentHouse(oireachtasList(seanads), "seanad"), "27");
  // Joint sittings are listed as a House too.
  const joint = house("dail & seanad", "28", "2026-01-29", null);
  assertEquals(
    currentHouse(oireachtasList([joint, ...seanads]), "seanad"),
    "27",
  );

  // Dissolved, and the next one not listed yet.
  assertThrows(
    () =>
      currentHouse(
        oireachtasList([house("dail", "34", "2024-11-29", "2029-11-02")]),
        "dail",
      ),
    Error,
    "the 34 dail ended on 2029-11-02",
  );
  assertThrows(() => currentHouse(oireachtasList(seanads), "dail"));
  assertThrows(() => currentHouse({} as HouseList, "dail"));
});

Deno.test("api.oireachtas.ie: the members who sit, by the party they belong to now", () => {
  const dail = { houseCode: "dail", houseNo: "34" };
  const party = (partyCode: string, end: string | null = null) => ({
    party: {
      partyCode,
      showAs: partyCode.replace("_", " "),
      dateRange: { start: "2024-11-29", end },
    },
  });
  const seat = (
    parties: ReturnType<typeof party>[],
    { end = null, house = dail }: { end?: string | null; house?: typeof dail } =
      {},
  ) => ({
    membership: { house, dateRange: { start: "2024-11-29", end }, parties },
  });
  const member = (...memberships: ReturnType<typeof seat>[]) => ({
    member: { memberships },
  });

  const members = [
    member(seat([party("Fine_Gael")])),
    member(seat([party("Independent")])),
    // Left their party: only the one they are in now counts.
    member(seat([party("Fine_Gael", "2025-02-09"), party("Independent")])),
    // Left the House.
    member(seat([party("Fine_Gael")], { end: "2025-11-21" })),
    // Left it, then won a by-election.
    member(
      seat([party("Independent")], { end: "2025-10-25" }),
      seat([party("Fine_Gael")]),
    ),
    // Sits in the other House.
    member(
      seat([party("Fine_Gael")], {
        house: { houseCode: "seanad", houseNo: "27" },
      }),
    ),
  ];
  assertEquals(countOireachtas(oireachtasList(members), dail), [
    { key: "Fine_Gael", label: "Fine Gael", seats: 2 },
    { key: "Independent", label: "Independent", seats: 2 },
  ]);

  // A member whose last party has ended is no Independent: a person has to look.
  assertEquals(
    countOireachtas(
      oireachtasList([member(seat([party("Fine_Gael", "2025-02-09")]))]),
      dail,
    ),
    [{ key: "", label: "no current party", seats: 1 }],
  );
  // Fewer members than there are, or no list at all.
  assertThrows(
    () => countOireachtas(oireachtasList(members, 176), dail),
    Error,
    "6 members out of 176",
  );
  assertThrows(() => countOireachtas({} as MemberList, dail));
});
