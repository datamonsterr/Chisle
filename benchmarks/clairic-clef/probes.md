# API probes (2026-12-01, live Workers AI)

Input: `probe-jest-log.txt` (synthetic jest log, 339 lines, 13.5k chars, one failure at line 149;
a second failure was spliced in for the list probe). Task context sent: "the date parsing utility
returns wrong day for Feb 29 in leap years; fix it so the test suite passes. Agent just ran: npx jest".

| probe | model | latency | input tokens | result |
|---|---|---|---|---|
| `list` of integer line numbers (max 40) | clairic | 36.5 s | 267,374 | [149,151,152,154,155,155,157,...], confidence 6e-9 |
| same | clairic-flash | 69.5 s | 339,831 | [149 x 41], confidence 0 |
| 2 `text` fields: failure excerpt, summary | clairic | 6.2 s | 21,253 (146 passes) | exact spans, conf 0.81 / 0.93, p_null ≤ 1e-4 |
| `list` of text excerpts (max 6) + summary, 2 failures | clairic | 10.9 s | 56,617 | 1 of 2 failures found (conf 0.59) |
| same | clairic-flash | 4.9 s | 56,162 | 0 excerpts |
| 38 `noul` questions, one per 9-line block | clef-flash | 0.5 s | 11,034 | failing blocks b16 0.27, b17 0.96; header 0.61 |
| same | clef | 1.45 s | 11,034 | b16 0.96, b17 0.96, b18 0.25, all others ≤ 0.14 |
| one `choice` over 38 blocks | clef-flash | 0.4 s | 7,958 | B17 0.76, B16 0.07 |
| same | clef | 1.1 s | 7,958 | B17 0.83, B16 0.12 |

Conclusions used in the design: Clairic `text` fields for spans, never lists for recall;
full Clef (not flash) for per-block relevance; rule-kept error lines are always unioned in.
