import { world, system } from "@minecraft/server";
import { playFieldSound } from "./sound_utils.js";

export const stadiumData = { redGoal: null, blueGoal: null, center: null, halfX: 50, halfZ: 25, isLarge: false, goalsBlocked: false };

function fillSafe(dim, x1, y1, z1, x2, y2, z2, blockId) {
    const bName = blockId.replace("minecraft:", "");
    try {
        dim.runCommand(`fill ${Math.min(x1, x2)} ${Math.min(y1, y2)} ${Math.min(z1, z2)} ${Math.max(x1, x2)} ${Math.max(y1, y2)} ${Math.max(z1, z2)} ${bName}`);
    } catch (e) {}
}

export function toggleGoalsBlock(dim) {
    if (!stadiumData.redGoal || !stadiumData.blueGoal) return false;
    stadiumData.goalsBlocked = !stadiumData.goalsBlocked;
    const blockId = stadiumData.goalsBlocked ? "minecraft:barrier" : "minecraft:air";
    const rx = stadiumData.redGoal.x - 1, bx = stadiumData.blueGoal.x + 1;
    const cy = stadiumData.redGoal.y - 1, cz = stadiumData.redGoal.z;

    fillSafe(dim, rx, cy, cz - 7, rx, cy + 5, cz + 7, blockId);
    fillSafe(dim, bx, cy, cz - 7, bx, cy + 5, cz + 7, blockId);
    return stadiumData.goalsBlocked;
}

export function buildStadium(player, isLarge = false) {
    const dim = player.dimension;
    const cx = Math.floor(player.location.x), cy = Math.floor(player.location.y) - 1, cz = Math.floor(player.location.z);
    const hx = isLarge ? 100 : 50;
    const hz = isLarge ? 50 : 25;
    stadiumData.halfX = hx; stadiumData.halfZ = hz; stadiumData.isLarge = isLarge; stadiumData.goalsBlocked = false;

    world.sendMessage(`§e[Стадион] Строим ${isLarge ? "большую арену 200x100" : "поле 100x50"}...`);

    try { dim.runCommand("tickingarea remove_all"); } catch (e) {}
    if (isLarge) {
        try { dim.runCommand(`tickingarea add ${cx - 100} ${cy} ${cz - 50} ${cx} ${cy + 12} ${cz + 50} stadium_west true`); } catch (e) {}
        try { dim.runCommand(`tickingarea add ${cx + 1} ${cy} ${cz - 50} ${cx + 100} ${cy + 12} ${cz + 50} stadium_east true`); } catch (e) {}
    } else {
        try { dim.runCommand(`tickingarea add ${cx - 50} ${cy} ${cz - 25} ${cx + 50} ${cy + 12} ${cz + 25} stadium_zone true`); } catch (e) {}
    }
    system.runTimeout(() => {
        for (let x = -hx; hx >= x; x += 20) {
            const x2 = Math.min(x + 19, hx);
            for (let z = -hz; hz >= z; z += 25) {
                const z2 = Math.min(z + 24, hz);
                fillSafe(dim, cx + x, cy + 1, cz + z, cx + x2, cy + 14, cz + z2, "minecraft:air");
                fillSafe(dim, cx + x, cy, cz + z, cx + x2, cy, cz + z2, "minecraft:grass_block");
            }
            fillSafe(dim, cx + x, cy + 1, cz - hz - 1, cx + x2, cy + 12, cz - hz - 1, "minecraft:white_stained_glass");
            fillSafe(dim, cx + x, cy + 1, cz + hz + 1, cx + x2, cy + 12, cz + hz + 1, "minecraft:white_stained_glass");
        }

        for (let z = -hz - 1; hz + 1 >= z; z += 25) {
            const z2 = Math.min(z + 24, hz + 1);
            fillSafe(dim, cx - hx - 1, cy + 1, cz + z, cx - hx - 1, cy + 12, cz + z2, "minecraft:white_stained_glass");
            fillSafe(dim, cx + hx + 1, cy + 1, cz + z, cx + hx + 1, cy + 12, cz + z2, "minecraft:white_stained_glass");
        }

        fillSafe(dim, cx - hx, cy, cz - hz, cx + hx, cy, cz - hz, "minecraft:white_concrete");
        fillSafe(dim, cx - hx, cy, cz + hz, cx + hx, cy, cz + hz, "minecraft:white_concrete");
        fillSafe(dim, cx, cy, cz - hz, cx, cy, cz + hz, "minecraft:white_concrete");
        fillSafe(dim, cx - 4, cy, cz - 4, cx + 4, cy, cz + 4, "minecraft:white_concrete");
        fillSafe(dim, cx - 3, cy, cz - 3, cx + 3, cy, cz + 3, "minecraft:grass_block");
        try { dim.runCommand(`setblock ${cx} ${cy} ${cz} gold_block`); } catch (e) {}

        fillSafe(dim, cx - hx + 12, cy, cz - 11, cx - hx + 12, cy, cz + 11, "minecraft:white_concrete");
        fillSafe(dim, cx - hx, cy, cz - 11, cx - hx + 12, cy, cz - 11, "minecraft:white_concrete");
        fillSafe(dim, cx - hx, cy, cz + 11, cx - hx + 12, cy, cz + 11, "minecraft:white_concrete");

        fillSafe(dim, cx + hx - 12, cy, cz - 11, cx + hx - 12, cy, cz + 11, "minecraft:white_concrete");
        fillSafe(dim, cx + hx - 12, cy, cz - 11, cx + hx, cy, cz - 11, "minecraft:white_concrete");
        fillSafe(dim, cx + hx - 12, cy, cz + 11, cx + hx, cy, cz + 11, "minecraft:white_concrete");

        const shotR = isLarge ? 34 : 28;
        for (let deg = -68; 68 >= deg; deg += 0.25) {
            const rad = deg * (Math.PI / 180);
            const dx = Math.round(Math.cos(rad) * shotR), dz = Math.round(Math.sin(rad) * shotR);
            if (hz > Math.abs(dz)) {
                try {
                    dim.runCommand(`setblock ${cx - hx + dx} ${cy} ${cz + dz} white_concrete`);
                    dim.runCommand(`setblock ${cx + hx - dx} ${cy} ${cz + dz} white_concrete`);
                } catch (e) {}
            }
        }

        fillSafe(dim, cx + hx, cy + 1, cz - 7, cx + hx, cy + 6, cz + 7, "minecraft:red_concrete");
        fillSafe(dim, cx + hx - 1, cy + 1, cz - 8, cx + hx - 1, cy + 7, cz - 8, "minecraft:quartz_block");
        fillSafe(dim, cx + hx - 1, cy + 1, cz + 8, cx + hx - 1, cy + 7, cz + 8, "minecraft:quartz_block");
        fillSafe(dim, cx + hx - 1, cy + 7, cz - 8, cx + hx - 1, cy + 7, cz + 8, "minecraft:quartz_block");

        fillSafe(dim, cx - hx, cy + 1, cz - 7, cx - hx, cy + 6, cz + 7, "minecraft:blue_concrete");
        fillSafe(dim, cx - hx + 1, cy + 1, cz - 8, cx - hx + 1, cy + 7, cz - 8, "minecraft:quartz_block");
        fillSafe(dim, cx - hx + 1, cy + 1, cz + 8, cx - hx + 1, cy + 7, cz + 8, "minecraft:quartz_block");
        fillSafe(dim, cx - hx + 1, cy + 7, cz - 8, cx - hx + 1, cy + 7, cz + 8, "minecraft:quartz_block");

        stadiumData.redGoal = { x: cx + hx, y: cy + 2, z: cz };
        stadiumData.blueGoal = { x: cx - hx, y: cy + 2, z: cz };
        stadiumData.center = { x: cx + 0.5, y: cy + 2, z: cz + 0.5 };

        playFieldSound(dim, "random.levelup", player.location, { volume: 1.5, pitch: 1.0 });
        world.sendMessage(`§a§l[Стадион] Поле ${hx * 2}x${hz * 2} со сплошной разметкой готово!`);
    }, 8);
}
