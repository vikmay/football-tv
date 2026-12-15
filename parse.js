const fs = require("fs");
const { isLiveStatus, isLiveMatch, isFinishedStatus } = require("./match-status.js");


/**
 * Fetch matches for both leagues.
 * Strategy:
 * - UPL: Flashscore.ua fixtures + results; official calendar as backup
 * - Champions League: Flashscore.ua + TheSportsDB fallback
 * - Extra competitions: Ukrainian clubs in European cups + Ukraine national team in international competitions
 * - Backup source: Flashscore fixtures pages when primary sources miss matches
 * - Keep only matches within ±DATE_WINDOW_DAYS days
 */

const DATE_WINDOW_DAYS = 8;
const UPL_CHAMPIONSHIP_ID = process.env.UPL_CHAMPIONSHIP_ID || "432";
const REFRESH_META_FILE = "matches.meta.json";
const DEFAULT_REFRESH_TTL_MINUTES = 120;
const ACTIVE_REFRESH_TTL_MINUTES = 10;
const LIVE_REFRESH_TTL_MINUTES = 5;
const FORCE_REFRESH_ARGS = new Set(["--force", "--refresh", "--refresh-now"]);

function readExistingMatches() {
  const fallback = { "УПЛ": [], "Ліга чемпіонів": [], "Кубок України": [], "Таблиця УПЛ": [] };
  try {
    return JSON.parse(fs.readFileSync("matches.json", "utf8"));
  } catch (e) {
    console.warn("⚠️ Could not read existing matches.json");
    return fallback;
  }
}

function readRefreshMeta() {
  try {
    return JSON.parse(fs.readFileSync(REFRESH_META_FILE, "utf8"));
  } catch (e) {
    return null;
  }
}

function writeRefreshMeta(meta) {
  fs.writeFileSync(REFRESH_META_FILE, JSON.stringify(meta, null, 2));
}

function isActiveWindowData(matchesData) {
  const todayIso = getKyivTodayIso();
  const tomorrowIso = shiftIsoDate(todayIso, 1);

  return Object.values(matchesData || {})
    .filter(Array.isArray)
    .flat()
    .some(match => match?.dateIso === todayIso || match?.dateIso === tomorrowIso);
}

function hasLiveMatches(matchesData) {
  const todayIso = getKyivTodayIso();

  return Object.values(matchesData || {})
    .filter(Array.isArray)
    .flat()
    .some(match =>
      isLiveMatch(match) ||
      (isLiveStatus(match?.status) && match?.dateIso === todayIso)
    );
}

function getRefreshTtlMinutes(matchesData) {
  if (hasLiveMatches(matchesData)) {
    return LIVE_REFRESH_TTL_MINUTES;
  }

  return isActiveWindowData(matchesData)
    ? ACTIVE_REFRESH_TTL_MINUTES
    : DEFAULT_REFRESH_TTL_MINUTES;
}

function isRefreshForced() {
  return process.argv.some(arg => FORCE_REFRESH_ARGS.has(arg)) || process.env.FORCE_REFRESH === "1";
}

function shouldReuseCachedMatches(matchesData) {
  if (isRefreshForced()) {
    return false;
  }

  const meta = readRefreshMeta();
  if (!meta?.lastUpdated) {
    return false;
  }

  const lastUpdatedMs = new Date(meta.lastUpdated).getTime();
  if (Number.isNaN(lastUpdatedMs)) {
    return false;
  }

  const ttlMinutes = typeof meta.ttlMinutes === "number" ? meta.ttlMinutes : getRefreshTtlMinutes(matchesData);
  const ageMinutes = (Date.now() - lastUpdatedMs) / 60000;

  return ageMinutes < ttlMinutes;
}

// Team name mapping for UPL and Ukrainian teams in other competitions
const canonicalUkrainianTeamNames = {
  // Dynamo
  "dynamo kyiv": "Динамо Київ",
  "dynamo kiev": "Динамо Київ",
  "dynamo (k)": "Динамо Київ",
  "dynamo (к)": "Динамо Київ",
  "динамо к.": "Динамо Київ",
  "динамо київ": "Динамо Київ",
  "динамо (київ)": "Динамо Київ",
  "фк динамо київ": "Динамо Київ",

  // Shakhtar
  "shakhtar donetsk": "Шахтар Донецьк",
  "шахтар д.": "Шахтар Донецьк",
  "шахтар донецьк": "Шахтар Донецьк",
  "фк шахтар": "Шахтар Донецьк",

  // Karpaty
  "karpaty lviv": "Карпати Львів",
  "karpaty": "Карпати Львів",
  "карпати л.": "Карпати Львів",
  "карпати львів": "Карпати Львів",
  "карпати": "Карпати Львів",
  "фк карпати": "Карпати Львів",

  // Chornomorets
  "chornomorets": "Чорноморець Одеса",
  "chornomorets odesa": "Чорноморець Одеса",
  "чорноморець одеса": "Чорноморець Одеса",
  "чорноморець": "Чорноморець Одеса",
  "фк чорноморець": "Чорноморець Одеса",

  // Veres
  "veres rivne": "Верес Рівне",
  "veres": "Верес Рівне",
  "верес рівне": "Верес Рівне",
  "верес": "Верес Рівне",
  "фк верес": "Верес Рівне",

  // Kharkiv / FC Kharkiv
  "fc kharkiv": "ФК Харків",
  "kharkiv": "ФК Харків",
  "харків": "ФК Харків",
  "фк харків": "ФК Харків",

  // Metalist
  "fc metalist kharkiv": "Металіст Харків",
  "metalist kharkiv": "Металіст Харків",
  "metalist": "Металіст Харків",
  "металіст харків": "Металіст Харків",
  "металіст": "Металіст Харків",

  // Metalist 1925
  "metalist 1925 kharkiv": "Металіст 1925 Харків",
  "metalist 1925": "Металіст 1925 Харків",
  "metalist 1925 (х)": "Металіст 1925 Харків",
  "металіст 1925 харків": "Металіст 1925 Харків",
  "металіст 1925": "Металіст 1925 Харків",

  // Kryvbas
  "kryvbas kr": "Кривбас",
  "kryvbas kryvyi rih": "Кривбас",
  "kryvbas": "Кривбас",
  "кривбас кр": "Кривбас",
  "кривбас кривий ріг": "Кривбас",
  "кривбас": "Кривбас",
  "фк кривбас": "Кривбас",

  // Kolos
  "kolos kovalivka": "Колос Ковалівка",
  "kolos": "Колос Ковалівка",
  "колос ковалівка": "Колос Ковалівка",
  "колос": "Колос Ковалівка",
  "фк колос": "Колос Ковалівка",

  // Vorskla
  "vorskla poltava": "Ворскла Полтава",
  "vorskla": "Ворскла Полтава",
  "ворскла полтава": "Ворскла Полтава",
  "ворскла": "Ворскла Полтава",
  "фк ворскла": "Ворскла Полтава",

  // Oleksandriya
  "oleksandriya": "Олександрія",
  "olexandriya": "Олександрія",
  "fc oleksandriya": "Олександрія",
  "олександрія": "Олександрія",
  "фк олександрія": "Олександрія",

  // Zorya
  "zorya luhansk": "Зоря Луганськ",
  "зоря луганськ": "Зоря Луганськ",
  "фк зоря": "Зоря Луганськ",

  // Rukh
  "rukh lviv": "Рух Львів",
  "ruh lviv": "Рух Львів",
  "ruh": "Рух Львів",
  "рух": "Рух Львів",
  "рух львів": "Рух Львів",
  "фк рух": "Рух Львів",

  // Obolon
  "obolon-brovar kyiv": "Оболонь Київ",
  "obolon kyiv": "Оболонь Київ",
  "obolon kiev": "Оболонь Київ",
  "obolon-brovar": "Оболонь Київ",
  "obolon": "Оболонь Київ",
  "оболонь київ": "Оболонь Київ",
  "оболонь": "Оболонь Київ",
  "фк оболонь": "Оболонь Київ",

  // LNZ
  "lnz cherkaasy": "ЛНЗ Черкаси",
  "lnz cherkasy": "ЛНЗ Черкаси",
  "lnz": "ЛНЗ Черкаси",
  "лнз черкаси": "ЛНЗ Черкаси",
  "лнз": "ЛНЗ Черкаси",
  "фк лнз": "ЛНЗ Черкаси",

  // Epitsentr
  "epitsentr kamianets-podilsky": "Епіцентр",
  "epitsentr dunaivtsi": "Епіцентр",
  "epitsentr dunayivtsi": "Епіцентр",
  "fc epitsentr": "Епіцентр",
  "epicentr": "Епіцентр",
  "epitsentr": "Епіцентр",
  "епіцентр кам'янець-подільський": "Епіцентр",
  "епіцентр дунаївці": "Епіцентр",
  "епіцентр": "Епіцентр",
  "фк епіцентр": "Епіцентр",

  // Bukovyna
  "bukovyna chernevtsi": "Буковина Чернівці",
  "bukovyna": "Буковина Чернівці",
  "bukovyna (ч)": "Буковина Чернівці",
  "bukovina": "Буковина Чернівці",
  "bukovina (ch)": "Буковина Чернівці",
  "буковина чернівці": "Буковина Чернівці",
  "буковина": "Буковина Чернівці",
  "буковина (ч)": "Буковина Чернівці",
  "фк буковина": "Буковина Чернівці",

  // Chernihiv
  "chernihiv": "Чернігів",
  "chernihiv (ч)": "Чернігів",
  "чернігів": "Чернігів",
  "чернігів (ч)": "Чернігів",
  "фк чернігів": "Чернігів",

  // Minai
  "minai": "Минай",
  "mynai": "Минай",
  "минай": "Минай",
  "мінай": "Минай",
  "фк минай": "Минай",

  // Polissya
  "polissya zhytomyr": "Полісся Житомир",
  "polissya": "Полісся Житомир",
  "полісся житомир": "Полісся Житомир",
  "полісся ж.": "Полісся Житомир",
  "полісся": "Полісся Житомир",
  "фк полісся": "Полісся Житомир",

  // Inhulets
  "inhulets": "Інгулець",
  "інгулець петрове": "Інгулець",
  "інгулець": "Інгулець",
  "фк інгулець": "Інгулець",

  // Kudrivka
  "kudrivka": "Кудрівка",
  "fc kudrivka": "Кудрівка",
  "кудрівка": "Кудрівка",
  "фк кудрівка": "Кудрівка",

  // Poltava
  "poltava": "СК Полтава",
  "sc poltava": "СК Полтава",
  "полтава": "СК Полтава",
  "ск полтава": "СК Полтава",
  "фк полтава": "СК Полтава",

  // Livyi Bereh
  "livyi bereh": "Лівий Берег",
  "лівий берег": "Лівий Берег",
  "фк лівий берег": "Лівий Берег",

  // Agrobiznes
  "agrobiznes volochysk": "Агробізнес Волочиськ",
  "ahrobiznes volochysk": "Агробізнес Волочиськ",
  "agrobiznes": "Агробізнес Волочиськ",
  "ahrobiznes": "Агробізнес Волочиськ",
  "агробізнес": "Агробізнес Волочиськ",
  "ахробізнес": "Агробізнес Волочиськ",
  "агробізнес волочиськ": "Агробізнес Волочиськ",

  // Nyva
  "nyva ternopil": "Нива Тернопіль",
  "нива тернопіль": "Нива Тернопіль",
  "нива т.": "Нива Тернопіль",

  "ukraine": "Україна",
  "україна": "Україна"
};

const uplTeamNames = canonicalUkrainianTeamNames;

function getUplTeamName(englishName) {
  if (!englishName) return "";
  const raw = cleanExtractedText(String(englishName))
    .replace(/^[\s«"]+|[\s»"]+$/g, "")
    .trim();

  const lowerRaw = raw.toLowerCase();

  if (canonicalUkrainianTeamNames[lowerRaw]) {
    return canonicalUkrainianTeamNames[lowerRaw];
  }

  const stripped = raw.replace(/^(фк|fc|sc|ск)\s+/i, "").trim();
  const lowerStripped = stripped.toLowerCase();
  if (canonicalUkrainianTeamNames[lowerStripped]) {
    return canonicalUkrainianTeamNames[lowerStripped];
  }

  const hasForeignIndicator = /\((?:blr|cro|geo|rou|rus|kaz|cze|pol|lat|ltu|est|san|arm|aut|sui|den|nor|fin|sco|irl|eng|ger|fra|esp|ita|por|gre|cyp|srb|bih|mkd|kos|alb|mda|isl|ice|fai|gib|isr|aze|tur)\)/i.test(raw);

  const isDynamo = lowerRaw.includes("динамо") || lowerRaw.includes("dynamo") || lowerRaw.includes("dinamo");
  if (isDynamo) {
    const isKyiv = lowerRaw.includes("київ") || lowerRaw.includes("kyiv") || lowerRaw.includes("kiev") || lowerRaw.includes("(ukr)") || lowerRaw.includes("(укр)");
    const isForeignDynamo = hasForeignIndicator || lowerRaw.includes("мінськ") || lowerRaw.includes("minsk") || lowerRaw.includes("загреб") || lowerRaw.includes("zagreb") || lowerRaw.includes("тбілісі") || lowerRaw.includes("tbilisi") || lowerRaw.includes("батумі") || lowerRaw.includes("batumi") || lowerRaw.includes("брест") || lowerRaw.includes("brest") || lowerRaw.includes("москва") || lowerRaw.includes("moscow") || lowerRaw.includes("бухарест") || lowerRaw.includes("bucuresti") || /\b(м\.|б\.|з\.|тб\.)/i.test(raw);

    if (isKyiv) {
      return "Динамо Київ";
    }
    if (!isForeignDynamo && (lowerRaw === "динамо" || lowerRaw === "dynamo" || lowerRaw === "dinamo" || lowerStripped === "динамо" || lowerStripped === "dynamo" || lowerStripped === "dinamo")) {
      return "Динамо Київ";
    }
    return raw;
  }

  const isShakhtar = lowerRaw.includes("шахтар") || lowerRaw.includes("shakhtar") || lowerRaw.includes("shakhter");
  if (isShakhtar) {
    const isDonetsk = lowerRaw.includes("донецьк") || lowerRaw.includes("donetsk") || lowerRaw.includes("(ukr)");
    const isSoligorsk = hasForeignIndicator || lowerRaw.includes("солігорськ") || lowerRaw.includes("soligorsk") || lowerRaw.includes("salihorsk");
    if (isDonetsk) {
      return "Шахтар Донецьк";
    }
    if (!isSoligorsk && (lowerRaw === "шахтар" || lowerRaw === "shakhtar" || lowerStripped === "шахтар" || lowerStripped === "shakhtar")) {
      return "Шахтар Донецьк";
    }
    return raw;
  }

  if (lowerRaw.includes("карпати") || lowerRaw.includes("karpaty")) return "Карпати Львів";
  if (lowerRaw.includes("чорноморець") || lowerRaw.includes("chornomorets")) return "Чорноморець Одеса";
  if (lowerRaw.includes("верес") || lowerRaw.includes("veres")) return "Верес Рівне";

  if ((lowerRaw.includes("металіст") || lowerRaw.includes("metalist")) && lowerRaw.includes("1925")) {
    return "Металіст 1925 Харків";
  }
  if (lowerRaw.includes("харків") || lowerRaw.includes("kharkiv")) {
    if (lowerRaw.includes("металіст") || lowerRaw.includes("metalist")) {
      return "Металіст Харків";
    }
    return "ФК Харків";
  }

  if (lowerRaw.includes("кривбас") || lowerRaw.includes("kryvbas")) return "Кривбас";
  if (lowerRaw.includes("оболонь") || lowerRaw.includes("obolon")) return "Оболонь Київ";
  if (lowerRaw.includes("епіцентр") || lowerRaw.includes("epitsentr") || lowerRaw.includes("epicentr")) return "Епіцентр";
  if (lowerRaw.includes("полісся") || lowerRaw.includes("polissya")) return "Полісся Житомир";
  if (lowerRaw.includes("колос") || lowerRaw.includes("kolos")) return "Колос Ковалівка";
  if (lowerRaw.includes("ворскла") || lowerRaw.includes("vorskla")) return "Ворскла Полтава";

  const isZorya = lowerRaw.includes("зоря") || lowerRaw.includes("zorya") || lowerRaw.includes("zaria");
  if (isZorya) {
    if (!hasForeignIndicator && !lowerRaw.includes("бєльці") && !lowerRaw.includes("balti")) {
      return "Зоря Луганськ";
    }
    return raw;
  }

  if (/(?:^|[\s«"(])(?:рух|ruh|rukh)(?:$|[\s»").])/i.test(raw)) return "Рух Львів";
  if (lowerRaw.includes("лнз") || lowerRaw.includes("lnz")) return "ЛНЗ Черкаси";
  if (lowerRaw.includes("олександрія") || lowerRaw.includes("oleksandriya") || lowerRaw.includes("olexandriya")) return "Олександрія";
  if (lowerRaw.includes("буковина") || lowerRaw.includes("bukovyna") || lowerRaw.includes("bukovina")) return "Буковина Чернівці";
  if (lowerRaw.includes("кудрівка") || lowerRaw.includes("kudrivka")) return "Кудрівка";
  if (lowerRaw.includes("полтава") || lowerRaw.includes("poltava")) return "СК Полтава";
  if (lowerRaw.includes("чернігів") || lowerRaw.includes("chernihiv")) return "Чернігів";
  if (lowerRaw.includes("інгулець") || lowerRaw.includes("inhulets")) return "Інгулець";
  if (lowerRaw.includes("лівий берег") || lowerRaw.includes("livyi bereh")) return "Лівий Берег";
  if (lowerRaw.includes("минай") || lowerRaw.includes("мінай") || lowerRaw.includes("minai") || lowerRaw.includes("mynai")) return "Минай";

  const isNyva = lowerRaw.includes("нива") || lowerRaw.includes("nyva");
  if (isNyva) {
    if (!lowerRaw.includes("вінниця") && !lowerRaw.includes("vinnytsia")) {
      return "Нива Тернопіль";
    }
    return raw;
  }

  if (lowerRaw.includes("агробізнес") || lowerRaw.includes("agrobiznes") || lowerRaw.includes("ahrobiznes")) return "Агробізнес Волочиськ";

  return raw;
}

function stripToLookupKey(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/^(фк|fc|sc|ск)\s+/i, "")
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/[^a-zа-яєїіґ0-9]/gi, "");
}

function normalizeTeamForMatchKey(name) {
  return normalizeClubLookupName(name);
}

function normalizeCupTeamName(name) {
  return getUplTeamName(name);
}

const ukrainianClubAliases = new Set(
  [
    ...Object.keys(uplTeamNames).filter(name => name !== "ukraine" && name !== "україна"),
    ...Object.values(uplTeamNames).filter(name => name !== "Україна")
  ]
);

const flashscoreClubAliases = {
  "psg": "псж",
  "paris sg": "псж",
  "paris saint-germain": "псж",
  "bayern munich": "баварія мюнхен",
  "fc bayern munchen": "баварія мюнхен",
  "arsenal": "арсенал",
  "atletico": "атлетіко",
  "atlético madrid": "атлетіко",
  "nottingham": "ноттінгем форест",
  "nottingham forest": "ноттінгем форест",
  "aston villa": "астон вілла",
  "crystal palace": "кристал пелес",
  "braga": "брага",
  "freiburg": "фрайбург",
  "strasbourg": "страсбург",
  "rayo vallecano": "райо вальєкано",
  "fiorentina": "фіорентина",
  "real betis": "реал бетіс",
  "athletic bilbao": "атлетик більбао",
  "manchester united": "манчестер юнайтед"
};

const normalizedFlashscoreClubAliases = Object.fromEntries(
  Object.entries(flashscoreClubAliases).map(([alias, canonical]) => [
    stripToLookupKey(alias),
    stripToLookupKey(canonical)
  ])
);

function normalizeClubLookupName(name) {
  const rawKey = stripToLookupKey(name);
  if (normalizedFlashscoreClubAliases[rawKey]) {
    return normalizedFlashscoreClubAliases[rawKey];
  }

  const canonical = getUplTeamName(name);
  const canonicalKey = stripToLookupKey(canonical);

  return normalizedFlashscoreClubAliases[canonicalKey] || canonicalKey;
}

const normalizedUkrainianClubAliases = new Set(
  [...ukrainianClubAliases].map(normalizeClubLookupName).filter(Boolean)
);

const extraCompetitionConfigs = [
  {
    id: 4481,
    name: "Ліга Європи",
    type: "club",
    flashscoreUrls: [
      "https://www.flashscore.ua/soccer/europe/europa-league/fixtures/"
    ]
  },
  {
    id: 5071,
    name: "Ліга конференцій",
    type: "club",
    flashscoreUrls: [
      "https://www.flashscore.ua/soccer/europe/conference-league/fixtures/"
    ]
  },
  {
    id: 4512,
    name: "Суперкубок УЄФА",
    type: "club",
    flashscoreUrls: [
      "https://www.flashscore.ua/soccer/europe/uefa-super-cup/fixtures/"
    ]
  },
  {
    id: 4490,
    name: "Ліга націй УЄФА",
    type: "national",
    includeAllTeams: true,
    flashscoreUrls: [
      "https://www.flashscore.ua/soccer/europe/uefa-nations-league/fixtures/"
    ]
  },
  {
    id: 4429,
    name: "Чемпіонат світу",
    type: "national",
    flashscoreUrls: [
      "https://www.flashscore.ua/soccer/world/world-cup/fixtures/"
    ]
  },
  {
    id: 4502,
    name: "Чемпіонат Європи",
    type: "national",
    flashscoreUrls: [
      "https://www.flashscore.ua/soccer/europe/euro/fixtures/"
    ]
  }
];

function isUkrainianClubName(name) {
  if (!name || typeof name !== "string") return false;

  // Systemic Guard: Instantly reject any team annotated with a foreign country tag (e.g. Blr, Cro, Geo, Lat, Ltu, Rou, etc.)
  if (/\((?:blr|cro|geo|rou|rus|kaz|cze|pol|lat|ltu|est|san|arm|aut|sui|den|nor|fin|sco|irl|eng|ger|fra|esp|ita|por|gre|cyp|srb|bih|mkd|kos|alb|mda|isl|ice|fai|gib|isr|aze|tur)\)/i.test(name)) {
    return false;
  }

  const normalizedName = normalizeClubLookupName(name);
  return normalizedUkrainianClubAliases.has(normalizedName);
}

function isUkraineNationalTeamName(name) {
  const cleaned = String(name || "")
    .replace(/\s*\([^)]*\)/g, "")
    .trim()
    .toLowerCase();
  return cleaned === "ukraine" || cleaned === "україна" || cleaned === "збірна україни";
}

function isExtraCompetitionMatch(event, type) {
  if (!event) {
    return false;
  }

  if (type === "club") {
    return isUkrainianClubName(event.strHomeTeam) || isUkrainianClubName(event.strAwayTeam);
  }

  if (type === "national") {
    return isUkraineNationalTeamName(event.strHomeTeam) || isUkraineNationalTeamName(event.strAwayTeam);
  }

  return false;
}

async function mapWithConcurrency(items, concurrency, fn) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  const results = new Array(list.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < list.length) {
      const idx = nextIndex++;
      results[idx] = await fn(list[idx], idx);
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), list.length);
  await Promise.all(Array.from({ length: workerCount }, worker));
  return results;
}

async function fetchJson(url, label, options = {}) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(25000), ...options });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    return await res.json();
  } catch (err) {
    console.error(`❌ ${label}:`, err.message || err);
    return null;
  }
}

async function fetchText(url, label, options = {}) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(25000), ...options });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    return await res.text();
  } catch (err) {
    console.error(`❌ ${label}:`, err.message || err);
    return null;
  }
}

function formatDateToIsoInTimeZone(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);

  const currentYear = parts.find(part => part.type === "year")?.value;
  const month = parts.find(part => part.type === "month")?.value;
  const day = parts.find(part => part.type === "day")?.value;

  return `${currentYear}-${month}-${day}`;
}

function getKyivTodayIso() {
  return formatDateToIsoInTimeZone(new Date(), "Europe/Kyiv");
}

function shiftIsoDate(dateString, days) {
  const [year, month, day] = dateString.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  date.setUTCDate(date.getUTCDate() + days);
  return formatDateToIsoInTimeZone(date, "UTC");
}

function isoDateToDisplayDate(dateString) {
  const [year, month, day] = dateString.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
}

function formatDateUk(dateString) {
  const todayIso = getKyivTodayIso();
  const matchDate = isoDateToDisplayDate(dateString);
  const weekdays = [
    "неділя",
    "понеділок",
    "вівторок",
    "середа",
    "четвер",
    "пʼятниця",
    "субота"
  ];
  const weekday = weekdays[matchDate.getUTCDay()];

  if (dateString === todayIso) {
    return (
      "Сьогодні, " +
      matchDate.toLocaleDateString("uk-UA", {
        timeZone: "Europe/Kyiv",
        day: "numeric",
        month: "long"
      })
    );
  }

  return `${weekday}, ${matchDate.toLocaleDateString("uk-UA", {
    timeZone: "Europe/Kyiv",
    day: "numeric",
    month: "long"
  })}`;
}

function formatTime(event) {
  const sourceTime = event.strTimeLocal || event.strTime;

  if (!sourceTime) {
    return "";
  }

  if (event.isLocalTime) {
    return sourceTime.substring(0, 5);
  }

  if (event.dateEvent && event.strTime) {
    const utcDate = new Date(`${event.dateEvent}T${event.strTime}Z`);

    if (!Number.isNaN(utcDate.getTime())) {
      return utcDate.toLocaleTimeString("uk-UA", {
        timeZone: "Europe/Kyiv",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      });
    }
  }

  return sourceTime.substring(0, 5);
}

function formatScore(event) {
  if (
    event.intHomeScore !== null &&
    event.intHomeScore !== undefined &&
    event.intAwayScore !== null &&
    event.intAwayScore !== undefined
  ) {
    return `${event.intHomeScore} - ${event.intAwayScore}`;
  }

  return "";
}

function formatCompetitionStage(event) {
  const roundValue = event.intRound ?? event.strRound ?? event.strEventRound ?? event.strStage ?? event.intStage;

  const roundNumber = typeof roundValue === "string" ? Number(roundValue) : roundValue;
  if (!Number.isFinite(roundNumber)) {
    return "";
  }

  if (roundNumber === 125) {
    return "Чвертьфінал";
  }

  if (roundNumber === 150) {
    return "Півфінал";
  }

  if (roundNumber === 200) {
    return "Фінал";
  }

  return "";
}

function formatCompetitionLabel(leagueLabel, event) {
  const stage = formatCompetitionStage(event);

  if (!stage) {
    return leagueLabel;
  }

  return `${leagueLabel} (${stage})`;
}

function normalizeMatchSnapshot(match) {
  const hasValidScore = typeof match.score === "string" && match.score.trim() !== "";
  const isFinished = isFinishedStatus(match.status);

  return {
    ...match,
    status: isFinished && hasValidScore ? "Match Finished" : (match.status || "Scheduled"),
    score: (isFinished || isLiveStatus(match.status)) && hasValidScore ? match.score : ""
  };
}

function isActiveOrFinishedMatch(match) {
  if (!match) {
    return false;
  }

  return isFinishedStatus(match.status) || isLiveStatus(match.status);
}

function mergeCurrentAndPreviousMatches(currentMatches, previousMatches) {
  const current = Array.isArray(currentMatches) ? currentMatches : [];
  const previous = Array.isArray(previousMatches) ? previousMatches : [];
  const byIdentity = new Map();

  const getStableKey = match => {
    const home = normalizeTeamForMatchKey(match?.home || "");
    const away = normalizeTeamForMatchKey(match?.away || "");
    const league = String(match?.league || "");
    return `${match?.dateIso || ""}|${league}|${home}|${away}`;
  };

  const currentKeys = new Set(current.map(getStableKey));

  for (const rawMatch of previous) {
    if (!rawMatch || typeof rawMatch !== "object") continue;

    const match = {
      ...rawMatch,
      home: getUplTeamName(rawMatch.home),
      away: getUplTeamName(rawMatch.away)
    };

    const key = getStableKey(match);

    // A fixture can disappear from the upcoming feed at kickoff. Keep today's
    // fixtures and known active/results snapshots until the date window expires.
    if (current.length > 0 && match.dateIso && isDateWithinWindow(match.dateIso)) {
      if (!currentKeys.has(key) && !isActiveOrFinishedMatch(match) && match.dateIso !== getKyivTodayIso()) {
        continue;
      }
    }

    byIdentity.set(key, match);
  }

  for (const rawMatch of current) {
    if (!rawMatch || typeof rawMatch !== "object") continue;

    const match = {
      ...rawMatch,
      home: getUplTeamName(rawMatch.home),
      away: getUplTeamName(rawMatch.away)
    };

    const key = getStableKey(match);
    const existing = byIdentity.get(key);

    if (!existing) {
      byIdentity.set(key, match);
      continue;
    }

    const existingScoreText = String(existing?.score || "").trim();
    const incomingScoreText = String(match?.score || "").trim();

    const existingIsFinished = isFinishedStatus(existing?.status) && existingScoreText !== "";
    const incomingIsFinished = isFinishedStatus(match?.status) && incomingScoreText !== "";

    if (incomingIsFinished && !existingIsFinished) {
      byIdentity.set(key, match);
      continue;
    }

    if (existingIsFinished && !incomingIsFinished) {
      continue;
    }

    if (isLiveStatus(existing.status) && match.status === "Scheduled") {
      continue;
    }

    // Fresh source data must replace cached kickoff times after schedule changes.
    const incomingTime = String(match?.time || "");
    const mergedTime = incomingTime && !incomingTime.startsWith("00:00")
      ? incomingTime : (existing.time || match.time || "");

    const mergedStatus = incomingIsFinished || existingIsFinished ? "Match Finished" : (match.status || existing.status || "Scheduled");
    const mergedScore = incomingIsFinished ? incomingScoreText : (existingIsFinished ? existingScoreText : (incomingScoreText || existingScoreText || ""));

    byIdentity.set(key, {
      ...existing,
      ...match,
      home: match.home,
      away: match.away,
      time: mergedTime,
      status: mergedStatus,
      score: mergedScore
    });
  }

  return [...byIdentity.values()].sort(sortByDateTimeAsc);
}

function dedupeMatchesByPairKeepLatestDate(matches) {
  const list = Array.isArray(matches) ? matches : [];
  const byPair = new Map();

  const toComparableDateTime = match => {
    const dateIso = typeof match?.dateIso === "string" && match.dateIso ? match.dateIso : "0001-01-01";
    const time = typeof match?.time === "string" && match.time ? match.time : "00:00";
    return `${dateIso}T${time}`;
  };

  const getKey = match => {
    const league = String(match?.league || "");
    const home = normalizeTeamForMatchKey(match?.home || "");
    const away = normalizeTeamForMatchKey(match?.away || "");
    return `${league}|${home}|${away}`;
  };

  for (const rawMatch of list) {
    if (!rawMatch || typeof rawMatch !== "object") continue;

    const match = {
      ...rawMatch,
      home: getUplTeamName(rawMatch.home),
      away: getUplTeamName(rawMatch.away)
    };

    const key = getKey(match);
    const existing = byPair.get(key);

    if (!existing) {
      byPair.set(key, match);
      continue;
    }

    const existingDt = toComparableDateTime(existing);
    const incomingDt = toComparableDateTime(match);

    if (incomingDt > existingDt) {
      byPair.set(key, match);
      continue;
    }

    if (incomingDt === existingDt) {
      const existingIsFinished = isFinishedStatus(existing?.status) && String(existing?.score || "").trim() !== "";
      const incomingIsFinished = isFinishedStatus(match?.status) && String(match?.score || "").trim() !== "";

      if (incomingIsFinished && !existingIsFinished) {
        byPair.set(key, match);
        continue;
      }

      if (existingIsFinished && !incomingIsFinished) {
        continue;
      }

      const existingTime = String(existing?.time || "00:00");
      const incomingTime = String(match?.time || "00:00");
      if (existingTime.startsWith("00:00") && !incomingTime.startsWith("00:00")) {
        byPair.set(key, match);
        continue;
      }
    }
  }

  return [...byPair.values()].sort(sortByDateTimeAsc);
}

function dedupeScheduleSections(matches) {
  const sectionOrder = [
    "УПЛ",
    "Ліга чемпіонів",
    "Кубок України",
    "Ліга Європи",
    "Ліга конференцій",
    "Суперкубок УЄФА",
    "Ліга націй УЄФА",
    "Чемпіонат світу",
    "Чемпіонат Європи",
    "Українські клуби в Європі",
    "Збірна України",
    "Таблиця УПЛ"
  ];

  const result = {};

  for (const sectionName of sectionOrder) {
    const items = Array.isArray(matches?.[sectionName]) ? matches[sectionName] : [];

    if (sectionName === "Таблиця УПЛ") {
      const seenRows = new Set();
      result[sectionName] = items.filter(item => {
        if (!item || typeof item !== "object") {
          return false;
        }

        const rowKey = `table|${item.position || ""}|${normalizeClubLookupName(item.team || "")}`;
        if (seenRows.has(rowKey)) {
          return false;
        }
        seenRows.add(rowKey);
        return true;
      });
      continue;
    }

    const bySlot = new Map();

    for (const rawItem of items) {
      if (!rawItem || typeof rawItem !== "object") {
        continue;
      }

      const item = {
        ...rawItem,
        home: getUplTeamName(rawItem.home),
        away: getUplTeamName(rawItem.away)
      };

      // Reject polluted cached entries as well as newly parsed page descriptions.
      if (isFlashscoreNoiseText(item.home) || isFlashscoreNoiseText(item.away) ||
          /\s+[-–—]\s+/.test(item.home) || /\s+[-–—]\s+/.test(item.away)) {
        continue;
      }

      const homeKey = normalizeTeamForMatchKey(item.home);
      const awayKey = normalizeTeamForMatchKey(item.away);
      const slotKey = `${item.dateIso || ""}|${String(item.league || "")}|${homeKey}|${awayKey}`;

      const existing = bySlot.get(slotKey);

      if (!existing) {
        bySlot.set(slotKey, item);
        continue;
      }

      const existingFinished = isFinishedStatus(existing?.status) && String(existing?.score || "").trim() !== "";
      const incomingFinished = isFinishedStatus(item?.status) && String(item?.score || "").trim() !== "";

      if (incomingFinished && !existingFinished) {
        bySlot.set(slotKey, item);
        continue;
      }

      if (existingFinished && !incomingFinished) {
        continue;
      }

      const existingTime = String(existing?.time || "00:00");
      const incomingTime = String(item?.time || "00:00");
      const existingIsZero = existingTime.startsWith("00:00");
      const incomingIsZero = incomingTime.startsWith("00:00");

      let mergedTime = existingTime;
      if (existingIsZero && !incomingIsZero) {
        mergedTime = incomingTime;
      } else if (!existingIsZero && !incomingIsZero && existingTime === "20:00" && incomingTime !== "20:00") {
        mergedTime = incomingTime;
      }

      const mergedScore = incomingFinished ? item.score : (existingFinished ? existing.score : (item.score || existing.score || ""));
      const mergedStatus = incomingFinished || existingFinished ? "Match Finished" : (item.status || existing.status || "Scheduled");

      bySlot.set(slotKey, {
        ...existing,
        ...item,
        home: item.home,
        away: item.away,
        time: mergedTime,
        status: mergedStatus,
        score: mergedScore
      });
    }

    const cleanedItems =
      sectionName === "УПЛ"
        ? [...bySlot.values()].filter(item => {
          const t = String(item?.time || "");
          return t !== "00:00" && t !== "00:00:00";
        })
        : [...bySlot.values()];

    result[sectionName] = cleanedItems.sort(sortByDateTimeAsc);
  }

  for (const [sectionName, items] of Object.entries(matches || {})) {
    if (sectionOrder.includes(sectionName)) {
      continue;
    }
    result[sectionName] = Array.isArray(items) ? items : [];
  }

  return result;
}

function mapEventToMatch(event, leagueLabel, mapTeamName = name => name) {
  return normalizeMatchSnapshot({
    home: mapTeamName(event.strHomeTeam),
    away: mapTeamName(event.strAwayTeam),
    league: formatCompetitionLabel(leagueLabel, event),
    time: formatTime(event),
    date: formatDateUk(event.dateEvent),
    dateIso: event.dateEvent,
    status: event.strStatus || "Scheduled",
    score: formatScore(event)
  });
}

function getSortableTimestamp(item) {
  if (item?.strTimestamp) {
    const ts = Date.parse(item.strTimestamp);
    if (Number.isFinite(ts)) return ts;
  }

  const datePart = item?.dateEvent || item?.dateIso || "9999-12-31";
  const rawTime = String(item?.strTime || item?.time || "00:00:00").trim();
  const normalizedTime = /^\d{2}:\d{2}$/.test(rawTime)
    ? `${rawTime}:00`
    : /^\d:\d{2}$/.test(rawTime)
      ? `0${rawTime}:00`
      : /^\d{2}:\d{2}:\d{2}$/.test(rawTime)
        ? rawTime
        : "00:00:00";

  const parsed = Date.parse(`${datePart}T${normalizedTime}Z`);
  return Number.isFinite(parsed) ? parsed : Date.parse("9999-12-31T00:00:00Z");
}

function sortByDateTimeAsc(a, b) {
  return getSortableTimestamp(a) - getSortableTimestamp(b);
}

function dedupeEvents(events) {
  const getSlotKey = event =>
    [
      event?.dateEvent || "",
      String(event?.league || ""),
      normalizeTeamForMatchKey(event?.strHomeTeam || ""),
      normalizeTeamForMatchKey(event?.strAwayTeam || "")
    ].join("|");

  const getTextScore = event =>
    String(event?.strHomeTeam || "").length + String(event?.strAwayTeam || "").length;

  const getFinishedScore = event =>
    isFinishedStatus(event?.strStatus) ? 20000 : isLiveStatus(event?.strStatus) ? 10000 : 0;

  const getTimeScore = event => {
    const t = String(event?.strTime || "");
    if (!t || t.startsWith("00:00")) return 0;
    if (t.startsWith("20:00")) return 100;
    return 1000;
  };

  const getQualityScore = event =>
    getFinishedScore(event) +
    getTimeScore(event) +
    getTextScore(event) +
    (String(event?.idEvent || "").length / 1000);

  const groups = new Map();

  for (const event of Array.isArray(events) ? events : []) {
    if (!event) continue;
    const key = getSlotKey(event);
    const bucket = groups.get(key) || [];
    bucket.push({
      ...event,
      strHomeTeam: getUplTeamName(event.strHomeTeam),
      strAwayTeam: getUplTeamName(event.strAwayTeam)
    });
    groups.set(key, bucket);
  }

  const result = [];

  for (const bucket of groups.values()) {
    const sortedBucket = [...bucket].sort((a, b) => {
      const qualityDiff = getQualityScore(b) - getQualityScore(a);
      if (qualityDiff !== 0) {
        return qualityDiff;
      }
      return String(b?.idEvent || "").length - String(a?.idEvent || "").length;
    });

    result.push(sortedBucket[0]);
  }

  return result;
}

function mergeEventMetadata(baseEvents, metadataEvents) {
  return baseEvents.map(event => {
    const metadataEvent = metadataEvents.find(item =>
      (item.idEvent && event.idEvent && item.idEvent === event.idEvent) ||
      (
        item.dateEvent === event.dateEvent &&
        item.strHomeTeam === event.strHomeTeam &&
        item.strAwayTeam === event.strAwayTeam
      )
    );

    if (!metadataEvent) {
      return event;
    }

    const metadataPatch = {};
    for (const key of ["intRound", "strRound", "strEventRound", "strStage", "intStage"]) {
      if (metadataEvent[key] !== undefined && metadataEvent[key] !== null) {
        metadataPatch[key] = metadataEvent[key];
      }
    }

    return {
      ...event,
      ...metadataPatch
    };
  });
}

function getMatchIdentity(event) {
  return [
    event?.dateEvent || "",
    normalizeCupTeamName(event?.strHomeTeam || ""),
    normalizeCupTeamName(event?.strAwayTeam || "")
  ].join("|");
}

function normalizeCupEvent(event) {
  return {
    ...event,
    strHomeTeam: normalizeCupTeamName(event.strHomeTeam),
    strAwayTeam: normalizeCupTeamName(event.strAwayTeam)
  };
}

function parseFlashscoreCupFeedData(data) {
  const events = [];
  const blocks = data.split("~AA÷").slice(1);

  for (const block of blocks) {
    const adMatch = block.match(/(?:^|¬)AD÷(\d{10})/);
    const homeMatch = block.match(/(?:^|¬)CX÷([^¬]+)/);
    const awayMatch = block.match(/(?:^|¬)AF÷([^¬]+)/);
    const roundMatch = block.match(/(?:^|¬)ER÷([^¬]+)/);
    const scoreHomeMatch = block.match(/(?:^|¬)AG÷(\d+)/);
    const scoreAwayMatch = block.match(/(?:^|¬)AH÷(\d+)/);
    const statusCode = block.match(/(?:^|¬)AB÷(\d+)/)?.[1];

    if (!adMatch || !homeMatch || !awayMatch) {
      continue;
    }

    const kickoff = new Date(Number(adMatch[1]) * 1000);
    if (Number.isNaN(kickoff.getTime())) {
      continue;
    }

    const dateEvent = formatDateToIsoInTimeZone(kickoff, "Europe/Kyiv");
    if (!isDateWithinWindow(dateEvent)) {
      continue;
    }

    const homeTeam = getUplTeamName(cleanExtractedText(homeMatch[1]));
    const awayTeam = getUplTeamName(cleanExtractedText(awayMatch[1]));
    const hasScore = Boolean(scoreHomeMatch && scoreAwayMatch);

    // AB is the event state: a running score does not mean full time.
    const status = ({ "1": "Scheduled", "2": "Live", "3": "Match Finished",
      "4": "Postponed", "5": "Cancelled", "9": "Walkover" })[statusCode] || "Scheduled";

    const roundText = cleanExtractedText(roundMatch?.[1] || "");
    const intRound = roundText.includes("Півфін") ? 150 : roundText.includes("Чвертьфін") ? 125 : roundText.includes("Фінал") ? 200 : undefined;

    events.push({
      idEvent: `flashscore-cup-${dateEvent}-${homeTeam}-${awayTeam}`.replace(/\s+/g, "-"),
      dateEvent,
      strTime: kickoff.toLocaleTimeString("uk-UA", {
        timeZone: "Europe/Kyiv",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }),
      strStatus: status,
      strHomeTeam: homeTeam,
      strAwayTeam: awayTeam,
      intHomeScore: hasScore ? Number(scoreHomeMatch[1]) : null,
      intAwayScore: hasScore ? Number(scoreAwayMatch[1]) : null,
      intRound,
      isLocalTime: true
    });
  }

  return dedupeEvents(events).sort(sortByDateTimeAsc);
}

function mergeCupEvents(baseEvents, metadataEvents) {
  const byIdentity = new Map();

  for (const sourceEvent of [...baseEvents, ...metadataEvents].map(normalizeCupEvent)) {
    const key = getMatchIdentity(sourceEvent);
    const existingEvent = byIdentity.get(key);

    if (!existingEvent) {
      byIdentity.set(key, sourceEvent);
      continue;
    }

    const existingFinished = isFinishedStatus(existingEvent.strStatus) && existingEvent.intHomeScore !== null && existingEvent.intAwayScore !== null;
    const sourceFinished = isFinishedStatus(sourceEvent.strStatus) && sourceEvent.intHomeScore !== null && sourceEvent.intAwayScore !== null;

    if (sourceFinished && !existingFinished) {
      byIdentity.set(key, {
        ...existingEvent,
        ...sourceEvent,
        strStatus: sourceEvent.strStatus,
        intHomeScore: sourceEvent.intHomeScore,
        intAwayScore: sourceEvent.intAwayScore
      });
      continue;
    }

    if (existingFinished && !sourceFinished) {
      continue;
    }

    byIdentity.set(key, {
      ...existingEvent,
      ...sourceEvent,
      strHomeTeam: existingEvent.strHomeTeam || sourceEvent.strHomeTeam,
      strAwayTeam: existingEvent.strAwayTeam || sourceEvent.strAwayTeam,
      strTime: sourceEvent.strTime || existingEvent.strTime,
      intRound: sourceEvent.intRound ?? existingEvent.intRound,
      isLocalTime: sourceEvent.isLocalTime ?? existingEvent.isLocalTime
    });
  }

  return [...byIdentity.values()].sort(sortByDateTimeAsc);
}

function getCupFallbackEvents() {
  return [];
}

function decodeHtmlText(text) {
  return String(text || "")
    .replace(/&laquo;/gi, "«")
    .replace(/&raquo;/gi, "»")
    .replace(/&quot;|&#34;|&#x22;/gi, "\"")
    .replace(/&apos;|&#39;|&#039;|&#x27;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .trim();
}

function htmlToPlainText(html) {
  return decodeHtmlText(
    html
      .replace(/<script[\s\S]*?<\/script>/g, " ")
      .replace(/<style[\s\S]*?<\/style>/g, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function getDateWindow() {
  const todayIso = getKyivTodayIso();
  const minDateIso = shiftIsoDate(todayIso, -DATE_WINDOW_DAYS);
  const maxDateIso = shiftIsoDate(todayIso, DATE_WINDOW_DAYS);

  return { minDateIso, maxDateIso };
}

function isDateWithinWindow(dateString) {
  const { minDateIso, maxDateIso } = getDateWindow();
  return dateString >= minDateIso && dateString <= maxDateIso;
}

function filterMatchesWithinWindow(matches) {
  return Object.fromEntries(
    Object.entries(matches || {}).map(([sectionName, items]) => [
      sectionName,
      Array.isArray(items)
        ? items.filter(item => !item?.dateIso || isDateWithinWindow(item.dateIso))
        : []
    ])
  );
}

function parseDmyToIso(dateText) {
  const [day, month, year] = dateText.split("/");
  return `${year}-${month}-${day}`;
}

function parseDotDmyToIso(dateText) {
  const [day, month, year] = dateText.split(".");
  return `${year}-${month}-${day}`;
}

function cleanExtractedText(text) {
  return decodeHtmlText(text)
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseTntUplEvents(html) {
  const sections = html.split(/<div class="section-title-4[^"]*">(\d{2}\/\d{2}\/\d{4})<\/div>/);
  const events = [];

  for (let i = 1; i < sections.length; i += 2) {
    const dateText = sections[i];
    const dateEvent = parseDmyToIso(dateText);

    if (!isDateWithinWindow(dateEvent)) {
      continue;
    }

    const sectionHtml = sections[i + 1] || "";
    const cards = sectionHtml.split(/<div data-testid="match-card"/).slice(1);

    for (const cardHtml of cards) {
      const homeMatch = cardHtml.match(/text-right">([^<]+)<\/div>/);
      const awayMatch = cardHtml.match(/text-left">([^<]+)<\/div>/);

      if (!homeMatch || !awayMatch) {
        continue;
      }

      const values = [...cardHtml.matchAll(/<span class="overflow-hidden whitespace-nowrap">([^<]+)<\/span>/g)]
        .map(match => decodeHtmlText(match[1]))
        .filter(Boolean);

      const homeTeam = decodeHtmlText(homeMatch[1]);
      const awayTeam = decodeHtmlText(awayMatch[1]);
      const plainText = htmlToPlainText(cardHtml);

      let strTime = "00:00:00";
      let intHomeScore = null;
      let intAwayScore = null;
      let strStatus = "Scheduled";

      if (values.length >= 2 && /^\d+$/.test(values[0]) && /^\d+$/.test(values[1])) {
        intHomeScore = Number(values[0]);
        intAwayScore = Number(values[1]);
        strStatus = "Match Finished";
      } else if (values.length >= 1 && /^\d{1,2}:\d{2}$/.test(values[0])) {
        strTime = `${values[0]}:00`;
      } else {
        const betweenTeams = plainText.split(homeTeam)[1]?.split(awayTeam)[0]?.trim() || "";

        const scoreMatch = betweenTeams.match(/\b(\d+)\s+(\d+)\b/);
        if (scoreMatch) {
          intHomeScore = Number(scoreMatch[1]);
          intAwayScore = Number(scoreMatch[2]);
          strStatus = "Match Finished";
        } else {
          const timeMatch = betweenTeams.match(/\b(\d{1,2}:\d{2})\b/);
          if (timeMatch) {
            strTime = `${timeMatch[1]}:00`;
          }
        }
      }

      const idMatch = cardHtml.match(/_mtc(\d+)/);

      events.push({
        idEvent: idMatch ? `tnt-${idMatch[1]}` : `tnt-${dateEvent}-${homeTeam}-${awayTeam}`,
        dateEvent,
        strTime,
        strStatus,
        strHomeTeam: homeTeam,
        strAwayTeam: awayTeam,
        intHomeScore,
        intAwayScore,
        isLocalTime: true
      });
    }
  }

  const uniqueEvents = events.filter((event, index, arr) =>
    arr.findIndex(item => item.idEvent === event.idEvent) === index
  );

  return uniqueEvents.sort(sortByDateTimeAsc);
}

function parseOfficialUplEvents(html) {
  const sections = html.split(/<div class="tour-date">(\d{2}\.\d{2}\.\d{4})<\/div>/);
  const events = [];

  for (let i = 1; i < sections.length; i += 2) {
    const dateText = sections[i];
    const dateEvent = parseDotDmyToIso(dateText);

    if (!isDateWithinWindow(dateEvent)) {
      continue;
    }

    const sectionHtml = sections[i + 1] || "";
    const cards = sectionHtml.split(/<div class="tour-match">/).slice(1);

    for (const cardHtml of cards) {
      const homeMatch = cardHtml.match(/<div class="team first-team">[\s\S]*?<div class="logo">[\s\S]*?<\/div>\s*([^<]+?)\s*<\/div>/);
      const awayMatch = cardHtml.match(/<div class="team second-team">[\s\S]*?<div class="logo">[\s\S]*?<\/div>\s*([^<]+?)\s*<\/div>/);
      const resultMatch = cardHtml.match(/<div class="resualt">[\s\S]*?<a [^>]*>([^<]+)<\/a>/);
      const reportMatch = cardHtml.match(/\/report\/view\/(\d+)/);

      if (!homeMatch || !awayMatch) {
        continue;
      }

      const homeTeam = cleanExtractedText(homeMatch[1]);
      const awayTeam = cleanExtractedText(awayMatch[1]);
      const resultText = cleanExtractedText(resultMatch?.[1] || "");

      let strTime = "00:00:00";
      let intHomeScore = null;
      let intAwayScore = null;
      let strStatus = "Scheduled";

      if (/^\d{1,2}:\d{2}$/.test(resultText)) {
        strTime = `${resultText}:00`;
      } else {
        const scoreMatch = resultText.match(/^(\d+)\s*:\s*(\d+)$/);

        if (scoreMatch) {
          intHomeScore = Number(scoreMatch[1]);
          intAwayScore = Number(scoreMatch[2]);
          strStatus = "Match Finished";
        }
      }

      // Fallback:
      // On some UPL calendar cards the “resualt” block doesn’t contain time (leaves it as 00:00:00),
      // while kickoff time is still present elsewhere inside cardHtml.
      if (strStatus === "Scheduled" && strTime === "00:00:00") {
        const cardText = cleanExtractedText(cardHtml);
        const timeMatch = cardText.match(/\b\d{1,2}:\d{2}\b/);
        if (timeMatch) {
          strTime = `${timeMatch[0]}:00`;
        }
      }

      events.push({
        idEvent: reportMatch ? `upl-official-${reportMatch[1]}` : `upl-official-${dateEvent}-${homeTeam}-${awayTeam}`,
        dateEvent,
        strTime,
        strStatus,
        strHomeTeam: homeTeam,
        strAwayTeam: awayTeam,
        intHomeScore,
        intAwayScore,
        isLocalTime: true
      });
    }
  }

  return dedupeEvents(events).sort(sortByDateTimeAsc);
}

function parseFlashscoreInitialFeed(html, feedName) {
  // Parse raw embedded data: stripping HTML removes scripts containing feeds.
  // Flashscore uses both single and double quotes for initialFeeds keys.
  const feeds = [...String(html || "").matchAll(
    /cjs\.initialFeeds\[(['"])([^'"]+)\1\]\s*=\s*\{\s*data:\s*`([\s\S]*?)`/g
  )];
  return feeds.filter(match => match[2] === feedName)
    .flatMap(match => parseFlashscoreCupFeedData(match[3]));
}

function parseFlashscoreUplFixturesFromHtml(html) {
  return parseFlashscoreInitialFeed(html, "fixtures");
}

function isFlashscoreNoiseText(value) {
  return /Flashscore\.ua|Live результати|результати\s+live|До\s+Вашої\s+уваги|УПЛ \d{4}|Ліга націй|Ліга чемпіонів|Ліга Європи|Ліга конференцій|більше спорту|Правила користування|Політика конфіденційності|Copyright|Gambling Therapy|Встановити конфіденційність|18\+|Показати більше/i.test(String(value || ""));
}

function resolveDayMonthYear(day, month, todayIso = getKyivTodayIso()) {
  const currentYear = Number(todayIso.slice(0, 4));
  const todayMs = Date.parse(`${todayIso}T12:00:00Z`);
  let bestIso = `${currentYear}-${month}-${day}`;
  let bestDiff = Infinity;

  for (const year of [currentYear - 1, currentYear, currentYear + 1]) {
    const candidateIso = `${year}-${month}-${day}`;
    const candidateMs = Date.parse(`${candidateIso}T12:00:00Z`);
    if (!Number.isFinite(candidateMs)) continue;
    const diff = Math.abs(candidateMs - todayMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIso = candidateIso;
    }
  }

  return bestIso;
}

function parseFlashscoreFixtureEvents(html) {
  const text = htmlToPlainText(html)
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const todayIso = getKyivTodayIso();
  const events = [];
  const chunks = text.split(/(?=\b\d{2}\.\d{2}\.)/g).map(chunk => chunk.trim()).filter(Boolean);

  const isNoiseText = isFlashscoreNoiseText;

  const getQualityScore = value => {
    const normalized = cleanExtractedText(value);
    const lengthScore = normalized.length;
    const wordScore = normalized.split(/\s+/).filter(Boolean).length * 8;
    const cyrillicScore = /[А-Яа-яІіЇїЄєҐґ]/.test(normalized) ? 15 : 0;
    return lengthScore + wordScore + cyrillicScore;
  };

  for (const chunk of chunks) {
    const dateMatch = chunk.match(/^(\d{2})\.(\d{2})\.\s*(.+)$/);
    if (!dateMatch) {
      continue;
    }

    const [, day, month, rest] = dateMatch;
    const dateEvent = resolveDayMonthYear(day, month, todayIso);

    if (!isDateWithinWindow(dateEvent)) {
      continue;
    }

    const fragments = rest
      .split(",")
      .map(part => part.trim())
      .filter(Boolean);

    for (const fragment of fragments) {
      if (isNoiseText(fragment)) {
        continue;
      }

      const timeMatch = fragment.match(/\b(\d{1,2}:\d{2})\b/);
      const timePart = timeMatch?.[1];
      const timeForEvent = timePart ? `${timePart}:00` : "";

      const fragmentWithoutTime = fragment.replace(/\b\d{1,2}:\d{2}\b/g, "").trim();

      // Require spaces around the separator: Сан-Марино is one team.
      const match = fragmentWithoutTime.match(/^(.+?)\s+[-–—]\s+(.+)$/);
      if (!match) {
        continue;
      }

      const homeTeam = cleanExtractedText(match[1]);
      const awayTeam = cleanExtractedText(match[2]);

      if (!homeTeam || !awayTeam || isNoiseText(homeTeam) || isNoiseText(awayTeam) ||
          /\s+[-–—]\s+/.test(awayTeam)) {
        continue;
      }

      events.push({
        idEvent: `flashscore-${dateEvent}-${homeTeam}-${awayTeam}`,
        dateEvent,
        strTime: timeForEvent,
        strStatus: "Scheduled",
        strHomeTeam: homeTeam,
        strAwayTeam: awayTeam,
        intHomeScore: null,
        intAwayScore: null,
        isLocalTime: true,
        __quality: getQualityScore(homeTeam) + getQualityScore(awayTeam)
      });
    }
  }

  const deduped = dedupeEvents(events)
    .sort((a, b) => (b.__quality || 0) - (a.__quality || 0) || sortByDateTimeAsc(a, b))
    .map(({ __quality, ...event }) => event);

  return deduped;
}

function parseFlashscoreDrawPageEvents(html) {
  const text = htmlToPlainText(html).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  const events = [];
  const matches = [...text.matchAll(/(\d{2})\.(\d{2})\.\s+\[([^\]]+)\]\(\/match\/soccer\/[^)]+\),\s+\[([^\]]+)\]\(\/match\/soccer\/[^)]+\)/g)];

  const isNoiseText = isFlashscoreNoiseText;

  const todayIso = getKyivTodayIso();
  for (const match of matches) {
    const [, day, month, homeRaw, awayRaw] = match;
    const dateEvent = resolveDayMonthYear(day, month, todayIso);

    if (!isDateWithinWindow(dateEvent)) {
      continue;
    }

    const homeTeam = cleanExtractedText(homeRaw);
    const awayTeam = cleanExtractedText(awayRaw);

    if (!homeTeam || !awayTeam || isNoiseText(homeTeam) || isNoiseText(awayTeam)) {
      continue;
    }

    events.push({
      idEvent: `flashscore-draw-${dateEvent}-${homeTeam}-${awayTeam}`.replace(/\s+/g, "-"),
      dateEvent,
      strTime: "00:00:00",
      strStatus: "Scheduled",
      strHomeTeam: homeTeam,
      strAwayTeam: awayTeam,
      intHomeScore: null,
      intAwayScore: null,
      isLocalTime: true
    });
  }

  return dedupeEvents(events).sort(sortByDateTimeAsc);
}

function parseCupUafEvents(html) {
  const text = htmlToPlainText(html)
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const calendarSection = text.split("Календар матчів")[1]?.split("Новини")[0] || text;
  const events = [];

  const matchPattern = /(\d{2}\.\d{2}\.\d{4})\s+(.+?)(?=\s+\d{2}\.\d{2}\.\d{4}\s+|$)/g;
  const timePattern = /\b((?:[01]\d|2[0-3]):[0-5]\d)\b/;
  const hyphenScorePattern = /\b(\d{1,2})\s*-\s*(\d{1,2})\b/;
  const colonScorePattern = /\b(\d{1,2})\s*:\s*(\d{1,2})\b/;

  for (const match of calendarSection.matchAll(matchPattern)) {
    const [, dateText, blockText] = match;
    const dateEvent = parseDotDmyToIso(dateText);

    if (!isDateWithinWindow(dateEvent)) {
      continue;
    }

    const normalizedBlock = cleanExtractedText(blockText);
    const teamsMatch = normalizedBlock.match(/^(.+?)\s*-\s*(.+?)(?=\s+\d{1,2}:\d{2}\b|\s+\d+\s*[:\-]\s*\d+\b|$)(.*)$/);

    if (!teamsMatch) {
      continue;
    }

    const homeTeam = getUplTeamName(cleanExtractedText(teamsMatch[1]));
    const awayTeam = getUplTeamName(cleanExtractedText(teamsMatch[2]));
    const restText = teamsMatch[3] || "";

    if (!homeTeam || !awayTeam) {
      continue;
    }

    const hyphenScoreMatch = restText.match(hyphenScorePattern);
    let scoreMatch = hyphenScoreMatch;
    let remainingForTime = restText;

    if (!scoreMatch) {
      const colonCandidate = restText.match(colonScorePattern);
      if (colonCandidate) {
        const rawScoreToken = colonCandidate[0];
        const hasSpaces = /\s/.test(rawScoreToken);
        const isOneDigitAway = colonCandidate[2].length === 1;
        const isKickoffLike = !hasSpaces && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(rawScoreToken);
        if (hasSpaces || isOneDigitAway || !isKickoffLike) {
          scoreMatch = colonCandidate;
        }
      }
    } else {
      remainingForTime = restText.replace(hyphenScoreMatch[0], " ");
    }

    const timeMatch = remainingForTime.match(timePattern);

    let strTime = timeMatch ? `${timeMatch[1]}:00` : "00:00:00";
    let strStatus = "Scheduled";
    let intHomeScore = null;
    let intAwayScore = null;

    if (scoreMatch) {
      intHomeScore = Number(scoreMatch[1]);
      intAwayScore = Number(scoreMatch[2]);
      strStatus = "Match Finished";
    }

    events.push({
      idEvent: `uaf-cup-${dateEvent}-${homeTeam}-${awayTeam}`.replace(/\s+/g, "-"),
      dateEvent,
      strTime,
      strStatus,
      strHomeTeam: homeTeam,
      strAwayTeam: awayTeam,
      intHomeScore,
      intAwayScore,
      isLocalTime: true
    });
  }

  const parsedEvents = dedupeEvents(events).sort(sortByDateTimeAsc);

  if (parsedEvents.length > 0) {
    return mergeEventMetadata(parsedEvents, getCupFallbackEvents());
  }

  return getCupFallbackEvents();
}

async function fetchCupEvents() {
  const cupUrl = "https://kubok.uaf.ua/";
  const flashscoreResultsUrl = "https://www.flashscore.ua/soccer/ukraine/ukrainian-cup/results/";
  const flashscoreFixturesUrl = "https://www.flashscore.ua/soccer/ukraine/ukrainian-cup/fixtures/";

  const [cupHtml, flashscoreResultsHtml, flashscoreFixturesHtml] = await Promise.all([
    fetchText(cupUrl, "Кубок України fetch error"),
    fetchText(flashscoreResultsUrl, "Кубок України Flashscore results fetch error"),
    fetchText(flashscoreFixturesUrl, "Кубок України Flashscore fixtures fetch error")
  ]);

  const cupEvents = cupHtml ? parseCupUafEvents(cupHtml) : [];
  const flashscoreEvents = dedupeEvents([
    ...parseFlashscoreInitialFeed(flashscoreResultsHtml, "results"),
    ...parseFlashscoreInitialFeed(flashscoreFixturesHtml, "fixtures")
  ]).sort(sortByDateTimeAsc);

  const mergedEvents = cupEvents.length > 0 ? mergeCupEvents(cupEvents, flashscoreEvents) : flashscoreEvents;

  if (mergedEvents.length > 0) {
    if (flashscoreEvents.some(event => isFinishedStatus(event.strStatus))) {
      console.log(`✅ Кубок України fetched with Flashscore results merge: ${mergedEvents.length} matches in ±${DATE_WINDOW_DAYS} days window`);
    } else if (cupEvents.some(event => event.idEvent.startsWith("uaf-cup-fallback-"))) {
      console.log(`⚠️ Кубок України source incomplete, using fallback schedule: ${mergedEvents.length} matches in ±${DATE_WINDOW_DAYS} days window`);
    } else {
      console.log(`✅ Кубок України fetched: ${mergedEvents.length} matches in ±${DATE_WINDOW_DAYS} days window`);
    }
    return mergedEvents;
  }

  const fallbackEvents = getCupFallbackEvents();
  if (fallbackEvents.length > 0) {
    console.log(`⚠️ Кубок України source unavailable, using fallback schedule: ${fallbackEvents.length} matches in ±${DATE_WINDOW_DAYS} days window`);
    return fallbackEvents;
  }

  console.log("⚠️ Кубок України source empty, keeping existing");
  return null;
}

const uplStandingsTeamNames = {
  "Shakhtar": "Шахтар Донецьк",
  "Shakhtar Donetsk": "Шахтар Донецьк",
  "LNZ": "ЛНЗ Черкаси",
  "LNZ Cherkasy": "ЛНЗ Черкаси",
  "Polissya": "Полісся Житомир",
  "Polissya Zhytomyr": "Полісся Житомир",
  "Metalist 1925": "Металіст 1925 Харків",
  "Metalist 1925 Kharkiv": "Металіст 1925 Харків",
  "Dynamo": "Динамо Київ",
  "Dynamo Kyiv": "Динамо Київ",
  "Kryvbas": "Кривбас",
  "Kryvbas Kryvyi Rih": "Кривбас",
  "Kolos": "Колос Ковалівка",
  "Kolos Kovalivka": "Колос Ковалівка",
  "Karpaty": "Карпати Львів",
  "Karpaty Lviv": "Карпати Львів",
  "Zorya": "Зоря Луганськ",
  "Zorya Luhansk": "Зоря Луганськ",
  "Veres": "Верес Рівне",
  "Veres Rivne": "Верес Рівне",
  "Epicentr": "Епіцентр Кам'янець-Подільський",
  "Epitsentr": "Епіцентр Кам'янець-Подільський",
  "Obolon": "Оболонь Київ",
  "Obolon Kyiv": "Оболонь Київ",
  "Kudrivka": "Кудрівка",
  "Ruh": "Рух Львів",
  "Ruh Lviv": "Рух Львів",
  "Olexandriya": "Олександрія",
  "Oleksandriya": "Олександрія",
  "Poltava": "Полтава"
};

function normalizeUplStandingsTeamName(name) {
  return uplStandingsTeamNames[name] || getUplTeamName(name);
}

function formatUplStandingsTeamName(name) {
  const normalized = decodeHtmlText(name)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^«+/, "")
    .replace(/»+$/, "")
    .replace(/^"+/, "")
    .replace(/"+$/, "");

  const cleaned = normalized.replace(/»/g, "").trim();

  if (cleaned === "Епіцентр Кам'янець-Подільський") {
    return "Епіцентр";
  }

  const duplicateMatch = cleaned.match(/^(.+?)\s+\1$/i);
  if (duplicateMatch) {
    return duplicateMatch[1];
  }

  return cleaned;
}

function fetchUplStandingsFromOfficialPage(html) {
  const tableMatch = html.match(/<table class="table table-gray table-num">([\s\S]*?)<\/table>/i);

  if (!tableMatch) {
    return [];
  }

  const tableHtml = tableMatch[1];
  const rowPattern = /<tr\b[\s\S]*?<\/tr>/gi;
  const rows = [];

  for (const rowHtml of tableHtml.matchAll(rowPattern)) {
    const rowHtmlText = rowHtml[0];
    const cellValues = [...rowHtmlText.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)]
      .map(match => cleanExtractedText(match[1]));

    if (cellValues.length < 10 || cellValues.slice(0, 10).some((v, idx) => idx !== 1 && v === "")) {
      continue;
    }

    const position = Number(cellValues[0]);
    const teamCellMatch = rowHtmlText.match(/<a[^>]*>([\s\S]*?)<\/a>/i);
    const logoMatch = rowHtmlText.match(/<img[^>]+src="([^"]+)"/i);
    const logoSrc = logoMatch ? decodeHtmlText(logoMatch[1]) : "";
    const emblem = logoSrc
      ? (/^https?:\/\//i.test(logoSrc) ? logoSrc : `https://upl.ua${logoSrc}`)
      : "";
    const played = Number(cellValues[2]);
    const wins = Number(cellValues[3]);
    const draws = Number(cellValues[4]);
    const losses = Number(cellValues[5]);
    const goalsFor = Number(cellValues[6]);
    const goalsAgainst = Number(cellValues[7]);
    const goalDifference = Number(cellValues[8]);
    const points = Number(cellValues[9]);

    if (
      !Number.isFinite(position) ||
      [played, wins, draws, losses, goalsFor, goalsAgainst, goalDifference, points].some(value => !Number.isFinite(value))
    ) {
      continue;
    }

    const cleanedTeamText = formatUplStandingsTeamName(teamCellMatch?.[1] || cellValues[1]);
    const displayTeamName = normalizeUplStandingsTeamName(cleanedTeamText);

    rows.push({
      position,
      team: displayTeamName,
      emblem,
      played,
      wins,
      draws,
      losses,
      goalsFor,
      goalsAgainst,
      goalDifference,
      points
    });
  }

  return rows;
}

async function fetchUplStandings() {
  const standingsUrl = `https://upl.ua/ua/tournaments/championship/${UPL_CHAMPIONSHIP_ID}/table`;
  const standingsHtml = await fetchText(standingsUrl, "УПЛ standings fetch error");

  if (!standingsHtml) {
    console.log("⚠️ УПЛ standings source empty, keeping existing");
    return null;
  }

  const parsedRows = fetchUplStandingsFromOfficialPage(standingsHtml);

  if (parsedRows.length > 0) {
    console.log(`✅ УПЛ standings fetched: ${parsedRows.length} rows`);
    return parsedRows;
  }

  console.log("⚠️ УПЛ standings source empty, keeping existing");
  return null;
}

async function fetchUplEvents() {
  const baseUrl = "https://www.flashscore.ua/soccer/ukraine/premier-league/";
  const pages = await Promise.all([
    fetchText(baseUrl + "fixtures/", "УПЛ Flashscore fixtures fetch error"),
    fetchText(baseUrl + "results/", "УПЛ Flashscore results fetch error")
  ]);

  // Collect both upcoming matches and results. Returning results alone used to
  // omit upcoming fixtures, and the official calendar hid Flashscore changes.
  const summaryEvents = pages.flatMap(html => [
    ...parseFlashscoreInitialFeed(html, "summary-fixtures"),
    ...parseFlashscoreInitialFeed(html, "summary-results")
  ]);
  const fullEvents = pages.flatMap(html => [
    ...parseFlashscoreUplFixturesFromHtml(html),
    ...parseFlashscoreInitialFeed(html, "results")
  ]);
  const flashscoreEvents = mergeCupEvents(summaryEvents, fullEvents);
  if (flashscoreEvents.length > 0) {
    console.log(`✅ УПЛ fetched from Flashscore: ${flashscoreEvents.length} matches in ±${DATE_WINDOW_DAYS} days window`);
    return flashscoreEvents;
  }

  const officialHtml = await fetchText(`https://upl.ua/en/tournaments/championship/${UPL_CHAMPIONSHIP_ID}/calendar`, "УПЛ official fetch error");
  const officialEvents = officialHtml ? parseOfficialUplEvents(officialHtml) : [];
  if (officialEvents.length > 0) return officialEvents;
  const now = new Date();
  const startYear = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const tntSeason = `${startYear}-${startYear + 1}`;
  const tntHtml = await fetchText(`https://www.tntsports.co.uk/football/ukrainian-premier-league/${tntSeason}/calendar-results.shtml`, "УПЛ TNT fetch error");
  const tntEvents = tntHtml ? parseTntUplEvents(tntHtml) : [];
  if (tntEvents.length > 0) return tntEvents;
  return fetchLeagueEvents(4354, "УПЛ");
}

async function fetchCompetitionEvents(leagueId, leagueName) {
  const nextUrl = `https://www.thesportsdb.com/api/v1/json/123/eventsnextleague.php?id=${leagueId}`;
  const pastUrl = `https://www.thesportsdb.com/api/v1/json/123/eventspastleague.php?id=${leagueId}`;

  const [nextData, pastData] = await Promise.all([
    fetchJson(nextUrl, `${leagueName} next events fetch error`),
    fetchJson(pastUrl, `${leagueName} past events fetch error`)
  ]);

  const nextEvents = Array.isArray(nextData?.events) ? nextData.events : [];
  const pastEvents = Array.isArray(pastData?.events) ? pastData.events : [];

  const allEvents = [...pastEvents, ...nextEvents];
  const uniqueEvents = dedupeEvents(allEvents);
  return uniqueEvents.filter(event => isDateWithinWindow(event.dateEvent)).sort(sortByDateTimeAsc);
}

async function fetchLeagueEvents(leagueId, leagueName) {
  const rangeEvents = await fetchCompetitionEvents(leagueId, leagueName);

  if (rangeEvents.length > 0) {
    console.log(`✅ ${leagueName} fetched: ${rangeEvents.length} matches in ±${DATE_WINDOW_DAYS} days window`);
    return rangeEvents;
  }

  console.log(`⚠️ ${leagueName} returned no matches in ±${DATE_WINDOW_DAYS} days window, keeping existing`);
  return null;
}

async function fetchChampionsLeagueEvents() {
  const urlsToTry = [
    "https://www.flashscore.ua/soccer/europe/champions-league/fixtures/",
    "https://www.flashscore.ua/soccer/europe/champions-league/results/",
    "https://www.flashscore.ua/soccer/europe/champions-league/"
  ];

  const htmlPages = await Promise.all(
    urlsToTry.map(url => fetchText(url, "Ліга чемпіонів Flashscore fetch error"))
  );

  const allEvents = htmlPages.flatMap(html => {
    if (!html) return [];
    const feedEvents = [
      ...parseFlashscoreInitialFeed(html, "results"),
      ...parseFlashscoreInitialFeed(html, "fixtures")
    ];
    return dedupeEvents(feedEvents)
      .filter(event => isDateWithinWindow(event.dateEvent))
      .filter(event => event.strHomeTeam && event.strAwayTeam && !/Показати більше|Live результати|Flashscore\.ua/i.test(`${event.strHomeTeam} ${event.strAwayTeam}`));
  });

  if (allEvents.length > 0) {
    const uniqueEvents = dedupeEvents(allEvents).sort(sortByDateTimeAsc);
    console.log(`✅ Ліга чемпіонів fetched from Flashscore: ${uniqueEvents.length} matches in ±${DATE_WINDOW_DAYS} days window`);
    return uniqueEvents;
  }

  console.log("⚠️ Ліга чемпіонів Flashscore source empty, falling back to TheSportsDB");
  const apiEvents = await fetchLeagueEvents(4480, "Ліга чемпіонів");

  if (apiEvents && apiEvents.length > 0) {
    return apiEvents;
  }

  console.log("⚠️ Ліга чемпіонів source empty, keeping existing");
  return null;
}

async function fetchFlashscoreCompetitionEvents(url, label) {
  const urlsToTry = [url];

  if (url.includes("/fixtures/")) {
    urlsToTry.push(url.replace("/fixtures/", "/results/"));
    urlsToTry.push(url.replace("/fixtures/", "/"));
  } else if (url.includes("/results/")) {
    urlsToTry.push(url.replace("/results/", "/fixtures/"));
    urlsToTry.push(url.replace("/results/", "/"));
  }

  const htmlPages = await Promise.all(
    urlsToTry.map(candidateUrl => fetchText(candidateUrl, `${label} Flashscore fetch error`))
  );

  const allEvents = htmlPages.flatMap(html => {
    if (!html) return [];
    const feedEvents = [
      ...parseFlashscoreInitialFeed(html, "results"),
      ...parseFlashscoreInitialFeed(html, "fixtures")
    ];
    const textEvents = parseFlashscoreFixtureEvents(html);
    const drawPageEvents = parseFlashscoreDrawPageEvents(html);
    return [...feedEvents, ...textEvents, ...drawPageEvents];
  });

  if (allEvents.length > 0) {
    const uniqueEvents = dedupeEvents(allEvents).sort(sortByDateTimeAsc);
    console.log(`✅ ${label}: found ${uniqueEvents.length} matches from Flashscore`);
    return uniqueEvents;
  }

  return [];
}

async function fetchCurrentScoreEvents() {
  // Tournament HTML omits in-play matches. The daily feed contains their live
  // state and scores, along with results needed after the final whistle.
  const zone = new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Kyiv", timeZoneName: "shortOffset"
  }).formatToParts(new Date()).find(part => part.type === "timeZoneName")?.value;
  const offset = Number(zone?.replace("GMT", "")) || 0;
  const feeds = await Promise.all([0, -1].map(day => fetchText(
    `https://www.flashscore.ua/x/feed/f_1_${day}_${offset}_ua_1`,
    `Flashscore current scores (day ${day})`,
    { headers: { "x-fsign": "SW9D1eZo" } }
  )));
  return dedupeEvents(feeds.filter(Boolean).flatMap(parseFlashscoreCupFeedData));
}

function applyCurrentScores(matches, events) {
  const scoreUpdatedAt = new Date().toISOString();
  const keyOf = (date, home, away) => [date,
    normalizeTeamForMatchKey(home), normalizeTeamForMatchKey(away)
  ].join("|");
  const updates = new Map(events
    .filter(event => isLiveStatus(event.strStatus) || isFinishedStatus(event.strStatus))
    .map(event => [keyOf(event.dateEvent, event.strHomeTeam, event.strAwayTeam), event]));

  return Object.fromEntries(Object.entries(matches).map(([section, rows]) => [section,
    section === "Таблиця УПЛ" || !Array.isArray(rows) ? rows : rows.map(match => {
      const event = updates.get(keyOf(match.dateIso, match.home, match.away));
      if (!event) return match;
      const nextStatus = isFinishedStatus(event.strStatus) ? "Match Finished" : event.strStatus;
      const nextScore = formatScore(event) || match.score || "";
      const nextTime = formatTime(event) || match.time;

      // Avoid bumping scoreUpdatedAt (and causing empty commits) when an already-finished
      // match receives the exact same final score and status.
      if (isFinishedStatus(match.status) && nextStatus === "Match Finished" && nextScore === (match.score || "") && nextTime === match.time) {
        return match;
      }

      // This fresh feed is authoritative, even if an older HTML parser marked
      // an in-play score as finished. Never invent a score when none is supplied.
      return { ...match, status: nextStatus, scoreUpdatedAt,
        score: nextScore,
        time: nextTime };
    })
  ]));
}

async function fetchExtraMatches() {
  const clubMatches = [];
  const nationalMatches = [];
  const leagueMatches = {};

  const perCompetition = await mapWithConcurrency(extraCompetitionConfigs, 4, async config => {
    const flashscoreUrls = Array.isArray(config.flashscoreUrls) ? config.flashscoreUrls : [];
    const shouldUseAllEvents = config.type === "club" && (config.name === "Ліга чемпіонів" || config.name === "Ліга Європи" || config.name === "Ліга конференцій" || config.name === "Суперкубок УЄФА");
    const shouldShowAllTeamsFromQuarterfinal = event =>
      shouldUseAllEvents &&
      Number(event?.intRound) >= 125;

    const isRelevant = event =>
      config.includeAllTeams || shouldShowAllTeamsFromQuarterfinal(event) || isExtraCompetitionMatch(event, config.type);

    const [flashscoreBuckets, apiEvents] = await Promise.all([
      Promise.all(flashscoreUrls.map(url => fetchFlashscoreCompetitionEvents(url, config.name))),
      fetchCompetitionEvents(config.id, config.name)
    ]);

    const flashscoreRelevantEvents = flashscoreBuckets.flat().filter(isRelevant);
    const apiRelevantEvents = apiEvents.filter(isRelevant);

    const chosenEvents = dedupeEvents([
      ...flashscoreRelevantEvents,
      ...apiRelevantEvents
    ])
      .filter(event => isDateWithinWindow(event.dateEvent))
      .filter(event => !(config.type === "club" && String(event.strTime || "").startsWith("00:00")))
      .sort(sortByDateTimeAsc);

    return { config, chosenEvents };
  });

  for (const { config, chosenEvents } of perCompetition) {
    if (!chosenEvents.length) {
      continue;
    }

    console.log(`✅ ${config.name}: found ${chosenEvents.length} matches in ±${DATE_WINDOW_DAYS} days window`);

    const mappedMatches = chosenEvents.map(event =>
      mapEventToMatch(event, config.name, getUplTeamName)
    );

    leagueMatches[config.name] = mappedMatches;

    if (config.type === "club") {
      clubMatches.push(...mappedMatches);
    } else if (config.type === "national") {
      nationalMatches.push(...mappedMatches.filter(match =>
        isUkraineNationalTeamName(match.home) || isUkraineNationalTeamName(match.away)
      ));
    }
  }

  return { clubMatches, nationalMatches, leagueMatches };
}


async function main() {
  const existingData = readExistingMatches();
  const matches = {
    "УПЛ": existingData["УПЛ"] || [],
    "Ліга чемпіонів": existingData["Ліга чемпіонів"] || existingData["Champions League"] || [],
    "Кубок України": existingData["Кубок України"] || [],
    "Ліга Європи": existingData["Ліга Європи"] || [],
    "Ліга конференцій": existingData["Ліга конференцій"] || [],
    "Суперкубок УЄФА": existingData["Суперкубок УЄФА"] || [],
    "Ліга націй УЄФА": existingData["Ліга націй УЄФА"] || [],
    "Чемпіонат світу": existingData["Чемпіонат світу"] || [],
    "Чемпіонат Європи": existingData["Чемпіонат Європи"] || [],
    "Українські клуби в Європі": existingData["Українські клуби в Європі"] || [],
    "Збірна України": existingData["Збірна України"] || [],
    "Таблиця УПЛ": existingData["Таблиця УПЛ"] || []
  };

  if (shouldReuseCachedMatches(existingData)) {
    const meta = readRefreshMeta();
    const ttlMinutes = typeof meta?.ttlMinutes === "number" ? meta.ttlMinutes : getRefreshTtlMinutes(existingData);
    const ageMinutes = meta?.lastUpdated ? Math.max(0, Math.round((Date.now() - new Date(meta.lastUpdated).getTime()) / 60000)) : 0;
    console.log(`⏭️ Cache fresh (${ageMinutes}m old, TTL ${ttlMinutes}m), reusing existing matches.json`);
    return;
  }

  const [uplEvents, uplStandings, clEvents, cupEvents, extraMatches, currentScoreEvents] = await Promise.all([
    fetchUplEvents(),
    fetchUplStandings(),
    fetchChampionsLeagueEvents(),
    fetchCupEvents(),
    fetchExtraMatches(),
    fetchCurrentScoreEvents()
  ]);

  if (uplEvents) {
    matches["УПЛ"] = mergeCurrentAndPreviousMatches(
      uplEvents.map(event => mapEventToMatch(event, "УПЛ", getUplTeamName)),
      existingData["УПЛ"] || []
    );

    // When a match is rescheduled, sources may contain both the old and the updated date.
    // For the УПЛ section keep only the latest (actual) date per home+away pair.
    matches["УПЛ"] = dedupeMatchesByPairKeepLatestDate(matches["УПЛ"]);
  }

  if (uplStandings) {
    matches["Таблиця УПЛ"] = uplStandings;
  }

  if (clEvents) {
    matches["Ліга чемпіонів"] = mergeCurrentAndPreviousMatches(
      clEvents.map(event => mapEventToMatch(event, "Ліга чемпіонів")),
      existingData["Ліга чемпіонів"] || existingData["Champions League"] || []
    );
  }

  if (cupEvents) {
    matches["Кубок України"] = mergeCurrentAndPreviousMatches(
      cupEvents.map(event => mapEventToMatch(event, "Кубок України", getUplTeamName)),
      existingData["Кубок України"] || []
    );
  }

  matches["Ліга Європи"] = mergeCurrentAndPreviousMatches(
    extraMatches.leagueMatches?.["Ліга Європи"] || [],
    existingData["Ліга Європи"] || []
  );

  matches["Ліга конференцій"] = mergeCurrentAndPreviousMatches(
    extraMatches.leagueMatches?.["Ліга конференцій"] || [],
    existingData["Ліга конференцій"] || []
  );

  matches["Суперкубок УЄФА"] = mergeCurrentAndPreviousMatches(
    extraMatches.leagueMatches?.["Суперкубок УЄФА"] || [],
    existingData["Суперкубок УЄФА"] || []
  );

  for (const name of ["Ліга націй УЄФА", "Чемпіонат світу", "Чемпіонат Європи"]) {
    matches[name] = mergeCurrentAndPreviousMatches(
      extraMatches.leagueMatches?.[name] || [], existingData[name] || []
    );
  }

  matches["Українські клуби в Європі"] = mergeCurrentAndPreviousMatches(
    extraMatches.clubMatches,
    existingData["Українські клуби в Європі"] || []
  );

  matches["Збірна України"] = mergeCurrentAndPreviousMatches(
    extraMatches.nationalMatches,
    existingData["Збірна України"] || []
  );

  const dedupedMatches = dedupeScheduleSections(matches);
  const finalMatches = applyCurrentScores(filterMatchesWithinWindow(dedupedMatches), currentScoreEvents);
  fs.writeFileSync("matches.json", JSON.stringify(finalMatches, null, 2));
  writeRefreshMeta({
    lastUpdated: new Date().toISOString(),
    ttlMinutes: getRefreshTtlMinutes(finalMatches),
    forceRefresh: isRefreshForced()
  });
  console.log("✅ matches.json updated");
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    DATE_WINDOW_DAYS,
    extraCompetitionConfigs,
    getKyivTodayIso,
    shiftIsoDate,
    formatDateToIsoInTimeZone,
    formatTime,
    formatScore,
    getUplTeamName,
    normalizeTeamForMatchKey,
    normalizeClubLookupName,
    isUkrainianClubName,
    isUkraineNationalTeamName,
    normalizeMatchSnapshot,
    mergeCurrentAndPreviousMatches,
    dedupeMatchesByPairKeepLatestDate,
    dedupeScheduleSections,
    dedupeEvents,
    sortByDateTimeAsc,
    decodeHtmlText,
    resolveDayMonthYear,
    parseFlashscoreFixtureEvents,
    parseFlashscoreDrawPageEvents,
    parseFlashscoreUplFixturesFromHtml,
    parseFlashscoreCupFeedData,
    parseCupUafEvents,
    fetchUplStandingsFromOfficialPage,
    fetchUplEvents,
    fetchExtraMatches,
    fetchCurrentScoreEvents,
    applyCurrentScores,
    getRefreshTtlMinutes,
    mapEventToMatch,
    main
  };
}

if (require.main === module) {
  main().catch(err => {
    console.error("❌ Fatal error:", err);
    process.exitCode = 1;
  });
}
