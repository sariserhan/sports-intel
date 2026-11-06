"""Writes docs/MODEL_RESULTS.md from recorded results. No number here is typed by hand."""
from __future__ import annotations

import json
import sys

NAMES = {"base": "Base rate", "elo": "Elo", "poisson": "Poisson", "dixon_coles": "Dixon-Coles", "lightgbm": "LightGBM", "ensemble": "Ensemble"}
LEAGUES = {"at.1": "Austria", "be.1": "Belgium", "br.1": "Brazil", "de.1": "Bundesliga", "en.1": "Premier League", "en.2": "Championship", "es.1": "La Liga", "fr.1": "Ligue 1",
           "gr.1": "Greece", "it.1": "Serie A", "mx.1": "Mexico", "nl.1": "Eredivisie", "pt.1": "Portugal", "sco.1": "Scotland", "tr.1": "Turkey", "ar.1": "Argentina"}
MARKETS = {"1x2": "Home / draw / away", "over25": "Over 2.5 goals", "btts": "Both teams to score"}


def interval(entry):
    return f"{entry['mean']:+.4f} ({entry['low']:+.4f} to {entry['high']:+.4f})"


def market_table(section):
    lines = ["| Model | Log loss | Brier | Difference from base rate (95% interval) |", "| --- | ---: | ---: | --- |"]
    for name, row in section["models"].items():
        lines.append(f"| {NAMES[name]} | {row['log_loss']:.4f} | {row['brier']:.4f} | {interval(row['vs_base']) if 'vs_base' in row else 'n/a'} |")
    return lines


def group_table(groups, label_map=None):
    models = [key for key in next(iter(groups.values())) if key != "matches"]
    lines = ["| Group | Matches | " + " | ".join(NAMES[model] for model in models) + " | Best |", "| --- | ---: | " + " | ".join("---:" for _ in models) + " | --- |"]
    for label, row in groups.items():
        best = min(models, key=lambda model: row[model])
        lines.append(f"| {(label_map or {}).get(label, label)} | {row['matches']} | " + " | ".join(f"{row[model]:.4f}" for model in models) + f" | {NAMES[best]} |")
    return lines


def calibration_table(section):
    lines = ["| Model | Outcome | ECE | Slope |", "| --- | --- | ---: | ---: |"]
    for name, row in section["models"].items():
        if name == "base":
            continue
        for outcome, report in row["calibration"].items():
            lines.append(f"| {NAMES[name]} | {outcome} | {report['ece']:.3f} | {report['slope']:.2f} |")
    return lines


def main(development_path, holdout_path, output):
    with open(development_path) as handle:
        development = json.load(handle)
    with open(holdout_path) as handle:
        holdout = json.load(handle)

    out = ["# Model results", "", f"Generated from `research/results/` by `research/report.py`. Config hash `{holdout['config_hash'][:16]}`, code `{holdout['code_ref'][:10]}`.", "",
           "Lower is better for log loss and Brier. A difference interval entirely below zero means the model is better than the base rate.", "",
           "## How this was run", "",
           f"- Tuning: {development['periods']['tune'][0]} to {development['periods']['tune'][1]}, {development['periods']['tune'][2]} matches.",
           f"- Validation: {development['periods']['validate'][0]} to {development['periods']['validate'][1]}, {development['periods']['validate'][2]} matches.",
           f"- Holdout: from 2025-07-01, {holdout['matches']} matches, opened once. {holdout['report']['1x2']['matches']} are in the shared comparison set; the other {holdout['matches'] - holdout['report']['1x2']['matches']} are Copa Libertadores, which goal models do not cover.",
           "- A match sees only results available at the start of its week, and a result is available two days after it was played.",
           "- Models kept learning through the holdout as results became available. Nothing was retuned.",
           "- There is no market benchmark, because no odds source is permitted.", "",
           "## Holdout results", ""]
    for market, title in MARKETS.items():
        comparison = holdout["comparisons"][market]
        out += [f"### {title}", "", *market_table(holdout["report"][market]), "", f"Selected in advance: **{NAMES[comparison['chosen']]}**."]
        for key, label in (("vs_elo", "Elo"), ("vs_dixon_coles", "Dixon-Coles")):
            if key in comparison:
                out.append(f"Against {label}: {interval(comparison[key])}.")
        out.append("")
    out += ["## By competition", "", "Log loss on the holdout. Small groups are noisy.", ""]
    for market, title in MARKETS.items():
        out += [f"### {title}", "", *group_table(holdout["report"][market]["by_competition"], LEAGUES), ""]
    out += ["## By season", ""]
    for market, title in MARKETS.items():
        out += [f"### {title}", "", *group_table(holdout["report"][market]["by_season"]), ""]
    out += ["## Calibration", "", "ECE is the average gap between stated and observed rates. Slope 1 is ideal; below 1 means too extreme, above 1 too timid. Base rates are omitted, since a near-constant forecast has no meaningful slope.", ""]
    for market, title in MARKETS.items():
        out += [f"### {title}", "", *calibration_table(holdout["report"][market]), ""]
    quality = holdout["goal_quality"]
    out += ["## Goal distribution", "", "| Measure | Poisson | Dixon-Coles |", "| --- | ---: | ---: |",
            f"| Exact-score log loss | {quality['poisson']['exact_score_log_loss']:.4f} | {quality['dixon_coles']['exact_score_log_loss']:.4f} |",
            f"| Goals RMSE | {quality['poisson']['rmse_goals']:.4f} | {quality['dixon_coles']['rmse_goals']:.4f} |",
            f"| Mean home goals, predicted / actual | {quality['poisson']['mean_goals']['predicted_home']:.3f} / {quality['poisson']['mean_goals']['actual_home']:.3f} | {quality['dixon_coles']['mean_goals']['predicted_home']:.3f} / {quality['dixon_coles']['mean_goals']['actual_home']:.3f} |",
            f"| Mean away goals, predicted / actual | {quality['poisson']['mean_goals']['predicted_away']:.3f} / {quality['poisson']['mean_goals']['actual_away']:.3f} | {quality['dixon_coles']['mean_goals']['predicted_away']:.3f} / {quality['dixon_coles']['mean_goals']['actual_away']:.3f} |",
            f"| 0-0 rate, stated / observed | {quality['poisson']['score_0_0']['stated']:.3f} / {quality['poisson']['score_0_0']['observed']:.3f} | {quality['dixon_coles']['score_0_0']['stated']:.3f} / {quality['dixon_coles']['score_0_0']['observed']:.3f} |",
            f"| 1-1 rate, stated / observed | {quality['poisson']['score_1_1']['stated']:.3f} / {quality['poisson']['score_1_1']['observed']:.3f} | {quality['dixon_coles']['score_1_1']['stated']:.3f} / {quality['dixon_coles']['score_1_1']['observed']:.3f} |", "",
            "| Total goals | Stated (Dixon-Coles) | Observed |", "| ---: | ---: | ---: |",
            *[f"| {total} | {row['stated']:.3f} | {row['observed']:.3f} |" for total, row in quality["dixon_coles"]["total_goals"].items()], "",
            "## Validation results", "", "Used to select models, before the holdout was opened.", ""]
    for market, title in MARKETS.items():
        entry = development["selection"][market]
        out += [f"### {title}", "", *market_table(development["validation"][market]), "", f"Chosen: **{NAMES[entry['chosen']]}**. Ensemble against best single model: {interval(entry['ensemble_vs_best_single'])}.", ""]
    out += ["## Chosen settings", "", "```json", json.dumps(development["configs"], indent=1), "```", ""]
    with open(output, "w") as handle:
        handle.write("\n".join(out))


if __name__ == "__main__":
    main(*sys.argv[1:4])
