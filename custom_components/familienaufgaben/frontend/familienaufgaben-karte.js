/*
 * Familienaufgaben-Karte (custom:familienaufgaben-karte)
 * Gemeinsame Aufgaben- und Terminliste für die Familie.
 * Daten und Logik: Integration „Familienaufgaben“ (Dienste familienaufgaben.*); läuft auch noch
 * mit der früheren Pyscript-Fassung (Dienste pyscript.familienaufgaben_*).
 * Anzeige-Sensor: sensor.familienaufgaben (Attribut version → Karte lädt neu, link → Seite mit der Karte).
 * Für andere Karten: customElements.get("familienaufgaben-karte").neueAufgabe(hass, vorlage) öffnet das Formular
 * „Neue Aufgabe“ vorausgefüllt über der aktuellen Seite (siehe dort).
 */
const FA_VERSION = "1.18.1";

const STATUS = [
  { id: "neu", name: "Neu", icon: "mdi:inbox-arrow-down", farbe: "#2b8be6" },
  { id: "planung", name: "In Planung", icon: "mdi:calendar-account", farbe: "#e39b00" },
  { id: "arbeit", name: "In Bearbeitung", icon: "mdi:progress-wrench", farbe: "#8e5bd8" },
  { id: "erledigt", name: "Erledigt", icon: "mdi:check-circle", farbe: "#2e9d57" },
];
const STATUS_MAP = Object.fromEntries(STATUS.map((s) => [s.id, s]));
const SORTIERUNG = [
  ["faellig", "Nächster Termin / Frist"],
  ["erstellt_neu", "Erstellt – neueste zuerst"],
  ["erstellt_alt", "Erstellt – älteste zuerst"],
  ["geplant", "Geplanter Tag"],
  ["frist", "Frist (spätestens)"],
  ["geaendert", "Zuletzt geändert"],
  ["titel", "Bezeichnung A–Z"],
];
const GRUPPEN = [
  ["status", "Status"],
  ["kategorie", "Kategorie"],
  ["person", "Person"],
  ["keine", "Keine"],
];
const WT = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const EINHEIT = {
  tage: ["Tag", "Tage", "Tagen"],
  wochen: ["Woche", "Wochen", "Wochen"],
  monate: ["Monat", "Monate", "Monaten"],
  jahre: ["Jahr", "Jahre", "Jahren"],
};
const ER_EINHEIT = {
  minuten: ["Minute", "Minuten"],
  stunden: ["Stunde", "Stunden"],
  tage: ["Tag", "Tage"],
  wochen: ["Woche", "Wochen"],
  monate: ["Monat", "Monate"],
};
const ER_TAGESART = ["tage", "wochen", "monate"];
const ER_KANAL = [
  { id: "app", name: "App", icon: "mdi:cellphone" },
  { id: "whatsapp", name: "WhatsApp", icon: "mdi:whatsapp" },
  { id: "email", name: "E-Mail", icon: "mdi:email-outline" },
];
const ER_KANAL_MAP = Object.fromEntries(ER_KANAL.map((k) => [k.id, k]));
const ER_VORLAGEN = [[15, "minuten"], [1, "stunden"], [1, "tage"], [1, "wochen"]];
// „Benachrichtigen … wenn“: Anlässe je Aufgabe (Reihenfolge = Anzeige)
const MELDEN_BEI = [
  ["erledigt", "erledigt"],
  ["arbeit", "begonnen"],
  ["termin", "Termin/Frist geändert"],
  ["zuteilung", "übernommen/abgegeben"],
  ["aenderung", "Details geändert"],
  ["geloescht", "gelöscht"],
];
function meldenWannText(bei) {
  const n = MELDEN_BEI.filter(([w]) => (bei && bei.length ? bei : ["erledigt"]).includes(w)).map(([, t]) => t);
  return n.length > 1 ? `wenn ${n.slice(0, -1).join(", ")} oder ${n[n.length - 1]}` : `wenn ${n[0] || "erledigt"}`;
}
// notify-Dienste, die keine E-Mail verschicken
const ER_KEIN_MAIL = ["notify", "send_message", "persistent_notification", "whatsapp"];
const ICONS = [
  "mdi:broom", "mdi:vacuum", "mdi:washing-machine", "mdi:dishwasher", "mdi:silverware-fork-knife",
  "mdi:trash-can-outline", "mdi:flower", "mdi:pool", "mdi:car", "mdi:car-wrench", "mdi:cart",
  "mdi:calendar-clock", "mdi:doctor", "mdi:tools", "mdi:hammer-wrench", "mdi:television-classic",
  "mdi:movie-open", "mdi:gamepad-variant", "mdi:fish", "mdi:paw", "mdi:school", "mdi:briefcase",
  "mdi:cash", "mdi:file-document-outline", "mdi:gift-outline", "mdi:party-popper", "mdi:airplane",
  "mdi:bike", "mdi:dumbbell", "mdi:home-roof", "mdi:lightbulb-outline", "mdi:phone", "mdi:tag-outline",
];
const UI_KEY = "familienaufgaben-karte-v1";
const UI_STANDARD = {
  person: "alle", kategorie: "", tag: "", sort: "faellig", gruppe: "status",
  erledigte: true, ich: "",
};
// Standardansicht beim Öffnen: Darstellung, Reihenfolge der Status, zugeklappte Status, nach Termin unterteilte Status,
// Tage ohne Aufgaben in der Tagesansicht ausblenden (Standard: aus – sie stehen als Zeile „nichts geplant“ da)
function ansichtSauber(a) {
  const ids = STATUS.map((s) => s.id);
  const aus = { kompakt: false, reihenfolge: [...ids], zu: ["erledigt"], termin: ["planung"], leere_tage_ausblenden: false };
  if (!a || typeof a !== "object") return aus;
  aus.kompakt = a.kompakt === true;
  aus.leere_tage_ausblenden = a.leere_tage_ausblenden === true;
  const r = [];
  for (const s of Array.isArray(a.reihenfolge) ? a.reihenfolge : []) if (ids.includes(s) && !r.includes(s)) r.push(s);
  for (const s of ids) if (!r.includes(s)) r.push(s);
  aus.reihenfolge = r;
  if (Array.isArray(a.zu)) aus.zu = ids.filter((s) => a.zu.includes(s));
  if (Array.isArray(a.termin)) aus.termin = ids.filter((s) => s !== "erledigt" && a.termin.includes(s));
  return aus;
}

// ------------------------------------------------------------------ Hilfen
const esc = (s) =>
  String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
const NOTIZ_MAX = 5000; // wie logik.NOTIZ_MAX
// Innerhalb von Home Assistant zu einem Pfad wechseln (wie navigate() im Frontend)
function navigieren(pfad) {
  if (!pfad) return;
  if (/^https?:/i.test(pfad)) {
    window.location.assign(pfad);
    return;
  }
  window.history.pushState(null, "", pfad);
  window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
}
const zwei = (n) => String(n).padStart(2, "0");
const datStr = (d) => `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}`;
const heuteStr = () => datStr(new Date());

function parseDat(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ""));
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}
function plusTage(s, n) {
  const d = parseDat(s);
  d.setDate(d.getDate() + n);
  return datStr(d);
}
function plusEinheit(s, n, einheit) {
  const d = parseDat(s);
  if (einheit === "wochen") d.setDate(d.getDate() + 7 * n);
  else if (einheit === "monate") {
    const tag = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + n);
    d.setDate(Math.min(tag, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  } else d.setDate(d.getDate() + n);
  return datStr(d);
}
function tageBis(s, heute) {
  const a = parseDat(s);
  const b = parseDat(heute);
  if (!a || !b) return null;
  return Math.round((a - b) / 86400000);
}
function wochentag(s) {
  const d = parseDat(s);
  return d ? (d.getDay() + 6) % 7 : null;
}
function naechsterWochentag(heute, wt) {
  const d = parseDat(heute);
  const diff = (wt - ((d.getDay() + 6) % 7) + 7) % 7;
  d.setDate(d.getDate() + diff);
  return datStr(d);
}
function fmtTag(s, heute, kurz = false) {
  const d = parseDat(s);
  if (!d) return "";
  const diff = tageBis(s, heute);
  if (!kurz) {
    if (diff === 0) return "heute";
    if (diff === 1) return "morgen";
    if (diff === -1) return "gestern";
  }
  let t = `${WT[(d.getDay() + 6) % 7]} ${zwei(d.getDate())}.${zwei(d.getMonth() + 1)}.`;
  if (d.getFullYear() !== parseDat(heute).getFullYear()) t += d.getFullYear();
  return t;
}
function fmtZeitpunkt(iso, heute) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  const uhr = `${zwei(d.getHours())}:${zwei(d.getMinutes())}`;
  const diff = tageBis(datStr(d), heute);
  if (diff === 0) return `heute ${uhr}`;
  if (diff === -1) return `gestern ${uhr}`;
  let t = `${zwei(d.getDate())}.${zwei(d.getMonth() + 1)}.`;
  if (d.getFullYear() !== parseDat(heute).getFullYear()) t += d.getFullYear();
  return `${t} ${uhr}`;
}
function serieText(s) {
  if (!s) return "";
  const n = Number(s.n) || 1;
  let t;
  if (s.einheit === "tage") t = n === 1 ? "täglich" : `alle ${n} Tage`;
  else if (s.einheit === "wochen") {
    t = n === 1 ? "jede Woche" : `alle ${n} Wochen`;
    if (s.wochentage && s.wochentage.length) t += ` (${s.wochentage.map((i) => WT[i]).join(", ")})`;
  } else if (s.einheit === "monate") t = n === 1 ? "jeden Monat" : `alle ${n} Monate`;
  else t = n === 1 ? "jedes Jahr" : `alle ${n} Jahre`;
  if (s.basis === "erledigung") t += " nach Erledigung";
  return t;
}
function fristRelText(r) {
  if (!r) return "";
  const e = EINHEIT[r.einheit] || EINHEIT.tage;
  return `spätestens in ${r.n} ${r.n === 1 ? e[0] : e[2]}`;
}
// Unterteilung nach geplantem Termin: die nächsten 14 Tage Tag für Tag (Agenda), danach nach Monat;
// jedes Fach endet an seinem „bis“-Tag. Leere Tage nur mit mitLeeren (Zeile „nichts geplant“), leere andere Fächer nie
const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const WT_LANG = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const AGENDA_TAGE = 14;
function terminFaecher(heute) {
  const h = parseDat(heute);
  const monat = (i) => new Date(h.getFullYear(), h.getMonth() + i, 1);
  const ende = (i) => datStr(new Date(h.getFullYear(), h.getMonth() + i + 1, 0));
  const nah = ["Heute", "Morgen", "Übermorgen"];
  const tage = [];
  for (let n = 0; n < AGENDA_TAGE; n++) {
    const tag = plusTage(heute, n);
    const d = parseDat(tag);
    const wt = (d.getDay() + 6) % 7;
    let datum = `${zwei(d.getDate())}.${zwei(d.getMonth() + 1)}.`;
    if (d.getFullYear() !== h.getFullYear()) datum += d.getFullYear();
    tage.push({
      id: `tag:${tag}`,
      tag,
      name: n < nah.length ? nah[n] : WT_LANG[wt],
      zusatz: n < nah.length ? `${WT[wt]} ${datum}` : datum,
      bis: tag,
      kl: n === 0 ? "heute" : "",
      icon: n === 0 ? "mdi:calendar-today" : n < nah.length ? "mdi:calendar-arrow-right" : "mdi:calendar",
    });
  }
  return [
    { id: "verpasst", name: "Verpasst", bis: plusTage(heute, -1), kl: "verpasst", icon: "mdi:calendar-alert" },
    ...tage,
    { id: "monat", name: "Später im Monat", zusatz: MONATE[monat(0).getMonth()], bis: ende(0), icon: "mdi:calendar-month" },
    { id: "naechster_monat", name: "Nächsten Monat", zusatz: MONATE[monat(1).getMonth()], bis: ende(1), icon: "mdi:calendar-month-outline" },
    { id: "spaeter", name: "Später", bis: "9999-12-31", icon: "mdi:calendar-clock" },
  ];
}
function terminGruppen(liste, heute, praefix, mitLeeren = false) {
  const faecher = [...terminFaecher(heute), { id: "ohne", name: "Ohne Termin", kl: "ohne", icon: "mdi:calendar-blank-outline" }];
  const inhalt = Object.fromEntries(faecher.map((f) => [f.id, []]));
  for (const a of liste) {
    const f = a.geplant ? faecher.find((x) => x.bis && a.geplant <= x.bis) : null;
    inhalt[f ? f.id : "ohne"].push(a);
  }
  return faecher
    .filter((f) => inhalt[f.id].length || (mitLeeren && f.tag))
    .map((f) => ({ key: `${praefix}|${f.id}`, name: f.name, zusatz: f.zusatz || "", kl: f.kl || "", icon: f.icon, tag: f.tag || "", leer: !inhalt[f.id].length, aufgaben: inhalt[f.id] }));
}
function erText(r) {
  const n = Number(r.n) || 0;
  const e = ER_EINHEIT[r.einheit] ? r.einheit : "tage";
  let t;
  if (n === 0) t = e === "minuten" || e === "stunden" ? "zum Termin" : "am Tag selbst";
  else t = `${n} ${n === 1 ? ER_EINHEIT[e][0] : ER_EINHEIT[e][1]} vorher`;
  if (r.uhrzeit && ER_TAGESART.includes(e)) t += ` um ${r.uhrzeit}`;
  return t;
}
function erKanaeleText(r) {
  return (r.kanaele || []).map((k) => (ER_KANAL_MAP[k] || { name: k }).name).join(", ");
}
function uhrTeile(s) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(s || ""));
  if (!m) return null;
  const h = +m[1];
  const mi = +m[2];
  return h <= 23 && mi <= 59 ? [h, mi] : null;
}
// Bezugszeitpunkt: Termin (mit Uhrzeit), sonst Frist; ohne Uhrzeit gilt die Uhrzeit aus den Einstellungen
function erBezug(a, std) {
  let tag = a.geplant || null;
  let uhr = a.geplant ? uhrTeile(a.zeit) : null;
  let art = "termin";
  if (!tag) {
    tag = a.frist || null;
    uhr = null;
    art = "frist";
  }
  const d = parseDat(tag);
  if (!d) return null;
  const [h, m] = uhr || uhrTeile(std) || [8, 0];
  d.setHours(h, m, 0, 0);
  return { dt: d, art, mitUhr: !!uhr };
}
function erZeit(a, r, std) {
  const b = erBezug(a, std);
  if (!b) return null;
  const n = Math.max(0, parseInt(r.n, 10) || 0);
  const t = new Date(b.dt.getTime());
  if (r.einheit === "minuten") t.setMinutes(t.getMinutes() - n);
  else if (r.einheit === "stunden") t.setHours(t.getHours() - n);
  else {
    if (r.einheit === "monate") {
      const tag = t.getDate();
      t.setDate(1);
      t.setMonth(t.getMonth() - n);
      t.setDate(Math.min(tag, new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate()));
    } else t.setDate(t.getDate() - n * (r.einheit === "wochen" ? 7 : 1));
    const u = uhrTeile(r.uhrzeit);
    if (u) t.setHours(u[0], u[1], 0, 0);
  }
  return t;
}
const erSchluessel = (t) => `${datStr(t)}T${zwei(t.getHours())}:${zwei(t.getMinutes())}`;
const fmtDatumZeit = (t, heute) => `${fmtTag(datStr(t), heute)} ${zwei(t.getHours())}:${zwei(t.getMinutes())}`;
const erId = () => Math.random().toString(36).slice(2, 8).padEnd(6, "0");
function erKopie(liste, neueIds = false) {
  return (liste || []).map((r) => ({
    id: neueIds || !r.id ? erId() : r.id,
    n: r.n === undefined || r.n === null ? 1 : r.n,
    einheit: ER_EINHEIT[r.einheit] ? r.einheit : "tage",
    uhrzeit: r.uhrzeit || "",
    kanaele: [...(r.kanaele && r.kanaele.length ? r.kanaele : ["app"])],
  }));
}
function erBereinigt(liste) {
  const aus = [];
  for (const r of liste || []) {
    const max = r.einheit === "monate" ? 120 : 999;
    const n = parseInt(r.n, 10);
    if (String(r.n === undefined || r.n === null ? "" : r.n).trim() === "" || !(n >= 0 && n <= max))
      return { fehler: `Bei den Erinnerungen bitte eine Zahl von 0 bis ${max} eintragen.` };
    if (!r.kanaele || !r.kanaele.length) return { fehler: "Bei jeder Erinnerung mindestens einen Weg wählen." };
    aus.push({ id: r.id, n, einheit: r.einheit, uhrzeit: ER_TAGESART.includes(r.einheit) && r.uhrzeit ? r.uhrzeit : null, kanaele: [...r.kanaele] });
  }
  return { liste: aus };
}
function farbeAus(text) {
  let h = 0;
  for (const z of String(text)) h = (h * 31 + z.charCodeAt(0)) % 360;
  return `hsl(${h}, 45%, 48%)`;
}
function mitAlpha(farbe, alpha) {
  const m = /^#([0-9a-f]{6})$/i.exec(farbe || "");
  if (!m) return `rgba(127,127,127,${alpha})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
function nullZuletzt(x, y) {
  if (x === y) return 0;
  if (x === null || x === undefined) return 1;
  if (y === null || y === undefined) return -1;
  return cmpStr(x, y);
}
const terminSchluessel = (a) => (a.geplant ? `${a.geplant}T${a.zeit || "99:99"}` : null);
function faelligSchluessel(a) {
  const t = [terminSchluessel(a), a.frist ? `${a.frist}T99:99` : null].filter(Boolean).sort();
  return t[0] || null;
}
function sortiere(liste, art) {
  const neuZuerst = (a, b) => cmpStr(b.erstellt || "", a.erstellt || "");
  const fns = {
    faellig: (a, b) => nullZuletzt(faelligSchluessel(a), faelligSchluessel(b)) || neuZuerst(a, b),
    erstellt_neu: neuZuerst,
    erstellt_alt: (a, b) => cmpStr(a.erstellt || "", b.erstellt || ""),
    geplant: (a, b) => nullZuletzt(terminSchluessel(a), terminSchluessel(b)) || nullZuletzt(a.frist, b.frist) || neuZuerst(a, b),
    frist: (a, b) => nullZuletzt(a.frist, b.frist) || nullZuletzt(terminSchluessel(a), terminSchluessel(b)) || neuZuerst(a, b),
    geaendert: (a, b) => cmpStr(b.geaendert || "", a.geaendert || ""),
    titel: (a, b) => (a.titel || "").localeCompare(b.titel || "", "de", { sensitivity: "base" }) || neuZuerst(a, b),
  };
  return [...liste].sort(fns[art] || fns.faellig);
}
function ladeUi() {
  let ui;
  try {
    ui = Object.assign({}, UI_STANDARD, JSON.parse(localStorage.getItem(UI_KEY) || "{}"));
  } catch (e) {
    ui = Object.assign({}, UI_STANDARD);
  }
  for (const k of ["person", "kategorie", "tag", "sort", "gruppe", "ich"]) if (typeof ui[k] !== "string") ui[k] = UI_STANDARD[k];
  if (!ui.person) ui.person = "alle";
  delete ui.zu; // früher: zugeklappte Gruppen pro Gerät – jetzt Standardansicht
  if (ui.ansicht && typeof ui.ansicht === "object") ui.ansicht = ansichtSauber(ui.ansicht);
  else delete ui.ansicht;
  ui.erledigte = ui.erledigte !== false;
  return ui;
}
function speichereUi(ui) {
  try {
    localStorage.setItem(UI_KEY, JSON.stringify(ui));
  } catch (e) {
    /* privat/gesperrt – egal */
  }
}

// ------------------------------------------------------------------ Aussehen
const CSS_BASIS = `
  :host { display: block; }
  * { box-sizing: border-box; }
  ha-icon { --mdc-icon-size: 18px; flex: none; }
  button { font: inherit; color: inherit; }
  .icon-btn { border: none; background: none; width: 36px; height: 36px; border-radius: 50%;
    display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
    color: var(--secondary-text-color); }
  .icon-btn:hover { background: var(--secondary-background-color); }
  .icon-btn ha-icon { --mdc-icon-size: 22px; }
  .icon-btn:disabled { opacity: .3; cursor: default; background: none; }
  .primaer { border: none; background: var(--primary-color); color: var(--text-primary-color, #fff);
    border-radius: 18px; padding: 0 14px 0 10px; height: 36px; display: inline-flex; align-items: center;
    gap: 4px; font-weight: 500; cursor: pointer; white-space: nowrap; }
  .primaer:disabled { opacity: .5; cursor: default; }
  .sekundaer { border: 1px solid var(--divider-color); background: var(--card-background-color, #fff);
    border-radius: 18px; padding: 0 12px; height: 34px; display: inline-flex; align-items: center; gap: 6px;
    cursor: pointer; white-space: nowrap; }
  .sekundaer:hover { background: var(--secondary-background-color); }
  .sekundaer.gefahr { color: var(--error-color, #db4437); border-color: color-mix(in srgb, var(--error-color, #db4437) 40%, transparent); }
  .chip { display: inline-flex; align-items: center; gap: 4px; border-radius: 12px; padding: 2px 8px;
    font-size: 12.5px; line-height: 18px; background: var(--secondary-background-color);
    color: var(--primary-text-color); white-space: nowrap; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
  .chip ha-icon { --mdc-icon-size: 14px; opacity: .8; }
  .chip.ueber { background: color-mix(in srgb, var(--error-color, #db4437) 16%, transparent); color: var(--error-color, #db4437); font-weight: 500; }
  .chip.bald { background: color-mix(in srgb, var(--warning-color, #ffa600) 20%, transparent); }
  .chip.verpasst { background: color-mix(in srgb, var(--warning-color, #ffa600) 20%, transparent); }
  .chip.macher { background: color-mix(in srgb, var(--primary-color) 13%, transparent); }
  .chip.tag { background: none; border: 1px solid var(--divider-color); color: var(--secondary-text-color); }
  .chip.er { white-space: normal; overflow: visible; line-height: 17px; padding-top: 3px; padding-bottom: 3px; }
  .chip.er.ok { background: color-mix(in srgb, var(--success-color, #2e9d57) 15%, transparent); }
  .chip .er-wege { display: inline-flex; gap: 1px; margin-left: 3px; }
  .av { border-radius: 50%; object-fit: cover; flex: none; display: inline-block; vertical-align: middle; }
  .av.ini { display: inline-flex; align-items: center; justify-content: center; color: #fff; background: var(--c);
    font-weight: 600; letter-spacing: .3px; }
  .av.ini.ext { background: none; color: var(--c); border: 1.5px solid var(--c); }
  .avs { display: inline-flex; align-items: center; }
  .avs .av + .av { margin-left: -5px; box-shadow: 0 0 0 1.5px var(--card-background-color, #fff); }
`;

const CSS_KARTE = `
  :host { max-width: 980px; margin: 0 auto; }
  ha-card { overflow: hidden; }
  .kopf { padding: 12px 12px 4px 16px; }
  .titelzeile { display: flex; align-items: center; gap: 8px; }
  .titelzeile > ha-icon { --mdc-icon-size: 24px; color: var(--primary-color); }
  .titel { font-size: 20px; font-weight: 500; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ich { border: 1px solid var(--divider-color); background: none; border-radius: 16px; height: 32px;
    padding: 0 10px 0 4px; display: inline-flex; align-items: center; gap: 6px; cursor: pointer; font-size: 13px;
    color: var(--secondary-text-color); max-width: 45%; }
  .ich span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ich.unbekannt { color: var(--error-color, #db4437); border-color: currentColor; padding-left: 10px; }
  .zahlen { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 2px; }
  .zahl { font-size: 12.5px; border-radius: 10px; padding: 1px 8px; background: var(--secondary-background-color); color: var(--secondary-text-color); }
  .zahl b { color: var(--primary-text-color); font-weight: 600; }
  .zahl.rot { background: color-mix(in srgb, var(--error-color, #db4437) 15%, transparent); color: var(--error-color, #db4437); }
  .zahl.rot b { color: inherit; }
  .werkzeug { padding: 6px 12px 4px; display: flex; flex-direction: column; gap: 8px; }
  .hilfen { padding: 4px 12px 0; display: flex; flex-direction: column; gap: 6px; }
  details.pebs-hilfe { border: 1px dashed var(--divider-color); border-radius: 10px; padding: 6px 10px; }
  details.pebs-hilfe > summary { cursor: pointer; list-style: none; display: flex; gap: 6px; align-items: center; color: var(--primary-color); font-size: 13px; font-weight: 500; }
  details.pebs-hilfe > summary::-webkit-details-marker { display: none; }
  details.pebs-hilfe > summary ha-icon { --mdc-icon-size: 18px; flex: none; }
  details.pebs-hilfe .pebs-hilfe-pfeil { margin-left: auto; transition: transform .2s; }
  details.pebs-hilfe[open] .pebs-hilfe-pfeil { transform: rotate(180deg); }
  .pebs-hilfe-text { font-size: 13px; line-height: 1.45; padding-top: 6px; color: var(--primary-text-color); }
  .pebs-hilfe-text ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; }
  .pebs-hilfe-text p { margin: 6px 0 0; } .pebs-hilfe-text b { font-weight: 600; }
  .suchzeile { display: flex; gap: 8px; align-items: center; }
  .suche { flex: 1; display: flex; align-items: center; gap: 6px; height: 36px; border-radius: 18px; padding: 0 12px;
    background: var(--secondary-background-color); min-width: 0; }
  .suche ha-icon { color: var(--secondary-text-color); }
  .suche input { flex: 1; min-width: 0; border: none; outline: none; background: none; font: inherit; color: var(--primary-text-color); font-size: 14px; }
  .chips { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; padding: 1px 0 2px; -webkit-overflow-scrolling: touch; }
  .chips::-webkit-scrollbar { display: none; }
  .fchip { flex: none; border: 1px solid var(--divider-color); background: none; border-radius: 16px; height: 30px;
    padding: 0 10px; display: inline-flex; align-items: center; gap: 5px; cursor: pointer; font-size: 13px; color: var(--primary-text-color); }
  .fchip.mitbild { padding-left: 4px; }
  .fchip.an { background: color-mix(in srgb, var(--primary-color) 16%, transparent); border-color: var(--primary-color); color: var(--primary-color); font-weight: 500; }
  .fchip .zahl-klein { font-size: 11px; opacity: .7; }
  .trenner { flex: none; width: 1px; background: var(--divider-color); margin: 4px 2px; }
  .steuer { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center; font-size: 13px; color: var(--secondary-text-color); }
  .steuer label { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
  .steuer select { font: inherit; font-size: 13px; color: var(--primary-text-color); background: var(--card-background-color, #fff);
    border: 1px solid var(--divider-color); border-radius: 8px; padding: 4px 6px; max-width: 190px; }
  .filterknopf { flex: none; height: 36px; border: 1px solid var(--divider-color); background: none; border-radius: 18px; padding: 0 8px 0 10px;
    display: inline-flex; align-items: center; gap: 4px; cursor: pointer; font-size: 13.5px; color: var(--primary-text-color); }
  .filterknopf:hover { background: var(--secondary-background-color); }
  .filterknopf.aktiv { border-color: var(--primary-color); color: var(--primary-color); }
  .filterknopf ha-icon { --mdc-icon-size: 19px; }
  .filterknopf .fk-pfeil { --mdc-icon-size: 17px; transition: transform .15s; }
  .filterknopf.offen .fk-pfeil { transform: rotate(180deg); }
  .fk-zahl { min-width: 18px; height: 18px; border-radius: 9px; background: var(--primary-color); color: var(--text-primary-color, #fff);
    font-size: 11px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; padding: 0 4px; box-sizing: border-box; }
  .fk-zahl[hidden] { display: none; }
  .filterbereich { display: flex; flex-direction: column; gap: 8px; padding: 8px 10px; border-radius: 12px;
    background: color-mix(in srgb, var(--secondary-background-color) 70%, transparent); }
  .filterbereich[hidden], .filterinfo[hidden] { display: none; }
  .filterinfo { display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--primary-color); margin-top: -2px; }
  .filterinfo > ha-icon { --mdc-icon-size: 16px; flex: none; }
  .fi-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .fi-weg { flex: none; border: none; background: none; color: inherit; width: 26px; height: 26px; border-radius: 13px; cursor: pointer;
    display: inline-flex; align-items: center; justify-content: center; padding: 0; }
  .fi-weg:hover { background: var(--secondary-background-color); }
  .fi-weg ha-icon { --mdc-icon-size: 16px; }
  .ansicht { display: flex; align-items: center; gap: 6px 10px; flex-wrap: wrap; }
  .paar { display: inline-flex; align-items: center; gap: 5px; flex: none; }
  .p-lab { font-size: 12.5px; color: var(--secondary-text-color); }
  .seg2 { display: inline-flex; border: 1px solid var(--divider-color); border-radius: 15px; overflow: hidden; }
  .seg2 button { border: none; background: none; height: 28px; padding: 0 10px 0 8px; display: inline-flex; align-items: center; gap: 3px;
    cursor: pointer; font-size: 12.5px; color: var(--primary-text-color); }
  .seg2 button + button { border-left: 1px solid var(--divider-color); }
  .seg2 button:hover { background: var(--secondary-background-color); }
  .seg2 .si { display: inline-flex; }
  .seg2 ha-icon { --mdc-icon-size: 15px; color: var(--secondary-text-color); }
  .umschalter { display: inline-flex; border: 1px solid var(--divider-color); border-radius: 15px; overflow: hidden; flex: none; }
  .ums { border: none; background: none; height: 28px; padding: 0 10px 0 8px; display: inline-flex; align-items: center; gap: 4px;
    cursor: pointer; font-size: 12.5px; color: var(--secondary-text-color); }
  .ums + .ums { border-left: 1px solid var(--divider-color); }
  .ums.an { background: color-mix(in srgb, var(--primary-color) 16%, transparent); color: var(--primary-color); font-weight: 600; }
  .mini { border: 1px solid var(--divider-color); background: none; border-radius: 15px; height: 30px; padding: 0 10px 0 7px;
    display: inline-flex; align-items: center; gap: 4px; cursor: pointer; font-size: 12.5px; color: var(--secondary-text-color); flex: none; }
  .mini:hover, .ums:not(.an):hover { background: var(--secondary-background-color); }
  .ums ha-icon, .mini ha-icon { --mdc-icon-size: 17px; }
  .hinweis:empty { display: none; }
  .hinweis { margin: 6px 12px 0; padding: 10px 12px; border-radius: 10px; font-size: 14px;
    background: color-mix(in srgb, var(--primary-color) 10%, transparent); }
  .hinweis.fehler { background: color-mix(in srgb, var(--error-color, #db4437) 12%, transparent); }
  .hinweis .knoepfe { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  .liste { padding: 6px 8px 12px; }
  div.gruppe { margin-top: 6px; }
  .g-kopf { display: flex; align-items: center; gap: 8px; padding: 8px 8px 6px; cursor: pointer; user-select: none;
    font-size: 14.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .6px; color: var(--primary-text-color); }
  .g-kopf .punkt { width: 10px; height: 10px; border-radius: 50%; background: var(--g); flex: none; }
  .g-kopf ha-icon.g-icon { color: var(--g); }
  .g-kopf .anz { background: var(--secondary-background-color); border-radius: 10px; padding: 0 7px; font-size: 12px; letter-spacing: 0; }
  .g-kopf .pfeil { margin-left: auto; transition: transform .15s; }
  .gruppe.zu .pfeil { transform: rotate(-90deg); }
  .gruppe.zu .g-inhalt { display: none; }
  div.gruppe:not(.unter) + div.gruppe:not(.unter) { margin-top: 12px; }
  .unterliste { margin: 2px 0 0 14px; padding: 0 0 2px 10px; border-left: 2px solid color-mix(in srgb, var(--g) 45%, transparent); }
  div.gruppe.unter { margin-top: 4px; }
  div.gruppe.unter + div.gruppe.unter { margin-top: 14px; }
  .u-kopf { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; padding: 6px 10px; border-radius: 9px; cursor: pointer; user-select: none;
    font-size: 13.5px; font-weight: 600; color: var(--primary-text-color);
    background: color-mix(in srgb, var(--secondary-background-color) 75%, transparent); }
  .u-kopf .u-icon { --mdc-icon-size: 18px; color: var(--secondary-text-color); flex: none; }
  .u-kopf .u-zusatz { font-weight: 400; color: var(--secondary-text-color); }
  .u-kopf .anz { background: var(--card-background-color, #fff); border-radius: 10px; padding: 0 7px; font-size: 11.5px; font-weight: 600; }
  .u-kopf .pfeil { margin-left: auto; transition: transform .15s; --mdc-icon-size: 18px; color: var(--secondary-text-color); }
  .u-kopf.heute { color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 13%, transparent); }
  .u-kopf.heute .u-icon, .u-kopf.heute .u-zusatz, .u-kopf.heute .pfeil { color: var(--primary-color); }
  .u-kopf.verpasst { color: var(--error-color, #db4437); background: color-mix(in srgb, var(--error-color, #db4437) 11%, transparent); }
  .u-kopf.verpasst .u-icon, .u-kopf.verpasst .pfeil { color: var(--error-color, #db4437); }
  .u-frei { display: flex; align-items: center; gap: 8px; margin-top: 4px; padding: 2px 10px; min-height: 26px; border-radius: 9px;
    font-size: 12.5px; color: var(--secondary-text-color); }
  .u-frei .u-icon { --mdc-icon-size: 18px; opacity: .5; }
  .u-frei .u-name { font-weight: 600; }
  .u-frei .u-nichts { margin-left: auto; font-style: italic; opacity: .8; white-space: nowrap; }
  .u-frei.heute { color: var(--primary-color); }
  div.gruppe.unter + .u-frei { margin-top: 10px; }
  .u-frei + div.gruppe.unter { margin-top: 8px; }
  .gruppe.unter.zu .u-kopf { margin-bottom: 0; }
  div.gruppe.unter > .g-inhalt { padding-left: 18px; }
  .leer { padding: 28px 12px; text-align: center; color: var(--secondary-text-color); font-size: 14px; }
  .leer ha-icon { --mdc-icon-size: 40px; display: block; margin: 0 auto 8px; opacity: .5; }
  .aufgabe { margin: 6px 0; border-radius: 12px; background: var(--card-background-color, #fff);
    border: 1px solid var(--divider-color); border-left: 4px solid var(--s); overflow: hidden; transition: box-shadow .2s; }
  .aufgabe.blink { box-shadow: 0 0 0 3px var(--primary-color); }
  .aufgabe.s-erledigt .a-titel { text-decoration: line-through; color: var(--secondary-text-color); }
  .a-kopf { display: flex; gap: 10px; padding: 10px 12px 10px 10px; cursor: pointer; align-items: flex-start; }
  .a-icon { width: 34px; height: 34px; border-radius: 10px; display: flex; align-items: center; justify-content: center; flex: none; margin-top: 1px; }
  .a-icon ha-icon { --mdc-icon-size: 20px; }
  .a-haupt { flex: 1; min-width: 0; }
  .a-titel { font-size: 15px; font-weight: 500; line-height: 20px; word-break: break-word; display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
  .a-titel ha-icon { --mdc-icon-size: 15px; color: var(--secondary-text-color); }
  .a-meta { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; }
  .a-fuss { font-size: 11.5px; color: var(--secondary-text-color); margin-top: 5px; }
  .a-verbund { padding: 0 12px 8px 58px; }
  .a-verbund:empty { display: none; }
  @media (max-width: 520px) { .a-verbund { padding-left: 12px; } }
  .spill { display: inline-flex; align-items: center; gap: 3px; border-radius: 10px; padding: 1px 7px; font-size: 11.5px;
    font-weight: 600; color: var(--s); background: color-mix(in srgb, var(--s) 14%, transparent); }
  .a-details { padding: 0 12px 12px 54px; font-size: 13.5px; }
  .aufgabe.kompakt { margin: 3px 0; border-radius: 10px; }
  .a-zeile { display: flex; align-items: center; gap: 8px; min-height: 40px; padding: 4px 10px 4px 8px; cursor: pointer; }
  .z-icon { width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center; flex: none; }
  .z-icon ha-icon { --mdc-icon-size: 19px; }
  .z-titel { flex: 1; min-width: 0; font-size: 14.5px; font-weight: 500; line-height: 20px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .aufgabe.s-erledigt .z-titel { text-decoration: line-through; color: var(--secondary-text-color); font-weight: 400; }
  .z-zeichen { display: inline-flex; gap: 2px; flex: none; color: var(--secondary-text-color); }
  .z-zeichen ha-icon { --mdc-icon-size: 14px; }
  .z-status { display: inline-flex; flex: none; color: var(--s); }
  .z-status ha-icon { --mdc-icon-size: 16px; }
  .z-datum { flex: none; font-size: 12.5px; line-height: 18px; color: var(--secondary-text-color); white-space: nowrap; border-radius: 9px; }
  .z-datum.heute { color: var(--primary-color); font-weight: 600; }
  .z-datum.bald, .z-datum.verpasst { background: color-mix(in srgb, var(--warning-color, #ffa600) 22%, transparent); color: var(--primary-text-color); padding: 1px 7px; }
  .z-datum.ueber { background: color-mix(in srgb, var(--error-color, #db4437) 16%, transparent); color: var(--error-color, #db4437); font-weight: 600; padding: 1px 7px; }
  .z-avs { display: inline-flex; flex: none; }
  .z-avs.vorgesehen { opacity: .55; }
  .aufgabe.kompakt .a-details { padding: 4px 12px 12px 40px; }
  .notiz { white-space: pre-wrap; word-break: break-word; background: var(--secondary-background-color); border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; }
  .zeilen { display: grid; grid-template-columns: auto 1fr; gap: 4px 10px; align-items: center; }
  .zeilen .l { color: var(--secondary-text-color); font-size: 12.5px; }
  .zeilen .w { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; min-width: 0; }
  .pers { display: inline-flex; align-items: center; gap: 4px; margin-right: 6px; }
  .mb-wann { font-size: 12.5px; color: var(--secondary-text-color); margin-left: 2px; }
  .a-knoepfe { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .verlauf { margin-top: 10px; font-size: 12.5px; color: var(--secondary-text-color); }
  .verlauf summary { cursor: pointer; }
  .verlauf ul { margin: 6px 0 0; padding-left: 16px; }
  .verlauf li { margin: 2px 0; }
  .fuss { padding: 0 16px 10px; font-size: 11px; color: var(--secondary-text-color); opacity: .7; text-align: right; }
  @media (max-width: 480px) {
    .a-details, .aufgabe.kompakt .a-details { padding-left: 12px; }
    .titel { font-size: 18px; }
    .ums span { display: none; }
    .seg2 .si { display: none; }
    .seg2 button { padding: 0 9px; }
    .ansicht { gap: 6px 8px; }
    .mini span { display: none; }
    .mini { padding: 0 7px; }
    .ums { padding: 0 9px; }
    .z-zeichen { display: none; }
    .unterliste { margin-left: 8px; padding-left: 7px; }
    div.gruppe.unter > .g-inhalt { padding-left: 10px; }
  }
`;

const CSS_EBENE = `
  :host { font-family: var(--ha-font-family-body, Roboto, Noto, sans-serif); color: var(--primary-text-color); }
  .hinter { position: fixed; inset: 0; background: rgba(0,0,0,.45); z-index: 1000; }
  .dlg { position: fixed; z-index: 1001; left: 50%; top: 50%; transform: translate(-50%, -50%);
    width: min(560px, calc(100vw - 24px)); max-height: min(88vh, 900px); display: flex; flex-direction: column;
    background: var(--card-background-color, var(--primary-background-color, #fff)); border-radius: 18px;
    box-shadow: 0 12px 40px rgba(0,0,0,.35); overflow: hidden; }
  .dlg[hidden], .hinter[hidden], .toast[hidden] { display: none; }
  @media (max-width: 600px) {
    .dlg { left: 0; right: 0; top: auto; bottom: 0; transform: none; width: 100vw; max-height: 92vh; border-radius: 18px 18px 0 0; }
  }
  .d-kopf { display: flex; align-items: center; gap: 8px; padding: 12px 8px 8px 18px; border-bottom: 1px solid var(--divider-color); }
  .d-titel { flex: 1; font-size: 18px; font-weight: 500; }
  .d-inhalt { padding: 10px 18px 16px; overflow-y: auto; flex: 1; -webkit-overflow-scrolling: touch; }
  .d-fuss { display: flex; gap: 8px; padding: 10px 14px calc(10px + env(safe-area-inset-bottom, 0px)); border-top: 1px solid var(--divider-color); align-items: center; flex-wrap: wrap; }
  .d-fuss .platz { flex: 1; }
  .feld { margin-top: 14px; }
  .feld > .lab { font-size: 12.5px; font-weight: 600; color: var(--secondary-text-color); margin-bottom: 6px; display: flex; gap: 6px; align-items: center; }
  .feld > .lab .opt { font-weight: 400; opacity: .8; }
  .hilfe { font-size: 12px; color: var(--secondary-text-color); margin-top: 5px; }
  .hilfe.vorlage { display: flex; align-items: center; gap: 6px; margin: 0 0 4px; padding: 6px 10px; border-radius: 8px;
    background: color-mix(in srgb, var(--primary-color) 10%, transparent); color: var(--primary-text-color); }
  input[type=text], input[type=search], input[type=date], input[type=time], input[type=number], input[type=tel], input[type=email], textarea, select {
    font: inherit; font-size: 15px; color: var(--primary-text-color); background: var(--card-background-color, #fff);
    border: 1px solid var(--divider-color); border-radius: 10px; padding: 8px 10px; outline: none; max-width: 100%; }
  input:focus, textarea:focus, select:focus { border-color: var(--primary-color); box-shadow: 0 0 0 1px var(--primary-color); }
  input.gross { width: 100%; font-size: 16px; padding: 10px 12px; }
  textarea { width: 100%; min-height: 70px; resize: vertical; }
  input[type=number] { width: 72px; }
  .reihe { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .seg { display: inline-flex; flex-wrap: wrap; gap: 6px; }
  .seg button { border: 1px solid var(--divider-color); background: none; border-radius: 16px; padding: 6px 12px; cursor: pointer; font-size: 13.5px; }
  .seg button.an { background: color-mix(in srgb, var(--primary-color) 16%, transparent); border-color: var(--primary-color); color: var(--primary-color); font-weight: 600; }
  .pchips { display: flex; flex-wrap: wrap; gap: 6px; }
  .pchip { border: 1px solid var(--divider-color); background: none; border-radius: 18px; height: 34px; padding: 0 10px 0 5px;
    display: inline-flex; align-items: center; gap: 6px; cursor: pointer; font-size: 14px; }
  .pchip.an { background: color-mix(in srgb, var(--primary-color) 16%, transparent); border-color: var(--primary-color); color: var(--primary-color); font-weight: 500; }
  .pchip.plus { padding-left: 10px; color: var(--secondary-text-color); border-style: dashed; }
  .pchip.kat { padding-left: 8px; }
  .pchip.kat.an { background: var(--kb); border-color: var(--k); color: var(--k); }
  .pchip ha-icon { --mdc-icon-size: 18px; }
  .neu-extern { display: inline-flex; gap: 6px; align-items: center; }
  .neu-extern input { width: 160px; padding: 6px 10px; }
  .klein { border: none; background: var(--primary-color); color: var(--text-primary-color, #fff); border-radius: 14px; height: 30px; padding: 0 12px; cursor: pointer; font-size: 13px; }
  .schnelltage { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
  .schnelltage button { border: 1px solid var(--divider-color); background: none; border-radius: 14px; height: 28px; padding: 0 10px; cursor: pointer; font-size: 12.5px; }
  .wtage { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 8px; }
  .wtage button { width: 38px; height: 34px; border-radius: 10px; border: 1px solid var(--divider-color); background: none; cursor: pointer; font-size: 13px; }
  .wtage button.an { background: var(--primary-color); color: var(--text-primary-color, #fff); border-color: var(--primary-color); font-weight: 600; }
  .tagchips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
  .tagchip { display: inline-flex; align-items: center; gap: 2px; border: 1px solid var(--divider-color); border-radius: 14px; padding: 2px 4px 2px 10px; font-size: 13px; }
  .tagchip button { border: none; background: none; cursor: pointer; width: 22px; height: 22px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; color: var(--secondary-text-color); }
  .tagchip button ha-icon { --mdc-icon-size: 15px; }
  .vorschau { font-size: 12.5px; color: var(--primary-color); margin-top: 6px; }
  .d-fehler:empty { display: none; }
  .d-fehler { margin-top: 12px; padding: 8px 10px; border-radius: 8px; background: color-mix(in srgb, var(--error-color, #db4437) 14%, transparent); color: var(--error-color, #db4437); font-size: 14px; }
  .abschnitt { margin-top: 18px; padding-top: 12px; border-top: 1px solid var(--divider-color); }
  .abschnitt:first-child { margin-top: 4px; padding-top: 0; border-top: none; }
  .abschnitt h3 { margin: 0 0 8px; font-size: 15px; font-weight: 600; }
  .schalter { display: flex; align-items: center; gap: 8px; margin: 6px 0; cursor: pointer; font-size: 14px; }
  .schalter input { width: 18px; height: 18px; accent-color: var(--primary-color); }
  .geraete-box { margin-top: 6px; }
  .geraete-box summary { cursor: pointer; font-size: 14px; color: var(--primary-color); padding: 4px 0; }
  .geraete { display: grid; grid-template-columns: auto 1fr; gap: 6px 10px; align-items: start; margin-top: 8px; }
  .geraete .wer { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; padding-top: 2px; }
  .geraete .liste-g { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 13px; }
  .geraete label { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
  .katzeile { display: flex; align-items: center; gap: 6px; margin: 6px 0; }
  .katzeile input[type=text] { flex: 1; min-width: 0; padding: 6px 10px; }
  .katzeile input[type=color] { width: 36px; height: 34px; border: 1px solid var(--divider-color); border-radius: 8px; padding: 2px; background: none; }
  .kicon { width: 36px; height: 34px; border-radius: 8px; border: 1px solid var(--divider-color); background: none; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
  .iconraster { display: grid; grid-template-columns: repeat(auto-fill, minmax(38px, 1fr)); gap: 4px; padding: 8px; border: 1px dashed var(--divider-color); border-radius: 10px; margin: 4px 0 8px; }
  .iconraster button { height: 36px; border-radius: 8px; border: 1px solid transparent; background: none; cursor: pointer; }
  .iconraster button:hover, .iconraster button.an { border-color: var(--primary-color); }
  .iconraster input { grid-column: 1 / -1; }
  .erinn-liste { display: flex; flex-direction: column; gap: 8px; }
  .erinn { border: 1px solid var(--divider-color); border-radius: 12px; padding: 8px 6px 8px 10px; }
  .erinn .reihe { gap: 6px; }
  .erinn input[type=number] { width: 64px; padding: 7px 8px; }
  .erinn input[type=time] { padding: 7px 8px; }
  .erinn select { padding: 7px 8px; }
  .erinn .platz { flex: 1; }
  .erinn .icon-btn { width: 32px; height: 32px; }
  .er-glocke { color: var(--secondary-text-color); }
  .kchips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .kchip { border: 1px solid var(--divider-color); background: none; border-radius: 14px; height: 28px; padding: 0 10px 0 7px;
    display: inline-flex; align-items: center; gap: 4px; cursor: pointer; font-size: 12.5px; color: var(--secondary-text-color); }
  .kchip ha-icon { --mdc-icon-size: 16px; }
  .kchip.an { background: color-mix(in srgb, var(--primary-color) 16%, transparent); border-color: var(--primary-color); color: var(--primary-color); font-weight: 600; }
  .er-vorschau { font-size: 12.5px; color: var(--primary-color); margin-top: 6px; }
  .er-info .hilfe { display: flex; align-items: flex-start; gap: 4px; }
  .hilfe.warn { color: var(--warning-color, #c77700); }
  .hilfe.warn ha-icon { --mdc-icon-size: 15px; margin-top: 1px; }
  .abschnitt h4 { margin: 16px 0 6px; font-size: 13.5px; font-weight: 600; color: var(--secondary-text-color); }
  .weg { display: flex; gap: 8px; align-items: flex-start; margin: 8px 0; font-size: 14px; }
  .weg > ha-icon { margin-top: 2px; color: var(--secondary-text-color); }
  .weg > div { flex: 1; min-width: 0; }
  .weg select { padding: 5px 8px; font-size: 14px; margin-left: 4px; }
  .kontakte { display: flex; flex-direction: column; gap: 12px; margin-top: 8px; }
  .kontakt .wer { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 500; margin-bottom: 4px; }
  .kfelder { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .kfelder input { flex: 1 1 150px; min-width: 0; padding: 6px 10px; font-size: 14px; }
  .feldzeile { display: flex; align-items: center; gap: 6px 10px; flex-wrap: wrap; margin: 8px 0; font-size: 14px; }
  .feldzeile .fz-l { min-width: 92px; font-size: 13px; color: var(--secondary-text-color); }
  .lab2 { font-size: 13px; color: var(--secondary-text-color); margin: 14px 0 6px; }
  .stliste { display: flex; flex-direction: column; gap: 4px; }
  .stzeile { border: 1px solid var(--divider-color); border-left: 4px solid var(--s); border-radius: 10px; padding: 2px 6px 6px 8px; }
  .st-oben { display: flex; align-items: center; gap: 2px; }
  .st-unten { display: flex; flex-wrap: wrap; gap: 4px 16px; padding-left: 18px; }
  .st-nr { width: 18px; flex: none; font-size: 12px; color: var(--secondary-text-color); }
  .st-name { flex: 1; min-width: 0; display: inline-flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 500; }
  .st-name ha-icon { color: var(--s); }
  .stzeile .icon-btn { width: 34px; height: 34px; }
  .stzeile .icon-btn ha-icon { --mdc-icon-size: 19px; }
  .st-wahl { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; cursor: pointer; white-space: nowrap; min-height: 26px; }
  .st-wahl input { width: 17px; height: 17px; margin: 0; accent-color: var(--primary-color); }
  .papier { display: flex; align-items: center; gap: 8px; margin: 4px 0; font-size: 14px; }
  .papier span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .toast { position: fixed; z-index: 1002; left: 50%; bottom: calc(16px + env(safe-area-inset-bottom, 0px)); transform: translateX(-50%);
    background: #323232; color: #fff; border-radius: 10px; padding: 10px 12px 10px 16px; display: flex; align-items: center; gap: 12px;
    box-shadow: 0 6px 20px rgba(0,0,0,.35); font-size: 14px; max-width: calc(100vw - 24px); }
  .toast.oben { top: calc(16px + env(safe-area-inset-top, 0px)); bottom: auto; }
  .toast button { border: none; background: none; color: #8ab4f8; font-weight: 600; cursor: pointer; text-transform: uppercase; font-size: 13px; padding: 4px; }
`;

// ------------------------------------------------------------------ Position halten (gleich in allen peBs-Karten)
// Was man antippt, bleibt beim Neuzeichnen der Karte genau an seiner Stelle auf dem Bildschirm – auch wenn sie kurz
// nachlädt (solange hält die Karte ihre Höhe). Verschwindet es (z. B. ein erledigter Eintrag), rückt das Nächste an
// seine Stelle. Zeichnet die Karte ohne Tippen neu (neue Daten), bleibt stehen, was oben im Bild ist. Rollt man selbst
// (Wischen, Mausrad, Tasten), tippt man außerhalb der Karte oder ändert sich die Größe des Bildes (Tastatur auf dem
// Handy), hält der Baustein nichts mehr fest; Elemente in einem Fenster über der Seite hält er nie. Von selbst rollt
// eine Karte nie mehr ganz nach oben: PebsPosition.zeigen(el) bringt Aufgeklapptes nur so weit ins Bild, dass sein
// Anfang zu sehen ist ({ ganz: true }: das ganze Element, wenn es passt); nur Sprünge aus einer anderen Karte dürfen
// mit { oben: true } an den oberen Rand. Erkannt werden Elemente am Merkmal (data-…, id, name, for, href; sonst Tag und
// Klassen) und ihrer Nummer darunter – so übersteht der Halt das Neuzeichnen (innerHTML).
// Einbinden: PebsPosition.anbinden(this.shadowRoot) direkt nach attachShadow; mehrfaches Anbinden schadet nicht.
class PebsPosition {
  static anbinden(wurzel) {
    if (!wurzel || typeof MutationObserver === "undefined" || typeof wurzel.addEventListener !== "function") return null;
    let p = PebsPosition.gebunden.get(wurzel);
    if (!p) {
      try {
        p = new PebsPosition(wurzel);
      } catch (_e) {
        return null; // Tests ohne echtes DOM: ohne Halt
      }
      PebsPosition.gebunden.set(wurzel, p);
    }
    return p;
  }

  // Element ins Bild bringen, ohne zu springen: nur wenn sein Anfang nicht zu sehen ist, und nur so weit wie nötig.
  static zeigen(el, { oben = false, ganz = false, glatt = true } = {}) {
    if (!el?.isConnected || typeof el.getBoundingClientRect !== "function") return;
    for (const w of [el.shadowRoot, el.getRootNode?.()]) {
      const p = w && PebsPosition.gebunden.get(w);
      if (!p) continue;
      p.loslassen(); // die Karte will selbst dorthin – nichts mehr festhalten …
      p.frei = Date.now() + 1200; // … auch nicht beim gleich folgenden Neuzeichnen
    }
    const r = el.getBoundingClientRect();
    if (!r.height && !r.width) return;
    const kopf = PebsPosition.kopf(el);
    const hoehe = window.innerHeight || document.documentElement.clientHeight || 0;
    let dy = 0;
    if (oben || r.top < kopf) dy = r.top - kopf - 8;
    else {
      // so viel vom Anfang soll zu sehen sein: ein Drittel des Bildes – mit ganz das ganze Element, wenn es passt
      const passt = ganz && r.height <= hoehe - kopf - 16;
      const anfang = passt ? r.height : Math.min(r.height, Math.max(80, (hoehe - kopf) * 0.33));
      if (r.top + anfang > hoehe) dy = Math.min(r.top + anfang - hoehe + 8, r.top - kopf - 8);
    }
    if (Math.abs(dy) >= 1) PebsPosition.rollen(el, dy, glatt);
  }

  // Unterkante der Kopfleiste von Home Assistant (Titel und Tabs) – darunter beginnt das Sichtbare
  static kopf(start) {
    let n = start;
    for (let i = 0; i < 40 && n; i += 1) {
      const host = n.getRootNode?.()?.host;
      if (!host) break;
      if (host.localName === "hui-root") {
        const r = host.shadowRoot?.querySelector(".header")?.getBoundingClientRect();
        if (r) return r.height > 0 ? Math.max(0, r.bottom) : 0;
        break;
      }
      n = host;
    }
    try {
      const h = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-height"));
      return Number.isFinite(h) && h > 0 ? h : 56;
    } catch (_e) {
      return 56;
    }
  }

  // Der Bereich, in dem die Karte rollt (in Home Assistant meist die ganze Seite)
  static rollbar(start) {
    for (let n = start; n;) {
      n = n.assignedSlot || n.parentElement || n.parentNode?.host || null;
      if (!n || n === document.body || n === document.documentElement) break;
      let oy = "";
      try {
        oy = getComputedStyle(n).overflowY;
      } catch (_e) {
        oy = "";
      }
      if (["auto", "scroll", "overlay"].includes(oy) && n.scrollHeight > n.clientHeight + 1) return n;
    }
    return document.scrollingElement || document.documentElement;
  }

  // Rollen; gibt den Bereich zurück und wie weit er sich (sofort) bewegt hat
  static rollen(start, dy, glatt = false) {
    const s = PebsPosition.rollbar(start);
    const vorher = s.scrollTop;
    let ruhig = false;
    try {
      ruhig = matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch (_e) {
      ruhig = false;
    }
    try {
      s.scrollBy({ top: dy, behavior: glatt && !ruhig ? "smooth" : "instant" });
    } catch (_e) {
      s.scrollTop += dy;
    }
    return { s, bewegt: s.scrollTop - vorher };
  }

  // Merkmal eines Elements, das das Neuzeichnen übersteht (leer: keins)
  static merkmal(el) {
    if (!el || el.nodeType !== 1 || !el.attributes) return "";
    const teile = [];
    for (const a of el.attributes) {
      const stark = (a.name.startsWith("data-") && !a.name.startsWith("data-pebs")) ||
        ["id", "name", "for", "href"].includes(a.name);
      if (stark && a.value.length <= 300) teile.push(`[${a.name}="${window.CSS.escape(a.value)}"]`);
    }
    if (teile.length) return el.localName + teile.join("");
    const klassen = [...(el.classList || [])].filter((k) => !/^(auf|zu|offen|aktiv|an|aus|busy|laeuft|neu|gewaehlt|markiert)$/.test(k));
    return klassen.length ? el.localName + klassen.map((k) => `.${window.CSS.escape(k)}`).join("") : "";
  }

  static global() {
    if (PebsPosition.angemeldet) return;
    PebsPosition.angemeldet = true;
    const nutzer = () => {
      const t = Date.now();
      for (const p of PebsPosition.alle) {
        if (!p.wurzel.host?.isConnected) PebsPosition.alle.delete(p); // kommt beim nächsten Tippen wieder dazu
        p.bewegt = t;
        p.loslassen();
      }
    };
    let startY = null;
    window.addEventListener("wheel", nutzer, { passive: true, capture: true });
    window.addEventListener("touchstart", (ev) => { startY = ev.touches?.[0]?.clientY ?? null; }, { passive: true, capture: true });
    window.addEventListener("touchmove", (ev) => {
      const y = ev.touches?.[0]?.clientY;
      if (startY === null || y === undefined || Math.abs(y - startY) > 10) nutzer(); // kleines Zittern beim Tippen zählt nicht
    }, { passive: true, capture: true });
    window.addEventListener("keydown", (ev) => {
      const t = ev.composedPath?.()[0];
      if (t && (t.isContentEditable || ["input", "textarea", "select"].includes(t.localName))) return;
      if (["PageDown", "PageUp", "ArrowDown", "ArrowUp", "Home", "End", " "].includes(ev.key)) nutzer();
    }, true);
    // Ein Tipp außerhalb einer Karte (auch auf die Bildlaufleiste) beendet ihren Halt
    window.addEventListener("pointerdown", (ev) => {
      const pfad = ev.composedPath?.() || [];
      for (const p of PebsPosition.alle) if (!pfad.includes(p.wurzel)) p.loslassen();
    }, { passive: true, capture: true });
    // Tastatur auf dem Handy, Drehen, anderes Fenster: das Bild ändert sich – der Browser rollt dann selbst
    window.addEventListener("resize", nutzer, { passive: true });
    window.visualViewport?.addEventListener("resize", nutzer, { passive: true });
  }

  constructor(wurzel) {
    this.wurzel = wurzel;
    this.halt = null; // nach dem Tippen: { kette, seit, ende, max, hoehe }
    this.oben = null; // ohne Tippen: was oben im Bild ist
    this.bewegt = 0;
    this.gerollt = 0;
    this.min = null;
    this.box = null;
    this.uhr = null;
    this.bild = 0;
    this.frei = 0; // bis dahin hält der Baustein nichts fest (die Karte rollt selbst, zeigen)
    const merken = (ev) => this.tippen(ev);
    wurzel.addEventListener("pointerdown", merken, true);
    wurzel.addEventListener("click", merken, true);
    wurzel.addEventListener("change", merken, true);
    wurzel.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") merken(ev); }, true);
    PebsPosition.global();
    this.zeichnenAbfangen();
    this.beob = new MutationObserver(() => this.neu());
    this.beob.observe(wurzel, { childList: true, subtree: true });
  }

  // Zeichnet die Karte alles neu (wurzel.innerHTML = …), ist die neue ha-card einen Moment lang leer. Der Browser
  // rollte dann ganz nach oben. Deshalb vorher die Höhe festhalten; neu() gibt sie wieder frei.
  zeichnenAbfangen() {
    const art = typeof ShadowRoot === "undefined" ? null : Object.getOwnPropertyDescriptor(ShadowRoot.prototype, "innerHTML")
      || Object.getOwnPropertyDescriptor(window.Element?.prototype || {}, "innerHTML");
    if (!art?.set || !(this.wurzel instanceof ShadowRoot)) return;
    const p = this;
    Object.defineProperty(this.wurzel, "innerHTML", {
      configurable: true,
      get() { return art.get.call(this); },
      set(html) {
        const host = this.host;
        if (!p.min && host?.isConnected && host.style) {
          const h = host.getBoundingClientRect().height;
          if (h && PebsPosition.rollbar(host).scrollTop >= 1) {
            p.min = { alt: host.style.minHeight };
            host.style.minHeight = `${Math.round(h)}px`;
          }
        }
        art.set.call(this, html);
      },
    });
  }

  // Die neue ha-card, solange sie ihren Inhalt noch nicht zeigt (Lit zeichnet erst im nächsten Schritt)
  unfertig() {
    const k = this.wurzel.querySelector("ha-card");
    return k?.shadowRoot && !k.shadowRoot.querySelector("slot") ? k : null;
  }

  tippen(ev) {
    const jetzt = Date.now();
    if (ev.type !== "pointerdown" && this.halt && jetzt - this.halt.seit < 800) return; // schon gemerkt
    const host = this.wurzel.host;
    if (!host?.isConnected) return;
    const pfad = ev.composedPath?.() || [];
    const ziel = pfad.find((n) => n?.nodeType === 1 && n.getRootNode?.() === this.wurzel);
    const kette = [];
    for (let el = ziel; el && kette.length < 8; el = el.parentElement) {
      const k = this.eintrag(el);
      if (k) kette.push(k);
    }
    // Eindeutige Merkmale (data-…, id) zuerst: Klassen allein treffen nach dem Aufklappen leicht die nächste Zeile
    kette.sort((a, b) => b.sel.includes("[") - a.sel.includes("["));
    const oben = this.obenFinden();
    if (oben) kette.push(oben); // zur Not: was oben im Bild ist
    if (!kette.length) return;
    PebsPosition.alle.add(this);
    this.anschliessen();
    this.mindestEnde();
    this.halt = { kette, seit: jetzt, ende: jetzt + PebsPosition.FENSTER, max: jetzt + PebsPosition.MAX,
      hoehe: host.getBoundingClientRect().height || 0 };
    this.wecker();
  }

  eintrag(el) {
    const sel = PebsPosition.merkmal(el);
    if (!sel) return null;
    const r = el.getBoundingClientRect();
    if (!r.height && !r.width) return null;
    return { sel, nr: this.nummer(el, sel), top: r.top, danach: this.nachbar(el, "nextElementSibling"),
      davor: this.nachbar(el, "previousElementSibling") };
  }

  nachbar(el, richtung) {
    let n = el[richtung];
    for (let i = 0; n && i < 6; i += 1, n = n[richtung]) {
      const sel = PebsPosition.merkmal(n);
      const r = n.getBoundingClientRect();
      if (sel && (r.height || r.width)) return { sel, nr: this.nummer(n, sel), top: r.top };
    }
    return null;
  }

  nummer(el, sel) {
    try {
      return Math.max(0, [...this.wurzel.querySelectorAll(sel)].indexOf(el));
    } catch (_e) {
      return 0;
    }
  }

  finden(sel, nr) {
    try {
      return this.wurzel.querySelectorAll(sel)[nr] || null;
    } catch (_e) {
      return null;
    }
  }

  // Nach dem Neuzeichnen (MutationObserver – noch vor dem nächsten Bild)
  neu(versuch = 0) {
    const jetzt = Date.now();
    if (this.halt && jetzt > this.halt.ende) this.loslassen(false);
    const host = this.wurzel.host;
    if (!host?.isConnected) {
      this.mindestEnde();
      return;
    }
    const karte = versuch < 5 ? this.unfertig() : null;
    if (karte) { // erst messen, wenn die ha-card fertig ist – noch vor dem nächsten Bild, notfalls im nächsten
      const weiter = () => this.neu(versuch + 1);
      if (versuch < 4) Promise.resolve(karte.updateComplete).then(weiter, weiter);
      else requestAnimationFrame(weiter);
      return;
    }
    PebsPosition.alle.add(this);
    this.anschliessen(); // ab jetzt merkt sich der Baustein beim Rollen, was oben im Bild ist
    if (jetzt < this.frei) {
      // die Karte rollt gerade selbst (zeigen) – nichts festhalten
    } else if (this.halt) {
      this.halt.ende = Math.min(this.halt.max, Math.max(this.halt.ende, jetzt + PebsPosition.NACHLAUF));
      this.mindestHalten(); // erst die Höhe halten, dann messen – sonst rollt der Browser schon nach oben
      if (this.halten(this.halt.kette, true)) this.mindestEnde();
      this.wecker();
    } else if (this.oben && jetzt - this.bewegt > 400 && jetzt - this.gerollt > 200) {
      this.halten([this.oben], false); // nicht, während die Seite noch rollt (Schwung nach dem Wischen)
    }
    if (!this.halt) this.mindestEnde();
    this.oben = this.obenFinden();
  }

  halten(kette, tipp) {
    for (const k of kette) {
      let el = this.finden(k.sel, k.nr);
      let soll = k.top;
      if (!el && k.danach) el = this.finden(k.danach.sel, k.danach.nr); // das Nächste rückt an die Stelle
      if (!el && k.davor) {
        el = this.finden(k.davor.sel, k.davor.nr);
        soll = k.davor.top;
      }
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (!r.height && !r.width) continue;
      const dy = r.top - soll;
      if (Math.abs(dy) < 1) return true;
      const { s, bewegt } = PebsPosition.rollen(this.wurzel.host, dy, false);
      if (Math.abs(bewegt) >= 1 && Math.abs(el.getBoundingClientRect().top - r.top) < 0.5) {
        // bleibt beim Rollen stehen (z. B. in einem Fenster über der Seite): zurück, das Nächste versuchen
        try {
          s.scrollBy({ top: -bewegt, behavior: "instant" });
        } catch (_e) {
          s.scrollTop -= bewegt;
        }
        continue;
      }
      return true;
    }
    return !tipp;
  }

  // Was oben im Bild ist (nur wenn die Karte oben aus dem Bild ragt)
  obenFinden() {
    const host = this.wurzel.host;
    if (!host?.isConnected || typeof this.wurzel.elementFromPoint !== "function") return null;
    const kopf = PebsPosition.kopf(host);
    const h = host.getBoundingClientRect();
    if (h.top >= kopf || h.bottom <= kopf + 20) return null;
    const x = Math.min(Math.max(h.left + h.width / 2, 1), (window.innerWidth || 1) - 1);
    let el = this.wurzel.elementFromPoint(x, kopf + 12);
    for (; el && el.getRootNode?.() === this.wurzel; el = el.parentElement) {
      const k = this.eintrag(el);
      if (k) return k;
    }
    return null;
  }

  anschliessen() {
    const s = PebsPosition.rollbar(this.wurzel.host);
    if (s === this.box) return;
    const auf = s === document.scrollingElement || s === document.documentElement ? window : s;
    if (this.box) (this.box === document.scrollingElement || this.box === document.documentElement ? window : this.box)
      .removeEventListener("scroll", this.beimRollen);
    this.beimRollen = this.beimRollen || (() => {
      this.gerollt = Date.now();
      if (this.bild) return;
      this.bild = requestAnimationFrame(() => {
        this.bild = 0;
        if (!this.halt) this.oben = this.obenFinden();
      });
    });
    auf.addEventListener("scroll", this.beimRollen, { passive: true });
    this.box = s;
  }

  mindestHalten() {
    const host = this.wurzel.host;
    if (this.min || !host?.style || !this.halt?.hoehe) return;
    this.min = { alt: host.style.minHeight };
    host.style.minHeight = `${Math.round(this.halt.hoehe)}px`;
  }

  mindestEnde() {
    const host = this.wurzel.host;
    if (!this.min) return;
    if (host?.style) host.style.minHeight = this.min.alt;
    this.min = null;
  }

  wecker() {
    clearTimeout(this.uhr);
    const h = this.halt;
    if (!h) return;
    this.uhr = setTimeout(() => {
      if (this.halt === h && Date.now() >= h.ende) this.loslassen();
      else if (this.halt === h) this.wecker();
    }, Math.max(50, h.ende - Date.now() + 20));
  }

  loslassen(freigeben = true) {
    this.halt = null;
    clearTimeout(this.uhr);
    if (freigeben) this.mindestEnde();
  }
}
PebsPosition.gebunden = new WeakMap();
PebsPosition.alle = new Set();
PebsPosition.angemeldet = false;
PebsPosition.FENSTER = 2500; // so lange nach dem Tippen hält der Baustein fest …
PebsPosition.NACHLAUF = 1500; // … und nach jedem Neuzeichnen noch so lange (die Antwort des Diensts kommt später) …
PebsPosition.MAX = 10000; // … höchstens aber so lange

// ------------------------------------------------------------------ Karte
// ------------------------------------------------------------------ Rückmeldung beim Speichern (gleich in allen peBs-Karten)
// Der gedrückte Knopf blinkt „Wird gespeichert …“, danach steht dort „✓ Gespeichert“ oder „✗ Nicht gespeichert“ mit dem
// Grund darunter. Der Zustand hängt am Merkmal des Knopfs (Aktion, Formular, Kennung, Beschriftung) und übersteht so
// das Neuzeichnen der Karte. arbeit() meldet: false = nicht gespeichert, Text = nicht gespeichert mit Grund,
// Fehler werfen = nicht gespeichert mit Fehlertext, null = abgebrochen bzw. Rückfrage (keine Anzeige),
// alles andere = gespeichert.
class PebsSpeichern {
  constructor(wurzel) {
    this.wurzel = wurzel;
    this.stand = null;
    this.geaendert = new Set();
    try {
      const blatt = new CSSStyleSheet();
      blatt.replaceSync(PebsSpeichern.STIL);
      wurzel.adoptedStyleSheets = [...wurzel.adoptedStyleSheets, blatt];
    } catch (e) {
      /* ohne eigenen Stil: nur der Text am Knopf wechselt */
    }
    this.beobachter = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => this.anwenden());
  }

  static merkmal(knopf) {
    const attr = (el) => [...el.attributes]
      .filter((a) => /^(data-|id$|name$|value$|type$)/.test(a.name))
      .map((a) => `${a.name}=${a.value}`).join(",");
    const teile = [`${knopf.tagName}[${attr(knopf)}]`];
    const form = knopf.closest("form");
    if (form) {
      teile.push(`form[${attr(form)}]`);
      form.querySelectorAll('input[type="hidden"]').forEach((i) => teile.push(`${i.name}=${i.value}`));
    }
    for (let el = knopf.parentElement; el; el = el.parentElement) {
      const d = el.dataset || {};
      if (el !== form && (d.id || d.key || d.uid)) {
        teile.push(`${el.tagName}[${d.id || ""},${d.key || ""},${d.uid || ""}]`);
        break;
      }
    }
    teile.push(knopf._pebsSp ? knopf._pebsSp.text : (knopf.textContent || "").trim());
    return teile.join("|");
  }

  // arbeit ausführen und den Stand am Knopf zeigen; texte: {laeuft, ok, fehler} ersetzt die Standardtexte
  async speichern(knopf, arbeit, texte = {}) {
    if (!knopf || !knopf.isConnected) return arbeit();
    const merkmal = PebsSpeichern.merkmal(knopf);
    if (this.stand && this.stand.merkmal === merkmal && this.stand.phase === "laeuft") return undefined; // läuft schon
    this.beenden();
    const s = {
      merkmal, phase: "laeuft", grund: "",
      texte: { laeuft: "Wird gespeichert …", ok: "✓ Gespeichert", fehler: "✗ Nicht gespeichert", ...texte },
    };
    this.stand = s;
    this.anwenden();
    const beginn = Date.now();
    let ergebnis;
    let grund = "";
    try {
      ergebnis = await arbeit();
    } catch (e) {
      ergebnis = false;
      grund = String(e?.message || e || "");
    }
    if (ergebnis === null && !grund) {
      if (this.stand === s) this.beenden();
      return null;
    }
    if (typeof ergebnis === "string") grund = ergebnis;
    const ok = ergebnis !== false && typeof ergebnis !== "string" && !grund;
    const rest = 450 - (Date.now() - beginn); // „Wird gespeichert …“ kurz sichtbar lassen
    if (rest > 0) await new Promise((fertig) => setTimeout(fertig, rest));
    if (this.stand !== s) return ergebnis;
    s.phase = ok ? "ok" : "fehler";
    s.grund = ok ? "" : grund;
    this.anwenden();
    clearTimeout(this.uhr);
    this.uhr = setTimeout(() => {
      if (this.stand === s) this.beenden();
    }, ok ? 2500 : 6000);
    return ergebnis;
  }

  anwenden() {
    const s = this.stand;
    if (!s || !this.wurzel) return;
    this.beobachter?.disconnect();
    try {
      for (const k of this.wurzel.querySelectorAll("button")) {
        const merk = k._pebsSp ? k._pebsSp.merkmal : PebsSpeichern.merkmal(k);
        if (merk === s.merkmal) this.zeigen(k, s);
      }
    } finally {
      this.beobachter?.observe(this.wurzel, { childList: true, subtree: true });
    }
  }

  zeigen(k, s) {
    if (!k._pebsSp) {
      k._pebsSp = { merkmal: s.merkmal, html: k.innerHTML, text: (k.textContent || "").trim(), phase: "" };
      this.geaendert.add(k);
    }
    if (k._pebsSp.phase === s.phase) return;
    k._pebsSp.phase = s.phase;
    k.classList.remove("pebs-sp-laeuft", "pebs-sp-ok", "pebs-sp-fehler");
    k.classList.add(`pebs-sp-${s.phase}`);
    k.textContent = s.texte[s.phase];
    if (s.phase === "laeuft") k.setAttribute("aria-busy", "true");
    else k.removeAttribute("aria-busy");
    // Liegt der Knopf nach dem Neuzeichnen in einem zugeklappten Bereich, steht der Stand an dessen Überschrift
    let zu = null;
    for (let el = k.parentElement; el && el !== this.wurzel; el = el.parentElement) {
      if (el.tagName === "DETAILS" && !el.open) zu = el;
    }
    const ueberschrift = zu && zu.querySelector(":scope > summary");
    k._pebsSpMarke?.remove();
    k._pebsSpMarke = null;
    if (ueberschrift) {
      const m = document.createElement("span");
      m.className = `pebs-sp-marke pebs-sp-${s.phase}`;
      m.textContent = s.texte[s.phase];
      ueberschrift.appendChild(m);
      k._pebsSpMarke = m;
    }
    k._pebsSpGrund?.remove();
    if (s.phase === "fehler" && s.grund) {
      const g = document.createElement("span");
      g.className = "pebs-sp-grund";
      g.setAttribute("role", "alert");
      g.textContent = s.grund;
      if (k.parentElement) k.parentElement.appendChild(g); // unter die Knopfreihe, nicht zwischen die Knöpfe
      else k.insertAdjacentElement("afterend", g);
      k._pebsSpGrund = g;
    }
  }

  beenden() {
    clearTimeout(this.uhr);
    this.stand = null;
    this.beobachter?.disconnect();
    for (const k of this.geaendert) {
      k._pebsSpGrund?.remove();
      k._pebsSpMarke?.remove();
      if (k.isConnected && k._pebsSp) {
        k.innerHTML = k._pebsSp.html;
        k.classList.remove("pebs-sp-laeuft", "pebs-sp-ok", "pebs-sp-fehler");
        k.removeAttribute("aria-busy");
      }
      delete k._pebsSp;
      delete k._pebsSpGrund;
      delete k._pebsSpMarke;
    }
    this.geaendert.clear();
  }
}
PebsSpeichern.STIL = `
  .pebs-sp-laeuft { pointer-events:none; cursor:progress; animation:pebs-sp-blinken .9s ease-in-out infinite; }
  .pebs-sp-ok { background:var(--success-color, #43a047) !important; border-color:var(--success-color, #43a047) !important; color:#fff !important; }
  .pebs-sp-fehler { background:var(--error-color, #db4437) !important; border-color:var(--error-color, #db4437) !important; color:#fff !important; }
  .pebs-sp-marke { display:inline-block; margin-left:8px; padding:1px 8px; border-radius:10px; font-size:.78rem; font-weight:600; vertical-align:middle; }
  .pebs-sp-grund { display:block; flex-basis:100%; margin-top:4px; color:var(--error-color, #db4437); font-size:.8rem; line-height:1.3; }
  @keyframes pebs-sp-blinken { 50% { opacity:.35; } }
  @media (prefers-reduced-motion: reduce) { .pebs-sp-laeuft { animation:none; opacity:.6; } }
`;

// ------------------------------------------------------------------ Animierter Aktualisieren-Knopf (gleich in allen peBs-Karten)
// Knöpfe, die Daten neu holen, tragen data-pebs-ak. Gedrückt dreht sich das ⟳, ein Lichtstreifen läuft über den Knopf und
// dort steht „Wird aktualisiert …“; danach steht kurz „Aktualisiert“ mit ✓ (grün) oder „Nicht aktualisiert“ (rot, Grund
// darunter). Läuft eine Aktualisierung im Hintergrund (Zeitplan, anderes Gerät), setzt die Karte data-pebs-ak="laeuft" –
// dann dreht sich der Knopf ebenso (ohne ✓ am Ende). Der Zustand hängt am Merkmal des Knopfs (Aktion,
// Kennung, Beschriftung) und übersteht das Neuzeichnen der Karte; die Drehung läuft dabei ohne Sprung weiter. Eigene
// Texte: data-pebs-ak-text="Wird eingelesen …|Eingelesen|Nicht eingelesen" am Knopf oder optionen beim Drücken.
// Einbinden: PebsAktualisieren.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
// Drücken: PebsAktualisieren.anbinden(wurzel).aktualisieren(knopf, arbeit, optionen). arbeit() meldet: false = nicht
// aktualisiert, Text = nicht aktualisiert mit Grund, Fehler werfen = nicht aktualisiert mit Fehlertext, null = abgebrochen
// (keine Anzeige), alles andere = aktualisiert. optionen: { laeuft, ok, fehler } ersetzt die Texte; warten (ms, Standard
// 15 s): so lange weiterdrehen, wie die Karte den Knopf danach noch als laufend zeigt.
class PebsAktualisieren {
  static anbinden(wurzel) {
    if (!wurzel) return null;
    let a = PebsAktualisieren.gebunden.get(wurzel);
    if (!a) {
      a = new PebsAktualisieren(wurzel);
      PebsAktualisieren.gebunden.set(wurzel, a);
    }
    return a;
  }

  constructor(wurzel) {
    this.wurzel = wurzel;
    this.staende = new Map(); // Merkmal → { phase, beginn, texte, grund }
    this.extern = new Map(); // Merkmal → Beginn einer Aktualisierung, die die Karte als laufend zeigt
    this.geaendert = new Set();
    try {
      const blatt = new CSSStyleSheet();
      blatt.replaceSync(PebsAktualisieren.STIL);
      wurzel.adoptedStyleSheets = [...wurzel.adoptedStyleSheets, blatt];
    } catch (e) {
      /* ohne eigenen Stil: nur Symbol und Text wechseln */
    }
    this.beobachter = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => this.anwenden());
    this.anwenden();
  }

  static merkmal(knopf) {
    if (knopf._pebsAk) return knopf._pebsAk.merkmal;
    const attr = (el) => [...el.attributes]
      .filter((a) => /^(data-|id$|name$|value$|type$)/.test(a.name) && !a.name.startsWith("data-pebs-"))
      .map((a) => `${a.name}=${a.value}`).join(",");
    const teile = [`${knopf.tagName}[${attr(knopf)}]`];
    for (let el = knopf.parentElement; el; el = el.parentElement) {
      const d = el.dataset || {};
      if (d.id || d.key || d.uid) {
        teile.push(`${el.tagName}[${d.id || ""},${d.key || ""},${d.uid || ""}]`);
        break;
      }
    }
    teile.push((knopf.textContent || "").trim());
    return teile.join("|");
  }

  static texte(knopf, s) {
    const [laeuft, ok, fehler] = String(knopf.getAttribute("data-pebs-ak-text") || "").split("|");
    const eigen = Object.fromEntries(Object.entries({ laeuft, ok, fehler }).filter(([, t]) => t));
    return { ...PebsAktualisieren.TEXTE, ...eigen, ...(s ? s.texte : {}) };
  }

  // Zeigt die Karte den Knopf (nach dem Neuzeichnen) als laufend?
  laeuftExtern(merkmal) {
    if (typeof this.wurzel.querySelectorAll !== "function") return false;
    return [...this.wurzel.querySelectorAll('[data-pebs-ak="laeuft"]')].some((k) => PebsAktualisieren.merkmal(k) === merkmal);
  }

  // arbeit ausführen und den Stand am Knopf zeigen
  async aktualisieren(knopf, arbeit, optionen = {}) {
    if (!knopf || !knopf.isConnected) return arbeit();
    if (!knopf.hasAttribute("data-pebs-ak")) knopf.setAttribute("data-pebs-ak", "");
    const merkmal = PebsAktualisieren.merkmal(knopf);
    const alt = this.staende.get(merkmal);
    if (alt && alt.phase === "laeuft") return undefined; // läuft schon
    clearTimeout(alt?.uhr);
    const { warten = 15000, ...texte } = optionen || {};
    const s = { merkmal, phase: "laeuft", beginn: this.extern.get(merkmal) ?? Date.now(), grund: "", texte };
    this.staende.set(merkmal, s);
    this.anwenden();
    const start = Date.now();
    let ergebnis;
    let grund = "";
    try {
      ergebnis = await arbeit();
    } catch (e) {
      ergebnis = false;
      grund = String(e?.message || e || "");
    }
    if (ergebnis === null && !grund) {
      if (this.staende.get(merkmal) === s) this.loesen(merkmal);
      return null;
    }
    if (typeof ergebnis === "string") grund = ergebnis;
    const ok = ergebnis !== false && typeof ergebnis !== "string" && !grund;
    const rest = 1000 - (Date.now() - start); // mindestens eine Umdrehung – man sieht, dass der Druck ankam
    if (rest > 0) await new Promise((fertig) => setTimeout(fertig, rest));
    // Zeigt die Karte noch „läuft“ (Arbeit im Hintergrund), weiterdrehen, bis sie fertig meldet
    const bis = Date.now() + warten;
    while (ok && this.staende.get(merkmal) === s && Date.now() < bis && this.laeuftExtern(merkmal)) {
      await new Promise((fertig) => setTimeout(fertig, 250));
    }
    if (this.staende.get(merkmal) !== s) return ergebnis;
    this.extern.delete(merkmal); // das ✓ kommt von hier, nicht noch einmal vom Ende im Hintergrund
    s.phase = ok ? "ok" : "fehler";
    s.grund = ok ? "" : grund;
    this.anwenden();
    s.uhr = setTimeout(() => {
      if (this.staende.get(merkmal) === s) this.loesen(merkmal);
    }, ok ? 2200 : 6000);
    return ergebnis;
  }

  loesen(merkmal) {
    clearTimeout(this.staende.get(merkmal)?.uhr);
    this.staende.delete(merkmal);
    this.anwenden();
  }

  anwenden() {
    if (!this.wurzel || typeof this.wurzel.querySelectorAll !== "function") return;
    this.beobachter?.disconnect();
    try {
      const jetzt = Date.now();
      const knoepfe = [...this.wurzel.querySelectorAll("[data-pebs-ak]")];
      const gesehen = new Map(); // Merkmal → läuft laut Karte
      for (const k of knoepfe) {
        const m = PebsAktualisieren.merkmal(k);
        gesehen.set(m, gesehen.get(m) || k.getAttribute("data-pebs-ak") === "laeuft");
      }
      // Lauf im Hintergrund zu Ende (oder Knopf nicht mehr zu sehen): einfach wieder normal – das ✓ gibt es nur nach dem Drücken
      for (const m of this.extern.keys()) {
        if (!gesehen.get(m)) this.extern.delete(m);
      }
      for (const [m, laeuft] of gesehen) {
        if (laeuft && !this.extern.has(m)) this.extern.set(m, this.staende.get(m)?.beginn ?? jetzt);
      }
      for (const k of this.geaendert) {
        if (!k.isConnected) {
          k._pebsAkGrund?.remove();
          this.geaendert.delete(k);
        }
      }
      for (const k of knoepfe) {
        const m = PebsAktualisieren.merkmal(k);
        const s = this.staende.get(m);
        const phase = s ? s.phase : this.extern.has(m) ? "laeuft" : "";
        this.zeigen(k, phase, s, s?.beginn ?? this.extern.get(m) ?? jetzt);
      }
    } finally {
      this.beobachter?.observe(this.wurzel, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-pebs-ak"] });
    }
  }

  zeigen(k, phase, s, beginn) {
    if (!phase) {
      if (k._pebsAk) this.zuruecksetzen(k);
      return;
    }
    const grund = phase === "fehler" && s ? s.grund : "";
    if (!k._pebsAk) {
      k._pebsAk = {
        merkmal: PebsAktualisieren.merkmal(k), html: k.innerHTML, phase: "", grund: "",
        titel: k.getAttribute("title"), aria: k.getAttribute("aria-label"),
      };
      this.geaendert.add(k);
    }
    if (k._pebsAk.phase === phase && k._pebsAk.grund === grund) return;
    if (phase === "laeuft" && k._pebsAk.phase !== "laeuft") {
      k.style.setProperty("--pebs-ak-phase", `-${(Date.now() - beginn) % 1000}ms`); // Drehung ohne Sprung fortsetzen
    }
    k._pebsAk.phase = phase;
    k._pebsAk.grund = grund;
    const texte = PebsAktualisieren.texte(k, s);
    const vorlage = document.createElement("template");
    vorlage.innerHTML = k._pebsAk.html;
    const inhalt = vorlage.content;
    const symbol = { laeuft: "mdi:refresh", ok: "mdi:check", fehler: "mdi:alert-circle-outline" }[phase];
    let ikon = inhalt.querySelector("ha-icon");
    if (!ikon) {
      ikon = document.createElement("ha-icon");
      const anderes = inhalt.querySelector("ha-svg-icon, svg");
      if (anderes) anderes.replaceWith(ikon);
      else inhalt.prepend(ikon);
    }
    ikon.setAttribute("icon", symbol);
    ikon.classList.add("pebs-ak-ikon");
    // Beschriftung: der erste Text außerhalb des Symbols bekommt den neuen Text (Leerzeichen davor und danach bleiben),
    // weitere Texte werden leer
    let beschriftet = false;
    const gang = document.createTreeWalker(inhalt, NodeFilter.SHOW_TEXT);
    for (let t = gang.nextNode(); t; t = gang.nextNode()) {
      if (ikon.contains(t) || !t.nodeValue.trim()) continue;
      const [, vor, , nach] = t.nodeValue.match(/^(\s*)([\s\S]*?)(\s*)$/);
      t.nodeValue = beschriftet ? "" : vor + texte[phase] + nach;
      beschriftet = true;
    }
    k.replaceChildren(inhalt);
    k.classList.remove("pebs-ak-laeuft", "pebs-ak-ok", "pebs-ak-fehler");
    k.classList.add(`pebs-ak-${phase}`);
    k.classList.toggle("pebs-ak-rund", !beschriftet);
    if (phase === "laeuft") k.setAttribute("aria-busy", "true");
    else k.removeAttribute("aria-busy");
    const titel = grund ? `${texte[phase]}: ${grund}` : texte[phase];
    k.setAttribute("title", titel);
    if (!beschriftet) k.setAttribute("aria-label", titel);
    k._pebsAkGrund?.remove();
    k._pebsAkGrund = null;
    if (grund && beschriftet) {
      const g = document.createElement("span");
      g.className = "pebs-ak-grund";
      g.setAttribute("role", "alert");
      g.textContent = grund;
      if (k.parentElement) k.parentElement.appendChild(g); // unter die Knopfreihe, nicht zwischen die Knöpfe
      else k.insertAdjacentElement("afterend", g);
      k._pebsAkGrund = g;
    }
  }

  zuruecksetzen(k) {
    const a = k._pebsAk;
    k._pebsAkGrund?.remove();
    k.innerHTML = a.html;
    k.classList.remove("pebs-ak-laeuft", "pebs-ak-ok", "pebs-ak-fehler", "pebs-ak-rund");
    k.removeAttribute("aria-busy");
    k.style.removeProperty("--pebs-ak-phase");
    if (a.titel === null) k.removeAttribute("title");
    else k.setAttribute("title", a.titel);
    if (a.aria === null) k.removeAttribute("aria-label");
    else k.setAttribute("aria-label", a.aria);
    delete k._pebsAk;
    delete k._pebsAkGrund;
    this.geaendert.delete(k);
  }
}
PebsAktualisieren.gebunden = new WeakMap();
PebsAktualisieren.TEXTE = { laeuft: "Wird aktualisiert …", ok: "Aktualisiert", fehler: "Nicht aktualisiert" };
PebsAktualisieren.STIL = `
  [data-pebs-ak] { transition:transform .12s ease, background-color .25s ease, border-color .25s ease, color .25s ease; }
  [data-pebs-ak]:active { transform:scale(.94); }
  [data-pebs-ak] ha-icon { display:inline-flex; transition:transform .45s ease; }
  @media (hover: hover) {
    [data-pebs-ak]:not(.pebs-ak-laeuft, .pebs-ak-ok, .pebs-ak-fehler, :disabled):hover ha-icon { transform:rotate(180deg); }
  }
  .pebs-ak-laeuft, .pebs-ak-ok, .pebs-ak-fehler { position:relative; overflow:hidden; opacity:1 !important; }
  .pebs-ak-laeuft { pointer-events:none; cursor:progress; }
  .pebs-ak-laeuft .pebs-ak-ikon { animation:pebs-ak-drehen 1s linear infinite; animation-delay:var(--pebs-ak-phase, 0ms); }
  .pebs-ak-laeuft:not(.pebs-ak-rund)::after {
    content:""; position:absolute; inset:0; border-radius:inherit; pointer-events:none;
    background:linear-gradient(105deg, transparent 30%, rgba(255,255,255,.5) 50%, transparent 70%) no-repeat;
    background:linear-gradient(105deg, transparent 30%, color-mix(in srgb, currentColor 40%, transparent) 50%, transparent 70%) no-repeat;
    background-size:250% 100%; animation:pebs-ak-streifen 1.4s ease-in-out infinite;
  }
  .pebs-ak-laeuft.pebs-ak-rund { color:var(--primary-color, #03a9f4) !important; animation:pebs-ak-puls 1.2s ease-out infinite; }
  .pebs-ak-ok { background:var(--success-color, #43a047) !important; border-color:var(--success-color, #43a047) !important; color:#fff !important; }
  .pebs-ak-fehler { background:var(--error-color, #db4437) !important; border-color:var(--error-color, #db4437) !important; color:#fff !important;
    animation:pebs-ak-wackeln .45s ease-in-out; }
  .pebs-ak-ok .pebs-ak-ikon { animation:pebs-ak-hupf .5s cubic-bezier(.3, 1.6, .5, 1) both; }
  .pebs-ak-grund { display:block; flex-basis:100%; margin-top:4px; color:var(--error-color, #db4437); font-size:.8rem; line-height:1.3; }
  @keyframes pebs-ak-drehen { to { transform:rotate(360deg); } }
  @keyframes pebs-ak-streifen { from { background-position:130% 0; } to { background-position:-30% 0; } }
  @keyframes pebs-ak-puls {
    from { box-shadow:0 0 0 0 rgba(3, 169, 244, .45); box-shadow:0 0 0 0 color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent); }
    to { box-shadow:0 0 0 10px rgba(3, 169, 244, 0); box-shadow:0 0 0 10px color-mix(in srgb, var(--primary-color, #03a9f4) 0%, transparent); }
  }
  @keyframes pebs-ak-hupf { from { transform:scale(.2) rotate(-120deg); opacity:0; } to { transform:none; opacity:1; } }
  @keyframes pebs-ak-wackeln { 20%, 60% { transform:translateX(-3px); } 40%, 80% { transform:translateX(3px); } }
  @media (prefers-reduced-motion: reduce) {
    .pebs-ak-laeuft .pebs-ak-ikon { animation-duration:2.5s; }
    .pebs-ak-laeuft::after, .pebs-ak-laeuft.pebs-ak-rund, .pebs-ak-ok .pebs-ak-ikon, .pebs-ak-fehler { animation:none; }
  }
`;
// ------------------------------------------------------------------ Ende „Animierter Aktualisieren-Knopf“

// ------------------------------------------------------------------ ✕ zum Leeren (gleich in allen peBs-Karten)
// Jedes Eingabe- und Suchfeld (Text, Zahl, Suche, E-Mail, Telefon, Passwort, mehrzeilig) zeigt rechts ein ✕, sobald etwas
// drinsteht: in Suchfeldern immer, in den anderen Feldern, solange man darin schreibt (am Rechner auch beim Darüberfahren).
// Ein Tipp aufs ✕ leert das Feld und meldet das der Karte wie getippt: „input“ sofort, „change“ beim Verlassen des Felds –
// oder sofort, wenn das Feld nicht ausgewählt war. Ein Suchfeld, das nicht ausgewählt war, wird dabei nicht ausgewählt
// (am Handy geht keine Tastatur auf). Strg+Z direkt danach holt den Text zurück. Am Aufbau der Karte ändert sich nichts:
// Das ✕ ist ein Hintergrundbild im Feld, ein Tipp in seinen Bereich wird abgefangen. Ohne ✕ bleiben Datum und Uhrzeit,
// schreibgeschützte Felder und Felder mit data-pebs-x="aus" (z. B. mit eigenem Knopf zum Leeren).
// Einbinden: PebsLeeren.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
class PebsLeeren {
  static anbinden(wurzel) {
    if (!wurzel) return null;
    let l = PebsLeeren.gebunden.get(wurzel);
    if (!l) {
      l = new PebsLeeren(wurzel);
      PebsLeeren.gebunden.set(wurzel, l);
    }
    return l;
  }

  constructor(wurzel) {
    this.wurzel = wurzel;
    this.treffer = null;
    this.ueber = null;
    try {
      const blatt = new CSSStyleSheet();
      blatt.replaceSync(PebsLeeren.stil());
      wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), blatt];
    } catch (e) {
      return; // ältere Browser oder Tests ohne echtes DOM: ohne ✕
    }
    if (typeof wurzel.addEventListener !== "function") return;
    this.markieren(wurzel);
    if (typeof MutationObserver !== "undefined") {
      new MutationObserver((liste) => {
        for (const m of liste) for (const n of m.addedNodes) if (n.nodeType === 1) this.markieren(n);
      }).observe(wurzel, { childList: true, subtree: true });
    }
    const an = (art, f) => wurzel.addEventListener(art, f, true);
    an("pointerdown", (e) => this.runter(e));
    an("mousedown", (e) => {
      if (this.treffer && this.treffer.el === e.target) e.preventDefault(); // Fokus und Einfügemarke bleiben, wo sie sind
    });
    an("click", (e) => this.klick(e));
    an("pointerover", (e) => {
      if (e.pointerType === "mouse") this.breite(e.target);
    });
    an("pointermove", (e) => this.zeiger(e));
    an("pointerout", (e) => {
      if (e.target === this.ueber) this.zeiger(null);
    });
    an("focusin", (e) => this.breite(e.target));
    an("focusout", (e) => this.verlassen(e.target));
    an("input", (e) => {
      if (e.isTrusted && e.target) delete e.target._pebsLeerAlt; // danach selbst getippt: Strg+Z wie gewohnt
      if (e.target && e.target.localName === "textarea") this.breite(e.target); // Rollbalken kann dazukommen
    });
    an("change", (e) => {
      if (e.target) delete e.target._pebsLeerOffen;
    });
    an("keydown", (e) => this.taste(e));
  }

  static feld(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.localName === "textarea") return true;
    return el.localName === "input" && PebsLeeren.TYPEN.includes(el.type);
  }

  static suche(el) {
    if (el.type === "search" || el.getAttribute("role") === "searchbox") return true;
    const d = el.dataset ? Object.values(el.dataset) : [];
    const text = [el.name, el.getAttribute("class"), el.getAttribute("aria-label"), el.getAttribute("placeholder"), ...d].join(" ");
    return /such|search|filter/i.test(text);
  }

  // Felder kennzeichnen; ohne Platzhalter bekommen sie einen leeren, damit :placeholder-shown „leer“ anzeigt
  markieren(knoten) {
    const liste = PebsLeeren.feld(knoten) ? [knoten] : knoten.querySelectorAll ? knoten.querySelectorAll("input, textarea") : [];
    for (const el of liste) {
      if (!PebsLeeren.feld(el) || el.hasAttribute("data-pebs-x")) continue;
      const suche = PebsLeeren.suche(el);
      el.setAttribute("data-pebs-x", suche ? "suche" : "");
      if (!(el.getAttribute("placeholder") || "").trim()) el.setAttribute("placeholder", " ");
      if (suche && el.isConnected) this.breite(el);
    }
  }

  aktiv(el) {
    const a = el && el.getAttribute("data-pebs-x");
    return a !== null && a !== undefined && a !== "aus";
  }

  // Schmale Felder bekommen ein kleineres ✕; in mehrzeiligen Feldern rückt es links neben den Rollbalken
  breite(el) {
    if (!PebsLeeren.feld(el) || !this.aktiv(el)) return;
    if (el.localName === "textarea") {
      const st = getComputedStyle(el);
      const rb = el.offsetWidth - el.clientWidth - (parseFloat(st.borderLeftWidth) || 0) - (parseFloat(st.borderRightWidth) || 0);
      const neu = rb > 0 ? `${rb}px` : "";
      if (el.style.getPropertyValue("--pebs-x-rb") !== neu) {
        if (neu) el.style.setProperty("--pebs-x-rb", neu);
        else el.style.removeProperty("--pebs-x-rb");
      }
      return;
    }
    const w = el.offsetWidth;
    if (w) el.toggleAttribute("data-pebs-x-eng", w < 110);
  }

  leer(el) {
    try {
      return el.matches(":placeholder-shown");
    } catch (e) {
      return !el.value;
    }
  }

  // Ist das ✕ gerade zu sehen?
  sichtbar(el, e) {
    if (!this.aktiv(el) || el.readOnly || el.disabled || this.leer(el)) return false;
    if (el.getAttribute("data-pebs-x") === "suche" || this.wurzel.activeElement === el) return true;
    if (!e || e.pointerType !== "mouse") return false;
    try {
      return matchMedia("(any-hover: hover)").matches;
    } catch (x) {
      return true;
    }
  }

  // Liegt der Zeiger auf dem ✕? Rechts im Feld, bei mehrzeiligen Feldern oben rechts
  imX(el, e) {
    const r = el.getBoundingClientRect();
    if (!r.width) return false;
    const st = getComputedStyle(el);
    const rechts = el.localName === "textarea" // mehrzeilig: links vom Rollbalken
      ? r.left + (parseFloat(st.borderLeftWidth) || 0) + el.clientWidth
      : r.right - (parseFloat(st.borderRightWidth) || 0);
    const breite = el.hasAttribute("data-pebs-x-eng") ? 26 : 34;
    if (e.clientX < rechts - breite || e.clientX > rechts + 1) return false;
    if (el.localName === "textarea") return e.clientY <= r.top + (parseFloat(st.borderTopWidth) || 0) + 34;
    return true;
  }

  runter(e) {
    this.treffer = null;
    const el = e.target;
    if (e.button || !PebsLeeren.feld(el) || !this.sichtbar(el, e) || !this.imX(el, e)) return;
    this.treffer = { el, fokus: this.wurzel.activeElement === el, zeit: Date.now() };
  }

  klick(e) {
    const t = this.treffer;
    this.treffer = null;
    if (!t || t.el !== e.target || e.button || Date.now() - t.zeit > 2500 || !this.imX(t.el, e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    this.leeren(t.el, t.fokus);
  }

  leeren(el, fokus) {
    el._pebsLeerAlt = el.value;
    el.value = "";
    this.melden(el, fokus);
    if (fokus && !el.isConnected) this.wiederfinden(el); // die Karte hat das Feld neu gezeichnet: dort weiterschreiben
  }

  // input sofort; change beim Verlassen des Felds wie beim Tippen – oder sofort, wenn es nicht ausgewählt ist
  melden(el, fokus) {
    let ereignis;
    try {
      ereignis = new InputEvent("input", { bubbles: true, composed: true, inputType: "deleteContentBackward" });
    } catch (x) {
      ereignis = new Event("input", { bubbles: true, composed: true });
    }
    el.dispatchEvent(ereignis);
    if (fokus && el.isConnected && this.wurzel.activeElement === el) el._pebsLeerOffen = true;
    else el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  verlassen(el) {
    if (!el || !el._pebsLeerOffen) return;
    delete el._pebsLeerOffen;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  wiederfinden(alt) {
    const merkmal = (el) => [el.localName, el.type, el.name, el.getAttribute("class"),
      ...[...el.attributes].filter((a) => a.name.startsWith("data-") && !a.name.startsWith("data-pebs-x")).map((a) => `${a.name}=${a.value}`)].join("|");
    const m = merkmal(alt);
    const gleich = [...this.wurzel.querySelectorAll("input, textarea")].filter((el) => merkmal(el) === m);
    if (gleich.length === 1) {
      try {
        gleich[0].focus({ preventScroll: true });
      } catch (x) {
        /* nichts */
      }
    }
  }

  // Strg+Z gleich nach dem Leeren holt den Text zurück
  taste(e) {
    const el = e.target;
    if (!el || el._pebsLeerAlt === undefined || el.value !== "") return;
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== "z") return;
    e.preventDefault();
    const alt = el._pebsLeerAlt;
    delete el._pebsLeerAlt;
    el.value = alt;
    const offen = el._pebsLeerOffen;
    delete el._pebsLeerOffen;
    el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    if (!offen) el.dispatchEvent(new Event("change", { bubbles: true })); // war das Leeren schon gemeldet, auch das Zurückholen
  }

  // Maus über dem ✕: Hand als Zeiger, ✕ dunkler
  zeiger(e) {
    const el = e && e.pointerType === "mouse" && PebsLeeren.feld(e.target) && this.sichtbar(e.target, e) && this.imX(e.target, e)
      ? e.target : null;
    if (el === this.ueber) return;
    if (this.ueber) this.ueber.removeAttribute("data-pebs-x-ueber");
    this.ueber = el;
    if (el) el.setAttribute("data-pebs-x-ueber", "");
  }

  static stil() {
    const bild = (deckung) => `url("data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><circle cx='12' cy='12' r='10' fill='#7a7a7a' fill-opacity='${deckung}'/>`
      + "<path d='M8.2 8.2l7.6 7.6M15.8 8.2l-7.6 7.6' stroke='#fff' stroke-width='2.2' stroke-linecap='round'/></svg>")}")`;
    const v = '[data-pebs-x]:not([data-pebs-x="aus"]):not(:placeholder-shown):read-write';
    const zu = (z) => [`${v}:is(:focus, [data-pebs-x="suche"])${z}`];
    const ueber = (z) => [`${v}:hover${z}`];
    const regel = (sel, inhalt) => `${sel.join(", ")} { ${inhalt} }`;
    const an = `padding-right:30px !important; background-image:${bild(0.6)} !important; background-repeat:no-repeat !important;
      background-size:18px 18px !important; background-position:right 7px center !important; background-origin:padding-box !important;`;
    const eng = "padding-right:24px !important; background-size:15px 15px !important; background-position:right 5px center !important;";
    const oben = "background-position:right calc(7px + var(--pebs-x-rb, 0px)) top 7px !important;";
    const ohneDreher = "-webkit-appearance:none; appearance:none; margin:0;";
    return `
      ${regel(zu(""), an)}
      ${regel(zu("[data-pebs-x-eng]"), eng)}
      ${regel(zu("").map((s) => `textarea${s}`), oben)}
      ${regel(zu("[data-pebs-x-eng]").map((s) => `input[type="number"]${s}::-webkit-inner-spin-button`), ohneDreher)}
      @media (any-hover: hover) {
        ${regel(ueber(""), an)}
        ${regel(ueber("[data-pebs-x-eng]"), eng)}
        ${regel(ueber("").map((s) => `textarea${s}`), oben)}
        ${regel(ueber("[data-pebs-x-eng]").map((s) => `input[type="number"]${s}::-webkit-inner-spin-button`), ohneDreher)}
        ${v}[data-pebs-x-ueber] { cursor:pointer !important; background-image:${bild(0.9)} !important; }
      }
      textarea[data-pebs-x]:not([data-pebs-x="aus"]):read-write { padding-right:30px !important; }
      input[type="search"][data-pebs-x]:not([data-pebs-x="aus"])::-webkit-search-cancel-button { -webkit-appearance:none; appearance:none; display:none; }
    `;
  }
}
PebsLeeren.TYPEN = ["text", "search", "number", "email", "url", "tel", "password"];
PebsLeeren.gebunden = new WeakMap();
// ------------------------------------------------------------------ Ende „✕ zum Leeren“

// ------------------------------------------------------------------ Markieren und kopieren (gleich in allen peBs-Karten)
// Home Assistant sperrt im Dashboard das Markieren (hui-root: user-select:none). Der Baustein macht Texte und Zahlen der
// Karte wieder markierbar (am Handy lange drücken, am Rechner ziehen oder doppelklicken); Knöpfe, Reiter und Schalter
// bleiben ausgenommen. Solange etwas markiert oder ein Zettel offen ist, hält halten() das Neuzeichnen an und holt es
// danach nach. Der Klick am Ende einer Markierung löst nichts aus. In Diagrammen öffnet ein Tipp auf einen Teil mit
// data-tip (HTML) oder SVG-<title> einen Zettel mit den Werten: Er bleibt stehen, bis woanders getippt wird, lässt sich
// markieren und kopiert mit „Kopieren“ alles. zeigen(html|{text}, ereignis, element[, behaelter]) öffnet ihn auch für eigene Tooltips.
// Optionen: nurIn = nur diese Teile markierbar, tips = eigene Tooltips der Karte (bei offenem Zettel ausgeblendet),
// aktionen = weitere Teile, die selbst etwas tun (dort kein Zettel), titel = auch der Hinweistext (title) von HTML-Teilen.
class PebsMarkieren {
  constructor(wurzel, optionen = {}) {
    this.wurzel = wurzel;
    this.opt = optionen;
    this.wartet = new Map(); // aufgeschobenes Neuzeichnen, je Aufruf nur das letzte
    this.zettelEl = null;
    this.tippsBlatt = null;
    try {
      const blatt = new CSSStyleSheet();
      blatt.replaceSync(PebsMarkieren.stil(optionen));
      const neu = [blatt];
      if (optionen.tips) {
        this.tippsBlatt = new CSSStyleSheet();
        this.tippsBlatt.replaceSync(`${optionen.tips} { visibility:hidden !important; }`);
        this.tippsBlatt.disabled = true;
        neu.push(this.tippsBlatt);
      }
      wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), ...neu];
    } catch (e) {
      /* ältere Browser: ohne eigenen Stil */
    }
    if (!wurzel || typeof wurzel.addEventListener !== "function") return; // ohne echtes DOM (Tests)
    wurzel.addEventListener("pointerdown", (e) => this._runter(e), true);
    wurzel.addEventListener("click", (e) => this._klickVorher(e), true);
    wurzel.addEventListener("click", (e) => this._klickNachher(e));
    PebsMarkieren.global();
  }

  static stil(o) {
    return `${o.nurIn || ":host"} { -webkit-user-select:text; user-select:text; -webkit-touch-callout:default; }
    ${PebsMarkieren.NICHT_MARKIERBAR} { -webkit-user-select:none; user-select:none; }
    input, textarea, [contenteditable]:not([contenteditable="false"]) { -webkit-user-select:text; user-select:text; }
    .pebs-mk-zettel { position:absolute; z-index:30; box-sizing:border-box; min-width:130px; max-width:min(300px, calc(100% - 8px));
      padding:8px 10px 6px; border-radius:10px; border:1px solid var(--divider-color, #ddd); text-align:left; white-space:normal;
      background:var(--card-background-color, var(--ha-card-background, #fff)); color:var(--primary-text-color, #212121);
      box-shadow:0 4px 14px rgba(0,0,0,.22); font-size:.82rem; line-height:1.4; font-weight:normal; letter-spacing:normal;
      -webkit-user-select:text; user-select:text; pointer-events:auto; cursor:auto; }
    .pebs-mk-inhalt { overflow-wrap:anywhere; }
    .pebs-mk-inhalt.pebs-mk-text { white-space:pre-line; }
    .pebs-mk-leiste { display:flex; justify-content:flex-end; gap:6px; margin-top:6px; }
    .pebs-mk-zettel button { all:unset; display:inline-flex; align-items:center; box-sizing:border-box; padding:3px 10px; min-height:26px;
      border-radius:13px; border:1px solid var(--divider-color, #ddd); font:inherit; font-size:.78rem; line-height:1.2;
      color:var(--primary-color, #03a9f4); background:transparent; cursor:pointer; -webkit-user-select:none; user-select:none; }
    .pebs-mk-zettel button:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
    .pebs-mk-zettel button.pebs-mk-zu { color:var(--secondary-text-color, #727272); }`;
  }

  // Markierter Text in dieser Karte?
  markiert() {
    let s = null;
    try {
      s = this.wurzel.getSelection ? this.wurzel.getSelection() : document.getSelection();
    } catch (e) {
      s = null;
    }
    if (!s || s.isCollapsed || !s.rangeCount || !String(s).trim()) return false;
    const drin = (n) => !!n && (n === this.wurzel.host || this.wurzel.contains(n));
    if (drin(s.anchorNode) || drin(s.focusNode)) return true;
    try {
      const r = s.getComposedRanges ? s.getComposedRanges({ shadowRoots: [this.wurzel] })[0] : null;
      return !!r && (drin(r.startContainer) || drin(r.endContainer));
    } catch (e) {
      return false;
    }
  }

  belegt() {
    if (this.zettelEl && !this.zettelEl.isConnected) this.zettelZu(false);
    return !!this.zettelEl || this.markiert();
  }

  // Am Anfang des Neuzeichnens: if (this._mk.halten(() => this._render())) return; – später kommt jeder Aufruf einmal dran
  halten(weiter) {
    if (!this.belegt()) return false;
    const k = String(weiter);
    this.wartet.delete(k);
    this.wartet.set(k, weiter);
    PebsMarkieren.wartende.add(this);
    return true;
  }

  nachholen() {
    if (PebsMarkieren.unten || this.belegt()) return;
    PebsMarkieren.wartende.delete(this);
    const alle = [...this.wartet.values()];
    this.wartet.clear();
    alle.forEach((f) => {
      try {
        f();
      } catch (e) {
        console.error(e);
      }
    });
  }

  // Knopf antippen beendet die Markierung, damit er wirkt; in Text tippen erledigt der Browser selbst
  _runter(e) {
    if (e.button || !this.markiert()) return;
    let weg = !!this.opt.nurIn;
    for (const el of e.composedPath()) {
      if (el === this.wurzel) break;
      if (!el || el.nodeType !== 1) continue;
      if (el.matches(PebsMarkieren.STEUERUNG)) {
        weg = true;
        break;
      }
      const st = getComputedStyle(el);
      const us = st.userSelect || st.webkitUserSelect;
      if (us && us !== "auto") {
        weg = us === "none";
        break;
      }
    }
    if (weg) {
      try {
        document.getSelection().removeAllRanges();
      } catch (e2) {
        /* nichts */
      }
    }
  }

  // Ende einer Markierung (ziehen, doppelt oder dreifach klicken): nicht auf- und zuklappen oder auswählen
  _klickVorher(e) {
    if (e.button || !this.markiert()) return;
    let zusammenfassung = false;
    for (const el of e.composedPath()) {
      if (el === this.wurzel) break;
      if (!el || el.nodeType !== 1) continue;
      if (el.matches(PebsMarkieren.STEUERUNG)) return;
      if (el.localName === "summary") zusammenfassung = true;
    }
    e.stopImmediatePropagation();
    e.stopPropagation();
    if (zusammenfassung) e.preventDefault();
  }

  _klickNachher(e) {
    if (e.button || this.markiert()) return;
    let quelle = null;
    for (const el of e.composedPath()) {
      if (el === this.wurzel) break;
      if (!el || el.nodeType !== 1) continue;
      if (el.classList.contains("pebs-mk-zettel") || el.matches(PebsMarkieren.AKTION)) return;
      if (this.opt.aktionen && el.matches(this.opt.aktionen)) return;
      if (!quelle) quelle = PebsMarkieren.quelle(el, this.opt.titel);
    }
    if (!quelle) return;
    // erst nach den Klick-Handlern der Karte: zeichnet sie dabei neu, war es eine Aktion – dann kein Zettel
    const pfad = e.composedPath();
    const ort = { clientX: e.clientX, clientY: e.clientY, composedPath: () => pfad };
    setTimeout(() => {
      if (quelle.el.isConnected && !this.markiert()) {
        this.zeigen(quelle.html != null ? quelle.html : { text: quelle.text }, ort, quelle.el);
      }
    }, 0);
  }

  static quelle(el, mitTitel) {
    const tip = el.getAttribute("data-tip");
    if (tip && tip.trim()) return { el, html: tip };
    if (typeof SVGElement !== "undefined" && el instanceof SVGElement) {
      const t = [...el.children].find((k) => k.localName === "title");
      const text = t ? t.textContent.trim() : "";
      if (text) return { el, text };
    }
    const titel = mitTitel ? (el.getAttribute("title") || "").trim() : "";
    return titel ? { el, text: titel } : null;
  }

  // Zettel mit den Werten (html: Text mit HTML der Karte, sonst { text }); behaelter: wohin (auch die Wurzel selbst)
  zeigen(inhaltWert, ereignis, el, behaelter) {
    this.zettelZu(false);
    const pfad = ereignis && ereignis.composedPath ? ereignis.composedPath() : [];
    // Kind ohne eigenes Schatten-DOM (dort würde der Zettel nicht gezeigt), sonst die Wurzel selbst
    const ohne = (x) => x && x.nodeType === 1 && !x.shadowRoot && !/^(style|link|script|template)$/.test(x.localName);
    behaelter = behaelter
      || pfad.find((x) => x && x.localName === "ha-card" && this.wurzel.contains(x))
      || (el && el.closest && el.closest("ha-card"))
      || this.wurzel.querySelector("ha-card")
      || [...this.wurzel.children].find(ohne)
      || this.wurzel;
    const mass = behaelter.host || behaelter; // an der Wurzel selbst: an der Karte messen
    const z = document.createElement("div");
    z.className = "pebs-mk-zettel";
    z.setAttribute("role", "dialog");
    z.setAttribute("aria-label", "Werte");
    z.innerHTML = '<div class="pebs-mk-inhalt"></div><div class="pebs-mk-leiste">'
      + '<button type="button" class="pebs-mk-kopieren">Kopieren</button>'
      + '<button type="button" class="pebs-mk-zu" title="Schließen" aria-label="Schließen">✕</button></div>';
    const inhalt = z.firstElementChild;
    if (typeof inhaltWert === "string") inhalt.innerHTML = inhaltWert;
    else {
      inhalt.textContent = (inhaltWert && inhaltWert.text) || "";
      inhalt.classList.add("pebs-mk-text");
    }
    z.querySelector(".pebs-mk-kopieren").addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const k = ev.currentTarget;
      const ok = await PebsMarkieren.kopieren(inhalt.innerText.trim());
      k.textContent = ok ? "✓ Kopiert" : "✗ Nicht kopiert";
      clearTimeout(k._uhr);
      k._uhr = setTimeout(() => { k.textContent = "Kopieren"; }, 1800);
    });
    z.querySelector(".pebs-mk-zu").addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.zettelZu();
    });
    if (getComputedStyle(mass).position === "static") mass.style.position = "relative";
    behaelter.appendChild(z);
    this.zettelEl = z;
    PebsMarkieren.offen.add(this);
    if (this.tippsBlatt) this.tippsBlatt.disabled = false;
    this._legen(z, mass, ereignis, el);
  }

  _legen(z, b, e, el) {
    const er = el && el.getBoundingClientRect ? el.getBoundingClientRect() : b.getBoundingClientRect();
    const x = e && e.clientX ? e.clientX : er.left + er.width / 2;
    const y = e && e.clientY ? e.clientY : er.top + er.height / 2;
    const br = b.getBoundingClientRect();
    const ox = br.left + b.clientLeft;
    const oy = br.top + b.clientTop;
    const zb = z.offsetWidth;
    const zh = z.offsetHeight;
    const bb = b.clientWidth;
    const bh = b.clientHeight;
    const links = Math.max(4, Math.min(x - ox - zb / 2, bb - zb - 4));
    let oben = y - oy + 16;
    if (oben + zh > bh - 4 && y - oy - zh - 16 >= 4) oben = y - oy - zh - 16;
    const st = getComputedStyle(b);
    const schneidet = st.overflowX !== "visible" || st.overflowY !== "visible";
    if (schneidet && (oben + zh > bh - 2 || oben < 2 || zb > bb - 8)) {
      // Karte zu klein und schneidet ab: über allem am Bildschirm festmachen
      z.style.position = "fixed";
      const fl = Math.max(4, Math.min(x - zb / 2, window.innerWidth - zb - 4));
      const fo = y + 16 + zh > window.innerHeight - 4 ? Math.max(4, y - zh - 16) : y + 16;
      z.style.left = `${fl}px`;
      z.style.top = `${fo}px`;
      const ist = z.getBoundingClientRect(); // ein Vorfahr mit transform verschiebt „fixed“ – ausgleichen
      z.style.left = `${2 * fl - ist.left}px`;
      z.style.top = `${2 * fo - ist.top}px`;
      return;
    }
    z.style.left = `${links}px`;
    z.style.top = `${oben}px`;
  }

  zettelZu(nachholen = true) {
    if (this.zettelEl) this.zettelEl.remove();
    this.zettelEl = null;
    PebsMarkieren.offen.delete(this);
    if (this.tippsBlatt) this.tippsBlatt.disabled = true;
    if (nachholen) PebsMarkieren.spaeter();
  }

  static async kopieren(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) {
      /* weiter mit dem alten Weg */
    }
    const feld = document.createElement("textarea");
    feld.value = text;
    feld.setAttribute("readonly", "");
    feld.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
    document.body.appendChild(feld);
    feld.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (e) {
      ok = false;
    }
    feld.remove();
    return ok;
  }

  static spaeter(ms = 150) {
    clearTimeout(PebsMarkieren.uhr);
    PebsMarkieren.uhr = setTimeout(() => [...PebsMarkieren.wartende].forEach((m) => m.nachholen()), ms);
  }

  static global() {
    if (PebsMarkieren.bereit || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
    PebsMarkieren.bereit = true;
    document.addEventListener("selectionchange", () => PebsMarkieren.spaeter());
    window.addEventListener("pointerdown", (e) => {
      PebsMarkieren.unten = true;
      const pfad = e.composedPath();
      [...PebsMarkieren.offen].forEach((m) => {
        if (!pfad.includes(m.zettelEl)) m.zettelZu();
      });
      // Tipp außerhalb einer wartenden Karte beendet deren Markierung – wo nichts markierbar ist, hebt der Browser
      // sie sonst nicht auf und die Karte bliebe angehalten
      if (!e.button) {
        [...PebsMarkieren.wartende].forEach((m) => {
          if (!pfad.includes(m.wurzel.host) && m.markiert()) {
            try {
              document.getSelection().removeAllRanges();
            } catch (e2) {
              /* nichts */
            }
          }
        });
      }
    }, true);
    const hoch = () => {
      PebsMarkieren.unten = false;
      PebsMarkieren.spaeter(300);
    };
    window.addEventListener("pointerup", hoch, true);
    window.addEventListener("pointercancel", hoch, true);
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") [...PebsMarkieren.offen].forEach((m) => m.zettelZu());
    }, true);
  }
}
PebsMarkieren.wartende = new Set();
PebsMarkieren.offen = new Set();
PebsMarkieren.unten = false;
PebsMarkieren.LEER = { halten: () => false, zeigen() {}, zettelZu() {}, markiert: () => false };
PebsMarkieren.STEUERUNG = "button, a[href], input, select, textarea, label, option, [role=tab], [role=link], [role=menuitem], "
  + "[role=option], [role=checkbox], [role=switch], [role=slider], [contenteditable]:not([contenteditable=false]), ha-icon-button, "
  + "ha-button, mwc-button, ha-switch, ha-checkbox, ha-radio, ha-select, ha-textfield, ha-slider, ha-formfield";
PebsMarkieren.AKTION = `${PebsMarkieren.STEUERUNG}, summary, [role=button], [data-aktion], [data-action], [data-a], [data-tab], [data-pick], [onclick]`;
PebsMarkieren.NICHT_MARKIERBAR = "button, label, select, option, [role=tab], [role=switch], [role=checkbox], [draggable=true], "
  + "ha-icon, ha-svg-icon, ha-state-icon, ha-icon-button, ha-button, mwc-button, ha-switch, ha-checkbox, ha-radio, ha-slider, ha-select";
// ------------------------------------------------------------------ Ende „Markieren und kopieren“

// ------------------------------------------------------------------ Verbund (gleich in allen peBs-Karten)
// peBs-Verbund: Unter jedem Eintrag (Meldung, Hinweis, Aufgabe, Frage …) steht eingeklappt eine Kurzzeile „Dazu in
// anderen Integrationen: …“ – was die Zentrale im peBs Assistenten (Dienst zusammenhang, ab Assistent 1.69.0) zu
// diesem Eintrag in den anderen peBs-Integrationen findet: dieselbe Sache dort (mit Stand), Buchungen, Bestellungen,
// Dokumente, Mails, Claude-Fragen und Aufgaben. Antippen klappt alles auf, „Öffnen“ springt zum Eintrag. Wurde
// dieselbe Sache woanders erledigt, steht darunter „Erledigt in … am …“. Ohne die Zentrale fehlt die Zeile; findet
// sie nichts, auch.
// Karte: PebsVerbund.html(karte, { herkunft, id, schluessel, bezuege }) gibt die Zeile als HTML zurück – herkunft =
// Domain der Integration, id = Kennung des Eintrags dort, schluessel = Schlüssel aus „Weitergeben“
// (PebsWeitergeben.schluessel, daran hängen Claude-Fragen und Aufgaben), bezuege = Liste „art:wert“ (buchung:…,
// vertrag:…, bestellnr:…, vertragsnr:…, paperless:…, mail:…; Beschreibung in docs/verbund.md im Repo
// peBs-Assistent). Die Kurzzeilen aller gezeigten Einträge holt der Baustein gesammelt mit einem Aufruf kurz nach
// dem Zeichnen (gemerkt PebsVerbund.MERKEN_MS), das Aufgeklappte beim Antippen. Er zeichnet nur seine eigene Zeile
// neu – die Karte muss dafür nichts tun. Klicks fängt er an this.shadowRoot ab (Erfassungsphase).
class PebsVerbund {
  static html(karte, e) {
    if (!karte || !e || !e.herkunft || !e.id || !PebsVerbund.da(karte)) return "";
    const k = PebsVerbund.schluessel(e);
    PebsVerbund.eintraege.set(k, {
      herkunft: String(e.herkunft), id: String(e.id), schluessel: e.schluessel ? String(e.schluessel) : "",
      bezuege: (Array.isArray(e.bezuege) ? e.bezuege : []).map(String).slice(0, 80),
    });
    PebsVerbund.binden(karte);
    PebsVerbund.planen(karte, k);
    return `<div class="pebs-vb" data-pebs-vb="${k}">${PebsVerbund.zeile(k)}</div>`;
  }

  static da(karte) {
    const s = karte && karte._hass && karte._hass.services;
    return !!(s && s.pebs_assistent && s.pebs_assistent.zusammenhang);
  }

  static schluessel(e) {
    const s = `${e.herkunft}|${e.id}`;
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return `v${h.toString(36)}`;
  }

  // Kurzzeile (zugeklappt) bzw. alles (aufgeklappt)
  static zeile(k) {
    const esc = PebsVerbund.esc;
    const r = PebsVerbund.cache.get(k);
    if (!r || !r.daten) return "";
    const d = r.daten;
    const erledigt = d.erledigt && d.erledigt.text
      ? `<div class="pebs-vb-erledigt"><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>${esc(d.erledigt.text)}</span></div>` : "";
    if (!d.anzahl) return erledigt;
    const auf = PebsVerbund.offen.has(k);
    const kopf = `<div class="pebs-vb-kopf" data-pebs-vb-auf="${k}" role="button" tabindex="0" title="${auf ? "Zuklappen" : "Alles zeigen, was die anderen peBs-Integrationen dazu wissen"}">`
      + `<ha-icon icon="mdi:link-variant"></ha-icon><span><b>Dazu in anderen Integrationen:</b> ${esc(d.kurz || `${d.anzahl} Treffer`)}</span>`
      + `<ha-icon class="pebs-vb-pfeil" icon="mdi:chevron-${auf ? "up" : "down"}"></ha-icon></div>`;
    return kopf + erledigt + (auf ? `<div class="pebs-vb-inhalt">${PebsVerbund.voll(k)}</div>` : "");
  }

  static voll(k) {
    const esc = PebsVerbund.esc;
    const r = PebsVerbund.cache.get(k);
    const v = r && r.voll;
    if (!v) return `<div class="pebs-vb-klein">${r && r.vollFehler ? esc(r.vollFehler) : "Wird geladen …"}</div>`;
    const gruppen = v.gruppen || [];
    if (!gruppen.length) return `<div class="pebs-vb-klein">Nichts mehr gefunden.</div>`;
    return gruppen.map((g) => `<div class="pebs-vb-gruppe"><div class="pebs-vb-gname">${g.icon ? `<ha-icon icon="${esc(g.icon)}"></ha-icon>` : ""}${esc(g.name || g.domain || "")}</div>`
      + (g.treffer || []).map((t) => {
        const stand = t.status_text ? `<span class="pebs-vb-stand${t.status && t.status !== "offen" ? " zu" : ""}">${esc(t.status_text)}</span>` : "";
        const link = t.link && t.link.pfad ? `<a href="#" data-pebs-vb-link="${esc(t.link.pfad)}" title="Dort öffnen">Öffnen</a>` : "";
        return `<div class="pebs-vb-treffer"><div class="pebs-vb-titel">${esc(t.titel || "")}${stand}${link}</div>${t.text ? `<div class="pebs-vb-text">${esc(t.text)}</div>` : ""}</div>`;
      }).join("") + "</div>").join("");
  }

  // Kurzzeilen gesammelt holen: alle Einträge der Karte ohne frische Antwort mit einem Aufruf
  static planen(karte, k) {
    const r = PebsVerbund.cache.get(k);
    if (r && (r.laedt || Date.now() - r.zeit < PebsVerbund.MERKEN_MS)) return;
    PebsVerbund.wartend.add(k);
    PebsVerbund.karteZuletzt = karte;
    clearTimeout(PebsVerbund.uhr);
    PebsVerbund.uhr = setTimeout(() => PebsVerbund.laden(), 80);
  }

  static async laden() {
    const karte = PebsVerbund.karteZuletzt;
    const hass = karte && karte._hass;
    const keys = [...PebsVerbund.wartend].slice(0, 120);
    PebsVerbund.wartend.clear();
    if (!hass || typeof hass.callWS !== "function" || !keys.length) return;
    const liste = keys.map((k) => ({ ref: k, ...PebsVerbund.eintraege.get(k) })).filter((e) => e.herkunft);
    keys.forEach((k) => PebsVerbund.cache.set(k, { ...(PebsVerbund.cache.get(k) || {}), laedt: true, zeit: Date.now() }));
    let antwort = null;
    try {
      const w = await hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "zusammenhang", service_data: { eintraege: liste }, return_response: true });
      antwort = (w && w.response && w.response.eintraege) || {};
    } catch (x) {
      antwort = {};
    }
    keys.forEach((k) => {
      const alt = PebsVerbund.cache.get(k) || {};
      PebsVerbund.cache.set(k, { ...alt, laedt: false, zeit: Date.now(), daten: antwort[k] || { anzahl: 0 }, voll: alt.voll && antwort[k] ? alt.voll : null });
      PebsVerbund.zeichnen(k);
    });
  }

  static async vollLaden(karte, k) {
    const hass = karte && karte._hass;
    const e = PebsVerbund.eintraege.get(k);
    if (!hass || !e) return;
    try {
      const w = await hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "zusammenhang", service_data: { eintraege: [{ ref: k, ...e }], voll: true }, return_response: true });
      const d = w && w.response && w.response.eintraege && w.response.eintraege[k];
      const alt = PebsVerbund.cache.get(k) || {};
      PebsVerbund.cache.set(k, { ...alt, daten: d || alt.daten, voll: d || { gruppen: [] }, vollFehler: "", zeit: Date.now() });
    } catch (x) {
      const alt = PebsVerbund.cache.get(k) || {};
      PebsVerbund.cache.set(k, { ...alt, vollFehler: `Nicht geladen: ${x.message || x}` });
    }
    PebsVerbund.zeichnen(k);
  }

  // nur die eigene Zeile neu zeichnen – in allen Karten, die sie zeigen
  static zeichnen(k) {
    for (const karte of PebsVerbund.karten) {
      const w = karte.shadowRoot;
      if (!w || typeof w.querySelectorAll !== "function") continue;
      w.querySelectorAll(`[data-pebs-vb="${k}"]`).forEach((el) => { el.innerHTML = PebsVerbund.zeile(k); });
    }
  }

  static binden(karte) {
    PebsVerbund.karten.add(karte);
    const w = karte.shadowRoot;
    if (!w || typeof w.addEventListener !== "function") return;
    if (!w.__pebsVbBlatt) {
      try {
        w.__pebsVbBlatt = new CSSStyleSheet();
        w.__pebsVbBlatt.replaceSync(PebsVerbund.STIL);
      } catch (x) {
        w.__pebsVbBlatt = "ohne";
      }
    }
    if (w.__pebsVbBlatt !== "ohne" && Array.isArray(w.adoptedStyleSheets) && !w.adoptedStyleSheets.includes(w.__pebsVbBlatt)) {
      try {
        w.adoptedStyleSheets = [...w.adoptedStyleSheets, w.__pebsVbBlatt];
      } catch (x) {
        /* ohne eigenen Stil */
      }
    }
    if (w.__pebsVbAn) return;
    w.__pebsVbAn = true;
    const handeln = (ev) => {
      const t = ev.target && ev.target.closest ? ev.target : null;
      if (!t) return;
      const link = t.closest("[data-pebs-vb-link]");
      const auf = link ? null : t.closest("[data-pebs-vb-auf]");
      if (!link && !auf) return;
      if (ev.type === "keydown" && ev.key !== "Enter" && ev.key !== " ") return;
      ev.preventDefault();
      ev.stopPropagation();
      if (link) {
        PebsVerbund.navigieren(link.dataset.pebsVbLink);
        return;
      }
      const k = auf.dataset.pebsVbAuf;
      if (PebsVerbund.offen.has(k)) PebsVerbund.offen.delete(k);
      else {
        PebsVerbund.offen.add(k);
        const r = PebsVerbund.cache.get(k);
        if (!r || !r.voll) PebsVerbund.vollLaden(karte, k);
      }
      PebsVerbund.zeichnen(k);
    };
    w.addEventListener("click", handeln, true);
    w.addEventListener("keydown", handeln, true);
  }

  static navigieren(pfad) {
    if (!pfad) return;
    window.history.pushState(null, "", pfad);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  }

  // nach einer eigenen Antwort (Erledigt, Ignorieren …): Kurzzeilen neu holen
  static vergessen() {
    PebsVerbund.cache.clear();
  }

  static esc(s) {
    return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
}
PebsVerbund.MERKEN_MS = 120000;
PebsVerbund.eintraege = new Map(); // Schlüssel → { herkunft, id, schluessel, bezuege }
PebsVerbund.cache = new Map(); // Schlüssel → { zeit, laedt, daten, voll, vollFehler }
PebsVerbund.offen = new Set();
PebsVerbund.wartend = new Set();
PebsVerbund.karten = new Set();
PebsVerbund.karteZuletzt = null;
PebsVerbund.uhr = null;
PebsVerbund.STIL = `.pebs-vb { margin:6px 0 0; font-size:.85rem; line-height:1.35; }
  .pebs-vb:empty { display:none; }
  .pebs-vb .pebs-vb-kopf { display:flex; align-items:flex-start; gap:6px; padding:5px 8px; border-radius:8px; cursor:pointer;
    border:1px dashed var(--divider-color, #ddd); color:var(--secondary-text-color, #727272); -webkit-user-select:none; user-select:none; }
  .pebs-vb .pebs-vb-kopf:hover { background:rgba(var(--rgb-primary-color, 3, 169, 244), .06); }
  .pebs-vb .pebs-vb-kopf:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
  .pebs-vb .pebs-vb-kopf b { color:var(--primary-text-color, #212121); font-weight:600; }
  .pebs-vb .pebs-vb-kopf > span { flex:1; min-width:0; overflow-wrap:anywhere; }
  .pebs-vb ha-icon { --mdc-icon-size:16px; width:16px; height:16px; display:inline-flex; flex:none; margin:1px 0 0; }
  .pebs-vb .pebs-vb-kopf > ha-icon:first-child { color:var(--primary-color, #03a9f4); }
  .pebs-vb .pebs-vb-erledigt { display:flex; align-items:center; gap:6px; margin:4px 2px 0; color:var(--success-color, #43a047); font-size:.82rem; }
  .pebs-vb .pebs-vb-inhalt { margin:4px 0 0 10px; padding-left:10px; border-left:2px solid var(--divider-color, #ddd); display:flex; flex-direction:column; gap:8px; }
  .pebs-vb .pebs-vb-gname { display:flex; align-items:center; gap:5px; font-weight:600; font-size:.8rem; color:var(--secondary-text-color, #727272);
    text-transform:none; margin-bottom:2px; }
  .pebs-vb .pebs-vb-treffer { padding:3px 0; }
  .pebs-vb .pebs-vb-titel { display:flex; flex-wrap:wrap; align-items:baseline; gap:6px; color:var(--primary-text-color, #212121); overflow-wrap:anywhere; }
  .pebs-vb .pebs-vb-titel a { color:var(--primary-color, #03a9f4); text-decoration:none; font-size:.8rem; cursor:pointer; }
  .pebs-vb .pebs-vb-text { font-size:.8rem; color:var(--secondary-text-color, #727272); white-space:pre-line; overflow-wrap:anywhere; }
  .pebs-vb .pebs-vb-stand { font-size:.72rem; padding:0 6px; border-radius:8px; border:1px solid var(--warning-color, #ffa600); color:var(--warning-color, #ffa600); }
  .pebs-vb .pebs-vb-stand.zu { border-color:var(--success-color, #43a047); color:var(--success-color, #43a047); }
  .pebs-vb .pebs-vb-klein { font-size:.8rem; color:var(--secondary-text-color, #727272); }
  @media print { .pebs-vb { display:none !important; } }`;
// ------------------------------------------------------------------ Ende „Verbund“

class FamilienaufgabenKarte extends HTMLElement {
  // Rückmeldung beim Speichern im Dialog (Knopf blinkt, dann ✓ oder ✗)
  get _spDlg() {
    if (!this.__spDlg) this.__spDlg = new PebsSpeichern(this._ebene());
    return this.__spDlg;
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    PebsPosition.anbinden(this.shadowRoot);
    this._mk = new PebsMarkieren(this.shadowRoot);
    PebsLeeren.anbinden(this.shadowRoot); // ✕ zum Leeren in allen Eingabe- und Suchfeldern
    PebsAktualisieren.anbinden(this.shadowRoot); // animierte Aktualisieren-Knöpfe
    this._ui = ladeUi();
    this._daten = null;
    this._version = undefined;
    this._suche = "";
    this._auf = new Set();
    this._zu = new Set();
    this._kompakt = false;
    this._ansichtBereit = false;
    this._filterOffen = false;
    this._fokusId = null;
    this._dlg = null;
    this._onLoc = () => this._linkPruefen();
  }

  setConfig(config) {
    this._config = Object.assign({ titel: "Familienaufgaben", entity: "sensor.familienaufgaben" }, config || {});
    if (this._gebaut) this._zeichnen();
  }

  static getStubConfig() {
    return {};
  }

  getCardSize() {
    return 10;
  }

  getGridOptions() {
    return { columns: "full", min_columns: 6 };
  }

  connectedCallback() {
    window.addEventListener("location-changed", this._onLoc);
    window.addEventListener("popstate", this._onLoc);
    // Wechselt man per Link hierher, kann „location-changed“ schon vor dem Einhängen gekommen sein
    if (this._daten) this._linkPruefen();
  }

  disconnectedCallback() {
    window.removeEventListener("location-changed", this._onLoc);
    window.removeEventListener("popstate", this._onLoc);
    this._dlgSchliessen();
    if (this._host) {
      this._host.remove();
      this._host = null;
    }
  }

  set hass(hass) {
    const erstes = !this._hass;
    this._hass = hass;
    if (!this._config) this.setConfig({});
    if (erstes) this._aufbauen();
    const st = hass.states[this._config.entity] || this._sensorSuchen(hass);
    if (!st) {
      if (this._version !== null) {
        this._version = null;
        this._fehler = `Der Sensor ${this._config.entity} fehlt – ist die Integration „Familienaufgaben“ eingerichtet?`;
        this._zeichnen();
      }
      return;
    }
    const v = st.attributes.version;
    if (v !== this._version) {
      this._version = v;
      this._laden();
    }
  }

  get hass() {
    return this._hass;
  }

  // Rückfall: Sensor der Integration auch unter einer anderen Entitäts-ID finden
  _sensorSuchen(hass) {
    const id = Object.keys(hass.states).find((e) => {
      const a = e.startsWith("sensor.familienaufgaben") && hass.states[e].attributes;
      return a && "version" in a && "in_planung" in a;
    });
    return id ? hass.states[id] : null;
  }

  // ---------------------------------------------------------------- Daten
  async _dienst(name, daten) {
    // Integration (familienaufgaben.*) bevorzugt, sonst die frühere Pyscript-Fassung
    const integration = !!(this._hass.services && this._hass.services.familienaufgaben);
    const r = await this._hass.callWS({
      type: "call_service",
      domain: integration ? "familienaufgaben" : "pyscript",
      service: integration ? name : `familienaufgaben_${name}`,
      service_data: daten || {},
      return_response: true,
    });
    return (r && r.response) || {};
  }

  async _laden() {
    if (this._laedt) {
      this._nochmal = true;
      return;
    }
    this._laedt = true;
    try {
      const d = await this._dienst("liste", {});
      if (!d.ok) throw new Error(d.fehler || "keine Antwort");
      this._daten = d;
      this._fehler = null;
      if (!this._ansichtBereit) {
        this._ansichtBereit = true;
        this._ansichtAnwenden();
      }
    } catch (e) {
      this._fehler = `Die Aufgaben konnten nicht geladen werden (${(e && (e.message || e.code)) || e}).`;
    }
    this._laedt = false;
    this._zeichnen();
    // ?aufgabe=<id> – auch nach späterem Laden, falls die Aufgabe beim ersten Mal noch fehlte (springt nur einmal)
    if (this._daten) this._linkPruefen();
    if (this._nochmal) {
      this._nochmal = false;
      this._laden();
    }
  }

  _aufgaben() {
    return (this._daten && this._daten.aufgaben) || [];
  }

  _einst() {
    return (this._daten && this._daten.einstellungen) || { kategorien: [], externe: [], benachrichtigung: {} };
  }

  _finde(id) {
    return this._aufgaben().find((a) => a.id === id) || null;
  }

  _lokalErsetzen(a) {
    if (!a || !this._daten) return;
    const l = this._daten.aufgaben;
    const i = l.findIndex((x) => x.id === a.id);
    if (i >= 0) l[i] = a;
    else l.push(a);
  }

  _personen() {
    const st = this._hass ? this._hass.states : {};
    return Object.keys(st)
      .filter((e) => e.startsWith("person."))
      .sort((a, b) => this._pname(a).localeCompare(this._pname(b), "de"));
  }

  _pname(id) {
    if (!id) return "Jemand";
    if (id.startsWith("extern:")) return id.slice(7);
    const st = this._hass && this._hass.states[id];
    return (st && st.attributes.friendly_name) || id.split(".").pop();
  }

  _pnamen(liste) {
    return (liste || []).map((p) => this._pname(p)).join(", ");
  }

  get _ich() {
    const personen = this._personen();
    if (this._ui.ich && personen.includes(this._ui.ich)) return this._ui.ich;
    if (this._daten && this._daten.ich && personen.includes(this._daten.ich)) return this._daten.ich;
    const uid = this._hass && this._hass.user && this._hass.user.id;
    return personen.find((p) => this._hass.states[p].attributes.user_id === uid) || "";
  }

  _kat(id) {
    return (this._einst().kategorien || []).find((k) => k.id === id) || null;
  }

  _avatar(id, px = 20) {
    if (id && id.startsWith("person.")) {
      const st = this._hass.states[id];
      const bild = st && st.attributes.entity_picture;
      if (bild) return `<img class="av" style="width:${px}px;height:${px}px" src="${esc(bild)}" alt="" loading="lazy">`;
    }
    const name = this._pname(id);
    const ini = name.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
    const ext = id && id.startsWith("extern:");
    return `<span class="av ini ${ext ? "ext" : ""}" style="width:${px}px;height:${px}px;font-size:${Math.max(9, Math.round(px * 0.42))}px;--c:${farbeAus(name)}">${esc(ini || "?")}</span>`;
  }

  _avatare(liste, px = 18) {
    return `<span class="avs">${(liste || []).slice(0, 4).map((p) => this._avatar(p, px)).join("")}</span>`;
  }

  _uiSpeichern() {
    speichereUi(this._ui);
  }

  // Standardansicht: eigene dieses Geräts, sonst die gemeinsame aus den Einstellungen
  _ansicht() {
    return ansichtSauber(this._ui.ansicht || this._einst().ansicht);
  }

  _ansichtAnwenden() {
    const a = this._ansicht();
    this._kompakt = a.kompakt;
    this._zu = new Set(a.zu.map((s) => `status:${s}`));
    this._auf.clear();
    this._fokusId = null;
  }

  _weichtAb() {
    if (!this._ansichtBereit) return false;
    const a = this._ansicht();
    if (this._kompakt !== a.kompakt || this._auf.size || this._fokusId) return true;
    const zu = a.zu.map((s) => `status:${s}`);
    return zu.length !== this._zu.size || zu.some((k) => !this._zu.has(k));
  }

  // ---------------------------------------------------------------- Aufbau
  _aufbauen() {
    const r = this.shadowRoot;
    r.innerHTML = `
      <style>${CSS_BASIS}${CSS_KARTE}</style>
      <ha-card>
        <div class="kopf">
          <div class="titelzeile">
            <ha-icon icon="mdi:clipboard-check-multiple-outline"></ha-icon>
            <div class="titel"></div>
            <button class="ich" data-a="ich" title="Wer bist du?"></button>
            <button class="icon-btn" data-a="einstellungen" title="Einstellungen"><ha-icon icon="mdi:cog-outline"></ha-icon></button>
          </div>
          <div class="zahlen"></div>
        </div>
        <div class="hilfen"></div>
        <div class="werkzeug">
          <div class="suchzeile">
            <div class="suche"><ha-icon icon="mdi:magnify"></ha-icon><input type="search" placeholder="Suchen …" aria-label="Suchen"></div>
            <button class="filterknopf" data-a="filter-auf" aria-expanded="false" aria-controls="filterbereich" title="Filter, Sortierung und Gruppierung">
              <ha-icon icon="mdi:filter-variant"></ha-icon><span class="fk-text">Filter</span><span class="fk-zahl" hidden></span><ha-icon class="fk-pfeil" icon="mdi:chevron-down"></ha-icon>
            </button>
            <button class="primaer" data-a="neu"><ha-icon icon="mdi:plus"></ha-icon><span>Neu</span></button>
          </div>
          <div class="filterbereich" id="filterbereich" hidden>
            <div class="chips personen" aria-label="Personen"></div>
            <div class="chips kategorien" aria-label="Kategorien und Tags"></div>
            <div class="steuer">
              <label>Sortieren <select class="sort">${SORTIERUNG.map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label>
              <label>Gruppieren <select class="gruppe">${GRUPPEN.map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label>
              <label><input type="checkbox" class="erl"> Erledigte zeigen</label>
            </div>
          </div>
          <div class="filterinfo" hidden></div>
          <div class="ansicht"></div>
        </div>
        <div class="hinweis"></div>
        <div class="liste"></div>
        <div class="fuss"></div>
      </ha-card>`;
    r.addEventListener("click", (e) => this._klick(e));
    r.querySelector(".suche input").addEventListener("input", (e) => {
      this._suche = e.target.value;
      this._zeichneListe();
    });
    r.querySelector(".sort").addEventListener("change", (e) => {
      this._ui.sort = e.target.value;
      this._uiSpeichern();
      this._zeichneListe();
    });
    r.querySelector("select.gruppe").addEventListener("change", (e) => {
      this._ui.gruppe = e.target.value;
      this._uiSpeichern();
      this._zeichneListe();
    });
    r.querySelector(".erl").addEventListener("change", (e) => {
      this._ui.erledigte = e.target.checked;
      this._uiSpeichern();
      this._zeichneFilterInfo();
      this._zeichneListe();
    });
    this._gebaut = true;
    this._zeichnen();
  }

  // ---------------------------------------------------------------- Zeichnen
  _zeichnen() {
    if (this._mk.halten(() => this._zeichnen())) return;
    if (!this._gebaut || !this._hass) return;
    const r = this.shadowRoot;
    r.querySelector(".titel").textContent = this._config.titel || "Familienaufgaben";
    const ich = this._ich;
    const ichBtn = r.querySelector(".ich");
    ichBtn.classList.toggle("unbekannt", !ich);
    ichBtn.innerHTML = ich ? `${this._avatar(ich, 24)}<span>${esc(this._pname(ich))}</span>` : `<span>Wer bist du?</span>`;
    r.querySelector(".sort").value = this._ui.sort;
    r.querySelector("select.gruppe").value = this._ui.gruppe;
    r.querySelector(".erl").checked = !!this._ui.erledigte;
    const sucheFeld = r.querySelector(".suche input");
    if (sucheFeld.value !== this._suche) sucheFeld.value = this._suche;
    this._zeichneZahlen();
    this._zeichneChips();
    this._zeichneHinweis();
    this._zeichneListe();
    r.querySelector(".hilfen").innerHTML = this._hilfeAllgemein() + this._hilfeListe();
    r.querySelector(".fuss").textContent = `Familienaufgaben ${FA_VERSION}`;
  }

  // ---------------------------------------------------------------- Erklärungen
  /* Zugeklappte Erklärung; ob offen oder zu, bleibt beim Neuzeichnen erhalten. Leere Punkte (false, "") fallen weg. */
  _hilfe(key, titel, punkte, nachsatz = "") {
    if (!this._hilfeOffen) {
      this._hilfeOffen = new Set();
      const wurzel = this.shadowRoot || this;
      // Der Klick merkt den neuen Zustand sofort (falls gleich neu gezeichnet wird), „toggle“ gleicht danach ab.
      wurzel.addEventListener("click", (ev) => {
        const d = ev.target.closest ? ev.target.closest("summary")?.parentElement : null;
        if (d?.dataset?.hilfe) { if (d.open) this._hilfeOffen.delete(d.dataset.hilfe); else this._hilfeOffen.add(d.dataset.hilfe); }
      }, true);
      wurzel.addEventListener("toggle", (ev) => {
        const d = ev.target;
        if (d?.dataset?.hilfe) { if (d.open) this._hilfeOffen.add(d.dataset.hilfe); else this._hilfeOffen.delete(d.dataset.hilfe); }
      }, true);
    }
    return `<details class="pebs-hilfe" data-hilfe="${key}"${this._hilfeOffen.has(key) ? " open" : ""}><summary><ha-icon icon="mdi:help-circle-outline"></ha-icon><span>${titel}</span><ha-icon class="pebs-hilfe-pfeil" icon="mdi:chevron-down"></ha-icon></summary><div class="pebs-hilfe-text"><ul>${punkte.filter(Boolean).map((p) => `<li>${p}</li>`).join("")}</ul>${nachsatz ? `<p>${nachsatz}</p>` : ""}</div></details>`;
  }

  _hilfeAllgemein() {
    const tage = (this._daten && this._einst().erledigte_behalten_tage) || 90;
    return this._hilfe("allgemein", "Wichtig zu wissen", [
      "Eine gemeinsame Liste für die ganze Familie: Alle können Aufgaben und Termine eintragen, übernehmen, planen und erledigen.",
      "<b>Wer bist du?</b> oben rechts legt fest, wer dieses Gerät benutzt – danach richten sich „Übernehmen“, „Meine“ und wer benachrichtigt wird. Personen mit eigenem Home-Assistant-Benutzer werden selbst erkannt.",
      "Status: Neu → In Planung → In Bearbeitung → Erledigt. Übernehmen oder einen Termin planen setzt den Status von selbst.",
      "Benachrichtigungen kommen über die Home-Assistant-App: Wer eine Aufgabe angelegt hat, erfährt Übernahme, Termin, Frist, Statuswechsel, Überspringen und Löschen; Vorgesehene bekommen neue Aufgaben mit dem Knopf „Übernehmen“; Eingeteilte erfahren, wenn jemand anderes Termin oder Frist ändert. Wer selbst ändert, bekommt nichts. Jeder Schalter ist in den Einstellungen einzeln abschaltbar.",
      "Erinnerungen vor dem Termin (ohne Termin vor der Frist) gehen per App, WhatsApp oder E-Mail; verpasste – etwa während eines Neustarts – werden bis 30 Minuten nachgeholt.",
      `Gelöschtes liegt im Papierkorb (Einstellungen) und lässt sich wiederherstellen; Erledigtes verschwindet nach ${esc(tage)} Tagen.`,
      "<b>Erledigt an einer Stelle – erledigt überall (neu in 1.18):</b> Hakst du eine Aufgabe ab, die mit „Als Aufgabe“ aus einer anderen peBs-Karte kam, gilt auch der Eintrag dort als erledigt (z. B. ein Hinweis in peBs Kontoauszüge) – samt derselben Sache in den anderen peBs-Integrationen. Umgekehrt hakt sich die Aufgabe hier von selbst ab, wenn der Eintrag dort erledigt oder ignoriert wird; unter der Aufgabe steht dann „Erledigt … in peBs Kontoauszüge“. Öffnet man den Eintrag dort wieder, öffnet sich auch die Aufgabe wieder – aber nur, wenn sie über die Zentrale abgehakt wurde; was jemand selbst erledigt hat, bleibt erledigt. Das läuft über die Zentrale im peBs Assistenten (ab 1.69).",
      "<b>Aufgaben aus anderen Karten:</b> In peBs Versicherungen &amp; Verträge und in peBs Hausanalyse Live legt „Als Aufgabe“ unter einer Antwort von Claude eine Aufgabe an – in Versicherungen auch unter jedem Befund, Prüfpunkt, jeder Steuer-Aufgabe, den Eckdaten eines Vertrags, unter jedem Dokument, jedem Eintrag im Tab „Wissen“ und jeder Frist. Dort öffnet sich dieses Formular „Neue Aufgabe“ vorausgefüllt (Titel, Notiz mit Frage, kompletter Antwort und Quellen bzw. mit den Angaben des Eintrags, Tag #Versicherungen bzw. #Haus; bei einer Frist auch „Bis Datum“ = Datum der Frist bzw. der Termin) – den Rest ergänzt man und speichert. Die Karte, aus der sie kommt, zeigt danach auf jedem Gerät „Als Aufgabe angelegt: …“ mit einem Link, der hierher zur Aufgabe springt (die Aufgabe merkt sich, aus welchem Eintrag sie kommt; ist sie erledigt, steht „erledigt“ dahinter, ist sie gelöscht, verschwindet der Hinweis). Das gilt für alle peBs-Karten mit „Als Aufgabe“: Was sich ein Gerät gemerkt hat (auch ältere Aufgaben), meldet es beim Laden der Seite hierher, und jedes Gerät holt sich die Liste – bei Karten mit älterem Baustein erscheint der Hinweis nach dem nächsten Laden der Seite, erledigte mit „(erledigt)“.",
      "<b>Speichern</b> (Aufgabe, Termin, Einstellungen): Der Knopf blinkt „Wird gespeichert …“. Danach schließt sich der Dialog und unten steht kurz „Gespeichert.“ bzw. „Aufgabe angelegt.“ – klappt es nicht, bleibt der Dialog offen, der Knopf zeigt rot „✗ Nicht gespeichert“ und der Grund steht im Dialog.",
      "<b>Markieren und kopieren:</b> Texte und Zahlen lange antippen (Handy, Tablet) oder mit der Maus ziehen bzw. doppelt klicken – dann wie gewohnt kopieren. Solange etwas markiert ist, aktualisiert sich die Karte nicht, damit die Markierung bleibt; danach holt sie es nach.",
      "<b>✕ zum Leeren:</b> Steht in einem Such- oder Eingabefeld etwas, zeigt es rechts ein ✕ – in Suchfeldern immer, in den anderen Feldern, während du darin schreibst (am Rechner auch beim Darüberfahren). Ein Tipp darauf leert das Feld; ein Suchfeld leert sich, ohne dass die Tastatur aufgeht. Strg+Z holt den Text gleich danach zurück. Datum und Uhrzeit haben kein ✕.",
      "<b>Neu laden:</b> Konnten die Aufgaben nicht geladen werden, steht im Hinweis „Neu laden“. Drückst du darauf, dreht sich das ⟳ und ein Lichtstreifen läuft über den Knopf, bis es noch einmal versucht wurde – klappt es, verschwindet der Hinweis, sonst steht kurz „Nicht aktualisiert“ (rot) am Knopf.",
      "<b>Ansicht bleibt stehen (neu in 1.17):</b> Was du antippst, bleibt an seiner Stelle auf dem Bildschirm – auch wenn die Karte neu zeichnet oder kurz lädt. Verschwindet es (etwa weil es erledigt ist), rückt das Nächste an seinen Platz. Aufgeklapptes rollt nur so weit ins Bild, dass sein Anfang zu sehen ist – nie mehr von selbst ganz nach oben. Sobald du selbst rollst, hält die Karte nichts mehr fest.",
    ]);
  }

  _hilfeListe() {
    return this._hilfe("liste", "So funktioniert's", [
      "<b>Neu</b>: Bezeichnung, Notiz (bis 5000 Zeichen), Kategorie, Tags, für wen (auch Externe wie „Oma“), Termin (Tag, auf Wunsch mit Uhrzeit) und Frist – als Datum oder „spätestens in X Tagen“. Auf Wunsch als Serie: täglich, alle X Tage, wöchentlich (auch bestimmte Wochentage), monatlich oder jährlich, nach Plan oder ab Erledigung.",
      "Aufgabe antippen zeigt die Details mit Übernehmen oder Abgeben, Termin planen, Starten, Erledigt und bei Serien „Termin überspringen“; dazu Bearbeiten, Löschen und den Verlauf.",
      "<b>Filter</b>: Personen (Meine, Von mir erstellt, Ohne Person oder einzelne), Kategorien und Tags, Sortieren, Gruppieren und „Erledigte zeigen“. Die Suche findet Bezeichnung, Notiz, Tags, Kategorie und Personen.",
      "<b>Suche leeren</b>: Das ✕ rechts im Suchfeld leert die Suche, ohne dass die Tastatur aufgeht. Im Fenster „Neue Aufgabe“ haben Bezeichnung, Notiz und die anderen Textfelder ein ✕, solange du darin schreibst.",
      "Detailliert oder kompakt, Gruppen und Details auf- oder zuklappen. Status-Gruppen lassen sich nach Termin unterteilen: die nächsten 14 Tage Tag für Tag, danach nach Monat. Die Standardansicht stellst du in den Einstellungen ein – für alle Geräte oder nur dieses.",
      "<b>Benachrichtigen</b> je Aufgabe: beliebig viele Personen bekommen Bescheid, wenn sie erledigt oder begonnen wird, Termin oder Frist sich ändern, jemand sie übernimmt oder abgibt, Details sich ändern oder sie gelöscht wird.",
      "<b>„Als Aufgabe“ in allen peBs-Karten:</b> Unter Einschätzungen und Einträgen stehen Kopieren, Teilen, Als Aufgabe und Claude fragen – in peBs Kontoauszüge (Hinweise, Steuern, Buchungen, Auszüge, Verträge, Tag #Finanzen), Strom &amp; Wasser (Hinweise, Vertrag, Prognose, Fristen mit „Bis Datum“, #Haus), Krankenkassenleistungen (#Gesundheit), Leasingrechner (Einschätzung, Prognosen, Angebote, Vertragsstände, #Auto), Kaufwünsche (Empfehlung, Preise, Angebote, #Einkaufen), Ordnerstruktur (#Ordnung), Fahrtenbuch (#Auto), Portainer-Updates (#NAS), Bestellliste (#Einkaufen), Diabetes-Auswertung, Diabetes-Live und Dexcom (#Gesundheit), Warmwasser (#Haus) und im peBs Assistent. „Als Aufgabe“ öffnet jeweils dieses Formular vorausgefüllt.",
      "<b>Dazu in anderen Integrationen (neu in 1.18):</b> Unter einer Aufgabe aus „Als Aufgabe“ einer anderen peBs-Karte steht zugeklappt „Dazu in anderen Integrationen: …“ – der Eintrag, aus dem sie kommt (mit Stand), und was die anderen peBs-Integrationen dazu wissen (über die Zentrale im peBs Assistenten ab 1.69). Antippen zeigt alles, „Öffnen“ springt hin.",
      "<b>Links auf eine Aufgabe</b> – aus einer Benachrichtigung („Öffnen“) oder aus einer anderen Karte (z. B. „Als Aufgabe angelegt: …“ in Versicherungen oder in der Hausanalyse) – öffnen diese Seite, klappen die Aufgabe auf und heben sie kurz hervor.",
    ]);
  }

  _zeichneZahlen() {
    const heute = heuteStr();
    const alle = this._aufgaben();
    const z = { neu: 0, planung: 0, arbeit: 0 };
    let ueber = 0;
    let heuteN = 0;
    for (const a of alle) {
      if (a.status === "erledigt") continue;
      z[a.status] = (z[a.status] || 0) + 1;
      if (a.frist && a.frist < heute) ueber++;
      if (a.geplant === heute || a.frist === heute) heuteN++;
    }
    const offen = z.neu + z.planung + z.arbeit;
    const t = [`<span class="zahl"><b>${offen}</b> offen</span>`];
    for (const s of STATUS.slice(0, 3)) if (z[s.id]) t.push(`<span class="zahl"><b>${z[s.id]}</b> ${s.name.toLowerCase()}</span>`);
    if (heuteN) t.push(`<span class="zahl"><b>${heuteN}</b> heute</span>`);
    if (ueber) t.push(`<span class="zahl rot"><b>${ueber}</b> überfällig</span>`);
    this.shadowRoot.querySelector(".zahlen").innerHTML = this._daten ? t.join("") : "";
  }

  _zeichneChips() {
    const r = this.shadowRoot;
    const reiheP = r.querySelector(".personen");
    const reiheK = r.querySelector(".kategorien");
    const scrollP = reiheP.scrollLeft;
    const scrollK = reiheK.scrollLeft;
    const ich = this._ich;
    const ui = this._ui;
    const alle = this._aufgaben().filter((a) => a.status !== "erledigt");
    const anzahl = (fn) => alle.filter(fn).length;
    const chip = (wert, inhalt, extraKlasse = "", titel = "") =>
      `<button class="fchip ${ui.person === wert ? "an" : ""} ${extraKlasse}" data-a="fperson" data-w="${esc(wert)}" title="${esc(titel)}">${inhalt}</button>`;
    const p = [chip("alle", "Alle")];
    if (ich) {
      p.push(chip("meine", `Meine <span class="zahl-klein">${anzahl((a) => [...a.fuer, ...a.macher].includes(ich))}</span>`));
      p.push(chip("von_mir", "Von mir erstellt"));
    }
    p.push(chip("niemand", `Ohne Person <span class="zahl-klein">${anzahl((a) => !a.fuer.length && !a.macher.length)}</span>`));
    p.push(`<span class="trenner"></span>`);
    for (const id of this._personen()) {
      p.push(chip(id, `${this._avatar(id, 22)}${esc(this._pname(id))} <span class="zahl-klein">${anzahl((a) => [...a.fuer, ...a.macher].includes(id))}</span>`, "mitbild"));
    }
    const ext = new Set();
    for (const a of alle) for (const x of [...a.fuer, ...a.macher]) if (x.startsWith("extern:")) ext.add(x);
    if (ui.person.startsWith("extern:")) ext.add(ui.person);
    for (const id of [...ext].sort()) p.push(chip(id, `${this._avatar(id, 22)}${esc(this._pname(id))}`, "mitbild"));
    reiheP.innerHTML = p.join("");

    const k = [`<button class="fchip ${!ui.kategorie ? "an" : ""}" data-a="fkat" data-w="">Alle Kategorien</button>`];
    for (const kat of this._einst().kategorien || []) {
      const an = ui.kategorie === kat.id;
      const stil = an ? `style="background:${mitAlpha(kat.farbe, 0.16)};border-color:${kat.farbe};color:${kat.farbe}"` : "";
      k.push(`<button class="fchip ${an ? "an" : ""}" data-a="fkat" data-w="${esc(kat.id)}" ${stil}><ha-icon icon="${esc(kat.icon)}" style="color:${esc(kat.farbe)}"></ha-icon>${esc(kat.name)}</button>`);
    }
    k.push(`<button class="fchip ${ui.kategorie === "_ohne" ? "an" : ""}" data-a="fkat" data-w="_ohne">Ohne Kategorie</button>`);
    const tags = new Map();
    for (const a of this._aufgaben()) for (const t of a.tags || []) if (!tags.has(t.toLowerCase())) tags.set(t.toLowerCase(), t);
    if (ui.tag && !tags.has(ui.tag.toLowerCase())) tags.set(ui.tag.toLowerCase(), ui.tag);
    if (tags.size) {
      k.push(`<span class="trenner"></span>`);
      for (const t of [...tags.values()].sort((a, b) => a.localeCompare(b, "de"))) {
        const an = ui.tag && ui.tag.toLowerCase() === t.toLowerCase();
        k.push(`<button class="fchip ${an ? "an" : ""}" data-a="ftag" data-w="${esc(t)}">#${esc(t)}</button>`);
      }
    }
    reiheK.innerHTML = k.join("");
    reiheP.scrollLeft = scrollP;
    reiheK.scrollLeft = scrollK;
    this._zeichneFilterInfo();
  }

  // Aktive Filter: Zahl am Filterknopf, bei zugeklapptem Bereich eine Zeile mit Zurücksetzen
  _aktiveFilter() {
    const ui = this._ui;
    const aus = [];
    const pn = { meine: "Meine", von_mir: "Von mir erstellt", niemand: "Ohne Person" };
    if (ui.person && ui.person !== "alle") aus.push(pn[ui.person] || this._pname(ui.person));
    if (ui.kategorie) aus.push(ui.kategorie === "_ohne" ? "Ohne Kategorie" : (this._kat(ui.kategorie) || {}).name || ui.kategorie);
    if (ui.tag) aus.push(`#${ui.tag}`);
    if (!ui.erledigte) aus.push("ohne Erledigte");
    return aus;
  }

  _zeichneFilterInfo() {
    const r = this.shadowRoot;
    const knopf = r.querySelector(".filterknopf");
    if (!knopf) return;
    const f = this._aktiveFilter();
    const offen = !!this._filterOffen;
    r.querySelector(".filterbereich").hidden = !offen;
    knopf.classList.toggle("offen", offen);
    knopf.classList.toggle("aktiv", f.length > 0);
    knopf.setAttribute("aria-expanded", String(offen));
    const zahl = knopf.querySelector(".fk-zahl");
    zahl.hidden = !f.length;
    zahl.textContent = f.length ? String(f.length) : "";
    const info = r.querySelector(".filterinfo");
    info.hidden = offen || !f.length;
    info.innerHTML = f.length
      ? `<ha-icon icon="mdi:filter"></ha-icon><span class="fi-text">${f.map(esc).join(" · ")}</span><button class="fi-weg" data-a="filter-weg" title="Filter zurücksetzen" aria-label="Filter zurücksetzen"><ha-icon icon="mdi:close"></ha-icon></button>`
      : "";
  }

  _zeichneHinweis() {
    const h = this.shadowRoot.querySelector(".hinweis");
    h.classList.remove("fehler");
    if (this._fehler) {
      h.classList.add("fehler");
      h.innerHTML = `${esc(this._fehler)}<div class="knoepfe"><button class="sekundaer" data-a="neuladen" data-pebs-ak><ha-icon icon="mdi:refresh"></ha-icon>Neu laden</button></div>`;
      return;
    }
    if (this._daten && !this._ich) {
      h.innerHTML = `<b>Wer bist du?</b> Damit „Übernehmen“ und die Benachrichtigungen stimmen, wähle einmal aus:
        <div class="knoepfe">${this._personen().map((p) => `<button class="sekundaer" data-a="ich-setzen" data-w="${esc(p)}">${this._avatar(p, 22)}${esc(this._pname(p))}</button>`).join("")}</div>`;
      return;
    }
    h.innerHTML = "";
  }

  _passt(a, suche) {
    const ui = this._ui;
    const ich = this._ich;
    const leute = [...(a.fuer || []), ...(a.macher || [])];
    const pf = ui.person || "alle";
    if (pf === "meine" && !leute.includes(ich)) return false;
    if (pf === "von_mir" && a.erstellt_von !== ich) return false;
    if (pf === "niemand" && leute.length) return false;
    if (!["alle", "meine", "von_mir", "niemand"].includes(pf) && !leute.includes(pf)) return false;
    if (ui.kategorie === "_ohne" && a.kategorie) return false;
    if (ui.kategorie && ui.kategorie !== "_ohne" && a.kategorie !== ui.kategorie) return false;
    if (ui.tag && !(a.tags || []).some((t) => t.toLowerCase() === ui.tag.toLowerCase())) return false;
    if (!ui.erledigte && a.status === "erledigt") return false;
    if (suche) {
      const kat = this._kat(a.kategorie);
      const heu = [a.titel, a.notiz, ...(a.tags || []), kat ? kat.name : "", ...leute.map((p) => this._pname(p))]
        .join(" ")
        .toLowerCase();
      if (!suche.split(/\s+/).filter(Boolean).every((w) => heu.includes(w))) return false;
    }
    return true;
  }

  _gruppen(liste) {
    const art = this._ui.gruppe;
    const sortiert = sortiere(liste, this._ui.sort);
    if (art === "keine") return [{ key: "alle", name: "", farbe: "", aufgaben: sortiert }];
    if (art === "kategorie") {
      const g = [];
      for (const k of this._einst().kategorien || []) {
        const a = sortiert.filter((x) => x.kategorie === k.id);
        if (a.length) g.push({ key: `kat:${k.id}`, name: k.name, farbe: k.farbe, icon: k.icon, aufgaben: a });
      }
      const ohne = sortiert.filter((x) => !this._kat(x.kategorie));
      if (ohne.length) g.push({ key: "kat:_ohne", name: "Ohne Kategorie", farbe: "#9e9e9e", aufgaben: ohne });
      return g;
    }
    if (art === "person") {
      const g = new Map();
      const niemand = [];
      for (const a of sortiert) {
        const zust = a.macher && a.macher.length ? a.macher : a.fuer || [];
        if (!zust.length) niemand.push(a);
        for (const p of zust) {
          if (!g.has(p)) g.set(p, []);
          g.get(p).push(a);
        }
      }
      const reihenfolge = [...this._personen(), ...[...g.keys()].filter((p) => p.startsWith("extern:")).sort()];
      const aus = [];
      for (const p of reihenfolge) if (g.has(p)) aus.push({ key: `p:${p}`, name: this._pname(p), person: p, aufgaben: g.get(p) });
      if (niemand.length) aus.push({ key: "p:_niemand", name: "Noch niemand", farbe: "#9e9e9e", aufgaben: niemand });
      return aus;
    }
    const aus = [];
    const ans = this._ansicht();
    const heute = heuteStr();
    // freie Tage als Zeile „nichts geplant“ – nicht, wenn ausgeschaltet oder während einer Suche
    const mitLeeren = !ans.leere_tage_ausblenden && !this._suche.trim();
    for (const s of ans.reihenfolge.map((id) => STATUS_MAP[id])) {
      let a = sortiert.filter((x) => x.status === s.id);
      if (s.id === "erledigt") a = [...a].sort((x, y) => cmpStr(y.erledigt_am || "", x.erledigt_am || ""));
      if (!a.length) continue;
      const g = { key: `status:${s.id}`, name: s.name, farbe: s.farbe, icon: s.icon, aufgaben: a };
      if (ans.termin.includes(s.id)) g.unter = terminGruppen(a, heute, g.key, mitLeeren);
      aus.push(g);
    }
    return aus;
  }

  _sichtbar() {
    const suche = this._suche.trim().toLowerCase();
    return this._aufgaben().filter((a) => this._passt(a, suche) || a.id === this._fokusId);
  }

  _zeichneAnsicht() {
    const el = this.shadowRoot.querySelector(".ansicht");
    if (!el) return;
    const k = this._kompakt;
    el.innerHTML = `
      <div class="umschalter" role="group" aria-label="Darstellung">
        <button class="ums ${k ? "" : "an"}" data-a="darstellung" data-w="detail" title="Detailliert" aria-pressed="${!k}"><ha-icon icon="mdi:view-agenda-outline"></ha-icon><span>Detailliert</span></button>
        <button class="ums ${k ? "an" : ""}" data-a="darstellung" data-w="kompakt" title="Kompakt – eine Zeile pro Aufgabe" aria-pressed="${k}"><ha-icon icon="mdi:view-headline"></ha-icon><span>Kompakt</span></button>
      </div>
      ${this._ui.gruppe !== "keine" ? `<span class="paar" role="group" aria-label="Gruppen">
        <span class="p-lab">Gruppen</span><span class="seg2">
          <button data-a="gruppen-auf" title="Alle Gruppen aufklappen"><span class="si"><ha-icon icon="mdi:unfold-more-horizontal"></ha-icon></span>auf</button><button data-a="gruppen-zu" title="Alle Gruppen zuklappen"><span class="si"><ha-icon icon="mdi:unfold-less-horizontal"></ha-icon></span>zu</button>
        </span></span>` : ""}
      <span class="paar" role="group" aria-label="Details">
        <span class="p-lab">Details</span><span class="seg2">
          <button data-a="details-auf" title="Details aller Aufgaben aufklappen"><span class="si"><ha-icon icon="mdi:arrow-expand-vertical"></ha-icon></span>auf</button><button data-a="details-zu" title="Details aller Aufgaben zuklappen"><span class="si"><ha-icon icon="mdi:arrow-collapse-vertical"></ha-icon></span>zu</button>
        </span></span>
      ${this._weichtAb() ? `<button class="mini" data-a="ansicht-standard" title="Zurück zur Standardansicht"><ha-icon icon="mdi:restore"></ha-icon><span>Standard</span></button>` : ""}`;
  }

  _zeichneListe() {
    if (!this._gebaut) return;
    this._zeichneAnsicht();
    const el = this.shadowRoot.querySelector(".liste");
    if (!this._daten) {
      el.innerHTML = this._fehler ? "" : `<div class="leer"><ha-icon icon="mdi:timer-sand"></ha-icon>Lade Aufgaben …</div>`;
      return;
    }
    const sichtbar = this._sichtbar();
    if (!sichtbar.length) {
      const gefiltert = this._aufgaben().length > 0;
      el.innerHTML = `<div class="leer"><ha-icon icon="${gefiltert ? "mdi:filter-off-outline" : "mdi:clipboard-text-outline"}"></ha-icon>${
        gefiltert ? "Keine Aufgaben für diese Auswahl." : "Noch keine Aufgaben – tippe auf „Neu“."
      }${gefiltert ? `<div style="margin-top:10px"><button class="sekundaer" data-a="filter-weg">Filter zurücksetzen</button></div>` : ""}</div>`;
      return;
    }
    const heute = heuteStr();
    // tag: Datum der Tagesgruppe (Agenda) – dort steht der Tag schon in der Überschrift
    const eintrag = this._kompakt ? (a, tag) => this._zeileHtml(a, heute, tag) : (a, tag) => this._aufgabeHtml(a, heute, tag);
    const html = this._gruppen(sichtbar)
      .map((g) => {
        const zu = this._zu.has(g.key) && !(this._fokusId && g.aufgaben.some((a) => a.id === this._fokusId));
        const kopf = g.name
          ? `<div class="g-kopf" data-a="gruppe" data-w="${esc(g.key)}">
              ${g.person ? this._avatar(g.person, 20) : g.icon ? `<ha-icon class="g-icon" icon="${esc(g.icon)}"></ha-icon>` : `<span class="punkt"></span>`}
              <span>${esc(g.name)}</span><span class="anz">${g.aufgaben.length}</span>
              <ha-icon class="pfeil" icon="mdi:chevron-down"></ha-icon></div>`
          : "";
        const inhalt = g.unter
          ? `<div class="unterliste">${g.unter
              .map((u) => {
                if (u.leer)
                  return `<div class="u-frei ${u.kl}"><ha-icon class="u-icon" icon="${u.icon}"></ha-icon><span class="u-name">${esc(u.name)}</span>${u.zusatz ? `<span class="u-zusatz">${esc(u.zusatz)}</span>` : ""}<span class="u-nichts">nichts geplant</span></div>`;
                const uzu = this._zu.has(u.key) && !(this._fokusId && u.aufgaben.some((a) => a.id === this._fokusId));
                return `<div class="gruppe unter ${uzu ? "zu" : ""}">
                  <div class="u-kopf ${u.kl}" data-a="gruppe" data-w="${esc(u.key)}"><ha-icon class="u-icon" icon="${u.icon}"></ha-icon><span class="u-name">${esc(u.name)}</span>${u.zusatz ? `<span class="u-zusatz">${esc(u.zusatz)}</span>` : ""}<span class="anz">${u.aufgaben.length}</span><ha-icon class="pfeil" icon="mdi:chevron-down"></ha-icon></div>
                  <div class="g-inhalt">${u.aufgaben.map((a) => eintrag(a, u.tag)).join("")}</div></div>`;
              })
              .join("")}</div>`
          : g.aufgaben.map((a) => eintrag(a)).join("");
        return `<div class="gruppe ${zu ? "zu" : ""}" style="--g:${g.farbe || "var(--primary-color)"}">${kopf}<div class="g-inhalt">${inhalt}</div></div>`;
      })
      .join("");
    el.innerHTML = html;
  }

  _terminChips(a, heute, tag) {
    const c = [];
    const offen = a.status !== "erledigt";
    if (a.geplant && tag && String(a.geplant).slice(0, 10) === tag) {
      // Tagesgruppe: der Tag steht in der Überschrift – nur die Uhrzeit
      if (a.zeit) c.push(`<span class="chip" title="Geplante Uhrzeit"><ha-icon icon="mdi:clock-outline"></ha-icon>${esc(a.zeit)}</span>`);
    } else if (a.geplant) {
      const d = tageBis(a.geplant, heute);
      const kl = offen && d < 0 ? "verpasst" : "";
      c.push(`<span class="chip ${kl}" title="Geplanter Termin"><ha-icon icon="mdi:calendar"></ha-icon>${esc(fmtTag(a.geplant, heute))}${a.zeit ? ` ${esc(a.zeit)}` : ""}</span>`);
    }
    if (a.frist) {
      const d = tageBis(a.frist, heute);
      let kl = "";
      let txt = `bis ${fmtTag(a.frist, heute)}`;
      if (offen && d < 0) {
        kl = "ueber";
        txt = `überfällig seit ${-d} ${-d === 1 ? "Tag" : "Tagen"}`;
      } else if (offen && d <= 2) kl = "bald";
      c.push(`<span class="chip ${kl}" title="Spätestens bis ${esc(fmtTag(a.frist, heute, true))}"><ha-icon icon="mdi:flag-outline"></ha-icon>${esc(txt)}</span>`);
    }
    return c.join("");
  }

  _aufgabeHtml(a, heute, tag) {
    const s = STATUS_MAP[a.status] || STATUS[0];
    const kat = this._kat(a.kategorie);
    const farbe = kat ? kat.farbe : "#8a8a8a";
    const icon = kat ? kat.icon : "mdi:checkbox-blank-circle-outline";
    const auf = this._auf.has(a.id) || a.id === this._fokusId;
    const meta = [];
    const ers = a.status !== "erledigt" ? a.erinnerungen || [] : [];
    if (this._ui.gruppe !== "status") meta.push(`<span class="spill"><ha-icon icon="${s.icon}"></ha-icon>${s.name}</span>`);
    meta.push(this._terminChips(a, heute, tag));
    const fuer = a.fuer || [];
    const mach = a.macher || [];
    const gleich = fuer.length > 0 && fuer.length === mach.length && fuer.every((x) => mach.includes(x));
    if (fuer.length && !gleich) meta.push(`<span class="chip" title="Vorgesehen für">${this._avatare(fuer, 16)}${esc(this._pnamen(fuer))}</span>`);
    if (mach.length) meta.push(`<span class="chip macher" title="Wird erledigt von"><ha-icon icon="mdi:hand-back-right-outline"></ha-icon>${this._avatare(mach, 16)}${esc(this._pnamen(mach))}</span>`);
    else if (a.status !== "erledigt" && a.status !== "neu") meta.push(`<span class="chip" title="Noch niemand hat übernommen"><ha-icon icon="mdi:account-question-outline"></ha-icon>noch niemand</span>`);
    for (const t of a.tags || []) meta.push(`<span class="chip tag">#${esc(t)}</span>`);
    // ab 1.18.0 (peBs-Verbund): woanders erledigt → „Erledigt … in peBs Kontoauszüge“
    const fuss = a.status === "erledigt" && a.erledigt_am
      ? `Erledigt ${esc(fmtZeitpunkt(a.erledigt_am, heute))}${a.verbund && a.verbund.von_name ? ` in ${esc(a.verbund.von_name)}` : a.erledigt_von ? ` von ${esc(this._pname(a.erledigt_von))}` : ""}`
      : `Erstellt ${esc(fmtZeitpunkt(a.erstellt, heute))}${a.erstellt_von ? ` von ${esc(this._pname(a.erstellt_von))}` : ""}`;
    return `
      <div class="aufgabe s-${a.status} ${a.id === this._blinkId ? "blink" : ""}" data-id="${esc(a.id)}" style="--s:${s.farbe}">
        <div class="a-kopf" data-a="auf" data-id="${esc(a.id)}">
          <div class="a-icon" style="background:${mitAlpha(farbe, 0.15)};color:${esc(farbe)}"><ha-icon icon="${esc(icon)}"></ha-icon></div>
          <div class="a-haupt">
            <div class="a-titel">${esc(a.titel)}${a.serie ? `<ha-icon icon="mdi:repeat" title="${esc(serieText(a.serie))}"></ha-icon>` : ""}${a.notiz ? `<ha-icon icon="mdi:note-text-outline" title="Notiz"></ha-icon>` : ""}${ers.length ? `<ha-icon icon="mdi:bell-outline" title="${esc(`Erinnerung: ${ers.map(erText).join(", ")}`)}"></ha-icon>` : ""}</div>
            <div class="a-meta">${meta.join("")}</div>
            <div class="a-fuss">${fuss}</div>
          </div>
        </div>
        ${a.verweis ? `<div class="a-verbund">${PebsVerbund.html(this, { herkunft: "familienaufgaben", id: a.id, bezuege: [`eintrag:${a.verweis}`, `aufgabe:${a.id}`] })}</div>` : ""}
        ${auf ? this._detailsHtml(a, heute) : ""}
      </div>`;
  }

  // Eine Zeile pro Aufgabe: Symbol, Bezeichnung, wichtigstes Datum, Personen
  _zeileDatum(a, heute, tag) {
    if (a.status === "erledigt") {
      const t = a.erledigt_am ? new Date(a.erledigt_am) : null;
      if (!t || isNaN(t)) return null;
      return { text: `✓ ${fmtTag(datStr(t), heute)}`, kl: "", titel: `Erledigt ${fmtZeitpunkt(a.erledigt_am, heute)}${a.erledigt_von ? ` von ${this._pname(a.erledigt_von)}` : ""}` };
    }
    const fd = a.frist ? tageBis(a.frist, heute) : null;
    if (fd !== null && fd < 0)
      return { text: `${-fd} ${fd === -1 ? "Tag" : "Tage"} überfällig`, kl: "ueber", titel: `Spätestens bis ${fmtTag(a.frist, heute, true)}` };
    if (a.geplant && tag && String(a.geplant).slice(0, 10) === tag) {
      // Tagesgruppe: der Tag steht in der Überschrift – Uhrzeit, sonst die Frist
      const spaetestens = a.frist ? ` · spätestens ${fmtTag(a.frist, heute, true)}` : "";
      if (a.zeit) return { text: a.zeit, kl: tageBis(a.geplant, heute) === 0 ? "heute" : "", titel: `Termin ${fmtTag(a.geplant, heute, true)}, ${a.zeit} Uhr${spaetestens}` };
      if (a.frist) return { text: `bis ${fmtTag(a.frist, heute)}`, kl: fd <= 2 ? "bald" : "", titel: `Termin ${fmtTag(a.geplant, heute, true)}${spaetestens}` };
      return null;
    }
    if (a.geplant) {
      const gd = tageBis(a.geplant, heute);
      return {
        text: `${fmtTag(a.geplant, heute)}${a.zeit ? ` ${a.zeit}` : ""}`,
        kl: gd < 0 ? "verpasst" : gd === 0 ? "heute" : "",
        titel: `Termin ${fmtTag(a.geplant, heute, true)}${a.zeit ? `, ${a.zeit} Uhr` : ""}${a.frist ? ` · spätestens ${fmtTag(a.frist, heute, true)}` : ""}`,
      };
    }
    if (a.frist) return { text: `bis ${fmtTag(a.frist, heute)}`, kl: fd <= 2 ? "bald" : "", titel: `Spätestens bis ${fmtTag(a.frist, heute, true)}` };
    return null;
  }

  _zeileHtml(a, heute, tag) {
    const s = STATUS_MAP[a.status] || STATUS[0];
    const kat = this._kat(a.kategorie);
    const farbe = kat ? kat.farbe : "#8a8a8a";
    const icon = kat ? kat.icon : "mdi:checkbox-blank-circle-outline";
    const auf = this._auf.has(a.id) || a.id === this._fokusId;
    const ers = a.status !== "erledigt" ? a.erinnerungen || [] : [];
    const zeichen = [];
    if (a.serie) zeichen.push(`<ha-icon icon="mdi:repeat" title="${esc(serieText(a.serie))}"></ha-icon>`);
    if (a.notiz) zeichen.push(`<ha-icon icon="mdi:note-text-outline" title="Notiz"></ha-icon>`);
    if (ers.length) zeichen.push(`<ha-icon icon="mdi:bell-outline" title="${esc(`Erinnerung: ${ers.map(erText).join(", ")}`)}"></ha-icon>`);
    const d = this._zeileDatum(a, heute, tag);
    const mach = a.macher || [];
    const leute = mach.length ? mach : a.fuer || [];
    const leuteTitel = `${mach.length ? "Erledigt von" : "Vorgesehen für"}: ${this._pnamen(leute)}`;
    return `
      <div class="aufgabe kompakt s-${a.status} ${a.id === this._blinkId ? "blink" : ""}" data-id="${esc(a.id)}" style="--s:${s.farbe}">
        <div class="a-zeile" data-a="auf" data-id="${esc(a.id)}">
          <span class="z-icon" style="color:${esc(farbe)}" title="${esc(kat ? kat.name : "Ohne Kategorie")}"><ha-icon icon="${esc(icon)}"></ha-icon></span>
          <span class="z-titel" title="${esc(a.titel)}">${esc(a.titel)}</span>
          ${zeichen.length ? `<span class="z-zeichen">${zeichen.join("")}</span>` : ""}
          ${this._ui.gruppe !== "status" ? `<span class="z-status" title="${esc(s.name)}"><ha-icon icon="${s.icon}"></ha-icon></span>` : ""}
          ${d ? `<span class="z-datum ${d.kl}" title="${esc(d.titel)}">${esc(d.text)}</span>` : ""}
          ${leute.length ? `<span class="z-avs ${mach.length ? "" : "vorgesehen"}" title="${esc(leuteTitel)}">${this._avatare(leute.slice(0, 3), 22)}</span>` : ""}
        </div>
        ${auf ? this._detailsHtml(a, heute) : ""}
      </div>`;
  }

  _personenHtml(liste, leer) {
    if (!liste || !liste.length) return `<span style="color:var(--secondary-text-color)">${leer}</span>`;
    return liste.map((p) => `<span class="pers">${this._avatar(p, 20)}${esc(this._pname(p))}</span>`).join("");
  }

  _detailsHtml(a, heute) {
    const ich = this._ich;
    const kat = this._kat(a.kategorie);
    const zeilen = [];
    const z = (l, w) => zeilen.push(`<div class="l">${l}</div><div class="w">${w}</div>`);
    z("Vorgesehen für", this._personenHtml(a.fuer, "alle / niemand bestimmtes"));
    z("Ausführende", this._personenHtml(a.macher, "noch niemand"));
    if (a.status === "erledigt" && a.erledigt_am) z("Erledigt", esc(`${fmtZeitpunkt(a.erledigt_am, heute)}${a.erledigt_von ? ` von ${this._pname(a.erledigt_von)}` : ""}`));
    z("Termin", a.geplant ? esc(`${fmtTag(a.geplant, heute, true)}${a.zeit ? `, ${a.zeit} Uhr` : ""}`) : "–");
    z("Spätestens", a.frist ? esc(`${fmtTag(a.frist, heute, true)}${a.frist_rel ? ` (${fristRelText(a.frist_rel)})` : ""}`) : "–");
    if (a.serie) z("Wiederholung", esc(serieText(a.serie) + (a.serie.ende ? `, bis ${fmtTag(a.serie.ende, heute, true)}` : "")));
    if ((a.erinnerungen || []).length) z("Erinnerungen", this._erDetailsHtml(a, heute));
    if ((a.melden_an || []).length) {
      z("Benachrichtigen", `${this._personenHtml(a.melden_an, "")}<span class="mb-wann">${esc(meldenWannText(a.melden_bei))}</span>`);
    }
    z("Kategorie", kat ? `<span class="chip"><ha-icon icon="${esc(kat.icon)}" style="color:${esc(kat.farbe)}"></ha-icon>${esc(kat.name)}</span>` : "–");
    z("Status", `<span class="spill" style="--s:${STATUS_MAP[a.status].farbe}">${STATUS_MAP[a.status].name}</span>`);
    z("Erstellt", esc(`${fmtZeitpunkt(a.erstellt, heute)}${a.erstellt_von ? ` von ${this._pname(a.erstellt_von)}` : ""}`));
    if (a.geaendert && a.geaendert !== a.erstellt) z("Geändert", esc(`${fmtZeitpunkt(a.geaendert, heute)}${a.geaendert_von ? ` von ${this._pname(a.geaendert_von)}` : ""}`));
    const k = [];
    const btn = (aktion, icon, text, klasse = "") =>
      k.push(`<button class="sekundaer ${klasse}" data-a="${aktion}" data-id="${esc(a.id)}"><ha-icon icon="${icon}"></ha-icon>${text}</button>`);
    const offen = a.status !== "erledigt";
    if (offen && ich && !(a.macher || []).includes(ich)) btn("uebernehmen", "mdi:hand-back-right-outline", "Übernehmen");
    if (offen && ich && (a.macher || []).includes(ich)) btn("abgeben", "mdi:account-remove-outline", "Abgeben");
    if (offen) btn("planen", "mdi:calendar-edit", a.geplant ? "Termin ändern" : "Termin planen");
    if (offen && a.status !== "arbeit") btn("starten", "mdi:play-circle-outline", "Starten");
    if (offen) btn("erledigen", "mdi:check-bold", "Erledigt");
    if (offen && a.serie) btn("ueberspringen", "mdi:skip-next-outline", "Termin überspringen");
    if (!offen) btn("wieder_oeffnen", "mdi:undo-variant", "Wieder öffnen");
    btn("bearbeiten", "mdi:pencil-outline", "Bearbeiten");
    btn("loeschen", "mdi:delete-outline", "Löschen", "gefahr");
    const verlauf = [...(a.verlauf || [])].reverse();
    const v = verlauf.length
      ? `<details class="verlauf"><summary>Verlauf (${verlauf.length})</summary><ul>${verlauf
          .slice(0, 25)
          .map((e) => `<li>${esc(fmtZeitpunkt(e.z, heute))} · ${e.wer ? `${esc(this._pname(e.wer))}: ` : ""}${esc(e.was)}</li>`)
          .join("")}</ul></details>`
      : "";
    return `<div class="a-details">
      ${a.notiz ? `<div class="notiz">${esc(a.notiz)}</div>` : ""}
      <div class="zeilen">${zeilen.join("")}</div>
      <div class="a-knoepfe">${k.join("")}</div>
      ${v}
    </div>`;
  }

  _erDetailsHtml(a, heute) {
    const std = this._einst().uhrzeit_ohne_termin || "08:00";
    const jetzt = Date.now();
    return a.erinnerungen
      .map((r) => {
        const t = erZeit(a, r, std);
        const g = (a.gesendet || {})[r.id];
        let zust = "";
        let ok = false;
        if (!t) zust = "braucht Termin oder Frist";
        else if (g && g.fuer === erSchluessel(t)) {
          zust = `gesendet ${fmtZeitpunkt(g.am, heute)}`;
          ok = true;
        } else if (a.status === "erledigt") zust = "";
        else if (t.getTime() < jetzt - 60000) zust = `${fmtDatumZeit(t, heute)} – vorbei`;
        else zust = fmtDatumZeit(t, heute);
        const wege = (r.kanaele || []).map((k) => `<ha-icon icon="${(ER_KANAL_MAP[k] || {}).icon || "mdi:bell-outline"}"></ha-icon>`).join("");
        return `<span class="chip er ${ok ? "ok" : ""}" title="${esc(`${erText(r)} · ${erKanaeleText(r)}`)}"><ha-icon icon="${ok ? "mdi:bell-check-outline" : "mdi:bell-outline"}"></ha-icon>${esc(erText(r))}${zust ? ` · ${esc(zust)}` : ""}<span class="er-wege">${wege}</span></span>`;
      })
      .join("");
  }

  // ---------------------------------------------------------------- Bedienung
  async _klick(e) {
    const el = e.target.closest("[data-a]");
    if (!el || !this.shadowRoot.contains(el)) return;
    const a = el.dataset.a;
    const id = el.dataset.id;
    const w = el.dataset.w;
    if (el.tagName === "BUTTON" || a !== "auf") e.stopPropagation();
    switch (a) {
      case "auf": {
        if (e.target.closest("button, a, summary, details")) return;
        const offen = this._auf.has(id) || this._fokusId === id;
        if (this._fokusId === id) this._fokusId = null;
        if (offen) this._auf.delete(id);
        else this._auf.add(id);
        this._zeichneListe();
        break;
      }
      case "gruppe": {
        const g = el.closest(".gruppe");
        const offen = g ? !g.classList.contains("zu") : !this._zu.has(w);
        if (offen) {
          this._zu.add(w);
          // eine per Link geöffnete Aufgabe hält ihre Gruppe sonst offen
          if (this._fokusId && g && g.querySelector(`.aufgabe[data-id="${CSS.escape(this._fokusId)}"]`)) this._fokusId = null;
        } else this._zu.delete(w);
        this._zeichneListe();
        break;
      }
      case "darstellung":
        this._kompakt = w === "kompakt";
        this._zeichneListe();
        break;
      case "filter-auf":
        this._filterOffen = !this._filterOffen;
        this._zeichneFilterInfo();
        break;
      case "gruppen-auf":
        this._zu.clear();
        this._zeichneListe();
        break;
      case "gruppen-zu":
        for (const g of this._gruppen(this._sichtbar())) if (g.name) this._zu.add(g.key);
        this._fokusId = null;
        this._zeichneListe();
        break;
      case "details-auf":
        this._auf = new Set(this._sichtbar().map((x) => x.id));
        this._zeichneListe();
        break;
      case "details-zu":
        this._auf.clear();
        this._fokusId = null;
        this._zeichneListe();
        break;
      case "ansicht-standard":
        this._ansichtAnwenden();
        this._zeichneListe();
        break;
      case "fperson":
        this._ui.person = w;
        this._uiSpeichern();
        this._zeichneChips();
        this._zeichneListe();
        break;
      case "fkat":
        this._ui.kategorie = w;
        this._uiSpeichern();
        this._zeichneChips();
        this._zeichneListe();
        break;
      case "ftag":
        this._ui.tag = this._ui.tag && this._ui.tag.toLowerCase() === w.toLowerCase() ? "" : w;
        this._uiSpeichern();
        this._zeichneChips();
        this._zeichneListe();
        break;
      case "filter-weg":
        Object.assign(this._ui, { person: "alle", kategorie: "", tag: "", erledigte: true });
        this._suche = "";
        this._uiSpeichern();
        this._zeichnen();
        break;
      case "neuladen":
        // Animierter Knopf: ⟳ dreht sich, bis neu geladen ist (klappt es, verschwindet der Hinweis samt Knopf)
        PebsAktualisieren.anbinden(this.shadowRoot).aktualisieren(el, async () => {
          await this._laden();
          return !this._fehler;
        });
        break;
      case "neu":
        this._formOeffnen(null);
        break;
      case "bearbeiten":
        this._formOeffnen(this._finde(id));
        break;
      case "planen":
        this._planOeffnen(this._finde(id));
        break;
      case "einstellungen":
        this._einstOeffnen();
        break;
      case "ich":
        this._ichOeffnen();
        break;
      case "ich-setzen":
        await this._ichSetzen(w);
        break;
      case "loeschen":
        this._loeschenFragen(this._finde(id));
        break;
      case "uebernehmen":
      case "abgeben":
      case "starten":
      case "erledigen":
      case "wieder_oeffnen":
      case "ueberspringen":
        await this._aktion(id, a);
        break;
      default:
        break;
    }
  }

  async _aktion(id, aktion, extra = {}) {
    const vorher = this._finde(id);
    if (!vorher) return null;
    if ((aktion === "uebernehmen" || aktion === "abgeben") && !this._ich) {
      this._ichOeffnen();
      return null;
    }
    try {
      const r = await this._dienst("aktion", Object.assign({ aufgabe_id: id, aktion, akteur: this._ich || undefined }, extra));
      if (!r.ok) {
        this._toast(r.fehler || "Das ging leider nicht.");
        return null;
      }
      this._lokalErsetzen(r.aufgabe);
      if (r.folge) this._lokalErsetzen(r.folge);
      if (aktion === "wieder_oeffnen" && vorher.folge_id && !r.aufgabe.folge_id && this._daten) {
        this._daten.aufgaben = this._daten.aufgaben.filter((x) => x.id !== vorher.folge_id || (x.verlauf || []).length > 1);
      }
      this._zeichnen();
      const heute = heuteStr();
      const an = this._anText(r);
      if (aktion === "uebernehmen") {
        if (!r.aufgabe.geplant) this._toast(`Übernommen.${an}`, "Termin planen", () => this._planOeffnen(this._finde(id)));
        else this._toast(`Übernommen.${an}`);
      } else if (aktion === "erledigen") {
        const t = r.folge ? `Erledigt ✓ – nächster Termin ${fmtTag(r.folge.geplant || r.folge.frist, heute)}` : "Erledigt ✓";
        this._toast(`${t}${an}`, "Rückgängig", () => this._aktion(id, "wieder_oeffnen"));
      } else if (aktion === "ueberspringen") {
        this._toast(`Übersprungen – nächster Termin ${fmtTag(r.aufgabe.geplant || r.aufgabe.frist, heute)}${an}`);
      } else if (aktion === "abgeben") {
        this._toast(`Abgegeben.${an}`);
      } else if (aktion === "starten") {
        this._toast(`Los geht's – Status „In Bearbeitung“.${an}`);
      } else if (aktion === "wieder_oeffnen" && an) {
        this._toast(`Wieder offen.${an}`);
      }
      if (r.warnung) this._toast(r.warnung);
      return r;
    } catch (err) {
      this._toast(`Fehler: ${(err && (err.message || err.code)) || err}`);
      return null;
    }
  }

  _linkPruefen() {
    if (this._helfer) return; // Formular für eine andere Karte – der Link gehört der Seite
    let id = null;
    try {
      id = new URLSearchParams(window.location.search).get("aufgabe");
    } catch (e) {
      id = null;
    }
    if (!id) this._linkZuletzt = null;
    if (!id || !this._daten || id === this._linkZuletzt) return;
    const a = this._finde(id);
    if (!a) return;
    this._linkZuletzt = id;
    this._fokusId = id;
    this._blinkId = id;
    if (a.status === "erledigt" && !this._ui.erledigte) this._ui.erledigte = true;
    // aufklappen und die Gruppe(n) öffnen – bleibt so, wenn man die Aufgabe danach wieder zuklappt
    this._auf.add(id);
    for (const g of this._gruppen(this._sichtbar())) {
      for (const x of [g, ...(g.unter || [])]) if (x.aufgaben.some((y) => y.id === id)) this._zu.delete(x.key);
    }
    this._zeichnen();
    requestAnimationFrame(() => {
      const el = this.shadowRoot.querySelector(`.aufgabe[data-id="${CSS.escape(id)}"]`);
      if (el) PebsPosition.zeigen(el, { ganz: true });
    });
    setTimeout(() => {
      this._blinkId = null;
      const el = this.shadowRoot.querySelector(".aufgabe.blink");
      if (el) el.classList.remove("blink");
    }, 2500);
  }

  // ---------------------------------------------------------------- Ebene (Dialoge, Hinweise)
  _ebene() {
    if (!this._host) {
      this._host = document.createElement("div");
      this._host.className = "familienaufgaben-ebene";
      const root = this._host.attachShadow({ mode: "open" });
      PebsLeeren.anbinden(root); // ✕ zum Leeren in allen Eingabe- und Suchfeldern
      PebsAktualisieren.anbinden(root); // animierte Aktualisieren-Knöpfe
      root.innerHTML = `<style>${CSS_BASIS}${CSS_EBENE}</style>
        <div class="hinter" hidden></div>
        <div class="dlg" hidden role="dialog" aria-modal="true"></div>
        <div class="toast" hidden></div>`;
      root.addEventListener("click", (e) => this._dKlick(e));
      root.addEventListener("input", (e) => this._dEingabe(e));
      root.addEventListener("change", (e) => this._dAenderung(e));
      root.addEventListener("keydown", (e) => this._dTaste(e));
      document.body.appendChild(this._host);
    }
    return this._host.shadowRoot;
  }

  // „ · Nachricht an Cora, Oma“ – wem die Integration bei dieser Änderung Bescheid gegeben hat
  _anText(r) {
    const an = (r && Array.isArray(r.benachrichtigt) ? r.benachrichtigt : []).filter(Boolean);
    return an.length ? ` · Nachricht an ${this._pnamen(an)}` : "";
  }

  _toast(text, knopf, fn) {
    const r = this._ebene();
    const t = r.querySelector(".toast");
    t.innerHTML = `<span>${esc(text)}</span>${knopf ? `<button data-d="toast">${esc(knopf)}</button>` : ""}`;
    t.classList.toggle("oben", !!this._dlg);
    t.hidden = false;
    this._toastFn = fn || null;
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      t.hidden = true;
      this._toastFn = null;
    }, knopf ? 6500 : 3500);
  }

  _dlgOeffnen(art) {
    const r = this._ebene();
    this._dlg = art;
    this._dlgFehler = "";
    r.querySelector(".toast").hidden = true;
    this._dlgZeichnen(true);
    r.querySelector(".hinter").hidden = false;
    r.querySelector(".dlg").hidden = false;
    this._overflowVorher = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    setTimeout(() => {
      const f = r.querySelector(".dlg [autofocus]");
      if (f && window.matchMedia("(min-width: 601px)").matches) f.focus();
    }, 50);
  }

  _dlgSchliessen() {
    if (!this._host || !this._dlg) return;
    const r = this._host.shadowRoot;
    this._dlg = null;
    r.querySelector(".hinter").hidden = true;
    const d = r.querySelector(".dlg");
    d.hidden = true;
    d.innerHTML = "";
    document.body.style.overflow = this._overflowVorher || "";
    if (this._helfer) this._helferEnde();
  }

  _dlgZeichnen(neu = false) {
    const r = this._ebene();
    const d = r.querySelector(".dlg");
    const alt = d.querySelector(".d-inhalt");
    const scroll = alt && !neu ? alt.scrollTop : 0;
    let html = "";
    if (this._dlg === "aufgabe") html = this._formHtml();
    else if (this._dlg === "plan") html = this._planHtml();
    else if (this._dlg === "einst") html = this._einstHtml();
    else if (this._dlg === "ich") html = this._ichHtml();
    else if (this._dlg === "loeschen") html = this._loeschenHtml();
    d.innerHTML = html;
    const inhalt = d.querySelector(".d-inhalt");
    if (inhalt) inhalt.scrollTop = scroll;
  }

  _dlgRahmen(titel, inhalt, fuss) {
    return `<div class="d-kopf"><div class="d-titel">${esc(titel)}</div><button class="icon-btn" data-d="zu" title="Schließen"><ha-icon icon="mdi:close"></ha-icon></button></div>
      <div class="d-inhalt">${inhalt}<div class="d-fehler">${esc(this._dlgFehler || "")}</div></div>
      <div class="d-fuss">${fuss}</div>`;
  }

  // Fehler im Dialog zeigen; gibt false zurück (= nicht gespeichert, für die Rückmeldung am Knopf)
  _fehlerZeigen(text) {
    this._dlgFehler = text;
    const el = this._ebene().querySelector(".d-fehler");
    if (el) {
      el.textContent = text;
      el.scrollIntoView({ block: "nearest" });
    }
    return false;
  }

  _dKlick(e) {
    const r = this._ebene();
    if (e.target === r.querySelector(".hinter")) {
      this._dlgSchliessen();
      return;
    }
    const el = e.target.closest("[data-d]");
    if (!el) return;
    const d = el.dataset.d;
    if (d === "toast") {
      const fn = this._toastFn;
      r.querySelector(".toast").hidden = true;
      this._toastFn = null;
      if (fn) fn();
      return;
    }
    if (d === "zu") {
      this._dlgSchliessen();
      return;
    }
    if (d.startsWith("er-")) {
      this._erKlick(el, d);
      return;
    }
    if (this._dlg === "aufgabe") this._formKlick(el, d);
    else if (this._dlg === "plan") this._planKlick(el, d);
    else if (this._dlg === "einst") this._einstKlick(el, d);
    else if (this._dlg === "ich") this._ichKlick(el, d);
    else if (this._dlg === "loeschen") this._loeschenKlick(el, d);
  }

  _dEingabe(e) {
    const f = e.target.dataset.f;
    if (!f) return;
    const ziel = this._dlg === "aufgabe" ? this._form : this._dlg === "plan" ? this._plan : this._dlg === "einst" ? this._ef : null;
    if (!ziel) return;
    if (e.target.type === "checkbox") return;
    if (f.startsWith("kat:")) {
      const [, i, feld] = f.split(":");
      ziel.kategorien[+i][feld] = e.target.value;
      if (feld === "icon") {
        const btn = this._ebene().querySelector(`[data-d="kat-icon"][data-i="${i}"] ha-icon`);
        if (btn) btn.setAttribute("icon", e.target.value);
      }
      return;
    }
    if (this._feldSetzen(f, e.target.value)) {
      if (f.startsWith("er:")) this._erVorschauAktualisieren();
      return;
    }
    ziel[f] = e.target.value;
    if (this._dlg === "aufgabe" && ["frist_n", "frist_einheit", "serie_n", "geplant", "zeit", "frist"].includes(f)) this._formVorschau();
  }

  _dAenderung(e) {
    const f = e.target.dataset.f;
    if (!f) return;
    const ziel = this._dlg === "aufgabe" ? this._form : this._dlg === "plan" ? this._plan : this._dlg === "einst" ? this._ef : null;
    if (!ziel) return;
    if (e.target.type === "checkbox") {
      if (f.startsWith("melden:")) {
        const [, person, dienst] = f.split(":");
        const l = new Set(ziel.benachrichtigung[person] || []);
        if (e.target.checked) l.add(dienst);
        else l.delete(dienst);
        ziel.benachrichtigung[person] = [...l];
      } else if (f.startsWith("ansicht_zu:") || f.startsWith("ansicht_termin:")) {
        const av = this._efAnsicht();
        const [feld, id] = f.replace("ansicht_", "").split(":");
        const l = new Set(av[feld]);
        if (e.target.checked) l.add(id);
        else l.delete(id);
        av[feld] = STATUS.map((s) => s.id).filter((s) => l.has(s));
      } else if (f === "ansicht_leer") this._efAnsicht().leere_tage_ausblenden = e.target.checked;
      else ziel[f] = e.target.checked;
      if (this._dlg === "einst") this._dlgZeichnen();
      return;
    }
    if (f.startsWith("kat:")) return;
    if (this._feldSetzen(f, e.target.value)) {
      if (/^ers?:\d+:einheit$/.test(f)) this._dlgZeichnen();
      else if (f.startsWith("er:")) this._erVorschauAktualisieren();
      return;
    }
    ziel[f] = e.target.value;
    if (e.target.dataset.neu === "1") this._dlgZeichnen();
    else if (this._dlg === "aufgabe") this._formVorschau();
  }

  _dTaste(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      this._dlgSchliessen();
      return;
    }
    if (e.key !== "Enter" || e.target.tagName === "TEXTAREA" || e.target.tagName === "BUTTON") return;
    const f = e.target.dataset.f;
    if (f === "tagEingabe") {
      e.preventDefault();
      this._tagDazu();
      return;
    }
    if (f === "externName") {
      e.preventDefault();
      this._externDazu();
      return;
    }
    if (f === "neuExtern") {
      e.preventDefault();
      this._einstKlick(null, "ext-dazu");
      return;
    }
    if (this._dlg === "aufgabe" && f === "titel") {
      e.preventDefault();
      this._formSpeichern();
    }
  }

  // ---------------------------------------------------------------- Aufgabe anlegen / bearbeiten
  // vorlage (nur für neue Aufgaben): { titel, notiz, tags, kategorie, fuer, quelle, frist, geplant, zeit, verweis } –
  // z. B. von einer anderen Karte; frist/geplant als JJJJ-MM-TT (nur ab heute), verweis = Schlüssel des Eintrags dort
  _formOeffnen(a, vorlage) {
    const ui = this._ui;
    const heute = heuteStr();
    if (a) {
      this._form = {
        id: a.id,
        titel: a.titel || "",
        notiz: a.notiz || "",
        kategorie: a.kategorie || "",
        tags: [...(a.tags || [])],
        fuer: [...(a.fuer || [])],
        macher: [...(a.macher || [])],
        melden_an: [...(a.melden_an || [])],
        melden_bei: a.melden_bei && a.melden_bei.length ? [...a.melden_bei] : ["erledigt"],
        status: a.status,
        geplant: a.geplant || "",
        zeit: a.zeit || "",
        frist_modus: a.frist_rel ? "relativ" : a.frist ? "datum" : "keine",
        frist: a.frist || "",
        frist_n: a.frist_rel ? a.frist_rel.n : 1,
        frist_einheit: a.frist_rel ? a.frist_rel.einheit : "wochen",
        serie_an: !!a.serie,
        serie_einheit: a.serie ? a.serie.einheit : "wochen",
        serie_n: a.serie ? a.serie.n : 1,
        serie_wt: a.serie ? [...(a.serie.wochentage || [])] : [],
        serie_basis: a.serie ? a.serie.basis : "plan",
        serie_ende: (a.serie && a.serie.ende) || "",
        frist_alt: a.frist || "",
        frist_rel_alt: a.frist_rel ? `${a.frist_rel.n}:${a.frist_rel.einheit}` : "",
        erinnerungen: erKopie(a.erinnerungen),
      };
    } else {
      const fuer = ui.person && (ui.person.startsWith("person.") || ui.person.startsWith("extern:")) ? [ui.person] : [];
      this._form = {
        id: null, titel: "", notiz: "",
        kategorie: ui.kategorie && ui.kategorie !== "_ohne" ? ui.kategorie : "",
        tags: ui.tag ? [ui.tag] : [], fuer, macher: [], melden_an: [], melden_bei: ["erledigt"], status: "neu",
        geplant: "", zeit: "", frist_modus: "keine", frist: plusTage(heute, 7), frist_n: 1, frist_einheit: "wochen",
        serie_an: false, serie_einheit: "wochen", serie_n: 1, serie_wt: [], serie_basis: "plan", serie_ende: "",
        erinnerungen: erKopie(this._einst().erinnerungen_standard, true),
      };
      if (vorlage) this._vorlageAnwenden(this._form, vorlage);
    }
    this._form.tagEingabe = "";
    this._form.externName = "";
    this._form.externFeld = null;
    this._dlgOeffnen("aufgabe");
  }

  _vorlageAnwenden(f, v) {
    const text = (x, n) => String(x == null ? "" : x).replace(/\r\n?/g, "\n").trim().slice(0, n);
    if (v.titel) f.titel = text(v.titel, 120).replace(/\s+/g, " ");
    if (v.notiz) f.notiz = text(v.notiz, NOTIZ_MAX);
    const tags = (Array.isArray(v.tags) ? v.tags : v.tags ? String(v.tags).split(",") : [])
      .map((t) => String(t).trim().replace(/^#/, "").slice(0, 30))
      .filter(Boolean);
    for (const t of tags) if (!f.tags.some((x) => x.toLowerCase() === t.toLowerCase()) && f.tags.length < 10) f.tags.push(t);
    if (v.kategorie && this._kat(v.kategorie)) f.kategorie = v.kategorie;
    if (Array.isArray(v.fuer)) {
      const personen = new Set(this._personen());
      f.fuer = v.fuer.filter((p) => personen.has(p) || String(p).startsWith("extern:"));
    }
    if (v.quelle) f.quelle = text(v.quelle, 80);
    // Frist bzw. Termin aus der anderen Karte (z. B. Kündigungsfrist) – vergangene Daten bleiben leer
    const tag = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || "")) && parseDat(x) && String(x) >= heuteStr() ? String(x) : "");
    if (tag(v.frist)) {
      f.frist_modus = "datum";
      f.frist = tag(v.frist);
    }
    if (tag(v.geplant)) {
      f.geplant = tag(v.geplant);
      if (/^\d{2}:\d{2}$/.test(String(v.zeit || ""))) f.zeit = String(v.zeit);
    }
    // Woher die Aufgabe kommt: Die andere Karte zeigt damit auf jedem Gerät „Als Aufgabe angelegt“ (Dienst verweise)
    if (/^[A-Za-z0-9_.:|/@#+-]{1,120}$/.test(String(v.verweis || ""))) f.verweis = String(v.verweis);
  }

  /* Schnittstelle für andere Karten: Formular „Neue Aufgabe“ vorausgefüllt über der aktuellen Seite öffnen, ohne die
   * Seite zu wechseln. Gespeichert wird wie mit „Neu“ in der Karte; danach bietet ein Hinweis „Öffnen“ an (springt zur
   * Aufgabe auf der Seite mit der Karte).
   *   const K = customElements.get("familienaufgaben-karte");
   *   if (K && K.neueAufgabe) {
   *     const r = await K.neueAufgabe(hass, { titel, notiz, tags: ["Versicherungen"], quelle: "peBs Versicherungen" });
   *   }
   * Optional: frist bzw. geplant (JJJJ-MM-TT) setzen Frist bzw. Termin vor; verweis (fester Schlüssel des Eintrags in
   * der anderen Karte) wird an der Aufgabe gespeichert – der Dienst verweise nennt dann zu jedem Verweis die Aufgabe
   * (id, titel, status, link), so zeigt die andere Karte „Als Aufgabe angelegt“ auf jedem Gerät.
   * r = { id, titel, link } nach dem Speichern, null beim Abbrechen. Wirft einen Fehler, wenn die Aufgaben nicht
   * geladen werden können. */
  static neueAufgabe(hass, vorlage) {
    const helfer = document.createElement("familienaufgaben-karte");
    return helfer._alsVorlageOeffnen(hass, vorlage || {});
  }

  async _alsVorlageOeffnen(hass, vorlage) {
    this._helfer = true; // keine eigene Liste – nur Formular und Hinweis, danach räumt sich die Ebene selbst weg
    this.setConfig({});
    this._hass = hass;
    const ort = window.location.href;
    await this._laden();
    if (!this._daten) throw new Error(this._fehler || "Die Aufgaben konnten nicht geladen werden.");
    if (window.location.href !== ort) return null; // inzwischen auf eine andere Seite gewechselt
    // Filter der Liste (Person, Kategorie, Tag) sind hier keine Vorgabe
    this._ui = Object.assign({}, this._ui, { person: "alle", kategorie: "", tag: "" });
    return new Promise((fertig) => {
      this._helferFertig = fertig;
      this._helferErgebnis = null;
      // Seite gewechselt (auch Zurück-Taste): Formular schließen
      this._helferWeg = () => this._dlgSchliessen();
      window.addEventListener("location-changed", this._helferWeg);
      window.addEventListener("popstate", this._helferWeg);
      this._formOeffnen(null, vorlage);
    });
  }

  _helferEnde() {
    if (this._helferWeg) {
      window.removeEventListener("location-changed", this._helferWeg);
      window.removeEventListener("popstate", this._helferWeg);
      this._helferWeg = null;
    }
    const fertig = this._helferFertig;
    this._helferFertig = null;
    if (fertig) fertig(this._helferErgebnis || null);
    // Ebene entfernen, wenn der Hinweis „Aufgabe angelegt · Öffnen“ wieder weg ist
    clearTimeout(this._helferTimer);
    this._helferTimer = setTimeout(() => {
      if (this._dlg || !this._host) return;
      this._host.remove();
      this._host = null;
    }, this._helferErgebnis ? 8000 : 0);
  }

  // Link zur Aufgabe auf der Seite mit der Karte (Rückfall, falls die Integration ihn nicht mitschickt)
  _aufgabeLink(id) {
    const st = this._hass && this._hass.states[(this._config && this._config.entity) || "sensor.familienaufgaben"];
    const basis = (st && st.attributes.link) || "/familienaufgaben";
    return `${basis}${basis.includes("?") ? "&" : "?"}aufgabe=${encodeURIComponent(id)}`;
  }

  _pickerHtml(feld) {
    const auswahl = this._form[feld];
    const ext = new Set((this._einst().externe || []).map((n) => `extern:${n}`));
    for (const x of [...this._form.fuer, ...this._form.macher, ...(this._form.melden_an || [])]) if (x.startsWith("extern:")) ext.add(x);
    const ids = [...this._personen(), ...[...ext].sort((a, b) => a.localeCompare(b, "de"))];
    const chips = ids
      .map((id) => {
        const an = auswahl.includes(id);
        return `<button type="button" class="pchip ${an ? "an" : ""}" data-d="person" data-feld="${feld}" data-id="${esc(id)}">${this._avatar(id, 24)}<span>${esc(this._pname(id))}</span>${an ? '<ha-icon icon="mdi:check"></ha-icon>' : ""}</button>`;
      })
      .join("");
    const neu =
      this._form.externFeld === feld
        ? `<span class="neu-extern"><input type="text" data-f="externName" value="${esc(this._form.externName)}" placeholder="Name, z. B. Oma" maxlength="40"><button type="button" class="klein" data-d="extern-ok">Dazu</button></span>`
        : `<button type="button" class="pchip plus" data-d="extern-neu" data-feld="${feld}"><ha-icon icon="mdi:account-plus-outline"></ha-icon><span>Andere …</span></button>`;
    return `<div class="pchips">${chips}${neu}</div>`;
  }

  _schnelltageHtml(feld) {
    const heute = heuteStr();
    const t = [
      ["Heute", heute],
      ["Morgen", plusTage(heute, 1)],
      ["Sa", naechsterWochentag(heute, 5)],
      ["So", naechsterWochentag(heute, 6)],
      ["Mo", naechsterWochentag(plusTage(heute, 1), 0)],
      ["+1 Woche", plusTage(heute, 7)],
    ];
    return `<div class="schnelltage">${t.map(([n, d]) => `<button type="button" data-d="tag" data-feld="${feld}" data-w="${d}">${n}</button>`).join("")}${
      (feld === "geplant" ? this._form && this._form.geplant : this._plan && this._plan.geplant) ? `<button type="button" data-d="tag" data-feld="${feld}" data-w="">✕ kein Termin</button>` : ""
    }</div>`;
  }

  _fristVorschauText() {
    const f = this._form;
    const heute = heuteStr();
    const n = parseInt(f.frist_n, 10);
    if (!(n >= 1 && n <= 365)) return "Bitte 1 bis 365";
    if (f.id && f.frist_rel_alt === `${n}:${f.frist_einheit}` && f.frist_alt) return `→ spätestens ${fmtTag(f.frist_alt, heute, true)}`;
    return `→ spätestens ${fmtTag(plusEinheit(heute, n, f.frist_einheit), heute, true)}`;
  }

  _formVorschau() {
    const r = this._ebene();
    const fv = r.querySelector(".vorschau.frist");
    if (fv) fv.textContent = this._fristVorschauText();
    const sv = r.querySelector(".vorschau.serie");
    if (sv) sv.textContent = `↻ ${serieText(this._formSerie())}`;
    this._erVorschauAktualisieren();
  }

  _formSerie() {
    const f = this._form;
    return {
      einheit: f.serie_einheit,
      n: Math.max(1, Math.min(99, parseInt(f.serie_n, 10) || 1)),
      wochentage: f.serie_einheit === "wochen" ? [...f.serie_wt].sort() : [],
      basis: f.serie_basis,
      ende: f.serie_ende || null,
    };
  }

  _formHtml() {
    const f = this._form;
    const heute = heuteStr();
    const kats = this._einst().kategorien || [];
    const katChips = kats
      .map((k) => {
        const an = f.kategorie === k.id;
        return `<button type="button" class="pchip kat ${an ? "an" : ""}" data-d="kat" data-id="${esc(k.id)}" style="--k:${esc(k.farbe)};--kb:${mitAlpha(k.farbe, 0.16)}"><ha-icon icon="${esc(k.icon)}" style="color:${esc(k.farbe)}"></ha-icon><span>${esc(k.name)}</span></button>`;
      })
      .join("");
    const seg = (feld, werte) =>
      `<div class="seg">${werte.map(([w, n]) => `<button type="button" class="${String(f[feld]) === String(w) ? "an" : ""}" data-d="seg" data-feld="${feld}" data-w="${w}">${n}</button>`).join("")}</div>`;
    const alleTags = new Map();
    for (const a of this._aufgaben()) for (const t of a.tags || []) alleTags.set(t.toLowerCase(), t);
    const serieWahl = f.serie_an ? f.serie_einheit : "nie";
    let fristTeil = "";
    if (f.frist_modus === "datum") fristTeil = `<div class="reihe" style="margin-top:8px"><input type="date" data-f="frist" value="${esc(f.frist)}"></div>`;
    else if (f.frist_modus === "relativ")
      fristTeil = `<div class="reihe" style="margin-top:8px">spätestens in <input type="number" min="1" max="365" data-f="frist_n" value="${esc(f.frist_n)}">
        <select data-f="frist_einheit">${["tage", "wochen", "monate"].map((e) => `<option value="${e}" ${f.frist_einheit === e ? "selected" : ""}>${EINHEIT[e][2]}</option>`).join("")}</select></div>
        <div class="vorschau frist">${esc(this._fristVorschauText())}</div>`;
    let serieTeil = "";
    if (f.serie_an) {
      serieTeil = `<div class="reihe" style="margin-top:8px">alle <input type="number" min="1" max="99" data-f="serie_n" value="${esc(f.serie_n)}">
          <select data-f="serie_einheit" data-neu="1">${["tage", "wochen", "monate", "jahre"].map((e) => `<option value="${e}" ${f.serie_einheit === e ? "selected" : ""}>${EINHEIT[e][1]}</option>`).join("")}</select></div>
        ${f.serie_einheit === "wochen" ? `<div class="wtage">${WT.map((t, i) => `<button type="button" class="${f.serie_wt.includes(i) ? "an" : ""}" data-d="wt" data-w="${i}">${t}</button>`).join("")}</div>
          <div class="hilfe">Ohne Auswahl: im Abstand ab dem Termin.</div>` : ""}
        <div class="reihe" style="margin-top:10px">Nächster Termin ${seg("serie_basis", [["plan", "nach Plan"], ["erledigung", "ab Erledigung"]])}</div>
        <div class="reihe" style="margin-top:10px">Endet am <input type="date" data-f="serie_ende" value="${esc(f.serie_ende)}"><span class="hilfe" style="margin:0">(optional)</span></div>
        <div class="vorschau serie">↻ ${esc(serieText(this._formSerie()))}</div>`;
    }
    const zeilen = Math.min(14, Math.max(3, String(f.notiz || "").split("\n").reduce((n, z) => n + 1 + Math.floor(z.length / 70), 0)));
    const inhalt = `
      ${f.quelle ? `<div class="hilfe vorlage"><ha-icon icon="mdi:import"></ha-icon>Vorausgefüllt aus „${esc(f.quelle)}“ – ergänzen und speichern.</div>` : ""}
      <div class="feld" style="margin-top:4px">
        <div class="lab">Was ist zu tun?</div>
        <input class="gross" type="text" data-f="titel" value="${esc(f.titel)}" placeholder="z. B. Staubsaugen, TÜV Astra, Serie schauen" maxlength="120" autofocus>
      </div>
      <div class="feld"><div class="lab">Kategorie</div><div class="pchips">${katChips}</div></div>
      <div class="feld"><div class="lab">Vorgesehen für <span class="opt">(mehrere möglich, leer = für alle offen)</span></div>${this._pickerHtml("fuer")}</div>
      <div class="feld"><div class="lab">Wird erledigt von <span class="opt">(wer übernimmt – mehrere möglich)</span></div>${this._pickerHtml("macher")}</div>
      <div class="feld"><div class="lab">Geplanter Termin <span class="opt">(Tag, Uhrzeit optional)</span></div>
        <div class="reihe"><input type="date" data-f="geplant" value="${esc(f.geplant)}" data-neu="1"><input type="time" data-f="zeit" value="${esc(f.zeit)}" ${f.geplant ? "" : "disabled"}></div>
        ${this._schnelltageHtml("geplant")}
      </div>
      <div class="feld"><div class="lab">Spätestens</div>
        ${seg("frist_modus", [["keine", "Keine Frist"], ["datum", "Bis Datum"], ["relativ", "In … Tagen/Wochen"]])}
        ${fristTeil}
      </div>
      <div class="feld"><div class="lab">Erinnerungen <span class="opt">(vor dem Termin – ohne Termin vor der Frist)</span></div>
        ${this._erEditorHtml(f.erinnerungen, "er", true)}
        <div class="er-info">${this._erInfoHtml()}</div>
      </div>
      <div class="feld"><div class="lab">Benachrichtigen <span class="opt">(mehrere möglich)</span></div>
        ${this._pickerHtml("melden_an")}
        ${f.melden_an.length ? `<div class="reihe" style="margin-top:8px">wenn <div class="seg">${MELDEN_BEI
          .map(([w, n]) => `<button type="button" class="${f.melden_bei.includes(w) ? "an" : ""}" data-d="melden-bei" data-w="${w}" aria-pressed="${f.melden_bei.includes(w)}">${n}</button>`)
          .join("")}</div></div>
        <div class="hilfe">Bekommt eine Nachricht aufs Handy (Externe per WhatsApp oder E-Mail, wenn in den Einstellungen hinterlegt) – nur bei Änderungen durch andere. Termin/Frist umfasst auch das Überspringen, Details sind Bezeichnung, Notiz, Kategorie, Tags, Wiederholung, Erinnerungen, „Vorgesehen für“ und Status.</div>` : ""}
      </div>
      <div class="feld"><div class="lab">Wiederholen</div>
        <div class="seg">${[["nie", "Nie"], ["tage", "Täglich"], ["wochen", "Wöchentlich"], ["monate", "Monatlich"], ["jahre", "Jährlich"]]
          .map(([w, n]) => `<button type="button" class="${serieWahl === w ? "an" : ""}" data-d="serie" data-w="${w}">${n}</button>`)
          .join("")}</div>
        ${serieTeil}
      </div>
      <div class="feld"><div class="lab">Tags <span class="opt">(z. B. TÜV, Wohnzimmer)</span></div>
        <div class="tagchips">${f.tags.map((t, i) => `<span class="tagchip">#${esc(t)}<button type="button" data-d="tag-weg" data-i="${i}" title="Entfernen"><ha-icon icon="mdi:close"></ha-icon></button></span>`).join("")}</div>
        <div class="reihe"><input type="text" list="fa-tags" data-f="tagEingabe" value="${esc(f.tagEingabe)}" placeholder="Tag eingeben" maxlength="30" style="flex:1;min-width:140px">
          <button type="button" class="sekundaer" data-d="tag-dazu"><ha-icon icon="mdi:plus"></ha-icon>Dazu</button></div>
        <datalist id="fa-tags">${[...alleTags.values()].map((t) => `<option value="${esc(t)}"></option>`).join("")}</datalist>
      </div>
      <div class="feld"><div class="lab">Notiz</div><textarea data-f="notiz" maxlength="${NOTIZ_MAX}" rows="${zeilen}" placeholder="Details, Telefonnummer, Ort …">${esc(f.notiz)}</textarea></div>
      ${f.id ? `<div class="feld"><div class="lab">Status</div>${seg("status", STATUS.map((s) => [s.id, s.name]))}</div>` : ""}`;
    const fuss = `${f.id ? `<button class="sekundaer gefahr" data-d="loeschen"><ha-icon icon="mdi:delete-outline"></ha-icon>Löschen</button>` : ""}
      <span class="platz"></span>
      <button class="sekundaer" data-d="zu">Abbrechen</button>
      <button class="primaer" data-d="speichern"><ha-icon icon="mdi:content-save-outline"></ha-icon>Speichern</button>`;
    return this._dlgRahmen(f.id ? "Aufgabe bearbeiten" : "Neue Aufgabe", inhalt, fuss);
  }

  _tagDazu() {
    const f = this._form;
    const teile = String(f.tagEingabe || "").split(",").map((t) => t.trim().replace(/^#/, "")).filter(Boolean);
    for (const t of teile) if (!f.tags.some((x) => x.toLowerCase() === t.toLowerCase()) && f.tags.length < 10) f.tags.push(t.slice(0, 30));
    f.tagEingabe = "";
    this._dlgZeichnen();
    const el = this._ebene().querySelector('[data-f="tagEingabe"]');
    if (el) el.focus();
  }

  _externDazu() {
    const f = this._form;
    const name = String(f.externName || "").trim().replace(/\s+/g, " ").slice(0, 40);
    if (name && f.externFeld) {
      const id = `extern:${name}`;
      const vorhanden = [...this._personen(), ...f.fuer, ...f.macher, ...(f.melden_an || []), ...(this._einst().externe || []).map((n) => `extern:${n}`)]
        .find((x) => this._pname(x).toLowerCase() === name.toLowerCase());
      const wahl = vorhanden || id;
      if (!f[f.externFeld].includes(wahl)) f[f.externFeld].push(wahl);
    }
    f.externName = "";
    f.externFeld = null;
    this._dlgZeichnen();
  }

  _formKlick(el, d) {
    const f = this._form;
    switch (d) {
      case "kat":
        f.kategorie = f.kategorie === el.dataset.id ? "" : el.dataset.id;
        break;
      case "person": {
        const l = f[el.dataset.feld];
        const id = el.dataset.id;
        const i = l.indexOf(id);
        if (i >= 0) l.splice(i, 1);
        else l.push(id);
        break;
      }
      case "extern-neu":
        f.externFeld = el.dataset.feld;
        f.externName = "";
        this._dlgZeichnen();
        setTimeout(() => {
          const x = this._ebene().querySelector('[data-f="externName"]');
          if (x) x.focus();
        }, 0);
        return;
      case "extern-ok":
        this._externDazu();
        return;
      case "melden-bei": {
        const w = el.dataset.w;
        const i = f.melden_bei.indexOf(w);
        if (i >= 0) {
          if (f.melden_bei.length > 1) f.melden_bei.splice(i, 1);
        } else f.melden_bei.push(w);
        break;
      }
      case "tag":
        f.geplant = el.dataset.w;
        if (!f.geplant) f.zeit = "";
        break;
      case "seg":
        f[el.dataset.feld] = el.dataset.w;
        if (el.dataset.feld === "frist_modus" && el.dataset.w === "datum" && !f.frist) f.frist = plusTage(heuteStr(), 7);
        break;
      case "serie": {
        const w = el.dataset.w;
        if (w === "nie") f.serie_an = false;
        else {
          const war = f.serie_an ? f.serie_einheit : null;
          f.serie_an = true;
          f.serie_einheit = w;
          if (war !== w) {
            f.serie_n = 1;
            f.serie_wt = w === "wochen" && f.geplant ? [wochentag(f.geplant)] : [];
          }
        }
        break;
      }
      case "wt": {
        const i = +el.dataset.w;
        const p = f.serie_wt.indexOf(i);
        if (p >= 0) f.serie_wt.splice(p, 1);
        else f.serie_wt.push(i);
        break;
      }
      case "tag-dazu":
        this._tagDazu();
        return;
      case "tag-weg":
        f.tags.splice(+el.dataset.i, 1);
        break;
      case "loeschen": {
        const a = this._finde(f.id);
        this._dlgSchliessen();
        this._loeschenFragen(a);
        return;
      }
      case "speichern":
        // Der Knopf zeigt „Wird gespeichert …“; danach schließt sich der Dialog (Meldung unten) oder er wird rot
        this._spDlg.speichern(el, () => this._formSpeichern());
        return;
      default:
        return;
    }
    this._dlgZeichnen();
  }

  async _formSpeichern() {
    const f = this._form;
    if (f.tagEingabe && f.tagEingabe.trim()) this._tagDazu();
    if (f.externName && f.externName.trim() && f.externFeld) this._externDazu();
    const titel = String(f.titel || "").trim();
    if (!titel) return this._fehlerZeigen("Bitte eintragen, was zu tun ist.");
    if (f.frist_modus === "datum" && !parseDat(f.frist)) return this._fehlerZeigen("Bitte ein Datum bei „Bis Datum“ wählen.");
    const n = parseInt(f.frist_n, 10);
    if (f.frist_modus === "relativ" && !(n >= 1 && n <= 365)) return this._fehlerZeigen("Bei „spätestens in“ bitte eine Zahl von 1 bis 365.");
    if (f.serie_an && !f.geplant && f.frist_modus === "keine")
      return this._fehlerZeigen("Für eine Wiederholung bitte einen Termin oder eine Frist angeben – davon wird weitergezählt.");
    const er = erBereinigt(f.erinnerungen);
    if (er.fehler) return this._fehlerZeigen(er.fehler);
    const p = {
      titel,
      notiz: f.notiz,
      kategorie: f.kategorie || "",
      tags: f.tags,
      fuer: f.fuer,
      macher: f.macher,
      melden_an: f.melden_an,
      melden_bei: f.melden_bei,
      geplant: f.geplant || null,
      zeit: f.geplant ? f.zeit || null : null,
      frist_modus: f.frist_modus,
      serie: f.serie_an ? this._formSerie() : null,
      erinnerungen: er.liste,
    };
    if (f.frist_modus === "datum") p.frist = f.frist;
    if (f.frist_modus === "relativ") p.frist_rel = { n, einheit: f.frist_einheit };
    if (!f.id && f.verweis) p.verweis = f.verweis;
    if (f.id) {
      p.id = f.id;
      p.status = f.status;
    }
    const knopf = this._ebene().querySelector('[data-d="speichern"]');
    if (knopf) knopf.disabled = true;
    try {
      const r = await this._dienst("speichern", { aufgabe: p, akteur: this._ich || undefined });
      if (!r.ok) {
        if (knopf) knopf.disabled = false;
        return this._fehlerZeigen(r.fehler || "Speichern ging nicht.");
      }
      this._lokalErsetzen(r.aufgabe);
      if (r.folge) this._lokalErsetzen(r.folge);
      const link = r.link || this._aufgabeLink(r.aufgabe.id);
      if (this._helfer) this._helferErgebnis = { id: r.aufgabe.id, titel: r.aufgabe.titel, link };
      this._dlgSchliessen();
      if (!f.id) this._auf.delete(r.aufgabe.id);
      this._zeichnen();
      if (this._helfer) this._toast(`Aufgabe angelegt.${this._anText(r)}`, "Öffnen", () => navigieren(link));
      else this._toast(`${f.id ? "Gespeichert." : "Aufgabe angelegt."}${this._anText(r)}`);
      if (r.warnung) this._toast(r.warnung);
      return true;
    } catch (e) {
      if (knopf) knopf.disabled = false;
      return this._fehlerZeigen(`Fehler: ${(e && (e.message || e.code)) || e}`);
    }
  }

  // ---------------------------------------------------------------- Erinnerungen
  _erListe(p) {
    if (p === "er") return this._form ? this._form.erinnerungen : null;
    if (p === "ers") return this._ef ? this._ef.erinnerungen_standard : null;
    return null;
  }

  _erEditorHtml(liste, p, vorschau) {
    const zeilen = (liste || [])
      .map((r, i) => {
        const tagesart = ER_TAGESART.includes(r.einheit);
        const opts = Object.keys(ER_EINHEIT).map((e) => `<option value="${e}" ${r.einheit === e ? "selected" : ""}>${ER_EINHEIT[e][1]}</option>`).join("");
        const kan = ER_KANAL.map((k) => {
          const an = r.kanaele.includes(k.id);
          return `<button type="button" class="kchip ${an ? "an" : ""}" data-d="er-kanal" data-p="${p}" data-i="${i}" data-w="${k.id}" aria-pressed="${an}"><ha-icon icon="${k.icon}"></ha-icon><span>${k.name}</span></button>`;
        }).join("");
        return `<div class="erinn">
          <div class="reihe">
            <ha-icon class="er-glocke" icon="mdi:bell-outline"></ha-icon>
            <input type="number" min="0" max="999" inputmode="numeric" data-f="${p}:${i}:n" value="${esc(r.n)}" aria-label="Wie viele">
            <select data-f="${p}:${i}:einheit" aria-label="Einheit">${opts}</select>
            <span>vorher</span>
            ${tagesart ? `<span>um</span><input type="time" data-f="${p}:${i}:uhrzeit" value="${esc(r.uhrzeit || "")}" title="Leer = Uhrzeit des Termins" aria-label="Uhrzeit">` : ""}
            <span class="platz"></span>
            <button type="button" class="icon-btn" data-d="er-weg" data-p="${p}" data-i="${i}" title="Erinnerung entfernen" aria-label="Erinnerung entfernen"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
          </div>
          <div class="kchips">${kan}</div>
          ${vorschau ? `<div class="er-vorschau" data-erv="${i}">${esc(this._erVorschauText(r))}</div>` : ""}
        </div>`;
      })
      .join("");
    const vorlagen = ER_VORLAGEN.map(([n, e]) => `<button type="button" data-d="er-dazu" data-p="${p}" data-w="${n}:${e}">+ ${n} ${n === 1 ? ER_EINHEIT[e][0] : ER_EINHEIT[e][1]}</button>`).join("");
    return `<div class="erinn-liste">${zeilen || '<div class="hilfe" style="margin:0 0 2px">Noch keine Erinnerung.</div>'}</div>
      <div class="schnelltage">${vorlagen}<button type="button" data-d="er-dazu" data-p="${p}" data-w="">+ Eigene</button></div>`;
  }

  _erFormAufgabe() {
    const f = this._form;
    let frist = null;
    if (f.frist_modus === "datum") frist = f.frist || null;
    else if (f.frist_modus === "relativ") {
      const n = parseInt(f.frist_n, 10);
      if (n >= 1 && n <= 365)
        frist = f.id && f.frist_rel_alt === `${n}:${f.frist_einheit}` && f.frist_alt ? f.frist_alt : plusEinheit(heuteStr(), n, f.frist_einheit);
    }
    return { geplant: f.geplant || null, zeit: f.geplant ? f.zeit || null : null, frist };
  }

  _erVorschauText(r) {
    const t = erZeit(this._erFormAufgabe(), r, this._einst().uhrzeit_ohne_termin || "08:00");
    if (!t) return "→ wirkt, sobald ein Termin oder eine Frist eingetragen ist";
    const heute = heuteStr();
    const alt = this._form.id ? this._finde(this._form.id) : null;
    const g = alt && alt.gesendet ? alt.gesendet[r.id] : null;
    if (g && g.fuer === erSchluessel(t)) return `✓ gesendet ${fmtZeitpunkt(g.am, heute)}`;
    if (t.getTime() < Date.now() - 60000) return `→ ${fmtDatumZeit(t, heute)} – liegt in der Vergangenheit`;
    return `→ ${fmtDatumZeit(t, heute)}`;
  }

  _waBereit() {
    const s = this._hass && this._hass.services;
    return !!(s && s.wa_bridge && s.wa_bridge.send_message);
  }

  _mailBereit(dienst) {
    const s = this._hass && this._hass.services;
    return !!(dienst && s && s.notify && s.notify[dienst]);
  }

  _kanalBereit(p, w, e = this._einst()) {
    const k = (e.kontakte || {})[p] || {};
    if (w === "app") return p.startsWith("person.") && ((e.benachrichtigung || {})[p] || []).length > 0;
    if (w === "whatsapp") return !!k.whatsapp && this._waBereit();
    if (w === "email") return !!k.email && this._mailBereit(e.email_dienst);
    return false;
  }

  _kanalFehltText(p, w, e = this._einst()) {
    const k = (e.kontakte || {})[p] || {};
    if (w === "app") return p.startsWith("person.") ? "kein Handy für die App zugeordnet" : "keine App";
    if (w === "whatsapp") return !this._waBereit() ? "WhatsApp-Bridge fehlt" : k.whatsapp ? "WhatsApp geht nicht" : "keine WhatsApp-Nummer";
    if (w === "email") return !this._mailBereit(e.email_dienst) ? "kein E-Mail-Dienst eingerichtet" : "keine E-Mail-Adresse";
    return w;
  }

  _erInfoHtml() {
    const f = this._form;
    const liste = (f && f.erinnerungen) || [];
    if (!liste.length) return "";
    let an = f.macher.length ? f.macher : f.fuer;
    let zusatz = "";
    if (!an.length) {
      const ersteller = f.id ? (this._finde(f.id) || {}).erstellt_von : this._ich;
      an = ersteller ? [ersteller] : [];
      zusatz = " (noch niemand eingeteilt – deshalb an den Ersteller)";
    }
    if (!an.length) return '<div class="hilfe warn"><ha-icon icon="mdi:alert-outline"></ha-icon>Geht an niemanden – bitte festlegen, wer es erledigt.</div>';
    const wege = [...new Set(liste.flatMap((r) => r.kanaele))];
    const probleme = [];
    for (const p of an) {
      const fehlt = wege.filter((w) => !this._kanalBereit(p, w));
      if (!fehlt.length) continue;
      const ersatz = !fehlt.includes("app") && this._kanalBereit(p, "app");
      probleme.push(`${this._pname(p)}: ${fehlt.map((w) => this._kanalFehltText(p, w)).join(", ")}${ersatz ? " – kommt dann per App" : ""}`);
    }
    return `<div class="hilfe">Geht an ${esc(this._pnamen(an))}${esc(zusatz)}</div>${probleme
      .map((t) => `<div class="hilfe warn"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${esc(t)}</span></div>`)
      .join("")}`;
  }

  _erVorschauAktualisieren() {
    if (this._dlg !== "aufgabe" || !this._form) return;
    const r = this._ebene();
    (this._form.erinnerungen || []).forEach((x, i) => {
      const el = r.querySelector(`[data-erv="${i}"]`);
      if (el) el.textContent = this._erVorschauText(x);
    });
    const info = r.querySelector(".er-info");
    if (info) info.innerHTML = this._erInfoHtml();
  }

  _erKlick(el, d) {
    const p = el.dataset.p;
    const liste = this._erListe(p);
    if (!liste) return;
    const i = +el.dataset.i;
    let fokus = null;
    if (d === "er-dazu") {
      const [n, e] = (el.dataset.w || "1:tage").split(":");
      const vorher = liste[liste.length - 1];
      liste.push({ id: erId(), n: parseInt(n, 10) || 1, einheit: ER_EINHEIT[e] ? e : "tage", uhrzeit: "", kanaele: vorher ? [...vorher.kanaele] : ["app"] });
      if (!el.dataset.w) fokus = `[data-f="${p}:${liste.length - 1}:n"]`;
    } else if (d === "er-weg") {
      liste.splice(i, 1);
    } else if (d === "er-kanal") {
      const r = liste[i];
      if (!r) return;
      const w = el.dataset.w;
      const k = r.kanaele.indexOf(w);
      if (k >= 0) {
        if (r.kanaele.length === 1) {
          this._toast("Mindestens ein Weg muss gewählt bleiben.");
          return;
        }
        r.kanaele.splice(k, 1);
      } else r.kanaele.push(w);
      r.kanaele.sort((x, y) => ER_KANAL.findIndex((q) => q.id === x) - ER_KANAL.findIndex((q) => q.id === y));
    } else return;
    this._dlgZeichnen();
    if (fokus)
      setTimeout(() => {
        const x = this._ebene().querySelector(fokus);
        if (x) {
          x.focus();
          x.select();
        }
      }, 0);
  }

  _feldSetzen(f, wert) {
    let m = /^(ers?):(\d+):(n|einheit|uhrzeit)$/.exec(f);
    if (m) {
      const liste = this._erListe(m[1]);
      const r = liste && liste[+m[2]];
      if (r) r[m[3]] = wert;
      return true;
    }
    m = /^kontakt:(\d+):(whatsapp|email)$/.exec(f);
    if (m) {
      const e = this._ef;
      const id = e && (e._kontaktIds || [])[+m[1]];
      if (id) {
        const k = e.kontakte[id] || (e.kontakte[id] = { whatsapp: "", email: "" });
        k[m[2]] = wert;
      }
      return true;
    }
    return false;
  }

  async _kontaktTest(i, el) {
    const e = this._ef;
    const id = (e._kontaktIds || [])[i];
    if (!id) return;
    const k = e.kontakte[id] || {};
    el.disabled = true;
    try {
      const r = await this._dienst("test", { person: id, whatsapp: k.whatsapp || "", email: k.email || "", email_dienst: e.email_dienst || "" });
      if (!r.ok) this._toast(r.fehler || "Der Test ging nicht.");
      else {
        const t = Object.entries(r.ergebnis || {})
          .map(([w, s]) => `${(ER_KANAL_MAP[w] || { name: w }).name} ${s === "ok" ? "✓" : `– ${s}`}`)
          .join(" · ");
        this._toast(`Test an ${this._pname(id)}: ${t}`);
      }
    } catch (err) {
      this._toast(`Fehler: ${(err && (err.message || err.code)) || err}`);
    }
    el.disabled = false;
  }

  // ---------------------------------------------------------------- Termin planen
  _planOeffnen(a) {
    if (!a) return;
    const ich = this._ich;
    this._plan = {
      id: a.id,
      titel: a.titel,
      geplant: a.geplant || "",
      zeit: a.zeit || "",
      macher: a.macher && a.macher.length ? [...a.macher] : ich ? [ich] : [],
      serie: !!a.serie,
      hatte: !!a.geplant,
    };
    this._dlgOeffnen("plan");
  }

  _planHtml() {
    const p = this._plan;
    const ext = new Set((this._einst().externe || []).map((n) => `extern:${n}`));
    for (const x of p.macher) if (x.startsWith("extern:")) ext.add(x);
    const ids = [...this._personen(), ...[...ext].sort()];
    const chips = ids
      .map((id) => {
        const an = p.macher.includes(id);
        return `<button type="button" class="pchip ${an ? "an" : ""}" data-d="person" data-id="${esc(id)}">${this._avatar(id, 24)}<span>${esc(this._pname(id))}</span>${an ? '<ha-icon icon="mdi:check"></ha-icon>' : ""}</button>`;
      })
      .join("");
    const inhalt = `
      <div style="font-weight:500;margin-top:4px">${esc(p.titel)}</div>
      <div class="feld"><div class="lab">Tag</div>
        <div class="reihe"><input type="date" data-f="geplant" value="${esc(p.geplant)}" data-neu="1"><input type="time" data-f="zeit" value="${esc(p.zeit)}" ${p.geplant ? "" : "disabled"}></div>
        ${this._schnelltageHtml("plan")}
        ${p.serie ? `<div class="hilfe">Gilt für diesen Termin der Serie.</div>` : ""}
      </div>
      <div class="feld"><div class="lab">Wer macht es?</div><div class="pchips">${chips}</div></div>`;
    const fuss = `<span class="platz"></span><button class="sekundaer" data-d="zu">Abbrechen</button>
      <button class="primaer" data-d="speichern"><ha-icon icon="mdi:calendar-check"></ha-icon>Speichern</button>`;
    return this._dlgRahmen(p.hatte ? "Termin ändern" : "Termin planen", inhalt, fuss);
  }

  async _planKlick(el, d) {
    const p = this._plan;
    if (d === "tag") {
      p.geplant = el.dataset.w;
      if (!p.geplant) p.zeit = "";
      this._dlgZeichnen();
      return;
    }
    if (d === "person") {
      const i = p.macher.indexOf(el.dataset.id);
      if (i >= 0) p.macher.splice(i, 1);
      else p.macher.push(el.dataset.id);
      this._dlgZeichnen();
      return;
    }
    if (d === "speichern") {
      await this._spDlg.speichern(el, async () => {
        el.disabled = true;
        const r = await this._aktion(p.id, "planen", { geplant: p.geplant || "", zeit: p.geplant ? p.zeit || "" : "", macher: p.macher });
        if (r) {
          this._dlgSchliessen();
          this._toast(`${p.geplant ? `Termin: ${fmtTag(p.geplant, heuteStr())}${p.geplant && p.zeit ? ` ${p.zeit}` : ""}` : "Termin entfernt."}${this._anText(r)}`);
          return true;
        }
        el.disabled = false;
        return false;
      });
    }
  }

  // ---------------------------------------------------------------- Löschen
  _loeschenFragen(a) {
    if (!a) return;
    this._loeschA = a;
    this._dlgOeffnen("loeschen");
  }

  _loeschenHtml() {
    const a = this._loeschA;
    const inhalt = `<p style="margin:8px 0 0">„${esc(a.titel)}“ wirklich löschen?</p>
      ${a.serie && a.status !== "erledigt" ? `<p class="hilfe">Das ist eine wiederkehrende Aufgabe – die Serie endet damit.</p>` : ""}
      <p class="hilfe">Gelöschte Aufgaben lassen sich unter Einstellungen → Papierkorb wiederherstellen.</p>`;
    const fuss = `<span class="platz"></span><button class="sekundaer" data-d="zu">Abbrechen</button>
      <button class="primaer" data-d="ja" style="background:var(--error-color,#db4437)"><ha-icon icon="mdi:delete-outline"></ha-icon>Löschen</button>`;
    return this._dlgRahmen("Aufgabe löschen", inhalt, fuss);
  }

  async _loeschenKlick(el, d) {
    if (d !== "ja") return;
    const a = this._loeschA;
    el.disabled = true;
    try {
      const r = await this._dienst("loeschen", { aufgabe_id: a.id, akteur: this._ich || undefined });
      this._dlgSchliessen();
      if (!r.ok && r.fehler) {
        this._toast(r.fehler);
        return;
      }
      if (this._daten) this._daten.aufgaben = this._daten.aufgaben.filter((x) => x.id !== a.id);
      this._zeichnen();
      this._toast(`„${a.titel}“ gelöscht.${this._anText(r)}`, "Rückgängig", () => this._wiederherstellen(a.id));
    } catch (e) {
      el.disabled = false;
      this._fehlerZeigen(`Fehler: ${(e && (e.message || e.code)) || e}`);
    }
  }

  async _wiederherstellen(id) {
    try {
      const r = await this._dienst("wiederherstellen", { aufgabe_id: id, akteur: this._ich || undefined });
      if (!r.ok) {
        this._toast(r.fehler || "Wiederherstellen ging nicht.");
        return false;
      }
      this._lokalErsetzen(r.aufgabe);
      this._zeichnen();
      this._toast("Wiederhergestellt.");
      return true;
    } catch (e) {
      this._toast(`Fehler: ${(e && (e.message || e.code)) || e}`);
      return false;
    }
  }

  // ---------------------------------------------------------------- Wer bin ich
  _ichOeffnen() {
    this._dlgOeffnen("ich");
  }

  _ichHtml() {
    const ich = this._ich;
    const knoepfe = this._personen()
      .map((p) => `<button type="button" class="pchip ${p === ich ? "an" : ""}" data-d="wahl" data-id="${esc(p)}">${this._avatar(p, 26)}<span>${esc(this._pname(p))}</span></button>`)
      .join("");
    const inhalt = `<p style="margin:6px 0 10px">Wer benutzt gerade dieses Gerät? Danach richten sich „Übernehmen“, „Meine“ und wer benachrichtigt wird.</p>
      <div class="pchips">${knoepfe}</div>
      ${this._ui.ich ? `<p class="hilfe" style="margin-top:12px"><button type="button" class="sekundaer" data-d="auto"><ha-icon icon="mdi:account-sync-outline"></ha-icon>Automatisch nach Benutzerkonto</button></p>` : ""}`;
    return this._dlgRahmen("Wer bist du?", inhalt, `<span class="platz"></span><button class="sekundaer" data-d="zu">Schließen</button>`);
  }

  async _ichKlick(el, d) {
    if (d === "wahl") {
      await this._ichSetzen(el.dataset.id);
      this._dlgSchliessen();
    } else if (d === "auto") {
      this._ui.ich = "";
      this._uiSpeichern();
      this._dlgSchliessen();
      this._zeichnen();
    }
  }

  async _ichSetzen(p) {
    this._ui.ich = p;
    this._uiSpeichern();
    this._zeichnen();
    const st = this._hass.states[p];
    const verknuepft = st && st.attributes.user_id === (this._hass.user && this._hass.user.id);
    if (!verknuepft) {
      try {
        await this._dienst("ich_bin", { person: p });
      } catch (e) {
        /* nur Komfort */
      }
    }
  }

  // ---------------------------------------------------------------- Einstellungen
  _einstOeffnen() {
    const e = JSON.parse(JSON.stringify(this._einst()));
    this._ef = {
      kategorien: e.kategorien || [],
      externe: e.externe || [],
      benachrichtigung: e.benachrichtigung || {},
      ersteller_melden: e.ersteller_melden !== false,
      zugewiesene_melden: e.zugewiesene_melden !== false,
      beteiligte_melden: e.beteiligte_melden !== false,
      erinnerung: !!e.erinnerung,
      erinnerung_zeit: e.erinnerung_zeit || "08:00",
      erledigte_behalten_tage: e.erledigte_behalten_tage || 90,
      kontakte: e.kontakte || {},
      erinnerungen_standard: erKopie(e.erinnerungen_standard),
      uhrzeit_ohne_termin: e.uhrzeit_ohne_termin || "08:00",
      email_dienst: e.email_dienst || "",
      ansicht_bereich: this._ui.ansicht ? "geraet" : "alle",
      ansicht_alle: ansichtSauber(e.ansicht),
      ansicht_geraet: ansichtSauber(this._ui.ansicht || e.ansicht),
      neuExtern: "",
      iconOffen: null,
    };
    this._dlgOeffnen("einst");
  }

  _efAnsicht() {
    const e = this._ef;
    return e.ansicht_bereich === "geraet" ? e.ansicht_geraet : e.ansicht_alle;
  }

  _ansichtEinstHtml() {
    const e = this._ef;
    const av = this._efAnsicht();
    const seg = (d, wert, opts) =>
      `<div class="seg">${opts.map(([w, n]) => `<button type="button" class="${wert === w ? "an" : ""}" data-d="${d}" data-w="${w}" aria-pressed="${wert === w}">${n}</button>`).join("")}</div>`;
    const letzte = av.reihenfolge.length - 1;
    const reihen = av.reihenfolge
      .map((id, i) => {
        const s = STATUS_MAP[id];
        return `<div class="stzeile" style="--s:${s.farbe}">
          <div class="st-oben">
            <span class="st-nr">${i + 1}.</span>
            <span class="st-name"><ha-icon icon="${s.icon}"></ha-icon>${s.name}</span>
            <button type="button" class="icon-btn" data-d="st-hoch" data-i="${i}" ${i === 0 ? "disabled" : ""} title="Nach oben" aria-label="${s.name} nach oben"><ha-icon icon="mdi:arrow-up"></ha-icon></button>
            <button type="button" class="icon-btn" data-d="st-runter" data-i="${i}" ${i === letzte ? "disabled" : ""} title="Nach unten" aria-label="${s.name} nach unten"><ha-icon icon="mdi:arrow-down"></ha-icon></button>
          </div>
          <div class="st-unten">
            <label class="st-wahl"><input type="checkbox" data-f="ansicht_zu:${id}" ${av.zu.includes(id) ? "checked" : ""}>zugeklappt</label>
            ${id !== "erledigt" ? `<label class="st-wahl"><input type="checkbox" data-f="ansicht_termin:${id}" ${av.termin.includes(id) ? "checked" : ""}>nach Termin unterteilen</label>` : ""}
          </div>
        </div>`;
      })
      .join("");
    return `<div class="abschnitt"><h3>Ansicht</h3>
        <div class="hilfe" style="margin:0 0 4px">So sieht die Liste beim Öffnen aus. Über der Liste lässt sich jederzeit umschalten und alles auf- oder zuklappen.</div>
        <div class="feldzeile"><span class="fz-l">Gilt für</span>${seg("ans-bereich", e.ansicht_bereich, [["alle", "Alle Geräte"], ["geraet", "Nur dieses Gerät"]])}</div>
        <div class="feldzeile"><span class="fz-l">Darstellung</span>${seg("ans-kompakt", av.kompakt ? "1" : "0", [["0", "Detailliert"], ["1", "Kompakt (1 Zeile)"]])}</div>
        <div class="lab2">Reihenfolge der Status – der erste steht ganz oben (bei „Gruppieren: Status“)</div>
        <div class="stliste">${reihen}</div>
        <label class="schalter" style="margin-top:10px"><input type="checkbox" data-f="ansicht_leer" ${av.leere_tage_ausblenden ? "checked" : ""}>Tage ohne Aufgaben ausblenden</label>
        <div class="hilfe">Zugeklappte Status zeigen nur die Überschrift mit der Anzahl – antippen klappt sie auf. „Nach Termin unterteilen“ ordnet nach dem geplanten Tag: Verpasst, dann die nächsten 14 Tage einzeln (Heute, Morgen, Übermorgen, Sonntag …), danach Später im Monat, Nächsten Monat, Später, Ohne Termin. Tage ohne Aufgaben stehen dort als schmale Zeile „nichts geplant“ – mit „Tage ohne Aufgaben ausblenden“ fallen sie weg (beim Suchen immer).</div>
        ${e.ansicht_bereich === "geraet" ? '<div class="hilfe">Gilt nur auf diesem Gerät. Mit „Alle Geräte“ nutzt es wieder die gemeinsame Einstellung.</div>' : ""}
      </div>`;
  }

  _einstHtml() {
    const e = this._ef;
    const dienste = Object.keys((this._hass.services && this._hass.services.notify) || {})
      .filter((d) => d.startsWith("mobile_app_"))
      .sort();
    const geraete = this._personen()
      .map((p) => {
        const an = e.benachrichtigung[p] || [];
        const extra = an.filter((d) => !dienste.includes(d));
        return `<div class="wer">${this._avatar(p, 22)}${esc(this._pname(p))}</div>
          <div class="liste-g">${[...dienste, ...extra]
            .map((d) => `<label><input type="checkbox" data-f="melden:${esc(p)}:${esc(d)}" ${an.includes(d) ? "checked" : ""}>${esc(d.replace("mobile_app_", ""))}${dienste.includes(d) ? "" : " (fehlt)"}</label>`)
            .join("") || "<span>keine Handys mit Companion-App</span>"}</div>`;
      })
      .join("");
    const kats = e.kategorien
      .map(
        (k, i) => `<div class="katzeile">
          <button type="button" class="kicon" data-d="kat-icon" data-i="${i}" title="Symbol wählen"><ha-icon icon="${esc(k.icon)}" style="color:${esc(k.farbe)}"></ha-icon></button>
          <input type="text" data-f="kat:${i}:name" value="${esc(k.name)}" maxlength="30">
          <input type="color" data-f="kat:${i}:farbe" value="${esc(k.farbe)}">
          <button type="button" class="icon-btn" data-d="kat-weg" data-i="${i}" title="Kategorie entfernen"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
        </div>${e.iconOffen === i ? `<div class="iconraster">${ICONS.map((ic) => `<button type="button" class="${ic === k.icon ? "an" : ""}" data-d="icon-wahl" data-i="${i}" data-w="${ic}"><ha-icon icon="${ic}"></ha-icon></button>`).join("")}
          <input type="text" data-f="kat:${i}:icon" value="${esc(k.icon)}" placeholder="mdi:…"></div>` : ""}`
      )
      .join("");
    const mailDienste = Object.keys((this._hass.services && this._hass.services.notify) || {})
      .filter((d) => !d.startsWith("mobile_app_") && !ER_KEIN_MAIL.includes(d))
      .sort();
    if (e.email_dienst && !mailDienste.includes(e.email_dienst)) mailDienste.push(e.email_dienst);
    const ids = [...this._personen(), ...e.externe.map((n) => `extern:${n}`)];
    e._kontaktIds = ids;
    const kontakte = ids
      .map((id, i) => {
        const k = e.kontakte[id] || {};
        const wa = k.whatsapp && /^\d+$/.test(k.whatsapp) ? `+${k.whatsapp}` : k.whatsapp || "";
        return `<div class="kontakt">
          <div class="wer">${this._avatar(id, 22)}${esc(this._pname(id))}</div>
          <div class="kfelder">
            <input type="tel" data-f="kontakt:${i}:whatsapp" value="${esc(wa)}" placeholder="WhatsApp-Nummer (+49 …)" autocomplete="off">
            <input type="email" data-f="kontakt:${i}:email" value="${esc(k.email || "")}" placeholder="E-Mail-Adresse" autocomplete="off">
            <button type="button" class="sekundaer" data-d="kontakt-test" data-i="${i}" title="Testnachricht über App, WhatsApp und E-Mail"><ha-icon icon="mdi:send-check-outline"></ha-icon>Test</button>
          </div>
        </div>`;
      })
      .join("");
    const papier = ((this._daten && this._daten.papierkorb) || []).slice().reverse();
    const heute = heuteStr();
    const inhalt = `
      <div class="abschnitt"><h3>Dieses Gerät</h3>
        <div class="reihe">Ich bin: <button type="button" class="sekundaer" data-d="ich">${this._ich ? `${this._avatar(this._ich, 22)}${esc(this._pname(this._ich))}` : "auswählen"}</button></div>
      </div>
      ${this._ansichtEinstHtml()}
      <div class="abschnitt"><h3>Benachrichtigungen</h3>
        <label class="schalter"><input type="checkbox" data-f="ersteller_melden" ${e.ersteller_melden ? "checked" : ""}>Ersteller bei Übernahme, Termin, Frist, Status, Überspringen und Löschen</label>
        <label class="schalter"><input type="checkbox" data-f="zugewiesene_melden" ${e.zugewiesene_melden ? "checked" : ""}>Vorgesehene und Eingeteilte bei neuen Aufgaben (mit Knopf „Übernehmen“)</label>
        <label class="schalter"><input type="checkbox" data-f="beteiligte_melden" ${e.beteiligte_melden ? "checked" : ""}>Eingeteilte bei Termin- und Friständerung, Austragen und Löschen</label>
        <div class="hilfe" style="margin:0 0 6px 26px">Ohne Eingeteilte die Vorgesehenen. Immer nur bei Änderungen durch andere – wer selbst ändert, bekommt keine Nachricht. Wer sonst noch Bescheid bekommt, legst du je Aufgabe unter „Benachrichtigen“ fest.</div>
        <label class="schalter"><input type="checkbox" data-f="erinnerung" ${e.erinnerung ? "checked" : ""}>Tägliche Erinnerung an heutige und überfällige Aufgaben</label>
        ${e.erinnerung ? `<div class="reihe" style="margin-left:26px">um <input type="time" data-f="erinnerung_zeit" value="${esc(e.erinnerung_zeit)}"> Uhr</div>` : ""}
        <h4>Erinnerungen vor dem Termin</h4>
        <div class="hilfe" style="margin:0 0 8px">Stellst du bei jeder Aufgabe ein – beliebig viele, jede mit eigenem Weg. Neue Aufgaben bekommen diese Vorgabe:</div>
        ${this._erEditorHtml(e.erinnerungen_standard, "ers", false)}
        <div class="reihe" style="margin-top:10px">Termine ohne Uhrzeit zählen ab <input type="time" data-f="uhrzeit_ohne_termin" value="${esc(e.uhrzeit_ohne_termin)}"> Uhr</div>
        <div class="hilfe">Erinnerungen gehen an die Ausführenden, sonst an die Vorgesehenen, sonst an den Ersteller. Ohne Termin zählt die Frist. Fehlt eine Nummer oder Adresse, kommt die Erinnerung per App.</div>
        <h4>Wege</h4>
        <div class="weg"><ha-icon icon="mdi:cellphone"></ha-icon><div><b>App</b>
          <div class="hilfe" style="margin-top:2px">${esc(this._personen().map((p) => `${this._pname(p)} → ${(e.benachrichtigung[p] || []).map((d) => d.replace("mobile_app_", "")).join(", ") || "–"}`).join(" · "))}</div>
          <details class="geraete-box" ${e.geraeteOffen ? "open" : ""}><summary data-d="geraete-auf">Geräte zuordnen</summary><div class="geraete">${geraete}</div></details></div></div>
        <div class="weg"><ha-icon icon="mdi:whatsapp"></ha-icon><div><b>WhatsApp</b>
          <div class="hilfe" style="margin-top:2px">${this._waBereit() ? "über die WhatsApp-Bridge – Absender ist das dort verbundene WhatsApp-Konto" : "WhatsApp-Bridge nicht gefunden – WhatsApp-Erinnerungen kommen per App"}</div></div></div>
        <div class="weg"><ha-icon icon="mdi:email-outline"></ha-icon><div><b>E-Mail</b> über
          <select data-f="email_dienst"><option value="">– keinen –</option>${mailDienste.map((d) => `<option value="${esc(d)}" ${e.email_dienst === d ? "selected" : ""}>notify.${esc(d)}</option>`).join("")}</select>
          ${mailDienste.length ? "" : '<div class="hilfe">In Home Assistant ist noch kein E-Mail-Versand eingerichtet (z. B. SMTP). Bis dahin kommen E-Mail-Erinnerungen per App.</div>'}</div></div>
        <details class="geraete-box" ${e.kontakteOffen ? "open" : ""}><summary data-d="kontakte-auf">WhatsApp-Nummern und E-Mail-Adressen</summary><div class="kontakte">${kontakte}</div></details>
      </div>
      <div class="abschnitt"><h3>Kategorien</h3>${kats}
        <button type="button" class="sekundaer" data-d="kat-dazu"><ha-icon icon="mdi:plus"></ha-icon>Kategorie</button>
      </div>
      <div class="abschnitt"><h3>Weitere Personen</h3>
        <div class="hilfe" style="margin-top:0">Für Leute ohne Home Assistant, z. B. Oma oder Handwerker.</div>
        <div class="tagchips" style="margin-top:8px">${e.externe.map((n, i) => `<span class="tagchip">${esc(n)}<button type="button" data-d="ext-weg" data-i="${i}" title="Entfernen"><ha-icon icon="mdi:close"></ha-icon></button></span>`).join("") || '<span class="hilfe" style="margin:0">noch keine</span>'}</div>
        <div class="reihe"><input type="text" data-f="neuExtern" value="${esc(e.neuExtern)}" placeholder="Name" maxlength="40"><button type="button" class="sekundaer" data-d="ext-dazu"><ha-icon icon="mdi:plus"></ha-icon>Dazu</button></div>
      </div>
      <div class="abschnitt"><h3>Aufbewahrung</h3>
        <div class="reihe">Erledigte Aufgaben nach <input type="number" min="7" max="3650" data-f="erledigte_behalten_tage" value="${esc(e.erledigte_behalten_tage)}"> Tagen entfernen</div>
      </div>
      <div class="abschnitt"><h3>Papierkorb</h3>
        ${papier.length ? `<div class="reihe" style="margin-bottom:6px"><button type="button" class="sekundaer gefahr" data-d="papier-leeren"><ha-icon icon="mdi:delete-sweep-outline"></ha-icon>Papierkorb leeren</button></div>` : ""}
        ${papier.length ? papier.map((p) => `<div class="papier"><span>${esc(p.titel)} <span class="hilfe">· ${esc(fmtZeitpunkt(p.geloescht, heute))}</span></span><button type="button" class="sekundaer" data-d="zurueck" data-id="${esc(p.id)}"><ha-icon icon="mdi:restore"></ha-icon>Zurück</button></div>`).join("") : '<div class="hilfe" style="margin:0">leer</div>'}
      </div>`;
    const fuss = `<span class="platz"></span><button class="sekundaer" data-d="zu">Abbrechen</button>
      <button class="primaer" data-d="speichern"><ha-icon icon="mdi:content-save-outline"></ha-icon>Speichern</button>`;
    return this._dlgRahmen("Einstellungen", inhalt, fuss);
  }

  async _einstKlick(el, d) {
    const e = this._ef;
    switch (d) {
      case "ich":
        this._dlgSchliessen();
        this._ichOeffnen();
        return;
      case "geraete-auf":
        e.geraeteOffen = !e.geraeteOffen;
        return;
      case "kontakte-auf":
        e.kontakteOffen = !e.kontakteOffen;
        return;
      case "ans-bereich":
        e.ansicht_bereich = el.dataset.w === "geraet" ? "geraet" : "alle";
        break;
      case "ans-kompakt":
        this._efAnsicht().kompakt = el.dataset.w === "1";
        break;
      case "st-hoch":
      case "st-runter": {
        const r = this._efAnsicht().reihenfolge;
        const i = +el.dataset.i;
        const j = d === "st-hoch" ? i - 1 : i + 1;
        if (j < 0 || j >= r.length) return;
        [r[i], r[j]] = [r[j], r[i]];
        break;
      }
      case "kontakt-test":
        await this._kontaktTest(+el.dataset.i, el);
        return;
      case "kat-icon": {
        const i = +el.dataset.i;
        e.iconOffen = e.iconOffen === i ? null : i;
        break;
      }
      case "icon-wahl":
        e.kategorien[+el.dataset.i].icon = el.dataset.w;
        e.iconOffen = null;
        break;
      case "kat-weg":
        e.kategorien.splice(+el.dataset.i, 1);
        e.iconOffen = null;
        break;
      case "kat-dazu":
        e.kategorien.push({ id: "", name: "Neue Kategorie", icon: "mdi:tag-outline", farbe: "#607d8b" });
        e.iconOffen = e.kategorien.length - 1;
        break;
      case "ext-weg":
        e.externe.splice(+el.dataset.i, 1);
        break;
      case "ext-dazu": {
        const n = String(e.neuExtern || "").trim().replace(/\s+/g, " ").slice(0, 40);
        if (n && !e.externe.some((x) => x.toLowerCase() === n.toLowerCase())) e.externe.push(n);
        e.neuExtern = "";
        break;
      }
      case "papier-leeren": {
        el.disabled = true;
        try {
          const r = await this._dienst("papierkorb_leeren", {});
          if (r.ok && this._daten) this._daten.papierkorb = [];
        } catch (err) {
          this._fehlerZeigen(`Fehler: ${(err && (err.message || err.code)) || err}`);
        }
        break;
      }
      case "zurueck": {
        el.disabled = true;
        const ok = await this._wiederherstellen(el.dataset.id);
        if (ok && this._daten) this._daten.papierkorb = (this._daten.papierkorb || []).filter((p) => p.id !== el.dataset.id);
        break;
      }
      case "speichern":
        // Der Knopf zeigt „Wird gespeichert …“; danach schließt sich der Dialog (Meldung unten) oder er wird rot
        await this._spDlg.speichern(el, () => this._einstSpeichern(el, e));
        return;
      default:
        return;
    }
    this._dlgZeichnen();
  }

  // Einstellungen speichern – Ergebnis: true = gespeichert, false = nicht (der Grund steht im Dialog)
  async _einstSpeichern(el, e) {
    if (e.neuExtern && e.neuExtern.trim()) {
      const n = e.neuExtern.trim().slice(0, 40);
      if (!e.externe.some((x) => x.toLowerCase() === n.toLowerCase())) e.externe.push(n);
    }
    const ers = erBereinigt(e.erinnerungen_standard);
    if (ers.fehler) return this._fehlerZeigen(ers.fehler);
    el.disabled = true;
    try {
      const r = await this._dienst("einstellungen", {
        einstellungen: {
          kategorien: e.kategorien.filter((k) => String(k.name || "").trim()),
          externe: e.externe,
          benachrichtigung: e.benachrichtigung,
          ersteller_melden: e.ersteller_melden,
          zugewiesene_melden: e.zugewiesene_melden,
          beteiligte_melden: e.beteiligte_melden,
          erinnerung: e.erinnerung,
          erinnerung_zeit: e.erinnerung_zeit,
          erledigte_behalten_tage: parseInt(e.erledigte_behalten_tage, 10) || 90,
          kontakte: e.kontakte,
          erinnerungen_standard: ers.liste,
          uhrzeit_ohne_termin: e.uhrzeit_ohne_termin || "08:00",
          email_dienst: e.email_dienst || "",
          ...(e.ansicht_bereich === "alle" ? { ansicht: ansichtSauber(e.ansicht_alle) } : {}),
        },
      });
      if (!r.ok) {
        el.disabled = false;
        return this._fehlerZeigen(r.fehler || "Speichern ging nicht.");
      }
      const ansichtVorher = JSON.stringify(this._ansicht());
      if (this._daten) this._daten.einstellungen = r.einstellungen;
      if (e.ansicht_bereich === "geraet") this._ui.ansicht = ansichtSauber(e.ansicht_geraet);
      else delete this._ui.ansicht;
      this._uiSpeichern();
      if (JSON.stringify(this._ansicht()) !== ansichtVorher) this._ansichtAnwenden();
      this._dlgSchliessen();
      this._zeichnen();
      this._toast("Einstellungen gespeichert.");
      return true;
    } catch (err) {
      el.disabled = false;
      return this._fehlerZeigen(`Fehler: ${(err && (err.message || err.code)) || err}`);
    }
  }
}

if (!customElements.get("familienaufgaben-karte")) {
  customElements.define("familienaufgaben-karte", FamilienaufgabenKarte);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "familienaufgaben-karte",
    name: "Familienaufgaben",
    description: "Gemeinsame Aufgaben- und Terminliste der Familie (Integration Familienaufgaben).",
    preview: false,
  });
  console.info(`%c FAMILIENAUFGABEN %c ${FA_VERSION} `, "background:#2b8be6;color:#fff;border-radius:3px 0 0 3px", "background:#555;color:#fff;border-radius:0 3px 3px 0");
}

// ------------------------------------------------------------------ Seitenleiste
// Eigene Seite „Aufgaben“ (von der Integration angemeldet): Kopfzeile mit Menüknopf + Karte.
class FamilienaufgabenPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  set hass(hass) {
    this._hass = hass;
    this._zeichnen();
  }

  get hass() {
    return this._hass;
  }

  set narrow(narrow) {
    this._narrow = narrow;
    this._zeichnen();
  }

  set panel(panel) {
    this._panel = panel;
    this._zeichnen();
  }

  set route(route) {
    this._route = route;
  }

  _zeichnen() {
    if (!this._hass) return;
    if (!this._karte) {
      this.shadowRoot.innerHTML = `
        <style>
          :host { display: block; min-height: 100%; background: var(--primary-background-color); }
          .kopf {
            position: sticky; top: 0; z-index: 2;
            display: flex; align-items: center; gap: 4px;
            height: var(--header-height, 56px); padding: 0 16px 0 4px; box-sizing: border-box;
            background: var(--app-header-background-color, var(--primary-color));
            color: var(--app-header-text-color, var(--text-primary-color, #fff));
            border-bottom: var(--app-header-border-bottom, none);
            padding-top: env(safe-area-inset-top);
          }
          .kopf button {
            display: flex; align-items: center; justify-content: center;
            width: 48px; height: 48px; border: 0; border-radius: 50%;
            background: none; color: inherit; cursor: pointer;
          }
          .kopf button[hidden] { display: none; }
          .titel { font-size: 20px; font-weight: 400; margin-left: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .inhalt { max-width: 1200px; margin: 0 auto; padding: 8px; box-sizing: border-box; }
        </style>
        <div class="kopf">
          <button class="menue" title="Menü" aria-label="Menü"><ha-icon icon="mdi:menu"></ha-icon></button>
          <div class="titel"></div>
        </div>
        <div class="inhalt"></div>`;
      this.shadowRoot.querySelector(".menue").addEventListener("click", () => {
        this.dispatchEvent(new Event("hass-toggle-menu", { bubbles: true, composed: true }));
      });
      const karte = document.createElement("familienaufgaben-karte");
      const cfg = (this._panel && this._panel.config && this._panel.config.karte) || {};
      karte.setConfig(cfg);
      this.shadowRoot.querySelector(".inhalt").appendChild(karte);
      this._karte = karte;
    }
    const menue = this.shadowRoot.querySelector(".menue");
    menue.hidden = !(this._narrow || this._hass.dockedSidebar === "always_hidden");
    const titel = (this._panel && this._panel.title) || "Aufgaben";
    this.shadowRoot.querySelector(".titel").textContent = titel;
    this._karte.hass = this._hass;
  }
}

if (!customElements.get("familienaufgaben-panel")) {
  customElements.define("familienaufgaben-panel", FamilienaufgabenPanel);
}

/* Brücke für den Baustein „Weitergeben“ der anderen peBs-Karten („Als Aufgabe“): Diese Datei ist auf allen Dashboards
 * geladen. Beim Laden der Seite und danach alle 5 Minuten meldet sie, welche Aufgaben sich dieses Gerät gemerkt hat
 * (Speicher „pebs-weitergeben-aufgaben“ im Browser, Schlüssel = Eintrag der anderen Karte), an den Dienst verweise –
 * die Aufgabe übernimmt den Schlüssel als Verweis – und schreibt alle Verweise aus peBs Familienaufgaben zurück in
 * diesen Speicher. So steht „Als Aufgabe angelegt“ auf jedem Gerät, auch in Karten mit älterem Baustein (dort nach dem
 * nächsten Laden der Seite); gelöschte Aufgaben fallen heraus, erledigte heißen „… (erledigt)“. */
(() => {
  if (window.__faWeitergebenBruecke) return;
  window.__faWeitergebenBruecke = true;
  const SPEICHER = "pebs-weitergeben-aufgaben";
  const lesen = () => {
    try {
      const d = JSON.parse(window.localStorage.getItem(SPEICHER) || "{}");
      return d && typeof d === "object" ? d : {};
    } catch (x) {
      return {};
    }
  };
  let laeuft = false;
  const abgleichen = async () => {
    const ha = document.querySelector("home-assistant");
    const hass = ha && ha.hass;
    if (!hass || !hass.connection) return false;
    const dienst = hass.services && hass.services.familienaufgaben && hass.services.familienaufgaben.verweise;
    if (!dienst || laeuft) return true;
    laeuft = true;
    try {
      const melden = {};
      for (const [k, a] of Object.entries(lesen())) if (a && a.id && !a.server && !a.gemeldet) melden[k] = String(a.id);
      const w = await hass.callWS({ type: "call_service", domain: "familienaufgaben", service: "verweise", service_data: { melden }, return_response: true });
      const r = (w && w.response) || {};
      if (!r.ok || !r.verweise) return true;
      const d = lesen(); // inzwischen vielleicht ergänzt
      const unbekannt = new Set(r.unbekannt || []);
      for (const [k, a] of Object.entries(d)) {
        if (!a || typeof a !== "object") continue;
        if (unbekannt.has(k) || (a.server && !r.verweise[k])) delete d[k]; // gelöscht
        else if (melden[k] && !r.verweise[k]) a.gemeldet = true; // Aufgabe hängt schon an einem anderen Eintrag
      }
      for (const [k, a] of Object.entries(r.verweise)) {
        d[k] = Object.assign({}, d[k] || {}, { id: a.id, titel: `${a.titel}${a.status === "erledigt" ? " (erledigt)" : ""}`, link: a.link, zeit: (d[k] && d[k].zeit) || Date.now(), server: true });
      }
      window.localStorage.setItem(SPEICHER, JSON.stringify(d));
    } catch (x) {
      /* nächster Versuch beim nächsten Abgleich */
    } finally {
      laeuft = false;
    }
    return true;
  };
  let versuche = 0;
  const start = async () => {
    if (!(await abgleichen()) && versuche < 30) {
      versuche += 1;
      setTimeout(start, 2000); // Home Assistant ist noch nicht bereit
    }
  };
  setTimeout(start, 1500);
  setInterval(abgleichen, 5 * 60 * 1000);
})();
