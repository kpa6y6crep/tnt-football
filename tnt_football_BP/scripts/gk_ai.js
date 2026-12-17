import { system } from "@minecraft/server";
import { ballTrails, lastTouchBy, lastTouchEntityId, lastShotType, getHeldItemId, say } from "./game_1.js";
import { baroBalls, boostBalls, rainbowBalls, noBounceBalls, floorBounceBalls } from "./game_2.js";
import { gkIds, tikiTakaBalls } from "./tackle.js";
import { playFieldSound } from "./sound_utils.js";

const gkSaveCooldown = new Map(), gkDashCooldown = new Map();
export const gkHeldBall = new Map();

export function runGoalkeeperAI(dim, gk, ball, ownGoalPos, isVindicator, labelName) {
    gk.nameTag = `§6§l[ВРАТАРЬ] §e${labelName}`;
    if (getHeldItemId(gk) !== "minecraft:shield") {
        try { gk.runCommand("replaceitem entity @s slot.weapon.mainhand 0 shield 1"); } catch (e) {}
    }
    if (!ownGoalPos) return;

    const dirOut = isVindicator ? 1 : -1;
    const postX = ownGoalPos.x + dirOut * 2.2, postZ = ownGoalPos.z;
    const dx = ball.location.x - gk.location.x, dz = ball.location.z - gk.location.z, dist = Math.hypot(dx, dz) || 1;
    const dy = Math.abs(ball.location.y - gk.location.y);
    try { gk.setRotation({ x: 0, y: Math.atan2(-dx, dz) * (180 / Math.PI) }); } catch (e) {}

    if (gkHeldBall.get(gk.id) === ball.id) {
        try {
            ball.clearVelocity();
            ball.teleport({ x: gk.location.x + dirOut * 0.85, y: gk.location.y + 1.0, z: gk.location.z });
        } catch (e) {}

        const tx = postX - gk.location.x, tz = postZ - gk.location.z, tDist = Math.hypot(tx, tz) || 1;
        if (tDist > 1.8) {
            if (0.08 > Math.abs(gk.getVelocity().y)) {
                try { gk.applyImpulse({ x: (tx / tDist) * 0.14, y: 0.02, z: (tz / tDist) * 0.14 }); } catch (e) {}
            }
        } else {
            gkHeldBall.delete(gk.id);
            gkSaveCooldown.set(gk.id, system.currentTick);
            lastTouchBy.set(ball.id, `§6${labelName}`);
            lastTouchEntityId.set(ball.id, gk.id);
            lastShotType.set(ball.id, "Вводом от вратаря");

            const mType = isVindicator ? "minecraft:vindicator" : "minecraft:piglin";
            const mates = dim.getEntities({ type: mType }).filter(m => m.isValid() && !gkIds.has(m.id));
            const target = mates.sort((a, b) => Math.hypot(a.location.x - gk.location.x, a.location.z - gk.location.z) - Math.hypot(b.location.x - gk.location.x, b.location.z - gk.location.z))[0];

            let px = dirOut, pz = (Math.random() - 0.5) * 0.5;
            if (target) {
                const vx = target.location.x - ball.location.x, vz = target.location.z - ball.location.z, vd = Math.hypot(vx, vz) || 1;
                px = vx / vd; pz = vz / vd;
            }
            try {
                ball.clearVelocity();
                ball.applyImpulse({ x: px * 1.85, y: 0.35, z: pz * 1.85 });
                ballTrails.set(ball.id, { particle: "minecraft:endrod", spinX: 0, spinZ: 0, ticksLeft: 22 });
                playFieldSound(dim, "mob.irongolem.hit", ball.location, { pitch: 1.3, volume: 1.0 });
                say(`§6§l[ВРАТАРЬ] ${labelName} §eввёл мяч в игру из ворот!`);
            } catch (e) {}
        }
        return;
    }

    if (1.35 > dist && 2.0 > dy) {
        const now = system.currentTick;
        if (14 > now - (gkSaveCooldown.get(gk.id) || 0)) return;
        const bVel = ball.getVelocity();
        const speed = Math.hypot(bVel.x, bVel.z);

        if (0.28 > speed && 0.2 > Math.abs(bVel.y)) {
            gkHeldBall.set(gk.id, ball.id);
            [baroBalls, boostBalls, rainbowBalls, noBounceBalls, floorBounceBalls, ballTrails, tikiTakaBalls].forEach(m => m.delete(ball.id));
            playFieldSound(dim, "random.pop", ball.location, { pitch: 0.9, volume: 1.2 });
            say(`§6§l[ВРАТАРЬ] ${labelName} §eподобрал мяч и возвращается в ворота!`);
            return;
        }

        gkSaveCooldown.set(gk.id, now);
        [baroBalls, boostBalls, rainbowBalls, noBounceBalls, floorBounceBalls, tikiTakaBalls].forEach(m => m.delete(ball.id));
        const clearPower = 2.05 + Math.random() * 0.55;
        const reboundZ = (Math.random() - 0.5) * 1.1;
        const sideKnock = (Math.random() > 0.5 ? 1 : -1) * 0.65;

        try {
            ball.clearVelocity();
            ball.applyImpulse({ x: dirOut * clearPower, y: 0.52, z: reboundZ });
            ballTrails.set(ball.id, { particle: "minecraft:cloud_particle", spinX: 0, spinZ: 0, ticksLeft: 26 });

            gk.applyImpulse({ x: -dirOut * 0.25, y: 0.18, z: sideKnock });
            dim.spawnParticle("minecraft:campfire_cosy_smoke", { x: gk.location.x, y: gk.location.y + 0.8, z: gk.location.z });
            dim.spawnParticle("minecraft:cloud_particle", { x: ball.location.x, y: ball.location.y + 0.5, z: ball.location.z });
            playFieldSound(dim, "item.shield.block", ball.location, { pitch: 1.1, volume: 1.5 });
            say(`§6§l[ВРАТАРЬ] ${labelName} §fвыбил мяч к центру поля!`);
        } catch (e) {}
        return;
    }

    const inBoxX = Math.abs(ball.location.x - ownGoalPos.x) <= 12;
    const inBoxZ = Math.abs(ball.location.z - ownGoalPos.z) <= 11;

    if (inBoxX && inBoxZ) {
        const tx = ball.location.x - gk.location.x, tz = ball.location.z - gk.location.z, tDist = Math.hypot(tx, tz) || 1;
        if (tDist > 2.0 && 10 > dist && system.currentTick - (gkDashCooldown.get(gk.id) || -320) > 320) {
            gkDashCooldown.set(gk.id, system.currentTick);
            try { gk.applyImpulse({ x: (tx / tDist) * 0.85, y: 0.22, z: (tz / tDist) * 0.85 }); dim.spawnParticle("minecraft:cloud_particle", { x: gk.location.x, y: gk.location.y + 0.5, z: gk.location.z }); } catch (e) {}
        }
        if (0.08 > Math.abs(gk.getVelocity().y)) {
            try { gk.applyImpulse({ x: (tx / tDist) * 0.16, y: 0.02, z: (tz / tDist) * 0.16 }); } catch (e) {}
        }
    } else {
        const bVel = ball.getVelocity();
        const clampZ = Math.max(postZ - 6.5, Math.min(postZ + 6.5, ball.location.z + bVel.z * 4));
        const tx = postX - gk.location.x, tz = clampZ - gk.location.z, tDist = Math.hypot(tx, tz) || 1;
        if (tDist > 0.8 && 0.08 > Math.abs(gk.getVelocity().y)) {
            try { gk.applyImpulse({ x: (tx / tDist) * 0.14, y: 0.02, z: (tz / tDist) * 0.14 }); } catch (e) {}
        }
    }
}
