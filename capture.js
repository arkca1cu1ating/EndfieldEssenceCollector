'use strict';
/* ================= 자동 촬영 (01. 스크린샷 불러오기) =================
   브라우저는 보안상 게임 화면을 클릭·스크롤할 수 없다.
   그래서 실제 클릭·스크롤·촬영은 촬영 도우미(EssenceCaptureHelper.exe 또는 tools/auto_capture.py)가 맡고,
   이 페이지는 http://127.0.0.1:8765 로 도우미에 시작·중지를 보내고 찍은 사진을 받아 스캔한다.
   app.js의 전역($, esc, toast, runFiles, busy)을 사용한다. */
const CAP_URL = 'http://127.0.0.1:8765';
const CAP_DELAY = 10;          // 시작을 누른 뒤 촬영까지 기다리는 시간(초)
const CAP_BATCH = 25;          // 사진을 이만큼씩 받아 스캔 (메모리 절약)
const CAP_STATE = { idle: '대기', countdown: '곧 시작', running: '촬영 중', done: '완료', stopped: '중지됨', error: '오류' };
const cap = { ok: false, st: null, poll: null, loading: false };
const HELPER_EXE = 'EssenceCaptureHelper.exe';
const CAP_MODE_KEY = 'essence-cap-mode';   // 마지막으로 고른 촬영 모드 (기질 데이터와 별도 저장)
const CAP_MODES = {
  bag: { name: '기존', guide: '<b>귀중품 창고 › 무기 기질</b> 목록을 맨 위로 올려 두세요' },
  farm: { name: '파밍', guide: '<b>응집점 보상 획득 화면</b>을 띄워 두세요 (설명 창은 닫힌 상태)' },
  lock: { name: '잠금', guide: '<b>귀중품 창고 › 무기 기질</b> 목록을 맨 위로 올려 두세요 (촬영 때와 같은 정렬)' }
};
const capMode = () => (CAP_MODES[$('capMode').value] ? $('capMode').value : 'bag');
/* 도우미 exe 받을 주소.
   GitHub Pages(사용자.github.io/저장소)에서 열었으면 그 저장소의 최신 릴리스, 아니면 tools 폴더의 exe */
function helperUrl() {
  const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
  if (m) {
    const seg = location.pathname.split('/').filter(s => s && !/\.html?$/i.test(s));
    const repo = seg[0] || `${m[1]}.github.io`;
    return `https://github.com/${m[1]}/${repo}/releases/latest/download/${HELPER_EXE}`;
  }
  return 'tools/' + HELPER_EXE;
}
async function capFetch(path, ms = 3000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(CAP_URL + path, { cache: 'no-store', signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r;
  } finally { clearTimeout(t); }
}
const capJSON = async (path, ms) => (await capFetch(path, ms)).json();
function capShow(html, cls) { const el = $('capStatus'); el.className = 'cap-status ' + (cls || ''); el.innerHTML = html; }
function capRender() {
  const s = cap.st, running = !!s && (s.state === 'countdown' || s.state === 'running');
  $('capStop').disabled = !running;
  $('capStart').disabled = running;
  if (!cap.ok || !s) return;
  const job = s.job || s.mode;
  $('capLock').disabled = running;
  capShow(`<b>도우미 연결됨</b>${job && CAP_MODES[job] ? ` · [${CAP_MODES[job].name}]` : ''} · ${CAP_STATE[s.state] || esc(s.state)}${s.msg ? ' · ' + esc(s.msg) : ''}${s.count ? ` · 이번 촬영 ${s.count}장` : ''}
    <br><span class="hint">저장 폴더: ${esc(s.folder || '')}</span>`, s.state === 'error' ? 'err' : 'ok');
}
async function capConnect(quiet) {
  try { cap.st = await capJSON('/status'); cap.ok = true; capRender(); return true; }
  catch (e) {
    cap.ok = false; capRender();
    capShow(`촬영 도우미에 연결하지 못했습니다. 먼저 <b>${HELPER_EXE}</b>를 실행해 도우미 창을 띄워 두세요. (<a href="${esc(helperUrl())}">도우미 받기</a>)
      <br><span class="hint">Chrome·Edge에서 "로컬 네트워크 기기 접근" 허용 창이 뜨면 허용하세요. 그래도 연결되지 않으면 도우미 창의 "시작" 버튼으로 찍은 뒤, 위의 "폴더 선택"으로 도우미 옆의 captures 폴더를 불러오면 됩니다.</span>`, 'err');
    if (!quiet) toast('촬영 도우미에 연결하지 못했습니다');
    return false;
  }
}
/* 시작 알림: 남은 초를 크게 보여 준다 */
function capNotice(sec) {
  const el = $('capNotice');
  if (sec == null) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  const job = (cap.st && (cap.st.job || cap.st.mode)) || capMode();
  const m = CAP_MODES[job] || CAP_MODES.bag;
  el.innerHTML = `<b>${Math.max(0, Math.ceil(sec))}</b><span>초 뒤에 <b>${m.name}</b> 모드로 ${job === 'lock' ? '자물쇠를 정리합니다' : '스크린샷을 반복해서 찍습니다'}.<br>지금 게임으로 전환해 ${m.guide}. 멈추기: <b>F8</b></span>`;
}
async function capStart() {
  if (busy) return toast('스캔이 끝난 뒤에 시작하세요');
  if (!(await capConnect())) return;
  try {
    const r = await capJSON(`/start?delay=${CAP_DELAY}&mode=${capMode()}`);
    if (!r.ok) return toast(r.msg || '시작하지 못했습니다');
    cap.st = r; capRender(); capNotice(CAP_DELAY);
    if (!r.mode && capMode() !== 'bag') toast('도우미가 이전 버전이라 기존 모드로 찍습니다. 새 EssenceCaptureHelper.exe로 바꾸세요');
    else toast(`[${CAP_MODES[capMode()].name}] ${CAP_DELAY}초 뒤에 스크린샷을 반복해서 찍습니다`);
    capWatch();
  } catch (e) { toast('시작 요청 실패: ' + e.message); }
}
async function capStop() {
  try { await capJSON('/stop'); toast('중지 요청을 보냈습니다'); } catch (e) { toast('중지 요청 실패 — 게임에서 F8을 누르세요'); }
}
/* 진행 상황을 지켜보다가 끝나면 사진을 받아 스캔 */
function capWatch() {
  clearInterval(cap.poll);
  cap.poll = setInterval(async () => {
    let s; try { s = await capJSON('/status', 2000); } catch (e) { return; }
    cap.st = s; cap.ok = true; capRender();
    capNotice(s.state === 'countdown' ? s.remain : null);
    if (s.state !== 'countdown' && s.state !== 'running') {
      clearInterval(cap.poll); cap.poll = null;
      toast(`자동 촬영 ${CAP_STATE[s.state] || s.state}: ${s.msg || ''}`);
      if (s.job !== 'lock' && s.count && $('capAutoScan').checked) capLoad(s.session);
    }
  }, 500);
}
/* 도우미가 찍은 사진을 받아 스캔. session이 없으면 가장 최근 촬영분 */
async function capLoad(session) {
  if (cap.loading) return;
  if (busy) return toast('지금 스캔 중입니다. 끝난 뒤에 다시 누르세요');
  if (!(await capConnect())) return;
  cap.loading = true;
  const total = { added: 0, skipped: 0, failed: 0, equipped: 0 };
  try {
    const { session: sess, files } = await capJSON('/list?session=' + encodeURIComponent(session || ''), 5000);
    if (!files || !files.length) return toast('가져올 사진이 없습니다');
    for (let i = 0; i < files.length; i += CAP_BATCH) {
      const part = files.slice(i, i + CAP_BATCH), batch = [];
      for (const f of part) {
        capShow(`사진 받는 중 ${i + batch.length + 1} / ${files.length}`, 'ok');
        const r = await capFetch(`/file?session=${encodeURIComponent(sess)}&name=${encodeURIComponent(f.name)}`, 20000);
        batch.push(new File([await r.blob()], f.name, { type: r.headers.get('Content-Type') || 'image/jpeg', lastModified: f.mtime }));
      }
      const res = await runFiles(batch, { silent: true, prefix: `자동 촬영 ${Math.min(i + CAP_BATCH, files.length)}/${files.length}장 · 이번 묶음 ` });
      if (!res) break;
      for (const k in total) total[k] += res[k] || 0;
      if (res.cancelled) break;
    }
    toast(`자동 촬영 스캔: ${total.added}개 추가 · 장착 인식 ${total.equipped}개` + (total.skipped ? ` · 이미 처리 ${total.skipped}개` : '') + (total.failed ? ` · 실패 ${total.failed}개` : ''));
  } catch (e) { toast('사진을 가져오지 못했습니다: ' + e.message); }
  finally { cap.loading = false; capRender(); }
}
/* ================= 잠금 정리 =================
   가장 최근의 "기존" 촬영(창고 화면 사진) 순서대로, 칸마다 잠금('1') · 해제('0') · 그대로('-')를 정한다.
   - 장착 · 장착 추천 · 도감 보관 기질 → 잠금 (남길 것)
   - 초과(버릴 것)이거나, 초과 정리로 목록에서 지운 기질 → 해제 (게임에서 한꺼번에 버리기 쉽게)
   - 확인 필요 · 읽지 못한 사진 → 그대로
   도우미는 같은 순서로 목록을 돌며, 칸마다 패널을 촬영 때 사진과 비교해 같은 기질일 때만 자물쇠를 누른다. */
const SHOT_RE = /^(\d{8}_\d{6})_(\d{4})\.(?:jpg|png)$/;
function lockPlan() {
  const sess = new Map();     // 촬영 폴더 → 창고 화면 기질 수
  for (const it of db.items) {
    const m = SHOT_RE.exec(it.src || '');
    if (m && it.ocr && it.ocr.k === 'A') sess.set(m[1], (sess.get(m[1]) || 0) + 1);
  }
  if (!sess.size) return null;
  const session = [...sess.keys()].sort().pop();     // 가장 최근 촬영
  const plan = buildPlan(), d = [];
  const put = (n, ch) => { while (d.length < n) d.push('-'); d[n - 1] = ch; };
  for (const k of Object.keys(db.seen)) {            // 초과 정리로 지운 기질: 처리 기록만 남아 있음 → 해제
    const m = SHOT_RE.exec(k.split('|')[0]);
    if (m && m[1] === session) put(+m[2], '0');
  }
  for (const it of db.items) {
    const m = SHOT_RE.exec(it.src || '');
    if (!m || m[1] !== session) continue;
    const u = plan.usage(it);
    put(+m[2], u === 'check' ? '-' : u === 'drop' ? '0' : '1');
  }
  const cnt = c => d.filter(x => x === c).length;
  return { session, d: d.join(''), lock: cnt('1'), unlock: cnt('0'), skip: cnt('-') };
}
async function capLock() {
  if (busy) return toast('스캔이 끝난 뒤에 시작하세요');
  const p = lockPlan();
  if (!p) return toast('잠금 정리에 쓸 "기존" 촬영 기록이 없습니다. 먼저 기존 모드로 찍고 스캔하세요');
  if (!confirm(`잠금 정리\n최근 기존 촬영(${p.session}) 순서대로 ${p.d.length}칸을 돌며\n` +
    `잠금 ${p.lock}칸 · 해제 ${p.unlock}칸 · 그대로 ${p.skip}칸으로 맞춥니다.\n\n` +
    `잠금 = 장착·장착 추천·도감 보관, 해제 = 초과(버릴 것)\n촬영한 뒤 게임에서 기질을 버리거나 새로 얻었다면 기존 모드로 다시 찍고 스캔한 뒤 하세요.\n` +
    `(가방이 바뀌어 다른 기질이 나오면 도우미가 그 자리에서 멈춥니다)\n\n계속할까요?`)) return;
  if (!(await capConnect())) return;
  try {
    const r = await capJSON(`/lock?delay=${CAP_DELAY}&session=${p.session}&d=${p.d}`, 5000);
    if (!r.ok) return toast(r.msg || '시작하지 못했습니다');
    cap.st = r; capRender(); capNotice(CAP_DELAY);
    toast(`[잠금] ${CAP_DELAY}초 뒤에 자물쇠를 정리합니다`);
    capWatch();
  } catch (e) { toast(/HTTP 404/.test(e.message) ? '도우미가 이전 버전입니다. 새 EssenceCaptureHelper.exe로 바꾸세요' : '시작 요청 실패: ' + e.message); }
}
function initCapture() {
  $('capConnect').addEventListener('click', () => capConnect(false).then(ok => ok && toast('촬영 도우미에 연결했습니다')));
  $('capStart').addEventListener('click', capStart);
  $('capStop').addEventListener('click', capStop);
  $('capLoad').addEventListener('click', () => capLoad(''));
  $('capLock').addEventListener('click', capLock);
  $('capStop').disabled = true;
  const sel = $('capMode');
  try { const v = localStorage.getItem(CAP_MODE_KEY); if (CAP_MODES[v]) sel.value = v; } catch (e) { /* 저장 못 해도 동작 */ }
  sel.addEventListener('change', () => { try { localStorage.setItem(CAP_MODE_KEY, sel.value); } catch (e) { /* 무시 */ } });
  const dl = $('helperDl'); if (dl) dl.href = helperUrl();
}
