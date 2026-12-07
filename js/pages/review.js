// مراجعة مواعيد الأسبوع (لأولياء الأمر): الـ 7 أيام الجاية يوم يوم.
// "إلغاء اليوم ده" بيتجمع، و"تأكيد المراجعة" بيعرض ملخص ويلغي كله مرة واحدة،
// وبيسجل إن الأسبوع اتراجع (families/{id}/reviews/{أول يوم في الأسبوع}) عشان كارت المراجعة يختفي من الرئيسية.
import { db, doc, setDoc, writeBatch, serverTimestamp } from "../firebase.js";
import { requireSession } from "../session.js";
import { renderNav } from "../nav.js";
import { showAlert, hideAlert, confirmDialog, revealPage, setLoading } from "../ui.js";
import { watchFamilyData } from "../data.js";
import { occurrencesInRange } from "../schedule.js";
import { todayKey, addDays, formatDayLong } from "../dates.js";
import { notify } from "../notify.js";
import { MANAGER_ROLES, errorMessage } from "../strings.js";
import { reviewItemHtml, addCancelToBatch, occKey, occLine, weekStartOf, dayHeading, leaveWarning } from "../review.js";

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
// الإلغاءات اللي لسه ما اتأكدتش: key => occurrence
const toCancel = new Map();

function render() {
  const occs = occurrencesInRange(data.appointments, data.exceptions, from, to);
  // لو موعد اتلغى من مكان تاني وهو متعلّم، مالوش لازمة في الملخص
  [...toCancel.keys()].forEach((key) => {
    const fresh = occs.find((o) => occKey(o) === key);
    if (!fresh || fresh.cancelled) toCancel.delete(key);
    else toCancel.set(key, fresh);
  });

  const html = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const dayOccs = occs.filter((o) => o.date === date);
    html.push(`
      <section>
        <h2 class="h6 fw-bold text-muted mb-2">${dayHeading(date)}</h2>
        ${dayOccs.length
          ? `<ul class="list-group leg-list">${dayOccs.map((o) => reviewItemHtml(o, { children: data.children, familyId, toCancel: toCancel.has(occKey(o)) })).join("")}</ul>`
          : '<div class="small text-muted">مفيش مواعيد.</div>'}
      </section>`);
  }
  daysEl.innerHTML = html.join("");

  summaryEl.textContent = toCancel.size
    ? `هيتلغي ${toCancel.size === 1 ? "موعد واحد" : `${toCancel.size} مواعيد`} لما تأكد.`
    : "لو كل المواعيد صح، دوس تأكيد.";
}

daysEl.addEventListener("click", async (event) => {
  const cancelBtn = event.target.closest("[data-review-cancel]");
  if (cancelBtn) {
    const key = cancelBtn.dataset.reviewCancel;
    if (toCancel.has(key)) {
      toCancel.delete(key);
    } else {
      const occ = occurrencesInRange(data.appointments, data.exceptions, from, to).find((o) => occKey(o) === key);
      if (occ) toCancel.set(key, occ);
    }
    render();
    return;
  }

  const openLink = event.target.closest("[data-review-open]");
  if (openLink && toCancel.size) {
    event.preventDefault();
    const leave = await confirmDialog({ title: "فيه إلغاءات ما اتأكدتش", message: leaveWarning(toCancel.size), confirmText: "اخرج", danger: true });
    if (leave) location.href = openLink.href;
  }
});

window.addEventListener("beforeunload", (event) => {
  if (!toCancel.size) return;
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

confirmBtn.addEventListener("click", async () => {
  hideAlert(alertBox);
  const list = [...toCancel.values()];
  const confirmed = await confirmDialog({
    title: "تأكيد المراجعة",
    message: list.length
      ? `المواعيد دي هتتلغي (اليوم ده بس):\n${list.map((o) => `• ${occLine(o, data.children)}`).join("\n")}\n\nوباقي المواعيد هتتسجل إنها اتراجعت وصح.`
      : `كل مواعيد الأيام دي صح؟ (${formatDayLong(from)} لـ ${formatDayLong(to)})`,
    confirmText: list.length ? "إلغاء وتأكيد" : "تأكيد",
    danger: list.length > 0
  });
  if (!confirmed) return;

  setLoading(confirmBtn, true, "بيتحفظ...");
  try {
    if (list.length) {
      const batch = writeBatch(db);
      list.forEach((occ) => addCancelToBatch(batch, familyId, occ, user));
      await batch.commit();
      await notify(session, {
        text: `لغى ${list.length === 1 ? "موعد" : `${list.length} مواعيد`} وهو بيراجع الأسبوع:\n${list.map((o) => `• ${occLine(o, data.children)}`).join("\n")}`
      });
    }
    toCancel.clear();
    markReviewedLocally();

    let saved = true;
    try {
      await setDoc(doc(db, "families", familyId, "reviews", weekStart), {
        weekStart, from, to,
        reviewedBy: user.uid,
        reviewedByName: member.name,
        cancelledCount: list.length,
        reviewedAt: serverTimestamp()
      });
    } catch (error) {
      saved = false;
    }
    setLoading(confirmBtn, false);
    showAlert(statusBox, saved
      ? `تمام، المراجعة اتسجلت${list.length ? ` واتلغى ${list.length === 1 ? "موعد" : `${list.length} مواعيد`}` : ""}.`
      : "الإلغاءات اتنفذت، بس تسجيل المراجعة نفسها ما اتحفظش على السيرفر (اتحفظ على الموبايل ده بس).", saved ? "success" : "warning");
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
