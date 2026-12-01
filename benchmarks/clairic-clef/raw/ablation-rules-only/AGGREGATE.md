### Per arm

| arm | runs | pass | pass rate | invalid | flaky | cost median | min-max | total | cost/task | in tok | out tok | cache read | cache write | Workers AI | model calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C | 24 | 22 | 92% | 0 | 0 | $0.1554 | $0.1157-$0.3070 | $3.9821 | $0.1810 | 12 | 1808 | 173650 | 29178 | $0.0000 | - |

### Per arm x task

| arm / task | runs | pass | pass rate | invalid | flaky | cost median | min-max | total | cost/task | in tok | out tok | cache read | cache write | Workers AI | model calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C / diag-bisect-click-fish | 3 | 3 | 100% | 0 | 0 | $0.1529 | $0.1361-$0.1560 | $0.4450 | $0.1483 | 12 | 1633 | 174196 | 28701 | $0.0000 | - |
| C / diag-rootcause-dayjs-utcoffset | 3 | 3 | 100% | 0 | 0 | $0.1215 | $0.1172-$0.1243 | $0.3630 | $0.1210 | 6 | 578 | 55152 | 27545 | $0.0000 | - |
| C / js-dayjs-updatelocale | 3 | 3 | 100% | 0 | 0 | $0.1163 | $0.1157-$0.1211 | $0.3532 | $0.1177 | 6 | 749 | 52987 | 25870 | $0.0000 | - |
| C / plan-indexmap-is-sorted | 3 | 2 | 67% | 0 | 0 | $0.1692 | $0.1682-$0.1869 | $0.5243 | $0.2622 | 8 | 3147 | 109069 | 32595 | $0.0000 | - |
| C / py-click-runner-eof | 3 | 3 | 100% | 0 | 0 | $0.1548 | $0.1492-$0.1680 | $0.4720 | $0.1573 | 16 | 1827 | 257738 | 28582 | $0.0000 | - |
| C / py-click-show-envvar | 3 | 3 | 100% | 0 | 0 | $0.1502 | $0.1494-$0.1629 | $0.4624 | $0.1541 | 12 | 1705 | 186439 | 28961 | $0.0000 | - |
| C / rs-serde-json-wtf8 | 3 | 2 | 67% | 0 | 0 | $0.1848 | $0.1794-$0.1886 | $0.5528 | $0.2764 | 14 | 3349 | 213782 | 32470 | $0.0000 | - |
| C / ts-remeda-funnel-pending | 3 | 3 | 100% | 0 | 0 | $0.2537 | $0.2487-$0.3070 | $0.8094 | $0.2698 | 12 | 3966 | 251588 | 47931 | $0.0000 | - |

pass = hidden tests and suite pass and run not invalid. cost/task = total cost of all runs (failed and invalid included) / passed runs. tokens are medians per run.

### Cost breakdown per arm

| arm | runs | input $ (%) | cache write $ (%) | cache read $ (%) | output $ (%) | other models $ (%) | LLM total | median LLM/run | thinking tok (med) | WAI clef | WAI clef-flash | WAI clairic | WAI clairic-flash | WAI total | total LLM+WAI |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C | 24 | $0.0005 (0%) | $3.0339 (76%) | $0.4226 (11%) | $0.5251 (13%) | $0.0000 (0%) | $3.9821 | $0.1522 | 257 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $3.9821 |

### Cost breakdown per arm x task

| arm / task | runs | input $ (%) | cache write $ (%) | cache read $ (%) | output $ (%) | other models $ (%) | LLM total | median LLM/run | thinking tok (med) | WAI clef | WAI clef-flash | WAI clairic | WAI clairic-flash | WAI total | total LLM+WAI |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C / diag-bisect-click-fish | 3 | $0.0001 (0%) | $0.3436 (77%) | $0.0556 (12%) | $0.0458 (10%) | $0.0000 (0%) | $0.4450 | $0.1486 | 377 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4450 |
| C / diag-rootcause-dayjs-utcoffset | 3 | $0.0000 (0%) | $0.3268 (90%) | $0.0167 (5%) | $0.0196 (5%) | $0.0000 (0%) | $0.3630 | $0.1215 | 89 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.3630 |
| C / js-dayjs-updatelocale | 3 | $0.0000 (0%) | $0.3144 (89%) | $0.0160 (5%) | $0.0228 (6%) | $0.0000 (0%) | $0.3532 | $0.1163 | 44 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.3532 |
| C / plan-indexmap-is-sorted | 3 | $0.0001 (0%) | $0.3902 (74%) | $0.0364 (7%) | $0.0976 (19%) | $0.0000 (0%) | $0.5243 | $0.1728 | 515 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.5243 |
| C / py-click-runner-eof | 3 | $0.0001 (0%) | $0.3427 (73%) | $0.0722 (15%) | $0.0570 (12%) | $0.0000 (0%) | $0.4720 | $0.1584 | 187 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4720 |
| C / py-click-show-envvar | 3 | $0.0001 (0%) | $0.3482 (75%) | $0.0574 (12%) | $0.0567 (12%) | $0.0000 (0%) | $0.4624 | $0.1516 | 211 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4624 |
| C / rs-serde-json-wtf8 | 3 | $0.0001 (0%) | $0.3870 (70%) | $0.0660 (12%) | $0.0997 (18%) | $0.0000 (0%) | $0.5528 | $0.1848 | 829 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.5528 |
| C / ts-remeda-funnel-pending | 3 | $0.0001 (0%) | $0.5811 (72%) | $0.1024 (13%) | $0.1259 (16%) | $0.0000 (0%) | $0.8094 | $0.2566 | 483 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.8094 |

LLM $ recomputed from result.json `modelUsage` at claude-sonnet-5-5 list prices (input $2/M, output $10/M incl. thinking, cache read $0.10/M, cache write 1h $4/M, 5m $2.50/M); percentages are of LLM total; "other models" = other models in the session (e.g. an internal haiku call) at Claude's reported cost. WAI = Workers AI. Totals are over all runs.


### Context per arm

| arm | runs | API requests (med) | context peak tok (med) | context final tok (med) | tool output chars (med) | tool outputs (med) |
| --- | --- | --- | --- | --- | --- | --- |
| C | 24 | 6 | 41017 | 41017 | 6673 | 5 |

### Context per arm x task

| arm / task | runs | API requests (med) | context peak tok (med) | context final tok (med) | tool output chars (med) | tool outputs (med) |
| --- | --- | --- | --- | --- | --- | --- |
| C / diag-bisect-click-fish | 3 | 6 | 40540 | 40540 | 6323 | 5 |
| C / diag-rootcause-dayjs-utcoffset | 3 | 3 | 39384 | 39384 | 4752 | 2 |
| C / js-dayjs-updatelocale | 3 | 3 | 37709 | 37709 | 1643 | 2 |
| C / plan-indexmap-is-sorted | 3 | 4 | 44434 | 44434 | 10800 | 3 |
| C / py-click-runner-eof | 3 | 8 | 40421 | 40421 | 5344 | 7 |
| C / py-click-show-envvar | 3 | 6 | 40800 | 40800 | 6683 | 6 |
| C / rs-serde-json-wtf8 | 3 | 7 | 44309 | 44309 | 9409 | 6 |
| C / ts-remeda-funnel-pending | 3 | 6 | 59770 | 59770 | 33691 | 7 |

Context = input + cache write + cache read tokens of one API request (each request counted once, from transcript.jsonl); tool output = tool_result content the agent received, after hooks. Medians per run.
