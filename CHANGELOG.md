# Changelog

All notable changes to this project are documented here. Versions follow [Semantic Versioning](https://semver.org); the release workflow writes new entries from [Conventional Commits](https://www.conventionalcommits.org).

## [0.9.2] - 2026-12-30

### Fixes and performance

- fix(status): Read agents without a project (2e5f01b)
- fix(workspaces): Show workspaces without a project (698546f)

Changes since v0.9.1.

## [0.9.1] - 2026-12-29

### Fixes and performance

- fix(status): virtualize Todo Tree rows (4ca012f)

Changes since v0.9.0.

## [0.9.0] - 2026-12-26

### Features

- feat(deferred): edit rules in bulk and show live sessions (c7096d0)
- feat(extensions): draw settings forms and command menus (0df5713)
- feat(extensions): read extension descriptions and settings on the server (00448a9)

### Fixes and performance

- fix(extensions): keep a stopped command's error until it is read (2ba2ec5)
- fix(extensions): keep free-text arguments and fall back when pi list fails (1978b46)

Changes since v0.8.0.

## [0.8.0] - 2026-12-26

### Features

- feat: show subagent runs in Paseo (a5534f6)

Changes since v0.7.1.

## [0.7.1] - 2026-12-25

### Fixes and performance

- fix(ui): stop warning about optional extensions (#4) (a2d2921)

Changes since v0.7.0.

## [0.7.0] - 2026-12-23

### Features

- feat(status): manage Todo Tree from the Pi Rust composer pill (#3) (f3b4e30)

Changes since v0.6.0.

## [0.6.0] - 2026-12-23

### Features

- feat(composer): add model-aware fast mode, live extension commands, and mobile Pi Rust controls (405369d)

Changes since v0.5.0.

## [0.5.0] - 2026-11-23

### Features

- feat: MCP servers tab, sign-in readiness, interactive extension commands, and status pill fixes (#2) (8ccb02e)

Changes since v0.4.0.

## [0.4.0] - 2026-11-05

### Features

- feat: manage subscription accounts of the subscription router (ed6d849)

Changes since v0.3.0.

## [0.3.0] - 2026-11-05

### Features

- feat: manage Claude plugins, skills, prompts, and context (c4ee61b)

### Fixes and performance

- fix(ui): keep the chosen tab in view on phones, and wrap notice text (83e34f3)

Changes since v0.2.1.

## [0.2.1] - 2026-11-05

### Fixes and performance

- fix: keep the UI context in dialogs on iOS and Android (2534de6)

Changes since v0.2.0.

## [0.2.0] - 2026-11-05

### Features

- feat(extensions): manage deferred and run extension commands from Paseo (f2dc09b)

Changes since v0.1.1.

## [0.1.1] - 2026-11-05

### Fixes and performance

- fix: install from Git without node_modules (6690e2c)

Changes since v0.1.0.

## [0.1.0] - 2026-11-05

First release.

### Features

- Pi Rust screen with Overview, Extensions, Workflows, Runs, and Sessions tabs, and a workspace picker that lists Paseo workspaces by project and branch.
- Overview: pi version and binary, updates for pi, extensions, and model catalogs, the default model, `pi doctor`, subscription limits, usage by model, and a `settings.json` editor.
- Extensions: switches for built-in and installed extensions, package update and removal, the marketplace, and installs from npm, Git, a URL, or a path, globally or per workspace.
- Workflows: pipeline cards, a form and JSON editor with pi's validation, drafts written by a model, and the main checkout's workflows inside its worktrees. New workflows default to `anthropic/claude-opus-5-5` at medium thinking.
- Runs: start in this workspace, another workspace, or a new worktree; a live view with a step timeline, streaming output, reports, memory, and the runner log; approve, skip, stop, resume, steer, and switch between background and foreground.
- Status pill in each agent's composer with background tasks, workflow runs, goals, and timers, and their full status in a popover.
- `/workflow` and `/pi-ext` composer commands, a live run card in agent timelines, and the `pi_workflows` and `pi_extensions` agent tools.
- Workflows panel for each workspace, Command Center items, and plugin settings.
