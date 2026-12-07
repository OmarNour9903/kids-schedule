// مراجعة المواعيد: كل موعد في يوم بيظهر ومعاه "إلغاء اليوم ده" ولينك لصفحة الموعد.
// الإلغاء مش بيتنفذ على طول: بيتجمع، ويظهر في الملخص، ويتنفذ كله مرة واحدة مع التأكيد.
// بتستخدمها صفحة مراجعة الأسبوع، وفورم إضافة وتعديل الموعد (مواعيد تانية في نفس اليوم).
import { db, doc, serverTimestamp } from "./firebase.js";
import { escapeHtml } from "./ui.js";
import { childNames } from "./data.js";
import { exceptionId } from "./schedule.js";
import { childColorClass, childColorIndexMap } from "./day-ring.js";
import { formatDayLong, formatTime, weekdayOf, addDays, daysBetween, todayKey } from "./dates.js";
import { APPOINTMENT_TYPES } from "./strings.js";

// المفتاح بتاع الموعد في يوم معين
export const occKey = (occ) => exceptionId(occ.appointment.id, occ.date);

// أول يوم في الأسبوع (السبت) لأي يوم
export function weekStartOf(date) {
  return addDays(date, -((weekdayOf(date) + 1) % 7));
}

export function dayHeading(date) {
  const diff = daysBetween(todayKey(), date);
  const prefix = diff === 0 ? "النهارده · " : diff === 1 ? "بكرة · " : "";
  return `${prefix}${formatDayLong(date)}`;
}

function timesText(d) {
  if (d.type === "travel") return `${APPOINTMENT_TYPES.travel} الساعة ${formatTime(d.startTime)}`;
  const go = `ذهاب ${formatTime(d.startTime)}`;
  return d.returnTime ? `${go} · عودة ${formatTime(d.returnTime)}` : go;
}

// سطر الموعد في الملخص
export function occLine(occ, children) {
  return `${childNames(occ.data.childIds, children)}، ${formatDayLong(occ.date)} (${timesText(occ.data)})`;
}

// كارت الموعد في المراجعة
// toCancel: الموعد متعلّم إنه هيتلغي. options.familyId عشان لون الولد
export function reviewItemHtml(occ, { children, familyId, toCancel = false }) {
  const d = occ.data;
  const stripe = childColorClass(familyId, d.childIds, childColorIndexMap([{ familyId, children }]));
  const link = `appointment.html?id=${encodeURIComponent(occ.appointment.id)}&date=${occ.date}`;
  const repeating = occ.appointment.repeatWeekly;
  const places = d.type === "travel"
    ? `${d.pickup?.name || ""} ← ${d.dropoff?.name || ""}`
    : `${d.pickup?.name || ""} ← ${d.dropoff?.name || ""}${d.returnTime ? ` ← ${(d.returnPlace || d.pickup)?.name || ""}` : ""}`;

  const badges = [];
  if (repeating) badges.push('<span class="badge text-bg-light"><i class="bi bi-arrow-repeat"></i> كل أسبوع</span>');
  if (d.type === "extra") badges.push(`<span class="badge text-bg-warning">${APPOINTMENT_TYPES.extra}</span>`);
  if (occ.cancelled) badges.push('<span class="badge text-bg-secondary">ملغي</span>');
  if (toCancel) badges.push('<span class="badge text-bg-danger">هيتلغي</span>');

  const actions = occ.cancelled
    ? ""
    : `
      <div class="d-flex flex-wrap gap-2 mt-1">
        <button type="button" class="btn btn-sm ${toCancel ? "btn-outline-secondary" : "btn-outline-danger"}" data-review-cancel="${escapeHtml(occKey(occ))}">
          ${toCancel ? '<i class="bi bi-arrow-counterclockwise"></i> تراجع عن الإلغاء' : '<i class="bi bi-x-circle"></i> إلغاء اليوم ده'}
        </button>
        <a class="btn btn-sm btn-outline-secondary" href="${link}" data-review-open>
          <i class="bi bi-pencil"></i> ${repeating ? "تعديل أو إلغاء كل الأسابيع" : "تعديل الموعد"}
        </a>
      </div>`;

  return `
    <li class="list-group-item p-0">
      <div class="appointment-item review-item ${stripe}${occ.cancelled || toCancel ? " cancelled" : ""}">
        <div class="d-flex justify-content-between align-items-start gap-2">
          <span class="leg-kids">${escapeHtml(childNames(d.childIds, children))}</span>
          <span class="d-flex flex-wrap justify-content-end gap-1">${badges.join("")}</span>
        </div>
        <div class="small"><bdi>${timesText(d)}</bdi></div>
        <div class="small text-muted"><i class="bi bi-geo-alt"></i> ${escapeHtml(places)}</div>
        ${d.notes ? `<div class="appointment-note small"><i class="bi bi-sticky"></i> ${escapeHtml(d.notes)}</div>` : ""}
        ${actions}
      </div>
    </li>`;
}

// إلغاء الموعد في اليوم ده بس، جوه batch (نفس اللي بيعمله زرار "إلغاء اليوم ده" في صفحة الموعد)
export function addCancelToBatch(batch, familyId, occ, user) {
  batch.set(doc(db, "families", familyId, "occurrences", occKey(occ)), {
    appointmentId: occ.appointment.id,
    date: occ.date,
    cancelled: true,
    updatedBy: user.uid,
    updatedAt: serverTimestamp()
  }, { merge: true });
}

// تنبيه لو المستخدم هيخرج من الصفحة وعنده إلغاءات لسه ما اتأكدتش
export function leaveWarning(count) {
  return `عندك ${count === 1 ? "إلغاء واحد" : `${count} إلغاءات`} لسه ما اتأكدش، ولو خرجت دلوقتي مش هيتنفذ. تخرج برضو؟`;
}
