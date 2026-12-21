/**
 * Portugal's Assembly of the Republic, from the Assembly's open data (source
 * parlamento-pt-opendata): the "Informação Base" JSON file of the current
 * legislature, which lists every deputy who sat in it, substitutes included,
 * with their situation and groups over time.
 */
import {
  type Fetcher,
  parseJson,
  requestTextWithCurl,
  type SourceGroup,
  tally,
} from "./fetcher.ts";

/**
 * The page listing the legislatures' files, newest first: a legislature's
 * page, then the file "InformacaoBase…_json.txt" linked from it. For a person
 * only: www.parlamento.pt refuses GitHub's machines.
 */
const LISTING_URL =
  "https://www.parlamento.pt/Cidadania/Paginas/DAInformacaoBase.aspx";

/**
 * The file of the current legislature, on the Assembly's file server, which
 * answers its latest version. The address holds an encrypted token: it can't
 * be worked out, but it doesn't change either (those of December 2025 still
 * worked a year later). To replace at each new legislature, from LISTING_URL.
 */
const FILE_URL =
  "https://app.parlamento.pt/webutils/docs/doc.txt?path=5zyAbVC5P5iHxLFX4dvvYn4459K3M9lWQH%2fDcO4IKLXMkN5Hq425yPeRcYFgb%2bc9DlwE0R6cUU5It3LijJBhLPUtaTjLFF9s8dGGHH0M4uqbYAe%2fs5fZg%2fUtcGhKciBr2UtOK4Ni3dUZ7gP9e5liyqHrAZAq7gSTC0sOd09nqPmhcE4irF1LnPUOWEkBTMZ0vShEUbCe7xVRvZrVB92ezvEC1kU%2bR97%2f0dzjL1wDss6Axa1dI2UbSwuzK3uQ3NGl%2feA6BlJaGr3k3zpVIsFoUskWmsgn6ZiIAfMLO1mKE8pmm%2bwMQT7ymW8%2bOSPw51PEFpUPFEU6KqvWL%2bkPKgv9qt4MytM%2fqFtBAbe4DDF%2f3sXzYYGU6GO2UASQhaA2ESwUMofHxV52YK52uXEunzHZZg%3d%3d&fich=InformacaoBaseXVII_json.txt&Inline=true";

/**
 * The oldest file to trust, in days. The Assembly keeps generating it anew:
 * an old one means that it now publishes it at another address.
 */
const MAX_AGE_DAYS = 60;

const REPLACE_FILE_URL =
  `replace FILE_URL in scripts/fetchers/parlamento_pt.ts with the address of the current legislature's JSON file, linked from ${LISTING_URL}`;

/** The situations (sioDes) of a deputy who sits, as opposed to a substitute. */
const SITTING = ["Efetivo", "Efetivo Temporário", "Efetivo Definitivo"];

interface Situation {
  sioDes: string;
  sioDtFim: string | null;
}

interface Membership {
  gpSigla: string;
  gpDtInicio: string;
  /** For a membership that lasts, the day the file was generated. */
  gpDtFim: string | null;
}

export interface Deputy {
  DepSituacao: Situation[] | null;
  DepGP: Membership[] | null;
}

export interface BaseInformation {
  /** The legislature: its number, and the day it ended, null until then. */
  DetalheLegislatura: { sigla: string; dtfim: string | null };
  Deputados: Deputy[];
  GruposParlamentares?: { sigla: string; nome: string }[];
}

/**
 * Seats per group, keyed by its abbreviation (sigla): one per deputy sitting
 * now, in the group they joined last. The end date of a membership is no
 * guide, since the file sets it to the day it was generated for everyone.
 *
 * Fails on a file that no longer describes the Assembly on `today`
 * (YYYY-MM-DD): that of a legislature which ended, or one left to age.
 */
export function countDeputies(
  data: BaseInformation,
  today: string,
): SourceGroup[] {
  if (!Array.isArray(data?.Deputados) || !data.DetalheLegislatura) {
    throw new Error(
      'unexpected file: no "Deputados" list or no "DetalheLegislatura"',
    );
  }
  const { sigla, dtfim } = data.DetalheLegislatura;
  if (dtfim) {
    throw new Error(
      `the ${sigla} legislature ended on ${dtfim}: ${REPLACE_FILE_URL}`,
    );
  }
  const generated = data.Deputados
    .flatMap((deputy) => deputy.DepGP ?? [])
    .reduce(
      (latest, { gpDtFim }) => gpDtFim && gpDtFim > latest ? gpDtFim : latest,
      "",
    );
  const age = (Date.parse(today) - Date.parse(generated)) / 86_400_000;
  if (!(age <= MAX_AGE_DAYS)) {
    throw new Error(
      `the file was last generated on ${
        generated || "an unknown day"
      }: ${REPLACE_FILE_URL}`,
    );
  }

  const names = new Map(
    (data.GruposParlamentares ?? []).map((group) => [group.sigla, group.nome]),
  );

  const sitting = data.Deputados.filter((deputy) =>
    (deputy.DepSituacao ?? []).some((situation) =>
      !situation.sioDtFim && SITTING.includes(situation.sioDes)
    )
  );
  return tally(
    sitting,
    (deputy) => latestGroup(deputy) ?? "",
    (deputy) => names.get(latestGroup(deputy) ?? "") ?? "no group",
  );
}

function latestGroup(deputy: Deputy): string | undefined {
  const memberships = [...(deputy.DepGP ?? [])].sort((a, b) =>
    a.gpDtInicio < b.gpDtInicio ? -1 : a.gpDtInicio > b.gpDtInicio ? 1 : 0
  );
  return memberships.at(-1)?.gpSigla;
}

export const parlamentoPt: Fetcher = {
  source: "parlamento-pt-opendata",
  groups: {
    PSD: "psd",
    CH: "ch",
    PS: "ps",
    IL: "il",
    L: "l",
    PCP: "pcp",
    "CDS-PP": "cds-pp",
    BE: "be",
    PAN: "pan",
    JPP: "jpp",
    // The deputies who belong to no group ("não inscritos").
    Ninsc: "ninsc",
  },
  async read() {
    // With curl: the server drops its connections without closing TLS, which
    // fetch takes for a failure more often than not.
    const file = parseJson(FILE_URL, await requestTextWithCurl(FILE_URL));
    const today = new Date().toISOString().slice(0, 10);
    return countDeputies(file as BaseInformation, today);
  },
};
