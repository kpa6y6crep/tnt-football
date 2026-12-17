import { system } from "@minecraft/server";
import { kickCooldowns, ballTrails, lastTouchBy, lastTouchEntityId, lastShotType, matchConfig, say } from "./game_1.js";
import { baroBalls } from "./game_2.js";
import { stadiumData } from "./stadium.js";
import { setOwner, isStunned, tackleStun, gkIds, tikiTakaBalls, isSkillBanned } from "./tackle.js";
import { gkHeldBall } from "./gk_ai.js";
import { playFieldSound, trampleGrassAt, startDashTrack } from "./sound_utils.js";

export const golemTeams = new Map();
export const golemPassRequest = { playerId: null, untilTick: 0 };
const golemShieldReady = new Map(), golemLastCharge = new Map();
const golemBulldozerCd = new Map(), golemDashCd = new Map(), golemGlobalDashLock = new Map();

export function resetGolems() {
    golemTeams.clear(); golemShieldReady.clear(); golemLastCharge.clear();
    golemBulldozerCd.clear(); golemDashCd.clear(); golemGlobalDashLock.clear();
}

export function getGolemTeam(golem) {
    if (!golemTeams.has(golem.id)) {
        const cx = stadiumData.center?.x || 0;
        golemTeams.set(golem.id, golem.location.x <= cx ? "BLUE" : "RED");
    }
    return golemTeams.get(golem.id);
}

export function startGolemCelebration(dim, usePause) {
    const golems = dim.getEntities({ type: "minecraft:iron_golem" }).filter(g => g.isValid());
    if (golems.length === 0) return;
    const c = stadiumData.center, hx = stadiumData.halfX || 50;
    const delay = usePause ? 159 : 1;
    system.runTimeout(() => {
        if (!c) return;
        for (const g of golems) {
            if (!g.isValid()) continue;
            const isBlue = getGolemTeam(g) === "BLUE";
            try { g.teleport({ x: c.x + (isBlue ? -Math.min(18, hx - 10) : Math.min(18, hx - 10)), y: c.y, z: c.z }); } catch (e) {}
        }
    }, delay);
}
export function runGolemAI(dim, tnts, hasMV) {
    const golems = dim.getEntities({ type: "minecraft:iron_golem" }).filter(g => g.isValid());
    if (golems.length === 0) return;

    const now = system.currentTick, c = stadiumData.center;
    const hx = stadiumData.halfX || 50, hz = stadiumData.halfZ || 25;

    for (const g of golems) {
        const team = getGolemTeam(g), isBlue = team === "BLUE";
        const targetGoal = isBlue ? stadiumData.redGoal : stadiumData.blueGoal;
        const ownGoal = isBlue ? stadiumData.blueGoal : stadiumData.redGoal;

        if (c && (Math.abs(g.location.x - c.x) > hx + 1 || Math.abs(g.location.z - c.z) > hz + 1 || g.location.y < c.y - 3)) {
            try { g.teleport({ x: c.x + (isBlue ? -15 : 15), y: c.y, z: c.z }); } catch (e) {}
        }

        if (!golemShieldReady.get(g.id) && now - (golemLastCharge.get(g.id) || 0) >= 160) {
            golemShieldReady.set(g.id, true); golemLastCharge.set(g.id, now);
        }

        const hasShield = golemShieldReady.get(g.id) && !isSkillBanned(g.id, "dribble_block");
        g.nameTag = `${isBlue ? "§9§l[ГОЛЕМ СИНИХ]" : "§c§l[ГОЛЕМ КРАСНЫХ]"} §fСупер-игрок${hasShield ? " §e✦" : ""}`;

        const ball = tnts.find(t => t.isValid());
        if (!ball || isStunned(g.id)) continue;
        for (const bId of gkHeldBall.values()) if (bId === ball.id) continue;

        const dx = ball.location.x - g.location.x, dz = ball.location.z - g.location.z, dBall = Math.hypot(dx, dz) || 1;
        const dyBall = Math.abs(ball.location.y - g.location.y);
        try { g.setRotation({ x: 0, y: Math.atan2(-dx, dz) * (180 / Math.PI) }); } catch (e) {}

        if (hasShield && 2.6 > dBall) {
            const enemyType = isBlue ? "minecraft:piglin" : "minecraft:vindicator";
            const attacker = dim.getEntities({ type: enemyType, location: g.location, maxDistance: 2.8 }).find(e => !gkIds.has(e.id) && !isStunned(e.id));
            if (attacker) {
                golemShieldReady.set(g.id, false); golemLastCharge.set(g.id, now);
                tackleStun.set(attacker.id, now + 20); trampleGrassAt(dim, attacker.location);
                try {
                    attacker.clearVelocity();
                    dim.spawnParticle("minecraft:crit_hit_emitter", { x: attacker.location.x, y: attacker.location.y + 1.5, z: attacker.location.z });
                    playFieldSound(dim, "random.anvil_land", g.location, { pitch: 1.4, volume: 0.9 });
                } catch (e) {}
            }
        }

        const globalReady = now - (golemGlobalDashLock.get(g.id) || -30) >= 30;
        if (globalReady && !isSkillBanned(g.id, "dash") && dBall > 3.5 && 18 > dBall && 0.08 > Math.abs(g.getVelocity().y)) {
            const enemyNear = dim.getEntities({ type: isBlue ? "minecraft:piglin" : "minecraft:vindicator", location: g.location, maxDistance: 4.5 }).length > 0;
            if (enemyNear && !isSkillBanned(g.id, "bulldozer") && now - (golemBulldozerCd.get(g.id) || -240) >= 240) {
                golemBulldozerCd.set(g.id, now); golemGlobalDashLock.set(g.id, now); startDashTrack(g, 14);
                try {
                    g.applyImpulse({ x: (dx / dBall) * 1.45, y: 0.25, z: (dz / dBall) * 1.45 });
                    for (const tType of ["minecraft:vindicator", "minecraft:piglin"]) {
                        for (const m of dim.getEntities({ type: tType, location: g.location, maxDistance: 2.2 })) {
                            if (gkIds.has(m.id) || (isBlue && tType === "minecraft:vindicator") || (!isBlue && tType === "minecraft:piglin")) continue;
                            const ex = m.location.x - g.location.x, ez = m.location.z - g.location.z, ed = Math.hypot(ex, ez) || 1;
                            m.applyImpulse({ x: (ex / ed) * 0.85, y: 0.55, z: (ez / ed) * 0.85 });
                        }
                    }
                    dim.spawnParticle("minecraft:large_explosion", { x: g.location.x, y: g.location.y + 0.8, z: g.location.z });
                    playFieldSound(dim, "random.anvil_land", g.location, { pitch: 0.8, volume: 1.2 });
                } catch (e) {}
            } else if (now - (golemDashCd.get(g.id) || -160) >= 160) {
                golemDashCd.set(g.id, now); golemGlobalDashLock.set(g.id, now); startDashTrack(g, 12);
                try {
                    g.applyImpulse({ x: (dx / dBall) * 1.35, y: 0.25, z: (dz / dBall) * 1.35 });
                    dim.spawnParticle("minecraft:cloud_particle", { x: g.location.x, y: g.location.y + 0.5, z: g.location.z });
                    playFieldSound(dim, "mob.enderdragon.flap", g.location, { pitch: 1.2, volume: 0.9 });
                } catch (e) {}
            }
        }

        if (2.5 > dBall && 2.5 > dyBall && targetGoal) {
            const tt = tikiTakaBalls.get(ball.id);
            if (tt && tt.untilTick > now && !isBlue) continue;

            const label = isBlue ? "§9Голем Синих" : "§cГолем Красных";
            setOwner(ball, g, isBlue ? "VINDICATOR" : "PIGLIN", label);
            lastTouchBy.set(ball.id, label); lastTouchEntityId.set(ball.id, g.id);

            if (matchConfig.playerTeam === team && golemPassRequest.untilTick > now && golemPassRequest.playerId) {
                const reqPl = dim.getPlayers().find(pl => pl.id === golemPassRequest.playerId);
                if (reqPl) {
                    golemPassRequest.untilTick = 0; kickCooldowns.set(ball.id, now);
                    const px = reqPl.location.x - ball.location.x, pz = reqPl.location.z - ball.location.z, pd = Math.hypot(px, pz) || 1;
                    lastShotType.set(ball.id, "Пасом от Голема");
                    try {
                        ball.clearVelocity();
                        ball.applyImpulse({ x: (px / pd) * Math.min(2.2, pd * 0.09), y: 0.35, z: (pz / pd) * Math.min(2.2, pd * 0.09) });
                        ballTrails.set(ball.id, { particle: "minecraft:villager_happy", spinX: 0, spinZ: 0, ticksLeft: 24 });
                        playFieldSound(dim, "mob.irongolem.hit", ball.location, { pitch: 1.1, volume: 1.1 });
                    } catch (e) {}
                    continue;
                }
            }

            if (ownGoal && 16 > Math.hypot(ownGoal.x - g.location.x, ownGoal.z - g.location.z)) {
                try { ball.clearVelocity(); ball.applyImpulse({ x: (isBlue ? 1 : -1) * 2.1, y: 0.42, z: (Math.random() - 0.5) * 0.6 }); } catch (e) {}
                continue;
            }

            const distToGoal = Math.hypot(targetGoal.x - ball.location.x, targetGoal.z - ball.location.z);
            const aimRangeZ = 10 > distToGoal ? 1.5 : 4.5;
            const cornerZ = targetGoal.z + (Math.random() - 0.5) * 2 * aimRangeZ;
            const gx = targetGoal.x - ball.location.x, gz = cornerZ - ball.location.z, gDist = Math.hypot(gx, gz) || 1;
            const dirX = gx / gDist, dirZ = gz / gDist;

            if (36 >= gDist && !isSkillBanned(g.id, "power_shot")) {
                if (8 > now - (kickCooldowns.get(ball.id) || 0)) continue;
                kickCooldowns.set(ball.id, now); lastShotType.set(ball.id, "Пушкой Голема");
                try {
                    ball.clearVelocity(); ball.applyImpulse({ x: dirX * 3.0, y: 0.22, z: dirZ * 3.0 });
                    baroBalls.set(ball.id, { untilTick: now + 35, shooterId: g.id });
                    ballTrails.set(ball.id, { particle: "minecraft:endrod", spinX: 0, spinZ: 0, ticksLeft: 32 });
                    dim.spawnParticle("minecraft:huge_explosion_emitter", { x: ball.location.x, y: ball.location.y + 0.5, z: ball.location.z });
                    playFieldSound(dim, "mob.irongolem.hit", ball.location, { pitch: 0.7, volume: 1.6 });
                } catch (e) {}
            } else {
                try { ball.clearVelocity(); ball.applyImpulse({ x: dirX * 0.82, y: 0.08, z: dirZ * 0.82 }); g.applyImpulse({ x: dirX * 0.26, y: 0.02, z: dirZ * 0.26 }); } catch (e) {}
            }
        } else if (0.08 > Math.abs(g.getVelocity().y)) {
            try { g.applyImpulse({ x: (dx / dBall) * 0.26, y: 0.02, z: (dz / dBall) * 0.26 }); } catch (e) {}
        }
    }
}
