# Tool agent docs

Per-tool notes for coding agents (Claude, Cursor, …). Keep this tool's spec, flows and conventions here.
Monorepo-wide docs live in the repo root: `agents/workspace/`.

> **Template:** this folder is copied into every new tool. After copying, replace this
> section with one paragraph on what the tool does, and fill in `tool-spec.md`.

## Files

- `README.md` — this map: what the tool does and which docs to read
- `tool-spec.md` — what the tool does, who uses it, inputs and outputs, decisions
- Add more docs as needed (e.g. `qa-plan.md`, sample files under `fixtures/`)

## Convention

After changing the tool's behavior, update the matching doc here so it stays the source of truth.
