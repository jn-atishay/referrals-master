-- Campaign-level yield per referrer: the live campaign so far against the baseline periods, over the same number of days
-- (like for like) and over each baseline's whole period. Plus how spread out repeat referrers' signups and onboardings were.
-- Periods: live = {{CAMPAIGN_START}} to yesterday; milestone (iPhone ladder) 1 Sep to 31 Oct 2026; gifts 1 Jul to 31 Aug 2026;
-- none 1 Jan to 8 Feb 2026. Signups = referrals (signup complete, onboarding complete, achieved) by referral date.
-- Onboardings = referees by their onboarding date, credited to their first referrer. Internal, affiliate and flagged referrers excluded.
-- Rows (text): g, period, window, v1..v5.
--   'yield'  window = first_n (the first N days, N = live campaign full days) | full. v1 referrers with a signup, v2 signups,
--            v3 referrers with an onboarding, v4 onboardings, v5 N (days in the window).
--   'spread' window = signups | onboardings. Referrers with 2+ in the whole period, by days between their first and last:
--            v1 same day, v2 within 2 days, v3 within a week, v4 within a month, v5 longer.
WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date d),
n AS (SELECT GREATEST((today.d - date '{{CAMPAIGN_START}}'), 1) n FROM today),
periods AS (
  SELECT 'live' p, date '{{CAMPAIGN_START}}' s, (SELECT d - 1 FROM today) e
  UNION ALL SELECT 'milestone', date '2026-09-01', date '2026-10-31'
  UNION ALL SELECT 'gifts', date '2026-07-01', date '2026-08-31'
  UNION ALL SELECT 'none', date '2026-01-01', date '2026-02-08'
),
win AS (
  SELECT p, 'full' w, s, e FROM periods
  UNION ALL SELECT p, 'first_n', s, LEAST(e, s + (SELECT n FROM n) - 1) FROM periods
),
rr AS (SELECT referrer_exporter_id ref, (referral_date AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date sd
       FROM referral_relation
       WHERE is_deleted = false AND referral_state IN ('SIGNUP_COMPLETE', 'ONBOARDING_COMPLETE', 'ACHIEVED')
         AND referrer_exporter_id IS NOT NULL AND referrer_exporter_id NOT IN ({{EXCLUDED}})),
rd AS (SELECT DISTINCT ON (referee_exporter_id) referee_exporter_id referee, referrer_exporter_id ref FROM referral_relation
       WHERE referral_state IN ('ONBOARDING_COMPLETE', 'ACHIEVED') AND is_deleted = false
         AND referrer_exporter_id IS NOT NULL AND referrer_exporter_id NOT IN ({{ALWAYS_EXCLUDED}})
       ORDER BY referee_exporter_id, referral_date),
ob AS (SELECT exporter_id, MIN(created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date fo FROM cc_account GROUP BY 1),
robs AS (SELECT a.referrer_exporter_id ref, CAST(a.updated_at AS date) d FROM aud_referral_relation a
         WHERE a.referral_state = 'ONBOARDING_COMPLETE' AND a.referee_exporter_id NOT IN ({{OB_EXCLUDED_REFEREES}}) AND a.referrer_exporter_id IS NOT NULL AND a.referrer_exporter_id NOT IN ({{EXCLUDED}})),
ys AS (SELECT w.p, w.w, COUNT(DISTINCT rr.ref) refs, COUNT(rr.ref) sig, (w.e - w.s + 1) days
       FROM win w LEFT JOIN rr ON rr.sd BETWEEN w.s AND w.e GROUP BY w.p, w.w, w.s, w.e),
yo AS (SELECT w.p, w.w, COUNT(DISTINCT robs.ref) refs, COUNT(robs.ref) obs
       FROM win w LEFT JOIN robs ON robs.d BETWEEN w.s AND w.e GROUP BY w.p, w.w),
ev AS (SELECT p.p, 'signups' m, rr.ref, rr.sd d FROM periods p JOIN rr ON rr.sd BETWEEN p.s AND p.e
       UNION ALL SELECT p.p, 'onboardings', robs.ref, robs.d FROM periods p JOIN robs ON robs.d BETWEEN p.s AND p.e),
span AS (SELECT p, m, ref, MAX(d) - MIN(d) sp FROM ev GROUP BY p, m, ref HAVING COUNT(*) >= 2)
SELECT 'yield' g, ys.p, ys.w, ys.refs::text, ys.sig::text, yo.refs::text, yo.obs::text, ys.days::text
FROM ys JOIN yo ON yo.p = ys.p AND yo.w = ys.w
UNION ALL
SELECT 'spread', p, m, COUNT(*) FILTER (WHERE sp = 0)::text, COUNT(*) FILTER (WHERE sp BETWEEN 1 AND 2)::text,
       COUNT(*) FILTER (WHERE sp BETWEEN 3 AND 7)::text, COUNT(*) FILTER (WHERE sp BETWEEN 8 AND 30)::text, COUNT(*) FILTER (WHERE sp > 30)::text
FROM span GROUP BY p, m
ORDER BY 1, 2, 3;
