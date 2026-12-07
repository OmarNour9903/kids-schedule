// مراجعة المواعيد: كل موعد في يوم بيظهر ومعاه "تعديل اليوم ده" و"إلغاء اليوم ده" ولينك لصفحة الموعد،
// وكل يوم فيه "موعد في اليوم ده" لإضافة موعد إضافي لأي ولد.
// التغييرات مش بتتنفذ على طول: بتتجمع في مسودة (draft)، وتظهر في الملخص، وتتنفذ كلها في batch واحد مع التأكيد.
// بتستخدمها صفحة مراجعة الأسبوع، وفورم إضافة وتعديل الموعد (مواعيد تانية في نفس اليوم).
import { db, doc, collection, serverTimestamp } from "./firebase.js";
import { escapeHtml } from "./ui.js";
import { childNames } from "./data.js";
import { exceptionId, findConflicts } from "./schedule.js";
import { childColorClass, childColorIndexMap } from "./day-ring.js";
import { formatDayLong, formatTime, weekdayOf, addDays, daysBetween, todayKey, timeToMinutes } from "./dates.js";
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

function placesText(d) {
  const go = `${d.pickup?.name || ""} ← ${d.dropoff?.name || ""}`;
  if (d.type === "travel" || !d.returnTime) return go;
  return `${go} ← ${(d.returnPlace || d.pickup)?.name || ""}`;
}

// سطر الموعد في الملخص
export function occLine(occ, children) {
  return `${childNames(occ.data.childIds, children)}، ${formatDayLong(occ.date)} (${timesText(occ.data)})`;
}

// ---------- المسودة ----------

// cancels: key => occ، edits: key => { occ, values }، adds: [{ id, date, values }]
export function createDraft() {
  return { cancels: new Map(), edits: new Map(), adds: [] };
}

export const draftSize = (draft) => draft.cancels.size + draft.edits.size + draft.adds.length;

// الموعد بعد التعديل اللي في المسودة (للعرض والملخص)
const editedOcc = (edit) => ({ ...edit.occ, data: { ...edit.occ.data, ...edit.values } });

// تنظيف المسودة لو الموعد اتشال أو اتلغى من مكان تاني وهي مفتوحة
export function syncDraft(draft, occs) {
  const byKey = new Map(occs.map((o) => [occKey(o), o]));
  [draft.cancels, draft.edits].forEach((map) => {
    [...map.keys()].forEach((key) => {
      const fresh = byKey.get(key);
      if (!fresh || fresh.cancelled) map.delete(key);
      else if (map === draft.cancels) map.set(key, fresh);
      else map.get(key).occ = fresh;
    });
  });
}

export function toggleCancel(draft, occ) {
  const key = occKey(occ);
  if (draft.cancels.has(key)) {
    draft.cancels.delete(key);
  } else {
    draft.cancels.set(key, occ);
    draft.edits.delete(key);
  }
}

// ---------- العرض ----------

// كارت الموعد في المراجعة. familyId عشان لون الولد
export function reviewItemHtml(occ, { children, familyId, draft }) {
  const key = occKey(occ);
  const edit = draft.edits.get(key);
  const toCancel = draft.cancels.has(key);
  const d = edit ? editedOcc(edit).data : occ.data;
  const stripe = childColorClass(familyId, d.childIds, childColorIndexMap([{ familyId, children }]));
  const link = `appointment.html?id=${encodeURIComponent(occ.appointment.id)}&date=${occ.date}`;
  const repeating = occ.appointment.repeatWeekly;
  const travel = d.type === "travel";

  const badges = [];
  if (repeating) badges.push('<span class="badge text-bg-light"><i class="bi bi-arrow-repeat"></i> كل أسبوع</span>');
  if (d.type === "extra") badges.push(`<span class="badge text-bg-warning">${APPOINTMENT_TYPES.extra}</span>`);
  if (occ.cancelled) badges.push('<span class="badge text-bg-secondary">ملغي</span>');
  if (toCancel) badges.push('<span class="badge text-bg-danger">هيتلغي</span>');
  if (edit) badges.push('<span class="badge text-bg-info">هيتعدل</span>');

  let actions = "";
  if (!occ.cancelled) {
    const buttons = [];
    if (!toCancel && !travel) {
      buttons.push(`<button type="button" class="btn btn-sm btn-outline-primary" data-review-edit="${escapeHtml(key)}"><i class="bi bi-pencil-square"></i> ${edit ? "عدّل تاني" : "تعديل اليوم ده"}</button>`);
    }
    if (edit) {
      buttons.push(`<button type="button" class="btn btn-sm btn-outline-secondary" data-review-undo-edit="${escapeHtml(key)}"><i class="bi bi-arrow-counterclockwise"></i> تراجع عن التعديل</button>`);
    } else {
      buttons.push(`<button type="button" class="btn btn-sm ${toCancel ? "btn-outline-secondary" : "btn-outline-danger"}" data-review-cancel="${escapeHtml(key)}">
        ${toCancel ? '<i class="bi bi-arrow-counterclockwise"></i> تراجع عن الإلغاء' : '<i class="bi bi-x-circle"></i> إلغاء اليوم ده'}
      </button>`);
    }
    buttons.push(`<a class="btn btn-sm btn-outline-secondary" href="${link}" data-review-open>
      <i class="bi bi-box-arrow-up-left"></i> ${repeating ? "تعديل أو إلغاء كل الأسابيع" : "افتح الموعد"}
    </a>`);
    actions = `<div class="d-flex flex-wrap gap-2 mt-1">${buttons.join("")}</div>`;
  }

  return `
    <li class="list-group-item p-0">
      <div class="appointment-item review-item ${stripe}${occ.cancelled || toCancel ? " cancelled" : ""}">
        <div class="d-flex justify-content-between align-items-start gap-2">
          <span class="leg-kids">${escapeHtml(childNames(d.childIds, children))}</span>
          <span class="d-flex flex-wrap justify-content-end gap-1">${badges.join("")}</span>
        </div>
        <div class="small"><bdi>${timesText(d)}</bdi></div>
        <div class="small text-muted"><i class="bi bi-geo-alt"></i> ${escapeHtml(placesText(d))}</div>
        ${d.notes ? `<div class="appointment-note small"><i class="bi bi-sticky"></i> ${escapeHtml(d.notes)}</div>` : ""}
        ${actions}
      </div>
    </li>`;
}

// كارت موعد جديد لسه في المسودة
export function draftAddHtml(add, { children, familyId }) {
  const d = { ...add.values, type: "extra" };
  const stripe = childColorClass(familyId, d.childIds, childColorIndexMap([{ familyId, children }]));
  return `
    <li class="list-group-item p-0">
      <div class="appointment-item review-item ${stripe}">
        <div class="d-flex justify-content-between align-items-start gap-2">
          <span class="leg-kids">${escapeHtml(childNames(d.childIds, children))}</span>
          <span class="d-flex flex-wrap justify-content-end gap-1">
            <span class="badge text-bg-warning">${APPOINTMENT_TYPES.extra}</span>
            <span class="badge text-bg-success">هيتضاف</span>
          </span>
        </div>
        <div class="small"><bdi>${timesText(d)}</bdi></div>
        <div class="small text-muted"><i class="bi bi-geo-alt"></i> ${escapeHtml(placesText(d))}</div>
        ${d.notes ? `<div class="appointment-note small"><i class="bi bi-sticky"></i> ${escapeHtml(d.notes)}</div>` : ""}
        <div class="d-flex flex-wrap gap-2 mt-1">
          <button type="button" class="btn btn-sm btn-outline-primary" data-review-edit-add="${add.id}"><i class="bi bi-pencil-square"></i> تعديل</button>
          <button type="button" class="btn btn-sm btn-outline-danger" data-review-remove-add="${add.id}"><i class="bi bi-trash"></i> شيله</button>
        </div>
      </div>
    </li>`;
}

export function addButtonHtml(date) {
  return `<button type="button" class="btn btn-sm btn-outline-primary" data-review-add="${date}"><i class="bi bi-plus-lg"></i> موعد في اليوم ده</button>`;
}

// ---------- نافذة تعديل يوم أو إضافة موعد ----------

let dialogEl = null;

function ensureDialog() {
  if (dialogEl) return;
  dialogEl = document.createElement("div");
  dialogEl.className = "modal fade";
  dialogEl.tabIndex = -1;
  dialogEl.setAttribute("aria-hidden", "true");
  dialogEl.innerHTML = `
    <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable">
      <form class="modal-content" novalidate>
        <div class="modal-header">
          <h2 class="modal-title h5" data-qd-title></h2>
          <button type="button" class="btn-close ms-0 me-auto" data-bs-dismiss="modal" aria-label="إغلاق"></button>
        </div>
        <div class="modal-body d-grid gap-3">
          <p class="small text-muted mb-0" data-qd-subtitle></p>
          <div data-qd-children-field>
            <div class="form-label fw-semibold">الأولاد</div>
            <div class="d-flex flex-wrap gap-2" data-qd-children></div>
            <div class="small text-danger d-none" data-qd-children-error>اختار ولد واحد على الأقل</div>
          </div>
          <div class="row g-2">
            <div class="col-6">
              <label class="form-label fw-semibold" for="qd-start">معاد الذهاب</label>
              <input type="time" class="form-control" id="qd-start" name="startTime" required>
              <div class="invalid-feedback">اكتب معاد الذهاب</div>
            </div>
            <div class="col-6">
              <label class="form-label fw-semibold" for="qd-return">معاد العودة <span class="small text-muted">(اختياري)</span></label>
              <input type="time" class="form-control" id="qd-return" name="returnTime">
              <div class="invalid-feedback">العودة لازم تبقى بعد الذهاب</div>
            </div>
          </div>
          <div>
            <label class="form-label fw-semibold" for="qd-pickup">مكان الاستلام</label>
            <select class="form-select" id="qd-pickup" name="pickup" required></select>
            <div class="invalid-feedback">اختار مكان الاستلام</div>
          </div>
          <div>
            <label class="form-label fw-semibold" for="qd-dropoff">مكان التوصيل</label>
            <select class="form-select" id="qd-dropoff" name="dropoff" required></select>
            <div class="invalid-feedback">اختار مكان التوصيل</div>
          </div>
          <div class="d-none" data-qd-return-field>
            <label class="form-label fw-semibold" for="qd-returnPlace">مكان العودة</label>
            <select class="form-select" id="qd-returnPlace" name="returnPlace"></select>
            <div class="invalid-feedback">اختار مكان العودة</div>
          </div>
          <div>
            <label class="form-label fw-semibold" for="qd-notes">ملاحظات <span class="small text-muted">(اختياري)</span></label>
            <textarea class="form-control" id="qd-notes" name="notes" rows="2" maxlength="300"></textarea>
          </div>
          <p class="small text-muted mb-0">مكان مش محفوظ؟ ضيفه الأول من صفحة <a href="places.html">الأماكن</a>.</p>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">رجوع</button>
          <button type="submit" class="btn btn-primary">تمام</button>
        </div>
      </form>
    </div>`;
  document.body.appendChild(dialogEl);
}

function placeValue(place, places) {
  if (!place) return "";
  return place.placeId && places.some((p) => p.id === place.placeId) ? `saved:${place.placeId}` : "current";
}

function fillPlaces(select, current, places) {
  const options = ['<option value="">اختار...</option>'];
  places.slice().sort((a, b) => a.name.localeCompare(b.name, "ar"))
    .forEach((p) => options.push(`<option value="saved:${p.id}">${escapeHtml(p.name)}</option>`));
  if (current && placeValue(current, places) === "current") {
    options.push(`<option value="current">${escapeHtml(current.name)} (مكان مش محفوظ)</option>`);
  }
  select.innerHTML = options.join("");
  select.value = placeValue(current, places);
}

function readPlace(select, current, places) {
  if (select.value === "current") return current;
  if (!select.value.startsWith("saved:")) return null;
  const p = places.find((x) => x.id === select.value.slice(6));
  return p ? { placeId: p.id, name: p.name, lat: p.lat ?? null, lng: p.lng ?? null, mapsUrl: p.mapsUrl || null } : null;
}

// بتفتح النافذة وبترجع القيم الجديدة، أو null لو رجع.
// chooseChildren: إضافة موعد (بيختار الأولاد)، غير كده تعديل يوم (الأولاد زي ما هم)
export function openDayDialog({ title, subtitle, children, places, initial = {}, chooseChildren = false }) {
  ensureDialog();
  const form = dialogEl.querySelector("form");
  const activePlaces = places.filter((p) => !p.deleted);
  const returnField = dialogEl.querySelector("[data-qd-return-field]");
  const childrenError = dialogEl.querySelector("[data-qd-children-error]");

  dialogEl.querySelector("[data-qd-title]").textContent = title;
  dialogEl.querySelector("[data-qd-subtitle]").textContent = subtitle;
  dialogEl.querySelector("[data-qd-children-field]").classList.toggle("d-none", !chooseChildren);
  const activeChildren = children.filter((c) => !c.deleted);
  dialogEl.querySelector("[data-qd-children]").innerHTML = activeChildren.length
    ? activeChildren.map((c) => `
      <input type="checkbox" class="btn-check" id="qd-child-${c.id}" value="${c.id}" name="qdChildIds"
        ${(initial.childIds || []).includes(c.id) ? "checked" : ""}>
      <label class="btn btn-sm btn-outline-primary" for="qd-child-${c.id}">${escapeHtml(c.name)}</label>`).join("")
    : '<span class="small text-muted">لسه مفيش أولاد. ضيفهم الأول من صفحة <a href="children.html">الأولاد</a>.</span>';
  childrenError.classList.add("d-none");
  form.classList.remove("was-validated");

  form.startTime.value = initial.startTime || "";
  form.returnTime.value = initial.returnTime || "";
  form.notes.value = initial.notes || "";
  const initialReturnPlace = initial.returnPlace || (initial.returnTime ? initial.pickup : null) || null;
  fillPlaces(form.pickup, initial.pickup, activePlaces);
  fillPlaces(form.dropoff, initial.dropoff, activePlaces);
  fillPlaces(form.returnPlace, initialReturnPlace, activePlaces);
  const toggleReturn = () => returnField.classList.toggle("d-none", !form.returnTime.value);
  toggleReturn();
  form.returnTime.oninput = toggleReturn;

  return new Promise((resolve) => {
    const modal = bootstrap.Modal.getOrCreateInstance(dialogEl);
    let result = null;

    form.onsubmit = (event) => {
      event.preventDefault();
      const childIds = chooseChildren
        ? [...form.querySelectorAll('input[name="qdChildIds"]:checked')].map((i) => i.value)
        : initial.childIds;
      const returnTime = form.returnTime.value || null;
      const badReturn = returnTime && form.startTime.value && timeToMinutes(returnTime) <= timeToMinutes(form.startTime.value);
      form.returnTime.setCustomValidity(badReturn ? "before-start" : "");
      form.returnPlace.setCustomValidity(returnTime && !form.returnPlace.value ? "required" : "");
      childrenError.classList.toggle("d-none", childIds.length > 0);
      form.classList.add("was-validated");
      if (!form.checkValidity() || !childIds.length) return;

      result = {
        childIds,
        startTime: form.startTime.value,
        returnTime,
        pickup: readPlace(form.pickup, initial.pickup, activePlaces),
        dropoff: readPlace(form.dropoff, initial.dropoff, activePlaces),
        returnPlace: returnTime ? readPlace(form.returnPlace, initialReturnPlace, activePlaces) : null,
        notes: form.notes.value.trim()
      };
      modal.hide();
    };
    dialogEl.addEventListener("hidden.bs.modal", () => resolve(result), { once: true });
    modal.show();
  });
}

// القيم اللي بتتعدل في اليوم من الموعد (نفس حقول تعديل "اليوم ده بس" في الفورم)
export function dayValuesOf(occ) {
  const d = occ.data;
  return {
    childIds: d.childIds,
    startTime: d.startTime,
    returnTime: d.returnTime || null,
    pickup: d.pickup || null,
    dropoff: d.dropoff || null,
    returnPlace: d.returnTime ? d.returnPlace || d.pickup || null : null,
    notes: d.notes || ""
  };
}

// ---------- الملخص والتعارض ----------

export function draftLines(draft, children) {
  const sections = [];
  if (draft.cancels.size) {
    sections.push(`هيتلغي (اليوم ده بس):\n${[...draft.cancels.values()].map((o) => `• ${occLine(o, children)}`).join("\n")}`);
  }
  if (draft.edits.size) {
    sections.push(`هيتعدل (اليوم ده بس):\n${[...draft.edits.values()].map((e) =>
      `• ${occLine(editedOcc(e), children)}: ${placesText(e.values)} (كان ${timesText(e.occ.data)})`).join("\n")}`);
  }
  if (draft.adds.length) {
    sections.push(`هيتضاف موعد ${APPOINTMENT_TYPES.extra} (اليوم ده بس):\n${draft.adds.map((a) =>
      `• ${childNames(a.values.childIds, children)}، ${formatDayLong(a.date)} (${timesText(a.values)}): ${placesText(a.values)}`).join("\n")}`);
  }
  return sections.join("\n\n");
}

// تعارض المواعيد المعدّلة والجديدة مع الباقي (نفس الدقيقة، زي باقي السيستم)
export function draftConflicts(draft, data, children, extraIgnore = () => false) {
  const ignoreDraft = (occ) => draft.cancels.has(occKey(occ)) || draft.edits.has(occKey(occ)) || extraIgnore(occ);
  const lines = [];
  const check = (label, candidate, ignore) => {
    findConflicts({ ...candidate, type: "extra", repeatWeekly: false }, data.appointments, data.exceptions, ignore)
      .forEach((c) => lines.push(`• ${label} مع ${childNames(c.occurrence.data.childIds, children)} (${timesText(c.occurrence.data)})${c.sameChild ? " (نفس الولد)" : ""}`));
  };
  draft.edits.forEach((e, key) => check(occLine(editedOcc(e), children), { ...e.values, date: e.occ.date }, (occ) => occKey(occ) === key || ignoreDraft(occ)));
  draft.adds.forEach((a) => check(`${childNames(a.values.childIds, children)}، ${formatDayLong(a.date)}`, { ...a.values, date: a.date }, ignoreDraft));
  return lines;
}

// ---------- الحفظ ----------

// كل المسودة جوه batch واحد
export function addDraftToBatch(batch, familyId, draft, user) {
  const stamp = { updatedBy: user.uid, updatedAt: serverTimestamp() };
  const occRef = (occ) => doc(db, "families", familyId, "occurrences", occKey(occ));

  draft.cancels.forEach((occ) => {
    batch.set(occRef(occ), { appointmentId: occ.appointment.id, date: occ.date, cancelled: true, ...stamp }, { merge: true });
  });

  draft.edits.forEach(({ occ, values }) => {
    // زي تعديل "اليوم ده بس": لو السواق كان أكد أو اعتذر، المشوار بيرجع "مجدول" عشان يأكده من جديد
    const ex = occ.exception || {};
    batch.set(occRef(occ), {
      appointmentId: occ.appointment.id,
      date: occ.date,
      overrides: values,
      cancelled: false,
      ...(["confirmed", "declined"].includes(ex.status) ? { status: "scheduled", declineReason: null } : {}),
      ...(["confirmed", "declined"].includes(ex.returnStatus) ? { returnStatus: "scheduled", returnDeclineReason: null } : {}),
      ...stamp
    }, { merge: true });
  });

  draft.adds.forEach(({ date, values }) => {
    batch.set(doc(collection(db, "families", familyId, "appointments")), {
      type: "extra",
      ...values,
      travel: null,
      date,
      repeatWeekly: false,
      repeatUntil: null,
      cancelled: false,
      groupId: null,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      ...stamp
    });
  });
}

// تنبيه لو المستخدم هيخرج من الصفحة وعنده تغييرات لسه ما اتأكدتش
export function leaveWarning(count) {
  return `عندك ${count === 1 ? "تغيير واحد" : `${count} تغييرات`} لسه ما اتأكدش، ولو خرجت دلوقتي مش هيتنفذ. تخرج برضو؟`;
}
