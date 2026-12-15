# When the app does not answer

Shared by `orchestrate` and `work-node`. `getOpenFile()` returning `filePath`
null and `nodeCount` 0 means nothing is loaded; an untitled roadmap
(`isUntitled` true, `nodeCount` above 0) is loaded and fine to work in. A
failed call returns text that begins `Error (<code>):`. In either case, stop
and ask the human once:

| Code | Meaning | Ask for |
|---|---|---|
| `app_not_running` | The desktop app is closed. | "Please start RoadRaven." |
| `no_file_loaded` | The app is open with no roadmap. | "Please open or create a roadmap file." |
| `path_not_permitted` | The app only opens or saves files where the human already works. | "Please open that file in the app yourself." |
| `agent_api_disabled` | The human switched agent access off. | Whether they want to turn it back on. |

## If that does not resolve it

- Keep working, in markdown, as [worklog-fallback.md](worklog-fallback.md)
  describes: the orchestrator keeps the plan file, an agent on a node keeps
  the worklog its brief names. It also has the sentence to tell the human.
- When nobody can be asked (a non-interactive run, or a sub-agent with no
  channel to the human), skip the question and go straight to the worklog.
- Say in the report or final message that the roadmap was not updated, and
  why.
- If the app comes back, bring the roadmap up to date before anything else.

## Never work around it

Do not try other paths, do not edit the roadmap file on disk (the app holds
it in memory; its next save wins), and do not change the app's settings to
get past a refusal.
