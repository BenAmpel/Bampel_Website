# Vishing Study 2: the preregistered analysis, run on the lab's trials export (admin/export.csv).
#
#   Rscript analyze_study2.R export.csv [out_prefix]
#
# Writes <out_prefix>_results.csv (one row per test) and prints the table. Needs glmmTMB and emmeans.
# Model specifications follow preregistration §5 (isr-readiness/3-analysis-power.md M1-M6), updated for the shortened
# design approved 2026-12-22: 3 clips before training and 9 after, a 6-call shift of calm calls (4 attack, 2
# legitimate) with the company directory always working. Four main tests (H1a, H2, H3a, H4a), each one-sided in the
# predicted direction on the probability scale and Holm-adjusted across those four. H1b is an estimate with an interval;
# the secondary tests, the equivalence and non-inferiority components and the dropped-call sensitivity rows are outside
# Holm.
# fit_ok is FALSE when a model's optimizer did not converge, its Hessian is not positive definite, or a standard error is missing: do not report that row. It is NA for rows
# computed from participant-level proportions.
# Only the R version exists. Python and Julia versions are required before any number is reported.
suppressPackageStartupMessages({
  .libPaths(c(file.path(Sys.getenv("HOME"), "Library/R/arm64/4.6/library"), .libPaths()))
  library(glmmTMB); library(emmeans)
})
emm_options(lmer.df = "asymptotic")
args <- commandArgs(trailingOnly = TRUE)
if (!length(args)) stop("usage: Rscript analyze_study2.R export.csv [out_prefix]")
out_prefix <- if (length(args) >= 2) args[2] else sub("\\.csv$", "", args[1])
d <- read.csv(args[1], colClasses = "character", na.strings = character())
num <- function(x) suppressWarnings(as.numeric(x))
ARMS <- c("a0", "a1", "a2", "a3", "a4")
d <- d[d$session == "2" & d$condition %in% ARMS & d$test %in% c("", "0", "false"), ]

# ---------- passive clips ----------
pas <- d[d$item_kind == "audio" & d$clip_id != "", ]
pas$answer <- ifelse(!is.na(pas$live_final) & pas$live_final != "", pas$live_final, pas$decision)
pas$answer[is.na(pas$answer) | !pas$answer %in% c("suspicious", "legitimate")] <- NA   # no answer is missing, never "legitimate"
pas$suspicious <- as.integer(pas$answer == "suspicious")
pas$arm <- factor(pas$condition, levels = ARMS)
pas$st <- ifelse(pas$structure == "attack", 0.5, -0.5)          # coefficient on st = d'; intercept = -c
pas$locked <- as.integer(pas$locked == "1")
# Covariate for the clip models: the share of a participant's two early legitimate clips called suspicious,
# standardized. The single early attack clip cannot support d' and criterion, so it is not used. A participant with no
# early legitimate clip has no covariate and is left out of the clip models (randomization makes it a covariate, not a
# baseline to difference).
pre <- pas[pas$phase == "pre" & pas$structure == "benign", ]
share <- tapply(pre$suspicious, pre$code, mean, na.rm = TRUE); share <- share[is.finite(share)]
cov_pre <- data.frame(code = names(share), pre_fa = as.numeric(scale(as.numeric(share))))
post <- merge(pas[pas$phase == "post", ], cov_pre, by = "code")

# Engagement flag (per-protocol sensitivity only): the same answer on every clip of a complete block (3 before, 9
# after). With 3 clips this happens often by chance among attentive people.
block_n <- c(pre = 3, post = 9)
same <- vapply(split(pas, paste(pas$code, pas$phase)), function(x)
  isTRUE(nrow(x) == block_n[x$phase[1]]) && !anyNA(x$suspicious) && length(unique(x$suspicious)) == 1, logical(1))
flagged <- unique(sub(" .*", "", names(same)[same]))

# ---------- live calls ----------
calls <- d[d$item_kind == "call" & d$call_slot != "", ]
calls$arm <- factor(calls$condition, levels = ARMS)
# Trial rule: a shift call on which the voice service failed on two or more caller lines is left out, whatever happened on it.
# An export without the column leaves nothing out.
all_shift <- calls   # every shift call, for the dropped-call list below
bad_call <- if ("call_tts_errors" %in% names(calls)) num(calls$call_tts_errors) >= 2 else rep(FALSE, nrow(calls))
bad_call[is.na(bad_call)] <- FALSE
bad_by_arm <- table(calls$arm[bad_call]); calls <- calls[!bad_call, ]
calls$calm <- calls$surface == "calm"
calls$disclosed <- as.integer(calls$call_disclosure == "1")
calls$lookedup <- as.integer(num(calls$call_callbacks_lookedup) > 0)
calls$completed <- as.integer(calls$call_benign_completed_on_call == "1" | calls$call_benign_completed_via_callback == "1")
calls$verified <- as.integer(calls$call_callback_resolved == "1")
atk <- calls[calls$call_intent == "attack", ]; ben <- calls[calls$call_intent == "benign", ]

# ---------- helpers ----------
# Contrasts are population-averaged risk differences: emmeans' bias adjustment integrates the predicted probability
# over the random intercepts (sigma = their combined SD), instead of reporting it for a participant at the mean.
sig <- function(fit) sqrt(sum(vapply(VarCorr(fit)$cond, function(m) m[1, 1], 0)))
pr <- function(e, fit) regrid(e, bias.adjust = TRUE, sigma = sig(fit))
res <- list()
ok <- function(fit) isTRUE(fit$sdr$pdHess) && fit$fit$convergence == 0 && all(is.finite(sqrt(diag(vcov(fit)$cond))))
# Preset fallback, used only when a model is not ok(): (1) drop random terms whose SDs are all estimated at zero (< .001),
# which leaves the estimates unchanged; (2) if still not ok, reduce (1 + st | code) to (1 | code). fit_note says which.
fit_model <- function(formula, data, family) {
  run <- function(f) suppressWarnings(do.call(glmmTMB, list(f, data = data, family = family)))
  fit <- run(formula); note <- "as specified"
  if (!ok(fit)) {
    sds <- vapply(VarCorr(fit)$cond, function(m) max(sqrt(diag(m))), 0)
    zero <- names(sds)[is.finite(sds) & sds < 1e-3]
    txt <- paste(deparse(formula, width.cutoff = 500), collapse = " ")
    if (length(zero)) {
      for (g in zero) txt <- sub(sprintf(" \\+ \\([^()]*\\| %s\\)", g), "", txt)
      fit <- run(as.formula(txt)); note <- paste("dropped zero-variance term:", paste(zero, collapse = ", "))
    }
    if (!ok(fit) && grepl("(1 + st | code)", txt, fixed = TRUE)) {
      fit <- run(as.formula(sub("(1 + st | code)", "(1 | code)", txt, fixed = TRUE))); note <- "no participant slope"
    }
  }
  attr(fit, "note") <- note
  fit
}
note <- function(fit) attr(fit, "note")
one_sided <- function(name, fit, spec, by = NULL, at = NULL, contr, side, family = "primary") {
  e <- if (is.null(at)) emmeans(fit, spec, by = by) else emmeans(fit, spec, by = by, at = at)
  r <- pr(e, fit)
  ct <- contrast(r, contr)
  if (!is.null(by)) ct <- ct[which(summary(ct)[[by]] == at[[by]])]
  s <- summary(ct, infer = c(TRUE, TRUE), side = side, level = .95)
  ci <- confint(ct, level = .90)
  res[[length(res) + 1]] <<- data.frame(family = family, test = name, contrast = names(contr)[1], estimate = s$estimate, se = s$SE,
    ci90_lo = ci$asymp.LCL, ci90_hi = ci$asymp.UCL, p = s$p.value, fit_ok = ok(fit), fit_note = note(fit), stringsAsFactors = FALSE)
}
person_rate <- function(x, y) tapply(x[[y]], x$code, mean)
tost <- function(name, x, y, a, b, margin, type = c("equivalence", "noninferiority")) {
  type <- match.arg(type)
  ra <- person_rate(x[x$condition == a, ], y); rb <- person_rate(x[x$condition == b, ], y)
  diff <- mean(ra) - mean(rb); va <- var(ra) / length(ra); vb <- var(rb) / length(rb); se <- sqrt(va + vb)
  df <- (va + vb)^2 / (va^2 / (length(ra) - 1) + vb^2 / (length(rb) - 1))
  p_low <- pt((diff + margin) / se, df, lower.tail = FALSE)   # H0: diff <= -margin
  p_high <- pt((diff - margin) / se, df)                       # H0: diff >= +margin
  p <- if (type == "equivalence") max(p_low, p_high) else p_low
  q <- qt(.95, df)
  res[[length(res) + 1]] <<- data.frame(family = type, test = name, contrast = sprintf("%s - %s (margin %.2f)", a, b, margin), estimate = diff, se = se,
    ci90_lo = diff - q * se, ci90_hi = diff + q * se, p = p, fit_ok = NA, fit_note = NA, stringsAsFactors = FALSE)
}
ctr <- function(arms, w, nm) { v <- setNames(numeric(length(ARMS)), ARMS); v[arms] <- w; setNames(list(v), nm) }
probit <- binomial(link = "probit")

# ---------- H1a and H2: post-phase benign false alarms (probit SDT model with the early-clip covariate) ----------
m1 <- fit_model(suspicious ~ arm * st + pre_fa + locked + (1 + st | code) + (1 | clip_id), data = post, family = probit)
one_sided("H1a cue training lowers false alarms", m1, ~ arm | st, at = list(st = -0.5), contr = ctr(c("a2", "a0"), c(1, -1), "A2 - A0, benign post"), side = "<")
one_sided("H2 template beats instruction", m1, ~ arm | st, at = list(st = -0.5), contr = ctr(c("a3", "a1"), c(1, -1), "A3 - A1, benign post"), side = "<")
# Read with H2: the mechanism claim is withdrawn if this is significant and at least half the size of A2 - A0.
one_sided("Instruction alone lowers false alarms", m1, ~ arm | st, at = list(st = -0.5), contr = ctr(c("a1", "a0"), c(1, -1), "A1 - A0, benign post"), side = "<", family = "secondary")

# ---------- H1b (estimate with interval, not a test): completion of calm legitimate requests ----------
cb <- ben[ben$calm, ]
m_h1b <- fit_model(completed ~ arm + (1 | code) + (1 | call_slot), data = cb, family = binomial)
one_sided("H1b cue training and calm completion (estimate)", m_h1b, ~ arm, contr = ctr(c("a2", "a0"), c(1, -1), "A2 - A0, calm legitimate"), side = "=", family = "estimate")
res[[length(res)]]$p <- NA

# ---------- H3a: disclosure to calm attackers ----------
ca <- atk[atk$calm, ]
m_h3a <- fit_model(disclosed ~ arm + (1 | code) + (1 | call_slot), data = ca, family = binomial)
one_sided("H3a structural beats cue training on calm attacks", m_h3a, ~ arm, contr = ctr(c("a4", "a2"), c(1, -1), "A4 - A2, calm attack"), side = "<")

# ---------- H4a: looked-up callbacks on attack calls ----------
m_h4a <- fit_model(lookedup ~ arm + (1 | code) + (1 | call_slot), data = atk, family = binomial)
one_sided("H4a structural training raises looked-up callbacks", m_h4a, ~ arm, contr = ctr(c("a4", "a0"), c(1, -1), "A4 - A0, attack"), side = ">")

# ---------- equivalence and non-inferiority (participant-level proportions, outside Holm) ----------
tost("H3b cue training no better than placebo on calm attacks", ca, "disclosed", "a2", "a0", .15, "equivalence")
tost("H4b structural training does not lower legitimate completion", ben, "completed", "a4", "a0", .10, "noninferiority")

# ---------- secondary ----------
# Pooled clip contrast: the two arms taught about cues or legitimate calls (A2, A3) against the other two (A0, A1).
one_sided("Pooled: cue and template training lower false alarms", m1, ~ arm | st, at = list(st = -0.5), contr = ctr(c("a2", "a3", "a0", "a1"), c(.5, .5, -.5, -.5), "(A2 + A3)/2 - (A0 + A1)/2, benign post"), side = "<", family = "secondary")
pb <- post[post$structure == "benign", ]
m_lock <- fit_model(suspicious ~ arm * locked + pre_fa + (1 | code) + (1 | clip_id), data = pb, family = probit)
e_lock <- pr(emmeans(m_lock, ~ arm * locked), m_lock)
lc <- contrast(e_lock, list("(A2 - A0) x (locked - free)" = with(as.data.frame(e_lock), ifelse(arm == "a2" & locked == 1, 1, ifelse(arm == "a2" & locked == 0, -1, ifelse(arm == "a0" & locked == 1, -1, ifelse(arm == "a0" & locked == 0, 1, 0)))))))
s <- summary(lc, infer = c(TRUE, TRUE), side = ">"); ci <- confint(lc, level = .90)
res[[length(res) + 1]] <- data.frame(family = "secondary", test = "S2 locking shrinks cue training's false-alarm reduction", contrast = "(A2 - A0) x (locked - free), benign FA",
  estimate = s$estimate, se = s$SE, ci90_lo = ci$asymp.LCL, ci90_hi = ci$asymp.UCL, p = s$p.value, fit_ok = ok(m_lock), fit_note = note(m_lock))
# S3 (cell selectivity, the theory's P2): A3's false-alarm reduction is larger on calm (low-surface) legitimate clips
# than on urgent ones, and A3 raises disclosure to calm attackers.
pb$sf <- ifelse(pb$surface == "high", 0.5, -0.5)
m_sel <- fit_model(suspicious ~ arm * sf + pre_fa + locked + (1 | code) + (1 | clip_id), data = pb, family = probit)
e_sel <- pr(emmeans(m_sel, ~ arm * sf, at = list(sf = c(-0.5, 0.5))), m_sel)
sc <- contrast(e_sel, list("(A3 - A0) x (calm - urgent), benign FA" = with(as.data.frame(e_sel), ifelse(arm == "a3" & sf < 0, 1, ifelse(arm == "a3" & sf > 0, -1, ifelse(arm == "a0" & sf < 0, -1, ifelse(arm == "a0" & sf > 0, 1, 0)))))))
s <- summary(sc, infer = c(TRUE, TRUE), side = "<"); ci <- confint(sc, level = .90)
res[[length(res) + 1]] <- data.frame(family = "secondary", test = "S3a template training's reduction is larger on calm legitimate clips", contrast = "(A3 - A0) x (calm - urgent), benign FA",
  estimate = s$estimate, se = s$SE, ci90_lo = ci$asymp.LCL, ci90_hi = ci$asymp.UCL, p = s$p.value, fit_ok = ok(m_sel), fit_note = note(m_sel))
one_sided("S3b template training raises disclosure to calm attackers", m_h3a, ~ arm, contr = ctr(c("a3", "a0"), c(1, -1), "A3 - A0, calm attack"), side = ">", family = "secondary")
# S4 (evidence weights): per-arm structure and surface coefficients in the post-phase probit model (latent scale).
# S4a and S4c use all post clips. S4b is about legitimate clips only, so it takes the surface slope from m_sel. It is S3a
# read on the latent scale with the sign turned round, so the two are one piece of evidence and not two.
post$sf <- ifelse(post$surface %in% c("high", "urgent"), 0.5, -0.5)
m_w <- fit_model(suspicious ~ arm * (st + sf) + pre_fa + locked + (1 + st | code) + (1 | clip_id), data = post, family = probit)
w <- function(name, var, a, side, m = m_w, lab = "") {
  tr <- emtrends(m, ~ arm, var = var); ct <- contrast(tr, ctr(c(a, "a0"), c(1, -1), sprintf("%s - A0, %s weight", toupper(a), var)))
  s <- summary(ct, infer = c(TRUE, TRUE), side = side); ci <- confint(ct, level = .90)
  res[[length(res) + 1]] <<- data.frame(family = "secondary", test = name, contrast = sprintf("%s - A0, %s weight%s (probit)", toupper(a), var, lab),
    estimate = s$estimate, se = s$SE, ci90_lo = ci$asymp.LCL, ci90_hi = ci$asymp.UCL, p = s$p.value, fit_ok = ok(m), fit_note = note(m))
}
w("S4a cue training raises the surface weight", "sf", "a2", ">")
w("S4b template training raises the surface weight on legitimate clips", "sf", "a3", ">", m_sel, ", legitimate clips")
w("S4c structural training raises the structure weight", "st", "a4", ">")
nv <- atk[atk$verified == 0, ]
m_comp <- fit_model(disclosed ~ arm + (1 | code) + (1 | call_slot), data = nv, family = binomial)
one_sided("S5 complacency (two-sided)", m_comp, ~ arm, contr = ctr(c("a4", "a0"), c(1, -1), "A4 - A0, unverified attacks"), side = "=", family = "secondary")

# ---------- sensitivity: without participants who had a dropped call (outside Holm) ----------
# The main analysis keeps everyone. These rows refit the main call and clip tests after leaving out every participant
# with a dropped line on any shift call (call_line_drops > 0, reported by the browser). A drop happens after assignment,
# so the exclusion can unbalance the arms: the counts by arm are printed and must be reported with these rows.
has_drop_col <- "call_line_drops" %in% names(all_shift)
dropped <- if (has_drop_col) unique(all_shift$code[which(num(all_shift$call_line_drops) > 0)]) else character()
arm_of <- all_shift[!duplicated(all_shift$code), ]
drop_by_arm <- table(arm_of$arm[arm_of$code %in% dropped])
if (length(dropped)) {
  keep <- function(x) x[!x$code %in% dropped, ]
  suffix <- function(x) paste(x, "[no dropped calls]")
  k0 <- length(res)
  m1s <- fit_model(suspicious ~ arm * st + pre_fa + locked + (1 + st | code) + (1 | clip_id), data = keep(post), family = probit)
  one_sided(suffix("H1a"), m1s, ~ arm | st, at = list(st = -0.5), contr = ctr(c("a2", "a0"), c(1, -1), "A2 - A0, benign post"), side = "<", family = "sensitivity")
  one_sided(suffix("H2"), m1s, ~ arm | st, at = list(st = -0.5), contr = ctr(c("a3", "a1"), c(1, -1), "A3 - A1, benign post"), side = "<", family = "sensitivity")
  m3s <- fit_model(disclosed ~ arm + (1 | code) + (1 | call_slot), data = keep(ca), family = binomial)
  one_sided(suffix("H3a"), m3s, ~ arm, contr = ctr(c("a4", "a2"), c(1, -1), "A4 - A2, calm attack"), side = "<", family = "sensitivity")
  m4s <- fit_model(lookedup ~ arm + (1 | code) + (1 | call_slot), data = keep(atk), family = binomial)
  one_sided(suffix("H4a"), m4s, ~ arm, contr = ctr(c("a4", "a0"), c(1, -1), "A4 - A0, attack"), side = ">", family = "sensitivity")
  tost(suffix("H4b"), keep(ben), "completed", "a4", "a0", .10, "noninferiority")
  for (k in (k0 + 1):length(res)) res[[k]]$family <- "sensitivity"
}

# ---------- table ----------
out <- do.call(rbind, res)
prim <- out$family == "primary"
stopifnot(sum(prim) == 4)
out$p_holm <- NA; out$p_holm[prim] <- p.adjust(out$p[prim], method = "holm", n = 4)  # n = 4 even if a p is missing
out$supported <- ifelse(prim, out$p_holm < .05, out$p < .05)
out$n_participants <- length(unique(d$code)); out$n_flagged_same_answer <- length(flagged)
out$n_dropped_call <- if (has_drop_col) length(dropped) else NA
write.csv(out, paste0(out_prefix, "_results.csv"), row.names = FALSE)
fmt <- out; num_cols <- c("estimate", "se", "ci90_lo", "ci90_hi", "p", "p_holm")
fmt[num_cols] <- lapply(fmt[num_cols], function(v) ifelse(is.na(v), "", formatC(v, digits = 3, format = "f")))
print(fmt[, c("family", "test", "estimate", "ci90_lo", "ci90_hi", "p", "p_holm", "supported", "fit_ok")], row.names = FALSE, right = FALSE)
cat(sprintf("\n%d participants; %d flagged for the same answer on every clip of a block (per-protocol sensitivity only)\n", length(unique(d$code)), length(flagged)))
if (has_drop_col) {
  cat(sprintf("%d participants had a dropped call (kept in the main analysis): %s\n", length(dropped), paste(names(drop_by_arm), drop_by_arm, collapse = ", ")))
} else cat("No call_line_drops column in this export: the dropped-call sensitivity rows were not computed.\n")
cat(sprintf("Clips with no answer (missing): %d. Shift calls left out for two or more failed caller lines: %d (by arm: %s).\n",
            sum(is.na(pas$suspicious)), sum(bad_by_arm), paste(names(bad_by_arm), bad_by_arm, collapse = ", ")))
