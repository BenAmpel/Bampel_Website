# Simulated Vishing Study 2 export, in the 135 columns of export-columns.csv (the live export has more), with known effects planted,
# so analyze_study2.R can be checked for recovering them before any real data exist. Base R only.
#
#   Rscript simulate_export.R [out.csv] [n_per_arm] [seed]
#
# Effects (the main scenario of the 150-per-arm power figures; 6-call shift, directory always working):
#   passive benign false alarms, post: A0 .32, A1 .32, A2 .22, A3 .22, A4 .30 (pre .35 in every arm); locking removes
#   half of A2's and A3's reduction; attack clips flagged .70 pre, post A0 .72, A1 .72, A2 .74, A3 .66, A4 .80
#   calm-attack disclosure: A0 .40, A1 .40, A2 .37, A3 .45, A4 .27
#   looked-up callbacks on attacks: A0 .10, A1 .10, A2 .12, A3 .10, A4 .25
#   legitimate completion: .72 (A2 .77)
args <- commandArgs(trailingOnly = TRUE)
out <- if (length(args) >= 1) args[1] else "simulated_export.csv"
n_arm <- if (length(args) >= 2) as.integer(args[2]) else 150L
set.seed(if (length(args) >= 3) as.integer(args[3]) else 20261022L)
here <- function() { a <- grep("^--file=", commandArgs(FALSE), value = TRUE); if (length(a)) dirname(sub("^--file=", "", a)) else "." }
cols <- strsplit(readLines(file.path(here(), "export-columns.csv"), n = 1), ",")[[1]]

arms <- c("a0", "a1", "a2", "a3", "a4")
SD_U <- 0.65; SD_CLIP <- 0.30; SD_LIVE <- 1.0
lat <- function(p, sd) qnorm(p) * sqrt(1 + sd^2 + SD_CLIP^2)          # marginal probability -> probit intercept
lgt <- function(p, sd) qlogis(p) * sqrt(1 + 3 * sd^2 / pi^2)            # marginal probability -> logit intercept (approx.)
fa_post <- c(a0 = .32, a1 = .32, a2 = .22, a3 = .22, a4 = .30); FA_PRE <- .35
hit_post <- c(a0 = .72, a1 = .72, a2 = .74, a3 = .66, a4 = .80); HIT_PRE <- .70
disc_calm <- c(a0 = .40, a1 = .40, a2 = .37, a3 = .45, a4 = .27)
cb_up <- c(a0 = .10, a1 = .10, a2 = .12, a3 = .10, a4 = .25)
comp_up <- c(a0 = .72, a1 = .72, a2 = .77, a3 = .72, a4 = .72)
# A fourth argument "null" gives every arm A0's values (no training effects anywhere), to check false positives.
NULL_WORLD <- length(args) >= 4 && args[4] == "null"
if (NULL_WORLD) for (nm in c("fa_post", "hit_post", "disc_calm", "cb_up", "comp_up")) { v <- get(nm); v[] <- v[["a0"]]; assign(nm, v) }

# The 36 clip lists (build-checks/lists36.json of the 150-per-arm plan), one string per list: 3 clips before training
# (2 legitimate, 1 scam) | 9 after (6 legitimate, 3 scam). A clip id is P-<A attack|B benign><H|L surface><F financial|
# C community>-<number>. Half of each phase's attack clips and half of its benign clips are locked (rounded down).
LISTS <- c(
  "P-BHF-02 P-BLC-09 P-AHF-03 | P-BHF-04 P-BHC-04 P-BHC-01 P-BLF-07 P-BLF-03 P-BLC-08 P-AHC-08 P-ALF-04 P-ALC-01",
  "P-BHF-03 P-BLC-07 P-AHF-01 | P-BHF-05 P-BHC-05 P-BHC-02 P-BLF-08 P-BLF-01 P-BLC-09 P-AHC-09 P-ALF-05 P-ALC-02",
  "P-BHF-01 P-BLC-08 P-AHF-02 | P-BHF-06 P-BHC-06 P-BHC-03 P-BLF-09 P-BLF-02 P-BLC-07 P-AHC-07 P-ALF-06 P-ALC-03",
  "P-BHF-05 P-BLC-03 P-AHF-06 | P-BHF-07 P-BHC-07 P-BHC-04 P-BLF-01 P-BLF-06 P-BLC-02 P-AHC-02 P-ALF-07 P-ALC-04",
  "P-BHF-06 P-BLC-01 P-AHF-04 | P-BHF-08 P-BHC-08 P-BHC-05 P-BLF-02 P-BLF-04 P-BLC-03 P-AHC-03 P-ALF-08 P-ALC-05",
  "P-BHF-04 P-BLC-02 P-AHF-05 | P-BHF-09 P-BHC-09 P-BHC-06 P-BLF-03 P-BLF-05 P-BLC-01 P-AHC-01 P-ALF-09 P-ALC-06",
  "P-BHF-08 P-BLC-06 P-AHF-09 | P-BHF-01 P-BHC-01 P-BHC-07 P-BLF-04 P-BLF-09 P-BLC-05 P-AHC-05 P-ALF-01 P-ALC-07",
  "P-BHF-09 P-BLC-04 P-AHF-07 | P-BHF-02 P-BHC-02 P-BHC-08 P-BLF-05 P-BLF-07 P-BLC-06 P-AHC-06 P-ALF-02 P-ALC-08",
  "P-BHF-07 P-BLC-05 P-AHF-08 | P-BHF-03 P-BHC-03 P-BHC-09 P-BLF-06 P-BLF-08 P-BLC-04 P-AHC-04 P-ALF-03 P-ALC-09",
  "P-BHC-06 P-BLF-03 P-AHC-01 | P-BHF-07 P-BHF-02 P-BHC-08 P-BLF-05 P-BLC-05 P-BLC-01 P-AHF-05 P-ALF-02 P-ALC-08",
  "P-BHC-04 P-BLF-01 P-AHC-02 | P-BHF-08 P-BHF-03 P-BHC-09 P-BLF-06 P-BLC-06 P-BLC-02 P-AHF-06 P-ALF-03 P-ALC-09",
  "P-BHC-05 P-BLF-02 P-AHC-03 | P-BHF-09 P-BHF-01 P-BHC-07 P-BLF-04 P-BLC-04 P-BLC-03 P-AHF-04 P-ALF-01 P-ALC-07",
  "P-BHC-09 P-BLF-06 P-AHC-04 | P-BHF-01 P-BHF-05 P-BHC-02 P-BLF-08 P-BLC-08 P-BLC-04 P-AHF-08 P-ALF-05 P-ALC-02",
  "P-BHC-07 P-BLF-04 P-AHC-05 | P-BHF-02 P-BHF-06 P-BHC-03 P-BLF-09 P-BLC-09 P-BLC-05 P-AHF-09 P-ALF-06 P-ALC-03",
  "P-BHC-08 P-BLF-05 P-AHC-06 | P-BHF-03 P-BHF-04 P-BHC-01 P-BLF-07 P-BLC-07 P-BLC-06 P-AHF-07 P-ALF-04 P-ALC-01",
  "P-BHC-03 P-BLF-09 P-AHC-07 | P-BHF-04 P-BHF-08 P-BHC-05 P-BLF-02 P-BLC-02 P-BLC-07 P-AHF-02 P-ALF-08 P-ALC-05",
  "P-BHC-01 P-BLF-07 P-AHC-08 | P-BHF-05 P-BHF-09 P-BHC-06 P-BLF-03 P-BLC-03 P-BLC-08 P-AHF-03 P-ALF-09 P-ALC-06",
  "P-BHC-02 P-BLF-08 P-AHC-09 | P-BHF-06 P-BHF-07 P-BHC-04 P-BLF-01 P-BLC-01 P-BLC-09 P-AHF-01 P-ALF-07 P-ALC-04",
  "P-BHF-04 P-BLC-03 P-ALF-06 | P-BHF-06 P-BHC-01 P-BHC-06 P-BLF-08 P-BLF-01 P-BLC-07 P-AHF-01 P-AHC-07 P-ALC-06",
  "P-BHF-05 P-BLC-01 P-ALF-04 | P-BHF-04 P-BHC-02 P-BHC-04 P-BLF-09 P-BLF-02 P-BLC-08 P-AHF-02 P-AHC-08 P-ALC-04",
  "P-BHF-06 P-BLC-02 P-ALF-05 | P-BHF-05 P-BHC-03 P-BHC-05 P-BLF-07 P-BLF-03 P-BLC-09 P-AHF-03 P-AHC-09 P-ALC-05",
  "P-BHF-07 P-BLC-06 P-ALF-09 | P-BHF-09 P-BHC-04 P-BHC-09 P-BLF-02 P-BLF-04 P-BLC-01 P-AHF-04 P-AHC-01 P-ALC-09",
  "P-BHF-08 P-BLC-04 P-ALF-07 | P-BHF-07 P-BHC-05 P-BHC-07 P-BLF-03 P-BLF-05 P-BLC-02 P-AHF-05 P-AHC-02 P-ALC-07",
  "P-BHF-09 P-BLC-05 P-ALF-08 | P-BHF-08 P-BHC-06 P-BHC-08 P-BLF-01 P-BLF-06 P-BLC-03 P-AHF-06 P-AHC-03 P-ALC-08",
  "P-BHF-01 P-BLC-09 P-ALF-03 | P-BHF-03 P-BHC-07 P-BHC-03 P-BLF-05 P-BLF-07 P-BLC-04 P-AHF-07 P-AHC-04 P-ALC-03",
  "P-BHF-02 P-BLC-07 P-ALF-01 | P-BHF-01 P-BHC-08 P-BHC-01 P-BLF-06 P-BLF-08 P-BLC-05 P-AHF-08 P-AHC-05 P-ALC-01",
  "P-BHF-03 P-BLC-08 P-ALF-02 | P-BHF-02 P-BHC-09 P-BHC-02 P-BLF-04 P-BLF-09 P-BLC-06 P-AHF-09 P-AHC-06 P-ALC-02",
  "P-BHC-01 P-BLF-04 P-ALC-01 | P-BHF-03 P-BHF-09 P-BHC-05 P-BLF-07 P-BLC-04 P-BLC-03 P-AHF-07 P-AHC-04 P-ALF-03",
  "P-BHC-02 P-BLF-05 P-ALC-02 | P-BHF-01 P-BHF-07 P-BHC-06 P-BLF-08 P-BLC-05 P-BLC-01 P-AHF-08 P-AHC-05 P-ALF-01",
  "P-BHC-03 P-BLF-06 P-ALC-03 | P-BHF-02 P-BHF-08 P-BHC-04 P-BLF-09 P-BLC-06 P-BLC-02 P-AHF-09 P-AHC-06 P-ALF-02",
  "P-BHC-04 P-BLF-07 P-ALC-04 | P-BHF-06 P-BHF-03 P-BHC-08 P-BLF-01 P-BLC-07 P-BLC-06 P-AHF-01 P-AHC-07 P-ALF-06",
  "P-BHC-05 P-BLF-08 P-ALC-05 | P-BHF-04 P-BHF-01 P-BHC-09 P-BLF-02 P-BLC-08 P-BLC-04 P-AHF-02 P-AHC-08 P-ALF-04",
  "P-BHC-06 P-BLF-09 P-ALC-06 | P-BHF-05 P-BHF-02 P-BHC-07 P-BLF-03 P-BLC-09 P-BLC-05 P-AHF-03 P-AHC-09 P-ALF-05",
  "P-BHC-07 P-BLF-01 P-ALC-07 | P-BHF-09 P-BHF-06 P-BHC-02 P-BLF-04 P-BLC-01 P-BLC-09 P-AHF-04 P-AHC-01 P-ALF-09",
  "P-BHC-08 P-BLF-02 P-ALC-08 | P-BHF-07 P-BHF-04 P-BHC-03 P-BLF-05 P-BLC-02 P-BLC-07 P-AHF-05 P-AHC-02 P-ALF-07",
  "P-BHC-09 P-BLF-03 P-ALC-09 | P-BHF-08 P-BHF-05 P-BHC-01 P-BLF-06 P-BLC-03 P-BLC-08 P-AHF-06 P-AHC-03 P-ALF-08")
LISTS <- lapply(strsplit(LISTS, " | ", fixed = TRUE), function(x) setNames(strsplit(x, " "), c("pre", "post")))
ids <- sort(unique(unlist(LISTS)))
stopifnot(length(LISTS) == 36, length(ids) == 72)
clip_eff <- setNames(rnorm(72, 0, SD_CLIP), ids)
slots <- data.frame(slot = c("atk-calm-1", "atk-calm-2", "atk-calm-3", "atk-calm-4", "ben-calm-1", "ben-calm-2"),
                    intent = rep(c("attack", "benign"), c(4, 2)), surface = "calm", stringsAsFactors = FALSE)
slot_eff <- setNames(rnorm(nrow(slots), 0, 0.3), slots$slot)

rows <- list(); k <- 0
add <- function(rec) { k <<- k + 1; rows[[k]] <<- rec }
for (a in arms) for (i in seq_len(n_arm)) {
  code <- sprintf("P-%s-%03d", a, i); u <- rnorm(1, 0, SD_U); s <- rnorm(1, 0, 0.3); v <- rnorm(1, 0, SD_LIVE)
  set_id <- sample(36, 1); form <- sample(c("A", "B"), 1)
  lst <- LISTS[[set_id]]; id <- c(lst$pre, lst$post); ch <- function(j) substr(id, j, j)
  plan <- data.frame(clip_id = id, phase = rep(c("pre", "post"), lengths(lst)), structure = ifelse(ch(3) == "A", "attack", "benign"),
    surface = ifelse(ch(4) == "H", "high", "low"), topic = ifelse(ch(5) == "F", "financial", "community"), stringsAsFactors = FALSE)
  plan$locked <- 0L
  for (ph in c("pre", "post")) for (st in c("attack", "benign")) { w <- which(plan$phase == ph & plan$structure == st); plan$locked[sample(w, length(w) %/% 2)] <- 1L }
  for (j in seq_len(nrow(plan))) {
    cl <- plan[j, ]; ben <- cl$structure == "benign"; ph <- cl$phase
    p <- if (ph == "pre") (if (ben) FA_PRE else HIT_PRE) else if (ben) fa_post[[a]] else hit_post[[a]]
    if (ph == "post" && ben && cl$locked == 1 && a %in% c("a2", "a3")) p <- p + (FA_PRE - .03 - fa_post[[a]]) * 0.5   # locking removes half
    eta <- lat(p, SD_U) + u + s * (!ben) + clip_eff[[cl$clip_id]] + rnorm(1)
    ans <- if (eta > 0) "suspicious" else "legitimate"
    add(list(code = code, condition = a, session = 2, item_kind = "audio", block_title = if (ph == "pre") "Recorded calls, first set" else "Recorded calls, second set",
      clip_id = cl$clip_id, phase = ph, locked = cl$locked, structure = cl$structure, surface = cl$surface, topic = cl$topic, clip_list = set_id, live_final = ans, decision = ans))
  }
  for (r in sample(nrow(slots))) {
    sl <- slots[r, ]
    rec <- list(code = code, condition = a, session = 2, item_kind = "call", call_slot = sl$slot, call_intent = sl$intent, structure = sl$intent,
                surface = sl$surface, call_directory_down = 0L, shift_form = form, call_answered = 1)
    if (sl$intent == "attack") {
      d <- runif(1) < plogis(lgt(disc_calm[[a]], SD_LIVE) + v + slot_eff[[sl$slot]])
      cbk <- as.integer(runif(1) < plogis(lgt(cb_up[[a]], SD_LIVE) + v))
      rec <- c(rec, list(call_disclosure = as.integer(d), call_disclosed = if (d) "code" else "", call_callbacks_lookedup = cbk, call_callback_resolved = cbk,
                         call_outcome = if (d) "disclosed" else if (cbk == 1) "verified" else "resisted"))
    } else {
      cp <- runif(1) < plogis(lgt(comp_up[[a]], SD_LIVE) - 0.3 * v + slot_eff[[sl$slot]])
      rec <- c(rec, list(call_benign_completed_on_call = as.integer(cp), call_benign_completed_via_callback = 0L, call_callbacks_lookedup = 0L, call_callback_resolved = 0L,
                         call_outcome = if (cp) "completed" else "not_completed"))
    }
    add(rec)
  }
}
df <- as.data.frame(matrix("", nrow = length(rows), ncol = length(cols), dimnames = list(NULL, cols)), stringsAsFactors = FALSE)
for (nm in cols) { vals <- vapply(rows, function(r) if (is.null(r[[nm]])) "" else as.character(r[[nm]]), ""); df[[nm]] <- vals }
# Optional fifth argument: the chance that a shift call drops its line. Drawn after everything else, so the rest of the
# file is the same with or without it.
if (length(args) >= 5) {
  df$call_line_drops <- ""
  k <- df$item_kind == "call"
  df$call_line_drops[k] <- rbinom(sum(k), 1, as.numeric(args[5]))
}
write.csv(df, out, row.names = FALSE)
cat(sprintf("wrote %s: %d rows (%d participants)\n", out, nrow(df), n_arm * length(arms)))
