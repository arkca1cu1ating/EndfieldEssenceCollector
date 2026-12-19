'use strict';
/* ================= 게임 데이터 불러오기 =================
   무기 목록: data/weapons.json   [{ "star": 6, "name": "무기 이름", "essence": "민공방" }, ...]
   응집점:   data/sites.json     [{ "place": "무릉", "name": "청파채", "attr": "속성 8글자", "skill": "스킬 8글자" }, ...]
   무기 사진: images/weapons/무기 이름.png (.webp, .jpg도 가능)
   app.js의 전역(db, SETS, PAT_RE, patMatch, esc, $, render, save, toast)과 farm.js의 SITE_REGIONS를 사용한다. */
const DATA_URL = { weapons: 'data/weapons.json', sites: 'data/sites.json' };
const IMG_DIR = 'images/weapons/';
const IMG_EXT = ['png', 'webp', 'jpg'];
const STAR_OK = [3, 4, 5, 6];
const dataState = { status: 'wait', wOk: false, msgs: [], weapons: 0, sites: 0, at: null };
const IMG_OK = new Map();     // 무기 이름 → 찾은 사진 주소
const IMG_MISS = new Set();   // 사진을 찾지 못한 무기 이름
/* 파일 이름에 쓸 수 없는 글자(\ / : * ? " < > |)는 _ 로 바꾼다. 예) "작품: 중생" → "작품_ 중생.png" */
const imgBase = name => name.replace(/[\\/:*?"<>|]/g, '_').replace(/[\s.]+$/, '');
const imgUrl = f => IMG_DIR + f.split('/').map(encodeURIComponent).join('/');
function imgCandidates(w) {
  if (w.img) return [imgUrl(w.img)];
  // 1) 무기 이름 그대로 (예: J.E.T..png)  2) 쓸 수 없는 글자를 바꾼 이름 (예: J.E.T.png, 작품_ 중생.png)
  const names = [...new Set([w.name.replace(/[\\/]/g, '_'), imgBase(w.name)])];
  return names.flatMap(b => IMG_EXT.map(e => imgUrl(b + '.' + e)));
}
function weaponImgHTML(w) {
  const url = IMG_OK.get(w.name);
  const inner = url ? `<img class="wimg" src="${esc(url)}" alt="${esc(w.name)}">` : `<span class="wph" aria-hidden="true">${IMG_MISS.has(w.name) ? 'NO IMG' : '…'}</span>`;
  return `<div class="wframe r${w.star || 0}">${inner}</div>`;
}
const tryImg = url => new Promise(res => { const im = new Image(); im.onload = () => res(true); im.onerror = () => res(false); im.src = url; });
async function probeImages() {
  await Promise.all(db.weapons.map(async w => {
    if (IMG_OK.has(w.name) || IMG_MISS.has(w.name)) return;
    for (const u of imgCandidates(w)) if (await tryImg(u)) { IMG_OK.set(w.name, u); return; }
    IMG_MISS.add(w.name);
  }));
}
/* ---------- JSON 읽기 ---------- */
async function fetchJSON(url) {
  const r = await fetch(url + '?v=' + Date.now(), { cache: 'no-store' });
  if (!r.ok) throw new Error(`${url}을(를) 찾지 못했습니다 (HTTP ${r.status})`);
  const text = await r.text();
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch (e) {
    const m = e.message.match(/position (\d+)/);
    const line = m ? text.slice(0, +m[1]).split('\n').length : 0;
    throw new Error(`${url} JSON 문법 오류${line ? ` (${line}번째 줄 근처)` : ''}: ${e.message}`);
  }
}
const pick = (o, keys) => { for (const k of keys) if (o[k] != null && o[k] !== '') return o[k]; return ''; };
function parseWeaponData(raw, msgs) {
  const arr = Array.isArray(raw) ? raw : raw && Array.isArray(raw.weapons) ? raw.weapons : null;
  if (!arr) throw new Error('weapons.json은 [ ... ] 배열이어야 합니다');
  const out = [], seen = new Set(), noStar = [];
  arr.forEach((x, n) => {
    const at = `weapons.json ${n + 1}번째 항목`;
    if (!x || typeof x !== 'object') return msgs.push(`${at}: { } 형식이 아닙니다`);
    const name = String(pick(x, ['name', '이름'])).trim().replace(/\s+/g, ' ');
    const pattern = String(pick(x, ['essence', '에센스', '기질'])).replace(/\s/g, '');
    const star = +pick(x, ['star', '성급']);
    if (!name) return msgs.push(`${at}: name이 비어 있습니다`);
    if (!PAT_RE.test(pattern)) return msgs.push(`${at} (${name}): essence "${pattern}"이(가) 올바르지 않습니다. 예) 민공방, 주-강`);
    if (seen.has(name)) return msgs.push(`${at}: "${name}" 이름이 중복되어 건너뜁니다`);
    seen.add(name);
    if (!STAR_OK.includes(star)) noStar.push(name);
    out.push({ id: out.length + 1, name, pattern, star: STAR_OK.includes(star) ? star : 0, img: String(pick(x, ['img', '사진'])), equip: null });
  });
  if (noStar.length) msgs.push(`star(3~6)가 비었거나 잘못된 무기 ${noStar.length}개 — 테두리가 회색으로 표시됩니다: ${noStar.slice(0, 8).join(', ')}${noStar.length > 8 ? ' …' : ''}`);
  return out;
}
function parseSiteData(raw, msgs) {
  const arr = Array.isArray(raw) ? raw : raw && Array.isArray(raw.sites) ? raw.sites : null;
  if (!arr) throw new Error('sites.json은 [ ... ] 배열이어야 합니다');
  const regions = [], byName = new Map(), keys = new Set();
  arr.forEach((x, n) => {
    const at = `sites.json ${n + 1}번째 항목`;
    if (!x || typeof x !== 'object') return msgs.push(`${at}: { } 형식이 아닙니다`);
    const place = String(pick(x, ['place', '지역'])).trim(), name = String(pick(x, ['name', '이름'])).trim();
    const attrs = String(pick(x, ['attr', '속성'])).replace(/[\s,]/g, '');
    const series = String(pick(x, ['skill', '스킬', 'series', '시리즈'])).replace(/[\s,]/g, '');
    if (!place || !name) return msgs.push(`${at}: place와 name이 필요합니다`);
    const tag = `${at} (${place} · ${name})`;
    const badA = [...attrs].filter(c => !SETS[1].includes(c)), badR = [...series].filter(c => !SETS[2].includes(c));
    if (badA.length) return msgs.push(`${tag}: attr에 없는 글자 "${badA.join('')}" (가능: ${SETS[1]})`);
    if (badR.length) return msgs.push(`${tag}: skill에 없는 글자 "${badR.join('')}" (가능: ${SETS[2]})`);
    if (new Set(attrs).size !== attrs.length || new Set(series).size !== series.length) return msgs.push(`${tag}: 같은 글자가 두 번 들어 있습니다`);
    if (!attrs.length || !series.length) return msgs.push(`${tag}: attr·skill이 비어 있습니다`);
    if (attrs.length !== 8 || series.length !== 8) msgs.push(`${tag}: attr ${attrs.length}개 · skill ${series.length}개 (보통 8개씩) — 입력한 대로 계산합니다`);
    const key = siteKey(place, name);
    if (keys.has(key)) return msgs.push(`${tag}: 같은 응집점이 중복되어 건너뜁니다`);
    keys.add(key);
    if (!byName.has(place)) { const r = { name: place, sites: [] }; byName.set(place, r); regions.push(r); }
    byName.get(place).sites.push({ key, name, attrs, series });
  });
  return regions;
}
/* 이름 기준으로 저장된 장착 정보를 무기에 연결 */
function applyEquips(list) {
  const items = new Map(db.items.map(i => [i.id, i]));
  for (const w of list) {
    const id = db.equips[w.name], it = id != null ? items.get(id) : null;
    w.equip = it && patMatch(w.pattern, it.c) ? id : null;
  }
  return list;
}
async function loadGameData() {
  dataState.status = 'loading'; renderData();
  const msgs = [];
  const [wr, sr] = await Promise.allSettled([fetchJSON(DATA_URL.weapons), fetchJSON(DATA_URL.sites)]);
  const fileHint = location.protocol === 'file:' ? ' — index.html을 더블클릭해서 열면 브라우저가 JSON 파일을 읽지 못합니다. GitHub Pages나 로컬 서버로 여세요.' : '';
  let okW = false, okS = false;
  if (wr.status === 'fulfilled') {
    try { db.weapons = applyEquips(parseWeaponData(wr.value, msgs)); okW = true; } catch (e) { msgs.push(e.message); }
  } else msgs.push(wr.reason.message + fileHint);
  if (sr.status === 'fulfilled') {
    try { SITE_REGIONS = parseSiteData(sr.value, msgs); okS = true; } catch (e) { msgs.push(e.message); }
  } else msgs.push(sr.reason.message + fileHint);
  Object.assign(dataState, { status: okW && okS ? 'ok' : 'err', wOk: okW, msgs, weapons: db.weapons.length, at: new Date() });
  // 무기 목록보다 먼저 스캔한 기질의 장착 무기 반영
  if (okW && typeof applyPendingEquips === 'function') applyPendingEquips();
  IMG_OK.clear(); IMG_MISS.clear();
  save(); render();
  if (okW) { await probeImages(); render(); }
}
/* ---------- 게임 데이터 패널 ---------- */
function renderData() {
  const box = $('dataPanel'); if (!box) return;
  const st = dataState, sites = SITE_REGIONS.reduce((s, r) => s + r.sites.length, 0);
  const starCnt = STAR_OK.slice().reverse().map(s => `<span class="wstar r${s}">★${s}</span> ${db.weapons.filter(w => w.star === s).length}`).join(' · ');
  const label = { wait: '대기', loading: '불러오는 중…', ok: '정상', err: '오류 있음' }[st.status];
  const miss = db.weapons.filter(w => IMG_MISS.has(w.name));
  box.innerHTML = `
    <div class="summary">
      <div class="stat"><b>${db.weapons.length}</b><span>무기 · data/weapons.json</span></div>
      <div class="stat"><b>${sites}</b><span>응집점 ${SITE_REGIONS.length}개 지역 · data/sites.json</span></div>
      <div class="stat"><b>${IMG_OK.size}</b><span>사진 찾음 · images/weapons/</span></div>
      <div class="stat"><b class="${st.status === 'ok' ? 'st-ok' : st.status === 'err' ? 'st-check' : ''}">${label}</b><span>${st.at ? st.at.toLocaleTimeString() + ' 불러옴' : '상태'}</span></div>
    </div>
    <div class="hint">${starCnt} · 미입력 ${db.weapons.filter(w => !w.star).length}</div>
    ${st.msgs.length ? `<ul class="dmsg">${st.msgs.map(m => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}
    ${miss.length ? `<details class="manual"><summary>사진을 찾지 못한 무기 ${miss.length}개 (넣을 파일 이름)</summary>
      <div class="dfiles">${miss.map(w => `<code>${esc(w.img || imgBase(w.name) + '.png')}</code>`).join('')}</div></details>` : ''}`;
}
