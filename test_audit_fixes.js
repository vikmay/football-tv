const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const status = require('./match-status.js');
const parser = require('./parse.js');

async function test() {
  // 1. Verify TheSportsDB competition IDs are accurate (no 2. Bundesliga / MLB / VTB / Copa del Rey / Coupe de France).
  const byName = Object.fromEntries(parser.extraCompetitionConfigs.map(c => [c.name, c.id]));
  assert.deepEqual(byName, {
    'Ліга Європи': 4481,
    'Ліга конференцій': 5071,
    'Суперкубок УЄФА': 4512,
    'Ліга націй УЄФА': 4490,
    'Чемпіонат світу': 4429,
    'Чемпіонат Європи': 4502
  });

  // 2. National team filter must work for both English and Ukrainian names, even after mapEventToMatch.
  assert.equal(parser.isUkraineNationalTeamName('Ukraine'), true);
  assert.equal(parser.isUkraineNationalTeamName('Україна'), true);
  assert.equal(parser.isUkraineNationalTeamName('Збірна України'), true);
  assert.equal(parser.isUkraineNationalTeamName('England'), false);

  const vmCtx = vm.createContext({ require, console, process, fetch, AbortSignal });
  vm.runInContext(
    fs.readFileSync('parse.js', 'utf8').replace(/if\s*\(require\.main\s*===\s*module\)[\s\S]*$/, ''),
    vmCtx
  );
  const today = vmCtx.getKyivTodayIso();
  vmCtx.fetchFlashscoreCompetitionEvents = async () => [];
  vmCtx.fetchCompetitionEvents = async (leagueId) => {
    if (leagueId === 4429) {
      return [{
        idEvent: 'wc-ukr-1',
        dateEvent: today,
        strTime: '18:00:00',
        strStatus: 'Scheduled',
        strHomeTeam: 'Ukraine',
        strAwayTeam: 'France',
        intHomeScore: null,
        intAwayScore: null
      }];
    }
    return [];
  };
  const extra = await vmCtx.fetchExtraMatches();
  assert.equal(extra.nationalMatches.length, 1);
  assert.equal(extra.nationalMatches[0].home, 'Україна');
  assert.equal(extra.nationalMatches[0].away, 'France');

  // 3. Finished statuses like FT / AET must normalize to Match Finished and preserve score.
  assert.equal(status.isFinishedStatus('FT'), true);
  assert.equal(status.isFinishedStatus('AET'), true);
  assert.equal(status.isFinishedStatus('Match Finished'), true);
  assert.equal(status.isFinishedStatus('Scheduled'), false);
  const normalizedFt = parser.normalizeMatchSnapshot({
    home: 'A', away: 'B', league: 'L', dateIso: today, time: '19:00', status: 'FT', score: '2 - 0'
  });
  assert.equal(normalizedFt.status, 'Match Finished');
  assert.equal(normalizedFt.score, '2 - 0');

  // 4. parseCupUafEvents must NOT treat 18:00 kickoff time as 18 - 0 score.
  const [y, m, d] = today.split('-');
  const cupHtml = `Календар матчів ${d}.${m}.${y} Динамо Київ - Шахтар Донецьк 18:00 ${d}.${m}.${y} Колос - Верес 2 - 1 Новини`;
  const cupEvents = parser.parseCupUafEvents(cupHtml);
  assert.equal(cupEvents.length, 2);
  const scheduledCup = cupEvents.find(e => e.strHomeTeam === 'Динамо Київ');
  assert.equal(scheduledCup.strStatus, 'Scheduled');
  assert.equal(scheduledCup.strTime, '18:00:00');
  assert.equal(scheduledCup.intHomeScore, null);
  assert.equal(scheduledCup.intAwayScore, null);
  const finishedCup = cupEvents.find(e => e.strHomeTeam === 'Колос Ковалівка');
  assert.equal(finishedCup.strStatus, 'Match Finished');
  assert.equal(finishedCup.intHomeScore, 2);
  assert.equal(finishedCup.intAwayScore, 1);

  // 5. sortByDateTimeAsc must sort mapped matches (dateIso + time) chronologically.
  const deduped = parser.dedupeScheduleSections({
    'УПЛ': [
      { home: 'A', away: 'B', league: 'УПЛ', dateIso: today, time: '18:00', status: 'Scheduled', score: '' },
      { home: 'C', away: 'D', league: 'УПЛ', dateIso: today, time: '13:00', status: 'Scheduled', score: '' }
    ]
  });
  assert.equal(deduped['УПЛ'][0].time, '13:00');
  assert.equal(deduped['УПЛ'][1].time, '18:00');

  // 6. decodeHtmlText must decode &quot;, &amp;, &apos;, &#x27;, &nbsp;, &laquo;, &raquo;.
  assert.equal(
    parser.decodeHtmlText('&laquo;Динамо&raquo; &amp; &quot;Шахтар&quot; &#x27;26&nbsp;!'),
    '«Динамо» & "Шахтар" \'26 !'
  );

  // 7. Team normalization must not corrupt foreign teams or misclassify Ukraine/Karlsruher.
  assert.equal(parser.isUkrainianClubName('Ukraine'), false);
  assert.equal(parser.isUkrainianClubName('Україна'), false);
  assert.equal(parser.getUplTeamName('Karlsruher SC'), 'Karlsruher SC');
  assert.equal(parser.getUplTeamName('Chelsea'), 'Chelsea');
  assert.equal(parser.normalizeClubLookupName('Bayern Munich'), parser.normalizeClubLookupName('Баварія Мюнхен'));
  assert.equal(parser.normalizeClubLookupName('Atlético Madrid'), parser.normalizeClubLookupName('Атлетіко'));

  // 8. Year-boundary DD.MM. resolution must roll over cleanly across Dec/Jan.
  assert.equal(parser.resolveDayMonthYear('02', '01', '2026-12-30'), '2027-01-02');
  assert.equal(parser.resolveDayMonthYear('30', '12', '2027-01-02'), '2026-12-30');

  // 9. applyCurrentScores must not bump scoreUpdatedAt for unchanged finished matches.
  const oldStamp = '2026-12-10T10:00:00.000Z';
  const finishedMatch = {
    home: 'Угорщина', away: 'Україна', league: 'Ліга націй УЄФА',
    dateIso: today, time: '21:45', status: 'Match Finished', score: '0 - 1', scoreUpdatedAt: oldStamp
  };
  const updated = parser.applyCurrentScores(
    { 'Ліга націй УЄФА': [finishedMatch] },
    [{ dateEvent: today, strHomeTeam: 'Угорщина', strAwayTeam: 'Україна', strStatus: 'Match Finished', intHomeScore: 0, intAwayScore: 1, strTime: '21:45', isLocalTime: true }]
  );
  assert.equal(updated['Ліга націй УЄФА'][0].scoreUpdatedAt, oldStamp);

  // 10. TTL minutes: 5m for live, 10m for today/tomorrow, 120m otherwise.
  assert.equal(parser.getRefreshTtlMinutes({
    'УПЛ': [{ dateIso: today, status: 'Live', scoreUpdatedAt: new Date().toISOString() }]
  }), 5);
  assert.equal(parser.getRefreshTtlMinutes({
    'УПЛ': [{ dateIso: today, status: 'Match Finished', score: '1 - 0' }]
  }), 10);
  assert.equal(parser.getRefreshTtlMinutes({
    'УПЛ': [{ dateIso: parser.shiftIsoDate(today, 5), status: 'Scheduled', score: '' }]
  }), 120);

  // 11. index.html must escape XSS payloads in matches, standings, and admin list, and match status parity.
  const contentEl = { innerHTML: '' };
  const standingsEl = { innerHTML: '' };
  const adminListEl = { innerHTML: '' };
  const xssData = {
    'УПЛ': [{
      home: '<img src=x onerror=alert(1)>',
      away: 'Шахтар & "Динамо"',
      league: '<script>evil()</script> (Фінал)',
      dateIso: today,
      time: '19:00',
      status: 'Scheduled',
      score: ''
    }],
    'Таблиця УПЛ': [{
      position: 1,
      team: '<b>Динамо</b>',
      played: 1, wins: 1, draws: 0, losses: 0,
      goalsFor: 2, goalsAgainst: 0, goalDifference: 2, points: 3
    }]
  };
  const browser = vm.createContext({
    console: { log() {} },
    TextDecoder,
    TextEncoder,
    btoa,
    atob,
    document: {
      getElementById: id => id === 'content' ? contentEl : id === 'standings' ? standingsEl : id === 'adminList' ? adminListEl : { innerHTML: '', value: '', classList: { add() {}, remove() {} } },
      querySelector: () => null
    },
    fetch: async url => ({ ok: true, json: async () => url.includes('manual_matches') ? [] : xssData })
  });
  const htmlScript = fs.readFileSync('index.html', 'utf8')
    .match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/\s+load\(\);\s+setInterval\([\s\S]*$/, '');
  vm.runInContext(htmlScript, browser);
  for (const s of ['FT', 'AET', 'Match Finished', 'Live', 'Scheduled']) {
    assert.equal(browser.isFinishedStatus(s), status.isFinishedStatus(s));
    assert.equal(browser.isLiveStatus(s), status.isLiveStatus(s));
  }
  await browser.load();
  assert.ok(!contentEl.innerHTML.includes('<img src=x'));
  assert.ok(!contentEl.innerHTML.includes('<script>evil()'));
  assert.ok(contentEl.innerHTML.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!standingsEl.innerHTML.includes('<b>Динамо</b>'));
  assert.ok(standingsEl.innerHTML.includes('&lt;b&gt;Динамо&lt;/b&gt;'));

  // Verify admin list XSS escaping & UTF-8 base64 roundtrip.
  vm.runInContext(`cachedManualMatches = [{ id: "m'1", league: "<b>Бокс</b>", home: "<img src=x>", away: "Б", dateIso: "2026-12-15", time: "20:00" }]; renderAdminList();`, browser);
  assert.ok(!adminListEl.innerHTML.includes('<img src=x>'));
  assert.ok(!adminListEl.innerHTML.includes('onclick='));
  assert.ok(adminListEl.innerHTML.includes('data-action="edit"'));
  assert.ok(adminListEl.innerHTML.includes('data-id="m&#39;1"'));
  assert.equal(browser.base64ToUtf8(browser.utf8ToBase64('Усик — Фʼюрі ⚽')), 'Усик — Фʼюрі ⚽');

  console.log('All audit fix checks passed.');
}

test().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
