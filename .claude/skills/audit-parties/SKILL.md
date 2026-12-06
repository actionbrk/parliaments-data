---
name: audit-parties
description: Audits parliaments-data's links between parliamentary groups and parties (each group's parties, parties_source and comments) and every party's details (name, abbreviation, colour, Party Facts id, whether it still sits), against the parliaments' own records and Party Facts and Wikidata, then fixes what is out of date and validates. Use it whenever the user wants to check, audit, verify or refresh groups' parties or the parties in data/, asks whether they are still current, mentions a party renamed, merged, dissolved or split, a group formed or renamed, or an election or renewal that may have changed them, even without saying "audit". The daily fetch updates seat counts only; this covers what it does not.
argument-hint: "[country or country/chamber ...]"
---

# Audit groups' parties and the parties themselves

The daily fetch keeps every chamber's seat counts up to date, and nothing else. What it leaves alone drifts: groups gain and lose parties after elections and renewals, a group's name outlives the alliance that formed it, parties rename, merge and dissolve, Wikidata changes a colour, Party Facts gives the successor party a new id. This skill checks all of that against the parliaments' records and the web, fixes what is out of date, and reports the rest.

It matters beyond this repository. The Parliaments app mirrors `data/` every hour: a group's seats are counted for the parties it lists, together, so a wrong link skews every chart; a party removed here is deleted there; and the app joins its survey data (GPS 2019, PopuList, Wikipedia tags) to parties through `partyfacts_id`, so changing one changes what the app shows of that party.

## Scope

The arguments name countries (`fra`) or chambers (`fra/upper`); none means the whole repository. A whole audit is long: run the helpers on everything (they take seconds), then work country by country, and tell the user if you have to stop before the end, saying which countries are done.

## Ground rules

Read `CONTRIBUTING.md` first, in full: "Linking a group to its parties" holds the rules the links pass applies, and "Adding a chamber" the rules for a party's fields. Beyond them:

- **Never change an id**, of a party or a group. A renamed party or group keeps its id; only a new one gets a new id.
- **Leave what the fetch owns alone**: `seats`, `vacant`, `updated`, `source`, and the fetchers' group keys. A difference in seats you notice goes in the report, not in the data.
- **Evidence for every change**: an address where it can be checked, for the pull request. Prefer the parliament's own record, then the party's or group's own page, then a secondary source (Wikipedia is fine for links and party details, never for seats).
- **Comments are data.** A comment above a party or group explains a choice (why a party is listed, why a colour). Keep each one true: update the numbers and facts it states, and add one where the rules ask for it.
- **Some changes are the maintainer's call**, because of what they do downstream: changing a `partyfacts_id`, removing a party from `country.yaml`, and any link the records leave genuinely open. Do not make them: report them under "Needs a decision" with the evidence and the consequence.

## Procedure

### 1. Get the context

Note today's date. For each country in scope, look up what happened since the chamber files' `updated` dates and the last election you know of: elections, renewals (the French Senate renews half its seats every three years, in September), dissolutions, groups formed, dissolved or renamed, parties renamed or merged. A web search per country is enough. Records lag behind events, so this tells you which differences to expect and which records cannot settle a question yet.

### 2. Run the helpers

From the repository's root:

```sh
deno run --allow-read=. --allow-net --allow-env=LOG_STREAM,LOG_TOKENS \
  .claude/skills/audit-parties/scripts/parties.ts --flagged [scope...]

deno run --allow-read=. --allow-net --allow-run=curl,pdftotext --allow-env=LOG_STREAM,LOG_TOKENS \
  .claude/skills/audit-parties/scripts/members.ts --flagged [scope...]
```

Redirect their output to a scratch file when it is long. Drop `--flagged` to see every party or group, the unflagged ones included. Both validate `data/` first and stop if it has problems. `members.ts` needs `curl` for Spain's record, as the fetch does, and `pdftotext` (poppler-utils) for the French Senate's; without them it says so for that chamber and carries on.

- `parties.ts` compares each party with Party Facts (its entry, whether it ended, which datasets are linked to its id, marking those the app reads) and with Wikidata (names, short names, colour P465, dissolution, successor), and prints the comment above it.
- `members.ts` counts each group's sitting members by party, as the parliament's own record gives them, next to the parties the group lists, its `parties_source` and its comment. What "party" means differs by record (a membership, a funding declaration, an electoral list): the report says which, and `references/chambers.md` how to read it. For chambers it cannot read, it says so.

Every "⚑" is a lead, not a verdict: Wikidata may be the one out of date, an electoral list names an alliance, and a party a comment already explains is flagged all the same. Read `references/chambers.md` for each chamber in scope before judging its leads.

### 3. The links pass

For each group in scope, decide whether its `parties` are right, by CONTRIBUTING.md's rules:

- Every party listed has members in the group now. A listed party with no member is removed from the group, unless it sits there as such (the "Small parties" rule: the group bears its name, the parliament records it among the members' parties, or its members sit there by agreement), which its comment then says.
- No party that a sizeable share of the group belongs to is missing. Add it to the group, and to `country.yaml` if it is not there (see the parties pass for its fields).
- Groups of non-attached members, and groups no party makes up (France's LIOT, mixed groups), list `[]`, with a comment saying whose members they are.
- Read funding declarations and electoral lists as `references/chambers.md` says: an umbrella or a vehicle is not the party, and a list is often an alliance. Where the record does not settle it, look at the group's own page, the members' pages, the parties' pages, and say in the comment how you read them.
- `parties_source` still loads and still shows the link; replace it by a better one if there is one (the parliament's record first).
- The group's comment is still true: counts, names, who sits where.
- The group's `name` and `abbreviation` are still the parliament's, in the chamber's language. A renamed group keeps its id.

A group that appeared since the last audit gets the same treatment, from scratch. If a chamber was dissolved or has just been elected, leave its links alone until the new chamber's groups are constituted and recorded, and say so.

### 4. The parties pass

For each party in scope's `country.yaml`:

- **Name and abbreviation**: the party's current official name, in its own language, and the abbreviation it uses. Wikidata's official name (P1448) is often in capitals, and its labels are not always the official name: confirm a rename with the party's own site or the country's register of parties, then change `name` and `abbreviation` and keep the id. Add a comment giving the former name ("Formerly Centre démocrate humaniste (cdH).") when the party is still widely known by it.
- **Colour**: Wikidata's P465 of the party's own item, the preferred value when there are several (`parties.ts` reads the best rank only). If Wikidata gives the party a different colour, check that its item is the party's current one, not a predecessor's, then take Wikidata's; a glance at the party's logo or site guards against a mistaken edit there. If it gives several and none is preferred, keep ours when it is among them and say so. If it gives none, the party takes the colour of the group it alone makes up, and a comment says so.
- **Party Facts id**: the id should be the party's own entry. When Party Facts says the entry ended (a predecessor's id, as often after a rename) and lists one for the party now, report both under "Needs a decision", with the datasets the app reads through each id (from `parties.ts`), and change nothing: the maintainer weighs what the app gains and loses. A party with no id that Party Facts now lists gets the id, as CONTRIBUTING.md asks, when the entry is plainly the same party (its name, its founding year, the Wikipedia article it links); an alliance or a namesake is not, and a doubtful match goes under "Needs a decision".
- **Still sitting**: a party no group lists any more is reported under "Needs a decision" (removing it deletes it from the app), with what became of it.
- **New parties** that a group now needs: give them the fields CONTRIBUTING.md asks for (id from the abbreviation, in lowercase ASCII with hyphens; name; abbreviation; colour from Wikidata, or the group's with a comment; `partyfacts_id` if Party Facts lists the party).

### 5. Edit, then validate

Edit the YAML files by hand, changing as little as possible: keep the order, the quoting and the comments' style of the file. Then run:

```sh
deno task validate
```

and fix whatever it reports. If you touched anything under `scripts/` or `.claude/`, run `deno task check` too.

### 6. Report

Tell the user, in their language, what the audit found, in these sections (leave out an empty one):

- **Fixed**: each change, with its evidence.
- **Needs a decision**: each question, the evidence, the options and what each would do in the app.
- **Could not check**: what no record or source settled, and why (a record not yet published, a source down).
- **Confirmed**: one line per country on what was checked and found right, so that the next audit knows what this one covered.

If anything changed, commit it on a new branch (`audit-parties-<date>`, unless the session prescribes another), with a message saying what changed and where it was checked. Open a pull request only if the user asked for one when invoking the skill; otherwise offer to. Write the pull request in English, like the repository, with the same sections as the report and the evidence links.

## When a helper fails

The helpers read live sources, which change. If one fails (a source moved, a page's layout changed), report it under "Could not check" and look up that chamber by hand from `references/chambers.md`; if the fix is obvious (a new address on the same page), fix the helper too and say so in the report.
