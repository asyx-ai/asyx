# Changelog of @asyx/agent

Every release of the `@asyx/agent` package, newest first. How to use it: [README](./README.md).

## 0.3.0

**Onty's identity** — `createService({ ref, name })` gives Onty its own identity on this computer, kept in
`~/.asyx/services/<id>/`. The same `ref` gives the same identity again. `listServices()` reads the ones on this computer.

**Agents belong to their Onty** — `createAgent` takes `service`, the id of the Onty the agent belongs to, and gives `serviceId`.
Without `service` it is the one Onty on the computer.

**Onty's own connection** — `askAsService({ id, command })` asks Asyx one question with Onty's certificate and leaves.

**New codes** — `service_needed`, `service_not_here`, `ref_on_other_computer`, `key_missing` and `service_stopped`.

**Stand-in** — `@asyx/agent/testing` makes Onty's identity too (`servicesMade`, `plan.services`) and takes Onty's connection.

## 0.2.0

**Says when the plan is missing** — when the account has no plan that includes agents, `createAgent` stops at once with
`no_plan` and Asyx's sentence saying where to get the plan, instead of waiting for a switch the console does not show.
With the plan and Agents off, it says to turn Agents on on the console's Computers page.

**The plan in every state** — `computerStatus` asks Asyx one question on the computer's own identity topics, so
`ontyPlan` is `'yes'` or `'no'` with Agents off too. Without the plan, `ontyPlanMessage` carries Asyx's sentence.

**Stand-in** — `@asyx/agent/testing` answers the new question too (`statusQuestion`), says the plan's limits in Asyx's
words, and takes `plan.active`, the number of active agents.

## 0.1.0

The first release: `createAgent`, `computerStatus`, `@asyx/agent/folder` and the stand-in `@asyx/agent/testing`.
