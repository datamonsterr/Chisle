### Per arm

| arm | runs | pass | pass rate | invalid | flaky | cost median | min-max | total | cost/task | in tok | out tok | cache read | cache write | Workers AI | model calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C | 24 | 24 | 100% | 0 | 0 | $0.1627 | $0.1137-$0.3409 | $3.9410 | $0.1642 | 11 | 2105 | 157045 | 29109 | $0.0048 | ok 2 |

### Per arm x task

| arm / task | runs | pass | pass rate | invalid | flaky | cost median | min-max | total | cost/task | in tok | out tok | cache read | cache write | Workers AI | model calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C / diag-bisect-click-fish | 3 | 3 | 100% | 0 | 0 | $0.1377 | $0.1361-$0.1393 | $0.4131 | $0.1377 | 10 | 1232 | 133440 | 27978 | $0.0000 | - |
| C / diag-rootcause-dayjs-utcoffset | 3 | 3 | 100% | 0 | 0 | $0.1200 | $0.1174-$0.1395 | $0.3769 | $0.1256 | 8 | 638 | 90784 | 26489 | $0.0000 | - |
| C / js-dayjs-updatelocale | 3 | 3 | 100% | 0 | 0 | $0.1173 | $0.1137-$0.1182 | $0.3493 | $0.1164 | 6 | 805 | 52980 | 25939 | $0.0000 | - |
| C / plan-indexmap-is-sorted | 3 | 3 | 100% | 0 | 0 | $0.1698 | $0.1636-$0.1804 | $0.5138 | $0.1713 | 8 | 3349 | 104693 | 31102 | $0.0000 | - |
| C / py-click-runner-eof | 3 | 3 | 100% | 0 | 0 | $0.1641 | $0.1617-$0.1729 | $0.4987 | $0.1662 | 16 | 2215 | 254850 | 29155 | $0.0000 | - |
| C / py-click-show-envvar | 3 | 3 | 100% | 0 | 0 | $0.1524 | $0.1481-$0.1656 | $0.4661 | $0.1554 | 12 | 1906 | 173524 | 28980 | $0.0000 | - |
| C / rs-serde-json-wtf8 | 3 | 3 | 100% | 0 | 0 | $0.1699 | $0.1683-$0.1917 | $0.5299 | $0.1766 | 12 | 2623 | 177562 | 31469 | $0.0000 | - |
| C / ts-remeda-funnel-pending | 3 | 3 | 100% | 0 | 0 | $0.2346 | $0.2177-$0.3409 | $0.7933 | $0.2644 | 16 | 3657 | 307633 | 42382 | $0.0048 | ok 2 |

pass = hidden tests and suite pass and run not invalid. cost/task = total cost of all runs (failed and invalid included) / passed runs. tokens are medians per run.

### Cost breakdown per arm

| arm | runs | input $ (%) | cache write $ (%) | cache read $ (%) | output $ (%) | other models $ (%) | LLM total | median LLM/run | thinking tok (med) | WAI clef | WAI clef-flash | WAI clairic | WAI clairic-flash | WAI total | total LLM+WAI |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C | 24 | $0.0006 (0%) | $2.9816 (76%) | $0.4295 (11%) | $0.5245 (13%) | $0.0000 (0%) | $3.9362 | $0.1532 | 290 | $0.0024 | $0.0000 | $0.0024 | $0.0000 | $0.0048 | $3.9410 |

### Cost breakdown per arm x task

| arm / task | runs | input $ (%) | cache write $ (%) | cache read $ (%) | output $ (%) | other models $ (%) | LLM total | median LLM/run | thinking tok (med) | WAI clef | WAI clef-flash | WAI clairic | WAI clairic-flash | WAI total | total LLM+WAI |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C / diag-bisect-click-fish | 3 | $0.0001 (0%) | $0.3351 (81%) | $0.0408 (10%) | $0.0372 (9%) | $0.0000 (0%) | $0.4131 | $0.1376 | 156 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4131 |
| C / diag-rootcause-dayjs-utcoffset | 3 | $0.0000 (0%) | $0.3235 (86%) | $0.0284 (8%) | $0.0250 (7%) | $0.0000 (0%) | $0.3769 | $0.1214 | 122 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.3769 |
| C / js-dayjs-updatelocale | 3 | $0.0000 (0%) | $0.3097 (89%) | $0.0161 (5%) | $0.0235 (7%) | $0.0000 (0%) | $0.3493 | $0.1171 | 135 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.3493 |
| C / plan-indexmap-is-sorted | 3 | $0.0000 (0%) | $0.3841 (75%) | $0.0314 (6%) | $0.0982 (19%) | $0.0000 (0%) | $0.5138 | $0.1684 | 417 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.5138 |
| C / py-click-runner-eof | 3 | $0.0001 (0%) | $0.3496 (70%) | $0.0839 (17%) | $0.0651 (13%) | $0.0000 (0%) | $0.4987 | $0.1643 | 150 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4987 |
| C / py-click-show-envvar | 3 | $0.0001 (0%) | $0.3489 (75%) | $0.0601 (13%) | $0.0570 (12%) | $0.0000 (0%) | $0.4661 | $0.1524 | 330 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4661 |
| C / rs-serde-json-wtf8 | 3 | $0.0001 (0%) | $0.3840 (72%) | $0.0585 (11%) | $0.0874 (16%) | $0.0000 (0%) | $0.5299 | $0.1699 | 417 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.5299 |
| C / ts-remeda-funnel-pending | 3 | $0.0001 (0%) | $0.5468 (69%) | $0.1104 (14%) | $0.1312 (17%) | $0.0000 (0%) | $0.7885 | $0.2369 | 364 | $0.0024 | $0.0000 | $0.0024 | $0.0000 | $0.0048 | $0.7933 |

LLM $ recomputed from result.json `modelUsage` at claude-sonnet-5-5 list prices (input $2/M, output $10/M incl. thinking, cache read $0.10/M, cache write 1h $4/M, 5m $2.50/M); percentages are of LLM total; "other models" = other models in the session (e.g. an internal haiku call) at Claude's reported cost. WAI = Workers AI. Totals are over all runs.


### Context per arm

| arm | runs | API requests (med) | context peak tok (med) | context final tok (med) | tool output chars (med) | tool outputs (med) |
| --- | --- | --- | --- | --- | --- | --- |
| C | 24 | 6 | 40948 | 40948 | 6190 | 5 |

### Context per arm x task

| arm / task | runs | API requests (med) | context peak tok (med) | context final tok (med) | tool output chars (med) | tool outputs (med) |
| --- | --- | --- | --- | --- | --- | --- |
| C / diag-bisect-click-fish | 3 | 5 | 39817 | 39817 | 5431 | 4 |
| C / diag-rootcause-dayjs-utcoffset | 3 | 4 | 38328 | 38328 | 2614 | 3 |
| C / js-dayjs-updatelocale | 3 | 3 | 37778 | 37778 | 1638 | 2 |
| C / plan-indexmap-is-sorted | 3 | 4 | 42941 | 42941 | 8080 | 3 |
| C / py-click-runner-eof | 3 | 8 | 40994 | 40994 | 5295 | 7 |
| C / py-click-show-envvar | 3 | 6 | 40819 | 40819 | 6855 | 5 |
| C / rs-serde-json-wtf8 | 3 | 6 | 43308 | 43308 | 9079 | 5 |
| C / ts-remeda-funnel-pending | 3 | 8 | 54221 | 54221 | 20115 | 7 |

Context = input + cache write + cache read tokens of one API request (each request counted once, from transcript.jsonl); tool output = tool_result content the agent received, after hooks. Medians per run.
