-- Cohort-wise comparison, 2 Dec 2026: Thailand ladder vs iPhone ladder vs single gifts vs no gifts, for 7 MECE referrer cohorts.
-- Periods (full days, by referral date): Thailand 23 Nov to 1 Dec 2026, iPhone 1 Sep to 31 Oct 2026, single gifts 1 Jul to 31 Aug 2026,
-- no gifts 1 Jan to 8 Feb 2026.
-- Cohort of an exporter is set at the start of each month (from onboarded exporters, onboarded before month end):
--   never referred (no referral before month start): recently active (first payment in the 6 months before), M0 (first payment this month),
--   old active (first payment more than 6 months before), not activated (no payment by month end)
--   past referrers (a referral before month start): recently active, old active, other (M0 or not activated)
-- Referral = signup complete, onboarding complete or achieved. Internal, affiliate and flagged referrers excluded.
-- Rows: period, cohort, member-days, referrer-days, referrers, signups, mature signups (3+ days old), of them onboarded within 3 days.
WITH periods(p, s, e) AS (VALUES ('thailand', date '2026-11-23', date '2026-12-01'), ('iphone', date '2026-09-01', date '2026-10-31'),
                                 ('gifts', date '2026-07-01', date '2026-08-31'), ('none', date '2026-01-01', date '2026-02-08')),
months AS (SELECT DISTINCT date_trunc('month', g)::date m FROM periods, generate_series(s, e, interval '1 day') g),
onb AS (SELECT exporter_id, MIN(created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date fo FROM cc_account GROUP BY 1),
act AS (SELECT exporter_id, date_trunc('month', MIN(settlement_date AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata'))::date fam
        FROM public."transaction" WHERE transaction_state = 'EXPORTER_SUCCESS' GROUP BY 1),
rr AS (SELECT referrer_exporter_id ref, referee_exporter_id referee, (referral_date AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date sd
       FROM referral_relation
       WHERE is_deleted = false AND referral_state IN ('SIGNUP_COMPLETE', 'ONBOARDING_COMPLETE', 'ACHIEVED')
         AND referrer_exporter_id IS NOT NULL AND referrer_exporter_id NOT IN ({{EXCLUDED}})),
first_ref AS (SELECT ref, MIN(sd) fr FROM rr GROUP BY 1),
mem AS (
  SELECT mo.m, o.exporter_id,
    CASE WHEN f.fr IS NULL OR f.fr >= mo.m THEN
           CASE WHEN a.fam = mo.m THEN 'n_m0'
                WHEN a.fam < mo.m AND a.fam >= (mo.m - interval '6 months')::date THEN 'n_recent'
                WHEN a.fam < mo.m THEN 'n_old'
                ELSE 'n_nonact' END
         ELSE
           CASE WHEN a.fam < mo.m AND a.fam >= (mo.m - interval '6 months')::date THEN 'p_recent'
                WHEN a.fam < mo.m THEN 'p_old'
                ELSE 'p_other' END
    END c
  FROM months mo
  JOIN onb o ON o.fo < (mo.m + interval '1 month')::date AND o.exporter_id NOT IN ({{EXCLUDED}})
  LEFT JOIN act a ON a.exporter_id = o.exporter_id
  LEFT JOIN first_ref f ON f.ref = o.exporter_id
),
size AS (SELECT m, c, COUNT(*) n FROM mem GROUP BY 1, 2),
pdays AS (SELECT p, date_trunc('month', g)::date m, COUNT(*) d FROM periods, generate_series(s, e, interval '1 day') g GROUP BY 1, 2),
md AS (SELECT pd.p, s.c, SUM(s.n * pd.d) member_days FROM pdays pd JOIN size s USING (m) GROUP BY 1, 2),
ev AS (SELECT pr.p, rr.ref, rr.sd, rr.referee FROM rr JOIN periods pr ON rr.sd BETWEEN pr.s AND pr.e),
evc AS (SELECT ev.p, ev.ref, ev.sd, COALESCE(mem.c, 'unmatched') c, ob.fo
        FROM ev LEFT JOIN mem ON mem.exporter_id = ev.ref AND mem.m = date_trunc('month', ev.sd)::date
        LEFT JOIN onb ob ON ob.exporter_id = ev.referee),
agg AS (SELECT p, c, COUNT(DISTINCT (ref, sd)) ref_days, COUNT(DISTINCT ref) referrers, COUNT(*) signups,
               COUNT(*) FILTER (WHERE sd <= date '2026-11-28') mature,
               COUNT(*) FILTER (WHERE sd <= date '2026-11-28' AND fo IS NOT NULL AND fo <= sd + 3) ob3
        FROM evc GROUP BY 1, 2)
SELECT COALESCE(md.p, agg.p) p, COALESCE(md.c, agg.c) c, COALESCE(md.member_days, 0), COALESCE(agg.ref_days, 0), COALESCE(agg.referrers, 0),
       COALESCE(agg.signups, 0), COALESCE(agg.mature, 0), COALESCE(agg.ob3, 0)
FROM md FULL JOIN agg ON agg.p = md.p AND agg.c = md.c
ORDER BY 1, 2;
