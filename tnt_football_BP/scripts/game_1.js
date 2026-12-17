import { world, system } from "@minecraft/server";
import { runVindicatorAI, startGoalCelebration, aiDebugLines } from "./vindicator_ai.js";
import { runPiglinAI, startPiglinCelebration } from "./piglin_ai.js";
import { runGolemAI, startGolemCelebration } from "./golem_ai.js";
import { stadiumData } from "./stadium.js";
import { baroBalls, boostBalls, rainbowBalls, noBounceBalls, floorBounceBalls, updateBallPhysics } from "./game_2.js";
import { setOwner, ballOwner, tikiTakaBalls, protectedBallUntil, isSkillBanned } from "./tackle.js";
import { gkHeldBall } from "./gk_ai.js";
import { playFieldSound, updateGrassRestore } from "./sound_utils.js";

const RED_GOAL = ["minecraft:red_concrete", "minecraft:red_concrete_powder"];
const BLUE_GOAL = ["minecraft:blue_concrete", "minecraft:blue_concrete_powder"];

export const score = { red: 0, blue: 0 };
export const chatState = { enabled: false, lastMsgTick: 0 };
export const matchConfig = {
    celebratePause: true,
    celebrateEndTick: 0,
    playerTeam: "NONE" // "NONE" | "BLUE" | "RED"
};

export const kickCooldowns = new Map(), lastVelocities = new Map(), ballTrails = new Map(), ballTimers = new Map(), superBounceTimers = new Map();
export const lastTouchBy = new Map(), lastTouchEntityId = new Map(), lastShotType = new Map();
export const sideFeintCooldowns = new Map(), rainbowCooldowns = new Map(), sugarDashActiveUntil = new Map();

export function say(msg) {
    if (!chatState.enabled) return;
    const now = system.currentTick;
    if (30 > now - chatState.lastMsgTick) return;
    chatState.lastMsgTick = now;
    world.sendMessage(msg);
}

export function spawnBall(player) {
    const v = player.getViewDirection(), l = player.location;
    try {
        player.dimension.runCommand(`summon tnt ${(l.x + v.x * 2.2).toFixed(2)} ${(l.y + 1).toFixed(2)} ${(l.z + v.z * 2.2).toFixed(2)}`);
        player.onScreenDisplay.setActionBar("§aМяч на поле!");
    } catch (e) {}
}

export function getHeldItemId(player) {
    try {
        const inv = player.getComponent("minecraft:inventory")?.container;
        if (!inv) return "air";
        const slot = player.selectedSlot !== undefined ? player.selectedSlot : player.selectedSlotIndex;
        return inv.getItem(slot)?.typeId || "air";
    } catch (e) { return "air"; }
}

function isBallInAir(dim, tnt) {
    try { const b = dim.getBlock({ x: Math.floor(tnt.location.x), y: Math.floor(tnt.location.y - 0.35), z: Math.floor(tnt.location.z) }); return b && b.isAir; } catch (e) { return false; }
}
export function kickBall(player, tnt) {
    for (const bId of gkHeldBall.values()) if (bId === tnt.id) return;
    const now = system.currentTick, heldId = getHeldItemId(player), inAir = isBallInAir(player.dimension, tnt);

    const prev = ballOwner.get(tnt.id);
    if ((protectedBallUntil.get(tnt.id) || 0) > now && prev && prev.id !== player.id) return;

    const cd = heldId === "minecraft:lead" ? 2 : ((inAir || heldId === "minecraft:blaze_powder") ? 4 : 8);
    if (cd > now - (kickCooldowns.get(tnt.id) || 0)) return;

    // Финт Радуга (Огненный стержень) с КД 10 сек (200 тиков) и 0.2с иммунитета
    if (heldId === "minecraft:blaze_rod") {
        if (isSkillBanned(player.id, "blaze_rod")) { player.onScreenDisplay.setActionBar("§cУмение заблокировано!"); return; }
        const left = (rainbowCooldowns.get(player.id) || 0) - now;
        if (left > 0) { player.onScreenDisplay.setActionBar(`§cРадуга: ${(left / 20).toFixed(1)}с`); return; }
        rainbowCooldowns.set(player.id, now + 200);
        kickCooldowns.set(tnt.id, now);

        const teamTag = matchConfig.playerTeam === "BLUE" ? "VINDICATOR" : matchConfig.playerTeam === "RED" ? "PIGLIN" : "PLAYER";
        setOwner(tnt, player, teamTag, `§e${player.name}`);
        lastTouchBy.set(tnt.id, `§e${player.name}`); lastTouchEntityId.set(tnt.id, player.id);
        lastShotType.set(tnt.id, "Финтом Радуга");
        protectedBallUntil.set(tnt.id, now + 4); // 0.2 сек иммунитета к перехвату

        const view = player.getViewDirection(), len = Math.hypot(view.x, view.z) || 1;
        const vx = view.x / len, vz = view.z / len;
        try {
            tnt.clearVelocity();
            tnt.applyImpulse({ x: -vx * 0.30, y: 0.12, z: -vz * 0.30 });
            rainbowBalls.set(tnt.id, { triggerTick: now + 4, vx, vz, dropTick: now + 11 });
            ballTrails.set(tnt.id, { particle: "minecraft:endrod", spinX: 0, spinZ: 0, ticksLeft: 20 });
            playFieldSound(player.dimension, "mob.enderdragon.flap", tnt.location, { pitch: 1.6, volume: 0.9 });
            player.onScreenDisplay.setActionBar("§b§lФИНТ РАДУГА!");
        } catch (e) {}
        return;
    }

    kickCooldowns.set(tnt.id, now);
    const teamTag = matchConfig.playerTeam === "BLUE" ? "VINDICATOR" : matchConfig.playerTeam === "RED" ? "PIGLIN" : "PLAYER";
    setOwner(tnt, player, teamTag, `§e${player.name}`);
    lastTouchBy.set(tnt.id, `§e${player.name}`); lastTouchEntityId.set(tnt.id, player.id);

    const view = player.getViewDirection(), len = Math.hypot(view.x, view.z) || 1;
    let vx = view.x / len, vz = view.z / len;

    if (heldId === "minecraft:shield") {
        try {
            tnt.clearVelocity();
            tnt.teleport({ x: tnt.location.x, y: Math.floor(tnt.location.y) + 0.1, z: tnt.location.z });
            [ballTrails, baroBalls, boostBalls, rainbowBalls, noBounceBalls, floorBounceBalls].forEach(m => m.delete(tnt.id));
            playFieldSound(player.dimension, "item.shield.block", tnt.location, { pitch: 1.0, volume: 1.2 });
            player.dimension.spawnParticle("minecraft:totem_particle", { x: tnt.location.x, y: tnt.location.y + 0.5, z: tnt.location.z });
            player.onScreenDisplay.setActionBar("§e§lМЯЧ ПОГАШЕН ЩИТОМ!");
        } catch (e) {}
        return;
    }

    if (heldId === "minecraft:lead") {
        try { tnt.clearVelocity(); tnt.applyImpulse({ x: vx * 0.45, y: 0.08, z: vz * 0.45 }); player.onScreenDisplay.setActionBar("§2Дриблинг"); } catch (e) {}
        return;
    }

    const curVel = tnt.getVelocity(), incomingSpeed = Math.hypot(curVel.x, curVel.z);
    let inaccuracy = 0;
    if (incomingSpeed > 0.65 && heldId !== "minecraft:blaze_powder") {
        inaccuracy = (Math.random() - 0.5) * 0.42;
        const cos = Math.cos(inaccuracy), sin = Math.sin(inaccuracy);
        const nx = vx * cos - vz * sin, nz = vx * sin + vz * cos;
        vx = nx; vz = nz;
    }

    let power = 0.9, lift = 0.2, title = "§7Обычный пас", shotName = "Обычным пасом", particle = "minecraft:note_particle", spinX = 0, spinY = 0, spinZ = 0, ticks = 14, boom = false;
    if (heldId === "minecraft:blaze_powder" || (inAir && heldId === "air")) {
        power = 2.15; lift = 0.28; title = "§a§lТОП-СПИН!"; shotName = "Топ-спином"; particle = "minecraft:villager_happy"; ticks = 28; boom = true;
        spinY = -0.065; // Сильное вращение вниз
        floorBounceBalls.set(tnt.id, now + 45);
    } else if (heldId === "minecraft:coal") {
        power = 1.95; lift = 0.36; title = "§5§lТАРАННЫЙ УДАР!"; shotName = "Таранным ударом"; particle = "minecraft:dragon_breath_trail"; ticks = 32; boom = true;
        baroBalls.set(tnt.id, { untilTick: now + 32, shooterId: player.id });
    } else if (heldId === "minecraft:stick") {
        power = 2.65; lift = 0.14; title = "§c§lПРЯМОЙ ПУШЕЧНЫЙ УДАР!"; shotName = "Прямым пушечным ударом"; particle = "minecraft:flame_particle"; ticks = 28; boom = true;
    } else if (heldId === "minecraft:amethyst_shard") {
        power = 1.35; lift = 0.30; title = "§d§lКРУЧЁНЫЙ ВЛЕВО!"; shotName = "Кручёным влево"; particle = "minecraft:soul_fire_flame"; ticks = 25; spinX = vz * 0.048; spinZ = -vx * 0.048;
    } else if (heldId === "minecraft:echo_shard") {
        power = 1.35; lift = 0.30; title = "§3§lКРУЧЁНЫЙ ВПРАВО!"; shotName = "Кручёным вправо"; particle = "minecraft:soul_fire_flame"; ticks = 25; spinX = -vz * 0.048; spinZ = vx * 0.048;
    } else if (heldId === "minecraft:slime_ball") {
        power = 1.50; lift = 0.45; title = "§a§lНЕПРЕДСКАЗУЕМЫЙ ОТСКОК!"; shotName = "Прыгающим ударом"; particle = "minecraft:villager_happy"; ticks = 35;
        superBounceTimers.set(tnt.id, now + 120);
    }

    lastShotType.set(tnt.id, shotName);
    ballTrails.set(tnt.id, { particle, spinX, spinY, spinZ, ticksLeft: ticks });
    try { tnt.clearVelocity(); tnt.applyImpulse({ x: vx * power, y: Math.max(view.y * power + lift, lift), z: vz * power }); } catch (e) {}
    if (boom) { try { player.dimension.spawnParticle("minecraft:large_explosion", { x: tnt.location.x, y: tnt.location.y + 0.5, z: tnt.location.z }); playFieldSound(player.dimension, "random.explode", tnt.location, { pitch: 1.6, volume: 0.8 }); } catch (e) {} }
    else playFieldSound(player.dimension, "mob.irongolem.hit", tnt.location, { pitch: 1.5, volume: 1.0 });
    player.onScreenDisplay.setActionBar(inaccuracy !== 0 ? `${title} §c(С лёту без приёма!)` : title);
}

export function triggerGoal(dim, tnt, loc, teamScored) {
    if (teamScored === "RED") score.red++; else score.blue++;
    const scorer = lastTouchBy.get(tnt.id) || "§fНеизвестный";
    const shotInfo = lastShotType.get(tnt.id) ? ` §7(${lastShotType.get(tnt.id)})` : "";
    const scorerId = lastTouchEntityId.get(tnt.id);

    world.sendMessage(`§lГОООЛ! §7Забил: ${scorer}${shotInfo} §7в ворота ${teamScored === "RED" ? "§cКРАСНЫЕ" : "§9СИНИЕ"}§7! Счёт: §c${score.red} §7: §9${score.blue}`);

    const delayTicks = matchConfig.celebratePause ? 160 : 80;
    if (matchConfig.celebratePause) matchConfig.celebrateEndTick = system.currentTick + 160;

    startGoalCelebration(dim, teamScored === "RED" ? scorerId : null, matchConfig.celebratePause);
    startPiglinCelebration(dim, teamScored === "BLUE" ? scorerId : null, matchConfig.celebratePause);
    startGolemCelebration(dim, matchConfig.celebratePause);

    [lastTouchBy, lastTouchEntityId, lastShotType, baroBalls, boostBalls, rainbowBalls, noBounceBalls, floorBounceBalls, ballOwner, tikiTakaBalls, protectedBallUntil].forEach(m => m.delete(tnt.id));
    for (const dx of [0, 1.2, -1.2]) try { dim.runCommand(`summon fireworks_rocket ${(loc.x + dx).toFixed(1)} ${(loc.y + 1.6).toFixed(1)} ${loc.z.toFixed(1)}`); } catch (e) {}
    tnt.triggerEvent("tnt:instant_explode");

    if (stadiumData.center) {
        system.runTimeout(() => {
            try { dim.runCommand(`summon tnt ${stadiumData.center.x} ${stadiumData.center.y} ${stadiumData.center.z}`); } catch (e) {}
        }, delayTicks);
    }
}

export function runFieldLoop(dim, players, metavisionSet) {
    updateGrassRestore();
    const tnts = dim.getEntities({ type: "minecraft:tnt" }), hasMV = metavisionSet.size > 0;
    runGolemAI(dim, tnts, hasMV);
    runVindicatorAI(dim, tnts, RED_GOAL, hasMV);
    runPiglinAI(dim, tnts, BLUE_GOAL, hasMV);
    updateBallPhysics(dim, tnts, players, metavisionSet, aiDebugLines, RED_GOAL, BLUE_GOAL);
}
