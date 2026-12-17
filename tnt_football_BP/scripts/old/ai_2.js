import { system } from "@minecraft/server";
import { kickCooldowns, ballTrails, lastTouchBy, lastTouchEntityId, say } from "./game_1.js";
import { baroBalls } from "./game_2.js";
import { getMobInfo, findGoalTarget } from "./ai_1.js";

export const passTargets = new Map();
const mobDashCooldowns = new Map();

export function tryMobDash(mob, dirX, dirZ, labelText) {
    const now = system.currentTick;
    if (300 > now - (mobDashCooldowns.get(mob.id) || -300)) return;
    mobDashCooldowns.set(mob.id, now);
    try {
        mob.applyImpulse({ x: dirX * 0.95, y: 0.25, z: dirZ * 0.95 });
        mob.dimension.spawnParticle("minecraft:cloud_particle", { x: mob.location.x, y: mob.location.y + 0.5, z: mob.location.z });
        mob.dimension.playSound("mob.enderdragon.flap", mob.location, { pitch: 1.5, volume: 0.8 });
        if (labelText) say(`§9${getMobInfo(mob).base} §f${labelText}`);
    } catch (e) {}
}

export function mobKickBall(mob, tnt, fieldMobs, goalBlocks, isDirectShot, role) {
    const now = system.currentTick;
    if (!isDirectShot && 8 > now - (kickCooldowns.get(tnt.id) || 0)) return;
    kickCooldowns.set(tnt.id, now);
    const myName = `§9${getMobInfo(mob).base}`;
    lastTouchBy.set(tnt.id, myName); lastTouchEntityId.set(tnt.id, mob.id);
    const goal = findGoalTarget(mob.dimension, tnt.location, goalBlocks);
    let dirX, dirZ, power = 1.5, lift = 0.35, trailPart = "minecraft:flame_particle", spinX = 0, spinZ = 0, boom = false;

    if (goal) {
        const myGoalDist = Math.hypot(goal.x - mob.location.x, goal.z - mob.location.z);
        let bestMate = null, bestMateDist = myGoalDist - 3.0;
        if (role !== "FWD" && !isDirectShot && myGoalDist > 14) {
            for (const mate of fieldMobs) {
                if (!mate.isValid() || mate.id === mob.id) continue;
                const dToBall = Math.hypot(mate.location.x - tnt.location.x, mate.location.z - tnt.location.z);
                if (dToBall > 50 || 4 > dToBall) continue;
                const mateGoalDist = Math.hypot(goal.x - mate.location.x, goal.z - mate.location.z);
                if (bestMateDist > mateGoalDist) { bestMateDist = mateGoalDist; bestMate = mate; }
            }
        }
        if (bestMate) {
            const mateName = `§9${getMobInfo(bestMate).base}`;
            const px = bestMate.location.x - tnt.location.x, pz = bestMate.location.z - tnt.location.z, pDist = Math.hypot(px, pz) || 1;
            dirX = px / pDist; dirZ = pz / pDist; power = Math.min(2.0, Math.max(0.9, pDist * 0.085));
            lift = role === "DEF" ? 0.45 : 0.18; trailPart = "minecraft:villager_happy";
            passTargets.set(tnt.id, { receiverId: bestMate.id, passerId: mob.id, untilTick: now + 60 });
            say(`${myName} §aотдал пас -> ${mateName}§a!`);
        } else {
            passTargets.delete(tnt.id);
            const gx = goal.x - tnt.location.x, gz = goal.z - tnt.location.z, gDist = Math.hypot(gx, gz) || 1;
            const spread = (Math.random() - 0.5) * 0.14;
            dirX = (gx / gDist) + spread; dirZ = (gz / gDist) - spread;
            const r = Math.random();
            if (isDirectShot) { power = 2.35; lift = 0.22; trailPart = "minecraft:villager_happy"; boom = true; say(`${myName} §a§lбьёт С ЛЁТА!`); }
            else if (role === "FWD" || 0.35 > r) { power = 2.4; lift = 0.22; trailPart = "minecraft:dragon_breath_trail"; boom = true; baroBalls.set(tnt.id, { untilTick: now + 32, shooterId: mob.id }); say(`${myName} §5§lнаносит ТАРАННЫЙ УДАР!`); }
            else if (0.60 > r) { power = 1.65; lift = 0.58; trailPart = "minecraft:endrod"; say(`${myName} §bбьёт СВЕЧОЙ!`); }
            else if (0.80 > r) { power = 1.45; lift = 0.30; trailPart = "minecraft:soul_fire_flame"; spinX = dirZ * 0.048; spinZ = -dirX * 0.048; say(`${myName} §dзакручивает ВЛЕВО!`); }
            else { power = 1.45; lift = 0.30; trailPart = "minecraft:soul_fire_flame"; spinX = -dirZ * 0.048; spinZ = dirX * 0.048; say(`${myName} §3закручивает ВПРАВО!`); }
        }
    } else {
        const dx = tnt.location.x - mob.location.x, dz = tnt.location.z - mob.location.z, dist = Math.hypot(dx, dz) || 1;
        dirX = dx / dist; dirZ = dz / dist; say(`${myName} §7выбивает мяч!`);
    }
    ballTrails.set(tnt.id, { particle: trailPart, spinX, spinZ, ticksLeft: 28 });
    try {
        mob.setRotation({ x: 0, y: Math.atan2(-dirX, dirZ) * (180 / Math.PI) });
        tnt.clearVelocity(); tnt.applyImpulse({ x: dirX * power, y: lift, z: dirZ * power });
        if (boom) { mob.dimension.spawnParticle("minecraft:large_explosion", { x: tnt.location.x, y: tnt.location.y + 0.5, z: tnt.location.z }); mob.dimension.playSound("random.explode", tnt.location, { pitch: 1.6, volume: 0.7 }); }
        else mob.dimension.playSound("mob.irongolem.hit", tnt.location, { pitch: 1.4, volume: 1.0 });
        mob.dimension.playSound("mob.vindicator.ambient", mob.location, { pitch: 1.1, volume: 1.0 });
    } catch (e) {}
}
