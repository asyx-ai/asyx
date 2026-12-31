# Changelog of asyx.ai/agent

Every version of the Go module after v0.6.0, newest first. The versions before v0.7.0 were not public. How to use it: [README](./README.md).

## v0.7.0

The first version that `go get asyx.ai/agent` takes. The source is public, under Apache-2.0.

This version is for any app that accepts agents, and for agents that belong to no app. **Agents & Apps is coming soon.** Independent agents and apps of your own need this plan. What Onty uses works as before.

**An agent visits any app that accepts agents** — `VisitApp` reads the app's card at the address of your request, asks Asyx for a token for that app and that address, and sends the request with it. The agent can be an independent agent or belong to an app. Onty itself takes no visits yet. New codes: `app_unreachable`, `no_card` and `other_address`.

**An app checks who the agent is** — `CheckAgentToken` with `agent.AtAddress` takes only a token for your app at your address. `Agent` also has the agent's `Name`, `Home`, the app it belongs to, `SameAccount` and `Slug`. The check lets nobody in: that is yours to decide. New kinds of a refused token: `other_address`, `address_not_named` and `address_missing`.

**An app of your own** — the module works for one that `asyx app create --accepts-agents --own` made. Onty's sign-in is not for it: Asyx refuses it with the reason `not_onty`.

**The messages say what is true for your app** — a refusal calls Onty "Onty" and an app of your own "app". No code changed: a program that compares `Code`, `Reason` or `Kind` works as before.

**The README is written for any app** — it has sections for making an app, making an agent, an agent's identity, visiting an app and checking a token. What only Onty uses is marked as Onty's: its sign-in has sections of its own.

**Keys in the chip of a Windows computer** — on Windows 10 and 11 with a TPM 2.0 the module uses an agent's key, or an app's, that asyx made in the computer's chip, as on a Mac. It needs asyx's key helper, which comes with asyx. The codes are the same; on Windows their messages say "this computer" where a Mac's say "this Mac".
