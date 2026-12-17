import { system } from "@minecraft/server";
import { stadiumData } from "./stadium.js";

export const soundConfig = { mode: 1 };
const trampledGrass = new Map();
const dashTrackers = new Map();

export function playFieldSound(dim, soundId, loc, options = {}) {
    const vol = options.volume ?? 1.0, pitch = options.pitch ?? 1.0;
    if (soundConfig.mode === 0) {
        try { dim.playSound(soundId, loc, { volume: vol, pitch }); } catch (e) {}
        return;
    }
    const c = stadiumData.center;
    const halfX = (stadiumData.halfX || 50) + 25;
    const halfZ = (stadiumData.halfZ || 25) + 25;

    for (const p of dim.getPlayers()) {
        if (soundConfig.mode === 2 || !c || (halfX >= Math.abs(p.location.x - c.x) && halfZ >= Math.abs(p.location.z - c.z))) {
            try { p.playSound(soundId, { volume: vol, pitch }); } catch (e) {}
        }
    }
}

export function startDashTrample(entity, ticks = 12) {
    dashTrackers.set(entity.id, { entity, untilTick: system.currentTick + ticks });
    trampleGrassAt(entity.dimension, entity.location);
}

export const startDashTrack = startDashTrample;
export function trampleGrassAt(dim, loc) {
    const bx = Math.floor(loc.x), by = Math.floor(loc.y - 0.5), bz = Math.floor(loc.z);
    for (let y = by + 1; y >= by - 1; y--) {
        try {
            const b = dim.getBlock({ x: bx, y, z: bz });
            if (b && b.typeId === "minecraft:grass_block") {
                b.setType("minecraft:grass_path");
                trampledGrass.set(`${bx},${y},${bz}`, { dim, x: bx, y, z: bz, restoreTick: system.currentTick + 200 });
                break;
            }
        } catch (e) {}
    }
}

export function updateGrassRestore() {
    const now = system.currentTick;
    for (const [id, tr] of dashTrackers.entries()) {
        if (now > tr.untilTick || !tr.entity.isValid()) dashTrackers.delete(id);
        else trampleGrassAt(tr.entity.dimension, tr.entity.location);
    }
    for (const [key, data] of trampledGrass.entries()) {
        if (now >= data.restoreTick) {
            trampledGrass.delete(key);
            try {
                const b = data.dim.getBlock({ x: data.x, y: data.y, z: data.z });
                if (b && b.typeId === "minecraft:grass_path") b.setType("minecraft:grass_block");
            } catch (e) {}
        }
    }
}
