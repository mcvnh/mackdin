---
name: semantic-commit
description: Write git commit messages in Conventional Commits (semantic commit) format. Use whenever creating a git commit in this repository, drafting a commit message, squashing, or amending a commit message.
---

# Semantic commit messages

Every commit in this repo follows [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).

## Format

```
<type>(<optional scope>)!: <subject>

<optional body>

<optional footer(s)>
```

### Type (required)

| Type       | Use for                                                        |
|------------|----------------------------------------------------------------|
| `feat`     | A new user-facing feature (new part, tool, panel, setting)     |
| `fix`      | A bug fix                                                      |
| `perf`     | A change that improves performance without changing behavior   |
| `refactor` | Code change that neither fixes a bug nor adds a feature        |
| `style`    | Formatting, whitespace, semicolons (no code meaning change)     |
| `test`     | Adding or fixing unit / e2e tests                              |
| `docs`     | README, LICENSE notes, comments, docs/ only                    |
| `build`    | Build system, Vite config, dependencies, package.json          |
| `ci`       | CI workflows and deployment config (e.g. wrangler.jsonc)        |
| `chore`    | Housekeeping that doesn't touch src or tests                   |
| `revert`   | Reverting a previous commit                                    |

Pick the type by the most significant change. If a commit really mixes unrelated
types, split it into several commits instead.

### Scope (optional)

A short lowercase noun for the area touched, e.g. `sim`, `parts`, `ui`, `library`,
`theme`, `e2e`, `deploy`. Omit it when the change is repo-wide.

### Subject (required)

- Imperative mood, present tense: "add fuse part", not "added" / "adds".
- Lowercase first letter, no trailing period.
- At most 72 characters for the whole header line (aim for ~50).
- Say *what* changed, not *how*.

### Body (optional)

- Blank line after the header.
- Wrap at 72 columns.
- Explain *why* the change was made and any notable trade-offs.

### Breaking changes

Add `!` after the type/scope **and** a footer:

```
feat(sim)!: switch node voltages to SI units

BREAKING CHANGE: saved circuits from earlier versions must be re-imported.
```

### Footers

- `BREAKING CHANGE: <description>`
- `Refs: #123`, `Closes: #123`
- Keep any required trailers (such as `Co-Authored-By:`) as the last lines.

## Examples

```
feat(parts): add lamp and fuse components
fix(sim): prevent NaN current when a wire loops on itself
test(e2e): cover saving a circuit to My circuits
build: bump vite to 6.1
ci(deploy): configure Cloudflare Workers deployment
docs: add MIT license section to README
chore: rename app to OpenCircuits
```

## Procedure

1. Run `git status` and `git diff --staged` (or `git diff`) to see what is actually changing.
2. If the changes span unrelated concerns, stage and commit them separately.
3. Choose type, optional scope, and write the subject per the rules above.
4. Add a body when the *why* is not obvious from the subject.
5. Commit with a heredoc so formatting is preserved:

   ```bash
   git commit -F - <<'EOF'
   feat(ui): add switchable dark mode

   Respects prefers-color-scheme on first load and remembers the choice.

   Co-Authored-By: ...
   EOF
   ```

6. Before committing, check the header against the regex:
   `^(feat|fix|perf|refactor|style|test|docs|build|ci|chore|revert)(\([a-z0-9-]+\))?!?: [a-z].{0,70}[^.]$`
