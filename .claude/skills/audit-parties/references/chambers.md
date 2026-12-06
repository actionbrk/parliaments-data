# Each chamber's record of its members' parties

What `scripts/members.ts` reads for each chamber, what "party" means in that record, its traps, and where to look when it does not settle a question. Chambers it does not read have their own section too.

## Contents

- [Traps common to every record](#traps-common-to-every-record)
- [aut/lower, aut/upper](#autlower-autupper)
- [bel/lower, bel/upper](#bellower-belupper)
- [che/lower, che/upper](#chelower-cheupper)
- [deu/lower](#deulower)
- [esp/lower](#esplower)
- [fra/lower](#fralower)
- [fra/upper](#fraupper)
- [ita/lower](#italower)
- [ita/upper](#itaupper)
- [nld/lower, nld/upper](#nldlower-nldupper)
- [prt/unicameral](#prtunicameral)
- [A chamber not listed here](#a-chamber-not-listed-here)

## Traps common to every record

- **An electoral list is not a party.** Lists are often alliances (Italy's _Alleanza Verdi e Sinistra_ is two parties), and members leave the party they were elected for. A list says what a member was elected on, not what they belong to now: confirm with the member's or the group's page.
- **A funding declaration is not always the party** (France): members attach to umbrellas that do not tell their parties apart, to vehicles that gather small parties, or to another party for convenience. CONTRIBUTING.md asks to read them alongside what the group says of itself, and to say in a comment how they were read.
- **A group's name outlives its alliance**: _Lega Salvini Premier - Partito Sardo d'Azione_ has no member of the Partito Sardo d'Azione.
- **Records lag behind events.** After an election or a renewal, groups get their seats first and their members' parties weeks or months later. Do not remove a link because a record does not show it yet: report it under "Could not check".
- **A dissolved chamber.** Once a chamber is dissolved for an election, its record may list only the members who stay in office until the new one meets (Spain's _Diputación Permanente_): `members.ts` warns when a record lists far fewer members than the seats filled. Leave the chamber's links alone until the new chamber's groups are constituted, and say so.
- **Counts that differ by one or two** from the chamber file come from records updated at different times (a member who left a group yesterday). They are no reason to change the links; seats are the fetch's business.

## aut/lower, aut/upper

Read by `members.ts`: the Parliament's open-data API (the one `scripts/fetchers/parlament_at.ts` reads), each sitting member's Klub (Nationalrat) or Fraktion (Bundesrat) and **Wahlpartei**, the party list they were elected on.

- Klubs and Fraktionen are the parties' own, one party each. A member who leaves the Klub keeps the Wahlpartei they were elected on, and sits _ohne Klubzugehörigkeit_ (group `ok`, which lists no party).
- In the Bundesrat a Fraktion needs five members: the Greens and NEOS, too few, sit _ohne Fraktionszugehörigkeit_ (group `of`, `[]`). `members.ts` then flags the Greens as most of that group: that is expected, not a reason to list them.
- Where else: each member's page on parlament.gv.at gives their party and Klub.

## bel/lower, bel/upper

Not read by `members.ts`: the chambers are kept by hand (sources `chambre-be`, `senate-be`).

- Groups are the parties' own, one party each, except the joint Ecolo-Groen group (both listed). Members of no group (DéFI, independents) list `[]`.
- Check each group against the Chamber's composition (the PDF its `parties_source` gives) and the Senate's composition page (_Samenstelling_). A group renamed with its party (Open Vld became Anders) keeps its id.
- Belgian parties rename often: the parties pass matters more here than the links.

## che/lower, che/upper

Read by `members.ts`: the Federal Assembly's OData service, each sitting member's group and **party** (`PartyName`, `PartyAbbreviation`), in French. This is the record CONTRIBUTING.md's "Small parties" rule has in mind: the Assembly records each member's party.

- Small parties sitting with a group through a member or two are listed when the Assembly records them so (Lega, MCG and the UDF in the UDC group; the PEV in the Centre group).
- A member's party may be a cantonal party under another name: _Alternative - die Grünen Zug_ sits for the Greens (the Verts group's comment says so); _Parti libéral démocrate (PLD)_ is the French name of Basel's Liberal-Demokratische Partei (`ldp`), so `members.ts` does not match it and flags `ldp` as missing.
- Non-attached members (`ni`) list `[]`, even when they are of a party that has a group.

## deu/lower

Read by `members.ts`: the Bundestag's master data (MdB-Stammdaten), each sitting member's Fraktion and party (`PARTEI_KURZ`; `Plos` is _parteilos_, no party).

- The CDU/CSU Fraktion is two parties; both are listed.
- _Fraktionslos_ members list `[]`, whatever their party (the SSW's member sits there).

## esp/lower

Read by `members.ts`: the Congreso's export of its active deputies (as `scripts/fetchers/congreso.ts` reads it, with curl), each deputy's group and **formación electoral**, the list they were elected on.

- Regional federations stand under their own names (PSC-PSOE, PSE-EE (PSOE)): they are the PSOE's.
- SUMAR was an electoral alliance: some of its parties sit in its group, others (Podemos) left for the Grupo Mixto. Lists show where deputies came from, not where they sit now; the Mixto's comment says whose members it holds.
- When the Cortes are dissolved, the export lists only the members of the _Diputación Permanente_: see the common traps.
- Where else: each group's page and each deputy's page on congreso.es.

## fra/lower

Read by `members.ts`: the Assemblée nationale's open data (AMO10: sitting deputies, their mandates and the bodies these refer to), each deputy's group and **party of attachment for public funding** (_rattachement financier_, PARPOL), declared once a year.

- _Ensemble ! (majorité présidentielle)_ is an umbrella that Renaissance and the MoDem share and that does not tell them apart: read the group, not the declaration (EPR is Renaissance's group, Les Démocrates the MoDem's). The groups' comments say so.
- _Régions et peuples solidaires_ is a vehicle for regionalist and overseas parties, many of LIOT's members among them; _Union des démocrates européens, centristes et indépendants_ is the UDI's. Neither is a party of the group by itself.
- Members attach to a party for convenience: in Écologiste et Social, those attached to the PCF are L'Après's and François Ruffin, not communists (its comment says so).
- The chamber's seats come from Datan, the parties from the Assemblée: group counts may differ by a member or two.
- Where else: the deputy's page on assemblee-nationale.fr; the group's own site.

## fra/upper

Read by `members.ts`: the Sénat's **list of declarations of party attachment**, a PDF its Bureau approves each December ("Liste au 30 novembre <year>"), linked from the declarations page (`parties_source` of most groups). `members.ts` reads it with `pdftotext` (poppler-utils; if it is missing, read the PDF by hand) and matches it by name to the senators sitting now, from the Sénat's API, which gives their current group.

- Senators elected since the list (the Senate renews half its seats every three years, in September) are not on it: `members.ts` shows them as "not on the list". Until the next December list, look them up on their group's page, the party's page or the press, and say in the comment what the list does not cover yet.
- The same umbrellas and vehicles as in the Assemblée: _Ensemble !_, _Régions et peuples solidaires_, the UDI's _Union des démocrates européens, centristes et indépendants_.
- The RDSE's members attach to no radical party for funding: its comment says how its parties were read, from another source.
- `members.ts` warns if rows of the PDF could not be read cleanly; check those rows in the PDF.

## ita/lower

Read by `members.ts`: the Camera's SPARQL endpoint (as `scripts/fetchers/camera.ts` reads it), each deputy's group and the **list** of their election, which a deputy elected in a single-member constituency does not have.

- Lists are alliances or joint lists (_Azione - Italia Viva - Calenda_ was both parties; _Alleanza Verdi e Sinistra_ is Sinistra Italiana and Europa Verde), and many deputies changed group since 2022. Use the list only as a hint.
- The Gruppo misto is made of political components (_componenti politiche_). They, and each deputy's current party, are on the Camera's website: its page of parliamentary groups (`parties_source`) and each deputy's page.

## ita/upper

Not read by `members.ts`: the Senato's SPARQL endpoint gives each senator's group, not their party.

- Each group's page on senato.it (the `parties_source` of each group) lists its members; the Gruppo misto's page lists its components.
- The Lega group keeps the Partito Sardo d'Azione in its name, and the Autonomie group the PATT, without a member of either: their comments say so. Senators for life sit in groups without being any party's.

## nld/lower, nld/upper

Not read by `members.ts`: in both chambers a _fractie_ is a party's, one party each, and the groups mirror the fracties the chambers list (`parties_source`).

- Members who leave a fractie form one of their own, named after themselves (Lid Keijzer, Fractie-Beukering) or after their leader (the PVV's dissidents): check whether it has become a party (its site, the Kiesraad's register of party names) before linking it to one, and list `[]` while it has not.
- A fractie of two parties elected on a joint list lists both, as Belgium's Ecolo-Groen does; once they merge, the merged party alone. Check after each election.

## prt/unicameral

Not read by `members.ts`: the Assembleia's open data gives each deputy's parliamentary group, not their party.

- Groups are the parties' own: a coalition's parties form their own groups (the PSD and the CDS-PP sit apart, though elected on one list). Deputies who leave their party sit as _não inscritos_, which list `[]`.
- Check each group's name against the Assembleia's page of parliamentary groups (`parties_source`).

## A chamber not listed here

Find where the parliament records its members' parties (an open-data portal, the members' pages, a register of declarations), add a section here, and, if a program can read it, a reader to `scripts/members.ts` built on the chamber's fetcher.
