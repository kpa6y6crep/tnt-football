import { system } from "@minecraft/server";
import { lastVelocities, ballTrails, ballTimers, superBounceTimers, getHeldItemId, kickBall, triggerGoal, matchConfig, sideFeintCooldowns, rainbowCooldowns, sugarDashActiveUntil, lastTouchBy, lastTouchEntityId } from "./game_1.js";
import { gkIds, setOwner, ballOwner } from "./tackle.js";
import { gkHeldBall } from "./gk_ai.js";
import { getGolemTeam } from "./golem_ai.js";
import { playFieldSound } from "./sound_utils.js";

export const baroBalls = new Map();
export const boostBalls = new Map();
export const rainbowBalls = new Map();
export const noBounceBalls = new Map();
export const floorBounceBalls = new Map();

export function updateBallPhysics(dim, tnts, players, metavisionSet, debugLines, redGoal, blueGoal) {
    const now = system.currentTick;

    for (const p of players) {
        if (metavisionSet.has(p.id)) {
            try { dim.spawnParticle("minecraft:soul_fire_flame", { x: p.location.x, y: p.location.y + 1.7, z: p.location.z }); } catch (e) {}
        }
        if (matchConfig.celebrateEndTick > now) {
            const left = ((matchConfig.celebrateEndTick - now) / 20).toFixed(1);
            p.onScreenDisplay.setActionBar(`§6§lГОООЛ! §eПразднование: §f${left}с`);
        } else if (now % 10 === 0 && !metavisionSet.has(p.id)) {
            const feintLeft = Math.max(0, ((sideFeintCooldowns.get(p.id) || 0) - now) / 20);
            const rbLeft = Math.max(0, ((rainbowCooldowns.get(p.id) || 0) - now) / 20);
            const teamStr = matchConfig.playerTeam === "BLUE" ? "§9Синие" : matchConfig.playerTeam === "RED" ? "§cКрасные" : "§fСвободный";
            p.onScreenDisplay.setActionBar(`§fКоманда: ${teamStr} §7| §eЛапка: ${feintLeft > 0 ? `§c${feintLeft.toFixed(1)}с` : "§aГотов"} §7| §bРадуга: ${rbLeft > 0 ? `§c${rbLeft.toFixed(1)}с` : "§aГотов"}`);
        }
    }

    if (metavisionSet.size > 0) {
        for (const line of debugLines) for (let i = 1; 10 >= i; i++) {
            const t = i / 10;
            try { dim.spawnParticle(line.particle, { x: line.from.x + (line.to.x - line.from.x) * t, y: line.from.y + 0.6 + (line.to.y - line.from.y) * t, z: line.from.z + (line.to.z - line.from.z) * t }); } catch (e) {}
        }
    }

    for (const tnt of tnts) {
        if (!tnt.isValid()) continue;
        if (!ballTimers.has(tnt.id)) ballTimers.set(tnt.id, now);
        const rem = Math.max(0, (800 - (now - ballTimers.get(tnt.id))) / 20);
        try { tnt.nameTag = `${5 >= rem ? "§c§l" : 15 >= rem ? "§e" : "§a"}⏱ ${rem.toFixed(1)}s`; } catch (e) {}

        const loc = tnt.location, vel = tnt.getVelocity(), prevVel = lastVelocities.get(tnt.id), trail = ballTrails.get(tnt.id);
        if (metavisionSet.size > 0) try { dim.spawnParticle("minecraft:endrod", { x: loc.x, y: loc.y + 1.4, z: loc.z }); } catch (e) {}

        // Финт Радуга: фаза подброса + ускоренное опускание вниз
        const rb = rainbowBalls.get(tnt.id);
        if (rb) {
            if (now >= rb.triggerTick && !rb.launched) {
                rb.launched = true;
                noBounceBalls.set(tnt.id, now + 45);
                try {
                    tnt.clearVelocity();
                    tnt.applyImpulse({ x: rb.vx * 0.65, y: 0.62, z: rb.vz * 0.65 });
                    dim.spawnParticle("minecraft:endrod", { x: loc.x, y: loc.y + 0.6, z: loc.z });
                    playFieldSound(dim, "item.trident.riptide_1", loc, { pitch: 1.5, volume: 0.9 });
                } catch (e) {}
            } else if (rb.launched && now >= rb.dropTick) {
                rainbowBalls.delete(tnt.id);
                try { tnt.applyImpulse({ x: 0, y: -0.45, z: 0 }); } catch (e) {}
            }
        }

        const baro = baroBalls.get(tnt.id);
        if (baro && baro.untilTick > now) {
            for (const mType of ["minecraft:vindicator", "minecraft:piglin", "minecraft:iron_golem"]) {
                for (const m of dim.getEntities({ type: mType, location: loc, maxDistance: 2.0 })) {
                    if (m.id === baro.shooterId || gkIds.has(m.id) || getHeldItemId(m) === "minecraft:shield") continue;
                    const dx = m.location.x - loc.x, dz = m.location.z - loc.z, d = Math.hypot(dx, dz) || 1;
                    try { m.applyImpulse({ x: (dx / d) * 1.15, y: 0.42, z: (dz / d) * 1.15 }); } catch (e) {}
                }
            }
            for (const p of players) {
                if (p.id === baro.shooterId || metavisionSet.has(p.id)) continue;
                const d = Math.hypot(p.location.x - loc.x, p.location.z - loc.z);
                if (2.0 > d) { const len = d || 1; try { p.applyKnockback((p.location.x - loc.x) / len, (p.location.z - loc.z) / len, 1.4, 0.45); } catch (e) {} }
            }
        } else if (baro) baroBalls.delete(tnt.id);

        if (trail && trail.ticksLeft-- > 0) {
            try {
                if (trail.spinX || trail.spinY || trail.spinZ) tnt.applyImpulse({ x: trail.spinX || 0, y: trail.spinY || 0.005, z: trail.spinZ || 0 });
                dim.spawnParticle(trail.particle, { x: loc.x, y: loc.y + 0.5, z: loc.z });
            } catch (e) {}
            if (0 >= trail.ticksLeft) ballTrails.delete(tnt.id);
        }

        let isHeldByGk = false;
        for (const bId of gkHeldBall.values()) if (bId === tnt.id) isHeldByGk = true;

        if (!isHeldByGk) {
            for (const p of players) {
                if (metavisionSet.has(p.id)) continue;
                const d = Math.hypot(loc.x - p.location.x, loc.y - p.location.y, loc.z - p.location.z);

                // Авто-подбор мяча на рывке Сахаром (радиус 1.3 блока, кроме защиты Голема)
                if ((sugarDashActiveUntil.get(p.id) || 0) > now && 1.3 >= d) {
                    const cur = ballOwner.get(tnt.id);
                    const isGolemOwner = cur && dim.getEntities({ type: "minecraft:iron_golem" }).some(g => g.id === cur.id);
                    if (!isGolemOwner) {
                        const teamTag = matchConfig.playerTeam === "BLUE" ? "VINDICATOR" : matchConfig.playerTeam === "RED" ? "PIGLIN" : "PLAYER";
                        setOwner(tnt, p, teamTag, `§e${p.name}`);
                        lastTouchBy.set(tnt.id, `§e${p.name}`); lastTouchEntityId.set(tnt.id, p.id);
                        const v = p.getViewDirection(), vl = Math.hypot(v.x, v.z) || 1;
                        try { tnt.clearVelocity(); tnt.applyImpulse({ x: (v.x / vl) * 0.55, y: 0.08, z: (v.z / vl) * 0.55 }); } catch (e) {}
                        p.onScreenDisplay.setActionBar("§f§lМЯЧ ПЕРЕХВАЧЕН НА РЫВКЕ!");
                        break;
                    }
                }

                if ((getHeldItemId(p) === "minecraft:shield" ? 2.2 : 1.7) > d) { kickBall(p, tnt); break; }
            }
        }

        if (prevVel && !isHeldByGk) {
            const noB = (noBounceBalls.get(tnt.id) || 0) > now;
            const floorB = (floorBounceBalls.get(tnt.id) || 0) > now;
            const superB = (superBounceTimers.get(tnt.id) || 0) > now;

            if (-0.15 > prevVel.y && 0.05 > Math.abs(vel.y)) {
                if (noB) {
                    noBounceBalls.delete(tnt.id);
                    try { tnt.clearVelocity(); } catch (e) {}
                } else if (floorB) {
                    floorBounceBalls.delete(tnt.id);
                    try { tnt.applyImpulse({ x: prevVel.x * 0.85, y: 0.65, z: prevVel.z * 0.85 }); playFieldSound(dim, "mob.irongolem.hit", loc, { pitch: 1.6, volume: 0.8 }); } catch (e) {}
                } else {
                    const bounce = Math.min(-prevVel.y * (superB ? 1.2 : 0.85), superB ? 1.7 : 1.35);
                    const sideKick = superB ? (Math.random() - 0.5) * 0.55 : 0;
                    if (bounce > 0.14) try { tnt.applyImpulse({ x: prevVel.x * 0.35, y: bounce, z: prevVel.z * 0.35 + sideKick }); playFieldSound(dim, "mob.slime.jump", loc, { pitch: superB ? 1.7 : 1.3, volume: 0.6 }); } catch (e) {}
                }
            }
            if (Math.abs(prevVel.x) > 0.25 && 0.04 > Math.abs(vel.x)) try { tnt.applyImpulse({ x: -prevVel.x * 0.75, y: 0.12, z: 0 }); playFieldSound(dim, "mob.slime.jump", loc, { pitch: 1.5, volume: 0.5 }); } catch (e) {}
            if (Math.abs(prevVel.z) > 0.25 && 0.04 > Math.abs(vel.z)) try { tnt.applyImpulse({ x: 0, y: 0.12, z: -prevVel.z * 0.75 }); playFieldSound(dim, "mob.slime.jump", loc, { pitch: 1.5, volume: 0.5 }); } catch (e) {}
        }
        lastVelocities.set(tnt.id, vel);

        for (const o of [{ x: 0, y: -0.25, z: 0 }, { x: 0.65, y: 0.3, z: 0 }, { x: -0.65, y: 0.3, z: 0 }, { x: 0, y: 0.3, z: 0.65 }, { x: 0, y: 0.3, z: -0.65 }]) {
            try {
                const bId = dim.getBlock({ x: Math.floor(loc.x + o.x), y: Math.floor(loc.y + o.y), z: Math.floor(loc.z + o.z) })?.typeId;
                if (redGoal.includes(bId)) { triggerGoal(dim, tnt, loc, "RED"); break; }
                if (blueGoal.includes(bId)) { triggerGoal(dim, tnt, loc, "BLUE"); break; }
            } catch (e) {}
        }
    }
}
