# General Machines — Generalist Assignment
# Candidate: Riddhi Katarki (riddhikatarki@gmail.com)

## Clock
- Started: 2026-12-26 15:24:19 UTC
- Deadline: 2026-12-28 15:24:19 UTC (48 hours)
- Late submissions close: 2026-12-29 15:24:19 UTC (flagged as late)
- Access key: see /config/workspace/.secrets/access_key.txt
- PDF brief: https://siliconbricks.co/hiring/brief/d7a56594d8df555bbfc932fe9106ade0.pdf
- MCP server: https://generalmachines.ai/hiring/mcp/ (POST only)

## The Task
Build a browser tool for Bangkok real estate zoning.

Given a plot and a building type, show:
1. The rules that apply (FAR, open space, setbacks, height)
2. The allowed buildable envelope (space the building can fill)
3. At least two concept designs that fit, each with pass/fail checklist

Input: plot (drawn on map), location/zone, road it faces, building type (e.g. condo)
Output: applicable rules, 3D allowed space, 2+ designs with checklists

Scope: one zone in Bangkok, done properly.

## Key Requirements
- Any plot shape — plot is drawn on map, real plots are rarely rectangles
- Accurate — allowed space follows plot's real outline, each rule visibly changes it, floor areas add up
- Real site — plot sits in 3D among actual buildings and roads, not empty grid
- Live — change plot/road/building type → everything updates at once, no reload
- Finished — runs smoothly on normal laptop, looks client-ready

## Judged On
1. Thinking — research depth, calls made where things were unclear
2. Working with AI — from the first session
3. Execution — accurate, real site, live, finished (they will try to break it)
4. Decisions and writing — clear, specific reasons, few words

## Submission Checklist (one doc: Google Doc / Notion / similar)
All 7 parts required, in this order, viewable by anyone with the link:

1. **Live link** — the tool, open to anyone with the link
2. **Repo** — the code
3. **One-pager** — written in the doc, 4 headings:
   - What you understood
   - What you did, and why
   - Technical decisions, and why (stack, allowed-space math, site data source, smoothness)
   - What's still wrong, and what you'd do next
4. **Transcripts** — 2-3 raw unedited transcripts of first AI sessions (starting with the one that connected to the MCP server), through research and planning. NOT coding sessions. Link each from the doc. Short note above links: what did the AI miss, how did you know, how did you research it
5. **Your setup** — 6 short answers, real tools and numbers:
   - Day-to-day tools, models, agents and for what
   - How you run them (parallel sessions, rules files, skills, MCP servers, automations)
   - Tokens/money per month
   - Most ambitious thing built mostly with AI (link), where did AI break
   - How you get up to speed on a new codebase/domain
   - Experience with 3D, vision, diffusion, local/open-source models
6. **Best project** — one link to most complete end-to-end project, plus which parts were yours
7. **About you** — short intro, links (resume, LinkedIn, GitHub, portfolio), other projects, anything else (optional)

## How to Submit
- Call submit_application on the MCP server with email + access key, details, doc link, live link, repo link, resume link
- Server opens all 4 links — if any needs sign-in or doesn't exist, submission rejected with reason, fix and resubmit
- Successful call returns receipt ID — keep it
- check_submission confirms what's on record
- Can resubmit until deadline; latest one is read
- The write-up is yours to write. The agent can submit it, not author it.

## Rules / Constraints
- 48 hours, server clock, cannot pause/reset
- Tools: anything fair game, result must run in browser
- No questions answered — make a call, write it down
- Location: Bangalore / hybrid
- Unpaid

## Technical Notes
- Node v26.15.1, npm 11.21.3, Git 2.43.0, Vercel CLI 69.10.0 installed
- No gh CLI, no Python
- Git identity not yet set
- Transcript export: opencode export ses_d4d182a11ffeffO4CzRPtDVV6w
