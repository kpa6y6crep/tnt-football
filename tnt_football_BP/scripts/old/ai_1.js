import { system } from "@minecraft/server";
import { getHeldItemId, kickCooldowns } from "./game_1.js";
import { stadiumData } from "./stadium.js";
import { mobKickBall, passTargets, tryMobDash } from "./ai_2.js";
import { tryStealBall, isStunned, gkIds, ballOwner } from "./tackle.js";
import { runGoalkeeperAI } from "./gk_ai.js";

const mobNumbers = new Map();
export const aiDebugLines = [];
let nextNumber = 1, celebrateUntilTick = 0, goalScorerId = null;

export function resetVindicatorNumbers() {
    mobNumbers.clear();
    nextNumber = 1;
}

export function startGoalCelebration(dim, scorerId) {
    celebrateUntilTick = system.currentTick + 80; goalScorerId = scorerId; passTargets.clear();
    const c = stadiumData.center;
    let idx = 0;
    for (const v of dim.getEntities({ type: "minecraft:vindicator" }).filter(v => v.isValid())) {
        const info = getMobInfo(v);
        try {
            dim.playSound("mob.vindicator.celebrate", v.location, { pitch: 1.1, volume: 1.5 });
            if (c) {
                if (info.role === "GK" && stadiumData.blueGoal) {
                    v.teleport({ x: stadiumData.blueGoal.x + 2.2, y: c.y, z: stadiumData.blueGoal.z });
                } else {
                    const row = idx % 3, side = (idx % 2 === 0) ? 1 : -1;
                    const tx = Math.max(c.x - 42, Math.min(c.x - 8, c.x - 10 - row * 8));
                    const tz = Math.max(c.z - 20, Math.min(c.z + 20, c.z + side * (6 + row * 4)));
                    v.teleport({ x: tx, y: c.y, z: tz });
                    idx++;
                }
            }
        } catch (e) {}
    }
}

export function getMobInfo(mob) {
    if (!mobNumbers.has(mob.id)) mobNumbers.set(mob.id, { num: nextNumber++, base: `Поборник #${nextNumber - 1}` });
    const data = mobNumbers.get(mob.id), held = getHeldItemId(mob);
    let role = "MID";
    if (gkIds.has(mob.id) || held === "minecraft:shield") role = "GK";
    else if (data.num % 4 === 2) role = "DEF";
    else if (data.num % 4 === 1) role = "FWD";
    return { num: data.num, base: role === "GK" ? `Вратарь #${data.num}` : data.base, role };
}

export function findGoalTarget(dim, origin, goalBlocks) {
    if (stadiumData.redGoal) return stadiumData.redGoal;
    let best = null, minDist = 60;
    const ox = Math.floor(origin.x), oy = Math.floor(origin.y), oz = Math.floor(origin.z);
    for (let x = -56; 56 >= x; x += 4) for (let z = -56; 56 >= z; z += 4) for (let y = -3; 6 >= y; y += 2) {
        try {
            const b = dim.getBlock({ x: ox + x, y: oy + y, z: oz + z });
            if (b && goalBlocks.includes(b.typeId)) { const d = Math.hypot(x, y, z); if (minDist > d) { minDist = d; best = { x: ox + x + 0.5, y: oy + y + 0.5, z: oz + z + 0.5 }; } }
        } catch (e) {}
    }
    return best;
}

export function runVindicatorAI(dim, tnts, goalBlocks, hasMV) {
    aiDebugLines.length = 0;
    const allMobs = dim.getEntities({ type: "minecraft:vindicator" }).filter(v => v.isValid());
    if (allMobs.length === 0) return;

    const c = stadiumData.center;
    if (c) {
        for (const v of allMobs) {
            if (Math.abs(v.location.x - c.x) > 51 || Math.abs(v.location.z - c.z) > 26 || v.location.y < c.y - 3) {
                try { v.teleport({ x: c.x - 12, y: c.y, z: c.z }); } catch (e) {}
            }
        }
    }

    if (celebrateUntilTick > system.currentTick) {
        for (const v of allMobs) {
            const isScorer = v.id === goalScorerId;
            if (system.currentTick % 5 === 0) try { dim.spawnParticle(isScorer ? "minecraft:totem_particle" : "minecraft:villager_happy", { x: v.location.x, y: v.location.y + 2.0, z: v.location.z }); } catch (e) {}
        }
        return;
    }

    const ball = tnts.find(t => t.isValid());
    if (!ball) return;
    const goal = findGoalTarget(dim, ball.location, goalBlocks);
    const gks = allMobs.filter(v => getMobInfo(v).role === "GK"), field = allMobs.filter(v => getMobInfo(v).role !== "GK");
    for (const gk of gks) runGoalkeeperAI(dim, gk, ball, stadiumData.blueGoal, true, getMobInfo(gk).base);
    if (field.length === 0) return;

    const owner = ballOwner.get(ball.id);
    const piglinAttacking = owner && owner.team === "PIGLIN";
    const passInfo = passTargets.get(ball.id), activePass = passInfo && passInfo.untilTick > system.currentTick ? passInfo : null;

    // Сортируем полевых по близости к мячу: при атаке Пиглинов прессингуют сразу 2 ближайших Поборника!
    const sorted = [...field].filter(v => !isStunned(v.id)).sort((a, b) =>
        Math.hypot(ball.location.x - a.location.x, ball.location.z - a.location.z) -
        Math.hypot(ball.location.x - b.location.x, ball.location.z - b.location.z)
    );

    const chaserIds = new Set();
    if (activePass) chaserIds.add(activePass.receiverId);
    else if (sorted.length > 0) {
        chaserIds.add(sorted[0].id);
        if (piglinAttacking && sorted.length > 1) chaserIds.add(sorted[1].id);
    }

    for (const v of field) {
        if (isStunned(v.id)) continue;
        const info = getMobInfo(v), dx = ball.location.x - v.location.x, dz = ball.location.z - v.location.z, dBall = Math.hypot(dx, dz) || 1;
        const dyBall = Math.abs(ball.location.y - v.location.y);
        const roleTag = info.role === "DEF" ? "§9[ЗАЩИТНИК]" : info.role === "FWD" ? "§c[НАПАДАЮЩИЙ]" : "§a[РАСПАСОВЩИК]";
        v.nameTag = hasMV ? `${roleTag} ${info.base}` : `§9${info.base}`;

        if (chaserIds.has(v.id)) {
            const isRec = activePass && v.id === activePass.receiverId;
            const isSecondPresser = piglinAttacking && sorted[1]?.id === v.id;
            // Второй прессингующий перекрывает путь перед мячом, первый идёт прямо в отбор
            const targetX = isSecondPresser ? (ball.location.x - 3.5) : ball.location.x;
            const targetZ = isSecondPresser ? (ball.location.z + (v.location.z > ball.location.z ? 2.5 : -2.5)) : ball.location.z;
            const px = targetX - v.location.x, pz = targetZ - v.location.z, pDist = Math.hypot(px, pz) || 1;

            if (hasMV && goal) aiDebugLines.push({ from: ball.location, to: goal, particle: "minecraft:flame_particle" });
            try { v.setRotation({ x: 0, y: Math.atan2(-dx, dz) * (180 / Math.PI) }); } catch (e) {}
            if ((isRec ? 2.6 : 2.1) > dBall && 2.2 > dyBall) {
                if (!tryStealBall(dim, ball, v, "VINDICATOR", `§9${info.base}`, piglinAttacking || dBall > 1.5)) continue;
                if (isRec) { passTargets.delete(ball.id); kickCooldowns.delete(ball.id); }
                mobKickBall(v, ball, field, goalBlocks, isRec, info.role);
            } else if (0.08 > Math.abs(v.getVelocity().y)) {
                if (dBall > 3.8 && 14 > dBall) tryMobDash(v, px / pDist, pz / pDist, "делает рывок!");
                const speed = piglinAttacking ? 0.22 : (isRec ? 0.22 : 0.19);
                try { v.applyImpulse({ x: (px / pDist) * speed, y: 0.02, z: (pz / pDist) * speed }); } catch (e) {}
            }
        } else if (goal) {
            const side = (info.num % 2 === 0) ? 1 : -1;
            const targetPos = info.role === "DEF" ? { x: (stadiumData.blueGoal ? stadiumData.blueGoal.x + 12 : goal.x - 14), y: v.location.y, z: ball.location.z * 0.6 + goal.z * 0.4 }
                : info.role === "FWD" ? { x: goal.x - 16, y: v.location.y, z: goal.z + side * 6 }
                : { x: (ball.location.x + goal.x) / 2, y: v.location.y, z: goal.z + side * 12 };
            if (hasMV) aiDebugLines.push({ from: ball.location, to: targetPos, particle: "minecraft:villager_happy" });
            const tx = targetPos.x - v.location.x, tz = targetPos.z - v.location.z, tDist = Math.hypot(tx, tz) || 1;
            if (tDist > 2.5 && 0.08 > Math.abs(v.getVelocity().y)) try { v.setRotation({ x: 0, y: Math.atan2(-tx, tz) * (180 / Math.PI) }); v.applyImpulse({ x: (tx / tDist) * 0.17, y: 0.02, z: (tz / tDist) * 0.17 }); } catch (e) {}
            else try { v.setRotation({ x: 0, y: Math.atan2(-dx, dz) * (180 / Math.PI) }); } catch (e) {}
        }
    }
}
