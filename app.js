const STORAGE_KEY = "financial-goals.v1";
const SETTINGS_KEY = "financial-goals.settings.v1";
const API_SNAPSHOT = "/api/snapshot";

function uid() {
  if ("randomUUID" in crypto) return crypto.randomUUID();
  return `id_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function toCents(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * 100);
}

function fromCents(cents) {
  const v = Number(cents);
  if (!Number.isFinite(v)) return 0;
  return v / 100;
}

function normalizeNumber(value) {
  const s = String(value ?? "")
    .trim()
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٬,]/g, "")
    .replace(/[٫]/g, ".");
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return fromCents(toCents(n));
}

function todayISO() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function formatMoney(n, currency) {
  const value = Number(n) || 0;
  const digits = value % 1 === 0 ? 0 : 2;
  const formatted = new Intl.NumberFormat("ar", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
  return currency ? `${formatted} ${currency}` : formatted;
}

function formatDateTime(ts) {
  const t = Number(ts);
  if (!Number.isFinite(t) || t <= 0) return "—";
  return new Intl.DateTimeFormat("ar", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(t));
}

function formatDateOnlyFromISO(isoDate) {
  const s = String(isoDate || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "—";
  const d = new Date(`${s}T00:00:00`);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("ar", { year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

function monthsRemainingFromISO(isoDate) {
  const s = String(isoDate || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const deadline = new Date(`${s}T00:00:00`);
  if (Number.isNaN(deadline.getTime())) return null;
  const diffMs = deadline.getTime() - today.getTime();
  if (diffMs <= 0) return 0;
  const days = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  return Math.max(1, Math.ceil(days / 30.4375));
}

function monthlyRequiredLabel(goal, currency) {
  if (!goal?.deadline) return "—";
  const months = monthsRemainingFromISO(goal.deadline);
  if (months === null) return "—";
  if (months === 0) return "انتهى";
  const { _cents } = computeGoalTotals(goal);
  if (_cents.remainingCents <= 0) return formatMoney(0, currency);
  const monthlyCents = Math.ceil(_cents.remainingCents / months);
  return formatMoney(fromCents(monthlyCents), currency);
}

function daysRemainingFromISO(isoDate) {
  const s = String(isoDate || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const deadline = new Date(`${s}T00:00:00`);
  if (Number.isNaN(deadline.getTime())) return null;
  const diffMs = deadline.getTime() - today.getTime();
  return Math.ceil(diffMs / (24 * 60 * 60 * 1000));
}

function goalStatus(goal) {
  const totals = computeGoalTotals(goal);
  if (totals._cents.remainingCents <= 0) return { kind: "ok", label: "مكتمل" };
  if (!goal.deadline) return null;
  const days = daysRemainingFromISO(goal.deadline);
  if (days === null) return null;
  if (days <= 0) return { kind: "danger", label: "متأخر" };
  if (days <= 30) return { kind: "warn", label: `متبقي ${days} يوم` };
  return null;
}

function normalizeName(name) {
  return String(name ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function safeParseJSON(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function storageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function loadGoals() {
  const raw = storageGet(STORAGE_KEY);
  const data = raw ? safeParseJSON(raw) : null;
  if (!data || typeof data !== "object" || !Array.isArray(data.goals)) return [];
  const now = Date.now();
  return data.goals.map((g) => {
    if (!g || typeof g !== "object") return g;
    const createdAt = Number(g.createdAt);
    const updatedAt = Number(g.updatedAt);
    const description = typeof g.description === "string" ? g.description.trim() : "";
    const deadline = typeof g.deadline === "string" ? g.deadline : "";
    return {
      ...g,
      description,
      deadline,
      createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : now,
      updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : Number.isFinite(createdAt) && createdAt > 0 ? createdAt : now,
      contributions: Array.isArray(g.contributions) ? g.contributions : [],
    };
  });
}

function saveGoals(goals) {
  const payload = { version: 1, goals };
  storageSet(STORAGE_KEY, JSON.stringify(payload));
}

function loadSettings() {
  const raw = storageGet(SETTINGS_KEY);
  const data = raw ? safeParseJSON(raw) : null;
  const currency = typeof data?.currency === "string" ? data.currency.trim() : "";
  const theme = typeof data?.theme === "string" ? data.theme : "system";
  const planMode = typeof data?.planMode === "string" ? data.planMode : "monthly";
  return { currency, theme, planMode };
}

function saveSettings(settings) {
  storageSet(SETTINGS_KEY, JSON.stringify(settings));
}

async function apiFetch(path, options = {}) {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw Object.assign(new Error("unauthorized"), { code: 401 });
  if (!res.ok) throw new Error(data?.error || "خطأ");
  return data;
}

function computeGoalTotals(goal) {
  const targetCents = toCents(goal.target);
  const savedCents = Array.isArray(goal.contributions)
    ? goal.contributions.reduce((sum, c) => sum + toCents(c.amount), 0)
    : 0;
  const remainingCents = Math.max(0, targetCents - savedCents);
  const progress = targetCents <= 0 ? 0 : clamp((savedCents / targetCents) * 100, 0, 100);
  return {
    target: fromCents(targetCents),
    saved: fromCents(savedCents),
    remaining: fromCents(remainingCents),
    progress,
    _cents: { targetCents, savedCents, remainingCents },
  };
}

function sortGoals(goals, sortKey) {
  const copy = [...goals];
  copy.sort((a, b) => {
    const ta = computeGoalTotals(a);
    const tb = computeGoalTotals(b);
    if (sortKey === "progressDesc") return tb.progress - ta.progress;
    if (sortKey === "remainingAsc") return ta.remaining - tb.remaining;
    if (sortKey === "targetDesc") return tb.target - ta.target;
    if (sortKey === "nameAsc") return String(a.name || "").localeCompare(String(b.name || ""), "ar");
    return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
  });
  return copy;
}

function $id(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el;
}

const els = {
  goalsList: $id("goalsList"),
  goalsEmpty: $id("goalsEmpty"),
  totalTargets: $id("totalTargets"),
  totalSaved: $id("totalSaved"),
  totalRemaining: $id("totalRemaining"),
  addGoalBtn: $id("addGoalBtn"),
  addGoalBtn2: $id("addGoalBtn2"),
  backupBtn: $id("backupBtn"),
  searchInput: $id("searchInput"),
  sortSelect: $id("sortSelect"),
  filterSelect: $id("filterSelect"),
  currencyInput: $id("currencyInput"),
  themeToggle: $id("themeToggle"),
  statsBtn: $id("statsBtn"),
  logoutBtn: $id("logoutBtn"),
  toastHost: $id("toastHost"),

  goalDialog: $id("goalDialog"),
  goalForm: $id("goalForm"),
  goalDialogTitle: $id("goalDialogTitle"),
  goalId: $id("goalId"),
  goalName: $id("goalName"),
  goalNameError: $id("goalNameError"),
  goalTarget: $id("goalTarget"),
  goalTargetError: $id("goalTargetError"),
  goalDescription: $id("goalDescription"),
  goalDeadline: $id("goalDeadline"),
  goalCalc: $id("goalCalc"),
  goalCalcBody: $id("goalCalcBody"),
  goalPlanMode: $id("goalPlanMode"),
  goalSaveBtn: $id("goalSaveBtn"),

  contribDialog: $id("contribDialog"),
  contribForm: $id("contribForm"),
  contribDialogTitle: $id("contribDialogTitle"),
  contribGoalId: $id("contribGoalId"),
  contribId: $id("contribId"),
  contribAmount: $id("contribAmount"),
  contribDate: $id("contribDate"),
  contribNote: $id("contribNote"),
  contribAmountError: $id("contribAmountError"),
  contribSaveBtn: $id("contribSaveBtn"),

  backupDialog: $id("backupDialog"),
  exportBtn: $id("exportBtn"),
  importInput: $id("importInput"),
  resetBtn: $id("resetBtn"),

  statsDialog: $id("statsDialog"),
  statsSummary: $id("statsSummary"),
  statsRange: $id("statsRange"),
  statsChart: $id("statsChart"),
  statsMonthly: $id("statsMonthly"),
};

let state = {
  goals: [],
  settings: loadSettings(),
  ui: {
    search: "",
    sort: "updatedDesc",
    filter: "all",
  },
};

els.currencyInput.value = state.settings.currency || "";
els.goalPlanMode.value = state.settings.planMode === "weekly" ? "weekly" : "monthly";

function applyTheme() {
  const theme = state.settings.theme || "system";
  if (theme === "light" || theme === "dark") {
    document.documentElement.dataset.theme = theme;
  } else {
    delete document.documentElement.dataset.theme;
  }

  const label = theme === "light" ? "فاتح" : theme === "dark" ? "داكن" : "تلقائي";
  els.themeToggle.textContent = `الوضع: ${label}`;
}

function toast(message, detail = "") {
  const host = els.toastHost;
  const el = document.createElement("div");
  el.className = "toast";

  const left = document.createElement("div");
  const msg = document.createElement("div");
  msg.className = "toast-msg";
  msg.textContent = message;
  const small = document.createElement("small");
  small.textContent = detail;
  left.append(msg, small);

  const actions = document.createElement("div");
  actions.className = "toast-actions";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "btn btn-ghost";
  close.textContent = "إغلاق";
  close.addEventListener("click", () => el.remove());
  actions.appendChild(close);

  el.append(left, actions);
  host.appendChild(el);
  setTimeout(() => el.remove(), 5200);
}

function toastWithAction(message, detail, actionLabel, onAction) {
  const host = els.toastHost;
  const el = document.createElement("div");
  el.className = "toast";

  const left = document.createElement("div");
  const msg = document.createElement("div");
  msg.className = "toast-msg";
  msg.textContent = message;
  const small = document.createElement("small");
  small.textContent = detail || "";
  left.append(msg, small);

  const actions = document.createElement("div");
  actions.className = "toast-actions";

  const actionBtn = document.createElement("button");
  actionBtn.type = "button";
  actionBtn.className = "btn btn-primary toast-action";
  actionBtn.textContent = actionLabel;
  actionBtn.addEventListener("click", () => {
    el.remove();
    onAction?.();
  });

  const close = document.createElement("button");
  close.type = "button";
  close.className = "btn btn-ghost";
  close.textContent = "إغلاق";
  close.addEventListener("click", () => el.remove());

  actions.append(actionBtn, close);
  el.append(left, actions);
  host.appendChild(el);
  setTimeout(() => el.remove(), 7000);
}

async function requireAuthAndLoad() {
  try {
    const snap = await apiFetch(API_SNAPSHOT, { method: "GET", headers: {} });
    if (!snap || typeof snap !== "object") throw new Error("bad snapshot");
    remoteAvailable = true;
    els.logoutBtn.hidden = false;
    state.goals = Array.isArray(snap.goals) ? snap.goals : [];
    if (snap.settings && typeof snap.settings === "object") {
      state.settings = {
        currency: typeof snap.settings.currency === "string" ? snap.settings.currency : "",
        theme: typeof snap.settings.theme === "string" ? snap.settings.theme : "system",
        planMode: typeof snap.settings.planMode === "string" ? snap.settings.planMode : "monthly",
      };
    }
    els.currencyInput.value = state.settings.currency || "";
    els.goalPlanMode.value = state.settings.planMode === "weekly" ? "weekly" : "monthly";
    applyTheme();
    render();
  } catch (e) {
    if (e?.code === 401) {
      window.location.href = "./login.html";
      return;
    }
    remoteAvailable = false;
    els.logoutBtn.hidden = true;
    state.goals = loadGoals();
    state.settings = loadSettings();
    els.currencyInput.value = state.settings.currency || "";
    els.goalPlanMode.value = state.settings.planMode === "weekly" ? "weekly" : "monthly";
    applyTheme();
    render();
    toast("تشغيل بدون سيرفر", "تم استخدام حفظ محلي على الجهاز");
  }
}

let remoteAvailable = false;
let lastRemoteErrorAt = 0;
let saveTimer = null;
let saveInFlight = Promise.resolve();
function scheduleRemoteSave() {
  if (!remoteAvailable) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveInFlight = saveInFlight
      .catch(() => {})
      .then(() =>
        apiFetch(API_SNAPSHOT, {
          method: "PUT",
          body: JSON.stringify({ goals: state.goals, settings: state.settings }),
        }),
      )
      .catch((e) => {
        remoteAvailable = false;
        const now = Date.now();
        if (now - lastRemoteErrorAt > 30_000) {
          lastRemoteErrorAt = now;
          toast("تعذر الحفظ على السيرفر", "تم الاستمرار بالحفظ المحلي فقط");
        }
      });
  }, 400);
}

function persist() {
  saveGoals(state.goals);
  saveSettings(state.settings);
  scheduleRemoteSave();
}

function openDialog(dialogEl) {
  if (typeof dialogEl.showModal === "function") dialogEl.showModal();
  else dialogEl.setAttribute("open", "open");
}
function closeDialog(dialogEl) {
  if (typeof dialogEl.close === "function") dialogEl.close();
  else dialogEl.removeAttribute("open");
}

function bindDialogCloseHelpers() {
  document.querySelectorAll("[data-close-dialog]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-close-dialog");
      const dialog = id ? document.getElementById(id) : null;
      if (dialog) closeDialog(dialog);
    });
  });

  [els.goalDialog, els.contribDialog, els.backupDialog, els.statsDialog].forEach((dialog) => {
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) closeDialog(dialog);
    });
  });
}

function render() {
  const currency = state.settings.currency;
  const search = state.ui.search.trim().toLowerCase();
  const sorted = sortGoals(state.goals, state.ui.sort).filter((g) => {
    if (!search) return true;
    return String(g.name || "").toLowerCase().includes(search);
  });
  const filtered = sorted.filter((g) => {
    const totals = computeGoalTotals(g);
    const remaining = totals._cents.remainingCents;
    const days = g.deadline ? daysRemainingFromISO(g.deadline) : null;
    switch (state.ui.filter) {
      case "active":
        return remaining > 0;
      case "done":
        return remaining <= 0;
      case "noDeadline":
        return !g.deadline;
      case "dueSoon":
        return remaining > 0 && typeof days === "number" && days > 0 && days <= 30;
      case "overdue":
        return remaining > 0 && typeof days === "number" && days <= 0;
      default:
        return true;
    }
  });

  const totalsCents = state.goals.reduce(
    (acc, g) => {
      const t = computeGoalTotals(g)._cents;
      acc.targetCents += t.targetCents;
      acc.savedCents += t.savedCents;
      acc.remainingCents += t.remainingCents;
      return acc;
    },
    { targetCents: 0, savedCents: 0, remainingCents: 0 },
  );
  els.totalTargets.textContent = formatMoney(fromCents(totalsCents.targetCents), currency);
  els.totalSaved.textContent = formatMoney(fromCents(totalsCents.savedCents), currency);
  els.totalRemaining.textContent = formatMoney(fromCents(totalsCents.remainingCents), currency);

  els.goalsList.replaceChildren();
  els.goalsEmpty.hidden = state.goals.length !== 0;

  for (const goal of filtered) {
    els.goalsList.appendChild(renderGoal(goal, currency));
  }
}

function renderGoal(goal, currency) {
  const { target, saved, remaining, progress } = computeGoalTotals(goal);

  const li = document.createElement("li");
  li.className = "goal";

  const top = document.createElement("div");
  top.className = "goal-top";

  const left = document.createElement("div");
  const h = document.createElement("h3");
  h.className = "goal-name";
  h.textContent = goal.name || "بدون اسم";
  const status = goalStatus(goal);
  if (status) {
    const pill = document.createElement("span");
    pill.className = `pill pill-${status.kind}`;
    pill.textContent = status.label;
    h.appendChild(document.createTextNode(" "));
    h.appendChild(pill);
  }

  const stats = document.createElement("div");
  stats.className = "goal-stats";
  stats.append(
    stat("الهدف", formatMoney(target, currency)),
    stat("المضاف", formatMoney(saved, currency)),
    stat("المتبقي", formatMoney(remaining, currency)),
    stat("الإنجاز", `${progress.toFixed(0)}%`),
    stat("مطلوب شهريًا", monthlyRequiredLabel(goal, currency)),
  );

  const dates = document.createElement("div");
  dates.className = "goal-dates";
  dates.appendChild(stat("تاريخ ووقت الإنشاء", formatDateTime(goal.createdAt)));
  dates.appendChild(stat("تاريخ الوصول", goal.deadline ? formatDateOnlyFromISO(goal.deadline) : "—"));

  left.append(h, stats, dates);
  if (goal.description) {
    const desc = document.createElement("div");
    desc.className = "goal-desc";
    desc.textContent = goal.description;
    left.appendChild(desc);
  }

  const right = document.createElement("div");
  right.className = "contrib-actions";
  const edit = smallBtn("تعديل", () => openEditGoal(goal.id));
  const del = smallBtn("حذف", () => deleteGoal(goal.id));
  right.append(edit, del);

  top.append(left, right);

  const progressWrap = document.createElement("div");
  progressWrap.className = "progress";
  const bar = document.createElement("div");
  bar.style.width = `${progress.toFixed(1)}%`;
  progressWrap.appendChild(bar);

  const actions = document.createElement("div");
  actions.className = "goal-actions";
  const addContrib = document.createElement("button");
  addContrib.type = "button";
  addContrib.className = "btn btn-primary";
  addContrib.textContent = "إضافة مبلغ";
  addContrib.addEventListener("click", () => openAddContribution(goal.id));
  actions.appendChild(addContrib);

  const details = document.createElement("details");
  details.className = "contribs";
  const summary = document.createElement("summary");
  const count = Array.isArray(goal.contributions) ? goal.contributions.length : 0;
  summary.textContent = `السجل (${count})`;
  details.appendChild(summary);

  const ul = document.createElement("ul");
  ul.className = "contrib-list";
  const contribs = Array.isArray(goal.contributions) ? [...goal.contributions] : [];
  contribs.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
  for (const c of contribs) {
    ul.appendChild(renderContribution(goal.id, c, currency));
  }
  details.appendChild(ul);

  li.append(top, progressWrap, actions, details);
  return li;
}

function stat(label, value) {
  const wrap = document.createElement("div");
  wrap.className = "stat";
  const l = document.createElement("div");
  l.className = "stat-label";
  l.textContent = label;
  const v = document.createElement("div");
  v.className = "stat-value";
  v.textContent = value;
  wrap.append(l, v);
  return wrap;
}

function renderContribution(goalId, contrib, currency) {
  const li = document.createElement("li");
  li.className = "contrib-item";

  const main = document.createElement("div");
  main.className = "contrib-main";

  const amount = document.createElement("div");
  amount.className = "contrib-amount";
  amount.textContent = formatMoney(contrib.amount, currency);

  const sub = document.createElement("div");
  sub.className = "contrib-sub";
  const parts = [];
  if (contrib.date) parts.push(contrib.date);
  if (contrib.note) parts.push(contrib.note);
  sub.textContent = parts.join(" • ") || "—";
  main.append(amount, sub);

  const actions = document.createElement("div");
  actions.className = "contrib-actions";
  actions.appendChild(smallBtn("تعديل", () => openEditContribution(goalId, contrib.id)));
  actions.appendChild(smallBtn("حذف", () => deleteContribution(goalId, contrib.id)));

  li.append(main, actions);
  return li;
}

function badge(text) {
  const span = document.createElement("span");
  span.className = "badge";
  span.textContent = text;
  return span;
}

function smallBtn(text, onClick) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn btn-ghost";
  b.textContent = text;
  b.addEventListener("click", onClick);
  return b;
}

function openAddGoal() {
  els.goalDialogTitle.textContent = "إضافة هدف";
  els.goalId.value = "";
  els.goalName.value = "";
  els.goalTarget.value = "";
  els.goalDescription.value = "";
  els.goalDeadline.value = "";
  els.goalNameError.hidden = true;
  els.goalNameError.textContent = "";
  els.goalTargetError.hidden = true;
  openDialog(els.goalDialog);
  updateGoalCalculator();
  els.goalName.focus();
}

function openEditGoal(goalId) {
  const goal = state.goals.find((g) => g.id === goalId);
  if (!goal) return;
  els.goalDialogTitle.textContent = "تعديل الهدف";
  els.goalId.value = goal.id;
  els.goalName.value = goal.name || "";
  els.goalTarget.value = String(goal.target ?? "");
  els.goalDescription.value = goal.description || "";
  els.goalDeadline.value = goal.deadline || "";
  els.goalNameError.hidden = true;
  els.goalNameError.textContent = "";
  els.goalTargetError.hidden = true;
  openDialog(els.goalDialog);
  updateGoalCalculator();
  els.goalName.focus();
}

function updateGoalCalculator() {
  const currency = state.settings.currency;
  const goalId = els.goalId.value;
  const goal = goalId ? state.goals.find((g) => g.id === goalId) : null;
  const currentSavedCents = goal ? computeGoalTotals(goal)._cents.savedCents : 0;
  const planMode = els.goalPlanMode.value === "weekly" ? "weekly" : "monthly";

  const targetNum = normalizeNumber(els.goalTarget.value);
  const deadline = els.goalDeadline.value || "";

  if (!targetNum || targetNum <= 0) {
    els.goalCalcBody.textContent = "أدخل قيمة الهدف لحساب الخطة.";
    return;
  }
  if (!deadline) {
    els.goalCalcBody.textContent = "حدّد تاريخ الوصول (اختياري) لحساب الخطة.";
    return;
  }

  const periods = planMode === "weekly" ? (() => {
    const days = daysRemainingFromISO(deadline);
    if (days === null) return null;
    if (days <= 0) return 0;
    return Math.max(1, Math.ceil(days / 7));
  })() : monthsRemainingFromISO(deadline);

  if (periods === null) {
    els.goalCalcBody.textContent = "تاريخ الوصول غير صالح.";
    return;
  }
  if (periods === 0) {
    els.goalCalcBody.textContent = "تاريخ الوصول يجب أن يكون بعد اليوم.";
    return;
  }

  const targetCents = toCents(targetNum);
  const remainingCents = Math.max(0, targetCents - currentSavedCents);
  if (remainingCents === 0) {
    els.goalCalcBody.textContent = "هذا الهدف مكتمل بالفعل (المتبقي = 0).";
    return;
  }

  const perPeriodCents = Math.ceil(remainingCents / periods);
  const unit = planMode === "weekly" ? "أسبوع" : "شهر";
  els.goalCalcBody.textContent = `المتبقي: ${formatMoney(fromCents(remainingCents), currency)} • المدة المتبقية: ${periods} ${unit} • المطلوب ${planMode === "weekly" ? "أسبوعيًا" : "شهريًا"} تقريبًا: ${formatMoney(fromCents(perPeriodCents), currency)}`;
}

function upsertGoalFromForm() {
  const name = els.goalName.value.trim().replace(/\s+/g, " ");
  const description = els.goalDescription.value.trim();
  const deadline = els.goalDeadline.value || "";
  const targetNum = normalizeNumber(els.goalTarget.value);
  const validTarget = targetNum !== null && targetNum > 0;
  els.goalTargetError.hidden = validTarget;
  els.goalNameError.hidden = true;
  els.goalNameError.textContent = "";
  if (!name) {
    els.goalNameError.textContent = "اسم الهدف مطلوب";
    els.goalNameError.hidden = false;
    return false;
  }
  if (!validTarget) return false;

  const now = Date.now();
  const id = els.goalId.value || uid();

  const normalized = normalizeName(name);
  const duplicate = state.goals.some((g) => g.id !== id && normalizeName(g.name) === normalized);
  if (duplicate) {
    els.goalNameError.textContent = "اسم الهدف مكرر — غيّر الاسم أو أضف رقمًا إذا رغبت";
    els.goalNameError.hidden = false;
    els.goalName.focus();
    els.goalName.select?.();
    return false;
  }

  const existing = state.goals.find((g) => g.id === id);
  if (existing) {
    existing.name = name;
    existing.target = targetNum;
    existing.description = description;
    existing.deadline = deadline;
    existing.updatedAt = now;
    toast("تم تعديل الهدف");
  } else {
    state.goals.push({
      id,
      name,
      target: targetNum,
      description,
      deadline,
      createdAt: now,
      updatedAt: now,
      contributions: [],
    });
    toast("تمت إضافة هدف جديد");
  }
  persist();
  render();
  return true;
}

function deleteGoal(goalId) {
  const goal = state.goals.find((g) => g.id === goalId);
  if (!goal) return;
  const ok = confirm(`حذف الهدف "${goal.name}"؟ سيتم حذف السجل أيضًا.`);
  if (!ok) return;
  const idx = state.goals.findIndex((g) => g.id === goalId);
  const snapshot = typeof structuredClone === "function" ? structuredClone(goal) : JSON.parse(JSON.stringify(goal));
  state.goals = state.goals.filter((g) => g.id !== goalId);
  persist();
  render();
  toastWithAction("تم حذف الهدف", "يمكنك التراجع الآن", "تراجع", () => {
    const insertAt = idx >= 0 ? idx : state.goals.length;
    state.goals.splice(insertAt, 0, snapshot);
    persist();
    render();
    toast("تم التراجع");
  });
}

function openAddContribution(goalId) {
  const goal = state.goals.find((g) => g.id === goalId);
  if (!goal) return;
  els.contribDialogTitle.textContent = `إضافة مبلغ إلى: ${goal.name}`;
  els.contribGoalId.value = goalId;
  els.contribId.value = "";
  els.contribAmount.value = "";
  els.contribDate.value = todayISO();
  els.contribNote.value = "";
  els.contribAmountError.hidden = true;
  openDialog(els.contribDialog);
  els.contribAmount.focus();
}

function openEditContribution(goalId, contribId) {
  const goal = state.goals.find((g) => g.id === goalId);
  if (!goal) return;
  const contrib = (goal.contributions || []).find((c) => c.id === contribId);
  if (!contrib) return;
  els.contribDialogTitle.textContent = `تعديل مبلغ: ${goal.name}`;
  els.contribGoalId.value = goalId;
  els.contribId.value = contrib.id;
  els.contribAmount.value = String(contrib.amount ?? "");
  els.contribDate.value = contrib.date || todayISO();
  els.contribNote.value = contrib.note || "";
  els.contribAmountError.hidden = true;
  openDialog(els.contribDialog);
  els.contribAmount.focus();
}

function upsertContributionFromForm() {
  const goalId = els.contribGoalId.value;
  const goal = state.goals.find((g) => g.id === goalId);
  if (!goal) return false;

  const amountNum = normalizeNumber(els.contribAmount.value);
  const validAmount = amountNum !== null && amountNum > 0;
  els.contribAmountError.hidden = validAmount;
  if (!validAmount) return false;

  const date = els.contribDate.value || "";
  const note = els.contribNote.value.trim();
  const now = Date.now();
  const contribId = els.contribId.value || uid();

  goal.contributions ??= [];
  const existing = goal.contributions.find((c) => c.id === contribId);
  if (existing) {
    existing.amount = amountNum;
    existing.date = date;
    existing.note = note;
    existing.updatedAt = now;
    toast("تم تعديل المبلغ");
  } else {
    goal.contributions.push({
      id: contribId,
      amount: amountNum,
      date,
      note,
      createdAt: now,
      updatedAt: now,
    });
    toast("تمت إضافة مبلغ");
  }
  goal.updatedAt = now;
  persist();
  render();
  return true;
}

function deleteContribution(goalId, contribId) {
  const goal = state.goals.find((g) => g.id === goalId);
  if (!goal) return;
  const contrib = (goal.contributions || []).find((c) => c.id === contribId);
  if (!contrib) return;
  const ok = confirm("حذف هذا المبلغ من السجل؟");
  if (!ok) return;
  const list = goal.contributions || [];
  const idx = list.findIndex((c) => c.id === contribId);
  const snapshot = typeof structuredClone === "function" ? structuredClone(contrib) : JSON.parse(JSON.stringify(contrib));
  goal.contributions = list.filter((c) => c.id !== contribId);
  goal.updatedAt = Date.now();
  persist();
  render();
  toastWithAction("تم حذف المبلغ", "يمكنك التراجع الآن", "تراجع", () => {
    const g = state.goals.find((x) => x.id === goalId);
    if (!g) return;
    g.contributions ??= [];
    const insertAt = idx >= 0 ? idx : g.contributions.length;
    g.contributions.splice(insertAt, 0, snapshot);
    g.updatedAt = Date.now();
    persist();
    render();
    toast("تم التراجع");
  });
}

function openBackup() {
  openDialog(els.backupDialog);
}

function csvEscape(value) {
  const s = String(value ?? "");
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function csvStringify(rows) {
  return rows.map((r) => r.map(csvEscape).join(",")).join("\r\n");
}

function csvParse(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        const next = text[i + 1];
        if (next === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ",") {
      row.push(field);
      field = "";
      continue;
    }
    if (ch === "\n") {
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
      continue;
    }
    if (ch === "\r") continue;
    field += ch;
  }

  row.push(field);
  rows.push(row);
  return rows.filter((r) => r.some((c) => String(c).trim() !== ""));
}

function exportCSV() {
  const header = [
    "recordType",
    "goalId",
    "goalName",
    "goalTarget",
    "goalDescription",
    "goalDeadline",
    "goalCreatedAt",
    "goalUpdatedAt",
    "contribId",
    "contribAmount",
    "contribDate",
    "contribNote",
    "contribCreatedAt",
    "contribUpdatedAt",
    "currency",
    "theme",
    "planMode",
  ];

  const rows = [header];
  rows.push([
    "settings",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    state.settings.currency || "",
    state.settings.theme || "system",
    state.settings.planMode || "monthly",
  ]);

  for (const g of state.goals) {
    rows.push([
      "goal",
      g.id || "",
      g.name || "",
      String(g.target ?? ""),
      g.description || "",
      g.deadline || "",
      String(g.createdAt ?? ""),
      String(g.updatedAt ?? ""),
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
    ]);

    for (const c of g.contributions || []) {
      rows.push([
        "contrib",
        g.id || "",
        "",
        "",
        "",
        "",
        "",
        "",
        c.id || "",
        String(c.amount ?? ""),
        c.date || "",
        c.note || "",
        String(c.createdAt ?? ""),
        String(c.updatedAt ?? ""),
        "",
        "",
        "",
      ]);
    }
  }

  const blob = new Blob([csvStringify(rows)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "financial-goals-backup.csv";
  a.click();
  URL.revokeObjectURL(url);
  toast("تم تصدير النسخة");
}

function toIntOrNull(s) {
  const n = Number.parseInt(String(s ?? "").trim(), 10);
  return Number.isFinite(n) ? n : null;
}

async function importCSV(file) {
  const text = await file.text();
  const rows = csvParse(text);
  if (rows.length < 2) {
    toast("ملف غير صالح", "CSV فارغ أو غير صحيح");
    return;
  }
  const header = rows[0].map((h) => String(h).trim());
  const idx = (name) => header.indexOf(name);
  const required = ["recordType", "goalId", "goalName", "goalTarget"];
  for (const r of required) {
    if (idx(r) === -1) {
      toast("ملف غير متوافق", `عمود مفقود: ${r}`);
      return;
    }
  }

  const goalsById = new Map();
  const now = Date.now();
  let importedSettings = null;

  for (const row of rows.slice(1)) {
    const get = (name) => row[idx(name)] ?? "";
    const recordType = String(get("recordType")).trim();

    if (recordType === "settings") {
      importedSettings = {
        currency: String(get("currency") ?? "").trim(),
        theme: String(get("theme") ?? "").trim() || "system",
        planMode: String(get("planMode") ?? "").trim() || "monthly",
      };
      continue;
    }

    const goalIdRaw = String(get("goalId") ?? "").trim();
    const goalId = goalIdRaw || uid();

    if (recordType === "goal") {
      const name = String(get("goalName") ?? "").trim();
      const target = normalizeNumber(get("goalTarget"));
      const description = String(get("goalDescription") ?? "").trim();
      const deadline = String(get("goalDeadline") ?? "").trim();
      const createdAt = toIntOrNull(get("goalCreatedAt")) ?? now;
      const updatedAt = toIntOrNull(get("goalUpdatedAt")) ?? createdAt;

      const existing = goalsById.get(goalId) || {
        id: goalId,
        name: "",
        target: 0,
        description: "",
        deadline: "",
        createdAt,
        updatedAt,
        contributions: [],
      };
      existing.name = name || existing.name || "هدف";
      if (typeof target === "number") existing.target = target;
      existing.description = description;
      existing.deadline = deadline;
      existing.createdAt = createdAt;
      existing.updatedAt = updatedAt;
      goalsById.set(goalId, existing);
      continue;
    }

    if (recordType === "contrib") {
      const amount = normalizeNumber(get("contribAmount"));
      if (amount === null || amount <= 0) continue;
      const contribId = String(get("contribId") ?? "").trim() || uid();
      const date = String(get("contribDate") ?? "").trim();
      const note = String(get("contribNote") ?? "").trim();
      const createdAt = toIntOrNull(get("contribCreatedAt")) ?? now;
      const updatedAt = toIntOrNull(get("contribUpdatedAt")) ?? createdAt;

      const goal =
        goalsById.get(goalId) ||
        (() => {
          const g = {
            id: goalId,
            name: String(get("goalName") ?? "").trim() || "هدف",
            target: normalizeNumber(get("goalTarget")) ?? 0,
            description: String(get("goalDescription") ?? "").trim(),
            deadline: String(get("goalDeadline") ?? "").trim(),
            createdAt: toIntOrNull(get("goalCreatedAt")) ?? now,
            updatedAt: toIntOrNull(get("goalUpdatedAt")) ?? now,
            contributions: [],
          };
          goalsById.set(goalId, g);
          return g;
        })();

      goal.contributions.push({ id: contribId, amount, date, note, createdAt, updatedAt });
      goal.updatedAt = Math.max(goal.updatedAt || 0, updatedAt);
    }
  }

  const importedGoals = [...goalsById.values()];
  const normalizedNames = new Set();
  for (const g of importedGoals) {
    const n = normalizeName(g.name);
    if (normalizedNames.has(n)) {
      toast("استيراد غير مكتمل", "يوجد أسماء أهداف مكررة داخل الملف");
      return;
    }
    normalizedNames.add(n);
  }

  state.goals = importedGoals;
  if (importedSettings) state.settings = importedSettings;
  els.currencyInput.value = state.settings.currency || "";
  els.goalPlanMode.value = state.settings.planMode === "weekly" ? "weekly" : "monthly";
  applyTheme();

  persist();
  render();
  toast("تم استيراد النسخة");
}

function resetAll() {
  const ok = confirm("مسح كل البيانات؟ لا يمكن التراجع.");
  if (!ok) return;
  state.goals = [];
  persist();
  render();
  toast("تم مسح البيانات");
}

function monthKeyFromDateString(iso) {
  const s = String(iso || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  return s.slice(0, 7);
}

function monthKeyFromTimestamp(ts) {
  const t = Number(ts);
  if (!Number.isFinite(t) || t <= 0) return null;
  const d = new Date(t);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${yyyy}-${mm}`;
}

function lastNMonthKeys(n) {
  const keys = [];
  const d = new Date();
  d.setDate(1);
  for (let i = 0; i < n; i++) {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    keys.push(`${yyyy}-${mm}`);
    d.setMonth(d.getMonth() - 1);
  }
  return keys;
}

function formatMonthKey(key) {
  const [y, m] = String(key).split("-");
  const d = new Date(`${y}-${m}-01T00:00:00`);
  if (Number.isNaN(d.getTime())) return key;
  return new Intl.DateTimeFormat("ar", { year: "numeric", month: "long" }).format(d);
}

function renderStats() {
  const currency = state.settings.currency;
  const goals = state.goals;

  const totalsCents = goals.reduce(
    (acc, g) => {
      const t = computeGoalTotals(g)._cents;
      acc.targetCents += t.targetCents;
      acc.savedCents += t.savedCents;
      acc.remainingCents += t.remainingCents;
      acc.done += t.remainingCents <= 0 ? 1 : 0;
      return acc;
    },
    { targetCents: 0, savedCents: 0, remainingCents: 0, done: 0 },
  );

  els.statsSummary.replaceChildren(
    stat("عدد الأهداف", String(goals.length)),
    stat("المكتملة", String(totalsCents.done)),
    stat("مجموع الهدف", formatMoney(fromCents(totalsCents.targetCents), currency)),
    stat("المجموع المُضاف", formatMoney(fromCents(totalsCents.savedCents), currency)),
    stat("المتبقي", formatMoney(fromCents(totalsCents.remainingCents), currency)),
  );

  const allKeys = lastNMonthKeys(12);
  const byMonth = new Map(allKeys.map((k) => [k, 0]));
  for (const g of goals) {
    for (const c of g.contributions || []) {
      const key = monthKeyFromDateString(c.date) || monthKeyFromTimestamp(c.createdAt);
      if (!key || !byMonth.has(key)) continue;
      byMonth.set(key, byMonth.get(key) + toCents(c.amount));
    }
  }

  const sumLastN = (n) =>
    allKeys
      .slice(0, n)
      .reduce((sum, k) => sum + (byMonth.get(k) || 0), 0);

  const rangeMonths = Math.min(12, Math.max(1, Number.parseInt(els.statsRange.value, 10) || 6));
  const rangeSumCents = sumLastN(rangeMonths);
  const avgCents = rangeMonths > 0 ? Math.round(rangeSumCents / rangeMonths) : 0;

  els.statsSummary.replaceChildren(
    stat("عدد الأهداف", String(goals.length)),
    stat("المكتملة", String(totalsCents.done)),
    stat("آخر شهر", formatMoney(fromCents(sumLastN(1)), currency)),
    stat("آخر 3 أشهر", formatMoney(fromCents(sumLastN(3)), currency)),
    stat("آخر 6 أشهر", formatMoney(fromCents(sumLastN(6)), currency)),
    stat("آخر سنة", formatMoney(fromCents(sumLastN(12)), currency)),
    stat(`متوسط ${rangeMonths} شهر`, formatMoney(fromCents(avgCents), currency)),
  );

  const monthKeys = allKeys.slice(0, rangeMonths);
  els.statsMonthly.replaceChildren(
    ...monthKeys.map((k) => {
      const li = document.createElement("li");
      li.className = "stats-item";
      const left = document.createElement("span");
      left.textContent = formatMonthKey(k);
      const right = document.createElement("strong");
      right.textContent = formatMoney(fromCents(byMonth.get(k) || 0), currency);
      li.append(left, right);
      return li;
    }),
  );

  drawMonthlyChart(els.statsChart, monthKeys, byMonth, currency);
}

function drawMonthlyChart(canvas, monthKeys, byMonth, currency) {
  const ctx = canvas.getContext?.("2d");
  if (!ctx) return;

  const dpr = window.devicePixelRatio || 1;
  const cssWidth = canvas.clientWidth || 600;
  const cssHeight = Number(canvas.getAttribute("height")) || 180;
  canvas.width = Math.floor(cssWidth * dpr);
  canvas.height = Math.floor(cssHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const style = getComputedStyle(document.documentElement);
  const primary = style.getPropertyValue("--primary").trim() || "#16a34a";
  const border = style.getPropertyValue("--border").trim() || "rgba(0,0,0,.12)";
  const muted = style.getPropertyValue("--muted").trim() || "rgba(0,0,0,.6)";
  const text = style.getPropertyValue("--text").trim() || "rgba(0,0,0,.9)";

  const w = cssWidth;
  const h = cssHeight;
  ctx.clearRect(0, 0, w, h);

  const padding = { t: 12, r: 10, b: 26, l: 10 };
  const plotW = Math.max(1, w - padding.l - padding.r);
  const plotH = Math.max(1, h - padding.t - padding.b);

  const keysChrono = [...monthKeys].reverse();
  const values = keysChrono.map((k) => fromCents(byMonth.get(k) || 0));
  const max = Math.max(0, ...values);
  const yMax = max <= 0 ? 1 : max;

  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padding.l, padding.t + plotH);
  ctx.lineTo(padding.l + plotW, padding.t + plotH);
  ctx.stroke();

  const xFor = (i) =>
    padding.l + (keysChrono.length <= 1 ? plotW / 2 : (i / (keysChrono.length - 1)) * plotW);
  const yFor = (v) => padding.t + plotH - (v / yMax) * plotH;

  ctx.fillStyle = primary;
  ctx.globalAlpha = 0.12;
  ctx.beginPath();
  values.forEach((v, i) => {
    const x = xFor(i);
    const y = yFor(v);
    if (i === 0) ctx.moveTo(x, padding.t + plotH);
    ctx.lineTo(x, y);
  });
  ctx.lineTo(xFor(values.length - 1), padding.t + plotH);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.strokeStyle = primary;
  ctx.lineWidth = 2;
  ctx.beginPath();
  values.forEach((v, i) => {
    const x = xFor(i);
    const y = yFor(v);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  ctx.fillStyle = primary;
  values.forEach((v, i) => {
    const x = xFor(i);
    const y = yFor(v);
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fill();
  });

  if (keysChrono.length >= 1) {
    const firstLabel = formatMonthKey(keysChrono[0]);
    const lastLabel = formatMonthKey(keysChrono[keysChrono.length - 1]);
    ctx.fillStyle = muted;
    ctx.font = "12px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial";
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    ctx.fillText(firstLabel, padding.l, h - 8);
    ctx.textAlign = "right";
    ctx.fillText(lastLabel, padding.l + plotW, h - 8);
  }

  ctx.fillStyle = text;
  ctx.textAlign = "left";
  ctx.fillText(formatMoney(max, currency), padding.l, padding.t + 12);
}

els.addGoalBtn.addEventListener("click", openAddGoal);
els.addGoalBtn2.addEventListener("click", openAddGoal);
els.backupBtn.addEventListener("click", openBackup);
els.statsBtn.addEventListener("click", () => {
  renderStats();
  openDialog(els.statsDialog);
});

els.goalForm.addEventListener("submit", (e) => {
  e.preventDefault();
  if (upsertGoalFromForm()) closeDialog(els.goalDialog);
});

els.goalName.addEventListener("input", () => {
  els.goalNameError.hidden = true;
  els.goalNameError.textContent = "";
});
els.goalTarget.addEventListener("input", updateGoalCalculator);
els.goalDeadline.addEventListener("input", updateGoalCalculator);
els.goalPlanMode.addEventListener("change", () => {
  state.settings.planMode = els.goalPlanMode.value === "weekly" ? "weekly" : "monthly";
  persist();
  updateGoalCalculator();
});
els.contribForm.addEventListener("submit", (e) => {
  e.preventDefault();
  if (upsertContributionFromForm()) closeDialog(els.contribDialog);
});

els.searchInput.addEventListener("input", () => {
  state.ui.search = els.searchInput.value;
  render();
});
els.sortSelect.addEventListener("change", () => {
  state.ui.sort = els.sortSelect.value;
  render();
});
els.filterSelect.addEventListener("change", () => {
  state.ui.filter = els.filterSelect.value;
  render();
});
els.statsRange.addEventListener("change", () => {
  renderStats();
});
els.currencyInput.addEventListener("input", () => {
  state.settings.currency = els.currencyInput.value.trim().toUpperCase();
  persist();
  render();
});

els.themeToggle.addEventListener("click", () => {
  const current = state.settings.theme || "system";
  const next = current === "system" ? "light" : current === "light" ? "dark" : "system";
  state.settings.theme = next;
  persist();
  applyTheme();
});

els.logoutBtn.addEventListener("click", async () => {
  if (!remoteAvailable) {
    toast("لا يوجد تسجيل دخول", "أنت تعمل بحفظ محلي");
    return;
  }
  try {
    await apiFetch("/api/logout", { method: "POST" });
  } catch {}
  window.location.href = "./login.html";
});

els.exportBtn.addEventListener("click", exportCSV);
els.importInput.addEventListener("change", async () => {
  const file = els.importInput.files?.[0];
  if (!file) return;
  await importCSV(file);
  els.importInput.value = "";
});
els.resetBtn.addEventListener("click", resetAll);

bindDialogCloseHelpers();
applyTheme();
requireAuthAndLoad();
