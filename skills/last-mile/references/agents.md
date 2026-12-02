# Working with coding agents

## Review the proof, not the diff

The agent runs the real thing and hands back evidence: screenshots, video, output that failed and then passed. Most of the effort goes into verification. `It builds` and `tests pass` are not proof that the feature works.

## A mistake made twice becomes a check

Add a failing check in the affected repo, in the same change: a lint rule, a type or a test. Not another line in an instruction file. When choosing where the fix lives, prefer the earliest that can hold it:

1. Architecture, so the mistake cannot be written.
2. Types.
3. Lint or CI.
4. Tests.
5. Written rules, last.

## Agents copy the codebase

What sits in the repo matters more than what is written in the instructions.

- Ban or wrap only the patterns agents keep copying badly. No blanket bans.
- Never leave a comment that justifies a workaround, like a timeout, a cast, a retry or a disabled lint rule. The next agent copies it. Fix the cause. If the workaround has to stay, put the guard in a check and the reason in the commit message.

## An instruction file is context, not enforcement

- Keep it under about 200 lines. Only what the model cannot see for itself: commands, gotchas, how the project ships. No file layout, no architecture essays.
- Writing IMPORTANT does not fix an ignored line.
- Where a rule can be enforced mechanically, back it with a hook, a deny rule or branch protection as well.

## Writing a blocking hook in Claude Code

A PreToolUse hook can block a tool call in two ways.

- **By exit code.** Leave stdout empty, write the reason to stderr, exit 2.
- **By JSON.** Exit 0 and print only:

```json
{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"..."}}
```

What goes wrong:

- What happens when the hook itself fails, because its JSON does not match the schema or its process cannot start, depends on the platform and the version. Do not rely on the default. A command hook whose failure must block sets `"onFailure": "block"` in its configuration, which needs Claude Code 2.1.295 or later.
- Plain text like `DENY` with exit 0 is a successful run and lets the call through, with or without that setting.
- A hook that cannot reach a verdict writes the reason to stderr and exits 2.
- A hook only blocks what it matches. Matching the string `git add -A` misses `--all`, a different flag order and extra spaces.

Test four paths: an intended denial, invalid JSON, plain text with exit 0, and the path where the hook cannot decide. Review every hook as code, and check the current hooks reference before writing one, since the details change between versions.

## Prompting habits

- There is no magic sentence. Be specific: the file, the edge case, the pattern to follow, what done looks like.
- Explore and plan before a big change.
- Give the agent a way to check itself: a test, a typecheck, a screenshot.
- Split independent work into separate sessions or worktrees.
- Phrases like `think hard` add nothing.

## Restate before building

Before handing work to another person or agent, restate the goal and the underlying problem as two separate guesses. They are often different, and the gap is where the wrong thing gets built.

## Evaluating an AI product

Four questions:

1. Which model is it, and can it be swapped?
2. Which tools does it truly connect to?
3. How are changes tested and rolled back?
4. What does one run really cost?

A concept animation is not a screen recording. Never judge output from a promo. Before promising a capability built on a new model, confirm which access tier you can actually use, and label vendor benchmarks as the vendor's own.
