# HERMES Brain — Self-Healing & Deployment Gate

Same content as SOUL.md — the autonomous verification and deployment gate rules.

## Deployment Gate Check
Run `node scripts/verify-deploy.js` before any push.

## Self-Healing Rule
If verification fails, auto-fix and re-verify. If unresolved, notify user.