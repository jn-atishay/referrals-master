# Skydo referrals dashboard

Live at https://jn-atishay.github.io/referrals-master/ (repository `jn-atishay/referrals-master`). A static page (`index.html`) that renders everything from `data.json`. A job on a Mac rebuilds `data.json` from Metabase and Mixpanel and pushes it, every hour from 9:00 to 23:00 IST and whenever someone presses **Refresh data** on the page; GitHub Pages serves the latest commit.

The page has four main tabs and a Details section.

- **Daily** (`#daily`, the default): opens on yesterday. Pick any of the last 30 days at the top (today included) or switch to "Several days" and pick up to 30, with presets for today, yesterday, the last 7, 14 or 30 days and this month. Everything is compared with three baseline periods (the same as the Mixpanel "Referrals daily dashboard" board): the iPhone ladder (Sep to Oct 2026), single gifts (Jul to Aug 2026) and no gifts (1 Jan to 8 Feb 2026), using each period's average weekday or weekend day matched to the days picked. One sentence on where the pick sits among the three, five numbers each against the three baselines, the funnel from opening the app to a referee onboarding in absolutes and in step-to-step conversion rates against the three baselines (top four steps from Mixpanel; the same weekdays in the four weeks before are kept as a last column for the recent trend), a day-by-day table when several days are picked, charts with the pick lit up, and who referred.
- **Weekly** (`#weekly`): the same view for Monday-to-Sunday weeks. Opens on last week; pick any of the last 12 weeks, or several.
- **Campaign** (`#campaign`): the live ladder (campaign 37): rules, totals, before and after the company offer, daily chart, where referrers sit on the ladder in points, who is closest to a gift, claims.
- **Company referrals** (`#company`): company (Pvt Ltd, LLP, Partnership) onboardings through referrals against the month's target, day by day and month by month, who refers companies, how company referees convert, and every company referee on the ladder.
- **Month** (`#month`): the current month against the last three, with month-end projections and the onboarding target.
- **Onboarding quality** (`#quality`): the guardrails. Signup-to-onboarded rate, onboarding speed by signup week, referral activations by month, company against individual referees, and referee business type and stated volume. Activations appear only here: they lag signups by weeks and are noise in the daily read.
- **Details** (`#details`): Trends (`#trends`, thirteen months with campaign changes marked), Cohorts (`#cohorts`), Referrers (`#referrers`), Past campaigns (`#campaigns`), Gold coin pilot (`#gold`), Reads (`#reads`).

Old links keep working: `#overview` opens Trends, `#yesterday` opens Daily, `#milestone` opens Campaign.

## Files
- `index.html` built page. Rebuild after editing `src/dashboard.jsx` with `python3 scripts/build_html.py`.
- `data.json` the only file the refresh job changes.
- `config.json` campaign ids and dates, `events` (the dated campaign changes drawn as numbered lines on the Overview and Cohorts charts and listed on the Reads tab), monthly targets, excluded and flagged referrers, the gold coin campaign (`open_to_all` = the day it became the offer for everyone; `unit_cost_inr`, when set, adds a rupee cost next to coin counts), `referee_activation_baseline` (the share of referee signups assumed to pay eventually, used for the eventual-coins estimate), the campaign history list, whether customer names are shown.
- `queries/` the SQL the refresh runs. Placeholders (`{{EXCLUDED}}`, `{{ALWAYS_EXCLUDED}}`, `{{CAMPAIGN_ID}}`, `{{GOLD_CAMPAIGN_ID}}`, ...) are filled from `config.json`.
- `queries/12_company.sql` feeds the Company referrals tab, the company split and the referrer lists (every referrer-day of the last 90 days) on the Daily and Weekly tabs, ladder points per referrer, and the database half of the funnel baselines. `build_company`, `build_yesterday` and `build_funnel` (127 days of day rows, `HISTORY_DAYS`) in `scripts/refresh.py` shape it. `config.json` holds the company offer (`company`: launch date, points per company, monthly company-onboarding targets) and the funnel settings (`funnel`: Mixpanel user ids to leave out, the three baseline periods).
- `queries/13_cohorts.sql` feeds the Cohorts tab: one row per month since Jan 2026 and cohort (1, 1a, 1b, 1.1, 1.2, 1.3, 2, 3, 4) with cohort size, referrers in the full month and referrers up to the same point of the month as now (like for like).
- `queries/10_month.sql` feeds the Nov projection and Day by day tabs (daily series for the current and previous three months, referrer groups, campaign tags, coin pipeline). Projections are computed in `scripts/refresh.py` (`build_month`): day-share against the previous three months where they have the metric, else the last seven days run forward.
- `queries/09_referrer_detail.sql` feeds the popup on the Referrers tab (referrer profile plus every referee: business type, dates, stated band, transaction count, settled volume).
- `scripts/refresh.py` runs every query plus the Mixpanel counts and rebuilds `data.json` (under a minute; the first run after the baseline periods change takes four extra Mixpanel calls). `--notes-only` merges `raw/notes.json` into `data.json` without querying.
- `scripts/validate.py` blocks a commit if data is malformed or contains customer emails, phone numbers or unwanted names.
- `ROUTINE.md` the prompt for the scheduled job: run the script, write the notes, validate, push.
- `raw/` (ignored by git) the script's `summary.json` for the notes writer and the job's `notes.json`.

## How a refresh works
1. `python3 scripts/refresh.py` pulls the numbers. Credentials come from environment variables (`METABASE_URL`, `METABASE_API_KEY`, `MIXPANEL_USER`, `MIXPANEL_SECRET`, `MIXPANEL_PROJECT`) or, failing that, Metabase from the Metabase MCP entry in the Claude Desktop config and Mixpanel from `~/.config/skydo-referrals/mixpanel.json` (`{"user", "secret", "project"}`, mode 600) on the same machine. Nothing is stored in this repository.
2. The scheduled Claude job writes `raw/notes.json` from `raw/summary.json`, merges it with `--notes-only`, runs the validator, commits `data.json` and pushes.
3. GitHub Pages rebuilds within a minute. The page shows "Updated ... ago" in the top bar and turns amber after an hour and a half without a refresh.

## Refresh data button
The button opens the `Refresh data` workflow (`.github/workflows/request-refresh.yml`) on GitHub; pressing **Run workflow** there records a request and does nothing else. On the Mac, launchd job `com.atishay.milestone-refresh-request` runs `~/code/milestone-refresh-request.sh` every two minutes: when it sees a new run of that workflow it starts `~/code/milestone-refresh.sh`, the same script the schedule uses. A lock (`logs/.refresh.lock`) keeps two refreshes from overlapping. The page notices the request through GitHub's public API and reloads itself when the new `data.json` lands. No credentials leave the Mac, so the Mac has to be awake and online. Requests and skipped runs are logged in `logs/refresh.log`.

## One-time setup
1. Create a repository, add these files and push. Settings > Pages > Deploy from branch > main, folder `/ (root)`.
2. Install the Metabase MCP server in Claude Desktop and write `~/.config/skydo-referrals/mixpanel.json` on the machine that will run the job, or export the five environment variables.
3. Schedule `claude -p "$(cat ROUTINE.md)"` every hour from 9:00 to 23:00 IST from the repository folder (the launchd job on the current machine logs to `logs/refresh.log`). Run it once by hand and check the result before trusting the schedule.

## Privacy
GitHub Pages sites are public unless the organisation has GitHub Enterprise Cloud with private Pages. Anyone with the link can see campaign metrics, targets, exporter ids and, when `show_customer_names` is true, referrer names. The validator refuses emails and phone numbers.

## Adding or removing a flagged referrer
Edit `flagged_referrers` in `config.json`. The next run excludes them from campaign metrics; their onboardings still count toward the monthly target. `always_excluded_referrers` removes a referrer from every number on the page, the target included.

## Definitions

- **Referral onboardings** (Daily, Weekly, month target, baselines, trends, company onboardings): every row in `aud_referral_relation` where `referral_state` became `ONBOARDING_COMPLETE`, dated by `CAST(updated_at AS date)`, with no referrer exclusions. This matches the team's Metabase question, so partner-link referrals and the affiliate referrer count, and the date is when the status changed. Changed on 3 Dec 2026; it runs about 3 to 10 percent above the old count (first account date, first referrer only). Referees listed in `onboarding_excluded_referees.txt` are left out of these dated counts (and the Milestone tab's daily onboardings): on 9 Dec 2026 everyone stuck in manual verification was bulk-moved to onboarded, so 215 old referees would otherwise show as 9-10 Dec onboardings. Funnel and campaign tables that read the current referral state still count them, because they are onboarded now. The full swept list (`bulk_onboarded_exporters.txt`, 5,533 exporters) is also left out of all-Skydo onboardings (the referral share on Overview and the company share) and, until an exporter makes a first payment, out of the cohort bases.
- **Onboardings per referrer** uses only the rows with an exporter referrer.
