-- Company referrals, plus the referrer list and baselines the Yesterday tab needs.
-- A "company" referee is a Pvt Ltd (COMPANY), LLP or Partnership. Freelancer, Sole proprietorship and HUF are "individual".
-- Signups / referrers exclude {{EXCLUDED}} (internal + flagged). Onboardings and activations use the target definition:
-- each referee once, on their first referrer, {{ALWAYS_EXCLUDED}} only, dated by first CC account / first settled payment (IST).
-- Rows (all text): g, k, v1..v8.
--   'day'    k = date, from three months before this month to today.
--            v1 company signups, v2 individual signups, v3 signups with no business type yet, v4 company onboardings,
--            v5 company activations, v6 referrers who sent a company signup that day, v7 referrers whose referees onboarded that day, v8 onboardings with an exporter referrer.
--   'month'  k = YYYY-MM, last 13 months. v1 company onboardings, v2 Pvt Ltd, v3 LLP, v4 Partnership, v5 all referral onboardings,
--            v6 company activations, v7 company signups, v8 company onboardings in the first N days (N = full days this month).
--   'allco'  k = YYYY-MM. v1 every company onboarding on Skydo that month, referred or not.
--   'cohort' k = C | I. Referee signups in the three full months before this one: v1 signups, v2 onboarded, v3 activated.
--   'refbt'  k = referrer business type code. Last 90 days: v1 referrers, v2 signups, v3 company signups, v4 referrers with a company signup.
--   'camp'   k = pre | post (live campaign signups before / since {{COMPANY_LAUNCH}}). v1 signups, v2 company signups, v3 referrers,
--            v4 referrers with a company signup, v5 onboarded, v6 company onboarded, v7 activated, v8 company activated.
--   'refpts' k = j. v1 = JSON object {referrer id: [company signups, company onboarded, company activated, type of first activated referee]}.
--   'list'   k = j. v1 = JSON array, one row per company referee on the live campaign:
--            [referee id, type code, referrer id, referrer type code, signup date, onboarded date, activated date, state, stated band].
--   'yref'   k = referrer id, one row per referrer per day for the last 90 days including today. v1 signups that day, v2 company
--            signups that day, v3 first ever referral that day (t/f), v4 business type code, v5 name (blank unless {{SHOW_NAMES}}),
--            v6 signups on the live campaign so far, v7 the date.
--   'base'   k = baseline period key. v1 wd | we (Mon-Fri / Sat-Sun), v2 days, v3 signups per day, v4 onboardings per day,
--            v5 company onboardings per day, v6 referrers per day (distinct referrers each day, averaged),
--            v7 first referrers with a referee onboarding, per day.
WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date d),
m AS (SELECT date_trunc('month', d)::date m0, (date_trunc('month', d) - INTERVAL '3 months')::date m3,
             (date_trunc('month', d) - INTERVAL '12 months')::date m12, EXTRACT(day FROM d)::int - 1 AS n FROM today),
ex AS (
  SELECT id, CASE WHEN business_type::text IN ('COMPANY','LIMITED_LIABILITY_PARTNERSHIP','PARTNERSHIP') THEN 'C'
                  WHEN business_type IS NULL THEN 'U' ELSE 'I' END grp,
    CASE business_type::text WHEN 'FREELANCER' THEN 'F' WHEN 'SOLE_PROPRIETORSHIP' THEN 'SP' WHEN 'COMPANY' THEN 'C'
      WHEN 'LIMITED_LIABILITY_PARTNERSHIP' THEN 'LLP' WHEN 'PARTNERSHIP' THEN 'PT' WHEN 'HINDU_UNDIVIDED_FAMILY' THEN 'HUF' ELSE '' END code
  FROM exporter
),
rr AS (
  SELECT r.id rid, r.campaign_id, r.referrer_exporter_id ref, r.referee_exporter_id referee, r.referral_state::text st,
         (r.referral_date AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date sd, r.referral_date rdate,
         COALESCE(e.grp, 'U') grp, COALESCE(e.code, '') code
  FROM referral_relation r LEFT JOIN ex e ON e.id = r.referee_exporter_id
  WHERE r.is_deleted = false AND r.referrer_exporter_id IS NOT NULL AND r.referrer_exporter_id NOT IN ({{EXCLUDED}})
    AND r.referral_state IN ('SIGNUP_COMPLETE','ONBOARDING_COMPLETE','ACHIEVED')
),
firsts AS (SELECT ref, MIN(sd) first_sd FROM rr GROUP BY 1),
rd AS (
  SELECT DISTINCT ON (referee_exporter_id) referee_exporter_id referee, referrer_exporter_id ref FROM referral_relation
  WHERE referral_state IN ('ONBOARDING_COMPLETE','ACHIEVED') AND is_deleted = false
    AND referrer_exporter_id IS NOT NULL AND referrer_exporter_id NOT IN ({{ALWAYS_EXCLUDED}})
  ORDER BY referee_exporter_id, referral_date
),
ob AS (SELECT exporter_id, MIN(created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date fo FROM cc_account GROUP BY 1),
act AS (SELECT exporter_id, MIN(settlement_date AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date fa
        FROM public."transaction" WHERE transaction_state = 'EXPORTER_SUCCESS' GROUP BY 1),
-- Onboardings: audit rows that set referral_state to ONBOARDING_COMPLETE, by updated_at date as stored (the team's Metabase definition).
robs AS (SELECT CAST(a.updated_at AS date) d, COALESCE(e.grp, 'U') grp, COALESCE(e.code, '') code, a.referrer_exporter_id ref
         FROM aud_referral_relation a LEFT JOIN ex e ON e.id = a.referee_exporter_id WHERE a.referral_state = 'ONBOARDING_COMPLETE' AND a.referee_exporter_id NOT IN ({{OB_EXCLUDED_REFEREES}})),
racts AS (SELECT act.fa d, e.grp FROM rd JOIN act ON act.exporter_id = rd.referee JOIN ex e ON e.id = rd.referee),
days AS (SELECT g::date d FROM m, today, generate_series(LEAST(m.m3, today.d - 126), today.d, INTERVAL '1 day') g),
months AS (SELECT (m.m0 - (i || ' month')::interval)::date ms FROM m, generate_series(0, 12) i),
camp AS (SELECT rr.*, CASE WHEN rr.sd >= DATE '{{COMPANY_LAUNCH}}' THEN 'post' ELSE 'pre' END phase FROM rr WHERE rr.campaign_id = {{CAMPAIGN_ID}}),
ach AS (
  SELECT c.ref, c.grp, ROW_NUMBER() OVER (PARTITION BY c.ref ORDER BY t.at, c.rid) rn
  FROM camp c JOIN (SELECT referral_relation_id, MIN(action_timestamp) at FROM referral_milestone_tracking
                    WHERE is_deleted = false AND referral_state = 'ACHIEVED' GROUP BY 1) t ON t.referral_relation_id = c.rid
  WHERE c.st = 'ACHIEVED'
),
periods(pk, p0, p1) AS (VALUES {{BASELINE_PERIODS}}),
pdays AS (SELECT p.pk, g::date d, CASE WHEN EXTRACT(isodow FROM g) >= 6 THEN 'we' ELSE 'wd' END dt
          FROM periods p, generate_series(p.p0, p.p1, INTERVAL '1 day') g)
SELECT 'day' g, days.d::text k,
  (SELECT COUNT(*) FROM rr WHERE sd = days.d AND grp = 'C')::text v1, (SELECT COUNT(*) FROM rr WHERE sd = days.d AND grp = 'I')::text v2,
  (SELECT COUNT(*) FROM rr WHERE sd = days.d AND grp = 'U')::text v3, (SELECT COUNT(*) FROM robs WHERE robs.d = days.d AND grp = 'C')::text v4,
  (SELECT COUNT(*) FROM racts WHERE racts.d = days.d AND grp = 'C')::text v5,
  (SELECT COUNT(DISTINCT ref) FROM rr WHERE sd = days.d AND grp = 'C')::text v6, (SELECT COUNT(DISTINCT ref) FROM robs WHERE robs.d = days.d)::text v7, (SELECT COUNT(*) FROM robs WHERE robs.d = days.d AND robs.ref IS NOT NULL)::text v8
FROM days
UNION ALL
SELECT 'month', to_char(ms, 'YYYY-MM'),
  (SELECT COUNT(*) FROM robs WHERE date_trunc('month', robs.d) = ms AND grp = 'C')::text,
  (SELECT COUNT(*) FROM robs WHERE date_trunc('month', robs.d) = ms AND code = 'C')::text,
  (SELECT COUNT(*) FROM robs WHERE date_trunc('month', robs.d) = ms AND code = 'LLP')::text,
  (SELECT COUNT(*) FROM robs WHERE date_trunc('month', robs.d) = ms AND code = 'PT')::text,
  (SELECT COUNT(*) FROM robs WHERE date_trunc('month', robs.d) = ms)::text,
  (SELECT COUNT(*) FROM racts WHERE date_trunc('month', racts.d) = ms AND grp = 'C')::text,
  (SELECT COUNT(*) FROM rr WHERE date_trunc('month', rr.sd) = ms AND grp = 'C')::text,
  (SELECT COUNT(*) FROM robs, m WHERE date_trunc('month', robs.d) = ms AND grp = 'C' AND robs.d < ms + m.n)::text
FROM months
UNION ALL
SELECT 'allco', to_char(date_trunc('month', ob.fo), 'YYYY-MM'), COUNT(*)::text, NULL, NULL, NULL, NULL, NULL, NULL, NULL
FROM ob JOIN ex e ON e.id = ob.exporter_id, m
WHERE e.grp = 'C' AND ob.fo >= m.m12 AND ob.exporter_id NOT IN ({{ALWAYS_EXCLUDED}})
  AND ob.exporter_id NOT IN (SELECT unnest(ARRAY[{{BULK_ONBOARDED_IDS}}]::bigint[])) GROUP BY 2
UNION ALL
SELECT 'cohort', rr.grp, COUNT(*)::text, COUNT(*) FILTER (WHERE st IN ('ONBOARDING_COMPLETE','ACHIEVED'))::text,
  COUNT(*) FILTER (WHERE st = 'ACHIEVED')::text, NULL, NULL, NULL, NULL, NULL
FROM rr, m WHERE rr.sd >= m.m3 AND rr.sd < m.m0 AND rr.grp IN ('C', 'I') GROUP BY 2
UNION ALL
SELECT 'refbt', COALESCE(NULLIF(e.code, ''), 'NA'), COUNT(DISTINCT rr.ref)::text, COUNT(*)::text, COUNT(*) FILTER (WHERE rr.grp = 'C')::text,
  COUNT(DISTINCT rr.ref) FILTER (WHERE rr.grp = 'C')::text, NULL, NULL, NULL, NULL
FROM rr LEFT JOIN ex e ON e.id = rr.ref, today WHERE rr.sd >= today.d - 90 GROUP BY 2
UNION ALL
SELECT 'camp', phase, COUNT(*)::text, COUNT(*) FILTER (WHERE grp = 'C')::text, COUNT(DISTINCT ref)::text,
  COUNT(DISTINCT ref) FILTER (WHERE grp = 'C')::text, COUNT(*) FILTER (WHERE st IN ('ONBOARDING_COMPLETE','ACHIEVED'))::text,
  COUNT(*) FILTER (WHERE st IN ('ONBOARDING_COMPLETE','ACHIEVED') AND grp = 'C')::text, COUNT(*) FILTER (WHERE st = 'ACHIEVED')::text,
  COUNT(*) FILTER (WHERE st = 'ACHIEVED' AND grp = 'C')::text
FROM camp GROUP BY 2
UNION ALL
SELECT 'refpts', 'j', (SELECT COALESCE(json_object_agg(x.ref::text, json_build_array(x.cs, x.co, x.ca, x.first_ach)), '{}'::json)::text FROM (
    SELECT c.ref, COUNT(*) FILTER (WHERE c.grp = 'C') cs, COUNT(*) FILTER (WHERE c.grp = 'C' AND c.st IN ('ONBOARDING_COMPLETE','ACHIEVED')) co,
           COUNT(*) FILTER (WHERE c.grp = 'C' AND c.st = 'ACHIEVED') ca, (SELECT a.grp FROM ach a WHERE a.ref = c.ref AND a.rn = 1) first_ach
    FROM camp c GROUP BY c.ref) x), NULL, NULL, NULL, NULL, NULL, NULL, NULL
UNION ALL
SELECT 'list', 'j', (SELECT COALESCE(json_agg(json_build_array(c.referee, c.code, c.ref, COALESCE(re.code, ''), c.sd::text, ob.fo::text, act.fa::text, c.st,
      COALESCE((SELECT MIN(bd.monthly_revenue::text) FROM exporter_business_description bd WHERE bd.exporter_id = c.referee AND bd.is_deleted = false), ''))
      ORDER BY c.sd DESC, c.referee DESC), '[]'::json)::text
    FROM camp c LEFT JOIN ex re ON re.id = c.ref LEFT JOIN ob ON ob.exporter_id = c.referee LEFT JOIN act ON act.exporter_id = c.referee
    WHERE c.grp = 'C'), NULL, NULL, NULL, NULL, NULL, NULL, NULL
UNION ALL
SELECT 'yref', y.ref::text, y.n::text, y.cn::text, CASE WHEN f.first_sd = y.sd THEN 't' ELSE 'f' END, COALESCE(e.code, ''),
  CASE WHEN {{SHOW_NAMES}} THEN COALESCE(initcap((SELECT MIN(full_name) FROM exporter_user u WHERE u.exporter_id = y.ref)), '') ELSE '' END,
  (SELECT COUNT(*) FROM camp WHERE camp.ref = y.ref)::text, y.sd::text, NULL
FROM (SELECT ref, sd, COUNT(*) n, COUNT(*) FILTER (WHERE grp = 'C') cn FROM rr, today WHERE sd >= today.d - 89 GROUP BY 1, 2) y
  JOIN firsts f ON f.ref = y.ref LEFT JOIN ex e ON e.id = y.ref
UNION ALL
SELECT 'base', pd.pk, pd.dt, COUNT(*)::text,
  ROUND((SELECT COUNT(*) FROM rr WHERE rr.sd IN (SELECT d FROM pdays x WHERE x.pk = pd.pk AND x.dt = pd.dt))::numeric / COUNT(*), 2)::text,
  ROUND((SELECT COUNT(*) FROM robs WHERE robs.d IN (SELECT d FROM pdays x WHERE x.pk = pd.pk AND x.dt = pd.dt))::numeric / COUNT(*), 2)::text,
  ROUND((SELECT COUNT(*) FROM robs WHERE robs.grp = 'C' AND robs.d IN (SELECT d FROM pdays x WHERE x.pk = pd.pk AND x.dt = pd.dt))::numeric / COUNT(*), 2)::text,
  ROUND((SELECT COUNT(DISTINCT (rr.ref, rr.sd)) FROM rr WHERE rr.sd IN (SELECT d FROM pdays x WHERE x.pk = pd.pk AND x.dt = pd.dt))::numeric / COUNT(*), 2)::text,
  ROUND((SELECT COUNT(DISTINCT (robs.ref, robs.d)) FROM robs WHERE robs.ref IS NOT NULL AND robs.d IN (SELECT d FROM pdays x WHERE x.pk = pd.pk AND x.dt = pd.dt))::numeric / COUNT(*), 2)::text,
  ROUND((SELECT COUNT(*) FROM robs WHERE robs.ref IS NOT NULL AND robs.d IN (SELECT d FROM pdays x WHERE x.pk = pd.pk AND x.dt = pd.dt))::numeric / COUNT(*), 2)::text
FROM pdays pd GROUP BY pd.pk, pd.dt
ORDER BY 1, 2;
