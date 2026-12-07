// أزرار السواق على كل مشوار (ذهاب أو عودة): تأكيد، اعتذار بسبب، وصلت، استلمت، وصّلته، وإلغاء بسبب.
// كل مشوار ليه حالته لوحده، وكل خطوة بتتسجل بوقتها في statusLog، وبتبعت إشعار لأولياء الأمر.
import { db, doc, setDoc, arrayUnion, serverTimestamp } from "./firebase.js";
import { confirmDialog, promptDialog, choiceDialog, escapeHtml } from "./ui.js";
import { notify } from "./notify.js";
import { exceptionId, legsOf } from "./schedule.js";
import { formatDayLong, formatTime } from "./dates.js";
import { LEG_LABELS, statusText } from "./strings.js";

const NEXT = {
  scheduled: [{ to: "confirmed", label: "تأكيد", icon: "bi-check2", style: "btn-primary" }],
  confirmed: [{ to: "arrived", label: "وصلت", icon: "bi-geo-alt", style: "btn-primary" }],
  arrived: [{ to: "picked", label: "استلمت الولد", icon: "bi-person-check", style: "btn-primary" }],
  picked: [{ to: "done", label: "وصّلته", icon: "bi-flag", style: "btn-success" }]
};

// الاعتذار متاح قبل ما السواق يوصل بس
const CAN_DECLINE = ["scheduled", "confirmed"];
// الإلغاء (المشوار نفسه مش هيحصل، زي إن الدرس اتلغى) متاح لحد ما السواق يوصّل الولد
const CAN_CANCEL = ["scheduled", "confirmed", "arrived", "picked"];

// أسماء الحقول في الـ occurrence لكل مشوار
const FIELDS = {
  go: { status: "status", reason: "declineReason", cancelled: "goCancelled", cancelReason: "cancelReason" },
  return: { status: "returnStatus", reason: "returnDeclineReason", cancelled: "returnCancelled", cancelReason: "returnCancelReason" }
};

export function driverActionsFor(leg) {
  if (leg.cancelled) return [];
  if (leg.occ.travel && leg.occ.travel.day > 1) return [];
  const actions = [...(NEXT[leg.status] || [])];
  if (CAN_DECLINE.includes(leg.status)) {
    actions.push({ to: "declined", label: "اعتذار", icon: "bi-x-lg", style: "btn-outline-danger" });
  }
  if (CAN_CANCEL.includes(leg.status)) {
    actions.push({ to: "cancelled", label: "إلغاء المشوار", icon: "bi-slash-circle", style: "btn-outline-secondary" });
  }
  return actions;
}

export function isAssignedTo(leg, uid) {
  return !leg.driverId || leg.driverId === uid;
}

// who: أسماء الأولاد، عشان الزرار يبقى "استلمت يوسف" بدل "استلمت الولد"
export function actionButtonsHtml(leg, who = "") {
  return driverActionsFor(leg).map((a) => `
    <button type="button" class="btn btn-sm ${a.style}" data-driver-action="${a.to}" data-leg="${leg.leg}"
      data-id="${encodeURIComponent(leg.occ.appointment.id)}" data-date="${leg.occ.date}">
      <i class="bi ${a.icon}"></i> ${a.to === "picked" && who ? `استلمت ${escapeHtml(who)}` : a.label}
    </button>`).join("");
}

// مشوار العودة بتاع نفس الموعد، لو لسه شغال ومتعيّن للسواق ده
function activeReturnOf(leg, uid) {
  if (leg.leg !== "go") return null;
  const ret = legsOf(leg.occ).find((l) => l.leg === "return");
  return ret && !ret.cancelled && CAN_CANCEL.includes(ret.status) && isAssignedTo(ret, uid) ? ret : null;
}

// إلغاء المشوار: من الذهاب يختار "الذهاب بس" أو "الذهاب والعودة"، ومن العودة العودة بس.
// السبب إجباري، وأولياء الأمر بيوصلهم إشعار ويقدروا يرجّعوه
async function cancelLegs(session, leg, who) {
  const { familyId, user, member } = session;
  const { occ } = leg;
  const legName = LEG_LABELS[leg.leg];
  const ret = activeReturnOf(leg, user.uid);
  let legs = [leg];

  if (ret) {
    const choice = await choiceDialog({
      title: "إلغاء المشوار",
      message: `إلغاء مشوار ${who}، ${formatDayLong(occ.date)}. تلغي الذهاب بس، ولا الذهاب والعودة (الساعة ${formatTime(ret.time)})؟`,
      choices: [
        { label: "الذهاب بس", value: "go", style: "btn-outline-danger" },
        { label: "الذهاب والعودة", value: "both", style: "btn-danger" }
      ]
    });
    if (!choice) return false;
    if (choice === "both") legs = [leg, ret];
  }

  const what = legs.length > 1 ? "الذهاب والعودة" : legName;
  const reason = await promptDialog({
    title: `إلغاء ${what}`,
    message: `إلغاء ${what} لـ ${who}، ${formatDayLong(occ.date)} الساعة ${formatTime(leg.time)}. ولي الأمر هيوصله إشعار بالسبب، ويقدر يرجّع المشوار.`,
    label: "سبب الإلغاء",
    confirmText: "إلغاء المشوار",
    danger: true
  });
  if (!reason) return false;

  const at = new Date().toISOString();
  const fields = {};
  legs.forEach((l) => {
    fields[FIELDS[l.leg].cancelled] = true;
    fields[FIELDS[l.leg].cancelReason] = reason;
  });
  await setDoc(doc(db, "families", familyId, "occurrences", exceptionId(occ.appointment.id, occ.date)), {
    appointmentId: occ.appointment.id,
    date: occ.date,
    ...fields,
    statusLog: arrayUnion(...legs.map((l) => ({ leg: l.leg, status: "cancelled", at, by: user.uid, byName: member.name, reason }))),
    updatedBy: user.uid,
    updatedAt: serverTimestamp()
  }, { merge: true });

  await notify(session, {
    audience: "managers",
    text: `${member.name} لغى ${what} لـ ${who} (${formatDayLong(occ.date)} الساعة ${formatTime(leg.time)}). السبب: ${reason}`,
    appointmentId: occ.appointment.id,
    date: occ.date
  });
  return true;
}

// بترجع true لو الحالة اتحفظت
export async function runDriverAction(session, leg, to, who) {
  if (to === "cancelled") return cancelLegs(session, leg, who);
  const { familyId, user, member } = session;
  const { occ } = leg;
  const legName = LEG_LABELS[leg.leg];
  const when = `${legName} ${formatDayLong(occ.date)} الساعة ${formatTime(leg.time)}`;
  let reason = null;

  if (to === "declined") {
    reason = await promptDialog({
      title: `اعتذار عن مشوار ${legName}`,
      message: `اعتذار عن مشوار ${who}، ${when}. ولي الأمر هيوصله إشعار بالسبب.`,
      label: "سبب الاعتذار",
      confirmText: "إرسال الاعتذار",
      danger: true
    });
    if (!reason) return false;
  } else {
    const label = statusText(to, { kids: who });
    const confirmed = await confirmDialog({
      title: `${label} (${legName})`,
      message: `${label}: ${who}، ${when}؟`,
      confirmText: "تأكيد"
    });
    if (!confirmed) return false;
  }

  const f = FIELDS[leg.leg];
  await setDoc(doc(db, "families", familyId, "occurrences", exceptionId(occ.appointment.id, occ.date)), {
    appointmentId: occ.appointment.id,
    date: occ.date,
    [f.status]: to,
    [f.reason]: reason,
    statusLog: arrayUnion({ leg: leg.leg, status: to, at: new Date().toISOString(), by: user.uid, byName: member.name, reason }),
    updatedBy: user.uid,
    updatedAt: serverTimestamp()
  }, { merge: true });

  const text = to === "declined"
    ? `${member.name} اعتذر عن مشوار ${who} (${when}). السبب: ${reason}`
    : to === "confirmed" || to === "arrived"
      ? `${statusText(to, { by: member.name })}، مشوار ${who} (${when})`
      : `${member.name}: ${statusText(to, { kids: who })}، مشوار ${who} (${when})`;
  await notify(session, { audience: "managers", text, appointmentId: occ.appointment.id, date: occ.date });
  return true;
}
