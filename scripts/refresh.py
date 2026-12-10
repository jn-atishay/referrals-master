#!/usr/bin/env python3
"""Rebuilds data.json from Metabase and Mixpanel.

    python3 scripts/refresh.py               run every query, rebuild data.json (keeps the current notes), write raw/summary.json
    python3 scripts/refresh.py --notes-only  merge raw/notes.json into data.json without querying anything
    python3 scripts/refresh.py --force-quality   also rerun the once-a-day referee quality query

Credentials are read at run time from environment variables (METABASE_URL, METABASE_API_KEY, MIXPANEL_USER,
MIXPANEL_SECRET, MIXPANEL_PROJECT) or, failing that, from the Claude Desktop MCP config on this Mac. Nothing is
stored in the repository. If anything fails the script exits non-zero and data.json is left untouched.
"""
import base64
import datetime as dt
import json
import os
import pathlib
import ssl
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "raw"
IST = ZoneInfo("Asia/Kolkata")
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]


# ----------------------------------------------------------------------------------------------------------------
# Connections
# ----------------------------------------------------------------------------------------------------------------
def load_creds():
    env = os.environ
    creds = {
        "metabase_url": env.get("METABASE_URL"), "metabase_key": env.get("METABASE_API_KEY"),
        "mp_user": env.get("MIXPANEL_USER"), "mp_secret": env.get("MIXPANEL_SECRET"), "mp_project": env.get("MIXPANEL_PROJECT"),
    }
    if all(creds.values()):
        return creds
    # Mixpanel login: a private file on this Mac (never in git), {"user", "secret", "project"}.
    mp_file = pathlib.Path.home() / ".config/skydo-referrals/mixpanel.json"
    if mp_file.exists():
        mp = json.loads(mp_file.read_text())
        creds["mp_user"] = creds["mp_user"] or mp.get("user")
        creds["mp_secret"] = creds["mp_secret"] or mp.get("secret")
        creds["mp_project"] = creds["mp_project"] or str(mp.get("project") or "")
    cfg_path = pathlib.Path.home() / "Library/Application Support/Claude/claude_desktop_config.json"
    if not cfg_path.exists():
        sys.exit("No credentials: set METABASE_URL, METABASE_API_KEY, MIXPANEL_USER, MIXPANEL_SECRET, MIXPANEL_PROJECT, or install the Metabase MCP server in Claude Desktop and write ~/.config/skydo-referrals/mixpanel.json.")
    servers = json.loads(cfg_path.read_text()).get("mcpServers", {})
    mb = servers.get("metabase", {}).get("env", {})
    mp_args = servers.get("mcp-mixpanel", {}).get("args", [])
    creds["metabase_url"] = creds["metabase_url"] or mb.get("METABASE_URL")
    creds["metabase_key"] = creds["metabase_key"] or mb.get("METABASE_API_KEY")
    if len(mp_args) >= 3:
        creds["mp_user"] = creds["mp_user"] or mp_args[-3]
        creds["mp_secret"] = creds["mp_secret"] or mp_args[-2]
        creds["mp_project"] = creds["mp_project"] or mp_args[-1]
    missing = [k for k, v in creds.items() if not v]
    if missing:
        sys.exit(f"Missing credentials: {missing}")
    return creds


def ssl_context():
    """Default trust store plus the macOS system keychain, which carries any corporate root the network injects."""
    ctx = ssl.create_default_context()
    try:
        pem = subprocess.run(["security", "find-certificate", "-a", "-p", "/Library/Keychains/System.keychain",
                              "/System/Library/Keychains/SystemRootCertificates.keychain"], capture_output=True, text=True, timeout=30).stdout
        if "BEGIN CERTIFICATE" in pem:
            with tempfile.NamedTemporaryFile("w", suffix=".pem", delete=False) as f:
                f.write(pem)
            ctx.load_verify_locations(cafile=f.name)
            os.unlink(f.name)
    except Exception:
        pass
    return ctx


MP_WAIT_BUDGET = 120  # seconds a whole run may spend waiting on a busy Mixpanel; after that, Mixpanel calls fail fast


class Sources:
    def __init__(self, creds):
        self.c = creds
        self.ctx = ssl_context()
        self.mp_waited = 0
        self.mp_busy = False

    def _get(self, req, timeout):
        """Retry once on any error. When Mixpanel says it is busy (429, or the 403 it sometimes sends when rate limited),
        wait about a minute and try again, up to three tries, instead of giving up."""
        last, attempt = None, 0
        is_mp = "mixpanel.com" in req.full_url
        if is_mp and self.mp_busy:
            raise RuntimeError(f"{req.full_url.split('?')[0]}: skipped, Mixpanel was busy earlier in this run")
        while attempt < 2:
            try:
                with urllib.request.urlopen(req, timeout=timeout, context=self.ctx) as r:
                    return json.load(r)
            except urllib.error.HTTPError as e:
                last = e
                if e.code in (429, 403) and is_mp:
                    wait = min(int(e.headers.get("Retry-After") or 0) or 60, MP_WAIT_BUDGET - self.mp_waited)
                    if wait <= 0:
                        self.mp_busy = True   # out of budget: the rest of this run keeps the previous Mixpanel numbers
                        break
                    self.mp_waited += wait
                    print(f"Mixpanel busy (HTTP {e.code}), waiting {wait}s", file=sys.stderr)
                    time.sleep(wait)
                    continue
                attempt += 1
            except Exception as e:  # noqa: BLE001
                last = e
                attempt += 1
        raise RuntimeError(f"{req.full_url.split('?')[0]}: {last}")

    def metabase(self, sql, database_id):
        body = json.dumps({"database": database_id, "type": "native", "native": {"query": sql}}).encode()
        req = urllib.request.Request(self.c["metabase_url"].rstrip("/") + "/api/dataset", data=body,
                                     headers={"Content-Type": "application/json", "x-api-key": self.c["metabase_key"]})
        r = self._get(req, 300)
        if r.get("status") != "completed":
            raise RuntimeError(f"Metabase: {r.get('error') or r}")
        return r["data"]["rows"]

    def mixpanel_daily(self, event, where, frm, to, typ="unique"):
        """Unique users (typ="unique") or total events (typ="general") per day, {iso date: n}."""
        q = urllib.parse.urlencode({"project_id": self.c["mp_project"], "event": event, "from_date": frm.isoformat(), "to_date": to.isoformat(),
                                    "type": typ, "unit": "day", "where": where})
        auth = base64.b64encode(f"{self.c['mp_user']}:{self.c['mp_secret']}".encode()).decode()
        req = urllib.request.Request(f"https://mixpanel.com/api/query/segmentation?{q}", headers={"Authorization": "Basic " + auth, "Accept": "application/json"})
        r = self._get(req, 120)
        return {k: int(v) for k, v in r["data"]["values"].get(event, {}).items()}

    def mixpanel_funnel_daily(self, funnel_id, frm, to, window_days=1):
        """A saved Mixpanel funnel by day: {iso date: [users starting that day, of them completing within the window]}."""
        q = urllib.parse.urlencode({"project_id": self.c["mp_project"], "funnel_id": funnel_id, "from_date": frm.isoformat(), "to_date": to.isoformat(),
                                    "unit": "day", "length": window_days, "length_unit": "day"})
        auth = base64.b64encode(f"{self.c['mp_user']}:{self.c['mp_secret']}".encode()).decode()
        req = urllib.request.Request(f"https://mixpanel.com/api/query/funnels?{q}", headers={"Authorization": "Basic " + auth, "Accept": "application/json"})
        r = self._get(req, 180)
        return {k: [int(v["analysis"]["starting_amount"]), int(v["analysis"]["completion"])] for k, v in r["data"].items()}

    def mixpanel_unique(self, event, where, frm, to):
        """Unique users over a whole window. Windows that end before today cannot change during the day, so the answer is
        kept in raw/mp_cache.json until the date changes: hourly runs ask Mixpanel once a day instead of every hour."""
        today_iso = dt.datetime.now(IST).date().isoformat()
        key = json.dumps([event, where, frm.isoformat(), to.isoformat()])
        cache_path = ROOT / "raw" / "mp_cache.json"
        cache = {}
        if to.isoformat() < today_iso and cache_path.exists():
            try:
                cache = json.loads(cache_path.read_text())
            except Exception:  # noqa: BLE001
                cache = {}
            if cache.get("day") == today_iso and key in cache.get("items", {}):
                return cache["items"][key]
        n = self._mixpanel_unique(event, where, frm, to)
        if to.isoformat() < today_iso:
            if cache.get("day") != today_iso:
                cache = {"day": today_iso, "items": {}}
            cache["items"][key] = n
            cache_path.parent.mkdir(exist_ok=True)
            cache_path.write_text(json.dumps(cache))
        return n

    def _mixpanel_unique(self, event, where, frm, to):
        days = (to - frm).days + 1
        q = urllib.parse.urlencode({"project_id": self.c["mp_project"], "event": event, "from_date": frm.isoformat(), "to_date": to.isoformat(),
                                    "type": "unique", "interval": days, "where": where})
        auth = base64.b64encode(f"{self.c['mp_user']}:{self.c['mp_secret']}".encode()).decode()
        req = urllib.request.Request(f"https://mixpanel.com/api/query/segmentation?{q}", headers={"Authorization": "Basic " + auth, "Accept": "application/json"})
        r = self._get(req, 120)
        vals = r["data"]["values"].get(event, {})
        return int(sum(vals.values()))


# ----------------------------------------------------------------------------------------------------------------
# Helpers
# ----------------------------------------------------------------------------------------------------------------
def d(s):
    return dt.date.fromisoformat(str(s)[:10])


def lbl(s):
    x = d(s)
    return f"{x.day} {MONTHS[x.month - 1]}"


def num(x, default=0):
    if x is None or x == "":
        return default
    s = str(x)
    return float(s) if "." in s else int(s)


def pct(a, b, digits=1):
    return round(100.0 * a / b, digits) if b else None


def pilot_ids(cfg):
    """The gold coin pilot group (pinned 16 Oct 2026). Pins were removed on 23 Nov, so the list is frozen in a file."""
    path = ROOT / cfg["gold_coin"].get("pilot_file", "gold_pilot_exporters.txt")
    ids = [l.strip() for l in path.read_text().splitlines() if l.strip() and not l.startswith("#")]
    if len(ids) < 10000:
        raise SystemExit(f"gold pilot list has only {len(ids)} ids")
    return ",".join(ids)


def id_file(cfg, key):
    """Exporter ids from the file named by config[key], comma separated; '0' if the key is not set."""
    name = cfg.get(key)
    if not name:
        return "0"
    ids = [l.strip() for l in (ROOT / name).read_text().splitlines() if l.strip() and not l.startswith("#")]
    if not all(i.isdigit() for i in ids):
        raise SystemExit(f"{name}: every line must be an exporter id")
    return ",".join(ids) or "0"


def fill(sql, cfg):
    coin_ids = cfg.get("coin_campaign_ids") or [cfg["gold_coin"]["campaign_id"]]
    always = ",".join(str(x) for x in cfg["always_excluded_referrers"])
    excluded = ",".join(str(x) for x in cfg["always_excluded_referrers"] + cfg["flagged_referrers"])
    reps = {
        "{{EXCLUDED}}": excluded, "{{ALWAYS_EXCLUDED}}": always, "{{CAMPAIGN_ID}}": str(cfg["campaign_id"]),
        "{{CAMPAIGN_START}}": cfg["campaign_start"], "{{SHOW_NAMES}}": "true" if cfg.get("show_customer_names") else "false",
        "{{GOLD_CAMPAIGN_ID}}": str(cfg["gold_coin"]["campaign_id"]), "{{GOLD_START}}": cfg["gold_coin"]["start"],
        "{{CAMPAIGN_HISTORY_IDS}}": ",".join(str(c["id"]) for c in cfg["campaign_history"] + cfg.get("partner_campaigns", [])),
        "{{GOLD_PILOT_IDS}}": pilot_ids(cfg),
        # 9 Dec 2026 bulk move out of manual verification: referees left out of dated referral onboardings, and every swept
        # exporter left out of all-Skydo onboardings and (until a first payment) the cohort bases.
        "{{OB_EXCLUDED_REFEREES}}": id_file(cfg, "onboarding_excluded_referees_file"),
        "{{BULK_ONBOARDED_IDS}}": id_file(cfg, "bulk_onboarded_exporters_file"),
        "{{PARTNER_IDS}}": ",".join(str(c["id"]) for c in cfg.get("partner_campaigns", [])) or "0",
        "{{COIN_CAMPAIGN_IDS}}": ",".join(str(x) for x in coin_ids),
        # A coin claim = any claim on the gold coin campaign, or the first rung of a later ladder that also gives the coin.
        # The first gift changed from a gold coin to a Mokobara suitcase on 1 Dec 2026, so any first-rung claim counts.
        "{{COIN_CLAIM}}": f"(campaign_id = {cfg['gold_coin']['campaign_id']} OR milestone_id IN (SELECT id FROM referral_campaign_milestone WHERE campaign_id IN ({','.join(str(x) for x in coin_ids)}) AND threshold = 1))",
        "{{COMPANY_LAUNCH}}": (cfg.get("company") or {}).get("launch", cfg["campaign_start"]),
        "{{BASELINE_PERIODS}}": ", ".join(f"('{b['key']}', DATE '{b['start']}', DATE '{b['end']}')" for b in (cfg.get("funnel") or {}).get("baselines", []))
                                or "('none', DATE '2026-01-01', DATE '2026-01-01')",
    }
    for k, v in reps.items():
        sql = sql.replace(k, v)
    return "\n".join(l for l in sql.splitlines() if not l.strip().startswith("--"))


def query(src, cfg, name):
    return src.metabase(fill((ROOT / "queries" / name).read_text(), cfg), cfg["metabase_database_id"])


# ----------------------------------------------------------------------------------------------------------------
# Block builders
# ----------------------------------------------------------------------------------------------------------------
def build_pace(rows, cfg, today):
    days = {r[1]: int(r[2]) for r in rows if r[0] == "day"}
    daily = [days.get(today.replace(day=i).isoformat(), 0) for i in range(1, today.day)]
    months = [{"month": MONTHS[int(r[1][5:7]) - 1], "firstN": int(r[3]), "full": int(r[2])} for r in rows if r[0] == "month"]
    tgt = cfg["targets"].get(today.strftime("%Y-%m")) or {}
    nxt = (today.replace(day=28) + dt.timedelta(days=4)).replace(day=1)
    return {
        "ym": today.strftime("%Y-%m"), "target": tgt.get("target"), "stretchPlus": tgt.get("stretchPlus"), "months": months,
        "sepDaily": daily, "sepToDate": sum(daily), "todaySoFar": next((int(r[2]) for r in rows if r[0] == "today"), 0),
        "monthName": MONTH_NAMES[today.month - 1], "monthShort": MONTHS[today.month - 1], "daysInMonth": (nxt - dt.timedelta(days=1)).day,
    }


def build_campaign(rows):
    g = lambda k: [r for r in rows if r[0] == k]
    daily = [{"day": lbl(r[1]), "dow": r[2], "signups": num(r[3]), "referrers": num(r[4]), "onboardings": num(r[5]), "activations": num(r[6]), "claims": num(r[7])} for r in g("daily")]
    quality = [{"week": lbl(r[1]), "signups": num(r[3]), "ob1d": num(r[4]), "ob7d": num(r[5]), "obSoFar": num(r[6]), "actOfOb": num(r[7]), "medianDays": num(r[8])} for r in g("quality")]
    weekly = [{"week": lbl(r[1]), "period": r[2], "signups": num(r[3]), "referrers": num(r[4]), "perRef": float(r[5])} for r in g("weekly")]
    claims = sorted([{"reward": r[1], "threshold": int(r[3]), "status": "Claimed" if r[2] == "CLAIMED" else "Forfeited", "count": int(r[4]),
                      "first": lbl(r[5]), "last": lbl(r[6]), "avgAchieved": num(r[7])} for r in g("claims")], key=lambda x: (x["threshold"], x["status"]))
    top24h = sorted([{"id": int(r[1]), "signups": int(r[3])} for r in g("top24h")], key=lambda x: -x["signups"])
    return daily, quality, weekly, claims, top24h


COHORT_LABELS = [("1", "Activated before month start", 0), ("1a", "never referred before", 1), ("1b", "referred in the past", 1),
                 ("1.1", "transacted this month", 1), ("1.2", "recently dormant (txn in prev 3 mo)", 1), ("1.3", "dormant (no txn 3+ mo)", 1),
                 ("2", "New activations this month (M0)", 0), ("3", "Not activated, onboarded this month", 0), ("4", "Not activated, old onboarder", 0)]


def build_cohorts(rows):
    by = {str(r[0]): r for r in rows}
    out = []
    for cid, label, indent in COHORT_LABELS:
        r = by.get(cid)
        if r is None:
            out.append({"id": cid, "label": label, "indent": indent, "base": 0, "refNow": 0, "rateNow": 0, "refPrev": 0, "ratePrev": 0, "delta": None})
            continue
        base, ref_now, rate_now, ref_prev, rate_prev = int(r[1]), int(r[2]), float(r[3]), int(r[4] or 0), float(r[5] or 0)
        out.append({"id": cid, "label": label, "indent": indent, "base": base, "refNow": ref_now, "rateNow": rate_now, "refPrev": ref_prev, "ratePrev": rate_prev,
                    "delta": round((rate_now - rate_prev) / rate_prev * 100, 1) if rate_prev else None})
    return out


def build_quality(rows, today):
    prev_m = (today.replace(day=1) - dt.timedelta(days=1))
    src = {"prev": f"{MONTHS[prev_m.month - 1]} referrals", "now_single": f"{MONTHS[today.month - 1]}, single-signup referrers", "now_multi": f"{MONTHS[today.month - 1]}, 2+ signup referrers"}
    f = {r[1]: r for r in rows if r[0] == "funnel"}
    funnel = [{"src": src[k], "n": num(f[k][2]), "ob1d": num(f[k][3]), "ob7d": num(f[k][4]), "matureN": num(f[k][5]), "act10": num(f[k][6]), "medianFirstInr": num(f[k][7])}
              for k in ["prev", "now_single", "now_multi"] if k in f]

    def two(group, names, codes, key):
        rows_ = {r[1]: r for r in rows if r[0] == group}
        out = []
        for name, code in zip(names, codes):
            p, c = rows_.get("prev:" + code), rows_.get("now:" + code)
            val = lambda r, i: None if r is None else num(r[i])
            act = lambda r: None if r is None or num(r[4]) == 0 else num(r[5])
            out.append({key: name, "preN": val(p, 2), "preShare": val(p, 3), "preAct": act(p), "cN": val(c, 2), "cShare": val(c, 3), "cAct": act(c)})
        return out

    bt = two("bt", ["Freelancer", "Sole prop", "Company", "LLP", "Partnership", "HUF"],
             ["FREELANCER", "SOLE_PROPRIETORSHIP", "COMPANY", "LIMITED_LIABILITY_PARTNERSHIP", "PARTNERSHIP", "HINDU_UNDIVIDED_FAMILY"], "bt")
    vol = two("vol", ["Not stated", "Under $10K a month", "$10K to 20K", "$20K to 50K", "$50K and above"], ["0", "1", "2", "3", "4"], "vol")
    fx = round(float(next(r[2] for r in rows if r[0] == "fx")))
    return funnel, bt, vol, fx


def build_trends(rows, today):
    out = []
    for r in rows:
        ym = r[0]
        signups, referrers, first_timers, ref_ob, ref_act, all_ob, transactors, sharers = (int(x) for x in r[1:9])
        y, m = int(ym[:4]), int(ym[5:7])
        out.append({"ym": ym, "month": f"{MONTHS[m - 1]} {str(y)[2:]}", "signups": signups, "referrers": referrers, "firstTimers": first_timers,
                    "refOnboardings": ref_ob, "refActivations": ref_act, "allOnboardings": all_ob, "transactors": transactors, "sharers": sharers,
                    "shareRate": pct(sharers, transactors, 2), "refShare": pct(ref_ob, all_ob, 1), "partial": ym == today.strftime("%Y-%m")})
    return out


def build_gold(rows, cfg, today, src):
    gc = cfg["gold_coin"]
    start = d(gc["start"])
    g = lambda k: [r for r in rows if r[0] == k]
    daily = [{"day": lbl(r[1]), "date": r[1], "signups": num(r[2]), "referrers": num(r[3]), "onboarded": num(r[4]), "achieved": num(r[5]), "partial": d(r[1]) == today} for r in g("day")]
    f = g("funnel")[0]
    p = g("pinned")[0]
    weekly = []
    for r in g("week"):
        ws = d(r[1])
        transactors = num(r[6])
        weekly.append({"week": lbl(r[1]), "ws": r[1], "post": ws >= start, "partial": ws + dt.timedelta(days=7) > today, "referrers": num(r[2]), "signups": num(r[3]),
                       "onboarded": num(r[4]), "achieved": num(r[5]), "transactors": transactors, "shareRate": pct(num(r[2]), transactors, 2)})
    yesterday = today - dt.timedelta(days=1)
    mp = {"widgetUsers": None, "claimCta": None, "claimConfirm": None}
    try:
        t = gc["widget_type"]
        mp["widgetUsers"] = src.mixpanel_unique("referral_widget_loaded", f'properties["type"] == "{t}"', start, yesterday)
        mp["claimCta"] = src.mixpanel_unique("referral_milestone_claim_cta_click", f'properties["type"] == "{t}"', start, yesterday)
        mp["claimConfirm"] = src.mixpanel_unique("referral_milestone_claim_confirm_click", f'properties["type"] == "{t}"', start, yesterday)
    except Exception as e:  # noqa: BLE001
        mp["error"] = str(e)[:200]
    return {
        "campaignId": gc["campaign_id"], "label": gc["label"], "reward": gc["reward"], "start": gc["start"], "startLabel": lbl(gc["start"]),
        "dayN": (today - start).days + 1, "window": f"{lbl(gc['start'])} to {lbl(yesterday.isoformat())}",
        "openToAll": gc.get("open_to_all"), "openToAllLabel": lbl(gc["open_to_all"]) if gc.get("open_to_all") else None,
        "end": gc.get("end"), "endLabel": lbl(gc["end"]) if gc.get("end") else None,
        "pinned": {"n": num(p[2]), "date": lbl(p[3]) if p[3] else None, "active90d": num(p[4]), "referredBefore": num(p[5])},
        "funnel": {"signups": num(f[2]), "referrers": num(f[3]), "onboarded": num(f[4]), "achieved": num(f[5]), "claimed": num(f[6]), "firstEverReferrers": num(f[7])},
        "daily": daily, "weekly": weekly,
        "claims": sorted([{"date": lbl(r[1]), "id": int(r[2]), "status": r[3], "source": r[4]} for r in g("claims")], key=lambda x: d(next(r[1] for r in g("claims") if int(r[2]) == x["id"]))),
        "daysToFirst": sorted([{"days": int(r[1]), "n": int(r[2])} for r in g("days_to_first")], key=lambda x: x["days"]),
        **mp,
    }


def build_campaigns(rows, cfg, today):
    meta = {c["id"]: c for c in cfg["campaign_history"]} | {c["id"]: {**c, "partner": True} for c in cfg.get("partner_campaigns", [])}
    out = []
    for r in rows:
        cid, name, active, created_d, first_d, last_d, signups, referrers, onboarded, achieved, claimed, gifts = r
        start = d(created_d)
        last = d(last_d) if last_d else None
        m = meta.get(cid, {})
        live = bool(active) and last is not None and (today - last).days <= 3 and not m.get("end")
        end = today if live else (d(m["end"]) if m.get("end") else (last or start))
        days = max(1, (end - start).days + 1)
        out.append({"id": cid, "name": name, "label": m.get("label", name), "gift": m.get("gift", gifts or ""), "start": created_d, "startLabel": f"{start.day} {MONTHS[start.month - 1]} {str(start.year)[2:]}",
                    "partner": bool(m.get("partner")), "end": None if live else end.isoformat(), "endLabel": "live" if live else f"{end.day} {MONTHS[end.month - 1]} {str(end.year)[2:]}", "live": live, "days": days,
                    "signups": signups, "referrers": referrers, "onboarded": onboarded, "achieved": achieved, "claimed": claimed,
                    "perDay": round(signups / days, 2), "obRate": pct(onboarded, signups), "actRate": pct(achieved, onboarded), "claimRate": pct(claimed, achieved)})
    return out


MONTH_METRICS = [("signups", "Referral signups"), ("firstTimers", "First-time referrers"), ("onboardings", "Referral onboardings"),
                 ("activations", "Referral activations"), ("coins", "First gifts claimed")]


def build_month(rows, cfg, today):
    """The current month day by day against the previous three, with month-end projections per metric.

    Projection methods: 'straight' (to-date average per full day times days in the month), 'dayShare' (to-date divided by the share of
    each previous month that had landed by the same day; mid = mean, low/high = extremes), 'run7' (to-date plus the last seven full
    days' average for the days left). The page shows dayShare when the previous months have data for the metric, else run7."""
    day_rows = {r[1]: r for r in rows if r[0] == "day"}
    keys = ["signups", "referrers", "onboardings", "activations", "coins", "goldSignups", "firstTimers"]
    def vals(iso):
        r = day_rows.get(iso)
        return {k: int(r[i + 2] or 0) for i, k in enumerate(keys)} if r else {k: 0 for k in keys}
    m0 = today.replace(day=1)
    nxt = (today.replace(day=28) + dt.timedelta(days=4)).replace(day=1)
    dim = (nxt - dt.timedelta(days=1)).day
    full = today.day - 1
    left = dim - full
    daily = []
    for i in range(1, today.day + 1):
        iso = m0.replace(day=i).isoformat()
        daily.append({"dom": i, "day": lbl(iso), "date": iso, **vals(iso), "partial": i == today.day})
    recent = []
    for i in range(HISTORY_DAYS - 1, -1, -1):
        day = today - dt.timedelta(days=i)
        iso = day.isoformat()
        recent.append({"dom": day.day, "day": lbl(iso), "date": iso, "dow": day.strftime("%a"), **vals(iso), "partial": day == today})
    prev = []
    pm_end = m0 - dt.timedelta(days=1)
    for _ in range(3):
        pm0 = pm_end.replace(day=1)
        ndays = pm_end.day
        series = [vals(pm0.replace(day=i).isoformat()) for i in range(1, ndays + 1)]
        cum = {}
        for k, _l in MONTH_METRICS:
            run, out = 0, []
            for v in series:
                run += v[k]; out.append(run)
            cum[k] = out
        prev.append({"ym": pm0.strftime("%Y-%m"), "month": MONTHS[pm0.month - 1], "days": ndays,
                     "full": {k: sum(v[k] for v in series) for k, _l in MONTH_METRICS},
                     "firstN": {k: sum(v[k] for v in series[:full]) for k, _l in MONTH_METRICS}, "cum": cum})
        pm_end = pm0 - dt.timedelta(days=1)
    prev.reverse()
    proj = {}
    fulls = daily[:full]
    for k, label in MONTH_METRICS:
        to_date = sum(x[k] for x in fulls)
        today_so_far = daily[-1][k] if daily else 0
        last7 = [x[k] for x in fulls[-7:]]
        avg7 = round(sum(last7) / len(last7), 2) if last7 else None
        shares = [m["firstN"][k] / m["full"][k] for m in prev if m["full"][k] and m["firstN"][k]]
        ds = {"mid": round(to_date / (sum(shares) / len(shares))), "low": round(to_date / max(shares)), "high": round(to_date / min(shares))} if shares and full else None
        proj[k] = {"label": label, "toDate": to_date, "todaySoFar": today_so_far, "avg7": avg7, "cum": [sum(x[k] for x in daily[:i + 1]) for i in range(len(daily))],
                   "straight": round(to_date / full * dim) if full else None, "run7": round(to_date + avg7 * left) if avg7 is not None else None,
                   "dayShare": ds, "projected": (ds["mid"] if ds else (round(to_date + avg7 * left) if avg7 is not None else None)),
                   "method": "dayShare" if ds else "run7", "prev": {m["month"]: m["full"][k] for m in prev}, "prevFirstN": {m["month"]: m["firstN"][k] for m in prev}}
    g = {r[1]: r for r in rows if r[0] == "group"}
    group_labels = [("pinned_first", "Pinned never-referrers, first referral ever"), ("pinned_repeat", "Pinned never-referrers, repeat"),
                    ("open_first", "Everyone else, first referral ever"), ("open_repeat", "Everyone else, repeat referrers")]
    groups = [{"key": k, "label": l, "referrers": num(g[k][2]) if k in g else 0, "signups": num(g[k][3]) if k in g else 0, "onboarded": num(g[k][4]) if k in g else 0,
               "achieved": num(g[k][5]) if k in g else 0, "coins": num(g[k][6]) if k in g else 0} for k, l in group_labels]
    meta = {c["id"]: c for c in cfg["campaign_history"]}
    tags = sorted([{"id": int(r[1]), "signups": num(r[2]), "referrers": num(r[3]), "name": r[4], "label": meta.get(int(r[1]), {}).get("label", r[4])}
                   for r in rows if r[0] == "tag"], key=lambda x: -x["signups"])
    pl = next((r for r in rows if r[0] == "pipeline"), None)
    base = float(cfg.get("referee_activation_baseline") or 0.52)
    pipeline = {"referrersWaiting": num(pl[2]), "refereesWaiting": num(pl[3]), "referrersNoOnboard": num(pl[4]), "signupsNoOnboard": num(pl[5]),
                "coinsTotal": num(pl[6]), "referrersNoCoin": num(pl[7]), "signupsNoCoin": num(pl[8])} if pl else {}
    if pipeline and pipeline["referrersNoCoin"]:
        per = pipeline["signupsNoCoin"] / pipeline["referrersNoCoin"]
        pipeline["eventualCoins"] = round(pipeline["coinsTotal"] + pipeline["referrersNoCoin"] * (1 - (1 - base) ** per))
        pipeline["baseline"] = base
    gc = cfg["gold_coin"]
    return {"ym": today.strftime("%Y-%m"), "monthName": MONTH_NAMES[today.month - 1], "monthShort": MONTHS[today.month - 1], "daysInMonth": dim, "fullDays": full, "daysLeft": left,
            "openToAll": gc.get("open_to_all"), "openToAllLabel": lbl(gc["open_to_all"]) if gc.get("open_to_all") else None, "unitCostInr": gc.get("unit_cost_inr"),
            "target": (cfg["targets"].get(today.strftime("%Y-%m")) or {}).get("target"),
            "daily": daily, "recent": recent, "prev": prev, "proj": proj, "groups": groups, "tags": tags, "pipeline": pipeline}


COHORT_IDS = ["1", "1a", "1b", "1.1", "1.2", "1.3", "2", "3", "4"]
CM_LABELS = {"1": "Activated before month start", "1a": "never referred before", "1b": "referred in the past", "1.1": "paid this month",
                 "1.2": "recently dormant (paid in prev 3 months)", "1.3": "dormant (no payment 3+ months)", "2": "New activations this month",
                 "3": "Not activated, recent onboarder", "4": "Not activated, old onboarder"}


def build_cohorts_m(rows, now):
    """Monthly referral cohorts (queries/13_cohorts.sql): cells[id][ym] = [base, referrers in the full month, referrers month to date].
    Month to date = referred within the same elapsed time of the month as now, so past months compare like for like."""
    months = sorted({r[0] for r in rows})
    cells = {i: {} for i in COHORT_IDS}
    for ym, cid, base, rf, rm in rows:
        cells.setdefault(cid, {})[ym] = [int(base), int(rf), int(rm)]
    cur = now.strftime("%Y-%m")
    full = [m for m in months if m != cur]
    return {"months": months, "current": cur, "latestFull": full[-1] if full else None, "compare": full[-4:-1], "mtdCompare": full[-3:],
            "cutoff": f"day {now.day}, {now:%H:%M}", "labels": CM_LABELS, "cells": cells}


# ----------------------------------------------------------------------------------------------------------------
# Company referrals, yesterday's referrers and the pre-signup funnel
# ----------------------------------------------------------------------------------------------------------------
BT_NAMES = {"F": "Freelancer", "SP": "Sole prop", "C": "Pvt Ltd", "LLP": "LLP", "PT": "Partnership", "HUF": "HUF", "NA": "Not stated"}


def build_company(rows, cfg, today):
    """Company (Pvt Ltd, LLP, Partnership) referees: day by day, month by month, against the month's target, and on the live ladder."""
    cc = cfg.get("company") or {}
    launch = d(cc.get("launch", cfg["campaign_start"]))
    g = lambda k: [r for r in rows if r[0] == k]
    day = {r[1]: r for r in g("day")}
    def vals(iso):
        r = day.get(iso)
        keys = ["cSignups", "iSignups", "uSignups", "cOnboardings", "cActivations", "cReferrers", "obReferrers", "obWithRef"]
        return {k: num(r[i + 2]) if r else 0 for i, k in enumerate(keys)}
    recent = []
    for i in range(HISTORY_DAYS - 1, -1, -1):
        x = today - dt.timedelta(days=i)
        recent.append({"date": x.isoformat(), "day": lbl(x.isoformat()), "dow": x.strftime("%a"), **vals(x.isoformat()), "partial": x == today})
    m0 = today.replace(day=1)
    nxt = (today.replace(day=28) + dt.timedelta(days=4)).replace(day=1)
    dim, full = (nxt - dt.timedelta(days=1)).day, today.day - 1
    month_days = [{"dom": i, "date": m0.replace(day=i).isoformat(), "day": lbl(m0.replace(day=i).isoformat()), **vals(m0.replace(day=i).isoformat()), "partial": i == today.day}
                  for i in range(1, today.day + 1)]
    allco = {r[1]: num(r[2]) for r in g("allco")}
    months = []
    for r in sorted(g("month"), key=lambda r: r[1]):
        ym = r[1]
        y, m = int(ym[:4]), int(ym[5:7])
        c_ob, ref_ob = num(r[2]), num(r[6])
        months.append({"ym": ym, "month": f"{MONTHS[m - 1]} {str(y)[2:]}", "cOnboardings": c_ob, "pvt": num(r[3]), "llp": num(r[4]), "partnership": num(r[5]),
                       "refOnboardings": ref_ob, "cActivations": num(r[7]), "cSignups": num(r[8]), "firstN": num(r[9]), "share": pct(c_ob, ref_ob),
                       "allCompanyOnboardings": allco.get(ym, 0), "refShareOfCompany": pct(c_ob, allco.get(ym, 0)), "partial": ym == today.strftime("%Y-%m")})
    prev3 = [x for x in months if not x["partial"]][-3:]
    to_date = sum(x["cOnboardings"] for x in month_days if not x["partial"])
    today_so_far = month_days[-1]["cOnboardings"] if month_days else 0
    shares = [x["firstN"] / x["cOnboardings"] for x in prev3 if x["cOnboardings"] and x["firstN"]]
    target = (cc.get("targets") or {}).get(today.strftime("%Y-%m"))
    left = dim - full
    last7 = [x["cOnboardings"] for x in recent if not x["partial"]][-7:]
    proj = {"toDate": to_date, "todaySoFar": today_so_far, "fullDays": full, "daysInMonth": dim, "daysLeft": left, "target": target,
            "projected": round(to_date / (sum(shares) / len(shares))) if shares and full else None,
            "low": round(to_date / max(shares)) if shares and full else None, "high": round(to_date / min(shares)) if shares and full else None,
            "straight": round(to_date / full * dim) if full else None, "avg7": round(sum(last7) / len(last7), 2) if last7 else None,
            "neededPerDay": round((target - to_date - today_so_far) / max(1, left - 1), 1) if target and left > 1 else None,
            "prev": [{"month": x["month"], "full": x["cOnboardings"], "firstN": x["firstN"]} for x in prev3]}
    co = {r[1]: r for r in g("cohort")}
    cohort = []
    for k, label in (("C", "Company referees"), ("I", "Individual referees")):
        r = co.get(k)
        s_, o_, a_ = (num(r[2]), num(r[3]), num(r[4])) if r else (0, 0, 0)
        cohort.append({"key": k, "label": label, "signups": s_, "onboarded": o_, "activated": a_, "obRate": pct(o_, s_), "actRate": pct(a_, o_), "signupToAct": pct(a_, s_)})
    refbt = sorted([{"bt": BT_NAMES.get(r[1], r[1]), "code": r[1], "referrers": num(r[2]), "signups": num(r[3]), "cSignups": num(r[4]), "cReferrers": num(r[5]),
                     "cShare": pct(num(r[4]), num(r[3]))} for r in g("refbt")], key=lambda x: -x["cSignups"])
    cp = {r[1]: r for r in g("camp")}
    start = d(cfg["campaign_start"])
    def phase(k, days):
        r = cp.get(k)
        v = [num(x) for x in r[2:10]] if r else [0] * 8
        return {"days": days, "signups": v[0], "cSignups": v[1], "referrers": v[2], "cReferrers": v[3], "onboarded": v[4], "cOnboarded": v[5],
                "activated": v[6], "cActivated": v[7], "cShare": pct(v[1], v[0]), "cPerDay": round(v[1] / days, 2) if days else None,
                "perDay": round(v[0] / days, 2) if days else None}
    pts_row, list_row = g("refpts"), g("list")
    return {
        "launch": launch.isoformat(), "launchLabel": lbl(launch.isoformat()), "dayN": (today - launch).days + 1, "points": cc.get("points", 2),
        "types": cc.get("types", "Pvt Ltd, LLP or Partnership"), "firstGift": cc.get("first_gift", ""), "monthName": MONTH_NAMES[today.month - 1], "monthShort": MONTHS[today.month - 1],
        "recent": recent, "monthDays": month_days, "months": months, "proj": proj, "cohort": cohort,
        "cohortWindow": f"{prev3[0]['month']} to {prev3[-1]['month']}" if prev3 else "", "refBt": refbt,
        "camp": {"pre": phase("pre", max(0, (min(launch, today) - start).days)), "post": phase("post", max(0, (today - launch).days + 1) if today >= launch else 0)},
        "refPoints": json.loads(pts_row[0][2]) if pts_row and pts_row[0][2] else {},
        "list": json.loads(list_row[0][2]) if list_row and list_row[0][2] else [],
    }


HISTORY_DAYS = 127   # 18 weeks of day rows: the Weekly tab offers 12 weeks, each compared with the 4 before it


def build_yesterday(rows, today):
    """Yesterday's top referrers (for the notes), plus every referrer-day of the last 90 days for the Daily and Weekly tabs.
    byDay rows are compact: [date, referrer id, signups, company signups, first ever referral that day (1/0)]; people holds each
    referrer's business type, name and live-campaign signups once."""
    y = today - dt.timedelta(days=1)
    yr = [r for r in rows if r[0] == "yref"]
    people, by_day = {}, []
    for r in yr:
        people[r[1]] = [BT_NAMES.get(r[5], r[5] or ""), r[6] or "", num(r[7])]
        by_day.append([r[8], int(r[1]), num(r[2]), num(r[3]), 1 if r[4] == "t" else 0])
    by_day.sort(key=lambda x: (x[0], -x[2], x[1]))
    refs = sorted([{"id": int(r[1]), "signups": num(r[2]), "company": num(r[3]), "first": r[4] == "t", "bt": BT_NAMES.get(r[5], r[5] or ""),
                    "name": r[6] or "", "campaignSignups": num(r[7])} for r in yr if r[8] == y.isoformat()], key=lambda x: (-x["signups"], x["id"]))[:15]
    return {"date": y.isoformat(), "day": lbl(y.isoformat()), "dow": y.strftime("%a"), "referrers": refs, "byDay": by_day, "people": people}


FUNNEL_EVENTS = [("home", "Viewed /home", "unique"), ("refPage", "Viewed /referral", "unique"),
                 ("copy", "referral_copy_link_click", "unique"), ("landed", "referee_landed", "general")]


def build_funnel(src, cfg, today, old, base_rows):
    """The pre-signup funnel from Mixpanel (the 'Referrals daily dashboard' board): people opening the home page and the referral page,
    people copying their link, friends landing on it. Mass referrers are excluded by Mixpanel user id. Baselines are the average weekday
    and weekend day of three past periods; the Mixpanel half is computed once and kept until the periods in config.json change."""
    fc = cfg.get("funnel") or {}
    ids = [str(i) for i in fc.get("mixpanel_excluded_user_ids", [])]
    where = f'not (properties["$user_id"] in [{", ".join(json.dumps(i) for i in ids)}])' if ids else "1 == 1"
    prev = old.get("FUNNEL") or {}
    out = {"days": prev.get("days", {}), "stale": False, "events": {k: ev for k, ev, _t in FUNNEL_EVENTS}}
    try:
        frm = today - dt.timedelta(days=HISTORY_DAYS - 1)
        series = {k: src.mixpanel_daily(ev, where, frm, today, typ) for k, ev, typ in FUNNEL_EVENTS}
        out["days"] = {(frm + dt.timedelta(days=i)).isoformat(): {k: series[k].get((frm + dt.timedelta(days=i)).isoformat(), 0) for k, _e, _t in FUNNEL_EVENTS} for i in range(HISTORY_DAYS)}
    except Exception as e:  # noqa: BLE001
        out["stale"], out["error"] = True, str(e)[:200]
    if fc.get("copy_landed_funnel_id") and not out["stale"]:
        # Copied link -> a referee landed within 1 day: the board's saved funnel, by the day of the copy.
        try:
            cl = src.mixpanel_funnel_daily(fc["copy_landed_funnel_id"], frm, today)
            for iso, v in out["days"].items():
                c = cl.get(iso)
                v["copiers1d"], v["landed1d"] = (c[0], c[1]) if c else (None, None)
        except Exception as e:  # noqa: BLE001
            out["copyLandedError"] = str(e)[:200]
            for iso, v in out["days"].items():
                old_v = (prev.get("days") or {}).get(iso) or {}
                v["copiers1d"], v["landed1d"] = old_v.get("copiers1d"), old_v.get("landed1d")
    periods = fc.get("baselines", [])
    sig = json.dumps([periods, ids, fc.get("copy_landed_funnel_id")], sort_keys=True)
    mp_base = prev.get("mpBaselines") if prev.get("baselineSig") == sig else None
    if mp_base is None and periods and not out["stale"]:
        try:
            lo, hi = min(d(p["start"]) for p in periods), max(d(p["end"]) for p in periods)
            series = {k: src.mixpanel_daily(ev, where, lo, hi, typ) for k, ev, typ in FUNNEL_EVENTS}
            keys = [k for k, _e, _t in FUNNEL_EVENTS]
            if fc.get("copy_landed_funnel_id"):
                cl = src.mixpanel_funnel_daily(fc["copy_landed_funnel_id"], lo, hi)
                series["copiers1d"] = {k: v[0] for k, v in cl.items()}
                series["landed1d"] = {k: v[1] for k, v in cl.items()}
                keys += ["copiers1d", "landed1d"]
            mp_base = {}
            for p in periods:
                acc = {"wd": {k: [] for k in keys}, "we": {k: [] for k in keys}}
                x = d(p["start"])
                while x <= d(p["end"]):
                    for k in keys:
                        acc["we" if x.isoweekday() >= 6 else "wd"][k].append(series[k].get(x.isoformat(), 0))
                    x += dt.timedelta(days=1)
                mp_base[p["key"]] = {t: {k: round(sum(v) / len(v), 1) if v else None for k, v in acc[t].items()} for t in ("wd", "we")}
        except Exception as e:  # noqa: BLE001
            out["baselineError"] = str(e)[:200]
    db = {}
    for r in base_rows:
        if r[0] == "base":
            db.setdefault(r[1], {})[r[2]] = {"days": num(r[3]), "signups": num(r[4]), "onboardings": num(r[5]), "cOnboardings": num(r[6]), "referrers": num(r[7]), "obReferrers": num(r[8]), "obWithRef": num(r[9])}
    out["mpBaselines"], out["baselineSig"] = mp_base, sig if mp_base is not None else None
    out["baselines"] = [{"key": p["key"], "label": p["label"], "period": p["period"],
                         "wd": {**((mp_base or {}).get(p["key"], {}).get("wd") or {}), **db.get(p["key"], {}).get("wd", {})},
                         "we": {**((mp_base or {}).get(p["key"], {}).get("we") or {}), **db.get(p["key"], {}).get("we", {})}} for p in periods]
    return out


def build_yield(rows):
    """Per-referrer yield over whole campaigns (queries/14_campaign_yield.sql): the live campaign so far against each baseline
    period over the same number of days and over its whole period, and how spread out repeat referrers' signups and onboardings were."""
    out = {"yield": {}, "spread": {}, "n": None}
    for r in rows:
        if r[0] == "yield":
            refs, sig, orefs, obs, days = (num(x) for x in r[3:8])
            out["yield"].setdefault(r[1], {})[r[2]] = {"referrers": refs, "signups": sig, "obReferrers": orefs, "onboardings": obs, "days": days}
            if r[1] == "live":
                out["n"] = days
        elif r[0] == "spread":
            out["spread"].setdefault(r[1], {})[r[2]] = [num(x) for x in r[3:8]]
    return out


def company_summary(C, Y, F, M):
    """The slice of the new blocks the notes writer needs."""
    rec = [r for r in C["recent"] if not r["partial"]]
    y = rec[-1] if rec else None
    fd = F.get("days", {})
    def funnel_day(iso):
        v = fd.get(iso)
        return v if v else None
    same_wd = [r for r in rec[:-1] if y and r["dow"] == y["dow"]][-4:]
    return {
        "launch": C["launchLabel"], "dayN": C["dayN"], "pointsPerCompany": C["points"], "types": C["types"], "firstGift": C["firstGift"],
        "target": C["proj"], "yesterday": y, "last7": {k: sum(r[k] for r in rec[-7:]) for k in ("cSignups", "cOnboardings", "cActivations")},
        "previous7": {k: sum(r[k] for r in rec[-14:-7]) for k in ("cSignups", "cOnboardings", "cActivations")},
        "months": C["months"][-4:], "cohort": C["cohort"], "cohortWindow": C["cohortWindow"], "refBt": C["refBt"], "ladderPhases": C["camp"],
        "companyRefereesOnLadder": len(C["list"]),
        "referrersWithCompanyFirst": sum(1 for v in C["refPoints"].values() if v[3] == "C"),
        "funnel": {"yesterday": funnel_day(Y["date"]) if Y else None, "sameWeekdayPrior4": [funnel_day(r["date"]) for r in same_wd],
                   "baselines": F.get("baselines"), "stale": F.get("stale")},
        "yesterdayReferrers": [{k: v for k, v in r.items() if k != "name"} for r in (Y or {}).get("referrers", [])],
    }


# ----------------------------------------------------------------------------------------------------------------
# Summary for the notes writer
# ----------------------------------------------------------------------------------------------------------------
def cohort_summary(g):
    """The cohort read for the notes: latest full month against the three before, and this month to date against the same point of those months."""
    cells, cur, lf, cmp_ = g["cells"], g["current"], g["latestFull"], g["compare"]
    rate = lambda v, k: round(100.0 * v[k] / v[0], 2) if v and v[0] else None
    avg = lambda xs: round(sum(xs) / len(xs), 2) if xs else None
    out = {"latestFull": lf, "compareMonths": cmp_, "monthToDateCompareMonths": g["mtdCompare"], "current": cur, "monthToDateCutoff": g["cutoff"], "cohorts": {}}
    for cid in COHORT_IDS:
        c = cells.get(cid, {})
        f, n = rate(c.get(lf), 1), rate(c.get(cur), 2)
        pf = avg([x for x in (rate(c.get(m), 1) for m in cmp_) if x is not None])
        pn = avg([x for x in (rate(c.get(m), 2) for m in g["mtdCompare"]) if x is not None])
        out["cohorts"][cid] = {"label": CM_LABELS[cid], "base": (c.get(cur) or [0])[0],
                               "fullMonth": {"shareRate": f, "prior3Avg": pf, "deltaPts": round(f - pf, 2) if f is not None and pf is not None else None,
                                             "referrers": (c.get(lf) or [0, 0])[1]},
                               "monthToDate": {"shareRate": n, "prior3SamePointAvg": pn, "deltaPts": round(n - pn, 2) if n is not None and pn is not None else None,
                                               "referrers": (c.get(cur) or [0, 0, 0])[2]}}
    return out


def daily_summary(M):
    rec = [r for r in M["recent"] if not r["partial"]]
    keys = ["signups", "goldSignups", "referrers", "firstTimers", "onboardings", "activations", "coins"]
    wd = M.get("widgetDaily") or {}
    def block(rows):
        return {k: sum(r[k] for r in rows) for k in keys} | {"days": len(rows), "widgetUsers": sum(wd.get(r["date"], 0) for r in rows) if wd else None}
    y = rec[-1] if rec else None
    return {"yesterday": ({k: y[k] for k in keys} | {"date": y["date"], "day": y["day"], "dow": y["dow"], "widgetUsers": wd.get(y["date"])}) if y else None,
            "last7": block(rec[-7:]), "previous7": block(rec[-14:-7]), "sameWeekdayLastWeek": ({k: rec[-8][k] for k in keys} | {"day": rec[-8]["day"]}) if len(rec) >= 8 else None,
            "weeks": [{"weekOf": rec[i]["day"], **block(rec[i:i + 7])} for i in range(max(0, len(rec) - 28), len(rec) - 6, 7)] if len(rec) >= 7 else [],
            "openToAll": M.get("openToAllLabel"), "widgetDailyError": M.get("widgetDailyError")}


def summarise(data, top24h, cfg, today):
    P, S = data["PACE"], data["SNAPSHOT"]
    refs = data["REFERRERS_RAW"]
    acts = lambda r: r[7]
    full = S["fullDays"]
    shares = [m["firstN"] / m["full"] for m in P["months"] if m["full"]] if full else []
    t = P["sepToDate"]
    proj = {"mid": round(t / (sum(shares) / len(shares))) if shares else None, "low": round(t / max(shares)) if shares else None,
            "high": round(t / min(shares)) if shares else None, "straight": round(t / full * P["daysInMonth"]) if full else None}
    left = P["daysInMonth"] - full
    need = (P["target"] - t) if P["target"] else None
    D = data["DAILY"]
    cohorts_mix = {}
    for c in ["FT", "RN", "R1", "R3"]:
        g = [r for r in refs if r[9] == c]
        sg, ob = sum(r[5] for r in g), sum(r[6] for r in g)
        cohorts_mix[c] = {"referrers": len(g), "signups": sg, "each": round(sg / len(g), 2) if g else 0, "obPct": pct(ob, sg, 0), "activations": sum(acts(r) for r in g)}
    one = [r for r in refs if r[5] == 1]
    many = [r for r in refs if r[5] > 1]
    gold = data["GOLD"]
    pre = [w for w in gold["weekly"] if not w["post"]]
    post = [w for w in gold["weekly"] if w["post"]]
    tr = data["TRENDS"]
    return {
        "asOf": S["asOf"], "today": today.isoformat(), "campaignEnded": S.get("campaignEnded", False),
        "pace": {"month": P["monthName"], "fullDays": full, "toDate": t, "todaySoFar": P["todaySoFar"], "target": P["target"], "stretchPlus": P["stretchPlus"], "daysInMonth": P["daysInMonth"],
                 "daysLeftInclToday": left, "monthShares": [{"month": m["month"], "pctByDay": round(100 * m["firstN"] / m["full"], 1) if m["full"] else None, "full": m["full"]} for m in P["months"]],
                 "projection": proj, "last7Avg": round(sum(P["sepDaily"][-7:]) / max(1, len(P["sepDaily"][-7:])), 1), "stillNeeded": need,
                 "neededPerDayInclToday": round(need / left, 1) if need is not None and left else None, "daily": P["sepDaily"]},
        "daily": {"lastDay": D[-1] if D else None, "last7": D[-7:], "bestDay": max(D, key=lambda x: x["signups"]) if D else None,
                  "campaignWeeks": [{"week": w["week"], "signups": w["signups"], "referrers": w["referrers"], "perRef": w["perRef"]} for w in data["WEEKLY"] if w["period"] == "campaign"],
                  "top24h": top24h, "flagThreshold": 25},
        "ladder": {"referrers": len(refs), "unlocked": sum(1 for r in refs if acts(r) >= 1), "claimedAny": sum(1 for r in refs if r[8]),
                   "pipelineUnderZero": sum(r[6] for r in refs if acts(r) == 0),
                   "rungs": [{"at": g["at"], "gift": g["gift"], "reached": sum(1 for r in refs if acts(r) >= g["at"]),
                              "oneAway": sum(1 for r in refs if acts(r) == g["at"] - 1)} for g in (cfg.get("milestone") or {}).get("rungs", [])],
                   "top": [{"id": r[0], "activations": acts(r), "onboarded": r[6], "signups": r[5], "claimed": r[8]} for r in sorted(refs, key=lambda r: (-acts(r), -r[6]))[:10]]},
        "cohorts": data["COHORTS"], "cohortLabels": data["COHORT_LABELS"],
        "mix": cohorts_mix,
        "weeklyQuality": data["QUALITY"], "claims": data["CLAIMS"], "popup": data["POPUP"],
        "referrers": {"total": len(refs), "signups": sum(r[5] for r in refs), "onboarded": sum(r[6] for r in refs), "activations": sum(acts(r) for r in refs),
                      "single": {"n": len(one), "obPct": pct(sum(r[6] for r in one), len(one), 0)},
                      "multi": {"n": len(many), "signups": sum(r[5] for r in many), "obPct": pct(sum(r[6] for r in many), sum(r[5] for r in many), 0), "activations": sum(acts(r) for r in many)},
                      "topBySignups": [{"id": r[0], "signups": r[5], "onboarded": r[6], "activations": acts(r)} for r in sorted(refs, key=lambda r: -r[5])[:4]],
                      "zeroOnboarded": {"n": sum(1 for r in refs if r[6] == 0), "signups": sum(r[5] for r in refs if r[6] == 0)},
                      "neverActivatedSelf": {"n": sum(1 for r in refs if not r[4]), "signups": sum(r[5] for r in refs if not r[4]), "onboarded": sum(r[6] for r in refs if not r[4]), "activations": sum(acts(r) for r in refs if not r[4])}},
        "refereeQuality": {"funnel": [{**f, "medianFirstUsd": round(f["medianFirstInr"] / data["FX"]) if f["medianFirstInr"] else None} for f in data["Q_FUNNEL"]],
                           "bt": data["Q_BT"], "vol": data["Q_VOL"], "fx": data["FX"], "refreshedOn": data.get("qualityRefreshedOn")},
        "trends": {"last4": tr[-4:], "sameMonthLastYearAvailable": len(tr) >= 13},
        "gold": {"label": gold["label"], "dayN": gold["dayN"], "pinned": gold["pinned"], "funnel": gold["funnel"], "widgetUsers": gold.get("widgetUsers"), "claims": gold["claims"],
                 "daysToFirst": gold["daysToFirst"], "lastDays": gold["daily"][-7:],
                 "preWeeks": {"n": len(pre), "avgReferrers": round(sum(w["referrers"] for w in pre) / len(pre), 1) if pre else None, "avgShareRate": round(sum((w["shareRate"] or 0) for w in pre) / len(pre), 2) if pre else None},
                 "postWeeks": post},
        "campaigns": data["CAMPAIGNS"],
        "cohortGrid": cohort_summary(data["COHORTM"]),
        "dailyRead": daily_summary(data["MONTH"]),
        "campaignYield": data.get("YIELD"),
        "company": company_summary(data["COMPANY"], data.get("YESTERDAY"), data.get("FUNNEL") or {}, data["MONTH"]),
        "month": {k: v for k, v in data["MONTH"].items() if k not in ("daily", "prev", "recent", "widgetDaily")} | {
            "lastDays": [{k2: v2 for k2, v2 in x.items() if k2 != "date"} for x in data["MONTH"]["daily"][-8:]],
            "prevMonths": [{"month": m["month"], "full": m["full"], "firstN": m["firstN"]} for m in data["MONTH"]["prev"]]},
    }


# ----------------------------------------------------------------------------------------------------------------
def main():
    args = sys.argv[1:]
    cfg = json.loads((ROOT / "config.json").read_text())
    data_path = ROOT / "data.json"
    old = json.loads(data_path.read_text()) if data_path.exists() else {}
    RAW.mkdir(exist_ok=True)

    if "--notes-only" in args:
        notes_path = RAW / "notes.json"
        if not notes_path.exists():
            sys.exit("raw/notes.json not found")
        notes = json.loads(notes_path.read_text())
        if not isinstance(notes, dict):
            sys.exit("raw/notes.json must be an object")
        old["notes"] = {**old.get("notes", {}), **notes}
        data_path.write_text(json.dumps(old, ensure_ascii=False, indent=1) + "\n")
        print(f"Merged {len(notes)} notes into data.json")
        return

    now = dt.datetime.now(IST)
    today = now.date()
    start, end = d(cfg["campaign_start"]), d(cfg["campaign_end"])
    src = Sources(load_creds())

    pace_rows = query(src, cfg, "02_org_pace.sql")
    camp_rows = query(src, cfg, "01_campaign.sql")
    cohort_rows = query(src, cfg, "03_cohorts.sql")
    ref_rows = query(src, cfg, "04_referrers.sql")
    trend_rows = query(src, cfg, "06_trends.sql")
    gold_rows = query(src, cfg, "07_goldcoin.sql")
    hist_rows = query(src, cfg, "08_campaigns.sql")
    detail_rows = query(src, cfg, "09_referrer_detail.sql")
    month_rows = query(src, cfg, "10_month.sql")
    cm_rows = query(src, cfg, "13_cohorts.sql")
    yield_rows = query(src, cfg, "14_campaign_yield.sql")
    company_rows = query(src, cfg, "12_company.sql")

    data = {k: v for k, v in old.items()}  # keep every key the current file has
    data["SNAPSHOT"] = {"asOf": f"{today.day} {MONTHS[today.month - 1]} {today.year}, {now:%H:%M} IST", "asOfIso": now.isoformat(timespec="minutes"),
                        "campaignStart": cfg["campaign_start"], "campaignEnd": cfg["campaign_end"], "campaignDay": min((today - start).days + 1, (end - start).days + 1),
                        "campaignDays": (end - start).days + 1, "daysLeft": max(0, (end - today).days), "campaignEnded": today > end,
                        "fullDays": today.day - 1, "campaignFullDays": (today - start).days}
    data["PACE"] = build_pace(pace_rows, cfg, today)
    data["DAILY"], data["QUALITY"], data["WEEKLY"], data["CLAIMS"], top24h = build_campaign(camp_rows)
    data["COHORTS"] = build_cohorts(cohort_rows)
    prev_m = today.replace(day=1) - dt.timedelta(days=1)
    data["COHORT_LABELS"] = {"now": MONTHS[today.month - 1], "prev": MONTHS[prev_m.month - 1]}
    data["REFERRERS_RAW"] = json.loads(ref_rows[0][4]) if ref_rows and ref_rows[0][4] else []
    data["REFERRER_DETAIL"] = json.loads(detail_rows[0][0]) if detail_rows and detail_rows[0][0] else {}
    data["TRENDS"] = build_trends(trend_rows, today)
    data["GOLD"] = build_gold(gold_rows, cfg, today, src)
    data["CAMPAIGNS"] = build_campaigns(hist_rows, cfg, today)
    data["MONTH"] = build_month(month_rows, cfg, today)
    data["COHORTM"] = build_cohorts_m(cm_rows, now)
    data["YIELD"] = build_yield(yield_rows)
    data.pop("GRID", None)
    data["COMPANY"] = build_company(company_rows, cfg, today)
    data["YESTERDAY"] = build_yesterday(company_rows, today)
    data["FUNNEL"] = build_funnel(src, cfg, today, old, company_rows)
    ms = cfg.get("milestone") or {}
    data["MILESTONE"] = {**ms, "campaignId": cfg["campaign_id"], "start": cfg["campaign_start"], "end": cfg["campaign_end"],
                         "startLabel": lbl(cfg["campaign_start"]), "endLabel": lbl(cfg["campaign_end"]),
                         "deadlineLabel": lbl(ms["activation_deadline"]) + " " + ms["activation_deadline"][:4] if ms.get("activation_deadline") else None}
    data["EVENTS"] = [{**e, "label": lbl(e["date"]) + " " + str(d(e["date"]).year)[2:], "ym": e["date"][:7]} for e in cfg.get("events", [])]
    try:
        wts = [cfg["gold_coin"]["widget_type"], cfg.get("milestone_widget_type")]
        where = " or ".join(f'properties["type"] == "{w}"' for w in wts if w)
        data["MONTH"]["widgetDaily"] = src.mixpanel_daily("referral_widget_loaded", where, today - dt.timedelta(days=34), today)
    except Exception as e:  # noqa: BLE001
        data["MONTH"]["widgetDaily"] = (old.get("MONTH") or {}).get("widgetDaily") or {}
        data["MONTH"]["widgetDailyError"] = str(e)[:200]

    if "--force-quality" in args or old.get("qualityRefreshedOn") != today.isoformat() or not all(k in old for k in ("Q_FUNNEL", "Q_BT", "Q_VOL", "FX")):
        data["Q_FUNNEL"], data["Q_BT"], data["Q_VOL"], data["FX"] = build_quality(query(src, cfg, "05_referee_quality.sql"), today)
        data["qualityRefreshedOn"] = today.isoformat()

    yesterday = today - dt.timedelta(days=1)
    try:
        wt = cfg.get("milestone_widget_type", "moonshot_campaign")
        data["POPUP"] = {"widgetUniqueUsers": src.mixpanel_unique("referral_widget_loaded", f'properties["type"] == "{wt}"', start, yesterday),
                         "claimCta": src.mixpanel_unique("referral_milestone_claim_cta_click", 'properties["type"] != ""', start, yesterday),
                         "claimConfirm": src.mixpanel_unique("referral_milestone_claim_confirm_click", 'properties["type"] != ""', start, yesterday),
                         "keepReferring": src.mixpanel_unique("referral_milestone_keep_referring_click", "1 == 1", start, yesterday),
                         "window": f"{lbl(start.isoformat())} to {lbl(yesterday.isoformat())}", "stale": False}
    except Exception as e:  # noqa: BLE001
        data["POPUP"] = {**old.get("POPUP", {}), "stale": True, "error": str(e)[:200]}

    data.setdefault("notes", {})
    data_path.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n")
    summary = summarise(data, top24h, cfg, today)
    (RAW / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1))
    g = data["GOLD"]["funnel"]
    print(f"OK {data['SNAPSHOT']['asOf']}: {data['PACE']['monthName']} onboardings {data['PACE']['sepToDate']} + {data['PACE']['todaySoFar']} today; "
          f"{len(data['REFERRERS_RAW'])} campaign referrers; gold coin {g['signups']} signups / {g['achieved']} activated / {g['claimed']} claimed; "
          f"popup {'stale' if data['POPUP'].get('stale') else 'fresh'}; quality refreshed {data.get('qualityRefreshedOn')}; "
          f"company onboardings {data['COMPANY']['proj']['toDate']} + {data['COMPANY']['proj']['todaySoFar']} today of {data['COMPANY']['proj']['target']}; funnel {'stale' if data['FUNNEL'].get('stale') else 'fresh'}; "
          f"{data['MONTH']['monthShort']} projection signups {data['MONTH']['proj']['signups']['projected']} / onboardings {data['MONTH']['proj']['onboardings']['projected']} / coins {data['MONTH']['proj']['coins']['projected']}")
    if top24h and top24h[0]["signups"] > 25:
        print(f"CHECK: referrer {top24h[0]['id']} has {top24h[0]['signups']} signups in the last 24 hours")


if __name__ == "__main__":
    main()
