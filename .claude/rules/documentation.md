---
paths:
    - '**/*.md'
    - 'docs/**'
---

# Documentation (CRITICAL)

The same rule as comments, one level up: **record the decision and the reason, never the journey.**
`pnpm lint:docs` (Markdown, shell, YAML) and the lanekeep rule `pera/no-work-item-refs` (code
comments, in `pnpm lint`) enforce the mechanical half of this.

**Never write, in a doc or a comment:**

- Ticket, milestone or task references (`PERA-1234`, `PQ-017`, `Task 8`, `M6`). They are unlookupable
  in six months. State the reason itself.
- Change narration: what a PR did, what landed when, what was renamed, deleted or retired, which
  version something shipped in. Git holds that.
- Status that expires: "currently blocked on", "pending review", "phase 2 will", "not yet started",
  measured timings, file and test counts.
- The same fact twice. If a doc and a module doc both explain something, one of them is the source
  and the other links to it.

**Do write:** why this approach over the obvious one, a trap that will cost someone a day, a
constraint an external system imposes, units and encodings the type can't express.

If the code is odd because of a production incident, that is **one sentence** of consequence, not
paragraphs of story. "Android's split-first lookup shadows the flat record, so the pair must be
removed rather than dual-written" beats a history of how it was discovered.

**Verify before you write.** A doc asserting a path, an export or a dependency is a claim about the
repo. Check it. Prefer naming a file over quoting a line number, which goes stale silently.

Where things belong: `docs/` for overviews and decision records (aim under 400 lines), `CLAUDE.md`
for rules loaded every session, `.claude/rules/` for rules that only apply to some paths,
`.claude/skills/` for on-demand procedures. Reference, don't repeat.
