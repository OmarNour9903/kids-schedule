// مراجعة مواعيد الأسبوع (لأولياء الأمر): الـ 7 أيام الجاية يوم يوم.
// تعديل اليوم، إلغاء اليوم، وإضافة موعد في يوم بيتجمعوا في مسودة، و"تأكيد المراجعة" بيعرض ملخص
// وينفذ كله مرة واحدة، وبيسجل إن الأسبوع اتراجع (families/{id}/reviews/{أول يوم في الأسبوع})
// عشان كارت المراجعة يختفي من الرئيسية.
import { db, doc, setDoc, writeBatch, serverTimestamp } from "../firebase.js";
import { requireSession } from "../session.js";
import { renderNav } from "../nav.js";
import { showAlert, hideAlert, confirmDialog, choiceDialog, revealPage, setLoading } from "../ui.js";
import { watchFamilyData, childNames } from "../data.js";
import { occurrencesInRange } from "../schedule.js";
import { todayKey, addDays, formatDayLong } from "../dates.js";
import { notify } from "../notify.js";
import { MANAGER_ROLES, APPOINTMENT_TYPES, errorMessage } from "../strings.js";
import {
  reviewItemHtml, draftAddHtml, addButtonHtml, occKey, weekStartOf, dayHeading, leaveWarning,
  createDraft, draftSize, syncDraft, toggleCancel, openDayDialog, dayValuesOf, draftLines, draftConflicts, addDraftToBatch
} from "../review.js";

const session = await requireSession({ roles: MANAGER_ROLES });
renderNav(session);
const { familyId, member, user } = session;

const REVIEW_DAYS = 7;
const from = todayKey();
const to = addDays(from, REVIEW_DAYS - 1);
const weekStart = weekStartOf(from);

const daysEl = document.getElementById("review-days");
const alertBox = document.getElementById("review-alert");
const statusBox = document.getElementById("review-status");
const summaryEl = document.getElementById("review-summary");
const confirmBtn = document.getElementById("review-confirm");

document.getElementById("review-range").textContent = `من ${formatDayLong(from)} لـ ${formatDayLong(to)}`;

let data = null;
let draft = createDraft();
let nextAddId = 1;

const rangeOccs = () => occurrencesInRange(data.appointments, data.exceptions, from, to);

function render() {
  const occs = rangeOccs();
  syncDraft(draft, occs);

  const html = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const items = [
      ...occs.filter((o) => o.date === date).map((o) => reviewItemHtml(o, { children: data.children, familyId, draft })),
      ...draft.adds.filter((a) => a.date === date).map((a) => draftAddHtml(a, { children: data.children, familyId }))
    ];
    html.push(`
      <section>
        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
          <h2 class="h6 fw-bold text-muted mb-0">${dayHeading(date)}</h2>
          ${addButtonHtml(date)}
        </div>
        ${items.length ? `<ul class="list-group leg-list">${items.join("")}</ul>` : '<div class="small text-muted">مفيش مواعيد.</div>'}
      </section>`);
  }
  daysEl.innerHTML = html.join("");

  const count = draftSize(draft);
  summaryEl.textContent = count
    ? `عندك ${count === 1 ? "تغيير واحد" : `${count} تغييرات`} هيتنفذوا لما تأكد.`
    : "لو كل المواعيد صح، دوس تأكيد.";
}

async function editOcc(key) {
  const occ = rangeOccs().find((o) => occKey(o) === key);
  if (!occ) return;
  const values = await openDayDialog({
    title: "تعديل الموعد في اليوم ده",
    subtitle: `${childNames(occ.data.childIds, data.children)}، ${formatDayLong(occ.date)}. التعديل على اليوم ده بس، وباقي الأسابيع زي ما هي.`,
    children: data.children,
    places: data.places,
    initial: draft.edits.get(key)?.values || dayValuesOf(occ)
  });
  if (!values) return;
  draft.edits.set(key, { occ, values });
  draft.cancels.delete(key);
  render();
}

async function addOnDay(date, existing = null) {
  const values = await openDayDialog({
    title: existing ? "تعديل الموعد الجديد" : "موعد في اليوم ده",
    subtitle: `${formatDayLong(date)}. هيتضاف موعد ${APPOINTMENT_TYPES.extra} لليوم ده بس. لموعد بيتكرر كل أسبوع استخدم "موعد جديد".`,
    children: data.children,
    places: data.places,
    initial: existing?.values || {},
    chooseChildren: true
  });
  if (!values) return;
  if (existing) existing.values = values;
  else draft.adds.push({ id: String(nextAddId++), date, values });
  render();
}

daysEl.addEventListener("click", async (event) => {
  const target = event.target.closest("[data-review-cancel], [data-review-edit], [data-review-undo-edit], [data-review-add], [data-review-edit-add], [data-review-remove-add], [data-review-open]");
  if (!target) return;
  const ds = target.dataset;

  if (ds.reviewCancel) {
    const occ = rangeOccs().find((o) => occKey(o) === ds.reviewCancel);
    if (occ) toggleCancel(draft, occ);
    render();
  } else if (ds.reviewEdit) {
    await editOcc(ds.reviewEdit);
  } else if (ds.reviewUndoEdit) {
    draft.edits.delete(ds.reviewUndoEdit);
    render();
  } else if (ds.reviewAdd) {
    await addOnDay(ds.reviewAdd);
  } else if (ds.reviewEditAdd) {
    const add = draft.adds.find((a) => a.id === ds.reviewEditAdd);
    if (add) await addOnDay(add.date, add);
  } else if (ds.reviewRemoveAdd) {
    draft.adds = draft.adds.filter((a) => a.id !== ds.reviewRemoveAdd);
    render();
  } else if ("reviewOpen" in ds && draftSize(draft)) {
    event.preventDefault();
    const leave = await confirmDialog({ title: "فيه تغييرات ما اتأكدتش", message: leaveWarning(draftSize(draft)), confirmText: "اخرج", danger: true });
    if (leave) location.href = target.href;
  }
});

window.addEventListener("beforeunload", (event) => {
  if (!draftSize(draft)) return;
  event.preventDefault();
  event.returnValue = "";
});

// علامة على الجهاز إن الأسبوع اتراجع، احتياطي لو تسجيل المراجعة على السيرفر فشل
function markReviewedLocally() {
  try {
    localStorage.setItem(`review-${familyId}-${weekStart}`, "1");
  } catch (error) {
    // مش مهم
  }
}

async function askToConfirm() {
  if (!draftSize(draft)) {
    return confirmDialog({
      title: "تأكيد المراجعة",
      message: `كل مواعيد الأيام دي صح؟ (${formatDayLong(from)} لـ ${formatDayLong(to)})`,
      confirmText: "تأكيد"
    });
  }
  const message = `${draftLines(draft, data.children)}\n\nوباقي المواعيد هتتسجل إنها اتراجعت وصح.`;
  const conflicts = draftConflicts(draft, data, data.children);
  if (conflicts.length) {
    const choice = await choiceDialog({
      title: "فيه تعارض مع مواعيد تانية",
      message: `${message}\n\nفي نفس المعاد:\n${conflicts.join("\n")}`,
      choices: [{ label: "نفّذ برضو", value: "save", style: "btn-warning" }]
    });
    return choice === "save";
  }
  return confirmDialog({ title: "تأكيد المراجعة", message, confirmText: "نفّذ وأكّد" });
}

confirmBtn.addEventListener("click", async () => {
  hideAlert(alertBox);
  if (!(await askToConfirm())) return;

  const count = draftSize(draft);
  const lines = draftLines(draft, data.children);
  setLoading(confirmBtn, true, "بيتحفظ...");
  try {
    if (count) {
      const batch = writeBatch(db);
      addDraftToBatch(batch, familyId, draft, user);
      await batch.commit();
      await notify(session, { text: `غيّر في المواعيد وهو بيراجع الأسبوع:\n${lines}` });
    }
    draft = createDraft();
    markReviewedLocally();

    let saved = true;
    try {
      await setDoc(doc(db, "families", familyId, "reviews", weekStart), {
        weekStart, from, to,
        reviewedBy: user.uid,
        reviewedByName: member.name,
        changesCount: count,
        reviewedAt: serverTimestamp()
      });
    } catch (error) {
      saved = false;
    }
    setLoading(confirmBtn, false);
    render();
    showAlert(statusBox, saved
      ? `تمام، المراجعة اتسجلت${count ? ` واتنفذ ${count === 1 ? "تغيير واحد" : `${count} تغييرات`}` : ""}.`
      : "التغييرات اتنفذت، بس تسجيل المراجعة نفسها ما اتحفظش على السيرفر (اتحفظ على الموبايل ده بس).", saved ? "success" : "warning");
    statusBox.scrollIntoView({ behavior: "smooth", block: "center" });
  } catch (error) {
    setLoading(confirmBtn, false);
    showAlert(alertBox, errorMessage(error));
  }
});

watchFamilyData(familyId, (state) => {
  data = state;
  render();
  revealPage();
}, (error) => {
  showAlert(alertBox, errorMessage(error));
  revealPage();
});
