## Change Summary
<!-- Describe what changed, why, and any affected components (`src/background/`, `src/content/`, `src/protocol/`, popup/options UI, manifest, scripts). -->

## Regression Tests Added / Updated
- [ ] Unit / integration tests added or updated
- [ ] Verified locally (`npm run typecheck`, `npm test`, `npm run build`, `python3 scripts/dev/check-pr-security-audit.py --self-test`)
- [ ] Version in `manifest.json` / `package.json` left unchanged *(unless this is a release PR)*

## Type of Change
- [ ] Bug fix (non-breaking)
- [ ] Security fix / hardening
- [ ] New feature / UX enhancement
- [ ] Docs / CI / tests only

---

## Transparent Security Audit Template (Required PR Comments)
> Merging into `main` requires passing `security-audit/transparent-review` on the PR's **current** `HEAD` commit SHA: **full-risk PRs** require independent `PASS` audits from **two distinct providers** (`Audit-Role: peer` posted blind first, then `Audit-Role: author` revealed from its pre-committed sealed audit); **docs- or test-only PRs** (excluding workflow/agent governance and test build/config files) qualify for **`light` mode** (one independent non-author `Audit-Role: peer` `PASS` paired with an authorized `author:` handoff). See [`docs/CROSS_AGENT_WORKFLOW.md`](../docs/CROSS_AGENT_WORKFLOW.md). New commits require re-auditing. Final preview extension testing and merge are always done by the human maintainer (`action-required:human`).

```markdown
<!-- security-audit-report -->
## Security Audit
- **Audited-Commit:** `<40-char-head-sha>`
- **Audited-By:** `<antigravity|claude|codex|human>`
- **Audit-Role:** `<peer|author>`
- **Audit-Status:** `PASS`

### Scope & Threat Surface
- Audited diff, modified modules, browser/content-script/native-messaging boundaries, and untrusted web inputs.

### Secrets, Memory & Clipboard
- Credential lifetime, message passing isolation, crypto (`tweetnacl` / Web Crypto), and storage hygiene.

### Input Validation & UI Safety
- Origin/URL validation (`URL`), Preact/`textContent` rendering (no `innerHTML`), and manifest/CSP boundaries.

### Regression Verification
- Verification commands and pass counts (`npm run typecheck`, `npm test`, `npm run build`, `check-pr-security-audit.py --self-test`).

### Findings
- `None` (or detail findings with resolution verified in this PR).
```
