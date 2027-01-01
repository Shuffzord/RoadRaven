---
title: "Filter by size"
ticket: 2
status: done
interactive: true
review: "low"
baseline_revision: "e118b593dd2f328c7be01eff36dfe66b8bcec990"
---

# Filter by size — Result

## Verification & AC Proof

| ID | Implementation (file:line) | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| E01-REQ-03 | `shop/catalogue.py:23` | `python3 -m unittest discover -s tests` (`test_a_picked_size_lists_only_that_size`) | OK, 5 tests ran; size M gives the two M bikes and no S bike |
| E01-REQ-04 | `shop/catalogue.py:25` | `python3 -m unittest discover -s tests` (`test_a_size_with_no_bike_says_so`); `python3 -m shop catalogue --size XL` | OK; "No bikes in this size", exit 0 |
| INV-1 | `shop/catalogue.py:13` | `python3 -m shop catalogue --size M` | Exit 0; two lines, each price as "€… incl. VAT" |
| Must not change: the full list | `shop/catalogue.py:18` | `python3 -m unittest discover -s tests` (`test_no_size_still_lists_every_bike`) | OK; three bikes, three lines |

## Review

- Level: `low`, two inline passes over the diff since `baseline_revision` and the one caller, `shop/__main__.py`. Verdict: clean, no findings.
