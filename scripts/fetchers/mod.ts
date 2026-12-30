/**
 * The chambers read automatically, each under the path of its file in data/
 * without the extension ("fra/upper" for data/fra/upper.yaml).
 *
 * The modules are named after the source they read (its id in
 * data/sources.yaml), since one source can serve several chambers.
 */
import { althingi } from "./althingi.ts";
import { bundestag } from "./bundestag.ts";
import { camera } from "./camera.ts";
import { chambreBe } from "./chambre_be.ts";
import { congreso } from "./congreso.ts";
import { datan } from "./datan.ts";
import { eduskunta } from "./eduskunta.ts";
import { eerstekamer } from "./eerstekamer.ts";
import type { Fetcher } from "./fetcher.ts";
import { folketinget } from "./folketinget.ts";
import { oireachtas } from "./oireachtas.ts";
import { parlamentAt } from "./parlament_at.ts";
import { parlamentCh } from "./parlament_ch.ts";
import { parlamentoPt } from "./parlamento_pt.ts";
import { parliamentUk } from "./parliament_uk.ts";
import { riksdagen } from "./riksdagen.ts";
import { senat } from "./senat.ts";
import { senato } from "./senato.ts";
import { stortinget } from "./stortinget.ts";
import { tweedekamer } from "./tweedekamer.ts";

export type { Fetcher, SourceGroup } from "./fetcher.ts";

export const FETCHERS: Readonly<Record<string, Fetcher>> = {
  "aut/lower": parlamentAt("NR"),
  "aut/upper": parlamentAt("BR"),
  "bel/lower": chambreBe,
  "che/lower": parlamentCh(1),
  "che/upper": parlamentCh(2),
  "deu/lower": bundestag,
  "dnk/unicameral": folketinget,
  "esp/lower": congreso,
  "fin/unicameral": eduskunta,
  "fra/lower": datan,
  "fra/upper": senat,
  "gbr/lower": parliamentUk(1),
  "gbr/upper": parliamentUk(2),
  "irl/lower": oireachtas("dail"),
  "irl/upper": oireachtas("seanad"),
  "isl/unicameral": althingi,
  "ita/lower": camera,
  "ita/upper": senato,
  "nld/lower": tweedekamer,
  "nld/upper": eerstekamer,
  "nor/unicameral": stortinget,
  "prt/unicameral": parlamentoPt,
  "swe/unicameral": riksdagen,
};
