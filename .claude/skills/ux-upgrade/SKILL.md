---
name: ux-upgrade
description: Upgrade the UX of an app you already have. Claude figures out the product on its own, has tester agents use the app's main jobs with the design "turned off" (judging the flow, not the looks), finds what slows people down and the ways to use the app nobody thought of, then comes back with 3 different UX upgrades, built into a preview of the app in its real look so the user can try them before anything changes. Use when the user says "UX upgrade", "upgrade my app's UX", "make my app easier to use", "better ways to use my app", "new interactions for my app", or invokes /ux-upgrade.
license: MIT. Complete terms in LICENSE.txt
metadata:
  author: Jad (AI Tooltip)
  version: "2.0"
---

# UX upgrade

Every app is built around the ways its maker imagined people would use it. Use it for real and you find others: a faster way to do the main job, a decision the app could make for you, a move that would feel natural but isn't there. This skill finds those ways **for** the user and comes back with **3 UX upgrades they can try in their own app**.

The user does almost nothing: say yes to Claude's summary of the app, then try the 3 upgrades and pick.

| Reads | Writes | Touches the original app? |
|---|---|---|
| the app's code (and the running app, if it can be opened) | a preview of the app with the 3 upgrades, and `ux-upgrade.md` | Only at the end, only with a yes |

## Keep it easy

Most people running this are not designers or developers.

- **Short messages,** plain words, no jargon ("the screen where you add things", not "the capture flow"). No long tables in chat.
- **Don't ask what you can work out.** At most one or two questions in the whole run, each with your guess to confirm.
- **Say what's happening and how long it takes** ("Testing your app now. About 10 minutes.").
- **Never change the original app without a clear yes.**
- Save progress in `ux-upgrade.md` so `/ux-upgrade` can pick up later.

## Step 1: Figure out the product

Read the code: screens, actions, data, README, copy, onboarding. Work out:

- **What it does,** in one sentence.
- **Who it's for** and where they use it (phone on the go, desktop at a desk…).
- **The main jobs:** the 3–5 things people come to do, most frequent first.
- **The moments that matter:** the 2–3 that must feel great for the app to be worth using.
- **The one way each job works today:** where you start, the steps, what you have to decide.

Show it back in about five lines and ask: "Did I get it right? Say go, or tell me what's off." Fix what they correct, then go.

## Step 2: Test it (Claude does this)

Tell the user: "Testing your app now with a few testers. You don't need to do anything."

Start **3 tester agents in parallel** (the Agent tool), each a different realistic person for this app, built from step 1:

1. **In a hurry:** a regular user doing the most frequent job between other things, one hand, little patience.
2. **First time:** someone opening the app with no explanation.
3. **Every day:** someone who has used it for months and has habits the app may not expect.

Give each tester: the summary from step 1, its person, the main jobs as tasks in plain words ("add three things you need to do this week, one of them for Saturday"), and these rules:

- **Turn the design off.** Judge the flow, not the looks: write each task as the plain list of steps it takes today (every tap, screen, field and decision), as if the app had no colours, icons or animation. A good design can make a slow flow look easy; the plain list can't hide it.
- Use the running app if you can open it (browser at phone size for a phone app); otherwise walk through it in the code. Use fake data; never use real accounts, send anything or change the original.
- For each task, report: the steps, the number of taps and decisions, where it got slow or confusing, what this person would have tried first that the app doesn't support, and anything it does that this person didn't need.
- Also report **ways to use the app nobody planned for:** another way into the main job (from anywhere, before deciding, in one move), a decision the app could make with an easy override, a step in a different order, a habit the app doesn't expect.
- Report as a short list. Don't suggest UI yet.

## Step 3: Pick the 3 upgrades

From the three reports, choose **3 different UX upgrades**, most valuable first (how often the moment happens × how much time or effort it saves). For each:

- **The need,** as what the person should be able to do, not a UI part. Good: "Pick a day in one move, without leaving the screen where you add things." Not: "Add a date picker."
- **The interaction** that meets it. Think of the familiar way, a simpler way (fewer steps, or the app decides with an easy override) and a bold way (a gesture or direct move nobody planned for), then pick the best for this app.
- **Make them different:** at least one quick win and at least one bold upgrade. Every upgrade must need fewer steps or decisions than today, and a bold one must be learnable in a second and have a tap or keyboard alternative.

## Step 4: Build them so they can try them

Build all 3 into a **preview of the app in its real look**: its colours, fonts, spacing and components, finished, not a wireframe. Never edit the original:

- If the app is in git, work on a new branch (`ux-upgrade`) in a separate worktree. Otherwise copy the app's folder next to it as `<app name> - ux upgrade` (skip `node_modules`, build output and secrets; reinstall if needed).
- Add a small switch on the screens they touch: `Now | 1 | 2 | 3`, so the user can feel each one against today. Each must actually work, with touch and with a keyboard, with fake data where needed. Cover empty, loading and error states for what changed.
- Run it and check it opens. For a phone app, put it on the local network and give the address and a QR code (same Wi-Fi), or the simplest way for their setup.

Then show the user, per upgrade, three lines: **what you'll be able to do**, **how it works**, **why** (the tester moment it came from: "the tester in a hurry needed 6 taps to set a day"). End with: "Open the preview and try each one. Which ones do you want in your app?"

## Step 5: Upgrade the app

Save the 3 upgrades and their pick in `ux-upgrade.md`. On a yes, put the chosen upgrades into the real app (merge the branch, or apply the changes), matching its current look, without the switch. Tell them what changed and how to see it. If they want changes first ("1 but without the long press"), adjust the preview and let them try again.

## ux-upgrade.md

Short and readable: **Where we are** (next step) at the top, then **The app** (step 1), **What the testers found** (one short list per tester), **The 3 upgrades** (need, interaction, why, their pick) and **The preview** (where it is, how to open it).
