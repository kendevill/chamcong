'use strict';
/* PhanKen Chấm Công PWA — dữ liệu lưu riêng trên máy người dùng (localStorage).
   Công thức lương và lịch ca khớp app iOS / bot bản tin. */

const STORAGE_KEY = 'phanken.chamcong.data.v1';
const STANDARD_DAYS = 26;
const ATTENDANCE_BONUS = 400000;
const INSURANCE_RATE = 0.105;
const UNION_RATE = 0.005;
const DEFAULT_BASE = 8500000;
const DEFAULT_OT_BASE = 7000000;
const ANCHOR = new Date(2026, 11, 14); // Thứ Hai 14/12/2026 bắt đầu đợt ca đêm

/* ---------- tiện ích ngày tháng ---------- */
const pad = n => String(n).padStart(2, '0');
const dateKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
function parseKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}
const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);
const isSunday = d => d.getDay() === 0;

function shiftBlock(date) {
  const days = Math.round((startOfDay(date) - startOfDay(ANCHOR)) / 86400000);
  const block = Math.floor(days / 14);
  const start = addDays(ANCHOR, block * 14);
  return { block, start, end: addDays(start, 13) };
}
function shiftOf(date) {
  const mode = (typeof data !== 'undefined' && data && data.shiftMode) || 'xoay';
  if (mode === 'ngay') return 'ngay';
  return shiftBlock(date).block % 2 === 0 ? 'dem' : 'ngay';
}
const shiftModeLabel = () => ((data && data.shiftMode) === 'ngay' ? 'Chuyên ca ngày' : 'Làm 2 ca xoay 2 tuần');
function isShiftChangeSunday(date) {
  return (!data || !data.shiftMode || data.shiftMode === 'xoay') && isSunday(date) && shiftOf(date) === 'dem' && dateKey(date) === dateKey(shiftBlock(date).end);
}
function nextPayday(from) {
  let p = new Date(from.getFullYear(), from.getMonth(), 10);
  if (from.getDate() > 10) p = new Date(from.getFullYear(), from.getMonth() + 1, 10);
  return p;
}
const daysUntilPayday = from =>
  Math.round((startOfDay(nextPayday(from)) - startOfDay(from)) / 86400000);

const WEEKDAYS = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const fullDate = d => `${WEEKDAYS[d.getDay()]}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
const shortDate = d => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
const monthTitle = d => `Tháng ${pad(d.getMonth() + 1)}/${d.getFullYear()}`;

/* ---------- định dạng số ---------- */
function money(v) {
  const n = Math.round(v);
  const sign = n < 0 ? '-' : '';
  return sign + Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.') + 'đ';
}
const grouped = digits => digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
function num(v) {
  return Number.isInteger(v) ? String(v) : v.toFixed(1).replace('.', ',');
}
const esc = s => String(s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- dữ liệu ---------- */
function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const d = JSON.parse(raw);
      return {
        records: d.records || {},
        salaryHistory: d.salaryHistory || [],
        leaveBalance: (d.leaveBalance === undefined ? null : d.leaveBalance),
        leaveBalanceSetDate: d.leaveBalanceSetDate || null,
        reminderEnabled: d.reminderEnabled !== false,
        shiftMode: d.shiftMode === 'xoay' ? 'xoay' : 'ngay'
      };
    }
  } catch (e) { /* dữ liệu hỏng thì bắt đầu lại */ }
  return { records: {}, salaryHistory: [], leaveBalance: null, leaveBalanceSetDate: null, reminderEnabled: true, shiftMode: 'ngay' };
}
let data = loadData();
function saveData() { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); }
const recordOf = date => data.records[dateKey(date)] || null;
function saveRecord(rec) { data.records[rec.dateKey] = rec; saveData(); }
function deleteRecord(date) { delete data.records[dateKey(date)]; saveData(); }

/* ---------- tính lương (khớp bot bản tin) ---------- */
function salarySetting(monthDate) {
  let base = DEFAULT_BASE, overtimeBase = DEFAULT_OT_BASE;
  const key = monthKey(monthDate);
  [...data.salaryHistory].sort((a, b) => a.fromMonth < b.fromMonth ? -1 : 1)
    .forEach(e => { if (e.fromMonth <= key) { base = e.base; overtimeBase = e.overtimeBase; } });
  return { base, overtimeBase };
}
const nightOtPay = (hourly, h) => h <= 0 ? 0 : hourly * (Math.min(h, 2) * 1.5 + Math.max(h - 2, 0) * 2.15);

function calculateSalary(monthDate) {
  const setting = salarySetting(monthDate);
  const daily = setting.base / STANDARD_DAYS;
  const hourly = setting.overtimeBase / STANDARD_DAYS / 8;
  const r = {
    paidDays: 0, workedDays: 0, leaveDays: 0, klDays: 0,
    dayOtHours: 0, nightOtHours: 0, sundayHours: 0,
    basePay: 0, dayOtPay: 0, nightOtPay: 0, nightExtraPay: 0, sundayPay: 0,
    bonus: 0, insurance: 0, union: 0, gross: 0, net: 0,
    salaryBase: setting.base, overtimeBase: setting.overtimeBase, hourly, recordCount: 0
  };
  const prefix = monthKey(monthDate);
  const monthRows = Object.values(data.records)
    .filter(row => row.dateKey.startsWith(prefix));
  r.recordCount = monthRows.length;
  monthRows
    .sort((a, b) => a.dateKey < b.dateKey ? -1 : 1)
    .forEach(row => {
      const date = parseKey(row.dateKey);
      const sunday = isSunday(date);
      const units = row.units === undefined ? 1 : row.units;
      const ot = row.overtimeHours || 0;
      if (row.type === 'phep' && !sunday) { r.leaveDays += units; r.paidDays += 1; return; }
      if (row.type === 'kl') { r.klDays += units; return; }
      if (row.type === 'le' && !sunday) { r.paidDays += units; return; }
      if (row.type !== 'lam') return;
      if (!sunday) {
        r.workedDays += 1; r.paidDays += 1;
        if (row.shift === 'dem') r.nightExtraPay += hourly * 6 * 0.3;
        if (ot > 0) {
          if (row.shift === 'dem') { r.nightOtPay += nightOtPay(hourly, ot); r.nightOtHours += ot; }
          else { r.dayOtPay += hourly * ot * 1.5; r.dayOtHours += ot; }
        }
      } else {
        const hours = ot > 0 ? ot : 11;
        r.sundayHours += hours;
        r.sundayPay += hourly * hours * (row.shift === 'dem' ? 2.8 : 2.0);
      }
    });
  r.basePay = daily * r.paidDays;
  r.bonus = ATTENDANCE_BONUS;
  if (r.klDays >= 1.5) r.bonus = Math.max(r.bonus - 400000, 0);
  else if (r.klDays >= 0.5) r.bonus = Math.max(r.bonus - 200000, 0);
  r.insurance = setting.base * INSURANCE_RATE;
  r.union = setting.base * UNION_RATE;
  r.gross = r.basePay + r.dayOtPay + r.nightOtPay + r.nightExtraPay + r.sundayPay + r.bonus;
  r.net = r.gross - r.insurance - r.union;
  return r;
}

/* Chưa chấm ngày nào trong tháng thì hiện 0đ thay vì lương âm do bảo hiểm trừ đủ tháng. */
const displayNet = r => (r.recordCount === 0 ? 0 : r.net);

function leaveBalance(today = new Date()) {
  if (data.leaveBalance === null || !data.leaveBalanceSetDate) return null;
  const setDate = parseKey(data.leaveBalanceSetDate);
  let accruals = 0;
  let cursor = new Date(setDate.getFullYear(), setDate.getMonth(), 1);
  const last = new Date(today.getFullYear(), today.getMonth(), 1);
  while (cursor <= last) {
    const day16 = new Date(cursor.getFullYear(), cursor.getMonth(), 16);
    if (startOfDay(setDate) < startOfDay(day16) && startOfDay(day16) <= startOfDay(today)) accruals += 1;
    cursor = addMonths(cursor, 1);
  }
  const used = Object.values(data.records)
    .filter(r => r.type === 'phep' && r.dateKey >= data.leaveBalanceSetDate && r.dateKey <= dateKey(today))
    .reduce((s, r) => s + (r.units === undefined ? 1 : r.units), 0);
  return data.leaveBalance + accruals - used;
}

/* ---------- trạng thái giao diện (bám 100% app iOS) ---------- */
let currentTab = 'today';
let calMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let salaryMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let todayShiftChoice = null;
let deferredInstall = null;

const $ = sel => document.querySelector(sel);
let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
}

const TYPE_LABEL = { lam: 'Đi làm', phep: 'Nghỉ phép', le: 'Nghỉ lễ', kl: 'Nghỉ không lương' };
const SHIFT_LABEL = { ngay: 'Ca ngày', dem: 'Ca đêm' };
const SVG = {
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.2 14.6-4-4 1.4-1.4 2.6 2.6 5.6-5.6 1.4 1.4-7 7z"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 2v2H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2V2h-2v2H9V2H7zm12 7v10H5V9h14z"/></svg>',
  chart: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 20V10h3.5v10H4zm6.2 0V4h3.6v16h-3.6zM16.5 20v-7H20v7h-3.5z"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 5h16v2.4H4V5zm0 5.8h16v2.4H4v-2.4zm0 5.8h10v2.4H4v-2.4z"/></svg>',
  func: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M19.6 3.4c-1 .5-2.2 1.6-2.9 3.1L13 15.4c-.6 1.5-1.6 2.6-3 3.2l-.9.4 1.1 2c2.4-1.1 4-2.7 5-5l3.7-8.9c.5-1.1 1.2-1.9 2-2.3l-1.3-1.4zM5.2 9.6 3.9 11l2.2 2-2.2 2 1.3 1.4 3.4-3.4-3.4-3.4zm13.6 0-3.4 3.4 3.4 3.4 1.3-1.4-2.2-2 2.2-2-1.3-1.4z"/></svg>',
  chevL: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1.8 14.8L9 12l4.8-4.8 1.4 1.4L11.8 12l3.4 3.4-1.4 1.4z"/></svg>',
  chevR: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.8 4.2L15 12l-4.8 4.8-1.4-1.4L12.2 12 8.8 8.6l1.4-1.4z"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 7h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zm-3-4h11v2H6v11H4V5a2 2 0 0 1 1-2z"/></svg>'
};
const sectionHead = (title, subtitle, icon, chipClass) => `
  <div class="section-head">
    <span class="icon-chip ${chipClass}">${icon}</span>
    <div><h2>${esc(title)}</h2><p>${esc(subtitle)}</p></div>
  </div>`;

/* ---------- tab Hôm nay ---------- */
function tomorrowText(date) {
  const tomorrow = addDays(date, 1);
  if (tomorrow.getDate() === 1 && tomorrow.getMonth() === 0) return 'Mai 01/01 nghỉ lễ Tết Dương lịch';
  if (isShiftChangeSunday(tomorrow)) return 'Mai Chủ nhật nghỉ đổi ca';
  return `Mai ${SHIFT_LABEL[shiftOf(tomorrow)].toLowerCase()}`;
}

function renderToday() {
  const now = new Date();
  const rec = recordOf(now);
  const autoShift = shiftOf(now);
  const chosenShift = rec ? rec.shift : (todayShiftChoice || autoShift);
  const ot = rec && rec.type === 'lam' ? (rec.overtimeHours || 0) : 0;
  const salary = calculateSalary(now);
  const block = shiftBlock(now);
  const leave = leaveBalance(now);
  const payday = nextPayday(now);
  const sunday = isSunday(now);
  const twoShifts = data.shiftMode === 'xoay';

  $('#page-today').innerHTML = `
    <div class="hero">
      <div class="hero-row">
        <span class="hero-clock">${SVG.clock}</span>
        <div>
          <h1>PhanKen Chấm Công</h1>
          <div class="hero-sub">Ca làm · Tăng ca · Bảng lương</div>
        </div>
      </div>
      <div class="hero-bottom">
        <div>
          <div class="hero-date">${fullDate(now)}</div>
          <div class="hero-line">${twoShifts
            ? `Đợt ${SHIFT_LABEL[autoShift].toLowerCase()} ${shortDate(block.start)}–${shortDate(block.end)}`
            : 'Chuyên ca ngày'}</div>
          <div class="hero-line">${tomorrowText(now)}</div>
        </div>
        <span class="shift-badge">${autoShift === 'ngay' ? 'CA NGÀY' : 'CA ĐÊM'}</span>
      </div>
    </div>

    <div class="card">
      ${sectionHead('Chấm công hôm nay',
        isShiftChangeSunday(now) ? 'Hôm nay Chủ nhật nghỉ đổi ca'
          : twoShifts ? 'Một chạm, app tự nhận ca theo lịch xoay' : 'Một chạm, chuyên ca ngày',
        SVG.check, 'chip-green')}
      ${twoShifts ? `<div class="seg" id="shiftSeg">
        <button data-shift="ngay" class="${chosenShift === 'ngay' ? 'active' : ''}">Ca ngày</button>
        <button data-shift="dem" class="${chosenShift === 'dem' ? 'active' : ''}">Ca đêm</button>
      </div>` : ''}
      <button class="btn ${rec && rec.type === 'lam' ? 'btn-done' : 'btn-work'}" id="btnWork">
        ${rec && rec.type === 'lam' ? SVG.check : SVG.clock}
        ${twoShifts
          ? (rec && rec.type === 'lam'
            ? `Đã chấm ${SHIFT_LABEL[chosenShift].toLowerCase()}`
            : `Chấm ${SHIFT_LABEL[chosenShift].toLowerCase()}`)
          : (rec && rec.type === 'lam' ? 'Đã chấm công' : 'Chấm công')}
      </button>
      <div class="ot-row">
        <div>
          <div class="ot-lab">${sunday ? 'Giờ làm Chủ nhật' : 'Tăng ca'}</div>
          <div class="ot-sub">${sunday ? 'Để 0 giờ app tính mặc định 11 giờ' : 'Chỉ tính khi có đi làm'}</div>
        </div>
        <span class="spacer"></span>
        <span class="ios-stepper">
          <button id="otMinus" ${ot <= 0 ? 'disabled' : ''} aria-label="Giảm OT">−</button>
          <span class="sep"></span>
          <button id="otPlus" aria-label="Tăng OT">+</button>
        </span>
        <span class="ot-val">${num(ot)} giờ</span>
      </div>
      <div class="type-row">
        <button class="type-btn phep ${rec && rec.type === 'phep' ? 'selected' : ''}" id="btnLeave">Nghỉ phép</button>
        <button class="type-btn le ${rec && rec.type === 'le' ? 'selected' : ''}" id="btnHoliday">Nghỉ lễ</button>
        <button class="type-btn kl ${rec && rec.type === 'kl' ? 'selected' : ''}" id="btnKl">KL</button>
      </div>
      ${rec && rec.type === 'kl' ? `
      <div class="seg" id="klSeg">
        <button data-units="0.5" class="${rec.units === 0.5 ? 'active' : ''}">KL 0,5 ngày</button>
        <button data-units="1" class="${rec.units === 1 ? 'active' : ''}">KL 1 ngày</button>
      </div>` : ''}
      ${rec ? `
      <div class="recorded-row">
        <span class="txt">Đã ghi: ${TYPE_LABEL[rec.type]}${rec.type === 'lam' ? ` · ${SHIFT_LABEL[rec.shift].toLowerCase()}` : ''}${rec.overtimeHours > 0 ? ` · OT ${num(rec.overtimeHours)} giờ` : ''}</span>
        <button id="btnDelete">Xoá hôm nay</button>
      </div>` : ''}
    </div>

    <div class="salary-card">
      <div class="lab">LƯƠNG DỰ KIẾN ${monthTitle(now).toUpperCase()}</div>
      <div class="amount">${money(displayNet(salary))}</div>
      <div class="meta">${salary.recordCount
        ? `Công hưởng lương ${num(salary.paidDays)} ngày · OT ${num(salary.dayOtHours + salary.nightOtHours)} giờ · chuyên cần ${money(salary.bonus)}`
        : 'Chấm công xong app tự tính lương tháng này'}</div>
      <div class="progress"><i style="width:${Math.min(Math.max(salary.paidDays / 26, 0), 1) * 100}%"></i></div>
    </div>

    <div class="stats">
      <div class="stat"><span class="tag tag-blue">LỊCH CA</span>
        <div class="val">${SHIFT_LABEL[autoShift]}</div>
        <div class="detail">${twoShifts ? `đến hết ${shortDate(block.end)}` : 'chuyên ca ngày'}</div></div>
      <div class="stat"><span class="tag tag-red">LĨNH LƯƠNG</span>
        <div class="val">${shortDate(payday)}</div>
        <div class="detail">${daysUntilPayday(now) === 0 ? 'hôm nay là mốc ngày 10' : `còn ${daysUntilPayday(now)} ngày tới mốc ngày 10`}</div></div>
      <div class="stat"><span class="tag tag-amber">NHẮC VIỆC</span>
        <div class="val">20:00</div>
        <div class="detail">trừ Chủ nhật nghỉ đổi ca</div></div>
      <div class="stat"><span class="tag tag-purple">PHÉP NĂM</span>
        <div class="val">${leave === null ? 'Chưa đặt' : num(leave) + ' ngày'}</div>
        <div class="detail">mỗi tháng cộng 1 vào ngày 16</div></div>
    </div>`;

  const save = (type, overtime, units = 1) => {
    saveRecord({
      dateKey: dateKey(now), type, shift: chosenShift,
      overtimeHours: type === 'lam' ? (overtime === undefined ? ot : overtime) : 0,
      units
    });
    renderAll();
  };
  const shiftSeg = $('#shiftSeg');
  if (shiftSeg) shiftSeg.addEventListener('click', e => {
    const btn = e.target.closest('button[data-shift]');
    if (!btn) return;
    todayShiftChoice = btn.dataset.shift;
    if (rec) {
      saveRecord({ ...rec, shift: todayShiftChoice });
      renderAll();
    } else renderToday();
  });
  $('#btnWork').onclick = () => save('lam');
  $('#otPlus').onclick = () => save('lam', Math.min(ot + 0.5, 16));
  $('#otMinus').onclick = () => save('lam', Math.max(ot - 0.5, 0));
  $('#btnLeave').onclick = () => save('phep');
  $('#btnHoliday').onclick = () => save('le');
  $('#btnKl').onclick = () => save('kl', 0, rec && rec.type === 'kl' ? rec.units : 1);
  const klSeg = $('#klSeg');
  if (klSeg) klSeg.addEventListener('click', e => {
    const b = e.target.closest('button[data-units]');
    if (b) save('kl', 0, Number(b.dataset.units));
  });
  const del = $('#btnDelete');
  if (del) del.onclick = () => { deleteRecord(now); todayShiftChoice = null; renderAll(); };
}

/* ---------- tab Lịch ---------- */
function cellMark(day, rec) {
  const twoShifts = data.shiftMode === 'xoay';
  if (!rec) {
    if (isShiftChangeSunday(day)) return 'đổi ca';
    if (!twoShifts) return '';
    return shiftOf(day) === 'ngay' ? 'ngày' : 'đêm';
  }
  if (rec.type === 'lam') {
    if (!twoShifts) return rec.overtimeHours > 0 ? `+${num(rec.overtimeHours)}` : '';
    const base = rec.shift === 'ngay' ? 'ngày' : 'đêm';
    return rec.overtimeHours > 0 ? `${base} +${num(rec.overtimeHours)}` : base;
  }
  if (rec.type === 'phep') return 'phép';
  if (rec.type === 'le') return 'lễ';
  return `KL ${num(rec.units === undefined ? 1 : rec.units)}`;
}

function renderCalendar() {
  const year = calMonth.getFullYear(), month = calMonth.getMonth();
  const first = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7;
  const todayKey = dateKey(new Date());
  const salary = calculateSalary(calMonth);

  let cells = '';
  for (let i = 0; i < lead; i++) cells += '<button class="cal-day empty" disabled></button>';
  for (let d = 1; d <= daysInMonth; d++) {
    const date = new Date(year, month, d);
    const rec = recordOf(date);
    let cls;
    if (rec) cls = rec.type === 'lam' ? `lam-${rec.shift}` : rec.type;
    else if (isShiftChangeSunday(date)) cls = 'doi-ca';
    else cls = shiftOf(date) === 'ngay' ? 'plain-ngay' : 'plain-dem';
    cells += `<button class="cal-day ${cls} ${dateKey(date) === todayKey ? 'today' : ''}" data-date="${dateKey(date)}">
      <span class="d">${d}</span><span class="m">${cellMark(date, rec)}</span></button>`;
  }
  const trailing = (7 - ((lead + daysInMonth) % 7)) % 7;
  for (let i = 0; i < trailing; i++) cells += '<button class="cal-day empty" disabled></button>';

  $('#page-calendar').innerHTML = `
    <h1 class="nav-title">Lịch chấm công</h1>
    <div class="card">
      <div class="cal-head-row">
        ${sectionHead(monthTitle(calMonth), 'Bấm ngày bất kỳ để chấm bù hoặc sửa', SVG.calendar, 'chip-blue')}
        <span class="cal-nav">
          <button id="calPrev" aria-label="Tháng trước">${SVG.chevL}</button>
          <button id="calNext" aria-label="Tháng sau">${SVG.chevR}</button>
        </span>
      </div>
      <div class="cal-week"><div>T2</div><div>T3</div><div>T4</div><div>T5</div><div>T6</div><div>T7</div><div class="cn">CN</div></div>
      <div class="cal-grid">${cells}</div>
      <div class="legend">
        ${data.shiftMode === 'xoay' ? `<span><i style="background:var(--cc-mint)"></i>Ca ngày</span>
        <span><i style="background:var(--cc-blue)"></i>Ca đêm</span>` : ''}
        <span><i style="background:var(--cc-purple)"></i>Phép</span>
        <span><i style="background:var(--cc-red)"></i>Lễ</span>
        <span><i style="background:var(--cc-amber)"></i>KL</span>
      </div>
    </div>
    <div class="card">
      ${sectionHead(`Tổng ${monthTitle(calMonth).toLowerCase()}`,
        `Lương dự kiến ${money(displayNet(salary))}`, SVG.chart, 'chip-violet')}
      <div class="summary-row">
        <div class="summary-box sb-green"><div class="v">${num(salary.workedDays)}</div><div class="k">ngày làm</div></div>
        <div class="summary-box sb-orange"><div class="v">${num(salary.dayOtHours + salary.nightOtHours)}h</div><div class="k">tăng ca</div></div>
        <div class="summary-box sb-purple"><div class="v">${num(salary.leaveDays)}</div><div class="k">ngày phép</div></div>
        <div class="summary-box sb-red"><div class="v">${num(salary.klDays)}</div><div class="k">ngày KL</div></div>
      </div>
    </div>`;

  $('#calPrev').onclick = () => { calMonth = addMonths(calMonth, -1); renderCalendar(); };
  $('#calNext').onclick = () => { calMonth = addMonths(calMonth, 1); renderCalendar(); };
  $('#page-calendar').querySelectorAll('.cal-day[data-date]').forEach(btn => {
    btn.onclick = () => openDayEditor(parseKey(btn.dataset.date));
  });
}

/* ---------- sửa một ngày (sheet như app) ---------- */
function openDayEditor(date) {
  const rec = recordOf(date);
  let type = rec ? rec.type : 'lam';
  let shift = rec ? rec.shift : shiftOf(date);
  let ot = rec ? (rec.overtimeHours || 0) : 0;
  let units = rec && rec.units !== undefined ? rec.units : 1;
  const backdrop = $('#sheetBackdrop');
  const closeSheet = () => { backdrop.hidden = true; };

  const render = () => {
    $('#sheetContent').innerHTML = `
      <div class="sheet-head">
        <button id="edClose">Đóng</button>
        <h3>Sửa ngày</h3>
        <span class="sp"></span>
      </div>
      <div class="form-card" style="margin-bottom:22px">
        <div class="form-row"><span class="grow"><b>${fullDate(date)}</b><br>
          <span style="color:var(--muted);font-size:15px">${isShiftChangeSunday(date)
            ? 'Chủ nhật nghỉ đổi ca theo lịch xoay'
            : `Lịch xoay: ${SHIFT_LABEL[shiftOf(date)].toLowerCase()}`}</span></span></div>
      </div>
      <div class="form-section">
        <h3>Trạng thái</h3>
        <div class="form-card" style="padding:12px 16px">
          <div class="seg" id="edType" style="margin-top:0">
            ${Object.keys(TYPE_LABEL).map(t =>
              `<button data-type="${t}" class="${type === t ? 'active' : ''}">${{ lam: 'Đi làm', phep: 'Nghỉ phép', le: 'Nghỉ lễ', kl: 'KL' }[t]}</button>`).join('')}
          </div>
          ${type === 'lam' && data.shiftMode === 'xoay' ? `
          <div class="seg" id="edShift">
            <button data-shift="ngay" class="${shift === 'ngay' ? 'active' : ''}">Ca ngày</button>
            <button data-shift="dem" class="${shift === 'dem' ? 'active' : ''}">Ca đêm</button>
          </div>` : ''}
          ${type === 'lam' ? `
          <div class="form-row" style="padding:12px 0 0;border-bottom:0">
            <span class="grow">${isSunday(date) ? `Giờ Chủ nhật: ${num(ot)} giờ` : `Tăng ca: ${num(ot)} giờ`}</span>
            <span class="ios-stepper">
              <button id="edOtMinus" ${ot <= 0 ? 'disabled' : ''}>−</button>
              <span class="sep"></span>
              <button id="edOtPlus">+</button>
            </span>
          </div>
          ${isSunday(date) ? '<p style="color:var(--muted);font-size:12.5px;margin:8px 0 0">Để 0 giờ app tính mặc định 11 giờ Chủ nhật.</p>' : ''}
          ` : ''}
          ${type === 'kl' ? `
          <div class="seg" id="edUnits">
            <button data-units="0.5" class="${units === 0.5 ? 'active' : ''}">0,5 ngày</button>
            <button data-units="1" class="${units === 1 ? 'active' : ''}">1 ngày</button>
          </div>` : ''}
        </div>
      </div>
      <div class="form-card">
        <button class="btn-plain" id="edSave" style="justify-content:center;font-weight:800">Lưu chấm công</button>
        ${rec ? '<button class="btn-destructive" id="edDelete" style="justify-content:center">Xoá chấm công ngày này</button>' : ''}
      </div>`;

    $('#edType').addEventListener('click', e => {
      const b = e.target.closest('button[data-type]');
      if (b) { type = b.dataset.type; render(); }
    });
    const shiftSeg = $('#edShift');
    if (shiftSeg) shiftSeg.addEventListener('click', e => {
      const b = e.target.closest('button[data-shift]');
      if (b) { shift = b.dataset.shift; render(); }
    });
    const unitsSeg = $('#edUnits');
    if (unitsSeg) unitsSeg.addEventListener('click', e => {
      const b = e.target.closest('button[data-units]');
      if (b) { units = Number(b.dataset.units); render(); }
    });
    const plus = $('#edOtPlus'), minus = $('#edOtMinus');
    if (plus) plus.onclick = () => { ot = Math.min(ot + 0.5, 16); render(); };
    if (minus) minus.onclick = () => { ot = Math.max(ot - 0.5, 0); render(); };
    $('#edSave').onclick = () => {
      saveRecord({
        dateKey: dateKey(date), type, shift,
        overtimeHours: type === 'lam' ? ot : 0,
        units: type === 'kl' ? units : 1
      });
      closeSheet(); renderAll();
    };
    const del = $('#edDelete');
    if (del) del.onclick = () => { deleteRecord(date); closeSheet(); renderAll(); };
    $('#edClose').onclick = closeSheet;
  };
  backdrop.onclick = e => { if (e.target === backdrop) closeSheet(); };
  backdrop.hidden = false;
  render();
}

/* ---------- tab Lương ---------- */
function renderSalary() {
  const r = calculateSalary(salaryMonth);
  const leave = leaveBalance();
  const lines = [
    ['var(--cc-green)', `Lương công (${num(r.paidDays)}/26 ngày)`, money(r.basePay)]
  ];
  if (r.dayOtPay > 0) lines.push(['var(--cc-blue)', `OT ngày ${num(r.dayOtHours)} giờ · 150%`, money(r.dayOtPay)]);
  if (r.nightOtPay > 0) lines.push(['var(--cc-navy)', `OT đêm ${num(r.nightOtHours)} giờ · 150%/215%`, money(r.nightOtPay)]);
  if (r.nightExtraPay > 0) lines.push(['var(--cc-purple)', 'Phụ cấp ca đêm · 30% × 6 giờ', money(r.nightExtraPay)]);
  if (r.sundayPay > 0) lines.push(['var(--cc-pink)', `Chủ nhật ${num(r.sundayHours)} giờ · 200%/280%`, money(r.sundayPay)]);
  if (r.klDays > 0) lines.push(['var(--cc-orange)', 'Nghỉ không lương', `${num(r.klDays)} ngày`]);
  lines.push(['var(--cc-amber)', 'Chuyên cần', money(r.bonus)]);
  lines.push(['var(--cc-red)', 'Bảo hiểm 10,5%', '-' + money(r.insurance)]);
  lines.push(['var(--cc-red)', 'Công đoàn 0,5%', '-' + money(r.union)]);
  lines.push(['var(--cc-violet)', 'Thực nhận', money(displayNet(r)), true]);

  $('#page-salary').innerHTML = `
    <h1 class="nav-title">Bảng lương</h1>
    <div class="month-picker">
      <button id="salPrev" aria-label="Tháng trước">${SVG.chevL}</button>
      <div class="mid">
        <div class="mt">${monthTitle(salaryMonth)}</div>
        <div class="ms">Lương cơ bản ${money(r.salaryBase)} · OT ${money(r.overtimeBase)}</div>
      </div>
      <button id="salNext" aria-label="Tháng sau">${SVG.chevR}</button>
    </div>
    <div class="salary-card">
      <div class="lab">LƯƠNG THỰC NHẬN DỰ KIẾN</div>
      <div class="amount big">${money(displayNet(r))}</div>
      <div class="meta">Công hưởng lương ${num(r.paidDays)} ngày (làm ${num(r.workedDays)}, phép ${num(r.leaveDays)})</div>
      ${leave !== null ? `<div class="meta"><b>Phép năm còn lại: ${num(leave)} ngày</b></div>` : ''}
    </div>
    <div class="card">
      ${sectionHead('Chi tiết', 'Đúng công thức bot bản tin đang dùng', SVG.list, 'chip-teal')}
      <ul class="rows">
        ${lines.map(([c, k, v, bold]) =>
          `<li class="${bold ? 'bold' : ''}"><span class="dotc" style="background:${c}"></span><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></li>`).join('')}
      </ul>
      <button class="btn btn-copy" id="btnCopySalary">${SVG.copy}<span id="copyLabel">Sao chép bảng lương</span></button>
    </div>
    <div class="card rules">
      ${sectionHead('Quy tắc tính', 'Giữ nguyên như bot bản tin', SVG.func, 'chip-amber')}
      <p>Công chuẩn 26 · chuyên cần 400.000đ · KL 0,5 đến dưới 1,5 ngày trừ 200.000đ, từ 1,5 ngày trừ 400.000đ.</p>
      <p>OT ngày 150% · OT đêm 2 giờ đầu 150%, sau đó 215% · Chủ nhật ngày 200%, đêm 280% · phụ cấp ca đêm 30% × 6 giờ.</p>
      <p>Bảo hiểm 10,5% và công đoàn 0,5% tính trên lương cơ bản. Đổi lương chỉ áp dụng từ tháng hiện tại trở đi.</p>
    </div>`;

  $('#salPrev').onclick = () => { salaryMonth = addMonths(salaryMonth, -1); renderSalary(); };
  $('#salNext').onclick = () => { salaryMonth = addMonths(salaryMonth, 1); renderSalary(); };
  $('#btnCopySalary').onclick = async () => {
    const textLines = [
      `BẢNG LƯƠNG ${monthTitle(salaryMonth).toUpperCase()}`,
      `Công hưởng lương: ${num(r.paidDays)} ngày (làm ${num(r.workedDays)}, phép ${num(r.leaveDays)})`,
      `Lương công: ${money(r.basePay)}`
    ];
    if (r.dayOtPay > 0) textLines.push(`OT ngày: ${money(r.dayOtPay)}`);
    if (r.nightOtPay > 0) textLines.push(`OT đêm: ${money(r.nightOtPay)}`);
    if (r.nightExtraPay > 0) textLines.push(`Phụ cấp ca đêm: ${money(r.nightExtraPay)}`);
    if (r.sundayPay > 0) textLines.push(`Chủ nhật: ${money(r.sundayPay)}`);
    if (r.klDays > 0) textLines.push(`Nghỉ không lương: ${num(r.klDays)} ngày`);
    textLines.push(`Chuyên cần: ${money(r.bonus)}`);
    textLines.push(`Bảo hiểm: -${money(r.insurance)}`);
    textLines.push(`Công đoàn: -${money(r.union)}`);
    if (leave !== null) textLines.push(`Phép năm còn lại: ${num(leave)} ngày`);
    textLines.push(`Lương thực nhận: ${money(displayNet(r))}`);
    try {
      await navigator.clipboard.writeText(textLines.join('\n'));
      $('#copyLabel').textContent = 'Đã sao chép bảng lương';
    } catch (e) { toast('Máy không cho sao chép tự động'); }
  };
}

/* ---------- tab Cài đặt ---------- */
function renderSettings() {
  const now = new Date();
  const setting = salarySetting(now);
  const leave = leaveBalance(now);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;

  $('#page-settings').innerHTML = `
    <h1 class="nav-title">Cài đặt</h1>

    <div class="form-section">
      <div class="form-card">
        <div class="app-row">
          <span class="icon-chip chip-navy">${SVG.clock}</span>
          <div>
            <div class="name">PhanKen Chấm Công</div>
            <div class="ver">Phiên bản 1.5 · lưu riêng trên máy này</div>
          </div>
        </div>
      </div>
    </div>

    <div class="form-section">
      <h3>Lịch ca</h3>
      <div class="form-card">
        <div class="form-row">
          <span class="grow">Làm 2 ca (xoay 2 tuần)</span>
          <label class="switch">
            <input type="checkbox" id="toggleTwoShifts" ${data.shiftMode === 'xoay' ? 'checked' : ''}>
            <span class="slider"></span>
          </label>
        </div>
        <div class="form-note">${data.shiftMode === 'xoay'
          ? 'Đang bật: xoay ca ngày / ca đêm mỗi 2 tuần.'
          : 'Đang tắt: chuyên ca ngày, mọi ngày tự nhận ca ngày.'} Đổi lịch ca chỉ đổi ca tự nhận từ nay, các ngày đã chấm giữ nguyên.</div>
      </div>
    </div>

    <div class="form-section">
      <h3>Lương từ tháng này trở đi</h3>
      <div class="form-card">
        <div class="form-row">
          <span class="grow">Lương cơ bản</span>
          <input id="inBase" inputmode="numeric" value="${grouped(String(Math.round(setting.base)))}">
          <span class="unit">đ</span>
        </div>
        <div class="form-row">
          <span class="grow">Lương tính OT</span>
          <input id="inOtBase" inputmode="numeric" value="${grouped(String(Math.round(setting.overtimeBase)))}">
          <span class="unit">đ</span>
        </div>
        <button class="btn-plain" id="btnSaveSalary" style="font-weight:800">Lưu lương</button>
        <div class="form-note">Mặc định theo bot bản tin: lương cơ bản 8.500.000đ, lương tính OT 7.000.000đ. Đặt số thật của mình vào đây.</div>
      </div>
    </div>

    <div class="form-section">
      <h3>Phép năm</h3>
      <div class="form-card">
        <div class="form-row">
          <span class="grow">Phép còn lại</span>
          <input id="inLeave" inputmode="decimal" placeholder="Ví dụ 8,5" style="width:110px"
            value="${leave === null ? '' : num(leave)}">
          <span class="unit">ngày</span>
        </div>
        <button class="btn-plain" id="btnSaveLeave" style="font-weight:800">Đặt số phép còn lại</button>
        ${leave !== null ? `<div class="leave-now">Hiện tại còn ${num(leave)} ngày phép.</div>` : ''}
      </div>
    </div>

    <div class="form-section">
      <h3>Cài vào màn hình chính</h3>
      <div class="form-card">
        ${isStandalone
          ? '<div class="form-note" style="font-size:15px;color:var(--text)">Đang mở bản đã cài vào màn hình chính. Dùng offline được.</div>'
          : `<button class="btn-plain" id="btnInstall">Cài vào màn hình chính</button>
             <div class="form-note">iPhone: bấm nút Chia sẻ trong Safari rồi chọn “Thêm vào Màn hình chính”. Android: bấm nút trên hoặc menu ⋮ rồi chọn “Cài đặt ứng dụng”.</div>`}
      </div>
    </div>

    <div class="form-section">
      <h3>Sao lưu dữ liệu</h3>
      <div class="form-card">
        <button class="btn-plain" id="btnExport">Xuất dữ liệu JSON</button>
        <button class="btn-plain" id="btnImport">Nhập dữ liệu JSON</button>
        <input type="file" id="fileImport" accept="application/json,.json" hidden>
        <div class="form-note">Xuất file trước khi đổi máy hoặc xóa dữ liệu trình duyệt. Nhập file sẽ thay toàn bộ dữ liệu hiện tại.</div>
      </div>
    </div>

    <div class="form-section">
      <h3>Về dữ liệu</h3>
      <div class="form-card">
        <div class="form-note" style="font-size:15px">Dữ liệu lưu riêng trên máy này, không gửi đi đâu. Ai dùng máy người đó tự đặt lương và số phép của mình.</div>
      </div>
    </div>`;

  $('#toggleTwoShifts').addEventListener('change', e => {
    data.shiftMode = e.target.checked ? 'xoay' : 'ngay';
    todayShiftChoice = null;
    saveData(); renderAll();
    toast(e.target.checked ? 'Đã bật làm 2 ca' : 'Đã tắt: chuyên ca ngày');
  });

  const moneyInput = id => {
    const el = $(id);
    el.addEventListener('input', () => {
      const digits = el.value.replace(/\D/g, '').slice(0, 12);
      el.value = digits ? grouped(digits) : '';
    });
    return el;
  };
  const inBase = moneyInput('#inBase');
  const inOtBase = moneyInput('#inOtBase');

  $('#btnSaveSalary').onclick = () => {
    const base = Number(inBase.value.replace(/\D/g, ''));
    const overtimeBase = Number(inOtBase.value.replace(/\D/g, ''));
    if (!base || !overtimeBase) { toast('Nhập số lương hợp lệ nhé'); return; }
    const key = monthKey(new Date());
    data.salaryHistory = data.salaryHistory.filter(e => e.fromMonth !== key);
    data.salaryHistory.push({ fromMonth: key, base, overtimeBase });
    data.salaryHistory.sort((a, b) => a.fromMonth < b.fromMonth ? -1 : 1);
    saveData(); renderAll();
    toast(`Đã lưu lương từ ${monthTitle(new Date()).toLowerCase()} trở đi`);
  };

  $('#btnSaveLeave').onclick = () => {
    const raw = $('#inLeave').value.trim().replace(',', '.');
    const value = Number(raw);
    if (raw === '' || Number.isNaN(value) || value < 0) { toast('Nhập số phép hợp lệ nhé'); return; }
    data.leaveBalance = value;
    data.leaveBalanceSetDate = dateKey(new Date());
    saveData(); renderAll();
    toast(`Đã đặt phép năm còn ${num(value)} ngày`);
  };

  const btnInstall = $('#btnInstall');
  if (btnInstall) btnInstall.onclick = async () => {
    if (deferredInstall) {
      deferredInstall.prompt();
      await deferredInstall.userChoice;
      deferredInstall = null;
    } else {
      toast('Dùng nút Chia sẻ → Thêm vào Màn hình chính');
    }
  };

  $('#btnExport').onclick = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `phanken-chamcong-${dateKey(new Date())}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast('Đã xuất file sao lưu');
  };

  const fileImport = $('#fileImport');
  $('#btnImport').onclick = () => fileImport.click();
  fileImport.onchange = () => {
    const file = fileImport.files[0];
    if (!file) return;
    file.text().then(text => {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || typeof parsed.records !== 'object') {
        throw new Error('bad file');
      }
      data = {
        records: parsed.records || {},
        salaryHistory: parsed.salaryHistory || [],
        leaveBalance: parsed.leaveBalance === undefined ? null : parsed.leaveBalance,
        leaveBalanceSetDate: parsed.leaveBalanceSetDate || null,
        reminderEnabled: parsed.reminderEnabled !== false,
        shiftMode: parsed.shiftMode === 'xoay' ? 'xoay' : 'ngay'
      };
      saveData(); renderAll(); toast('Đã nhập dữ liệu sao lưu');
    }).catch(() => toast('File sao lưu không đúng'));
    fileImport.value = '';
  };
}

/* ---------- điều hướng ---------- */
function renderAll() {
  renderToday();
  renderCalendar();
  renderSalary();
  renderSettings();
}
document.querySelectorAll('.tabbar button').forEach(btn => {
  btn.onclick = () => {
    currentTab = btn.dataset.tab;
    document.querySelectorAll('.tabbar button').forEach(b =>
      b.classList.toggle('active', b === btn));
    ['today', 'calendar', 'salary', 'settings'].forEach(t => {
      document.getElementById('page-' + t).hidden = t !== currentTab;
    });
    window.scrollTo({ top: 0 });
  };
});

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstall = e;
});

if ('serviceWorker' in navigator) {
  // Có bản mới thì tự tải lại một lần để hiện ngay, không phải đóng mở tay.
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    try { sessionStorage.setItem('cc-just-updated', '1'); } catch (e) { /* bỏ qua */ }
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then(reg => {
      reg.update().catch(() => { /* mất mạng thì dùng bản đã lưu */ });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => { /* bỏ qua */ });
      });
    }).catch(() => { /* mở file trực tiếp thì bỏ qua */ });
    try {
      if (sessionStorage.getItem('cc-just-updated')) {
        sessionStorage.removeItem('cc-just-updated');
        toast('Đã cập nhật bản mới');
      }
    } catch (e) { /* bỏ qua */ }
  });
}

renderAll();
