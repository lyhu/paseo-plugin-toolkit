# Paseo Toolkit

[English](README.md) | [简体中文](README_zh.md) | [Product PRD (zh)](docs/product/prd.md) | [Docs Center](docs/README.md) | [Glossary](GLOSSARY.md) | [Changelog](CHANGELOG.md) | [Contributing](CONTRIBUTING.md)

`paseo-plugin-toolkit` provides Paseo with a cross-Host workbench and project-first navigation, a session list with smart titles, a workspace quick-question library, conversation display tools (sticky questions, read-only messages, compact activity, prompt enhancement), composer prediction, shared AI model configuration, and bot chats. The plugin installation ID is `toolkit`.

## Features

| Module                   | What it does                                                                                                                                                                                                                                  | Default                | Where to find it                                    |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | --------------------------------------------------- |
| Workbench                | Cross-host sidebar navigation, project groups, session history full-text search                                                                                                                                                               | Off                    | Sidebar / Toolkit Settings → Workbench              |
| Project-first navigation | New sidebar: Project / Host / Name / Groups browse modes, pins, context menus, live agent state                                                                                                                                               | Off (per device)       | Toolkit Settings → Workbench → new sidebar switch   |
| Sessions                 | Automatic titles, right-side session list, `/session-title`, Archive & new, permanent delete                                                                                                                                                  | On                     | Right Explorer "Sessions" panel, composer           |
| Quick questions          | Workspace question library, composer popover, manual editing, AI suggestions from history                                                                                                                                                     | On                     | "Quick questions" above the composer                |
| Sticky questions         | Keeps the active user question pinned while scrolling; expand or copy it                                                                                                                                                                      | On                     | Automatic; per-conversation "Sticky Questions" pill |
| Read-only messages       | Hides sent-message revert actions on web/desktop to avoid accidental branch overwrites                                                                                                                                                        | On                     | Automatic                                           |
| Compact activity         | Folds reasoning and tool calls per turn or shows them as cards, three palettes (based on [compact-agent-activity](https://github.com/cnaron/compact-agent-activity))                                                                          | On                     | Automatic; Toolkit Settings → Conversation & input  |
| Prompt enhancement       | Rewrites a draft into a clearer, more executable prompt using project context, with restore                                                                                                                                                   | On                     | Composer "Enhance prompt", `/enhance`               |
| Composer prediction      | After each turn, predicts your next message from the current chat; press Tab to accept as an editable draft without sending. Tap **Anticipate** above the composer to predict on demand (new-agent drafts use the workspace's past questions) | On                     | Idle composer, press Tab to accept                  |
| Shared models            | Host-default and workspace-override models shared by summaries, enhancement and session titles                                                                                                                                                | Requires configuration | Toolkit Settings → AI model                         |
| Bots                     | [Bot chats](#bot-chats), memory, routines, teams, skills and tools                                                                                                                                                                            | Off                    | Toolkit Settings → Bots                             |

> [!NOTE]
> Features that depend on shared models (history summaries, prompt enhancement, composer prediction, smart session titles) do not call any model until an endpoint is configured; the UI tells you it is missing.

## Quick Start

1. **Install**: on the daemon host run `paseo plugin install github:lyhu/paseo-plugin-toolkit --ref main`, then confirm `toolkit` is `running` with `paseo plugin ls` (see [Install and Manage](#install-and-manage)).
2. **Open settings**: go to **Settings → Plugins → toolkit (··· menu) → Toolkit Settings**. Host and per-device switches for every feature live here (quick questions also has a workspace-level switch); the Overview tab shows every feature's status with in-place switches and quick links.
3. **Configure a model**: on **AI model**, enter an OpenAI Chat Completions–compatible endpoint, API key and model, then run the connection test. This enables history summaries, prompt enhancement, composer prediction and smart session titles.
4. **Try the defaults**: open any agent conversation. Reasoning and tool calls fold into one summary line per turn (compact activity); the current question sticks to the top as you scroll up; **Quick questions**, **Sticky Questions** and **Archive & new** appear above the composer, **Enhance prompt** appears in the composer toolbar, and the right Explorer offers **Sessions**.
5. **Enable the workbench if you need it**: on one always-online configuration Host, turn on **Workbench → Enable workbench**. For project-first navigation, also turn on the **new sidebar** switch on each device and pick the workbench view name in Paseo **Settings → Sidebar → Sidebar view**.

## Bot Chats

Bots are off by default. Turn on **Enable bots** under **Toolkit Settings → Bots**, click the bot icon on the far left of the workbench activity rail, and use **+** in the header to create a bot. Expand a bot for its chats, or use the bottom links for Inbox, Teams, Skills & tools. Click the folder icon to return to Projects; your device remembers the last selection. When Workbench is off, you can still open Bots from the Command Center.

Click **Check** under **Toolkit Settings → Bots → Bot diagnostics** to inspect routine scheduling, legacy directory migration, and pending approvals. When delivery outcome is unknown, verify the original conversation and inbox receipt first; if an interactive card reply is missing from the conversation, click **Resend** to retry with the same message ID (already-delivered messages are deduplicated).

The bot conversation header includes a **Sessions** icon (left of the find button) that opens the shared session list with filtering, search, pins, and context menus; archiving from the bot sidebar happens without confirmation and shows an **Undo archive** prompt at the top of the session list for about 8 seconds.

**Following a cross-host project**

1. Open the lead bot's **Settings → Projects → Find project** to confirm each copy's host, workspace, and environment. New chats offer editable starter prompts such as project progress and ops inspection (which checks recent reports first and only asks ops bots for read-only collection when missing or stale).
2. Open **Inbox** at the bottom of the bot sidebar to switch between **Inbox**, **Work items**, and **Control plane**. In **Work items**, filter by bot, status, or keywords (e.g. `shop prod`) and jump back to originating or execution sessions; in **Control plane**, review `prod` write-policy approvals, inspect host presence and circuit breakers, and view order details. Offline or archived entries remain under **Projects → Remote agents**.
3. Under **Projects → Project activity**, filter **Host actions** to search recent manual changes; the `project_activity` tool searches the latest 500 entries for that bot.
4. Check **Manage routines** (or each bot's routine settings) to spot missed runs or repeated failures. Individual bots can also be paused or resumed, and deleting a local bot offers moving its remaining local data into the trash folder.

Work items and the control plane cover local delegations, project dispatches, and default-on orchestrated tasks with acceptance evidence (disable with `PASEO_BOTS_TASKS=0`). See the [feature comparison and collaboration rules](docs/product/prd.md#37-机器人协作与跨机项目管理) and preview the [wide task detail](docs/images/bots-work-items.zh.png) or [compact approval view](docs/images/bots-work-items-compact.zh.png).

Developers can query existing bot chats and deliver messages with the [Toolkit Bot Chat SDK](docs/bot-sdk.md).

Bot data lives in `$PASEO_HOME/plugin-data/toolkit-bots` (with legacy directory migration that keeps symlinks and logs conflicts). Bot settings are isolated per plugin ID by Paseo and are not copied from standalone `paseo-bots`: export bots or teams from the standalone plugin first, disable it, then import into Toolkit to avoid running duplicate routines.

## Requirements and Platform Support

Requires **Paseo 0.23.0 or later** (`>=0.23.0`), with no upper version limit. Both client and daemon must meet this minimum. Built against Paseo SDK 0.22.1; **Remove project** and the rich-text composer support rely on Paseo 0.23 features.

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
| Composer prediction                | Ghost suggestion in idle composer; Tab to accept           | Unavailable (relies on web composer adapter)                                     |
| Bots                               | Available (including work items and session list)          | Compact component tests; physical-device verification pending                    |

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

1. Turn on **Enable workbench** (Host) under **Settings → Plugins → toolkit (··· menu) → Toolkit Settings → Workbench**. Workbench is off by default; enable it on one stable configuration Host only. The same switch registers or removes the workbench screen, sidebar entry and themes.
2. Connect all devices to that configuration Host; it stores groups, ordering, pins and display preferences.
3. Optional: change the **Sidebar Tree View Name** on the same tab (default 「我的工作台」; leave empty to restore the default).

Once enabled, browse projects, hosts, names, or groups from the sidebar. Opening a workspace retains Paseo's native **Agent and Terminal tabs**.

### Project-first navigation (new sidebar)

![Project-first navigation sidebar in English](assets/screenshot-en.png)

> Interface screenshot: rendered from the current project-first sidebar in English with sample projects, workspaces, and sessions. No real user data is shown.

**How to enable**: with Workbench on, turn on the **New sidebar** switch (saved on this device) under **Toolkit Settings → Workbench**; the same section can also turn off the **Hover summary card** or **Reset to defaults** the view mode, sorting and collapsed state, then select the view named after your workbench in Paseo **Settings → Sidebar → Sidebar view**. The switch is saved per device; without it the classic sidebar below is used.

**How to use it**:

- **All projects and Locate**: the header shows **All projects** with a count; click it to return to the full list. **Locate current** scrolls to and highlights the workspace you are in.
- **Search and filters**: search matches projects, hosts, branches and sessions; Shift+Cmd/Ctrl+S focuses the search box. To its right sit **Collapse all / Expand all**, **Filter** (multi-select status, provider, host, group and connection, with **Clear filters**) and **Sort & view** (workspace sort, session sort, include archived in search). Active conditions are summarized and can be cleared at once.
- **Four browse modes**: switch between **Project / Host / Name / Groups** with the tabs below the search bar. Project mode sorts by recent activity and merges linked projects across hosts; Host mode groups by host; Name mode sorts alphabetically; Groups mode follows the custom groups saved on the configuration Host and lists **Ungrouped** projects.
- **Three-level tree**: project → workspace → session (including standalone workspace terminals), with thin guide lines between levels. Project rows show the project icon, a host pill ("N hosts" when linked across hosts) and a hover **+** (hands off to Paseo's native project entry to create a workspace); in Host and Groups views, clicking a project row or its leading chevron collapses or expands its workspaces (saved per device; a collapsed project shows its workspace count and top-priority status), and its context menu opens from the trailing "…" button shown on hover/focus or via right-click/long-press. Workspace rows stay compact with the name and last activity time (branch, host and PR details live in the hover summary card); clicking the row or its leading chevron collapses or expands its sessions and terminals (empty workspaces open on click), and a collapsed workspace shows its count and top-priority status. Session rows start with the provider's official icon and are ordered by the latest user input.
- **Live agent state**: read (idle) sessions show their relative last-activity time at the row end; active or attention states replace it with a status dot — a blue spinner while running, a haloed green dot for unread finished turns, yellow for needs input and red for errors (the status text lives in the accessibility label). The live status strip under the search bar is hidden by default and can be shown or hidden with the activity icon button in the **All projects** header (saved per device); when shown, it lists sessions that need input, errored, are running, starting or finished unread, and tapping one opens it and reveals it in the tree.
- **Pins**: both projects and workspaces can be pinned (sessions cannot) into a **Pinned** area shared by all four modes, mixed and reorderable by drag. A pinned item appears only once: it is no longer repeated under its host, project or group. A pinned project shows as a project node containing all its workspaces (linked instances across hosts are pinned together); workspaces that are also pinned individually appear only inside that node with their pin kept, and return as separate rows once the project is unpinned. Pinned workspaces expand their sessions too and show their project and host inline. Pin changes show immediately, are saved in order to the configuration Host, and retry once on concurrent edits from another device.
- **New session and terminal**: hovering or focusing a workspace row on desktop/web reveals a **+** button between pin and archive to start a new Agent session (hidden when not hovered); the top of each workspace's "…" / right-click (long-press on mobile) menu also offers **New Agent session** (web/desktop: opens the workspace and triggers Paseo's native `Cmd/Ctrl+Shift+A` shortcut) and **New terminal**, while mobile offers **Open workspace**. A separator divides them from the workspace actions.
- **Context menus**: right-click, long-press, or use the **More** button shown on hover or keyboard focus (the keyboard menu key or Shift+F10 also work) on project, empty-project, group, workspace and session rows:
  - Every menu follows the same groups, separated by dividers: new / open → edit → groups and order → copy and reveal → archive → delete. The menu heading names the item, so entries omit it; entries that need more input or a confirmation end with "…".
  - Project: **Pin**, **Rename…** | **Set groups…** (plus **Remove from this group** and **Move up / down** inside a manual group) | **Copy path**, **Copy coordinates**, Reveal in Finder | **Remove project…**;
  - Group: **New group…**, **Add projects…** (manual groups) | **Rename…**, **Reorder projects…**, **Reorder groups…**, move up / down | **Delete group…** (deletes only the group, never projects, workspaces or sessions);
  - Workspace: New Agent session, New terminal | **Pin**, **Rename…** | **Set project groups…** (acts on the parent project; plus **Remove project from this group** and **Move project up / down** inside a manual group) | **Copy name**, **Copy path**, **Copy coordinates**, Reveal in Finder | **Archive workspace…** (confirmed; unpins on success);
  - Session (hover or keyboard focus shows an archive icon to the left of "…"): **Generate title**, **Rename…** | **Copy coordinates**, **Copy Agent ID** (with a toast) | **Archive session** | **Delete session…** (permanent, confirmed). The archive icon and the menu item archive directly without confirmation, then open the right-side **Sessions** panel with an **Undo archive** prompt at its top for about 8 seconds. Running or initializing sessions block rename, generate title, archive and delete; Copy Agent ID is always available.
- **Color marks**: the context menu for projects, workspaces and sessions (including archived sessions at the bottom), as well as bots and chats in the Bots tab and session rows in the right-side session list, ends with a row of color dots (blue, violet, pink, coral, orange, yellow, green, teal) and a clear button. Picking a color surrounds the item with a matching 1px rounded border as a reminder, without changing row height or hit areas. A session shares one color across the sidebar and the right-side session list. Marks are saved on the configuration Host and shared across devices; opening a menu merges changes from other devices, picking applies immediately, and a failed save rolls back to the saved state.
- **Rename project** changes the display name in plugin navigation. Clear it to restore the original.
- **Copy path** copies the project's absolute folder path; linked multi-host projects use the first instance with a path.
- **Archived**: the **Archived** section at the bottom of the sidebar starts collapsed. Expanded, it lists archived sessions from online hosts by project → workspace (the latest 5 per workspace, with **Show more**); each session's "…" menu offers **Restore session**, **Copy agentId** and **Delete permanently** (confirmed). Turn on **Include archived in search** under **Sort & view** to match archived session titles while searching. Archived workspaces cannot yet be listed or restored through the public SDK; use Paseo's native UI for them.
- **Header**: The **Manage groups** icon to the left of **Locate current** opens the sidebar group menu.

> [!WARNING]
> Workbench preferences now use a pin-based format (old favorites migrate to a regular group named 「原收藏」, shown according to the UI language). Upgrade the plugin on every device; older plugin versions get an upgrade prompt when saving workbench settings and cannot overwrite the new data.

#### Toolkit Tab API v1

On desktop and web, use the new sidebar’s activity rail to switch between Projects, Bots (when enabled) and independent extensions. Drag a tab to reorder it. Right-click a tab to show or hide tabs, move them, or reset the layout. Device preferences survive reinstalls. Use the Command Center to switch to a tab or cycle through visible tabs. Use **Set tab shortcuts** in the context menu to assign your own shortcuts. None are reserved by default.

Plugin authors can copy the [TypeScript SDK](client/activity-tabs/sdk.tsx) into their client plugin. See the [integration guide](docs/toolkit-tab.md) and [checklist example](examples/activity-tabs/example.tsx) for registration, live badges, menus, activation and cleanup. Extension panels keep their state when switching. A failed panel can be retried independently. The classic sidebar and mobile clients keep their existing behavior.

### Classic sidebar (Workbench view / Native view)

Without the new sidebar, web and desktop show **Workbench view / Native view** buttons at the top of the sidebar; there is no dropdown. Workbench view lists every custom group as a root folder, with its associated projects and workspaces beneath it in the saved order; **All projects** is not another root folder. Repeated projects can appear in multiple groups and expand independently. Native view restores Paseo's original project tree. Project rows reveal native-style plus and More controls on hover. Plus opens native workspace creation; More reuses the original settings, new-window, file-manager and removal menu as supported by the host, including native confirmation and Host scope. A group's More menu offers **Show workspaces only** to hide its project level; this setting persists with the group. The selected view is a device preference; group contents and order persist on the configuration Host. On mobile a single sidebar row opens the workbench screen.

### Manage groups in the sidebar

Use **Manage groups** in the new sidebar header to create or reorder groups. Open the group header menu to rename or delete a group, select projects, or reorder its projects. Project and workspace menus let you select the manual groups for the project or remove it from the current manual group. Host groups continue to match projects automatically by Host.

Drag the handles on desktop or web, or use the up and down arrows. Select **Done** to save or **Cancel** to discard the draft. Deleting a group clears its membership and keeps its projects, workspaces, and sessions.

### History search and display snapshots

History search covers explicitly indexed sessions and shows coverage and errors. It reads user and assistant text, excludes tool output, and preserves the previous complete index if cancellation, missing pages, or limits interrupt indexing. A session is limited to 10,000 text entries and 16 million characters per indexing run. Search results identify the source Host, workspace, and session. Unindexed or failed sessions are not presented as fully searched.

## Sessions, Smart Titles, and Archive & New

Sessions is on by default and reuses the [shared AI models](#shared-ai-models) (workspace override first, otherwise the default model of the session's Host).

**Automatic titles**: controlled under **Toolkit Settings → Sessions → Smart session titles**. For new sessions with known turn boundaries, Toolkit summarizes and maintains a business title after each of the first 5 completed turns (turns 1–20 and max title length 1–100 are configurable; default 30). Manually edited titles are protected and never overwritten automatically.

**Session list**: the **Sessions** panel in each workspace's right Explorer (also available from the Command Center):

- Shows all sessions by default, including archived and unnamed ones, most recent first, with number, title, time and turn count;
- Search plus **All / Active / Archived** filters; double-click to open a session;
- Archiving a session from the left project navigation or the bot sidebar opens this panel with an **Undo archive** prompt at the top for about 8 seconds;
- The trailing **More** menu offers **Generate title** (silent background naming), **Copy title**, **Rename**, and **Permanently delete**. Permanent deletion also removes the Paseo session, Toolkit summary and search index, and the matching local Codex / Claude / Grok provider history, while keeping project files. Running sessions, shared provider histories, and sessions whose ownership cannot be verified cannot be deleted.
- The bottom of the **More** menu has the same color-mark palette as project navigation and the bot sidebar; marked sessions show a colored 1px border, shared across views.

**Manual naming**: send `/session-title` (no arguments) in an agent composer. Toolkit reads all readable user and assistant text (long histories in segments) and silently sets the title, without opening a panel or asking for confirmation.

**Archive & new**: the **Archive & new** pill next to **Sticky Questions** above the composer. It first saves a background naming job, then immediately submits the native `/clear` so the host archives the old session and opens a fresh draft; the summary and title finish in the background and failures are recorded on the Host. Web or desktop only; submission is blocked if the composer contains attachments, is not editable, or its content changed.

## Quick Questions

Click the **Quick questions** button above the chat composer to open the popover:

- Real-time search across the workspace question library.
- Click the question to send it immediately. Use the pencil to edit it first.
- Sending is allowed when the conversation is idle, closed, or ended with an error; running and initializing conversations still wait until idle.
- While composing a new agent, the same button appears beside **Import session** above the draft composer. On web and desktop, click the text to send or the pencil to edit. Replacing a draft requires a second click.

Click the **settings icon** in the top-right corner of the popover (or use the Command Center item for maintaining quick questions) to open the workspace maintenance panel. It has two tabs, **Library** and **Smart summary**; the **Composer shortcut** switch next to the title takes effect immediately.

- **Always-on add field**: Type at the top of the library and press Enter to add (Shift+Enter for a new line, up to 8,000 characters). Duplicates are not added twice.
- **Inline edit & reorder**: Use the pencil to edit in place (⌘/Ctrl+Enter to finish, Esc to undo that edit) and the arrows beside each number to reorder. Libraries with more than 10 questions can be filtered.
- **Change markers**: Chips show each question's source (manual / summary · about N times) and whether it is new or edited.
- **Accidental Deletion Protection**: Clicking delete highlights the row and shows an in-place confirmation with a 2-second countdown.
- **Explicit Persistence**: When there are changes, a save bar appears at the bottom with a count of additions, edits, deletions and reordering. Click **Save** to write them, or **Discard changes**.

> Quick questions access is governed by two independent switches: a global host-level switch (**Toolkit Settings → Conversation & input → Quick questions**) and a workspace-level switch next to the maintenance panel title.

If a legacy question library exceeds the read limit, copy the file first and run `node scripts/recover-quick-questions.mjs library-copy.json output-dir`. Regular files up to 32 MiB are supported; the script keeps the copy intact and splits verified chunks of up to 500 entries and 4 MiB each without modifying the live library.

### Intelligent Workspace History Summaries

Switch to the **Smart summary** tab in the maintenance panel. Sample size, summary model and summary prompt live in one settings form; click **Save settings**, or **Start summary**, which saves pending settings first.

1. **Conversation Scan**: Reads accessible conversation history in the current workspace (including archived sessions).
2. **Sample Extraction**: Extracts the most recent **user question samples** in reverse chronological order (default: 50 messages, configurable per workspace).
3. **AI Clustering & Synthesis**: Sends batched questions with relevant context to the configured AI model, grouping them into up to **20 high-frequency candidate questions** with repeated intents prioritized.
4. **Review & Adoption**: A step indicator shows Reading history → Summarizing batches → Merging candidates while the summary runs. Afterwards, inspect up to 3 original source references per candidate with direct navigation; edit candidates in place, select all or "frequency ≥ 3" and add them in bulk, or remove unwanted rows. Candidates already in the library are dimmed.
5. **Merge into Library**: Return to the library and click **Save** to merge accepted candidates, automatically skipping exact duplicates.

Users can also expand the **Summary prompt** in the settings form to customize it per workspace, or restore the default.

## Shared AI Models

Navigate to **Settings → Plugins → toolkit (··· menu) → Toolkit Settings → AI model**, or click **Change** beside the summary model in the quick questions panel's Smart summary settings.

- **Multi-level Hierarchy**: Configure a host-wide default model shared by history summaries, prompt enhancement and smart session titles. Individual workspaces can override the host default when needed.
- **OpenAI-Compatible Protocol**: Connect any standard OpenAI Chat Completions endpoint. Supports automatic model list fetching and connectivity validation.
- **Security & Privacy**: API credentials are saved exclusively on the daemon host. The UI only receives configuration metadata and credential existence indicators—never raw keys.

## Conversation Experience & Display

![Conversation tools mockup](docs/images/conversation-tools.svg)

> Mockup: hand-drawn illustration of the sticky question bar, quick-questions popover, composer pills and the Sessions panel. Not a real screenshot.

### Sticky Questions

- **Enable**: on by default; the host-level switch is under **Toolkit Settings → Conversation & input**. Each conversation also has a **Sticky Questions** pill (pin icon) above the composer to turn it off or back on for that conversation only.
- **Effect**: while scrolling through long threads, the user question matching the viewport stays pinned at the top of the conversation. Long inputs collapse to 3 lines, with options to expand the full text or copy it with one click.
- Web and desktop only.

### Read-Only Sent Messages

- **Enable**: on by default; configure under **Toolkit Settings → Conversation & input → Readonly Message Protection**.
- **Effect**: hides the revert/rollback action on sent user messages in web and desktop clients, preventing accidental clicks from breaking conversation branches.

### Compact Activity

> [!NOTE]
> **Attribution and thanks**: Compact Activity is based on [cnaron/compact-agent-activity](https://github.com/cnaron/compact-agent-activity). It was ported into Toolkit and wired into the unified Toolkit settings (switch, display mode and palette). Many thanks to the original author for the open-source work! The original MIT license notice is retained in [LICENSE.compact](LICENSE.compact).

![Compact activity mockup](docs/images/compact-activity.svg)

> Mockup: hand-drawn illustration; summary text and card styles are indicative only. Not a real screenshot.

**How to enable**: on by default. Under **Toolkit Settings → Conversation & input**:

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

- **Enable**: on by default; toggle under **Toolkit Settings → Conversation & input → Prompt enhancement**. Requires a configured [shared AI model](#shared-ai-models).
- **Use**: click **Enhance prompt** (✦ icon) in the composer toolbar or run `/enhance <original prompt>`. The button switches in place between enhance / working / restore / retry.
- **Effect**:
  - Rewrites the draft into a clearer, more specific prompt: the goal, scope, constraints and expected result are made explicit where they follow from the request. Wording stays in the request's language and every technical detail and constraint is kept.
  - On agent composers it also reads lightweight project context: manifests, scripts, Git status, and key guidance documents (e.g., README, AGENTS, CLAUDE, CONTRIBUTING excerpts). Draft and new-workspace composers have no workspace to look up, so they use the host default model without project context. Drafts are limited to 20,000 characters; empty or over-limit input is not sent to the model.
  - Never sends the message. The enhanced text replaces the draft only if it is still exactly what you started from: editing while it runs cancels the pending result, and **Restore** is offered only while the text is still the enhanced version. Model failures or results identical to the original are reported with a specific reason. The action stays in the composer, so it works on desktop, web and mobile alike.

## Unified Settings Console & Internationalization

The main feature switches and global preferences share one settings screen (**Settings → Plugins → toolkit → Toolkit Settings**) with tab navigation on the left and settings on the right, switching to top tabs on narrow screens. A status bar at the top shows the Toolkit version, the required Paseo version, the current host and the sync state (synced / saving / failed to load / update failed).

![Toolkit settings overview in English](assets/screenshot-settings-en.png)

> Interface screenshot: English settings overview captured in Toolkit v0.8.0 (current versions keep the same layout with additional toggles such as Host seal), listing feature switches, scopes and sync state. Switch values come from the author's host configuration; the host name is shown as Local, and no keys, model endpoints, sessions or bot content are included.

- **Overview**: every feature grouped as Conversation display / Composer tools / File preview / Sessions / Workbench / Bots, with its status (enabled, disabled, needs setup, not supported on this platform, requires parent feature, failed to load). Search names and descriptions, toggle a switch in place or jump to its tab; the **Needs attention** filter shows only features that need setup or failed to load.
- **Conversation & input**: compact activity (with layout and palette), sticky questions, read-only message protection, running border, host seal; prompt enhancement, composer prediction (with local stats and reset), quick questions, Archive & new, Fork conversation (transitional), DSH Plan mode default off; Markdown find preview.
- **Sessions**: smart session titles (auto-naming switch, turns 1–20, max title length 1–100), the always-available `/session-title` command, and the session list panel switch.
- **Workbench**: the workbench switch and view name (Host); Explorer rail (Host, on by default, web and desktop wide screens only); this device's sidebar: new sidebar, hover summary card, a summary of the current navigation preferences and **Reset to defaults** (device).
- **Bots**: the Bots switch (off by default). When on, it shows a summary (bots / routines / teams), an **Open Bots** entry and new-bot defaults. Turning it off asks for confirmation.
- **AI model**: lists the features that use the shared model and their status, followed by the host default model. Configure workspace overrides in the workspace’s Quick Questions panel.
- **General**: language (Simplified Chinese / English / Follow client), the state of each settings document with **Reload / Reset to defaults…**, and **Copy diagnostics** (no credentials included).
- **Global Consistency Standards**:
  - **Dependency hints**: when a parent feature is off, dependent switches are disabled with a "Turn on … first" hint; features that need the AI model show **Needs setup** with a link when no model is configured.
  - **Scope badges**: each section title shows where it is saved — `Host` (shared by every device connected to that host), `This device`, or `Host default · per-workspace override`.
  - **Instant save**: changes apply and save immediately, with rollback and a retry option on failure. Reloads and resets require confirmation.
  - **Content & Language Isolation**: Language preferences only affect UI labels and guides, never user prompts, conversations, or generated text.

## Data Storage and Privacy

**Bot upgrades and MCP backups**: Before upgrading, back up Host bot settings and legacy/new bot directories under `$PASEO_HOME/plugin-data`. After upgrading to bot settings v4, back up `$PASEO_HOME/toolkit/mcp/host.key` separately. Protected MCP parameters, environment variables, headers, and sensitive URLs are encrypted locally with `<stored>` placeholders and exported as `<redacted>`.

Data lives under the host `PASEO_HOME` directory (see [docs/product/prd.md §5.1](docs/product/prd.md#51-数据路径与契约) for the complete path, schema version, and contract table):

| Key Path                                           | Content                                                                                 |
| -------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `~/.paseo/toolkit/`                                | Workbench state/search shards, models, quick questions, prediction stats                |
| `~/.paseo/plugin-settings/toolkit/`                | Host switches (`project-tree.json`, `session-title.json`, `chat-view-display.json` v12) |
| `~/.paseo/plugin-data/toolkit-bots/`               | Bot definitions, memory, routines, teams, dispatch ledgers                              |
| `~/.paseo/plugin-data/toolkit-bots/chats/<botId>/` | Bot chat ledger (`index.json`) and transcript copies (`transcripts/`)                   |
| `~/.paseo/toolkit/mcp/host.key`                    | Host encryption key for protected MCP credential fields                                 |

The new sidebar switch, view selection and collapsed state are device preferences stored locally on the client.

- **Permission Hardening**: Sensitive configuration files (models, credentials, question libraries, bot transcripts) are created with restrictive `0600` file permissions.
- **Zero Third-party Intermediaries**: History summaries, prompt enhancement, composer prediction (only user and assistant text from the current thread, and only while that chat is open in a web or desktop composer) and session naming send only the necessary text to your configured endpoint, with obvious secrets (API keys, tokens, private keys, links carrying keys) hidden first. Composer prediction keeps only local counts of its results, never conversation text. Requests are dispatched directly from the daemon host without external telemetry or intermediate relay services.
- **Bot Chat Archive**: Each bot's chat ledger and user/assistant transcript copies stay local under `~/.paseo/plugin-data/toolkit-bots/chats/` (`0600`), excluding reasoning, tool calls, and raw attachments. Turn off transcript copies or clear saved transcripts under **Settings → Bots → Chat archive**; deleting the directory also removes the ledger needed to recover detached chats after Paseo removes a project.
- **Historical Bot Chat Import**: Run `node scripts/import-bot-chat-ledger.mjs` from the source checkout to preview detached bot chats in `paseo.db` (read-only), then add `--write` to queue pending merge files. Opening that bot's **Sessions** list merges them and backfills transcripts without modifying Paseo's database.

## Compatibility

Paseo 0.18 already provides folded activity groups and Mermaid rendering natively; Toolkit's compact activity is an optional alternative display, and turning it off restores the native one. If your environment includes other plugins that modify the Paseo conversation timeline (for example a separately installed compact-agent-activity), disable overlapping toggles in settings to prevent conflicting view transformations.

## Architecture and Development

```text
index.client.tsx       Client entry point and lifecycle registration
index.server.ts        Server entry point and lifecycle registration
client/
  platform/            Platform layer, no feature imports (ADR-0004)
    web/               Minimal DOM types, web DOM helpers, page visibility
    host-page/         Paseo web page integration: composer bridge, draft composer & import pill, route observers
    paseo/             Paseo client types, agent directory, host appearance preferences
    feature/           FeatureDomain contract and per-agent composer pills
    i18n.ts            Single client-side locale source
  ui/                  Shared UI primitives: native tokens, typography, tooltips, running border
    sidebar/           Shared sidebar primitives: metrics & palette, live agent state, status dots, row age
  runtime/             Feature controller (composition root) and toggleable registration helpers
  activity-tabs/       Toolkit Tab v1 registry and SDK
  bots/                Bots surface, chat views, inbox/work items, routines, teams, and library
  branch-chat/         Fork-conversation entry and flat branched-session rendering
  chat-view/           Sticky questions and read-only guard
  compact/             Compact activity timeline transforms and renderers (based on compact-agent-activity)
  composer-prediction/ Composer prediction overlay, keyboard handling, and subscription controller
  dsh-plan-mode/       Default-off DSH Plan mode handler for new drafts
  markdown-find/       Markdown find preview panel
  models/              Shared model configuration UI
  project-tree/        Workbench sidebar: classic group view, project-first navigation, activity rail, pins & menus
  prompt-enhancement/  Prompt enhancement composer item, /enhance command, and session
  quick-questions/     Quick questions UI, candidate management, and progress views
  running-border/      Animated running border around active composers
  host-seal/           Floating host-name seal in the chat's top-left corner
  explorer-rail/       Vertical Explorer rail on the workspace's right edge (Files / Changes / Sessions / GitFlux)
  session-title/       Sessions panel, /session-title, and Archive & new
  settings/            Unified Toolkit settings console and feature registry
  workbench/           Workbench data layer (catalog, groups, host order), project selection, and themes
server/
  platform/            Platform layer, no feature imports (ADR-0004)
    paseo/             Host client, CLI, and timeline pagination helpers
    storage/           Revisioned / keyed atomic JSON storage and the data root (paths.ts)
  bots/                Bot storage, scheduler, delegations, work items, tasks, fleet, and MCP OAuth
  branch-chat/         Branched-session creation and inherited-history service
  composer-prediction/ On-demand prediction generation, history reading, and local stats
  dsh-plan-mode/       DSH Plan mode metadata cleanup
  models/              Model storage repository, secret redaction, and endpoint probes
  project-tree/        Workbench RPC handlers and persistence services
  prompt-enhancement/  Prompt enhancement service and context extractors
  quick-questions/     History readers, summary job orchestrators, and persistence
  session-title/       Session naming, history readers, failure diagnostics log
    deletion/          Permanent deletion for Paseo and local Codex / Claude / Grok histories
  workbench/           Preference state and history search
shared/
  core/                Shared kernel: i18n dictionaries, cleanup, Paseo helpers, version
  bots/                Shared bot, work-item, routine, and task contracts
  branch-chat/         Branched-session contracts and constants
  chat-view/           Sticky question history helpers
  compact/             Compact activity presentation model, palettes, and tool parsers
  composer-prediction/ Composer prediction contracts and stats types
  dsh-plan-mode/       DSH Plan mode draft metadata constants
  models/              Model definitions and contracts
  project-tree/        Workbench data model, pure action reducers & RPC contracts
  prompt-enhancement/  Prompt enhancement contracts and run pipeline
  quick-questions/     Quick questions RPC contracts & summary prompt templates
  session-title/       Session title rules and contracts
  settings/            Global plugin settings schema and definitions
  workbench/           Workbench state, search, and AI contracts
examples/
  activity-tabs/       Toolkit Tab v1 checklist example
scripts/               Offline recovery, bot chat import, SDK packing, and intent routing example
tests/
  architecture/        Layering, cycle, and runtime-dependency guards
  bots/                Bots tests (kept centralized)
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

- [LICENSE.bots](LICENSE.bots)
- [LICENSE.chat-view](LICENSE.chat-view)
- [LICENSE.compact](LICENSE.compact): Compact Activity, based on [compact-agent-activity](https://github.com/cnaron/compact-agent-activity)
