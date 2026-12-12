---
name: show-day-brief
description: Write the short brief a crew reads on the morning of a live event, from the run of show in Jira. Use it when someone asks for a crew brief, a show-day summary or what to watch today.
allowed-tools: get-run-of-show find-tight-spots
---
# Show-day brief

1. Call `get-run-of-show` for the project. If it returns an error, say so and stop.
2. Call `find-tight-spots` for the same show.
3. Write the brief in this order. Leave out any part that has nothing in it.

**First and last.** When the first cue starts, when the last one ends, and on which stages.

**Cannot move.** Every cue marked `mustStartOnTime`, with its time and stage.

**Watch these.** The two or three tightest cues, in the words the tool used. If the plan has problems, put them here first.

**On more than one stage.** Anyone who appears on two different stages, with both times. They are the people a delay reaches first.

Rules:

- Use only times the tools returned. Do not add or subtract them.
- Under 200 words. People read this standing up.
- If the show is already running, start with `summary` and what is late now.
