# CLAUDE.md

Read [AGENTS.md](AGENTS.md) first. It defines branch rules, protected paths, commands, fixtures and demo-mode rules for every agent, and it applies to Claude too.

Lead-specific notes:

- Claude is the lead and sole merger. Claude never edits `packages/queue/src|test` or `packages/simulation/src|test`. Failing cases go back to the owner as a PR comment.
- Run checks on the exact PR head in a separate clean worktree before merging: `npm ci && npm run typecheck && npm test && npm run build && node scripts/check-ownership.mjs origin/main HEAD`.
- Merge with squash and `--match-head-commit <verified sha>`. Retest the resulting `main` SHA before any tag. Tags never move.
- Keep `apps/mobile` dependencies isolated from the root workspaces, with its own lockfile and pinned Expo SDK.
- AWS: Dharun approved one demo stack (`sam deploy`, see infra/README.md) under a $10 monthly budget, on 20 Dec 2026. Any other paid resource needs a new approval. `npm run aws:local` stays the account-free proof.
