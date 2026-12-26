![Pi Rust for Paseo: a live workflow run in the Pi Rust screen, with the status popover of a pi agent in front of it](assets/hero.png)

# Pi Rust for Paseo

A [Paseo](https://paseo.sh) plugin for [Pi Rust](https://github.com/yannelli/pi-rust). It manages pi, its extensions, subscription accounts, Claude Code plugins, skills, prompts, and context, and the multi-agent workflows of the `workflows` extension from the Paseo app, on desktop and on a phone. It works on the same files and commands as pi, so a change in Paseo and a change in pi's own TUI are the same change.

- See pi's version, health, which providers and which default model are ready to use, subscription limits, and usage by period, model, provider, and day. Update pi, extensions, and model catalogs.
- Turn extensions on and off, update or remove packages, and install from the marketplace, npm, Git, or a path, globally or for one workspace.
- Change any extension's settings in a form drawn from what the extension describes, run its commands from menus of their subcommands and arguments, and answer their questions. Manage deferred's rules for tools, skills, context files, and prompt sections, and see what each session keeps out of the prompt.
- See each MCP server's state, tools, and errors. Turn servers on and off, sign in and out, and add and remove them.
- Keep several Claude and Codex subscriptions behind one provider: add and remove accounts, watch their usage, and choose how requests pick an account, fall back to another provider, and spend Codex usage resets.
- Add Claude Code plugin marketplaces, and install, update, turn off, and uninstall their plugins.
- See every skill and prompt template pi loads, from every folder, plugin, and package. Turn them on and off, edit them, and create new ones.
- Edit SYSTEM.md, APPEND_SYSTEM.md, and the AGENTS.md and CLAUDE.md files pi loads for a workspace, and check their `@path` includes.
- Create, edit, copy, and delete workflows in a form or as JSON, with the same validation as pi. A model can draft one from a description.
- Start a run in the current workspace, another workspace, or a new worktree. Watch it live: the step timeline, the agent's output as it writes, reports, and memory.
- Approve or skip a task that waits, end a wait, message the working agent, stop, resume, and delete runs.
- Set the fast mode default when creating an agent. Open the Pi Rust pill in chat for session controls, Todo Tree, plugin settings, and live activity.
- Give Paseo agents tools to run workflows and manage extensions.
- Run pi agents on the **Pi Rust** provider, where every subagent and workflow run shows as a child agent you can open.

![Overview with tiles for pi, extensions, workflows, and runs, the default model, maintenance actions, health, and subscription limits](assets/screenshots/overview.png)

![A running workflow: the step timeline on the left, and the docs-check step's output on the right with tool calls and a message from the user](assets/screenshots/run.png)

![Workflows of a worktree: one saved in the worktree, one from the main checkout with a Run here button, and global workflows drawn as pipelines of steps](assets/screenshots/workflows.png)

![Three phone screens: runs in a worktree, the status popover with background tasks and an approval, and the overview in the light theme](assets/screenshots/mobile.png)

The images show sample data. [CONTRIBUTING.md](CONTRIBUTING.md#screenshots) explains how to render them again.

## What you need

- Paseo 0.21.6 or newer, with **Enable plugins** turned on in **Settings → Plugins**. Subagent runs show as children on the Pi Rust provider from Paseo 0.22.
- [Pi Rust](https://github.com/yannelli/pi-rust) on the machine that runs the Paseo daemon.
- Optional extensions, only for the tabs that use them: `workflows` for Workflows and Runs, `subscription-router` for Subscriptions, `claude-marketplace` for Claude plugins, and `context-include` for includes. A tab whose extension is missing explains what it does and installs it in one tap. The status pill also reads the `background-tasks`, `goal`, `timers`, `todo-tree`, and `subagents` extensions when installed.

![The Workflows tab on a new pi install: what workflows do, with an Install workflows button](assets/screenshots/setup.png)

## Install

```sh
paseo plugin add github:yannelli/pi-rust-paseo
paseo plugin ls pi-rust
```

To pin a release, add `--ref` and a tag, for example `--ref v0.4.0`. Plugins run trusted code with the daemon user's access.

The plugin finds pi through its settings, then `$PI_BIN`, then `pi` on the daemon's `PATH`, `~/.local/bin`, or `~/.cargo/bin`. It reads `~/.pi/agent` unless `PI_CODING_AGENT_DIR` or the plugin settings name another directory.

## Use

Open **Pi Rust** from the sidebar or the Command Center (**⌘K**). The workspace picker at the top chooses the project that project settings, extensions, workflows, and sessions refer to; it lists Paseo workspaces by project and branch and remembers your choice. The screen and the Workflows panel use the phone layout when they are narrow, such as in a split pane or the Explorer.

### Overview

Tiles show pi's version, the extensions that are on, the workflows, and the runs. Below them you can change the default model (**Use claude-opus-5-5 · medium** sets the recommended one), update pi, extensions, or model catalogs, run `pi doctor`, check subscription limits, and read usage. **settings.json** edits pi's global or workspace settings.

- **Health** checks each provider `pi doctor` lists with `pi auth check --no-refresh`. A provider that is not ready says why and what to do, such as running `/login groq` in pi. The **Default model** card says whether its provider is ready and checks again after you change it. Because the check does not refresh tokens, it cannot see an expired or revoked sign-in. **Manage** next to the MCP servers opens the MCP tab.
- **Subscription limits** shows each provider's plan and windows, Codex credits, windows that apply to some models only, and errors with the time to retry.
- **Usage** counts pi sessions in this workspace or everywhere, over all time, 30 days, 7 days, or 24 hours, with cost by model and by provider and a bar for each of the last 14 days.

### Extensions

Switch built-in and installed extensions on or off, update or remove packages, search the marketplace, and install from `npm:`, `git:`, a URL, or a path. **Global** changes `~/.pi/agent/settings.json`; **This workspace** changes the workspace's `.pi/settings.json`. Running pi sessions pick up changes on `/reload`.

![Extensions as a grid of cards with switches, followed by packages and the marketplace](assets/screenshots/extensions.png)

Tap an extension to manage it:

- **Settings.** A form for each settings document the extension reads: `ext/<name>.json` in pi's agent directory or the workspace's `.pi` folder, or a key of `settings.json`. Extensions describe their settings with `pi-rust-ext <name> --describe` (pi-rust-extensions 0.5.40 and newer): titles, help, defaults, choices, ranges, and suggestions of models, tools, skills, and MCP servers. The plugin checks a change against the extension's schema before it saves, keeps keys the form does not show, and refuses to overwrite a file that changed since you opened it. API keys stay hidden. Older versions describe nothing, so the form follows the keys in the existing files, with help from the extension's README, and **Update** installs the version that describes itself. **JSON** edits the whole document.
- **Commands.** Run its slash commands, such as `/deferred status`, `/goal-status`, `/todos`, or `/bg-clear`, and read their output. Each command opens a menu: its subcommands, a field for each argument (a choice, a word, a number, or text), and its options, with the command line it builds. **Type arguments** takes the text instead. A command that changes settings asks first. Each runs in a temporary pi session in the workspace. When a command asks something (a choice, yes or no, a line of text, or a longer text), Paseo shows the question and sends your answer back; **Cancel** answers as Escape does in pi, and a question with a time limit shows the seconds left. A command that starts an agent turn is stopped in the temporary session; **Run in a new pi agent** runs it as the first prompt of a new pi agent on pi's default model and opens that agent.
- **Adds.** The tools, pi flags, and keyboard shortcuts the extension adds.
- **Docs.** Open the extension's README.

**deferred** gets its own manager. It lists every rule from the five places the extension reads (global and workspace `deferred.json`, the global and workspace `deferred` setting, and repo blocks) in the order they apply, winners first, with a one-tap mode switch for each: `on`, `names`, `deferred`, `user` (skills), or `off`. A rule that a later rule with the same pattern overrides is marked. Open a rule to rename it, move it to global, workspace, or repo rules, or remove it; select several to change their mode or remove them at once. Rules in `deferred.json` files edit the same way. Add a rule for tools, skills, context files, or prompt sections, globally, for the workspace, or for the workspace's GitHub repository, with suggestions from pi's skills, MCP servers, and tools. **Check a name** shows which rule decides a tool or skill. **Live** shows what each pi session in the workspace keeps out of the prompt as of its last prompt: the searchable, `off`, and `user` items with their estimated tokens, and the tools the model loaded (deferred 0.5.40 and newer). It also sets `auto` and `maxResults` and shows `/deferred status`. On a phone, Rules, Live, and Check are tabs.

![The deferred manager: status, options, a name check that resolves mcp__github__delete_repo to off by a repo rule, and the tool rules with mode switches](assets/screenshots/deferred.png)

![The subagents extension: a settings form with switches, numbers, a path, and a list of arguments, then the /agents command with its subcommands](assets/screenshots/extension-settings.png)

[See what a session keeps out of the prompt, on a phone](assets/screenshots/mobile-deferred-live.png)

### MCP servers

Lists the MCP servers pi uses for the workspace: the global `~/.pi/agent/mcp.json`, and the workspace's `.pi/mcp.json` when pi trusts the workspace. Each server shows its state (Connected, Needs sign-in, Failed with the error, or Off), transport, exposure, tools, and project overrides. pi connects to each server to check it, so the list takes a few seconds; **Refresh** asks again.

- The switch sets `enabled` where pi reads it: in the project override when the workspace overrides a global server, else in the file that defines the server.
- **Sign in** runs `pi mcp login` on the daemon machine and opens the sign-in page. When the browser runs on another device, the page it lands on after the sign-in does not load: paste that page's address, and the plugin passes it to pi on the daemon machine. **Sign out** runs `pi mcp logout`.
- **Add server** takes a URL with optional headers, or a command with arguments and environment variables, for every workspace or for this one, and an exposure. **Remove** asks first.

New pi sessions use the changes; running ones after `/reload`. The Command Center item **Pi Rust: MCP servers** opens the tab.

![The MCP tab: connected servers with their tools, one that needs sign-in, one that failed with its error, one turned off by a project override, and a workspace server](assets/screenshots/mcp.png)

### Subscriptions

The `subscription-router` extension keeps several Claude and Codex subscription accounts behind the `anthropic` and `openai-codex` providers: each model shows once, and the router picks the account of each request. The tab shows each provider's accounts with their 5-hour, weekly, and model windows, and whether pi or the router holds the login.

- **Add account** starts a sign-in on the daemon machine: open the sign-in page, then paste the code Anthropic shows, or the address a Codex sign-in lands on. Remove takes an account out of the router.
- **Policy**, per provider: `balance` (most quota left for the time left), `fill` (one account until it is full), `threshold` (switch at a percent), or `manual` (one account). Fallback models of other providers for when every account is full, with a switch back when an account has room. For Codex, when to spend banked usage resets, and a wait under which a reset is not worth it.
- **Banked usage resets** lists each Codex account's resets and spends one on request. Anthropic's saved resets have no API; apply them in claude.ai Settings > Usage.
- **Router models** edits `router/<name>` models: a chain of models (with an account each, and a thinking level), how they are picked, and whether a route waits for a reset when all are exhausted.

The plugin writes the router's config file and runs `/router` in a temporary pi session for sign-ins, removals, usage reads, and resets. New pi sessions use the changes; running ones after `/reload`. With pi older than the `providerAuth` feature, the router keeps adding `anthropic-2/…` copies of the models, and the tab says so.

![The Subscriptions tab: two Claude accounts, one at its 5-hour limit, the threshold policy with a Codex fallback, two Codex accounts with the fill policy and resets when all are full, and a router model](assets/screenshots/subscriptions.png)

### Claude plugins

The `claude-marketplace` extension installs Claude Code plugins into pi: their commands become prompt templates, and their skills, agents, hooks, and MCP servers load in pi sessions. The tab lists your marketplaces and their plugins.

- **Add marketplace** takes a GitHub `owner/repo`, a git URL, a local folder, or `claude-plugins-official`, for every workspace or for this one. **Import from Claude Code** adds the marketplaces and plugins of your Claude Code settings.
- Each marketplace has an auto-update switch, **Update**, and **Remove**.
- Install a plugin for every workspace or for this one. Its switch turns it off (pi stops loading what it added) and on again. **Update**, **Reinstall**, and **Uninstall** are in its row, with the skills, commands, agents, hooks, and MCP servers it added, and the parts pi does not support.

Each change runs `/claude-plugins …` in a temporary pi session, as typing it in pi would. Running pi sessions pick changes up on `/reload`. If the extension is missing or off, the tab installs or turns it on.

![The Claude plugins tab: two marketplaces with auto-update switches, and the installed plugins, one opened to show its commands and agents](assets/screenshots/plugins.png)

### Skills

Lists every skill pi loads for the workspace, grouped by where it comes from, in the order pi ranks them: packages and settings entries, the workspace's `.pi/skills` and `.agents/skills`, pi's `skills` folder, `~/.agents/skills`, and Claude plugins. It marks skills that another skill of the same name overrides, skills only `/skill:name` runs, name and description problems, and, when `deferred` is on, each skill's deferred mode.

- A skill's switch writes a `+` or `-` entry to the `skills` list in settings.json, as `pi config` does: global for global skills, the workspace's for workspace skills.
- Tap a skill to read or edit its `SKILL.md`, or to delete it. Skills from Claude plugins and packages are read-only here; their plugin or package owns them.
- **New skill** writes `<name>/SKILL.md` in pi's folder, `~/.agents/skills` (which other coding agents read too), or the workspace's `.pi/skills` or `.agents/skills`.

**Prompt templates** works the same way for `/name` templates in pi's `prompts` folder, the workspace's `.pi/prompts`, and Claude plugins, with the `prompts` settings list.

![The Skills tab: a workspace skill, pi's skills with one turned off and one that only /skill:name runs, ~/.agents skills, and a skill from a Claude plugin, each with its deferred mode](assets/screenshots/skills.png)

### Context

- **System prompt.** The global and workspace `SYSTEM.md` (it replaces pi's built-in prompt) and `APPEND_SYSTEM.md` (it adds to it), with which ones pi uses here. Create, edit, or delete them.
- **Context files.** The `AGENTS.md` or `CLAUDE.md` files pi adds to every session in the workspace, in pi's order: the agent directory's, then one per directory from `/` down to the workspace. Each lists its `@path` lines and whether those files exist. Create the global or workspace file if it is missing.
- **Includes.** The config of the `context-include` extension, which inlines `@path` lines.

![The Context tab: the system prompt files with the global APPEND_SYSTEM.md in use, and the context files with their includes](assets/screenshots/context.png)

### Workflows

Each workflow shows as a pipeline: its steps, their models, and markers for approvals, loops, and waits. The editor covers every field of the format: models (or **Ask at run**), thinking, tools, skills, MCP servers, subagent rules, environment, limits, and the task options for waits, repeats, goals, approvals, and skills. New workflows start with `anthropic/claude-opus-5-5` at medium thinking.

![The workflow editor with the pipeline rail on the left and the docs-check step's tasks and agent settings on the right](assets/screenshots/editor.png)

In a worktree, the tab also lists the workflows saved in the main checkout and runs them in the worktree. The plugin says when a directory is a worktree, whose `.pi` files go away with it unless you commit them, and when pi does not trust a directory and so ignores its `.pi` folder.

### Runs

**Run** asks for the `{{inputs}}`, for models marked **Ask at run**, and where to run: this workspace, another workspace, or a new worktree that Paseo creates. Runs that wait for you come first in the Runs tab. A run's view follows the working step, streams the agent's output, and takes a message for the agent.

![The run dialog with New worktree selected: the project, an optional branch and base, and the workspace title](assets/screenshots/run-dialog.png)

![Runs grouped into Needs you, Active, and Finished, each with its workspace, progress, and cost](assets/screenshots/runs.png)

### Pi Rust controls

When you create a workspace or draft an agent, select **Pi** or **Pi Rust**. On desktop, click **Pi Rust** beside the model for settings. On a phone, tap the model to open **Agent settings**. **Fast by default** (the lightning bolt) appears only when Pi confirms the selected model supports it. The toggle saves `fastMode` in the daemon's global Pi settings immediately, even if you discard the draft. It applies to new sessions on supported models and can cost more. Paseo's provider picker still uses the configured harness name.

In chat, open the **Pi Rust** pill. **Fast mode** appears only if the current model supports it and the session offers `/fast`. It sends `/fast on` or `/fast off` to that session and Pi saves the choice for new sessions too. **Context**, **Usage**, and **Reload** run the corresponding Pi commands. The pill offers only commands the agent advertises and queues them behind a running turn. Tap the short session ID to copy the full ID. **Settings** opens the plugin settings, and **Overview** and **Runs** open the manager for this workspace.

Open **Pi Rust → Extensions** to work with the current session:

- **Status** shows which extensions loaded and any load errors. **List** shows the configured extensions. **Manage** opens the [Extensions tab](#extensions) for this workspace.
- Search **Session commands** by command, description, or extension name. Commands that match installed extensions appear first. The list also includes other commands and prompt templates the agent offers.
- Select a command, pick a subcommand and fill in its arguments, then choose **Run in chat**. For example, run `/goal-status` with `verbose`. The menu comes from the extension's description, or from the command's argument hint. The command runs in this chat and can ask questions or start a model turn. After you change extensions, choose **Reload** in the pill.

[Preview extension commands on a phone](assets/screenshots/mobile-commands.png)

Each pi agent's composer has a **Pi Rust** pill next to Tasks and Subagents; other agents get it while a workflow run they started, or one in their folder that no other Paseo agent started, is active. The label sums up the agent's work, such as `Approve · todos 2/4 · 2 agents`. The popover shows approvals, the Todo Tree, the subagent runs the agent started, the background tasks of the agent's pi session with the end of their output, workflow runs, the workspace's goal, timers, and what deferred kept out of the session's last prompt, and refreshes every second or two. A run that a Paseo agent started shows only on that agent.

![Pi Rust controls in chat with a pending workflow approval, fast mode, and session shortcuts](assets/screenshots/composer.png)

With `marketplace:subagents` installed, **Subagents** lists the runs the agent started, running and queued ones first, then those that ended in the last hour. Each row shows the agent, its handle, what it does now (the tool it runs, or that it waits for a slot), its Todo Tree progress, and its tokens. Open a row to read its answer, send it a message that it reads after its current tool call, move a foreground run to the background, or stop it. A run whose process is gone shows as lost.

With `marketplace:todo-tree` installed, open **Pi Rust → Todo Tree** once the session has a board. The pill shows progress across tasks with no subtasks. Use **Add task** to create a root task. Expand a task to see its owner and notes, post a note, or add a subtask up to four levels deep. You can change a task's status until it has children. After that, its status follows theirs.

![Todo Tree with nested tasks, progress, and notes from the user and the test agent](assets/screenshots/todo-tree.png)

[View the phone layout](assets/screenshots/mobile-todo-tree.png)

### Pi Rust provider

The plugin adds a **Pi Rust** provider: pi in ACP mode (`pi --mode acp`), with the models, thinking levels, and commands pi offers. Choose it when you create an agent. With `marketplace:subagents` installed, each subagent run the agent starts shows as a child agent under the call that started it, on Paseo 0.22 or later:

- one child per run of a `subagent` call, single or parallel, in the foreground or the background;
- a resumed run as a new child under the resume call;
- each run of a `subagent_workflow` script under the workflow call, its description starting with the workflow's name;
- runs that a subagent starts under that subagent.

A child's timeline is the run's pi session: its prompt, messages, thinking, and tool calls, up to 200 items. It stays running until the run ends, and then shows completed, failed, or canceled. A run whose process is gone shows failed. When you open an existing agent, its earlier runs appear before the first prompt. The `subagent` and `subagent_workflow` calls show as subagent rows with the agent and task.

The built-in **Pi** provider keeps working as before; Paseo shows its children only for single `subagent` calls.

### Composer and agents

- `/workflow run <name> key=value` starts a run and adds a live card to the agent's timeline; `--worktree[=branch]` runs it in a new worktree and `--fg` in the foreground. `/workflow approve`, `stop`, `resume`, and `skip` control runs, `/workflow new` opens the editor on a new workflow, and `/workflow runs`, `status`, `list`, and `edit <name>` open the matching view. A run card shows a resume within about 10 seconds, wherever it came from.
- `/pi-ext install|remove|enable|disable|update <source> [-l]` manages extensions.
- Paseo agents get the `pi_extensions` tool, and `pi_workflows` when the `workflows` extension is installed; `pi_extensions` can also run an extension's command, such as `deferred status`. An agent that starts a run gets the step reports as a message when the run ends. The tools cannot approve tasks.

## Settings

**Settings → Plugins → Pi Rust** or **Pi Rust: Settings** in the Command Center:

| Setting | Default | What it does |
| --- | --- | --- |
| Fast mode by default | Off unless already set in Pi | Appears when Pi's default model supports fast mode. Sets `fastMode` in Pi's global `settings.json` for new sessions. |
| pi binary | `$PI_BIN`, then `PATH` | The pi executable. |
| Agent directory | `$PI_CODING_AGENT_DIR`, then `~/.pi/agent` | pi's settings, extensions, and workflow files. |
| Workflow runner | The installed `workflows` extension | The `pi-rust-ext` binary that runs workflows. |
| Run in the background by default | On | Background runs keep going when the plugin stops. Foreground runs stop as interrupted and can resume. |
| Report run ends to the agent | On | Sends the step reports to the agent that started a run. |
| Agents with the tools | Every agent | Every agent, every agent except pi agents (they have the `workflow` tool), or none. `pi_workflows` needs the `workflows` extension. |

## Data and permissions

The plugin runs `pi` and `git` on the daemon machine, and runs each native extension's program with `--describe`, which prints its description and exits. It reads and writes pi's settings, extension settings files under `ext/`, workflow definitions, run directories, session files, and `mcp.json` files, the system prompt, context, skill, and prompt files you edit, reads the state files of the `background-tasks`, `deferred`, `goal`, `timers`, `todo-tree`, and `subagents` extensions, writes steering messages and stop and background requests for subagent runs, starts the workflows runner as a detached process, and signals a background task's process group when you stop it. It creates Paseo worktrees only when you ask for one, and Paseo agents only when you choose **Run in a new pi agent**. During an MCP sign-in it requests the address you paste, which must point to this machine (`127.0.0.1`, `localhost`, or `[::1]`), so that pi's sign-in listener receives the code. Readiness checks run `pi auth check` without reading credentials or refreshing tokens. Edits keep a file's permissions; a new settings file with API keys is readable only by its owner, and the app never receives the saved keys. Updates and installs download from the Pi Rust releases, the extension marketplace, npm, or Git, as `pi` does; Claude plugin marketplaces and plugins are cloned from Git by the `claude-marketplace` extension. The plugin sends nothing anywhere else.

Project workflows and settings follow pi's project trust: the plugin does not save project workflows where pi does not trust the directory.

## How it works

The plugin starts runs the way pi does. It writes `run.json` in `<agentDir>/ext/workflows/runs/<id>/` and starts `pi-rust-ext workflows --runner <dir>` detached, so runs outlive the plugin. Commands to a runner (`stop`, `skip`, `approve`, `mode`, `interrupt`) are JSON files in the run's `commands/` folder, and messages to the working agent are JSON strings in `inbox/`. The plugin keeps `sessions/<pid>` fresh, so a foreground run stops when the plugin stops, as it does when pi quits.

The Pi Rust provider starts `pi --mode acp` (with `--agent-dir` when the setting names one) through Paseo's ACP runtime. For each session it reads the `state.json` of every run whose `owner` is the session id, or the id of a run it already shows, about once a second while runs are active. A run opens as a provider subsession beneath its owner, with the run's `toolCallId` as the spawning tool call, and its timeline follows the run's `sessionFile`.

The skill catalog comes from `pi --mode rpc` with `PI_WORKFLOW_RUN` set, so that pi does not watch or report runs. A Paseo pi agent's persistence session id is its pi session id; the status pill uses it to find the agent's background tasks, timers, Todo Tree board (`<agentDir>/ext/todo-tree/sessions/<sessionId>/board.json`), and subagent runs (each `<agentDir>/ext/subagents/runs/<id>/state.json` whose `owner` is the session id). Steering writes a letter to `ext/subagents/mailbox/<run id>/`; stop and background write `control/stop` and `control/background` in the run directory, which the extension takes. The installed marketplace binary handles edits through `pi-rust-ext todo-tree --user <sessionId>`, records them as user actions, and checks the board's epoch. Edits do not call a model.

| Path | Contents |
| --- | --- |
| `shared/` | The workflow format and its validation (matching `extensions/workflows/src/model.rs`), the `--describe` format and its schema subset (matching `crates/pi-ext-sdk/src/schema`), run and status types, and RPC contracts |
| `server/` | pi commands, workflow files, the runner protocol, status readers, skills, prompts, context, Claude plugins, agent tools, the Pi Rust provider |
| `client/` | The Pi Rust screen, the Workflows panel, the run card, the status pill, and settings |
| `test/` | Node tests with a fake `pi`, a fake runner, and temporary agent directories |
| `scripts/` | Releases and screenshots |

## Development

```sh
npm ci
npm run check            # type check and tests
paseo plugin add "$PWD"  # then: paseo plugin reload pi-rust
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow, commit messages, and releases.

## Releases

Versions follow [Semantic Versioning](https://semver.org). Commit messages follow [Conventional Commits](https://www.conventionalcommits.org): `fix:` makes a patch release, `feat:` a minor release, and `!` or `BREAKING CHANGE:` a major release. Each push to `main` releases the changes since the last tag: it updates `package.json` and [CHANGELOG.md](CHANGELOG.md), tags `vX.Y.Z`, and publishes a GitHub release.

## License

[MIT](LICENSE)
