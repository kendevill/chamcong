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

/* ---------- trạng thái giao diện ---------- */
let currentTab = 'today';
let calMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let salaryMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let todayShiftChoice = null; // null = theo lịch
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

function statusText(rec, date) {
  if (!rec) return isShiftChangeSunday(date) ? 'Nghỉ đổi ca' : 'Chưa chấm công';
  if (rec.type === 'lam') {
    let s = `Đã chấm ${SHIFT_LABEL[rec.shift].toLowerCase()}`;
    if (rec.overtimeHours > 0) s += ` · OT ${num(rec.overtimeHours)} giờ`;
    return s;
  }
  if (rec.type === 'kl') return `Nghỉ không lương ${num(rec.units === undefined ? 1 : rec.units)} ngày`;
  return TYPE_LABEL[rec.type];
}

/* ---------- đầu trang ---------- */
function renderHero() {
  const now = new Date();
  $('#heroDate').textContent = fullDate(now);
  const shift = shiftOf(now);
  const block = shiftBlock(now);
  const leave = leaveBalance(now);
  const chips = [
    `<span class="chip">Hôm nay <b>${SHIFT_LABEL[shift]}</b></span>`,
    data.shiftMode === 'xoay' ? `<span class="chip">Đợt ca ${shortDate(block.start)} – ${shortDate(block.end)}</span>` : `<span class="chip">${shiftModeLabel()}</span>`,
    `<span class="chip">Lĩnh lương ${shortDate(nextPayday(now))} · còn <b>${daysUntilPayday(now)} ngày</b></span>`
  ];
  if (leave !== null) chips.push(`<span class="chip">Phép còn <b>${num(leave)} ngày</b></span>`);
  $('#heroChips').innerHTML = chips.join('');
}

/* ---------- tab Hôm nay ---------- */
function renderToday() {
  const now = new Date();
  const rec = recordOf(now);
  const autoShift = shiftOf(now);
  const chosenShift = rec && rec.type === 'lam' ? rec.shift : (todayShiftChoice || autoShift);
  const ot = rec && rec.type === 'lam' ? (rec.overtimeHours || 0) : 0;
  const salary = calculateSalary(now);
  const block = shiftBlock(now);
  const leave = leaveBalance(now);
  const dotClass = !rec ? '' : rec.type === 'lam' ? 'on' : rec.type;

  $('#page-today').innerHTML = `
    <div class="card">
      <div class="status-line"><span class="dot ${dotClass}"></span>${esc(statusText(rec, now))}</div>
      <p class="sub">${data.shiftMode === 'xoay' ? `Lịch xoay 2 tuần: hôm nay ${SHIFT_LABEL[autoShift].toLowerCase()} (đợt ${shortDate(block.start)} – ${shortDate(block.end)}).` : `${shiftModeLabel()}: hôm nay ${SHIFT_LABEL[autoShift].toLowerCase()}.`} Khác lịch thì chọn lại ca bên dưới.</p>
      <div class="seg" id="shiftSeg">
        <button data-shift="ngay" class="${chosenShift === 'ngay' ? 'active' : ''}">Ca ngày</button>
        <button data-shift="dem" class="${chosenShift === 'dem' ? 'active' : ''}">Ca đêm</button>
      </div>
      <button class="btn btn-green" id="btnWork">${rec && rec.type === 'lam' ? 'Cập nhật đi làm' : 'Chấm đi làm'}</button>
      <div class="stepper">
        <span class="lab">Tăng ca (OT)</span>
        <span class="ctl">
          <button id="otMinus" ${ot <= 0 ? 'disabled' : ''} aria-label="Giảm OT">−</button>
          <span class="val">${num(ot)} giờ</span>
          <button id="otPlus" aria-label="Tăng OT">+</button>
        </span>
      </div>
      <div class="btn-row">
        <button class="btn btn-purple" id="btnLeave">Nghỉ phép</button>
        <button class="btn btn-red" id="btnHoliday">Nghỉ lễ</button>
      </div>
      <div class="btn-row">
        <button class="btn btn-orange" id="btnKlHalf">KL 0,5 ngày</button>
        <button class="btn btn-orange" id="btnKlFull">KL 1 ngày</button>
      </div>
      ${rec ? '<div class="btn-row" style="grid-template-columns:1fr"><button class="btn btn-danger-ghost" id="btnDelete">Xóa chấm công hôm nay</button></div>' : ''}
    </div>

    <div class="card salary-card">
      <div class="lab">Lương dự kiến ${monthTitle(now).toLowerCase()}</div>
      <div class="amount">${money(displayNet(salary))}</div>
      <div class="meta">${num(salary.paidDays)} ngày công · OT ngày ${num(salary.dayOtHours)} giờ · OT đêm ${num(salary.nightOtHours)} giờ${salary.sundayHours ? ` · Chủ nhật ${num(salary.sundayHours)} giờ` : ''}</div>
    </div>

    <div class="card">
      <div class="info-grid">
        <div class="info-box"><div class="k">Mốc lĩnh lương</div><div class="v">${shortDate(nextPayday(now))} · còn ${daysUntilPayday(now)} ngày</div></div>
        <div class="info-box"><div class="k">Phép năm còn lại</div><div class="v">${leave === null ? 'Chưa đặt' : num(leave) + ' ngày'}</div></div>
        <div class="info-box"><div class="k">Lịch ca</div><div class="v">${data.shiftMode === 'xoay' ? `${SHIFT_LABEL[autoShift]} ${shortDate(block.start)}–${shortDate(block.end)}` : shiftModeLabel()}</div></div>
        <div class="info-box"><div class="k">Dữ liệu</div><div class="v">Lưu trên máy này</div></div>
      </div>
    </div>`;

  const setWork = (shift, overtime) => {
    saveRecord({ dateKey: dateKey(now), type: 'lam', shift, overtimeHours: overtime, units: 1 });
    renderAll();
  };
  $('#shiftSeg').addEventListener('click', e => {
    const btn = e.target.closest('button[data-shift]');
    if (!btn) return;
    todayShiftChoice = btn.dataset.shift;
    if (rec && rec.type === 'lam') setWork(todayShiftChoice, ot);
    else renderToday();
  });
  $('#btnWork').onclick = () => { setWork(chosenShift, ot); toast('Đã chấm đi làm'); };
  $('#otPlus').onclick = () => setWork(chosenShift, Math.min(ot + 0.5, 12));
  $('#otMinus').onclick = () => setWork(chosenShift, Math.max(ot - 0.5, 0));
  $('#btnLeave').onclick = () => {
    saveRecord({ dateKey: dateKey(now), type: 'phep', shift: autoShift, overtimeHours: 0, units: 1 });
    renderAll(); toast('Đã chấm nghỉ phép');
  };
  $('#btnHoliday').onclick = () => {
    saveRecord({ dateKey: dateKey(now), type: 'le', shift: autoShift, overtimeHours: 0, units: 1 });
    renderAll(); toast('Đã chấm nghỉ lễ');
  };
  const setKl = units => {
    saveRecord({ dateKey: dateKey(now), type: 'kl', shift: autoShift, overtimeHours: 0, units });
    renderAll(); toast(`Đã chấm KL ${num(units)} ngày`);
  };
  $('#btnKlHalf').onclick = () => setKl(0.5);
  $('#btnKlFull').onclick = () => setKl(1);
  const del = $('#btnDelete');
  if (del) del.onclick = () => { deleteRecord(now); todayShiftChoice = null; renderAll(); toast('Đã xóa chấm công hôm nay'); };
}

/* ---------- tab Lịch ---------- */
function renderCalendar() {
  const year = calMonth.getFullYear(), month = calMonth.getMonth();
  const first = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // thứ Hai đầu tuần
  const todayKey = dateKey(new Date());
  const salary = calculateSalary(calMonth);

  let cells = '';
  for (let i = 0; i < lead; i++) cells += '<button class="cal-day empty" disabled></button>';
  for (let d = 1; d <= daysInMonth; d++) {
    const date = new Date(year, month, d);
    const rec = recordOf(date);
    let cls = '';
    if (rec) cls = rec.type === 'lam' ? `lam-${rec.shift}` : rec.type;
    else if (isShiftChangeSunday(date)) cls = 'doi-ca';
    cells += `<button class="cal-day ${cls} ${dateKey(date) === todayKey ? 'today' : ''}" data-date="${dateKey(date)}">${d}${rec ? '<span class="mark"></span>' : ''}</button>`;
  }

  $('#page-calendar').innerHTML = `
    <div class="card">
      <div class="month-nav">
        <button id="calPrev" aria-label="Tháng trước">‹</button>
        <h2>${monthTitle(calMonth)}</h2>
        <button id="calNext" aria-label="Tháng sau">›</button>
      </div>
      <div class="cal-head"><div>T2</div><div>T3</div><div>T4</div><div>T5</div><div>T6</div><div>T7</div><div>CN</div></div>
      <div class="cal-grid">${cells}</div>
      <div class="legend">
        <span><i style="background:var(--green)"></i>Ca ngày</span>
        <span><i style="background:#3d5af1"></i>Ca đêm</span>
        <span><i style="background:var(--purple)"></i>Phép</span>
        <span><i style="background:var(--red)"></i>Lễ</span>
        <span><i style="background:var(--orange)"></i>KL</span>
      </div>
      <p class="note">Bấm vào một ngày để chấm bù hoặc sửa.</p>
    </div>
    <div class="card">
      <h2>Tổng kết ${monthTitle(calMonth).toLowerCase()}</h2>
      <ul class="rows">
        <li><span class="k">Ngày đi làm</span><span class="v">${num(salary.workedDays)} ngày</span></li>
        <li><span class="k">Ngày công tính lương</span><span class="v">${num(salary.paidDays)} ngày</span></li>
        <li><span class="k">OT ngày / OT đêm</span><span class="v">${num(salary.dayOtHours)} / ${num(salary.nightOtHours)} giờ</span></li>
        <li><span class="k">Nghỉ phép / KL</span><span class="v">${num(salary.leaveDays)} / ${num(salary.klDays)} ngày</span></li>
        <li class="total"><span class="k">Lương dự kiến</span><span class="v">${money(displayNet(salary))}</span></li>
      </ul>
    </div>`;

  $('#calPrev').onclick = () => { calMonth = addMonths(calMonth, -1); renderCalendar(); };
  $('#calNext').onclick = () => { calMonth = addMonths(calMonth, 1); renderCalendar(); };
  $('#page-calendar').querySelectorAll('.cal-day[data-date]').forEach(btn => {
    btn.onclick = () => openDayEditor(parseKey(btn.dataset.date));
  });
}

/* ---------- sửa một ngày ---------- */
function openDayEditor(date) {
  const rec = recordOf(date);
  const autoShift = shiftOf(date);
  let type = rec ? rec.type : 'lam';
  let shift = rec ? rec.shift : autoShift;
  let ot = rec ? (rec.overtimeHours || 0) : 0;
  let units = rec && rec.units !== undefined ? rec.units : 1;

  const backdrop = $('#sheetBackdrop');
  const render = () => {
    $('#sheetContent').innerHTML = `
      <h3>${fullDate(date)}</h3>
      <p class="sub">${shiftModeLabel()}: ${SHIFT_LABEL[autoShift].toLowerCase()}${isShiftChangeSunday(date) ? ' · nghỉ đổi ca' : ''} · Hiện tại: ${esc(statusText(rec, date))}</p>
      <div class="seg" id="edType">
        ${Object.keys(TYPE_LABEL).map(t =>
          `<button data-type="${t}" class="${type === t ? 'active' : ''}">${{ lam: 'Đi làm', phep: 'Phép', le: 'Lễ', kl: 'KL' }[t]}</button>`).join('')}
      </div>
      ${type === 'lam' ? `
        <div class="seg" id="edShift">
          <button data-shift="ngay" class="${shift === 'ngay' ? 'active' : ''}">Ca ngày</button>
          <button data-shift="dem" class="${shift === 'dem' ? 'active' : ''}">Ca đêm</button>
        </div>
        <div class="stepper">
          <span class="lab">Tăng ca (OT)</span>
          <span class="ctl">
            <button id="edOtMinus" ${ot <= 0 ? 'disabled' : ''}>−</button>
            <span class="val">${num(ot)} giờ</span>
            <button id="edOtPlus">+</button>
          </span>
        </div>
        ${isSunday(date) ? '<p class="note">Chủ nhật để OT bằng 0 sẽ tính mặc định 11 giờ.</p>' : ''}
      ` : ''}
      ${type === 'kl' ? `
        <div class="seg" id="edUnits">
          <button data-units="0.5" class="${units === 0.5 ? 'active' : ''}">KL 0,5 ngày</button>
          <button data-units="1" class="${units === 1 ? 'active' : ''}">KL 1 ngày</button>
        </div>` : ''}
      <div style="height:14px"></div>
      <button class="btn btn-teal" id="edSave">Lưu ngày này</button>
      <div class="btn-row">
        ${rec ? '<button class="btn btn-danger-ghost" id="edDelete">Xóa chấm công</button>' : ''}
        <button class="btn btn-ghost" id="edClose">Đóng</button>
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
    if (plus) plus.onclick = () => { ot = Math.min(ot + 0.5, 12); render(); };
    if (minus) minus.onclick = () => { ot = Math.max(ot - 0.5, 0); render(); };
    $('#edSave').onclick = () => {
      saveRecord({
        dateKey: dateKey(date), type, shift,
        overtimeHours: type === 'lam' ? ot : 0,
        units: type === 'kl' ? units : 1
      });
      closeSheet(); renderAll(); toast('Đã lưu ' + shortDate(date));
    };
    const del = $('#edDelete');
    if (del) del.onclick = () => { deleteRecord(date); closeSheet(); renderAll(); toast('Đã xóa ' + shortDate(date)); };
    $('#edClose').onclick = closeSheet;
  };
  const closeSheet = () => { backdrop.hidden = true; };
  backdrop.onclick = e => { if (e.target === backdrop) closeSheet(); };
  backdrop.hidden = false;
  render();
}

/* ---------- tab Lương ---------- */
function renderSalary() {
  const r = calculateSalary(salaryMonth);
  const rows = [
    ['Lương cơ bản', money(r.salaryBase)],
    ['Lương tính OT', money(r.overtimeBase)],
    [`Ngày công (${num(r.paidDays)} / 26)`, money(r.basePay)],
    [`OT ca ngày ${num(r.dayOtHours)} giờ (150%)`, money(r.dayOtPay)],
    [`OT ca đêm ${num(r.nightOtHours)} giờ (150% / 215%)`, money(r.nightOtPay)],
    ['Phụ cấp ca đêm (30% × 6 giờ)', money(r.nightExtraPay)],
    [`Chủ nhật ${num(r.sundayHours)} giờ`, money(r.sundayPay)],
    [`Chuyên cần${r.klDays >= 0.5 ? ` (KL ${num(r.klDays)} ngày)` : ''}`, money(r.bonus)],
    ['Bảo hiểm 10,5%', '−' + money(r.insurance)],
    ['Công đoàn 0,5%', '−' + money(r.union)]
  ];
  $('#page-salary').innerHTML = `
    <div class="card salary-card">
      <div class="month-nav" style="margin-bottom:2px">
        <button id="salPrev" aria-label="Tháng trước" style="background:rgba(255,255,255,.2);color:#fff">‹</button>
        <h2 style="color:#fff">${monthTitle(salaryMonth)}</h2>
        <button id="salNext" aria-label="Tháng sau" style="background:rgba(255,255,255,.2);color:#fff">›</button>
      </div>
      <div class="lab">Lương thực nhận dự kiến</div>
      <div class="amount">${money(displayNet(r))}</div>
      <div class="meta">Đầu tháng lương dự kiến có thể thấp hoặc âm vì bảo hiểm tính đủ tháng, chấm đủ ngày sẽ lên dần.</div>
    </div>
    <div class="card">
      <h2>Chi tiết</h2>
      <ul class="rows">
        ${rows.map(([k, v]) => `<li><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></li>`).join('')}
        <li class="total"><span class="k">Thực nhận dự kiến</span><span class="v">${money(displayNet(r))}</span></li>
      </ul>
      <div style="height:12px"></div>
      <button class="btn btn-teal" id="btnCopySalary">Sao chép bảng lương</button>
    </div>
    <div class="card">
      <h2>Quy tắc tính</h2>
      <p class="note" style="margin-top:0">Công chuẩn 26 ngày · chuyên cần 400.000đ, KL 0,5 đến dưới 1,5 ngày trừ 200.000đ, từ 1,5 ngày trừ hết · bảo hiểm 10,5% và công đoàn 0,5% lương cơ bản · OT ca ngày 150%, OT ca đêm 2 giờ đầu 150% phần sau 215% · Chủ nhật ca ngày 200%, ca đêm 280% · phụ cấp ca đêm 30% × 6 giờ · phép năm cộng 1 ngày vào ngày 16 hằng tháng.</p>
    </div>`;

  $('#salPrev').onclick = () => { salaryMonth = addMonths(salaryMonth, -1); renderSalary(); };
  $('#salNext').onclick = () => { salaryMonth = addMonths(salaryMonth, 1); renderSalary(); };
  $('#btnCopySalary').onclick = async () => {
    const text = [`Bảng lương ${monthTitle(salaryMonth).toLowerCase()} (dự kiến)`,
      ...rows.map(([k, v]) => `- ${k}: ${v}`),
      `- Thực nhận dự kiến: ${money(displayNet(r))}`].join('\n');
    try { await navigator.clipboard.writeText(text); toast('Đã sao chép bảng lương'); }
    catch (e) { toast('Máy không cho sao chép tự động'); }
  };
}

/* ---------- tab Cài đặt ---------- */
function renderSettings() {
  const now = new Date();
  const setting = salarySetting(now);
  const leave = leaveBalance(now);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;

  $('#page-settings').innerHTML = `
    <div class="card">
      <h2>Lịch ca</h2>
      <div class="field" style="border-bottom:0">
        <label for="toggleTwoShifts">Làm 2 ca (xoay 2 tuần)</label>
        <label class="switch">
          <input type="checkbox" id="toggleTwoShifts" ${data.shiftMode !== 'ngay' ? 'checked' : ''}>
          <span class="slider"></span>
        </label>
      </div>
      <p class="note">${data.shiftMode === 'ngay'
        ? 'Đang tắt: chuyên ca ngày, mọi ngày tự nhận ca ngày.'
        : 'Đang bật: xoay ca ngày / ca đêm mỗi 2 tuần.'} Đổi lịch ca chỉ đổi ca tự nhận từ nay, các ngày đã chấm giữ nguyên.</p>
    </div>

    <div class="card">
      <h2>Lương từ tháng này trở đi</h2>
      <p class="sub">Đổi lương chỉ áp dụng từ tháng hiện tại, các tháng cũ giữ nguyên.</p>
      <div class="field">
        <label for="inBase">Lương cơ bản</label>
        <span class="input-wrap"><input id="inBase" inputmode="numeric" value="${grouped(String(Math.round(setting.base)))}"><span class="unit">đ</span></span>
      </div>
      <div class="field">
        <label for="inOtBase">Lương tính OT</label>
        <span class="input-wrap"><input id="inOtBase" inputmode="numeric" value="${grouped(String(Math.round(setting.overtimeBase)))}"><span class="unit">đ</span></span>
      </div>
      <div style="height:12px"></div>
      <button class="btn btn-teal" id="btnSaveSalary">Lưu lương</button>
      <p class="note">Số đang hiện là số mẫu. Hãy đặt lương thật của bạn vào đây.</p>
    </div>

    <div class="card">
      <h2>Phép năm</h2>
      <p class="sub">${leave === null ? 'Chưa đặt số phép.' : `Hiện còn ${num(leave)} ngày. Mỗi tháng cộng 1 ngày vào ngày 16.`}</p>
      <div class="field">
        <label for="inLeave">Phép còn lại hôm nay</label>
        <span class="input-wrap"><input id="inLeave" inputmode="decimal" placeholder="Ví dụ 8,5" style="width:120px"><span class="unit">ngày</span></span>
      </div>
      <div style="height:12px"></div>
      <button class="btn btn-ghost" id="btnSaveLeave">Đặt số phép còn lại</button>
    </div>

    <div class="card">
      <h2>Cài vào màn hình chính</h2>
      ${isStandalone
        ? '<p class="sub" style="margin-bottom:0">Bạn đang mở bản đã cài vào màn hình chính. Dùng offline được.</p>'
        : `<p class="sub">Cài vào màn hình chính để mở như app và dùng offline.</p>
           <button class="btn btn-green" id="btnInstall">Cài vào màn hình chính</button>
           <p class="note">iPhone: bấm nút Chia sẻ trong Safari rồi chọn “Thêm vào Màn hình chính”. Android: bấm nút trên hoặc menu ⋮ rồi chọn “Cài đặt ứng dụng”.</p>`}
    </div>

    <div class="card">
      <h2>Sao lưu dữ liệu</h2>
      <p class="sub">Dữ liệu chỉ lưu trên máy này. Xóa dữ liệu trình duyệt hoặc đổi máy sẽ mất, nên thỉnh thoảng hãy xuất file sao lưu.</p>
      <div class="btn-row" style="margin-top:0">
        <button class="btn btn-ghost" id="btnExport">Xuất dữ liệu</button>
        <button class="btn btn-ghost" id="btnImport">Nhập dữ liệu</button>
      </div>
      <input type="file" id="fileImport" accept="application/json,.json" hidden>
      <p class="note">Nhập file sẽ thay toàn bộ dữ liệu hiện tại bằng dữ liệu trong file.</p>
    </div>

    <div class="card">
      <h2>PhanKen Chấm Công</h2>
      <p class="note" style="margin-top:0">Bản web PWA 1.4.1 · chấm công, tăng ca, phép, lễ, KL và tính lương làm 2 ca xoay 2 tuần hoặc chuyên ca ngày. Không cần tài khoản, dữ liệu không gửi đi đâu.</p>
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
    if (!base || !overtimeBase) { toast('Nhập đủ lương cơ bản và lương OT'); return; }
    const key = monthKey(new Date());
    data.salaryHistory = data.salaryHistory.filter(e => e.fromMonth !== key);
    data.salaryHistory.push({ fromMonth: key, base, overtimeBase });
    data.salaryHistory.sort((a, b) => a.fromMonth < b.fromMonth ? -1 : 1);
    saveData(); renderAll(); toast('Đã lưu lương');
  };

  $('#btnSaveLeave').onclick = () => {
    const raw = $('#inLeave').value.trim().replace(',', '.');
    const value = Number(raw);
    if (raw === '' || Number.isNaN(value) || value < 0) { toast('Nhập số phép, ví dụ 8,5'); return; }
    data.leaveBalance = value;
    data.leaveBalanceSetDate = dateKey(new Date());
    saveData(); renderAll(); toast('Đã đặt số phép còn lại');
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
  renderHero();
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
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* mở file trực tiếp thì bỏ qua */ });
  });
}

renderAll();
