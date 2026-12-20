# Paseo Toolkit

[English](README.md) | [简体中文](README_zh.md) | [Product PRD (zh)](docs/product/prd.md) | [Docs Center](docs/README.md) | [Glossary](GLOSSARY.md) | [Changelog](CHANGELOG.md) | [Contributing](CONTRIBUTING.md)

`paseo-plugin-toolkit` provides Paseo with a cross-Host workbench and project-first navigation, personal AI sessions, a session list with smart titles, a workspace quick-question library, conversation display tools (sticky questions, read-only messages, compact activity, prompt enhancement), shared AI model configuration, and a macOS editor highlighting patch. The plugin installation ID is `toolkit`.

## Features

| Module                   | What it does                                                                                                                                                         | Default                | Where to find it                                    |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | --------------------------------------------------- |
| Workbench                | Project and Host views, Global Overview, Knowledge & Action (personal AI, memory, skills), confirmed creation, history search                                        | Off                    | Sidebar / Toolkit Settings → Workbench              |
| Project-first navigation | New sidebar: Project / Host / Name / Groups browse modes, pins, context menus, live agent state                                                                      | Off (per device)       | Toolkit Settings → Workbench → new sidebar switch   |
| Sessions                 | Automatic titles, right-side session list, `/session-title`, Archive & new, permanent delete                                                                         | On                     | Right Explorer "Sessions" panel, composer           |
| Quick questions          | Workspace question library, composer popover, manual editing, AI suggestions from history                                                                            | On                     | "Quick questions" above the composer                |
| Sticky questions         | Keeps the active user question pinned while scrolling; expand or copy it                                                                                             | On                     | Automatic; per-conversation "Sticky Questions" pill |
| Read-only messages       | Hides sent-message revert actions on web/desktop to avoid accidental branch overwrites                                                                               | On                     | Automatic                                           |
| Compact activity         | Folds reasoning and tool calls per turn or shows them as cards, three palettes (based on [compact-agent-activity](https://github.com/cnaron/compact-agent-activity)) | On                     | Automatic; Toolkit Settings → Chat & Interaction    |
| Prompt enhancement       | Rewrites a draft into a clearer, more executable prompt using project context, with restore                                                                          | On                     | Composer "Enhance prompt", `/enhance`               |
| Shared models            | Host-default and workspace-override models shared by summaries, enhancement and session titles                                                                       | Requires configuration | Toolkit Settings → AI & Models                      |
| Editor highlighting      | Adds `.env`, shell dotfile and `.gitignore` highlighting to the macOS Paseo app                                                                                      | Auto-patch on          | Toolkit Settings → System & Environment             |

> [!NOTE]
> Features that depend on shared models (history summaries, prompt enhancement, smart session titles) do not call any model until an endpoint is configured; the UI tells you it is missing.

## Quick Start

1. **Install**: on the daemon host run `paseo plugin install github:lyhu/paseo-plugin-toolkit --ref main`, then confirm `toolkit` is `running` with `paseo plugin ls` (see [Install and Manage](#install-and-manage)).
2. **Open settings**: go to **Settings → Plugins → toolkit (··· menu) → Toolkit Settings**. Every switch lives here; the Overview tab shows each module's status with quick links.
3. **Configure a model**: on **AI & Models**, enter an OpenAI Chat Completions–compatible endpoint, API key and model, then run the connection test. This enables history summaries, prompt enhancement and smart session titles.
4. **Try the defaults**: open any agent conversation. Reasoning and tool calls fold into one summary line per turn (compact activity); the current question sticks to the top as you scroll up; **Quick questions**, **Sticky Questions** and **Archive & new** appear above the composer, **Enhance prompt** appears in the composer toolbar, and the right Explorer offers **Sessions**.
5. **Enable the workbench if you need it**: on one always-online configuration Host, turn on **Workbench → Enable Workbench View**. For project-first navigation, also turn on the **new sidebar** switch on each device and pick the workbench view name in Paseo **Settings → Sidebar → Sidebar view**.

## Requirements and Platform Support

Requires **Paseo 0.22.0 or later** (`>=0.22.0`), with no upper version limit. Both client and daemon must meet this minimum. Built against Paseo SDK 0.22.1.

| Feature                            | Desktop / Browser                                          | iOS / Android                                                                    |
| ---------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Workbench                          | Browser runtime verified; uses native workspace navigation | React Native component tests; simulator and physical-device verification pending |
| Project-first navigation           | Available (hover, right-click, keyboard menu key)          | Components support long-press menus; physical-device verification pending        |
| Sessions                           | Available; Archive & new requires web or desktop           | Session list available; Archive & new unavailable                                |
| Quick questions and model settings | Available                                                  | Cross-platform components; physical-device verification suggested                |
| Sticky questions                   | Available in active conversation views                     | Unavailable (relies on web viewport adapter)                                     |
| Read-only messages                 | Available                                                  | Unavailable (relies on web viewport adapter)                                     |
| Compact activity                   | Available                                                  | Cross-platform timeline renderers; physical-device verification suggested        |
| Prompt enhancement                 | Composer action, in-place rewrite and undo                 | Composer action, in-place rewrite and undo                                       |
| Editor highlighting                | macOS Paseo 0.18.x app only                                | Not applicable                                                                   |

## Install and Manage

### Install from GitHub

Run on the daemon host with Paseo plugins enabled (ensure Git, Node.js, and npm are available in the daemon environment):

```bash
paseo plugin install github:lyhu/paseo-plugin-toolkit --ref main
paseo plugin ls
```

The installation ID is `toolkit`; verify that its status is `running`. Paseo automatically clones the repository, runs dependency preparation (`npm ci --omit=dev --ignore-scripts`), and compiles the TypeScript plugin.

### Install from a Local Checkout

Ideal for local plugin development and debugging:

```bash
git clone https://github.com/lyhu/paseo-plugin-toolkit.git
cd paseo-plugin-toolkit
npm ci
npm run typecheck
npm run lint
paseo plugin install "$PWD"
paseo plugin ls
```

This registers the local directory. Edits to the source code take effect upon running `paseo plugin reload toolkit`.

### Update and Troubleshoot

For GitHub installations:

```bash
paseo plugin update toolkit
paseo plugin ls
```

For local checkouts: run `git pull --ff-only` and `npm ci`, then reload:

```bash
paseo plugin reload toolkit
paseo plugin logs toolkit
paseo plugin disable toolkit
paseo plugin enable toolkit
```

**Troubleshooting Tips**:

- **Repository Access**: Verify network connectivity, Git credentials, or proxy settings on the daemon host.
- **Dependency Preparation**: Check npm availability and review `$PASEO_HOME/daemon.log`.
- **Runtime Errors**: Inspect plugin runtime logs with `paseo plugin logs toolkit`.
- **Multi-host Environments**: Select the target host when managing multiple Paseo hosts. Source code, settings, question libraries, and credentials are kept isolated per host.

## Workbench

### Enable

1. Turn on **Enable Workbench View [Host]** under **Settings → Plugins → toolkit (··· menu) → Toolkit Settings → Workbench**. Workbench is off by default; enable it on one stable configuration Host only. The same switch registers or removes the workbench screen, sidebar entry and themes.
2. Connect all devices to that configuration Host; it stores groups, ordering, pins and display preferences.
3. Optional: change the **Sidebar Tree View Name** on the same tab (default 「我的工作台」; leave empty to restore the default).

Once enabled, open Workbench from the sidebar. Hosts are in Global Overview; skills and memory are managed in Knowledge & Action’s right panel. Project and Host views use the same catalog. Clicking a workspace opens Paseo's native workspace, retaining its **Agent and Terminal tabs**.

### Project-first navigation (new sidebar)

![Project-first navigation mockup](docs/images/project-navigation.svg)

> Mockup: hand-drawn from the current UI structure, not a real screenshot. Colors and details may differ from the actual interface.

**How to enable**: with Workbench on, turn on the **new sidebar** switch (`启用新版侧栏 [设备]`, a device-level setting) under **Toolkit Settings → Workbench**, then select the view named after your workbench in Paseo **Settings → Sidebar → Sidebar view**. The switch is saved per device; without it the classic sidebar below is used.

**How to use it**:

- **All projects and Locate**: the header shows **All projects** with a count; click it to return to the full list. **Locate current** scrolls to and highlights the workspace you are in.
- **Search and filters**: search matches projects, hosts, branches and sessions; Shift+Cmd/Ctrl+S focuses the search box. To its right sit **Collapse all / Expand all**, **Filter** (multi-select status, provider, host, group and connection, with **Clear filters**) and **Sort & view** (workspace sort, session sort, include archived in search). Active conditions are summarized and can be cleared at once.
- **Four browse modes**: switch between **Project / Host / Name / Groups** with the tabs below the search bar. Project mode sorts by recent activity and merges linked projects across hosts; Host mode groups by host; Name mode sorts alphabetically; Groups mode follows the custom groups from the search workbench and lists **Ungrouped** projects.
- **Three-level tree**: project → workspace → session, with thin guide lines between levels. Project rows show the project icon, a host pill ("N hosts" when linked across hosts) and **+** (hands off to Paseo's native project entry to create a workspace). Workspace rows show the name and a branch pill; the leading chevron collapses or expands its sessions (saved per device), and a collapsed workspace shows its session count and top-priority status. Session rows start with the provider's official icon and are ordered by the latest user input.
- **Live agent state**: each session ends with a plain status dot — a blue spinner while running, a haloed green dot for unread finished turns, yellow for needs input, red for errors and a small grey dot when idle; the status text lives in the accessibility label. A live status strip under the search bar lists sessions that need input, errored, are running, starting or finished unread; tap one to open it and reveal it in the tree.
- **Pins**: only workspaces can be pinned (never sessions or projects) into a **Pinned** area shared by all four modes; pinned workspaces expand their sessions too and show their project and host inline. Drag to reorder; the original position is kept. Project pins saved by older versions are ignored on read and never deleted. Pin changes show immediately, are saved in order to the configuration Host, and retry once on concurrent edits from another device.
- **New session and terminal**: the top of each workspace's "…" / right-click (long-press on mobile) menu offers **New Agent session** (web/desktop: opens the workspace and triggers Paseo's native `Cmd/Ctrl+Shift+A` shortcut) and **New terminal**; mobile offers **Open workspace**. A separator divides them from pin, rename, copy path and archive. Workspace rows no longer show a separate **+** button.
- **Context menus**: right-click, long-press, or use the **More** button shown on hover or keyboard focus (the keyboard menu key or Shift+F10 also work) on project, empty-project, group, workspace and session rows:
  - Project: **Rename project**, **Remove project**;
  - Group: rename, delete (deletes only the group, never projects, workspaces or sessions);
  - Workspace: pin, rename, copy path, archive (confirmed; unpins on success);
  - Session (hover shows only "…"): rename, generate title, **Copy agentId** (with a toast), archive, permanently delete (confirmed). Running or initializing sessions block rename, generate title, archive and delete; Copy agentId is always available.
- **Rename / remove project**: affects only the plugin navigation, never Paseo's native project or files on disk. Leave the name empty to restore the original. Removal asks for confirmation and also clears legacy project pins; restore from **Hidden projects** at the bottom of the sidebar, where records of offline projects can also be cleared. Saved pins, hidden projects and names keep working when hosts go on- or offline or project links change.
- **Archived**: the **Archived** section at the bottom of the sidebar starts collapsed. Expanded, it lists archived sessions from online hosts by project → workspace (the latest 5 per workspace, with **Show more**); each session's "…" menu offers **Restore session**, **Copy agentId** and **Delete permanently** (confirmed). Turn on **Include archived in search** under **Sort & view** to match archived session titles while searching. Archived workspaces cannot yet be listed or restored through the public SDK; use Paseo's native UI for them.
- **Footer**: **Manage groups** opens the search workbench to maintain groups; **Knowledge & Action** opens the personal AI workspace.

> [!WARNING]
> Workbench preferences now use a pin-based format (old favorites migrate to a regular group named 「原收藏」, shown according to the UI language). Upgrade the plugin on every device; older plugin versions get an upgrade prompt when saving workbench settings and cannot overwrite the new data.

### Classic sidebar (Workbench view / Native view)

Without the new sidebar, web and desktop show **Workbench view / Native view** buttons at the top of the sidebar; there is no dropdown. Workbench view lists every custom group as a root folder, with its associated projects and workspaces beneath it in the saved order; **All projects** is not another root folder. Repeated projects can appear in multiple groups and expand independently. Native view restores Paseo's original project tree. Project rows reveal native-style plus and More controls on hover. Plus opens native workspace creation; More reuses the original settings, new-window, file-manager and removal menu as supported by the host, including native confirmation and Host scope. A group's More menu offers **Show workspaces only** to hide its project level; this setting persists with the group. The selected view is a device preference; group contents and order persist on the configuration Host. On mobile a single sidebar row opens the workbench screen.

### Search workbench and Global Overview

The search workbench owns group names, membership, and ordering. Drag custom group tabs to reorder them; **All projects** stays first and cannot be dragged. Use the six-dot handle on a project card title to reorder projects within a group. Editing a group preserves its position. **Add project** appears only in manual groups.

Each card represents one native project on one Host and lists all its workspaces directly, with a copyable truncated path, project actions at the top right and a More menu on each workspace. Desktop and browser menus reuse native actions, including their Host scope, settings and removal confirmation; the project menu also offers workspace creation and group/scenario controls. Card action menus are not yet available on native iOS/Android; use native navigation there.

Reopening the workbench restores the last group, search text and scope, Host/scenario filters, filter-panel visibility and Host grid/list selection, saved separately for each device and configuration Host. A/B/C layout remains a device preference. Deleted groups fall back to All after the configuration loads.

Global Overview separates project names, copyable paths and branches from indented workspace rows; long names stay on one line with ellipses. Each Host initially shows its five most recently active native projects. More shows the remaining count and reveals five more at a time; grid and list share the expanded count. Project activity is the latest workspace user-message timestamp, falling back per workspace to native activity or creation time. Projects without activity retain their original order at the end.

Choose the four Workbench palettes in Paseo's official **Settings → Appearance** theme picker. Theme changes apply through Paseo, and the screen follows the active theme. The plugin also provides compact layouts; mobile behavior is covered by React Native component tests, not a booted simulator or physical-device acceptance test.

### Knowledge & Action, memory, and skills

The sidebar always offers a **Knowledge & Action** entry. Opening it creates or reuses the native workspace under `$PASEO_HOME/workbench`, preserving existing conversations. Native conversations keep Paseo’s model selection, composer, tool calls and permissions. The native header’s Skills and memory button opens the Knowledge context panel in the right Explorer, with skills, memory, reference-project selection and creation plans. Compact clients can access it through the native side panel. On desktop/web, View content opens the real SKILL.md in a native Markdown tab in the main pane while retaining the context panel; repeated opens reuse the native file tab.

The entry cannot be reordered or removed in Workbench, and the system project is omitted from custom group navigation. Plugins cannot veto removal from other native surfaces; a missing workspace keeps its saved identity and reports a recovery error rather than silently creating a replacement.

Personal memory records support editing, confirmation, enable/disable, and deletion. Only confirmed, enabled records matching the context scope are included. Personal AI receives the personal scope, with a bounded context budget. Records are reference material with provenance, not execution authorization. History indexing does not automatically turn conversations into memory.

Skills are real `SKILL.md` files. Enabled skills live in `.agents/skills`; disabled skills move outside that discovery directory and are excluded from personal AI tool context. Native sessions created in the reserved directory also receive Workbench tools, enabled skills and confirmed scoped memory within a budget. The reference project never changes the execution directory. Existing sessions may retain previously loaded content: start a new session after changing skills. Plugin reload or restart expires existing Workbench tool connections; create a new personal AI session afterward.

### Confirmed creation and history search

Creating a project, workspace, or session first saves an editable plan with its target Host, directory or workspace, Provider/model, and prompt. **Confirm and execute** performs the real SDK operation. AI tools can prepare plans and read their results; they cannot execute them. Completed, failed, partial, cancelled, and unknown outcomes remain distinct, and handled plans cannot run twice. Partial results preserve known resource identities. Unknown outcomes require checking the target before preparing another request.

A local new project can create its final directory if the parent already exists. A remote target must already contain the selected directory; the plugin does not create it on the configuration Host. Remote operations use the target Host's SDK connection.

History search covers explicitly indexed sessions and shows coverage and errors. It reads user and assistant text, excludes tool output, and preserves the previous complete index if cancellation, missing pages, or limits interrupt indexing. A session is limited to 10,000 text entries and 16 million characters per indexing run. Search results identify the source Host, workspace, and session. Unindexed or failed sessions are not presented as fully searched.

## Sessions, Smart Titles, and Archive & New

Sessions is on by default and reuses the [shared AI models](#shared-ai-models) (workspace override first, otherwise the default model of the session's Host).

**Automatic titles**: controlled under **Toolkit Settings → Smart Features → Smart session titles**. For new sessions with known turn boundaries, Toolkit summarizes and maintains a business title after each of the first 5 completed turns (turns 1–20 and max title length 1–100 are configurable; default 30). Manually edited titles are protected and never overwritten automatically.

**Session list**: the **Sessions** panel in each workspace's right Explorer (also available from the Command Center):

- Shows all sessions by default, including archived and unnamed ones, most recent first, with number, title, time and turn count;
- Search plus **All / Active / Archived** filters; double-click to open a session;
- The trailing **More** menu offers **Generate title** (silent background naming), **Copy title**, **Rename**, and **Permanently delete**. Permanent deletion also removes the Paseo session, Toolkit summary and search index, and the matching local Codex / Claude / Grok provider history, while keeping project files. Running sessions, shared provider histories, and sessions whose ownership cannot be verified cannot be deleted.

**Manual naming**: send `/session-title` (no arguments) in an agent composer. Toolkit reads all readable user and assistant text (long histories in segments) and silently sets the title, without opening a panel or asking for confirmation.

**Archive & new**: the **Archive & new** pill next to **Sticky Questions** above the composer. It first saves a background naming job, then immediately submits the native `/clear` so the host archives the old session and opens a fresh draft; the summary and title finish in the background and failures are recorded on the Host. Web or desktop only; submission is blocked if the composer contains attachments, is not editable, or its content changed.

## Quick Questions

Click the **Quick questions** button above the chat composer to open the popover:

- Real-time search across the workspace question library.
- Click the row's send icon to send immediately, or select a question to edit and refine it in the composer popover before sending.
- Sending is allowed only when the conversation is idle.
- While composing a new agent, the same button appears beside **Import session** above the draft composer. Selecting a question fills the draft, where you can edit it before sending. Draft filling requires the web or desktop app.

Click the **settings icon** in the top-right corner of the popover (or use the Command Center item for maintaining quick questions) to open the workspace maintenance panel:

- **Add Questions**: Create frequently used prompts or templates (up to 8,000 characters per item).
- **Edit & Reorder**: Edit content with the pencil icon and reorder with arrow controls.
- **Accidental Deletion Protection**: Clicking delete triggers a confirmation prompt with a 2-second countdown.
- **Explicit Persistence**: Additions, edits, reordering, and deletions are saved to disk only when clicking **Save changes**.

> Quick questions access is governed by two independent switches: a global host-level switch (**Toolkit Settings → System & Environment**) and a workspace-level switch in the maintenance panel.

### Intelligent Workspace History Summaries

Expand **Summarize workspace history** in the maintenance panel:

1. **Conversation Scan**: Reads accessible conversation history in the current workspace (including archived sessions).
2. **Sample Extraction**: Extracts the most recent **user question samples** in reverse chronological order (default: 50 messages, configurable per workspace).
3. **AI Clustering & Synthesis**: Sends batched questions with relevant context to the configured AI model, grouping them into up to **20 high-frequency candidate questions** with repeated intents prioritized.
4. **Review & Adoption**: Inspect up to 3 original source references per candidate with direct navigation; refine individual items, adopt candidates in bulk, or discard unwanted rows.
5. **Merge into Library**: Click save to merge accepted candidates into the question library, automatically skipping exact duplicates.

Users can also customize the **Summary prompt** per workspace in the collapsible prompt section to steer model synthesis priorities.

## Shared AI Models

Navigate to **Settings → Plugins → toolkit (··· menu) → Toolkit Settings → AI & Models**, or expand **Model settings** in the quick questions panel.

- **Multi-level Hierarchy**: Configure a host-wide default model shared by history summaries, prompt enhancement and smart session titles. Individual workspaces can override the host default when needed.
- **OpenAI-Compatible Protocol**: Connect any standard OpenAI Chat Completions endpoint. Supports automatic model list fetching and connectivity validation.
- **Security & Privacy**: API credentials are saved exclusively on the daemon host. The UI only receives configuration metadata and credential existence indicators—never raw keys.

## Conversation Experience & Display

![Conversation tools mockup](docs/images/conversation-tools.svg)

> Mockup: hand-drawn illustration of the sticky question bar, quick-questions popover, composer pills and the Sessions panel. Not a real screenshot.

### Sticky Questions

- **Enable**: on by default; the host-level switch is under **Toolkit Settings → Chat & Interaction**. Each conversation also has a **Sticky Questions** pill (pin icon) above the composer to turn it off or back on for that conversation only.
- **Effect**: while scrolling through long threads, the user question matching the viewport stays pinned at the top of the conversation. Long inputs collapse to 3 lines, with options to expand the full text or copy it with one click.
- Web and desktop only.

### Read-Only Sent Messages

- **Enable**: on by default; configure under **Toolkit Settings → Chat & Interaction → Readonly Message Protection**.
- **Effect**: hides the revert/rollback action on sent user messages in web and desktop clients, preventing accidental clicks from breaking conversation branches.

### Compact Activity

> [!NOTE]
> **Attribution and thanks**: Compact Activity is based on [cnaron/compact-agent-activity](https://github.com/cnaron/compact-agent-activity). It was ported into Toolkit and wired into the unified Toolkit settings (switch, display mode and palette). Many thanks to the original author for the open-source work! The original MIT license notice is retained in [LICENSE.compact](LICENSE.compact).

![Compact activity mockup](docs/images/compact-activity.svg)

> Mockup: hand-drawn illustration; summary text and card styles are indicative only. Not a real screenshot.

**How to enable**: on by default. Under **Toolkit Settings → Chat & Interaction**:

| Setting          | Options                                     | Notes                                                  |
| ---------------- | ------------------------------------------- | ------------------------------------------------------ |
| Compact activity | On / Off                                    | Off restores Paseo's native reasoning and tool display |
| Activity layout  | **Fold by turn** (default) / Separate cards | Shown only while compact activity is on                |
| Activity palette | **Vivid** (default) / Soft / High contrast  | Icon and status colors for each activity category      |

**What it does**:

- **Fold by turn**: all reasoning and tool calls in one assistant turn collapse into a single summary line such as `Thought · Ran 3 commands · Edited 2 files · Read 4 files`. Click it to expand that turn's reasoning text and tool calls; click again to collapse.
- **Separate cards**: every reasoning block and tool call is its own card with a category icon, color, status (running / completed / failed) and summary; edits show `+added −removed` line stats. Running and latest cards expand automatically; others can be expanded to inspect command output, diffs, search results or errors.
- Dedicated detail views cover shell, file read/write and edits (highlighted diffs), search, sub-agent progress, Paseo tools, GitHub and Exa, with syntax highlighting for code.
- Images in assistant replies are kept at their natural aspect ratio instead of stretching to full width.

### Prompt Enhancement

- **Enable**: on by default; toggle under **Toolkit Settings → Smart Features → Enable Prompt Enhance**. Requires a configured [shared AI model](#shared-ai-models).
- **Use**: click **Enhance prompt** (✦ icon) in the composer toolbar or run `/enhance <original prompt>`. The button switches in place between enhance / working / restore / retry.
- **Effect**:
  - Rewrites the draft into a clearer, more specific prompt: the goal, scope, constraints and expected result are made explicit where they follow from the request. Wording stays in the request's language and every technical detail and constraint is kept.
  - On agent composers it also reads lightweight project context: manifests, scripts, Git status, and key guidance documents (e.g., README, AGENTS, CLAUDE, CONTRIBUTING excerpts). Draft and new-workspace composers have no workspace to look up, so they use the host default model without project context. Drafts are limited to 20,000 characters; empty or over-limit input is not sent to the model.
  - Never sends the message. The enhanced text replaces the draft only if it is still exactly what you started from: editing while it runs cancels the pending result, and **Restore** is offered only while the text is still the enhanced version. Model failures or results identical to the original are reported with a specific reason. The action stays in the composer, so it works on desktop, web and mobile alike.

## Editor highlighting

Navigate to **Settings → Plugins → toolkit (··· menu) → Toolkit Settings → System & Environment**. Fills the editor gaps Paseo still has: `.env` / `.env.*`, shell dotfiles such as `.bashrc` / `.zshrc` (no extension), and `.gitignore`. INI, TOML, Shell (.sh/.bash/.zsh), SQL and Dockerfile are highlighted natively by Paseo 0.18, so the patch leaves them untouched. On macOS, Toolkit checks `/Applications/Paseo.app` on its Host whenever the plugin loads and applies the patch automatically by default. The settings panel provides environment status detection, a **Check and apply automatically on load** toggle, **Apply Highlight Patch**, and **Restore Original App**.

Only compatible Paseo 0.18.x frontend builds are modified. Backups are stored in `$PASEO_HOME/toolkit/editor-highlight/` and verified before restore; a backup from an older app cannot overwrite an upgraded app. Turn off automatic patching before restoring if you want the original files to remain. Reload the entire Paseo interface after applying or restoring; reopening a file tab is not enough. The daemon is not restarted. A remote Host cannot patch the app on your computer.

> [!CAUTION]
> This modifies resources covered by the macOS app signature and invalidates the original signature. Toolkit does not re-sign the app. Updates can replace the patch; reload Toolkit to detect and patch a compatible update again. Unrecognized builds and write permission failures are shown in settings. The patch affects only editor language registration, and reuses Shell syntax for dotenv and shell dotfiles.

## Unified Settings Console & Internationalization

All configuration is consolidated into a unified settings dashboard (**Settings → Plugins → toolkit → Toolkit Settings**) with a Master-Detail two-pane layout (left tab navigation, right settings), switching to top tabs on narrow screens:

- **1. Overview & Controls**: Displays plugin version, active host, submodules status matrix with quick navigation links, and global language preference (Simplified Chinese / English / Follow Client).
- **2. Chat & Interaction**: Sticky questions, read-only message protection, and compact activity with its display mode and palette.
- **3. Workbench**: Cross-host workbench master switch `[Host]`, the new sidebar switch `[Device]`, sidebar view name, and usage guidelines.
- **4. AI & Models**: Host default shared model endpoint and API credentials, connection testing, and workspace-level overrides.
- **5. Smart Features**: Session title automatic naming controls (master toggle, turns 1~20, max characters 1~100, quick link to model configuration) and prompt enhancement toggle.
- **6. System & Environment**: Quick questions library switch, macOS native editor syntax highlighting status, auto-patching switch, and one-click patch/restore actions.
- **Global Consistency Standards**:
  - **Hierarchical Enabling**: Every module card features a top-level master switch; disabling it automatically grays out and locks all descendant settings.
  - **Explicit Scope Badging**: Clear badges indicating `[Host]`, `[Device]`, `[Workspace]`, or `[macOS]`.
  - **Autosave with Instant Validation**: Settings validate and persist immediately on change/blur with informative error alerts.
  - **Content & Language Isolation**: Language preferences only affect UI labels and guides, never user prompts, conversations, or generated text.

## Data Storage and Privacy

Data is managed centrally under the host `PASEO_HOME` directory:

| Path                                                      | Content                                                                                      |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `~/.paseo/toolkit/project-tree.json`                      | Workbench structure, cross-Host project references, and revision                             |
| `~/.paseo/plugin-settings/toolkit/project-tree.json`      | Workbench switch and view name on the configuration Host                                     |
| `~/.paseo/toolkit/workbench/`                             | Preferences and pins, memory, personal AI identity, creation plans, and history index shards |
| `~/.paseo/workbench/`                                     | Personal AI workspace and enabled/disabled skill files                                       |
| `~/.paseo/toolkit/models.json`                            | Host default model, workspace overrides, and credentials                                     |
| `~/.paseo/toolkit/quick-questions/<workspace-hash>.json`  | Workspace question library, limits, and summary prompt                                       |
| `~/.paseo/toolkit/session-title/`                         | Session naming summary state and failure diagnostics (`failures.jsonl`)                      |
| `~/.paseo/toolkit/editor-highlight/`                      | Original-file backups for the editor highlighting patch                                      |
| `~/.paseo/plugin-settings/toolkit/session-title.json`     | Smart naming switch, turn count, and title length                                            |
| `~/.paseo/plugin-settings/toolkit/chat-view-display.json` | Feature switches, language, compact activity display mode and palette                        |

The new sidebar switch, view selection and collapsed state are device preferences stored locally on the client.

- **Permission Hardening**: Sensitive configuration files (models, credentials, question libraries) are created with restrictive `0600` file permissions.
- **Zero Third-party Intermediaries**: History summaries, prompt enhancement and session naming send only the necessary text to your configured endpoint. Requests are dispatched directly from the daemon host without external telemetry or intermediate relay services.

## Compatibility

Paseo 0.18 already provides folded activity groups and Mermaid rendering natively; Toolkit's compact activity is an optional alternative display, and turning it off restores the native one. If your environment includes other plugins that modify the Paseo conversation timeline (for example a separately installed compact-agent-activity), disable overlapping toggles in settings to prevent conflicting view transformations.

## Architecture and Development

```text
index.client.tsx       Client entry point and lifecycle registration
index.server.ts        Server entry point and lifecycle registration
client/
  project-tree/        Workbench sidebar: classic group view, project-first navigation, pins & menus
  workbench/           Workbench screen, Global Overview, Knowledge & Action, and themes
  session-title/       Sessions panel, /session-title, and Archive & new
  quick-questions/     Quick questions UI, candidate management, and progress views
  chat-view/           Sticky questions, read-only guard, prompt enhancement, settings fan-out
  compact/             Compact activity timeline transforms and renderers (based on compact-agent-activity)
  editor-highlight/    Editor highlighting client registration
  models/              Shared model configuration UI
  settings/            Unified Toolkit settings console
  agent-directory.ts   Shared agent directory and session discovery
server/
  project-tree/        Workbench RPC handlers and persistence services
  workbench/           Preference state, personal AI tools, creation plans, and history search
  session-title/       Session naming, history readers, deletion, and failure log
  quick-questions/     History readers, summary job orchestrators, and persistence
  models/              Model storage repository and endpoint probes
  chat-view/           Prompt enhancement service and context extractors
  editor-highlight/    macOS app patching, backup, and restore
  storage/             Revisioned atomic JSON storage layer
shared/
  project-tree/        Workbench data model, pure action reducers & RPC contracts
  workbench/           Workbench state, search, and AI contracts
  session-title/       Session title rules and contracts
  quick-questions/     Quick questions RPC contracts & summary prompt templates
  compact/             Compact activity presentation model, palettes, and tool parsers
  models/              Model definitions and contracts
  chat-view/           Display enhancement settings & prompt-enhancement contracts
  i18n.ts              Internationalization dictionaries and formatters
```

### Verification and Testing

```bash
# Type checking
npm run typecheck

# Code quality & formatting check
npm run lint
npm run format:check

# Automated unit tests
npm run test -- run
```

Before submitting changes, read [Contributing](CONTRIBUTING.md) and record user-facing changes under `## [未发布]` in [CHANGELOG.md](CHANGELOG.md). Versioning rules and the release process are defined in [docs/release.md](docs/release.md).

## Acknowledgments

- [cnaron/compact-agent-activity](https://github.com/cnaron/compact-agent-activity): Toolkit's **Compact Activity** feature (per-turn folding / detailed cards for reasoning and tool calls, three palettes, tool detail views) is based on and ported from this project. Sincere thanks to the original author for the design and the open-source implementation.

## Licenses

This project is released under the MIT license and includes the following component and reference-implementation license notices:

- [LICENSE.chat-view](LICENSE.chat-view)
- [LICENSE.compact](LICENSE.compact): Compact Activity, based on [compact-agent-activity](https://github.com/cnaron/compact-agent-activity)
- [LICENSE.editor-highlight](LICENSE.editor-highlight)
