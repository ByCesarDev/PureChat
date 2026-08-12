import { world } from "@minecraft/server";
import { PMMPCoreClient } from "./PMMPCoreClient.js";
import {
  PURECHAT_DEFAULTS,
  PURECHAT_PERMISSIONS,
  PURECHAT_SCHEMA_VERSION,
  normalizeName,
  normalizeWorld,
} from "./config.js";
import { buildChatMessage, buildNametag, stripAmpersandColors } from "./formatter.js";
import { resolveFactionContext } from "./factionsAdapter.js";

const STORAGE_KEY = "purechat:state";

function asObject(value, fallback = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return fallback;
  return value;
}

export class PureChatService {
  constructor() {
    this._state = null;
    this.purePermsCache = null;
    this.purePermsRevision = 0;
  }

  initialize() {
    const state = this._getState();
    this._ensureDefaults(state);
    this._saveState(state);

    // Carga inicial asíncrona de datos desde el DB central de PMMPCore
    PMMPCoreClient.get("pureperms:data").then((data) => {
      if (data && typeof data === "object") {
        this.purePermsCache = data;
        this.purePermsRevision = data.meta?.revision ?? 0;
        console.log(`[PureChat][Init] Loaded initial purePermsCache (revision: ${this.purePermsRevision})`);
        this._refreshAllNametags();
      }
    });

    // Suscripción al evento de actualización de permisos de PurePerms
    PMMPCoreClient.onEvent("pureperms.data_changed", async (payload) => {
      console.log(`[PureChat][onEvent] Received pureperms.data_changed event (revision: ${payload?.revision})`);
      if (payload?.requiresFetch) {
        const data = await PMMPCoreClient.get("pureperms:data");
        if (data && typeof data === "object") {
          this.purePermsCache = data;
          this.purePermsRevision = payload.revision || 0;
          console.log(`[PureChat][onEvent] Fetched purePermsCache via db_get (revision: ${this.purePermsRevision})`);
          this._refreshAllNametags();
        }
        return;
      }

      if ((payload?.revision ?? 0) > this.purePermsRevision || !this.purePermsCache) {
        this.purePermsCache = payload.data;
        this.purePermsRevision = payload.revision || 0;
        console.log(`[PureChat][onEvent] Updated purePermsCache from live event payload (revision: ${this.purePermsRevision})`);
        this._refreshAllNametags();
      }
    });
  }

  _refreshAllNametags() {
    try {
      const players = world.getAllPlayers();
      for (const p of players) {
        this.applyNametag(p);
      }
    } catch (_) {}
  }

  getState() {
    return this._getState();
  }

  setPrefix(playerName, prefix) {
    const state = this._getState();
    const name = String(playerName ?? "").trim();
    if (!name) throw new Error("Player name cannot be empty.");
    if (!state.players[name]) state.players[name] = {};
    state.players[name].prefix = String(prefix ?? "");
    this._saveState(state);
  }

  setSuffix(playerName, suffix) {
    const state = this._getState();
    const name = String(playerName ?? "").trim();
    if (!name) throw new Error("Player name cannot be empty.");
    if (!state.players[name]) state.players[name] = {};
    state.players[name].suffix = String(suffix ?? "");
    this._saveState(state);
  }

  setGroupFormat(groupName, worldName, format) {
    const state = this._getState();
    const groupKey = this._resolveGroupKey(groupName, state.groups);
    if (!groupKey) throw new Error(`Group '${groupName}' not found.`);
    const target = state.groups[groupKey];
    if (worldName) {
      const key = normalizeWorld(worldName);
      target.worlds = asObject(target.worlds, {});
      target.worlds[key] = asObject(target.worlds[key], {});
      target.worlds[key].chat = String(format ?? "");
    } else {
      target.chat = String(format ?? "");
    }
    this._saveState(state);
  }

  setGroupNametag(groupName, worldName, format) {
    const state = this._getState();
    const groupKey = this._resolveGroupKey(groupName, state.groups);
    if (!groupKey) throw new Error(`Group '${groupName}' not found.`);
    const target = state.groups[groupKey];
    if (worldName) {
      const key = normalizeWorld(worldName);
      target.worlds = asObject(target.worlds, {});
      target.worlds[key] = asObject(target.worlds[key], {});
      target.worlds[key].nametag = String(format ?? "");
    } else {
      target.nametag = String(format ?? "");
    }
    this._saveState(state);
  }

  applyNametag(player) {
    if (!player) return null;
    console.log(`[PureChat][ApplyNametag] Resolving nametag for player '${player.name}'...`);
    const resolved = this.resolvePlayerContext(player, "");
    const nametagRaw = buildNametag(resolved.nametagTemplate, resolved.placeholders);
    const nametag = this._applyExternalPlaceholders(nametagRaw, player);
    try {
      player.nameTag = nametag;
      console.log(`[PureChat][ApplyNametag] Applied nametag to '${player.name}': "${nametag}"`);
      return nametag;
    } catch (err) {
      console.warn(`[PureChat][ApplyNametag] Failed to set nameTag on player '${player.name}': ${err?.message}`);
      return null;
    }
  }

  formatChatForPlayer(player, rawMessage) {
    console.log(`[PureChat][FormatChat] Input raw message from '${player?.name}': "${rawMessage}"`);
    const canUseColor = this.hasPermissionNode(player, PURECHAT_PERMISSIONS.coloredMessages);
    const safeMessage = canUseColor ? String(rawMessage ?? "") : stripAmpersandColors(rawMessage ?? "");
    const resolved = this.resolvePlayerContext(player, safeMessage);
    const lineRaw = buildChatMessage(resolved.chatTemplate, resolved.placeholders);
    const finalFormattedLine = this._applyExternalPlaceholders(lineRaw, player);
    console.log(`[PureChat][FormatChat] Final formatted line for '${player?.name}': "${finalFormattedLine}"`);
    return finalFormattedLine;
  }

  hasPermissionNode(player, node) {
    if (!player) return false;
    const data = this.purePermsCache;
    if (!data) return true;

    const config = data.config || {};
    if (!config.disableOp && player) {
      const level = player.commandPermissionLevel;
      if (typeof level === "number" && level >= 1) return true;
      if (typeof level === "string" && ["gamedirectors", "admin", "host", "owner"].includes(level.toLowerCase())) return true;
      if (typeof player.isOp === "function" && player.isOp()) return true;
      if (typeof player.isOp === "boolean" && player.isOp) return true;
    }

    const playerName = player.name;
    const worldName = normalizeWorld(player.dimension?.id);
    const cleanNode = normalizeName(node);

    const userKey = Object.keys(data.users || {}).find((k) => normalizeName(k) === normalizeName(playerName));
    const user = userKey ? data.users[userKey] : null;

    let defaultGroup = "Guest";
    if (data.groups && typeof data.groups === "object") {
      const defEntry = Object.entries(data.groups).find(([, g]) => g && g.isDefault);
      if (defEntry) defaultGroup = defEntry[0];
    }

    const groupName = user?.worlds?.[worldName]?.group ?? user?.group ?? defaultGroup;
    const groupPerms = this._resolveGroupPermissionsFromCache(groupName, worldName, data.groups || {});
    const userPerms = this._collectPermissionSet(user?.permissions ?? [], user?.worlds?.[worldName]?.permissions ?? []);
    const merged = this._mergePermissionSets(groupPerms, userPerms);

    if (merged.denied.has("*") || merged.denied.has(cleanNode)) return false;
    if (merged.allowed.has("*") || merged.allowed.has(cleanNode)) return true;

    // El permiso base de chat ("pchat") se permite por defecto a todos los jugadores a menos que esté explícitamente denegado (-pchat)
    if (cleanNode === "pchat") return true;

    return false;
  }

  _resolveGroupPermissionsFromCache(groupName, worldName, groups, visited = new Set()) {
    const key = normalizeName(groupName);
    if (!key || visited.has(key)) return { allowed: new Set(), denied: new Set() };
    visited.add(key);

    const entry = Object.entries(groups).find(([k]) => normalizeName(k) === key);
    if (!entry) return { allowed: new Set(), denied: new Set() };

    const [, groupData] = entry;
    let accumulated = { allowed: new Set(), denied: new Set() };

    for (const parent of groupData.inheritance ?? []) {
      const parentSet = this._resolveGroupPermissionsFromCache(parent, worldName, groups, visited);
      accumulated = this._mergePermissionSets(accumulated, parentSet);
    }

    const current = this._collectPermissionSet(groupData.permissions ?? [], groupData.worlds?.[worldName]?.permissions ?? []);
    return this._mergePermissionSets(accumulated, current);
  }

  _collectPermissionSet(...sources) {
    const allowed = new Set();
    const denied = new Set();
    for (const list of sources) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (typeof item !== "string" || !item.trim()) continue;
        const clean = item.trim();
        if (clean.startsWith("-")) {
          const perm = normalizeName(clean.slice(1));
          denied.add(perm);
          allowed.delete(perm);
        } else {
          const perm = normalizeName(clean);
          allowed.add(perm);
          denied.delete(perm);
        }
      }
    }
    return { allowed, denied };
  }

  _mergePermissionSets(base, override) {
    const allowed = new Set(base.allowed);
    const denied = new Set(base.denied);
    for (const item of override.denied) {
      denied.add(item);
      allowed.delete(item);
    }
    for (const item of override.allowed) {
      allowed.add(item);
      denied.delete(item);
    }
    return { allowed, denied };
  }

  _resolvePlayerGroupFromPurePerms(playerName, worldName) {
    if (!playerName) return "Guest";
    if (!this.purePermsCache) {
      console.log(`[PureChat][PurePermsLookup] purePermsCache is null -> fallback 'Guest'`);
      return "Guest";
    }
    try {
      const data = this.purePermsCache;
      const users = data.users || {};
      
      const userKey = Object.keys(users).find((k) => k.toLowerCase() === String(playerName).toLowerCase());
      const userData = userKey ? users[userKey] : null;

      const wk = normalizeWorld(worldName);
      const worldGroup = wk && userData?.worlds?.[wk]?.group ? userData.worlds[wk].group : null;
      const mainGroup = userData?.group;

      let defaultGroup = "Guest";
      if (data.groups && typeof data.groups === "object") {
        const defEntry = Object.entries(data.groups).find(([, g]) => g && g.isDefault);
        if (defEntry) defaultGroup = defEntry[0];
      }

      const finalGroup = worldGroup || mainGroup || defaultGroup;
      console.log(`[PureChat][PurePermsLookup] Resolved group for player '${playerName}': '${finalGroup}' (worldGroup: ${worldGroup}, mainGroup: ${mainGroup}, defaultGroup: ${defaultGroup})`);
      return finalGroup;
    } catch (err) {
      console.warn(`[PureChat][PurePermsLookup] Error reading purePermsCache: ${err?.message}`);
      return "Guest";
    }
  }

  resolvePlayerContext(player, message) {
    const worldName = player?.dimension?.id ?? "overworld";
    const playerName = player?.name ?? "Unknown";

    const groupName = this._resolvePlayerGroupFromPurePerms(playerName, worldName);

    const state = this._getState();
    const groupKey = this._resolveGroupKey(groupName, state.groups) ?? groupName;
    
    let groupData = state.groups[groupKey];
    if (!groupData) {
      console.log(`[PureChat][Context] Group '${groupKey}' not found in PureChat config. Creating dynamic format.`);
      groupData = {
        chat: `&3&l{prefix}&e[${groupKey}]&f&r {display_name} &7> {msg}`,
        nametag: `&3&l{prefix}&e[${groupKey}]&f&r {display_name}`,
        worlds: {},
      };
    }

    const worldKey = normalizeWorld(worldName);
    const worldOverride = state.enableMultiworldChat ? asObject(groupData.worlds?.[worldKey], null) : null;
    const playerData = asObject(state.players?.[playerName], {});
    const prefix = String(playerData.prefix ?? "");
    const suffix = String(playerData.suffix ?? "");
    const faction = resolveFactionContext(player);

    const chatTemplate = String(worldOverride?.chat ?? groupData.chat ?? PURECHAT_DEFAULTS.groups.Guest.chat);
    const nametagTemplate = String(worldOverride?.nametag ?? groupData.nametag ?? PURECHAT_DEFAULTS.groups.Guest.nametag);

    const placeholders = {
      display_name: playerName,
      nametag: player?.nameTag || playerName,
      msg: String(message ?? ""),
      prefix,
      suffix,
      group: groupKey,
      group_name: groupKey,
      world: worldName ?? "",
      fac_name: faction.fac_name ?? "",
      fac_rank: faction.fac_rank ?? "",
    };

    console.log(`[PureChat][ContextResolved] Player '${playerName}' | Group '${groupKey}' | World '${worldName}'`);
    console.log(`[PureChat][Templates] ChatTemplate: "${chatTemplate}" | NametagTemplate: "${nametagTemplate}"`);
    console.log(`[PureChat][Placeholders] ${JSON.stringify(placeholders)}`);

    return {
      groupName: groupKey,
      worldName,
      chatTemplate,
      nametagTemplate,
      placeholders,
    };
  }

  getGroupOverview(groupName, worldName = null) {
    const state = this._getState();
    const key = this._resolveGroupKey(groupName, state.groups);
    if (!key) throw new Error(`Group '${groupName}' not found.`);
    const g = state.groups[key];
    const wk = normalizeWorld(worldName);
    const ov = asObject(g.worlds?.[wk], {});
    return {
      group: key,
      chat: worldName ? String(ov.chat ?? g.chat ?? "") : String(g.chat ?? ""),
      nametag: worldName ? String(ov.nametag ?? g.nametag ?? "") : String(g.nametag ?? ""),
      world: worldName ?? null,
    };
  }

  _resolveGroupKey(groupName, groups) {
    const n = normalizeName(groupName);
    return Object.keys(groups ?? {}).find((k) => normalizeName(k) === n) ?? null;
  }

  _applyExternalPlaceholders(text, player) {
    return text;
  }

  _getState() {
    if (this._state) return this._state;
    try {
      const raw = world.getDynamicProperty(STORAGE_KEY);
      const state = raw ? (typeof raw === "string" ? JSON.parse(raw) : asObject(raw, {})) : {};
      this._ensureDefaults(state);
      this._state = state;
    } catch (_) {
      this._state = {};
      this._ensureDefaults(this._state);
    }
    return this._state;
  }

  _saveState(state) {
    this._state = state;
    try {
      world.setDynamicProperty(STORAGE_KEY, JSON.stringify(state));
      PMMPCoreClient.set(STORAGE_KEY, state);
    } catch (_) {}
  }

  _ensureDefaults(state) {
    state.meta = asObject(state.meta, {});
    state.meta.schemaVersion = Number(state.meta.schemaVersion ?? PURECHAT_SCHEMA_VERSION);
    state.enableMultiworldChat = !!(state.enableMultiworldChat ?? PURECHAT_DEFAULTS.enableMultiworldChat);
    state.groups = asObject(state.groups, {});
    state.players = asObject(state.players, {});
    for (const [groupName, defaults] of Object.entries(PURECHAT_DEFAULTS.groups)) {
      const target = asObject(state.groups[groupName], {});
      target.chat = String(target.chat ?? defaults.chat);
      target.nametag = String(target.nametag ?? defaults.nametag);
      target.worlds = asObject(target.worlds, {});
      state.groups[groupName] = target;
    }
  }
}
