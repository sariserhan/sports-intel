# Model v2, round 1

Script: `research/run_v2.py`. Results: `research/results/v2-development.json`. Data before the holdout only; the holdout was not opened.

## Rule, fixed before any result

- Goal model, Elo and LightGBM settings stay as `m3-1` froze them, so each change is measured alone.
- Candidates: `m3-1`; plus league-table features; plus walk-forward recalibration; both.
- Chosen on 2016-07 to 2022-07 (tuning) log loss.
- Adopted only if its paired difference against `m3-1` on 2022-07 to 2025-07 (validation) has a 95% interval entirely below zero.

## Result: not adopted

11,209 validation matches, 1x2. Lower log loss is better; a calibration slope of 1 is ideal, above 1 is too timid.

| Candidate | Tuning log loss | Validation log loss | Slopes home / draw / away |
| --- | ---: | ---: | --- |
| m3-1 | 0.99429 | 0.98938 | 1.092 / 0.858 / 1.112 |
| League table | **0.99417** | 0.98896 | 1.100 / 0.868 / 1.124 |
| m3-1 recalibrated | 0.99439 | 0.98869 | 1.021 / 0.939 / 1.027 |
| Both | 0.99428 | 0.98813 | 1.024 / 0.938 / 1.032 |

The league-table candidate was chosen on tuning. Against `m3-1` on validation: -0.00042 (-0.00088 to +0.00010). The interval touches zero, so v2 is not adopted and `m3-1` stays.

Recalibration did what it was for, bringing every slope near 1, and the combination scored best on validation. It was not best on tuning, so the rule does not choose it. Choosing it now, having seen validation, would be selecting on the test.

## Clear mismatches

Matches where Elo rates one side more than 150 points stronger, on validation:

| | Matches | m3-1 says | Recalibrated says | Happened |
| --- | ---: | ---: | ---: | ---: |
| Home much stronger | 1,807 | 69.6% | 70.3% (both) | 73.0% |
| Away much stronger | 1,798 | 56.4% | 58.0% | 58.1% |

The model underrates strong favourites by 2 to 3 points. That is real but small next to gaps like Crystal Palace v Liverpool, where LightGBM said 25% for Palace and the market 17%: most of such a gap is information the model does not have.

## What it means

Results alone are close to exhausted: standings add little that Elo, form and the goal model did not already carry. Bigger gains need information the model lacks, chiefly squad strength and availability, which no free licensed source provides, or the market itself, which `market-info-v1` will test once 400 matches settle.

A round 2, if run, needs its own rule written before it runs, and counts as a second look at validation.
