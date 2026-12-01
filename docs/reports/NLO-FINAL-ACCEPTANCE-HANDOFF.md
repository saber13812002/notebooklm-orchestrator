# NLO — Final Acceptance & Go-Live Handoff Report (2026-12-01)

## 1. Executive summary

`main @ 2bf4819eaf4ef460754eb087b4b754e4b08b9ba1` is deployed and healthy on
production `172.30.0.133` (host `AI-TOOLS`, systemd service `nlo`): all code,
build, and API/contract gates **PASS** (714/714 tests, OpenAPI contract-tested,
bundle/relay/webhook surface verified). The live-provider gate (M02-C) is
**BLOCKED** on the owner's egress-region fix — both VLESS nodes egress from a
NotebookLM-unsupported region, so session verification cannot succeed.
Wiki.js publication and the GitLab mirror remain **WAITING_FOR_OWNER**
(credentials not yet provided; readiness docs verified).

## 2. Execution flags (as authorized by owner 2026-12-01)

| Flag                                 | Value | State                                                                                                             |
| ------------------------------------ | ----- | ----------------------------------------------------------------------------------------------------------------- |
| `DEPLOY_PRODUCTION_M08_H`            | YES   | **Done** — `2bf4819` live on `172.30.0.133`                                                                       |
| `UNBLOCK_AND_RUN_ONE_LIVE_JOB_M02_C` | YES   | **Partially done** — account enabled, xray healthy; session verify blocked on egress region (see M02-C row below) |
| `PUBLISH_WIKIJS_M08_E`               | SKIP  | Not executed (owner skipped; readiness doc verified)                                                              |
| `SYNC_GITLAB_M08_A`                  | SKIP  | Not executed (owner skipped; readiness doc verified)                                                              |

## 3. Final Acceptance & Go-Live Checklist

| #   | Criterion                              | Status            | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --- | -------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Code & Build Gate                      | PASS              | typecheck exit 0 (3 workspaces); lint exit 0; format:check exit 0 (after prettier fix to NLO-MASTER-EXECUTION-STATUS.md); build exit 0 (vite 1853 modules); npm test 714/714 (159 shared + 525 server + 30 web), no flakes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 2   | API & Contract Gate                    | PASS              | OpenAPI 3.0 served at /api/v1/openapi.json (200, 109 KB, contract-tested no-drift in openapi-v1.test.ts); POST /api/v1/bundles with 5 item types (deep_dive, audio_summary, text_summary, blog_post, short_video) + language; /stream HTTP Range 200/206 + X-Relay-Host; /relay?public=1 returns {url,sizeBytes,sha256}; /bundle-prompts?language=fa 200; bundle.completed HMAC webhook (x-nlo-signature t=,v1=); rag + botGate metadata verified (docs/integrations/RAG_BALE_TELEGRAM_INTEGRATION.md)                                                                                                                                                                                                                                                            |
| 3   | Production Runtime Gate (172.30.0.133) | PASS              | service active on 2bf4819 (forward-deployed 2026-12-01T17:52Z from f96a9de); loopback-only 127.0.0.1:4870 (ss verified); migrations 0001–0010 applied (0008–0010 applied at boot 17:52:35Z); DB/env/vault/sessions backup at data/backups/pre-m08h-20261201T175143Z/; FFmpeg 6.1.1 /usr/bin/ffmpeg; NLO_RELAY_BASE_URL=https://rag.ai.ismc.ir added; /api/health + /api/health/ready 200; 525/525 server tests passed on host. Report: docs/reports/NLO-M08H-FORWARD-DEPLOY-REPORT.md. Rollback: ROLLBACK=1 bash deploy/deploy.sh f96a9de                                                                                                                                                                                                                         |
| 4   | Live Provider Gate (M02-C)             | BLOCKED           | xray binary healthy (v26.3.27; prior 0xC0000005 was transient, not reproduced); VLESS tunnels start and route; account acc_f95b0872c0d344cc enabled (0→1); session verify FAILED: NotebookLM region/anti-abuse gate — egress IPs of both VLESS nodes (api3.av-up.ir, eng1.av-up.ir) are in an unsupported region, request redirected to https://notebook.google/ landing page (location=unsupported); session last_verified_at still 2026-11-15 (16 days stale, isUsable()=false); NO live job executed (would have been fail-closed/invalid anyway); owner action required: VLESS node with supported-region egress (or browser re-login from supported network), then re-verify session + run 1 controlled live job per docs/reports/NLO-M02-LIVE-ACCEPTANCE.md |
| 5   | External Integration & Docs Gate       | WAITING_FOR_OWNER | RAG token + webhook bootstrap documented (docs/integrations/RAG_BALE_TELEGRAM_INTEGRATION.md Steps 1-2, runnable example docs/api/examples/bundle-rag-bot.sh); token NOT yet issued for rag.ai.ismc.ir (owner to run bootstrap + POST /api/v1/tokens in production); webhook NOT yet registered; Bale/Telegram relay flow documented (relay?public=1 → {url,sizeBytes,sha256}); Wiki.js: 17 pages ready in docs/wiki/, publication documented (docs/deployment/WIKIJS_PUBLICATION_READY.md) but NOT executed — needs WIKI_URL=https://docs.ai.ismc.ir + WIKI_TOKEN; GitLab mirror: documented (docs/deployment/GITLAB_MIRROR_READY.md) but NOT executed — needs GITLAB_URL + GITLAB_TOKEN                                                                         |

## 4. What was executed in this pass

- Baseline verification on `main @ 2bf4819`: typecheck, lint, format:check
  (after prettier fix), build, `npm test` 714/714.
- `xray` diagnosis: v26.3.27 healthy; prior `0xC0000005` crash reproduced as
  transient (not reproducible on demand).
- M02-C unblock attempt: pre-unblock DB backup; account
  `acc_f95b0872c0d344cc` enabled (0→1); VLESS tunnels started; session verify
  attempted → **blocked by NotebookLM region/anti-abuse gate** (evidence
  recorded; no live job executed).
- Integration docs: `docs/integrations/RAG_BALE_TELEGRAM_INTEGRATION.md`
  (turnkey RAG + Bale/Telegram wiring) and runnable example
  `docs/api/examples/bundle-rag-bot.sh`.
- M08-H production forward deploy: pre-deploy hot backup, `deploy.sh` to
  `2bf4819` from `f96a9de`, smoke checks, 525/525 on-host tests, rollback
  documented. Report: `docs/reports/NLO-M08H-FORWARD-DEPLOY-REPORT.md`.
- This handoff report.

## 5. Owner action items (to go fully live)

1. Provide a VLESS node whose egress IP is in a NotebookLM-supported region
   (or re-login from such a network), then re-run session verify (target:
   `state=AUTHENTICATED`, `last_verified_at` < 10 min) and execute 1
   controlled live job (expect `provenance: "real"`) per
   `docs/reports/NLO-M02-LIVE-ACCEPTANCE.md`.
2. Issue the RAG token + register the webhook in production
   (`docs/integrations/RAG_BALE_TELEGRAM_INTEGRATION.md` Steps 1–2) and
   confirm a test bundle end-to-end.
3. Provide `WIKI_TOKEN` (and confirm `WIKI_URL=https://docs.ai.ismc.ir`) to
   publish the 17 wiki pages per `docs/deployment/WIKIJS_PUBLICATION_READY.md`.
4. Provide `GITLAB_URL` + `GITLAB_TOKEN` to create the mirror project and run
   the one-way sync per `docs/deployment/GITLAB_MIRROR_READY.md`.

## 6. Verification level (honest, per AGENTS.md §5)

Unit/Integration/E2E (mock) passed: 714/714. Deploy + production health
verified: PASS. Live NotebookLM execution: **NOT verified in this pass
(blocked)**. No live results were fabricated.

## 7. Rollback

From `docs/reports/NLO-M08H-FORWARD-DEPLOY-REPORT.md` §5:

```bash
# Code rollback (previous actually-running good commit):
ssh s52
cd /home/saber/saberprojects/notebooklm-orchestrator
ROLLBACK=1 bash deploy/deploy.sh f96a9de
```

```bash
# DB rollback — ONLY if corruption is confirmed:
sudo systemctl stop nlo
cp data/nlo.sqlite "data/nlo.sqlite.pre-restore-$(date -u +%Y%m%dT%H%M%SZ)"
cp data/backups/pre-m08h-20261201T175143Z/nlo.sqlite data/nlo.sqlite
sudo systemctl start nlo
curl -sf http://127.0.0.1:4870/api/health && curl -sf http://127.0.0.1:4870/api/health/ready
```
