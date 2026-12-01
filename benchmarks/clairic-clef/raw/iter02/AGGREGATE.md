### Per arm

| arm | runs | pass | pass rate | invalid | flaky | cost median | min-max | total | cost/task | in tok | out tok | cache read | cache write | Workers AI | model calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C | 24 | 21 | 88% | 0 | 0 | $0.1536 | $0.1156-$0.2833 | $3.8799 | $0.1848 | 12 | 1878 | 172380 | 29025 | $0.0050 | ok 3 |

### Per arm x task

| arm / task | runs | pass | pass rate | invalid | flaky | cost median | min-max | total | cost/task | in tok | out tok | cache read | cache write | Workers AI | model calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C / diag-bisect-click-fish | 3 | 3 | 100% | 0 | 0 | $0.1492 | $0.1485-$0.1542 | $0.4518 | $0.1506 | 14 | 1501 | 208568 | 28821 | $0.0030 | ok 2 |
| C / diag-rootcause-dayjs-utcoffset | 3 | 3 | 100% | 0 | 0 | $0.1179 | $0.1161-$0.1200 | $0.3540 | $0.1180 | 6 | 554 | 55026 | 26512 | $0.0000 | - |
| C / js-dayjs-updatelocale | 3 | 3 | 100% | 0 | 0 | $0.1161 | $0.1156-$0.1182 | $0.3499 | $0.1166 | 6 | 773 | 52931 | 25866 | $0.0000 | - |
| C / plan-indexmap-is-sorted | 3 | 2 | 67% | 0 | 0 | $0.1794 | $0.1583-$0.1827 | $0.5204 | $0.2602 | 8 | 3102 | 114547 | 33365 | $0.0000 | - |
| C / py-click-runner-eof | 3 | 3 | 100% | 0 | 0 | $0.1534 | $0.1471-$0.1617 | $0.4622 | $0.1541 | 14 | 1822 | 213605 | 28924 | $0.0000 | - |
| C / py-click-show-envvar | 3 | 3 | 100% | 0 | 0 | $0.1528 | $0.1510-$0.1539 | $0.4577 | $0.1526 | 12 | 1942 | 173245 | 29125 | $0.0000 | - |
| C / rs-serde-json-wtf8 | 3 | 1 | 33% | 0 | 0 | $0.1990 | $0.1781-$0.2032 | $0.5804 | $0.5804 | 16 | 4020 | 257961 | 33255 | $0.0020 | ok 1 |
| C / ts-remeda-funnel-pending | 3 | 3 | 100% | 0 | 0 | $0.2235 | $0.1969-$0.2833 | $0.7036 | $0.2345 | 12 | 3476 | 236008 | 41269 | $0.0000 | - |

pass = hidden tests and suite pass and run not invalid. cost/task = total cost of all runs (failed and invalid included) / passed runs. tokens are medians per run.

### Cost breakdown per arm

| arm | runs | input $ (%) | cache write $ (%) | cache read $ (%) | output $ (%) | other models $ (%) | LLM total | median LLM/run | thinking tok (med) | WAI clef | WAI clef-flash | WAI clairic | WAI clairic-flash | WAI total | total LLM+WAI |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C | 24 | $0.0005 (0%) | $2.9884 (77%) | $0.3853 (10%) | $0.5008 (13%) | $0.0000 (0%) | $3.8750 | $0.1521 | 219 | $0.0050 | $0.0000 | $0.0000 | $0.0000 | $0.0050 | $3.8799 |

### Cost breakdown per arm x task

| arm / task | runs | input $ (%) | cache write $ (%) | cache read $ (%) | output $ (%) | other models $ (%) | LLM total | median LLM/run | thinking tok (med) | WAI clef | WAI clef-flash | WAI clairic | WAI clairic-flash | WAI total | total LLM+WAI |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C / diag-bisect-click-fish | 3 | $0.0001 (0%) | $0.3454 (77%) | $0.0592 (13%) | $0.0442 (10%) | $0.0000 (0%) | $0.4489 | $0.1512 | 224 | $0.0030 | $0.0000 | $0.0000 | $0.0000 | $0.0030 | $0.4518 |
| C / diag-rootcause-dayjs-utcoffset | 3 | $0.0000 (0%) | $0.3206 (91%) | $0.0166 (5%) | $0.0168 (5%) | $0.0000 (0%) | $0.3540 | $0.1171 | 73 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.3540 |
| C / js-dayjs-updatelocale | 3 | $0.0000 (0%) | $0.3099 (89%) | $0.0159 (5%) | $0.0240 (7%) | $0.0000 (0%) | $0.3499 | $0.1165 | 90 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.3499 |
| C / plan-indexmap-is-sorted | 3 | $0.0001 (0%) | $0.3947 (76%) | $0.0361 (7%) | $0.0896 (17%) | $0.0000 (0%) | $0.5204 | $0.1760 | 274 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.5204 |
| C / py-click-runner-eof | 3 | $0.0001 (0%) | $0.3471 (75%) | $0.0599 (13%) | $0.0551 (12%) | $0.0000 (0%) | $0.4622 | $0.1553 | 183 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4622 |
| C / py-click-show-envvar | 3 | $0.0001 (0%) | $0.3484 (76%) | $0.0518 (11%) | $0.0574 (13%) | $0.0000 (0%) | $0.4577 | $0.1533 | 171 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4577 |
| C / rs-serde-json-wtf8 | 3 | $0.0001 (0%) | $0.3943 (68%) | $0.0708 (12%) | $0.1131 (20%) | $0.0000 (0%) | $0.5783 | $0.1990 | 1014 | $0.0020 | $0.0000 | $0.0000 | $0.0000 | $0.0020 | $0.5804 |
| C / ts-remeda-funnel-pending | 3 | $0.0001 (0%) | $0.5279 (75%) | $0.0750 (11%) | $0.1006 (14%) | $0.0000 (0%) | $0.7036 | $0.2235 | 527 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.7036 |

LLM $ recomputed from result.json `modelUsage` at claude-sonnet-5-5 list prices (input $2/M, output $10/M incl. thinking, cache read $0.10/M, cache write 1h $4/M, 5m $2.50/M); percentages are of LLM total; "other models" = other models in the session (e.g. an internal haiku call) at Claude's reported cost. WAI = Workers AI. Totals are over all runs.


### Context per arm

| arm | runs | API requests (med) | context peak tok (med) | context final tok (med) | tool output chars (med) | tool outputs (med) |
| --- | --- | --- | --- | --- | --- | --- |
| C | 24 | 6 | 40864 | 40864 | 6577 | 5 |

### Context per arm x task

| arm / task | runs | API requests (med) | context peak tok (med) | context final tok (med) | tool output chars (med) | tool outputs (med) |
| --- | --- | --- | --- | --- | --- | --- |
| C / diag-bisect-click-fish | 3 | 7 | 40660 | 40660 | 6589 | 6 |
| C / diag-rootcause-dayjs-utcoffset | 3 | 3 | 38351 | 38351 | 2631 | 2 |
| C / js-dayjs-updatelocale | 3 | 3 | 37705 | 37705 | 1630 | 2 |
| C / plan-indexmap-is-sorted | 3 | 4 | 45204 | 45204 | 11353 | 3 |
| C / py-click-runner-eof | 3 | 7 | 40763 | 40763 | 4934 | 6 |
| C / py-click-show-envvar | 3 | 6 | 40964 | 40964 | 6428 | 5 |
| C / rs-serde-json-wtf8 | 3 | 8 | 45094 | 45094 | 9788 | 7 |
| C / ts-remeda-funnel-pending | 3 | 6 | 53108 | 53108 | 19533 | 6 |

Context = input + cache write + cache read tokens of one API request (each request counted once, from transcript.jsonl); tool output = tool_result content the agent received, after hooks. Medians per run.
