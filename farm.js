'use strict';
/* ================= 응집점 파밍 추천 =================
   응집점 목록은 data/sites.json에서 불러온다 (data.js → SITE_REGIONS).
   app.js의 전역(db, SETS, NAMES, PAT_RE, codeStr, remCost, patMatch, starOf, MAX_REM, clampCost, save, render, esc, $)을 사용한다.
   순위 비교는 사전 순: 1순위 기대 획득량이 큰 곳 → 같으면 2순위 → 3순위 → 4순위.
   1순위: 맞는 기질이 없는 무기의 기질
   2순위: 도감용 기질 (2차 목표일 때만)
   3순위: 무기 기질 중 수치가 낮은 것 (663까지 남은 재화가 기준 이상)
   4순위: 무기 기질이 아닌 조합의 도감 기질 중 수치가 낮은 것 (2차 목표일 때만) */
let SITE_REGIONS = [];        // [{ name, sites: [{ key, name, attrs, series }] }]
const siteKey = (place, name) => place + '|' + name;
const FARM_DRAWS = 6;                // 한 번 돌 때 나오는 기질 수
const FARM_EPS = 1e-9;               // 이 차이 이하는 같은 값으로 본다
const FARM_LV = 4;                   // 순위 단계 수
const PRI_LABEL = ['1순위', '2순위', '3순위', '4순위'];
const FARM_STATSETS = (() => { const o = []; for (let a = 0; a < 5; a++) for (let b = a + 1; b < 5; b++) for (let c = b + 1; c < 5; c++) o.push([a, b, c]); return o; })();
const farmShort = (p, i) => NAMES[p][i].replace(/\s*증가$/, '');
const farmCombo = n => comboOf(n);   // n: 0 ~ NCOMBO-1 (v18: 3번째 15종 → 900)
const farmCode = n => codeStr(farmCombo(n));
const siteOn = s => !db.siteOff[s.key];
/* 제외한 응집점 목록 정리 (v5 저장 데이터의 체크 해제 상태를 옮겨 온다) */
function farmNormalize() {
  if (!db.siteOff || typeof db.siteOff !== 'object' || Array.isArray(db.siteOff)) db.siteOff = {};
  if (Array.isArray(db.regions)) for (const r of db.regions) for (const s of r.sites || []) if (s && s.on === false) db.siteOff[siteKey(r.name, s.name)] = 1;
  delete db.regions; delete db.weights;
}
/* ---------- 목표(노릴 기질) 만들기 ----------
   pri 0 = 1순위 … 3 = 4순위. w는 3·4순위의 가치(남은 재화 / 최대 재화) */
function farmTargets(plan) {
  const low = db.lowCost, ds = dropSets();
  const groups = new Map();
  for (const w of db.weapons) {
    if (!PAT_RE.test(w.pattern)) continue;
    const r = plan.rec.get(w.id) || { type: 'missing' };
    if (!groups.has(w.pattern)) groups.set(w.pattern, { miss: [], weak: [] });
    const g = groups.get(w.pattern);
    if (r.type === 'missing' || r.type === 'wrong') g.miss.push(w);
    else {
      const it = r.type === 'done' ? r.cur : r.item;   // equip·swap은 추천 기질 기준
      const c = it ? remCost(it.l) : 0;
      if (c > 0 && c >= low) g.weak.push({ w, c });    // 수치가 낮은 무기 기질만
    }
  }
  const all = [];
  for (let n = 0; n < NCOMBO; n++) if (canFarm(farmCombo(n), ds)) all.push(n);   // v18.1: 나오는 응집점이 없는 조합은 없는 것으로
  const out = [], p0Exact = new Map();
  const ordered = [...groups].sort((a, b) => (a[0].includes('-') ? 1 : 0) - (b[0].includes('-') ? 1 : 0)); // 정확한 코드 먼저
  for (const [pat, g] of ordered) {
    const exact = !pat.includes('-');
    let combos = all.filter(n => patMatch(pat, farmCombo(n)));
    // '-' 무기는 다른 무기가 이미 1순위로 노리는 조합을 빼고 계산 (같은 기질을 두 번 세지 않음)
    if (!exact) combos = combos.filter(n => !p0Exact.has(n));
    if (!combos.length) continue;   // 나올 수 있는 조합이 없는 무기 (예: 영속 거점이 아직 없음)
    if (g.miss.length) {
      out.push({ pri: 0, w: 1, need: g.miss.length, off: 0, combos, label: pat, names: g.miss.map(w => w.name) });
      if (exact) p0Exact.set(combos[0], g.miss.length);
    }
    if (g.weak.length) {
      const avg = g.weak.reduce((s, x) => s + x.c, 0) / g.weak.length;
      out.push({ pri: 2, w: avg / MAX_REM, need: g.weak.length, off: 0, combos, label: pat, names: g.weak.map(x => `${x.w.name} (남은 ${x.c})`) });
    }
  }
  if (db.goal === 2) {
    const wpnAny = new Set(all.filter(n => db.weapons.some(w => PAT_RE.test(w.pattern) && patMatch(w.pattern, farmCombo(n)))));
    for (const n of all) {
      const keep = plan.keepOf.get(n + 1);
      if (!keep) {
        // 무기에도 필요한 조합이면, 무기 몫(off)을 채운 다음 나온 것만 도감으로 계산
        out.push({ pri: 1, w: 1, need: 1, off: p0Exact.get(n) || 0, combos: [n], label: farmCode(n), names: ['도감'] });
      } else if (!wpnAny.has(n)) {
        const c = remCost(keep.l);
        if (c > 0 && c >= low) out.push({ pri: 3, w: c / MAX_REM, need: 1, off: 0, combos: [n], label: farmCode(n), names: [`도감 ${keep.l.join('')} (남은 ${c})`] });
      }
    }
  }
  for (const t of out) t.cs = t.combos.map(farmCombo);
  return out;
}
/* E[min(X, n)], X ~ 이항분포(6, p) */
function farmExpMin(p, n) {
  if (p <= 0 || n <= 0) return 0;
  p = Math.min(p, 0.999999);
  if (n >= FARM_DRAWS) return FARM_DRAWS * p;
  const pmf = []; let q = Math.pow(1 - p, FARM_DRAWS);
  for (let k = 0; k <= FARM_DRAWS; k++) { pmf.push(q); q = q * (FARM_DRAWS - k) / (k + 1) * p / (1 - p); }
  let tail = 1, e = 0;
  for (let k = 1; k <= n; k++) { tail -= pmf[k - 1]; e += tail; }
  return e;
}
function farmSiteSets(site) {
  const A = new Set(), R = new Set();
  for (const ch of site.attrs || '') { const i = SETS[1].indexOf(ch); if (i >= 0) A.add(i); }
  for (const ch of site.series || '') { const i = SETS[2].indexOf(ch); if (i >= 0) R.add(i); }
  return { A, R };
}
/* 사전 순 비교: V = [1순위 기대 개수, 2순위 기대 개수, 3순위 가치, 4순위 가치]. 음수면 a가 더 좋다 */
function farmCmp(a, b) {
  for (let k = 0; k < FARM_LV; k++) {
    const d = b.V[k] - a.V[k];
    if (Math.abs(d) > FARM_EPS * Math.max(1, Math.abs(a.V[k]), Math.abs(b.V[k]))) return d;
  }
  return 0;
}
/* 응집점마다 능력치 3종(10가지) × 속성·스킬 1종 고정을 모두 계산해 사전 순으로 가장 좋은 설정을 고른다 */
function farmEvaluate(plan) {
  const targets = farmTargets(plan);
  const results = [];
  let order = 0;
  for (const rg of SITE_REGIONS) for (const site of rg.sites) {
    order++;
    if (!siteOn(site)) continue;
    const { A, R } = farmSiteSets(site);
    if (!A.size || !R.size) continue;
    const fixes = [...[...A].map(i => ({ t: 1, i })), ...[...R].map(i => ({ t: 2, i }))];
    let best = null;
    for (const ss of FARM_STATSETS) for (const fx of fixes) {
      // 드롭 1개가 조합 c일 확률: 능력치 1/3 × (고정한 쪽 1) × (고정 안 한 쪽 1/8)
      const pr = c => {
        if (!ss.includes(c[0]) || !A.has(c[1]) || !R.has(c[2])) return 0;
        if (fx.t === 1) return c[1] === fx.i ? 1 / 3 / R.size : 0;
        return c[2] === fx.i ? 1 / 3 / A.size : 0;
      };
      const V = [0, 0, 0, 0], E = [0, 0, 0, 0], hits = []; let p0 = 0;
      for (const t of targets) {
        let p = 0; for (const c of t.cs) p += pr(c);
        if (p <= 0) continue;
        const ev = farmExpMin(p, t.off + t.need) - farmExpMin(p, t.off);
        if (ev <= 0) continue;
        E[t.pri] += ev; V[t.pri] += t.pri >= 2 ? t.w * ev : ev;
        if (t.pri === 0) p0 += p;
        hits.push({ t, p, ev });
      }
      const cand = { V, E, p0, hits, ss, fx, site, region: rg, order };
      if (!best || farmCmp(cand, best) < 0) best = cand;
    }
    if (best) results.push(best);
  }
  results.sort((a, b) => farmCmp(a, b) || a.order - b.order);
  return { results, targets };
}
/* ---------- 렌더링 ---------- */
const farmPct = x => (x * 100).toFixed(x < 0.01 ? 2 : 1) + '%';
const farmNum = x => x.toFixed(3);
function renderFarm(plan) {
  renderFarmSites();
  if (document.activeElement !== $('lowCost')) $('lowCost').value = db.lowCost;
  const { results, targets } = farmEvaluate(plan);
  const cnt = [0, 0, 0, 0]; for (const t of targets) cnt[t.pri] += t.need;
  const all = SITE_REGIONS.reduce((s, r) => s + r.sites.length, 0);
  const on = SITE_REGIONS.reduce((s, r) => s + r.sites.filter(siteOn).length, 0);
  let nf = 0; { const ds = dropSets(); if (ds) for (let n = 0; n < NCOMBO; n++) if (!canFarm(comboOf(n), ds)) nf++; }
  $('farmSummary').innerHTML = `목표 <b>${db.goal === 2 ? '2차' : '1차'}</b> · ` + cnt.map((c, k) => `${PRI_LABEL[k]} ${c}개`).join(' · ') + ` · 계산한 응집점 ${on}/${all}곳` + (nf ? ` · 나오는 응집점이 없는 ${nf}종 제외` : '');
  if (!all) { $('farmResult').innerHTML = '<p class="hint">응집점 데이터가 없습니다. data/sites.json을 확인하세요.</p>'; return; }
  if (!targets.length) { $('farmResult').innerHTML = '<p class="hint">더 노릴 기질이 없습니다.</p>'; return; }
  const top = results.filter(r => r.V.some(v => v > FARM_EPS)).slice(0, 3);
  if (!top.length) { $('farmResult').innerHTML = '<p class="hint">선택한 응집점에서는 필요한 기질이 나오지 않습니다. 응집점 선택을 확인하세요.</p>'; return; }
  $('farmResult').innerHTML = top.map((r, k) => {
    const fixName = r.fx.t === 1 ? `속성 고정: ${farmShort(1, r.fx.i)}` : `스킬 고정: ${farmShort(2, r.fx.i)}`;
    const usedStats = new Set();
    for (const h of r.hits) for (const c of h.t.cs) if (r.ss.includes(c[0])) usedStats.add(c[0]);
    const hits = r.hits.slice().sort((a, b) => a.t.pri - b.t.pri || b.ev * b.t.w - a.ev * a.t.w);
    const shown = hits.slice(0, 16);
    const runP0 = 1 - Math.pow(1 - Math.min(r.p0, 1), FARM_DRAWS);
    // 다음 순위와 어느 단계에서 갈렸는지
    const nx = top[k + 1];
    let why = '';
    if (nx) { const lv = [0, 1, 2, 3].find(i => Math.abs(r.V[i] - nx.V[i]) > FARM_EPS * Math.max(1, r.V[i], nx.V[i])); why = lv == null ? '다음 곳과 동률' : `다음 곳보다 ${PRI_LABEL[lv]}에서 앞섬`; }
    return `<div class="frec${k === 0 ? ' first' : ''}">
      <div class="fhead"><span class="frank">#${k + 1}</span> <b>${esc(r.region.name)} · ${esc(r.site.name)}</b>${why ? ` <span class="hint">${why}</span>` : ''}</div>
      <div class="row ffix">${r.ss.map(i => `<span class="fchip">${farmShort(0, i)}${usedStats.has(i) ? '' : ' <small>(아무거나)</small>'}</span>`).join('')}<span class="fchip main">${fixName}</span></div>
      <div class="fline">1회(6개)당 기대 획득
        <span class="ftag p0">1순위 ${farmNum(r.E[0])}</span><span class="ftag p1">2순위 ${farmNum(r.E[1])}</span><span class="ftag p2">3순위 ${farmNum(r.E[2])} <small>(가치 ${farmNum(r.V[2])})</small></span><span class="ftag p3">4순위 ${farmNum(r.E[3])} <small>(가치 ${farmNum(r.V[3])})</small></span>
        ${r.p0 > 0 ? `<span class="hint">· 1회에 1순위가 하나 이상 나올 확률 ${farmPct(runP0)} (평균 ${(1 / runP0).toFixed(1)}회)</span>` : ''}</div>
      <div class="fline">노리는 기질 ${shown.map(h => `<span class="ftag p${h.t.pri}" title="${esc(PRI_LABEL[h.t.pri] + ': ' + h.t.names.join(', '))}">${esc(h.t.label)}${h.t.need > 1 ? '×' + h.t.need : ''} · ${farmPct(h.p)}</span>`).join('')}${hits.length > shown.length ? ` <span class="hint">외 ${hits.length - shown.length}종</span>` : ''}</div>
    </div>`;
  }).join('') + '<p class="hint">순위는 사전 순으로 정합니다: 1순위 기대 개수가 큰 곳 → 같으면 2순위 → 3순위 가치 → 4순위 가치 (남은 재화가 많은 기질일수록 가치가 큼). 태그의 % = 기질 1개가 그 기질로 나올 확률. 태그에 마우스를 올리면 해당 무기가 보입니다.</p>';
}
function renderFarmSites() {
  $('siteList').innerHTML = SITE_REGIONS.map((rg, ri) => `<div class="fregion" data-ri="${ri}">
    <div class="row"><b>${esc(rg.name)}</b> <span class="hint">(${rg.sites.filter(siteOn).length}/${rg.sites.length})</span>
      <button class="btn small" data-ract="all" type="button">전부 선택</button>
      <button class="btn small" data-ract="none" type="button">전부 제외</button></div>
    ${rg.sites.map((s, si) => `<label class="fsite${siteOn(s) ? '' : ' off'}" data-si="${si}">
      <input type="checkbox" data-sact="on"${siteOn(s) ? ' checked' : ''}> <span>${esc(s.name)}</span>
      <span class="fcode">${esc(s.attrs)} / ${esc(s.series)}</span></label>`).join('')}
  </div>`).join('') || '<p class="hint">응집점 데이터가 없습니다. data/sites.json을 확인하세요.</p>';
}
/* ---------- 이벤트 ---------- */
function initFarm() {
  $('lowCost').addEventListener('change', e => { db.lowCost = clampCost(e.target.value); e.target.value = db.lowCost; save(); render(); });
  $('btnSitesAll').addEventListener('click', () => { db.siteOff = {}; save(); render(); });
  $('siteList').addEventListener('click', e => {
    const rgEl = e.target.closest('.fregion'); if (!rgEl) return;
    const rg = SITE_REGIONS[+rgEl.dataset.ri]; if (!rg) return;
    const rb = e.target.closest('[data-ract]');
    if (rb) {
      const off = rb.dataset.ract === 'none';
      rg.sites.forEach(s => { if (off) db.siteOff[s.key] = 1; else delete db.siteOff[s.key]; });
      save(); render(); return;
    }
    const cb = e.target.closest('input[data-sact="on"]'), sEl = e.target.closest('.fsite'); if (!cb || !sEl) return;
    const s = rg.sites[+sEl.dataset.si]; if (!s) return;
    if (cb.checked) delete db.siteOff[s.key]; else db.siteOff[s.key] = 1;
    save(); render();
  });
}
