# Where the seat counts come from

This page explains, chamber by chamber, how the seat counts in `data/` are obtained: which address is read, what the parliament publishes there, and how that becomes a number of seats per group. The terms each source is published under, and the credit it asks for, are in [`data/sources.yaml`](data/sources.yaml).

## How a reading works

23 of the 24 chambers are read by a program, every day at 06:17 UTC, by the [Fetch](.github/workflows/fetch.yml) workflow. For each chamber, a module in [`scripts/fetchers/`](scripts/fetchers/) sends one or a few HTTP requests to the parliament's open data, and gets back either:

- **the members who sit now**, each with their parliamentary group: one seat is counted per member, under that group. Most sources are of this kind;
- or **the number of seats of each group**, given as such: nothing is counted (France's National Assembly, the Dutch Senate, the UK's two Houses).

Each group is recognised by the code or the name the source gives it, which the fetcher maps to the group's id in the chamber file. Seats nobody was counted for are `vacant`: the chamber's size, written in its file, minus the seats counted. The House of Lords alone has no fixed size: it has as many seats as members, and none is ever vacant. Any change is proposed as a pull request, which a maintainer checks against the source before it is merged and published. A group the source names but the file doesn't list, or a reading that leaves suspiciously many seats vacant (or, for the Lords, changes their number by as much), stops the update until a person has looked: see [Updates](README.md#updates).

The Belgian Senate is the exception: it publishes no open data, and its website turns programs away. A person reads its numbers there and enters them by hand.

Only seat counts are read this way. The rest of the files (which parties a group is made of, names, colours, links to Wikipedia) is maintained by hand, each link between a group and its parties with its own source, in `parties_source`.

## At a glance

| Chamber                                                | Read from                                        | What it gives                      |
| ------------------------------------------------------ | ------------------------------------------------ | ---------------------------------- |
| [Austria · National Council](#austria)                 | the Parliament's open data API (JSON)            | its members                        |
| [Austria · Federal Council](#austria)                  | the same                                         | its members                        |
| [Belgium · Chamber of Representatives](#belgium)       | a web page (HTML)                                | its members                        |
| [Belgium · Senate](#belgium)                           | a web page, by hand                              | the seats of each group            |
| [Denmark · Folketing](#denmark)                        | the Folketing's OData API (JSON)                 | the groups' memberships            |
| [Finland · Parliament](#finland)                       | the Eduskunta's open data API (JSON)             | its members                        |
| [France · National Assembly](#france)                  | a dataset on data.gouv.fr (CSV)                  | the seats of each group            |
| [France · Senate](#france)                             | the Senate's API (JSON)                          | its members                        |
| [Germany · Bundestag](#germany)                        | the Bundestag's open data (XML in a ZIP archive) | every member since 1949            |
| [Iceland · Althing](#iceland)                          | the Althing's XML files                          | its members, one file each         |
| [Ireland · Dáil Éireann](#ireland)                     | the Oireachtas' open data API (JSON)             | every member of the current Dáil   |
| [Ireland · Seanad Éireann](#ireland)                   | the same                                         | every member of the current Seanad |
| [Italy · Chamber of Deputies](#italy)                  | a SPARQL endpoint                                | its members                        |
| [Italy · Senate of the Republic](#italy)               | a SPARQL endpoint                                | its members                        |
| [Netherlands · House of Representatives](#netherlands) | the Tweede Kamer's OData API (JSON)              | the holders of its seats           |
| [Netherlands · Senate](#netherlands)                   | a web page (HTML)                                | the seats of each group            |
| [Norway · Storting](#norway)                           | the Storting's open data (JSON)                  | its members                        |
| [Portugal · Assembly of the Republic](#portugal)       | the Assembly's open data (JSON)                  | every deputy of the legislature    |
| [Spain · Congress of Deputies](#spain)                 | the Congreso's open data (JSON)                  | its members                        |
| [Sweden · Riksdag](#sweden)                            | the Riksdag's open data API (JSON)               | its members                        |
| [Switzerland · National Council](#switzerland)         | the Federal Assembly's OData API (JSON)          | its members                        |
| [Switzerland · Council of States](#switzerland)        | the same                                         | its members                        |
| [United Kingdom · House of Commons](#united-kingdom)   | the UK Parliament's Members API (JSON)           | the seats of each party            |
| [United Kingdom · House of Lords](#united-kingdom)     | the same                                         | the seats of each party            |

## Austria

**National Council** ([`data/aut/lower.yaml`](data/aut/lower.yaml)) and **Federal Council** ([`data/aut/upper.yaml`](data/aut/upper.yaml)), read by [`parlament_at.ts`](scripts/fetchers/parlament_at.ts).

The Austrian Parliament's open data, dataset "Parlamentarier:innen ab 1918", through the API its documentation gives:

1. One `POST` request to `https://www.parlament.gv.at/Filter/api/filter/data/409?1=1&showAll=true&export=true`, with the body `{"ATTR_JSON.mandate_detail.gremium_name": ["Nationalrat"]}` (`["Bundesrat"]` for the Federal Council). It answers a JSON table: one row per person who has ever sat in that chamber, with the details of each of their mandates.
2. A person counts if one of their mandates in that chamber has no end date (`mandat_bis`). Their seat goes to the club (National Council) or Fraktion (Federal Council) of that mandate, given by a one-letter code (`fraktionscode`: `V`, `S`, `F`…), the same in both chambers.

Code `A` gathers the members of no club. In the Federal Council, that is where the Greens and NEOS sit: they hold too few seats there to form a Fraktion, which takes five. The API is read rather than the lists behind the website's member pages because only the API's results are published under CC BY 4.0.

## Belgium

Neither chamber has an open data service.

**Chamber of Representatives** ([`data/bel/lower.yaml`](data/bel/lower.yaml)), read by [`chambre_be.ts`](scripts/fetchers/chambre_be.ts).

One request to the page of the Chamber's website that lists its 150 members, ["Les 150 Députés"](https://www.lachambre.be/kvvcr/showpage.cfm?section=/depute&language=fr&cfm=/site/wwwcfm/depute/cvlist54.cfm), each with the name of their political group. One seat is counted per member, under that name. The members who belong to no group are listed as `INDEP`, or under their party (`DéFI`): they are counted together. To check a reading, the Chamber also publishes its political composition as a parliamentary document, "DOC 56 0003", a [PDF](https://www.lachambre.be/site/wwwcfm/flwb/lastpdf.cfm?lang=F&dossierID=3) it replaces whenever the composition changes.

**Senate** ([`data/bel/upper.yaml`](data/bel/upper.yaml)), entered by hand.

The Senate's [page on its composition](https://www.senate.be/www/?MIval=/WieIsWie/Samenstelling&LANG=fr) gives the number of senators of each political group as things stand ("situation actuelle"). The website answers programs with a check that only a browser passes, so a person reads the page and updates the file.

## Denmark

**Folketing** ([`data/dnk/unicameral.yaml`](data/dnk/unicameral.yaml)), read by [`folketinget.ts`](scripts/fetchers/folketinget.ts).

Folketingets Åbne Data (ODA), the Folketing's OData API at [`https://oda.ft.dk/api/`](https://oda.ft.dk/api/), records the parliamentary groups (Folketingsgruppe) of each session and who belongs to them, from when to when. Two queries, for the day of the reading in Copenhagen:

1. `Aktør`: the actors of type 4, parliamentary groups, current on that day (started on or before it, not ended before it). These are the groups of the current session.
2. `AktørAktør`: the links of role 15, "medlem" (member), current on that day, between a person and one of those groups.

Both are read page by page, as the API serves them. One seat is counted per person, in the group they joined last should two of their memberships overlap. A member on leave is replaced in the data by the substitute who holds the membership meanwhile, so the substitute is the one counted. ODA records each member outside the groups as a group of their own, all of them under the short name `UFG`: they are counted together.

## Finland

**Parliament (Eduskunta)** ([`data/fin/unicameral.yaml`](data/fin/unicameral.yaml)), read by [`eduskunta.ts`](scripts/fetchers/eduskunta.ts).

One request to the Eduskunta's [open data API](https://api.eduskunta.fi/): a [search](https://api.eduskunta.fi/api/v1/search?q=%7B%22category%22%3A%22kansanedustaja%22%2C%22expression%22%3A%7B%22property%22%3A%22edustajantoimenTila%22%2C%22stringValue%22%3A%22Nykyinen%22%7D%2C%22fields%22%3A%7B%22operation%22%3A%22include%22%2C%22list%22%3A%5B%22viimeisinEduskuntaryhma%22%5D%7D%2C%22maxResults%22%3A300%2C%22combinedSearch%22%3Afalse%7D) for the members of parliament in office (`edustajantoimenTila`: `Nykyinen`). It answers them in JSON, each with the parliamentary group they joined last (`viimeisinEduskuntaryhma`). One seat is counted per member, under the code their group's id begins with (`KOK01`, `SD01`, `R01`…), which stays the same when the group is renamed. A member whose latest membership has ended (`loppupvm`) belongs to no group.

This API replaces the one at `avoindata.eduskunta.fi`, which the Eduskunta says it will close in the autumn of 2027, and which refuses GitHub's machines.

## France

**National Assembly** ([`data/fra/lower.yaml`](data/fra/lower.yaml)), read by [`datan.ts`](scripts/fetchers/datan.ts).

Not read from the Assembly itself, but from a dataset Datan publishes on data.gouv.fr, ["Groupes politiques actifs de l'Assemblée nationale"](https://www.data.gouv.fr/datasets/groupes-politiques-actifs-de-lassemblee-nationale-informations-et-statistiques). One request downloads its CSV file, [`https://www.data.gouv.fr/api/1/datasets/r/4612d596-9a78-4ec6-b60c-ccc1ee11f8c0`](https://www.data.gouv.fr/api/1/datasets/r/4612d596-9a78-4ec6-b60c-ccc1ee11f8c0): one row per active group, with its name (`libelle`), its abbreviation (`libelleAbrev`: `RN`, `SOC`…) and its number of members (`effectif`). The seats are that number, as given. Groups are recognised by their abbreviation.

**Senate** ([`data/fra/upper.yaml`](data/fra/upper.yaml)), read by [`senat.ts`](scripts/fetchers/senat.ts).

One request to the Senate's public API: [`https://www.senat.fr/api-senat/senateurs.json`](https://www.senat.fr/api-senat/senateurs.json). It answers a JSON list of every sitting senator, each with their political group (`groupe.code`, `groupe.libelle`). One seat is counted per senator, under the group's code, which outlives the group's renames: the Les Républicains group is still `UMP` there.

## Germany

**Bundestag** ([`data/deu/lower.yaml`](data/deu/lower.yaml)), read by [`bundestag.ts`](scripts/fetchers/bundestag.ts).

The Bundestag's open data includes the master data of every member since 1949, "MdB-Stammdaten": an XML file in a ZIP archive whose address changes with each version.

1. The [open data page](https://www.bundestag.de/services/opendata) is read for its link to `MdB-Stammdaten.zip`.
2. The archive is downloaded, and its XML file extracted.
3. The latest legislature is the highest number (`WP`) in the file. A member counts if their mandate in it has no end date (`MDBWP_BIS`). Their seat goes to the Fraktion or Gruppe they belong to with no end date, by its full name; members in none are counted as `Fraktionslos`.

The Bundestag publishes a new version of the file from time to time, not daily: a change in the chamber can take a while to show here.

## Iceland

**Althing** ([`data/isl/unicameral.yaml`](data/isl/unicameral.yaml)), read by [`althingi.ts`](scripts/fetchers/althingi.ts).

The Althing publishes XML files, updated about once a day, under [`https://www.althingi.is/altext/xml/`](https://www.althingi.is/altext/xml/):

1. The [seating plan](https://www.althingi.is/altext/xml/saetaskipan/) as it stands (sætaskipan): the members who sit now, substitutes sitting in place of a member included.
2. For each of them, their record (`thingmenn/thingmadur/?nr=<id>`), which gives the parliamentary group (þingflokkur) of their current seat, by its short code (`S`, `Sf`, `U`…).

That is one request per member, about 64 in all. They go one at a time, a second apart, since the Althing's server refuses bursts of requests (HTTP 429). One seat is counted per member, under their group's code; `U` stands for the members of no group (utan þingflokka). These codes are not the list letters the chamber file's ids follow: the Althing's `S` is the Independence Party (D), its `Sf` the Social Democratic Alliance (S).

## Ireland

**Dáil Éireann** ([`data/irl/lower.yaml`](data/irl/lower.yaml)) and **Seanad Éireann** ([`data/irl/upper.yaml`](data/irl/upper.yaml)), read by [`oireachtas.ts`](scripts/fetchers/oireachtas.ts).

The open data API of the Houses of the Oireachtas, at [`https://api.oireachtas.ie/`](https://api.oireachtas.ie/). Two requests per chamber:

1. `houses`, for every [Dáil](https://api.oireachtas.ie/v1/houses?chamber=dail&limit=1000) or [Seanad](https://api.oireachtas.ie/v1/houses?chamber=seanad&limit=1000) there has been, with its first and last days. The current one is the last to have begun (the 34th Dáil, the 27th Seanad), so nothing needs changing after an election. Once it is dissolved, the reading fails and says so, until the next one is listed.
2. `members`, for everyone who has sat in that [Dáil](https://api.oireachtas.ie/v1/members?chamber=dail&house_no=34&limit=1000) or [Seanad](https://api.oireachtas.ie/v1/members?chamber=seanad&house_no=27&limit=1000), those who have left included, each with the parties they have belonged to meanwhile, and from when to when.

One seat is counted per member whose membership of the House has no end date, under the party they belong to without an end date either, by its code (`Fianna_Fáil`, `Sinn_Féin`…; `Independent` for the members of no party). In the Dáil, members too few to form a group of their own also join technical groups, to share speaking time: the API doesn't give those, and their members are counted under their party.

## Italy

**Chamber of Deputies** ([`data/ita/lower.yaml`](data/ita/lower.yaml)), read by [`camera.ts`](scripts/fetchers/camera.ts).

The Chamber's linked open data, queried through its SPARQL endpoint, [`https://dati.camera.it/sparql`](https://dati.camera.it/sparql). One query asks for the deputies whose mandate has no end date and whose membership of a parliamentary group has none either, with the group's abbreviation (`FDI`, `LEGA`, `MISTO`…). One seat is counted per deputy, under that abbreviation. The query names no legislature, since the mandates of past ones all have an end date: it needs no change after an election.

<details>
<summary>The query</summary>

```sparql
PREFIX ocd: <http://dati.camera.it/ocd/>
PREFIX dcterms: <http://purl.org/dc/terms/>
SELECT DISTINCT ?deputy ?code
WHERE {
  ?deputy a ocd:deputato ; ocd:rif_mandatoCamera ?mandate ; ocd:aderisce ?membership .
  FILTER NOT EXISTS { ?mandate ocd:endDate ?mandateEnd }
  ?membership ocd:rif_gruppoParlamentare ?group .
  FILTER NOT EXISTS { ?membership ocd:endDate ?membershipEnd }
  ?group dcterms:alternative ?code .
}
```

</details>

**Senate of the Republic** ([`data/ita/upper.yaml`](data/ita/upper.yaml)), read by [`senato.ts`](scripts/fetchers/senato.ts).

The same for the Senate, through its SPARQL endpoint, [`https://dati.senato.it/sparql`](https://dati.senato.it/sparql): the senators, those for life included, whose mandate has no end date, with their membership of a group in the same legislature, which has none either, and the group's current short name. One seat is counted per senator. Groups are recognised by the number that ends their address (`http://dati.senato.it/gruppo/85`), which a group keeps when it is renamed.

<details>
<summary>The query</summary>

```sparql
PREFIX ocd: <http://dati.camera.it/ocd/>
PREFIX osr: <http://dati.senato.it/osr/>
SELECT DISTINCT ?senator ?group ?name
WHERE {
  ?senator a osr:Senatore ; ocd:aderisce ?membership ; osr:mandato ?mandate .
  ?mandate osr:legislatura ?term .
  FILTER NOT EXISTS { ?mandate osr:fine ?x }
  ?membership a ocd:adesioneGruppo ; osr:legislatura ?term ; osr:gruppo ?group .
  FILTER NOT EXISTS { ?membership osr:fine ?y }
  ?group osr:denominazione ?title .
  ?title osr:titoloBreve ?name .
  FILTER NOT EXISTS { ?title osr:fine ?z }
}
```

</details>

## Netherlands

**House of Representatives** ([`data/nld/lower.yaml`](data/nld/lower.yaml)), read by [`tweedekamer.ts`](scripts/fetchers/tweedekamer.ts).

The Tweede Kamer's Open Data Portaal, its OData API at [`https://gegevensmagazijn.tweedekamer.nl/OData/v4/2.0/`](https://gegevensmagazijn.tweedekamer.nl/OData/v4/2.0/). Two queries:

1. [`Fractie`](https://gegevensmagazijn.tweedekamer.nl/OData/v4/2.0/Fractie?$filter=Verwijderd%20eq%20false%20and%20DatumInactief%20eq%20null&$select=Id,Afkorting,NaamNL): the active factions, those not deleted and with no date of inactivity (`DatumInactief`).
2. [`FractieZetelPersoon`](https://gegevensmagazijn.tweedekamer.nl/OData/v4/2.0/FractieZetelPersoon?$filter=Verwijderd%20eq%20false%20and%20TotEnMet%20eq%20null&$select=Id&$expand=FractieZetel($select=Fractie_Id)): the people who hold a faction's seat now, those not deleted and with no end date (`TotEnMet`), each with the faction of their seat.

One seat is counted per holder, under the faction's short name (`Afkorting`: `D66`, `ChristenUnie`, `Groep Markuszower`…).

**Senate** ([`data/nld/upper.yaml`](data/nld/upper.yaml)), read by [`eerstekamer.ts`](scripts/fetchers/eerstekamer.ts).

The Eerste Kamer has no open data service. Its [page of factions](https://www.eerstekamer.nl/fracties) gives each one's number of seats in the text of its link ("PRO (14 zetels)"): the page is downloaded and those numbers read, as given. Factions are recognised by the address they link to (`/fractie/<name>`), which they keep when their short name changes. The Eerste Kamer's terms ask for the address read and the date of extraction on any reuse: they are the source's `url` and the chamber file's `updated`.

## Norway

**Storting** ([`data/nor/unicameral.yaml`](data/nor/unicameral.yaml)), read by [`stortinget.ts`](scripts/fetchers/stortinget.ts).

One request to the Storting's open data: [`https://data.stortinget.no/eksport/dagensrepresentanter?format=json`](https://data.stortinget.no/eksport/dagensrepresentanter?format=json), the representatives who sit today, those elected and the substitutes sitting in place of one on leave or in the government. One seat is counted per representative, under their party (`parti.id`: `A`, `FrP`…), whose representatives make up its group in the Storting.

## Portugal

**Assembly of the Republic** ([`data/prt/unicameral.yaml`](data/prt/unicameral.yaml)), read by [`parlamento_pt.ts`](scripts/fetchers/parlamento_pt.ts).

The Assembly's open data publishes, for each legislature, a file of "Informação Base" listing every deputy who has sat in it, substitutes included, with their situation and their groups over time. One request downloads the current legislature's JSON file from the Assembly's file server, `app.parlamento.pt`.

The file's address carries an encrypted token: it can't be worked out, but it stays the same while the file is updated. It is written in the fetcher (`FILE_URL`), where a person replaces it at each new legislature, since the website that links to it, `www.parlamento.pt`, refuses GitHub's machines. The new address is found from the [list of legislatures](https://www.parlamento.pt/Cidadania/Paginas/DAInformacaoBase.aspx), newest first: the page of the first one ("XVII Legislatura", say) links to its JSON file (`InformacaoBase…_json.txt`). Until then, the reading fails and says so: the file gives the day its legislature ended, and one that has not been updated for 60 days is refused too.

A deputy counts if they sit now: they have a situation with no end date that is `Efetivo`, `Efetivo Temporário` or `Efetivo Definitivo`. Substitutes who don't sit and suspended deputies don't count. A deputy's seat goes to the group they joined last, by its abbreviation (`PSD`, `CH`, `PS`…): the end dates of group memberships are no guide, as the file sets them all to the day it was generated.

## Spain

**Congress of Deputies** ([`data/esp/lower.yaml`](data/esp/lower.yaml)), read by [`congreso.ts`](scripts/fetchers/congreso.ts).

The Congreso's open data portal exports its active deputies every day, at 05:00 UTC, under a name that includes the time of the export (`DiputadosActivos__20260811050007.json`):

1. The [portal's page on deputies](https://www.congreso.es/es/opendata/diputados) is read for its link to the current JSON export.
2. The export: every active deputy, each with the full name of their parliamentary group (`GRUPOPARLAMENTARIO`).

One seat is counted per deputy, under their group's name. congreso.es sits behind a bot protection that refuses most programs: both requests are made with `curl`, with the headers a browser sends when it opens a page.

## Sweden

**Riksdag** ([`data/swe/unicameral.yaml`](data/swe/unicameral.yaml)), read by [`riksdagen.ts`](scripts/fetchers/riksdagen.ts).

One request to the Riksdag's open data API: [`https://data.riksdagen.se/personlista/?utformat=json`](https://data.riksdagen.se/personlista/?utformat=json), its list of members, which by default gives those who serve now, substitutes serving in place of a member on leave, of a minister or of the Speaker included. One seat is counted per member, under their party (`parti`: `S`, `M`, `SD`…), whose members make up its group in the Riksdag.

## Switzerland

**National Council** ([`data/che/lower.yaml`](data/che/lower.yaml)) and **Council of States** ([`data/che/upper.yaml`](data/che/upper.yaml)), read by [`parlament_ch.ts`](scripts/fetchers/parlament_ch.ts).

One request to the Federal Assembly's OData API, `MemberCouncil`, for the active members of one council: [the National Council's](https://ws.parlament.ch/odata.svc/MemberCouncil?$filter=Active%20eq%20true%20and%20Language%20eq%20'FR'%20and%20Council%20eq%201&$format=json&$select=ID,ParlGroupAbbreviation,ParlGroupName) (council 1), [the Council of States'](https://ws.parlament.ch/odata.svc/MemberCouncil?$filter=Active%20eq%20true%20and%20Language%20eq%20'FR'%20and%20Council%20eq%202&$format=json&$select=ID,ParlGroupAbbreviation,ParlGroupName) (council 2). One seat is counted per member, under their parliamentary group's code (`ParlGroupAbbreviation`: `V`, `S`, `RL`, `M-E` for the Centre group…; `FRAKTIONSLOS` for members of no group). A group spans both councils; each chamber file counts its members in that council alone.

## United Kingdom

**House of Commons** ([`data/gbr/lower.yaml`](data/gbr/lower.yaml)) and **House of Lords** ([`data/gbr/upper.yaml`](data/gbr/upper.yaml)), read by [`parliament_uk.ts`](scripts/fetchers/parliament_uk.ts).

One request to the UK Parliament's [Members API](https://members-api.parliament.uk/), for its "State of the Parties" on the day of the reading: `https://members-api.parliament.uk/api/Parties/StateOfTheParties/1/<YYYY-MM-DD>` for the Commons ([24 December 2026](https://members-api.parliament.uk/api/Parties/StateOfTheParties/1/2026-12-24)), `2` in the place of `1` for the Lords ([the same day](https://members-api.parliament.uk/api/Parties/StateOfTheParties/2/2026-12-24)). It answers the number of members of each party (`total`), as given. Parties are recognised by their number (`party.id`: 15 for Labour, 4 for the Conservatives…). What is no party has one too: the independents (8) and the Speaker (47) in the Commons; the Crossbenchers (6), the bishops (3), the non-affiliated members (49) and the Lord Speaker (283) in the Lords.

- Labour's number includes the MPs who sit as Labour (Co-op), and Sinn Féin's its MPs, who don't take their seats.
- The Lords' numbers leave out the members who are on leave of absence, disqualified or suspended. The House has no fixed number of seats: its size here is the total of those numbers.
- The Lords who sit on their own as independents of some party (`Conservative Independent`) are counted with the non-affiliated members, to whom the House's own total doesn't add them.
