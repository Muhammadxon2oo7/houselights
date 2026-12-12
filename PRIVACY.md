# Privacy

Houselights runs on Atlassian Forge. Its code and its data stay on Atlassian's servers. It has no server of its own, no analytics and no advertising, and it sends nothing to anyone else.

## What it stores

- **Shows.** The run sheet you paste or type: cues, times, stages, notes, and the names and roles of the people on it.
- **Jira accounts.** If you link a person on a show to their Jira account, the account ID. For whoever calls a show, their account ID and display name, so others can see who is calling.
- **A log of the show.** What was started, ended, shortened or dropped, and when.

On Jira work items linked to a cue, it stores how long the cue was planned for, how long it ran and how late it started. It also adds comments when a cue changes during a live show.

## Who can see it

People who can see the Jira project can see its shows. Changing or calling a show needs permission to edit work in that project. The developer of Houselights cannot see your shows. Error logs may reach the developer through Forge. They are written to leave out show content.

## How long it is kept

Until you delete the show or uninstall the app. Once a week Houselights asks Atlassian whether the accounts it has linked are still open. If one has been closed, its ID and name are removed from every show. Names you typed for people without a linked account, and comments already on work items, stay until you remove them.

## Questions

Open an issue in this repository.
