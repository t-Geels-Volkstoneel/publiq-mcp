---
applyTo: "**"
---

# Development standards

## Code

- Keep changes small. Prefer reusing an existing helper over writing a new one, and add no
  abstraction, option or dependency until something needs it (the `ponytail` skill).
- Write code that a junior developer can follow: descriptive names, short functions, early
  returns, a comment for every non-obvious decision (especially publiq API quirks, with a link
  to the docs page).
- TypeScript is strict, including `noUncheckedIndexedAccess`. No `any`, no non-null assertions.
- Validate all external input with zod: tool arguments, environment variables, and request
  bodies in the mock.

## MCP server

- Every tool has a title, a description written for the model, and annotations
  (`readOnlyHint`, `destructiveHint`, `idempotentHint`).
- Tools return compact summaries rather than raw publiq documents.
- Map publiq API errors to `isError` tool results through `runTool`, so the model sees the
  problem details. Never include credentials or tokens in a result or a log line.
- Log only to stderr; stdout carries the MCP protocol.
- When you add or change a tool, update `skills/publiq-uitdatabank-events/SKILL.md`. A test
  checks that every tool is mentioned there.

## Mock and compatibility

- The mock follows the publiq documentation. Where the documentation and the live API differ,
  support both forms in the client and the mock, and add a case to
  `test/compatibility.test.ts`.
- Request bodies sent to the Entry API must validate against the official schemas
  (`npm run test:contract`).

## Changelog

Add a changeset (`npm run changeset`) to every change that users notice. See
`.changeset/README.md`.

## Quality gate

Before committing, `npm run check` must pass: typecheck, oxlint (type-aware), prettier,
tests and fallow. For larger changes, run the `thermo-nuclear-code-quality-review` skill or the
senior code reviewer agent.
