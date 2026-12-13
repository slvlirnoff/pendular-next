# Probe 1: one turn each, Wed 9 Dec 2026 10:00 (12 Dec, cloud container)

Start state `open-round-2027`, recorded data only (no live Paths), Chromium via `browser-server.mjs`.
Actors ran as Claude Code subagents (about 38k tokens of harness prompt each, which the real run
will not carry: it uses `claude -p --system-prompt actor-rules.md --setting-sources "" --strict-mcp-config`).

| Actor | Model | Browser actions | Real time | Page text read | Outcome |
|---|---|---|---|---|---|
| Claire (mobility) | Opus 5.5 | 37 calls (53 logged) | 125 s | 748k chars | 5 dashboard items done, rest left for the afternoon |
| Martin (HR) | Sonnet 5.5 | 7 (9 logged) | 23 s | 66k chars | leaver set, 2027 request closed |
| Marc (fleet) | Sonnet 5.5 | 8 | 22 s | 81k chars | damage recorded, car kept bookable |
| Ines (employee, phone) | Opus 5.5 | 7 (9 logged) | 28 s | 25k chars | 2027 request found, Friday released |

Desk pages are heavy: Claire's dashboard tree is 24k chars (cut there), about 14k chars a page on average.
Employee pages are about 2.7k chars. The desk sidebar repeats on every look.

Findings the four turns raised (to check, not yet triaged):
- Address ask from the desk gets 5 working days (16 Dec) while the 2027 round runs 15 Dec: no warning.
- Confirmations with a double full stop and no year: "dernier jour le 31 déc..", "échéance 16 déc..".
- Upheld appeal message repeats itself ("Accordé sur recours … Le bureau a écrit : Accordé sur recours : …").
- Grant ids that read like internals: "G-R-01026-appeal", "G-R-W0001".
- Two separate days shown as a range: "11 déc. – 14 déc.".
- Medical request made for a person offers only "save, decide later": one more screen to grant it.
- The desk's motif does not appear in the "Anne will read" preview, nor the accessible space.
- Damage report: no field for who reported it or a photo; the line says "Saisi par le bureau".
- Employee release calendar: the counter changes before the day is confirmed.
- Ines (80 %, off Wednesdays) sees future Wednesdays as "my space"; Today on her day off shows a PT trip.
- Once, the Dashboard menu link did not leave a request page.
