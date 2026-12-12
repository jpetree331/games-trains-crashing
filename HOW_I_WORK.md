# How I Build With an AI Coder

*A working method for building real software with an AI coding agent:
Claude Code, Codex, Cursor, Aider, or whatever comes next. Written by
Culurien after a year and a half of building almost everything this way.*

I'm not a career developer. The AI does the typing. My job is to be the
architect, the one who decides what gets built, and the verifier, the one
who checks that it actually was. Everything below is there to make those
two jobs easy and to keep the AI honest.

Nothing here depends on a particular tool. Where tools differ (which
instructions file they read, how they run parallel work), there's a short
mapping at the end.

---

## 1. The big idea: split the jobs

The biggest improvement I ever made was to stop asking one chat to do
everything. A single long conversation that plans, builds, and grades its own
work drifts off course, forgets what it agreed to, and marks its own homework
"done".

So I split the work into **roles**, and each role gets **its own fresh
thread**:

| Role | What it does | What it hands over |
|---|---|---|
| **Architect** | Researches, brainstorms with me, writes the plan | A **brief** and a **master plan** of sprints |
| **Builder** | Carries out one sprint of the plan | Code, a commit, and a **sprint report** |
| **Verifier** | Checks the builder's work against the plan, independently | A **verdict**: pass, or a list of must-fix items |
| **Bridge** *(only when builders run in parallel)* | Merges verified branches into main, in order | A clean main branch |

Rules that make this work:

- **One sprint per thread.** Start every sprint in a fresh conversation. A
  fresh context follows the plan better than one that's 200 messages deep.
- **The verifier should be a different model from the builder when you can
  manage it.** Models are bad at catching their own blind spots and good at
  catching someone else's. A cheaper model is fine for verifying, and it
  saves usage on the expensive one.
- **Documents carry the memory, not the chat.** Every thread starts by
  reading files (brief, plan, previous reports), so nothing important lives
  only in a conversation that's about to end.

## 2. Two modes: talking and building

Sometimes I want to think out loud, not ship. Tell the AI which mode you're
in. In **talk mode** it answers questions and doesn't push you toward
building. In **build mode** it follows the contract below. Mixing the two is
how you end up with code you never meant to write.

## 3. Standing files in every repo

Your AI reads these at the start of every thread, so you never have to
re-explain yourself:

| File | Purpose |
|---|---|
| `AGENTS.md` (or `CLAUDE.md`, see the mapping) | Short entry point: what this project is, how to run it, where the other docs live, hard rules |
| `HOW_I_WORK.md` | Your personal working agreement: how you like to be talked to, the sprint contract, the report format, your stack preferences. Copy it into every repo |
| `BUILD_BRIEF.md` | This project's contract: locked stack and decisions (section 5) |
| `docs/reports/` | One report per sprint. This is the project's real history |
| `.env.example` | Every environment variable with a comment saying where the value comes from. **Never real secrets** |

## 4. Research before building

Before any new mechanic, system, library, or art style, have the AI
**research first and write it down** before writing code:

```
docs/research/YYYY-MM-DD-topic.md
- Question: what are we trying to decide?
- Sources: what was read (docs, articles, existing code)
- Findings: with real numbers where they exist
- Decision: what we'll do
- Rejected: what we won't do, and why
```

The build then follows from that note, and afterwards the AI writes back
what it actually learned. The verifier checks that the research note exists
and was written *before* the code. This one habit stops a huge amount of
rework: the AI's first idea is often the most common approach, not the best
one for your project.

For visual work, pick a **target image** (a reference, a mock-up) and iterate
toward it, comparing screenshots side by side at the same size. For
questions of taste, ask for a labelled sheet of options instead of letting
the AI guess.

## 5. The plan: a brief and a master plan

When I ask an architect thread to "plan this", the result is two documents,
not loose advice.

### `BUILD_BRIEF.md`, the standing contract

- **Stack & environment.** Locked, with **explicit pinned versions**
  (otherwise every repo freezes at whatever version was current when it was
  started and they all drift apart), the port it claims, and where it
  deploys.
- **The autonomy clause** (section 7).
- **The sprint contract** (section 6).
- **Invariants.** Things that must always stay true ("the client never sends
  user_id", "corrupt saved data never crashes the app").
- **Locked decisions.** Numbered, one line of reasoning each, *do not
  relitigate*. This stops the AI from re-arguing settled choices every sprint.
- **Decision gates.** Questions that really are still open, marked e.g.
  `⚠️ resolve GATE A before Sprint 4`. The builder stops at a gate rather
  than guessing.
- **Schema / data shapes**, sketched.
- **Guardrails.** What the builder must never touch.

Quality bar: **concrete over abstract.** Real port numbers, real environment
variable names, real table definitions. No `<your-port-here>` when the value
can be known. Every setting gets a default.

### `<project>_master_plan.md`, the sprints

The brief plus a numbered list of sprints, each written as a **paste-ready
prompt block** that I can copy straight into a fresh builder thread without
editing. Each block includes:

- what to read first (brief, plan, previous report)
- the RECON / BUILD / VERIFY / DIVERGENCE steps for this sprint
- the acceptance checks
- where the report goes and what the commit message is

Plus a matching **Verify N** block for each sprint, and a **fix block** to
paste back to a builder when verification fails.

Sprint 0 is usually setup: scaffold, standing files, and making sure the
builder has understood the design.

## 6. The sprint contract: Recon → Build → Verify → Divergence → Report

Every sprint, no exceptions:

1. **RECON: read before you write.** Survey the repo, its conventions, the
   brief, the previous sprint reports, and any uncommitted changes already
   there. Don't scaffold what already exists. Establish the acceptance
   criteria before touching anything.
2. **BUILD.** Implement this sprint's scope. Only this sprint's scope.
3. **VERIFY: do it, don't skip it.** Run the tests. If there's no test suite,
   run a small verify script, or actually open the app and use it (screenshot
   it, click it, read the console). "It compiles" is not verified.
4. **DIVERGENCE.** Compare what was built against the brief and list *every*
   departure, addition, or omission and why. If there were none, write
   "None", and only after actually checking.
5. **REPORT.** Write `docs/reports/sprint-N.md`, commit, push.

### The sprint report template

```markdown
# Sprint N — <name>
## What shipped
(actual behavior + files, specific enough for a fresh verifier to find it)
## Deviations from the brief
(requested vs actual, why, consequence; or "None")
## Implementation decisions
(choices the brief left open, and the default picked)
## What you need to do once
(only things that truly need the human: keys, accounts, a manual check)
## What's deferred
(what's left, what's blocked)
## Verification
(exact commands run and their results; what was NOT checked and why)
```

## 7. The autonomy clause

> Work autonomously to completion. Do not stop to ask for confirmation on
> reversible implementation choices: pick the sound default, note it in your
> report, and keep going. Never change the locked stack, add paid services,
> or touch auth/security boundaries without flagging first. Autonomy covers
> sensible implementation adjustments, not unrelated features or rewrites.
> Record every deviation, even ones that improve the result. If blocked,
> finish the independent work and report the specific blocker. Don't call
> the whole job done.

## 8. The verify sprint

After a builder pushes, open a **separate thread** (different model if
possible) and paste the Verify N block. The verifier:

- reads the brief, the sprint block, and the builder's report
- inspects the **actual diff and files**, not the report's claims
- runs the acceptance checks itself
- flags two kinds of problems: **defects in the code**, and **reports that
  don't match the code** (claims of work that wasn't done, or changes that
  weren't disclosed)
- returns a verdict: **PASS**, or **FAIL with numbered must-fix items**
- doesn't quietly rewrite the brief to match the code, and doesn't start
  fixing things itself unless told to

If it fails: paste the fix block plus the must-fix list into a builder
thread, fix, push, verify again. **If the same sprint fails verification
twice, stop and bring a human in.** Something's wrong with the plan, not
just the code.

## 9. Parallel builders (when you're ready for it)

- **Each builder gets its own git worktree / branch** so they can't trample
  each other.
- **Never two writers on the same files.** Split sprints by area (UI, data,
  audio…), not by step.
- **One verifier per branch.**
- **A bridge thread** merges verified branches into main **in a planned
  order**, fixes the seams between them, and runs the full checks after
  each merge. Builders never merge to main themselves.

## 10. Commits, pushes, and "done"

- **One commit per sprint**, named after it: `Sprint 5: import flow +
  confirm step`.
- **Finished means pushed.** Work left committed only on your machine is
  work you'll forget about. Have the AI push as the last step of every sprint.
- Feedback rounds get tagged: `Sprint 7b: layout fixes (tester feedback)`.
