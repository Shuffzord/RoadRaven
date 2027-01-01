---
title: "Card payments"
ticket: 2
status: built
interactive: true
review: "low"
baseline_revision: "ea35a81deca54d815c92a5b61b9a0f302c954f99"
---

# Card payments — Result

## Verification & AC Proof

| ID | Implementation (file:line) | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| E02-REQ-04 | `shop/payments.py:27`, `shop/payments.py:32` | `python3 -m unittest discover -s tests` (`test_an_accepted_card_records_the_order_as_paid_with_the_total`); `python3 -m shop pay --card-token tok_ok` with City Glide M in the basket | OK, 13 tests ran; the command shows "Paid €649.50 incl. VAT", exit 0, and the basket is empty after it |
| E02-REQ-05 | `shop/payments.py:31`, `shop/__main__.py:27` | `python3 -m unittest discover -s tests` (`test_a_declined_card_records_no_order`); `python3 -m shop pay --card-token tok_declined` | OK; "Card declined", exit 1; `python3 -m shop basket` still shows the bike; no order in the log |
| E02-REQ-06 (OKR-1) | `shop/payments.py:35` | `python3 -m unittest discover -s tests` (`test_every_paid_order_is_in_the_order_log`) | OK; two paid orders give two lines in the order log with their bikes and totals |
| INV-1 | `shop/payments.py:39` | `python3 -m shop pay --card-token tok_ok` | "Paid €649.50 incl. VAT" |
| INV-2 | `shop/payments.py:32` | `python3 -m unittest discover -s tests` (`test_the_card_token_is_not_kept`); `grep -c tok .shop/*.json` | OK; the order holds only `bikes`, `status`, `total_eur`; 0 matches in both files |
| Must not change: the basket commands | `shop/__main__.py:37` | the 4 basket tests; `python3 -m shop basket` | OK; output as before |
| Live card provider | — | — | NOT VERIFIED: the provider runs as the sandbox stand-in `SandboxProvider` (`shop/payments.py:16`); no real provider account exists yet |

## Review

- Level: `low`, two inline passes over the diff since `baseline_revision`, the basket functions it calls and `shop/__main__.py`. Verdict: one finding, left for the owner.
- Finding, not fixed: `python3 -m shop pay --card-token tok_ok` with an empty basket records a paid order of €0.00 (`shop/payments.py:29`), which the owner would count for `OKR-1`. The ticket does not say what an empty basket does, so this is the owner's call.
