-- All referral onboardings (every campaign, referee deduped to earliest referrer), the definition the monthly target uses.
-- Flagged referrers are NOT excluded here: their onboardings are real onboardings. {{ALWAYS_EXCLUDED}} = always_excluded_referrers only.
-- Rows: 'month' = previous three months (full month, and first N days where N = full days elapsed this month);
--       'day'   = each full day of the current month;
--       'today' = onboardings so far today (always one row, 0 if none).
WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d),
n AS (SELECT EXTRACT(day FROM d)::int - 1 AS full_days, date_trunc('month', d)::date AS m0 FROM today),
referee_ob AS (SELECT exporter_id, MIN(created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') AS fo FROM cc_account GROUP BY 1),
rd AS (
  SELECT DISTINCT ON (referee_exporter_id) referee_exporter_id FROM referral_relation
  WHERE referral_state IN ('ONBOARDING_COMPLETE','ACHIEVED') AND is_deleted = false
    AND referrer_exporter_id IS NOT NULL AND referrer_exporter_id NOT IN ({{ALWAYS_EXCLUDED}})
  ORDER BY referee_exporter_id, referral_date
),
-- Onboardings: every audit row that set referral_state to ONBOARDING_COMPLETE, dated by updated_at as stored (the team's Metabase definition).
org AS (SELECT a.updated_at AS ts FROM aud_referral_relation a, n WHERE a.referral_state = 'ONBOARDING_COMPLETE' AND a.referee_exporter_id NOT IN ({{OB_EXCLUDED_REFEREES}}) AND a.updated_at >= n.m0 - INTERVAL '3 months')
SELECT 'month' AS g, TO_CHAR(date_trunc('month', ts), 'YYYY-MM') AS k, COUNT(*) AS full_month,
       COUNT(*) FILTER (WHERE EXTRACT(day FROM ts) <= (SELECT full_days FROM n)) AS first_n
FROM org, n WHERE ts < n.m0 GROUP BY 2
UNION ALL
SELECT 'day', ts::date::text, COUNT(*), NULL
FROM org, n, today WHERE ts >= n.m0 AND ts::date < today.d GROUP BY 2
UNION ALL
SELECT 'today', (SELECT d FROM today)::text, (SELECT COUNT(*) FROM org, today WHERE org.ts::date = today.d), NULL
ORDER BY 1, 2;
