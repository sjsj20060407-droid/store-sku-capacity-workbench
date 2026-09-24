const CATEGORY_META = {
  RAIL: { zh: '挂杆', en: 'RAIL', aliases: ['挂杆', '挂通', 'rail'] },
  SILVER: { zh: '银色挂架', en: 'SILVER', aliases: ['银色挂架', '银色架', 'silver'] },
  'FACE-OUT': { zh: '正挂', en: 'FACE-OUT', aliases: ['正挂', 'faceout', 'face-out'] },
  'FREE STANDING': { zh: '独立式陈列架', en: 'FREE STANDING', aliases: ['独立式陈列架', '独立式', '落地架', 'freestanding', 'free standing'] },
  TABLE: { zh: '陈列桌', en: 'TABLE', aliases: ['陈列桌', '桌子', '桌', 'table'] }
};

export function normalizeFixtureCategory(category) {
  const value = String(category || '').trim().toUpperCase().replace(/[_\s]+/g, ' ');
  if (!value || value === 'RAIL') return 'RAIL';
  if (value === 'SILVER') return 'SILVER';
  if (value === 'FACE OUT' || value === 'FACE-OUT') return 'FACE-OUT';
  if (value === 'FREE STANDING') return 'FREE STANDING';
  if (value === 'TABLE') return 'TABLE';
  return value;
}

export function fixtureCategoryLabel(category) {
  const normalized = normalizeFixtureCategory(category);
  const meta = CATEGORY_META[normalized];
  return meta ? `${meta.zh} / ${meta.en}` : normalized;
}

export function fixtureDisplayName(fixture) {
  return `${fixtureCategoryLabel(fixture.category)} · ${fixture.label}`;
}

function normalizePhrase(value) {
  return String(value || '')
    .replace(/([零〇一二两三四五六七八九])点([零〇一二两三四五六七八九])(?=米|m)/gi, (_, whole, decimal) => `${chineseInteger(whole)}.${chineseInteger(decimal)}`)
    .replace(/([零〇一二两三四五六七八九十]+)(?=米|m)/gi, number => String(chineseInteger(number)))
    .toLowerCase()
    .replace(/[“”"']/g, '')
    .replace(/米/g, 'm')
    .replace(/[\s/·]/g, '')
    .replace(/设置为|设为|改为|填写|填入|数量|是/g, '');
}

function chineseInteger(value) {
  if (/^\d+$/.test(value)) return Number(value);
  const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (value === '十') return 10;
  if (value.includes('百')) {
    const [hundreds, rest = ''] = value.split('百');
    const head = digits[hundreds] ?? 1;
    return head * 100 + (rest ? chineseInteger(rest) : 0);
  }
  if (value.includes('十')) {
    const [tens, ones = ''] = value.split('十');
    return (tens ? digits[tens] : 1) * 10 + (ones ? digits[ones] : 0);
  }
  if (value.length === 1 && value in digits) return digits[value];
  return Number.NaN;
}

function splitTranscript(transcript) {
  const withBoundaries = String(transcript || '').replace(
    /([零〇一二两三四五六七八九十百\d]+)\s*(个|件|组|套|根|张)(?=\s*[^，,；;。\n])/g,
    '$1$2，'
  );
  return withBoundaries.split(/[，,；;。\n]+/).map(item => item.trim()).filter(Boolean);
}

function labelAliases(label) {
  const normalized = normalizePhrase(label);
  const aliases = new Set([normalized]);
  if (normalized.endsWith('m')) aliases.add(normalized.slice(0, -1));
  return aliases;
}

function categoryFromPhrase(phrase) {
  for (const [category, meta] of Object.entries(CATEGORY_META)) {
    for (const alias of meta.aliases) {
      const normalizedAlias = normalizePhrase(alias);
      const index = phrase.indexOf(normalizedAlias);
      if (index >= 0) {
        return { category, remainder: `${phrase.slice(0, index)}${phrase.slice(index + normalizedAlias.length)}` };
      }
    }
  }
  return null;
}

function matchFixture(rawName, fixtures) {
  const phrase = normalizePhrase(rawName).replace(/^请/, '');
  const qualified = categoryFromPhrase(phrase);
  const candidates = fixtures.filter(fixture => {
    const category = normalizeFixtureCategory(fixture.category);
    if (qualified && category !== qualified.category) return false;
    const target = qualified ? qualified.remainder : phrase;
    return labelAliases(fixture.label).has(target);
  });
  if (qualified) return candidates.length === 1 ? { fixture: candidates[0] } : { candidates };
  const rails = candidates.filter(fixture => normalizeFixtureCategory(fixture.category) === 'RAIL');
  if (rails.length === 1) return { fixture: rails[0] };
  if (candidates.length === 1) return { fixture: candidates[0] };
  return { candidates };
}

export function parseBatchTranscript(transcript, fixtures = []) {
  const matches = [];
  const issues = [];
  const byFixture = new Map();
  const duplicates = new Set();

  for (const phrase of splitTranscript(transcript)) {
    const quantityMatch = phrase.match(/([零〇一二两三四五六七八九十百\d]+)\s*(?:个|件|组|套|根|张)?\s*$/);
    if (!quantityMatch) {
      issues.push({ type: 'invalid-quantity', phrase, message: '没有识别到有效的整数数量' });
      continue;
    }
    const quantity = chineseInteger(quantityMatch[1]);
    if (!Number.isInteger(quantity) || quantity < 0) {
      issues.push({ type: 'invalid-quantity', phrase, message: '数量必须是非负整数' });
      continue;
    }
    const fixturePhrase = phrase.slice(0, quantityMatch.index).trim();
    const result = matchFixture(fixturePhrase, fixtures);
    if (!result.fixture) {
      issues.push({
        type: result.candidates?.length > 1 ? 'ambiguous' : 'unmatched',
        phrase,
        message: result.candidates?.length > 1 ? '匹配到多个设施，请补充设施分类' : '没有找到对应设施'
      });
      continue;
    }
    if (byFixture.has(result.fixture.id)) {
      duplicates.add(result.fixture.id);
      continue;
    }
    const match = {
      fixtureId: result.fixture.id,
      fixtureName: fixtureDisplayName(result.fixture),
      quantity,
      phrase
    };
    byFixture.set(result.fixture.id, match);
    matches.push(match);
  }

  if (duplicates.size) {
    for (const fixtureId of duplicates) {
      const first = byFixture.get(fixtureId);
      const index = matches.findIndex(item => item.fixtureId === fixtureId);
      if (index >= 0) matches.splice(index, 1);
      issues.unshift({ type: 'duplicate', phrase: first?.phrase || fixtureId, message: '同一设施被重复提及，请只保留一个数量' });
    }
  }

  return { transcript: String(transcript || '').trim(), matches, issues };
}
