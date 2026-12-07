// التقويم الشهري: كل يوم عليه عدد مواعيده، ولما تدوس على يوم تظهر مواعيده
import { db, collection, doc, onSnapshot } from "../firebase.js";
import { requireSession } from "../session.js";
import { renderNav } from "../nav.js";
import { escapeHtml, showAlert, revealPage, pendingBadge } from "../ui.js";
import { watchFamilyData, childNames, isLegPending, legBadge } from "../data.js";
import { offlineRangeNote } from "../offline.js";
import { weekStartOf } from "../review.js";
import { legsInRange, exceptionId, occurrencesInRange } from "../schedule.js";
import { renderDayRing, childColorIndexMap, childColorClass } from "../day-ring.js";
import { toKey, todayKey, formatDayLong, formatTime, monthTitle } from "../dates.js";
import { APPOINTMENT_TYPES, LEG_LABELS, MANAGER_ROLES, errorMessage } from "../strings.js";

const session = await requireSession();
const { familyId, member } = session;

// السواق بيفتح على مشاويره، والتقويم من القايمة
const startParams = new URLSearchParams(location.search);
if (member.role === "driver" && !startParams.has("calendar") && !startParams.has("date")) {
  location.replace("driver.html");
  await new Promise(() => {});
}
renderNav(session);
const canManage = MANAGER_ROLES.includes(member.role);

const monthTitleEl = document.getElementById("month-title");
const headEl = document.getElementById("calendar-head");
const daysEl = document.getElementById("calendar-days");
const dayTitleEl = document.getElementById("day-title");
const dayListEl = document.getElementById("day-list");
const addBtn = document.getElementById("add-appointment");
const hintEl = document.getElementById("setup-hint");
const alertBox = document.getElementById("calendar-alert");

// الأسبوع في مصر بيبدأ يوم السبت
const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5];
const SHORT_DAYS = ["أحد", "اثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة", "سبت"];

const params = new URLSearchParams(location.search);
let selected = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") || "") ? params.get("date") : todayKey();
let viewYear = Number(selected.slice(0, 4));
let viewMonth = Number(selected.slice(5, 7)) - 1;
let data = null;

headEl.innerHTML = WEEK_ORDER.map((d) => `<div class="calendar-head-cell">${SHORT_DAYS[d]}</div>`).join("");
addBtn.classList.toggle("d-none", !canManage);

function monthRange() {
  const first = new Date(viewYear, viewMonth, 1, 12);
  const last = new Date(viewYear, viewMonth + 1, 0, 12);
  return { first, last, from: toKey(first), to: toKey(last) };
}

function renderCalendar() {
  const { first, last, from, to } = monthRange();
  monthTitleEl.textContent = monthTitle(viewYear, viewMonth);

  const counts = new Map();
  legsInRange(data.appointments, data.exceptions, from, to)
    .filter((leg) => !leg.cancelled)
    .forEach((leg) => counts.set(leg.occ.date, (counts.get(leg.occ.date) || 0) + 1));

  const leading = WEEK_ORDER.indexOf(first.getDay());
  const cells = Array.from({ length: leading }, () => '<div class="calendar-cell empty"></div>');
  const today = todayKey();

  for (let day = 1; day <= last.getDate(); day++) {
    const key = toKey(new Date(viewYear, viewMonth, day, 12));
    const count = counts.get(key) || 0;
    const classes = ["calendar-cell"];
    if (key === today) classes.push("today");
    if (key === selected) classes.push("selected");
    if (key < today) classes.push("past");
    cells.push(`
      <button type="button" class="${classes.join(" ")}" data-date="${key}" aria-label="${formatDayLong(key)}، ${count} مشاوير">
        <span class="calendar-day-number">${day}</span>
        ${count ? `<span class="calendar-count">${count}</span>` : ""}
      </button>`);
  }
  daysEl.innerHTML = cells.join("");
}

// كل مشوار (ذهاب أو عودة) بيظهر كبند لوحده في مواعيد اليوم
function legItem(leg) {
  const { occ } = leg;
  const d = occ.data;
  // شارة نوع المشوار (ذهاب / عودة / سفر). اسمها legTag عشان ماتلخبطش مع legBadge (حالة المشوار)
  const legTag = d.type === "travel"
    ? `<span class="badge text-bg-dark">${APPOINTMENT_TYPES.travel}${occ.travel ? ` ${occ.travel.day}/${occ.travel.total}` : ""}</span>`
    : `<span class="badge ${leg.leg === "go" ? "text-bg-primary" : "text-bg-secondary"}">${LEG_LABELS[leg.leg]}</span>`;
  const typeBadge = d.type === "extra" ? `<span class="badge text-bg-warning">${APPOINTMENT_TYPES.extra}</span>` : "";
  const repeatIcon = occ.appointment.repeatWeekly ? '<i class="bi bi-arrow-repeat text-muted" title="متكرر كل أسبوع"></i>' : "";
  const editedBadge = occ.exception && occ.exception.overrides ? '<span class="badge text-bg-info">متعدّل اليوم ده</span>' : "";
  const pending = isLegPending(leg, data) ? pendingBadge() : "";
  // الملغي (لليوم كله أو المشوار لوحده) بيبان دايماً، وباقي الحالات لو مش "مجدول"
  const badge = legBadge(leg, data);
  const statusBadge = leg.cancelled || leg.status !== "scheduled"
    ? `<span class="badge ${badge.badge}">${escapeHtml(badge.label)}</span>`
    : "";

  const stripe = childColorClass(familyId, d.childIds, childColorIndexMap([{ familyId, children: data.children }]));

  return `
    <li class="list-group-item p-0">
      <a class="appointment-item ${stripe}${leg.cancelled ? " cancelled" : ""}" href="appointment.html?id=${encodeURIComponent(occ.appointment.id)}&date=${occ.date}">
        <div class="d-flex justify-content-between align-items-center gap-2">
          <span class="d-flex align-items-center gap-2"><bdi class="leg-time">${formatTime(leg.time)}</bdi>${legTag}</span>
          <span class="d-flex flex-wrap justify-content-end gap-1 align-items-center">${repeatIcon}${typeBadge}${statusBadge}${editedBadge}${pending}</span>
        </div>
        <div class="leg-kids">${escapeHtml(childNames(d.childIds, data.children))}</div>
        <div class="small text-muted">
          <i class="bi bi-geo-alt"></i> ${escapeHtml(leg.from?.name || "")} ← ${escapeHtml(leg.to?.name || "")}
        </div>
        ${d.notes ? `<div class="appointment-note small mt-1"><i class="bi bi-sticky"></i> ${escapeHtml(d.notes)}</div>` : ""}
        ${commentsHtml(occ)}
      </a>
    </li>`;
}

// تعليقات الأعضاء على الموعد في اليوم ده: آخر 3، والباقي عدد
const MAX_COMMENTS = 3;
let commentsByOccurrence = new Map();

function commentsHtml(occ) {
  const list = commentsByOccurrence.get(exceptionId(occ.appointment.id, occ.date)) || [];
  if (!list.length) return "";
  const shown = list.slice(-MAX_COMMENTS);
  const more = list.length - shown.length;
  return `
    <div class="appointment-comments small mt-1">
      ${more ? `<div class="text-muted">و${more} تعليقات أقدم</div>` : ""}
      ${shown.map((c) => `<div><i class="bi bi-chat-left-text"></i> <strong>${escapeHtml(c.authorName)}:</strong> ${escapeHtml(c.text)}</div>`).join("")}
    </div>`;
}

// الدايرة لليوم المختار
function renderRing() {
  document.getElementById("ring-date").textContent = selected === todayKey() ? `النهارده · ${formatDayLong(selected)}` : formatDayLong(selected);
  renderDayRing(document.getElementById("day-ring"), {
    date: selected,
    families: [{
      familyId,
      familyName: session.family.name,
      children: data.children,
      occurrences: occurrencesInRange(data.appointments, data.exceptions, selected, selected)
    }]
  });
}

function renderDay() {
  renderRing();
  dayTitleEl.textContent = formatDayLong(selected);
  addBtn.href = `appointment-form.html?date=${selected}`;
  const list = legsInRange(data.appointments, data.exceptions, selected, selected);
  const note = offlineRangeNote(selected);
  dayListEl.innerHTML = (note ? `<li class="list-group-item list-group-item-warning small">${note}</li>` : "")
    + (list.length
      ? list.map(legItem).join("")
      : '<li class="list-group-item text-muted">مفيش مواعيد اليوم ده.</li>');
}

// النت قطع أو رجع: نحدّث تنبيه الأيام المضمونة أوفلاين
["online", "offline"].forEach((name) => window.addEventListener(name, () => { if (data) renderDay(); }));

function renderHint() {
  if (!canManage) return;
  let message = "";
  if (!data.children.some((c) => !c.deleted)) message = 'ابدأ بإضافة الأولاد من صفحة <a href="children.html">الأولاد</a>، وبعدين ضيف المواعيد.';
  else if (!data.places.some((p) => !p.deleted)) message = 'ضيف الأماكن اللي بتتكرر (البيت، المدرسة، النادي) من صفحة <a href="places.html">الأماكن</a> عشان إضافة المواعيد تبقى أسرع.';
  hintEl.innerHTML = message;
  hintEl.classList.toggle("d-none", !message);
}

function render() {
  renderCalendar();
  renderDay();
  renderHint();
}

function shiftMonth(delta) {
  viewMonth += delta;
  if (viewMonth < 0) { viewMonth = 11; viewYear -= 1; }
  if (viewMonth > 11) { viewMonth = 0; viewYear += 1; }
  renderCalendar();
}

document.getElementById("prev-month").addEventListener("click", () => shiftMonth(-1));
document.getElementById("next-month").addEventListener("click", () => shiftMonth(1));
document.getElementById("go-today").addEventListener("click", () => {
  selected = todayKey();
  viewYear = Number(selected.slice(0, 4));
  viewMonth = Number(selected.slice(5, 7)) - 1;
  render();
});

daysEl.addEventListener("click", (event) => {
  const cell = event.target.closest("[data-date]");
  if (!cell) return;
  selected = cell.dataset.date;
  history.replaceState(null, "", `?date=${selected}`);
  renderCalendar();
  renderDay();
  dayTitleEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
});

onSnapshot(collection(db, "families", familyId, "comments"), (snapshot) => {
  const map = new Map();
  snapshot.docs.map((d) => d.data()).filter((c) => !c.deleted)
    .sort((a, b) => (a.clientAt || "").localeCompare(b.clientAt || ""))
    .forEach((c) => {
      const key = exceptionId(c.appointmentId, c.date);
      map.set(key, [...(map.get(key) || []), c]);
    });
  commentsByOccurrence = map;
  if (data) renderDay();
}, () => {});

// كارت مراجعة الأسبوع (لأولياء الأمر): بيظهر لحد ما حد يراجع الأسبوع ده.
// لو المراجعة اتسجلت على الموبايل بس (السيرفر رفض)، الكارت بيختفي على الموبايل ده
function renderReviewCard(review) {
  const cardEl = document.getElementById("review-card");
  const weekStart = weekStartOf(todayKey());
  let local = false;
  try {
    local = localStorage.getItem(`review-${familyId}-${weekStart}`) === "1";
  } catch (error) {
    local = false;
  }
  if (review || local) {
    cardEl.innerHTML = `
      <p class="small text-muted mb-3">
        <i class="bi bi-clipboard-check"></i> مواعيد الأسبوع اتراجعت${review?.reviewedByName ? `، راجعها ${escapeHtml(review.reviewedByName)}` : ""}.
        <a href="review.html">راجع تاني</a>
      </p>`;
  } else {
    cardEl.innerHTML = `
      <section class="card shadow-sm mb-4 review-card">
        <div class="card-body d-flex flex-wrap align-items-center justify-content-between gap-2">
          <div>
            <h2 class="h6 fw-semibold mb-1"><i class="bi bi-clipboard-check"></i> راجع مواعيد الأسبوع</h2>
            <p class="small text-muted mb-0">اتأكد إن مواعيد الـ 7 أيام الجاية لسه صح، والغي اللي مش هيحصل.</p>
          </div>
          <a class="btn btn-primary btn-sm" href="review.html">ابدأ المراجعة</a>
        </div>
      </section>`;
  }
  cardEl.classList.remove("d-none");
}

if (canManage) {
  onSnapshot(doc(db, "families", familyId, "reviews", weekStartOf(todayKey())),
    (snapshot) => renderReviewCard(snapshot.exists() ? snapshot.data() : null),
    () => renderReviewCard(null));
}

watchFamilyData(familyId, (state) => {
  const first = !data;
  data = state;
  render();
  if (first) revealPage();
}, (error) => {
  showAlert(alertBox, errorMessage(error));
  revealPage();
});
