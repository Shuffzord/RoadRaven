# Which phases get a check

You decide, phase by phase, while you plan. What the human said in the request
goes first: "no checks", or "check the payment phase". Otherwise weigh what a
check gives against what it costs: the human one approval per command, an agent
the time to write the tests.

- **Worth it** where being finished matters and a command can tell: code that
  has tests or can have them, a merge that must have happened, files that must
  stay as they are.
- **Not worth it** where no command can judge: exploring, writing, a decision.
  What a human has to judge is a `uat` child.

How to write one, acceptance tests first: [checks.md](checks.md).
