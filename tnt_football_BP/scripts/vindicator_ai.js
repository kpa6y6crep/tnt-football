import { system } from "@minecraft/server";
import { score, getHeldItemId, kickCooldowns, ballTrails, lastTouchBy, lastTouchEntityId, lastShotType, matchConfig, say } from "./game_1.js";
import { baroBalls, floorBounceBalls } from "./game_2.js";
import { stadiumData } from "./stadium.js";
import { tryStealBall, isStunned, gkIds, ballOwner, tikiTakaBalls, isSkillBanned } from "./tackle.js";
import { runGoalkeeperAI, gkHeldBall } from "./gk_ai.js";
import { playFieldSound, startDashTrack } from "./sound_utils.js";

const mobRoles = new Map(), mobEquipped = new Set(), passTargets = new Map(), mobDashCooldowns = new Map();
export const vindPrevRoleBeforeGk = new Map();
export const aiDebugLines = [];
export const vindPassRequest = { playerId: null, untilTick: 0 };
let nextNumber = 1, celebrateUntilTick = 0, goalScorerId = null, celebrateSpot = null, lastTikiTakaTick = -800;

export function resetVindicatorNumbers() {
    mobRoles.clear(); mobEquipped.clear(); passTargets.clear(); vindPrevRoleBeforeGk.clear();
    nextNumber = 1; lastTikiTakaTick = -800;
}

export function startGoalCelebration(dim, scorerId, usePause) {
    const mobs = dim.getEntities({ type: "minecraft:vindicator" }).filter(v => v.isValid());
    if (mobs.length === 0) return;
    celebrateUntilTick = system.currentTick + (usePause ? 160 : 80);
    goalScorerId = scorerId; passTargets.clear();
    const c = stadiumData.center;
    const scorer = mobs.find(v => v.id === scorerId) || mobs.find(v => !gkIds.has(v.id));
    celebrateSpot = scorer ? { x: scorer.location.x, y: c?.y || scorer.location.y, z: scorer.location.z } : (c ? { x: c.x - 10, y: c.y, z: c.z } : null);
    if (!usePause && c) teleportVindicatorsHome(dim, mobs, c);
}

function teleportVindicatorsHome(dim, mobs, c) {
    let idx = 0;
    const hx = stadiumData.halfX || 50, hz = stadiumData.halfZ || 25;
    for (const v of mobs) {
        const info = getMobInfo(v);
        try {
            if (info.role === "GK" && stadiumData.blueGoal) {
                v.teleport({ x: stadiumData.blueGoal.x + 2.2, y: c.y, z: stadiumData.blueGoal.z });
            } else {
                const row = Math.floor(idx / 2), side = (idx % 2 === 0) ? 1 : -1;
                const tx = Math.max(c.x - hx + 8, Math.min(c.x - 6, c.x - 8 - row * 8));
                const tz = Math.max(c.z - hz + 5, Math.min(c.z + hz - 5, c.z + side * (5 + row * 4)));
                v.teleport({ x: tx, y: c.y, z: tz });
                idx++;
            }
        } catch (e) {}
    }
}

export function setVindicatorRole(mob, newRole) {
    const cur = getMobInfo(mob);
    mobRoles.set(mob.id, { num: cur.num, role: newRole, base: `Поборник #${cur.num}` });
    mobEquipped.delete(mob.id);
    if (newRole === "GK") gkIds.add(mob.id); else gkIds.delete(mob.id);
}

export function getMobInfo(mob) {
    if (!mobRoles.has(mob.id)) {
        const num = nextNumber++;
        mobRoles.set(mob.id, { num, role: (num - 1) % 3 === 1 ? "DEF" : "ATK", base: `Поборник #${num}` });
    }
    const data = mobRoles.get(mob.id), held = getHeldItemId(mob);
    const role = (gkIds.has(mob.id) || held === "minecraft:shield") ? "GK" : data.role;
    if (!mobEquipped.has(mob.id)) {
        mobEquipped.add(mob.id);
        try {
            if (role === "GK") {
                mob.runCommand("replaceitem entity @s slot.armor.head 0 air");
                mob.runCommand("replaceitem entity @s slot.weapon.mainhand 0 shield 1");
            } else if (role === "DEF") {
                mob.runCommand("replaceitem entity @s slot.armor.head 0 iron_helmet 1");
                mob.runCommand("replaceitem entity @s slot.weapon.mainhand 0 air");
            } else {
                mob.runCommand("replaceitem entity @s slot.armor.head 0 golden_helmet 1");
                mob.runCommand("replaceitem entity @s slot.weapon.mainhand 0 air");
            }
        } catch (e) {}
    }
    return { num: data.num, base: role === "GK" ? `Вратарь #${data.num}` : data.base, role };
}
function tryMobDash(mob, dirX, dirZ, labelText) {
    if (isSkillBanned(mob.id, "dash")) return;
    const now = system.currentTick;
    if (300 > now - (mobDashCooldowns.get(mob.id) || -300)) return;
    mobDashCooldowns.set(mob.id, now);
    startDashTrack(mob, 12);
    try {
        mob.applyImpulse({ x: dirX * 0.95, y: 0.25, z: dirZ * 0.95 });
        mob.dimension.spawnParticle("minecraft:cloud_particle", { x: mob.location.x, y: mob.location.y + 0.5, z: mob.location.z });
        playFieldSound(mob.dimension, "mob.enderdragon.flap", mob.location, { pitch: 1.5, volume: 0.8 });
        if (labelText) say(`§9${getMobInfo(mob).base} §f${labelText}`);
    } catch (e) {}
}

function mobKickBall(dim, mob, tnt, fieldMobs, isDirectShot, role) {
    const now = system.currentTick;
    if (!isDirectShot && 8 > now - (kickCooldowns.get(tnt.id) || 0)) return;
    kickCooldowns.set(tnt.id, now);
    const myName = `§9${getMobInfo(mob).base}`;
    lastTouchBy.set(tnt.id, myName); lastTouchEntityId.set(tnt.id, mob.id);
    const goal = stadiumData.redGoal, ownGoal = stadiumData.blueGoal, c = stadiumData.center;
    const isNaval = (score.blue - score.red) >= 2;

    if (ownGoal && 14 > Math.hypot(ownGoal.x - mob.location.x, ownGoal.z - mob.location.z)) {
        try { tnt.clearVelocity(); tnt.applyImpulse({ x: 2.0, y: 0.42, z: (Math.random() - 0.5) * 0.6 }); } catch (e) {}
        return;
    }

    if (matchConfig.playerTeam === "BLUE" && vindPassRequest.untilTick > now && vindPassRequest.playerId) {
        const reqPlayer = dim.getPlayers().find(p => p.id === vindPassRequest.playerId);
        if (reqPlayer) {
            vindPassRequest.untilTick = 0;
            const px = reqPlayer.location.x - tnt.location.x, pz = reqPlayer.location.z - tnt.location.z, pd = Math.hypot(px, pz) || 1;
            const pwr = Math.min(2.15, Math.max(1.0, pd * 0.088));
            lastShotType.set(tnt.id, "Пасом игроку");
            try {
                tnt.clearVelocity(); tnt.applyImpulse({ x: (px / pd) * pwr, y: 0.42, z: (pz / pd) * pwr });
                ballTrails.set(tnt.id, { particle: "minecraft:villager_happy", spinX: 0, spinZ: 0, ticksLeft: 25 });
                playFieldSound(dim, "mob.irongolem.hit", tnt.location, { pitch: 1.4, volume: 1.0 });
                say(`${myName} §aвырезал высокий пас на игрока §e${reqPlayer.name}§a!`);
            } catch (e) {}
            return;
        }
    }

    let tt = tikiTakaBalls.get(tnt.id);
    if (!tt && !isSkillBanned(mob.id, "tiki_taka") && c && fieldMobs.length >= 2 && Math.abs(tnt.location.x - c.x) < 18 && now - lastTikiTakaTick > 750) {
        lastTikiTakaTick = now;
        tt = { passesLeft: 3, untilTick: now + 90 };
        tikiTakaBalls.set(tnt.id, tt);
        say(`§b§l[ТИКИ-ТАКА] §9Поборники начали комбинацию в одно касание!`);
    }

    let dirX = 1, dirZ = 0, power = 1.5, lift = 0.35, trailPart = "minecraft:flame_particle", spinX = 0, spinY = 0, spinZ = 0, boom = false, shotLabel = "Ударом";
    if (goal) {
        const myGoalDist = Math.hypot(goal.x - mob.location.x, goal.z - mob.location.z);
        const enemyBlockers = dim.getEntities({ type: "minecraft:piglin", location: mob.location, maxDistance: 5.5 }).length;
        let bestMate = null, bestMateDist = isNaval ? myGoalDist + 2.0 : myGoalDist - 2.0;
        const wantPass = (tt && tt.passesLeft > 0) || (role === "DEF" && myGoalDist > 22) || (enemyBlockers > 0 && myGoalDist > 16);

        if (wantPass && !isDirectShot) {
            for (const mate of fieldMobs) {
                if (!mate.isValid() || mate.id === mob.id) continue;
                const dToBall = Math.hypot(mate.location.x - tnt.location.x, mate.location.z - tnt.location.z);
                if (dToBall > 55 || 4 > dToBall) continue;
                const mateGoalDist = Math.hypot(goal.x - mate.location.x, goal.z - mate.location.z);
                if ((tt && tt.passesLeft > 0) || bestMateDist > mateGoalDist) { bestMateDist = mateGoalDist; bestMate = mate; }
            }
            if (!tt && matchConfig.playerTeam === "BLUE") {
                for (const pl of dim.getPlayers()) {
                    const dPl = Math.hypot(pl.location.x - tnt.location.x, pl.location.z - tnt.location.z);
                    const plGoalDist = Math.hypot(goal.x - pl.location.x, goal.z - pl.location.z);
                    if (45 > dPl && dPl > 5 && bestMateDist > plGoalDist) { bestMate = pl; bestMateDist = plGoalDist; }
                }
            }
        }

        if (bestMate) {
            const isPl = bestMate.typeId === "minecraft:player";
            const mateName = isPl ? `§e${bestMate.name}` : `§9${getMobInfo(bestMate).base}`;
            const px = bestMate.location.x - tnt.location.x, pz = bestMate.location.z - tnt.location.z, pDist = Math.hypot(px, pz) || 1;
            dirX = px / pDist; dirZ = pz / pDist;
            if (tt && tt.passesLeft > 0) {
                const step = 4 - tt.passesLeft;
                tt.passesLeft--; tt.untilTick = now + 45;
                power = Math.min(2.15, Math.max(1.25, pDist * 0.095)); lift = 0.24; trailPart = "minecraft:endrod"; shotLabel = `Тики-Такой (${step}/3)`;
                if (!isPl) passTargets.set(tnt.id, { receiverId: bestMate.id, passerId: mob.id, untilTick: now + 50, tikiStep: step });
                playFieldSound(dim, "note.pling", tnt.location, { pitch: 1.0 + step * 0.25, volume: 1.2 });
                say(`§b[ТИКИ-ТАКА ${step}/3] ${myName} §f-> ${mateName}`);
            } else {
                power = Math.min(2.05, Math.max(0.95, pDist * 0.088)); lift = 0.46; trailPart = "minecraft:villager_happy"; shotLabel = "Высоким пасом";
                if (!isPl) passTargets.set(tnt.id, { receiverId: bestMate.id, passerId: mob.id, untilTick: now + 60 });
                say(`${myName} §aвырезал высокий пас -> ${mateName}§a!`);
            }
        } else {
            passTargets.delete(tnt.id); tikiTakaBalls.delete(tnt.id);
            const r = Math.random();
            if (isDirectShot && !isSkillBanned(mob.id, "top_spin")) {
                const aimZ = goal.z + (Math.random() - 0.5) * 8.0, gx = goal.x - tnt.location.x, gz = aimZ - tnt.location.z, gd = Math.hypot(gx, gz) || 1;
                dirX = gx / gd; dirZ = gz / gd; power = 2.15; lift = 0.28; spinY = -0.065; trailPart = "minecraft:villager_happy"; boom = true; shotLabel = "Топ-спином";
                floorBounceBalls.set(tnt.id, now + 45);
            } else if (0.35 > r && !isSkillBanned(mob.id, "ram_shot")) {
                const aimZ = goal.z + (Math.random() - 0.5) * 8.0, gx = goal.x - tnt.location.x, gz = aimZ - tnt.location.z, gd = Math.hypot(gx, gz) || 1;
                dirX = gx / gd; dirZ = gz / gd; power = 1.95; lift = 0.36; trailPart = "minecraft:dragon_breath_trail"; boom = true; shotLabel = "Таранным ударом";
                baroBalls.set(tnt.id, { untilTick: now + 32, shooterId: mob.id });
            } else if (0.68 > r && !isSkillBanned(mob.id, "power_shot")) {
                const aimZ = goal.z + (Math.random() - 0.5) * 8.5, gx = goal.x - tnt.location.x, gz = aimZ - tnt.location.z, gd = Math.hypot(gx, gz) || 1;
                dirX = gx / gd; dirZ = gz / gd; power = 2.65; lift = 0.16; trailPart = "minecraft:flame_particle"; boom = true; shotLabel = "Прямым пушечным ударом";
            } else if (!isSkillBanned(mob.id, "curve_shot")) {
                const curveLeft = Math.random() > 0.5, aimZ = goal.z + (curveLeft ? 4.2 : -4.2);
                const gx = goal.x - tnt.location.x, gz = aimZ - tnt.location.z, gd = Math.hypot(gx, gz) || 1;
                dirX = gx / gd; dirZ = gz / gd; power = 1.55; lift = 0.30; trailPart = "minecraft:soul_fire_flame";
                spinX = curveLeft ? dirZ * 0.048 : -dirZ * 0.048; spinZ = curveLeft ? -dirX * 0.048 : dirX * 0.048;
                shotLabel = curveLeft ? "Кручёным влево" : "Кручёным вправо";
            } else {
                const gx = goal.x - tnt.location.x, gz = goal.z - tnt.location.z, gd = Math.hypot(gx, gz) || 1;
                dirX = gx / gd; dirZ = gz / gd; power = 1.2; lift = 0.22; shotLabel = "Обычным ударом";
            }
        }
    }
    lastShotType.set(tnt.id, shotLabel);
    ballTrails.set(tnt.id, { particle: trailPart, spinX, spinY, spinZ, ticksLeft: 28 });
    try {
        mob.setRotation({ x: 0, y: Math.atan2(-dirX, dirZ) * (180 / Math.PI) });
        tnt.clearVelocity(); tnt.applyImpulse({ x: dirX * power, y: lift, z: dirZ * power });
        if (boom) { dim.spawnParticle("minecraft:large_explosion", { x: tnt.location.x, y: tnt.location.y + 0.5, z: tnt.location.z }); playFieldSound(dim, "random.explode", tnt.location, { pitch: 1.6, volume: 0.7 }); }
        else playFieldSound(dim, "mob.irongolem.hit", tnt.location, { pitch: 1.4, volume: 1.0 });
    } catch (e) {}
}
export function runVindicatorAI(dim, tnts, goalBlocks, hasMV) {
    aiDebugLines.length = 0;
    const allMobs = dim.getEntities({ type: "minecraft:vindicator" }).filter(v => v.isValid());
    if (allMobs.length === 0) return;

    const c = stadiumData.center, now = system.currentTick, hx = stadiumData.halfX || 50, hz = stadiumData.halfZ || 25;
    if (c) {
        for (const v of allMobs) {
            if (Math.abs(v.location.x - c.x) > hx + 1 || Math.abs(v.location.z - c.z) > hz + 1 || v.location.y < c.y - 3) {
                try { v.teleport({ x: c.x - 12, y: c.y, z: c.z }); } catch (e) {}
            }
        }
    }

    if (celebrateUntilTick > now) {
        for (const v of allMobs) {
            if (now % 6 === 0) try { dim.spawnParticle(v.id === goalScorerId ? "minecraft:totem_particle" : "minecraft:villager_happy", { x: v.location.x, y: v.location.y + 2.0, z: v.location.z }); } catch (e) {}
            if (now % 25 === 0 && Math.random() > 0.4) playFieldSound(dim, "mob.vindicator.celebrate", v.location, { pitch: 1.15, volume: 1.3 });
            if (celebrateSpot && 0.08 > Math.abs(v.getVelocity().y)) {
                const tx = celebrateSpot.x - v.location.x, tz = celebrateSpot.z - v.location.z, td = Math.hypot(tx, tz) || 1;
                if (td > 2.2) try { v.setRotation({ x: 0, y: Math.atan2(-tx, tz) * (180 / Math.PI) }); v.applyImpulse({ x: (tx / td) * 0.18, y: 0.02, z: (tz / td) * 0.18 }); } catch (e) {}
            }
        }
        if (now === celebrateUntilTick - 1 && c) teleportVindicatorsHome(dim, allMobs, c);
        return;
    }

    const ball = tnts.find(t => t.isValid());
    if (!ball) return;
    const goal = stadiumData.redGoal;
    const gks = allMobs.filter(v => getMobInfo(v).role === "GK"), field = allMobs.filter(v => getMobInfo(v).role !== "GK");
    for (const gk of gks) runGoalkeeperAI(dim, gk, ball, stadiumData.blueGoal, true, getMobInfo(gk).base);
    if (field.length === 0) return;

    for (const bId of gkHeldBall.values()) if (bId === ball.id) return;

    const owner = ballOwner.get(ball.id);
    const piglinAttacking = owner && owner.team === "PIGLIN";
    const passInfo = passTargets.get(ball.id), activePass = passInfo && passInfo.untilTick > now ? passInfo : null;
    const isNaval = (score.blue - score.red) >= 2;

    const sorted = [...field].filter(v => !isStunned(v.id)).sort((a, b) =>
        Math.hypot(ball.location.x - a.location.x, ball.location.z - a.location.z) - Math.hypot(ball.location.x - b.location.x, ball.location.z - b.location.z)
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
        const isTikiRec = activePass && activePass.tikiStep && v.id === activePass.receiverId;
        const roleTag = isTikiRec ? `§b[ТИКИ-ТАКА ${activePass.tikiStep}/3]` : (info.role === "DEF" ? (isNaval ? "§c[НАВАЛ]" : "§9[ЗАЩИТНИК]") : "§6[АТАКУЮЩИЙ]");
        v.nameTag = `${roleTag} §9${info.base}`;

        if (chaserIds.has(v.id)) {
            const isRec = activePass && v.id === activePass.receiverId;
            const isSecondPresser = piglinAttacking && sorted[1]?.id === v.id;
            const targetX = isSecondPresser ? (ball.location.x - 3.5) : ball.location.x;
            const targetZ = isSecondPresser ? (ball.location.z + (v.location.z > ball.location.z ? 2.5 : -2.5)) : ball.location.z;
            const px = targetX - v.location.x, pz = targetZ - v.location.z, pDist = Math.hypot(px, pz) || 1;

            if (hasMV && goal) aiDebugLines.push({ from: ball.location, to: goal, particle: "minecraft:flame_particle" });
            try { v.setRotation({ x: 0, y: Math.atan2(-dx, dz) * (180 / Math.PI) }); } catch (e) {}

            if ((isRec ? 2.6 : 2.1) > dBall && 2.2 > dyBall) {
                const inSpeed = Math.hypot(ball.getVelocity().x, ball.getVelocity().z);
                if (inSpeed > 0.95 && !isTikiRec && !isRec && Math.random() > 0.35) {
                    try { ball.clearVelocity(); playFieldSound(dim, "item.shield.block", ball.location, { pitch: 1.2, volume: 0.9 }); dim.spawnParticle("minecraft:totem_particle", { x: ball.location.x, y: ball.location.y + 0.5, z: ball.location.z }); } catch (e) {}
                    continue;
                }
                if (!tryStealBall(dim, ball, v, "VINDICATOR", `§9${info.base}`, piglinAttacking || dBall > 1.5)) continue;
                if (isRec) { passTargets.delete(ball.id); kickCooldowns.delete(ball.id); }
                mobKickBall(dim, v, ball, field, isRec, info.role);
            } else if (0.08 > Math.abs(v.getVelocity().y)) {
                if (dBall > 3.8 && 14 > dBall) tryMobDash(v, px / pDist, pz / pDist, "делает рывок!");
                const speed = piglinAttacking ? 0.22 : (isRec ? 0.23 : 0.19);
                try { v.applyImpulse({ x: (px / pDist) * speed, y: 0.02, z: (pz / pDist) * speed }); } catch (e) {}
            }
        } else if (goal) {
            const side = (info.num % 2 === 0) ? 1 : -1;
            const targetPos = (info.role === "DEF" && !isNaval)
                ? { x: (stadiumData.blueGoal ? stadiumData.blueGoal.x + 14 : goal.x - 14), y: v.location.y, z: ball.location.z * 0.6 + goal.z * 0.4 }
                : { x: Math.min(goal.x - 12, Math.max(ball.location.x + 10, goal.x - 22)), y: v.location.y, z: goal.z + side * (8 + (info.num % 3) * 4) };
            if (hasMV) aiDebugLines.push({ from: ball.location, to: targetPos, particle: "minecraft:villager_happy" });
            const tx = targetPos.x - v.location.x, tz = targetPos.z - v.location.z, tDist = Math.hypot(tx, tz) || 1;
            if (tDist > 2.5 && 0.08 > Math.abs(v.getVelocity().y)) try { v.setRotation({ x: 0, y: Math.atan2(-tx, tz) * (180 / Math.PI) }); v.applyImpulse({ x: (tx / tDist) * 0.18, y: 0.02, z: (tz / tDist) * 0.18 }); } catch (e) {}
            else try { v.setRotation({ x: 0, y: Math.atan2(-dx, dz) * (180 / Math.PI) }); } catch (e) {}
        }
    }
}
