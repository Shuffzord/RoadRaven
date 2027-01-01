---
title: "Browse bikes"
ticket: 1
status: done
interactive: true
review: "low"
baseline_revision: "1b5e5e8e89cd496bf2f8e89d4528d077b83ad805"
---

# Browse bikes — Result

## Verification & AC Proof

| ID | Implementation (file:line) | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| E01-REQ-01 | `shop/catalogue.py:18` | `python3 -m unittest discover -s tests` (`test_lists_every_bike_with_name_size_and_price`) | OK, 2 tests ran; three bikes give three lines with name, size and price |
| E01-REQ-02 | `shop/catalogue.py:20` | `python3 -m unittest discover -s tests` (`test_an_empty_list_says_so`) | OK; the empty list gives "No bikes on sale" |
| INV-1 | `shop/catalogue.py:13` | `python3 -m shop catalogue` | Exit 0; four lines, each price as "€1,299.00 incl. VAT" |

## Review

- Level: `low`, two inline passes over the new files and their callers. Verdict: clean, no findings.
