---
title: Voice phishing (vishing) research
summary: How we detect voice phishing calls with audio models and train people to hear them, from the VishGPT detector in MIS Quarterly to prosody training and a deepfake teaching case.
date: 2026-12-20
share: false
commentable: false
editable: false
---

Voice phishing (vishing) uses phone and audio calls to steal sensitive information from victims. Attackers increasingly
use synthetic voices, while most security training still teaches people to spot suspicious emails. Our vishing work has
two halves: detecting scam calls automatically, and helping people judge the calls they receive.

## Detecting vishing calls

[Automatically Detecting Voice Phishing: A Large Audio Model Approach](/journal_publication/voice-phishing-misq/)
(*MIS Quarterly*, 2026) proposes the vishing generative pretrained transformer (VishGPT). VishGPT fine-tunes a large
audio model with reinforcement learning and pretrains it on synthetic data, which helps with the shortage of vishing
datasets. In benchmark experiments it reached 86.18% accuracy and an 87.74% F1-score, ahead of state-of-the-art vishing
detection and audio classification models. The paper also adds two design principles to the IS knowledge base: a custom
proximal policy optimization (PPO) reward function and synthetic pretraining.

## Training people to hear it

[Prosody Training for Lowering Vishing Susceptibility](/conference_publication/prosody-vishing-icis-2026/) (ICIS 2026,
with J. Buckman) tests audio training on prosody (the rhythm, stress and intonation of speech). We scored a three-arm
pilot (N = 27) with signal detection theory. It separates how well people tell scam calls from real ones
(sensitivity, d′) from how readily they call something a scam (criterion, c). Sensitivity did not change. However,
participants became more conservative (Δc = +0.328, p < .001): they flagged fewer calls as scams, with fewer hits and
fewer false alarms. They also reported higher perceived vulnerability and response efficacy.

## Teaching the threat

[Seeing Is Not Believing: A Deepfake Video Call Scam at Pan-Asia Trading](/journal_publication/deepfake-jise/)
(*Journal of Information Systems Education*, 2026) is a teaching case. A finance officer joins a video call with what
looks and sounds like her CFO, but the face and voice are a deepfake. Students trace the failures in identity,
authentication and authorization, then design verification controls.

## Related resources

- **Publications:** [all papers](/publications/) and the [research overview](/research/).
- **Datasets:** [cybersecurity datasets for student projects](/ccair/students/data/), a catalog of public datasets with
  access, license and known weaknesses.
- **In progress:** "A Signal Detection Perspective of Voice Phishing Training" (working paper, with J. Buckman).
