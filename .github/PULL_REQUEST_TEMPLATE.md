## What changed

Describe the change and the issue it closes.

## Proof

Commands, observations and output excerpts that show the change works. Mark any
check that did not run as "not run", never as "passed".

```text
command:
result:
```

## Sign-off

Check every item or add a concrete `N/A` reason after the dash. A bare N/A is
not accepted.

- [ ] Test added or updated for the change, and it fails without the fix.
- [ ] Full suite ran: `node test/run-tests.mjs`.
- [ ] Docs, references and `docs/refs.md` keys updated when facts changed.
- [ ] Issue is a complete brief per `docs/todo.md` and any closed issue updated
      the roadmap notes.
- [ ] Generated reports are text based, deterministic and free of timestamps and
      temporary absolute paths.
- [ ] Licence and clean-room policy followed. No copied third-party mod or
      Horizon code and no game content.
- [ ] No third-party runtime dependencies added.
- [ ] CLI and MCP paths use the same core functions when a tool changed.
