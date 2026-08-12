import { world, system } from "@minecraft/server";
import { PMMPCoreClient } from "./PMMPCoreClient.js";
import { registerPureChatCommands } from "./commands.js";
import { PURECHAT_PERMISSIONS, PURECHAT_PLUGIN_NAME } from "./config.js";
import { PureChatService } from "./service.js";

console.log("[PureChat] Loading Standalone PureChat External Addon...");

const service = new PureChatService();
let ready = false;

const runtime = {
  setPrefix: (playerName, prefix) => service.setPrefix(playerName, prefix),
  setSuffix: (playerName, suffix) => service.setSuffix(playerName, suffix),
  setGroupFormat: (groupName, worldName, format) =>
    service.setGroupFormat(groupName, worldName, format),
  setGroupNametag: (groupName, worldName, format) =>
    service.setGroupNametag(groupName, worldName, format),
  applyNametag: (player) => service.applyNametag(player),
  formatChatForPlayer: (player, message) =>
    service.formatChatForPlayer(player, message),
};

// Registramos los comandos en la fase de precarga startup
try {
  system.beforeEvents.startup.subscribe((event) => {
    try {
      registerPureChatCommands(event, service);
    } catch (_) {}
  });
} catch (_) {}

// Escuchamos el evento de chat para formatear en tiempo real
if (world.beforeEvents && world.beforeEvents.chatSend) {
  console.log(
    "[PureChat] world.beforeEvents.chatSend API AVAILABLE. Chat interception enabled.",
  );
  world.beforeEvents.chatSend.subscribe((event) => {
    try {
      if (!ready) {
        console.log(
          "[PureChat][chatSend] Chat event received but PureChat service is not ready yet.",
        );
        return;
      }
      const player = event.sender;
      if (!player) return;
      console.log(
        `[PureChat][chatSend] Intercepted chat message from '${player.name}': "${event.message}"`,
      );
      if (!service.hasPermissionNode(player, PURECHAT_PERMISSIONS.use)) {
        console.log(
          `[PureChat][chatSend] Player '${player.name}' missing permission '${PURECHAT_PERMISSIONS.use}'. Passing through.`,
        );
        return;
      }
      const line = service.formatChatForPlayer(player, event.message);
      event.cancel = true;
      world.sendMessage(line);
      console.log(
        `[PureChat][chatSend] Cancelled vanilla chat & broadcasted formatted line: "${line}"`,
      );
    } catch (error) {
      console.warn(
        `[PureChat][chatSend] Pipeline error: ${error?.message ?? "unknown error"}`,
      );
    }
  });
} else {
  console.warn(
    "[PureChat] CRITICAL WARNING: world.beforeEvents.chatSend is NOT available. " +
      "PureChat requires the 'Beta APIs' (Beta Scripting) option enabled in world experiments to intercept chat.",
  );
}

// Escuchamos la aparición de jugadores para actualizar nametags
if (world.afterEvents && world.afterEvents.playerSpawn) {
  world.afterEvents.playerSpawn.subscribe((event) => {
    if (!ready) return;
    system.run(() => {
      try {
        console.log(
          `[PureChat][playerSpawn] Player '${event.player?.name}' spawned. Updating nametag...`,
        );
        service.applyNametag(event.player);
      } catch (error) {
        console.warn(
          `[PureChat][playerSpawn] NameTag update error: ${error?.message ?? "unknown error"}`,
        );
      }
    });
  });
}

// Al cargar el mundo, realizamos el Handshake con PMMPCore e inicializamos el servicio
world.afterEvents.worldLoad.subscribe(() => {
  PMMPCoreClient.register({
    name: PURECHAT_PLUGIN_NAME,
    version: "1.1.0",
    author: "PMMPCore Team",
    description: "Standalone PureChat Formatting Plugin for PMMPCore",
    depend: ["PMMPCore", "PurePerms"],
    softdepend: ["PlaceholderAPI"],
  }).then((res) => {
    if (res?.success) {
      console.log(`[PureChat] SUCCESSFUL CONNECTION to PMMPCore v${res.coreVersion}`);
      service.initialize();
      ready = true;
      PMMPCoreClient.emitEvent("purechat.ready", {
        provider: PURECHAT_PLUGIN_NAME,
      });
      console.log("[PureChat] Service ready.");
    } else {
      console.error(
        `[PureChat] ERROR: Failed to connect to PMMPCore (${res?.error ?? "Disconnected"}). Plugin disabled.`,
      );
    }
  });
});

export { service, runtime };
