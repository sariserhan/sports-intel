# Model results

Generated from `research/results/` by `research/report.py`. Config hash `9b39793fc3d29106`, code `e316bab579`.

Lower is better for log loss and Brier. A difference interval entirely below zero means the model is better than the base rate.

## How this was run

- Tuning: 2016-07-01 to 2022-07-01, 22540 matches.
- Validation: 2022-07-01 to 2025-07-01, 11686 matches.
- Holdout: from 2025-07-01, 4358 matches, opened once. 4329 are in the shared comparison set; the other 29 are Copa Libertadores, which goal models do not cover.
- A match sees only results available at the start of its week, and a result is available two days after it was played.
- Models kept learning through the holdout as results became available. Nothing was retuned.
- There is no market benchmark, because no odds source is permitted.

## Holdout results

### Home / draw / away

| Model | Log loss | Brier | Difference from base rate (95% interval) |
| --- | ---: | ---: | --- |
| Base rate | 1.0759 | 0.6509 | n/a |
| Elo | 1.0056 | 0.6015 | -0.0704 (-0.0814 to -0.0599) |
| Poisson | 1.0044 | 0.6005 | -0.0716 (-0.0819 to -0.0617) |
| Dixon-Coles | 1.0045 | 0.6006 | -0.0714 (-0.0815 to -0.0615) |
| LightGBM | 1.0014 | 0.5984 | -0.0746 (-0.0845 to -0.0645) |
| Ensemble | 1.0023 | 0.5991 | -0.0737 (-0.0836 to -0.0638) |

Selected in advance: **LightGBM**.
Against Elo: -0.0042 (-0.0084 to +0.0002).
Against Dixon-Coles: -0.0031 (-0.0053 to -0.0008).

### Over 2.5 goals

| Model | Log loss | Brier | Difference from base rate (95% interval) |
| --- | ---: | ---: | --- |
| Base rate | 0.6874 | 0.2471 | n/a |
| Poisson | 0.6875 | 0.2472 | +0.0001 (-0.0055 to +0.0058) |
| Dixon-Coles | 0.6875 | 0.2472 | +0.0001 (-0.0055 to +0.0058) |
| LightGBM | 0.6822 | 0.2447 | -0.0051 (-0.0086 to -0.0017) |
| Ensemble | 0.6827 | 0.2449 | -0.0047 (-0.0085 to -0.0007) |

Selected in advance: **LightGBM**.
Against Dixon-Coles: -0.0053 (-0.0084 to -0.0022).

### Both teams to score

| Model | Log loss | Brier | Difference from base rate (95% interval) |
| --- | ---: | ---: | --- |
| Base rate | 0.6881 | 0.2475 | n/a |
| Poisson | 0.6892 | 0.2480 | +0.0012 (-0.0025 to +0.0050) |
| Dixon-Coles | 0.6889 | 0.2479 | +0.0009 (-0.0028 to +0.0046) |
| LightGBM | 0.6852 | 0.2461 | -0.0028 (-0.0048 to -0.0009) |
| Ensemble | 0.6854 | 0.2461 | -0.0027 (-0.0049 to -0.0005) |

Selected in advance: **LightGBM**.
Against Dixon-Coles: -0.0037 (-0.0064 to -0.0013).

## By competition

Log loss on the holdout. Small groups are noisy.

### Home / draw / away

| Group | Matches | Base rate | Elo | Poisson | Dixon-Coles | LightGBM | Ensemble | Best |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Austria | 71 | 1.0846 | 1.0820 | 1.0552 | 1.0623 | 1.0767 | 1.0690 | Poisson |
| Belgium | 104 | 1.0757 | 1.0061 | 1.0013 | 0.9998 | 0.9961 | 0.9970 | LightGBM |
| Brazil | 541 | 1.0511 | 1.0098 | 1.0136 | 1.0146 | 1.0136 | 1.0133 | Elo |
| Bundesliga | 342 | 1.0668 | 0.9727 | 0.9748 | 0.9735 | 0.9708 | 0.9716 | LightGBM |
| Premier League | 430 | 1.0884 | 1.0407 | 1.0290 | 1.0270 | 1.0258 | 1.0256 | Ensemble |
| Championship | 652 | 1.0847 | 1.0623 | 1.0761 | 1.0762 | 1.0706 | 1.0727 | Elo |
| La Liga | 449 | 1.0521 | 0.9831 | 0.9748 | 0.9753 | 0.9709 | 0.9724 | LightGBM |
| Ligue 1 | 350 | 1.0679 | 1.0065 | 1.0035 | 1.0034 | 1.0047 | 1.0034 | Dixon-Coles |
| Greece | 62 | 1.0770 | 0.9538 | 0.9398 | 0.9434 | 0.9320 | 0.9369 | LightGBM |
| Serie A | 430 | 1.0860 | 0.9906 | 0.9887 | 0.9886 | 0.9860 | 0.9867 | LightGBM |
| Eredivisie | 368 | 1.0828 | 0.9864 | 0.9851 | 0.9826 | 0.9793 | 0.9804 | LightGBM |
| Portugal | 368 | 1.0872 | 0.9325 | 0.9301 | 0.9326 | 0.9290 | 0.9300 | LightGBM |
| Scotland | 63 | 1.1366 | 1.0948 | 1.0845 | 1.0966 | 1.0673 | 1.0811 | LightGBM |
| Turkey | 99 | 1.1119 | 0.9965 | 0.9876 | 0.9837 | 0.9755 | 0.9790 | LightGBM |

### Over 2.5 goals

| Group | Matches | Base rate | Poisson | Dixon-Coles | LightGBM | Ensemble | Best |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Austria | 71 | 0.6928 | 0.6633 | 0.6633 | 0.6703 | 0.6676 | Poisson |
| Belgium | 104 | 0.6967 | 0.7337 | 0.7337 | 0.7140 | 0.7165 | Base rate |
| Brazil | 541 | 0.6964 | 0.7081 | 0.7081 | 0.6984 | 0.7001 | Base rate |
| Bundesliga | 342 | 0.6498 | 0.6514 | 0.6514 | 0.6498 | 0.6491 | Ensemble |
| Premier League | 430 | 0.6900 | 0.6928 | 0.6928 | 0.6869 | 0.6878 | LightGBM |
| Championship | 652 | 0.6964 | 0.7052 | 0.7052 | 0.6968 | 0.6983 | Base rate |
| La Liga | 449 | 0.6952 | 0.6743 | 0.6743 | 0.6755 | 0.6743 | Ensemble |
| Ligue 1 | 350 | 0.6903 | 0.6903 | 0.6903 | 0.6846 | 0.6855 | LightGBM |
| Greece | 62 | 0.6952 | 0.6881 | 0.6881 | 0.6889 | 0.6876 | Ensemble |
| Serie A | 430 | 0.6927 | 0.7003 | 0.7003 | 0.6928 | 0.6934 | Base rate |
| Eredivisie | 368 | 0.6561 | 0.6457 | 0.6457 | 0.6498 | 0.6479 | Poisson |
| Portugal | 368 | 0.6921 | 0.6738 | 0.6738 | 0.6692 | 0.6696 | LightGBM |
| Scotland | 63 | 0.6965 | 0.7154 | 0.7154 | 0.6983 | 0.7020 | Base rate |
| Turkey | 99 | 0.7014 | 0.7106 | 0.7106 | 0.6939 | 0.6974 | LightGBM |

### Both teams to score

| Group | Matches | Base rate | Poisson | Dixon-Coles | LightGBM | Ensemble | Best |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Austria | 71 | 0.6970 | 0.6843 | 0.6852 | 0.6859 | 0.6853 | Poisson |
| Belgium | 104 | 0.6907 | 0.7086 | 0.7062 | 0.6898 | 0.6921 | LightGBM |
| Brazil | 541 | 0.6941 | 0.7065 | 0.7059 | 0.6935 | 0.6956 | LightGBM |
| Bundesliga | 342 | 0.6679 | 0.6771 | 0.6756 | 0.6716 | 0.6719 | Base rate |
| Premier League | 430 | 0.6876 | 0.6861 | 0.6858 | 0.6854 | 0.6850 | Ensemble |
| Championship | 652 | 0.6901 | 0.6916 | 0.6911 | 0.6856 | 0.6864 | LightGBM |
| La Liga | 449 | 0.6889 | 0.6885 | 0.6887 | 0.6835 | 0.6839 | LightGBM |
| Ligue 1 | 350 | 0.6952 | 0.6963 | 0.6960 | 0.6897 | 0.6908 | LightGBM |
| Greece | 62 | 0.6962 | 0.6907 | 0.6925 | 0.6836 | 0.6848 | LightGBM |
| Serie A | 430 | 0.6959 | 0.6913 | 0.6917 | 0.6963 | 0.6939 | Poisson |
| Eredivisie | 368 | 0.6658 | 0.6547 | 0.6537 | 0.6607 | 0.6584 | Dixon-Coles |
| Portugal | 368 | 0.6937 | 0.6901 | 0.6904 | 0.6887 | 0.6884 | Ensemble |
| Scotland | 63 | 0.6911 | 0.6838 | 0.6856 | 0.6867 | 0.6859 | Poisson |
| Turkey | 99 | 0.6957 | 0.7151 | 0.7151 | 0.7005 | 0.7034 | Base rate |

## By season

### Home / draw / away

| Group | Matches | Base rate | Elo | Poisson | Dixon-Coles | LightGBM | Ensemble | Best |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 2025 | 264 | 1.0407 | 0.9988 | 1.0017 | 1.0027 | 1.0022 | 1.0015 | Elo |
| 2025-26 | 3318 | 1.0780 | 1.0052 | 1.0016 | 1.0017 | 0.9991 | 0.9997 | LightGBM |
| 2026 | 277 | 1.0611 | 1.0203 | 1.0249 | 1.0260 | 1.0244 | 1.0245 | Elo |
| 2026-27 | 470 | 1.0897 | 1.0032 | 1.0135 | 1.0127 | 1.0032 | 1.0072 | Elo |

### Over 2.5 goals

| Group | Matches | Base rate | Poisson | Dixon-Coles | LightGBM | Ensemble | Best |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 2025 | 264 | 0.6960 | 0.7090 | 0.7090 | 0.6994 | 0.7006 | Base rate |
| 2025-26 | 3318 | 0.6875 | 0.6871 | 0.6871 | 0.6819 | 0.6823 | LightGBM |
| 2026 | 277 | 0.6967 | 0.7073 | 0.7073 | 0.6976 | 0.6996 | Base rate |
| 2026-27 | 470 | 0.6758 | 0.6665 | 0.6665 | 0.6656 | 0.6650 | Ensemble |

### Both teams to score

| Group | Matches | Base rate | Poisson | Dixon-Coles | LightGBM | Ensemble | Best |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 2025 | 264 | 0.6958 | 0.7127 | 0.7116 | 0.7000 | 0.7014 | Base rate |
| 2025-26 | 3318 | 0.6880 | 0.6876 | 0.6875 | 0.6850 | 0.6849 | Ensemble |
| 2026 | 277 | 0.6925 | 0.7005 | 0.7004 | 0.6874 | 0.6900 | LightGBM |
| 2026-27 | 470 | 0.6817 | 0.6805 | 0.6793 | 0.6774 | 0.6772 | Ensemble |

## Calibration

ECE is the average gap between stated and observed rates. Slope 1 is ideal; below 1 means too extreme, above 1 too timid. Base rates are omitted, since a near-constant forecast has no meaningful slope.

### Home / draw / away

| Model | Outcome | ECE | Slope |
| --- | --- | ---: | ---: |
| Elo | home | 0.017 | 0.99 |
| Elo | draw | 0.013 | 0.84 |
| Elo | away | 0.022 | 0.96 |
| Poisson | home | 0.026 | 1.06 |
| Poisson | draw | 0.021 | 0.77 |
| Poisson | away | 0.020 | 1.10 |
| Dixon-Coles | home | 0.023 | 1.06 |
| Dixon-Coles | draw | 0.024 | 0.70 |
| Dixon-Coles | away | 0.019 | 1.10 |
| LightGBM | home | 0.024 | 1.08 |
| LightGBM | draw | 0.018 | 0.76 |
| LightGBM | away | 0.015 | 1.12 |
| Ensemble | home | 0.021 | 1.08 |
| Ensemble | draw | 0.018 | 0.78 |
| Ensemble | away | 0.017 | 1.11 |

### Over 2.5 goals

| Model | Outcome | ECE | Slope |
| --- | --- | ---: | ---: |
| Poisson | yes | 0.043 | 0.60 |
| Dixon-Coles | yes | 0.043 | 0.60 |
| LightGBM | yes | 0.023 | 0.97 |
| Ensemble | yes | 0.023 | 0.86 |

### Both teams to score

| Model | Outcome | ECE | Slope |
| --- | --- | ---: | ---: |
| Poisson | yes | 0.041 | 0.57 |
| Dixon-Coles | yes | 0.039 | 0.57 |
| LightGBM | yes | 0.025 | 1.14 |
| Ensemble | yes | 0.026 | 0.95 |

## Goal distribution

| Measure | Poisson | Dixon-Coles |
| --- | ---: | ---: |
| Exact-score log loss | 2.8987 | 2.8993 |
| Goals RMSE | 1.1289 | 1.1289 |
| Mean home goals, predicted / actual | 1.518 / 1.536 | 1.518 / 1.536 |
| Mean away goals, predicted / actual | 1.213 / 1.240 | 1.213 / 1.240 |
| 0-0 rate, stated / observed | 0.072 / 0.061 | 0.074 / 0.061 |
| 1-1 rate, stated / observed | 0.112 / 0.121 | 0.114 / 0.121 |

| Total goals | Stated (Dixon-Coles) | Observed |
| ---: | ---: | ---: |
| 0 | 0.074 | 0.061 |
| 1 | 0.177 | 0.165 |
| 2 | 0.241 | 0.239 |
| 3 | 0.213 | 0.231 |
| 4 | 0.146 | 0.166 |
| 5 | 0.082 | 0.083 |
| 6 | 0.040 | 0.034 |

## Validation results

Used to select models, before the holdout was opened.

### Home / draw / away

| Model | Log loss | Brier | Difference from base rate (95% interval) |
| --- | ---: | ---: | --- |
| Base rate | 1.0719 | 0.6485 | n/a |
| Elo | 0.9920 | 0.5920 | -0.0800 (-0.0871 to -0.0730) |
| Poisson | 0.9910 | 0.5910 | -0.0810 (-0.0874 to -0.0747) |
| Dixon-Coles | 0.9905 | 0.5909 | -0.0815 (-0.0881 to -0.0750) |
| LightGBM | 0.9894 | 0.5899 | -0.0826 (-0.0892 to -0.0762) |
| Ensemble | 0.9892 | 0.5899 | -0.0828 (-0.0894 to -0.0764) |

Chosen: **LightGBM**. Ensemble against best single model: -0.0002 (-0.0010 to +0.0005).

### Over 2.5 goals

| Model | Log loss | Brier | Difference from base rate (95% interval) |
| --- | ---: | ---: | --- |
| Base rate | 0.6889 | 0.2479 | n/a |
| Poisson | 0.6815 | 0.2442 | -0.0074 (-0.0111 to -0.0037) |
| Dixon-Coles | 0.6815 | 0.2442 | -0.0074 (-0.0111 to -0.0037) |
| LightGBM | 0.6788 | 0.2429 | -0.0101 (-0.0123 to -0.0078) |
| Ensemble | 0.6785 | 0.2428 | -0.0105 (-0.0130 to -0.0079) |

Chosen: **LightGBM**. Ensemble against best single model: -0.0004 (-0.0009 to +0.0001).

### Both teams to score

| Model | Log loss | Brier | Difference from base rate (95% interval) |
| --- | ---: | ---: | --- |
| Base rate | 0.6905 | 0.2487 | n/a |
| Poisson | 0.6899 | 0.2483 | -0.0006 (-0.0034 to +0.0022) |
| Dixon-Coles | 0.6898 | 0.2483 | -0.0007 (-0.0034 to +0.0019) |
| LightGBM | 0.6873 | 0.2471 | -0.0032 (-0.0047 to -0.0016) |
| Ensemble | 0.6871 | 0.2470 | -0.0034 (-0.0051 to -0.0017) |

Chosen: **LightGBM**. Ensemble against best single model: -0.0002 (-0.0007 to +0.0002).

## Chosen settings

```json
{
 "goal": {
  "decay_per_day": 0.002,
  "ridge": 3.0,
  "lookback_days": 1460,
  "dixon_coles": true
 },
 "elo": {
  "k": 30.0,
  "home_advantage": 65.0,
  "season_regression": 0.15,
  "promoted_gap": 100.0,
  "use_margin": true
 },
 "gbm": {
  "num_leaves": 5,
  "learning_rate": 0.03,
  "rounds": 100,
  "min_child_samples": 200,
  "refit_days": 182,
  "first_train_rows": 3000
 },
 "ensemble_weights": {
  "1x2": 0.5,
  "over25": 0.75,
  "btts": 0.75
 }
}
```
