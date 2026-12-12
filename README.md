<img src="static/icons/houselights.svg" width="72" alt="">

# Houselights

Call a live event from the Jira project that planned it.

![The desk during a rehearsal: the opening keynote is eight minutes over, the board shows what moves, and the ways back are listed on the left](docs/desk.png)

Many event teams plan in Jira and run the day from a spreadsheet. When the keynote goes twelve minutes over, the spreadsheet cannot say that its speaker is now late for a panel in another room, that the 11:00 broadcast will be missed, or which minutes to take back. Houselights can.

## What it does

**Plan.** Paste a run sheet. Each row becomes a cue on a stage, and people who appear on two stages are followed between them. Drag a cue and the rest of the day answers. "What if it runs over?" shows the damage of any delay before the day.

**Rehearse.** Call the show against a clock you can pause or run at 60 times speed. Nothing is written to Jira.

**Call the show.** One person starts and ends cues; everyone else sees the same board live. When a fixed time is at risk, Houselights offers up to three ways back: take the minutes from the breaks, from the talks, or drop a cue marked optional. Look at one and the board shows the day it would give you. Take it and the work items of the changed cues get a comment. Link the people on the show to their Jira accounts and that comment mentions them, once each, so Jira does the telling; for anyone without an account, Houselights names who you still have to tell. Every linked work item shows when its cue now runs, and what is holding it up.

**Afterwards.** Each work item keeps how long its cue really ran. `minutesOver > 5` in Jira search finds the ones to plan differently next time.

**Ask Rovo.** The agent, skill and MCP server answer "what happens if the keynote runs 15 minutes over?" with the same engine. They can look at everything and change nothing.

## How the ways back are found

The rest of the day is a network. A cue can be shortened to its floor; a speaker's walk between stages cannot. Finding the cheapest minutes that still meet every fixed time is the project time-cost tradeoff, solved exactly with repeated minimum cuts (Fulkerson 1961, Kelley 1961). Each extra minute taken from a cue costs more than the last, so the loss is shared. The tests compare the result with brute force on 2,000 random days. No language model is involved in any time you see.

```
src/engine   the day as data: projection, recovery, run sheet reader. No Jira, no I/O
src/server   storage, Jira, permissions, Rovo actions
ui           the page and the work item panel (React, Forge Custom UI)
```

## Try it without Jira

```
npm install
npm run preview
```

Open http://localhost:4180 and choose **Open a sample show**. This runs the real service on in-memory storage.

## Install on a Jira site

You need Node 22.23 or 24.22 and later, and an Atlassian Cloud site. The agent needs a site with Rovo enabled.

```
npm install -g @forge/cli
forge login
forge register
npm run deploy
forge install --product jira
```

Then open a project and choose **Houselights** in its navigation.

`npm test` runs the tests, `npm run check` the types.

## Permissions

Houselights acts in Jira as the person using it, so Jira's own permissions decide. Seeing the project is enough to follow a show. Changing or calling one needs permission to edit work. Shows are kept in Forge storage, and nothing leaves Atlassian. Once a week the app checks the Jira accounts it has linked and forgets the ones that have been closed. See [PRIVACY.md](PRIVACY.md).

MIT
