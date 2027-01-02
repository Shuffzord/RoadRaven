---
title: "Basket"
ticket: 1
status: done
interactive: true
review: "low"
baseline_revision: "b8b33451372baa30c3cee119625a9486d0f34553"
---

# Basket — Result

## Verification & AC Proof

| ID | Implementation (file:line) | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| E02-REQ-01 | `shop/basket.py:24`, `shop/basket.py:44` | `python3 -m unittest discover -s tests` (`test_added_bikes_show_with_the_total`); `python3 -m shop basket add "City Glide" M` | OK, 9 tests ran; two bikes give two lines and "Total: €2,799.50 incl. VAT"; the command shows the bike and "Total: €649.50 incl. VAT", exit 0 |
| E02-REQ-02 | `shop/basket.py:32` | `python3 -m unittest discover -s tests` (`test_a_removed_bike_leaves_the_basket_and_the_total`); `python3 -m shop basket remove "City Glide" M` | OK; one line and "Total: €2,150.00 incl. VAT"; the command shows "Total: €0.00 incl. VAT" |
| E02-REQ-03 | `shop/basket.py:28` | `python3 -m unittest discover -s tests` (`test_a_bike_the_catalogue_does_not_have_is_refused`); `python3 -m shop basket add Unicorn XS` | OK; "No such bike", exit 1; `python3 -m shop basket` then shows the basket unchanged |
| INV-1 | `shop/basket.py:46` | `python3 -m unittest discover -s tests` (`test_an_empty_basket_totals_zero_euros`) | OK; "Total: €0.00 incl. VAT" |
| Must not change: the catalogue's output | `shop/__main__.py:17` | `python3 -m shop catalogue`; the 5 catalogue tests | Exit 0, four bikes as before; OK |

## Review

- Level: `low`, two inline passes over the diff since `baseline_revision` and the catalogue functions the basket calls. Verdict: clean, no findings.
