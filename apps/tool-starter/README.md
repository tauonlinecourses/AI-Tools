# Tool starter

Template for a new tool that lives **inside the AI Tools hub** — same site, same login, no new Vercel
project. Examples of such tools: `apps/dictionary-tool`, `apps/drupal-tool`.

**Coding agents:** read and follow [SKILL.md](./SKILL.md). It walks through copying this folder, building
the tool, plugging it into the hub, permissions, optional AI, docs and checks.

**People:** clone the repo, open it with your coding agent, and ask something like:

> Look at the tool starter and build a new tool in this hub that <what the tool should do>.

The agent will ask you for the tool's name, Hebrew text, icon and who gets access, then do the rest.

This folder itself is not listed on the hub. Run it alone with `pnpm --filter tool-starter dev`
(http://localhost:5175/tool-starter).
