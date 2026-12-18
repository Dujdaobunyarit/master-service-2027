/* Master Service 2027 · Certify Service by Job Station (Bonchon)
   หน้าเว็บไฟล์เดียว ใช้ Supabase (RPC) เก็บข้อมูล  */
(() => {
'use strict';

const CFG = window.APP_CONFIG || {};
const SERVICE_POSITIONS = ['Service Staff', 'Cashier', 'Team Lead-Service'];
const ROLE_TH = { admin: 'แอดมิน', ac: 'Area Coach', sm: 'Store Manager' };
const TRAIN_TH = { waiting: 'รอเรียกอบรม', invited: 'นัดอบรมแล้ว', trained: 'อบรม TTT แล้ว', absent: 'ไม่มา/เลื่อน' };
const TRAIN_CHIP = { waiting: 'wait', invited: 'info', trained: 'pass', absent: 'fail' };

const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = d => d ? new Date(d).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' }) : '-';
const fmtDT = d => d ? new Date(d).toLocaleString('th-TH', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-';
const ymd = d => { if (!d) return ''; const x = new Date(d); if (isNaN(x)) return ''; return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

function toast(msg, isErr) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(t._h); t._h = setTimeout(() => t.className = 'toast', 3200);
}

// ---------------------------------------------------------------- state
const S = {
  token: localStorage.getItem('ms_token'),
  user: null, form: null,
  data: { stores: [], staff: [], evaluations: [], training: [], candidates: [], date_changes: [] },
  ui: {}, // filters ฯลฯ
  draft: {} // คำตอบที่กำลังกรอก key = emp|station|round
};

let sb = null;
const configured = CFG.SUPABASE_URL && !/YOUR-PROJECT/.test(CFG.SUPABASE_URL) && CFG.SUPABASE_ANON_KEY && !/YOUR-ANON/.test(CFG.SUPABASE_ANON_KEY);
if (configured) sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { persistSession: false } });

async function rpc(fn, args) {
  const { data, error } = await sb.rpc(fn, args);
  if (error) {
    if (/SESSION_EXPIRED/.test(error.message)) { doLogout(true); throw new Error('หมดเวลาเข้าระบบ กรุณาเข้าสู่ระบบใหม่'); }
    throw new Error(error.message);
  }
  return data;
}

// ---------------------------------------------------------------- derived
const idx = {};
function buildIndex() {
  idx.store = Object.fromEntries(S.data.stores.map(s => [s.code, s]));
  idx.staff = Object.fromEntries(S.data.staff.map(s => [s.emp_id, s]));
  idx.train = Object.fromEntries(S.data.training.map(t => [t.emp_id, t]));
  idx.cand = Object.fromEntries((S.data.candidates || []).map(c => [c.emp_id, c]));
  idx.dc = {}; for (const d of S.data.date_changes || []) (idx.dc[d.emp_id] ||= []).push(d);
  idx.dcPending = Object.fromEntries((S.data.date_changes || []).filter(d => d.status === 'pending').map(d => [d.emp_id, d]));
  idx.evByEmp = {};
  for (const e of S.data.evaluations) (idx.evByEmp[e.emp_id] ||= []).push(e);
  for (const k in idx.evByEmp) idx.evByEmp[k].sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || a.id - b.id);
  idx.status = {};
}
function stations() { return S.form ? S.form.stations : []; }
function itemsOf(st) { return S.form.items.filter(i => i.station_no === st); }
function stationMeta(st) {
  const items = itemsOf(st); const max = items.length * 2;
  return { max, pass: Math.ceil(max * 0.9), crit: items.filter(i => i.critical).length };
}

function empStatus(empId) {
  if (idx.status[empId]) return idx.status[empId];
  const evs = idx.evByEmp[empId] || [];
  const n = stations().length || 7;
  const r = { 1: {}, 2: {} }, cnt = { 1: {}, 2: {} };
  for (const e of evs) { r[e.round][e.station_no] = e; cnt[e.round][e.station_no] = (cnt[e.round][e.station_no] || 0) + 1; }
  const pass1 = Object.values(r[1]).filter(e => e.passed).length;
  const pass2 = Object.values(r[2]).filter(e => e.passed).length;
  const r1All = pass1 === n, r2All = pass2 === n;
  let stage, chip;
  if (r1All && r2All) { stage = 'Certified'; chip = 'pass'; }
  else if (r1All && Object.keys(r[2]).length) { stage = `รอบ 2 ผ่าน ${pass2}/${n}`; chip = 'info'; }
  else if (r1All) { stage = 'รอ AC ประเมินรอบ 2'; chip = 'wait'; }
  else if (evs.length) { stage = `รอบ 1 ผ่าน ${pass1}/${n}`; chip = 'none'; }
  else { stage = 'ยังไม่เริ่ม'; chip = 'none'; }
  const key = r1All && r2All ? 'cert' : r1All ? 'r2' : evs.length ? 'r1' : 'new';
  return (idx.status[empId] = { latest: r, count: cnt, pass1, pass2, r1All, r2All, stage, chip, key, evs, last: evs[evs.length - 1] });
}
function monthsOfService(d) {
  if (!d) return '-';
  const a = new Date(d), b = new Date();
  return Math.max(0, (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() - (b.getDate() < a.getDate() ? 1 : 0));
}
const R1_TH = { sm: 'Store Manager', asm: 'Assistant Store Manager (ร้านไม่มี SM)', ac: 'Area Coach (ร้านไม่มี SM/ASM)' };
function r1By(code) { return idx.store[code]?.r1_by || 'sm'; }
function r1Label(code) { const s = idx.store[code]; if (!s) return '-'; return s.r1_by === 'ac' ? `Area Coach ${s.ac_name || ''} (ร้านไม่มี SM/ASM)` : `${s.r1_name || '-'}${s.r1_by === 'asm' ? ' (ASM แทน SM)' : ''}`; }
function acFallbackStores() { return S.data.stores.filter(s => s.active && s.r1_by === 'ac' && s.has_staff); }
function storeLabel(code) { const s = idx.store[code]; return s ? s.store_name : (code || '-'); }
function empById(id) {
  if (idx.staff[id]) return idx.staff[id];
  const e = (idx.evByEmp[id] || [])[0];
  return e ? { emp_id: id, full_name: e.emp_name, position: e.emp_position, store_code: e.store_code, active: false } : null;
}
function dotsHtml(st) {
  const row = rd => `<div class="dots"><span class="lbl">R${rd}</span>${stations().map(s => {
    const e = st.latest[rd][s.station_no]; return `<span class="dot ${e ? (e.passed ? 'p' : 'f') : ''}" title="${esc(s.name)}"></span>`;
  }).join('')}</div>`;
  return `<div class="dotsbox">${row(1)}${row(2)}</div>`;
}

// ---------------------------------------------------------------- auth
async function doLogin(e) {
  e.preventDefault();
  const u = document.getElementById('lu').value.trim(), p = document.getElementById('lp').value;
  const err = document.getElementById('lerr'); err.textContent = '';
  const btn = e.submitter; if (btn) btn.disabled = true;
  try {
    const r = await rpc('login', { p_username: u, p_password: p });
    S.token = r.token; S.user = r.user; localStorage.setItem('ms_token', r.token);
    await boot();
  } catch (x) { err.textContent = x.message; }
  finally { if (btn) btn.disabled = false; }
}
async function doLogout(silent) {
  if (S.token && !silent) { try { await sb.rpc('logout', { p_token: S.token }); } catch (_) {} }
  S.token = null; S.user = null; localStorage.removeItem('ms_token');
  if (S.channel) { sb.removeChannel(S.channel); S.channel = null; }
  document.getElementById('topbar').classList.add('hidden');
  location.hash = '#/'; renderLogin();
}

function renderLogin() {
  document.getElementById('topbar').classList.add('hidden');
  $app.innerHTML = `
  <div class="login-wrap">
    <section class="login-hero">
      <div class="eyebrow">Bonchon · Certify Service by Job Station</div>
      <div class="display">Master<br><em>Service</em> 2027</div>
      <p>แบบประเมินพนักงานบริการ 7 Station · 2 รอบ — Store Manager ประเมินรอบ 1, Area Coach ประเมินรอบ 2 ในกะจริง</p>
      <ol class="login-steps">
        <li><b>1</b><span>เลือกพนักงาน แล้วเลือก Station ที่จะประเมิน</span></li>
        <li><b>2</b><span>กด Yes / No ทีละข้อ ระบบคิดคะแนนให้ทันที</span></li>
        <li><b>3</b><span>ผ่านครบ 7 Station ทั้ง 2 รอบ = Certified → อบรม TTT</span></li>
      </ol>
    </section>
    <div class="login card">
      <div class="logo">MS</div>
      <h2>เข้าสู่ระบบ</h2>
      <div class="muted small">ใช้รหัสพนักงานเป็นชื่อผู้ใช้</div>
      <form id="lf">
        <label class="f">ชื่อผู้ใช้ (รหัสพนักงาน)</label>
        <input class="i" id="lu" autocomplete="username" required autofocus>
        <label class="f">รหัสผ่าน</label>
        <input class="i" id="lp" type="password" autocomplete="current-password" required>
        <div class="err" id="lerr"></div>
        <button class="btn primary block" type="submit">เข้าสู่ระบบ →</button>
      </form>
      <div class="help">
        <p class="small muted" style="margin:0">รหัสผ่านเริ่มต้น: Area Coach = รหัสพนักงาน, Store Manager = Welcome1</p>
        <p class="small muted" style="margin:6px 0 0"><b>ลืมรหัสผ่าน?</b> Store Manager แจ้ง Area Coach ของร้าน (หรือแอดมิน) · Area Coach แจ้งแอดมิน ให้กด "รีเซ็ตรหัส" แล้วเข้าด้วยรหัสเริ่มต้นด้านบน ระบบจะให้ตั้งรหัสใหม่ทันที</p>
      </div>
    </div>
  </div>`;
  document.getElementById('lf').onsubmit = doLogin;
}

function renderChangePw(forced) {
  $app.innerHTML = `
  <div class="login card">
    <h2>${forced ? 'ตั้งรหัสผ่านใหม่ก่อนเริ่มใช้งาน' : 'เปลี่ยนรหัสผ่าน'}</h2>
    <form id="pf">
      <label class="f">รหัสผ่านเดิม</label><input class="i" id="p0" type="password" required>
      <label class="f">รหัสผ่านใหม่ (อย่างน้อย 6 ตัว)</label><input class="i" id="p1" type="password" minlength="6" required>
      <label class="f">ยืนยันรหัสผ่านใหม่</label><input class="i" id="p2" type="password" minlength="6" required>
      <div class="err" id="perr"></div>
      <div class="row"><button class="btn primary" type="submit">บันทึก</button>
      ${forced ? '' : '<button class="btn" type="button" onclick="history.back()">ยกเลิก</button>'}</div>
    </form>
  </div>`;
  document.getElementById('pf').onsubmit = async e => {
    e.preventDefault();
    const p0 = val('p0'), p1 = val('p1'), p2 = val('p2'), err = document.getElementById('perr');
    if (p1 !== p2) { err.textContent = 'รหัสผ่านใหม่ไม่ตรงกัน'; return; }
    try {
      await rpc('change_password', { p_token: S.token, p_old: p0, p_new: p1 });
      S.user.must_change_pw = false; toast('เปลี่ยนรหัสผ่านแล้ว');
      location.hash = '#/'; route();
    } catch (x) { err.textContent = x.message; }
  };
}
const val = id => document.getElementById(id).value;

// ---------------------------------------------------------------- data
async function loadData() {
  const d = await rpc('get_data', { p_token: S.token });
  if (S.form && d.form_version !== S.form.version) S.form = await rpc('get_form', { p_token: S.token });
  S.user = d.user;
  S.data = { stores: d.stores || [], staff: d.staff || [], evaluations: d.evaluations || [], training: d.training || [], candidates: d.candidates || [], date_changes: d.date_changes || [] };
  buildIndex();
}
async function boot() {
  try {
    if (!S.form) S.form = await rpc('get_form', { p_token: S.token });
    await loadData();
  } catch (x) { if (S.token) toast(x.message, true); if (!S.token) return; renderLogin(); return; }
  const tb = document.getElementById('topbar'); tb.classList.remove('hidden');
  document.getElementById('whoName').textContent = `${S.user.full_name || S.user.username} · ${ROLE_TH[S.user.role]}`;
  document.getElementById('whoAv').textContent = (S.user.full_name || S.user.username || '?').replace(/^(นาย|นางสาว|นาง|Mr\.?|Ms\.?|Mrs\.?)\s*/i, '').trim().charAt(0).toUpperCase();
  subscribeRealtime();
  route();
}

let reloadTimer = null;
function subscribeRealtime() {
  if (S.channel) return;
  S.channel = sb.channel('feed')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'change_feed' }, () => {
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(async () => {
        try { await loadData(); if (!/^#\/(eval\/|pw|ac\/(sm|cand)|admin\/(import|users|cert|form))/.test(location.hash) && !document.querySelector('#dcForm:focus-within')) route(true); } catch (_) {}
      }, 1200);
    })
    .subscribe(st => document.getElementById('liveDot').classList.toggle('on', st === 'SUBSCRIBED'));
}

// ---------------------------------------------------------------- router
function route(keepScroll) {
  if (!S.token || !S.user) return renderLogin();
  if (S.user.must_change_pw) return renderChangePw(true);
  const y = window.scrollY;
  const p = (location.hash.replace(/^#\/?/, '') || '').split('/').map(decodeURIComponent);
  const [a, b, c, d] = p;
  if (a === 'pw') renderChangePw(false);
  else if (a === 'emp' && b) renderEmployee(b);
  else if (a === 'eval' && b) renderEvalForm(b, +c, +d);
  else if (a === 'ev' && b) renderEvalDetail(+b);
  else if (S.user.role === 'admin') renderAdmin(a === 'admin' ? b : null);
  else if (S.user.role === 'ac') renderAC(b);
  else renderSM();
  window.scrollTo(0, keepScroll ? y : 0);
}
window.addEventListener('hashchange', () => route());

// ---------------------------------------------------------------- shared: employee list
function filterBar(id, opts = {}) {
  const f = S.ui[id] ||= { q: '', stage: 'all', allPos: false, store: '' };
  const stageTabs = [['all', 'ทั้งหมด'], ['new', 'ยังไม่เริ่ม'], ['r1', 'กำลังประเมินรอบ 1'], ['r2', 'รอ/อยู่ในรอบ 2'], ['cert', 'Certified']];
  return `
  <div class="row" style="margin-bottom:8px">
    <input class="i search" placeholder="ค้นหาชื่อ / รหัสพนักงาน" value="${esc(f.q)}" data-f="${id}" data-k="q">
    ${opts.stores ? `<select class="i" style="max-width:320px" data-f="${id}" data-k="store"><option value="">ทุกร้าน</option>${opts.stores.map(s => `<option value="${esc(s.code)}" ${f.store === s.code ? 'selected' : ''}>${esc(s.store_name)}</option>`).join('')}</select>` : ''}
    <label class="small row" style="gap:4px"><input type="checkbox" data-f="${id}" data-k="allPos" ${f.allPos ? 'checked' : ''}> แสดงทุกตำแหน่ง</label>
  </div>
  <div class="tabs">${stageTabs.map(([k, l]) => `<button class="tab ${f.stage === k ? 'on' : ''}" data-f="${id}" data-k="stage" data-v="${k}">${l}</button>`).join('')}</div>`;
}
function bindFilters(rerender) {
  $app.querySelectorAll('[data-f]').forEach(el => {
    const f = S.ui[el.dataset.f], k = el.dataset.k;
    if (el.tagName === 'BUTTON') el.onclick = () => { f[k] = el.dataset.v; rerender(); };
    else if (el.type === 'checkbox') el.onchange = () => { f[k] = el.checked; rerender(); };
    else if (el.tagName === 'SELECT') el.onchange = () => { f[k] = el.value; rerender(); };
    else el.oninput = () => { f[k] = el.value; clearTimeout(el._t); el._t = setTimeout(() => { rerender(); const n = $app.querySelector(`[data-f="${el.dataset.f}"][data-k="q"]`); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
  });
}
function applyFilter(list, id) {
  const f = S.ui[id];
  const q = f.q.trim().toLowerCase();
  return list.filter(s => {
    if (!f.allPos && !SERVICE_POSITIONS.includes(s.position) && !(idx.evByEmp[s.emp_id] || []).length && !idx.cand[s.emp_id]) return false;
    if (f.store && s.store_code !== f.store) return false;
    if (q && !(`${s.full_name} ${s.emp_id}`.toLowerCase().includes(q))) return false;
    if (f.stage !== 'all') {
      const st = empStatus(s.emp_id);
      if (f.stage === 'r2' ? st.key !== 'r2' : st.key !== f.stage) return false;
    }
    return true;
  });
}
function empListHtml(list, showStore) {
  if (!list.length) return `<div class="card center muted">ไม่พบพนักงาน</div>`;
  const sorted = [...list].sort((a, b) => a.full_name.localeCompare(b.full_name, 'th'));
  return sorted.map(s => {
    const st = empStatus(s.emp_id);
    return `<div class="emp" onclick="location.hash='#/emp/${encodeURIComponent(s.emp_id)}'">
      <div>
        <div class="nm">${esc(s.full_name)} ${s.active === false ? '<span class="chip none">ลาออก/ย้าย</span>' : ''}</div>
        <div class="meta">${esc(s.emp_id)} · ${esc(s.position || '-')}${showStore ? ' · ' + esc(storeLabel(s.store_code)) : ''}</div>
        <div style="margin-top:4px">${S.user.role !== 'sm' && idx.cand[s.emp_id] ? '<span class="chip info">Candidate</span> ' : ''}${idx.cand[s.emp_id]?.planned_date && !empStatus(s.emp_id).r1All ? `<span class="chip none">นัดประเมิน ${fmtDate(idx.cand[s.emp_id].planned_date)}</span> ` : ''}${idx.dcPending[s.emp_id] ? '<span class="chip wait">ขอเลื่อนวัน รอ AC อนุมัติ</span> ' : ''}<span class="chip ${st.chip}">${esc(st.stage)}</span>
          ${idx.train[s.emp_id] ? `<span class="chip ${TRAIN_CHIP[idx.train[s.emp_id].status]}">${TRAIN_TH[idx.train[s.emp_id].status]}</span>` : ''}</div>
      </div>
      ${dotsHtml(st)}
    </div>`;
  }).join('');
}
function kpiHtml(list) {
  const c = { new: 0, r1: 0, r2: 0, cert: 0 };
  list.forEach(s => c[empStatus(s.emp_id).key]++);
  return `<div class="kpis">
    <div class="kpi"><div class="n">${list.length}</div><div class="l">พนักงาน</div></div>
    <div class="kpi"><div class="n">${c.r1}</div><div class="l">กำลังประเมินรอบ 1</div></div>
    <div class="kpi amber"><div class="n">${c.r2}</div><div class="l">รอ/อยู่ในรอบ 2 (AC)</div></div>
    <div class="kpi green"><div class="n">${c.cert}</div><div class="l">Certified</div></div>
  </div>`;
}
function flowHtml(on) {
  const s = ['1. AC เลือก Candidate', '2. SM ประเมินรอบ 1 ครบ 7 Station', '3. AC ประเมินรอบ 2 (Peak Hour)', '4. Certified', '5. แอดมินเรียกอบรม TTT'];
  const ons = [].concat(on);
  return `<div class="steps">${s.map((x, i) => `<span class="${ons.includes(i) ? 'on' : ''}">${x}</span>`).join('')}</div>`;
}

// ---------------------------------------------------------------- Store Manager
function renderSM() {
  const code = S.user.store_code;
  const staff = S.data.staff.filter(s => s.store_code === code && idx.cand[s.emp_id] && (s.active || (idx.evByEmp[s.emp_id] || []).length));
  const list = applyFilter(staff, (filterBar('sm'), 'sm'));
  const ac = idx.store[code]?.ac_name;
  $app.innerHTML = `
    <h1>${esc(storeLabel(code))}</h1>
    <div class="muted small">Store Manager ประเมินรอบ 1 · เลือกพนักงาน → เลือก Station → ประเมิน · แสดงเฉพาะ Candidate ที่ Area Coach เลือกไว้</div>
    ${flowHtml(1)}
    <div style="height:12px"></div>
    ${kpiHtml(staff.filter(s => SERVICE_POSITIONS.includes(s.position) || (idx.evByEmp[s.emp_id] || []).length))}
    ${staff.length ? filterBar('sm') + empListHtml(list)
      : `<div class="card center muted">ยังไม่มีรายชื่อ Candidate ของร้านนี้<br>รอ Area Coach${ac ? ' (' + esc(ac) + ')' : ''} เลือก Candidate ก่อน จึงเริ่มประเมินได้</div>`}`;
  bindFilters(renderSM);
}

// ---------------------------------------------------------------- Area Coach
function renderAC(tab) {
  tab = tab || 'queue';
  const codes = new Set(S.data.stores.map(s => s.code));
  const staff = S.data.staff.filter(s => codes.has(s.store_code) && (s.active || (idx.evByEmp[s.emp_id] || []).length));
  const stores = [...S.data.stores].filter(s => s.active).sort((a, b) => a.store_name.localeCompare(b.store_name));
  let body;
  const fb = acFallbackStores();
  const pend = (S.data.date_changes || []).filter(d => d.status === 'pending');
  if (tab === 'cand') {
    body = acCandidatesHtml(staff, stores);
  } else if (tab === 'r1') {
    const codesFb = new Set(fb.map(s => s.code));
    const q = staff.filter(s => codesFb.has(s.store_code) && idx.cand[s.emp_id] && !empStatus(s.emp_id).r1All);
    body = `<p class="muted small">ร้านเหล่านี้ไม่มี Store Manager และ Assistant Store Manager ในไฟล์พนักงาน → ระบบให้ Area Coach เป็นผู้ประเมินรอบ 1 อัตโนมัติ</p>${empListHtml(q, true)}`;
  } else if (tab === 'queue') {
    const q = staff.filter(s => { const st = empStatus(s.emp_id); return st.r1All && !st.r2All; });
    body = `<p class="muted small">พนักงานที่ผ่านรอบ 1 (Store Manager) ครบ 7 Station แล้ว รอ Area Coach ประเมินรอบ 2 ในกะจริง (แนะนำช่วง Peak Hour)</p>${empListHtml(q, true)}`;
  } else if (tab === 'stores') {
    body = `<div class="tbl-wrap"><table><thead><tr><th>ร้าน</th><th>ผู้ประเมินรอบ 1</th><th class="c">พนักงานบริการ</th><th class="c">เริ่มประเมิน</th><th class="c">รอรอบ 2</th><th class="c">Certified</th></tr></thead><tbody>
      ${stores.map(s => {
        const st = staff.filter(x => x.store_code === s.code && SERVICE_POSITIONS.includes(x.position));
        const k = { r1: 0, r2: 0, cert: 0 }; st.forEach(x => { const t = empStatus(x.emp_id).key; if (k[t] !== undefined) k[t]++; });
        return `<tr class="click" data-store="${esc(s.code)}"><td>${esc(s.store_name)}</td><td>${s.r1_by === 'ac' ? '<span class="chip wait">คุณ (AC)</span>' : esc(s.r1_name || '-') + (s.r1_by === 'asm' ? ' <span class="chip info">ASM</span>' : '')}</td><td class="c">${st.length}</td><td class="c">${k.r1 + k.r2 + k.cert}</td><td class="c">${k.r2}</td><td class="c">${k.cert}</td></tr>`;
      }).join('')}</tbody></table></div>`;
  } else if (tab === 'sm') {
    body = `<p class="muted small">บัญชี Store Manager / ASM ของร้านในเขตคุณ — ใครลืมรหัส กด 🔑 รีเซ็ตรหัส แล้วบอกให้เข้าด้วยรหัสพนักงาน + <b>Welcome1</b> ระบบจะให้ตั้งรหัสใหม่ทันที</p>
      <input class="i search" id="smq" placeholder="ค้นหาชื่อ / รหัสพนักงาน / ร้าน" value="${esc(S.ui.smq || '')}" style="margin-bottom:10px">
      <div id="smList" class="muted small">กำลังโหลด…</div>`;
  } else {
    body = filterBar('ac', { stores }) + empListHtml(applyFilter(staff, 'ac'), true);
  }
  $app.innerHTML = `
    <h1>Area Coach · ${esc(S.user.full_name || '')}</h1>
    <div class="muted small">ดูแล ${stores.length} ร้าน</div>
    ${flowHtml([0, 2])}
    ${pend.length && tab !== 'cand' ? `<div class="notice" style="margin-top:10px">📅 มีคำขอเลื่อนวันประเมินจาก Store Manager <b>${pend.length} รายการ</b> รอคุณอนุมัติ — <a href="#/ac/cand">ไปที่แท็บเลือก Candidate</a></div>` : ''}
    ${fb.length ? `<div class="notice" style="margin-top:10px">⚠️ ร้านที่ไม่มี Store Manager / ASM: <b>${fb.map(s => esc(s.store_name)).join(', ')}</b> — คุณเป็นผู้ประเมิน<b>รอบ 1</b>ของร้านนี้ด้วย (แท็บ "รอบ 1 แทน SM")</div>` : ''}
    <div style="height:12px"></div>
    ${kpiHtml(staff.filter(s => SERVICE_POSITIONS.includes(s.position) || (idx.evByEmp[s.emp_id] || []).length))}
    <div class="tabs">
      ${[['cand', `เลือก Candidate (${staff.filter(s => idx.cand[s.emp_id]).length})${pend.length ? ` · ขอเลื่อนวัน ${pend.length}` : ''}`], ...(fb.length ? [['r1', `รอบ 1 แทน SM (${fb.length} ร้าน)`]] : []), ['queue', 'คิวรอประเมินรอบ 2'], ['stores', 'สรุปรายร้าน'], ['all', 'พนักงานทั้งหมด'], ['sm', 'บัญชี SM / รีเซ็ตรหัส']].map(([k, l]) => `<a class="tab ${tab === k ? 'on' : ''}" href="#/ac/${k}">${l}</a>`).join('')}
    </div>
    ${body}`;
  if (!stores.length) $app.insertAdjacentHTML('beforeend', `<div class="notice">ยังไม่พบร้านในความดูแล — ตรวจสอบว่าอีเมลของคุณ (${esc(S.user.email || 'ไม่มี')}) ตรงกับคอลัมน์ "e-mail AC" ในไฟล์ Organization Operations</div>`);
  $app.querySelectorAll('tr[data-store]').forEach(tr => tr.onclick = () => { (S.ui.ac ||= { q: '', stage: 'all', allPos: false, store: '' }).store = tr.dataset.store; location.hash = '#/ac/all'; });
  if (tab === 'all') bindFilters(() => renderAC('all'));
  if (tab === 'sm') acManagers();
  if (tab === 'cand') acCandidatesBind(staff);
}

// Area Coach: เลือก Candidate ก่อนเริ่มประเมิน
function acCandidatesHtml(staff, stores) {
  const f = S.ui.cand ||= { store: '', q: '', allPos: false, sel: null };
  if (!f.sel) f.sel = new Set(staff.filter(s => idx.cand[s.emp_id]).map(s => s.emp_id));
  const q = f.q.trim().toLowerCase();
  const pool = staff.filter(s => s.active !== false || idx.cand[s.emp_id]);
  const list = pool.filter(s => (!f.store || s.store_code === f.store)
    && (f.allPos || SERVICE_POSITIONS.includes(s.position) || idx.cand[s.emp_id])
    && (!q || `${s.full_name} ${s.emp_id}`.toLowerCase().includes(q)))
    .sort((a, b) => storeLabel(a.store_code).localeCompare(storeLabel(b.store_code)) || a.full_name.localeCompare(b.full_name, 'th'));
  const per = {}; for (const s of pool) if (f.sel.has(s.emp_id)) per[s.store_code] = (per[s.store_code] || 0) + 1;
  const add = [...f.sel].filter(id => !idx.cand[id]), rem = pool.filter(s => idx.cand[s.emp_id] && !f.sel.has(s.emp_id)).map(s => s.emp_id);
  const pend = (S.data.date_changes || []).filter(d => d.status === 'pending');
  const pendHtml = pend.length ? `<div class="card" style="border-color:var(--yellow-b);background:var(--yellow)"><h3 style="margin-top:0">📅 คำขอเลื่อนวันประเมิน รออนุมัติ (${pend.length})</h3>
    <div class="tbl-wrap"><table><thead><tr><th>พนักงาน</th><th>ร้าน</th><th>วันเดิม → วันใหม่</th><th>เหตุผล</th><th>ขอโดย</th><th></th></tr></thead><tbody>
    ${pend.map(d => { const e = empById(d.emp_id) || { full_name: d.emp_id }; return `<tr><td>${esc(e.full_name)}<div class="small muted">${esc(d.emp_id)}</div></td><td>${esc(storeLabel(d.store_code))}</td>
      <td class="nowrap">${fmtDate(d.old_date)} → <b>${fmtDate(d.new_date)}</b></td><td>${esc(d.reason || '')}</td><td>${esc(d.requested_by || '')}<div class="small muted">${fmtDT(d.requested_at)}</div></td>
      <td class="nowrap"><button class="btn primary sm" data-dcok="${d.id}">อนุมัติ</button> <button class="btn sm" data-dcno="${d.id}">ไม่อนุมัติ</button></td></tr>`; }).join('')}
    </tbody></table></div></div>` : '';
  return `${pendHtml}<p class="muted small">ติ๊กเลือกพนักงานที่จะเข้าประเมิน Certify Service ใส่<b>วันที่จะประเมิน</b> แล้วกด <b>ส่งรายชื่อ Candidate</b> — Store Manager จะเห็นและประเมินได้เฉพาะคนที่เลือก แอดมินเห็นรายชื่อทันที · คนที่เริ่มประเมินแล้วเอาออกไม่ได้</p>
    <div class="row" style="margin-bottom:8px">
      <input class="i search" id="cq" placeholder="ค้นหาชื่อ / รหัสพนักงาน" value="${esc(f.q)}">
      <select class="i" id="cs" style="max-width:320px"><option value="">ทุกร้าน</option>${stores.map(s => `<option value="${esc(s.code)}" ${f.store === s.code ? 'selected' : ''}>${esc(s.store_name)} (${per[s.code] || 0})</option>`).join('')}</select>
      <label class="small row" style="gap:4px"><input type="checkbox" id="cp" ${f.allPos ? 'checked' : ''}> แสดงทุกตำแหน่ง</label>
    </div>
    <div class="tbl-wrap"><table><thead><tr><th class="c"><input type="checkbox" id="cAll" title="เลือกทั้งหมดที่แสดง"></th><th>พนักงาน</th><th>ตำแหน่ง</th><th>ร้าน</th><th class="c">อายุงาน (เดือน)</th><th>วันที่จะประเมิน</th><th>สถานะ</th></tr></thead><tbody>
    ${list.map(s => { const locked = (idx.evByEmp[s.emp_id] || []).length > 0, c = idx.cand[s.emp_id];
      return `<tr><td class="c"><input type="checkbox" data-cand="${esc(s.emp_id)}" ${f.sel.has(s.emp_id) ? 'checked' : ''} ${locked ? 'disabled title="เริ่มประเมินแล้ว"' : ''}></td>
        <td>${esc(s.full_name)}<div class="small muted">${esc(s.emp_id)}</div></td><td>${esc(s.position || '-')}</td><td>${esc(storeLabel(s.store_code))}</td>
        <td class="c">${monthsOfService(s.hire_date)}</td>
        <td class="nowrap">${c && !empStatus(s.emp_id).r1All ? `<input type="date" class="i" style="max-width:160px;padding:4px 6px" data-cdate="${esc(s.emp_id)}" value="${esc(c.planned_date || '')}" min="${ymd(new Date())}" title="เปลี่ยนวันประเมิน">` : c ? fmtDate(c.planned_date) : ''}</td>
        <td>${c ? `<span class="chip info">Candidate</span><div class="small muted">${fmtDate(c.nominated_at)} · ${esc(c.nominated_by || '')}</div>` : '<span class="chip none">-</span>'}${locked ? ' <span class="chip wait">เริ่มประเมินแล้ว</span>' : ''}</td></tr>`; }).join('') || '<tr><td colspan="7" class="center muted">ไม่พบพนักงาน</td></tr>'}
    </tbody></table></div>
    <div class="sticky-foot"><label class="small">วันที่จะประเมิน (คนที่เพิ่มใหม่)<br><input type="date" class="i" id="cDate" style="max-width:170px" value="${esc(f.date || '')}" min="${ymd(new Date())}"></label><div class="score">เพิ่ม <b>${add.length}</b> คน · เอาออก <b>${rem.length}</b> คน · Candidate ทั้งหมด <b>${f.sel.size}</b> คน</div>
      <button class="btn" id="cReset" ${add.length || rem.length ? '' : 'disabled'}>ยกเลิก</button>
      <button class="btn primary" id="cSave" ${add.length || rem.length ? '' : 'disabled'}>ส่งรายชื่อ Candidate</button></div>`;
}
function acCandidatesBind(staff) {
  const f = S.ui.cand, redraw = () => renderAC('cand');
  const keepFocus = () => { const n = document.getElementById('cq'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } };
  const cq = document.getElementById('cq'); cq.oninput = () => { f.q = cq.value; clearTimeout(cq._t); cq._t = setTimeout(() => { redraw(); keepFocus(); }, 300); };
  document.getElementById('cs').onchange = e => { f.store = e.target.value; redraw(); };
  document.getElementById('cp').onchange = e => { f.allPos = e.target.checked; redraw(); };
  $app.querySelectorAll('[data-cand]').forEach(c => c.onchange = () => { c.checked ? f.sel.add(c.dataset.cand) : f.sel.delete(c.dataset.cand); const y = window.scrollY; redraw(); window.scrollTo(0, y); });
  document.getElementById('cAll').onchange = e => { $app.querySelectorAll('[data-cand]:not([disabled])').forEach(c => e.target.checked ? f.sel.add(c.dataset.cand) : f.sel.delete(c.dataset.cand)); const y = window.scrollY; redraw(); window.scrollTo(0, y); };
  document.getElementById('cReset').onclick = () => { f.sel = null; redraw(); };
  document.getElementById('cDate').onchange = e => { f.date = e.target.value; };
  $app.querySelectorAll('[data-cdate]').forEach(inp => inp.onchange = async () => {
    const id = inp.dataset.cdate, c = idx.cand[id], e = empById(id);
    if (!inp.value) { inp.value = c.planned_date || ''; return; }
    const why = prompt(`เปลี่ยนวันประเมินของ ${e.full_name}\n${fmtDate(c.planned_date)} → ${fmtDate(inp.value)}\n\nเหตุผล (แอดมินจะได้รับแจ้ง):`, '');
    if (why === null) { inp.value = c.planned_date || ''; return; }
    try { await rpc('ac_set_candidate_date', { p_token: S.token, p_emp_ids: [id], p_date: inp.value, p_reason: why }); await loadData(); toast('เปลี่ยนวันประเมินแล้ว — แอดมินได้รับแจ้ง'); redraw(); }
    catch (x) { toast(x.message, true); inp.value = c.planned_date || ''; }
  });
  const decide = async (id, ok) => {
    const d = S.data.date_changes.find(x => x.id === +id), e = empById(d.emp_id) || { full_name: d.emp_id };
    const note = ok ? (confirm(`อนุมัติเลื่อนวันประเมินของ ${e.full_name}\n${fmtDate(d.old_date)} → ${fmtDate(d.new_date)}?\n\nแอดมินจะได้รับแจ้ง`) ? '' : null)
                    : prompt(`ไม่อนุมัติคำขอเลื่อนวันของ ${e.full_name} — เหตุผล (แจ้ง Store Manager):`, '');
    if (note === null) return;
    try { await rpc('ac_decide_date_change', { p_token: S.token, p_id: +id, p_approve: ok, p_note: note }); await loadData(); toast(ok ? 'อนุมัติแล้ว — วันประเมินเปลี่ยน แอดมินได้รับแจ้ง' : 'ไม่อนุมัติ — คงวันเดิม'); redraw(); }
    catch (x) { toast(x.message, true); }
  };
  $app.querySelectorAll('[data-dcok]').forEach(b => b.onclick = () => decide(b.dataset.dcok, true));
  $app.querySelectorAll('[data-dcno]').forEach(b => b.onclick = () => decide(b.dataset.dcno, false));
  document.getElementById('cSave').onclick = async ev => {
    const pool = staff.filter(s => s.active !== false || idx.cand[s.emp_id]);
    const add = [...f.sel].filter(id => !idx.cand[id]), rem = pool.filter(s => idx.cand[s.emp_id] && !f.sel.has(s.emp_id)).map(s => s.emp_id);
    if (add.length && !f.date) { toast('กรุณาใส่วันที่จะประเมินก่อนส่งรายชื่อ', true); document.getElementById('cDate').focus(); return; }
    if (!confirm(`ส่งรายชื่อ Candidate ให้แอดมิน?\n\nเพิ่ม ${add.length} คน${add.length ? ` (นัดประเมิน ${fmtDate(f.date)})` : ''} · เอาออก ${rem.length} คน\nStore Manager จะเห็นรายชื่อและเริ่มประเมินได้ทันที`)) return;
    ev.target.disabled = true;
    try {
      const r = await rpc('ac_set_candidates', { p_token: S.token, p_add: add, p_remove: rem, p_date: add.length ? f.date : null });
      await loadData(); f.sel = null;
      toast(`ส่งรายชื่อแล้ว — เพิ่ม ${r.added} คน · เอาออก ${r.removed} คน`); redraw();
    } catch (x) { toast(x.message, true); ev.target.disabled = false; }
  };
}

// Area Coach: บัญชี SM/ASM ในเขต + รีเซ็ตรหัส
async function acManagers() {
  const box = document.getElementById('smList'); if (!box) return;
  let list;
  try { list = await rpc('ac_list_managers', { p_token: S.token }); } catch (x) { box.textContent = x.message; return; }
  const draw = () => {
    const q = (S.ui.smq || '').trim().toLowerCase();
    const rows = list.filter(m => !q || `${m.username} ${m.full_name} ${storeLabel(m.store_code)}`.toLowerCase().includes(q));
    box.className = '';
    box.innerHTML = rows.length ? `<div class="tbl-wrap"><table><thead><tr><th>ร้าน</th><th>ชื่อ</th><th>ชื่อผู้ใช้</th><th>รหัสผ่าน</th><th></th></tr></thead><tbody>
      ${rows.map(m => `<tr><td>${esc(storeLabel(m.store_code))}</td><td>${esc(m.full_name || '')}<div class="small muted">${esc(m.position || '')}</div></td><td>${esc(m.username)}</td>
        <td>${m.must_change_pw ? '<span class="chip wait">ยังไม่ได้ตั้งรหัสเอง</span>' : '<span class="chip pass">ตั้งรหัสเองแล้ว</span>'}${m.pw_reset_at ? `<div class="small muted">รีเซ็ตล่าสุด ${fmtDT(m.pw_reset_at)} โดย ${esc(m.pw_reset_by || '')}</div>` : ''}</td>
        <td class="nowrap"><button class="btn sm" data-acreset="${esc(m.username)}">🔑 รีเซ็ตรหัส</button></td></tr>`).join('')}
      </tbody></table></div>` : `<div class="card center muted">${list.length ? 'ไม่พบบัญชีที่ค้นหา' : 'ยังไม่มีบัญชี Store Manager / ASM ในร้านที่คุณดูแล'}</div>`;
    box.querySelectorAll('[data-acreset]').forEach(b => b.onclick = async () => {
      const m = list.find(x => x.username === b.dataset.acreset);
      if (!confirm(`รีเซ็ตรหัสผ่านของ ${m.full_name} (${m.username}) กลับเป็น Welcome1?\n\nเขาจะถูกออกจากระบบทุกเครื่อง และต้องตั้งรหัสใหม่ตอนเข้าครั้งถัดไป`)) return;
      b.disabled = true;
      try { await rpc('ac_reset_password', { p_token: S.token, p_username: m.username }); toast(`รีเซ็ตแล้ว — ${m.full_name} เข้าด้วย ${m.username} / Welcome1`); acManagers(); }
      catch (x) { toast(x.message, true); b.disabled = false; }
    });
  };
  draw();
  const inp = document.getElementById('smq');
  if (inp) inp.oninput = () => { S.ui.smq = inp.value; draw(); };
}

// ---------------------------------------------------------------- วันนัดประเมิน: SM ขอเลื่อน → AC อนุมัติ → แอดมินได้รับแจ้ง
const DC_TH = { pending: ['รอ AC อนุมัติ', 'wait'], approved: ['อนุมัติแล้ว', 'pass'], rejected: ['ไม่อนุมัติ', 'fail'], cancelled: ['ยกเลิก', 'none'] };
function dateChangeHtml(id, st) {
  const c = idx.cand[id]; if (!c) return '';
  const hist = [...(idx.dc[id] || [])].reverse();
  const canReq = S.user.role === 'sm' && !st.r1All && !idx.dcPending[id];
  return `<div class="card noprint">
    <div class="row space"><b>📅 วันที่นัดประเมิน: ${fmtDate(c.planned_date)}</b>${canReq ? '<button class="btn sm" id="dcOpen">ขอเลื่อนวันประเมิน</button>' : ''}</div>
    ${idx.dcPending[id] ? `<div class="small" style="margin-top:6px">ขอเลื่อนเป็น <b>${fmtDate(idx.dcPending[id].new_date)}</b> — รอ Area Coach อนุมัติ</div>` : ''}
    <div id="dcForm" style="display:none;margin-top:10px">
      <div class="row"><label class="small">วันใหม่<br><input type="date" class="i" id="dcDate" min="${ymd(new Date())}" style="max-width:170px"></label>
        <label class="small" style="flex:1">เหตุผลที่ขอเลื่อน<br><input class="i" id="dcWhy" placeholder="เช่น ร้านขาดคน / พนักงานลา"></label>
        <button class="btn primary" id="dcSend" style="align-self:flex-end">ส่งให้ Area Coach อนุมัติ</button></div>
    </div>
    ${hist.length ? `<details style="margin-top:8px"><summary class="small">ประวัติการเปลี่ยนวัน (${hist.length})</summary><div class="tbl-wrap"><table><thead><tr><th>เมื่อ</th><th>วันเดิม → วันใหม่</th><th>เหตุผล</th><th>ขอโดย</th><th>ผล</th></tr></thead><tbody>
      ${hist.map(d => `<tr><td class="nowrap">${fmtDT(d.requested_at)}</td><td class="nowrap">${fmtDate(d.old_date)} → ${fmtDate(d.new_date)}</td><td>${esc(d.reason || '')}</td><td>${esc(d.requested_by || '')}</td>
        <td><span class="chip ${DC_TH[d.status][1]}">${DC_TH[d.status][0]}</span>${d.decided_by && d.status !== 'pending' ? `<div class="small muted">${esc(d.decided_by)} ${fmtDT(d.decided_at)}${d.decision_note ? ' · ' + esc(d.decision_note) : ''}</div>` : ''}</td></tr>`).join('')}
    </tbody></table></div></details>` : ''}
  </div>`;
}
function bindDateChange(id) {
  const open = document.getElementById('dcOpen'); if (!open) return;
  open.onclick = () => { document.getElementById('dcForm').style.display = ''; open.style.display = 'none'; document.getElementById('dcDate').focus(); };
  document.getElementById('dcSend').onclick = async ev => {
    const d = document.getElementById('dcDate').value, why = document.getElementById('dcWhy').value.trim();
    if (!d || !why) return toast('กรุณาเลือกวันใหม่และใส่เหตุผล', true);
    ev.target.disabled = true;
    try { await rpc('sm_request_date_change', { p_token: S.token, p_emp_id: id, p_new_date: d, p_reason: why }); await loadData(); toast('ส่งคำขอเลื่อนวันแล้ว — รอ Area Coach อนุมัติ'); route(true); }
    catch (x) { toast(x.message, true); ev.target.disabled = false; }
  };
}

// ---------------------------------------------------------------- Employee page
function canEval(emp, round) {
  const r = S.user.role;
  if (r === 'admin') return false;
  if (!emp.active && emp.active !== undefined) return false;
  if (!idx.cand[emp.emp_id]) return false;
  if (r === 'sm') return round === 1 && emp.store_code === S.user.store_code;
  if (r === 'ac') return round === 1 ? r1By(emp.store_code) === 'ac' : empStatus(emp.emp_id).r1All;
  return false;
}
function renderEmployee(id) {
  const emp = empById(id);
  if (!emp) { $app.innerHTML = `<div class="card center">ไม่พบพนักงาน <a href="#/">กลับหน้าแรก</a></div>`; return; }
  const st = empStatus(id), store = idx.store[emp.store_code] || {};
  const tr = idx.train[id];
  const rows = stations().map(s => {
    const m = stationMeta(s.station_no);
    const cell = rd => { const e = st.latest[rd][s.station_no]; const n = st.count[rd][s.station_no] || 0;
      return e ? `<td class="c">${e.score}</td><td class="c">${e.critical_yes}/${e.critical_total}</td><td class="c"><span class="chip ${e.passed ? 'pass' : 'fail'}">${e.passed ? 'ผ่าน' : 'ไม่ผ่าน'}</span>${n > 1 ? `<div class="small muted">ครั้งที่ ${n}</div>` : ''}</td>`
               : `<td class="c muted">-</td><td class="c muted">-</td><td class="c"><span class="chip none">ยังไม่ประเมิน</span></td>`; };
    return `<tr><td>${esc(s.name)}</td><td class="c">${m.max}</td><td class="c">${m.pass}</td>${cell(1)}${cell(2)}</tr>`;
  }).join('');
  const sum = rd => stations().reduce((a, s) => a + (st.latest[rd][s.station_no]?.score || 0), 0);
  const maxAll = stations().reduce((a, s) => a + stationMeta(s.station_no).max, 0);

  const stCards = stations().map(s => {
    const btn = rd => {
      const e = st.latest[rd][s.station_no];
      if (!canEval(emp, rd)) return '';
      if (rd === 1 && S.user.role === 'ac' && st.r1All) return '';
      const label = e ? (e.passed ? `ประเมินรอบ ${rd} ใหม่` : `ประเมินซ้ำรอบ ${rd}`) : `ประเมินรอบ ${rd}`;
      return `<a class="btn ${e && e.passed ? '' : 'primary'} sm" href="#/eval/${encodeURIComponent(id)}/${s.station_no}/${rd}">${label}</a>`;
    };
    const lab = rd => { const e = st.latest[rd][s.station_no]; return e ? `<span class="chip ${e.passed ? 'pass' : 'fail'}">R${rd} ${e.passed ? 'ผ่าน' : 'ไม่ผ่าน'} ${e.score}/${e.max_score}</span>` : `<span class="chip none">R${rd} -</span>`; };
    return `<div class="st-card"><div class="t">${esc(s.name)}</div><div class="small muted">${esc(s.subtitle || '')}</div>
      <div class="rr">${lab(1)} ${btn(1)}</div><div class="rr">${lab(2)} ${btn(2)}</div></div>`;
  }).join('');

  const hist = [...st.evs].reverse().map(e => `<tr class="click" onclick="location.hash='#/ev/${e.id}'">
    <td class="nowrap">${fmtDT(e.created_at)}</td><td>${esc(stations().find(s => s.station_no === e.station_no)?.name)}</td>
    <td class="c">${e.round}</td><td class="c">${e.attempt_no}</td><td class="c">${e.score}/${e.max_score}</td>
    <td class="c"><span class="chip ${e.passed ? 'pass' : 'fail'}">${e.passed ? 'ผ่าน' : 'ไม่ผ่าน'}</span></td><td>${esc(e.evaluator_name)}</td></tr>`).join('');

  const certText = st.r1All && st.r2All ? '<span class="result-big pass">CERTIFIED ✓</span><div>ผ่านครบ 7 Station ทั้ง 2 รอบ → เข้า TTT ที่ออฟฟิศ</div>'
    : st.r1All ? '<span class="chip wait">ผ่านรอบ 1 ครบแล้ว · รอ Area Coach ประเมินรอบ 2</span>'
    : `<span class="chip none">ยังประเมินไม่ครบ · รอบ 1 ผ่าน ${st.pass1}/${stations().length}</span>`;

  $app.innerHTML = `
  <div class="row space noprint"><a href="#/" class="btn sm">← กลับ</a><button class="btn sm" onclick="window.print()">พิมพ์ / PDF</button></div>
  <div class="card emp-hero" style="margin-top:10px">
   <div>
    <h1>${esc(emp.full_name)}</h1>
    <div class="info-grid" style="margin-top:8px">
      <div><span>รหัสพนักงาน</span>${esc(emp.emp_id)}</div>
      <div><span>ตำแหน่งปัจจุบัน</span>${esc(emp.position || '-')}</div>
      <div><span>สาขา</span>${esc(storeLabel(emp.store_code))}</div>
      <div><span>Area Coach</span>${esc(store.ac_name || '-')}</div>
      <div><span>ผู้ประเมินรอบ 1</span>${esc(r1Label(emp.store_code))}</div>
      <div><span>อายุงาน (เดือน)</span>${monthsOfService(emp.hire_date)}</div>
      <div><span>วันที่นัดประเมิน</span>${idx.cand[id] ? fmtDate(idx.cand[id].planned_date) + (idx.dcPending[id] ? ` <span class="chip wait">ขอเลื่อนเป็น ${fmtDate(idx.dcPending[id].new_date)} รอ AC อนุมัติ</span>` : '') : '-'}</div>
      <div><span>อบรม TTT</span>${tr ? `<span class="chip ${TRAIN_CHIP[tr.status]}">${TRAIN_TH[tr.status]}</span>${tr.session_date ? ' ' + fmtDate(tr.session_date) : ''}` : '-'}</div>
    </div>
    <div style="margin-top:12px">${idx.cand[id] ? certText : `<span class="chip none">ยังไม่อยู่ในรายชื่อ Candidate</span><div class="small muted" style="margin-top:4px">Area Coach ต้องเลือกเป็น Candidate ก่อน (แท็บ "เลือก Candidate") จึงเริ่มประเมินได้</div>`}</div>
   </div>
   ${(() => { const tot = stations().length * 2, done = st.pass1 + st.pass2, p = tot ? Math.round(done / tot * 100) : 0;
     return `<div class="ring-box"><div class="ring ${p === 100 ? 'done' : ''}" style="--p:${p}"><div class="v"><b>${p}%</b><span>ความคืบหน้า</span></div></div>
       <div class="small muted">ผ่านแล้ว ${done} จาก ${tot} Station<br>รอบ 1: ${st.pass1}/${stations().length} · รอบ 2: ${st.pass2}/${stations().length}</div></div>`; })()}
  </div>

  ${dateChangeHtml(id, st)}
  <h2>Station</h2>
  <div class="grid g2 noprint" style="margin-bottom:16px">${stCards}</div>

  <h2>สรุปผล Certify Service by Job Station</h2>
  <div class="tbl-wrap" style="margin-bottom:16px"><table>
    <thead><tr><th rowspan="2">Station</th><th class="c" rowspan="2">เต็ม</th><th class="c" rowspan="2">ผ่าน ≥</th><th class="c" colspan="3">รอบ 1 Store Manager</th><th class="c" colspan="3">รอบ 2 Area Coach</th></tr>
    <tr><th class="c">คะแนน</th><th class="c">★</th><th class="c">ผล</th><th class="c">คะแนน</th><th class="c">★</th><th class="c">ผล</th></tr></thead>
    <tbody>${rows}<tr><th>รวม</th><th class="c">${maxAll}</th><th></th><th class="c">${sum(1)}</th><th></th><th class="c">${st.pass1}/7 ผ่าน</th><th class="c">${sum(2)}</th><th></th><th class="c">${st.pass2}/7 ผ่าน</th></tr></tbody>
  </table></div>

  <h2>ประวัติการประเมินทั้งหมด (${st.evs.length})</h2>
  ${st.evs.length ? `<div class="tbl-wrap"><table><thead><tr><th>วันที่</th><th>Station</th><th class="c">รอบ</th><th class="c">ครั้งที่</th><th class="c">คะแนน</th><th class="c">ผล</th><th>ผู้ประเมิน</th></tr></thead><tbody>${hist}</tbody></table></div>` : '<div class="card muted center">ยังไม่มีการประเมิน</div>'}`;
  bindDateChange(id);
}

// ---------------------------------------------------------------- Evaluation form
const itemSigs = stNo => Object.fromEntries(itemsOf(stNo).map(i => [i.code, `${i.text}|${i.critical}|${i.na_allowed}`]));
// แบบฟอร์มถูกแก้หลังเริ่มกรอก → เก็บคำตอบเฉพาะข้อที่ไม่เปลี่ยน คืนจำนวนข้อที่ต้องตอบใหม่
function syncDraft(d, stNo) {
  if (d.ver === S.form.version) return 0;
  const now = itemSigs(stNo); let dropped = 0;
  for (const c of Object.keys(d.answers)) if (d.sig[c] !== now[c]) { delete d.answers[c]; dropped++; }
  d.ver = S.form.version; d.sig = now;
  return dropped;
}
function renderEvalForm(id, stNo, round) {
  const emp = empById(id), station = stations().find(s => s.station_no === stNo);
  if (!emp || !station || ![1, 2].includes(round)) { location.hash = '#/'; return; }
  if (!canEval(emp, round)) { $app.innerHTML = `<div class="card center">คุณไม่มีสิทธิ์ประเมินรอบนี้ <a href="#/emp/${encodeURIComponent(id)}">กลับ</a></div>`; return; }
  const key = `${id}|${stNo}|${round}`;
  const ans = S.draft[key] ||= { answers: {}, note: '', ver: S.form.version, sig: itemSigs(stNo) };
  const dropped = syncDraft(ans, stNo);
  const items = itemsOf(stNo), meta = stationMeta(stNo), formVer = S.form.version;
  const prev = empStatus(id).latest[round][stNo];

  const itemHtml = it => {
    const a = ans.answers[it.code];
    return `<div class="item ${a ? '' : 'todo'}" data-code="${esc(it.code)}">
      <div class="code">${esc(it.code)}</div>
      <div><div class="txt">${esc(it.text)}${it.critical ? '<span class="crit">★ Critical</span>' : ''}</div><div class="src">ที่มา: ${esc(it.source || '-')}</div></div>
      <div class="ans">
        <button type="button" class="seg y ${a === 'Y' ? 'on' : ''}" data-v="Y">Yes</button>
        <button type="button" class="seg n ${a === 'N' ? 'on' : ''}" data-v="N">No</button>
        ${it.na_allowed ? `<button type="button" class="seg na ${a === 'NA' ? 'on' : ''}" data-v="NA" title="ไม่เกี่ยวข้องกับพนักงานคนนี้ (นับเป็นผ่าน)">N/A</button>` : ''}
      </div></div>`;
  };

  $app.innerHTML = `
  <div class="row space"><a href="#/emp/${encodeURIComponent(id)}" class="btn sm">← กลับ</a><span class="chip ${round === 1 ? 'info' : 'wait'}">รอบ ${round} · ${round === 1 ? 'Store Manager' : 'Area Coach'}</span></div>
  <div class="card" style="margin-top:10px">
    <div class="small muted">แบบประเมิน Station</div>
    <h1>${esc(station.name)}</h1>
    <div class="muted small">${esc(station.subtitle || '')}</div>
    <div class="info-grid" style="margin-top:10px">
      <div><span>พนักงาน</span>${esc(emp.full_name)}</div>
      <div><span>รหัส / ตำแหน่ง</span>${esc(emp.emp_id)} · ${esc(emp.position || '-')}</div>
      <div><span>สาขา</span>${esc(storeLabel(emp.store_code))}</div>
      <div><span>ผู้ประเมิน</span>${esc(S.user.full_name || S.user.username)}</div>
    </div>
    ${prev ? `<div class="notice" style="margin-top:10px">ครั้งก่อน (${fmtDT(prev.created_at)}): ${prev.passed ? 'ผ่าน' : 'ไม่ผ่าน'} ${prev.score}/${prev.max_score} — ผลครั้งนี้จะบันทึกเป็นครั้งใหม่ ประวัติเดิมยังเก็บไว้</div>` : ''}
    <div class="small muted" style="margin-top:10px">Yes = 2 คะแนน · No = 0 · ข้อ ★ ต้อง Yes ทุกข้อ · ผ่านเมื่อ ★ ครบ และคะแนน ≥ ${meta.pass}/${meta.max} (90%)</div>
    ${dropped ? `<div class="notice" style="margin-top:10px">⚠️ แอดมินเพิ่งแก้แบบฟอร์ม Station นี้ — ข้อที่ถูกแก้ ${dropped} ข้อต้องตอบใหม่ (ข้อที่ไม่เปลี่ยนยังเก็บคำตอบไว้)</div>` : ''}
  </div>
  <div class="card" id="items">${items.map(itemHtml).join('')}</div>
  <div class="card">
    <label class="f" style="margin-top:0">ข้อสังเกต / สิ่งที่ต้อง OJT</label>
    <textarea class="i" id="note" placeholder="เช่น ต้องฝึกการแจ้งเวลารอ…">${esc(ans.note)}</textarea>
  </div>
  <div class="sticky-foot">
    <div class="progress"><i id="prog" style="width:0"></i></div>
    <div class="score" id="live"></div>
    <button class="btn primary" id="submitEv">บันทึกผลประเมิน</button>
  </div>`;

  const live = () => {
    let sc = 0, cy = 0, done = 0;
    for (const it of items) { const a = ans.answers[it.code]; if (a) done++; if (a === 'Y' || a === 'NA') sc += 2; if (it.critical && a === 'Y') cy++; }
    const full = done === items.length, pass = full && cy === meta.crit && sc >= meta.pass;
    document.getElementById('prog').style.width = (items.length ? done / items.length * 100 : 0) + '%';
    document.getElementById('live').innerHTML = `ตอบแล้ว ${done}/${items.length} · คะแนน <b>${sc}</b>/${meta.max} (ผ่าน ≥ ${meta.pass}) · <span class="star">★</span> ${cy}/${meta.crit}
      ${full ? `<span class="chip ${pass ? 'pass' : 'fail'}">${pass ? 'ผ่าน' : 'ไม่ผ่าน'}</span>` : '<span class="chip none">ยังไม่ครบ</span>'}`;
  };
  live();
  document.getElementById('items').onclick = e => {
    const b = e.target.closest('.seg'); if (!b) return;
    const row = b.closest('.item'); ans.answers[row.dataset.code] = b.dataset.v;
    row.classList.remove('todo'); row.querySelectorAll('.seg').forEach(x => x.classList.toggle('on', x === b)); live();
  };
  document.getElementById('note').oninput = e => ans.note = e.target.value;
  document.getElementById('submitEv').onclick = async ev => {
    const miss = items.filter(it => !ans.answers[it.code]);
    if (miss.length) { toast(`ยังไม่ได้ตอบข้อ ${miss.map(m => m.code).join(', ')}`, true); document.querySelector(`.item[data-code="${miss[0].code}"]`).scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (!confirm(`ยืนยันบันทึกผล ${station.name} รอบ ${round} ของ ${emp.full_name}?`)) return;
    ev.target.disabled = true;
    try {
      const r = await rpc('submit_evaluation', { p_token: S.token, p_emp_id: id, p_station: stNo, p_round: round, p_answers: ans.answers, p_note: ans.note, p_form_version: formVer });
      delete S.draft[key];
      S.data.evaluations.push(r); buildIndex();
      if (r.passed && round === 2 && empStatus(id).r2All && !idx.train[id]) S.data.training.push({ emp_id: id, status: 'waiting' }), buildIndex();
      showResult(r, emp, station);
    } catch (x) {
      if (/FORM_CHANGED/.test(x.message)) {
        try { S.form = await rpc('get_form', { p_token: S.token }); } catch (_) {}
        toast('แอดมินเพิ่งแก้แบบฟอร์ม — ตรวจข้อที่ว่างแล้วกดบันทึกอีกครั้ง', true);
        renderEvalForm(id, stNo, round); return;
      }
      toast(x.message, true); ev.target.disabled = false;
    }
  };
}
function showResult(r, emp, station) {
  const st = empStatus(emp.emp_id);
  const next = stations().find(s => s.station_no > r.station_no && !st.latest[r.round][s.station_no])
            || stations().find(s => !st.latest[r.round][s.station_no]);
  $app.innerHTML = `
  <div class="card center">
    <div class="muted">${esc(station.name)} · รอบ ${r.round} · ครั้งที่ ${r.attempt_no}</div>
    <div class="result-big ${r.passed ? 'pass' : 'fail'}">${r.passed ? 'ผ่าน ✓' : 'ไม่ผ่าน'}</div>
    <div>คะแนน ${r.score}/${r.max_score} (ต้อง ≥ ${r.pass_score}) · ★ ${r.critical_yes}/${r.critical_total}</div>
    ${r.passed ? '' : '<p class="muted">ให้ OJT Station นี้ใหม่ แล้วประเมินซ้ำได้ (ระบบเก็บผลครั้งนี้ไว้ในประวัติ)</p>'}
    ${st.r1All && st.r2All ? '<p class="result-big pass">🎉 CERTIFIED · ผ่านครบ 7 Station ทั้ง 2 รอบ</p>' : st.r1All && r.round === 1 ? '<p class="chip wait">ผ่านรอบ 1 ครบ 7 Station แล้ว → ส่งต่อ Area Coach ประเมินรอบ 2</p>' : ''}
    <div class="row" style="justify-content:center;margin-top:14px">
      ${next && canEval(emp, r.round) ? `<a class="btn primary" href="#/eval/${encodeURIComponent(emp.emp_id)}/${next.station_no}/${r.round}">ประเมินต่อ: ${esc(next.name)}</a>` : ''}
      <a class="btn" href="#/emp/${encodeURIComponent(emp.emp_id)}">ดูสรุปผลพนักงาน</a>
      <a class="btn" href="#/">หน้าแรก</a>
    </div>
  </div>`;
  window.scrollTo(0, 0);
}
function renderEvalDetail(evId) {
  const e = S.data.evaluations.find(x => x.id === evId);
  if (!e) { $app.innerHTML = `<div class="card center">ไม่พบข้อมูล <a href="#/">กลับ</a></div>`; return; }
  let form = S.form;
  if (e.form_version && e.form_version !== S.form.version) {
    form = (S.formCache ||= {})[e.form_version];
    if (!form) {
      $app.innerHTML = '<div class="center muted">กำลังโหลดแบบฟอร์มเวอร์ชันที่ใช้ประเมิน…</div>';
      rpc('get_form_version', { p_token: S.token, p_version: e.form_version })
        .then(fv => { S.formCache[e.form_version] = fv; if (location.hash === `#/ev/${evId}`) renderEvalDetail(evId); })
        .catch(x => toast(x.message, true));
      return;
    }
  }
  const station = form.stations.find(s => s.station_no === e.station_no);
  const evItems = form.items.filter(i => i.station_no === e.station_no);
  const lab = { Y: ['Yes', 'y'], N: ['No', 'n'], NA: ['N/A', 'na'] };
  $app.innerHTML = `
  <div class="row space noprint"><a href="#/emp/${encodeURIComponent(e.emp_id)}" class="btn sm">← กลับ</a><button class="btn sm" onclick="window.print()">พิมพ์ / PDF</button></div>
  <div class="card" style="margin-top:10px">
    <div class="small muted">ผลประเมิน · รอบ ${e.round} · ครั้งที่ ${e.attempt_no}</div>
    <h1>${esc(station?.name)}</h1>
    <div class="info-grid" style="margin-top:8px">
      <div><span>พนักงาน</span>${esc(e.emp_name)} (${esc(e.emp_id)})</div>
      <div><span>สาขา</span>${esc(storeLabel(e.store_code))}</div>
      <div><span>ผู้ประเมิน</span>${esc(e.evaluator_name)} · ${ROLE_TH[e.evaluator_role] || ''}</div>
      <div><span>วันที่</span>${fmtDT(e.created_at)}</div>
    </div>
    <div class="result-big ${e.passed ? 'pass' : 'fail'}">${e.passed ? 'ผ่าน' : 'ไม่ผ่าน'} · ${e.score}/${e.max_score}</div>
    <div class="small">ต้อง ≥ ${e.pass_score} · ★ ${e.critical_yes}/${e.critical_total}</div>
    ${e.form_version ? `<div class="small muted">แบบฟอร์มเวอร์ชัน ${e.form_version}${e.form_version !== S.form.version ? ' (ก่อนแอดมินแก้ไขฟอร์ม — แสดงข้อตามที่ใช้ประเมินตอนนั้น)' : ''}</div>` : ''}
  </div>
  <div class="card">${evItems.map(it => { const a = e.answers[it.code]; const l = lab[a] || ['-', '']; return `
    <div class="item"><div class="code">${esc(it.code)}</div><div><div class="txt">${esc(it.text)}${it.critical ? '<span class="crit">★</span>' : ''}</div></div>
    <div class="ans ro"><span class="seg ${l[1]} on">${l[0]}</span></div></div>`; }).join('')}</div>
  ${e.note ? `<div class="card"><b>ข้อสังเกต / สิ่งที่ต้อง OJT</b><p style="white-space:pre-wrap;margin:6px 0 0">${esc(e.note)}</p></div>` : ''}`;
}

// ---------------------------------------------------------------- Admin
function renderAdmin(tab) {
  tab = tab || 'overview';
  const tabs = [['overview', 'ภาพรวม'], ['cand', `Candidate (${(S.data.candidates || []).length})${dcUnack().length ? ` · 🔔 ${dcUnack().length}` : ''}`], ['cert', 'Certified & อบรม TTT'], ['staff', 'พนักงาน'], ['history', 'ประวัติการประเมิน'], ['form', 'แบบฟอร์ม'], ['import', 'นำเข้าข้อมูล'], ['users', 'ผู้ใช้']];
  $app.innerHTML = `<h1>แอดมิน</h1>${flowHtml(4)}
    <div class="tabs" style="margin-top:12px">${tabs.map(([k, l]) => `<a class="tab ${tab === k ? 'on' : ''}" href="#/admin/${k}">${l}</a>`).join('')}</div>
    <div id="adm"></div>`;
  const el = document.getElementById('adm');
  if (tab === 'form') S.ui.formVers = null;
  ({ cand: admCand, form: admForm, overview: admOverview, cert: admCert, staff: admStaff, history: admHistory, import: admImport, users: admUsers }[tab] || admOverview)(el);
}
const serviceStaff = () => S.data.staff.filter(s => (s.active && SERVICE_POSITIONS.includes(s.position)) || (idx.evByEmp[s.emp_id] || []).length);

function admEvaluatorNotice() {
  const fb = acFallbackStores(), asm = S.data.stores.filter(s => s.active && s.r1_by === 'asm');
  if (!fb.length && !asm.length) return '';
  return `<div class="card" style="border-color:var(--yellow-b);background:var(--yellow)">
    <h3>⚠️ แจ้งเตือนผู้ประเมินรอบ 1 (ตั้งให้อัตโนมัติแล้ว)</h3>
    ${fb.length ? `<p style="margin:4px 0"><b>${fb.length} ร้านไม่มี Store Manager และ ASM</b> → Area Coach ประเมินรอบ 1 แทน</p>
    <div class="tbl-wrap" style="margin-bottom:8px"><table><thead><tr><th>ร้าน</th><th>Area Coach (ผู้ประเมินรอบ 1 + 2)</th><th class="c">พนักงานบริการ</th></tr></thead><tbody>
    ${fb.map(s => `<tr><td>${esc(s.store_name)}</td><td>${esc(s.ac_name || '-')}</td><td class="c">${S.data.staff.filter(x => x.active && x.store_code === s.code && SERVICE_POSITIONS.includes(x.position)).length}</td></tr>`).join('')}
    </tbody></table></div>` : ''}
    ${asm.length ? `<details><summary class="small"><b>${asm.length} ร้านไม่มี Store Manager</b> → ใช้ Assistant Store Manager ประเมินรอบ 1 (กดดูรายชื่อ)</summary>
      <div class="small" style="margin-top:6px">${asm.map(s => `${esc(s.store_name)} — ${esc(s.r1_name || '')}`).join('<br>')}</div></details>` : ''}
    <div class="small muted" style="margin-top:6px">อยากให้คนอื่นประเมินแทน (เช่น Shift Manager) → แท็บ "ผู้ใช้" เพิ่มบัญชีประเภท Store Manager + รหัสร้าน</div>
  </div>`;
}

function admOverview(el) {
  const staff = serviceStaff();
  const k = { new: 0, r1: 0, r2: 0, cert: 0 }; staff.forEach(s => k[empStatus(s.emp_id).key]++);
  const trained = S.data.training.filter(t => t.status === 'trained').length;
  const acs = {};
  for (const s of S.data.stores.filter(x => x.active)) {
    const a = acs[s.ac_name || '(ไม่ระบุ AC)'] ||= { stores: 0, staff: 0, started: 0, r2: 0, cert: 0 };
    a.stores++;
  }
  for (const s of staff) {
    const st = idx.store[s.store_code]; const a = acs[st?.ac_name || '(ไม่ระบุ AC)'] ||= { stores: 0, staff: 0, started: 0, r2: 0, cert: 0 };
    const key = empStatus(s.emp_id).key; a.staff++; if (key !== 'new') a.started++; if (key === 'r2') a.r2++; if (key === 'cert') a.cert++;
  }
  el.innerHTML = `
  <div class="kpis">
    <div class="kpi"><div class="n">${S.data.stores.filter(s => s.active).length}</div><div class="l">ร้าน</div></div>
    <div class="kpi"><div class="n">${staff.length}</div><div class="l">พนักงานบริการ</div></div>
    <div class="kpi"><div class="n">${(S.data.candidates || []).length}</div><div class="l">Candidate</div></div>
    <div class="kpi"><div class="n">${k.r1}</div><div class="l">กำลังประเมินรอบ 1</div></div>
    <div class="kpi amber"><div class="n">${k.r2}</div><div class="l">รอ/อยู่ในรอบ 2</div></div>
    <div class="kpi green"><div class="n">${k.cert}</div><div class="l">Certified</div></div>
    <div class="kpi red"><div class="n">${trained}</div><div class="l">อบรม TTT แล้ว</div></div>
  </div>
  ${dcUnack().length ? `<div class="notice" style="margin-bottom:12px">🔔 มีการเปลี่ยนวันประเมิน Candidate <b>${dcUnack().length} รายการ</b> (Area Coach อนุมัติแล้ว) — <a href="#/admin/cand">ดูและกดรับทราบ</a></div>` : ''}
  ${admEvaluatorNotice()}
  <h3>แยกตาม Area Coach</h3>
  <div class="tbl-wrap"><table><thead><tr><th>Area Coach</th><th class="c">ร้าน</th><th class="c">พนักงานบริการ</th><th class="c">เริ่มประเมิน</th><th class="c">รอรอบ 2</th><th class="c">Certified</th></tr></thead>
  <tbody>${Object.entries(acs).sort().map(([n, a]) => `<tr><td>${esc(n)}</td><td class="c">${a.stores}</td><td class="c">${a.staff}</td><td class="c">${a.started}</td><td class="c">${a.r2}</td><td class="c">${a.cert}</td></tr>`).join('')}</tbody></table></div>
  ${!S.data.stores.length ? '<div class="notice" style="margin-top:12px">ยังไม่มีข้อมูล — ไปที่แท็บ "นำเข้าข้อมูล" แล้วนำเข้าไฟล์ร้าน, Area Coach และพนักงาน</div>' : ''}`;
}

function admCert(el) {
  const f = S.ui.cert ||= { status: 'all', sel: new Set() };
  const list = S.data.staff.concat(Object.keys(idx.evByEmp).filter(id => !idx.staff[id]).map(empById))
    .filter(s => { const st = empStatus(s.emp_id); return st.r1All && st.r2All; })
    .filter(s => f.status === 'all' || (idx.train[s.emp_id]?.status || 'waiting') === f.status)
    .sort((a, b) => storeLabel(a.store_code).localeCompare(storeLabel(b.store_code)));
  const certDate = id => { const evs = empStatus(id).evs.filter(e => e.round === 2 && e.passed); return evs.length ? evs[evs.length - 1].created_at : null; };
  el.innerHTML = `
  <p class="muted small">รายชื่อผู้ผ่านครบ 7 Station ทั้ง 2 รอบ — เลือกรายชื่อแล้วเปลี่ยนสถานะการเรียกอบรม TTT ที่ออฟฟิศ</p>
  <div class="tabs">${[['all', 'ทั้งหมด'], ...Object.entries(TRAIN_TH)].map(([k, l]) => `<button class="tab ${f.status === k ? 'on' : ''}" data-s="${k}">${l}</button>`).join('')}</div>
  <div class="card row">
    <select class="i" id="tStatus" style="max-width:200px">${Object.entries(TRAIN_TH).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
    <input class="i" type="date" id="tDate" style="max-width:180px" title="วันที่อบรม">
    <input class="i" id="tNote" placeholder="หมายเหตุ (เช่น รุ่น/ห้อง)" style="max-width:240px">
    <button class="btn primary" id="tApply">อัปเดตที่เลือก (<span id="selN">0</span>)</button>
    <button class="btn" id="tExport">ส่งออก Excel</button>
  </div>
  <div class="tbl-wrap"><table><thead><tr><th class="c"><input type="checkbox" id="selAll"></th><th>พนักงาน</th><th>ตำแหน่ง</th><th>สาขา</th><th>Area Coach</th><th>Certified เมื่อ</th><th>สถานะอบรม</th><th>วันที่อบรม</th><th>หมายเหตุ</th></tr></thead><tbody>
  ${list.map(s => { const t = idx.train[s.emp_id] || { status: 'waiting' }; return `<tr>
    <td class="c"><input type="checkbox" class="sel" value="${esc(s.emp_id)}" ${f.sel.has(s.emp_id) ? 'checked' : ''}></td>
    <td><a href="#/emp/${encodeURIComponent(s.emp_id)}">${esc(s.full_name)}</a><div class="small muted">${esc(s.emp_id)}</div></td>
    <td>${esc(s.position || '')}</td><td>${esc(storeLabel(s.store_code))}</td><td>${esc(idx.store[s.store_code]?.ac_name || '')}</td>
    <td class="nowrap">${fmtDate(certDate(s.emp_id))}</td>
    <td><span class="chip ${TRAIN_CHIP[t.status]}">${TRAIN_TH[t.status]}</span></td><td class="nowrap">${fmtDate(t.session_date)}</td><td>${esc(t.note || '')}</td></tr>`; }).join('') || '<tr><td colspan="9" class="center muted">ยังไม่มีผู้ผ่าน Certified</td></tr>'}
  </tbody></table></div>`;
  const upd = () => document.getElementById('selN').textContent = f.sel.size; upd();
  el.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { f.status = b.dataset.s; admCert(el); });
  el.querySelectorAll('.sel').forEach(c => c.onchange = () => { c.checked ? f.sel.add(c.value) : f.sel.delete(c.value); upd(); });
  document.getElementById('selAll').onchange = e => { el.querySelectorAll('.sel').forEach(c => { c.checked = e.target.checked; c.checked ? f.sel.add(c.value) : f.sel.delete(c.value); }); upd(); };
  document.getElementById('tApply').onclick = async () => {
    if (!f.sel.size) return toast('กรุณาเลือกรายชื่อ', true);
    try {
      await rpc('admin_set_training', { p_token: S.token, p_emp_ids: [...f.sel], p_status: val('tStatus'), p_date: val('tDate') || null, p_note: val('tNote') || null });
      f.sel.clear(); await loadData(); toast('อัปเดตแล้ว'); admCert(el);
    } catch (x) { toast(x.message, true); }
  };
  document.getElementById('tExport').onclick = () => exportXlsx('Certified_TTT', list.map(s => {
    const t = idx.train[s.emp_id] || { status: 'waiting' };
    return { 'รหัสพนักงาน': s.emp_id, 'ชื่อ-นามสกุล': s.full_name, 'ตำแหน่ง': s.position, 'สาขา': storeLabel(s.store_code), 'Area Coach': idx.store[s.store_code]?.ac_name || '',
      'Certified เมื่อ': ymd(certDate(s.emp_id)), 'สถานะอบรม': TRAIN_TH[t.status], 'วันที่อบรม': t.session_date || '', 'หมายเหตุ': t.note || '' };
  }));
}

function dcUnack() { return (S.data.date_changes || []).filter(d => d.status === 'approved' && !d.admin_ack_at); }
function admCand(el) {
  const f = S.ui.acand ||= { ac: '', q: '' };
  const acs = [...new Set(S.data.stores.map(s => s.ac_name).filter(Boolean))].sort();
  const draw = () => {
    const q = f.q.trim().toLowerCase();
    const list = (S.data.candidates || []).map(c => ({ c, s: empById(c.emp_id) || { emp_id: c.emp_id, full_name: c.emp_id, store_code: c.store_code } }))
      .filter(({ s }) => (!f.ac || idx.store[s.store_code]?.ac_name === f.ac) && (!q || `${s.full_name} ${s.emp_id} ${storeLabel(s.store_code)}`.toLowerCase().includes(q)))
      .sort((a, b) => new Date(b.c.nominated_at) - new Date(a.c.nominated_at));
    const un = dcUnack(), pend = (S.data.date_changes || []).filter(d => d.status === 'pending');
    el.innerHTML = `${un.length ? `<div class="card" style="border-color:var(--yellow-b);background:var(--yellow)"><div class="row space"><h3 style="margin:0">🔔 แจ้งเปลี่ยนวันประเมิน (${un.length})</h3><button class="btn primary sm" id="dcAck">รับทราบทั้งหมด</button></div>
      <div class="tbl-wrap" style="margin-top:8px"><table><thead><tr><th>พนักงาน</th><th>ร้าน</th><th>วันเดิม → วันใหม่</th><th>เหตุผล</th><th>ขอโดย</th><th>อนุมัติโดย</th></tr></thead><tbody>
      ${un.map(d => { const e = empById(d.emp_id) || { full_name: d.emp_id }; return `<tr><td>${esc(e.full_name)}<div class="small muted">${esc(d.emp_id)}</div></td><td>${esc(storeLabel(d.store_code))}</td>
        <td class="nowrap">${fmtDate(d.old_date)} → <b>${fmtDate(d.new_date)}</b></td><td>${esc(d.reason || '')}</td><td>${esc(d.requested_by || '')}</td><td>${esc(d.decided_by || '')}<div class="small muted">${fmtDT(d.decided_at)}</div></td></tr>`; }).join('')}
      </tbody></table></div></div>` : ''}
    ${pend.length ? `<p class="small">⏳ คำขอเลื่อนวันที่รอ Area Coach อนุมัติ: <b>${pend.length}</b> รายการ</p>` : ''}
    <p class="muted small">รายชื่อที่ Area Coach ส่งเข้าประเมิน Certify Service (เรียงจากส่งล่าสุด)</p>
    <div class="row" style="margin-bottom:8px">
      <input class="i search" id="aq" placeholder="ค้นหาชื่อ / รหัส / ร้าน" value="${esc(f.q)}">
      <select class="i" id="aa" style="max-width:260px"><option value="">ทุก Area Coach</option>${acs.map(a => `<option ${f.ac === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select>
      <button class="btn" id="ax">ส่งออก Excel (${list.length})</button>
    </div>
    <div class="tbl-wrap"><table><thead><tr><th>ส่งเมื่อ</th><th>พนักงาน</th><th>ตำแหน่ง</th><th>ร้าน</th><th>Area Coach</th><th>ส่งโดย</th><th>วันที่จะประเมิน</th><th>สถานะประเมิน</th></tr></thead><tbody>
    ${list.slice(0, 500).map(({ c, s }) => `<tr class="click" onclick="location.hash='#/emp/${encodeURIComponent(s.emp_id)}'"><td class="nowrap">${fmtDT(c.nominated_at)}</td>
      <td>${esc(s.full_name)}<div class="small muted">${esc(s.emp_id)}</div></td><td>${esc(s.position || '-')}</td><td>${esc(storeLabel(s.store_code))}</td>
      <td>${esc(idx.store[s.store_code]?.ac_name || '-')}</td><td>${esc(c.nominated_by || '')}</td><td class="nowrap">${fmtDate(c.planned_date)}${idx.dcPending[s.emp_id] ? `<div class="small"><span class="chip wait">ขอเลื่อน → ${fmtDate(idx.dcPending[s.emp_id].new_date)}</span></div>` : ''}</td><td><span class="chip ${empStatus(s.emp_id).chip}">${esc(empStatus(s.emp_id).stage)}</span></td></tr>`).join('') || '<tr><td colspan="8" class="center muted">ยังไม่มี Area Coach ส่งรายชื่อ Candidate</td></tr>'}
    </tbody></table></div>`;
    const aq = document.getElementById('aq'); aq.oninput = () => { f.q = aq.value; clearTimeout(aq._t); aq._t = setTimeout(() => { draw(); const n = document.getElementById('aq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 300); };
    document.getElementById('aa').onchange = e => { f.ac = e.target.value; draw(); };
    document.getElementById('ax').onclick = () => exportXlsx('Candidates', list.map(({ c, s }) => ({ 'ส่งเมื่อ': fmtDT(c.nominated_at), 'รหัสพนักงาน': s.emp_id, 'ชื่อ-นามสกุล': s.full_name,
      'ตำแหน่ง': s.position || '', 'สาขา': storeLabel(s.store_code), 'Area Coach': idx.store[s.store_code]?.ac_name || '', 'ส่งโดย': c.nominated_by || '', 'วันที่จะประเมิน': c.planned_date || '', 'สถานะประเมิน': empStatus(s.emp_id).stage })));
    const ack = document.getElementById('dcAck');
    if (ack) ack.onclick = async () => { ack.disabled = true; try { await rpc('admin_ack_date_changes', { p_token: S.token, p_ids: un.map(d => d.id) }); await loadData(); toast('รับทราบแล้ว'); renderAdmin('cand'); } catch (x) { toast(x.message, true); ack.disabled = false; } };
  };
  draw();
}

function admStaff(el) {
  const stores = [...S.data.stores].filter(s => s.active).sort((a, b) => a.store_name.localeCompare(b.store_name));
  const draw = () => {
    el.innerHTML = filterBar('adm', { stores }) + `<div class="row" style="margin-bottom:8px"><button class="btn sm" id="exSum">ส่งออกสรุปรายคน (Excel)</button></div><div id="lst"></div>`;
    const list = applyFilter(S.data.staff, 'adm');
    document.getElementById('lst').innerHTML = (list.length > 300 ? `<p class="small muted">แสดง 300 จาก ${list.length} คน — ใช้ตัวกรองเพื่อค้นหา</p>` : '') + empListHtml(list.slice(0, 300), true);
    bindFilters(draw);
    document.getElementById('exSum').onclick = () => exportXlsx('Summary_by_employee', list.map(s => {
      const st = empStatus(s.emp_id); const o = { 'รหัสพนักงาน': s.emp_id, 'ชื่อ-นามสกุล': s.full_name, 'ตำแหน่ง': s.position, 'สาขา': storeLabel(s.store_code), 'Area Coach': idx.store[s.store_code]?.ac_name || '', 'สถานะ': st.stage };
      for (const x of stations()) { const a = st.latest[1][x.station_no], b = st.latest[2][x.station_no];
        o[`S${x.station_no} R1`] = a ? `${a.passed ? 'ผ่าน' : 'ไม่ผ่าน'} ${a.score}` : ''; o[`S${x.station_no} R2`] = b ? `${b.passed ? 'ผ่าน' : 'ไม่ผ่าน'} ${b.score}` : ''; }
      return o;
    }));
  };
  draw();
}

function admHistory(el) {
  const f = S.ui.hist ||= { round: '', station: '', result: '', q: '' };
  const draw = () => {
    const q = f.q.trim().toLowerCase();
    const list = [...S.data.evaluations].reverse().filter(e =>
      (!f.round || e.round === +f.round) && (!f.station || e.station_no === +f.station) &&
      (!f.result || String(e.passed) === f.result) &&
      (!q || `${e.emp_name} ${e.emp_id} ${storeLabel(e.store_code)} ${e.evaluator_name}`.toLowerCase().includes(q)));
    el.innerHTML = `
    <div class="row" style="margin-bottom:10px">
      <input class="i search" id="hq" placeholder="ค้นหา ชื่อ / รหัส / สาขา / ผู้ประเมิน" value="${esc(f.q)}">
      <select class="i" id="hr" style="max-width:130px"><option value="">ทุกรอบ</option><option value="1">รอบ 1</option><option value="2">รอบ 2</option></select>
      <select class="i" id="hs" style="max-width:200px"><option value="">ทุก Station</option>${stations().map(s => `<option value="${s.station_no}">${esc(s.name)}</option>`).join('')}</select>
      <select class="i" id="hp" style="max-width:130px"><option value="">ทุกผล</option><option value="true">ผ่าน</option><option value="false">ไม่ผ่าน</option></select>
      <button class="btn" id="hx">ส่งออก Excel (${list.length})</button>
    </div>
    <div class="tbl-wrap"><table><thead><tr><th>วันที่</th><th>พนักงาน</th><th>สาขา</th><th>Station</th><th class="c">รอบ</th><th class="c">ครั้งที่</th><th class="c">คะแนน</th><th class="c">ผล</th><th>ผู้ประเมิน</th></tr></thead><tbody>
    ${list.slice(0, 500).map(e => `<tr class="click" onclick="location.hash='#/ev/${e.id}'"><td class="nowrap">${fmtDT(e.created_at)}</td><td>${esc(e.emp_name)}<div class="small muted">${esc(e.emp_id)}</div></td><td>${esc(storeLabel(e.store_code))}</td>
      <td>${esc(stations().find(s => s.station_no === e.station_no)?.name)}</td><td class="c">${e.round}</td><td class="c">${e.attempt_no}</td><td class="c">${e.score}/${e.max_score}</td>
      <td class="c"><span class="chip ${e.passed ? 'pass' : 'fail'}">${e.passed ? 'ผ่าน' : 'ไม่ผ่าน'}</span></td><td>${esc(e.evaluator_name)}</td></tr>`).join('') || '<tr><td colspan="9" class="center muted">ไม่มีข้อมูล</td></tr>'}
    </tbody></table></div>${list.length > 500 ? `<p class="small muted">แสดง 500 จาก ${list.length} รายการ (ส่งออก Excel เพื่อดูทั้งหมด)</p>` : ''}`;
    document.getElementById('hr').value = f.round; document.getElementById('hs').value = f.station; document.getElementById('hp').value = f.result;
    ['hr', 'hs', 'hp'].forEach((id, i) => document.getElementById(id).onchange = e => { f[['round', 'station', 'result'][i]] = e.target.value; draw(); });
    const hq = document.getElementById('hq'); hq.oninput = () => { f.q = hq.value; clearTimeout(hq._t); hq._t = setTimeout(() => { draw(); const n = document.getElementById('hq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 300); };
    document.getElementById('hx').onclick = () => exportXlsx('Evaluation_history', list.map(e => {
      const o = { 'วันที่': fmtDT(e.created_at), 'รหัสพนักงาน': e.emp_id, 'ชื่อ': e.emp_name, 'ตำแหน่ง': e.emp_position, 'สาขา': storeLabel(e.store_code), 'Area Coach': idx.store[e.store_code]?.ac_name || '',
        'Station': stations().find(s => s.station_no === e.station_no)?.name, 'รอบ': e.round, 'ครั้งที่': e.attempt_no, 'คะแนน': e.score, 'เต็ม': e.max_score, 'เกณฑ์': e.pass_score,
        '★ Yes': `${e.critical_yes}/${e.critical_total}`, 'ผล': e.passed ? 'ผ่าน' : 'ไม่ผ่าน', 'ผู้ประเมิน': e.evaluator_name, 'ข้อสังเกต': e.note || '', 'แบบฟอร์มเวอร์ชัน': e.form_version || '' };
      for (const [k, v] of Object.entries(e.answers)) o['ข้อ ' + k] = v;
      return o;
    }));
  };
  draw();
}

function exportXlsx(name, rows) {
  if (!rows.length) return toast('ไม่มีข้อมูลให้ส่งออก', true);
  const ws = XLSX.utils.json_to_sheet(rows), wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Data');
  XLSX.writeFile(wb, `${name}_${ymd(new Date())}.xlsx`);
}

// ---------------------------------------------------------------- Admin: form editor
function admForm(el) {
  const f = S.ui.form ||= { st: 1, draft: null, dirty: false, base: 0 };
  const load = () => {
    const s = stations().find(x => x.station_no === f.st) || stations()[0]; f.st = s.station_no;
    f.draft = { name: s.name, subtitle: s.subtitle || '',
      items: itemsOf(s.station_no).map(i => ({ text: i.text, source: i.source || '', critical: !!i.critical, na_allowed: !!i.na_allowed })) };
    f.dirty = false; f.base = S.form.version;
  };
  if (!f.draft || (!f.dirty && f.base !== S.form.version)) load();
  const d = f.draft;
  const sum = () => { const max = d.items.length * 2; return `${d.items.length} ข้อ · เต็ม ${max} · ผ่าน ≥ ${Math.ceil(max * 0.9)} (90%) · ★ ${d.items.filter(i => i.critical).length} ข้อ`; };
  const row = (it, i) => `
    <div class="fe-item" data-i="${i}">
      <div class="fe-head"><b>ข้อ ${f.st}.${i + 1}</b>
        <label class="small"><input type="checkbox" data-k="critical" ${it.critical ? 'checked' : ''}> ★ Critical (ต้อง Yes)</label>
        <label class="small ${it.critical ? 'muted' : ''}"><input type="checkbox" data-k="na_allowed" ${it.na_allowed ? 'checked' : ''} ${it.critical ? 'disabled' : ''}> เลือก N/A ได้</label>
        <span class="fe-btns"><button class="btn sm" data-act="up" ${i ? '' : 'disabled'} title="เลื่อนขึ้น">↑</button><button class="btn sm" data-act="down" ${i < d.items.length - 1 ? '' : 'disabled'} title="เลื่อนลง">↓</button><button class="btn sm" data-act="del">ลบ</button></span>
      </div>
      <textarea class="i" data-k="text" rows="2" placeholder="ข้อความที่ใช้ประเมิน">${esc(it.text)}</textarea>
      <input class="i" data-k="source" placeholder="ที่มา เช่น SOO, GEL (ไม่ใส่ก็ได้)" value="${esc(it.source)}">
    </div>`;
  el.innerHTML = `
  <div class="notice">แก้แล้ว<b>มีผลกับการประเมินครั้งถัดไปทันที</b> · ผลที่ประเมินไปแล้วไม่เปลี่ยน และเปิดดูตามแบบฟอร์มเดิมได้ · เลขข้อเรียงใหม่ให้อัตโนมัติ · ตอนนี้ใช้แบบฟอร์มเวอร์ชัน ${S.form.version}</div>
  <div class="tabs" style="margin-top:12px">${stations().map(s => `<button class="tab ${s.station_no === f.st ? 'on' : ''}" data-st="${s.station_no}">${esc(s.name)}</button>`).join('')}</div>
  <div class="card"><div class="grid g2">
    <div><label class="f" style="margin-top:0">ชื่อ Station</label><input class="i" id="feName" value="${esc(d.name)}"></div>
    <div><label class="f" style="margin-top:0">คำอธิบายใต้ชื่อ</label><input class="i" id="feSub" value="${esc(d.subtitle)}"></div>
  </div></div>
  <div class="card" id="feItems">${d.items.map(row).join('')}<button class="btn" id="feAdd" style="margin-top:12px">+ เพิ่มข้อ</button></div>
  <div class="sticky-foot">
    <div class="score"><span id="feSum">${sum()}</span> <span class="chip wait ${f.dirty ? '' : 'hidden'}" id="feDirty">ยังไม่บันทึก</span></div>
    <div class="row"><button class="btn" id="feReset" ${f.dirty ? '' : 'disabled'}>ยกเลิกการแก้ไข</button><button class="btn primary" id="feSave" ${f.dirty ? '' : 'disabled'}>บันทึก Station นี้</button></div>
  </div>
  <h3 style="margin-top:20px">ประวัติการแก้ไขแบบฟอร์ม</h3>
  <div id="feVers" class="muted small">กำลังโหลด…</div>`;

  const redraw = () => admForm(el);
  const dirty = () => { f.dirty = true; ['feReset', 'feSave'].forEach(id => document.getElementById(id).disabled = false); document.getElementById('feDirty').classList.remove('hidden'); };
  el.querySelectorAll('[data-st]').forEach(b => b.onclick = () => {
    if (+b.dataset.st === f.st) return;
    if (f.dirty && !confirm('มีการแก้ไข Station นี้ที่ยังไม่บันทึก — ทิ้งการแก้ไข?')) return;
    f.st = +b.dataset.st; f.draft = null; redraw();
  });
  document.getElementById('feName').oninput = e => { d.name = e.target.value; dirty(); };
  document.getElementById('feSub').oninput = e => { d.subtitle = e.target.value; dirty(); };
  const box = document.getElementById('feItems');
  box.oninput = e => { const k = e.target.dataset.k; if (k !== 'text' && k !== 'source') return; d.items[+e.target.closest('.fe-item').dataset.i][k] = e.target.value; dirty(); };
  box.onchange = e => {
    const k = e.target.dataset.k; if (k !== 'critical' && k !== 'na_allowed') return;
    const it = d.items[+e.target.closest('.fe-item').dataset.i]; it[k] = e.target.checked;
    if (k === 'critical' && it.critical) it.na_allowed = false;
    f.dirty = true; redraw();
  };
  box.onclick = e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const i = +b.closest('.fe-item').dataset.i, act = b.dataset.act;
    if (act === 'del') {
      if (d.items.length === 1) return toast('แต่ละ Station ต้องมีอย่างน้อย 1 ข้อ', true);
      if (d.items[i].text.trim() && !confirm(`ลบข้อ ${f.st}.${i + 1}?\n"${d.items[i].text}"`)) return;
      d.items.splice(i, 1);
    } else { const j = act === 'up' ? i - 1 : i + 1; [d.items[i], d.items[j]] = [d.items[j], d.items[i]]; }
    f.dirty = true; redraw();
  };
  document.getElementById('feAdd').onclick = () => {
    d.items.push({ text: '', source: '', critical: false, na_allowed: false }); f.dirty = true; redraw();
    const t = [...el.querySelectorAll('.fe-item textarea')].pop(); t.focus(); t.scrollIntoView({ block: 'center' });
  };
  document.getElementById('feReset').onclick = () => { if (confirm('ยกเลิกการแก้ไขทั้งหมดของ Station นี้?')) { load(); redraw(); } };
  document.getElementById('feSave').onclick = async e => {
    const empty = d.items.findIndex(it => !it.text.trim());
    if (!d.name.trim()) return toast('กรุณาใส่ชื่อ Station', true);
    if (empty >= 0) { toast(`ข้อ ${f.st}.${empty + 1} ยังไม่มีข้อความ`, true); el.querySelectorAll('.fe-item textarea')[empty].focus(); return; }
    if (!confirm(`บันทึก ${d.name}\n${sum()}\n\nมีผลกับการประเมินครั้งถัดไปทันที ผลที่ประเมินไปแล้วไม่เปลี่ยน`)) return;
    e.target.disabled = true;
    try {
      S.form = await rpc('admin_save_station', { p_token: S.token, p_station: f.st, p_name: d.name, p_subtitle: d.subtitle, p_items: d.items, p_base_version: f.base });
      f.draft = null; S.ui.formVers = null; toast(`บันทึกแล้ว — แบบฟอร์มเวอร์ชัน ${S.form.version}`); redraw();
    } catch (x) { toast(x.message, true); e.target.disabled = false; }
  };

  const drawVers = vers => {
    const vb = document.getElementById('feVers'); if (!vb) return;
    vb.className = '';
    vb.innerHTML = `<div class="tbl-wrap"><table><thead><tr><th class="c">เวอร์ชัน</th><th>วันที่</th><th>โดย</th><th>รายการ</th><th class="c">ข้อ</th><th class="c">ผลประเมินที่ใช้</th><th></th></tr></thead><tbody>
      ${vers.map(v => `<tr><td class="c">${v.version}</td><td class="nowrap">${fmtDT(v.created_at)}</td><td>${esc(v.created_by || '')}</td><td>${esc(v.note || '')}</td><td class="c">${v.items}</td><td class="c">${v.evaluations}</td>
        <td class="nowrap">${v.version === S.form.version ? '<span class="chip pass">ใช้อยู่</span>' : `<button class="btn sm" data-restore="${v.version}">ย้อนกลับเป็นเวอร์ชันนี้</button>`}</td></tr>`).join('')}
    </tbody></table></div>`;
    vb.querySelectorAll('[data-restore]').forEach(b => b.onclick = async () => {
      const v = +b.dataset.restore;
      if (!confirm(`ย้อนแบบฟอร์มทั้ง 7 Station กลับเป็นเวอร์ชัน ${v}?\n\nระบบบันทึกเป็นเวอร์ชันใหม่ ประวัติเดิมไม่หาย${f.dirty ? '\nการแก้ไขที่ยังไม่บันทึกจะหายไป' : ''}`)) return;
      try {
        S.form = await rpc('admin_restore_form', { p_token: S.token, p_version: v, p_base_version: S.form.version });
        f.draft = null; S.ui.formVers = null; toast(`ย้อนกลับแล้ว — แบบฟอร์มเวอร์ชัน ${S.form.version}`); redraw();
      } catch (x) { toast(x.message, true); }
    });
  };
  if (S.ui.formVers) drawVers(S.ui.formVers);
  else rpc('admin_form_versions', { p_token: S.token }).then(v => { S.ui.formVers = v; drawVers(v); }).catch(x => { const vb = document.getElementById('feVers'); if (vb) vb.textContent = x.message; });
}

// ---------------------------------------------------------------- Admin: import
function admImport(el) {
  el.innerHTML = `
  <div class="notice" style="margin-bottom:14px">ลำดับแนะนำ: ① ไฟล์ร้าน (Organization Operations) → ② ไฟล์ Area Coach (Operations Bonchon) → ③ ไฟล์พนักงาน (BC Staff Active) · อัปเดตได้ทุกเดือน ข้อมูลการประเมินเดิมไม่หาย</div>
  ${impCard('org', '① ร้าน — Organization Operations (อัปเดตทุกเดือน)', 'ไฟล์ เช่น "12. 2026 Organization Operations_1Dec2026.xlsx" ระบบจะหาชีทที่มีคอลัมน์ Code / STORE / AC / e-mail AC เอง (ไฟล์ใหญ่อาจใช้เวลา 10–30 วินาที)')}
  ${impCard('ac', '② Area Coach — Operations Bonchon', 'ไฟล์รายชื่อ Area Coach (คอลัมน์ Employee ID, Worker, Email - Primary Work, Business Title) · ใช้อีเมลจับคู่กับคอลัมน์ "e-mail AC" ของร้าน · เข้าระบบด้วย รหัสพนักงาน / รหัสผ่าน = รหัสพนักงาน')}
  ${impCard('staff', '③ พนักงาน — BC Staff Active', 'ไฟล์ "BC Staff Active as of ….xlsx" · สร้างบัญชี Store Manager อัตโนมัติ (ร้านที่ไม่มี Store Manager ใช้ Assistant Store Manager แทน) · เข้าระบบด้วย รหัสพนักงาน / รหัสผ่าน Welcome1 · ระบบส่งขึ้นเฉพาะ ชื่อ/รหัส/ตำแหน่ง/สาขา/วันเริ่มงาน')}`;
  for (const k of ['org', 'ac', 'staff']) document.getElementById('file_' + k).onchange = e => handleFile(k, e.target.files[0]);
}
function impCard(k, title, desc) {
  return `<div class="card"><h3>${title}</h3><p class="small muted" style="margin-top:0">${desc}</p>
    <input type="file" id="file_${k}" accept=".xlsx,.xls,.csv"><div id="prev_${k}" style="margin-top:10px"></div></div>`;
}
const norm = v => String(v ?? '').replace(/\s+/g, ' ').trim();
function findHeader(rows, must) {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const r = (rows[i] || []).map(x => norm(x).toLowerCase());
    if (must.every(m => r.includes(m.toLowerCase()))) {
      const col = name => r.indexOf(name.toLowerCase());
      return { i, col };
    }
  }
  return null;
}
async function readWorkbook(file, pickSheet) {
  const buf = await file.arrayBuffer();
  const names = XLSX.read(buf, { type: 'array', bookSheets: true }).SheetNames;
  const order = pickSheet ? [...names].sort((a, b) => pickSheet(b) - pickSheet(a)) : names;
  return { buf, order };
}
async function handleFile(kind, file) {
  const box = document.getElementById('prev_' + kind);
  if (!file) return;
  box.innerHTML = '<span class="muted">กำลังอ่านไฟล์…</span>';
  await new Promise(r => setTimeout(r, 30));
  try {
    let rows = [], cols, preview;
    if (kind === 'org') {
      const { buf, order } = await readWorkbook(file, n => /data/i.test(n) ? 1 : 0);
      for (const sn of order) {
        const ws = XLSX.read(buf, { type: 'array', sheets: sn, cellDates: true }).Sheets[sn];
        const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
        const h = findHeader(aoa, ['Code', 'STORE', 'AC']);
        if (!h) continue;
        const c = { code: h.col('code'), oracle: h.col('oracle code'), store: h.col('store'), type: h.col('type'), eqfr: h.col('eq/fr'), ac: h.col('ac'), om: h.col('om'),
          region: h.col('region'), zone: h.col('zone'), prov: h.col('province'), th: h.col('name-thai'), acmail: h.col('e-mail ac') };
        for (const r of aoa.slice(h.i + 1)) {
          const code = norm(r[c.code]), store = norm(r[c.store]);
          if (!/^\d+$/.test(code) || !store) continue;
          rows.push({ code, oracle_code: norm(r[c.oracle]), store_name: store, store_type: norm(r[c.type]), eq_fr: norm(r[c.eqfr]), ac_name: norm(r[c.ac]),
            om_name: norm(r[c.om]), region: norm(r[c.region]), zone: norm(r[c.zone]), province: norm(r[c.prov]), name_th: norm(r[c.th]), ac_email: norm(r[c.acmail]).toLowerCase() });
        }
        if (rows.length) break;
      }
      cols = ['code', 'store_name', 'ac_name', 'ac_email', 'region'];
      preview = 'ร้าน';
    } else {
      const { buf, order } = await readWorkbook(file);
      const ws = XLSX.read(buf, { type: 'array', sheets: order[0], cellDates: true }).Sheets[order[0]];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
      if (kind === 'ac') {
        const h = findHeader(aoa, ['Employee ID', 'Worker']);
        if (!h) throw new Error('ไม่พบหัวคอลัมน์ "Employee ID" และ "Worker"');
        const mail = h.col('email - primary work'), title = h.col('business title');
        for (const r of aoa.slice(h.i + 1)) {
          const id = norm(r[h.col('employee id')]); if (!id) continue;
          rows.push({ emp_id: id, full_name: norm(r[h.col('worker')]), email: norm(r[mail]).toLowerCase(), title: norm(r[title]) });
        }
        cols = ['emp_id', 'full_name', 'email', 'title']; preview = 'Area Coach';
      } else {
        const h = findHeader(aoa, ['Employee ID', 'Worker', 'Position Title', 'Location']);
        if (!h) throw new Error('ไม่พบหัวคอลัมน์ "Worker", "Employee ID", "Position Title", "Location"');
        const hire = h.col('hire date');
        for (const r of aoa.slice(h.i + 1)) {
          const id = norm(r[h.col('employee id')]); if (!id) continue;
          rows.push({ emp_id: id, full_name: norm(r[h.col('worker')]), position: norm(r[h.col('position title')]), location: norm(r[h.col('location')]), hire_date: ymd(r[hire]) || null });
        }
        cols = ['emp_id', 'full_name', 'position', 'location']; preview = 'พนักงาน';
      }
    }
    if (!rows.length) throw new Error('ไม่พบข้อมูลในไฟล์ — ตรวจสอบว่าเลือกไฟล์ถูกช่อง');
    let extra = '';
    if (kind === 'staff') {
      const pos = {}; rows.forEach(r => pos[r.position] = (pos[r.position] || 0) + 1);
      extra = `<div class="small muted">ตำแหน่ง: ${Object.entries(pos).sort((a, b) => b[1] - a[1]).map(([p, n]) => `${esc(p)} ${n}`).join(' · ')}</div>`;
    }
    if (kind === 'org') { const noMail = rows.filter(r => !r.ac_email).length; if (noMail) extra = `<div class="small" style="color:var(--wait)">มี ${noMail} ร้านที่ไม่มีอีเมล AC (AC จะมองไม่เห็นร้านนั้น)</div>`; }
    box.innerHTML = `<div><b>พบ${preview} ${rows.length} รายการ</b></div>${extra}
      <div class="tbl-wrap" style="margin:8px 0;max-height:220px"><table><thead><tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead>
      <tbody>${rows.slice(0, 8).map(r => `<tr>${cols.map(c => `<td>${esc(r[c])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <button class="btn primary" id="go_${kind}">ยืนยันนำเข้า ${rows.length} รายการ</button>`;
    document.getElementById('go_' + kind).onclick = async e => {
      e.target.disabled = true; e.target.textContent = 'กำลังบันทึก…';
      try {
        const fn = { org: 'admin_import_stores', ac: 'admin_import_ac', staff: 'admin_import_staff' }[kind];
        const r = await rpc(fn, { p_token: S.token, p_rows: rows });
        const msg = kind === 'org' ? `บันทึกร้าน ${r.stores} ร้าน · ปิด/ไม่อยู่ในไฟล์ ${r.closed} ร้าน`
          : kind === 'ac' ? `Area Coach ใหม่ ${r.new_users} คน · อัปเดต ${r.updated_users} คน`
          : `พนักงาน ${r.staff} คน · ไม่อยู่ในไฟล์แล้ว ${r.left} คน · บัญชี Store Manager ใหม่ ${r.new_managers} · อัปเดต ${r.updated_managers} · ปิด ${r.disabled_managers}`;
        box.innerHTML = `<div class="notice">✔ ${msg}</div>` + (kind === 'staff' ? `
          ${(r.ac_stores || []).length ? `<div class="notice" style="margin-top:8px">⚠️ <b>${r.ac_stores.length} ร้านไม่มี Store Manager และ ASM</b> → ให้ Area Coach ประเมินรอบ 1 อัตโนมัติ:<br>${r.ac_stores.map(esc).join('<br>')}</div>` : ''}
          ${(r.asm_stores || []).length ? `<div class="small muted" style="margin-top:8px">${r.asm_stores.length} ร้านไม่มี Store Manager → ใช้ Assistant Store Manager ประเมินรอบ 1: ${r.asm_stores.map(esc).join(', ')}</div>` : ''}` : '');
        await loadData();
      } catch (x) { toast(x.message, true); e.target.disabled = false; e.target.textContent = 'ลองอีกครั้ง'; }
    };
  } catch (x) { box.innerHTML = `<div class="err">${esc(x.message)}</div>`; }
}

// ---------------------------------------------------------------- Admin: users
async function admUsers(el) {
  el.innerHTML = '<div class="muted">กำลังโหลด…</div>';
  let users;
  try { users = await rpc('admin_list_users', { p_token: S.token }); } catch (x) { el.innerHTML = `<div class="err">${esc(x.message)}</div>`; return; }
  const f = S.ui.users ||= { q: '', role: '' };
  const draw = () => {
    const q = f.q.toLowerCase();
    const list = users.filter(u => (!f.role || u.role === f.role) && (!q || `${u.username} ${u.full_name} ${u.email} ${u.store_code}`.toLowerCase().includes(q)));
    el.innerHTML = `
    <div class="card"><h3>เพิ่ม / แก้ไขผู้ใช้</h3>
      <div class="grid g2">
        <div><label class="f">ชื่อผู้ใช้ (รหัสพนักงาน)</label><input class="i" id="uU"></div>
        <div><label class="f">ประเภท</label><select class="i" id="uR"><option value="sm">Store Manager</option><option value="ac">Area Coach</option><option value="admin">แอดมิน</option></select></div>
        <div><label class="f">ชื่อ-นามสกุล</label><input class="i" id="uN"></div>
        <div><label class="f">อีเมล (AC ต้องตรงกับ e-mail AC ของร้าน)</label><input class="i" id="uE"></div>
        <div><label class="f">รหัสร้าน (Store Manager เช่น 52002)</label><input class="i" id="uS"></div>
        <div><label class="f">สถานะ</label><select class="i" id="uA"><option value="true">ใช้งาน</option><option value="false">ปิดใช้งาน</option></select></div>
      </div>
      <div class="row" style="margin-top:12px"><button class="btn primary" id="uSave">บันทึก</button><span class="small muted">ผู้ใช้ใหม่: รหัสผ่านเริ่มต้น AC = รหัสพนักงาน · Store Manager/แอดมิน = Welcome1</span></div>
    </div>
    <div class="row" style="margin-bottom:8px">
      <input class="i search" id="uq" placeholder="ค้นหา" value="${esc(f.q)}">
      <select class="i" id="ur" style="max-width:180px"><option value="">ทุกประเภท</option><option value="admin">แอดมิน</option><option value="ac">Area Coach</option><option value="sm">Store Manager</option></select>
    </div>
    <div class="tbl-wrap"><table><thead><tr><th>ชื่อผู้ใช้</th><th>ชื่อ</th><th>ประเภท</th><th>ร้าน/อีเมล</th><th>สถานะ</th><th></th></tr></thead><tbody>
    ${list.map(u => `<tr><td>${esc(u.username)}<div style="margin-top:6px"><button class="btn sm nowrap" data-reset="${esc(u.username)}">🔑 รีเซ็ตรหัส</button></div>${u.pw_reset_at ? `<div class="small muted">รีเซ็ตล่าสุด ${fmtDT(u.pw_reset_at)}<br>โดย ${esc(u.pw_reset_by || '')}</div>` : ''}</td><td>${esc(u.full_name || '')}<div class="small muted">${esc(u.position || '')}</div></td><td>${ROLE_TH[u.role]}</td>
      <td>${u.role === 'sm' ? esc(storeLabel(u.store_code)) : esc(u.email || '')}</td>
      <td>${u.active ? '<span class="chip pass">ใช้งาน</span>' : '<span class="chip none">ปิด</span>'}</td>
      <td class="nowrap"><button class="btn sm" data-edit="${esc(u.username)}">แก้ไข</button></td></tr>`).join('')}
    </tbody></table></div>`;
    document.getElementById('ur').value = f.role;
    document.getElementById('ur').onchange = e => { f.role = e.target.value; draw(); };
    const uq = document.getElementById('uq'); uq.oninput = () => { f.q = uq.value; clearTimeout(uq._t); uq._t = setTimeout(() => { draw(); const n = document.getElementById('uq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 300); };
    el.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
      const u = users.find(x => x.username === b.dataset.edit);
      document.getElementById('uU').value = u.username; document.getElementById('uR').value = u.role; document.getElementById('uN').value = u.full_name || '';
      document.getElementById('uE').value = u.email || ''; document.getElementById('uS').value = u.store_code || ''; document.getElementById('uA').value = String(u.active);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    el.querySelectorAll('[data-reset]').forEach(b => b.onclick = async () => {
      const ru = users.find(x => x.username === b.dataset.reset); const def = ru.role === 'ac' ? ru.username : 'Welcome1';
      if (!confirm(`รีเซ็ตรหัสผ่านของ ${b.dataset.reset} กลับเป็นค่าเริ่มต้น (${def})?`)) return;
      try { await rpc('admin_reset_password', { p_token: S.token, p_username: b.dataset.reset }); toast(`รีเซ็ตแล้ว — รหัสผ่าน = ${def} (ผู้ใช้ต้องตั้งรหัสใหม่ตอนล็อกอิน)`); admUsers(el); } catch (x) { toast(x.message, true); }
    });
    document.getElementById('uSave').onclick = async () => {
      const u = { username: val('uU').trim(), role: val('uR'), full_name: val('uN').trim(), email: val('uE').trim(), store_code: val('uS').trim(), active: val('uA') === 'true' };
      if (!u.username) return toast('กรุณาใส่ชื่อผู้ใช้', true);
      try { await rpc('admin_save_user', { p_token: S.token, p_user: u }); toast('บันทึกแล้ว'); admUsers(el); } catch (x) { toast(x.message, true); }
    };
  };
  draw();
}

// ---------------------------------------------------------------- start
document.getElementById('btnLogout').onclick = () => doLogout(false);
document.getElementById('btnPw').onclick = () => location.hash = '#/pw';
document.getElementById('btnRefresh').onclick = async () => { try { await loadData(); route(true); toast('อัปเดตข้อมูลแล้ว'); } catch (x) { toast(x.message, true); } };

if (!configured) {
  $app.innerHTML = `<div class="card login"><h2>ยังไม่ได้ตั้งค่า</h2><p>เปิดไฟล์ <b>config.js</b> แล้วใส่ <b>SUPABASE_URL</b> และ <b>SUPABASE_ANON_KEY</b> ของโปรเจกต์ Supabase (ดูคู่มือ ขั้นตอนที่ 4)</p></div>`;
} else if (S.token) boot(); else renderLogin();
})();
