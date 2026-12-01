### Per arm

| arm | runs | pass | pass rate | invalid | flaky | cost median | min-max | total | cost/task | in tok | out tok | cache read | cache write | Workers AI | model calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 9 | 3 | 33% | 0 | 0 | $0.1559 | $0.1239-$0.1771 | $1.3710 | $0.4570 | 14 | 1560 | 213578 | 29010 | $0.0000 | - |
| C | 9 | 3 | 33% | 0 | 0 | $0.1441 | $0.1357-$0.1723 | $1.3569 | $0.4523 | 12 | 1671 | 170026 | 27959 | $0.0000 | - |

### Per arm x task

| arm / task | runs | pass | pass rate | invalid | flaky | cost median | min-max | total | cost/task | in tok | out tok | cache read | cache write | Workers AI | model calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A / holdout-diag-bisect-werkzeug-headers | 3 | 0 | 0% | 0 | 0 | $0.1317 | $0.1239-$0.1572 | $0.4128 | - | 10 | 959 | 131702 | 27222 | $0.0000 | - |
| A / holdout-js-commander-helpgroup | 3 | 3 | 100% | 0 | 0 | $0.1643 | $0.1527-$0.1657 | $0.4827 | $0.1609 | 16 | 1560 | 255494 | 30584 | $0.0000 | - |
| A / holdout-py-werkzeug-float | 3 | 0 | 0% | 0 | 0 | $0.1559 | $0.1424-$0.1771 | $0.4755 | - | 14 | 2341 | 206316 | 27968 | $0.0000 | - |
| C / holdout-diag-bisect-werkzeug-headers | 3 | 0 | 0% | 0 | 0 | $0.1386 | $0.1357-$0.1388 | $0.4131 | - | 10 | 1278 | 143866 | 27363 | $0.0000 | - |
| C / holdout-js-commander-helpgroup | 3 | 3 | 100% | 0 | 0 | $0.1632 | $0.1577-$0.1723 | $0.4932 | $0.1644 | 14 | 1672 | 220031 | 30813 | $0.0000 | - |
| C / holdout-py-werkzeug-float | 3 | 0 | 0% | 0 | 0 | $0.1441 | $0.1432-$0.1633 | $0.4506 | - | 12 | 1772 | 169836 | 27620 | $0.0000 | - |

pass = hidden tests and suite pass and run not invalid. cost/task = total cost of all runs (failed and invalid included) / passed runs. tokens are medians per run.

### Cost breakdown per arm

| arm | runs | input $ (%) | cache write $ (%) | cache read $ (%) | output $ (%) | other models $ (%) | LLM total | median LLM/run | thinking tok (med) | WAI clef | WAI clef-flash | WAI clairic | WAI clairic-flash | WAI total | total LLM+WAI |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 9 | $0.0003 (0%) | $1.0301 (75%) | $0.1912 (14%) | $0.1495 (11%) | $0.0000 (0%) | $1.3710 | $0.1530 | 192 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $1.3710 |
| C | 9 | $0.0002 (0%) | $1.0300 (76%) | $0.1818 (13%) | $0.1449 (11%) | $0.0000 (0%) | $1.3569 | $0.1456 | 213 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $1.3569 |

### Cost breakdown per arm x task

| arm / task | runs | input $ (%) | cache write $ (%) | cache read $ (%) | output $ (%) | other models $ (%) | LLM total | median LLM/run | thinking tok (med) | WAI clef | WAI clef-flash | WAI clairic | WAI clairic-flash | WAI total | total LLM+WAI |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A / holdout-diag-bisect-werkzeug-headers | 3 | $0.0001 (0%) | $0.3314 (80%) | $0.0476 (12%) | $0.0337 (8%) | $0.0000 (0%) | $0.4128 | $0.1317 | 94 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4128 |
| A / holdout-js-commander-helpgroup | 3 | $0.0001 (0%) | $0.3614 (75%) | $0.0733 (15%) | $0.0480 (10%) | $0.0000 (0%) | $0.4827 | $0.1635 | 192 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4827 |
| A / holdout-py-werkzeug-float | 3 | $0.0001 (0%) | $0.3374 (71%) | $0.0703 (15%) | $0.0678 (14%) | $0.0000 (0%) | $0.4755 | $0.1559 | 295 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4755 |
| C / holdout-diag-bisect-werkzeug-headers | 3 | $0.0001 (0%) | $0.3297 (80%) | $0.0454 (11%) | $0.0379 (9%) | $0.0000 (0%) | $0.4131 | $0.1366 | 98 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4131 |
| C / holdout-js-commander-helpgroup | 3 | $0.0001 (0%) | $0.3680 (75%) | $0.0738 (15%) | $0.0514 (10%) | $0.0000 (0%) | $0.4932 | $0.1620 | 213 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4932 |
| C / holdout-py-werkzeug-float | 3 | $0.0001 (0%) | $0.3322 (74%) | $0.0626 (14%) | $0.0557 (12%) | $0.0000 (0%) | $0.4506 | $0.1452 | 280 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.0000 | $0.4506 |

LLM $ recomputed from result.json `modelUsage` at claude-sonnet-5-5 list prices (input $2/M, output $10/M incl. thinking, cache read $0.10/M, cache write 1h $4/M, 5m $2.50/M); percentages are of LLM total; "other models" = other models in the session (e.g. an internal haiku call) at Claude's reported cost. WAI = Workers AI. Totals are over all runs.


### Context per arm

| arm | runs | API requests (med) | context peak tok (med) | context final tok (med) | tool output chars (med) | tool outputs (med) |
| --- | --- | --- | --- | --- | --- | --- |
| A | 9 | 7 | 40849 | 40849 | 5283 | 6 |
| C | 9 | 6 | 39798 | 39798 | 3704 | 5 |

### Context per arm x task

| arm / task | runs | API requests (med) | context peak tok (med) | context final tok (med) | tool output chars (med) | tool outputs (med) |
| --- | --- | --- | --- | --- | --- | --- |
| A / holdout-diag-bisect-werkzeug-headers | 3 | 5 | 39061 | 39061 | 4713 | 4 |
| A / holdout-js-commander-helpgroup | 3 | 8 | 42423 | 42423 | 10670 | 7 |
| A / holdout-py-werkzeug-float | 3 | 7 | 39807 | 39807 | 3306 | 6 |
| C / holdout-diag-bisect-werkzeug-headers | 3 | 5 | 39202 | 39202 | 3666 | 4 |
| C / holdout-js-commander-helpgroup | 3 | 7 | 42652 | 42652 | 10476 | 8 |
| C / holdout-py-werkzeug-float | 3 | 6 | 39459 | 39459 | 2975 | 5 |

Context = input + cache write + cache read tokens of one API request (each request counted once, from transcript.jsonl); tool output = tool_result content the agent received, after hooks. Medians per run.
