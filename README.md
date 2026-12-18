# DCC Mob Forge — Foundry VTT module

![Crawler Terminal logo](logo.png)

Describe a creature, pick its kind — Mob, Neighborhood Boss, or Borough
Boss — and the floor it haunts. The LLM builds its full stat block in the
style of the Dungeon Crawler Carl rulebook, and you get a card in chat:
**Open Sheet** to inspect the forged mob, or **Post to Chat** for the
whole table.

DCC Mob Forge is the third of the Forge modules, sister to
[DCC Achievement Forge](https://github.com/INTJoe/dcc-achievement-forge)
(the achievement announcement) and
[DCC Loot Forge](https://github.com/INTJoe/dcc-loot-forge) (the loot box
that comes with it). There is no voice in this module.

## The Dungeon Crawler Carl system

In a world running the **Dungeon Crawler Carl** game system by Renegade
Game Studios (system id `dungeon-crawler-carl`), the forge builds the
real thing:

- The creature becomes a genuine **mob actor** in an actor folder named
  **Mob Forge**, with its level, floor, and base stats filled in.
- Health is the book's slots × points (the actor's health bar and health
  stat), Evade is stored as its base — the X in the book's X+F, with the
  floor added by the system — damage resistance goes in as armor, and
  Move as its base, the N in N+S.
- Special abilities are written into the actor's **notes**, set to show
  in chat, in the book's voice.
- Each attack becomes an embedded **attack item** on the actor, with its
  skill, stat, die, damage, type, and range. The system seeds the mob
  to-hit base itself when the attack is created, exactly as it does for
  hand-built mobs.
- The token size follows the size word in the creature's descriptors
  line, the same way the system sizes any mob.

In a world running any **other** system, nothing is created: the forge
shows the generated stat block as a plain chat card and warns you that
native mobs need the Dungeon Crawler Carl system.

## Install

1. Unzip `dcc-mob-forge.zip` into your Foundry `Data/modules/` folder
   (or copy the `dcc-mob-forge` folder there). The folder name must stay
   `dcc-mob-forge`.
2. Restart Foundry, open your world, go to **Manage Modules**, and enable
   **DCC Mob Forge**.
3. Target: Foundry v12–v13. Native mobs additionally need the
   Dungeon Crawler Carl system (a v14-targeted system also works — the
   module only uses its actor and item types).

## House mode (default) — works out of the box

By default the module runs in **house mode**: it calls the author's hosted
forge service (the same service the other Forge modules use), which holds
the API key server-side and returns the generated stat block. No keys, no
setup — install, enable, forge.

House mode is rate-limited and daily-capped, and the author can switch it
off at any time. If you would rather run on your own credits, switch
**Mode** to `own` in the module settings and fill in your own Anthropic
key as described below; the module then calls the API directly from your
machine.

## One-time setup (GM only, own mode)

Open **Settings → Module Settings → DCC Mob Forge** and fill in:

- **Anthropic API Key** — your own key. It is a client-scoped setting: it
  is stored only in your browser profile on your machine, never in the
  world data and never shown to players.
- **LLM Model** — defaults to `claude-sonnet-5`; any current Anthropic
  model id works.

Nothing is sent anywhere until you forge a mob. Each forge costs a small
amount of Anthropic credit (one short generation).

## Use

- Click the **Forge Mob** button above the chat input, or the skull tool
  in the token scene controls. GMs only.
- Or make a script macro containing:
  `game.modules.get('dcc-mob-forge').api.open()`
- Describe the creature, e.g. *"A raccoon thug with a spear, lurking by
  the jazz club door"*, pick the kind and the floor, and optionally fill
  in the name field if you already know what the creature is called (the
  field wins over the generated name if both are given).
- In a Dungeon Crawler Carl world, the draft card appears whispered to
  you. Open the sheet to check the numbers, then Post it if you want the
  table to see it. The forged mob stays in the **Mob Forge** folder
  afterwards, ready to drag onto the canvas.

## Support

Found a bug, or have a question or an idea? Open an issue on the GitHub
repo: https://github.com/INTJoe/dcc-mob-forge/issues

The game this module was built for lives at the Crawler Terminal —
https://dcc.thebinaryworlds.com — the player companion for the World
Dungeon, with crawler sheets, loot boxes, session recaps, and the show
itself.

It helps to include your Foundry version and what you were doing when it
broke — and, if you can, the console line that mentions `dcc-mob-forge`
(press F12, then the Console tab). That line usually names the problem
outright.

Support is best-effort by the author. House mode runs on the author's own
credits, so it is rate-limited and can be paused if it is abused.
