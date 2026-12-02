import { useState, useEffect, useMemo } from "react";
import {
  ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, ResponsiveContainer,
  CartesianGrid, ReferenceLine, Legend, LineChart, BarChart, Cell,
} from "recharts";

// ============================================================================
// DATA
// Everything comes from data.json (loaded into D before this runs). scripts/refresh.py rebuilds it every hour from 9:00 to 23:00 IST and on request;
// the notes inside it are written by the scheduled Claude job. Nothing in this file holds data.
// ============================================================================

const SNAPSHOT = D.SNAPSHOT;
const PACE = D.PACE;
const todaySoFar = PACE.todaySoFar || 0;
const monthToNow = PACE.sepToDate + todaySoFar;
const DAILY = D.DAILY;
const POPUP = D.POPUP;
const CLAIMS = D.CLAIMS;
const WEEKLY = D.WEEKLY;
const COHORTS = D.COHORTS;
const QUALITY = D.QUALITY;
const FX = D.FX;
const Q_FUNNEL = D.Q_FUNNEL;
const Q_BT = D.Q_BT;
const Q_VOL = D.Q_VOL;
const TRENDS = D.TRENDS || [];
const GOLD = D.GOLD || null;
const MONTH = D.MONTH || null;
const COMPANY = D.COMPANY || null;
const YDAY = D.YESTERDAY || null;
const FUNNEL = D.FUNNEL || null;
const CPTS = COMPANY ? COMPANY.points || 2 : 1;           // ladder points for a company referral
const REFPTS = COMPANY ? COMPANY.refPoints || {} : {};    // referrer id -> [company signups, onboarded, activated, type of first activated referee]
const CAMPAIGNS = D.CAMPAIGNS || [];
const MS = D.MILESTONE || { label: "Milestone ladder", rungs: [] };
const N = D.notes || {};
const LBL = D.COHORT_LABELS || { now: PACE.monthShort, prev: "" };

const BT = { F: "Freelancer", SP: "Sole prop", C: "Company", LLP: "LLP", PT: "Partnership", HUF: "HUF", "": "" };
const COHORT = { FT: "First-time referrer", RN: "Repeat, never achieved", R1: "Repeat, 1-2 achieved", R3: "Repeat, 3+ achieved" };
const GIFT = { P: "Polaroid", "": "" };
const REFERRERS = (D.REFERRERS_RAW || []).map((r) => {
  const cp = REFPTS[String(r[0])] || [0, 0, 0, null];
  return {
    id: r[0], name: r[1] || "", bt: BT[r[2]] || r[2], onboarded: r[3] || "", activated: r[4] || "",
    signups: r[5], obs: r[6], acts: r[7], gift: GIFT[r[8]] || r[8], cohort: COHORT[r[9]] || r[9],
    csignups: cp[0], cobs: cp[1], cacts: cp[2], firstAch: cp[3], pts: r[7] + cp[2] * (CPTS - 1),
  };
});
const SHOW_NAMES = REFERRERS.some((r) => r.name);
const DETAIL = D.REFERRER_DETAIL || {};
const FX_RATE = D.FX || 95;
const BAND = { "0_10K_USD": "Under $10K", "UNDER_10L_INR": "Under $10K", "10_20K_USD": "$10K to $20K", "20_50K_USD": "$20K to $50K",
  "50_100K_USD": "$50K to $100K", ">100K_USD": "Over $100K", "OVER_10L_INR": "Over $10K", "": "" };
const STATE = { SIGNUP_COMPLETE: "Signed up", ONBOARDING_COMPLETE: "Onboarded", ACHIEVED: "Activated" };
const usd = (inr) => {
  const v = inr / FX_RATE;
  return v >= 1e6 ? "$" + (v / 1e6).toFixed(2) + "M" : v >= 1e3 ? "$" + (v / 1e3).toFixed(1) + "K" : "$" + Math.round(v);
};
const monthsSince = (iso) => {
  if (!iso) return 0;
  const days = (Date.now() - new Date(iso + "T00:00:00+05:30").getTime()) / 864e5;
  return Math.max(1, Math.ceil(days / 30.44));
};
const profile = (name, bt, obd, actd, band, n, vol, firstTx) => ({
  name: name || "", bt: BT[bt] || bt || "", onboarded: obd || "", activated: actd || "", band: BAND[band] || band || "",
  txCount: n || 0, volume: vol || 0, monthly: n ? (vol || 0) / monthsSince(firstTx || actd) : 0, months: n ? monthsSince(firstTx || actd) : 0,
});

const sumBy = (rows, k) => rows.reduce((a, r) => a + r[k], 0);
const HEADLINE = (() => {
  const signups = sumBy(REFERRERS, "signups"), obs = sumBy(REFERRERS, "obs"), acts = sumBy(REFERRERS, "acts");
  return {
    signups, onboardings: obs, activations: acts, referrers: REFERRERS.length,
    signupsPerReferrer: +(signups / Math.max(1, REFERRERS.length)).toFixed(2),
    signupToOb: +(100 * obs / Math.max(1, signups)).toFixed(1),
    obToAct: +(100 * acts / Math.max(1, obs)).toFixed(1),
    onboardingsPerDay: +(obs / Math.max(1, SNAPSHOT.campaignFullDays || 1)).toFixed(1),
    rewardsClaimed: REFERRERS.filter((r) => r.gift).length,
    points: sumBy(REFERRERS, "pts"), companyActs: sumBy(REFERRERS, "cacts"), companySignups: sumBy(REFERRERS, "csignups"),
  };
})();
// Ladder rungs come from config.json "milestone.rungs" via data.json.
const RUNGS = [{ rung: "Nothing unlocked yet", range: "0", lo: 0, hi: 0 }].concat(MS.rungs.map((g, i) => {
  const nx = MS.rungs[i + 1];
  return { rung: g.short || g.gift, lo: g.at, hi: nx ? nx.at - 1 : 1e9, range: nx ? (nx.at - 1 === g.at ? `${g.at}` : `${g.at}-${nx.at - 1}`) : `${g.at}+` };
}));
const LADDER_TEXT = MS.rungs.map((g) => `${g.gift} at ${g.at}`).join(", ");
const LADDER = RUNGS.map((g) => {
  const rs = REFERRERS.filter((r) => r.pts >= g.lo && r.pts <= g.hi);
  return { rung: g.rung, range: g.range, referrers: rs.length, signups: sumBy(rs, "signups"), onboarded: sumBy(rs, "obs"),
    achieved: sumBy(rs, "acts"), waiting: sumBy(rs, "obs") - sumBy(rs, "acts"), claimed: rs.filter((r) => r.gift).length };
});
const nextRung = (a) => { const g = MS.rungs.find((x) => a < x.at); return g ? [g.at, g.short || g.gift] : [null, "maxed"]; };
const NUDGE = REFERRERS.filter((r) => r.pts >= 1)
  .sort((a, b) => b.pts - a.pts || b.obs - a.obs || b.signups - a.signups)
  .slice(0, 12)
  .map((r) => { const [t, nm] = nextRung(r.pts); return { id: r.id, name: r.name, signups: r.signups, onboarded: r.obs, achieved: r.acts, pts: r.pts, cacts: r.cacts, next: nm, needed: t ? t - r.pts : 0, waiting: r.obs - r.acts, claimed: r.gift }; });
const NEW_VS_REPEAT = Object.values(COHORT).map((c) => {
  const rs = REFERRERS.filter((r) => r.cohort === c); const sg = sumBy(rs, "signups"), ob = sumBy(rs, "obs");
  return { type: c, referrers: rs.length, signups: sg, perRef: +(sg / Math.max(1, rs.length)).toFixed(2), onboarded: ob, achieved: sumBy(rs, "acts"), obPct: +(100 * ob / Math.max(1, sg)).toFixed(1) };
});

// Pace projection: scale this month's full days by the share of each of the last three months that had landed by the same day.
const shares = PACE.months.filter((m) => m.full > 0).map((m) => m.firstN / m.full);
const hasPace = SNAPSHOT.fullDays > 0 && shares.length > 0;
const projMid = hasPace ? Math.round(PACE.sepToDate / (shares.reduce((a, b) => a + b, 0) / shares.length)) : null;
const projLow = hasPace ? Math.round(PACE.sepToDate / Math.max(...shares)) : null;
const projHigh = hasPace ? Math.round(PACE.sepToDate / Math.min(...shares)) : null;
const straightLine = hasPace ? Math.round((PACE.sepToDate / SNAPSHOT.fullDays) * PACE.daysInMonth) : null;

const dailyWithAvg = DAILY.map((d, i) => {
  const window = DAILY.slice(Math.max(0, i - 6), i + 1);
  return { ...d, avg7: Math.round((window.reduce((a, b) => a + b.signups, 0) / window.length) * 10) / 10 };
});

const fmt = (n) => (n === null || n === undefined ? "n/a" : n.toLocaleString("en-IN"));
const fmtc = (n) => (n === null || n === undefined ? "n/a" : Math.abs(n) >= 10000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") + "K" : n.toLocaleString("en-IN"));
const pct = (a, b, d = 1) => (b ? (100 * a / b).toFixed(d) + "%" : "n/a");

// ============================================================================
// THEME (values from the validated reference palette; chart colours are passed as hex because SVG attributes cannot read CSS variables everywhere)
// ============================================================================

const THEMES = {
  light: { page: "#f9f9f7", surface: "#fcfcfb", ink: "#0b0b0b", ink2: "#52514e", muted: "#898781", grid: "#e1e0d9", axis: "#c3c2b7",
    s1: "#2a78d6", s2: "#eb6834", s3: "#1baf7a", s4: "#eda100", dim: "#c3c2b7", good: "#006300", bad: "#d03b3b", warn: "#fab219",
    ramp: ["#86b6ef", "#6da7ec", "#5598e7", "#3987e5", "#2a78d6", "#1c5cab", "#104281"], wash: "rgba(42,120,214,0.10)" },
  dark: { page: "#0d0d0d", surface: "#1a1a19", ink: "#f0efec", ink2: "#c3c2b7", muted: "#898781", grid: "#2c2c2a", axis: "#383835",
    s1: "#3987e5", s2: "#d95926", s3: "#199e70", s4: "#c98500", dim: "#4a4a47", good: "#0ca30c", bad: "#e66767", warn: "#fab219",
    ramp: ["#86b6ef", "#6da7ec", "#5598e7", "#3987e5", "#2a78d6", "#256abf", "#184f95"], wash: "rgba(57,135,229,0.14)" },
};
// Colour follows the entity everywhere on the page: signups blue, onboardings aqua, activations orange, rolling average ink.

function currentMode() {
  const t = document.documentElement.dataset.theme;
  if (t === "dark" || t === "light") return t;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function useTheme() {
  const [mode, setMode] = useState(currentMode);
  useEffect(() => {
    const mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    const fn = () => setMode(currentMode());
    if (mq) (mq.addEventListener ? mq.addEventListener("change", fn) : mq.addListener(fn));
    window.addEventListener("themechange", fn);
    return () => { if (mq) (mq.removeEventListener ? mq.removeEventListener("change", fn) : mq.removeListener(fn)); window.removeEventListener("themechange", fn); };
  }, []);
  return THEMES[mode];
}
function readPref() { try { const t = localStorage.getItem("theme"); return t === "dark" || t === "light" ? t : "auto"; } catch (e) { return "auto"; } }
function setPref(pref) {
  try { if (pref === "auto") localStorage.removeItem("theme"); else localStorage.setItem("theme", pref); } catch (e) { /* private window */ }
  if (pref === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = pref;
  window.dispatchEvent(new Event("themechange"));
}

// ============================================================================
// STYLES
// ============================================================================

const css = `
:root { color-scheme: light; --page: #f9f9f7; --surface: #fcfcfb; --ink: #0b0b0b; --ink2: #52514e; --muted: #898781; --grid: #e1e0d9; --axis: #c3c2b7; --border: rgba(11,11,11,0.10);
  --accent: #2a78d6; --accent-soft: rgba(42,120,214,0.10); --good: #006300; --bad: #d03b3b; --warn: #fab219; --warn-soft: rgba(250,178,25,0.16); --bad-soft: rgba(208,59,59,0.12); --good-soft: rgba(12,163,12,0.12);
  --s1: #2a78d6; --s2: #eb6834; --s3: #1baf7a; --s4: #eda100; --dim: #c3c2b7; --hatch-a: #b7d3f6; --hatch-b: #e1e0d9; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { color-scheme: dark; --page: #0d0d0d; --surface: #1a1a19; --ink: #f0efec; --ink2: #c3c2b7; --muted: #898781; --grid: #2c2c2a; --axis: #383835; --border: rgba(255,255,255,0.10);
  --accent: #3987e5; --accent-soft: rgba(57,135,229,0.16); --good: #0ca30c; --bad: #e66767; --warn-soft: rgba(250,178,25,0.18); --bad-soft: rgba(230,103,103,0.16); --good-soft: rgba(12,163,12,0.18);
  --s1: #3987e5; --s2: #d95926; --s3: #199e70; --s4: #c98500; --dim: #4a4a47; --hatch-a: #256abf; --hatch-b: #2c2c2a; } }
:root[data-theme="dark"] { color-scheme: dark; --page: #0d0d0d; --surface: #1a1a19; --ink: #f0efec; --ink2: #c3c2b7; --muted: #898781; --grid: #2c2c2a; --axis: #383835; --border: rgba(255,255,255,0.10);
  --accent: #3987e5; --accent-soft: rgba(57,135,229,0.16); --good: #0ca30c; --bad: #e66767; --warn-soft: rgba(250,178,25,0.18); --bad-soft: rgba(230,103,103,0.16); --good-soft: rgba(12,163,12,0.18);
  --s1: #3987e5; --s2: #d95926; --s3: #199e70; --s4: #c98500; --dim: #4a4a47; --hatch-a: #256abf; --hatch-b: #2c2c2a; }
html, body { background: var(--page); margin: 0; }
.app { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--ink); background: var(--page); font-size: 14px; line-height: 1.45; -webkit-font-smoothing: antialiased; min-height: 100vh; }
.app * { box-sizing: border-box; }
.app h1 { font-size: 20px; font-weight: 650; margin: 0; letter-spacing: -0.01em; }
.app h2 { font-size: 15px; font-weight: 600; margin: 0 0 4px; }
.app h3 { font-size: 13.5px; font-weight: 600; margin: 0 0 8px; }
.app p { margin: 0; }
.app a { color: var(--accent); }
.app .sub, .app .note { color: var(--ink2); font-size: 13px; }
.app .muted { color: var(--muted); }
.app .wrap { max-width: 1180px; margin: 0 auto; padding: 0 20px 56px; overflow-x: clip; }
@media (max-width: 640px) { .app .wrap { padding: 0 16px 48px; } }

/* top bar */
.app .top { position: sticky; top: 0; z-index: 20; background: color-mix(in srgb, var(--page) 88%, transparent); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); border-bottom: 1px solid var(--border); }
.app .topin { max-width: 1180px; margin: 0 auto; padding: 12px 20px 0; display: flex; flex-direction: column; gap: 10px; }
@media (max-width: 640px) { .app .topin { padding: 10px 16px 0; } }
.app .brand { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.app .brand .l { display: flex; align-items: center; gap: 12px; }
.app .logo { width: 28px; height: 28px; border-radius: 8px; background: var(--accent); color: #fff; display: grid; place-items: center; font-weight: 700; font-size: 13px; letter-spacing: 0.02em; }
.app .fresh { display: inline-flex; align-items: center; gap: 7px; font-size: 12.5px; color: var(--ink2); padding: 4px 10px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface); white-space: nowrap; }
.app .fresh i { width: 8px; height: 8px; border-radius: 50%; background: var(--good); display: inline-block; }
.app .fresh.stale i { background: var(--warn); } .app .fresh.old i { background: var(--bad); }
.app .r { display: flex; align-items: center; gap: 8px; }
.app .btn { font: inherit; font-size: 12.5px; padding: 5px 10px; border: 1px solid var(--border); background: var(--surface); color: var(--ink2); border-radius: 8px; cursor: pointer; }
.app .btn:hover { color: var(--ink); }
.app .btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.app nav { display: flex; gap: 2px; overflow-x: auto; scrollbar-width: none; margin: 0 -4px; }
.app nav::-webkit-scrollbar { display: none; }
.app nav button { font: inherit; font-size: 13.5px; font-weight: 500; padding: 8px 12px 10px; border: none; border-bottom: 2px solid transparent; background: none; cursor: pointer; color: var(--ink2); white-space: nowrap; margin-bottom: -1px; }
.app nav button.on { color: var(--ink); border-bottom-color: var(--ink); }
.app nav button:hover { color: var(--ink); }
.app nav button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; border-radius: 4px; }
.app nav button b { font-weight: 500; color: var(--muted); font-size: 11.5px; margin-left: 6px; }

/* page head + sections */
.app .pagehead { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; margin: 26px 0 18px; }
.app .pagehead .sub { max-width: 80ch; }
.app .count { text-align: right; }
.app .count b { font-size: 22px; font-weight: 650; display: block; line-height: 1.1; }
.app section { padding: 22px 0; border-top: 1px solid var(--grid); }
.app section.first { border-top: none; padding-top: 4px; }
.app .sechead { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; margin-bottom: 14px; flex-wrap: wrap; }
.app .sechead .note { max-width: 72ch; }
.app .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; }
.app .grid3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 28px; }
.app .grid32 { display: grid; grid-template-columns: 3fr 2fr; gap: 32px; }
.app .grid2 > *, .app .grid3 > *, .app .grid32 > *, .app .live > *, .app .stats > * { min-width: 0; }
@media (max-width: 900px) { .app .grid2, .app .grid3, .app .grid32 { grid-template-columns: 1fr; gap: 24px; } }
.app .card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; }
.app .chart { width: 100%; }
.app .chart svg { overflow: visible; }

/* stat tiles */
.app .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.app .stat { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 12px 14px 11px; min-width: 0; }
.app .stat .lab { color: var(--ink2); font-size: 12.5px; display: block; margin-bottom: 6px; }
.app .stat .val { font-size: 24px; font-weight: 650; line-height: 1.05; display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.app .stat .val.hero { font-size: 40px; }
.app .stat .val svg { align-self: center; }
.app .stat .sub { display: block; font-size: 12px; margin-top: 6px; color: var(--muted); }
.app .delta { font-size: 12.5px; font-weight: 500; white-space: nowrap; }
.app .delta.up { color: var(--good); } .app .delta.down { color: var(--bad); } .app .delta.flat { color: var(--muted); }
.app .pill { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; background: var(--accent-soft); color: var(--accent); font-weight: 500; }
.app .pill.live { background: var(--good-soft); color: var(--good); display: inline-block; }
.app .pill { white-space: nowrap; flex: none; }
.app .pill.ended, .app .pill.gray { background: var(--grid); color: var(--ink2); }
.app .pill.warn { background: var(--warn-soft); color: var(--ink); }

/* pace track */
.app .track { position: relative; height: 118px; margin: 30px 0 6px; }
.app .track .rail { position: absolute; left: 0; right: 0; top: 56px; height: 14px; background: var(--grid); border-radius: 4px; }
.app .track .done { position: absolute; left: 0; top: 56px; height: 14px; background: var(--s1); border-radius: 4px 0 0 4px; }
.app .track .range { position: absolute; top: 56px; height: 14px; background: var(--accent-soft); border-left: 1px solid var(--accent); border-right: 1px solid var(--accent); }
.app .track .mark { position: absolute; top: 46px; width: 2px; height: 34px; background: var(--ink); }
.app .track .mark.light { background: var(--muted); }
.app .track .lbl { position: absolute; font-size: 12px; white-space: nowrap; color: var(--ink2); transform: translateX(-50%); }
.app .track .lbl b { display: block; color: var(--ink); font-size: 15px; font-weight: 600; }
.app .track .lbl.above { top: 0; } .app .track .lbl.below { top: 86px; }
.app .track .lbl.left { transform: translateX(0); } .app .track .lbl.right { transform: translateX(-100%); }

/* tables */
.app table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
.app th { text-align: left; font-weight: 500; color: var(--ink2); padding: 6px 8px 8px 0; border-bottom: 1px solid var(--axis); white-space: nowrap; }
.app td { padding: 7px 8px 7px 0; border-bottom: 1px solid var(--grid); vertical-align: top; }
.app th.num, .app td.num { text-align: right; padding-right: 0; padding-left: 8px; }
.app tr.parent td { font-weight: 600; }
.app td.indent { padding-left: 18px; color: var(--ink2); }
.app tr.hl td { background: var(--accent-soft); }
.app .bar { display: inline-block; height: 8px; background: var(--s1); vertical-align: middle; border-radius: 2px; margin-right: 8px; }
.app .bar.neg { background: var(--bad); }
.app .tablewrap { overflow-x: auto; max-height: 640px; overflow-y: auto; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); }
.app .tablewrap table { min-width: 960px; }
.app .tablewrap thead th { position: sticky; top: 0; background: var(--surface); z-index: 1; padding: 9px 8px 9px 0; }
.app .tablewrap thead th:first-child, .app .tablewrap td:first-child { padding-left: 12px; }
.app .tablewrap thead th.num, .app .tablewrap td.num { padding-right: 12px; }
.app .tablewrap.short { max-height: none; border: none; background: none; border-radius: 0; }
.app .tablewrap.short table { min-width: 560px; }
.app .tablewrap.short thead th { background: var(--page); }
.app .tablewrap.short thead th:first-child, .app .tablewrap.short td:first-child { padding-left: 0; }
.app .tablewrap.short thead th.num, .app .tablewrap.short td.num { padding-right: 0; }
.app .defs > div { padding: 7px 0; border-bottom: 1px solid var(--grid); font-size: 13px; } .app .defs b { display: block; } .app .defs span { color: var(--ink2); }
.app .evkey { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 8px; font-size: 12px; color: var(--muted); } .app .evkey b { display: inline-block; min-width: 16px; height: 16px; line-height: 15px; text-align: center; border: 1px solid var(--muted); border-radius: 50%; font-size: 10px; color: var(--ink); margin-right: 2px; }
.app .tablewrap table.projtable th, .app .tablewrap table.projtable td { white-space: nowrap; padding-left: 14px; } .app .tablewrap table.projtable th:first-child, .app .tablewrap table.projtable td:first-child { padding-left: 0; } .app .tablewrap:not(.short) table.projtable th:first-child, .app .tablewrap:not(.short) table.projtable td:first-child { padding-left: 12px; }
.app .sortable th { cursor: pointer; user-select: none; }
.app .sortable th:hover { color: var(--ink); }
.app tr.clickable { cursor: pointer; }
.app tr.clickable:hover td { background: var(--accent-soft); }
.app tr.clickable:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.app .modalbg { position: fixed; inset: 0; background: rgba(0,0,0,0.45); z-index: 50; display: flex; align-items: flex-start; justify-content: center; padding: 4vh 16px; overflow-y: auto; }
.app .modal { background: var(--page); color: var(--ink); border: 1px solid var(--border); border-radius: 14px; padding: 18px 20px 16px; width: min(1040px, 100%); max-height: 92vh; overflow-y: auto; box-shadow: 0 20px 60px rgba(0,0,0,0.25); }
.app .modalhead { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
.app .modalhead h3 { margin: 0 0 2px; font-size: 18px; font-weight: 600; }
.app .modal h4 { margin: 16px 0 8px; font-size: 14px; font-weight: 600; }
.app .modal h4 .muted { font-weight: 400; margin-left: 6px; }
.app .profile { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px 14px; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; }
.app .prow { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.app .prow span { font-size: 12px; color: var(--ink2); }
.app .prow b { font-weight: 500; font-size: 13.5px; }
.app .modaltable { max-height: 48vh; }
.app .modaltable td, .app .modaltable th { padding-right: 12px; white-space: nowrap; }
.app .modaltable td.name { white-space: normal; min-width: 140px; }
.app .sortable th .arrow { display: inline-block; width: 10px; margin-left: 4px; color: var(--accent); font-size: 11px; }
.app .sortable td { padding-top: 5px; padding-bottom: 5px; white-space: nowrap; }
.app .sortable td.name { white-space: normal; min-width: 180px; }
.app .filters { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 12px; font-size: 13px; color: var(--ink2); }
.app .filters select, .app .filters input { font: inherit; font-size: 13px; padding: 6px 9px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--ink); }

/* ladder + funnel */
.app .rung { display: grid; grid-template-columns: 150px 1fr 60px; gap: 12px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--grid); }
.app .rung .name { font-weight: 500; } .app .rung .name small { display: block; color: var(--ink2); font-weight: 400; font-size: 12px; }
.app .rung .fill { height: 16px; background: var(--grid); border-radius: 4px; position: relative; overflow: hidden; }
.app .rung .fill i { position: absolute; left: 0; top: 0; bottom: 0; background: var(--s1); border-radius: 4px 0 0 4px; }
.app .rung .fill em { position: absolute; left: 0; top: 0; bottom: 0; background: repeating-linear-gradient(45deg, var(--hatch-a) 0 4px, var(--hatch-b) 4px 8px); }
.app .rung .n { text-align: right; font-weight: 600; }
.app .legend { display: flex; gap: 18px; font-size: 12px; color: var(--ink2); margin-top: 10px; flex-wrap: wrap; }
.app .legend i { display: inline-block; width: 12px; height: 10px; vertical-align: -1px; margin-right: 6px; border-radius: 2px; background: var(--s1); }
.app .legend i.hatch { background: repeating-linear-gradient(45deg, var(--hatch-a) 0 3px, var(--hatch-b) 3px 6px); }
.app .funnel .step { display: grid; grid-template-columns: 190px 1fr 92px; gap: 12px; align-items: center; padding: 7px 0; border-bottom: 1px solid var(--grid); }
.app .funnel .step .lab { font-size: 13px; } .app .funnel .step .lab small { display: block; color: var(--muted); font-size: 11.5px; }
.app .funnel .step .fill { height: 14px; background: var(--grid); border-radius: 4px; overflow: hidden; }
.app .funnel .step .fill i { display: block; height: 100%; border-radius: 4px 0 0 4px; }
.app .funnel .step .v { text-align: right; font-weight: 600; } .app .funnel .step .v small { display: block; font-weight: 400; color: var(--muted); font-size: 11.5px; }
@media (max-width: 640px) { .app .funnel .step { grid-template-columns: 1fr 70px; } .app .funnel .step .fill { grid-column: 1 / -1; } .app .rung { grid-template-columns: 120px 1fr 48px; } }

.app .tabs { display: flex; gap: 4px; margin-bottom: 12px; flex-wrap: wrap; }
.app .tabs button { font: inherit; font-size: 13px; padding: 5px 12px; border: 1px solid var(--border); background: var(--surface); border-radius: 8px; cursor: pointer; color: var(--ink2); }
.app .tabs button.on { background: var(--ink); color: var(--page); border-color: var(--ink); }
.app .tabs button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.app .callout { border-left: 3px solid var(--accent); padding: 8px 14px; color: var(--ink2); font-size: 13px; margin: 0 0 16px; max-width: 78ch; background: var(--surface); border-radius: 0 8px 8px 0; }
.app .callout.warn { border-left-color: var(--bad); }
.app .insights { max-width: 82ch; margin-top: 20px; }
.app .insights p { margin: 0 0 10px; font-size: 13.5px; color: var(--ink2); }
.app .live { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
@media (max-width: 720px) { .app .live { grid-template-columns: 1fr; } }
.app .livecard { display: flex; justify-content: space-between; gap: 12px; align-items: center; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 12px 16px; cursor: pointer; text-align: left; font: inherit; color: inherit; }
.app .livecard:hover { border-color: var(--accent); }
.app .livecard b { display: block; font-size: 14px; }
.app .livecard span { color: var(--ink2); font-size: 12.5px; }
.app footer { color: var(--muted); font-size: 12.5px; margin-top: 30px; padding-top: 16px; border-top: 1px solid var(--grid); max-width: 86ch; }
/* rebuilt layout: plain-language lede, rule cards, today strip, collapsible detail, two-level nav */
.app .lede { color: var(--ink2); font-size: 14.5px; max-width: 78ch; margin-top: 4px; line-height: 1.5; }
.app .lede b { color: var(--ink); font-weight: 600; }
.app .pill.big { font-size: 13px; padding: 5px 12px; }
.app .strip { display: flex; flex-wrap: wrap; gap: 8px 26px; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 12px 16px; font-size: 13px; color: var(--ink2); }
.app .strip b { color: var(--ink); font-size: 17px; font-weight: 650; margin-right: 4px; font-variant-numeric: tabular-nums; }
.app .rules { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 10px; }
.app .rule { display: flex; gap: 12px; align-items: flex-start; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 12px 14px; min-width: 0; }
.app .rule .at { flex: none; min-width: 34px; height: 34px; padding: 0 6px; border-radius: 9px; background: var(--grid); color: var(--ink); display: grid; place-items: center; font-weight: 650; font-size: 14px; font-variant-numeric: tabular-nums; }
.app .rule.accent { border-color: var(--s4); } .app .rule.accent .at { background: var(--s4); color: #1a1200; }
.app .rule b { display: block; font-size: 13.5px; } .app .rule span { color: var(--ink2); font-size: 12.5px; }
.app details.more > summary { cursor: pointer; font-size: 15px; font-weight: 600; list-style: none; display: flex; align-items: center; gap: 8px; }
.app details.more > summary::-webkit-details-marker { display: none; }
.app details.more > summary::before { content: "+"; display: inline-grid; place-items: center; width: 20px; height: 20px; border: 1px solid var(--border); border-radius: 6px; color: var(--ink2); font-weight: 500; font-size: 14px; flex: none; }
.app details.more[open] > summary::before { content: "−"; }
.app details.more > summary:hover { color: var(--accent); }
.app details.more > summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 4px; }
.app .live.three { grid-template-columns: repeat(3, 1fr); }
@media (max-width: 900px) { .app .live.three { grid-template-columns: 1fr; } }
.app .livecard > div { min-width: 0; }
.app table.compact th { white-space: normal; vertical-align: bottom; line-height: 1.25; padding-left: 12px; }
.app table.compact td { padding-left: 12px; }
.app table.compact th:first-child, .app table.compact td:first-child { padding-left: 0; white-space: nowrap; }
.app nav .sep { flex: none; width: 1px; background: var(--border); margin: 8px 8px 10px; }
.app nav button.minor { font-weight: 400; }
.app .subnav { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; padding: 10px 0 0; }
.app .subnav::-webkit-scrollbar { display: none; }
.app .subnav button { font: inherit; font-size: 12.5px; padding: 4px 11px; border: 1px solid var(--border); background: var(--surface); border-radius: 999px; cursor: pointer; color: var(--ink2); white-space: nowrap; }
.app .subnav button.on { background: var(--ink); color: var(--page); border-color: var(--ink); }
.app .stat .bcmp { display: flex; flex-direction: column; gap: 2px; margin-top: 8px; font-size: 12px; }
.app .stat .brow { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 6px; align-items: baseline; }
.app .stat .brow .bn { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.app .stat .brow .bv { color: var(--ink2); font-variant-numeric: tabular-nums; text-align: right; }
.app .stat .brow .delta { font-size: 11.5px; text-align: right; min-width: 58px; }
.app .picker { border: 1px solid var(--border); background: var(--surface); border-radius: 12px; padding: 12px 14px; margin-top: 16px; }
.app .picker.closed { padding: 0; }
.app .picktoggle { display: flex; width: 100%; align-items: baseline; gap: 10px; font: inherit; font-size: 13.5px; text-align: left; background: none; border: none; color: var(--ink); cursor: pointer; padding: 0; }
.app .picker.closed .picktoggle { padding: 11px 14px; }
.app .picktoggle .chev { color: var(--muted); width: 10px; flex: none; }
.app .picktoggle .lbl { font-weight: 600; flex: none; }
.app .picktoggle .sum { color: var(--ink2); flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.app .picktoggle .act { color: var(--accent); font-size: 12.5px; flex: none; }
.app .picktoggle:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 8px; }
.app .pickrow { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; }
.app .seg { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; flex: none; }
.app .seg button { font: inherit; font-size: 12.5px; padding: 5px 11px; border: none; background: var(--surface); color: var(--ink2); cursor: pointer; }
.app .seg button + button { border-left: 1px solid var(--border); }
.app .seg button.on { background: var(--ink); color: var(--page); }
.app .presets { display: flex; flex-wrap: wrap; gap: 6px; }
.app .presets button { font: inherit; font-size: 12.5px; padding: 4px 11px; border: 1px solid var(--border); background: var(--surface); border-radius: 999px; cursor: pointer; color: var(--ink2); white-space: nowrap; }
.app .presets button.on { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }
.app .cal { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; margin-top: 12px; max-width: 440px; }
.app .cal .h { font-size: 11px; color: var(--muted); text-align: center; padding-bottom: 2px; }
.app .cal button, .app .weekgrid button { font: inherit; font-size: 13px; padding: 6px 0 5px; border: 1px solid var(--border); background: var(--surface); color: var(--ink); border-radius: 8px; cursor: pointer; line-height: 1.15; font-variant-numeric: tabular-nums; }
.app .cal button.we { background: var(--grid); }
.app .cal button small, .app .weekgrid button small { display: block; font-size: 10.5px; color: var(--muted); }
.app .cal button.on, .app .weekgrid button.on { background: var(--accent); border-color: var(--accent); color: #fff; }
.app .cal button.on small, .app .weekgrid button.on small { color: rgba(255,255,255,0.85); }
.app .cal button:hover:not(.on), .app .weekgrid button:hover:not(.on) { border-color: var(--accent); }
.app .cal button:focus-visible, .app .weekgrid button:focus-visible, .app .seg button:focus-visible, .app .presets button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.app .weekgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 6px; margin-top: 12px; }
.app .weekgrid button { text-align: left; padding: 6px 10px; }
.app .subnav button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.app .howto { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px 28px; }
.app .howto div b { display: block; font-size: 13.5px; } .app .howto div span { color: var(--ink2); font-size: 13px; }
.app .refwrap { position: relative; }
.app .btn.busy { color: var(--ink); border-color: var(--accent); display: inline-flex; align-items: center; gap: 7px; }
.app .btn.primary { background: var(--ink); color: var(--page); border-color: var(--ink); }
.app .spin { width: 11px; height: 11px; border: 2px solid var(--accent-soft); border-top-color: var(--accent); border-radius: 50%; display: inline-block; animation: spin 0.9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .app .spin { animation: none; } }
.app .refpop { position: absolute; right: 0; top: calc(100% + 8px); z-index: 30; width: min(340px, calc(100vw - 32px)); background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; box-shadow: 0 12px 32px rgba(0,0,0,0.18); font-size: 13px; color: var(--ink2); }
.app .refpop b { color: var(--ink); display: block; margin-bottom: 6px; font-size: 14px; }
.app .refpop ol { margin: 0 0 8px; padding-left: 18px; } .app .refpop li { margin-bottom: 6px; } .app .refpop em { font-style: normal; color: var(--ink); font-weight: 500; }
.app .refpop p { font-size: 12px; margin-bottom: 10px; }
@media (max-width: 640px) { .app .refwrap { position: static; } .app .refpop { left: 16px; right: 16px; width: auto; } }
.app .tip { background: var(--surface); border: 1px solid var(--border); padding: 8px 10px; font-size: 12.5px; border-radius: 8px; box-shadow: 0 4px 14px rgba(0,0,0,0.08); }
.app .tip .t { color: var(--ink2); margin-bottom: 4px; }
.app .tip .row { display: flex; align-items: center; gap: 8px; }
.app .tip .row b { color: var(--ink); min-width: 36px; }
.app .tip .row span { color: var(--ink2); }
.app .tip .k { width: 12px; height: 3px; border-radius: 2px; display: inline-block; }
`;

// ============================================================================
// SMALL COMPONENTS
// ============================================================================

function Tip({ active, payload, label, fmtv }) {
  if (!active || !payload || !payload.length) return null;
  return (
    <div className="tip">
      <div className="t">{label}</div>
      {payload.map((p) => (
        <div className="row" key={p.dataKey}><i className="k" style={{ background: p.color || p.fill }} /><b>{fmtv ? fmtv(p.value, p.dataKey) : fmt(p.value)}</b><span>{p.name}</span></div>
      ))}
    </div>
  );
}

function Delta({ v, good = true, suffix = "%" }) {
  if (v === null || v === undefined || !isFinite(v)) return <span className="delta flat">n/a</span>;
  const dir = v > 1 ? "up" : v < -1 ? "down" : "flat";
  const cls = dir === "flat" ? "flat" : (dir === "up") === good ? "up" : "down";
  return <span className={`delta ${cls}`}>{dir === "up" ? "▲" : dir === "down" ? "▼" : "▬"} {Math.abs(v).toFixed(1)}{suffix}</span>;
}

function Spark({ values, color, dim, width = 76, height = 24 }) {
  const vs = values.filter((v) => v !== null && v !== undefined);
  if (vs.length < 2) return null;
  const min = Math.min(...vs), max = Math.max(...vs), span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * (width - 6) + 3, height - 3 - (((v ?? min) - min) / span) * (height - 6)]);
  const path = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg width={width} height={height} aria-hidden="true">
      <path d={path} fill="none" stroke={dim} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={last[0]} cy={last[1]} r="3.5" fill={color} stroke="var(--surface)" strokeWidth="2" />
    </svg>
  );
}

function Stat({ label, value, sub, delta, deltaGood = true, deltaSuffix, spark, T, hero }) {
  return (
    <div className="stat">
      <span className="lab">{label}</span>
      <div className={`val${hero ? " hero" : ""}`}>
        <span>{value}</span>
        {delta !== undefined && <Delta v={delta} good={deltaGood} suffix={deltaSuffix} />}
        {spark && <Spark values={spark} color={T.s1} dim={T.dim} />}
      </div>
      {sub && <span className="sub">{sub}</span>}
    </div>
  );
}

function Notes({ items, title }) {
  const list = Array.isArray(items) ? items : items ? [items] : [];
  if (!list.length) return null;
  return (
    <div className="insights">
      {title && <h2 style={{ marginTop: 4 }}>{title}</h2>}
      {list.map((t, i) => <p key={i}>{t}</p>)}
    </div>
  );
}

const axis = (T) => ({ tick: { fontSize: 11.5, fill: T.muted }, axisLine: false, tickLine: false });

function PaceTrack() {
  const target = PACE.target || 0, stretch = PACE.stretchPlus || 0;
  const lastMonth = PACE.months[PACE.months.length - 1] || null;   // with no target, last month's total gives the bar a scale
  const max = Math.max(stretch, target, projHigh || 0, monthToNow, !target && lastMonth ? lastMonth.full : 0) * 1.08 || 1;
  const p = (v) => `${(v / max) * 100}%`;
  return (
    <div className="track" aria-label="Monthly onboardings pace">
      <div className="rail" />
      {hasPace && <div className="range" style={{ left: p(projLow), width: p(projHigh - projLow) }} />}
      <div className="done" style={{ width: p(monthToNow) }} />
      <div className="lbl above left" style={{ left: 0 }}>
        <b>{monthToNow}</b>onboarded, 1 {PACE.monthShort} to now ({todaySoFar} today so far)
      </div>
      {hasPace && <><div className="mark light" style={{ left: p(projMid) }} />
        <div className="lbl above" style={{ left: p(projMid) }}><b>{projMid}</b>projected, range {projLow} to {projHigh}</div></>}
      {target > 0 && <><div className="mark" style={{ left: p(target) }} /><div className="lbl below" style={{ left: p(target) }}><b>{target}</b>{PACE.monthShort} target</div></>}
      {stretch > 0 && <><div className="mark" style={{ left: p(stretch) }} /><div className="lbl below" style={{ left: p(stretch) }}><b>{stretch}</b>stretch plus</div></>}
      {!target && lastMonth && lastMonth.full > 0 && <><div className="mark light" style={{ left: p(lastMonth.full) }} /><div className="lbl below right" style={{ left: p(lastMonth.full) }}><b>{fmt(lastMonth.full)}</b>{lastMonth.month} finished here; no {PACE.monthShort} target set</div></>}
    </div>
  );
}

// ============================================================================
// REFERRER TABLE
// ============================================================================

function ProfileRow({ label, value, muted }) {
  return <div className="prow"><span>{label}</span><b className={muted ? "muted" : ""}>{value}</b></div>;
}

function ReferrerModal({ id, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [onClose]);
  const raw = DETAIL[String(id)];
  const row = REFERRERS.find((r) => r.id === id) || {};
  if (!raw) {
    return (
      <div className="modalbg" onClick={onClose}>
        <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
          <div className="modalhead"><h3>Exporter {id}</h3><button className="btn" onClick={onClose}>Close</button></div>
          <p className="sub">No detail record yet. It appears after the next refresh.</p>
        </div>
      </div>
    );
  }
  const p = profile(raw[0], raw[1], raw[2], raw[3], raw[4], raw[5], raw[6], raw[7]);
  const referees = (raw[9] || []).map((x) => ({ id: x[0], state: STATE[x[9]] || x[9], signup: x[3], ...profile(x[1], x[2], x[4], x[5], x[6], x[7], x[8], x[5]) }));
  const refObs = referees.filter((r) => r.onboarded).length, refActs = referees.filter((r) => r.activated).length;
  const refVol = referees.reduce((a, r) => a + r.volume, 0), refTx = referees.reduce((a, r) => a + r.txCount, 0);
  const volCell = (r) => r.txCount ? <>{usd(r.monthly)}<span className="muted"> /mo, {usd(r.volume)} total</span></> : <span className="muted">none</span>;
  return (
    <div className="modalbg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modalhead">
          <div>
            <h3>{p.name ? p.name : "Exporter " + id}</h3>
            <p className="sub">Exporter {id}{p.bt ? ", " + p.bt.toLowerCase() : ""}{row.cohort ? ". " + row.cohort : ""}{row.gift ? ". Gift claimed: " + row.gift : ""}</p>
          </div>
          <button className="btn" onClick={onClose} aria-label="Close">Close</button>
        </div>
        <div className="profile">
          <ProfileRow label="Business type" value={p.bt || "not set"} muted={!p.bt} />
          <ProfileRow label="Onboarded" value={p.onboarded || "not yet"} muted={!p.onboarded} />
          <ProfileRow label="Activated" value={p.activated || "not yet"} muted={!p.activated} />
          <ProfileRow label="Transactions" value={p.txCount ? fmt(p.txCount) + (raw[8] ? ", last on " + raw[8] : "") : "none"} muted={!p.txCount} />
          <ProfileRow label="Monthly volume" value={p.txCount ? usd(p.monthly) + " a month over " + p.months + (p.months === 1 ? " month" : " months") : "none"} muted={!p.txCount} />
          <ProfileRow label="Total volume" value={p.txCount ? usd(p.volume) : "none"} muted={!p.txCount} />
          <ProfileRow label="Stated volume" value={p.band || "not stated"} muted={!p.band} />
          <ProfileRow label="This campaign" value={`${referees.length} signups, ${refObs} onboarded, ${refActs} activated`} />
        </div>
        <h4>Referees <span className="muted">{referees.length}, together {fmt(refTx)} transactions and {usd(refVol)} total volume</span></h4>
        <div className="tablewrap modaltable">
          <table>
            <thead>
              <tr>
                <th className="num">Exporter ID</th>{SHOW_NAMES && <th>Name</th>}<th>Business type</th><th>Signed up</th><th>Onboarded</th><th>Activated</th>
                <th>Stated volume</th><th className="num">Transactions</th><th>Monthly volume</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {referees.map((r) => (
                <tr key={r.id}>
                  <td className="num">{r.id}</td>
                  {SHOW_NAMES && <td className="name">{r.name || <span className="muted">not set</span>}</td>}
                  <td>{r.bt || <span className="muted">not set</span>}</td>
                  <td>{r.signup}</td>
                  <td>{r.onboarded || <span className="muted">not yet</span>}</td>
                  <td>{r.activated || <span className="muted">not yet</span>}</td>
                  <td>{r.band || <span className="muted">not stated</span>}</td>
                  <td className="num">{r.txCount || <span className="muted">0</span>}</td>
                  <td>{volCell(r)}</td>
                  <td><span className={"pill " + (r.state === "Activated" ? "" : "gray")}>{r.state}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="sub" style={{ marginTop: 10 }}>Volumes are settled payouts converted at {FX_RATE} rupees to the dollar. Monthly volume is total volume divided by months since the first payout. Stated volume is what the exporter said at onboarding.</p>
      </div>
    </div>
  );
}

const REF_COLS_ALL = [
  { key: "id", label: "Exporter ID", num: true },
  { key: "bt", label: "Business type" },
  { key: "onboarded", label: "Onboarded" },
  { key: "activated", label: "Activated" },
  { key: "signups", label: "Signups", num: true },
  { key: "obs", label: "Onboardings", num: true },
  { key: "acts", label: "Activations", num: true },
  { key: "csignups", label: "Company signups", num: true },
  { key: "pts", label: "Points", num: true },
  { key: "gift", label: "Gift claimed" },
  { key: "cohort", label: "Cohort" },
];
const REF_COLS = SHOW_NAMES ? [REF_COLS_ALL[0], { key: "name", label: "Name" }, ...REF_COLS_ALL.slice(1)] : REF_COLS_ALL;

function ReferrerTable() {
  const [sortKey, setSortKey] = useState("pts");
  const [dir, setDir] = useState(-1);
  const [cohort, setCohort] = useState("all");
  const [bt, setBt] = useState("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(null);
  const close = () => setOpen(null);
  const onSort = (key) => {
    if (key === sortKey) setDir(-dir);
    else { setSortKey(key); setDir(REF_COLS.find((c) => c.key === key).num ? -1 : 1); }
  };
  const rows = REFERRERS
    .filter((r) => cohort === "all" || r.cohort === cohort)
    .filter((r) => bt === "all" || r.bt === bt)
    .filter((r) => !q || r.name.toLowerCase().includes(q.toLowerCase()) || String(r.id).includes(q))
    .sort((a, b) => {
      const av = a[sortKey], bv = b[sortKey];
      if (av === bv) return b.signups - a.signups || a.id - b.id;
      if (av === "" || av === null) return 1;
      if (bv === "" || bv === null) return -1;
      return (av < bv ? -1 : 1) * dir;
    });
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  return (
    <>
      <div className="filters">
        <input placeholder={SHOW_NAMES ? "Search name or id" : "Search exporter id"} value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={cohort} onChange={(e) => setCohort(e.target.value)}>
          <option value="all">All cohorts</option>
          {Object.values(COHORT).map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={bt} onChange={(e) => setBt(e.target.value)}>
          <option value="all">All business types</option>
          {["Freelancer", "Sole prop", "Company", "LLP", "Partnership", "HUF"].map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <span>{rows.length} referrers, {sum("signups")} signups, {sum("obs")} onboarded, {sum("acts")} activated. Click a header to sort, a row for referrer and referee details.</span>
      </div>
      <div className="tablewrap">
        <table className="sortable">
          <thead>
            <tr>
              {REF_COLS.map((c) => (
                <th key={c.key} className={c.num ? "num" : ""} onClick={() => onSort(c.key)}>
                  {c.label}<span className="arrow">{sortKey === c.key ? (dir === 1 ? "▲" : "▼") : ""}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="clickable" tabIndex={0} onClick={() => setOpen(r.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen(r.id); } }}>
                <td className="num">{r.id}</td>
                {SHOW_NAMES && <td className="name">{r.name}</td>}
                <td>{r.bt}</td>
                <td>{r.onboarded}</td>
                <td>{r.activated || <span className="muted">not yet</span>}</td>
                <td className="num">{r.signups}</td>
                <td className="num">{r.obs}</td>
                <td className="num">{r.acts}</td>
                <td className="num">{r.csignups || ""}</td>
                <td className="num">{r.pts}</td>
                <td>{r.gift}</td>
                <td>{r.cohort}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open !== null && <ReferrerModal id={open} onClose={close} />}
    </>
  );
}

// ============================================================================
// VIEWS
// ============================================================================

function Overview({ T, go }) {
  const last = TRENDS[TRENDS.length - 1] || {};
  const prev = TRENDS[TRENDS.length - 2] || {};
  const sameDaysLastMonth = PACE.months[PACE.months.length - 1];
  const obDelta = sameDaysLastMonth && sameDaysLastMonth.firstN ? (100 * (PACE.sepToDate - sameDaysLastMonth.firstN)) / sameDaysLastMonth.firstN : null;
  const rewards = CLAIMS.reduce((a, c) => a + (c.status === "Claimed" ? c.count : 0), 0);
  const spark = (k) => TRENDS.slice(-12).map((t) => t[k]);
  const trendRows = TRENDS.map((t) => ({ ...t, label: t.month + (t.partial ? " (to date)" : "") }));
  return (
    <>
      <div className="pagehead">
        <div>
          <h2 style={{ fontSize: 18 }}>Trends: thirteen months of referrals</h2>
          <p className="sub">Program-wide numbers, every campaign included. {PACE.monthName} is {SNAPSHOT.fullDays} full day{SNAPSHOT.fullDays === 1 ? "" : "s"} in.</p>
        </div>
      </div>

      <section className="first">
        <div className="stats">
          <Stat T={T} label={`${PACE.monthName} referral onboardings`} value={fmt(monthToNow)} hero
            sub={`${PACE.target ? `target ${PACE.target}${projMid ? `, projecting about ${projMid}` : ""}` : projMid ? `projecting about ${projMid}` : "no target set"}${obDelta !== null ? `. Arrow: first ${SNAPSHOT.fullDays} full days, ${fmt(PACE.sepToDate)} vs ${fmt(sameDaysLastMonth.firstN)} in ${LBL.prev}` : ""}`}
            delta={obDelta} deltaGood spark={spark("refOnboardings")} />
          <Stat T={T} label="Referral signups this month" value={fmt(last.signups)} sub={`${fmt(last.referrers)} referrers, ${fmt(last.firstTimers)} first-timers`} spark={spark("signups")} />
          <Stat T={T} label="Share rate" value={last.shareRate != null ? `${last.shareRate}%` : "n/a"} sub={`of ${fmt(last.transactors)} transactors referred. ${prev.month || ""}: ${prev.shareRate}%`} spark={spark("shareRate")} />
          <Stat T={T} label="Referral share of all onboardings" value={last.refShare != null ? `${last.refShare}%` : "n/a"} sub={`${fmt(last.refOnboardings)} of ${fmt(last.allOnboardings)}. ${prev.month || ""}: ${prev.refShare}%`} spark={spark("refShare")} />
          <Stat T={T} label="Gifts claimed since October" value={fmt(rewards + (GOLD ? GOLD.funnel.claimed : 0))} sub={`${rewards} on the ${MS.short || "live ladder"}, ${GOLD ? GOLD.funnel.claimed : 0} gold coins before it`} />
        </div>
      </section>

      <section>
        <div className="sechead"><h2>What is running</h2></div>
        <div className="live">
          {MONTH && MONTH.recent && <button className="livecard" onClick={() => go("daily")}>
            <div><b>Yesterday</b><span>{(() => { const f = MONTH.recent.filter((r) => !r.partial); const y = f[f.length - 1]; const a = f.slice(-7).reduce((s, r) => s + r.signups, 0), b = f.slice(-14, -7).reduce((s, r) => s + r.signups, 0); return `${y.day}: ${y.signups} signups, ${y.onboardings} onboardings. Last seven days ${a} signups against ${b} the week before.`; })()}</span></div>
            <span className="pill">daily</span>
          </button>}
          {MONTH && <button className="livecard" onClick={() => go("month")}>
            <div><b>{MONTH.monthName} projection</b><span>Day {MONTH.fullDays + 1} of {MONTH.daysInMonth}. {MONTH.proj.signups.projected != null ? `Signups projecting about ${fmt(MONTH.proj.signups.projected)}, onboardings ${fmt(MONTH.proj.onboardings.projected)}.` : "Too early in the month for a projection."}</span></div>
            <span className="pill">projection</span>
          </button>}
          <button className="livecard" onClick={() => go("campaign")}>
            <div><b>{MS.label}</b><span>{SNAPSHOT.campaignEnded ? `Ended ${SNAPSHOT.campaignEnd}` : `Day ${SNAPSHOT.campaignDay} of ${SNAPSHOT.campaignDays}, ${SNAPSHOT.daysLeft} days left for signups`}. {LADDER_TEXT}. {fmt(HEADLINE.signups)} signups, {fmt(HEADLINE.activations)} activations, {rewards} rewards claimed.</span></div>
            <span className={`pill ${SNAPSHOT.campaignEnded ? "ended" : "live"}`}>{SNAPSHOT.campaignEnded ? "ended" : "live"}</span>
          </button>
          {GOLD && <button className="livecard" onClick={() => go("gold")}>
            <div><b>{GOLD.label}</b><span>{GOLD.endLabel ? `${GOLD.startLabel} to ${GOLD.endLabel}, now the first rung of the ${MS.short || "new ladder"}; referees tagged earlier still earn the coin` : `Day ${GOLD.dayN}, since ${GOLD.startLabel}`}{GOLD.openToAllLabel && !GOLD.endLabel ? `, open to everyone since ${GOLD.openToAllLabel}` : ""}. {GOLD.funnel.referrers} referrers, {fmt(GOLD.funnel.signups)} signups, {GOLD.funnel.achieved} activated, {GOLD.funnel.claimed} coins claimed.</span></div>
            <span className={`pill ${GOLD.endLabel ? "ended" : "live"}`}>{GOLD.endLabel ? "ended" : "live"}</span>
          </button>}
        </div>
      </section>

      <section>
        <div className="sechead">
          <h2>Thirteen months of referrals</h2>
          <span className="note">Signups and referrers exclude internal and flagged ids. Onboardings count each referee once, on their first referrer. Activations are on the Onboarding quality tab. The current month is partial.</span>
        </div>
        <div className="chart" style={{ height: 280 }}>
          <ResponsiveContainer>
            <LineChart data={trendRows} margin={{ top: 12, right: 16, left: -14, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={T.grid} />
              <XAxis dataKey="month" {...axis(T)} />
              <YAxis {...axis(T)} tickFormatter={fmtc} />
              <Tooltip content={<Tip />} cursor={{ stroke: T.axis }} />
              <Legend iconType="plainline" iconSize={14} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
              {EVENTS.map((e, i) => { const t = TRENDS.find((x) => x.ym === e.ym); return t ? <ReferenceLine key={e.date} x={t.month} stroke={T.muted} strokeDasharray="3 3" label={{ value: String(i + 1), position: "top", fontSize: 10, fill: T.muted }} /> : null; })}
              <Line isAnimationActive={false} dataKey="signups" name="Signups" stroke={T.s1} strokeWidth={2} dot={{ r: 3.5, fill: T.s1, stroke: T.surface, strokeWidth: 2 }} activeDot={{ r: 5 }} />
              <Line isAnimationActive={false} dataKey="refOnboardings" name="Onboardings" stroke={T.s3} strokeWidth={2} dot={{ r: 3.5, fill: T.s3, stroke: T.surface, strokeWidth: 2 }} activeDot={{ r: 5 }} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        {EVENTS.length > 0 && <div className="evkey">{EVENTS.map((e, i) => <span key={e.date}><b>{i + 1}</b> {e.label}: {e.title}</span>)}</div>}
        <div className="grid2" style={{ marginTop: 22 }}>
          <div>
            <h3>Share rate: transactors who referred that month</h3>
            <div className="chart" style={{ height: 180 }}>
              <ResponsiveContainer>
                <ComposedChart data={trendRows} margin={{ top: 8, right: 16, left: -18, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="month" {...axis(T)} interval={2} />
                  <YAxis {...axis(T)} tickFormatter={(v) => `${v}%`} />
                  <Tooltip content={<Tip fmtv={(v) => `${v}%`} />} cursor={{ stroke: T.axis }} />
                  <Line isAnimationActive={false} dataKey="shareRate" name="Share rate" stroke={T.s1} strokeWidth={2} dot={{ r: 3, fill: T.s1, stroke: T.surface, strokeWidth: 2 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div>
            <h3>Referral share of all onboardings</h3>
            <div className="chart" style={{ height: 180 }}>
              <ResponsiveContainer>
                <ComposedChart data={trendRows} margin={{ top: 8, right: 16, left: -18, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="month" {...axis(T)} interval={2} />
                  <YAxis {...axis(T)} tickFormatter={(v) => `${v}%`} />
                  <Tooltip content={<Tip fmtv={(v) => `${v}%`} />} cursor={{ stroke: T.axis }} />
                  <Line isAnimationActive={false} dataKey="refShare" name="Referral share" stroke={T.s3} strokeWidth={2} dot={{ r: 3, fill: T.s3, stroke: T.surface, strokeWidth: 2 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
        <div className="tablewrap short" style={{ marginTop: 18 }}>
          <table>
            <thead><tr><th>Month</th><th className="num">Signups</th><th className="num">Referrers</th><th className="num">First-timers</th><th className="num">Onboardings</th><th className="num">All onboardings</th><th className="num">Referral share</th><th className="num">Transactors</th><th className="num">Share rate</th></tr></thead>
            <tbody>
              {TRENDS.slice(-7).map((t) => (
                <tr key={t.ym} className={t.partial ? "hl" : ""}><td style={{ whiteSpace: "nowrap" }}>{t.month}{t.partial ? " (to date)" : ""}</td><td className="num">{fmt(t.signups)}</td><td className="num">{fmt(t.referrers)}</td><td className="num">{fmt(t.firstTimers)}</td><td className="num">{fmt(t.refOnboardings)}</td><td className="num">{fmt(t.allOnboardings)}</td><td className="num">{t.refShare}%</td><td className="num">{fmt(t.transactors)}</td><td className="num">{t.shareRate}%</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <Notes items={N.overview} title="What the trend says" />
      </section>
    </>
  );
}

function Campaign({ T, go }) {
  const [tab, setTab] = useState("mix");
  const maxRef = Math.max(...LADDER.map((r) => r.referrers), 1);
  const weeklyRows = WEEKLY.map((w) => ({ ...w, pre: w.period === "pre" ? w.signups : null, camp: w.period === "campaign" ? w.signups : null }));
  const ph = COMPANY ? COMPANY.camp : null;
  const claimed = CLAIMS.filter((c) => c.status === "Claimed");
  const claimedN = claimed.reduce((a, c) => a + c.count, 0);
  const lastWeek = DAILY.slice(-7), weekBefore = DAILY.slice(-14, -7);
  const wk = (rows, k) => rows.reduce((a, r) => a + r[k], 0);
  const wkChg = weekBefore.length === 7 ? chg(wk(lastWeek, "signups"), wk(weekBefore, "signups")) : null;
  const perDay = SNAPSHOT.campaignFullDays ? HEADLINE.signups / SNAPSHOT.campaignDay : null;
  const rungCards = MS.rungs.map((g, i) => {
    const reached = REFERRERS.filter((r) => r.pts >= g.at).length;
    const close = REFERRERS.filter((r) => r.pts < g.at && r.pts + (r.obs - r.acts) + (r.cobs - r.cacts) * (CPTS - 1) >= g.at).length;
    return { ...g, reached, close };
  });
  return (
    <>
      <div className="pagehead">
        <div>
          <h2 style={{ fontSize: 18 }}>{MS.label}: how the live campaign is doing</h2>
          <p className="lede"><b>{fmt(HEADLINE.signups)} signups from {fmt(HEADLINE.referrers)} referrers in {SNAPSHOT.campaignDay} days.</b> {fmt(HEADLINE.onboardings)} referees have onboarded ({HEADLINE.signupToOb}% of signups), {fmt(HEADLINE.companySignups)} of the signups are companies, and {claimedN} gift{claimedN === 1 ? "" : "s"} claimed so far.{wkChg !== null ? ` The last seven days brought ${fmt(wk(lastWeek, "signups"))} signups against ${fmt(wk(weekBefore, "signups"))} the week before.` : ""}</p>
        </div>
        <div className="count">
          <b>{SNAPSHOT.campaignEnded ? "Campaign ended" : `Day ${SNAPSHOT.campaignDay} of ${SNAPSHOT.campaignDays}`}</b>
          <span className="sub">{SNAPSHOT.campaignEnded ? `on ${SNAPSHOT.campaignEnd}` : `${SNAPSHOT.daysLeft} days left to sign referees up`}</span>
        </div>
      </div>

      <section className="first">
        <div className="rules">
          {rungCards.map((g) => (
            <div className="rule" key={g.at}>
              <span className="at">{g.at}</span>
              <div><b>{g.short || g.gift}</b><span>{g.at === 1 && COMPANY ? `Set of 3 suitcases if the first referral is a company. ` : ""}{g.reached} referrer{g.reached === 1 ? "" : "s"} there, {g.close} more would get there if everyone already onboarded pays.</span></div>
            </div>
          ))}
          {COMPANY && <div className="rule accent">
            <span className="at">×{COMPANY.points}</span>
            <div><b>A company counts as {COMPANY.points}</b><span>{COMPANY.types}. Live since {COMPANY.launchLabel}. <a href="#company" onClick={(e) => { e.preventDefault(); go("company"); }}>Company referrals tab</a></span></div>
          </div>}
        </div>
        <p className="note" style={{ marginTop: 10 }}>Referees must sign up between {MS.startLabel} and {MS.endLabel}{MS.deadlineLabel ? ` and make their first payment by ${MS.deadlineLabel}` : ""}. {MS.rules || ""} The referee always gets $30. Until 30 Nov the first gift was a 24K gold coin.</p>
      </section>

      <section>
        <div className="sechead"><h2>Campaign totals</h2><span className="note">Signups tagged to campaign {MS.campaignId} only. How many of these referees go on to pay is a guardrail, on the Onboarding quality tab.</span></div>
        <div className="stats">
          <Stat T={T} label="Signups" value={fmt(HEADLINE.signups)} hero sub={perDay ? `${perDay.toFixed(1)} a day` : ""} />
          <Stat T={T} label="Referrers" value={fmt(HEADLINE.referrers)} sub={`${HEADLINE.signupsPerReferrer} signups each`} />
          <Stat T={T} label="Onboarded" value={fmt(HEADLINE.onboardings)} sub={`${HEADLINE.signupToOb}% of signups`} />
          <Stat T={T} label="Company signups" value={fmt(HEADLINE.companySignups)} sub={`${pct(HEADLINE.companySignups, HEADLINE.signups, 0)} of signups; each counts ${CPTS} on the ladder`} />
          <Stat T={T} label="Gifts claimed" value={fmt(claimedN)} sub={claimed.map((c) => `${c.count} ${c.reward}`).join(", ") || "none yet"} />
        </div>
        {N.excluded && <p className="callout warn" style={{ marginTop: 16 }}>{N.excluded}</p>}
      </section>

      {ph && ph.post.days > 0 && <section>
        <div className="sechead"><h2>Before and after the company offer</h2><span className="note">Same campaign, two phases. Per-day numbers make them comparable; the second phase is still short.</span></div>
        <div className="tablewrap short"><table style={{ minWidth: 640 }}>
          <thead><tr><th>Phase</th><th className="num">Days</th><th className="num">Signups a day</th><th className="num">Company signups a day</th><th className="num">Company share</th><th className="num">Referrers</th><th className="num">Referred a company</th><th className="num">Onboarded</th></tr></thead>
          <tbody>
            {[["pre", `${MS.startLabel} to the day before ${COMPANY.launchLabel}`, "Gold coin first, every referral counts 1"], ["post", `Since ${COMPANY.launchLabel}`, "Suitcase first, companies count " + COMPANY.points]].map(([k, l, s]) => { const p = ph[k]; return (
              <tr key={k} className={k === "post" ? "hl" : ""}><td style={{ whiteSpace: "normal" }}>{l}<small style={{ display: "block", color: "var(--muted)", fontSize: 11.5 }}>{s}</small></td><td className="num">{p.days}</td><td className="num">{p.perDay ?? "n/a"}</td><td className="num">{p.cPerDay ?? "n/a"}</td><td className="num">{p.cShare == null ? "n/a" : `${p.cShare}%`}</td><td className="num">{fmt(p.referrers)}</td><td className="num">{fmt(p.cReferrers)}</td><td className="num">{fmt(p.onboarded)}</td></tr>); })}
          </tbody>
        </table></div>
      </section>}

      <section>
        <div className="sechead">
          <h2>Daily signups and onboardings</h2>
          <span className="note">{N.daily}</span>
        </div>
        <div className="chart" style={{ height: 270 }}>
          <ResponsiveContainer>
            <ComposedChart data={dailyWithAvg} margin={{ top: 14, right: 10, left: -18, bottom: 0 }} barGap={2}>
              <CartesianGrid vertical={false} stroke={T.grid} />
              <XAxis dataKey="day" {...axis(T)} interval="preserveStartEnd" minTickGap={28} />
              <YAxis {...axis(T)} />
              <Tooltip content={<Tip />} cursor={{ fill: T.wash }} />
              <Legend iconSize={10} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
              {COMPANY && DAILY.some((x) => x.day === COMPANY.launchLabel) && <ReferenceLine x={COMPANY.launchLabel} stroke={T.muted} strokeDasharray="3 3" label={{ value: "company offer", position: "insideTopLeft", fontSize: 11, fill: T.muted }} />}
              <Bar isAnimationActive={false} dataKey="signups" name="Signups" fill={T.s1} radius={[4, 4, 0, 0]} maxBarSize={22} />
              <Bar isAnimationActive={false} dataKey="onboardings" name="Onboardings" fill={T.s3} radius={[4, 4, 0, 0]} maxBarSize={22} />
              <Line isAnimationActive={false} dataKey="avg7" name="Signups, 7-day average" stroke={T.ink} strokeWidth={2} dot={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section>
        <div className="grid2">
          <div>
            <div className="sechead"><h2>Where referrers sit on the ladder</h2></div>
            {LADDER.map((r) => (
              <div className="rung" key={r.rung}>
                <div className="name">{r.rung}<small>{r.range} point{r.range === "1" ? "" : "s"}</small></div>
                <div className="fill" title={`${r.referrers} referrers, ${r.waiting} onboarded referees waiting to activate`}>
                  <i style={{ width: `${(r.referrers / maxRef) * 100}%` }} />
                  {r.waiting > 0 && <em style={{ left: `${(r.referrers / maxRef) * 100}%`, width: `${Math.min(100 - (r.referrers / maxRef) * 100, (r.waiting / maxRef) * 100)}%` }} />}
                </div>
                <div className="n">{r.referrers}</div>
              </div>
            ))}
            <div className="legend"><span><i />referrers on this rung</span><span><i className="hatch" />their onboarded referees still to pay</span></div>
            <p className="note" style={{ marginTop: 12 }}>Ladder points come from referees who make a first payment, so this part moves slowly and lags signups by weeks. {N.ladder}</p>
          </div>
          <div>
            <div className="sechead"><h2>Closest to the next gift</h2><span className="note">For Support and Sales to nudge.</span></div>
            {NUDGE.length === 0 ? <p className="note">Nobody has an activated referral yet.</p> : <table>
              <thead><tr><th>Referrer</th><th className="num">Points</th><th className="num">Waiting to pay</th><th style={{ paddingLeft: 16 }}>Next</th><th className="num">Needs</th></tr></thead>
              <tbody>
                {NUDGE.map((n) => (
                  <tr key={n.id}>
                    <td>{n.name ? <>{n.name} <span className="muted">{n.id}</span></> : <>Exporter {n.id}</>}{n.claimed && <> <span className="pill">claimed {n.claimed}</span></>}</td>
                    <td className="num" style={{ whiteSpace: "nowrap" }}>{n.pts}{n.cacts ? <span className="muted"> ({n.cacts} co.)</span> : null}</td>
                    <td className="num">{n.waiting || ""}</td>
                    <td style={{ paddingLeft: 16, whiteSpace: "nowrap" }}>{n.next}</td>
                    <td className="num">{n.needed}</td>
                  </tr>
                ))}
              </tbody>
            </table>}
          </div>
        </div>
      </section>

      <section>
        <div className="grid2">
          <div>
            <div className="sechead"><h2>Weekly signups, before and during</h2><span className="note">Grey weeks are the eight before launch.</span></div>
            <div className="chart" style={{ height: 200 }}>
              <ResponsiveContainer>
                <ComposedChart data={weeklyRows} margin={{ top: 10, right: 0, left: -18, bottom: 0 }} barGap={2}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="week" {...axis(T)} interval={1} />
                  <YAxis {...axis(T)} />
                  <Tooltip content={<Tip />} cursor={{ fill: T.wash }} />
                  <Legend iconSize={10} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
                  <Bar isAnimationActive={false} dataKey="pre" name="Before the campaign" fill={T.dim} radius={[4, 4, 0, 0]} maxBarSize={22} stackId="w" />
                  <Bar isAnimationActive={false} dataKey="camp" name="Campaign weeks" fill={T.s1} radius={[4, 4, 0, 0]} maxBarSize={22} stackId="w" />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="note" style={{ marginTop: 8 }}>Weeks start on Monday; the current week is partial. All referee signups, whichever campaign tagged them.</p>
          </div>
          <div>
            <div className="tabs" role="tablist">
              <button className={tab === "mix" ? "on" : ""} onClick={() => setTab("mix")}>Who is referring</button>
              <button className={tab === "claims" ? "on" : ""} onClick={() => setTab("claims")}>Claims</button>
              <button className={tab === "popup" ? "on" : ""} onClick={() => setTab("popup")}>Claim popup</button>
            </div>
            {tab === "mix" && (<>
              <div className="tablewrap short"><table className="compact" style={{ minWidth: 0 }}>
                <thead><tr><th>Referrer type</th><th className="num">Referrers</th><th className="num">Signups</th><th className="num">Each</th><th className="num">Onboarded</th><th className="num">OB %</th></tr></thead>
                <tbody>{NEW_VS_REPEAT.map((r) => (
                  <tr key={r.type}><td>{r.type}</td><td className="num">{r.referrers}</td><td className="num">{r.signups}</td><td className="num">{r.perRef.toFixed(2)}</td><td className="num">{r.onboarded}</td><td className="num">{r.obPct}%</td></tr>))}
                </tbody></table></div>
              <p className="note" style={{ marginTop: 10 }}>{N.mix}</p>
            </>)}
            {tab === "claims" && (<>
              <div className="tablewrap short"><table>
                <thead><tr><th>Reward</th><th className="num">At</th><th>Status</th><th className="num">Count</th><th>First</th><th>Last</th><th className="num">Avg points at claim</th></tr></thead>
                <tbody>{CLAIMS.map((c) => (
                  <tr key={c.reward + c.status}><td>{c.reward}</td><td className="num">{c.threshold}</td><td>{c.status}</td><td className="num">{c.count}</td><td>{c.first}</td><td>{c.last}</td><td className="num">{Number(c.avgAchieved).toFixed(1)}</td></tr>))}
                </tbody></table></div>
              <p className="note" style={{ marginTop: 10 }}>{N.claims}</p>
            </>)}
            {tab === "popup" && (<>
              <div className="stats" style={{ gridTemplateColumns: "1fr 1fr", marginBottom: 10 }}>
                <Stat T={T} label="Saw the campaign widget" value={fmtc(POPUP.widgetUniqueUsers)} sub={`unique users, ${POPUP.window}`} />
                <Stat T={T} label="Of them referred" value={pct(HEADLINE.referrers, POPUP.widgetUniqueUsers)} sub={`${HEADLINE.referrers} referrers`} />
              </div>
              <div className="rung"><div className="name">Opened claim popup</div><div className="fill"><i style={{ width: "100%" }} /></div><div className="n">{POPUP.claimCta}</div></div>
              <div className="rung"><div className="name">Took the gift<small>ends their climb</small></div><div className="fill"><i style={{ width: `${POPUP.claimCta ? (POPUP.claimConfirm / POPUP.claimCta) * 100 : 0}%` }} /></div><div className="n">{POPUP.claimConfirm}</div></div>
              <div className="rung"><div className="name">Chose to keep referring</div><div className="fill"><i style={{ width: `${POPUP.claimCta ? (POPUP.keepReferring / POPUP.claimCta) * 100 : 0}%` }} /></div><div className="n">{POPUP.keepReferring}</div></div>
              <p className="note" style={{ marginTop: 10 }}>{N.popupHeader}{POPUP.stale ? " Mixpanel did not answer on the last run, so these are the previous numbers." : ""}</p>
            </>)}
          </div>
        </div>
      </section>

      <section>
        <details className="more">
          <summary>Is the campaign moving people who never referred? Share rate by cohort, {LBL.now} to date against the same days in {LBL.prev}</summary>
          <div className="tablewrap short" style={{ marginTop: 14 }}>
            <table>
              <thead>
                <tr>
                  <th>Cohort</th><th className="num">Base</th>
                  <th className="num">Referrers {LBL.now}</th><th className="num">Share {LBL.now}</th>
                  <th className="num">Referrers {LBL.prev}</th><th className="num">Share {LBL.prev}</th>
                  <th style={{ paddingLeft: 24 }}>Change</th>
                </tr>
              </thead>
              <tbody>
                {COHORTS.map((c) => (
                  <tr key={c.id} className={c.indent ? "" : "parent"}>
                    <td className={c.indent ? "indent" : ""}>{c.id}&nbsp; {c.label}</td>
                    <td className="num">{fmt(c.base)}</td>
                    <td className="num">{c.refNow}</td>
                    <td className="num">{c.rateNow.toFixed(2)}%</td>
                    <td className="num">{c.refPrev}</td>
                    <td className="num">{c.ratePrev.toFixed(2)}%</td>
                    <td style={{ paddingLeft: 24, whiteSpace: "nowrap" }}>
                      <span className={`bar${(c.delta || 0) < 0 ? " neg" : ""}`} style={{ width: Math.min(90, Math.abs(c.delta || 0) * 1.1) }} />
                      <Delta v={c.delta} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="note" style={{ marginTop: 12 }}>Share rate = referrers in the window / users in the cohort. Payees excluded. {N.cohorts} <a href="#cohorts" onClick={(e) => { e.preventDefault(); go("cohorts"); }}>The full cohort grid</a></p>
        </details>
      </section>

      <section>
        <div className="sechead"><h2>Go deeper</h2></div>
        <div className="live three">
          <button className="livecard" onClick={() => go("referrers")}><div><b>Every referrer</b><span>{fmt(REFERRERS.length)} people, sortable, with each referee they brought.</span></div><span className="pill gray">list</span></button>
          <button className="livecard" onClick={() => go("quality")}><div><b>Onboarding quality</b><span>Do the referees this campaign brings finish onboarding and pay, as usual?</span></div><span className="pill gray">quality</span></button>
          <button className="livecard" onClick={() => go("campaigns")}><div><b>Against past campaigns</b><span>Every gift campaign since 2025 side by side.</span></div><span className="pill gray">history</span></button>
        </div>
      </section>
    </>
  );
}

function Gold({ T }) {
  if (!GOLD) return <section className="first"><p className="note">Gold coin data has not been collected yet. It appears after the next refresh.</p></section>;
  const f = GOLD.funnel, p = GOLD.pinned;
  const steps = [
    { lab: "Saw the campaign widget", sub: `unique users, ${GOLD.window}`, v: GOLD.widgetUsers },
    { lab: "Referred someone", sub: `${f.firstEverReferrers} for the first time ever`, v: f.referrers },
    { lab: "Referee signups", sub: `${(f.signups / Math.max(1, f.referrers)).toFixed(2)} per referrer`, v: f.signups, noShare: true },
    { lab: "Referees onboarded", sub: "completed onboarding", v: f.onboarded },
    { lab: "Referees activated", sub: "first settled payment", v: f.achieved },
    { lab: "Gold coins claimed", sub: "auto-claimed on activation", v: f.claimed },
  ];
  const ramp = T.ramp;
  const weeks = GOLD.weekly.map((w) => ({ ...w, label: w.week + (w.partial ? "*" : ""), rate: w.shareRate }));
  const pre = GOLD.weekly.filter((w) => !w.post), post = GOLD.weekly.filter((w) => w.post && !w.partial);
  const avg = (rows, k) => (rows.length ? rows.reduce((a, r) => a + (r[k] || 0), 0) / rows.length : null);
  const d2f = (() => {
    const buckets = [["0-1", 0, 1], ["2-3", 2, 3], ["4-5", 4, 5], ["6-7", 6, 7], ["8-10", 8, 10], ["11+", 11, 1e9]];
    return buckets.map(([lab, lo, hi]) => ({ bucket: lab, n: GOLD.daysToFirst.filter((x) => x.days >= lo && x.days <= hi).reduce((a, x) => a + x.n, 0) }));
  })();
  const daily = GOLD.daily.map((x) => ({ ...x, label: x.day + (x.partial ? "*" : "") }));
  return (
    <>
      <div className="pagehead">
        <div>
          <h2 style={{ fontSize: 18 }}>{GOLD.label}</h2>
          <p className="sub">{fmt(p.n)} activated users who had never referred were pinned to campaign {GOLD.campaignId} on {p.date} as a pilot.{GOLD.openToAllLabel ? ` Since ${GOLD.openToAllLabel} the coin is the offer for everyone (referrers still inside an Alexa window that month see the $30 default instead).` : ""} The first referee who completes a payment earns the referrer a {GOLD.reward}. One coin per referrer.{GOLD.endLabel ? ` New tagging stopped on ${GOLD.endLabel} when the ${MS.short || "November ladder"} went live with the coin as its first rung; the pins were removed that day, so the pilot group here is the frozen 16 Oct list. Referees already tagged to the coin still earn it when they pay.` : ""}</p>
        </div>
        <div className="count"><b>{GOLD.endLabel ? "Tagging ended" : `Day ${GOLD.dayN}`}</b><span className="sub">{GOLD.endLabel ? `${GOLD.startLabel} to ${GOLD.endLabel}` : `since ${GOLD.startLabel}`}</span></div>
      </div>

      <section className="first">
        <div className="stats">
          <Stat T={T} label="Pinned in the pilot" value={fmtc(p.n)} sub={`never-referrers, pinned ${p.date}${GOLD.openToAllLabel ? `; everyone since ${GOLD.openToAllLabel}` : ""}`} />
          <Stat T={T} label="Saw the gold coin widget" value={fmtc(GOLD.widgetUsers)} sub={GOLD.widgetUsers != null ? `unique users, ${GOLD.window}` : "Mixpanel unavailable"} />
          <Stat T={T} label="Referred under the coin" value={fmt(f.referrers)} hero sub={`${f.firstEverReferrers} had never referred before, ${f.signups} signups between them`} />
          <Stat T={T} label="Referees onboarded" value={fmt(f.onboarded)} sub={`${pct(f.onboarded, f.signups, 0)} of signups`} />
          <Stat T={T} label="Referees activated" value={fmt(f.achieved)} sub={`${pct(f.achieved, f.onboarded, 0)} of onboarded`} />
          <Stat T={T} label="Gold coins claimed" value={fmt(f.claimed)} sub="auto-claimed, no popup" />
        </div>
      </section>

      <section>
        <div className="grid32">
          <div>
            <div className="sechead"><h2>From offer to coin</h2><span className="note">Each bar is a share of the step above it.</span></div>
            <div className="funnel">
              {steps.map((s, i) => {
                const prev = i ? steps[i - 1].v : null;
                const share = s.v == null ? null : s.noShare ? 100 : prev ? Math.min(100, (100 * s.v) / prev) : 100;
                return (
                  <div className="step" key={s.lab}>
                    <div className="lab">{s.lab}<small>{s.sub}</small></div>
                    <div className="fill" title={share != null ? `${share.toFixed(1)}% of the step above` : ""}><i style={{ width: `${share == null ? 0 : Math.max(share, s.v ? 1.5 : 0)}%`, background: ramp[Math.min(i, ramp.length - 1)] }} /></div>
                    <div className="v">{s.v == null ? "n/a" : fmt(s.v)}<small>{i && share != null && !s.noShare ? `${share < 1 ? share.toFixed(2) : share.toFixed(1)}% of previous` : ""}</small></div>
                  </div>
                );
              })}
            </div>
          </div>
          <div>
            <div className="sechead"><h2>Did the offer move the pinned never-referrers?</h2><span className="note">Weekly referrers from the pinned pilot group only, as a share of those who transacted that week. The line marks the pin.</span></div>
            <div className="chart" style={{ height: 190 }}>
              <ResponsiveContainer>
                <ComposedChart data={weeks} margin={{ top: 10, right: 12, left: -18, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="label" {...axis(T)} interval={1} />
                  <YAxis {...axis(T)} tickFormatter={(v) => `${v}%`} />
                  <Tooltip content={<Tip fmtv={(v, k) => (k === "rate" ? `${v}%` : fmt(v))} />} cursor={{ stroke: T.axis }} />
                  <ReferenceLine x={GOLD.startLabel} stroke={T.muted} label={{ value: "pinned", position: "insideTopLeft", fontSize: 11, fill: T.muted }} />
                  <Line isAnimationActive={false} dataKey="rate" name="Share rate" stroke={T.s1} strokeWidth={2} dot={{ r: 3.5, fill: T.s1, stroke: T.surface, strokeWidth: 2 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <div className="stats" style={{ gridTemplateColumns: "1fr 1fr", marginTop: 10 }}>
              <Stat T={T} label="Before the pin, weekly average" value={avg(pre, "shareRate") != null ? `${avg(pre, "shareRate").toFixed(2)}%` : "n/a"} sub={`${avg(pre, "referrers") != null ? avg(pre, "referrers").toFixed(1) : "n/a"} referrers a week over ${pre.length} weeks`} />
              <Stat T={T} label="Since the pin, full weeks" value={avg(post, "shareRate") != null ? `${avg(post, "shareRate").toFixed(2)}%` : "n/a"} sub={post.length ? `${avg(post, "referrers").toFixed(1)} referrers a week over ${post.length} week${post.length === 1 ? "" : "s"}` : "no full week yet"} delta={avg(pre, "shareRate") && avg(post, "shareRate") != null ? (100 * (avg(post, "shareRate") - avg(pre, "shareRate"))) / avg(pre, "shareRate") : undefined} />
            </div>
          </div>
        </div>
      </section>

      <section>
        <div className="grid2">
          <div>
            <div className="sechead"><h2>Daily referee signups and onboardings</h2><span className="note">Every referral tagged to the coin. * today so far.</span></div>
            <div className="chart" style={{ height: 220 }}>
              <ResponsiveContainer>
                <ComposedChart data={daily} margin={{ top: 10, right: 8, left: -18, bottom: 0 }} barGap={2}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="label" {...axis(T)} interval="preserveStartEnd" minTickGap={14} />
                  <YAxis {...axis(T)} allowDecimals={false} />
                  <Tooltip content={<Tip />} cursor={{ fill: T.wash }} />
                  <Legend iconSize={10} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
                  {GOLD.openToAllLabel && <ReferenceLine x={GOLD.openToAllLabel} stroke={T.muted} strokeDasharray="3 3" label={{ value: "everyone", position: "insideTopLeft", fontSize: 11, fill: T.muted }} />}
                  <Bar isAnimationActive={false} dataKey="signups" name="Signups" fill={T.s1} radius={[4, 4, 0, 0]} maxBarSize={22}>
                    {daily.map((x) => <Cell key={x.date} fill={T.s1} opacity={x.partial ? 0.45 : 1} />)}
                  </Bar>
                  <Bar isAnimationActive={false} dataKey="onboarded" name="Onboarded" fill={T.s3} radius={[4, 4, 0, 0]} maxBarSize={22}>
                    {daily.map((x) => <Cell key={x.date} fill={T.s3} opacity={x.partial ? 0.45 : 1} />)}
                  </Bar>
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div>
            <div className="sechead"><h2>Days from the pin to the first referral</h2><span className="note">Pinned pilot group: how quickly the offer turned into action.</span></div>
            <div className="chart" style={{ height: 220 }}>
              <ResponsiveContainer>
                <BarChart data={d2f} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="bucket" {...axis(T)} />
                  <YAxis {...axis(T)} allowDecimals={false} />
                  <Tooltip content={<Tip />} cursor={{ fill: T.wash }} />
                  <Bar isAnimationActive={false} dataKey="n" name="Referrers" fill={T.s1} radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </section>

      <section>
        <div className="grid2">
          <div>
            <div className="sechead"><h2>Coins claimed</h2></div>
            {GOLD.claims.length ? (
              <div className="tablewrap short"><table>
                <thead><tr><th>Date</th><th>Referrer</th><th>Status</th><th>How</th></tr></thead>
                <tbody>{GOLD.claims.map((c) => <tr key={c.id}><td>{c.date}</td><td>Exporter {c.id}</td><td>{c.status === "CLAIMED" ? "Claimed" : c.status}</td><td>{c.source === "AUTO" ? "Automatic on activation" : c.source}</td></tr>)}</tbody>
              </table></div>
            ) : <p className="note">No coins claimed yet.</p>}
          </div>
          <div>
            <div className="sechead"><h2>Week by week</h2><span className="note">* partial week.</span></div>
            <div className="tablewrap short"><table>
              <thead><tr><th>Week of</th><th className="num">Referrers</th><th className="num">Signups</th><th className="num">Onboarded</th><th className="num">Activated</th><th className="num">Transacted</th><th className="num">Share rate</th></tr></thead>
              <tbody>{weeks.map((w) => <tr key={w.ws} className={w.post ? "hl" : ""}><td>{w.label}</td><td className="num">{w.referrers}</td><td className="num">{w.signups}</td><td className="num">{w.onboarded}</td><td className="num">{w.achieved}</td><td className="num">{fmt(w.transactors)}</td><td className="num">{w.shareRate != null ? `${w.shareRate}%` : "n/a"}</td></tr>)}</tbody>
            </table></div>
          </div>
        </div>
        <Notes items={N.gold} title="Reading the gold coin numbers" />
      </section>
    </>
  );
}

function Referrers() {
  return (
    <section className="first">
      <div className="pagehead" style={{ marginTop: 0 }}>
        <div><h2 style={{ fontSize: 18 }}>Every referrer on the {MS.label}</h2><p className="sub">Campaign {MS.campaignId} only. Onboarded and activated dates are the referrer's own. Points are activated referrals with each company counted {CPTS} times. Cohort is based on referral history before {MS.startLabel}.</p></div>
      </div>
      <ReferrerTable />
      <Notes items={N.referrers} title="What the table says" />
    </section>
  );
}

function Quality({ T }) {
  const prev = LBL.prev, now = LBL.now;
  const tr = TRENDS.map((t) => ({ ...t, label: t.month + (t.partial ? "*" : ""), actPerOb: t.refOnboardings ? +(100 * t.refActivations / t.refOnboardings).toFixed(1) : null }));
  const lastFull = TRENDS.filter((t) => !t.partial).slice(-1)[0] || {};
  const prev3 = TRENDS.filter((t) => !t.partial).slice(-4, -1);
  const avgPrev3 = (k) => (prev3.length ? prev3.reduce((x, t) => x + (t[k] || 0), 0) / prev3.length : null);
  const coh = COMPANY ? COMPANY.cohort : [];
  const cohTot = coh.reduce((x, r) => ({ s: x.s + r.signups, o: x.o + r.onboarded, a: x.a + r.activated }), { s: 0, o: 0, a: 0 });
  const matureWk = QUALITY.length > 1 ? QUALITY[QUALITY.length - 2] : QUALITY[0];   // the newest week has not had seven days yet
  return (
    <>
      <div className="pagehead">
        <div>
          <h2 style={{ fontSize: 18 }}>Onboarding quality: the guardrails</h2>
          <p className="lede"><b>The daily tabs count signups and onboardings. This tab checks those referees are real customers:</b> do they finish onboarding quickly, do they go on to make a first payment, and are they the kind of business we want. These numbers move slowly; look once a week, or when signups jump and you want to know if they are any good.</p>
        </div>
      </div>

      <section className="first">
        <div className="stats">
          <Stat T={T} label="Signups that onboarded, live campaign" value={`${HEADLINE.signupToOb}%`} hero sub={`${fmt(HEADLINE.onboardings)} of ${fmt(HEADLINE.signups)} on the ${MS.short || "ladder"}; the newest signups are still finishing`} />
          {matureWk && <Stat T={T} label={`Onboarded within 7 days, week of ${matureWk.week}`} value={`${matureWk.ob7d}%`} sub={`${fmt(matureWk.signups)} campaign signups that week; ${matureWk.ob1d}% within a day`} />}
          {cohTot.s > 0 && <Stat T={T} label="Onboarded referees who paid" value={pct(cohTot.a, cohTot.o)} sub={`referee signups ${COMPANY.cohortWindow}: ${fmt(cohTot.a)} of ${fmt(cohTot.o)} onboarded have made a first payment`} />}
          <Stat T={T} label={`Referral activations, ${lastFull.month || "last month"}`} value={fmt(lastFull.refActivations)} sub={`first payments by referees that month; the three months before averaged ${avgPrev3("refActivations") == null ? "n/a" : Math.round(avgPrev3("refActivations"))}`} spark={TRENDS.slice(-12).map((t) => t.refActivations)} />
        </div>
        <Notes items={N.guardrail} title="Are the guardrails holding?" />
      </section>

      <section>
        <div className="grid2">
          <div>
            <div className="sechead"><h2>Referral onboardings and activations by month</h2><span className="note">Each counted in the month it happened, one referee on their first referrer. * month to date.</span></div>
            <div className="chart" style={{ height: 240 }}>
              <ResponsiveContainer>
                <ComposedChart data={tr} margin={{ top: 12, right: 8, left: -14, bottom: 0 }} barGap={2}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="label" {...axis(T)} interval={1} />
                  <YAxis {...axis(T)} tickFormatter={fmtc} />
                  <Tooltip content={<Tip />} cursor={{ fill: T.wash }} />
                  <Legend iconSize={10} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
                  <Bar isAnimationActive={false} dataKey="refOnboardings" name="Onboardings" fill={T.s3} radius={[3, 3, 0, 0]} maxBarSize={18} />
                  <Bar isAnimationActive={false} dataKey="refActivations" name="Activations" fill={T.s2} radius={[3, 3, 0, 0]} maxBarSize={18} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="note" style={{ marginTop: 8 }}>A referee usually pays days or weeks after onboarding, so a month's activations mostly come from earlier months' onboardings. Read the trend, not the ratio of a single month.</p>
          </div>
          <div>
            <div className="sechead"><h2>How fast campaign signups onboard</h2><span className="note">By the week the referee signed up on the live campaign. The newest weeks are still filling in.</span></div>
            <div className="tablewrap short"><table className="compact" style={{ minWidth: 0 }}>
              <thead><tr><th>Signup week</th><th className="num">Signups</th><th className="num">Onboarded in 1 day</th><th className="num">In 7 days</th><th className="num">So far</th><th className="num">Paid, of onboarded</th><th className="num">Median days onboarded to paid</th></tr></thead>
              <tbody>{QUALITY.map((q) => (
                <tr key={q.week}><td>{q.week}</td><td className="num">{q.signups}</td><td className="num">{q.ob1d}%</td><td className="num">{q.ob7d}%</td><td className="num">{q.obSoFar}%</td><td className="num">{q.actOfOb}%</td><td className="num">{q.medianDays ?? "n/a"}</td></tr>))}
              </tbody></table></div>
            <p className="note" style={{ marginTop: 10 }}>{N.weeklyQuality}</p>
          </div>
        </div>
      </section>

      {coh.length > 0 && <section>
        <div className="sechead"><h2>Company against individual referees</h2><span className="note">Referee signups from {COMPANY.cohortWindow}, where they stand today. The latest month has had less time to pay, for both groups alike.</span></div>
        <div className="tablewrap short"><table className="compact" style={{ minWidth: 0 }}>
          <thead><tr><th>Referee type</th><th className="num">Signups</th><th className="num">Onboarded</th><th className="num">Signup to onboarded</th><th className="num">Paid</th><th className="num">Onboarded to paid</th><th className="num">Signup to paid</th></tr></thead>
          <tbody>{coh.map((r) => <tr key={r.key} className={r.key === "C" ? "hl" : ""}><td>{r.label}</td><td className="num">{fmt(r.signups)}</td><td className="num">{fmt(r.onboarded)}</td><td className="num">{r.obRate == null ? "n/a" : `${r.obRate}%`}</td><td className="num">{fmt(r.activated)}</td><td className="num">{r.actRate == null ? "n/a" : `${r.actRate}%`}</td><td className="num">{r.signupToAct == null ? "n/a" : `${r.signupToAct}%`}</td></tr>)}</tbody>
        </table></div>
      </section>}

      <section>
        <div className="sechead"><h2>Are campaign referees different from the referees we usually get?</h2><span className="note">{N.qualityHeader}</span></div>
        <h3>Funnel by source</h3>
      <div className="tablewrap short"><table style={{ marginBottom: 6 }}>
        <thead><tr><th>Referees from</th><th className="num">Signups</th><th className="num">Onboarded in 1 day</th><th className="num">In 7 days</th><th className="num">Onboarded 10+ days ago</th><th className="num">Active within 10 days</th><th className="num">Median first settlement</th></tr></thead>
        <tbody>{Q_FUNNEL.map((r) => (
          <tr key={r.src}><td>{r.src}</td><td className="num">{fmt(r.n)}</td><td className="num">{r.ob1d}%</td><td className="num">{r.ob7d}%</td><td className="num">{r.matureN}</td><td className="num">{r.act10 == null ? "n/a" : `${r.act10}%`}</td><td className="num">{r.medianFirstInr ? `$${fmt(Math.round(r.medianFirstInr / FX))}` : "n/a"}</td></tr>))}
        </tbody></table></div>
      <p className="note">{N.qualityWindow}</p>
      <div className="grid2" style={{ marginTop: 22 }}>
        <div>
          <h3>Business type of onboarded referees</h3>
          <div className="tablewrap short"><table>
            <thead><tr><th>Type</th><th className="num">{prev}</th><th className="num">Share</th><th className="num">{now}</th><th className="num">Share</th><th className="num">Active 10d, {prev}</th><th className="num">{now}</th></tr></thead>
            <tbody>{Q_BT.map((r) => (
              <tr key={r.bt}><td>{r.bt}</td><td className="num">{fmt(r.preN)}</td><td className="num">{r.preShare == null ? "n/a" : `${r.preShare}%`}</td><td className="num">{fmt(r.cN)}</td><td className="num">{r.cShare == null ? "n/a" : `${r.cShare}%`}</td><td className="num">{r.preAct == null ? "n/a" : `${r.preAct}%`}</td><td className="num">{r.cAct === null || r.cAct === undefined ? <span className="muted">n/a</span> : `${r.cAct}%`}</td></tr>))}
            </tbody></table></div>
        </div>
        <div>
          <h3>Stated monthly volume of onboarded referees</h3>
          <div className="tablewrap short"><table>
            <thead><tr><th>Stated at signup</th><th className="num">{prev}</th><th className="num">Share</th><th className="num">{now}</th><th className="num">Share</th><th className="num">Active 10d, {prev}</th><th className="num">{now}</th></tr></thead>
            <tbody>{Q_VOL.map((r) => (
              <tr key={r.vol}><td>{r.vol}</td><td className="num">{fmt(r.preN)}</td><td className="num">{r.preShare == null ? "n/a" : `${r.preShare}%`}</td><td className="num">{fmt(r.cN)}</td><td className="num">{r.cShare == null ? "n/a" : `${r.cShare}%`}</td><td className="num">{r.preAct == null ? "n/a" : `${r.preAct}%`}</td><td className="num">{r.cAct === null || r.cAct === undefined ? <span className="muted">n/a</span> : `${r.cAct}%`}</td></tr>))}
            </tbody></table></div>
        </div>
      </div>
      <Notes items={N.refereeQuality} title="Early read on quality" />
      </section>
    </>
  );
}

function Campaigns({ T }) {
  const rows = CAMPAIGNS.filter((c) => !c.partner && (c.signups > 0 || c.live));
  const partners = CAMPAIGNS.filter((c) => c.partner);
  const chartRows = rows.filter((c) => c.id !== 16).map((c) => ({ ...c, name: c.label.replace("Group A: ", "").replace(" (Moonshot)", "") }));
  return (
    <>
      <div className="pagehead">
        <div><h2 style={{ fontSize: 18 }}>Every gift campaign since 2025</h2><p className="sub">Signups tagged to each campaign at the referee's signup, internal and flagged ids excluded. Referees keep earning the gift of the campaign they were tagged under, so ended campaigns still gain activations. Group A campaigns were offered only to never-referrers.</p></div>
      </div>
      <section className="first">
        <div className="tablewrap short">
          <table>
            <thead><tr><th>Campaign</th><th>Gift</th><th>From</th><th>To</th><th className="num">Days</th><th className="num">Signups</th><th className="num">Per day</th><th className="num">Referrers</th><th className="num">Onboarded</th><th className="num">OB %</th><th className="num">Activated</th><th className="num">Act %</th><th className="num">Gifts claimed</th></tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className={c.live ? "hl" : ""}>
                  <td>{c.label} {c.live && <span className="pill live">live</span>}</td><td>{c.gift}</td><td>{c.startLabel}</td><td>{c.endLabel}</td>
                  <td className="num">{c.days}</td><td className="num">{fmt(c.signups)}</td><td className="num">{c.perDay.toFixed(1)}</td><td className="num">{fmt(c.referrers)}</td>
                  <td className="num">{fmt(c.onboarded)}</td><td className="num">{c.obRate == null ? "n/a" : `${c.obRate}%`}</td><td className="num">{fmt(c.achieved)}</td><td className="num">{c.actRate == null ? "n/a" : `${c.actRate}%`}</td>
                  <td className="num">{c.id === 16 ? "cash" : fmt(c.claimed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section>
        <div className="grid2">
          <div>
            <div className="sechead"><h2>Signups per day while live</h2><span className="note">Live campaigns in blue. The default program is left out: it runs all the time.</span></div>
            <div className="chart" style={{ height: 34 * chartRows.length + 30 }}>
              <ResponsiveContainer>
                <BarChart data={chartRows} layout="vertical" margin={{ top: 4, right: 40, left: 10, bottom: 0 }}>
                  <CartesianGrid horizontal={false} stroke={T.grid} />
                  <XAxis type="number" {...axis(T)} />
                  <YAxis type="category" dataKey="name" {...axis(T)} width={150} />
                  <Tooltip content={<Tip fmtv={(v) => v.toFixed(1)} />} cursor={{ fill: T.wash }} />
                  <Bar isAnimationActive={false} dataKey="perDay" name="Signups per day" radius={[0, 4, 4, 0]} maxBarSize={18} label={{ position: "right", fontSize: 11.5, fill: T.ink2, formatter: (v) => v.toFixed(1) }}>
                    {chartRows.map((c) => <Cell key={c.id} fill={c.live ? T.s1 : T.dim} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div>
            <div className="sechead"><h2>Activation rate of onboarded referees</h2><span className="note">Older campaigns have had longer to mature.</span></div>
            <div className="chart" style={{ height: 34 * chartRows.length + 30 }}>
              <ResponsiveContainer>
                <BarChart data={chartRows} layout="vertical" margin={{ top: 4, right: 40, left: 10, bottom: 0 }}>
                  <CartesianGrid horizontal={false} stroke={T.grid} />
                  <XAxis type="number" {...axis(T)} domain={[0, 100]} tickFormatter={(v) => `${v}%`} />
                  <YAxis type="category" dataKey="name" {...axis(T)} width={150} />
                  <Tooltip content={<Tip fmtv={(v) => `${v}%`} />} cursor={{ fill: T.wash }} />
                  <Bar isAnimationActive={false} dataKey="actRate" name="Activated of onboarded" radius={[0, 4, 4, 0]} maxBarSize={18} label={{ position: "right", fontSize: 11.5, fill: T.ink2, formatter: (v) => `${v}%` }}>
                    {chartRows.map((c) => <Cell key={c.id} fill={c.live ? T.s3 : T.dim} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
        <Notes items={N.campaigns} title="How the campaigns compare" />
      </section>
      {partners.length > 0 && <section>
        <div className="sechead"><h2>Partner and community links</h2><span className="note">Referral links handed to partners and communities, each with its own campaign tag. Not gift campaigns, so not in the charts above.</span></div>
        <div className="tablewrap short"><table>
          <thead><tr><th>Link</th><th>Created</th><th className="num">Signups</th><th className="num">Onboarded</th><th className="num">OB %</th><th className="num">Activated</th><th className="num">Act %</th></tr></thead>
          <tbody>{partners.map((c) => (
            <tr key={c.id}><td>{c.label} <span className="muted">{c.id}</span></td><td>{c.startLabel}</td><td className="num">{fmt(c.signups)}</td><td className="num">{fmt(c.onboarded)}</td><td className="num">{c.obRate == null ? "n/a" : `${c.obRate}%`}</td><td className="num">{fmt(c.achieved)}</td><td className="num">{c.actRate == null ? "n/a" : `${c.actRate}%`}</td></tr>))}
          </tbody></table></div>
      </section>}
    </>
  );
}

// ============================================================================
// MONTH PROJECTION
// ============================================================================


function MonthProjection({ T }) {
  if (!MONTH) return <section className="first"><p className="note">Month projection data has not been collected yet. It appears after the next refresh.</p></section>;
  const M = MONTH, P = M.proj, pipe = M.pipeline || {};
  const metrics = [["signups", "Signups"], ["onboardings", "Onboardings"], ["coins", "First gifts"], ["firstTimers", "First-timers"]];
  const [metric, setMetric] = useState("signups");
  const pm = P[metric];
  const prevNames = M.prev.map((m) => m.month);
  const dimColors = [T.dim, T.axis, T.muted];
  const chartRows = useMemo(() => {
    const rows = [];
    const lastFull = M.fullDays;
    const curCum = pm.cum;
    for (let dom = 1; dom <= M.daysInMonth; dom++) {
      const r = { dom };
      if (dom <= lastFull) r.cur = curCum[dom - 1];
      if (dom === M.daysInMonth && pm.projected != null && lastFull > 0) r.proj = pm.projected;
      if (dom === lastFull && lastFull > 0) r.proj = curCum[dom - 1];
      if (dom === lastFull + 1 && dom <= M.daysInMonth && M.daily[dom - 1]) r.today = (curCum[lastFull - 1] || 0) + M.daily[dom - 1][metric];
      M.prev.forEach((m) => { if (dom <= m.days) r[m.month] = m.cum[metric][dom - 1]; });
      rows.push(r);
    }
    return rows;
  }, [metric]);
  const rangeTxt = (p) => (p.dayShare ? `range ${fmt(p.dayShare.low)} to ${fmt(p.dayShare.high)}` : p.avg7 != null ? `last seven days at ${p.avg7} a day` : "no projection yet");
  const projTxt = (p) => (p.projected == null ? "no projection yet" : `projecting about ${fmt(p.projected)}, ${rangeTxt(p)}`);
  const prevTxt = (k) => M.prev.map((m) => `${m.month} ${fmt(m.full[k])}`).join(", ");
  const sameDays = (k) => M.prev[M.prev.length - 1] ? `${fmt(M.prev[M.prev.length - 1].firstN[k])} by the same day in ${M.prev[M.prev.length - 1].month}` : "";
  const delta = (k) => { const last = M.prev[M.prev.length - 1]; return last && last.firstN[k] ? (100 * (P[k].toDate - last.firstN[k])) / last.firstN[k] : null; };
  const daily = M.daily.map((x) => ({ ...x, label: x.day + (x.partial ? "*" : "") }));
  const cost = (n) => (M.unitCostInr && n != null ? ` (about ${fmtc(Math.round((n * M.unitCostInr) / 1000))}K rupees at ${fmt(M.unitCostInr)} a coin)` : "");
  const groups = M.groups || [], gTot = { referrers: sumBy(groups, "referrers"), signups: sumBy(groups, "signups"), onboarded: sumBy(groups, "onboarded"), achieved: sumBy(groups, "achieved"), coins: sumBy(groups, "coins") };
  const tags = M.tags || [], tTot = sumBy(tags, "signups");
  const tagNote = (t) => (t.id === MS.campaignId ? "The live offer" : t.id === 29 ? "The gold coin campaign, ended 23 Nov" : t.id === 16 ? "Referrers still inside an Alexa window this month see the $30 default instead" : t.id === 26 ? "Leftover tags from the ladder" : "");
  return (
    <>
      <div className="pagehead">
        <div>
          <h2 style={{ fontSize: 18 }}>{M.monthName}: where the month lands</h2>
          <p className="sub">{`Every referral in ${M.monthName}, whichever campaign tagged it. First gifts are the first-rung gift of the ladder: a gold coin until 30 Nov, a Mokobara suitcase since. `}{M.fullDays} full day{M.fullDays === 1 ? "" : "s"} in, {M.daysLeft} to go including today. Projections scale the days so far by how much of each of the last three months had landed by the same day; where those months have nothing to compare with, the last seven days are run forward instead. Early in the month every number here is a guess.</p>
        </div>
        <div className="count"><b>Day {M.fullDays + 1}</b><span className="sub">of {M.daysInMonth}</span></div>
      </div>

      <section className="first">
        <div className="stats">
          <Stat T={T} label={`${M.monthShort} referral signups so far`} value={fmt(P.signups.toDate + P.signups.todaySoFar)} hero sub={`${projTxt(P.signups)}. ${sameDays("signups")}`} delta={delta("signups")} />
          <Stat T={T} label="Referral onboardings" value={fmt(P.onboardings.toDate + P.onboardings.todaySoFar)} sub={`${projTxt(P.onboardings)}${M.target ? `, target ${fmt(M.target)}` : ""}. ${sameDays("onboardings")}`} delta={delta("onboardings")} />
          <Stat T={T} label={`First gifts claimed in ${M.monthShort}`} value={fmt(P.coins.toDate + P.coins.todaySoFar)} sub={`${projTxt(P.coins)}${cost(P.coins.projected)}. ${fmt(pipe.coinsTotal)} coins and suitcases since October`} />
          <Stat T={T} label="First-time referrers" value={fmt(P.firstTimers.toDate + P.firstTimers.todaySoFar)} sub={`${projTxt(P.firstTimers)}. ${sameDays("firstTimers")}`} delta={delta("firstTimers")} />
          <Stat T={T} label="First gifts the pipeline could still pay" value={fmt(pipe.eventualCoins)} sub={pipe.eventualCoins != null ? `eventual total if ${Math.round(100 * pipe.baseline)}% of referees go on to pay, as past cohorts did${cost(pipe.eventualCoins)}` : "n/a"} />
        </div>
      </section>

      <section>
        <div className="sechead">
          <h2>{PACE.monthName} referral onboardings against target</h2>
          <span className="note">Every referral onboarding, flagged referrers included, so it lines up with the monthly target. {COMPANY && COMPANY.proj.target ? `The company part of it (target ${COMPANY.proj.target}) is on the Company referrals tab.` : ""}</span>
        </div>
        <PaceTrack />
        <p className="note" style={{ marginTop: 22 }}>{N.pace}</p>
      </section>

      <section>
        <div className="sechead">
          <h2>Running total against the last three months</h2>
          <span className="note">Solid line: this month. Dashed: the straight path to the projection. Grey: {prevNames.join(", ")} on the same day of their month.</span>
        </div>
        <div className="tabs" role="tablist" style={{ marginTop: 4 }}>
          {metrics.map(([k, l]) => <button key={k} role="tab" aria-selected={metric === k} className={metric === k ? "on" : ""} onClick={() => setMetric(k)}>{l}</button>)}
        </div>
        <div className="chart" style={{ height: 280 }}>
          <ResponsiveContainer>
            <ComposedChart data={chartRows} margin={{ top: 12, right: 16, left: -14, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={T.grid} />
              <XAxis dataKey="dom" {...axis(T)} interval={1} tickFormatter={(v) => (v % 5 === 0 || v === 1 ? `${v} ${M.monthShort}` : "")} />
              <YAxis {...axis(T)} tickFormatter={fmtc} allowDecimals={false} />
              <Tooltip content={<Tip />} cursor={{ stroke: T.axis }} labelFormatter={(v) => `Day ${v}`} />
              <Legend iconType="plainline" iconSize={14} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
              {M.prev.map((m, i) => <Line key={m.month} isAnimationActive={false} dataKey={m.month} name={m.month} stroke={dimColors[i]} strokeWidth={1.5} dot={false} connectNulls />)}
              <Line isAnimationActive={false} dataKey="proj" name={`Projected ${M.monthShort}`} stroke={T.s1} strokeWidth={2} strokeDasharray="5 4" dot={{ r: 3.5, fill: T.surface, stroke: T.s1, strokeWidth: 2 }} connectNulls />
              <Line isAnimationActive={false} dataKey="cur" name={`${M.monthShort} so far`} stroke={T.s1} strokeWidth={2.5} dot={{ r: 3, fill: T.s1, stroke: T.surface, strokeWidth: 2 }} activeDot={{ r: 5 }} />
              <Line isAnimationActive={false} dataKey="today" name="Today so far" stroke={T.s1} strokeWidth={0} dot={{ r: 3.5, fill: T.surface, stroke: T.s1, strokeWidth: 1.5 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <div className="tablewrap short" style={{ marginTop: 14 }}>
          <table style={{ minWidth: 980 }} className="projtable">
            <thead><tr><th>Metric</th><th className="num">To date</th><th className="num">Today</th><th className="num">Per day, last 7</th><th className="num">Straight line</th><th className="num">By day-share (range)</th><th className="num">Projected</th>{M.prev.map((m) => <th key={m.month} className="num">{m.month} by day {M.fullDays}</th>)}{M.prev.map((m) => <th key={m.month + "f"} className="num">{m.month} full</th>)}</tr></thead>
            <tbody>
              {metrics.map(([k]) => { const p = P[k]; return (
                <tr key={k} className={k === metric ? "hl" : ""}>
                  <td>{p.label}</td><td className="num">{fmt(p.toDate)}</td><td className="num">{fmt(p.todaySoFar)}</td><td className="num">{p.avg7 == null ? "n/a" : p.avg7.toFixed(1)}</td>
                  <td className="num">{fmt(p.straight)}</td><td className="num">{p.dayShare ? `${fmt(p.dayShare.mid)} (${fmt(p.dayShare.low)} to ${fmt(p.dayShare.high)})` : "n/a"}</td>
                  <td className="num"><b>{fmt(p.projected)}</b></td>
                  {M.prev.map((m) => <td key={m.month} className="num">{fmt(m.firstN[k])}</td>)}
                  {M.prev.map((m) => <td key={m.month + "f"} className="num">{fmt(m.full[k])}</td>)}
                </tr>); })}
            </tbody>
          </table>
        </div>
        <p className="note" style={{ marginTop: 8 }}>Straight line: the average full day so far, times {M.daysInMonth} days. By day-share: {M.monthShort} to date divided by the share of each previous month that had landed by day {M.fullDays}; the range is the most and least front-loaded of those months. Projected uses day-share when the previous months have the metric, else the last seven days run forward. Onboardings and activations count each referee once, on their first referrer; first gifts are claims, one per referrer.</p>
      </section>

      <section>
        <div className="grid2">
          <div>
            <div className="sechead"><h2>Who is referring this month</h2><span className="note">Pinned: the never-referrers offered the coin in the October pilot. Everyone else sees the coin since {M.openToAllLabel || "the campaign opened"}.</span></div>
            <div className="tablewrap short"><table>
              <thead><tr><th>Group</th><th className="num">Referrers</th><th className="num">Signups</th><th className="num">Onboarded</th><th className="num">First gifts</th></tr></thead>
              <tbody>
                {groups.map((g) => <tr key={g.key}><td>{g.label}</td><td className="num">{fmt(g.referrers)}</td><td className="num">{fmt(g.signups)}</td><td className="num">{fmt(g.onboarded)}</td><td className="num">{fmt(g.coins)}</td></tr>)}
                <tr className="hl"><td><b>All referrers this month</b></td><td className="num"><b>{fmt(gTot.referrers)}</b></td><td className="num"><b>{fmt(gTot.signups)}</b></td><td className="num"><b>{fmt(gTot.onboarded)}</b></td><td className="num"><b>{fmt(gTot.coins)}</b></td></tr>
              </tbody>
            </table></div>
          </div>
          <div>
            <div className="sechead"><h2>Which offer tagged the signups</h2><span className="note">The campaign stamped on each referral at signup decides the referrer's reward.</span></div>
            <div className="tablewrap short"><table>
              <thead><tr><th>Campaign</th><th className="num">Signups</th><th className="num">Share</th><th className="num">Referrers</th></tr></thead>
              <tbody>{tags.map((t) => <tr key={t.id}><td>{t.label}<small style={{ display: "block", color: "var(--muted)", fontSize: 11.5 }}>{tagNote(t)}</small></td><td className="num">{fmt(t.signups)}</td><td className="num">{pct(t.signups, tTot, 0)}</td><td className="num">{fmt(t.referrers)}</td></tr>)}</tbody>
            </table></div>
          </div>
        </div>
      </section>

      <section>
        <div className="grid2">
          <div>
            <div className="sechead"><h2>Day by day this month</h2><span className="note">* today so far. First gifts can come from referrals made in earlier months.</span></div>
            <div className="chart" style={{ height: 230 }}>
              <ResponsiveContainer>
                <ComposedChart data={daily} margin={{ top: 10, right: 8, left: -18, bottom: 0 }} barGap={1}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="label" {...axis(T)} interval="preserveStartEnd" minTickGap={14} />
                  <YAxis {...axis(T)} allowDecimals={false} />
                  <Tooltip content={<Tip />} cursor={{ fill: T.wash }} />
                  <Legend iconSize={10} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
                  <Bar isAnimationActive={false} dataKey="signups" name="Signups" fill={T.s1} radius={[3, 3, 0, 0]} maxBarSize={16}>{daily.map((x) => <Cell key={x.date} fill={T.s1} opacity={x.partial ? 0.45 : 1} />)}</Bar>
                  <Bar isAnimationActive={false} dataKey="onboardings" name="Onboardings" fill={T.s3} radius={[3, 3, 0, 0]} maxBarSize={16}>{daily.map((x) => <Cell key={x.date} fill={T.s3} opacity={x.partial ? 0.45 : 1} />)}</Bar>
                  <Bar isAnimationActive={false} dataKey="coins" name="First gifts" fill={T.s4} radius={[3, 3, 0, 0]} maxBarSize={16}>{daily.map((x) => <Cell key={x.date} fill={T.s4} opacity={x.partial ? 0.45 : 1} />)}</Bar>
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div>
            <div className="sechead"><h2>The first-gift pipeline</h2><span className="note">Every referrer on the gold coin campaign or the ladder so far, whichever month they referred in.</span></div>
            <div className="stats" style={{ gridTemplateColumns: "1fr 1fr" }}>
              <Stat T={T} label="First gifts claimed so far" value={fmt(pipe.coinsTotal)} sub={`${fmt(P.coins.toDate + P.coins.todaySoFar)} of them in ${M.monthShort}${cost(pipe.coinsTotal)}`} />
              <Stat T={T} label="Referrers with a referee waiting to pay" value={fmt(pipe.referrersWaiting)} sub={`${fmt(pipe.refereesWaiting)} onboarded referees not yet paid; each referrer here is one payment from a gift`} />
              <Stat T={T} label="Referrers with nobody onboarded yet" value={fmt(pipe.referrersNoOnboard)} sub={`${fmt(pipe.signupsNoOnboard)} signups still to finish onboarding`} />
              <Stat T={T} label="Eventual first gifts, estimate" value={fmt(pipe.eventualCoins)} sub={pipe.eventualCoins != null ? `${fmt(pipe.referrersNoCoin)} referrers without a coin, ${fmt(pipe.signupsNoCoin)} signups between them, at a ${Math.round(100 * pipe.baseline)}% chance each signup pays${cost(pipe.eventualCoins)}` : "n/a"} />
            </div>
          </div>
        </div>
        <Notes items={N.month} title={`Reading ${M.monthName}`} />
      </section>
    </>
  );
}

// ============================================================================
// SHARED DATA FOR THE DAILY TABS
// ============================================================================

const GRID = D.GRID || null;
const EVENTS = D.EVENTS || [];

// ============================================================================
// DAILY and WEEKLY: pick one or several days (last 30, today included) or weeks (last 12, this one included)
// and read them against a normal stretch of the same days.
// ============================================================================

const DOW_FULL = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday" };
const DOW_ORDER = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const sumK = (rows, k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
const chg = (a, b) => (b ? (100 * (a - b)) / b : null);
const tone = (c) => (c === null || c === undefined ? "gray" : c > 15 ? "live" : c < -15 ? "warn" : "gray");
const one = (v) => (v === null || v === undefined ? "n/a" : v >= 100 ? fmt(Math.round(v)) : (Math.round(v * 10) / 10).toString());
const isNum = (v) => v !== null && v !== undefined;
const isWeekend = (r) => r.dow === "Sat" || r.dow === "Sun";

// One row per day for the last 18 weeks: outcomes from the database, top of funnel from Mixpanel, company split.
const DAYROWS = (() => {
  if (!MONTH || !MONTH.recent) return [];
  const co = COMPANY ? Object.fromEntries(COMPANY.recent.map((r) => [r.date, r])) : {};
  const fd = FUNNEL && FUNNEL.days ? FUNNEL.days : {};
  return MONTH.recent.map((r) => {
    const c = co[r.date] || {}, f = fd[r.date] || {};
    return { ...r, label: r.day + (r.partial ? "*" : ""), cSignups: c.cSignups || 0, otherSignups: Math.max(0, r.signups - (c.cSignups || 0)), cOnboardings: c.cOnboardings || 0,
      cActivations: c.cActivations || 0, home: f.home ?? null, refPage: f.refPage ?? null, copy: f.copy ?? null, landed: f.landed ?? null };
  });
})();
const DAYIDX = Object.fromEntries(DAYROWS.map((r, i) => [r.date, i]));
// Seven-day average of signups, for the daily chart line.
DAYROWS.forEach((r, i) => { const w = DAYROWS.slice(Math.max(0, i - 7), i + 1).filter((x) => !x.partial).slice(-7); r.avg7 = w.length ? +(sumK(w, "signups") / w.length).toFixed(1) : null; });

// A normal day: the average of the same weekday in the four weeks before it (full days only).
const normalDay = (r, k) => {
  const i = DAYIDX[r.date], vs = [];
  for (let w = 1; w <= 4; w++) { const p = DAYROWS[i - 7 * w]; if (p && !p.partial && isNum(p[k])) vs.push(p[k]); }
  return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : null;
};

// Monday-to-Sunday weeks.
const WEEKS = (() => {
  const out = [];
  DAYROWS.forEach((r) => { if (r.dow === "Mon" || !out.length) out.push([]); out[out.length - 1].push(r); });
  return out.filter((rows) => rows[0].dow === "Mon").map((rows) => ({
    key: rows[0].date, rows, from: rows[0].day, to: rows[rows.length - 1].day, partial: rows.length < 7 || rows.some((r) => r.partial),
  }));
})();

const DAY_UNITS = DAYROWS.slice(-30).map((r) => ({ key: r.date, rows: [r], partial: r.partial, label: r.day, dow: r.dow }));
const WEEK_UNITS = WEEKS.slice(-12).map((w) => ({ ...w, label: w.partial ? `${w.from} to ${w.to}` : `${w.from} to ${w.to}` }));

// Referrer-days from the database: [date, referrer id, signups, company signups, first ever referral that day].
const REFD = (YDAY && YDAY.byDay) || [];
const PEOPLE = (YDAY && YDAY.people) || {};
const REFD_FROM = DAYROWS.length >= 90 ? DAYROWS[DAYROWS.length - 90].date : (DAYROWS[0] || {}).date;
function whoReferred(dates) {
  const set = new Set(dates), m = {};
  REFD.forEach(([dte, id, n, cn, first]) => {
    if (!set.has(dte)) return;
    const x = m[id] || (m[id] = { id, signups: 0, company: 0, days: 0, first: false });
    x.signups += n; x.company += cn; x.days += 1; if (first) x.first = true;
  });
  return Object.values(m).map((x) => { const p = PEOPLE[x.id] || ["", "", 0]; return { ...x, bt: p[0], name: p[1], campaignSignups: p[2] }; })
    .sort((a, b) => b.signups - a.signups || b.company - a.company || a.id - b.id);
}

// Totals, comparisons with normal, and the three baseline periods for any set of days.
function summarize(rows) {
  const full = rows.filter((r) => !r.partial);
  const tot = (k) => { const vs = rows.map((r) => r[k]).filter(isNum); return vs.length ? vs.reduce((a, b) => a + b, 0) : null; };
  const cmp = (k) => {
    let a = 0, n = 0, c = 0;
    full.forEach((r) => { const v = r[k], t = normalDay(r, k); if (isNum(v) && t !== null) { a += v; n += t; c += 1; } });
    return c ? { a, n, c, d: chg(a, n) } : { a: null, n: null, c: 0, d: null };
  };
  const bday = (b, r) => (isWeekend(r) ? b.we : b.wd) || {};
  // A baseline over the same full days, counting only days where the picked number exists (Mixpanel can be missing).
  const base = (b, k) => {
    let s = 0, c = 0;
    full.forEach((r) => { const v = bday(b, r); if (isNum(r[k]) && isNum(v[k])) { s += v[k]; c += 1; } });
    return c ? s : null;
  };
  const ftot = (k) => { const vs = full.map((r) => r[k]).filter(isNum); return vs.length ? vs.reduce((a, b) => a + b, 0) : null; };
  // A conversion rate over the picked days (today included: a ratio works on a part day), and the same rate for a baseline over the same kinds of day.
  const rate = (n, dn, b) => {
    let a = 0, z = 0, c = 0;
    rows.forEach((r) => {
      if (!isNum(r[n]) || !isNum(r[dn])) return;
      const x = b ? bday(b, r)[n] : r[n], y = b ? bday(b, r)[dn] : r[dn];
      if (isNum(x) && isNum(y)) { a += x; z += y; c += 1; }
    });
    return c && z ? a / z : null;
  };
  return { rows, full, tot, cmp, base, ftot, rate };
}

const STEPS = [
  { k: "home", label: "Opened the app", sub: "unique exporters on the home page, summed by day", conv: null },
  { k: "refPage", label: "Opened the referral page", sub: "unique exporters, summed by day", conv: ["home", "of app visitors"] },
  { k: "copy", label: "Copied their link", sub: "unique exporters, summed by day", conv: ["refPage", "of referral page visitors"] },
  { k: "landed", label: "Referees landed on a link", sub: "link opens", conv: ["copy", "per person who copied", true] },
  { k: "signups", label: "Referees signed up", sub: "referee signups", conv: ["landed", "of link opens"] },
  { k: "onboardings", label: "Referees onboarded", sub: "first referrer only", conv: ["signups", "of signups"] },
  { k: "cOnboardings", label: "of which companies", sub: "Pvt Ltd, LLP, Partnership", conv: ["onboardings", "of onboardings"], indent: true },
];
// Conversion rates compared with the three baselines. Daily ratios, so they differ from Mixpanel's same-session funnels.
const RATES = [
  { n: "refPage", dn: "home", label: "App to referral page", sub: "referral page visitors / app visitors" },
  { n: "copy", dn: "refPage", label: "Referral page to copied link", sub: "referrers copying / referral page visitors" },
  { n: "landed", dn: "copy", label: "Link opens per person who copied", sub: "referees opening a link / referrers copying", ratio: true },
  { n: "signups", dn: "landed", label: "Link opens to signups", sub: "referees signing up / link opens" },
  { n: "onboardings", dn: "signups", label: "Signups to onboarded", sub: "referees onboarded / referees signed up" },
  { n: "cOnboardings", dn: "onboardings", label: "Onboardings that are companies", sub: "Pvt Ltd, LLP, Partnership" },
];
const BASE_SHORT = { milestone: "iPhone", gifts: "1 gift", none: "No gift" };
const lc = (t) => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
const the = (t) => (/ladder$/i.test(t) ? `the ${t}` : lc(t));
const rateTxt = (v, ratio) => (v === null || v === undefined ? "n/a" : ratio ? v.toFixed(2) : `${(100 * v).toFixed(1)}%`);
const rateGap = (v, b, ratio) => (v === null || b === null || v === undefined || b === undefined ? null : ratio ? chg(v, b) : 100 * (v - b));

function BaseTile({ label, value, hero, cmps, sub }) {
  return (
    <div className="stat">
      <span className="lab">{label}</span>
      <div className={`val${hero ? " hero" : ""}`}><span>{value}</span></div>
      {cmps && <div className="bcmp">{cmps.map(([name, b, dlt]) => (
        <div key={name} className="brow"><span className="bn">{name}</span><span className="bv">{one(b)}</span><Delta v={dlt} /></div>
      ))}</div>}
      {sub && <span className="sub">{sub}</span>}
    </div>
  );
}

const convTxt = (get, s) => {
  if (!s.conv) return "";
  const [den, word, ratio] = s.conv; const a = get(s.k), b = get(den);
  if (!isNum(a) || !b) return "";
  return ratio ? `${(a / b).toFixed(1)} ${word}` : `${(100 * a / b).toFixed(1)}% ${word}`;
};

const PICK_OPEN_KEY = (kind) => `picker-open-${kind}`;
function Picker({ kind, units, sel, setSel, multi, setMulti, presets, summary }) {
  const [anchor, setAnchor] = useState(null);
  const [open, setOpenRaw] = useState(() => { try { return localStorage.getItem(PICK_OPEN_KEY(kind)) === "1"; } catch (e) { return false; } });
  const setOpen = (v) => { setOpenRaw(v); try { localStorage.setItem(PICK_OPEN_KEY(kind), v ? "1" : "0"); } catch (e) {} };
  const keys = units.map((u) => u.key);
  const click = (k, e) => {
    if (!multi) { setSel([k]); setAnchor(k); return; }
    if (e && e.shiftKey && anchor) {
      const a = keys.indexOf(anchor), b = keys.indexOf(k);
      setSel(keys.slice(Math.min(a, b), Math.max(a, b) + 1)); return;
    }
    setAnchor(k);
    setSel(sel.includes(k) ? (sel.length > 1 ? sel.filter((x) => x !== k) : sel) : [...sel, k].sort());
  };
  const setMode = (m) => { setMulti(m); if (!m && sel.length > 1) setSel([sel[sel.length - 1]]); };
  const unit = kind === "day" ? ["One day", "Several days"] : ["One week", "Several weeks"];
  const lead = kind === "day" && units.length ? DOW_ORDER.indexOf(units[0].dow) : 0;
  const activePreset = presets.find((p) => p.keys.length === sel.length && p.keys.every((k, i) => k === sel[i]));
  return (
    <div className={`picker${open ? "" : " closed"}`}>
      <button className="picktoggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="chev" aria-hidden="true">{open ? "▾" : "▸"}</span>
        <span className="lbl">{kind === "day" ? "Dates" : "Weeks"}</span>
        <span className="sum">{activePreset && !String(summary).toLowerCase().startsWith(activePreset.label.toLowerCase()) ? `${activePreset.label}: ` : ""}{summary}</span>
        <span className="act">{open ? "Hide" : "Change"}</span>
      </button>
      {open && <>
      <div className="pickrow" style={{ marginTop: 12 }}>
        <div className="seg" role="group" aria-label="Selection mode">
          <button className={!multi ? "on" : ""} aria-pressed={!multi} onClick={() => setMode(false)}>{unit[0]}</button>
          <button className={multi ? "on" : ""} aria-pressed={multi} onClick={() => setMode(true)}>{unit[1]}</button>
        </div>
        <div className="presets">
          {presets.map((p) => <button key={p.label} className={activePreset === p ? "on" : ""} onClick={() => { setSel(p.keys); if (p.keys.length > 1) setMulti(true); }}>{p.label}</button>)}
        </div>
      </div>
      {kind === "day" ? (
        <div className="cal" role="group" aria-label="Pick days">
          {DOW_ORDER.map((d) => <span key={d} className="h">{d}</span>)}
          {Array.from({ length: lead }).map((_, i) => <span key={"e" + i} />)}
          {units.map((u, i) => {
            const on = sel.includes(u.key), first = i === 0 || u.rows[0].dom === 1;
            return (
              <button key={u.key} className={`${on ? "on" : ""}${isWeekend(u) ? " we" : ""}`} aria-pressed={on} title={`${DOW_FULL[u.dow]} ${u.label}`} onClick={(e) => click(u.key, e)}>
                {u.rows[0].dom}<small>{u.partial ? "today" : first ? u.label.split(" ")[1] : " "}</small>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="weekgrid" role="group" aria-label="Pick weeks">
          {units.map((u) => {
            const on = sel.includes(u.key);
            return <button key={u.key} className={on ? "on" : ""} aria-pressed={on} onClick={(e) => click(u.key, e)}>{u.from}<small>{u.partial ? "this week, so far" : `to ${u.to}`}</small></button>;
          })}
        </div>
      )}
      <p className="note" style={{ margin: "10px 0 0" }}>
        {multi ? `Click to add or remove ${kind === "day" ? "days" : "weeks"}; shift-click picks a range. Up to ${units.length}.` : `Click a ${kind} to look at it. Switch to "${unit[1]}" to add them up.`}
        {kind === "day" ? " The last 30 days, today included." : " The last 12 weeks, Monday to Sunday, this week included."}
      </p>
      </>}
    </div>
  );
}

function Period({ T, go, kind }) {
  const units = kind === "day" ? DAY_UNITS : WEEK_UNITS;
  const fullUnits = units.filter((u) => !u.partial);
  const lastFull = fullUnits[fullUnits.length - 1];
  const [sel, setSel] = useState(() => (lastFull ? [lastFull.key] : units.length ? [units[units.length - 1].key] : []));
  const [multi, setMulti] = useState(false);
  if (!units.length) return <section className="first"><p className="note">{kind === "day" ? "Daily" : "Weekly"} data appears after the next refresh.</p></section>;

  const keysOf = (n, fullOnly) => (fullOnly ? fullUnits : units).slice(-n).map((u) => u.key);
  const presets = kind === "day" ? [
    { label: "Today", keys: units[units.length - 1].partial ? [units[units.length - 1].key] : [] },
    { label: "Yesterday", keys: lastFull ? [lastFull.key] : [] },
    { label: "Last 7 days", keys: keysOf(7, true) },
    { label: "Last 14 days", keys: keysOf(14, true) },
    { label: "Last 30 days", keys: keysOf(30, false) },
    { label: "This month", keys: units.filter((u) => u.key.slice(0, 7) === units[units.length - 1].key.slice(0, 7)).map((u) => u.key) },
  ] : [
    { label: "This week", keys: units[units.length - 1].partial ? [units[units.length - 1].key] : [] },
    { label: "Last week", keys: lastFull ? [lastFull.key] : [] },
    { label: "Last 4 weeks", keys: keysOf(4, true) },
    { label: "Last 8 weeks", keys: keysOf(8, true) },
    { label: "All 12", keys: keysOf(12, false) },
  ];
  const presetsOk = presets.filter((p) => p.keys.length);

  const chosen = units.filter((u) => sel.includes(u.key));
  const rows = chosen.flatMap((u) => u.rows);
  const S = summarize(rows);
  const dates = rows.map((r) => r.date);
  const hasToday = rows.some((r) => r.partial);
  const single = chosen.length === 1;
  const u0 = chosen[0], uN = chosen[chosen.length - 1];
  const contiguous = chosen.every((u, i) => i === 0 || units.indexOf(u) === units.indexOf(chosen[i - 1]) + 1);
  const hasFunnel = rows.some((r) => isNum(r.refPage));
  const bases = FUNNEL && FUNNEL.baselines ? FUNNEL.baselines : [];
  const allWeekend = S.full.length > 0 && S.full.every(isWeekend), noWeekend = S.full.every((r) => !isWeekend(r));
  const refs = whoReferred(dates);
  const refsCovered = rows.every((r) => r.date >= REFD_FROM) && REFD.length > 0;
  const distinctRefs = refsCovered ? refs.length : null;

  // Words for the selection.
  const lastFullDay = DAYROWS.filter((r) => !r.partial).slice(-1)[0];
  const dayName = (r) => r.partial ? `Today so far, ${DOW_FULL[r.dow]} ${r.day}` : lastFullDay && r.date === lastFullDay.date ? `Yesterday, ${DOW_FULL[r.dow]} ${r.day}` : `${DOW_FULL[r.dow]} ${r.day}`;
  let title, period;
  if (kind === "day") {
    if (single) { title = dayName(u0.rows[0]); period = `a normal ${DOW_FULL[u0.dow]}`; }
    else { title = `${chosen.length} days, ${contiguous ? `${u0.label} to ${uN.label}` : chosen.map((u) => u.label).join(", ")}`; period = `the same ${chosen.length} days in a normal week`; }
  } else {
    if (single) { title = u0.partial ? `This week so far, ${u0.from} to ${u0.to}` : lastFull && u0.key === lastFull.key ? `Last week, ${u0.from} to ${u0.to}` : `Week of ${u0.from} to ${u0.to}`; period = "a normal week"; }
    else { title = `${chosen.length} weeks, ${contiguous ? `${u0.from} to ${uN.to}` : chosen.map((u) => u.from).join(", ")}`; period = `${chosen.length} normal weeks`; }
  }
  if (single && kind === "week" && u0.partial) period = "the same days of a normal week";
  const sc = S.cmp("signups");
  const what = kind === "day" ? (single ? "day" : "stretch") : (single ? "week" : "stretch");
  // The three baselines decide the verdict: where the picked signups sit among them.
  const fs = S.ftot("signups");
  const bs = bases.map((b) => ({ ...b, v: S.base(b, "signups") })).filter((b) => b.v !== null);
  const lead = bs[0] || null, leadD = lead && fs !== null ? chg(fs, lead.v) : null;
  const ranked = bs.slice().sort((x, y) => y.v - x.v), above = ranked.filter((b) => fs >= b.v);
  const verdict = fs === null || !bs.length ? (S.full.length ? "Nothing to compare with" : "Today is not over yet")
    : above.length === ranked.length ? `Ahead of all ${ranked.length} baselines`
    : !above.length ? `Behind all ${ranked.length} baselines`
    : `Behind ${the(ranked[ranked.length - above.length - 1].label)}, ahead of ${above.map((b) => the(b.label)).join(" and ")}`;
  const dayKind = allWeekend ? (S.full.length === 1 ? "weekend day" : "weekend days") : noWeekend ? (S.full.length === 1 ? "weekday" : "weekdays") : "days";
  const againstTxt = bs.length && fs !== null ? `, against ${bs.map((b, i) => `${one(b.v)} ${i === 0 ? (S.full.length === 1 ? `on an average ${b.label} ${dayKind}` : `over the same days of the ${b.label}`) : `with ${lc(b.label)}`}`).join(", ").replace(/, ([^,]*)$/, " and $1")}` : "";
  const vs = (k) => { const c = S.cmp(k); return c.n === null ? "" : `${c.a > c.n ? "above" : c.a < c.n ? "below" : "level with"} the ${one(c.n)} of ${period}`; };
  const firstT = S.tot("firstTimers"), refDays = S.tot("referrers");

  const tiles = [
    ["signups", "Referees signed up", `${distinctRefs !== null ? fmt(distinctRefs) : fmt(refDays)} referrers, ${fmt(firstT)} referring for the first time`],
    ["onboardings", "Referees onboarded", null],
    ["cOnboardings", "Company onboardings", `${fmt(S.tot("cSignups"))} company signups${COMPANY && COMPANY.proj.target && kind === "day" ? `. Needs ${COMPANY.proj.neededPerDay ?? "n/a"} a day for the ${COMPANY.proj.target} target` : ""}`],
    ["refPage", "Opened the referral page", "unique exporters, summed by day"],
    ["copy", "Copied their link", "unique exporters, summed by day; the earliest sign of a good or bad stretch"],
  ];
  const perDay = rows.length > 1 ? (k) => { const t = S.tot(k); return t === null ? null : t / rows.length; } : null;

  // Charts: the selectable range with the selection lit up. Clicking a bar picks it.
  const pick = (k) => { if (!k) return; if (!multi) setSel([k]); else setSel(sel.includes(k) ? (sel.length > 1 ? sel.filter((x) => x !== k) : sel) : [...sel, k].sort()); };
  const chartRows = kind === "day"
    ? units.map((u) => ({ ...u.rows[0], key: u.key, on: sel.includes(u.key) }))
    : units.map((u) => { const r = u.rows; const sum = (k) => { const vs = r.map((x) => x[k]).filter(isNum); return vs.length ? vs.reduce((a, b) => a + b, 0) : null; };
        return { key: u.key, label: u.from + (u.partial ? "*" : ""), partial: u.partial, on: sel.includes(u.key), signups: sum("signups"), cSignups: sum("cSignups"), otherSignups: sum("otherSignups"),
          onboardings: sum("onboardings"), cOnboardings: sum("cOnboardings"), refPage: sum("refPage"), copy: sum("copy") }; });
  const op = (x) => (x.on ? (x.partial ? 0.5 : 1) : 0.28);
  const barClick = (d) => pick(d && d.payload ? d.payload.key : null);

  const unitRows = chosen.map((u) => {
    const s = summarize(u.rows);
    return { key: u.key, label: kind === "day" ? `${u.label}${u.partial ? "*" : ""}` : `${u.from} to ${u.to}${u.partial ? "*" : ""}`, dow: kind === "day" ? u.dow : "", s };
  });

  return (
    <>
      <Picker kind={kind} units={units} sel={sel} setSel={setSel} multi={multi} setMulti={setMulti} presets={presetsOk} summary={title} />

      <div className="pagehead" style={{ paddingTop: 18 }}>
        <div>
          <h2 style={{ fontSize: 18 }}>{title}</h2>
          <p className="lede"><b>{verdict}.</b> {fmt(S.tot("signups"))} referees signed up from {distinctRefs !== null ? fmt(distinctRefs) : fmt(refDays)} referrers{againstTxt}. {fmt(S.tot("onboardings"))} onboarded{S.tot("cOnboardings") ? `, ${fmt(S.tot("cOnboardings"))} of them companies` : ", none of them companies"}{hasFunnel ? `, and ${fmt(S.tot("copy"))} referrers copied their link` : ""}.{hasToday && S.full.length ? " Today is not over, so it is left out of the comparison." : ""}</p>
        </div>
        <div className="count"><span className={`pill big ${tone(leadD)}`}>{leadD === null ? "no comparison" : `${leadD > 0 ? "+" : ""}${leadD.toFixed(0)}% vs ${lead.label}`}</span></div>
      </div>

      <section className="first">
        <div className="stats">
          {tiles.map(([k, label, extra], i) => {
            const c = S.cmp(k), t = S.tot(k), ft = S.ftot(k);
            const cmps = S.full.length && ft !== null ? bases.map((b) => { const bv = S.base(b, k); return [BASE_SHORT[b.key] || b.label, bv, bv === null ? null : chg(ft, bv)]; }) : null;
            const bits = [!cmps && hasToday ? "no baseline for a day still running" : null, perDay && t !== null ? `${one(perDay(k))} a day` : null, c.n !== null ? `last 4 weeks ${one(c.n)}` : null, extra].filter(Boolean);
            return <BaseTile key={k} label={label} value={fmt(t)} hero={i === 0} cmps={cmps} sub={bits.join(". ")} />;
          })}
        </div>
        <p className="note" style={{ marginTop: 10 }}>Each baseline is that period's average weekday or weekend day, matched to the {S.full.length === 1 ? "day" : "days"} you picked, so a Sunday is compared with a baseline Sunday: weekends run at roughly a third of a weekday. {bases.map((b) => `${b.label}: ${b.period}`).join(". ")}.{hasToday ? " Today is still running and is left out of the number comparisons." : ""}</p>
      </section>

      <section>
        <div className="sechead">
          <h2>The funnel, top to bottom</h2>
          <span className="note">Where the {what} was won or lost. The first four steps come from Mixpanel, the rest from the database. Mass referrers are left out.{FUNNEL && FUNNEL.stale ? " Mixpanel did not answer on the last refresh, so the top four rows may be from the one before." : ""}</span>
        </div>
        <div className="tablewrap short">
          <table className="projtable" style={{ minWidth: 760 }}>
            <thead>
              <tr>
                <th>Step</th><th className="num">{single ? (kind === "day" ? u0.label : "This week") : "Picked"}</th>
                {bases.map((b) => <th key={b.key} className="num" title={`${b.period}: the average weekday and weekend day, over the same full days`}>{b.label}</th>)}
                <th className="num" title="The same weekdays in the four weeks before">Last 4 weeks</th>
              </tr>
            </thead>
            <tbody>
              {STEPS.map((s) => {
                const v = S.tot(s.k), fv = S.ftot(s.k), c = S.cmp(s.k);
                return (
                  <tr key={s.k}>
                    <td className={s.indent ? "indent" : ""}>{s.label}<small style={{ display: "block", color: "var(--muted)", fontSize: 11.5 }}>{s.sub}</small></td>
                    <td className="num"><b>{fmt(v)}</b></td>
                    {bases.map((b) => { const bv = S.base(b, s.k); return <td key={b.key} className="num">{one(bv)} {bv !== null && fv !== null ? <Delta v={chg(fv, bv)} /> : null}</td>; })}
                    <td className="num muted">{one(c.n)} {c.n !== null ? <Delta v={c.d} /> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="note" style={{ marginTop: 8 }}>Each baseline column is what the same {S.full.length === 1 ? "day" : `${S.full.length} full days`} looked like in that period, using its average {allWeekend ? "weekend day" : noWeekend ? "weekday" : "weekday and weekend day"}; the arrow is how far the {what} you picked is above or below it.{hasToday ? " Today is left out of the arrows." : ""} Last 4 weeks is the same weekdays in the four weeks before, for the recent trend.</p>
      </section>

      <section>
        <div className="sechead">
          <h2>Conversion, step to step</h2>
          <span className="note">The same rates for the {what} you picked and each baseline, worked out the same way, so they compare like for like. Arrows are percentage points (for link opens per person, percent).</span>
        </div>
        <div className="tablewrap short">
          <table className="projtable" style={{ minWidth: 760 }}>
            <thead>
              <tr>
                <th>Step</th><th className="num">{single ? (kind === "day" ? u0.label : "This week") : "Picked"}</th>
                {bases.map((b) => <th key={b.key} className="num">{b.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {RATES.map((r) => {
                const v = S.rate(r.n, r.dn);
                return (
                  <tr key={r.n}>
                    <td>{r.label}<small style={{ display: "block", color: "var(--muted)", fontSize: 11.5 }}>{r.sub}</small></td>
                    <td className="num"><b>{rateTxt(v, r.ratio)}</b></td>
                    {bases.map((b) => { const bv = S.rate(r.n, r.dn, b); const g = rateGap(v, bv, r.ratio); return <td key={b.key} className="num">{rateTxt(bv, r.ratio)} {g !== null ? <Delta v={g} suffix={r.ratio ? "%" : " pts"} /> : null}</td>; })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="note" style={{ marginTop: 8 }}>These are ratios of the day's totals, not Mixpanel's same-session funnels, so the first three rates read higher than the funnels on the Mixpanel board; the comparison with each baseline is fair because both sides are worked out the same way. A referee's signup or onboarding can come from a link copied days earlier, so read the lower rates as a trend, not an exact rate.</p>
      </section>

      {chosen.length > 1 && <section>
        <div className="sechead"><h2>{kind === "day" ? "Day by day" : "Week by week"}</h2><span className="note">The {kind === "day" ? "days" : "weeks"} you picked. Arrows compare signups with each baseline. * still running.</span></div>
        <div className="tablewrap short"><table className="projtable" style={{ minWidth: 900 }}>
          <thead><tr><th>{kind === "day" ? "Day" : "Week"}</th>{hasFunnel && <th className="num">Referral page</th>}{hasFunnel && <th className="num">Copied link</th>}<th className="num">Signups</th>{bases.map((b) => <th key={b.key}>vs {b.label}</th>)}<th className="num">Company</th><th className="num">First-timers</th><th className="num">Onboarded</th><th className="num">Company</th></tr></thead>
          <tbody>
            {unitRows.slice().reverse().map(({ key, label, dow, s }) => (
              <tr key={key}><td>{label} {dow && <span style={{ color: "var(--muted)" }}>{dow}</span>}</td>{hasFunnel && <td className="num">{fmt(s.tot("refPage"))}</td>}{hasFunnel && <td className="num">{fmt(s.tot("copy"))}</td>}<td className="num">{fmt(s.tot("signups"))}</td>{bases.map((b) => { const bv = s.base(b, "signups"), fv = s.ftot("signups"); return <td key={b.key}>{bv !== null && fv !== null ? <Delta v={chg(fv, bv)} /> : <span className="muted">n/a</span>}</td>; })}<td className="num">{fmt(s.tot("cSignups"))}</td><td className="num">{fmt(s.tot("firstTimers"))}</td><td className="num">{fmt(s.tot("onboardings"))}</td><td className="num">{fmt(s.tot("cOnboardings"))}</td></tr>
            ))}
            <tr className="hl"><td><b>Total</b></td>{hasFunnel && <td className="num"><b>{fmt(S.tot("refPage"))}</b></td>}{hasFunnel && <td className="num"><b>{fmt(S.tot("copy"))}</b></td>}<td className="num"><b>{fmt(S.tot("signups"))}</b></td>{bases.map((b) => { const bv = S.base(b, "signups"); return <td key={b.key}>{bv !== null && fs !== null ? <Delta v={chg(fs, bv)} /> : <span className="muted">n/a</span>}</td>; })}<td className="num"><b>{fmt(S.tot("cSignups"))}</b></td><td className="num"><b>{fmt(firstT)}</b></td><td className="num"><b>{fmt(S.tot("onboardings"))}</b></td><td className="num"><b>{fmt(S.tot("cOnboardings"))}</b></td></tr>
          </tbody>
        </table></div>
      </section>}

      <section>
        <div className="grid2">
          <div>
            <div className="sechead"><h2>Signups, {kind === "day" ? "last 30 days" : "last 12 weeks"}</h2><span className="note">Your pick is lit up; click a bar to pick it. Company signups in amber.{kind === "day" ? " Line: seven-day average." : ""} * still running.</span></div>
            <div className="chart" style={{ height: 240 }}>
              <ResponsiveContainer>
                <ComposedChart data={chartRows} margin={{ top: 14, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="label" {...axis(T)} interval="preserveStartEnd" minTickGap={18} />
                  <YAxis {...axis(T)} allowDecimals={false} />
                  <Tooltip content={<Tip />} cursor={{ fill: T.wash }} />
                  <Legend iconSize={10} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
                  <Bar isAnimationActive={false} dataKey="otherSignups" name="Individuals and not stated" stackId="s" fill={T.s1} maxBarSize={kind === "day" ? 18 : 34} onClick={barClick} style={{ cursor: "pointer" }}>{chartRows.map((x) => <Cell key={x.key} fill={T.s1} opacity={op(x)} />)}</Bar>
                  <Bar isAnimationActive={false} dataKey="cSignups" name="Companies" stackId="s" fill={T.s4} radius={[3, 3, 0, 0]} maxBarSize={kind === "day" ? 18 : 34} onClick={barClick} style={{ cursor: "pointer" }}>{chartRows.map((x) => <Cell key={x.key} fill={T.s4} opacity={op(x)} />)}</Bar>
                  {kind === "day" && <Line isAnimationActive={false} dataKey="avg7" name="7-day average, all signups" stroke={T.ink} strokeWidth={2} dot={false} />}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div>
            <div className="sechead"><h2>{hasFunnel ? "Interest and onboardings" : "Onboardings"}, {kind === "day" ? "last 30 days" : "last 12 weeks"}</h2><span className="note">{hasFunnel ? "People opening the referral page and copying their link: the earliest sign of a good or bad stretch." : "Onboardings by the day they happened."}</span></div>
            <div className="chart" style={{ height: 240 }}>
              <ResponsiveContainer>
                <ComposedChart data={chartRows} margin={{ top: 14, right: 8, left: -18, bottom: 0 }} barGap={1}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="label" {...axis(T)} interval="preserveStartEnd" minTickGap={18} />
                  <YAxis {...axis(T)} allowDecimals={false} />
                  <Tooltip content={<Tip />} cursor={{ fill: T.wash }} />
                  <Legend iconSize={10} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
                  {hasFunnel && <Bar isAnimationActive={false} dataKey="refPage" name="Opened the referral page" fill={T.dim} radius={[3, 3, 0, 0]} maxBarSize={kind === "day" ? 18 : 34} onClick={barClick} style={{ cursor: "pointer" }}>{chartRows.map((x) => <Cell key={x.key} fill={T.dim} opacity={op(x)} />)}</Bar>}
                  {hasFunnel && <Line isAnimationActive={false} dataKey="copy" name="Copied their link" stroke={T.s1} strokeWidth={2} dot={false} />}
                  <Line isAnimationActive={false} dataKey="onboardings" name="Referees onboarded" stroke={T.s3} strokeWidth={2} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </section>

      <section>
        <div className="grid2">
          <div>
            <div className="sechead"><h2>Who referred</h2><span className="note">{!refsCovered ? "Referrer lists go back 90 days; pick something more recent." : refs.length ? `Top ${Math.min(20, refs.length)} of ${fmt(refs.length)} referrers by signups${chosen.length > 1 || kind === "week" ? " across your pick" : ""}.` : "Nobody referred in your pick, or the list appears after the next refresh."}</span></div>
            {refsCovered && refs.length > 0 && <div className="tablewrap short"><table className="compact" style={{ minWidth: 0 }}>
              <thead><tr><th>Referrer</th><th>Type</th><th className="num">Signups</th><th className="num">Companies</th>{rows.length > 1 && <th className="num">Days</th>}<th className="num">On the ladder so far</th></tr></thead>
              <tbody>{refs.slice(0, 20).map((r) => (
                <tr key={r.id}>
                  <td style={{ whiteSpace: "normal" }}>{r.name ? <>{r.name} <span className="muted">{r.id}</span></> : <>Exporter {r.id}</>}{r.first && <> <span className="pill">first time</span></>}</td>
                  <td>{r.bt}</td><td className="num">{r.signups}</td><td className="num">{r.company || ""}</td>{rows.length > 1 && <td className="num">{r.days}</td>}<td className="num">{r.campaignSignups}</td>
                </tr>))}
              </tbody>
            </table></div>}
            <p className="note" style={{ marginTop: 10 }}><a href="#referrers" onClick={(e) => { e.preventDefault(); go("referrers"); }}>Every referrer on the live campaign</a></p>
          </div>
          <div>
            <div className="sechead"><h2>Go deeper</h2><span className="note">When the numbers raise a question.</span></div>
            <div className="live" style={{ gridTemplateColumns: "1fr" }}>
              <button className="livecard" onClick={() => go(kind === "day" ? "weekly" : "daily")}><div><b>{kind === "day" ? "How do the weeks compare?" : "Which days made the week?"}</b><span>{kind === "day" ? "The Weekly tab adds up Monday to Sunday and compares each week with the three baselines." : "The Daily tab shows any of the last 30 days, today included."}</span></div><span className="pill gray">{kind === "day" ? "weekly" : "daily"}</span></button>
              <button className="livecard" onClick={() => go("campaign")}><div><b>Is the campaign working?</b><span>{MS.label}: day {SNAPSHOT.campaignDay} of {SNAPSHOT.campaignDays}, {fmt(HEADLINE.signups)} signups, {fmt(HEADLINE.onboardings)} onboarded, {fmt(HEADLINE.rewardsClaimed)} gift{HEADLINE.rewardsClaimed === 1 ? "" : "s"} claimed.</span></div><span className="pill live">campaign</span></button>
              {COMPANY && <button className="livecard" onClick={() => go("company")}><div><b>Are companies coming in?</b><span>{fmt(COMPANY.proj.toDate + COMPANY.proj.todaySoFar)} company onboardings in {COMPANY.monthShort} against a target of {fmt(COMPANY.proj.target)}. Day {COMPANY.dayN} of the company offer.</span></div><span className="pill">companies</span></button>}
              <button className="livecard" onClick={() => go("quality")}><div><b>Are the referees finishing onboarding?</b><span>Guardrails: onboarding speed, how many go on to pay, and the type and size of referees.</span></div><span className="pill gray">quality</span></button>
              <button className="livecard" onClick={() => go("month")}><div><b>Where does the month land?</b><span>{MONTH.monthName}: day {MONTH.fullDays + 1} of {MONTH.daysInMonth}. {MONTH.proj.onboardings.projected != null ? `Onboardings projecting about ${fmt(MONTH.proj.onboardings.projected)} against the ${fmt(MONTH.target || PACE.target)} target.` : "Too early for a projection."}</span></div><span className="pill gray">month</span></button>
            </div>
          </div>
        </div>
        {kind === "day" && <Notes items={N.dailyRead} title="What yesterday says" />}
      </section>
    </>
  );
}

// ============================================================================
// COHORTS (the grid from the Oct 2026 cohort analysis, kept live)
// ============================================================================

const GCOLS = { 1: "Active", 2: "New activations", 3: "Dormant", 4: "Churned", 5: "Not activated, old onboarder", 6: "Not activated, new onboarder" };
const GROWS = { A: "Never referred", B: "Repeat referrers", Ba: "Referral achievers", Bb: "Referral intent" };
const GORDER = ["A", "B", "Ba", "Bb"].flatMap((r) => [1, 2, 3, 4, 5, 6].map((c) => c + r));
const gLabel = (ym) => { const [y, m] = ym.split("-"); return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+m - 1]} ${y.slice(2)}`; };
const gName = (ym) => ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][+ym.split("-")[1] - 1];

function Cohorts({ T }) {
  if (!GRID) return <section className="first"><p className="note">Cohort data appears after the next refresh.</p></section>;
  const G = GRID, cells = G.cells, months = G.months, cur = G.current, lf = G.latestFull, cmp = G.compare;
  const get = (c, m, k = 0) => (cells[c] && cells[c][m] ? cells[c][m][k] : 0);
  const share = (c, m) => (get(c, m, 0) ? +((100 * get(c, m, 1)) / get(c, m, 0)).toFixed(2) : null);
  const shareN = (c, m) => (get(c, m, 0) ? +((100 * get(c, m, 2)) / get(c, m, 0)).toFixed(2) : null);
  const avg = (a) => { const v = a.filter((x) => x != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
  const leaf = (c) => ["A", "Ba", "Bb"].includes(c.slice(1));
  const totRef = (m) => GORDER.filter(leaf).reduce((s, c) => s + get(c, m, 1), 0);
  const cmpl = cmp.length ? `${gLabel(cmp[0]).slice(0, 3)} to ${gLabel(cmp[cmp.length - 1]).slice(0, 3)} avg` : "prior months";
  const fullMonths = months.filter((m) => m !== cur);
  const rows = (ms) => ms.map((m) => ({ ym: m, label: gLabel(m) + (m === cur ? "*" : ""), partial: m === cur,
    r1A: share("1A", m), r2A: share("2A", m), r1B: share("1B", m), r6A: share("6A", m), r1Ba: share("1Ba", m), r1Bb: share("1Bb", m),
    c1: [1].reduce((s, c) => s + ["A", "Ba", "Bb"].reduce((t, r) => t + get(c + r, m, 1), 0), 0),
    c2: ["A", "Ba", "Bb"].reduce((t, r) => t + get("2" + r, m, 1), 0), c34: [3, 4].reduce((s, c) => s + ["A", "Ba", "Bb"].reduce((t, r) => t + get(c + r, m, 1), 0), 0),
    c56: [5, 6].reduce((s, c) => s + ["A", "Ba", "Bb"].reduce((t, r) => t + get(c + r, m, 1), 0), 0),
    A: [1, 2, 3, 4, 5, 6].reduce((s, c) => s + get(c + "A", m, 1), 0), Ba: [1, 2, 3, 4, 5, 6].reduce((s, c) => s + get(c + "Ba", m, 1), 0), Bb: [1, 2, 3, 4, 5, 6].reduce((s, c) => s + get(c + "Bb", m, 1), 0),
    base1A: get("1A", m, 0), base1Ba: get("1Ba", m, 0), base1Bb: get("1Bb", m, 0),
    tNew: share("1A:new", m), tMid: share("1A:mid", m), tOld: share("1A:old", m), bNew: get("1A:new", m, 0), bMid: get("1A:mid", m, 0), bOld: get("1A:old", m, 0) }));
  const series = rows(months.filter((m) => m !== cur));
  const [pick, setPick] = useState("1A");
  const [metric, setMetric] = useState("share");
  const rateCard = (c, label) => { const curv = share(c, lf), b = avg(cmp.map((m) => share(c, m))); const d = curv != null && b != null ? +(curv - b).toFixed(1) : null;
    return <Stat T={T} label={label} value={curv == null ? "n/a" : `${curv.toFixed(1)}%`} delta={d} deltaSuffix=" pts" sub={`${fmt(get(c, lf, 1))} of ${fmt(get(c, lf, 0))} in ${gName(lf)}; ${cmpl} ${b == null ? "n/a" : b.toFixed(1) + "%"}`} />; };
  const n = G.fullDays;
  const likeCards = [["1A:new", "Active never-referrers, first paid under 6 months ago"], ["1A:old", "Active never-referrers, first paid 12+ months ago"], ["1B", "Active repeat referrers"], ["2A", "New activations this month"]].map(([c, label]) => {
    const now = shareN(c, cur), prevs = fullMonths.slice(-3).map((m) => shareN(c, m)), b = avg(prevs), refs = get(c, cur, 2);
    const rel = now != null && b ? (now - b) / b : null;
    const verdict = refs < 10 && (b == null || b * get(c, cur, 0) / 100 < 10) ? ["gray", "Too few referrers to tell"] : rel == null ? ["gray", "No comparison"] : rel > 0.15 ? ["live", "Ahead of the last three months"] : rel < -0.15 ? ["warn", "Behind the last three months"] : ["gray", "About level"];
    return { c, label, now, b, refs, base: get(c, cur, 0), prevs, verdict };
  });
  const pickRows = rows(months).map((r) => ({ label: r.label, referrers: get(pick, r.ym, 1), rate: r.partial ? null : share(pick, r.ym), base: get(pick, r.ym, 0) }));
  const gridRows = GORDER.map((c) => ({ code: c, parent: c.slice(1) === "B", vals: months.map((m) => metric === "base" ? get(c, m, 0) : metric === "ref" ? get(c, m, 1) : share(c, m)),
    cmpTxt: (() => { if (!lf || !cmp.length) return ""; if (metric === "share") { const a = share(c, lf), b = avg(cmp.map((m) => share(c, m))); return a == null || b == null ? "" : `${a - b >= 0 ? "+" : ""}${(a - b).toFixed(1)} pts`; } const k = metric === "base" ? 0 : 1; const a = get(c, lf, k), b = avg(cmp.map((m) => get(c, m, k))); return b ? `${a - b >= 0 ? "+" : ""}${Math.round((100 * (a - b)) / b)}%` : ""; })(), small: get(c, lf, 0) < 100 }));
  const oldPct = (m) => (get("1A", m, 0) ? (100 * get("1A:old", m, 0)) / get("1A", m, 0) : null);
  const ev = EVENTS.map((e, i) => ({ ...e, n: i + 1, label: gLabel(e.ym) + (e.ym === cur ? "*" : "") })).filter((e) => months.includes(e.ym));
  const markers = (key) => ev.map((e) => <ReferenceLine key={e.date + key} x={e.label} stroke={T.muted} strokeDasharray="3 3" label={{ value: String(e.n), position: "top", fontSize: 10, fill: T.muted }} />);
  return (
    <>
      <div className="pagehead">
        <div>
          <h2 style={{ fontSize: 18 }}>Who refers, month by month</h2>
          <p className="sub">Every onboarded exporter sits in one cell each month: columns 1 to 6 by where they are in the product, rows A, Ba and Bb by whether they have referred before. Share rate is referrers divided by cohort size. Headline comparisons are {gName(lf)} against the average of {cmpl.replace(" avg", "")}. {gName(cur)} is {n} full day{n === 1 ? "" : "s"} in: it is read like for like below and marked * in the grid, and left off the monthly charts. The numbered dashed lines are the campaign changes listed on the Overview.</p>
        </div>
      </div>

      <section className="first">
        <div className="stats">
          <Stat T={T} label={`Referrers in ${gName(lf)}`} value={fmt(totRef(lf))} hero delta={avg(cmp.map(totRef)) ? (100 * (totRef(lf) - avg(cmp.map(totRef)))) / avg(cmp.map(totRef)) : null} sub={`${cmpl} ${avg(cmp.map(totRef)) == null ? "n/a" : Math.round(avg(cmp.map(totRef))).toLocaleString("en-IN")}; ${fmt(totRef(cur))} so far in ${gName(cur)}`} />
          {rateCard("1A", "Share rate, active never referred (1A)")}
          {rateCard("2A", "Share rate, new activations (2A)")}
          {rateCard("1B", "Share rate, active repeat referrers (1B)")}
        </div>
      </section>

      <section>
        <div className="sechead"><h2>{gName(cur)} so far, like for like</h2><span className="note">Referrers in the first {n} day{n === 1 ? "" : "s"} of {gName(cur)} against the first {n} day{n === 1 ? "" : "s"} of each of the last three months, as a share of the cohort. Is the live offer moving the people it is meant for?</span></div>
        <div className="live">
          {likeCards.map((k) => (
            <div className="livecard" key={k.c} style={{ cursor: "default" }}>
              <div><b>{k.label}</b><span>{k.now == null ? "n/a" : `${k.now.toFixed(2)}%`} now ({fmt(k.refs)} of {fmt(k.base)}) against {k.b == null ? "n/a" : `${k.b.toFixed(2)}%`} over the same days of {fullMonths.slice(-3).map(gLabel).join(", ")} ({k.prevs.map((p) => (p == null ? "n/a" : p.toFixed(2) + "%")).join(", ")}).</span></div>
              <span className={`pill ${k.verdict[0]}`}>{k.verdict[1]}</span>
            </div>
          ))}
        </div>
        <p className="note" style={{ marginTop: 8 }}>Cohorts 2 and 6 keep filling up through the month, so their like-for-like read is rough. Ahead or behind means more than 15% either way; under 10 referrers is too thin to call.</p>
      </section>

      <section>
        <div className="sechead"><h2>Share rate by cohort</h2><span className="note">The cohorts that produce almost all referrers. Repeat referrers and new activations refer at two to three times the rate of the never-referred base, the largest pool and the one the campaigns target.</span></div>
        <div className="chart" style={{ height: 280 }}>
          <ResponsiveContainer>
            <LineChart data={series} margin={{ top: 16, right: 16, left: -14, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={T.grid} />
              <XAxis dataKey="label" {...axis(T)} interval={1} />
              <YAxis {...axis(T)} tickFormatter={(v) => `${v}%`} />
              <Tooltip content={<Tip fmtv={(v) => (v == null ? "n/a" : `${v}%`)} />} cursor={{ stroke: T.axis }} />
              <Legend iconType="plainline" iconSize={14} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
              {markers("s")}
              <Line isAnimationActive={false} dataKey="r1A" name="1A Active, never referred" stroke={T.s1} strokeWidth={2.2} dot={{ r: 3, fill: T.s1, stroke: T.surface, strokeWidth: 2 }} connectNulls />
              <Line isAnimationActive={false} dataKey="r2A" name="2A New activations" stroke={T.s4} strokeWidth={2.2} dot={{ r: 3, fill: T.s4, stroke: T.surface, strokeWidth: 2 }} connectNulls />
              <Line isAnimationActive={false} dataKey="r1B" name="1B Active, repeat referrers" stroke={T.ink} strokeWidth={2.2} dot={{ r: 3, fill: T.ink, stroke: T.surface, strokeWidth: 2 }} connectNulls />
              <Line isAnimationActive={false} dataKey="r6A" name="6A Not activated, new onboarder" stroke={T.muted} strokeWidth={1.8} dot={{ r: 2.5, fill: T.muted, stroke: T.surface, strokeWidth: 2 }} connectNulls />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section>
        <div className="grid2">
          <div>
            <div className="sechead"><h2>Where referrers come from</h2><span className="note">Monthly referrers by product stage.</span></div>
            <div className="chart" style={{ height: 230 }}>
              <ResponsiveContainer>
                <BarChart data={series} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="label" {...axis(T)} interval={2} />
                  <YAxis {...axis(T)} />
                  <Tooltip content={<Tip />} cursor={{ fill: T.wash }} />
                  <Legend iconSize={10} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
                  <Bar isAnimationActive={false} dataKey="c1" name="Active (1)" stackId="a" fill={T.s1} maxBarSize={22} />
                  <Bar isAnimationActive={false} dataKey="c2" name="New activations (2)" stackId="a" fill={T.s4} maxBarSize={22} />
                  <Bar isAnimationActive={false} dataKey="c34" name="Dormant + churned (3, 4)" stackId="a" fill={T.s2} maxBarSize={22} />
                  <Bar isAnimationActive={false} dataKey="c56" name="Not activated (5, 6)" stackId="a" fill={T.dim} maxBarSize={22} radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div>
            <div className="sechead"><h2>First-time against repeat</h2><span className="note">Referrers who had never referred before the month (A) against those who had (Ba achievers, Bb intent only).</span></div>
            <div className="chart" style={{ height: 230 }}>
              <ResponsiveContainer>
                <BarChart data={series} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="label" {...axis(T)} interval={2} />
                  <YAxis {...axis(T)} />
                  <Tooltip content={<Tip />} cursor={{ fill: T.wash }} />
                  <Legend iconSize={10} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
                  <Bar isAnimationActive={false} dataKey="A" name="First-time (A)" stackId="a" fill={T.s1} maxBarSize={22} />
                  <Bar isAnimationActive={false} dataKey="Ba" name="Repeat, achievers (Ba)" stackId="a" fill={T.s4} maxBarSize={22} />
                  <Bar isAnimationActive={false} dataKey="Bb" name="Repeat, intent only (Bb)" stackId="a" fill={T.dim} maxBarSize={22} radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </section>

      <section>
        <div className="grid2">
          <div>
            <div className="sechead"><h2>The never-referred pool</h2><span className="note">Active customers who have never referred (1A): size and share rate.</span></div>
            <div className="chart" style={{ height: 230 }}>
              <ResponsiveContainer>
                <ComposedChart data={series} margin={{ top: 10, right: 0, left: -10, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="label" {...axis(T)} interval={2} />
                  <YAxis yAxisId="l" {...axis(T)} tickFormatter={fmtc} />
                  <YAxis yAxisId="r" orientation="right" {...axis(T)} tickFormatter={(v) => `${v}%`} />
                  <Tooltip content={<Tip fmtv={(v, k) => (k === "r1A" ? `${v}%` : fmt(v))} />} cursor={{ fill: T.wash }} />
                  <Legend iconSize={10} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
                  <Bar yAxisId="l" isAnimationActive={false} dataKey="base1A" name="1A size" fill={T.wash} stroke={T.s1} maxBarSize={22} radius={[3, 3, 0, 0]} />
                  <Line yAxisId="r" isAnimationActive={false} dataKey="r1A" name="Share rate" stroke={T.s1} strokeWidth={2.2} dot={{ r: 3, fill: T.s1, stroke: T.surface, strokeWidth: 2 }} connectNulls />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div>
            <div className="sechead"><h2>The repeat referrer pool</h2><span className="note">Active customers with past referral activity (1B): achievers (Ba) and intent only (Bb).</span></div>
            <div className="chart" style={{ height: 230 }}>
              <ResponsiveContainer>
                <ComposedChart data={series} margin={{ top: 10, right: 0, left: -10, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="label" {...axis(T)} interval={2} />
                  <YAxis yAxisId="l" {...axis(T)} tickFormatter={fmtc} />
                  <YAxis yAxisId="r" orientation="right" {...axis(T)} tickFormatter={(v) => `${v}%`} />
                  <Tooltip content={<Tip fmtv={(v, k) => (k.startsWith("r") ? `${v}%` : fmt(v))} />} cursor={{ fill: T.wash }} />
                  <Legend iconSize={10} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
                  <Bar yAxisId="l" isAnimationActive={false} dataKey="base1Ba" name="Achievers (1Ba) size" stackId="b" fill={T.s4} opacity={0.35} maxBarSize={22} />
                  <Bar yAxisId="l" isAnimationActive={false} dataKey="base1Bb" name="Intent only (1Bb) size" stackId="b" fill={T.dim} maxBarSize={22} radius={[3, 3, 0, 0]} />
                  <Line yAxisId="r" isAnimationActive={false} dataKey="r1Ba" name="1Ba share rate" stroke={T.s4} strokeWidth={2.2} dot={{ r: 3, fill: T.s4, stroke: T.surface, strokeWidth: 2 }} connectNulls />
                  <Line yAxisId="r" isAnimationActive={false} dataKey="r1Bb" name="1Bb share rate" stroke={T.muted} strokeWidth={2.2} dot={{ r: 3, fill: T.muted, stroke: T.surface, strokeWidth: 2 }} connectNulls />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </section>

      <section>
        <div className="sechead"><h2>Never-referrers by tenure</h2><span className="note">1A split by how long ago the customer made their first payment, measured at the start of each month. Newer customers refer at about twice the rate of customers who have been here a year or more.</span></div>
        <div className="stats">
          {[["1A:new", "Share rate, activated under 6 months ago"], ["1A:mid", "Share rate, 6 to 12 months"], ["1A:old", "Share rate, 12+ months"]].map(([c, l]) => <span key={c}>{rateCard(c, l)}</span>)}
          <Stat T={T} label="Share of 1A that is 12+ months old" value={oldPct(lf) == null ? "n/a" : `${oldPct(lf).toFixed(1)}%`} delta={oldPct(lf) != null && avg(cmp.map(oldPct)) != null ? oldPct(lf) - avg(cmp.map(oldPct)) : null} deltaSuffix=" pts" deltaGood={false} sub={`${cmpl} ${avg(cmp.map(oldPct)) == null ? "n/a" : avg(cmp.map(oldPct)).toFixed(1) + "%"}; ${months[0] ? oldPct(months[0]).toFixed(1) + "% in " + gLabel(months[0]) : ""}`} />
        </div>
        <div className="grid2" style={{ marginTop: 18 }}>
          <div>
            <h3>Share rate by tenure</h3>
            <div className="chart" style={{ height: 220 }}>
              <ResponsiveContainer>
                <LineChart data={series} margin={{ top: 10, right: 8, left: -14, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="label" {...axis(T)} interval={2} />
                  <YAxis {...axis(T)} tickFormatter={(v) => `${v}%`} />
                  <Tooltip content={<Tip fmtv={(v) => (v == null ? "n/a" : `${v}%`)} />} cursor={{ stroke: T.axis }} />
                  <Legend iconType="plainline" iconSize={14} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
                  <Line isAnimationActive={false} dataKey="tNew" name="Under 6 months" stroke={T.s1} strokeWidth={2.2} dot={{ r: 2.5, fill: T.s1, stroke: T.surface, strokeWidth: 2 }} connectNulls />
                  <Line isAnimationActive={false} dataKey="tMid" name="6 to 12 months" stroke={T.s4} strokeWidth={2.2} dot={{ r: 2.5, fill: T.s4, stroke: T.surface, strokeWidth: 2 }} connectNulls />
                  <Line isAnimationActive={false} dataKey="tOld" name="12+ months" stroke={T.s2} strokeWidth={2.2} dot={{ r: 2.5, fill: T.s2, stroke: T.surface, strokeWidth: 2 }} connectNulls />
                  <Line isAnimationActive={false} dataKey="r1A" name="1A overall" stroke={T.ink} strokeWidth={1.4} strokeDasharray="5 4" dot={false} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div>
            <h3>The pool is getting older</h3>
            <div className="chart" style={{ height: 220 }}>
              <ResponsiveContainer>
                <BarChart data={series} margin={{ top: 10, right: 8, left: -14, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="label" {...axis(T)} interval={2} />
                  <YAxis {...axis(T)} tickFormatter={fmtc} />
                  <Tooltip content={<Tip />} cursor={{ fill: T.wash }} />
                  <Legend iconSize={10} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
                  <Bar isAnimationActive={false} dataKey="bNew" name="Under 6 months" stackId="t" fill={T.s1} maxBarSize={22} />
                  <Bar isAnimationActive={false} dataKey="bMid" name="6 to 12 months" stackId="t" fill={T.s4} maxBarSize={22} />
                  <Bar isAnimationActive={false} dataKey="bOld" name="12+ months" stackId="t" fill={T.s2} maxBarSize={22} radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </section>

      <section>
        <div className="sechead"><h2>Any cohort, month on month</h2><span className="note">Bars are referrers, the line is share rate.</span></div>
        <div style={{ marginBottom: 8 }}>
          <label className="note">Cohort <select value={pick} onChange={(e) => setPick(e.target.value)} style={{ font: "inherit", fontSize: 13, padding: "4px 8px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--ink)" }}>
            {GORDER.map((c) => <option key={c} value={c}>{c}  {GCOLS[c[0]]}, {GROWS[c.slice(1)].toLowerCase()}</option>)}
          </select></label>
        </div>
        <div className="chart" style={{ height: 240 }}>
          <ResponsiveContainer>
            <ComposedChart data={pickRows} margin={{ top: 10, right: 0, left: -10, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={T.grid} />
              <XAxis dataKey="label" {...axis(T)} interval={1} />
              <YAxis yAxisId="l" {...axis(T)} allowDecimals={false} />
              <YAxis yAxisId="r" orientation="right" {...axis(T)} tickFormatter={(v) => `${v}%`} />
              <Tooltip content={<Tip fmtv={(v, k) => (k === "rate" ? (v == null ? "n/a" : `${v}%`) : fmt(v))} />} cursor={{ fill: T.wash }} />
              <Legend iconSize={10} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
              <Bar yAxisId="l" isAnimationActive={false} dataKey="referrers" name="Referrers" fill={T.wash} stroke={T.s1} maxBarSize={22} radius={[3, 3, 0, 0]} />
              <Line yAxisId="r" isAnimationActive={false} dataKey="rate" name="Share rate" stroke={T.s1} strokeWidth={2.2} dot={{ r: 3, fill: T.s1, stroke: T.surface, strokeWidth: 2 }} connectNulls />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <p className="note">{get(pick, lf, 0) ? `${gName(lf)}: ${fmt(get(pick, lf, 1))} referrers from ${fmt(get(pick, lf, 0))} users, share rate ${share(pick, lf) == null ? "n/a" : share(pick, lf).toFixed(2) + "%"}. ${cmpl}: ${avg(cmp.map((m) => get(pick, m, 1))) == null ? "n/a" : avg(cmp.map((m) => get(pick, m, 1))).toFixed(1)} referrers from ${avg(cmp.map((m) => get(pick, m, 0))) == null ? "n/a" : Math.round(avg(cmp.map((m) => get(pick, m, 0)))).toLocaleString("en-IN")} users, share rate ${avg(cmp.map((m) => share(pick, m))) == null ? "n/a" : avg(cmp.map((m) => share(pick, m))).toFixed(2) + "%"}.${get(pick, lf, 0) < 100 ? " Small cohort, read the share rate with care." : ""}` : `No users in this cohort in ${gName(lf)}.`}</p>
      </section>

      <section>
        <div className="sechead"><h2>Full cohort grid</h2><span className="note">All 24 cohorts. Row B is the sum of Ba and Bb. Shaded cells are share rates of 4% or more. The last column compares {gName(lf)} with the {cmpl}: percentage change for counts, points for share rates, greyed for cohorts under 100 users.</span></div>
        <div className="tabs" role="tablist" style={{ marginTop: 4 }}>
          {[["share", "Share rate %"], ["ref", "Referrers"], ["base", "Cohort size"]].map(([k, l]) => <button key={k} role="tab" aria-selected={metric === k} className={metric === k ? "on" : ""} onClick={() => setMetric(k)}>{l}</button>)}
        </div>
        <div className="tablewrap"><table className="sortable projtable" style={{ minWidth: 60 * months.length + 320 }}>
          <thead><tr><th>Cohort</th><th>Who</th>{months.map((m) => <th key={m} className="num">{gLabel(m)}{m === cur ? "*" : ""}</th>)}<th className="num">vs {cmpl}</th></tr></thead>
          <tbody>
            {gridRows.map((r) => <tr key={r.code} className={r.parent ? "hl" : ""}><td><b>{r.code}</b></td><td style={{ whiteSpace: "normal", color: "var(--muted)", minWidth: 200 }}>{GCOLS[r.code[0]]}, {GROWS[r.code.slice(1)].toLowerCase()}</td>
              {r.vals.map((v, i) => <td key={months[i]} className="num" style={metric === "share" && v != null && v >= 4 ? { background: "var(--accent-soft)" } : undefined}>{v == null ? "n/a" : metric === "share" ? v.toFixed(2) : fmt(v)}</td>)}
              <td className="num" style={{ color: r.small ? "var(--muted)" : undefined }}>{r.cmpTxt}</td></tr>)}
          </tbody>
        </table></div>
        <Notes items={N.cohortGrid} title="Reading the cohorts" />
      </section>

      <section>
        <div className="sechead"><h2>Definitions</h2><span className="note">Everything is in IST. Activation means the first successful settlement. Referral activity means a referral in signup complete, onboarding complete or achieved state.</span></div>
        <div className="grid2">
          <div className="defs">
            {[["1. Active", "Activated before month start, at least one transaction in this month or last month."], ["2. New activations", "First successful settlement falls in this month."], ["3. Dormant", "Activated before month start, no transaction in this month or last, at least one two or three months ago."], ["4. Churned", "Activated before month start, no transaction in the last four months including this one."], ["5. Not activated, old onboarder", "No successful settlement yet, onboarded before last month."], ["6. Not activated, new onboarder", "No successful settlement yet, onboarded this month or last."]].map(([k, v]) => <div key={k}><b>{k}</b><span>{v}</span></div>)}
          </div>
          <div className="defs">
            {[["A. Never referred", "No referral signups before month start. A first referral this month counts as a conversion here."], ["B. Repeat referrers", "Any referral activity before month start. Equals Ba plus Bb."], ["Ba. Referral achievers", "At least one referral reached achieved before month start."], ["Bb. Referral intent", "Referral signups or onboardings before month start, but no achieved referral yet."], ["Referrer", "An exporter with at least one referral dated in the month."], ["Exclusions", "Internal ids, the affiliate referrer and flagged bulk referrers are excluded as referrers. Payees are not excluded."]].map(([k, v]) => <div key={k}><b>{k}</b><span>{v}</span></div>)}
          </div>
        </div>
      </section>
    </>
  );
}

// ============================================================================
// READS: dated analyses carried over from the Oct 2026 cohort report. Point-in-time text, not refreshed.
// ============================================================================

const READS = [
  { id: "oct-check", date: "7 October 2026", title: "October check: where the milestone campaign stopped working",
    lede: "Every month compared on its first 12 full days, so October is like for like with earlier months. July and August are before the campaign (monthly gifts). September and October are both milestone months. Share rate is referrers in those 12 days divided by cohort size. Exporter 85276 is excluded as a referrer.",
    cards: [
      { tone: "warn", t: "Not working, two months in a row", h: "Active never-referrers, first paid 6+ months ago", n: "About 4,700 people in October", r: "0.54% before the campaign, 0.54% in September, 0.53% in October. No movement at all." },
      { tone: "warn", t: "Worked in September, gone in October", h: "Active never-referrers, first paid under 6 months ago", n: "About 5,300 people in October", r: "0.98% before, 1.19% in September, 0.70% in October, the lowest of the four months." },
      { tone: "live", t: "Still working", h: "Active repeat referrers", n: "About 2,700 people in October", r: "2.19% before, 3.04% in September, 2.67% in October. Down from September but still well above before." },
    ],
    points: [
      ["For never-referrers, the campaign was not working in October", "Active customers who first paid 6+ months ago shared at the same rate in every month: about 0.54% in the first 12 days before the campaign, 0.54% in September and 0.53% in October. Two full campaign months with no movement is as clear as this data gets. September and October together gave 50 referrers from 9,363, the same rate as before. Newer never-referrers (first paid under 6 months ago) did respond in September, 1.19% against 0.98% before, but October fell to 0.70%, below both September and the pre-campaign months. All active never-referrers together were sharing at 0.62% in October against 0.76% before the campaign."],
      ["Repeat referrers were still responding", "Active repeat referrers were at 2.67% in October against 2.19% before. Down from September's 3.04%, but September and October together were clearly above the pre-campaign months, mostly driven by achievers (2.80% against 2.06%). The ladder did its job for this group."],
      ["Everyone else is too small to judge", "Dormant, churned and old non-activated users refer at well under 0.3% in any month, and the small groups of past referrers among them have fewer than 15 referrers a month. None of them justified a campaign change on this data."],
      ["Caveats", "Twelve days is a short window, and the start of the festive season may have weighed on early October. Repeat referrers held up over the same days, though, so the season alone does not explain the drop among never-referrers. This view counts referrers, not onboardings."],
      ["Recommendation, and what happened", "Move all active never-referrers (about 10,000) to a different campaign from mid-October: a single-referral offer with one clear reward and a short deadline, rather than a ladder. Keep the milestone ladder for repeat referrers. This became the gold coin pilot on 16 Oct (10,062 never-referrers pinned) and, from 1 Nov, the gold coin for everyone. The Cohorts tab tracks the like-for-like read live."],
    ] },
  { id: "ms-impact", date: "8 October 2026", title: "Milestone campaign: impact in September 2026",
    lede: "The milestone campaign went live on 1 Sep (Polaroid at 1 achieved referral, AirPods at 3, Ray-Ban Meta at 5, iPhone 17 at 8) and replaced Alexa and the monthly gift. Everything here compares September with the June to August average. Exporter 85276 (1,592 signups between 23 and 30 Sep, 22 onboarded, none activated) is excluded from signup and referrer numbers; left in, September signups would read 2,542.",
    table: [["Referral signups", "950", "582 avg", "+63%"], ["Referral onboardings", "607", "430 avg", "+41%, 110% of the 552 target"], ["Referral activations", "355", "303 avg", "+17%, still catching up"], ["Referrers", "595", "501 avg", "+19%"], ["Signups per referrer", "1.60", "1.16 avg", "+37%"], ["Referrers with 2+ signups", "18.5%", "11.7% avg", "the ladder rewarded depth"], ["Repeat referrers", "222", "146 avg", "+52%, signups 381 vs 181"], ["First-time referrers", "373", "355 avg", "+5%, 1.53 signups each vs 1.13"], ["Onboarded within 7 days", "54%", "64% avg", "quality slipped from wide sharing"], ["Activated within 7 days", "6.9%", "9.2% avg", "66 referees vs 53 in absolute terms"]],
    points: [
      ["Signups up 63%, onboardings up 41% and ahead of target", "September brought 950 referral signups against a June to August average of 582, and 607 referral onboardings against 430, which is 110% of the 552 target. Activations were 355 against 303, up 17%, with most September referees activating in October (the median is 17 to 19 days from onboarding to first payment)."],
      ["The lift came from depth more than reach", "Referrers grew 19% (595 against 501), while signups per referrer grew 37% (1.60 against 1.16). 18.5% of referrers sent 2 or more signups, against 11.7% before. The ladder rewards multiple referrals, and people responded by sending more, not by more people starting to refer."],
      ["Repeat referrers came back; first-timers barely grew in number", "Repeat referrers were 222 against an average of 146, up 52%, and their signups more than doubled (381 against 181). First-time referrers were 373 against 355, up only 5%, though each sent more (1.53 against 1.13). Of the 368 extra signups, about 200 came from repeat referrers and 168 from first-timers sending more. This matches the share-rate view: 1B up 1.3 pts, 1A flat."],
      ["Referee quality slipped, mostly from people sharing widely", "54% of September referees onboarded within 7 days, against 64% before, and 6.9% activated within 7 days, against 9.2%. The drop was sharpest among past power referrers (3+ achieved): 39% onboarded within 7 days against 69%. Because volume rose so much, there were still more good outcomes in absolute terms: 517 referees onboarded within a week against 372 (up 39%), and 66 activated within a week against 53. Onboarded referees also skewed more to freelancers, 60% against 48%."],
      ["The pipeline was full, but most of it had not activated yet", "As of 8 Oct, 535 of the 711 campaign referrers had no achieved referral yet, and 362 onboarded referees sat under them waiting for a first payment. 176 had unlocked the Polaroid and 58 had claimed it. Only 7 had reached the AirPods rung or higher. The reward popup: 20,341 saw the widget, 711 referred (3.5%), 66 opened the claim popup, 58 claimed (57 Polaroid, 1 AirPods), 1 pressed keep referring."],
      ["What to do next (as written then)", "Push activation for the 362 onboarded referees waiting on a first payment, and chase the referrers whose signups have not onboarded. Watch quality from multi-signup referrers, and get Ops to review exporter 85276 before any of those referees activate. On new referrers, the campaign has not moved the never-referred share rate, so the next idea for that group needs to be different, not bigger."],
    ] },
  { id: "insights", date: "7 October 2026", title: "Insights: September 2026 against the June to August average",
    lede: "What September said about the referral program, with campaign changes as context. Share rate changes are in percentage points.",
    points: [
      ["September had 591 referrers, 18% above the June to August average of 499", "September was the first month of the milestone campaign. Of the extra 92 referrers, 76 came from people who had referred before: achievers (Ba) were 131 against an average of 91, and intent-only referrers (Bb) were 91 against 55. First-time referrers (A) were 369 against 353, up only 16 even though the never-referred pool is bigger. September's growth was a repeat-referrer story, not a new-referrer story."],
      ["The core share rate is slightly below average, and gifts lift it only while they are new", "Active customers who have never referred (1A) shared at 1.9%, against a June to August average of 2.0%. The pool grew 14% (9,724 against 8,550), so first-time referrer numbers went up while the rate dipped. In June and July 2025, on the standard $30 program with no campaign, 1A was already at 2.3 to 2.4%. It then slid to 1.4 to 1.5% by November to January, with a one-month bump to 2.5% during the Diwali gold coin in October. The monthly gifts brought it back to 2.3 to 2.4% in May and June 2026, and it faded since. Gift launches have mostly recovered lost ground rather than lifted the rate above where it was a year ago. The milestone campaign did not move 1A, still well short of the 3% target."],
      ["New activations are steady, but September was the first month without Alexa", "Users who made their first payment in September (2A) shared at 4.1%, against a June to August average of 4.3%. They still refer at about twice the rate of 1A, and the cohort was 1,586 users against an average of 1,432. From 9 Feb to 31 Aug this group had the Alexa window, and 2A peaked at 7.3% in May when Alexa overlapped with the first monthly gift. Alexa was switched off when the milestone campaign launched, so September was the first reading without a dedicated activation-window reward."],
      ["Repeat referrers jumped with the milestone campaign", "Active repeat referrers (1B) shared at 6.5%, against a June to August average of 5.2%, up 1.3 pts. Both sub-groups moved: achievers (1Ba) 6.6% against 5.3%, and intent-only (1Bb) 6.4% against 4.9%. Even dormant past referrers (3B) went to 4.8% against 2.7%, though that cohort is only 420 users. When repeat referrers became eligible for the monthly gift on 10 Jun, 1B went from 4.9% in May to 6.0% in June, then faded to 4.2% by August. 1B ran at 6.2 to 7.0% in June to August 2025, so September brought it back to last year's level rather than to a new high."],
      ["The rise in old non-activated onboarders followed the 15 Jul eligibility change", "Users who onboarded more than two months ago and never transacted (5A) produced 39 referrers, against a June to August average of 31. Before July this cohort ran at 5 to 19 a month. It went to 28 in July, 52 in August and 39 in September, right after onboarded-but-not-activated users became eligible for the gift on 15 Jul, followed by the Tommy Hilfiger trolley on 24 Jul. Still worth checking self-referrals here (6 to 9% of referrals come from users with 2 or more PANs), since this cohort has never transacted. New onboarders (6A) went the other way: 50 referrers against an average of 59, share rate 0.85% against 1.08%."],
      ["Dormant and churned users stay marginal", "Columns 3 and 4 produced 59 referrers, against a June to August average of 49. All of the increase came from past referrers (3B and 4B), which fits the milestone campaign pulling repeat referrers back. Never-referred dormant users (3A) shared at 0.58% against 0.74%, and churned (4A) at 0.25% against 0.35%, both below average. These groups should be judged on reactivation, not referrals."],
      ["What to do with this", "Keep 1A share rate as the headline: 1.9% in September against a 2.0% three-month average and a 3% target. It is below the 2.3 to 2.4% it ran at in mid-2025 with no campaign. Gift launches have pulled it back up for a month or two each time without moving the baseline, and the milestone campaign did not move it at all. The clear win was repeat referrers, up 1.3 pts, which the ladder drove. Two things to watch: whether 2A holds now that Alexa is off, and how much of the 5A rise is self-referrals."],
    ] },
  { id: "tenure", date: "7 October 2026", title: "Never-referrers by tenure: what the split showed",
    lede: "1A split by how long ago the customer made their first payment. The live version of this cut is on the Cohorts tab.",
    points: [
      ["Newer customers were converting as well as they did a year ago", "Customers who activated in the last 6 months shared at 2.4% in September 2026, the same range as June and July 2025 (2.4 to 2.8%). In May 2026, during the Mokobara launch, they reached 3.1%, above the 3% target."],
      ["The headline was being pulled down by an aging pool, not by worse conversion", "Customers active for 12+ months who have never referred share at about 1.2%, and they were 27% of 1A, up from 12% in mid-2025. With June 2025's tenure mix, September's 1A would be 2.1% instead of 1.9%, and May 2026 would have been 2.6%, above anything in mid-2025."],
      ["The late-2025 dip hit every tenure band", "In November to January all three bands fell to between 0.8% and 1.9%. That part is not about mix, and is worth explaining separately."],
      ["Long-time never-referrers need their own approach", "They have seen the $30 offer and every gift without referring. Campaign results are easier to read if 1A is tracked by tenure, with the 3% target applied to newer customers and a separate goal for the 12+ month group."],
    ] },
];

function Reads() {
  return (
    <>
      <div className="pagehead">
        <div><h2 style={{ fontSize: 18 }}>Reads</h2><p className="sub">Dated analyses, kept as written so the reasoning behind the campaign changes stays on the record. The numbers in them are as of their date; the live tabs carry the current ones.</p></div>
      </div>
      <section className="first">
        <div className="sechead"><h2>Campaign changes</h2><span className="note">The numbered lines on the Overview and Cohorts charts.</span></div>
        <div className="tablewrap short"><table>
          <thead><tr><th></th><th>Date</th><th>Change</th><th>Applied to</th></tr></thead>
          <tbody>{EVENTS.map((e, i) => <tr key={e.date}><td>{i + 1}</td><td style={{ whiteSpace: "nowrap" }}>{e.label}</td><td style={{ whiteSpace: "normal" }}><b>{e.title}</b><small style={{ display: "block", color: "var(--muted)", fontSize: 11.5 }}>{e.note}</small></td><td style={{ whiteSpace: "normal" }}>{e.who}</td></tr>)}</tbody>
        </table></div>
        <p className="note" style={{ marginTop: 8 }}>Between campaigns and for anyone not eligible, the standard program is $30 for the referrer and $30 for the referee. Gift campaigns change the referrer reward only; the referee always gets $30.</p>
      </section>
      {READS.map((r) => (
        <section key={r.id} id={r.id}>
          <div className="sechead"><h2>{r.title}</h2><span className="note">{r.date}</span></div>
          <p className="sub" style={{ maxWidth: "86ch" }}>{r.lede}</p>
          {r.cards && <div className="live" style={{ marginTop: 12 }}>{r.cards.map((c) => <div className="livecard" key={c.h} style={{ cursor: "default" }}><div><b>{c.h}</b><span>{c.n}. {c.r}</span></div><span className={`pill ${c.tone}`}>{c.t}</span></div>)}</div>}
          {r.table && <div className="tablewrap short" style={{ marginTop: 12 }}><table><thead><tr><th>Metric</th><th className="num">September</th><th className="num">Jun to Aug</th><th>Read</th></tr></thead><tbody>{r.table.map((row) => <tr key={row[0]}><td>{row[0]}</td><td className="num">{row[1]}</td><td className="num">{row[2]}</td><td style={{ whiteSpace: "normal", color: "var(--muted)" }}>{row[3]}</td></tr>)}</tbody></table></div>}
          <div className="insights">{r.points.map(([h, p]) => <div key={h}><h3 style={{ marginTop: 14 }}>{h}</h3><p>{p}</p></div>)}</div>
        </section>
      ))}
    </>
  );
}

// ============================================================================
// COMPANY REFERRALS
// ============================================================================

const CTYPE = { C: "Pvt Ltd", LLP: "LLP", PT: "Partnership" };
const refBtAgg = (rows, company) => {
  const rs = rows.filter((r) => ["C", "LLP", "PT"].includes(r.code) === company && r.code !== "NA");
  const sg = sumBy(rs, "signups"), c = sumBy(rs, "cSignups");
  return { signups: sg, c, rate: sg ? (100 * c) / sg : null };
};

function TargetTrack({ done, today, target, projected, low, high, unit, monthShort }) {
  const now = done + today;
  const max = Math.max(target || 0, high || 0, projected || 0, now) * 1.1 || 1;
  const p = (v) => `${Math.min(100, (v / max) * 100)}%`;
  return (
    <div className="track" aria-label={`${unit} against target`}>
      <div className="rail" />
      {projected != null && low != null && high != null && <div className="range" style={{ left: p(low), width: `${Math.max(0, ((high - low) / max) * 100)}%` }} />}
      <div className="done" style={{ width: p(now) }} />
      <div className="lbl above left" style={{ left: 0 }}><b>{fmt(now)}</b>{unit}, 1 {monthShort} to now ({fmt(today)} today so far)</div>
      {projected != null && <><div className="mark light" style={{ left: p(projected) }} /><div className="lbl above" style={{ left: p(projected) }}><b>{fmt(projected)}</b>projected{low != null ? `, range ${fmt(low)} to ${fmt(high)}` : ""}</div></>}
      {target ? <><div className="mark" style={{ left: p(target) }} /><div className="lbl below right" style={{ left: p(target) }}><b>{fmt(target)}</b>{monthShort} target</div></> : <div className="lbl below right" style={{ left: "100%" }}><b>no target</b>set in config.json</div>}
    </div>
  );
}

function Company({ T, go }) {
  if (!COMPANY) return <section className="first"><p className="note">Company referral data appears after the next refresh.</p></section>;
  const C = COMPANY, P = C.proj;
  const now = P.toDate + P.todaySoFar;
  const months = C.months, lastFull = months.filter((m) => !m.partial).slice(-1)[0] || {}, cur = months[months.length - 1] || {};
  const prev3 = months.filter((m) => !m.partial).slice(-3);
  const avg3 = (k) => (prev3.length ? prev3.reduce((a, m) => a + (m[k] || 0), 0) / prev3.length : null);
  const recent35 = C.recent.slice(-35);
  const full = recent35.filter((r) => !r.partial);
  const pre = full.filter((r) => r.date < C.launch), post = recent35.filter((r) => r.date >= C.launch);
  const preWd = pre.filter((r) => r.dow !== "Sat" && r.dow !== "Sun");
  const perDayPre = (k, rows) => (rows.length ? sumK(rows, k) / rows.length : null);
  const postFull = post.filter((r) => !r.partial);
  const chartRows = recent35.slice(-28).map((r) => ({ ...r, label: r.day + (r.partial ? "*" : "") }));
  const monthRows = months.map((m) => ({ ...m, label: m.month + (m.partial ? "*" : "") }));
  const ladder = C.camp;
  const cReferees = C.list.map((x) => ({ id: x[0], type: CTYPE[x[1]] || x[1], ref: x[2], refBt: CTYPE[x[3]] || BT[x[3]] || x[3], signup: x[4], ob: x[5], act: x[6], state: STATE[x[7]] || x[7], band: BAND[x[8]] || x[8] || "", post: x[4] >= C.launch }));
  const [only, setOnly] = useState("all");
  const listRows = cReferees.filter((r) => only === "all" || (only === "post" ? r.post : !r.post));
  const refName = (id) => { const r = REFERRERS.find((x) => x.id === id); return r && r.name ? r.name : ""; };
  const withCo = REFERRERS.filter((r) => r.csignups > 0);
  const firstCo = REFERRERS.filter((r) => r.firstAch === "C");
  const setEligible = REFERRERS.filter((r) => r.acts === 0 && r.cobs > 0).length;
  const coRef = refBtAgg(C.refBt, true), indRef = refBtAgg(C.refBt, false);
  const sets = CLAIMS.filter((c) => c.status === "Claimed" && /3|set/i.test(c.reward)).reduce((a, c) => a + c.count, 0);
  const co = C.cohort.find((x) => x.key === "C") || {}, ind = C.cohort.find((x) => x.key === "I") || {};
  const refBt = C.refBt.filter((r) => r.signups > 0);
  const refBtTot = { signups: sumBy(refBt, "signups"), cSignups: sumBy(refBt, "cSignups") };
  const need = P.target ? Math.max(0, P.target - now) : null;
  const pace = P.projected != null ? P.projected : null;
  const status = P.target == null ? null : pace == null ? "too early to project" : pace >= P.target ? "on track" : pace >= 0.85 * P.target ? "close" : "behind";
  return (
    <>
      <div className="pagehead">
        <div>
          <h2 style={{ fontSize: 18 }}>Company referrals</h2>
          <p className="lede"><b>{fmt(now)} compan{now === 1 ? "y has" : "ies have"} onboarded through referrals in {C.monthName}{P.target ? `, against a target of ${fmt(P.target)}` : ""}.</b> {lastFull.month ? `${gName(lastFull.ym)} closed at ${fmt(lastFull.cOnboardings)}. ` : ""}{need !== null && P.daysLeft > 1 ? `Hitting the target needs about ${P.neededPerDay} a day from tomorrow; the last seven days ran at ${P.avg7 == null ? "n/a" : P.avg7.toFixed(1)} a day.` : ""}</p>
        </div>
        <div className="count"><b>Day {C.dayN}</b><span className="sub">of the company offer, live since {C.launchLabel}</span></div>
      </div>

      <section className="first">
        <div className="rules">
          <div className="rule accent"><span className="at">×{C.points}</span><div><b>Every company counts as {C.points}</b><span>towards the speaker (4) and the Thailand trip (10). Five companies is a trip.</span></div></div>
          <div className="rule"><span className="at">3</span><div><b>{C.firstGift || "Set of 3 suitcases"}</b><span>instead of one suitcase, when the first activated referral is a company.</span></div></div>
          <div className="rule"><span className="at">?</span><div><b>What counts as a company</b><span>{C.types}. Freelancers, sole proprietors and HUFs count as individuals.</span></div></div>
        </div>
      </section>

      <section>
        <div className="sechead">
          <h2>{C.monthName} company onboardings against the target</h2>
          <span className="note">{status ? <span className={`pill ${status === "on track" ? "live" : status === "behind" ? "warn" : "gray"}`}>{status}</span> : null} Company referees by the day they finished onboarding, each counted once on their first referrer. Projection uses full days only{P.fullDays < 5 ? "; with fewer than five full days it is a rough guess" : ""}.</span>
        </div>
        <TargetTrack done={P.toDate} today={P.todaySoFar} target={P.target} projected={P.projected} low={P.low} high={P.high} unit="company onboardings" monthShort={C.monthShort} />
        <div className="stats" style={{ marginTop: 22 }}>
          <Stat T={T} label={`Company onboardings, ${C.monthShort}`} value={fmt(now)} hero sub={`${fmt(P.todaySoFar)} today so far. ${prev3.map((m) => `${m.month.split(" ")[0]} ${fmt(m.cOnboardings)}`).join(", ")}`} />
          <Stat T={T} label="Company signups" value={fmt(cur.cSignups)} sub={`referees who signed up as a company in ${C.monthShort}. ${lastFull.ym ? gName(lastFull.ym) : ""}: ${fmt(lastFull.cSignups)}`} />
          <Stat T={T} label="Company onboardings, last 7 days" value={fmt(sumK(full.slice(-7), "cOnboardings"))} sub={`against ${fmt(sumK(full.slice(-14, -7), "cOnboardings"))} the seven days before`} delta={chg(sumK(full.slice(-7), "cOnboardings"), sumK(full.slice(-14, -7), "cOnboardings"))} />
          <Stat T={T} label="Companies as a share of referral onboardings" value={cur.share == null ? "n/a" : `${cur.share}%`} sub={`${fmt(cur.cOnboardings)} of ${fmt(cur.refOnboardings)}. Last three months averaged ${avg3("share") == null ? "n/a" : avg3("share").toFixed(1) + "%"}`} />
          <Stat T={T} label="Referrals' share of all company onboardings" value={cur.refShareOfCompany == null ? "n/a" : `${cur.refShareOfCompany}%`} sub={`${fmt(cur.cOnboardings)} of ${fmt(cur.allCompanyOnboardings)} companies that joined Skydo in ${C.monthShort}. ${lastFull.ym ? gName(lastFull.ym) : ""}: ${lastFull.refShareOfCompany}%`} />
          <Stat T={T} label="Referrers who brought a company" value={fmt(ladder.post.cReferrers)} sub={`since ${C.launchLabel}, of ${fmt(ladder.post.referrers)} referrers. ${fmt(withCo.length)} on the whole ladder`} />
        </div>
        <Notes items={N.company} title="What the company numbers say" />
      </section>

      <section>
        <div className="grid2">
          <div>
            <div className="sechead"><h2>Day by day, last four weeks</h2><span className="note">Bars: company signups. Line: company onboardings. * today so far.</span></div>
            <div className="chart" style={{ height: 240 }}>
              <ResponsiveContainer>
                <ComposedChart data={chartRows} margin={{ top: 14, right: 8, left: -22, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="label" {...axis(T)} interval="preserveStartEnd" minTickGap={18} />
                  <YAxis {...axis(T)} allowDecimals={false} />
                  <Tooltip content={<Tip />} cursor={{ fill: T.wash }} />
                  <Legend iconSize={10} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
                  {chartRows.some((x) => x.day === C.launchLabel) && <ReferenceLine x={chartRows.find((x) => x.day === C.launchLabel).label} stroke={T.muted} strokeDasharray="3 3" label={{ value: "offer live", position: "insideTopRight", fontSize: 11, fill: T.muted }} />}
                  <Bar isAnimationActive={false} dataKey="cSignups" name="Company signups" fill={T.s4} radius={[3, 3, 0, 0]} maxBarSize={18}>{chartRows.map((x) => <Cell key={x.date} fill={T.s4} opacity={x.partial ? 0.45 : 1} />)}</Bar>
                  <Line isAnimationActive={false} dataKey="cOnboardings" name="Company onboardings" stroke={T.s3} strokeWidth={2} dot={{ r: 2.5, fill: T.s3, stroke: T.surface, strokeWidth: 1.5 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <div className="tablewrap short" style={{ marginTop: 10 }}><table className="compact" style={{ minWidth: 0 }}>
              <thead><tr><th>Per day</th><th className="num">Company signups</th><th className="num">Company onboardings</th><th className="num">Referrers bringing a company</th></tr></thead>
              <tbody>
                <tr><td>Before the offer, weekdays <span className="muted">({preWd.length} days)</span></td><td className="num">{one(perDayPre("cSignups", preWd))}</td><td className="num">{one(perDayPre("cOnboardings", preWd))}</td><td className="num">{one(perDayPre("cReferrers", preWd))}</td></tr>
                <tr><td>Before the offer, all days <span className="muted">({pre.length} days)</span></td><td className="num">{one(perDayPre("cSignups", pre))}</td><td className="num">{one(perDayPre("cOnboardings", pre))}</td><td className="num">{one(perDayPre("cReferrers", pre))}</td></tr>
                <tr className="hl"><td>Since {C.launchLabel} <span className="muted">({postFull.length} full day{postFull.length === 1 ? "" : "s"}{post.length > postFull.length ? " + today" : ""})</span></td><td className="num">{postFull.length ? one(perDayPre("cSignups", postFull)) : `${fmt(sumK(post, "cSignups"))} today`}</td><td className="num">{postFull.length ? one(perDayPre("cOnboardings", postFull)) : `${fmt(sumK(post, "cOnboardings"))} today`}</td><td className="num">{postFull.length ? one(perDayPre("cReferrers", postFull)) : `${fmt(sumK(post, "cReferrers"))} today`}</td></tr>
              </tbody>
            </table></div>
          </div>
          <div>
            <div className="sechead"><h2>Month by month</h2><span className="note">Company onboardings through referrals by type. Line: their share of all referral onboardings. * month to date.</span></div>
            <div className="chart" style={{ height: 240 }}>
              <ResponsiveContainer>
                <ComposedChart data={monthRows} margin={{ top: 14, right: -14, left: -22, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={T.grid} />
                  <XAxis dataKey="label" {...axis(T)} interval={1} />
                  <YAxis yAxisId="l" {...axis(T)} allowDecimals={false} />
                  <YAxis yAxisId="r" orientation="right" {...axis(T)} tickFormatter={(v) => `${v}%`} />
                  <Tooltip content={<Tip fmtv={(v, k) => (k === "share" ? `${v}%` : fmt(v))} />} cursor={{ fill: T.wash }} />
                  <Legend iconSize={10} wrapperStyle={{ fontSize: 12, color: T.ink2 }} />
                  <Bar yAxisId="l" isAnimationActive={false} dataKey="pvt" name="Pvt Ltd" stackId="c" fill={T.s4} maxBarSize={26} />
                  <Bar yAxisId="l" isAnimationActive={false} dataKey="llp" name="LLP" stackId="c" fill={T.s1} maxBarSize={26} />
                  <Bar yAxisId="l" isAnimationActive={false} dataKey="partnership" name="Partnership" stackId="c" fill={T.s3} radius={[3, 3, 0, 0]} maxBarSize={26} />
                  <Line yAxisId="r" isAnimationActive={false} dataKey="share" name="Share of referral onboardings" stroke={T.ink} strokeWidth={2} dot={{ r: 2.5, fill: T.ink, stroke: T.surface, strokeWidth: 1.5 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <div className="tablewrap short" style={{ marginTop: 10 }}><table className="compact" style={{ minWidth: 0 }}>
              <thead><tr><th>Month</th><th className="num">Company onboardings</th><th className="num">Pvt Ltd</th><th className="num">LLP</th><th className="num">Partnership</th><th className="num">Share of referral onboardings</th><th className="num">Company signups</th></tr></thead>
              <tbody>{months.slice(-5).map((m) => <tr key={m.ym} className={m.partial ? "hl" : ""}><td>{m.month}{m.partial ? " (to date)" : ""}</td><td className="num"><b>{fmt(m.cOnboardings)}</b></td><td className="num">{fmt(m.pvt)}</td><td className="num">{fmt(m.llp)}</td><td className="num">{fmt(m.partnership)}</td><td className="num">{m.share == null ? "n/a" : `${m.share}%`}</td><td className="num">{fmt(m.cSignups)}</td></tr>)}</tbody>
            </table></div>
          </div>
        </div>
      </section>

      <section>
        <div className="grid2">
          <div>
            <div className="sechead"><h2>Who refers companies</h2><span className="note">Last 90 days of referee signups, by the referrer's own business type.</span></div>
            <div className="tablewrap short"><table className="compact" style={{ minWidth: 0 }}>
              <thead><tr><th>Referrer is a</th><th className="num">Referrers</th><th className="num">Signups sent</th><th className="num">Company signups</th><th style={{ paddingLeft: 16 }}>Share that are companies</th></tr></thead>
              <tbody>
                {refBt.map((r) => <tr key={r.code}><td>{r.bt}</td><td className="num">{fmt(r.referrers)}</td><td className="num">{fmt(r.signups)}</td><td className="num">{fmt(r.cSignups)}</td><td style={{ paddingLeft: 16, whiteSpace: "nowrap" }}><span className="bar" style={{ width: Math.min(90, (r.cShare || 0) * 2), background: "var(--s4, #eda100)" }} />{r.cShare == null ? "n/a" : `${r.cShare}%`}</td></tr>)}
                <tr className="hl"><td><b>All referrers</b></td><td className="num"></td><td className="num"><b>{fmt(refBtTot.signups)}</b></td><td className="num"><b>{fmt(refBtTot.cSignups)}</b></td><td style={{ paddingLeft: 16 }}><b>{pct(refBtTot.cSignups, refBtTot.signups)}</b></td></tr>
              </tbody>
            </table></div>
            <p className="note" style={{ marginTop: 10 }}>{coRef.rate != null && indRef.rate != null ? `When the referrer is itself a company, ${coRef.rate.toFixed(0)}% of the referees it brings are companies; for freelancers and sole proprietors it is ${indRef.rate.toFixed(0)}%. ` : ""}Individuals still send the larger number because there are far more of them: {fmt(indRef.c)} company signups against {fmt(coRef.c)} from company referrers.</p>
          </div>
          <div>
            <div className="sechead"><h2>Do company signups finish onboarding?</h2><span className="note">Referee signups from {C.cohortWindow}.</span></div>
            <div className="tablewrap short"><table className="compact" style={{ minWidth: 0 }}>
              <thead><tr><th>Referee type</th><th className="num">Signups</th><th className="num">Onboarded</th><th className="num">Signup to onboarded</th></tr></thead>
              <tbody>{C.cohort.map((r) => <tr key={r.key} className={r.key === "C" ? "hl" : ""}><td>{r.label}</td><td className="num">{fmt(r.signups)}</td><td className="num">{fmt(r.onboarded)}</td><td className="num">{r.obRate == null ? "n/a" : `${r.obRate}%`}</td></tr>)}</tbody>
            </table></div>
            <p className="note" style={{ marginTop: 10 }}>{co.obRate != null && ind.obRate != null ? `A company that signs up finishes onboarding ${co.obRate}% of the time against ${ind.obRate}% for individuals. ` : ""}How many go on to pay is on the <a href="#quality" onClick={(e) => { e.preventDefault(); go("quality"); }}>Onboarding quality</a> tab.</p>
          </div>
        </div>
      </section>

      <section>
        <div className="sechead">
          <h2>Companies on the live ladder</h2>
          <span className="note">{fmt(cReferees.length)} company referees since {MS.startLabel}, {fmt(cReferees.filter((r) => r.post).length)} of them since the offer went live. {fmt(firstCo.length)} referrer{firstCo.length === 1 ? " has" : "s have"} a company as their first activated referral (the set of 3); {fmt(setEligible)} more have a company onboarded and nothing activated yet. {sets} set{sets === 1 ? "" : "s"} claimed.</span>
        </div>
        <div className="tabs" role="tablist">
          <button className={only === "all" ? "on" : ""} onClick={() => setOnly("all")}>All {cReferees.length}</button>
          <button className={only === "post" ? "on" : ""} onClick={() => setOnly("post")}>Since {C.launchLabel} ({cReferees.filter((r) => r.post).length})</button>
          <button className={only === "pre" ? "on" : ""} onClick={() => setOnly("pre")}>Before ({cReferees.filter((r) => !r.post).length})</button>
        </div>
        <div className="tablewrap" style={{ maxHeight: 460 }}>
          <table style={{ minWidth: 860 }}>
            <thead><tr><th className="num" style={{ textAlign: "left" }}>Company referee</th><th>Type</th><th>Referred by</th><th>Referrer type</th><th>Signed up</th><th>Onboarded</th><th>First payment</th><th>Stated volume</th><th>Status</th></tr></thead>
            <tbody>
              {listRows.map((r) => (
                <tr key={r.id}>
                  <td>Exporter {r.id}</td><td>{r.type}</td>
                  <td style={{ whiteSpace: "normal" }}>{refName(r.ref) ? <>{refName(r.ref)} <span className="muted">{r.ref}</span></> : <>Exporter {r.ref}</>}</td>
                  <td>{r.refBt || <span className="muted">not set</span>}</td><td>{r.signup}</td>
                  <td>{r.ob || <span className="muted">not yet</span>}</td><td>{r.act || <span className="muted">not yet</span>}</td>
                  <td>{r.band || <span className="muted">not stated</span>}</td>
                  <td><span className={"pill " + (r.state === "Activated" ? "live" : r.state === "Onboarded" ? "" : "gray")}>{r.state}</span></td>
                </tr>
              ))}
              {listRows.length === 0 && <tr><td colSpan={9} className="muted">None yet.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="note" style={{ marginTop: 10 }}>A referee's type is the business type on their Skydo account today. Onboarded and first-payment dates are the referee's own. The 2x rule is applied here to every company activated on campaign {MS.campaignId}; the backend's own count decides what a referrer can claim.</p>
      </section>

      <section>
        <div className="sechead"><h2>Go deeper</h2></div>
        <div className="live three">
          <button className="livecard" onClick={() => go("campaign")}><div><b>The whole ladder</b><span>All referrals on the live campaign, not just companies.</span></div><span className="pill live">campaign</span></button>
          <button className="livecard" onClick={() => go("referrers")}><div><b>Referrer by referrer</b><span>Search a referrer and open every referee they brought.</span></div><span className="pill gray">list</span></button>
          <button className="livecard" onClick={() => go("quality")}><div><b>Onboarding quality</b><span>Company against individual referees: who goes on to pay.</span></div><span className="pill gray">quality</span></button>
        </div>
      </section>
    </>
  );
}

// ============================================================================
// DETAILS HUB
// ============================================================================

function Details({ go }) {
  const cards = [
    ["trends", "Thirteen months of referrals", "Signups, onboardings, share rate and referral share of all onboardings, with every campaign change marked.", "trend"],
    ["cohorts", "Who refers, cohort by cohort", "Share rate by product state and referral history since Jun 2025. The place to check whether never-referrers are moving.", "cohorts"],
    ["referrers", "Every referrer on the live campaign", `${fmt(REFERRERS.length)} referrers. Sort, filter, and open each one to see the referees they brought.`, "list"],
    ["campaigns", "Past campaigns side by side", `${fmt(CAMPAIGNS.filter((c) => !c.partner).length)} gift campaigns since 2025 on signups a day, onboarding, activation and gifts claimed.`, "history"],
    ["gold", "Gold coin pilot", "The October pilot on 10,060 never-referrers and the November coin for everyone. Ended 23 Nov.", "ended"],
    ["reads", "Reads", `${fmt(READS.length)} dated analyses and the timeline of campaign changes, kept as written.`, "notes"],
  ];
  return (
    <>
      <div className="pagehead"><div><h2 style={{ fontSize: 18 }}>Details</h2><p className="sub">Everything behind the main tabs. Nothing here needs a daily look; come when a number on Daily, Weekly, Campaign or Company referrals raises a question.</p></div></div>
      <section className="first">
        <div className="live">
          {cards.map(([k, h, s, p]) => <button key={k} className="livecard" onClick={() => go(k)}><div><b>{h}</b><span>{s}</span></div><span className="pill gray">{p}</span></button>)}
        </div>
      </section>
    </>
  );
}

// ============================================================================
// APP
// ============================================================================

// Three tabs for the daily look, one for the month, and everything else behind Details.
const PRIMARY = [["daily", "Daily"], ["weekly", "Weekly"], ["campaign", "Campaign"], ["company", "Company referrals"], ["month", `${(D.MONTH || PACE).monthName}`], ["quality", "Onboarding quality"]];
const DETAIL_TABS = [["trends", "Trends"], ["cohorts", "Cohorts"], ["referrers", "Referrers"], ["campaigns", "Past campaigns"], ["gold", "Gold coin pilot"], ["reads", "Reads"]];
const ALIAS = { overview: "trends", yesterday: "daily", milestone: "campaign", help: "details" };   // links to the old tab names keep working
const VIEWS = PRIMARY.concat([["details", "Details"]], DETAIL_TABS).map((t) => t[0]);
const readHash = () => { let h = (window.location.hash || "").replace("#", ""); h = ALIAS[h] || h; return VIEWS.includes(h) ? h : "daily"; };

function HowTo() {
  return (
    <section>
      <details className="more">
        <summary>How to read this page</summary>
        <div className="howto" style={{ marginTop: 14 }}>
          <div><b>Every morning: Daily</b><span>Opens on yesterday: one sentence, five numbers and the funnel. Pick any of the last 30 days at the top, today included, or switch to "Several days" to add them up. Arrows compare with the same weekdays in the four weeks before.</span></div>
          <div><b>Every Monday: Weekly</b><span>Opens on last week, Monday to Sunday, against the four weeks before it. Pick any of the last 12 weeks, or several at once.</span></div>
          <div><b>Twice a week: Campaign</b><span>Is the live ladder bringing signups, who is close to a gift, what has been claimed.</span></div>
          <div><b>Twice a week: Company referrals</b><span>Company onboardings against the month's target, who refers companies, and every company on the ladder.</span></div>
          <div><b>Weekly: the month</b><span>Where signups and onboardings will land by month end.</span></div>
          <div><b>Weekly: Onboarding quality</b><span>The guardrails: do referees onboard quickly and go on to pay. Activations live only here, because they lag signups by weeks and add noise to the daily read.</span></div>
          <div><b>When something looks off: Details</b><span>Trends, cohorts, the referrer list, referee quality, past campaigns and written reads.</span></div>
          <div><b>Freshness</b><span>The dot in the top bar shows the last refresh. Data updates at 9 am, noon, 3, 6 and 9 pm IST. Need it sooner? Press Refresh data. A day is a calendar day in IST.</span></div>
        </div>
      </details>
    </section>
  );
}


// "Refresh data": opens the GitHub workflow that the Mac watches. Once a request is in, the page checks data.json
// every minute and reloads itself when a newer refresh lands. GitHub's public API answers without a login.
const REPO = (() => {
  const m = window.location.hostname.match(/^([^.]+)\.github\.io$/), seg = window.location.pathname.split("/").filter(Boolean)[0];
  return m && seg ? `${m[1]}/${seg}` : "jn-atishay/referrals-master";
})();
const WF = "request-refresh.yml";
async function latestRequest() {
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WF}/runs?per_page=1`, { headers: { Accept: "application/vnd.github+json" } });
    if (!r.ok) return null;
    const j = await r.json(); const run = (j.workflow_runs || [])[0];
    return run ? Date.parse(run.created_at) : null;
  } catch (e) { return null; }
}
function RefreshButton() {
  const asOf = SNAPSHOT.asOfIso ? Date.parse(SNAPSHOT.asOfIso) : 0;
  const [state, setState] = useState("idle");   // idle | opened | pending | done
  const [reqAt, setReqAt] = useState(null);
  const [open, setOpen] = useState(false);
  // On load: is a request already waiting (newer than this data)?
  useEffect(() => { latestRequest().then((t) => { if (t && t > asOf + 60000) { setReqAt(t); setState("pending"); } }); }, []);
  // After the button: look for the new request every 20 s for up to 6 minutes.
  useEffect(() => {
    if (state !== "opened") return;
    const since = Date.now() - 60000; let n = 0;
    const id = setInterval(async () => {
      n += 1; const t = await latestRequest();
      if (t && t > since) { setReqAt(t); setState("pending"); clearInterval(id); }
      else if (n >= 18) { setState("idle"); clearInterval(id); }
    }, 20000);
    return () => clearInterval(id);
  }, [state]);
  // While pending: check data.json every minute and reload when a newer refresh lands.
  useEffect(() => {
    if (state !== "pending") return;
    const id = setInterval(async () => {
      try {
        const r = await fetch("data.json?t=" + Date.now()); const d = await r.json();
        if (d && d.SNAPSHOT && Date.parse(d.SNAPSHOT.asOfIso) > asOf) { setState("done"); clearInterval(id); window.location.reload(); }
      } catch (e) { /* try again next minute */ }
    }, 60000);
    return () => clearInterval(id);
  }, [state]);
  const hhmm = (t) => new Date(t).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
  const label = state === "pending" ? `Refreshing, asked ${reqAt ? hhmm(reqAt) : ""}` : state === "opened" ? "Waiting for your request" : "Refresh data";
  const go = () => { setOpen(false); setState("opened"); window.open(`https://github.com/${REPO}/actions/workflows/${WF}`, "_blank", "noopener"); };
  return (
    <span className="refwrap">
      <button className={`btn${state === "pending" || state === "opened" ? " busy" : ""}`} onClick={() => setOpen(!open)} aria-expanded={open} title="Ask for fresh numbers now">
        {state === "pending" && <i className="spin" aria-hidden="true" />}{label}
      </button>
      {open && <div className="refpop" role="dialog" aria-label="Refresh data">
        <b>Get fresh numbers now</b>
        <ol>
          <li>Press <em>Open GitHub</em>, then <em>Run workflow</em> and the green <em>Run workflow</em> button. You need a GitHub login with access to this repository.</li>
          <li>The refresh starts within two minutes and takes about ten. This page reloads by itself when the new numbers land.</li>
        </ol>
        <p className="muted">Runs on the Mac that owns the refresh, so it has to be awake and online. Scheduled refreshes run at 9 am, noon, 3, 6 and 9 pm IST.</p>
        <div className="r"><button className="btn primary" onClick={go}>Open GitHub</button><button className="btn" onClick={() => setOpen(false)}>Cancel</button></div>
      </div>}
    </span>
  );
}

function Freshness() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(id); }, []);
  const ms = SNAPSHOT.asOfIso ? Date.parse(SNAPSHOT.asOfIso) : NaN;
  const age = isFinite(ms) ? (now - ms) / 60000 : null;
  const txt = age === null ? "" : age < 2 ? "just now" : age < 60 ? `${Math.round(age)} min ago` : age < 48 * 60 ? `${Math.round(age / 60)} h ago` : `${Math.round(age / 1440)} days ago`;
  const cls = age === null ? "" : age > 24 * 60 ? " old" : age > 1.5 * 60 ? " stale" : "";
  return <span className={`fresh${cls}`} title={`Data as of ${SNAPSHOT.asOf}`}><i />Updated {SNAPSHOT.asOf.replace(/^\d+ \w+ \d+, /, "")}{txt ? `, ${txt}` : ""}</span>;
}

export default function MilestoneDashboard() {
  const T = useTheme();
  const [pref, setPrefState] = useState(readPref);
  const [view, setView] = useState(readHash);
  useEffect(() => { const fn = () => setView(readHash()); window.addEventListener("hashchange", fn); return () => window.removeEventListener("hashchange", fn); }, []);
  const go = (v) => { setView(v); try { history.replaceState(null, "", "#" + v); } catch (e) { window.location.hash = v; } window.scrollTo({ top: 0, behavior: "smooth" }); };
  const cycle = () => { const next = pref === "auto" ? "dark" : pref === "dark" ? "light" : "auto"; setPref(next); setPrefState(next); };
  const inDetails = view === "details" || DETAIL_TABS.some((t) => t[0] === view);
  const yRow = MONTH && MONTH.recent ? MONTH.recent.filter((r) => !r.partial).slice(-1)[0] : null;
  const wRow = WEEK_UNITS.length ? WEEK_UNITS[WEEK_UNITS.length - 1] : null;
  const counts = { daily: yRow ? yRow.day : "", weekly: wRow ? `w/c ${wRow.from}` : "", campaign: SNAPSHOT.campaignEnded ? "ended" : `day ${SNAPSHOT.campaignDay}`, company: COMPANY ? `${fmt(COMPANY.proj.toDate + COMPANY.proj.todaySoFar)}${COMPANY.proj.target ? " of " + COMPANY.proj.target : ""}` : "", month: MONTH ? `day ${MONTH.fullDays + 1}` : "" };

  return (
    <div className="app">
      <style>{css}</style>
      <header className="top">
        <div className="topin">
          <div className="brand">
            <div className="l"><div className="logo" aria-hidden="true">Sk</div><div><h1>Skydo referrals</h1></div></div>
            <div className="r">
              <Freshness />
              <RefreshButton />
              <button className="btn" onClick={cycle} title="Switch between automatic, dark and light">{pref === "auto" ? "Theme: auto" : pref === "dark" ? "Theme: dark" : "Theme: light"}</button>
            </div>
          </div>
          <nav role="tablist" aria-label="Sections">
            {PRIMARY.map(([k, label]) => <button key={k} role="tab" aria-selected={view === k} className={view === k ? "on" : ""} onClick={() => go(k)}>{label}{counts[k] ? <b>{counts[k]}</b> : null}</button>)}
            <span className="sep" aria-hidden="true" />
            <button role="tab" aria-selected={inDetails} className={`minor${inDetails ? " on" : ""}`} onClick={() => go("details")}>Details<b>{DETAIL_TABS.length}</b></button>
          </nav>
        </div>
      </header>

      <div className="wrap">
        {inDetails && <div className="subnav" role="tablist" aria-label="Details">
          <button className={view === "details" ? "on" : ""} onClick={() => go("details")}>All details</button>
          {DETAIL_TABS.map(([k, label]) => <button key={k} className={view === k ? "on" : ""} onClick={() => go(k)}>{label}</button>)}
        </div>}
        {view === "daily" && <Period key="day" kind="day" T={T} go={go} />}
        {view === "weekly" && <Period key="week" kind="week" T={T} go={go} />}
        {view === "campaign" && <Campaign T={T} go={go} />}
        {view === "company" && <Company T={T} go={go} />}
        {view === "month" && <MonthProjection T={T} />}
        {view === "details" && <Details go={go} />}
        {view === "trends" && <Overview T={T} go={go} />}
        {view === "cohorts" && <Cohorts T={T} />}
        {view === "reads" && <Reads />}
        {view === "gold" && <Gold T={T} />}
        {view === "referrers" && <Referrers />}
        {view === "quality" && <Quality T={T} />}
        {view === "campaigns" && <Campaigns T={T} />}
        {(view === "daily" || view === "details") && <HowTo />}

        <footer>
          Refreshed every hour from 9 am to 11 pm IST, and on request, from Metabase and Mixpanel; the last refresh was {SNAPSHOT.asOf}. A referral counts as activated on the referee's first settled payment. A company is a Pvt Ltd, LLP or Partnership. Internal ids 2, 3, 4, 14, the affiliate referrer 38679 and any flagged referrers are excluded from campaign numbers. Monthly onboarding counts against target include every referral onboarding, flagged referrers included. Share rate is the share of exporters with a settled payment in the period who also referred in it.
        </footer>
      </div>
    </div>
  );
}
