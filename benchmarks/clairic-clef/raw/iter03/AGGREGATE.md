### Per arm

| arm | runs | pass | pass rate | invalid | flaky | cost median | min-max | total | cost/task | in tok | out tok | cache read | cache write | Workers AI | model calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C | 24 | 22 | 92% | 0 | 1 | $0.1618 | $0.1163-$0.2658 | $3.9983 | $0.1817 | 12 | 2123 | 177335 | 29628 | $0.0088 | ok 2 |

### Per arm x task

| arm / task | runs | pass | pass rate | invalid | flaky | cost median | min-max | total | cost/task | in tok | out tok | cache read | cache write | Workers AI | model calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C / diag-bisect-click-fish | 3 | 3 | 100% | 0 | 0 | $0.1379 | $0.1376-$0.1522 | $0.4277 | $0.1426 | 10 | 1188 | 141518 | 28066 | $0.0000 | - |
| C / diag-rootcause-dayjs-utcoffset | 3 | 3 | 100% | 0 | 0 | $0.1196 | $0.1168-$0.1229 | $0.3593 | $0.1198 | 6 | 650 | 56880 | 26839 | $0.0000 | - |
| C / js-dayjs-updatelocale | 3 | 3 | 100% | 0 | 0 | $0.1168 | $0.1163-$0.1537 | $0.3869 | $0.1290 | 6 | 762 | 53123 | 25976 | $0.0000 | - |
| C / plan-indexmap-is-sorted | 3 | 3 | 100% | 0 | 0 | $0.1726 | $0.1711-$0.1889 | $0.5326 | $0.1775 | 8 | 3082 | 110700 | 32683 | $0.0000 | - |
| C / py-click-runner-eof | 3 | 3 | 100% | 0 | 0 | $0.1635 | $0.1611-$0.1636 | $0.4881 | $0.1627 | 16 | 1992 | 252877 | 29079 | $0.0000 | - |
| C / py-click-show-envvar | 3 | 3 | 100% | 0 | 0 | $0.1615 | $0.1555-$0.1620 | $0.4790 | $0.1597 | 12 | 2032 | 178433 | 29963 | $0.0000 | - |
| C / rs-serde-json-wtf8 | 3 | 1 | 33% | 0 | 0 | $0.1873 | $0.1741-$0.2058 | $0.5672 | $0.5672 | 14 | 3378 | 215013 | 32992 | $0.0000 | - |
| C / ts-remeda-funnel-pending | 3 | 3 | 100% | 0 | 1 | $0.2525 | $0.2392-$0.2658 | $0.7575 | $0.2525 | 16 | 3814 | 336860 | 45571 | $0.0088 | ok 2 |

pass = hidden tests and suite pass and run not invalid. cost/task = total cost of all runs (failed and invalid included) / passed runs. tokens are medians per run.

### Cost breakdown per arm

| arm | runs | input $ (%) | cache write $ (%) | cache read $ (%) | output $ (%) | other models $ (%) | LLM total | median LLM/run | thinking tok (med) | WAI clef | WAI clef-flash | WAI clairic | WAI clairic-flash | WAI total | total LLM+WAI |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C | 24 | $0.0005 (0%) | $3.0338 (76%) | $0.4219 (11%) | $0.5332 (13%) | $0.0000 (0%) | $3.9895 | $0.1575 | 216 | $0.0032 | $0.0000 | $0.0057 | $0.0000 | $0.0088 | $3.9983 |

### Cost breakdown per arm x task

| arm / task | runs | input $ (%) | cache write $ (%) | cache read $ (%) | output $ (%) | other models $ (%) | LLM total | median LLM/run | thinking tok (med) | WAI clef | WAI clef-flash | WAI clairic | WAI clairic-flash | WAI total | total LLM+WAI |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C / diag-bisect-click-fish | 3 | $0.0001 (0%) | $0.3400 (79%) | $0.0495 (12%) | $0.0381 (9%) | $0.0000 (0%) | $0.4277 | $0.1383 | 204 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4277 |
| C / diag-rootcause-dayjs-utcoffset | 3 | $0.0000 (0%) | $0.3232 (90%) | $0.0179 (5%) | $0.0182 (5%) | $0.0000 (0%) | $0.3593 | $0.1196 | 66 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.3593 |
| C / js-dayjs-updatelocale | 3 | $0.0001 (0%) | $0.3185 (82%) | $0.0313 (8%) | $0.0370 (10%) | $0.0000 (0%) | $0.3869 | $0.1168 | 79 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.3869 |
| C / plan-indexmap-is-sorted | 3 | $0.0001 (0%) | $0.4010 (75%) | $0.0369 (7%) | $0.0946 (18%) | $0.0000 (0%) | $0.5326 | $0.1726 | 290 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.5326 |
| C / py-click-runner-eof | 3 | $0.0001 (0%) | $0.3497 (72%) | $0.0759 (16%) | $0.0625 (13%) | $0.0000 (0%) | $0.4881 | $0.1616 | 180 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4881 |
| C / py-click-show-envvar | 3 | $0.0001 (0%) | $0.3591 (75%) | $0.0571 (12%) | $0.0627 (13%) | $0.0000 (0%) | $0.4790 | $0.1580 | 190 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4790 |
| C / rs-serde-json-wtf8 | 3 | $0.0001 (0%) | $0.3946 (70%) | $0.0657 (12%) | $0.1067 (19%) | $0.0000 (0%) | $0.5672 | $0.1873 | 951 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.5672 |
| C / ts-remeda-funnel-pending | 3 | $0.0001 (0%) | $0.5477 (73%) | $0.0875 (12%) | $0.1134 (15%) | $0.0000 (0%) | $0.7486 | $0.2541 | 485 | $0.0032 | $0.0000 | $0.0057 | $0.0000 | $0.0088 | $0.7575 |

LLM $ recomputed from result.json `modelUsage` at claude-sonnet-5-5 list prices (input $2/M, output $10/M incl. thinking, cache read $0.10/M, cache write 1h $4/M, 5m $2.50/M); percentages are of LLM total; "other models" = other models in the session (e.g. an internal haiku call) at Claude's reported cost. WAI = Workers AI. Totals are over all runs.


### Context per arm

| arm | runs | API requests (med) | context peak tok (med) | context final tok (med) | tool output chars (med) | tool outputs (med) |
| --- | --- | --- | --- | --- | --- | --- |
| C | 24 | 6 | 41467 | 41467 | 6929 | 5 |

### Context per arm x task

| arm / task | runs | API requests (med) | context peak tok (med) | context final tok (med) | tool output chars (med) | tool outputs (med) |
| --- | --- | --- | --- | --- | --- | --- |
| C / diag-bisect-click-fish | 3 | 5 | 39905 | 39905 | 5847 | 4 |
| C / diag-rootcause-dayjs-utcoffset | 3 | 3 | 38678 | 38678 | 3241 | 2 |
| C / js-dayjs-updatelocale | 3 | 3 | 37815 | 37815 | 1630 | 2 |
| C / plan-indexmap-is-sorted | 3 | 4 | 44522 | 44522 | 9743 | 3 |
| C / py-click-runner-eof | 3 | 8 | 40918 | 40918 | 5753 | 7 |
| C / py-click-show-envvar | 3 | 6 | 41802 | 41802 | 7066 | 5 |
| C / rs-serde-json-wtf8 | 3 | 7 | 44831 | 44831 | 9262 | 6 |
| C / ts-remeda-funnel-pending | 3 | 8 | 57410 | 57410 | 28082 | 8 |

Context = input + cache write + cache read tokens of one API request (each request counted once, from transcript.jsonl); tool output = tool_result content the agent received, after hooks. Medians per run.
