# Vishing Study 2 analysis

The preregistered analysis, written before any data exist and checked on simulated exports in the platform's exact
format.

**Design (approved 2026-12-22):** five arms (A0 active placebo, A1 instruction only, A2 cue based, A3 legitimate
template, A4 structural rule plus verification); 3 clips before training (2 legitimate, 1 scam) and 9 after (6
legitimate, 3 scam), assigned by 36 lists; a 6-call shift (`atk-calm-1` to `-4`, `ben-calm-1`, `-2`) with the company
directory always working.

**Main tests, Holm over four:** H1a (A2 vs A0, false alarms on legitimate clips after training), H2 (A3 vs A1, same
outcome), H3a (A4 vs A2, discloses on calm scam calls), H4a (A4 vs A0, looks up the number on scam calls).
**Secondary:** H1b (estimate with interval only), H4b (non-inferiority), pooled clips (A2 and A3 vs A0 and A1), S2,
S3a, S3b, S4, S5, H3b. The clip models adjust for the share of the two early legitimate clips called suspicious.

**Not yet replicated:** only the R version exists. Python and Julia versions are not written yet and are required
before anything is reported.

| File | What it does |
|---|---|
| `analyze_study2.R` | The preregistered tests (H1 to H4, pooled clips and S2 to S5) on the lab's trials export (`admin/export.csv`). Writes `<prefix>_results.csv`. |
| `simulate_export.R` | A simulated export in the 135 columns of `export-columns.csv` (a subset: the live export has since gained columns, so read by name), with known effects planted, or none (`null`). |
| `summarize_validation.R` | Recovery of the planted effects and the false-positive rate across many simulated runs. |
| `export-columns.csv` | The export header the simulator copies; refresh it from a real export if the platform adds columns. |

```bash
Rscript simulate_export.R sim.csv 150 11            # planted effects, 150 per arm, seed 11
Rscript simulate_export.R null.csv 150 11 null      # no effects
Rscript analyze_study2.R sim.csv sim                # writes sim_results.csv
Rscript summarize_validation.R <folder of *_results.csv>
```

In `<prefix>_results.csv`, `fit_ok` is FALSE when a model did not converge or its Hessian is not positive definite: do not
report that row. With 9 clips after training (3 of them scams) the `(1 + st | code)` slope is weakly identified, in the
`m1` model (H1a, H2, pooled) and the S4 model; seen at 80 per arm.

Needs R with glmmTMB and emmeans (glmmTMB needs nloptr, which needs NLopt: `brew install nlopt pkg-config`).

Estimands are population-averaged risk differences: emmeans' bias adjustment integrates over each model's random
intercepts, so a contrast is the difference in rates across participants, not for a participant at the mean.
