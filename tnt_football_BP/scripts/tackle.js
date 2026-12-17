import { world, system } from "@minecraft/server";
import { say } from "./game_1.js";
import { playFieldSound, trampleGrassAt } from "./sound_utils.js";

export const ballOwner = new Map();
export const tackleStun = new Map();
export const gkIds = new Set();
export const tikiTakaBalls = new Map();
export const protectedBallUntil = new Map(); // ballId -> tick (иммунитет от отбора 0.2с после Радуги или Лапки)

// Система запретов умений для Компаратора
export const globalBannedSkills = new Set();
export const entityBannedSkills = new Map(); // entityId -> Set<skillKey>

export function isSkillBanned(entityId, skillKey) {
    if (globalBannedSkills.has(skillKey)) return true;
    const s = entityBannedSkills.get(entityId);
    return s ? s.has(skillKey) : false;
}

export function isStunned(entityId) {
    return (tackleStun.get(entityId) || 0) > system.currentTick;
}

export function setOwner(tnt, entity, team, name) {
    ballOwner.set(tnt.id, { id: entity.id, team, name });
}

export function tryStealBall(dim, tnt, challenger, chalTeam, chalName, isDashing) {
    if (isStunned(challenger.id)) return false;

    const prev = ballOwner.get(tnt.id);
    if ((protectedBallUntil.get(tnt.id) || 0) > system.currentTick && prev && prev.id !== challenger.id) {
        return false;
    }

    const tt = tikiTakaBalls.get(tnt.id);
    if (tt && tt.untilTick > system.currentTick && chalTeam !== "VINDICATOR") {
        return false;
    }

    if (!prev || prev.id === challenger.id || prev.team === chalTeam) {
        setOwner(tnt, challenger, chalTeam, chalName);
        return true;
    }

    const stealChance = isDashing ? 0.92 : 0.55;
    if (Math.random() > stealChance) {
        tackleStun.set(challenger.id, system.currentTick + 18);
        trampleGrassAt(dim, challenger.location);
        return false;
    }

    tackleStun.set(prev.id, system.currentTick + 24);
    trampleGrassAt(dim, challenger.location);
    setOwner(tnt, challenger, chalTeam, chalName);

    try {
        const oldOwner = world.getEntity(prev.id);
        if (oldOwner && oldOwner.isValid()) {
            const dx = oldOwner.location.x - challenger.location.x;
            const dz = oldOwner.location.z - challenger.location.z;
            const d = Math.hypot(dx, dz) || 1;
            if (oldOwner.typeId === "minecraft:player") {
                oldOwner.applyKnockback(dx / d, dz / d, 1.3, 0.35);
                oldOwner.onScreenDisplay.setActionBar(`§cУ вас отобрал мяч: ${chalName}§c!`);
            } else {
                oldOwner.applyImpulse({ x: (dx / d) * 0.95, y: 0.35, z: (dz / d) * 0.95 });
            }
        }
        dim.spawnParticle("minecraft:crit_hit_emitter", { x: tnt.location.x, y: tnt.location.y + 0.6, z: tnt.location.z });
        playFieldSound(dim, "item.shield.block", tnt.location, { pitch: 1.4, volume: 1.1 });
        say(`§e[ОТБОР] ${chalName} §fвыбил мяч у ${prev.name}§f!`);
    } catch (e) {}

    return true;
}
