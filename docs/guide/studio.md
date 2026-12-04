# Studio: projects, skills and tools

**Studio** in the sidebar, between **Publish** and **Plan**, is where content is made. It has four pages: **Projects**, **Chat**, **Skills** and **Tools**. The same work can be driven from three places: these pages, [Chat](workspaces.md), and an outside agent such as Claude Code through the MCP server. The **Studio agent** row at the foot of the sidebar is the Mac that runs Studio's tools.

## Projects

A project is one production: a base idea, the links and files it starts from, the tool runs on them and what they found, your notes and discussion, the pipeline of ten stages from idea to published, and the Library items it ends in. **Projects** lists the workspace's projects; open one to work in it.

The **Board** of Projects is the Production board: every video a producer outside Loomcast (such as Content Machine) reports on, one column per production step, with the skill and tool behind each step and any failure. It keeps its old address (`/w/<workspace>/production`), and **Projects** stays the open row in the sidebar while you are on it. See the [pipeline guide](../pipeline.md#production-progress).

## Skills

**Skills** lists every skill the studio agent and other agents follow, as cards. Each card says what the skill produces (for example **Reel · Explainer reel** or **Script · Build Ladder script**), its name and version, what it does, a strip of samples, the stages it covers, the tools it uses and how often this workspace used it. A skill whose name starts with the workspace's name, such as `unfolded-explainer-reel` in Unfolded, is marked **Custom**.

- The chips at the top filter by what the skills produce: **Posts**, **Parts** (scripts, voice-overs, audio), **Findings** (analyses, research, ideas) and **Operations** (publishing, setup, automation, routing). Choosing one shows a second row with its exact types. **Not declared** lists the skills that do not say what they produce yet, so they can be fixed.
- **Search skills** matches names, descriptions and what they produce.
- The scope menu shows **This workspace + shared** (the default), **All workspaces** or **Vendor** (skills from other projects, carried unchanged).
- **Used here** keeps the skills this workspace's videos were made with, as their producers reported them.
- **Cards** and **Table** switch the view.
- **Use** starts a new project with the skill: its stages are filled in the project's pipeline. Skills that only route or automate other work have no **Use**.
- **How to add a skill** shows the commands. Skills are written in the Content Machine repository and published from the studio Mac with `cm skills sync`.

### A skill's page

Press a skill's name to open its page. **What it makes** shows what it produces, what it needs as input, its stages and its tools (each tool opens its row in **Tools**), and **Use in a new project**. **Samples** shows the Library items this workspace made with the skill, as Library cards, then the samples the skill itself declares: a link, or a text file that opens in place. Below them are the skill's files at any version, and its versions with their changelogs. **Used in** lists every item whose production used the skill, in any workspace.

## Tools

**Tools** lists every command production uses, published from Content Machine (`cm tools sync --yes` on the studio Mac). Nothing in the list is typed into Loomcast by hand. The header says which version of `cm` it comes from and when it was published.

- Commands are grouped (**Download & decode**, **Analyse**, **Research**, **Audio** and so on). Each row shows how to type the command, its short names, what it does and how often this workspace used it. Planned commands are listed, marked **Planned**.
- Press a row to unfold its description, flags, subcommands, the files it writes, the engines it needs and its doc page.
- **Search commands** keeps the groups that still have a match; **Used here** keeps the commands this workspace used.
- **Engines & binaries** at the end lists what the commands rely on, such as ffmpeg, yt-dlp and the speech models, with the commands that need each.

Every row has its own address, such as `/w/<workspace>/studio/tools#tool-cm.say`, so the tool links on the Production board and on skill pages open the right row.

### Running a tool

**Run** appears on the tools Loomcast may run on the studio Mac: **cm download**, **cm decode** and **cm analyze**. Publishing commands never get it.

1. Press **Run** on the tool's row.
2. Choose the **Project**, or **New project…** and give it a **Title**.
3. Choose the **Source**, one of the project's links or files, or **Add a link…** and paste a public post link (Instagram, Facebook, Threads, TikTok, YouTube or X).
4. Set any **Options**; the ones you leave alone keep the tool's defaults.
5. Press the tool's button, for example **Analyse**. The run is queued and the project opens, where you follow it live. It starts as soon as a studio agent is online.

## Outside a workspace

On **All workspaces**, **Skills** and **Tools** sit below the line at the foot of the sidebar. They show the same catalogues across every workspace, without usage, **Use** or **Run**. While the app works in a workspace, `/skills` and `/tools` open that workspace's Studio pages instead.
