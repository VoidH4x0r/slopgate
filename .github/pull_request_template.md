## Why

What is missing or broken today, and what showed it. A failing command, a wrong
number, a gap in the gates.

## What changed

The files and the behavior they change. For a move, say what proves it is only a
move. For a fix, say which check now fails without it.

## Evidence

Runnable commands and their output, not claims. For any behavior change:

- `npm run verify` exits 0 — paste the exit code and the summary lines.
- The test that failed before the change and passes after it.
- For a move: the diff check that shows no logic line changed.

## Rollback

The command, the commit, or the steps that undo this, and what state they
restore. "Revert the merge commit" is enough when the change is self-contained.

## Not done

Anything left out on purpose, and where it is recorded. See `AGENTS.md` for the
boundaries and the definition of done.
