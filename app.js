'use strict';
/* ================= 기본 데이터 ================= */
const SETS = ['민힘의지주', '공생물열전냉자치오궁아유', '강억추분사기잔고의골방어흐효영'];   // v18: 3번째 '영'(영속)은 기존 데이터 호환을 위해 맨 뒤에 추가
/* 게임에 표시되는 전체 이름 (SETS와 같은 순서). OCR 결과를 이 이름들과 비교해 판별 */
const NAMES = [
  ['민첩 증가', '힘 증가', '의지 증가', '지능 증가', '주요 능력치 증가'],
  ['공격력 증가', '생명력 증가', '물리 피해 증가', '열기 피해 증가', '전기 피해 증가', '냉기 피해 증가',
   '자연 피해 증가', '치명타 확률 증가', '오리지늄 아츠 강도 증가', '궁극기 충전 효율 증가', '아츠 피해 증가', '치유 효율 증가'],
  ['강공', '억제', '추격', '분쇄', '사기', '기예', '잔혹', '고통', '의료', '골절', '방출', '어둠', '흐름', '효율', '영속']
];
/* OCR이 쓸 수 있는 글자를 전체 이름에 나오는 글자로 제한 */
const KOR_WHITELIST = [...new Set(NAMES.flat().join('').replace(/\s/g, ''))].join('') + ' ';
const STORE_KEY = 'essence-scanner-v1';
const MAXLV = [6, 6, 3];                         // 1·2번째 +1~+6, 3번째 +1~+3
const COST = [[30, 60, 120, 250, 450], [30, 60, 120, 250, 450], [120, 300]]; // 단계별 업그레이드 비용
const MAX_REM = 910 + 910 + 420;                 // 111 기질의 남은 재화
const LOG_MAX = 60;                              // 교체 안내 보관 개수
/* 1920x1080 기준 좌표 [x, y, w, h].
   게임 화면은 가로 폭을 기준으로 커지고 작아진다. 그래서 x·y 모두 (사진 너비 / 1920)을 곱한다.
   16:10(예: 1920x1200)은 16:9보다 아래로 oy(= 사진 높이/배율 - 1080, 1920x1200이면 120)만큼 길다.
   위쪽에 붙은 것(창고 목록·상세 패널 세 줄)은 그대로, 아래쪽에 붙은 것(장착 무기 칸·보상 팝업)은 oy만큼 내린다. */
const LAYOUTS = {
  A: { // 귀중품 창고 화면 (오른쪽 상세 패널)
    label: '창고',
    name: [[1504, 361, 256, 28], [1504, 417, 256, 28], [1504, 474, 256, 28]],
    num:  [[1818, 387, 50, 27], [1818, 443, 50, 27], [1818, 499, 50, 27]],
    pip:  [[1490, 400, 175], [1490, 456, 175], [1490, 512, 175]], // [x, centerY, w]
    thumb: [1480, 350, 410, 180],
    wpn:  [1553, 875, 312, 85]   // 오른쪽 아래 "무기 이름 / 장착 완료"
  },
  B: { // 기질 식각 화면 (큰 회색 막대 3개)
    label: '식각',
    name: [[766, 657, 484, 40], [766, 772, 484, 40], [766, 888, 484, 40]],
    num:  [[1612, 655, 70, 45], [1612, 770, 70, 45], [1612, 886, 70, 45]],
    pip:  [[1430, 677, 125], [1430, 792, 125], [1430, 907, 125]],
    thumb: [740, 630, 1150, 310]
  },
  C: { label: '보상' }  // 보상 획득 화면. 팝업 위치가 매번 달라서 좌표는 REWARD로 계산
};
/* 보상 획득 화면 팝업 (1920 기준, 팝업 왼쪽 끝 x0에서 잰 거리). 노란 머리줄을 찾아 x0를 정한다 */
const REWARD = {
  w: 438, scanY: [345, 349, 389, 393, 397],          // 팝업 너비, 노란 머리줄을 찾을 행
  headX: 14, headY: 368, headW: 404, headH: 34,      // 머리줄 "무결 기질 · ○○"
  lineY: [855, 911, 967],                            // 세 줄 이름의 가운데 y
  nameX: 44, nameW: 320, nameH: 27,
  numX: 367, numDy: 22, numW: 64, numH: 27,          // "+1" (이름 가운데에서 아래로 numDy)
  pipX: 23, pipDy: 24, pipW: 175,                    // 노란 빗금 막대 (이름 가운데에서 아래로 pipDy)
  thumbY: 798, thumbH: 218
};
/* 화면비 허용 범위: 16:10(1.6) ~ 16:9(1.78) */
const ratioOkOf = (w, h) => { const r = w / h; return r > 1.58 && r < 1.8; };
const shiftR = (r, oy) => { const q = r.slice(); q[1] += oy; return q; };
/* 창고 화면 장착 무기 칸 (예비 위치). 실제로는 findEquipBox로 장착 칸의 밝은 바탕 상자를 찾아 그 안만 읽는다 */
const wpnRect = oy => oy > 20 ? [LAYOUTS.A.wpn[0], LAYOUTS.A.wpn[1] + oy + 8, LAYOUTS.A.wpn[2], LAYOUTS.A.wpn[3] - 8] : LAYOUTS.A.wpn;
/* 장착 칸 찾기: 장착된 기질만 오른쪽 아래에 "무기 이름 / 장착 완료"가 든 밝은 회색 상자(밝기 약 35~42, 높이 약 60)가 생긴다.
   그 위의 "기질 찜 목록 선택 무기"(무기 이름 / 노란 "완벽한 조합")는 바탕이 어두워 상자가 없다.
   상자 오른쪽(글자가 없는 x 1800~1860)의 줄별 밝기로 상자를 찾는다. 없으면 null = 장착 안 됨.
   1920 기준. 16:9에서 상자는 y 896~956, 16:10에서는 oy(120)만큼 아래 */
function findEquipBox(bmp, sx, sy, oy = 0) {
  const r = [1800, 850 + oy, 60, 235];
  const { L, w, h } = regionLum(bmp, r, sx, sy);
  const rowOk = [];
  for (let y = 0; y < h; y++) {
    let sum = 0, sq = 0;
    for (let x = 0; x < w; x++) { const v = L[y * w + x]; sum += v; sq += v * v; }
    const m = sum / w, sd = Math.sqrt(Math.max(0, sq / w - m * m));
    rowOk.push(m >= 27 && m <= 70 && sd < 14);
  }
  let best = null, a = -1;
  for (let y = 0; y <= h; y++) {
    if (y < h && rowOk[y]) { if (a < 0) a = y; continue; }
    if (a >= 0) { const len = (y - a) / sy; if (len >= 40 && len <= 95) best = [a, y - 1]; a = -1; }   // 맨 아래 상자를 쓴다
  }
  if (!best) return null;
  const top = r[1] + best[0] / sy, bot = r[1] + best[1] / sy;
  return [1553, top + 2, 312, bot - top - 4];
}
/* 식각 화면(B)은 16:10 예시가 없어 위치를 모른다. 위 고정·가운데·아래 고정을 모두 시도한다 */
const bOffsets = oy => oy > 20 ? [Math.round(oy / 2), 0, oy] : [0];
function layOf(key, oy) {
  const L = LAYOUTS[key];
  if (key !== 'B' || !oy) return L;
  return { label: L.label, name: L.name.map(r => shiftR(r, oy)), num: L.num.map(r => shiftR(r, oy)), pip: L.pip.map(r => shiftR(r, oy)), thumb: shiftR(L.thumb, oy) };
}
/* ================= 상태 ================= */
// weapons는 data/weapons.json에서 채움 (저장 안 함). log = 교체 안내, lowCost = 파밍 3·4순위 기준
let db = { items: [], seen: {}, nextId: 1, weapons: [], equips: {}, siteOff: {}, goal: 1, log: [], lowCost: 1000 };
const thumbs = new Map();     // id -> dataURL (세션 한정)
const wthumbs = new Map();    // id -> 장착 무기 영역 dataURL (세션 한정)
let pool = [];                // [{kor, num, wpn}]
let cancelFlag = false;
let busy = false;
const $ = id => document.getElementById(id);
const toast = msg => { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 3200); };
const clampCost = v => Math.min(MAX_REM, Math.max(0, Number.isFinite(+v) ? Math.round(+v) : 1000));
function load() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(STORE_KEY)); } catch (e) {}
  if (s && Array.isArray(s.items)) db = Object.assign({ seen: {}, nextId: 1, goal: 1, log: [], lowCost: 1000 }, s);
  db.items.forEach(i => { i.l = clampLv(i.l); });
  db.nextId = Math.max(db.nextId || 1, ...db.items.map(i => i.id + 1), 1);
  // v6: 장착 정보는 무기 이름 기준으로 저장. v4·v5의 weapons 배열에서 옮겨 온다.
  if (!db.equips || typeof db.equips !== 'object' || Array.isArray(db.equips)) db.equips = {};
  if (s && Array.isArray(s.weapons)) for (const w of s.weapons) if (w && w.name && w.equip != null && !(w.name in db.equips)) db.equips[w.name] = w.equip;
  db.weapons = [];
  if (!Array.isArray(db.log)) db.log = [];
  db.lowCost = clampCost(db.lowCost);
  delete db.nextWid; delete db.fixes;
  if (typeof farmNormalize === 'function') farmNormalize();   // 응집점 제외 설정
  save();
}
/* 현재 무기의 장착 상태를 이름 기준 표(db.equips)에 반영. 사라진 기질을 가리키는 항목은 지운다 */
function syncEquips() {
  for (const w of db.weapons) { if (w.equip != null) db.equips[w.name] = w.equip; else delete db.equips[w.name]; }
  const ids = new Set(db.items.map(i => i.id));
  for (const k of Object.keys(db.equips)) if (!ids.has(db.equips[k])) delete db.equips[k];
}
let saveT = null;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    try { syncEquips(); const { weapons, ...rest } = db; localStorage.setItem(STORE_KEY, JSON.stringify(rest)); }
    catch (e) { toast('자동 저장 실패: 백업 파일을 따로 보관하세요'); }
  }, 300);
}
const codeStr = c => SETS[0][c[0]] + SETS[1][c[1]] + SETS[2][c[2]];
/* 조합 번호: 1번째 5 × 2번째 12 × 3번째 15 = 900종 (v18: 3번째에 '영속' 추가) */
const N2 = SETS[1].length, N3 = SETS[2].length, N23 = N2 * N3, NCOMBO = SETS[0].length * N23;
const comboOf = n0 => [Math.floor(n0 / N23), Math.floor(n0 / N3) % N2, n0 % N3];   // n0: 0 ~ NCOMBO-1
const comboNo = c => c[0] * N23 + c[1] * N3 + c[2] + 1;
/* v18.1: data/sites.json 어느 응집점의 attr·skill에도 없는 2·3번째 기질(예: 아직 거점이 없는 '영속')은
   파밍 추천 · 도감 수 · 목표 달성 조건에서 없는 것으로 본다. sites.json에 넣고 다시 불러오면 자동으로 다시 들어간다.
   체크 해제한 응집점도 '나오는 곳'으로 센다. sites.json을 아직 못 읽었으면 전부 나오는 것으로 본다. */
function dropSets() {
  const regs = typeof SITE_REGIONS !== 'undefined' ? SITE_REGIONS : [];
  if (!regs.length) return null;
  const A = new Set(), R = new Set();
  for (const r of regs) for (const s of r.sites) { for (const ch of s.attrs || '') A.add(ch); for (const ch of s.series || '') R.add(ch); }
  return { A, R };
}
const canFarm = (c, ds) => !ds || (ds.A.has(SETS[1][c[1]]) && ds.R.has(SETS[2][c[2]]));
const patFarmable = (pat, ds) => !ds || ((pat[1] === '-' || ds.A.has(pat[1])) && (pat[2] === '-' || ds.R.has(pat[2])));
const esc = s => String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const clampLv = l => l.map((v, p) => Math.min(MAXLV[p], Math.max(1, v | 0 || 1)));
/* 최고 수치(663)까지 남은 재화. 적을수록 좋은 기질 */
function remCost(l) {
  let s = 0;
  for (let p = 0; p < 3; p++) for (let k = l[p] - 1; k < MAXLV[p] - 1; k++) s += COST[p][k];
  return s;
}
/* 더 좋은 기질이 앞에 오도록 정렬 (남은 재화가 같으면 먼저 얻은 기질 우선) */
const better = (a, b) => remCost(a.l) - remCost(b.l) || a.id - b.id;
/* ================= 이름 판별 (자모 단위 편집 거리) =================
   OCR이 '어둠'을 '엄'처럼 뭉개 읽어도, 글자를 초성·중성·종성으로 풀어서
   전체 이름과 비교하면 '억제'보다 '어둠'이 더 가깝게 나온다. */
function toJamo(str) {
  const out = [];
  for (const ch of str) {
    const c = ch.charCodeAt(0) - 0xAC00;
    if (c < 0 || c > 11171) continue;              // 한글 음절만 사용
    out.push('c' + Math.floor(c / 588), 'v' + Math.floor((c % 588) / 28));
    if (c % 28) out.push('j' + (c % 28));
  }
  return out;
}
function lev(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j), cur = new Array(n + 1);
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}
const NAME_JAMO = NAMES.map(set => set.map(n => ({ full: toJamo(n), core: toJamo(n.replace(/\s*증가$/, '')), syl: n.match(/[가-힣]/g) })));
function matchName(text, setIdx) {
  const q = toJamo(text);
  if (!q.length) return { idx: 0, exact: false, fail: true };
  const firstQ = (text.match(/[가-힣]/) || [''])[0];
  const qSyl = (text.match(/[가-힣]/g) || []).length;
  const scored = NAME_JAMO[setIdx].map((nm, idx) => {
    // 전체 이름·'증가' 뺀 이름·앞부분(OCR이 뒤 글자를 놓친 경우, 같은 음절 수) 중 가장 가까운 거리
    const whole = Math.min(lev(q, nm.full), lev(q, nm.core));
    const d = Math.min(whole, lev(q, toJamo(nm.syl.slice(0, qSyl).join(''))));
    const base = Math.max(1, Math.min(nm.full.length, Math.max(q.length, nm.core.length)));
    // 첫 글자가 정확히 같으면 가산점 (기질 코드는 첫 글자로 정해지므로)
    const s = d - (firstQ && NAMES[setIdx][idx][0] === firstQ ? 1.5 : 0);
    return { idx, d, s, r: d / base, whole };
  }).sort((a, b) => a.s - b.s || a.whole - b.whole || a.r - b.r);
  const best = scored[0], second = scored[1] || { s: 99 };
  // 첫 글자가 이 이름과만 정확히 같으면(예: '어' → 어둠) 뒤 글자가 잘려도 확정
  const firstHit = !!firstQ && NAMES[setIdx].filter(n => n[0] === firstQ).length === 1 && NAMES[setIdx][best.idx][0] === firstQ;
  let exact = second.s - best.s >= 1 && (best.d === 0 || best.r <= 0.5 || firstHit);
  // 첫 글자가 같은 이름이 여럿이면(치명타·치유) 둘째 글자까지 비슷해야 확정
  const shared = NAMES[setIdx].filter(n => n[0] === NAMES[setIdx][best.idx][0]).length > 1;
  if (exact && shared) {
    const q2 = (text.match(/[가-힣]/g) || [])[1], n2 = NAME_JAMO[setIdx][best.idx].syl[1];
    exact = !!q2 && !!n2 && lev(toJamo(q2), toJamo(n2)) <= 1;
  }
  return { idx: best.idx, exact, fail: best.r > 0.6 };
}
/* ================= 장착 무기 판별 =================
   창고 화면 오른쪽 아래에 "무기 이름 / 장착 완료"가 보이면 그 무기에 끼워진 기질이다.
   1) 읽은 기질과 필요 기질이 맞는 무기만 후보로 삼는다. 후보가 하나면 이름을 못 읽어도 그 무기로 확정한다.
   2) 후보가 여럿이면(예: 주공억 = J.E.T., 모범) 이름 글자와 글자 줄의 가로세로 비율로 고른다.
   한글은 자모, 영문·숫자는 글자 단위로 무기 이름과 비교한다. (J.E.T. → JET) */
const wTok = s => { const out = []; for (const ch of String(s)) { if (/[가-힣]/.test(ch)) out.push(...toJamo(ch)); else if (/[A-Za-z0-9]/.test(ch)) out.push(ch.toUpperCase()); } return out; };
const DONE_TOK = toJamo('장착완료');
const isDone = s => { const t = String(s || '').replace(/\s/g, ''); return !!t && (/완료|장착/.test(t) || (toJamo(t).length > 0 && lev(toJamo(t), DONE_TOK) <= 3)); };
/* 무기 이름 글자 줄의 가로/세로 비율 (글꼴로 잰 예상값) */
const inkCache = new Map();
function inkRatio(name) {
  if (inkCache.has(name)) return inkCache.get(name);
  let r = 0;
  try {
    const ctx = mkCanvas(8, 8).getContext('2d');
    ctx.font = '700 100px "Malgun Gothic", "Noto Sans KR", "Noto Sans CJK KR", sans-serif';
    const m = ctx.measureText(name);
    const w = (m.actualBoundingBoxLeft || 0) + (m.actualBoundingBoxRight || m.width);
    const h = (m.actualBoundingBoxAscent || 0) + (m.actualBoundingBoxDescent || 0);
    r = h > 0 ? w / h : 0;
  } catch (e) {}
  inkCache.set(name, r);
  return r;
}
/* texts = 무기 칸 OCR 결과들, ww = 이름 줄 비율(0이면 모름), code = 기질 조합 */
function pickWeapon(texts, ww, code) {
  const lines = [...new Set(texts.flatMap(t => String(t || '').split('\n')).map(s => s.trim()))].filter(s => wTok(s).length && !isDone(s));
  const shown = lines.length ? lines.map(s => `"${s}"`).join(', ') : '(글자 없음)';
  const tdist = w => { const nt = wTok(w.name); let b = 1; for (const l of lines) b = Math.min(b, lev(wTok(l), nt) / Math.max(1, nt.length)); return b; };
  const wpen = w => { const e = inkRatio(w.name); return ww && e ? Math.min(1, Math.abs(Math.log(ww / e))) : 0; };
  const cands = code ? db.weapons.filter(w => patMatch(w.pattern, code)) : [];
  const others = db.weapons.filter(w => !cands.includes(w)).map(w => ({ w, d: tdist(w) })).sort((a, b) => a.d - b.d);
  // 필요 기질이 다른 무기 이름이 또렷하게 읽히면 그 무기로 본다 (applyScanEquip이 확인 필요로 넘김)
  const clearOther = d => others[0] && others[0].d <= 0.2 && d > 0.45;
  if (cands.length === 1) {
    const d = tdist(cands[0]);
    if (clearOther(d)) return { name: others[0].w.name, sure: true };
    return { name: cands[0].name, sure: true };
  }
  if (cands.length > 1) {
    const s = cands.map(w => ({ w, d: tdist(w), s: tdist(w) + 0.4 * wpen(w) })).sort((a, b) => a.s - b.s);
    const b = s[0], n = s[1];
    if (clearOther(b.d)) return { name: others[0].w.name, sure: true };
    const sure = b.d <= 0.6 && n.s - b.s >= 0.2;
    return { name: b.w.name, sure, why: `필요 기질이 같은 무기가 ${cands.length}개(${s.map(x => x.w.name).join(', ')})인데, 읽은 글자 ${shown}로는 확실하지 않습니다 → ${b.w.name}?` };
  }
  const b = others[0], n = others[1] || { d: 9 };
  if (!b || b.d > 0.45) return { name: '', sure: false };
  return { name: b.w.name, sure: b.d <= 0.3 && n.d - b.d >= 0.15, why: `장착 무기 이름이 불확실합니다: ${shown} → ${b.w.name}?` };
}
/* 스캔한 기질의 장착 무기 판정. it.wn = 무기 이름, it.why = 확인이 필요한 이유
   it.ocr.wv = { t: 이름 OCR들, ww: 이름 줄 비율, eq: 장착 완료 여부 } (v15). 없으면 예전 원문(text)으로 판정 */
function judgeWeapon(it, text) {
  delete it.why; delete it.wn; delete it.wq;
  const v = it.ocr && it.ocr.wv;
  if (!v && !text) return;
  if (!db.weapons.length) { it.wq = 1; return; }     // 무기 목록을 불러온 뒤 다시 판정
  const texts = v ? v.t : String(text).split('\n');
  // v16 이전 스캔: 장착 칸 대신 찜 목록의 노란 "완벽한 조합"을 읽은 경우는 장착 아님
  if (v && !v.box && !isDone(v.d) && /[벽력]한|조합|한\s*조/.test(texts.join(' '))) return;
  if (!(v ? !!v.eq : texts.some(isDone))) return;
  const m = pickWeapon(texts, v ? v.ww : 0, it.c);
  if (!m.name) { it.st = 'check'; it.why = '장착 완료 표시는 있지만 무기 이름을 읽지 못했습니다. 아래에서 무기를 고르세요.'; return; }
  it.wn = m.name;
  if (!m.sure) { it.st = 'check'; it.why = m.why; }
}
/* 판정한 무기에 기질을 끼운다. 그 무기에 있던 다른 기질은 빠진다 */
function applyScanEquip(it) {
  if (!it || !it.wn || it.st === 'check') return 0;
  const w = db.weapons.find(x => x.name === it.wn);
  if (!w) return 0;
  if (!patMatch(w.pattern, it.c)) { it.st = 'check'; it.why = `인식한 무기 ${w.name}의 필요 기질(${w.pattern})과 맞지 않습니다`; return 0; }
  db.weapons.forEach(x => { if (x.equip === it.id) x.equip = null; });
  w.equip = it.id; delete it.why;
  return 1;
}
/* 무기 목록을 불러오기 전에 스캔한 기질의 장착 정보를 반영 (data.js에서 호출) */
function applyPendingEquips() {
  let n = 0;
  for (const it of db.items) if (it.wq && it.ocr) { judgeWeapon(it, it.ocr.w); if (applyScanEquip(it)) n++; }
  if (n) toast(`스캔에서 읽은 장착 정보 ${n}개를 반영했습니다`);
}
/* ================= 이미지 처리 ================= */
function mkCanvas(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return c; }
function regionLum(bmp, r, sx, sy) {
  const w = Math.round(r[2] * sx), h = Math.round(r[3] * sy);
  const c = mkCanvas(w, h), ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, r[0] * sx, r[1] * sy, r[2] * sx, r[3] * sy, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data, L = new Float32Array(w * h);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) L[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return { L, w, h };
}
function stats(L) { let s = 0, q = 0; for (const v of L) { s += v; q += v * v; } const m = s / L.length; return { mean: m, std: Math.sqrt(Math.max(0, q / L.length - m * m)) }; }
/* 화면 유형 판별: 식각 화면은 막대 영역이 균일한 회색 */
function detectLayout(bmp, sx, sy, oy = 0) {
  for (const o of bOffsets(oy)) {
    const a = stats(regionLum(bmp, [1220, 640 + o, 190, 75], sx, sy).L);
    const b = stats(regionLum(bmp, [1220, 755 + o, 190, 75], sx, sy).L);
    if (a.std < 14 && b.std < 14 && a.mean > 45 && a.mean < 160) return { key: 'B', o };
  }
  return { key: 'A', o: 0 };
}
/* OCR용 전처리: 확대 → 회색조 → Otsu 이진화 → 흰 배경에 검은 글자
   dark = true면 밝은 바탕의 어두운 글자(보상 화면), thr를 주면 그 밝기로 자른다 */
function prepCrop(bmp, r, sx, sy, scale = 3, dark = false, thr0 = null) {
  const pad = 16, W = Math.round(r[2] * scale), H = Math.round(r[3] * scale);
  const c = mkCanvas(W + pad * 2, H + pad * 2), ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, r[0] * sx, r[1] * sy, r[2] * sx, r[3] * sy, pad, pad, W, H);
  const img = ctx.getImageData(pad, pad, W, H), d = img.data;
  const hist = new Array(256).fill(0), L = new Uint8Array(W * H);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) { const v = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) | 0; L[j] = v; hist[v]++; }
  const total = L.length; let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0, wB = 0, maxV = -1, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue; const wF = total - wB; if (!wF) break;
    sumB += t * hist[t]; const mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > maxV) { maxV = v; thr = t; }
  }
  if (thr0 != null) thr = thr0;
  for (let j = 0; j < L.length; j++) { const o = (dark ? L[j] <= thr : L[j] > thr) ? 0 : 255; d[j * 4] = d[j * 4 + 1] = d[j * 4 + 2] = o; d[j * 4 + 3] = 255; }
  ctx.putImageData(img, pad, pad);
  return c;
}
/* 막대의 밝은 눈금 개수 세기 (레벨 교차 검증용) */
function countPips(bmp, p, sx, sy) {
  const counts = [];
  for (let dy = -3; dy <= 3; dy++) {
    const { L, w } = regionLum(bmp, [p[0], p[1] + dy, p[2], 1], sx, sy);
    let runs = 0, len = 0; const minLen = Math.max(2, Math.round(3 * sx));
    for (let x = 0; x <= w; x++) {
      if (x < w && L[x] > 200) len++;
      else { if (len >= minLen) runs++; len = 0; }
    }
    counts.push(runs);
  }
  counts.sort((a, b) => a - b);
  return counts[3];
}
function makeThumb(bmp, r, sx, sy) {
  const W = 360, H = Math.round(W * r[3] / r[2]);
  const c = mkCanvas(W, H); c.getContext('2d').drawImage(bmp, r[0] * sx, r[1] * sy, r[2] * sx, r[3] * sy, 0, 0, W, H);
  return c.toDataURL('image/jpeg', 0.75);
}
/* OCR 원문 한 줄 → 판별 결과 (스캔·다시 판별에서 공통 사용) */
function judgeLine(i, nameText, numText, pips) {
  const m = matchName(nameText, i);
  const digits = String(numText).replace(/[^0-9]/g, '');
  const ocrLv = digits ? +digits[digits.length - 1] : 0;
  const raw = ocrLv || pips || 1;
  const lvOk = raw >= 1 && raw <= MAXLV[i] && ocrLv === pips;
  return { idx: m.idx, exact: m.exact, fail: m.fail, lv: Math.min(MAXLV[i], Math.max(1, raw)), lvOk, nameText, numText, pips };
}
async function analyze(bmp, key, eng, sx, sy, o = 0) {
  const lay = layOf(key, o), lines = [];
  for (let i = 0; i < 3; i++) {
    const nameRes = await eng.kor.recognize(prepCrop(bmp, lay.name[i], sx, sy));
    const numRes = await eng.num.recognize(prepCrop(bmp, lay.num[i], sx, sy));
    lines.push(judgeLine(i, (nameRes.data.text || '').trim(), (numRes.data.text || '').trim(), countPips(bmp, lay.pip[i], sx, sy)));
  }
  const score = lines.reduce((s, l) => s + (l.exact ? 2 : l.fail ? -2 : 0) + (l.lvOk ? 1 : 0), 0);
  return { key, lines, score, lay };
}
/* ================= 보상 획득 화면 (노란 머리줄 "무결 기질 · ○○" 팝업) =================
   팝업 위치가 매번 달라서 노란 머리줄을 찾아 좌표를 정한다. 좌표는 1920 기준. */
const isYellow = (d, i) => { const r = d[i], g = d[i + 1], b = d[i + 2]; return r > 190 && g > 120 && g < 250 && b < 120 && r - b > 100; };
function findRewardPopup(bmp, sx, sy, oy = 0) {
  const W = bmp.width, c = mkCanvas(W, 1), ctx = c.getContext('2d', { willReadFrequently: true });
  const gapMax = Math.max(3, Math.round(12 * sx));
  let best = null;
  for (const y0 of REWARD.scanY) {           // 머리줄 글자(흰색)를 피해 위·아래 가장자리 행만 본다
    ctx.clearRect(0, 0, W, 1);
    ctx.drawImage(bmp, 0, Math.round((y0 + oy) * sy), W, 1, 0, 0, W, 1);
    const d = ctx.getImageData(0, 0, W, 1).data;
    let start = -1, last = -1;
    const close = () => { if (start >= 0) { const len = last - start + 1; if (!best || len > best.len) best = { x0: start, len }; } };
    for (let x = 0; x < W; x++) {
      if (!isYellow(d, x * 4)) continue;
      if (start >= 0 && x - last <= gapMax) last = x; else { close(); start = last = x; }
    }
    close();
  }
  if (!best) return null;
  const wid = best.len / sx;
  if (wid < REWARD.w * 0.8 || wid > REWARD.w * 1.15) return null;
  return { x0: best.x0 / sx, w: wid, oy };
}
/* 보상 팝업은 화면 아래쪽에 붙어 있다 (16:10이면 oy만큼 아래). 혹시 몰라 위 고정·가운데도 찾아본다 */
function findRewardPopupAny(bmp, sx, sy, oy) {
  for (const o of oy > 20 ? [oy, 0, Math.round(oy / 2)] : [0]) { const p = findRewardPopup(bmp, sx, sy, o); if (p) return p; }
  return null;
}
function layoutC(x0, oy = 0) {
  const R = { ...REWARD, headY: REWARD.headY + oy, lineY: REWARD.lineY.map(y => y + oy), thumbY: REWARD.thumbY + oy }, X = d => x0 + d;
  return {
    label: '보상',
    name: R.lineY.map(y => [X(R.nameX), y - R.nameH / 2, R.nameW, R.nameH]),
    num: R.lineY.map(y => [X(R.numX), y + R.numDy - R.numH / 2, R.numW, R.numH]),
    pip: R.lineY.map(y => [X(R.pipX), y + R.pipDy, R.pipW]),
    head: [X(R.headX), R.headY - R.headH / 2, R.headW, R.headH],
    thumb: [X(-6), R.thumbY, R.w + 12, R.thumbH]
  };
}
/* 노란 빗금 눈금 개수 */
function countYellowPips(bmp, p, sx, sy) {
  const counts = [];
  for (let dy = -3; dy <= 3; dy++) {
    const w = Math.max(1, Math.round(p[2] * sx)), c = mkCanvas(w, 1), ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, p[0] * sx, (p[1] + dy) * sy, p[2] * sx, 1, 0, 0, w, 1);
    const d = ctx.getImageData(0, 0, w, 1).data;
    let runs = 0, len = 0; const minLen = Math.max(2, Math.round(2 * sx));
    for (let x = 0; x <= w; x++) {
      if (x < w && isYellow(d, x * 4)) len++;
      else { if (len >= minLen) runs++; len = 0; }
    }
    counts.push(runs);
  }
  counts.sort((a, b) => a - b);
  return counts[3];
}
/* 머리줄 "무결 기질 · 어둠"에서 3번째 기질 이름만 떼어 판별 */
function headerSkill(text) {
  let s = String(text || '').replace(/\s/g, '');
  const m = s.match(/(?:기질|질)[·•ㆍ・.,:\-]*(.+)$/);
  s = (m ? m[1] : s.split(/[·•ㆍ・.,:]/).pop()).replace(/[^가-힣]/g, '');
  return s ? matchName(s, 2) : null;
}
/* 머리줄의 3번째 기질로 셋째 줄을 확인. 셋째 줄을 못 읽었으면 머리줄 값을 쓰고, 둘이 다르면 확인 필요 */
function fuseHeader(lines, htext) {
  const h = headerSkill(htext), l = lines[2];
  if (!h || !h.exact) return;
  if (!l.exact || l.fail) { l.idx = h.idx; l.exact = true; l.fail = false; }
  else if (l.idx !== h.idx) l.exact = false;
}
const ocrOf = async (worker, canvas) => ((await worker.recognize(canvas)).data.text || '').trim();
/* 무기 칸 작업자(wpn)의 글자 제한을 바꾼다. ensurePool이 다음 실행 때 원래 값으로 되돌린다 */
async function setWpn(eng, wl, psm = '7') { await eng.wpn.setParameters({ tessedit_pageseg_mode: psm, tessedit_char_whitelist: wl }); eng.wl = null; }
async function analyzeC(bmp, lay, eng, sx, sy) {
  const lines = [];
  for (let i = 0; i < 3; i++) {
    const nt = await ocrOf(eng.kor, prepCrop(bmp, lay.name[i], sx, sy, 3, true));
    const nu = await ocrOf(eng.num, prepCrop(bmp, lay.num[i], sx, sy, 3, true));
    lines.push(judgeLine(i, nt, nu, countYellowPips(bmp, lay.pip[i], sx, sy)));
  }
  await setWpn(eng, KOR_WHITELIST + '무결순수·');
  const head = await ocrOf(eng.wpn, prepCrop(bmp, lay.head, sx, sy, 3));
  fuseHeader(lines, head);
  const score = lines.reduce((s, l) => s + (l.exact ? 2 : l.fail ? -2 : 0) + (l.lvOk ? 1 : 0), 0);
  return { key: 'C', lines, score, head, lay };
}
/* ================= 창고 화면 장착 무기 칸 읽기 ================= */
/* 무기 칸에서 밝은 글자 줄을 찾는다 (위: 무기 이름, 아래: 장착 완료). 좌표는 1920 기준 */
function lineBoxes(bmp, r, sx, sy, thrMin = 0) {
  const { L, w, h } = regionLum(bmp, r, sx, sy);
  const s = Float32Array.from(L).sort(), bg = s[Math.floor(s.length * 0.4)];
  const thr = Math.max(thrMin, Math.min(230, Math.max(bg + 45, 100)));   // 화면이 덜 밝아진 순간에 찍혀도 읽히게
  const rows = new Array(h).fill(0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (L[y * w + x] > thr) rows[y]++;
  const gap = Math.max(1, Math.round(2 * sy)), minH = Math.max(5, Math.round(8 * sy));
  const runs = []; let a = -1, b = -1;
  for (let y = 0; y < h; y++) {
    if (rows[y] < 2) continue;
    if (a >= 0 && y - b <= gap + 1) b = y; else { if (a >= 0) runs.push([a, b]); a = b = y; }
  }
  if (a >= 0) runs.push([a, b]);
  const out = [];
  for (const [y0, y1] of runs) {
    if (y1 - y0 + 1 < minH) continue;
    let x0 = w, x1 = -1;
    for (let y = y0; y <= y1; y++) for (let x = 0; x < w; x++) if (L[y * w + x] > thr) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
    if (x1 - x0 < minH) continue;
    out.push({ rect: [r[0] + x0 / sx, r[1] + y0 / sy, (x1 - x0 + 1) / sx, (y1 - y0 + 1) / sy], ratio: (x1 - x0 + 1) / (y1 - y0 + 1), bg });
  }
  return out;
}
const padR = (q, p, py = Math.ceil(p / 2)) => [q[0] - p, q[1] - py, q[2] + p * 2, q[3] + py * 2];
const charsOf = names => [...new Set(names.join('').replace(/\s/g, ''))].join('') + ' ';
async function readWeapon(bmp, eng, sx, sy, code, oy = 0) {
  const box = findEquipBox(bmp, sx, sy, oy);
  // 장착 칸 상자가 없으면 장착되지 않은 기질 (찜 목록의 무기 이름·"완벽한 조합"은 읽지 않는다)
  if (!box) return { t: [], ww: 0, eq: 0, box: 0 };
  const WR = box;
  const all = db.weapons.map(w => w.name);
  const cands = db.weapons.filter(w => patMatch(w.pattern, code)).map(w => w.name);
  let boxes = lineBoxes(bmp, WR, sx, sy);
  // 두 줄이 하나로 붙어 보이면(예: 화면 오른쪽 아래의 흐린 "Windows 정품 인증" 글씨가 두 줄 사이에 겹침)
  // 흐린 글씨를 빼는 높은 기준으로 다시 찾는다. 글자 한 줄 높이는 1920 기준 약 22px
  if (boxes.some(b => b.rect[3] > 34)) { const b2 = lineBoxes(bmp, WR, sx, sy, 150); if (b2.length >= boxes.length) boxes = b2; }
  const v = { t: [], ww: 0, eq: 0, box: 1, r: WR.map(n => Math.round(n)) };
  if (!boxes.length) {                       // 글자 줄이 없으면 장착되지 않은 기질
    await setWpn(eng, charsOf(all.concat('장착완료')), '6');
    const t = await ocrOf(eng.wpn, prepCrop(bmp, WR, sx, sy, 2.5));
    if (t) v.t = t.split('\n');
    v.eq = v.t.some(isDone) ? 1 : 0;
    return v;
  }
  const nameBox = boxes[0], doneBox = boxes.length > 1 ? boxes[boxes.length - 1] : null;
  if (!doneBox) {                            // 줄이 하나뿐이면 "장착 완료"만 있는지 먼저 본다
    await setWpn(eng, '장착완료 ');
    const t = await ocrOf(eng.wpn, prepCrop(bmp, padR(nameBox.rect, 6), sx, sy, 3));
    if (isDone(t) && toJamo(t).length <= 8) { v.eq = 1; v.d = t; return v; }
  }
  const R = padR(nameBox.rect, 6), mid = Math.round((nameBox.bg + 255) / 2);
  // 후보가 여럿이면 후보 이름의 글자만 허용해 한 번, 전체 무기 글자로 한 번 읽는다
  for (const names of cands.length > 1 ? [cands, all] : [all]) {
    await setWpn(eng, charsOf(names) + '.:·');
    v.t.push(await ocrOf(eng.wpn, prepCrop(bmp, R, sx, sy, 3)));
    v.t.push(await ocrOf(eng.wpn, prepCrop(bmp, R, sx, sy, 4, false, mid)));
  }
  v.ww = Math.round(nameBox.ratio * 100) / 100;
  if (doneBox) {
    await setWpn(eng, '장착완료 ');
    v.d = await ocrOf(eng.wpn, prepCrop(bmp, padR(doneBox.rect, 6), sx, sy, 3));
    // 둘째 줄은 장착했을 때만 나온다. 글자를 못 읽어도 "장착 완료" 폭(가로/세로 약 4)이면 장착으로 본다
    v.eq = isDone(v.d) || (doneBox.ratio > 3.2 && doneBox.ratio < 5.4) ? 1 : 0;
  }
  if (!v.eq) v.eq = v.t.some(isDone) ? 1 : 0;
  v.t = v.t.filter(Boolean);
  return v;
}
async function processFile(file, eng) {
  const fkey = file.name + '|' + file.size + '|' + file.lastModified;
  if ($('skipSeen').checked && db.seen[fkey]) return 'skip';
  const bmp = await createImageBitmap(file);
  try {
    // 가로 폭 기준 배율 하나로 x·y를 모두 환산한다. oy = 16:9보다 아래로 더 긴 만큼 (16:10이면 120)
    const sx = bmp.width / 1920, sy = sx;
    const oy = Math.max(0, Math.round(bmp.height / sx - 1080));
    const ratioOk = ratioOkOf(bmp.width, bmp.height);
    let res = null;
    const pop = findRewardPopupAny(bmp, sx, sy, oy);    // 보상 획득 화면
    if (pop) res = await analyzeC(bmp, layoutC(pop.x0, pop.oy), eng, sx, sy);
    if (!res || res.score < 6) {
      const det = detectLayout(bmp, sx, sy, oy);
      let r2 = await analyze(bmp, det.key, eng, sx, sy, det.o);
      if (r2.score < 6) {
        const alts = det.key === 'A' ? bOffsets(oy).map(o => ['B', o]) : [['A', 0], ...bOffsets(oy).filter(o => o !== det.o).map(o => ['B', o])];
        for (const [k, o] of alts) { const alt = await analyze(bmp, k, eng, sx, sy, o); if (alt.score > r2.score) r2 = alt; if (r2.score >= 6) break; }
      }
      if (!res || r2.score > res.score) res = r2;
    }
    const code = res.lines.map(l => l.idx);
    // 창고 화면이면 오른쪽 아래의 장착 무기 이름도 읽는다
    const wv = res.key === 'A' && eng.wpn ? await readWeapon(bmp, eng, sx, sy, code, oy) : null;
    const wText = wv ? [...wv.t, wv.d || ''].filter(Boolean).join('\n') : '';
    const allGood = ratioOk && res.lines.every(l => l.exact && l.lvOk);
    const item = {
      id: db.nextId++, c: code, l: res.lines.map(l => l.lv), src: file.name, fk: fkey,
      st: allGood ? 'ok' : 'check', t: Date.now(),
      ocr: { k: res.key, r: ratioOk ? 1 : 0, lines: res.lines.map(l => [l.nameText, l.numText, l.pips]), w: wText } // 다시 판별용 원문
    };
    if (wv) item.ocr.wv = wv;
    if (res.key === 'C') item.ocr.h = res.head || '';
    judgeWeapon(item, wText);
    db.items.push(item);
    db.seen[fkey] = 1;
    thumbs.set(item.id, makeThumb(bmp, res.lay.thumb, sx, sy));
    if (res.key === 'A' && (item.wn || item.why)) wthumbs.set(item.id, makeThumb(bmp, wv && wv.r ? wv.r : wpnRect(oy), sx, sy));
    if (applyScanEquip(item)) item._eq = 1;
    return item;
  } finally { bmp.close && bmp.close(); }
}
const ocrText = i => i.ocr ? `[${LAYOUTS[i.ocr.k] ? LAYOUTS[i.ocr.k].label : '?'}] ` + i.ocr.lines.map(l => `${l[0] || '?'} / ${l[1] || '?'} (눈금 ${l[2]})`).join(' · ') + (i.ocr.r ? '' : ' · 16:9·16:10 아님') + (i.ocr.w ? ` · 무기 칸: ${i.ocr.w.replace(/\s*\n\s*/g, ' / ')}` : '') : '';
/* 저장된 OCR 원문으로 다시 판별 (새 판별 규칙 적용) */
function rematch(it) {
  if (!it.ocr) return false;
  const lines = it.ocr.lines.map((l, i) => judgeLine(i, l[0] || '', l[1] || '', l[2] || 0));
  if (it.ocr.k === 'C' && it.ocr.h) fuseHeader(lines, it.ocr.h);
  it.c = lines.map(l => l.idx); it.l = lines.map(l => l.lv);
  it.st = it.ocr.r && lines.every(l => l.exact && l.lvOk) ? 'ok' : 'check';
  judgeWeapon(it, it.ocr.w || '');
  applyScanEquip(it);
  return true;
}
/* ================= OCR 엔진 ================= */
/* 장착 무기 칸에 나올 수 있는 글자: 무기 이름 + "장착 완료" */
const wpnWhitelist = () => db.weapons.length ? [...new Set((db.weapons.map(w => w.name).join('') + '장착완료').replace(/\s/g, ''))].join('') + ' ' : '';
async function ensurePool(n) {
  if (!window.Tesseract) throw new Error('tesseract.js를 불러오지 못했습니다 (인터넷 연결 확인)');
  if (pool.length !== n) {
    for (const p of pool) { await p.kor.terminate(); await p.num.terminate(); await p.wpn.terminate(); }
    pool = [];
    const st = $('engineStatus'); st.className = 'badge'; st.textContent = 'OCR 엔진 로딩 중… (최초 1회 언어 데이터 다운로드)';
    for (let i = 0; i < n; i++) {
      const kor = await Tesseract.createWorker('kor');
      await kor.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: KOR_WHITELIST, preserve_interword_spaces: '1' });
      const num = await Tesseract.createWorker('eng');
      await num.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '+0123456789' });
      const wpn = await Tesseract.createWorker('kor');
      await wpn.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
      pool.push({ kor, num, wpn, wl: null });
    }
    st.className = 'badge ready'; st.textContent = `OCR 준비됨 (작업자 ${n})`;
  }
  // 무기 목록이 바뀌었으면 무기 칸 글자 제한도 바꾼다
  const wl = wpnWhitelist();
  for (const p of pool) if (p.wl !== wl) { await p.wpn.setParameters({ tessedit_char_whitelist: wl }); p.wl = wl; }
}
/* opts.prefix: 진행 표시 앞에 붙일 글, opts.silent: 끝난 뒤 알림 생략. 처리 결과 개수를 돌려준다 */
async function runFiles(fileList, opts = {}) {
  const files = [...fileList].filter(f => /^image\//.test(f.type) || /\.(png|jpe?g|webp|bmp)$/i.test(f.name));
  const res = { added: 0, skipped: 0, failed: 0, equipped: 0 };
  if (!files.length) { if (!opts.silent) toast('이미지 파일이 없습니다'); return res; }
  if (busy) { toast('이미 처리 중입니다'); return null; }
  busy = true; cancelFlag = false;
  $('progressWrap').classList.remove('hidden');
  let done = 0;
  const upd = () => { $('progressBar').style.width = (done / files.length * 100) + '%'; $('progressText').textContent = `${opts.prefix || ''}${done} / ${files.length} 처리 · 추가 ${res.added} · 건너뜀 ${res.skipped} · 실패 ${res.failed} · 장착 인식 ${res.equipped}`; };
  upd();
  try {
    await ensurePool(+$('concurrency').value);
    let idx = 0;
    await Promise.all(pool.map(async eng => {
      while (!cancelFlag && idx < files.length) {
        const f = files[idx++];
        try {
          const r = await processFile(f, eng);
          if (r === 'skip') res.skipped++;
          else { res.added++; if (r._eq) { res.equipped++; delete r._eq; } if (r.st === 'ok') noteNew([r], true); }
        }
        catch (e) { console.error(f.name, e); res.failed++; }
        done++; upd();
        if (done % 10 === 0) { save(); render(); }
      }
    }));
  } catch (e) {
    console.error(e); $('engineStatus').className = 'badge err'; $('engineStatus').textContent = 'OCR 오류'; toast(e.message);
  }
  busy = false; save(); render();
  res.cancelled = cancelFlag;
  if (!opts.silent) toast(cancelFlag ? '중단했습니다' : `완료: ${res.added}개 추가` + (res.equipped ? ` · 장착 인식 ${res.equipped}개` : '') + (res.skipped ? ` · ${res.skipped}개는 이미 처리한 파일이라 건너뜀` : ''));
  return res;
}
/* ================= 무기 ================= */
const PAT_RE = new RegExp(`^[${SETS[0]}-][${SETS[1]}-][${SETS[2]}-]$`);
const patMatch = (pat, c) => [0, 1, 2].every(p => pat[p] === '-' || SETS[p][c[p]] === pat[p]);
const starOf = w => w.star || 0;
/* ================= 장착 계획 =================
   - 확인된(정상) 기질만 사용
   - 성급이 높은 무기부터 가장 좋은 기질을 배정 (같은 성급이면 구체적인 패턴, 목록 순)
   - 더 낮은 성급 무기에 끼워진 기질이 더 좋으면 높은 성급 무기로 옮기도록 추천
   - 무기에 쓰지 않는 기질 중 조합별 최고 1개 = 도감 보관, 나머지 = 초과(없는 것으로 취급) */
function buildPlan() {
  const byIdMap = new Map(db.items.map(i => [i.id, i]));
  const equipOf = new Map();
  for (const w of db.weapons) {
    if (w.equip != null && !byIdMap.has(w.equip)) w.equip = null;
    if (w.equip != null) equipOf.set(w.equip, w);
  }
  const cand = db.items.filter(i => i.st !== 'check').sort(better);
  const spec = w => (w.pattern.match(/-/g) || []).length;
  const order = db.weapons.slice().sort((a, b) => starOf(b) - starOf(a) || spec(a) - spec(b) || a.id - b.id);
  const rec = new Map(), recOf = new Map(), taken = new Map(), planned = new Map(), done = new Set();
  for (const w of order) {
    const cur = w.equip != null ? byIdMap.get(w.equip) : null;
    done.add(w.id);
    if (cur && !patMatch(w.pattern, cur.c)) { rec.set(w.id, { type: 'wrong', cur }); continue; }
    let best = null;
    for (const i of cand) {
      if (taken.has(i.id) || !patMatch(w.pattern, i.c)) continue;
      const o = equipOf.get(i.id);
      if (o && o !== w) {
        if (done.has(o.id)) { if (planned.get(o.id) === i.id) continue; }   // 앞선 무기가 계속 쓰는 기질
        else if (starOf(o) >= starOf(w)) continue;                          // 같거나 높은 성급 무기의 기질은 빼 오지 않음
      }
      best = i; break;
    }
    if (cur && best && best !== cur && !taken.has(cur.id) && remCost(best.l) >= remCost(cur.l)) best = cur;
    if (!best) { rec.set(w.id, { type: 'missing', lost: cur ? taken.get(cur.id) : null, cur }); continue; }
    taken.set(best.id, w); planned.set(w.id, best.id);
    if (best === cur) { rec.set(w.id, { type: 'done', cur }); continue; }
    recOf.set(best.id, w);
    const from = equipOf.get(best.id) || null;
    rec.set(w.id, cur ? { type: 'swap', item: best, cur, from, lost: taken.get(cur.id) || null } : { type: 'equip', item: best, from });
  }
  const keepOf = new Map(), keepSet = new Set();
  for (const i of cand) {
    if (taken.has(i.id)) continue;
    const n = comboNo(i.c);
    if (!keepOf.has(n)) { keepOf.set(n, i); keepSet.add(i.id); }
  }
  const usage = i => i.st === 'check' ? 'check' : equipOf.has(i.id) ? 'equip' : recOf.has(i.id) ? 'rec' : keepSet.has(i.id) ? 'keep' : 'drop';
  return { equipOf, recOf, rec, keepOf, keepSet, taken, usage };
}
/* ================= 초과 기질 정리 · 교체 안내 =================
   무기 수 + 도감 1개를 넘는 기질은 없는 것으로 보고 목록에서 지운다.
   무기 목록(data/weapons.json)을 불러오기 전에는 지우지 않는다. */
const canPrune = () => typeof dataState !== 'undefined' && !!dataState.wOk && db.weapons.length > 0;
function pruneExcess() {
  if (!canPrune()) return [];
  const plan = buildPlan();
  const rm = db.items.filter(i => plan.usage(i) === 'drop');
  for (const i of rm) removeItem(i.id, true);   // 이미지 처리 기록은 남겨 같은 스크린샷을 다시 넣어도 추가되지 않게 함
  return rm;
}
/* 새로 들어온(또는 확인한) 기질을 같은 조합의 기존 기질과 비교해 정렬하고, 버릴 기질을 기록한다 */
function noteNew(news, quiet, title) {
  news = (news || []).filter(i => i && i.st !== 'check');
  if (!canPrune()) { if (!quiet && news.length) toast(news.map(i => codeStr(i.c) + ' ' + i.l.join('')).join(', ') + ' 추가 (무기 목록을 불러오지 못해 비교하지 않음)'); return null; }
  const removed = pruneExcess();
  const plan = buildPlan();
  const newIds = new Set(news.map(i => i.id)), rmIds = new Set(removed.map(i => i.id));
  const row = i => {
    const u = rmIds.has(i.id) ? 'drop' : plan.usage(i);
    const w = u === 'equip' ? plan.equipOf.get(i.id) : u === 'rec' ? plan.recOf.get(i.id) : null;
    return { id: i.id, l: i.l.join(''), r: remCost(i.l), u, w: w ? w.name : '', nw: newIds.has(i.id) ? 1 : 0 };
  };
  const combos = [...new Set(news.map(i => comboNo(i.c)))];
  const entries = combos.map(n => {
    const same = db.items.filter(i => i.st !== 'check' && comboNo(i.c) === n).concat(removed.filter(i => comboNo(i.c) === n));
    const c = comboOf(n - 1);
    return { t: Date.now(), n, code: codeStr(c), rows: same.slice().sort(better).map(row) };
  });
  const others = removed.filter(i => !combos.includes(comboNo(i.c)));
  if (others.length) entries.push({ t: Date.now(), n: 0, code: title || '그 외 정리', rows: others.slice().sort((a, b) => comboNo(a.c) - comboNo(b.c) || better(a, b)).map(i => Object.assign(row(i), { code: codeStr(i.c) })) });
  if (!entries.length) return null;
  db.log = entries.concat(db.log).slice(0, LOG_MAX);
  if (!quiet) toast(entries.map(logVerdict).join(' / '));
  return entries;
}
/* 교체 안내 한 줄 요약 */
function logVerdict(e) {
  const nw = e.rows.filter(r => r.nw), oldDrop = e.rows.filter(r => !r.nw && r.u === 'drop');
  const dest = r => r.u === 'rec' ? `${r.w}에 끼우기` : r.u === 'keep' ? '도감 보관' : r.u === 'equip' ? `${r.w}에 장착 중` : '';
  if (!e.n) return `${e.code}: ${e.rows.map(r => r.code + ' ' + r.l).join(', ')} 버리기`;
  const parts = [];
  for (const r of nw) parts.push(r.u === 'drop' ? `새 ${e.code} ${r.l}은(는) 필요 없음 — 버리기` : `새 ${e.code} ${r.l} → ${dest(r)}`);
  if (oldDrop.length) parts.push(`기존 ${oldDrop.map(r => r.l).join(', ')} 버리기`);
  return parts.join(' · ');
}
/* ================= 백업 키 =================
   EF3-: [3, k, n(varint), Rice 비트열 | 장착 수(varint), (기질 순번 varint, 무기 이름 해시 2바이트)…, CRC8]
   값 = 조합(0~899) × 108 + (1번째-1)×18 + (2번째-1)×3 + (3번째-1)
   EF2-·EF1-(3번째 기질이 14종이던 v17까지의 키)도 복원 가능 */
function b64url(bytes) { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function unb64url(str) { str = str.replace(/-/g, '+').replace(/_/g, '/'); while (str.length % 4) str += '='; const s = atob(str); return Uint8Array.from(s, c => c.charCodeAt(0)); }
function crc8(bytes) { let c = 0; for (const b of bytes) { c ^= b; for (let i = 0; i < 8; i++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff; } return c; }
function hash16(s) { let h = 0x811c9dc5; for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return (h ^ (h >>> 16)) & 0xffff; }
const putVar = (out, n) => { do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; out.push(b); } while (n); };
const itemVal = i => { const l = clampLv(i.l); return (comboNo(i.c) - 1) * 108 + (l[0] - 1) * 18 + (l[1] - 1) * 3 + (l[2] - 1); };
const oldCombo = n0 => [Math.floor(n0 / 168), Math.floor(n0 / 14) % 12, n0 % 14];   // EF1·EF2 키 (v17까지, 3번째 14종)
const valItem = (v, old) => { const combo = Math.floor(v / 108), r = v % 108; return { c: old ? oldCombo(combo) : comboOf(combo), l: [Math.floor(r / 18) + 1, Math.floor(r / 3) % 6 + 1, r % 3 + 1] }; };
function encodeKey(items, weapons) {
  const arr = items.map(i => ({ i, v: itemVal(i) })).sort((a, b) => a.v - b.v || a.i.id - b.i.id);
  const pos = new Map(arr.map((x, n) => [x.i.id, n]));
  const deltas = arr.map((x, n) => x.v - (n ? arr[n - 1].v : 0));
  let k = 0, best = Infinity;
  for (let t = 0; t < 20; t++) { const bits = deltas.reduce((s, d) => s + (d >> t) + 1 + t, 0); if (bits < best) { best = bits; k = t; } }
  const out = [3, k]; putVar(out, arr.length);
  let acc = 0, nb = 0;
  const put = bit => { acc = (acc << 1) | bit; if (++nb === 8) { out.push(acc); acc = 0; nb = 0; } };
  for (const d of deltas) { let q = d >> k; while (q--) put(1); put(0); for (let i = k - 1; i >= 0; i--) put((d >> i) & 1); }
  if (nb) { acc <<= (8 - nb); out.push(acc); }
  const eq = weapons.filter(w => w.equip != null && pos.has(w.equip));
  putVar(out, eq.length);
  for (const w of eq) { putVar(out, pos.get(w.equip)); const h = hash16(w.name); out.push(h >> 8, h & 0xff); }
  out.push(crc8(out));
  return 'EF3-' + b64url(out);
}
function decodeKey(key) {
  const m = String(key).match(/EF([123])-([A-Za-z0-9_-]+)/);
  if (!m) throw new Error('백업 키 형식이 아닙니다');
  const bytes = unb64url(m[2]);
  if (bytes.length < 4 || crc8(bytes.slice(0, -1)) !== bytes[bytes.length - 1]) throw new Error('키가 손상되었습니다 (일부가 빠졌거나 오타)');
  let p = 0;
  const ver = bytes[p++];
  if (ver < 1 || ver > 3) throw new Error('이 사이트보다 새 버전의 백업 키입니다');
  const L = ver === 1 ? bytes[p++] : 0, k = bytes[p++];
  const getVar = () => { let n = 0, sh = 0, b; do { b = bytes[p++]; n |= (b & 0x7f) << sh; sh += 7; } while (b & 0x80); return n; };
  const n = getVar();
  const end = (bytes.length - 1) * 8; let bit = p * 8;
  const get = () => { if (bit >= end) throw new Error('키 데이터가 부족합니다'); const v = (bytes[bit >> 3] >> (7 - (bit & 7))) & 1; bit++; return v; };
  const items = []; let prev = 0;
  for (let i = 0; i < n; i++) {
    let q = 0; while (get()) q++;
    let r = 0; for (let j = 0; j < k; j++) r = r * 2 + get();
    const v = prev + q * 2 ** k + r; prev = v;
    if (ver === 1) {
      const combo = Math.floor(v / L ** 3), lv = v % L ** 3;
      if (combo > 839) throw new Error('키 값이 올바르지 않습니다');
      items.push({ c: oldCombo(combo), l: clampLv([Math.floor(lv / (L * L)) + 1, Math.floor(lv / L) % L + 1, lv % L + 1]) });
    } else {
      const old = ver === 2;
      if (v >= (old ? 840 : NCOMBO) * 108) throw new Error('키 값이 올바르지 않습니다');
      items.push(valItem(v, old));
    }
  }
  const equips = [];
  if (ver >= 2) {
    p = Math.ceil(bit / 8);
    const e = getVar();
    for (let i = 0; i < e; i++) { const idx = getVar(); const h = (bytes[p] << 8) | bytes[p + 1]; p += 2; equips.push({ idx, h }); }
  }
  return { items, equips };
}
/* ================= 렌더링 ================= */
function selHTML(setIdx, val, opt = {}) {
  let h = `<select data-pos="${setIdx}"${opt.id ? ` id="${opt.id}"` : ''}${opt.disabled ? ' disabled' : ''} aria-label="${setIdx + 1}번째 기질">`;
  if (opt.all) h += `<option value="-1">${setIdx + 1}번째: 전체</option>`;
  [...SETS[setIdx]].forEach((ch, i) => {
    h += `<option value="${i}"${val === i ? ' selected' : ''} title="${NAMES[setIdx][i]}">${ch} (${NAMES[setIdx][i].replace(/\s*증가$/, '')})</option>`;
  });
  return h + '</select>';
}
const lvHTML = (v, pos) => `<input type="number" min="1" max="${MAXLV[pos]}" value="${v}" data-lv="${pos}" aria-label="${pos + 1}번째 레벨 (최대 ${MAXLV[pos]})">`;
const essHTML = i => `<span class="ess">${codeStr(i.c)} ${i.l.join('')}</span> <span class="hint">(남은 ${remCost(i.l)})</span>`;
const USE_LABEL = { equip: '장착', rec: '장착 추천', keep: '도감 보관', drop: '초과 (버릴 것)', check: '확인 필요' };
/* 확인 필요 카드의 장착 무기 선택 */
const wpnSelHTML = sel => `<label class="rv-w">장착 무기 <select data-wpn aria-label="장착 무기">
  <option value="">없음 (끼워져 있지 않음)</option>${db.weapons.slice().sort((a, b) => a.name.localeCompare(b.name, 'ko')).map(w => `<option value="${esc(w.name)}"${w.name === sel ? ' selected' : ''}>${esc(w.name)} · ${esc(w.pattern)}</option>`).join('')}</select></label>`;
function render() {
  const plan = buildPlan();
  renderReview();
  renderLog();
  renderGoal(plan);
  renderDex(plan);
  if (typeof renderFarm === 'function') renderFarm(plan);
  renderList(plan);
  $('weaponCount').textContent = db.weapons.length;
  if (typeof renderData === 'function') renderData();
}
function renderReview() {
  const checks = db.items.filter(i => i.st === 'check');
  $('reviewCount').textContent = checks.length;
  $('reviewEmpty').classList.toggle('hidden', !!checks.length);
  $('reviewList').innerHTML = checks.slice(0, 200).map(i => `
    <div class="rv" data-id="${i.id}">
      ${thumbs.has(i.id) ? `<img src="${thumbs.get(i.id)}" alt="스킬 영역 미리보기">` : ''}
      ${wthumbs.has(i.id) ? `<img class="rv-wimg" src="${wthumbs.get(i.id)}" alt="장착 무기 영역 미리보기">` : ''}
      <div class="src">${esc(i.src || '(직접 입력/복원)')}</div>
      ${i.ocr ? `<div class="ocr">OCR: ${esc(ocrText(i))}</div>` : ''}
      ${i.why ? `<div class="why">${esc(i.why)}</div>` : ''}
      <div class="row">${[0, 1, 2].map(p => selHTML(p, i.c[p]) + lvHTML(i.l[p], p)).join('')}</div>
      <div class="row" style="margin-top:6px">${wpnSelHTML(i.wn || '')}</div>
      <div class="row" style="margin-top:6px">
        <button class="btn small primary" data-act="approve" type="button">확인</button>
        <button class="btn small danger" data-act="del" type="button">삭제</button>
      </div>
    </div>`).join('') + (checks.length > 200 ? `<p class="hint">… 외 ${checks.length - 200}개 (위 항목을 처리하면 이어서 표시)</p>` : '');
}
/* 교체 안내: 같은 조합의 기질을 좋은 순으로 나열하고 버릴 기질을 표시 */
function renderLog() {
  $('logCount').textContent = db.log.length;
  const U = { equip: '장착', rec: '끼우기', keep: '도감', drop: '버리기' };
  $('logList').innerHTML = db.log.length ? db.log.map(e => `
    <div class="lentry">
      <div class="lhead">${e.n ? `<span class="lno">#${e.n}</span> <b class="lcode">${esc(e.code)}</b>` : `<b>${esc(e.code)}</b>`}
        <span class="hint">${new Date(e.t).toLocaleString()}</span></div>
      <div class="lverdict">${esc(logVerdict(e))}</div>
      <div class="lrows">${e.rows.map((r, k) => `<span class="lrow u-${r.u}${r.nw ? ' new' : ''}" title="남은 재화 ${r.r}">
        ${e.n ? `<i>${r.u === 'drop' ? '×' : k + 1}</i>` : `<i>${esc(r.code || '')}</i>`}<b>${r.l}</b>
        <span>${U[r.u] || r.u}${r.w ? ': ' + esc(r.w) : ''}${r.nw ? ' · 새 기질' : ''}</span></span>`).join('')}</div>
    </div>`).join('') : '<p class="hint">아직 안내가 없습니다. 기질을 직접 추가하거나 스캔하면, 같은 조합의 기존 기질과 비교해 여기에 표시합니다.</p>';
}
function renderGoal(plan) {
  const goal = db.goal;
  document.querySelectorAll('input[name=goal]').forEach(r => { r.checked = +r.value === goal; });
  const W = db.weapons.length, ds = dropSets();
  // 나오는 응집점이 없는 기질만 맞는 무기는 (아직 끼우지 않았으면) 목표 달성 조건에서 뺀다
  const Wok = db.weapons.filter(w => w.equip != null || patFarmable(w.pattern, ds)).length;
  const recs = [...plan.rec.values()];
  const miss = recs.filter(r => r.type === 'missing').length;
  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
  const equipped = db.weapons.filter(w => w.equip != null).length;
  let html = `
    <div class="stat"><b>${equipped} / ${W}</b><span>장착 완료 무기</span><div class="bar"><i style="width:${pct(equipped, W)}%"></i></div></div>
    <div class="stat"><b>${recs.filter(r => r.type === 'equip').length}</b><span>장착 대기 (확인 필요)</span></div>
    <div class="stat"><b>${recs.filter(r => r.type === 'swap').length}</b><span>더 좋은 기질로 교체 가능</span></div>
    <div class="stat"><b>${miss}</b><span>아직 없는 무기 기질</span></div>`
    + (W > Wok ? `<div class="stat"><b>${W - Wok}</b><span>나오는 응집점이 없는 무기 (목표에서 제외)</span></div>` : '');
  const have = plan.keepOf.size;
  let dexAll = 0;   // 나오는 조합 + 이미 가진 (나오지 않는) 조합
  for (let n = 0; n < NCOMBO; n++) if (canFarm(comboOf(n), ds) || plan.keepOf.has(n + 1)) dexAll++;
  html += `<div class="stat"><b>${have} / ${dexAll}</b><span>도감 (보관용 기질)${dexAll < NCOMBO ? ` · 나오는 응집점이 없는 ${NCOMBO - dexAll}종 제외` : ''}</span><div class="bar"><i style="width:${pct(have, dexAll)}%"></i></div></div>`;
  if (goal === 2 && equipped >= Wok && Wok > 0 && have >= dexAll) html += `<div class="stat"><b>\uD83C\uDF89</b><span>2차 목표 달성</span></div>`;
  else if (goal === 1 && equipped >= Wok && Wok > 0) html += `<div class="stat"><b>\uD83C\uDF89</b><span>1차 목표 달성</span></div>`;
  $('goalSummary').innerHTML = html;
  const q = $('weaponSearch').value.trim();
  const todoOnly = $('todoOnly').checked;
  const typeRank = { equip: 0, swap: 1, wrong: 2, missing: 3, done: 4 };
  const list = db.weapons
    .filter(w => !q || w.name.includes(q))
    .map(w => ({ w, r: plan.rec.get(w.id) || { type: 'missing' } }))
    .filter(x => !todoOnly || ['equip', 'swap', 'wrong'].includes(x.r.type) || (x.r.type === 'missing' && x.r.lost))
    .sort((a, b) => typeRank[a.r.type] - typeRank[b.r.type] || starOf(b.w) - starOf(a.w) || a.w.id - b.w.id);
  const byIdSort = $('weaponSort').value === 'id';
  if (byIdSort) list.sort((a, b) => patKey(a.w.pattern) - patKey(b.w.pattern) || starOf(b.w) - starOf(a.w) || a.w.id - b.w.id);
  const itemOf = new Map(db.items.map(i => [i.id, i]));
  // 같은 필요 기질·같은 성급이면서 기질을 끼운 무기 (맞바꾸기 대상)
  const mates = w => db.weapons.filter(o => o !== w && o.pattern === w.pattern && starOf(o) === starOf(w) && o.equip != null && itemOf.has(o.equip));
  // 무기 카드의 직접 추가 입력란: 필요 기질 글자는 고정, '-' 자리만 선택
  const addRow = w => [0, 1, 2].map(p => {
    const fixed = w.pattern[p] !== '-';
    return selHTML(p, fixed ? SETS[p].indexOf(w.pattern[p]) : 0, { disabled: fixed }) + lvHTML(1, p);
  }).join('');
  const card = ({ w, r }) => {
    const img = typeof weaponImgHTML === 'function' ? weaponImgHTML(w) : '';
    const from = r.from ? ` <span class="hint">(${esc(r.from.name)}에서 빼서)</span>` : '';
    let body = '';
    const cur = w.equip != null ? db.items.find(i => i.id === w.equip) : null;
    if (cur) body += `<div class="wline">장착: ${essHTML(cur)}</div>`;
    if (r.type === 'equip') body += `<div class="wmsg">이 기질을 끼워야 합니다: ${essHTML(r.item)}${from}</div><div class="row wbtns"><button class="btn small primary" data-act="equip" data-item="${r.item.id}" type="button">끼웠음 (확인)</button></div>`;
    else if (r.type === 'swap') body += `<div class="wmsg">더 좋은 기질로 바꿔 끼우세요: ${essHTML(r.item)}${from}${r.lost ? `<br>지금 기질은 ${esc(r.lost.name)}(으)로 옮깁니다.` : ''}</div><div class="row wbtns"><button class="btn small primary" data-act="equip" data-item="${r.item.id}" type="button">교체했음 (확인)</button></div>`;
    else if (r.type === 'wrong') body += `<div class="wmsg miss">장착된 기질이 필요 기질과 맞지 않습니다.</div>`;
    else if (r.type === 'missing') body += r.lost ? `<div class="wmsg miss">지금 기질은 성급이 더 높은 ${esc(r.lost.name)}에 줘야 합니다. 맞는 다른 기질이 없습니다.</div>` : `<div class="wmsg miss">맞는 기질이 아직 없습니다.${patFarmable(w.pattern, ds) ? '' : ' 지금은 이 기질이 나오는 응집점이 없어 목표·파밍에서 뺍니다. (data/sites.json에 추가되면 자동으로 들어갑니다)'}</div>`;
    const cls = r.type === 'done' ? 's-done' : r.type === 'missing' || r.type === 'wrong' ? 's-missing' : 's-' + r.type;
    return `<div class="wcard ${cls}" data-wid="${w.id}">${img}<div class="wbody">
      <div class="wname" title="${esc(w.name)}">${esc(w.name)}</div>
      <div class="wstar r${starOf(w)}">${w.star ? '★'.repeat(w.star) : '★ ?'}</div>
      <div class="wpat">필요 기질 <b>${esc(w.pattern)}</b></div>${body}
      ${cur ? `<div class="row wbtns"><button class="btn small" data-act="unequip" type="button">장착 해제</button>${mates(w).map(o => `<button class="btn small" data-act="trade" data-other="${o.id}" type="button" title="${esc(o.name)}의 ${esc(codeStr(itemOf.get(o.equip).c) + ' ' + itemOf.get(o.equip).l.join(''))}와(과) 맞바꿈">${esc(o.name)}와(과) 기질 맞바꾸기</button>`).join('')}</div>` : ''}
      <details class="wadd"><summary>기질 직접 추가</summary>
        <div class="row">${addRow(w)}<button class="btn small primary" data-act="addEss" type="button">추가</button></div></details>
      </div></div>`;
  };
  let html2 = '';
  if (byIdSort) {
    let last = null;
    for (const x of list) {
      if (x.w.pattern !== last) { last = x.w.pattern; html2 += groupHead(x.w.pattern, plan); }
      html2 += card(x);
    }
  } else html2 = list.map(card).join('');
  $('weaponGrid').innerHTML = list.length ? html2 : '<p class="hint">표시할 무기가 없습니다.</p>';
}
/* 필요 기질 정렬 키: 조합 번호 순. '-'(아무거나)는 그 자리의 맨 뒤 */
function patKey(pat) {
  const v = [0, 1, 2].map(p => pat[p] === '-' ? SETS[p].length : SETS[p].indexOf(pat[p]));
  return (v[0] * (N2 + 1) + v[1]) * (N3 + 1) + v[2];
}
/* 기질 id 순 보기의 묶음 머리: 번호, 코드, 이 조합의 보유 기질(좋은 순)과 용도 */
function groupHead(pat, plan) {
  const exact = !pat.includes('-');
  const ws = db.weapons.filter(w => w.pattern === pat);
  const its = db.items.filter(i => i.st !== 'check' && patMatch(pat, i.c) && plan.usage(i) !== 'drop').sort(better);
  const tag = i => {
    const u = plan.usage(i), w = u === 'equip' ? plan.equipOf.get(i.id) : u === 'rec' ? plan.recOf.get(i.id) : null;
    return `<span><b>${exact ? '' : esc(codeStr(i.c)) + ' '}${i.l.join('')}</b>${w ? esc(w.name) + (u === 'rec' ? ' 추천' : '') : u === 'keep' ? '도감' : ''}</span>`;
  };
  const shown = its.slice(0, 12);
  return `<div class="wgroup">${exact ? `<span class="gno">#${comboNo([0, 1, 2].map(p => SETS[p].indexOf(pat[p])))}</span>` : ''}<span class="gcode">${esc(pat)}</span>
    <span class="hint">무기 ${ws.length}개 · 보유 ${its.length}개</span>
    <span class="gess">${shown.map(tag).join('') || '<span>보유 없음</span>'}${its.length > shown.length ? `<span>외 ${its.length - shown.length}개</span>` : ''}</span></div>`;
}
/* 900종 도감 표: 1번째 기질마다 12×15 표.
   초록 = 보유(무기용·도감용, 초과 제외) · 테두리 = 4~6성 무기의 필요 기질(3성 제외) */
function renderDex(plan) {
  const own = new Map();
  for (const i of db.items.slice().sort(better)) {
    const u = plan.usage(i); if (u === 'check' || u === 'drop') continue;
    const n = comboNo(i.c); if (!own.has(n)) own.set(n, []);
    const w = u === 'equip' ? plan.equipOf.get(i.id) : u === 'rec' ? plan.recOf.get(i.id) : null;
    own.get(n).push(`${i.l.join('')}${w ? '(' + w.name + (u === 'rec' ? ' 추천' : '') + ')' : u === 'keep' ? '(도감)' : ''}`);
  }
  const wmap = new Map(), ds = dropSets();
  const big = db.weapons.filter(w => starOf(w) >= 4);
  for (let n = 0; n < NCOMBO; n++) {
    const c = comboOf(n);
    const ws = big.filter(w => patMatch(w.pattern, c));
    if (ws.length) wmap.set(n + 1, ws);
  }
  let dex = '';
  for (let a = 0; a < 5; a++) {
    let cntOwn = 0, cntKeep = 0, cntAll = 0;
    for (let k = 1; k <= N23; k++) { const n = a * N23 + k; if (own.has(n)) cntOwn++; if (plan.keepOf.has(n)) cntKeep++; if (plan.keepOf.has(n) || canFarm(comboOf(n - 1), ds)) cntAll++; }
    dex += `<div class="dexblock"><table><caption>${SETS[0][a]} <span class="hint">보유 ${cntOwn} · 도감 ${cntKeep} / ${cntAll}</span></caption><tr><th></th>${[...SETS[2]].map(ch => `<th>${ch}</th>`).join('')}</tr>`;
    for (let b = 0; b < N2; b++) {
      dex += `<tr><th>${SETS[1][b]}</th>`;
      for (let c = 0; c < N3; c++) {
        const n = a * N23 + b * N3 + c + 1, o = own.get(n), ws = wmap.get(n);
        const t = `#${n} ${SETS[0][a]}${SETS[1][b]}${SETS[2][c]} (${NAMES[0][a].replace(/\s*증가$/, '')}/${NAMES[1][b].replace(/\s*증가$/, '')}/${NAMES[2][c]})`
          + (ws ? ' · 무기: ' + ws.map(w => `${w.name}(${w.star}성)`).join(', ') : '')
          + (o ? ' · 보유: ' + o.join(' ') : canFarm([a, b, c], ds) ? ' · 없음' : ' · 없음 (나오는 응집점이 없어 도감 수에서 제외)');
        dex += `<td class="${o ? 'have' : ''}${ws ? ' wpn' : ''}${!o && !canFarm([a, b, c], ds) ? ' nofarm' : ''}" title="${esc(t)}"></td>`;
      }
      dex += '</tr>';
    }
    dex += '</table></div>';
  }
  $('dex').innerHTML = dex;
}
function renderList(plan) {
  $('totalCount').textContent = db.items.length;
  const dropN = db.items.filter(i => plan.usage(i) === 'drop').length;
  $('pruneBtn').textContent = `초과 기질 정리 (${dropN})`;
  $('pruneBtn').disabled = !dropN || !canPrune();
  const f = [0, 1, 2].map(p => +$('f' + p).value);
  const fu = $('fUse').value;
  let list = db.items.filter(i => f.every((v, p) => v < 0 || i.c[p] === v) && (!fu || plan.usage(i) === fu));
  const sort = $('sortBy').value;
  const cmpCode = (a, b) => comboNo(a.c) - comboNo(b.c) || better(a, b);
  if (sort === 'new') list = list.slice().reverse();
  else if (sort === 'code') list = list.slice().sort(cmpCode);
  else list = list.slice().sort((a, b) => better(a, b) || cmpCode(a, b));
  const useCell = i => {
    const u = plan.usage(i);
    const w = u === 'equip' ? plan.equipOf.get(i.id) : u === 'rec' ? plan.recOf.get(i.id) : null;
    return `<span class="use use-${u}">${USE_LABEL[u]}${w ? ': ' + esc(w.name) : ''}</span>`;
  };
  const tbl = $('listTable');
  if ($('groupView').checked) {
    const g = new Map();
    for (const i of list) { const k = codeStr(i.c) + ' ' + i.l.join(''); if (!g.has(k)) g.set(k, { i, n: 0 }); g.get(k).n++; }
    tbl.innerHTML = '<tr><th>번호</th><th>기질</th><th>레벨</th><th>남은 비용</th><th>개수</th></tr>' +
      [...g.values()].map(({ i, n }) => `<tr><td>#${comboNo(i.c)}</td><td class="code">${codeStr(i.c)}</td><td class="lv">${i.l.join('')}</td><td>${remCost(i.l)}</td><td>${n}</td></tr>`).join('');
  } else {
    tbl.innerHTML = '<tr><th>번호</th><th>기질</th><th>레벨</th><th>남은 비용</th><th>용도</th><th>출처</th><th></th></tr>' +
      list.map(i => `<tr data-id="${i.id}"><td>#${comboNo(i.c)}</td><td class="code" title="${NAMES[0][i.c[0]]} / ${NAMES[1][i.c[1]]} / ${NAMES[2][i.c[2]]}">${codeStr(i.c)}</td><td class="lv">${i.l.join('')}</td><td>${remCost(i.l)}</td>
        <td>${useCell(i)}</td><td class="src" title="${esc(i.src || '')}">${esc(i.src || '-')}</td>
        <td><button class="btn small" data-act="edit" type="button">수정</button> <button class="btn small danger" data-act="del" type="button">삭제</button></td></tr>`).join('');
  }
}
function readRow(el) {
  const c = [0, 1, 2].map(p => +el.querySelector(`select[data-pos="${p}"]`).value);
  const l = clampLv([0, 1, 2].map(p => parseInt(el.querySelector(`input[data-lv="${p}"]`).value, 10) || 1));
  return { c, l };
}
const byId = id => db.items.find(i => i.id === id);
/* 기질 삭제: 장착 해제. keepSeen이 아니면 해당 이미지의 처리 기록도 삭제(다시 스캔 가능) */
function removeItem(id, keepSeen) {
  const it = byId(id);
  db.items = db.items.filter(i => i.id !== id); thumbs.delete(id); wthumbs.delete(id);
  db.weapons.forEach(w => { if (w.equip === id) w.equip = null; });
  if (!keepSeen && it && it.fk && !db.items.some(i => i.fk === it.fk)) delete db.seen[it.fk];
}
function afterEdit(it) {
  const w = db.weapons.find(w => w.equip === it.id);
  if (w && !patMatch(w.pattern, it.c)) { w.equip = null; toast(`${w.name}의 필요 기질과 맞지 않아 장착 해제했습니다`); }
}
/* 확인 필요 카드의 "확인": 기질·수치·장착 무기를 반영 */
function approveCard(card, it) {
  Object.assign(it, readRow(card), { st: 'ok' });
  const sel = card.querySelector('select[data-wpn]');
  delete it.why; delete it.wq;
  if (sel) { if (sel.value) it.wn = sel.value; else delete it.wn; }
  afterEdit(it);
  if (it.wn && !applyScanEquip(it)) { toast(it.why || '장착 무기를 반영하지 못했습니다'); return false; }
  return true;
}
/* 수동 입력 기질 추가 (01. 직접 입력과 04. 무기 카드에서 공통 사용) */
function addManual(c, l) {
  const it = { id: db.nextId++, c, l, src: '', st: 'ok', t: Date.now() };
  db.items.push(it);
  if (!noteNew([it], false)) toast(codeStr(c) + ' ' + l.join('') + ' 추가');
  save(); render();
}
/* ================= 이벤트 ================= */
function init() {
  load();
  for (let p = 0; p < 3; p++) $('f' + p).outerHTML = selHTML(p, -1, { all: true, id: 'f' + p });
  $('manualRow').innerHTML = [0, 1, 2].map(p => selHTML(p, 0) + lvHTML(1, p)).join('') + '<button class="btn small primary" id="manualAdd" type="button">추가</button>';
  ['f0', 'f1', 'f2', 'fUse', 'sortBy', 'groupView', 'todoOnly'].forEach(id => $(id).addEventListener('change', render));
  $('weaponSort').value = db.wsort === 'id' ? 'id' : 'todo';
  $('weaponSort').addEventListener('change', e => { db.wsort = e.target.value; save(); render(); });
  $('weaponSearch').addEventListener('input', render);
  document.querySelectorAll('input[name=goal]').forEach(r => r.addEventListener('change', () => { db.goal = +r.value; save(); render(); }));
  if (typeof initFarm === 'function') initFarm();
  if (typeof initCapture === 'function') initCapture();
  $('btnReloadData').addEventListener('click', () => { if (typeof loadGameData === 'function') loadGameData().then(() => toast('데이터를 다시 불러왔습니다')); });
  $('fileInput').addEventListener('change', e => { runFiles(e.target.files); e.target.value = ''; });
  $('dirInput').addEventListener('change', e => { runFiles(e.target.files); e.target.value = ''; });
  const drop = $('drop');
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); runFiles(e.dataTransfer.files); });
  $('cancelBtn').addEventListener('click', () => { cancelFlag = true; });
  $('manualAdd').addEventListener('click', () => { const { c, l } = readRow($('manualRow')); addManual(c, l); });
  // 교체 안내
  $('logClear').addEventListener('click', () => { db.log = []; save(); render(); });
  // 확인 필요
  $('reviewList').addEventListener('click', e => {
    const btn = e.target.closest('button'); if (!btn) return;
    const card = btn.closest('.rv'), id = +card.dataset.id, it = byId(id); if (!it) return;
    if (btn.dataset.act === 'approve') { if (approveCard(card, it)) noteNew([it], false); }
    else if (btn.dataset.act === 'del') removeItem(id);
    save(); render();
  });
  $('approveAll').addEventListener('click', () => {
    const done = []; let fail = 0;
    document.querySelectorAll('#reviewList .rv').forEach(card => { const it = byId(+card.dataset.id); if (it) { if (approveCard(card, it)) done.push(it); else fail++; } });
    noteNew(done, true); save(); render();
    toast(`${done.length}개 확인 · 결과는 교체 안내에 표시` + (fail ? ` · 무기 기질이 맞지 않는 ${fail}개는 남겨 둠` : ''));
  });
  $('rematchAll').addEventListener('click', () => {
    const checks = db.items.filter(i => i.st === 'check');
    let n = 0, noRaw = 0; const fixed = [];
    for (const it of checks) { if (rematch(it)) { n++; if (it.st === 'ok') fixed.push(it); } else noRaw++; }
    noteNew(fixed, true); save(); render();
    toast(`다시 판별 ${n}개 · 정상 처리 ${fixed.length}개` + (noRaw ? ` · OCR 원문이 없는 ${noRaw}개는 삭제 후 다시 스캔하세요` : ''));
  });
  $('deleteChecks').addEventListener('click', () => {
    const checks = db.items.filter(i => i.st === 'check');
    if (!checks.length || !confirm(`확인 필요 기질 ${checks.length}개를 삭제할까요?\n삭제하면 해당 이미지를 다시 스캔할 수 있습니다.`)) return;
    checks.forEach(i => removeItem(i.id)); save(); render();
  });
  // 목록
  $('pruneBtn').addEventListener('click', () => {
    if (!canPrune()) return toast('무기 목록을 불러온 뒤에 정리할 수 있습니다');
    const plan = buildPlan(), n = db.items.filter(i => plan.usage(i) === 'drop').length;
    if (!n || !confirm(`무기 수 + 도감 1개를 넘는 초과 기질 ${n}개를 목록에서 지울까요?\n(게임에서도 버려도 되는 기질입니다)`)) return;
    const rm = pruneExcess();
    if (rm.length) {
      db.log = [{ t: Date.now(), n: 0, code: '초과 기질 정리', rows: rm.sort((a, b) => comboNo(a.c) - comboNo(b.c) || better(a, b)).map(i => ({ id: i.id, l: i.l.join(''), r: remCost(i.l), u: 'drop', w: '', nw: 0, code: codeStr(i.c) })) }].concat(db.log).slice(0, LOG_MAX);
    }
    save(); render(); toast(`초과 기질 ${rm.length}개 정리`);
  });
  $('listTable').addEventListener('click', e => {
    const btn = e.target.closest('button'); if (!btn) return;
    const tr = btn.closest('tr'), id = +tr.dataset.id, it = byId(id); if (!it) return;
    const act = btn.dataset.act;
    if (act === 'del') {
      const w = db.weapons.find(w => w.equip === id);
      if (w && !confirm(`${w.name}에 장착된 기질입니다. 삭제하면 장착도 해제됩니다. 삭제할까요?`)) return;
      removeItem(id); save(); render();
    } else if (act === 'edit') {
      tr.innerHTML = `<td>#${comboNo(it.c)}</td><td colspan="5"><div class="row">${[0, 1, 2].map(p => selHTML(p, it.c[p]) + lvHTML(it.l[p], p)).join('')}</div></td>
        <td><button class="btn small primary" data-act="saveEdit" type="button">저장</button> <button class="btn small" data-act="cancelEdit" type="button">취소</button></td>`;
    } else if (act === 'saveEdit') { Object.assign(it, readRow(tr), { st: 'ok' }); afterEdit(it); noteNew([it], false); save(); render(); }
    else if (act === 'cancelEdit') render();
  });
  // 무기 카드
  $('weaponGrid').addEventListener('click', e => {
    const btn = e.target.closest('button'); if (!btn) return;
    const card = btn.closest('.wcard'); if (!card) return;
    const w = db.weapons.find(x => x.id === +card.dataset.wid); if (!w) return;
    const act = btn.dataset.act;
    if (act === 'addEss') {
      // 카드에서 직접 입력한 기질 추가 → 같은 조합과 비교해 교체 안내에 표시
      const { c, l } = readRow(btn.closest('.wadd'));
      if (!patMatch(w.pattern, c)) return toast('필요 기질과 맞지 않습니다');
      return addManual(c, l);
    }
    if (act === 'equip') {
      const it = byId(+btn.dataset.item); if (!it) return;
      db.weapons.forEach(x => { if (x.equip === it.id) x.equip = null; });
      w.equip = it.id;
      // 교체로 빠진 기질이 초과가 되면 버릴 기질로 안내
      const res = noteNew([], true, '교체 후 정리');
      toast(`${w.name}: ${codeStr(it.c)} ${it.l.join('')} 장착` + (res ? ' · ' + logVerdict(res[0]) : ''));
    } else if (act === 'unequip') { w.equip = null; }
    else if (act === 'trade') {
      // 같은 필요 기질·같은 성급 무기끼리 장착 기질을 맞바꾼다
      const o = db.weapons.find(x => x.id === +btn.dataset.other);
      if (!o || o.equip == null || w.equip == null) return;
      [w.equip, o.equip] = [o.equip, w.equip];
      const a = byId(w.equip), b = byId(o.equip);
      toast(`${w.name} ← ${codeStr(a.c)} ${a.l.join('')} · ${o.name} ← ${codeStr(b.c)} ${b.l.join('')}`);
    }
    save(); render();
  });
  // 백업
  const makeKey = () => { const k = encodeKey(db.items, db.weapons); $('keyBox').value = k; $('keyInfo').textContent = `기질 ${db.items.length}개 · 장착 ${db.weapons.filter(w => w.equip != null).length}개 · 키 길이 ${k.length}자`; return k; };
  $('makeKey').addEventListener('click', () => { if (!db.items.length) return toast('저장된 기질이 없습니다'); makeKey(); });
  $('copyKey').addEventListener('click', async () => {
    const k = $('keyBox').value.trim() || (db.items.length ? makeKey() : ''); if (!k) return toast('복사할 키가 없습니다');
    try { await navigator.clipboard.writeText(k); toast('복사했습니다'); } catch (e) { $('keyBox').select(); document.execCommand('copy'); toast('복사했습니다'); }
  });
  $('saveFile').addEventListener('click', () => {
    const key = db.items.length ? makeKey() : '';
    const idx = new Map(db.items.map((i, n) => [i.id, n]));
    const data = {
      app: 'essence-scanner', version: 11, created: new Date().toISOString(), goal: db.goal, lowCost: db.lowCost, key,
      items: db.items.map(i => ({ c: codeStr(i.c), l: i.l.join(''), st: i.st, src: i.src || '' })),
      // 장착 정보만 이름 기준으로 저장 (무기 목록·사진은 data/·images/ 폴더에서 관리)
      weapons: (syncEquips(), Object.entries(db.equips)).filter(([, id]) => idx.has(id)).map(([name, id]) => ({ name, equip: idx.get(id) })),
      siteOff: db.siteOff   // 제외한 응집점
    };
    const d = new Date(), stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '_' + String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
    a.download = `essence_backup_${stamp}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  const restoreKey = (text, replace) => {
    try {
      const { items, equips } = decodeKey(text);
      if (replace) { db.items = []; db.seen = {}; thumbs.clear(); wthumbs.clear(); db.weapons.forEach(w => { w.equip = null; }); }
      const newIds = items.map(i => { const id = db.nextId++; db.items.push({ id, c: i.c, l: i.l, src: '', st: 'ok', t: Date.now() }); return id; });
      let eqOk = 0;
      for (const e of equips) {
        const w = db.weapons.find(w => w.equip == null && hash16(w.name) === e.h);
        const id = newIds[e.idx];
        if (w && id != null && patMatch(w.pattern, byId(id).c)) { w.equip = id; eqOk++; }
      }
      save(); render(); toast(`기질 ${items.length}개 복원` + (equips.length ? ` · 장착 ${eqOk}/${equips.length}개 복원` : ''));
    } catch (e) { toast(e.message); }
  };
  const restoreJSON = (data) => {
    const parseCode = s => [0, 1, 2].map(p => SETS[p].indexOf(s[p]));
    const items = (data.items || []).map(x => ({ c: parseCode(x.c || ''), l: clampLv(String(x.l || '111').split('').map(Number)), st: x.st === 'check' ? 'check' : 'ok', src: x.src || '' }))
      .filter(x => x.c.every(v => v >= 0));
    const eqList = (data.weapons || []).filter(w => w && w.name && w.equip != null);
    if (!confirm(`백업 파일로 기질 목록을 교체합니다.\n기질 ${items.length}개 · 장착 ${eqList.length}개\n(무기 목록은 data/weapons.json을 그대로 씁니다)\n계속할까요?`)) return;
    db.items = []; db.seen = {}; thumbs.clear(); wthumbs.clear();
    const ids = items.map(x => { const id = db.nextId++; db.items.push(Object.assign({ id, t: Date.now() }, x)); return id; });
    db.equips = {};
    for (const w of eqList) if (ids[w.equip] != null) db.equips[w.name] = ids[w.equip];
    let eqOk = 0;
    db.weapons.forEach(w => { const id = db.equips[w.name]; const it = id != null ? byId(id) : null; w.equip = it && patMatch(w.pattern, it.c) ? (eqOk++, id) : null; });
    if (data.goal === 1 || data.goal === 2) db.goal = data.goal;
    if (data.lowCost != null) db.lowCost = clampCost(data.lowCost);
    if (data.siteOff && typeof data.siteOff === 'object') db.siteOff = data.siteOff;
    else if (Array.isArray(data.regions)) { db.siteOff = {}; db.regions = data.regions; }   // v5 백업: 체크 해제한 응집점을 제외 목록으로 옮김
    if (typeof farmNormalize === 'function') farmNormalize();
    save(); render(); toast(`백업 파일 복원 완료 · 기질 ${items.length}개 · 장착 ${eqOk}개`);
  };
  $('restoreMerge').addEventListener('click', () => restoreKey($('keyBox').value, false));
  $('restoreReplace').addEventListener('click', () => { if (confirm('현재 기질 목록을 지우고 키의 내용으로 교체할까요? (무기 목록은 유지)')) restoreKey($('keyBox').value, true); });
  $('loadFile').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const text = await f.text();
    let data = null; try { data = JSON.parse(text); } catch (err) {}
    if (data && data.app === 'essence-scanner') return restoreJSON(data);
    const m = text.match(/EF[123]-[A-Za-z0-9_-]+/);
    if (!m) return toast('백업 키를 찾지 못했습니다');
    $('keyBox').value = m[0];
    const replace = db.items.length ? confirm('현재 기질 목록을 교체할까요?\n[확인] 교체  [취소] 기존 목록에 추가') : true;
    restoreKey(m[0], replace);
  });
  $('clearAll').addEventListener('click', () => {
    if (!confirm('모든 기질, 장착 상태, 이미지 처리 기록을 삭제할까요? (무기 목록은 유지됩니다)')) return;
    db.items = []; db.seen = {}; db.log = []; db.weapons.forEach(w => { w.equip = null; });
    thumbs.clear(); wthumbs.clear(); save(); render();
  });
  render();
  if (typeof loadGameData === 'function') loadGameData();   // data/weapons.json, data/sites.json
}
document.addEventListener('DOMContentLoaded', init);
