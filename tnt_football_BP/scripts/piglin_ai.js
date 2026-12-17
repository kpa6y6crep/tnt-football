import { system } from "@minecraft/server";
import { kickCooldowns, ballTrails, lastTouchBy, lastTouchEntityId, lastShotType, getHeldItemId, matchConfig, say } from "./game_1.js";
import { baroBalls } from "./game_2.js";
import { stadiumData } from "./stadium.js";
import { aiDebugLines, getMobInfo as getVindInfo } from "./vindicator_ai.js";
import { tryStealBall, isStunned, gkIds, ballOwner, isSkillBanned } from "./tackle.js";
import { runGoalkeeperAI, gkHeldBall } from "./gk_ai.js";
import { playFieldSound, trampleGrassAt, startDashTrack } from "./sound_utils.js";

const pigRoles = new Map(), pigEquipped = new Set(), pigDashCd = new Map();
const pmShieldReady = new Map(), pmLastChargeTick = new Map(), pigPassLock = new Map(), pigTurnDir = new Map();
export const pigPrevRoleBeforeGk = new Map();
export const pigPassRequest = { playerId: null, untilTick: 0 };
let nextPigNum = 1, pigCelebrateUntil = 0, pigScorerId = null, pigCelebrateSpot = null;

export function resetPiglinNumbers() {
    pigRoles.clear(); pigEquipped.clear(); pigPrevRoleBeforeGk.clear();
    pmShieldReady.clear(); pmLastChargeTick.clear(); pigPassLock.clear(); pigTurnDir.clear();
    nextPigNum = 1;
}

export function startPiglinCelebration(dim, scorerId, usePause) {
    const pigs = dim.getEntities({ type: "minecraft:piglin" }).filter(p => p.isValid());
    if (pigs.length === 0) return;
    pigCelebrateUntil = system.currentTick + (usePause ? 160 : 80);
    pigScorerId = scorerId; pigPassLock.clear();
    const c = stadiumData.center;
    const scorer = pigs.find(p => p.id === scorerId) || pigs.find(p => !gkIds.has(p.id));
    pigCelebrateSpot = scorer ? { x: scorer.location.x, y: c?.y || scorer.location.y, z: scorer.location.z } : (c ? { x: c.x + 10, y: c.y, z: c.z } : null);
    if (!usePause && c) teleportPiglinsHome(dim, pigs, c);
}

function teleportPiglinsHome(dim, pigs, c) {
    let idx = 0;
    const hx = stadiumData.halfX || 50, hz = stadiumData.halfZ || 25;
    for (const p of pigs) {
        const info = getPigInfo(p);
        try {
            if (info.role === "GK" && stadiumData.redGoal) {
                p.teleport({ x: stadiumData.redGoal.x - 2.2, y: c.y, z: stadiumData.redGoal.z });
            } else {
                const row = Math.floor(idx / 2), side = (idx % 2 === 0) ? 1 : -1;
                const tx = Math.min(c.x + hx - 8, Math.max(c.x + 6, c.x + 8 + row * 8));
                const tz = Math.max(c.z - hz + 5, Math.min(c.z + hz - 5, c.z + side * (5 + row * 4)));
                p.teleport({ x: tx, y: c.y, z: tz });
                idx++;
            }
        } catch (e) {}
    }
}

export function setPiglinRole(mob, newRole) {
    const cur = getPigInfo(mob);
    const base = newRole === "FIN" ? `Завершающий #${cur.num}` : newRole === "PM" ? `Плеймейкер #${cur.num}` : newRole === "DEF" ? `Защитник #${cur.num}` : `Вратарь #${cur.num}`;
    pigRoles.set(mob.id, { num: cur.num, role: newRole, base });
    pigEquipped.delete(mob.id);
    if (newRole === "GK") gkIds.add(mob.id); else gkIds.delete(mob.id);
}

export function getPigInfo(pig) {
    if (!pigRoles.has(pig.id)) {
        const num = nextPigNum++;
        const mod = (num - 1) % 3;
        const role = mod === 0 ? "FIN" : mod === 1 ? "PM" : "DEF";
        const base = role === "FIN" ? `Завершающий #${num}` : role === "PM" ? `Плеймейкер #${num}` : `Защитник #${num}`;
        pigRoles.set(pig.id, { num, role, base });
    }
    const data = pigRoles.get(pig.id);
    const isGk = gkIds.has(pig.id) || getHeldItemId(pig) === "minecraft:shield";
    const role = isGk ? "GK" : data.role;

    if (!pigEquipped.has(pig.id)) {
        pigEquipped.add(pig.id);
        try {
            if (role === "GK") {
                pig.runCommand("replaceitem entity @s slot.armor.head 0 air");
                pig.runCommand("replaceitem entity @s slot.weapon.mainhand 0 shield 1");
            } else if (role === "FIN") { pig.runCommand("replaceitem entity @s slot.armor.head 0 golden_helmet 1"); pig.runCommand("replaceitem entity @s slot.weapon.mainhand 0 blaze_rod 1"); }
            else if (role === "PM") { pig.runCommand("replaceitem entity @s slot.armor.head 0 diamond_helmet 1"); pig.runCommand("replaceitem entity @s slot.weapon.mainhand 0 amethyst_shard 1"); }
            else if (role === "DEF") { pig.runCommand("replaceitem entity @s slot.armor.head 0 iron_helmet 1"); pig.runCommand("replaceitem entity @s slot.weapon.mainhand 0 stick 1"); }
        } catch (e) {}
    }
    return { num: data.num, role, base: isGk ? `Вратарь #${data.num}` : data.base };
}

function pigPassTo(dim, passer, ball, target, label) {
    const now = system.currentTick;
    kickCooldowns.set(ball.id, now);
    const isPl = target.typeId === "minecraft:player";
    const px = target.location.x - ball.location.x, pz = target.location.z - ball.location.z, pd = Math.hypot(px, pz) || 1;
    const power = Math.min(2.15, Math.max(1.0, pd * 0.088));
    if (!isPl) pigPassLock.set(ball.id, { receiverId: target.id, untilTick: now + 50 });
    lastShotType.set(ball.id, "Разрезным пасом");
    try {
        ball.clearVelocity();
        ball.applyImpulse({ x: (px / pd) * power, y: 0.24, z: (pz / pd) * power });
        ballTrails.set(ball.id, { particle: "minecraft:villager_happy", spinX: 0, spinZ: 0, ticksLeft: 24 });
        playFieldSound(dim, "mob.irongolem.hit", ball.location, { pitch: 1.4, volume: 0.9 });
        say(label);
    } catch (e) {}
}
export function runPiglinAI(dim, tnts, blueGoalBlocks, hasMV) {
    const pigs = dim.getEntities({ type: "minecraft:piglin" }).filter(p => p.isValid());
    if (pigs.length === 0) return;

    const c = stadiumData.center, now = system.currentTick, hx = stadiumData.halfX || 50, hz = stadiumData.halfZ || 25;
    if (c) {
        for (const p of pigs) {
            if (Math.abs(p.location.x - c.x) > hx + 1 || Math.abs(p.location.z - c.z) > hz + 1 || p.location.y < c.y - 3) {
                try { p.teleport({ x: c.x + 12, y: c.y, z: c.z }); } catch (e) {}
            }
        }
    }

    if (pigCelebrateUntil > now) {
        for (const p of pigs) {
            if (now % 6 === 0) try { dim.spawnParticle(p.id === pigScorerId ? "minecraft:totem_particle" : "minecraft:heart_particle", { x: p.location.x, y: p.location.y + 2.0, z: p.location.z }); } catch (e) {}
            if (now % 25 === 0 && Math.random() > 0.4) playFieldSound(dim, "mob.piglin.celebrate", p.location, { pitch: 1.05, volume: 1.3 });
            if (pigCelebrateSpot && 0.08 > Math.abs(p.getVelocity().y)) {
                const tx = pigCelebrateSpot.x - p.location.x, tz = pigCelebrateSpot.z - p.location.z, td = Math.hypot(tx, tz) || 1;
                if (td > 2.2) try { p.setRotation({ x: 0, y: Math.atan2(-tx, tz) * (180 / Math.PI) }); p.applyImpulse({ x: (tx / td) * 0.18, y: 0.02, z: (tz / td) * 0.18 }); } catch (e) {}
            }
        }
        if (now === pigCelebrateUntil - 1 && c) teleportPiglinsHome(dim, pigs, c);
        return;
    }

    const ball = tnts.find(t => t.isValid());
    if (!ball) return;
    const targetGoal = stadiumData.blueGoal, ownGoal = stadiumData.redGoal;
    const gks = pigs.filter(p => getPigInfo(p).role === "GK"), fieldPigs = pigs.filter(p => getPigInfo(p).role !== "GK");
    for (const gk of gks) runGoalkeeperAI(dim, gk, ball, stadiumData.redGoal, false, getPigInfo(gk).base);
    if (fieldPigs.length === 0) return;

    for (const bId of gkHeldBall.values()) if (bId === ball.id) return;

    const finishers = fieldPigs.filter(p => getPigInfo(p).role === "FIN");
    const playmakers = fieldPigs.filter(p => getPigInfo(p).role === "PM");
    const defenders = fieldPigs.filter(p => getPigInfo(p).role === "DEF");
    const mainPm = playmakers[0] || null;

    for (const m of [...playmakers, ...defenders]) {
        if (!pmShieldReady.get(m.id) && now - (pmLastChargeTick.get(m.id) || 0) >= 160) {
            pmShieldReady.set(m.id, true); pmLastChargeTick.set(m.id, now);
        }
    }

    const lock = pigPassLock.get(ball.id);
    const activeLock = lock && lock.untilTick > now ? lock : null;
    const curOwner = ballOwner.get(ball.id);
    const pigHasBall = curOwner && curOwner.team === "PIGLIN";

    let chaser = activeLock ? fieldPigs.find(p => p.id === activeLock.receiverId) : null;
    if (!chaser) {
        let bestScore = 999;
        for (const p of fieldPigs) {
            if (isStunned(p.id)) continue;
            const info = getPigInfo(p), d = Math.hypot(ball.location.x - p.location.x, ball.location.z - p.location.z);
            const bonus = (info.role === "PM" && !pigHasBall) ? -4.0 : (info.role === "DEF" && ball.location.x > (c?.x || 0)) ? -3.0 : 0;
            if (bestScore > d + bonus) { bestScore = d + bonus; chaser = p; }
        }
    }

    for (const p of fieldPigs) {
        if (isStunned(p.id)) continue;
        const info = getPigInfo(p), dx = ball.location.x - p.location.x, dz = ball.location.z - p.location.z, dBall = Math.hypot(dx, dz) || 1;
        const dyBall = Math.abs(ball.location.y - p.location.y);
        const tag = info.role === "FIN" ? "§c[ЗАВЕРШАЮЩИЙ]" : info.role === "PM" ? `§b[ПЛЕЙМЕЙКЕР${pmShieldReady.get(p.id) ? "✦" : ""}]` : `§7[ЗАЩИТНИК${pmShieldReady.get(p.id) ? "✦" : ""}]`;
        p.nameTag = `${tag} §6${info.base}`;

        if ((info.role === "PM" || info.role === "DEF") && !isSkillBanned(p.id, "dribble_block") && pmShieldReady.get(p.id) && 2.6 > dBall) {
            const threat = dim.getEntities({ type: "minecraft:vindicator", location: p.location, maxDistance: 2.8 }).find(v => !gkIds.has(v.id));
            if (threat && getVindInfo(threat).role !== "DEF") {
                pmShieldReady.set(p.id, false); pmLastChargeTick.set(p.id, now);
                trampleGrassAt(dim, p.location);
                const dirX = targetGoal ? (targetGoal.x - ball.location.x) / (Math.hypot(targetGoal.x - ball.location.x, targetGoal.z - ball.location.z) || 1) : -1;
                try {
                    ball.clearVelocity(); ball.applyImpulse({ x: dirX * 0.65, y: 0.64, z: (Math.random() - 0.5) * 0.35 });
                    p.applyImpulse({ x: dirX * 0.75, y: 0.2, z: 0 });
                    dim.spawnParticle("minecraft:endrod", { x: p.location.x, y: p.location.y + 1.2, z: p.location.z });
                    say(`§b${info.base} §eперекинул врага короткой Радугой!`);
                } catch (e) {}
                continue;
            }
        }
        if (chaser && p.id === chaser.id && targetGoal) {
            try { p.setRotation({ x: 0, y: Math.atan2(-dx, dz) * (180 / Math.PI) }); } catch (e) {}
            if (2.2 > dBall && 2.2 > dyBall) {
                const inSpeed = Math.hypot(ball.getVelocity().x, ball.getVelocity().z);
                if (inSpeed > 0.95 && !activeLock && Math.random() > 0.35) {
                    try { ball.clearVelocity(); playFieldSound(dim, "item.shield.block", ball.location, { pitch: 1.2, volume: 0.9 }); dim.spawnParticle("minecraft:totem_particle", { x: ball.location.x, y: ball.location.y + 0.5, z: ball.location.z }); } catch (e) {}
                    continue;
                }

                const isDef = info.role === "DEF";
                if (!tryStealBall(dim, ball, p, "PIGLIN", `§6${info.base}`, isDef)) continue;
                pigPassLock.delete(ball.id);
                lastTouchBy.set(ball.id, `§6${info.base}`); lastTouchEntityId.set(ball.id, p.id);

                if (ownGoal && 14 > Math.hypot(ownGoal.x - p.location.x, ownGoal.z - p.location.z)) {
                    try { ball.clearVelocity(); ball.applyImpulse({ x: -2.0, y: 0.42, z: (Math.random() - 0.5) * 0.6 }); } catch (e) {}
                    continue;
                }

                if (matchConfig.playerTeam === "RED" && pigPassRequest.untilTick > now && pigPassRequest.playerId) {
                    const reqPl = dim.getPlayers().find(pl => pl.id === pigPassRequest.playerId);
                    if (reqPl) {
                        pigPassRequest.untilTick = 0;
                        pigPassTo(dim, p, ball, reqPl, `§6${info.base} §eотдал пас игроку §e${reqPl.name}§e!`);
                        continue;
                    }
                }

                const goalDist = Math.hypot(targetGoal.x - p.location.x, targetGoal.z - p.location.z);
                const bestFin = finishers.filter(f => f.id !== p.id).sort((a, b) => Math.hypot(a.location.x - p.location.x, a.location.z - p.location.z) - Math.hypot(b.location.x - p.location.x, b.location.z - p.location.z))[0];

                if (info.role === "DEF") {
                    const target = mainPm || bestFin;
                    if (target && target.id !== p.id && goalDist > 36) {
                        pigPassTo(dim, p, ball, target, `§7${info.base} §aпасует вперёд -> §6${getPigInfo(target).base}`);
                    } else {
                        try { ball.clearVelocity(); ball.applyImpulse({ x: -0.45, y: 0.08, z: (Math.random() - 0.5) * 0.4 }); p.applyImpulse({ x: -0.2, y: 0.02, z: 0 }); } catch (e) {}
                    }
                } else if (info.role === "PM") {
                    if (34 >= goalDist && (bestFin || matchConfig.playerTeam === "RED")) {
                        const passTarget = (matchConfig.playerTeam === "RED" && dim.getPlayers()[0]) || bestFin;
                        if (passTarget) {
                            const tName = passTarget.typeId === "minecraft:player" ? `§e${passTarget.name}` : `§c${getPigInfo(passTarget).base}`;
                            pigPassTo(dim, p, ball, passTarget, `§b${info.base} §eвывел на удар -> ${tName}!`);
                            continue;
                        }
                    }

                    const closeVind = dim.getEntities({ type: "minecraft:vindicator", location: p.location, maxDistance: 4.5 });
                    if (closeVind.length > 0) {
                        const turnState = pigTurnDir.get(p.id) || { dir: 1, nextTick: 0 };
                        if (now >= turnState.nextTick) {
                            turnState.dir = -turnState.dir;
                            turnState.nextTick = now + 22;
                            pigTurnDir.set(p.id, turnState);
                            try {
                                p.addEffect("speed", 25, { amplifier: 0, showParticles: false });
                                for (const v of closeVind) v.addEffect("slowness", 25, { amplifier: 0, showParticles: false });
                            } catch (e) {}
                        }
                        try {
                            ball.clearVelocity();
                            ball.applyImpulse({ x: -0.28, y: 0.06, z: turnState.dir * 0.38 });
                            p.applyImpulse({ x: -0.16, y: 0.02, z: turnState.dir * 0.22 });
                        } catch (e) {}
                    } else {
                        const dirX = (targetGoal.x - ball.location.x) / (goalDist || 1), dirZ = (targetGoal.z - ball.location.z) / (goalDist || 1);
                        try { ball.clearVelocity(); ball.applyImpulse({ x: dirX * 0.55, y: 0.07, z: dirZ * 0.55 }); p.applyImpulse({ x: dirX * 0.21, y: 0.02, z: dirZ * 0.21 }); } catch (e) {}
                    }
                } else if (info.role === "FIN") {
                    const shotRange = stadiumData.isLarge ? 35 : 30;
                    if (shotRange >= goalDist) {
                        if (8 > now - (kickCooldowns.get(ball.id) || 0)) continue;
                        kickCooldowns.set(ball.id, now);
                        const r = Math.random();
                        const aimSpan = 10 > goalDist ? 2.0 : 8.0;
                        try {
                            ball.clearVelocity();
                            if (0.35 > r && !isSkillBanned(p.id, "ram_shot")) {
                                const aimZ = targetGoal.z + (Math.random() - 0.5) * aimSpan, gx = targetGoal.x - ball.location.x, gz = aimZ - ball.location.z, gd = Math.hypot(gx, gz) || 1;
                                ball.applyImpulse({ x: (gx / gd) * 1.95, y: 0.36, z: (gz / gd) * 1.95 });
                                baroBalls.set(ball.id, { untilTick: now + 32, shooterId: p.id });
                                ballTrails.set(ball.id, { particle: "minecraft:dragon_breath_trail", spinX: 0, spinZ: 0, ticksLeft: 30 });
                                lastShotType.set(ball.id, "Таранным ударом");
                                playFieldSound(dim, "random.explode", ball.location, { pitch: 1.5, volume: 0.8 });
                            } else if (0.70 > r && !isSkillBanned(p.id, "curve_shot")) {
                                const curveLeft = Math.random() > 0.5, aimZ = targetGoal.z + (curveLeft ? 4.2 : -4.2);
                                const gx = targetGoal.x - ball.location.x, gz = aimZ - ball.location.z, gd = Math.hypot(gx, gz) || 1;
                                const dxG = gx / gd, dzG = gz / gd;
                                ball.applyImpulse({ x: dxG * 1.55, y: 0.30, z: dzG * 1.55 });
                                ballTrails.set(ball.id, { particle: "minecraft:soul_fire_flame", spinX: curveLeft ? dzG * 0.048 : -dzG * 0.048, spinZ: curveLeft ? -dxG * 0.048 : dxG * 0.048, ticksLeft: 28 });
                                lastShotType.set(ball.id, curveLeft ? "Кручёным влево" : "Кручёным вправо");
                            } else if (!isSkillBanned(p.id, "power_shot")) {
                                const aimZ = targetGoal.z + (Math.random() - 0.5) * aimSpan, gx = targetGoal.x - ball.location.x, gz = aimZ - ball.location.z, gd = Math.hypot(gx, gz) || 1;
                                ball.applyImpulse({ x: (gx / gd) * 2.65, y: 0.16, z: (gz / gd) * 2.65 });
                                ballTrails.set(ball.id, { particle: "minecraft:flame_particle", spinX: 0, spinZ: 0, ticksLeft: 26 });
                                lastShotType.set(ball.id, "Прямым пушечным ударом");
                            } else {
                                const gx = targetGoal.x - ball.location.x, gz = targetGoal.z - ball.location.z, gd = Math.hypot(gx, gz) || 1;
                                ball.applyImpulse({ x: (gx / gd) * 1.2, y: 0.22, z: (gz / gd) * 1.2 });
                                lastShotType.set(ball.id, "Обычным ударом");
                            }
                        } catch (e) {}
                    } else {
                        const dirX = (targetGoal.x - ball.location.x) / (goalDist || 1), dirZ = (targetGoal.z - ball.location.z) / (goalDist || 1);
                        try { ball.clearVelocity(); ball.applyImpulse({ x: dirX * 0.42, y: 0.06, z: dirZ * 0.42 }); p.applyImpulse({ x: dirX * 0.16, y: 0.02, z: dirZ * 0.16 }); } catch (e) {}
                    }
                }
            } else if (0.08 > Math.abs(p.getVelocity().y)) {
                if (!isSkillBanned(p.id, "dash") && dBall > 4.0 && 14 > dBall && now - (pigDashCd.get(p.id) || -300) > 300) {
                    pigDashCd.set(p.id, now);
                    startDashTrack(p, 12);
                    try { p.applyImpulse({ x: (dx / dBall) * 0.95, y: 0.25, z: (dz / dBall) * 0.95 }); } catch (e) {}
                }
                try { p.applyImpulse({ x: (dx / dBall) * 0.21, y: 0.02, z: (dz / dBall) * 0.21 }); } catch (e) {}
            }
        } else if (targetGoal) {
            const sameRoleList = fieldPigs.filter(m => getPigInfo(m).role === info.role);
            const roleIdx = sameRoleList.findIndex(m => m.id === p.id);
            const laneOffset = sameRoleList.length > 1 ? ((roleIdx % 2 === 0 ? -1 : 1) * 9) : ((c && (mainPm?.location.z || ball.location.z) > c.z) ? -8 : 8);

            let tx = p.location.x, tz = p.location.z;
            if (info.role === "FIN") {
                const refX = mainPm ? mainPm.location.x : ball.location.x;
                tx = Math.max(targetGoal.x + 10, refX - 15);
                tz = (c?.z || 0) + laneOffset;
            } else if (info.role === "PM") {
                tx = ball.location.x - 4;
                tz = ball.location.z + laneOffset;
            } else {
                tx = (stadiumData.redGoal ? stadiumData.redGoal.x - 16 : ball.location.x + 12);
                tz = (ball.location.z * 0.5 + targetGoal.z * 0.5) + (sameRoleList.length > 1 ? laneOffset * 0.6 : 0);
            }
            if (hasMV) aiDebugLines.push({ from: p.location, to: { x: tx, y: p.location.y, z: tz }, particle: "minecraft:villager_happy" });
            const vx = tx - p.location.x, vz = tz - p.location.z, vd = Math.hypot(vx, vz) || 1;
            if (vd > 2.2 && 0.08 > Math.abs(p.getVelocity().y)) {
                try { p.setRotation({ x: 0, y: Math.atan2(-vx, vz) * (180 / Math.PI) }); p.applyImpulse({ x: (vx / vd) * 0.18, y: 0.02, z: (vz / vd) * 0.18 }); } catch (e) {}
            }
        }
    }
}
