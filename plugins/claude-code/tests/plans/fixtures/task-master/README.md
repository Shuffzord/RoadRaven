# Task Master fixtures

Trees that Task Master (`task-master-ai` from npm) wrote itself; nothing in
them was typed by hand. The tool ran offline: `TASKMASTER_SKIP_AUTO_UPDATE=1`
and the proxy variables pointed at a closed local port.

Kept of each tree: `tasks.json`, `state.json`, `config.json` and the per-task
files the tool generated. Left out: what `init` writes besides (`.cursor/`,
`.env.example`, `.gitignore`, `.taskmaster/templates/`).

The JSON files here are re-indented: the commit hook formats every JSON file
under `plugins/`. Their content is the tool's, and the tool lists these copies
the same as the originals (0.43.1 `list` and `next`; 0.15.0 `list` for
`legacy-0.15.0`).

The rows `task-master.test.ts` expects are the tool's own
`task-master list --all-tags --with-subtasks --json` (0.43.1) on each tree.

| Folder | Written by | How |
|---|---|---|
| `one-tag` | 0.43.1 | `init -y`; the first task through the tool's MCP server (`add_task`), because the command line refuses `add-task` while `tasks.json` is missing; then `add-task`, `add-subtask`, `set-status` with each of the seven words it accepts |
| `five-tags` | 0.43.1 | as above, then `tags add`, `tags use`, `tags copy`, `move` inside and across tags, `add-subtask --task-id`, `remove-subtask --convert`, `add-dependency`, `remove-task`, `generate`. Current tag `checkout`; `empty-tag` has no tasks |
| `legacy-0.15.0` | 0.15.0 (May 2025) | `init -y`, `add-task`, `add-subtask`, `set-status`: the layout from before `.taskmaster/` and tags |
| `legacy-migrated` | 0.15.0, then 0.43.1 | a copy of `legacy-0.15.0`, then `migrate -y`, `list`, `tags` |

## The sample

`samples/fixtures/plans/task-master` is made the same way and is byte for byte
what 0.43.1 wrote. To make it again, in an empty folder:

```bash
task-master init -y --name "Bike shop" --description "Sample" --no-aliases --no-git --skip-install --rules cursor
# MCP tool add_task: title "Product catalogue", description "Bikes, sizes and the listing page", priority high
task-master add-task --title "Basket" --description "Add a bike to the basket and keep it between visits" --priority high --dependencies 1
task-master add-task --title "Card payments" --description "Take card payments at checkout" --priority high --dependencies 2
task-master add-task --title "Customer accounts" --description "Sign in and see past orders" --priority medium --dependencies 3
task-master add-task --title "Spring launch checklist" --description "What has to be true before the shop opens" --priority medium --dependencies 3,4
task-master add-subtask --parent 1 --title "Model bikes and sizes" --description "Bikes, frame sizes and stock"
task-master add-subtask --parent 1 --title "Listing page" --description "All bikes, newest first"
task-master add-subtask --parent 1 --title "Size filter" --description "Show only the bikes in one frame size" --dependencies 1.2
task-master add-subtask --parent 2 --title "Add a bike to the basket" --description "Button on the bike page"
task-master add-subtask --parent 2 --title "Keep the basket between visits" --description "The basket is still there tomorrow" --dependencies 2.1
task-master add-subtask --parent 3 --title "Connect the card provider" --description "Test account and keys"
task-master add-subtask --parent 3 --title "Handle a declined card" --description "Say why, keep the basket" --dependencies 3.1
task-master add-subtask --parent 3 --title "Email the receipt" --description "After a payment goes through" --dependencies 3.1
task-master add-subtask --parent 4 --title "Sign in by email link" --description "No passwords"
task-master add-subtask --parent 4 --title "Show past orders" --description "Newest first" --dependencies 4.1
for id in 1.1 1.2 1.3 2.1 2.2 3.1; do task-master set-status --id $id --status done; done
task-master set-status --id 3.2 --status in-progress
task-master tags add summer --description "After the spring launch"
task-master tags use summer
task-master add-task --title "Gift vouchers" --description "Buy a voucher, pay with one" --priority medium
task-master add-task --title "Stock warnings" --description "Say when a size is nearly sold out" --priority low
task-master tags use master
```

Then copy `.taskmaster/tasks/tasks.json`, `.taskmaster/state.json` and
`.taskmaster/config.json`, and check that `task-master list` and
`task-master next` still accept the copy.
