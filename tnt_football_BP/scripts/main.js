import { world, system, ItemStack } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { kickCooldowns, lastVelocities, ballTrails, ballTimers, superBounceTimers, spawnBall, getHeldItemId, runFieldLoop, score, chatState, matchConfig, sideFeintCooldowns, rainbowCooldowns, sugarDashActiveUntil, lastTouchBy, lastTouchEntityId } from "./game_1.js";
import { baroBalls, boostBalls, rainbowBalls, noBounceBalls, floorBounceBalls } from "./game_2.js";
import { buildStadium, stadiumData, toggleGoalsBlock } from "./stadium.js";
import { gkIds, tikiTakaBalls, ballOwner, setOwner, protectedBallUntil, globalBannedSkills, entityBannedSkills, isSkillBanned } from "./tackle.js";
import { gkHeldBall } from "./gk_ai.js";
import { resetVindicatorNumbers, getMobInfo as getVindInfo, setVindicatorRole, vindPassRequest, vindPrevRoleBeforeGk } from "./vindicator_ai.js";
import { resetPiglinNumbers, getPigInfo, setPiglinRole, pigPassRequest, pigPrevRoleBeforeGk } from "./piglin_ai.js";
import { resetGolems, golemTeams, getGolemTeam, golemPassRequest } from "./golem_ai.js";
import { soundConfig, playFieldSound, startDashTrack } from "./sound_utils.js";

const sneakState = new Map(), dashCooldowns = new Map(), cameraMode = new Map(), prevNonSugarSlot = new Map();
export const metavisionPlayers = new Set();
let trainingMode = false, trainingRespawnTick = 0;

const MOD_ITEMS = new Set([
    "minecraft:coal", "minecraft:blaze_powder", "minecraft:stick", "minecraft:blaze_rod",
    "minecraft:amethyst_shard", "minecraft:echo_shard", "minecraft:slime_ball", "minecraft:rabbit_foot",
    "minecraft:lead", "minecraft:sugar", "minecraft:shield", "minecraft:book", "minecraft:comparator",
    "minecraft:feather", "minecraft:compass", "minecraft:nether_star", "minecraft:brick", "minecraft:goat_horn"
]);

world.beforeEvents.playerBreakBlock.subscribe((e) => {
    if (MOD_ITEMS.has(getHeldItemId(e.player))) e.cancel = true;
});

world.afterEvents.playerSpawn.subscribe((e) => {
    if (!e.initialSpawn) return;
    giveNamedKit(e.player);
    e.player.sendMessage("§b§l=== TNT Football V43 ===\n§eКнига: §fМеню матча и Энциклопедия | §cКомпаратор: §fПанель запретов!");
});

export function giveNamedKit(player) {
    const inv = player.getComponent("minecraft:inventory")?.container;
    if (!inv) return;
    inv.clearAll();
    const items = [
        ["minecraft:coal", "§5Таранный удар (Навес)"],
        ["minecraft:blaze_powder", "§aТоп-спин (Удар с отскоком)"],
        ["minecraft:stick", "§cПрямой пушечный удар"],
        ["minecraft:blaze_rod", "§bФинт Радуга (КД 10с)"],
        ["minecraft:amethyst_shard", "§dКручёный влево"],
        ["minecraft:echo_shard", "§3Кручёный вправо"],
        ["minecraft:slime_ball", "§aНепредсказуемый отскок"],
        ["minecraft:rabbit_foot", "§6Дриблинг-выпад вбок (КД 14с)"],
        ["minecraft:lead", "§2Дриблинг"],
        ["minecraft:sugar", "§fРывок + Авто-подбор (КД 10с)"],
        ["minecraft:shield", "§6Приём мяча / Щит по мобу = ГК"],
        ["minecraft:book", "§e§lМеню матча"],
        ["minecraft:comparator", "§c§lАдмин: Запрет умений"],
        ["minecraft:feather", "§eСпавн мяча"],
        ["minecraft:compass", "§bТактический обзор"],
        ["minecraft:nether_star", "§aБыстрый спавн 4x4"],
        ["minecraft:brick", "§4Построить стадион 100x50"],
        ["minecraft:goat_horn", "§6Свисток судьи (Старт)"]
    ];
    items.forEach(([id, label], slot) => {
        if (isSkillBanned(player.id, id.replace("minecraft:", ""))) return;
        try { const stack = new ItemStack(id, 1); stack.nameTag = label; inv.setItem(slot, stack); } catch (e) {}
    });
}

function enforceBannedItems(player) {
    const inv = player.getComponent("minecraft:inventory")?.container;
    if (!inv) return;
    for (let i = 0; inv.size > i; i++) {
        const it = inv.getItem(i);
        if (it && isSkillBanned(player.id, it.typeId.replace("minecraft:", ""))) {
            try { inv.setItem(i, undefined); } catch (e) {}
        }
    }
}

export function openMatchMenu(player) {
    const soundLabels = ["Рядом", "Стадион + трибуны", "Везде"];
    const form = new ActionFormData()
        .title("§l§1TNT Football V43")
        .body(`§eПуть: §fМеню\n§fСчёт: §cКрасные ${score.red} §f: §9Синие ${score.blue}`)
        .button("§2Построить стадион 100x50 (4x4)")
        .button("§2Построить арену 200x100 (8x8)")
        .button("§6Свисток судьи (Старт матча)")
        .button("§cУдалить все мячи с поля")
        .button(`§eБлокировка ворот: ${stadiumData.goalsBlocked ? "§cЗАКРЫТЫ" : "§aОТКРЫТЫ"}`)
        .button("§aОтдел: Команды, Големы и Роли")
        .button("§bTV-Камера и Тренировка")
        .button(`§eПразднование гола 8с: ${matchConfig.celebratePause ? "§aВКЛ" : "§cВЫКЛ"}`)
        .button(`§eЗвук: §f${soundLabels[soundConfig.mode]}`)
        .button(`§bТактический обзор: ${metavisionPlayers.has(player.id) ? "§aВКЛ" : "§cВЫКЛ"}`)
        .button("§6Энциклопедия (Справочник)")
        .button("§dЛог обновлений (V43)")
        .button("§4[OP] Удалить все tickingarea");

    form.show(player).then((res) => {
        if (res.canceled) return;
        if (res.selection === 0) { buildStadium(player, false); openMatchMenu(player); }
        else if (res.selection === 1) { buildStadium(player, true); openMatchMenu(player); }
        else if (res.selection === 2) startMatch(player);
        else if (res.selection === 3) { clearAllBalls(player); openMatchMenu(player); }
        else if (res.selection === 4) { toggleGoalsBlock(player.dimension); openMatchMenu(player); }
        else if (res.selection === 5) openTeamsMenu(player);
        else if (res.selection === 6) openCameraTrainingMenu(player);
        else if (res.selection === 7) { matchConfig.celebratePause = !matchConfig.celebratePause; openMatchMenu(player); }
        else if (res.selection === 8) { soundConfig.mode = (soundConfig.mode + 1) % 3; openMatchMenu(player); }
        else if (res.selection === 9) { toggleMetavision(player); openMatchMenu(player); }
        else if (res.selection === 10) openEncyclopediaMenu(player);
        else if (res.selection === 11) openChangelogMenu(player);
        else if (res.selection === 12) {
            if (!player.isOp()) player.sendMessage("§cЭта кнопка доступна только операторам (OP)!");
            else { try { player.dimension.runCommand("tickingarea remove_all"); player.sendMessage("§aВсе tickingarea удалены!"); } catch (e) {} }
            openMatchMenu(player);
        }
    }).catch(() => {});
}
function openTeamsMenu(player) {
    const dim = player.dimension;
    const vinds = dim.getEntities({ type: "minecraft:vindicator" }).filter(v => v.isValid());
    const pigs = dim.getEntities({ type: "minecraft:piglin" }).filter(p => p.isValid());
    const golems = dim.getEntities({ type: "minecraft:iron_golem" }).filter(g => g.isValid());

    new ActionFormData()
        .title("§l§2Команды и Роли")
        .body(`§eПуть: §fМеню / Команды\n§9Синие: §f${vinds.length} §7| §cКрасные: §f${pigs.length} §7| §fГолемы: §f${golems.length}`)
        .button("§9Зеркальный спавн 4x4", "textures/items/egg_vindicator")
        .button("§cЗеркальный спавн 8x8", "textures/items/spawn_egg_piglin")
        .button("§9Заспавнить Голема за Синих", "textures/items/spawn_egg_iron_golem")
        .button("§cЗаспавнить Голема за Красных", "textures/items/spawn_egg_iron_golem")
        .button("§eВыбрать мою команду")
        .button("§bВсе игроки на поле (Роли и ID)")
        .button("§dСменить роль мобу рядом (r = 3)")
        .button("§fНазад")
        .show(player).then((res) => {
            if (res.canceled || res.selection === 7) { if (!res.canceled) openMatchMenu(player); return; }
            if (res.selection === 0) { spawnTeamsMirror(player, false); openTeamsMenu(player); }
            else if (res.selection === 1) { spawnTeamsMirror(player, true); openTeamsMenu(player); }
            else if (res.selection === 2) { spawnSuperGolem(player, "BLUE"); openTeamsMenu(player); }
            else if (res.selection === 3) { spawnSuperGolem(player, "RED"); openTeamsMenu(player); }
            else if (res.selection === 4) openPlayerTeamSelect(player);
            else if (res.selection === 5) openRosterList(player);
            else if (res.selection === 6) openRoleChangeNearby(player);
        }).catch(() => {});
}

function openPlayerTeamSelect(player) {
    new ActionFormData()
        .title("§l§eМоя команда")
        .body("§eПуть: §fМеню / Команды / Моя команда\n§fВыберите сторону (одиночный Присед\nбез мяча запрашивает пас):")
        .button("§9Синие (Поборники)", "textures/items/egg_vindicator")
        .button("§cКрасные (Пиглины)", "textures/items/spawn_egg_piglin")
        .button("§fСвободный игрок")
        .button("§fНазад")
        .show(player).then((res) => {
            if (res.canceled || res.selection === 3) { if (!res.canceled) openTeamsMenu(player); return; }
            matchConfig.playerTeam = res.selection === 0 ? "BLUE" : res.selection === 1 ? "RED" : "NONE";
            openPlayerTeamSelect(player);
        }).catch(() => {});
}

function openRosterList(player) {
    const dim = player.dimension;
    const entries = [];
    const form = new ActionFormData()
        .title("§l§bИгроки на поле")
        .body("§eПуть: §fМеню / Команды / Список\n§fНажмите на участника для управления:");

    for (const pl of dim.getPlayers()) {
        const tLabel = matchConfig.playerTeam === "BLUE" ? "§9Синие" : matchConfig.playerTeam === "RED" ? "§cКрасные" : "§fСвободный";
        entries.push({ type: "PLAYER", entity: pl });
        form.button(`§a[ИГРОК] §f${pl.name} (${tLabel})`, "textures/items/emerald");
    }
    for (const v of dim.getEntities({ type: "minecraft:vindicator" }).filter(m => m.isValid())) {
        const info = getVindInfo(v);
        entries.push({ type: "VIND", entity: v });
        form.button(`§9${info.base} §f[${info.role}] §e#${v.id}`, "textures/items/egg_vindicator");
    }
    for (const p of dim.getEntities({ type: "minecraft:piglin" }).filter(m => m.isValid())) {
        const info = getPigInfo(p);
        entries.push({ type: "PIG", entity: p });
        form.button(`§c${info.base} §f[${info.role}] §e#${p.id}`, "textures/items/spawn_egg_piglin");
    }
    for (const g of dim.getEntities({ type: "minecraft:iron_golem" }).filter(m => m.isValid())) {
        entries.push({ type: "GOLEM", entity: g });
        form.button(`§fГолем (${getGolemTeam(g)}) §e#${g.id}`, "textures/items/spawn_egg_iron_golem");
    }

    form.button("§fНазад").show(player).then((res) => {
        if (res.canceled || res.selection === entries.length) { if (!res.canceled) openTeamsMenu(player); return; }
        openManageSingleEntity(player, entries[res.selection]);
    }).catch(() => {});
}

function openManageSingleEntity(player, entry) {
    if (!entry || !entry.entity.isValid()) { openRosterList(player); return; }
    if (entry.type === "PLAYER") {
        openPlayerTeamSelect(player);
        return;
    }
    const mob = entry.entity;
    const form = new ActionFormData()
        .title("§l§dУправление участником")
        .body(`§eПуть: §fМеню / Команды / Список / Моб\n§fID сущности: §e${mob.id}`);

    if (entry.type === "VIND") {
        form.button("§6Роль: Атакующий [ATK]").button("§9Роль: Защитник [DEF]").button("§eРоль: Вратарь [GK]").button("§cУдалить с поля").button("§fНазад")
            .show(player).then((r) => {
                if (r.canceled || r.selection === 4) { if (!r.canceled) openRosterList(player); return; }
                if (r.selection === 3) mob.remove();
                else setVindicatorRole(mob, ["ATK", "DEF", "GK"][r.selection]);
                openRosterList(player);
            }).catch(() => {});
    } else if (entry.type === "PIG") {
        form.button("§cРоль: Завершающий [FIN]").button("§bРоль: Плеймейкер [PM]").button("§fРоль: Защитник [DEF]").button("§eРоль: Вратарь [GK]").button("§cУдалить с поля").button("§fНазад")
            .show(player).then((r) => {
                if (r.canceled || r.selection === 5) { if (!r.canceled) openRosterList(player); return; }
                if (r.selection === 4) mob.remove();
                else setPiglinRole(mob, ["FIN", "PM", "DEF", "GK"][r.selection]);
                openRosterList(player);
            }).catch(() => {});
    } else if (entry.type === "GOLEM") {
        form.button("§9Команда: Синие").button("§cКоманда: Красные").button("§cУдалить с поля").button("§fНазад")
            .show(player).then((r) => {
                if (r.canceled || r.selection === 3) { if (!r.canceled) openRosterList(player); return; }
                if (r.selection === 2) mob.remove();
                else golemTeams.set(mob.id, r.selection === 0 ? "BLUE" : "RED");
                openRosterList(player);
            }).catch(() => {});
    }
}

function openRoleChangeNearby(player) {
    const near = player.dimension.getEntities({ location: player.location, maxDistance: 3.5 })
        .filter(e => e.typeId === "minecraft:vindicator" || e.typeId === "minecraft:piglin" || e.typeId === "minecraft:iron_golem");
    if (near.length === 0) { player.onScreenDisplay.setActionBar("§cРядом (r=3) нет мобов!"); return; }
    const mob = near[0];
    const t = mob.typeId === "minecraft:vindicator" ? "VIND" : mob.typeId === "minecraft:piglin" ? "PIG" : "GOLEM";
    openManageSingleEntity(player, { type: t, entity: mob });
}
function openCameraTrainingMenu(player) {
    new ActionFormData()
        .title("§l§bTV-Камера и Тренировка")
        .body("§eПуть: §fМеню / Камера и Тренировка\n§fКамера сама поворачивает взгляд,\nдвигаться можно свободно:")
        .button("§bКамера: Следить за МЯЧОМ")
        .button("§bКамера: Следить за ВЛАДЕЮЩИМ")
        .button("§cВыключить TV-Камеру")
        .button(`§aТренировка (ГК + Стенка): ${trainingMode ? "§aВКЛ" : "§cВЫКЛ"}`)
        .button("§fНазад")
        .show(player).then((res) => {
            if (res.canceled || res.selection === 4) { if (!res.canceled) openMatchMenu(player); return; }
            if (res.selection === 0) { cameraMode.set(player.id, "BALL"); player.onScreenDisplay.setActionBar("§bКамера следит за мячом (Присед = выход)"); }
            else if (res.selection === 1) { cameraMode.set(player.id, "HOLDER"); player.onScreenDisplay.setActionBar("§bКамера следит за игроком с мячом"); }
            else if (res.selection === 2) { cameraMode.delete(player.id); player.onScreenDisplay.setActionBar("§7TV-Камера выключена"); }
            else if (res.selection === 3) startTrainingMode(player);
            openCameraTrainingMenu(player);
        }).catch(() => {});
}

function openEncyclopediaMenu(player) {
    new ActionFormData()
        .title("§l§6Энциклопедия V43")
        .body("§eПуть: §fМеню / Энциклопедия\n§fВыберите раздел справочника:")
        .button("§9Синие (Поборники)", "textures/items/egg_vindicator")
        .button("§cКрасные (Пиглины)", "textures/items/spawn_egg_piglin")
        .button("§fСупер-игрок (Голем) и Вратари", "textures/items/spawn_egg_iron_golem")
        .button("§eОглушения и Предметы игрока", "textures/items/blaze_powder")
        .button("§fНазад")
        .show(player).then((res) => {
            if (res.canceled || res.selection === 4) { if (!res.canceled) openMatchMenu(player); return; }
            const pages = [
                {
                    t: "§l§9Синие (Поборники)",
                    b: [
                        "§eПуть: §fМеню / Энциклопедия / Синие",
                        "§fКомандный стиль: высокие пасы,",
                        "§fсерия Тики-Така и режим Навал.",
                        "",
                        "§6[Атакующий — ATK | Золотой шлем]",
                        "§eЗащита: 2/5 | Пас: 4/5 | Удар: 4/5",
                        "§eОбвод: 3/5 | Скорость: 3/5",
                        "§f• Скорость: 0.19 (в прессинге 0.22).",
                        "§f• Шанс отбора: 55% (на рывке 92%).",
                        "§f• Дистанция: 28м (34м большая).",
                        "§f• Приёмы: Таранный (1.95), Прямой",
                        "§f  (2.65), Топ-спин (2.15), Кручёные",
                        "§f  (1.55), высокие пасы (подъём 0.46),",
                        "§f  рывок к мячу (КД 15с).",
                        "",
                        "§9[Защитник — DEF | Железный шлем]",
                        "§eЗащита: 5/5 | Пас: 4/5 | Удар: 2/5",
                        "§eОбвод: 2/5 | Скорость: 3/5",
                        "§f• Скорость: 0.18 (в прессинге 0.22).",
                        "§f• Шанс отбора: 92% (глушит врага на",
                        "§f  1.2с). Пробивает дриблинг-блок.",
                        "§f• Приёмы: вынос (0.46), рывок (15с),",
                        "§f  Навал (идёт в атаку при -2 голах).",
                        "",
                        "§b[Спецприём: Тики-Така]",
                        "§f• КД: 37.5с. Серия из 3 быстрых пасов",
                        "§f  в одно касание (нельзя перехватить)."
                    ].join("\n")
                },
                {
                    t: "§l§cКрасные (Пиглины)",
                    b: [
                        "§eПуть: §fМеню / Энциклопедия / Красные",
                        "§fИгра вокруг снайпера с финтами.",
                        "",
                        "§c[Завершающий — FIN | Золотой шлем]",
                        "§eЗащита: 1/5 | Пас: 1/5 | Удар: 5/5",
                        "§eОбвод: 1/5 | Скорость: 3/5",
                        "§f• Экипировка: Огненный стержень.",
                        "§f• Скорость: 0.16 с мячом / 0.21 без.",
                        "§f• Шанс отбора: 55% (сам теряет легко).",
                        "§f• Дистанция: 30м (35м большая арена).",
                        "§f• Приёмы: единственный бьёт в створ;",
                        "§f  Таранный (1.95), Прямой (2.65),",
                        "§f  Кручёные (1.55). Ждёт пас в 15м.",
                        "",
                        "§b[Плеймейкер — PM | Алмазный шлем]",
                        "§eЗащита: 2/5 | Пас: 5/5 | Удар: 0/5",
                        "§eОбвод: 5/5 | Скорость: 4/5",
                        "§f• Экипировка: Осколок аметиста.",
                        "§f• Скорость: 0.21 (+ Speed I на финте).",
                        "§f• Шанс отбора: 55% (на рывке 92%).",
                        "§f• Приёмы: ведёт мяч до 34м и пасует",
                        "§f  FIN; короткие развороты (Ускорение",
                        "§f  себе, Замедление врагам); блок (8с)",
                        "§f  срывает отбор короткой Радугой.",
                        "",
                        "§7[Защитник — DEF | Железный шлем]",
                        "§eЗащита: 5/5 | Пас: 3/5 | Удар: 1/5",
                        "§f• Скорость: 0.18 (0.21 при отборе).",
                        "§f• Шанс отбора: 92%, пробивает блок.",
                        "§f• Приёмы: пас PM, блок (8с) + Радуга."
                    ].join("\n")
                },
                {
                    t: "§l§fГолем и Вратари",
                    b: [
                        "§eПуть: §fМеню / Энциклопедия / Голем",
                        "",
                        "§f[Железный Голем — SUPER]",
                        "§eЗащита: 5/5 | Пас: 3/5 | Удар: 5/5",
                        "§eОбвод: 5/5 | Скорость: 5/5",
                        "§f• Скорость: 0.26 (быстрее всех).",
                        "§f• Шанс отбора: 92% (на рывке 100%,",
                        "§f  пробивает любой дриблинг-блок).",
                        "§f• Дистанция удара: 36м от ворот.",
                        "§f• Приёмы: Пушка (сила 3.0, подъём",
                        "§f  0.22); Дриблинг-блок (КД 8с, глушит",
                        "§f  врага на 1.0с); «Бульдозер» (КД 12с,",
                        "§f  подброс/толчок в радиусе 1.5м);",
                        "§f  «Обычный рывок» (КД 8с). Пауза между",
                        "§f  двумя рывками: 1.5 сек.",
                        "",
                        "§6[Вратари — GK | Щит в руке]",
                        "§eРеакция: 4/5 | Вынос: 5/5 | Скор: 2/5",
                        "§f• Скорость: 0.14–0.16. Хитбокс: 1.35м.",
                        "§f• Шанс сейва: 100% в радиусе.",
                        "§f• Дистанция выхода: зона 12x22 блока.",
                        "§f• Приёмы: подбор медленного мяча в",
                        "§f  руки + пас из ворот; вынос быстрого",
                        "§f  к центру (отлетает на 1м с дымом)."
                    ].join("\n")
                },
                {
                    t: "§l§eОглушения и Предметы",
                    b: [
                        "§eПуть: §fМеню / Энциклопедия / Предметы",
                        "",
                        "§c[Система оглушений]",
                        "§f1. Успешный отбор: бывший владелец",
                        "§f   замирает на 1.2с (24 тика).",
                        "§f2. Неудачный отбор: нападавший",
                        "§f   замирает на 0.9с (18 тиков).",
                        "§f3. Блок Голема: враг глушится на 1.0с.",
                        "",
                        "§a[Предметы игрока]",
                        "§f• Уголь (Таранный): сила 1.95, навес",
                        "§f  0.36, толчок 2.0м (не сносит ГК).",
                        "§f• Порошок (Топ-спин): сила 2.15,",
                        "§f  кручение вниз -0.065 + отскок.",
                        "§f• Палка (Прямой): сила 2.65, подъём 0.14.",
                        "§f• Стержень (Радуга): КД 10с. Переброс",
                        "§f  0.65 без отскока, 0.2с иммунитет.",
                        "§f• Аметист / Эхо: кручёные (1.35).",
                        "§f• Слизь: прыгучий отскок вбок (6с).",
                        "§f• Лапка: КД 14с. Выпад вбок с уводом",
                        "§f  мяча (1.3м) + 0.2с иммунитет.",
                        "§f• Сахар: КД 10с. Авто-подбор в 1.3м",
                        "§f  + возврат прошлого слота руки.",
                        "§f• Щит: гасит мяч в 0. Удар по мобу =",
                        "§f  назначить/вернуть роль ГК."
                    ].join("\n")
                }
            ][res.selection];

            new ActionFormData().title(pages.t).body(pages.b).button("§fНазад").show(player)
                .then((r) => { if (!r.canceled) openEncyclopediaMenu(player); }).catch(() => {});
        }).catch(() => {});
}

function openChangelogMenu(player) {
    const logText = [
        "§eПуть: §fМеню / Лог обновлений",
        "§6§l=== Версия V43 (Текущая) ===",
        "§f• Починил ИИ мобов и тренировку.",
        "§f• Исправил прогрузку арены 200x100 и",
        "§f  сделал сплошную дугу разметки.",
        "§f• Добавил Компаратор (запрет умений),",
        "§f  Энциклопедию, блокировку ворот и",
        "§f  кнопку [OP] удаления tickingarea.",
        "§f• Обновил Топ-спин (кручение вниз),",
        "§f  Радугу (КД 10с), Лапку (КД 14с) и",
        "§f  Сахар (авто-подбор 1.3м + слот)."
    ].join("\n");

    new ActionFormData().title("§l§5Лог обновлений").body(logText).button("§fНазад").show(player)
        .then((r) => { if (!r.canceled) openMatchMenu(player); }).catch(() => {});
}
const SKILL_LIST = [
    { key: "coal", name: "Уголь (Таранный удар)" },
    { key: "blaze_powder", name: "Порошок (Топ-спин)" },
    { key: "stick", name: "Палка (Прямой удар)" },
    { key: "blaze_rod", name: "Стержень (Финт Радуга)" },
    { key: "amethyst_shard", name: "Аметист (Кручёный влево)" },
    { key: "echo_shard", name: "Эхо (Кручёный вправо)" },
    { key: "slime_ball", name: "Слизь (Прыгучий удар)" },
    { key: "rabbit_foot", name: "Лапка (Выпад вбок)" },
    { key: "sugar", name: "Сахар (Рывок)" },
    { key: "shield", name: "Щит (Приём мяча)" },
    { key: "ram_shot", name: "[Мобы] Таранный удар" },
    { key: "power_shot", name: "[Мобы] Прямой / Пушка" },
    { key: "curve_shot", name: "[Мобы] Кручёный удар" },
    { key: "top_spin", name: "[Мобы] Топ-спин" },
    { key: "dash", name: "[Мобы] Рывок" },
    { key: "dribble_block", name: "[Мобы] Дриблинг-блок" },
    { key: "tiki_taka", name: "[Синие] Тики-Така" },
    { key: "bulldozer", name: "[Голем] Бульдозер" }
];

function openAdminBanMenu(player) {
    new ActionFormData()
        .title("§l§cАдмин: Запрет умений")
        .body("§eПуть: §fАдмин / Главная\n§fУправление блокировкой умений:")
        .button("§9Команда Синих (Поборники)", "textures/items/egg_vindicator")
        .button("§cКоманда Красных (Пиглины)", "textures/items/spawn_egg_piglin")
        .button("§fЖелезные Големы", "textures/items/spawn_egg_iron_golem")
        .button("§aЖивые игроки (изъятие предметов)", "textures/items/emerald")
        .button("§4Общий запрет для ВСЕХ на поле")
        .button("§eСбросить все запреты")
        .show(player).then((res) => {
            if (res.canceled) return;
            if (res.selection === 4) { openGlobalBanSelect(player); return; }
            if (res.selection === 5) {
                globalBannedSkills.clear(); entityBannedSkills.clear();
                for (const pl of player.dimension.getPlayers()) giveNamedKit(pl);
                player.onScreenDisplay.setActionBar("§aВсе запреты сброшены, предметы возвращены!");
                openAdminBanMenu(player);
                return;
            }
            openAdminEntityList(player, ["VIND", "PIG", "GOLEM", "PLAYER"][res.selection]);
        }).catch(() => {});
}

function openGlobalBanSelect(player) {
    const form = new ActionFormData()
        .title("§l§4Общий запрет умений")
        .body("§eПуть: §fАдмин / Общий запрет\n§fНажмите для вкл/выкл запрета всем:");
    for (const sk of SKILL_LIST) {
        const active = globalBannedSkills.has(sk.key);
        form.button(`${active ? "§c[ЗАПРЕЩЕНО]" : "§a[РАЗРЕШЕНО]"} §f${sk.name}`);
    }
    form.button("§fНазад").show(player).then((res) => {
        if (res.canceled || res.selection === SKILL_LIST.length) { if (!res.canceled) openAdminBanMenu(player); return; }
        const key = SKILL_LIST[res.selection].key;
        if (globalBannedSkills.has(key)) globalBannedSkills.delete(key); else globalBannedSkills.add(key);
        for (const pl of player.dimension.getPlayers()) enforceBannedItems(pl);
        openGlobalBanSelect(player);
    }).catch(() => {});
}
function openAdminEntityList(player, group) {
    const dim = player.dimension, list = [];
    const form = new ActionFormData().title("§l§cВыбор цели").body(`§eПуть: §fАдмин / ${group}`);

    if (group === "VIND") for (const v of dim.getEntities({ type: "minecraft:vindicator" }).filter(e => e.isValid())) { list.push({ id: v.id, name: getVindInfo(v).base }); form.button(`§9${getVindInfo(v).base} §e#${v.id}`); }
    else if (group === "PIG") for (const p of dim.getEntities({ type: "minecraft:piglin" }).filter(e => e.isValid())) { list.push({ id: p.id, name: getPigInfo(p).base }); form.button(`§c${getPigInfo(p).base} §e#${p.id}`); }
    else if (group === "GOLEM") for (const g of dim.getEntities({ type: "minecraft:iron_golem" }).filter(e => e.isValid())) { list.push({ id: g.id, name: `Голем #${g.id}` }); form.button(`§fГолем (${getGolemTeam(g)}) §e#${g.id}`); }
    else for (const pl of dim.getPlayers()) { list.push({ id: pl.id, name: pl.name, isPlayer: true, entity: pl }); form.button(`§a${pl.name}`); }

    form.button("§fНазад").show(player).then((res) => {
        if (res.canceled || res.selection === list.length) { if (!res.canceled) openAdminBanMenu(player); return; }
        openEntitySkillToggle(player, group, list[res.selection]);
    }).catch(() => {});
}

function openEntitySkillToggle(player, group, target) {
    if (!entityBannedSkills.has(target.id)) entityBannedSkills.set(target.id, new Set());
    const banSet = entityBannedSkills.get(target.id);
    const form = new ActionFormData().title(`§l§cЗапреты: ${target.name}`).body(`§eПуть: §fАдмин / ${group} / ${target.name}`);

    for (const sk of SKILL_LIST) form.button(`${banSet.has(sk.key) ? "§c[ЗАПРЕЩЕНО]" : "§a[РАЗРЕШЕНО]"} §f${sk.name}`);
    form.button("§fНазад").show(player).then((res) => {
        if (res.canceled || res.selection === SKILL_LIST.length) { if (!res.canceled) openAdminEntityList(player, group); return; }
        const key = SKILL_LIST[res.selection].key;
        if (banSet.has(key)) banSet.delete(key); else banSet.add(key);
        if (target.isPlayer && target.entity.isValid()) enforceBannedItems(target.entity);
        openEntitySkillToggle(player, group, target);
    }).catch(() => {});
}

function clearAllBalls(player) {
    for (const t of player.dimension.getEntities({ type: "minecraft:tnt" })) {
        [kickCooldowns, lastVelocities, ballTrails, ballTimers, superBounceTimers, baroBalls, boostBalls, rainbowBalls, noBounceBalls, floorBounceBalls, tikiTakaBalls, protectedBallUntil].forEach(m => m.delete(t.id));
        t.remove();
    }
    gkHeldBall.clear();
    player.onScreenDisplay.setActionBar("§cВсе мячи удалены с поля!");
}

function spawnSuperGolem(player, team) {
    const c = stadiumData.center || player.location, pos = { x: c.x + (team === "BLUE" ? -16 : 16), y: c.y, z: c.z };
    const g = player.dimension.spawnEntity("minecraft:iron_golem", pos);
    golemTeams.set(g.id, team);
    playFieldSound(player.dimension, "mob.irongolem.hit", pos, { pitch: 0.9, volume: 1.3 });
    world.sendMessage(`§f§l[ТРАНСФЕР] §eСупер-игрок §fЖелезный Голем §eприсоединился к команде ${team === "BLUE" ? "§9Синих" : "§cКрасных"}§e!`);
}

function startTrainingMode(player) {
    trainingMode = !trainingMode;
    if (!trainingMode) { player.onScreenDisplay.setActionBar("§7Режим тренировки выключен"); return; }
    metavisionPlayers.delete(player.id); cameraMode.delete(player.id);
    const dim = player.dimension, c = stadiumData.center || player.location, hx = stadiumData.halfX || 50;
    for (const m of ["minecraft:vindicator", "minecraft:piglin", "minecraft:iron_golem"]) for (const e of dim.getEntities({ type: m })) e.remove();
    gkIds.clear(); gkHeldBall.clear();

    const gk = dim.spawnEntity("minecraft:piglin", { x: c.x + hx - 3, y: c.y, z: c.z });
    gkIds.add(gk.id);
    for (const dz of [-3, 0, 3]) {
        const wall = dim.spawnEntity("minecraft:vindicator", { x: c.x + hx - 16, y: c.y, z: c.z + dz });
        setVindicatorRole(wall, "DEF");
    }
    clearAllBalls(player); spawnBall(player);
    player.onScreenDisplay.setActionBar("§aРежим тренировки ВКЛ (Вратарь + Стенка)");
}

function spawnTeamsMirror(player, isEight) {
    resetVindicatorNumbers(); resetPiglinNumbers(); resetGolems(); trainingMode = false;
    const dim = player.dimension, c = stadiumData.center || { x: Math.floor(player.location.x), y: Math.floor(player.location.y), z: Math.floor(player.location.z) };
    const hx = stadiumData.halfX || 50, hz = stadiumData.halfZ || 25;
    gkIds.clear(); gkHeldBall.clear();
    for (const m of ["minecraft:vindicator", "minecraft:piglin", "minecraft:iron_golem"]) for (const e of dim.getEntities({ type: m })) e.remove();

    const vGk = dim.spawnEntity("minecraft:vindicator", { x: c.x - hx + 3, y: c.y, z: c.z }); gkIds.add(vGk.id);
    const pGk = dim.spawnEntity("minecraft:piglin", { x: c.x + hx - 3, y: c.y, z: c.z }); gkIds.add(pGk.id);

    const offsets = isEight ? [[28, 0], [18, -14], [18, 14], [10, -8], [10, 8], [10, 0], [22, -6]] : [[26, 0], [14, -10], [14, 10]];
    for (const [ox, oz] of offsets) {
        const clampedZ = Math.max(-hz + 4, Math.min(hz - 4, oz));
        dim.spawnEntity("minecraft:vindicator", { x: c.x - ox, y: c.y, z: c.z + clampedZ });
        dim.spawnEntity("minecraft:piglin", { x: c.x + ox, y: c.y, z: c.z + clampedZ });
    }
    playFieldSound(dim, "random.levelup", player.location, { pitch: 1.2, volume: 1.5 });
    world.sendMessage(`§a§l[СОСТАВЫ] §eЗеркальный спавн §f${isEight ? "8 на 8" : "4 на 4"} §eготов!`);
}
world.afterEvents.entityHitEntity.subscribe((e) => {
    const p = e.damagingEntity, t = e.hitEntity;
    if (!p || p.typeId !== "minecraft:player" || !t || getHeldItemId(p) !== "minecraft:shield") return;
    if (t.typeId !== "minecraft:vindicator" && t.typeId !== "minecraft:piglin") return;

    const isVind = t.typeId === "minecraft:vindicator";
    if (gkIds.has(t.id)) {
        gkIds.delete(t.id); gkHeldBall.delete(t.id);
        if (isVind) setVindicatorRole(t, vindPrevRoleBeforeGk.get(t.id) || "ATK");
        else setPiglinRole(t, pigPrevRoleBeforeGk.get(t.id) || "PM");
        p.onScreenDisplay.setActionBar("§eМобу возвращена его прежняя роль!");
    } else {
        if (isVind) vindPrevRoleBeforeGk.set(t.id, getVindInfo(t).role);
        else pigPrevRoleBeforeGk.set(t.id, getPigInfo(t).role);
        gkIds.add(t.id);
        try { t.runCommand("replaceitem entity @s slot.armor.head 0 air"); t.runCommand("replaceitem entity @s slot.weapon.mainhand 0 shield 1"); } catch (err) {}
        playFieldSound(p.dimension, "item.shield.block", t.location, { pitch: 1.2, volume: 1.2 });
        p.onScreenDisplay.setActionBar("§6§lНазначен ВРАТАРЬ [GK]!");
    }
});

world.afterEvents.itemUse.subscribe((e) => {
    const id = e.itemStack?.typeId, p = e.source;
    if (id === "minecraft:book") openMatchMenu(p);
    else if (id === "minecraft:comparator") openAdminBanMenu(p);
    else if (id === "minecraft:feather") spawnBall(p);
    else if (id === "minecraft:sugar") doDash(p);
    else if (id === "minecraft:rabbit_foot") doSideFeint(p);
    else if (id === "minecraft:goat_horn") startMatch(p);
    else if (id === "minecraft:brick") buildStadium(p, false);
    else if (id === "minecraft:compass") toggleMetavision(p);
    else if (id === "minecraft:nether_star") spawnTeamsMirror(p, false);
});

function doSideFeint(p) {
    if (isSkillBanned(p.id, "rabbit_foot")) { p.onScreenDisplay.setActionBar("§cУмение заблокировано!"); return; }
    const now = system.currentTick, left = (sideFeintCooldowns.get(p.id) || 0) - now;
    if (left > 0) { p.onScreenDisplay.setActionBar(`§cДриблинг-выпад: ${(left / 20).toFixed(1)}с`); return; }
    sideFeintCooldowns.set(p.id, now + 280);

    const ball = p.dimension.getEntities({ type: "minecraft:tnt" }).find(t => t.isValid());
    const v = p.getViewDirection(), vLen = Math.hypot(v.x, v.z) || 1, vx = v.x / vLen, vz = v.z / vLen;
    let side = 1;
    if (ball) {
        const cross = vx * (ball.location.z - p.location.z) - vz * (ball.location.x - p.location.x);
        side = cross >= 0 ? -1 : 1;
    }

    const sideX = -vz * side, sideZ = vx * side;
    startDashTrack(p, 12);
    try {
        p.applyKnockback(sideX, sideZ, 2.7, 0.35);
        p.dimension.spawnParticle("minecraft:cloud_particle", { x: p.location.x, y: p.location.y + 0.5, z: p.location.z });
        playFieldSound(p.dimension, "mob.enderdragon.flap", p.location, { pitch: 1.6, volume: 0.9 });

        if (ball) {
            const bx = ball.location.x - p.location.x, bz = ball.location.z - p.location.z, dist = Math.hypot(bx, bz) || 1;
            const dot = (bx / dist) * vx + (bz / dist) * vz, owner = ballOwner.get(ball.id);
            if (1.3 >= dist && dot > 0.35 && (!owner || owner.id === p.id)) {
                const teamTag = matchConfig.playerTeam === "BLUE" ? "VINDICATOR" : matchConfig.playerTeam === "RED" ? "PIGLIN" : "PLAYER";
                setOwner(ball, p, teamTag, `§e${p.name}`);
                lastTouchBy.set(ball.id, `§e${p.name}`); lastTouchEntityId.set(ball.id, p.id);
                protectedBallUntil.set(ball.id, now + 4);
                ball.clearVelocity();
                ball.applyImpulse({ x: sideX * 1.15 + vx * 0.35, y: 0.14, z: sideZ * 1.15 + vz * 0.35 });
                p.onScreenDisplay.setActionBar("§6§lДРИБЛИНГ-ВЫПАД С МЯЧОМ!");
                return;
            }
        }
        p.onScreenDisplay.setActionBar("§6§lВЫПАД В СТОРОНУ!");
    } catch (e) {}
}

function toggleMetavision(p) {
    if (metavisionPlayers.has(p.id)) { metavisionPlayers.delete(p.id); p.onScreenDisplay.setActionBar("§7Тактический обзор: §cВЫКЛ"); }
    else { metavisionPlayers.add(p.id); playFieldSound(p.dimension, "beacon.activate", p.location, { pitch: 1.6, volume: 1.0 }); p.onScreenDisplay.setActionBar("§b§lТАКТИЧЕСКИЙ ОБЗОР: ВКЛ"); }
}

function startMatch(referee) {
    clearAllBalls(referee); score.red = 0; score.blue = 0; trainingMode = false;
    for (const p of referee.dimension.getPlayers()) giveNamedKit(p);
    playFieldSound(referee.dimension, "horn.call.0", referee.location, { volume: 2.0, pitch: 1.0 });
    world.sendMessage("§6§l[СУДЬЯ] §eМатч начался! Счёт §c0 §7: §90§e!");
    if (stadiumData.center) referee.dimension.runCommand(`summon tnt ${stadiumData.center.x} ${stadiumData.center.y} ${stadiumData.center.z}`);
    else spawnBall(referee);
}

function doDash(p) {
    if (isSkillBanned(p.id, "sugar")) { p.onScreenDisplay.setActionBar("§cУмение заблокировано!"); return; }
    const now = system.currentTick, passed = now - (dashCooldowns.get(p.id) || -200);
    if (200 > passed) { p.onScreenDisplay.setActionBar(`§cРывок: ${((200 - passed) / 20).toFixed(1)}с`); return; }
    dashCooldowns.set(p.id, now); sugarDashActiveUntil.set(p.id, now + 12); startDashTrack(p, 12);

    const savedSlot = prevNonSugarSlot.get(p.id);
    if (savedSlot !== undefined && p.selectedSlotIndex !== savedSlot) {
        try { p.selectedSlotIndex = savedSlot; } catch (e) {}
    }

    const v = p.getViewDirection();
    try {
        p.applyKnockback(v.x, v.z, 3.4, 0.45);
        p.dimension.spawnParticle("minecraft:cloud_particle", { x: p.location.x, y: p.location.y + 0.5, z: p.location.z });
        playFieldSound(p.dimension, "mob.enderdragon.flap", p.location, { pitch: 1.4, volume: 0.9 });
        p.onScreenDisplay.setActionBar("§f§lРЫВОК!");
    } catch (e) {}
}

world.beforeEvents.explosion.subscribe((event) => {
    const src = event.source;
    if (!src || src.typeId !== "minecraft:tnt") return;
    event.cancel = true;
    const loc = src.location, dim = event.dimension;
    system.run(() => {
        if (src.isValid()) {
            [kickCooldowns, lastVelocities, ballTrails, ballTimers, superBounceTimers, baroBalls, boostBalls, rainbowBalls, noBounceBalls, floorBounceBalls, tikiTakaBalls, protectedBallUntil].forEach(m => m.delete(src.id));
            src.remove();
        }
        dim.spawnParticle("minecraft:huge_explosion_emitter", loc);
        playFieldSound(dim, "random.explode", loc, { volume: 1.5, pitch: 1.0 });
        for (const p of dim.getPlayers({ location: loc, maxDistance: 8 })) {
            const dx = p.location.x - loc.x, dz = p.location.z - loc.z, dist = Math.sqrt(dx * dx + dz * dz) || 1;
            try { p.applyKnockback(dx / dist, dz / dist, 1.8, 1.3); p.addEffect("resistance", 200, { amplifier: 4, showParticles: false }); } catch (e) {}
        }
    });
});

system.runInterval(() => {
    const dim = world.getDimension("overworld"), players = dim.getPlayers(), now = system.currentTick;
    const tnts = dim.getEntities({ type: "minecraft:tnt" }), ball = tnts.find(t => t.isValid());

    if (trainingMode && !ball && players.length > 0) {
        if (trainingRespawnTick === 0) trainingRespawnTick = now + 40;
        else if (now >= trainingRespawnTick) { trainingRespawnTick = 0; spawnBall(players[0]); }
    }

    for (const p of players) {
        const held = getHeldItemId(p);
        if (held !== "minecraft:sugar") prevNonSugarSlot.set(p.id, p.selectedSlotIndex);

        const tLabel = matchConfig.playerTeam === "BLUE" ? "§9[СИНИЕ]" : matchConfig.playerTeam === "RED" ? "§c[КРАСНЫЕ]" : "§a[ИГРОК]";
        try { p.nameTag = `${tLabel} §f${p.name}`; } catch (e) {}

        const cam = cameraMode.get(p.id);
        if (cam && ball) {
            if (p.isSneaking) { cameraMode.delete(p.id); p.onScreenDisplay.setActionBar("§7TV-Камера выключена"); }
            else {
                let targetLoc = ball.location;
                if (cam === "HOLDER") {
                    const owner = ballOwner.get(ball.id);
                    const holder = owner ? world.getEntity(owner.id) : null;
                    if (holder && holder.isValid()) targetLoc = holder.location;
                }
                try { p.teleport(p.location, { facingLocation: targetLoc }); } catch (e) {}
            }
        }

        const prev = sneakState.get(p.id) || { wasSneaking: false, lastTapTick: 0 };
        if (p.isSneaking && !prev.wasSneaking) {
            if (["minecraft:book", "minecraft:comparator", "minecraft:feather", "minecraft:sugar", "minecraft:rabbit_foot", "minecraft:brick", "minecraft:compass", "minecraft:nether_star"].includes(held)) {
                if (15 > now - prev.lastTapTick) {
                    if (held === "minecraft:book") openMatchMenu(p);
                    else if (held === "minecraft:comparator") openAdminBanMenu(p);
                    else if (held === "minecraft:feather") spawnBall(p);
                    else if (held === "minecraft:sugar") doDash(p);
                    else if (held === "minecraft:rabbit_foot") doSideFeint(p);
                    else if (held === "minecraft:brick") buildStadium(p, false);
                    else if (held === "minecraft:compass") toggleMetavision(p);
                    else if (held === "minecraft:nether_star") spawnTeamsMirror(p, false);
                    prev.lastTapTick = 0;
                } else prev.lastTapTick = now;
            } else if (matchConfig.playerTeam !== "NONE") {
                if (matchConfig.playerTeam === "BLUE") { vindPassRequest.playerId = p.id; vindPassRequest.untilTick = now + 80; }
                else { pigPassRequest.playerId = p.id; pigPassRequest.untilTick = now + 80; }
                golemPassRequest.playerId = p.id; golemPassRequest.untilTick = now + 80;
                dim.spawnParticle("minecraft:villager_happy", { x: p.location.x, y: p.location.y + 1.2, z: p.location.z });
                p.onScreenDisplay.setActionBar("§a§lЗАПРОС ПАСА ОТПРАВЛЕН СОЮЗНИКАМ!");
            }
        }
        prev.wasSneaking = p.isSneaking; sneakState.set(p.id, prev);
    }
    runFieldLoop(dim, players, metavisionPlayers);
}, 1);