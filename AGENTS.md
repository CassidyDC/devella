# Agent Instructions

## Repository guidance

- Finish each task or feature by committing its completed changes.
- Match the existing commit message style and formatting; use a plain, sentence-case imperative subject without adding prefixes or changing the format.
- When relevant, document completed tasks or features in `CHANGELOG.md` and/or `README.md`.
- [configra-integration-plan.md](docs/plans/generated/configra-integration-plan.md) is the working plan. Follow its execution rules, start a stage only when the owner says to, and keep the plan current: check off each stage and record each decision in the commit that makes it.

## Commands and where they run

- On the development Mac, run only the checks that install nothing: `npm test`, `npm run check`, `npm run lint:docs`, and `npm run lint:scripts`.
- `npm run test:vm` runs everything that installs packages in fresh macOS and Ubuntu Tart VMs and deletes them afterwards: the unit tests on Node 24.15.0 and `npm run test:package` in both, and `npm run test:install` with Docker and DDEV in the Ubuntu VM. Pass `macos` or `ubuntu` to run one VM. Add `--configra <path>`, with Configra's checkout or a packed Configra tarball, to install Configra beside the packed Devella in each VM and run the tests that need it, and `--configra-commit <commit>` to test a commit of the checkout other than its `HEAD`.
- `npm run test:install` runs `devella install` end to end in a throwaway directory with a randomly named DDEV project, and removes both even when it fails. Add `-- --force-failure` to check that cleanup.
- Install tests never run on the Mac, with one exception the owner approved: `npm run test:install` on the Mac's own Docker, as part of the checks before every push.

## Code Spacing Rules

- Put a blank line before each JSDoc block, except at the start of a file.
- Separate a control-flow statement from the preceding statement at the same level with a blank line. This includes `if`, loops, `switch`, `try`, `return`, `throw`, `break`, and `continue`. Do not pad the start of a block or detach `else`, `catch`, `finally`, or `do...while` continuations.
- Put a blank line after a completed block, control-flow statement, or multiline expression statement when another statement follows at the same level. Keep function-call arguments and chained expressions together.
- Put a blank line after a standalone `let`, `const`, or `var` when the next statement is not another variable declaration. Keep consecutive variable declarations together; do not pad before closing syntax or inside loop headers.
- Put a blank line after every export declaration, including `export const`, before any following code or comment.
- Separate a `const` declaration spanning more than three source lines from neighboring statements with blank lines, including adjacent variable declarations.

Exceptions to these spacing rules:

- Keep a `const` and the single-line statement that immediately precedes its block’s closing syntax together, even when the `const` spans multiple lines. Retain any required blank line before the `const`.
- If every statement directly inside a code block fits on one source line, omit blank lines between them. Apply this separately to nested blocks. Keep comments attached to their code and preserve spacing before JSDoc blocks.
