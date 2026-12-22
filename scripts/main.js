/**
 * DCC Mob Forge - standalone Foundry VTT module, third of the Forge family
 * (sisters: DCC Achievement Forge, DCC Loot Forge).
 *
 * Flow: the GM describes a creature, picks a kind (Mob, Neighborhood Boss,
 * Borough Boss) and a floor. An LLM builds the creature's full stat block in
 * the style of the Dungeon Crawler Carl rulebook. In a world running the
 * Dungeon Crawler Carl system (id "dungeon-crawler-carl", by Renegade Game
 * Studios) the module creates a real native "mob" Actor in a "Mob Forge"
 * actor folder - stats, health bar, evade base, damage resistance and move
 * as the system's own fields, special abilities in the actor's notes, and
 * each attack as an embedded "attack" Item (the system seeds the mob to-hit
 * base itself on create). The GM gets a private draft card in chat: Open
 * Sheet opens the actor, Post to Chat shows the table. In any other system
 * nothing is created; the stat block is shown as a plain chat card with a
 * warning.
 *
 * No website, no sync, no voice. API keys live in client-scoped module
 * settings on the GM's own machine and are never sent to players.
 */

const MODULE_ID = "dcc-mob-forge";
const FLAG = "dccMob";
const TARGET_SYSTEM_ID = "dungeon-crawler-carl";
const MOB_FOLDER_NAME = "Mob Forge";

const STATS = ["strength", "intelligence", "constitution", "dexterity", "charisma"];
const SIZES = ["T", "S", "M", "L", "H"];
const SIZE_WORDS = { T: ["Tiny", 1], S: ["Small", 2], M: ["Medium", 4], L: ["Large", 5], H: ["Huge", 6] };
const KINDS = [
  { id: "mob", label: "Mob" },
  { id: "neighborhood-boss", label: "Neighborhood Boss" },
  { id: "borough-boss", label: "Borough Boss" }
];
const KIND_IDS = KINDS.map(k => k.id);
const KIND_LABELS = Object.fromEntries(KINDS.map(k => [k.id, k.label]));

/* ---------------------------------- settings --------------------------------- */

function setting(key) {
  return game.settings.get(MODULE_ID, key);
}

Hooks.once("init", () => {
  const base = { scope: "client", config: true, type: String, default: "" };
  game.settings.register(MODULE_ID, "mode", {
    ...base,
    name: "Mode: house or own",
    default: "house",
    hint: "\"house\" (default) uses the author's hosted service - no keys needed, works out of the box. \"own\" calls the LLM provider chosen below directly, with your own key."
  });
  game.settings.register(MODULE_ID, "houseEndpoint", {
    ...base,
    name: "House Service Endpoint",
    default: "https://dcc.thebinaryworlds.com/forge-api/mob",
    hint: "Only used in house mode."
  });
  game.settings.register(MODULE_ID, "houseToken", {
    ...base,
    name: "House Service Token",
    default: "af997e42c4729034",
    hint: "Turnstile token for the house service. It ships with the module; it is not a secret."
  });
  game.settings.register(MODULE_ID, "llmProvider", {
    ...base,
    name: "DCCMOB.SettingProviderName",
    default: "anthropic",
    choices: {
      anthropic: "DCCMOB.ProviderAnthropic",
      openai: "DCCMOB.ProviderOpenAI",
      custom: "DCCMOB.ProviderCustom"
    },
    hint: "DCCMOB.SettingProviderHint"
  });
  game.settings.register(MODULE_ID, "anthropicKey", {
    ...base,
    name: "Anthropic API Key (GM only, stays on this machine)",
    hint: "Used in \"own\" mode with the Anthropic provider to build the stat block. Stored client-side for your user only."
  });
  game.settings.register(MODULE_ID, "anthropicModel", {
    ...base,
    name: "Anthropic Model",
    default: "claude-sonnet-5",
    hint: "Any current Anthropic model id. Default: claude-sonnet-5."
  });
  game.settings.register(MODULE_ID, "openaiKey", {
    ...base,
    name: "DCCMOB.SettingOpenAIKeyName",
    hint: "DCCMOB.SettingOpenAIKeyHint"
  });
  game.settings.register(MODULE_ID, "openaiModel", {
    ...base,
    name: "DCCMOB.SettingOpenAIModelName",
    default: "gpt-4o",
    hint: "DCCMOB.SettingOpenAIModelHint"
  });
  game.settings.register(MODULE_ID, "customBaseUrl", {
    ...base,
    name: "DCCMOB.SettingCustomBaseUrlName",
    hint: "DCCMOB.SettingCustomBaseUrlHint"
  });
  game.settings.register(MODULE_ID, "customApiKey", {
    ...base,
    name: "DCCMOB.SettingCustomApiKeyName",
    hint: "DCCMOB.SettingCustomApiKeyHint"
  });
  game.settings.register(MODULE_ID, "customModel", {
    ...base,
    name: "DCCMOB.SettingCustomModelName",
    hint: "DCCMOB.SettingCustomModelHint"
  });
});

/* ----------------------------------- LLM ------------------------------------- */

/**
 * The mob contract. The house proxy enforces the identical prompt, so house
 * and own mode produce the same shape:
 * { name, descriptors, level, size, stats: {strength, intelligence,
 *   constitution, dexterity, charisma}, healthBar, healthPerSlot, surprise,
 *   evadeBase, damageResistance, moveBase,
 *   abilities: [ {name, text} ],
 *   attacks: [ {name, stat, rank, die, damageStat, damageBonus, damageType,
 *               range, attackKind, skillName} ] }
 * Numbers follow the book's printed style: Evade is stored as its base (the
 * X in X+F, floor already subtracted), health is slots x points per slot,
 * Move is stored as its base (the N in N+S), DR is a plain integer.
 */
const SYSTEM_PROMPT = [
  "You are the System AI of the World Dungeon, a lethal televised dungeon crawl.",
  "The GM will describe a creature and give its kind (mob, neighborhood boss, or borough boss) and the dungeon floor it appears on. Build the creature's full stat block in the style of the Dungeon Crawler Carl rulebook.",
  "Rules:",
  "- name: a short, evocative name for the creature - a species or character name (e.g. \"Scat Thug\", \"The Bar Render\").",
  "- descriptors: one line in the book's format \"<Kind>, <Size word> (<size number>) <Type>\" - e.g. \"Mob, Petite (3) Humanoid\", \"Neighborhood Boss, Large (5) Humanoid\", \"Mob, Medium (4) Animal\". Size words and numbers: Tiny (1), Small (2), Petite (3), Medium (4), Large (5), Huge (6).",
  "- size: the single letter for the size - T, S, M, L, or H (Petite counts as S).",
  "- level: an ordinary mob is about the floor plus 2 (a floor 1 mob is level 2-4). A neighborhood boss is level 7-8. A borough boss is level 10-14.",
  "- stats: base values for strength, intelligence, constitution, dexterity and charisma, each an integer 1-30. Ordinary mobs are modest (mostly 3-12); bosses are stronger in their key stats.",
  "- health: the book prints health as slots x points per slot (e.g. 4x2). Ordinary mobs: 2-6 slots of 1-2 points. A neighborhood boss: about 11 slots of 4 points. A borough boss: 14-20 slots of 4-6 points. Return healthBar (the slot count) and healthPerSlot (the points per slot).",
  "- evadeBase: the book prints Evade as X+F, where F is the floor. Return ONLY X, with the floor bonus already subtracted (ordinary mobs 12-14, bosses 14-16).",
  "- surprise: a flat integer (usually 10-14), or null if the creature has no special surprise value.",
  "- damageResistance: the book's DR as a plain integer (0-3 for most creatures, up to 5 for bosses).",
  "- moveBase: the book prints Move as N+S. Return ONLY N (usually 20-40).",
  "- abilities: up to 6 special abilities, each a short name plus 1-2 sentences of rules text in the book's voice. Bosses get 3-6; ordinary mobs 0-3.",
  "- attacks: up to 6 attacks. Each has a name, stat and damageStat (one of strength, intelligence, constitution, dexterity, charisma; damageStat may be an empty string), rank (the attack's skill rank, 0-15), die (e.g. \"1d8\"), damageBonus (integer, usually 0-3), damageType (e.g. \"Piercing\"), range (e.g. \"10 ft\" or \"30 ft\"), attackKind (\"melee\", \"ranged\", or an empty string), and skillName (the skill the attack rolls with).",
  "- Stat blocks only: never invent the crawler party, dice results, dialogue, or loot.",
  "Respond with ONLY a JSON object, no other text: {\"name\": \"<name>\", \"descriptors\": \"<descriptors>\", \"level\": 3, \"size\": \"M\", \"stats\": {\"strength\": 8, \"intelligence\": 5, \"constitution\": 7, \"dexterity\": 9, \"charisma\": 4}, \"healthBar\": 4, \"healthPerSlot\": 2, \"surprise\": 12, \"evadeBase\": 13, \"damageResistance\": 1, \"moveBase\": 30, \"abilities\": [{\"name\": \"<ability>\", \"text\": \"<rules text>\"}], \"attacks\": [{\"name\": \"<attack>\", \"stat\": \"dexterity\", \"rank\": 3, \"die\": \"1d8\", \"damageStat\": \"dexterity\", \"damageBonus\": 2, \"damageType\": \"Piercing\", \"range\": \"10 ft\", \"attackKind\": \"melee\", \"skillName\": \"Spear\"}]}"
].join("\n");

function clampInt(v, lo, hi, dflt) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, n));
}

/** Validate and normalize whatever the LLM returned into the mob contract. */
function normalizeMob(parsed, kind, floor) {
  if (!parsed || typeof parsed !== "object") throw new Error("LLM did not return a mob object.");
  const statsIn = (parsed.stats && typeof parsed.stats === "object") ? parsed.stats : {};
  const stats = {};
  for (const s of STATS) stats[s] = clampInt(statsIn[s], 1, 30, 5);
  let size = (parsed.size || "").toString().trim().toUpperCase().charAt(0);
  if (!SIZES.includes(size)) size = "M";
  const levelDefault = kind === "borough-boss" ? 12 : kind === "neighborhood-boss" ? 8 : Math.min(30, floor + 2);
  let descriptors = (parsed.descriptors || "").toString().trim();
  if (!descriptors) {
    descriptors = (KIND_LABELS[kind] || "Mob") + ", " + SIZE_WORDS[size][0] + " (" + SIZE_WORDS[size][1] + ") Humanoid";
  }
  const surpriseRaw = parsed.surprise;
  const surprise = (surpriseRaw === null || surpriseRaw === undefined || surpriseRaw === "")
    ? null
    : clampInt(surpriseRaw, 0, 30, null);
  const abilities = [];
  if (Array.isArray(parsed.abilities)) {
    for (const raw of parsed.abilities) {
      if (!raw || typeof raw !== "object") continue;
      const name = (raw.name || "").toString().trim();
      if (!name) continue;
      abilities.push({ name, text: (raw.text || "").toString().trim() });
      if (abilities.length >= 6) break;
    }
  }
  const attacks = [];
  if (Array.isArray(parsed.attacks)) {
    for (const raw of parsed.attacks) {
      if (!raw || typeof raw !== "object") continue;
      const name = (raw.name || "").toString().trim();
      if (!name) continue;
      const die = (raw.die || "").toString().trim();
      const bonus = parseInt(raw.damageBonus, 10);
      let attackKind = (raw.attackKind || "").toString().trim().toLowerCase();
      if (attackKind !== "melee" && attackKind !== "ranged") attackKind = "";
      attacks.push({
        name,
        stat: STATS.includes(raw.stat) ? raw.stat : "strength",
        rank: clampInt(raw.rank, 0, 15, 0),
        die: /^\d+d\d+$/.test(die) ? die : "1d6",
        damageStat: STATS.includes(raw.damageStat) ? raw.damageStat : "",
        damageBonus: Number.isFinite(bonus) ? Math.min(20, Math.max(-10, bonus)) : 0,
        damageType: (raw.damageType || "").toString().trim(),
        range: (raw.range || "").toString().trim(),
        attackKind,
        skillName: (raw.skillName || "").toString().trim()
      });
      if (attacks.length >= 6) break;
    }
  }
  return {
    name: (parsed.name || "").toString().trim() || "Unnamed Mob",
    descriptors,
    level: clampInt(parsed.level, 1, 30, levelDefault),
    size,
    stats,
    healthBar: clampInt(parsed.healthBar, 1, 100, 4),
    healthPerSlot: clampInt(parsed.healthPerSlot, 1, 20, 2),
    surprise,
    evadeBase: clampInt(parsed.evadeBase, 0, 30, 12),
    damageResistance: clampInt(parsed.damageResistance, 0, 10, 0),
    moveBase: clampInt(parsed.moveBase, 0, 60, 30),
    abilities,
    attacks,
    kind,
    floor
  };
}

/** The own-mode provider: "anthropic" (default), "openai", or "custom". */
function llmProvider() {
  const p = (setting("llmProvider") || "anthropic").toString().trim().toLowerCase();
  return (p === "openai" || p === "custom") ? p : "anthropic";
}

/** Pull the JSON object out of a model's reply text and parse it. */
function parseMobJSON(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < 0) throw new Error("LLM did not return JSON: " + text.slice(0, 200));
  return JSON.parse(text.slice(start, end + 1));
}

async function callAnthropic(user) {
  const apiKey = setting("anthropicKey");
  if (!apiKey) throw new Error(game.i18n.localize("DCCMOB.NoKeys"));
  const resp = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true"
    },
    body: JSON.stringify({
      model: setting("anthropicModel") || "claude-sonnet-5",
      max_tokens: 1600,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: user }]
    })
  });
  if (!resp.ok) {
    const body = await resp.text().catch(() => "");
    throw new Error("LLM request failed (" + resp.status + "): " + body.slice(0, 300));
  }
  const data = await resp.json();
  const text = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("");
  return parseMobJSON(text);
}

/**
 * OpenAI-style chat completions call, shared by the OpenAI provider and by
 * custom OpenAI-compatible endpoints (Ollama, LM Studio, and friends).
 * jsonMode asks the API for a JSON object reply; custom endpoints are not
 * guaranteed to support it, so they are called without it - the prompt
 * already demands JSON only, and parseMobJSON extracts it either way.
 */
async function callChatCompletions(url, apiKey, model, user, jsonMode) {
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers["Authorization"] = "Bearer " + apiKey;
  const payload = {
    model,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: user }
    ]
  };
  if (jsonMode) payload.response_format = { type: "json_object" };
  const resp = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload)
  });
  if (!resp.ok) {
    const body = await resp.text().catch(() => "");
    throw new Error("LLM request failed (" + resp.status + "): " + body.slice(0, 300));
  }
  const data = await resp.json();
  const text = data?.choices?.[0]?.message?.content || "";
  return parseMobJSON(text);
}

/**
 * Own mode: build the mob with the provider chosen in the settings. Every
 * provider gets the identical system prompt and user text, and every reply
 * flows through the same normalizeMob gate in forgeMob.
 */
async function generateWithLLM(promptText, kind, floor, nameField) {
  let user = "Kind: " + kind + "\nFloor: " + floor + "\n" + promptText;
  if (nameField) user += "\nName: " + nameField;
  const provider = llmProvider();
  if (provider === "openai") {
    const apiKey = setting("openaiKey");
    if (!apiKey) throw new Error(game.i18n.localize("DCCMOB.NoOpenAIKey"));
    return callChatCompletions(
      "https://api.openai.com/v1/chat/completions",
      apiKey,
      setting("openaiModel") || "gpt-4o",
      user,
      true
    );
  }
  if (provider === "custom") {
    const baseUrl = (setting("customBaseUrl") || "").toString().trim().replace(/\/+$/, "");
    if (!baseUrl) throw new Error(game.i18n.localize("DCCMOB.NoCustomBaseUrl"));
    const model = (setting("customModel") || "").toString().trim();
    if (!model) throw new Error(game.i18n.localize("DCCMOB.NoCustomModel"));
    return callChatCompletions(
      baseUrl + "/chat/completions",
      (setting("customApiKey") || "").toString().trim(),
      model,
      user,
      false
    );
  }
  return callAnthropic(user);
}

async function houseMob(promptText, kind, floor) {
  const endpoint = (setting("houseEndpoint") || "").toString().trim();
  if (!endpoint) throw new Error("House service: no endpoint is set in the module settings.");
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Forge-Token": setting("houseToken") || ""
    },
    body: JSON.stringify({ prompt: promptText, kind, floor })
  });
  const out = await resp.json().catch(() => null);
  if (!resp.ok || !out?.ok) {
    throw new Error("House service: " + (out?.error || ("HTTP " + resp.status)));
  }
  return out;
}

/* --------------------------- native actor creation --------------------------- */

function abilitiesHTML(abilities) {
  const esc = foundry.utils.escapeHTML;
  if (!abilities.length) return "";
  return abilities.map(a =>
    "<p><strong>" + esc(a.name) + ".</strong>" + (a.text ? " " + esc(a.text) : "") + "</p>"
  ).join("");
}

async function ensureMobFolder() {
  let folder = game.folders.find(f => f.type === "Actor" && f.name === MOB_FOLDER_NAME);
  if (!folder) folder = await Folder.create({ name: MOB_FOLDER_NAME, type: "Actor", color: "#8e2f38" });
  return folder;
}

/**
 * Build the real mob in the Dungeon Crawler Carl system: a "mob" actor with
 * the system's own fields (the token size derives from the size word in
 * descriptors; damage resistance derives from armor; health points derive
 * from the health bar and the health stat), abilities as the actor's notes,
 * and each attack as an embedded "attack" item. mobToHitBase is left unset -
 * the system seeds it for mob-owned attacks on create.
 */
async function createNativeMob(data) {
  const folder = await ensureMobFolder();
  const stats = {};
  for (const s of STATS) stats[s] = { base: data.stats[s] };
  const actor = await Actor.create({
    name: data.name,
    type: "mob",
    folder: folder.id,
    system: {
      descriptors: data.descriptors,
      level: data.level,
      floor: data.floor,
      stats,
      healthBar: data.healthBar,
      healthStat: "constitution",
      armor: data.damageResistance,
      moveBase: data.moveBase,
      surprise: data.surprise,
      mobEvadeBase: data.evadeBase,
      size: data.size,
      notes: abilitiesHTML(data.abilities),
      showNotesInChat: true
    }
  });
  if (!actor) throw new Error("Foundry did not create the mob actor.");
  if (data.attacks.length) {
    await actor.createEmbeddedDocuments("Item", data.attacks.map(a => ({
      name: a.name,
      type: "attack",
      system: {
        description: "",
        onHotlist: false,
        linkedItemIds: [],
        stat: a.stat,
        rank: a.rank,
        die: a.die,
        damageStat: a.damageStat,
        damageBonus: a.damageBonus,
        damageType: a.damageType,
        range: a.range,
        attackKind: a.attackKind,
        skillName: a.skillName
      }
    })));
  }
  data.actorId = actor.id;
  data.actorUuid = actor.uuid;
  return actor;
}

/* ---------------------------------- cards ------------------------------------ */

function statLine(data) {
  const parts = [
    "Level " + data.level,
    "Floor " + data.floor,
    "Health " + data.healthBar + "\u00D7" + data.healthPerSlot,
    "Evade " + data.evadeBase + "+F",
    "DR " + data.damageResistance,
    "Move " + data.moveBase
  ];
  if (data.surprise !== null && data.surprise !== undefined) parts.push("Surprise " + data.surprise);
  return parts.join(" \u00B7 ");
}

function attacksListHTML(data) {
  const esc = foundry.utils.escapeHTML;
  if (!data.attacks.length) return "";
  const items = data.attacks.map(a => {
    const dmg = a.die + (a.damageBonus ? (a.damageBonus > 0 ? "+" + a.damageBonus : "" + a.damageBonus) : "") +
      (a.damageType ? " " + a.damageType : "");
    const meta = [dmg, a.range, a.attackKind].filter(Boolean).join(", ");
    return "<li><span class=\"dcc-mob-item-name\">" + esc(a.name) + "</span> " +
      "<span class=\"dcc-mob-item-kind\">attack</span>" +
      (meta ? '<div class="dcc-mob-item-desc">' + esc(meta) + "</div>" : "") +
      "</li>";
  }).join("");
  return '<ul class="dcc-mob-contents">' + items + "</ul>";
}

function abilitiesListHTML(data) {
  const esc = foundry.utils.escapeHTML;
  if (!data.abilities.length) return "";
  const items = data.abilities.map(a =>
    "<li><span class=\"dcc-mob-item-name\">" + esc(a.name) + "</span> " +
    "<span class=\"dcc-mob-item-kind\">ability</span>" +
    (a.text ? '<div class="dcc-mob-item-desc">' + esc(a.text) + "</div>" : "") +
    "</li>"
  ).join("");
  return '<ul class="dcc-mob-contents">' + items + "</ul>";
}

function cardHTML(data, { draft = false } = {}) {
  const esc = foundry.utils.escapeHTML;
  const buttons = [];
  if (draft && data.native) {
    buttons.push('<button type="button" data-dccmob="open"><i class="fas fa-scroll"></i> ' + game.i18n.localize("DCCMOB.OpenSheet") + "</button>");
    buttons.push('<button type="button" data-dccmob="post"><i class="fas fa-bullhorn"></i> ' + game.i18n.localize("DCCMOB.Post") + "</button>");
  }
  return '' +
    '<div class="dcc-mob-card">' +
      '<div class="dcc-mob-kicker">' + game.i18n.localize("DCCMOB.Kicker") + "</div>" +
      '<h3 class="dcc-mob-title">' + esc(data.name) + "</h3>" +
      '<div class="dcc-mob-kind">' + esc(KIND_LABELS[data.kind] || "Mob") + "</div>" +
      (data.descriptors ? '<div class="dcc-mob-descriptors">' + esc(data.descriptors) + "</div>" : "") +
      '<div class="dcc-mob-statline">' + esc(statLine(data)) + "</div>" +
      attacksListHTML(data) +
      abilitiesListHTML(data) +
      (draft ? '<div class="dcc-mob-draft">' + game.i18n.localize("DCCMOB.Draft") + "</div>" : "") +
      (buttons.length ? '<div class="dcc-mob-buttons">' + buttons.join("") + "</div>" : "") +
      '<div class="dcc-mob-footer"><a href="https://dcc.thebinaryworlds.com" target="_blank" rel="noopener">Crawler Terminal &mdash; home of the World Dungeon</a></div>' +
    "</div>";
}

async function postPublicCard(data) {
  return ChatMessage.create({
    speaker: { alias: "System AI" },
    content: cardHTML(data, { draft: false }),
    flags: { [MODULE_ID]: { [FLAG]: data } }
  });
}

async function makeDraftCard(data) {
  return ChatMessage.create({
    speaker: { alias: "System AI" },
    content: cardHTML(data, { draft: true }),
    whisper: [game.user.id],
    flags: { [MODULE_ID]: { [FLAG]: data } }
  });
}

async function safeDelete(message) {
  try { await message.delete(); } catch (e) { /* already gone - not an error */ }
}

function bindCardButtons(message, element) {
  const root = element instanceof HTMLElement ? element : element?.[0];
  if (!root) return;
  // Both the v12 and v13 chat-render hooks are registered below; if both
  // fire for the same render, bind only once so clicks never run twice.
  if (root.dataset?.dccMobBound) return;
  root.dataset.dccMobBound = "1";
  const data = message.getFlag(MODULE_ID, FLAG);
  if (!data) return;
  root.querySelectorAll("[data-dccmob]").forEach(btn => {
    btn.addEventListener("click", async (ev) => {
      ev.preventDefault();
      if (btn.disabled) return;
      btn.disabled = true;
      const action = btn.dataset.dccmob;
      try {
        if (action === "open") {
          const actor = data.actorId ? game.actors.get(data.actorId) : null;
          if (actor) actor.sheet?.render(true);
          else ui.notifications.warn("That mob no longer exists in the world.");
          btn.disabled = false;
        } else if (action === "post") {
          await postPublicCard(data);
          await safeDelete(message);
        }
      } catch (e) {
        console.error(MODULE_ID, e);
        ui.notifications.error(game.i18n.localize("DCCMOB.Failed") + ": " + e.message);
        btn.disabled = false;
      }
    });
  });
}

Hooks.on("renderChatMessageHTML", (message, html) => bindCardButtons(message, html));
Hooks.on("renderChatMessage", (message, html) => bindCardButtons(message, html));

/* --------------------------------- workflow ---------------------------------- */

async function forgeMob(promptText, kind, floor, nameField) {
  // The mode setting is free text; forgive capitalisation and stray spaces.
  const mode = (setting("mode") || "house").toString().trim().toLowerCase() === "own" ? "own" : "house";
  if (mode !== "house") {
    // Fail fast with a named setting before the "working" note goes up;
    // generateWithLLM re-checks the same things as a backstop.
    const provider = llmProvider();
    let missing = null;
    if (provider === "anthropic" && !setting("anthropicKey")) missing = "DCCMOB.NoKeys";
    else if (provider === "openai" && !setting("openaiKey")) missing = "DCCMOB.NoOpenAIKey";
    else if (provider === "custom" && !(setting("customBaseUrl") || "").toString().trim()) missing = "DCCMOB.NoCustomBaseUrl";
    else if (provider === "custom" && !(setting("customModel") || "").toString().trim()) missing = "DCCMOB.NoCustomModel";
    if (missing) {
      ui.notifications.error(game.i18n.localize(missing));
      return;
    }
  }
  const note = ui.notifications.info(game.i18n.localize("DCCMOB.Working"), { permanent: true });
  try {
    const raw = mode === "house"
      ? await houseMob(promptText, kind, floor)
      : await generateWithLLM(promptText, kind, floor, nameField);
    const data = normalizeMob(raw, KIND_IDS.includes(raw?.kind) ? raw.kind : kind, clampInt(raw?.floor, 1, 20, floor));
    if (nameField) data.name = nameField;
    if (game.system.id === TARGET_SYSTEM_ID) {
      data.native = true;
      await createNativeMob(data);
      await makeDraftCard(data);
    } else {
      data.native = false;
      ui.notifications.warn(game.i18n.localize("DCCMOB.NeedsSystem"));
      await postPublicCard(data);
    }
  } catch (e) {
    console.error(MODULE_ID, e);
    ui.notifications.error(game.i18n.localize("DCCMOB.Failed") + ": " + e.message);
  } finally {
    note?.remove?.();
  }
}

async function openMobDialog() {
  const kindOptions = KINDS.map(k =>
    '<option value="' + k.id + '"' + (k.id === "mob" ? " selected" : "") + ">" + k.label + "</option>"
  ).join("");
  const content =
    '<form class="dcc-mob-dialog">' +
    '<div class="form-group">' +
    "<label>" + game.i18n.localize("DCCMOB.PromptLabel") + "</label>" +
    '<textarea name="prompt" placeholder="' + game.i18n.localize("DCCMOB.PromptPlaceholder") + '"></textarea>' +
    "</div>" +
    '<div class="form-group">' +
    "<label>" + game.i18n.localize("DCCMOB.KindLabel") + "</label>" +
    '<select name="kind">' + kindOptions + "</select>" +
    "</div>" +
    '<div class="form-group">' +
    "<label>" + game.i18n.localize("DCCMOB.FloorLabel") + "</label>" +
    '<input type="number" name="floor" value="1" min="1" max="20" step="1">' +
    "</div>" +
    '<div class="form-group">' +
    "<label>" + game.i18n.localize("DCCMOB.NameLabel") + "</label>" +
    '<input type="text" name="name" placeholder="' + game.i18n.localize("DCCMOB.NamePlaceholder") + '">' +
    "</div></form>";

  const submit = (html) => {
    const root = html instanceof HTMLElement ? html : html?.[0] ?? document;
    const scope = root.querySelector?.("form.dcc-mob-dialog") ? root : (root.closest?.(".window-app") ?? root);
    const prompt = (scope.querySelector?.("textarea[name='prompt']")?.value || "").trim();
    const kindRaw = (scope.querySelector?.("select[name='kind']")?.value || "mob").toString().toLowerCase();
    const kind = KIND_IDS.includes(kindRaw) ? kindRaw : "mob";
    const floorParsed = parseInt(scope.querySelector?.("input[name='floor']")?.value, 10);
    const floor = Number.isFinite(floorParsed) ? Math.min(20, Math.max(1, floorParsed)) : 1;
    const name = (scope.querySelector?.("input[name='name']")?.value || "").trim();
    if (prompt) forgeMob(prompt, kind, floor, name);
    else ui.notifications.warn(game.i18n.localize("DCCMOB.NoPrompt"));
  };

  const DialogV2 = foundry.applications?.api?.DialogV2;
  if (DialogV2) {
    await DialogV2.prompt({
      window: { title: game.i18n.localize("DCCMOB.Title") },
      content,
      ok: {
        label: game.i18n.localize("DCCMOB.Forge"),
        icon: "fas fa-skull",
        callback: (event, button, dialog) => submit(dialog?.element ?? button?.form)
      },
      rejectClose: false
    }).catch(() => {});
  } else {
    const LegacyDialog = foundry.appv1?.api?.Dialog ?? globalThis.Dialog;
    if (!LegacyDialog) { console.error(MODULE_ID + " | no dialog class available"); return; }
    new LegacyDialog({
      title: game.i18n.localize("DCCMOB.Title"),
      content,
      buttons: {
        forge: {
          label: game.i18n.localize("DCCMOB.Forge"),
          icon: '<i class="fas fa-skull"></i>',
          callback: (html) => submit(html)
        }
      },
      default: "forge"
    }).render(true);
  }
}

/* --------------------------------- entry points ------------------------------- */

Hooks.once("ready", () => {
  const mod = game.modules.get(MODULE_ID);
  if (mod) mod.api = { open: openMobDialog, forge: forgeMob };
});

/** Skull button above the chat input (GM only). */
Hooks.on("renderChatLog", (app, html) => {
  if (!game.user.isGM) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root || root.querySelector("#dcc-mob-forge-chat-button")) return;
  const btn = document.createElement("button");
  btn.id = "dcc-mob-forge-chat-button";
  btn.type = "button";
  btn.innerHTML = '<i class="fas fa-skull"></i> ' + game.i18n.localize("DCCMOB.ForgeButton");
  btn.addEventListener("click", () => openMobDialog());
  const controls = root.querySelector("#chat-controls") || root;
  controls.parentElement?.insertBefore(btn, controls);
});

/** Scene control tool as a second door in (handles v12 array and v13 object shapes). */
Hooks.on("getSceneControlButtons", (controls) => {
  if (!game.user.isGM) return;
  const tool = {
    name: "dcc-mob-forge",
    title: game.i18n.localize("DCCMOB.Title"),
    icon: "fas fa-skull",
    button: true
  };
  if (foundry.utils.isNewerVersion(game.version, "12.999")) tool.onChange = () => openMobDialog();
  else tool.onClick = () => openMobDialog();
  try {
    if (Array.isArray(controls)) {
      const token = controls.find(c => c.name === "token") || controls[0];
      if (token && !token.tools.some(t => t.name === tool.name)) token.tools.push(tool);
    } else if (controls && typeof controls === "object") {
      const token = controls.tokens || controls.token;
      if (token?.tools && !token.tools[tool.name]) token.tools[tool.name] = tool;
    }
  } catch (e) {
    console.warn(MODULE_ID + " | scene control registration skipped", e);
  }
});
