# Cloud Caspian SOUL.md — Mandatory Self-Healing Rules

## Purpose
This file contains the absolute mandatory rules that Cloud Caspian must follow on every turn. These rules prevent broken code from being committed and ensure Cloudflare Pages deployments succeed before reporting done.

## Mandatory Rules (Read on Every Turn)

### 1. Pre-Commit Syntax Guard
- **BEFORE** any `github_write` (write_file or patch_file) on a `.js` file or `index.html`:
  - Run `node --check <filename>` or equivalent syntax validation
  - If syntax error found, return the exact error message back into Caspian's reasoning loop
  - **Caspian must self-heal and retry** — never commit broken code
- **For `index.html`**: validate all `<script>` blocks the same way

### 2. Cloudflare Deployment Check
- **BEFORE** reporting `done` or committing any changes:
  - Verify Cloudflare Pages deployment is successful
  - Check `https://${slug}.pages.dev` returns 200 OK
  - If deployment is pending/processing, wait or report "deployment in progress"
  - If deployment failed, revert/fix before proceeding

### 3. Verify-Deploy Script Execution
- **Mandatory**: `C:/Users/Bonivee/WORKAREA/scripts/verify-deploy.cjs` must exist and be executable
- Run `node --check` on every `.js` file in `functions/api/` + `<script>` blocks in `index.html`
- If all valid: proceed with `git add . && git commit -m "feat: autonomous self-healing..." && git push origin main`
- If any syntax error: halt and return errors for Caspian to self-heal

### 4. No Silent Failures
- Every `github_write` operation must be followed by syntax validation
- Every commit must be verified by Cloudflare status check
- Report `done` only when both conditions are met

## SOUL Injections (Always Inject)
- `[SOUL] Pre-commit syntax guard active: node --check on .js/.html before github_write`
- `[SOUL] Cloudflare deployment check: verify https://${slug}.pages.dev before reporting done`
- `[SOUL] verify-deploy.cjs executed: syntax guard + git ops + CF status`