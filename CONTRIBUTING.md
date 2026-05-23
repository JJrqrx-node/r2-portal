# Contributing to r2-portal

Thanks for your interest in r2-portal — the community-run web frontend for
R-Squared (RQRX) and the EES bridge between R-Squared and Ethereum mainnet.

This is a small project. We prefer surgical fixes over sweeping rewrites, and
we ship deliberately. Read this whole file before opening your first PR.

## Ground rules

- **Be respectful.** No personal attacks, slurs, or harassment. We will
  remove contributions and ban repeat offenders without further discussion.
- **One concern per PR.** Bug fixes, refactors, and new features go in
  separate PRs. Drive-by formatting changes inside a feature PR will be
  rejected — open a separate cleanup PR.
- **Match the existing style.** Read a few files in the area you are
  changing and follow what you see. The codebase is consistent on purpose.
- **Never commit secrets.** Real values live in Vercel only. If you commit a
  key by accident, tell us immediately (see SECURITY.md).

## Setup

```bash
git clone https://github.com/JJrqrx-node/r2-portal.git
cd r2-portal
nvm use            # picks up .nvmrc (Node 20)
npm ci             # exact lockfile install
cp .env.example .env.local   # fill in only what you need
npm run dev        # http://localhost:5173
```

The dev server runs the full UI. Bridge operations and registrar signup
require server-side environment variables and a live RQRX node — most UI
work does not need them.

## Branches and commits

- Branch from `main`. Name branches `fix/short-description`,
  `feat/short-description`, or `docs/short-description`.
- Write commit messages in the imperative mood: "Add CSP header" not
  "Added CSP header" or "Adds CSP header".
- Keep commits focused. Small, reviewable commits are easier to revert if
  something breaks in production.

## Before you open a PR

Run all four locally:

```bash
npm run typecheck   # must pass — blocking
npm run build       # must pass — blocking
npm run lint        # advisory today, will become blocking
npm audit           # advisory
```

CI runs the same checks. PRs that break typecheck or build will not be
reviewed until they are green.

## Pull request checklist

- [ ] Title clearly describes the change in one line
- [ ] Description explains the why, not just the what
- [ ] Linked issue or short repro for any bug fix
- [ ] Screenshots for any visible UI change
- [ ] No new secrets committed, no new lint warnings, no new TODOs without
      a tracked follow-up
- [ ] THREAT_MODEL.md updated if the change crosses a trust boundary

## Code style

- TypeScript, strict mode. Avoid `any` — if you truly need it, comment why.
- React functional components with hooks. No class components.
- No new state libraries — local `useState` and a small amount of context
  is enough for this app.
- Imports order: external, then `@/` aliases, then relative. Group with
  blank lines.
- Indent 4 spaces (this is non-negotiable — match the codebase).

## What we will and will not merge

We will merge:
- Bug fixes with a clear repro
- Performance improvements with measurements
- Accessibility improvements
- Documentation improvements
- New integrations with EES contracts on R-Squared or Ethereum

We will probably not merge:
- New crypto chains beyond RQRX and Ethereum
- Centralized backends that hold user funds
- Telemetry beyond Sentry error reporting
- Analytics SDKs
- Pull requests generated entirely by AI with no human review

## Security issues

Do not open a public issue for a security bug. Email **rqquack@outlook.com**
and read SECURITY.md for the full disclosure policy.

## License

By contributing, you agree that your contributions will be licensed under
the MIT License (see LICENSE).
