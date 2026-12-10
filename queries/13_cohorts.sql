-- Referral cohorts by month, Jan 2026 to the current month ("Overall referrals: ongoing MTD performance").
-- Every onboarded exporter sits in one cohort per month:
--   1  activated before month start, split by referral history (1a never referred before the month, 1b referred before)
--      and by payments (1.1 paid this month, 1.2 not this month but in the 3 months before, 1.3 nothing for 3+ months)
--   2  first settled payment this month (M0)
--   3  not activated by month end, onboarded this month or last
--   4  not activated by month end, onboarded earlier
-- Referrer = a referral (signup complete, onboarding complete or achieved) dated in the month.
-- MTD = referred within the same elapsed time of the month as now, so past months compare like for like with this one.
-- Excludes {{ALWAYS_EXCLUDED}} from base and referrers.
-- Rows (text): month (YYYY-MM), cohort id, base, referrers in the full month, referrers month to date.
WITH clock AS (
  SELECT (now() AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')
           - date_trunc('month', (now() AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')) AS elapsed
),
months AS (
  SELECT g::date AS m, g::date AS ns, (g + interval '1 month')::date AS ne
  FROM generate_series(date '2026-01-01',
                       date_trunc('month', (now() AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata'))::date,
                       interval '1 month') g
),
onb AS (SELECT exporter_id, MIN(created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') AS first_onb
        FROM cc_account GROUP BY exporter_id),
txn_m AS (SELECT DISTINCT exporter_id,
            date_trunc('month', settlement_date AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date AS tm
          FROM public."transaction" WHERE transaction_state = 'EXPORTER_SUCCESS'),
-- First settled payment by month: "before month start" and "this month" only need the month.
act AS (SELECT exporter_id, MIN(tm) AS first_am FROM txn_m GROUP BY exporter_id),
txn_prev3 AS (SELECT DISTINCT t.exporter_id, gs::date AS m
              FROM txn_m t CROSS JOIN LATERAL
                generate_series((t.tm + interval '1 month')::date, (t.tm + interval '3 month')::date, interval '1 month') gs
              WHERE t.tm >= date '2025-10-01'),
ref AS (SELECT referrer_exporter_id AS exporter_id,
          (referral_date AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') AS rts
        FROM referral_relation
        WHERE referral_state IN ('SIGNUP_COMPLETE', 'ONBOARDING_COMPLETE', 'ACHIEVED')
          AND referrer_exporter_id IS NOT NULL AND referrer_exporter_id NOT IN ({{ALWAYS_EXCLUDED}})),
ref_full  AS (SELECT DISTINCT exporter_id, date_trunc('month', rts)::date AS m FROM ref),
ref_mtd   AS (SELECT DISTINCT r.exporter_id, date_trunc('month', r.rts)::date AS m
              FROM ref r CROSS JOIN clock c WHERE (r.rts - date_trunc('month', r.rts)) < c.elapsed),
ref_first AS (SELECT exporter_id, MIN(date_trunc('month', rts)::date) AS first_rm FROM ref GROUP BY exporter_id),
pop AS (
  SELECT mo.m, rf.first_rm,
    (rbf.exporter_id IS NOT NULL) AS is_ref,
    (rbm.exporter_id IS NOT NULL) AS is_ref_m,
    (tt.exporter_id IS NOT NULL)  AS txn_this,
    (tp.exporter_id IS NOT NULL)  AS txn_prev3,
    CASE
      WHEN a.first_am < mo.m THEN 1
      WHEN a.first_am = mo.m THEN 2
      WHEN o.first_onb >= (mo.ns - interval '1 month')::date THEN 3
      ELSE 4
    END AS cohort
  FROM months mo
  JOIN onb o ON o.first_onb < mo.ne AND o.exporter_id NOT IN ({{ALWAYS_EXCLUDED}})
  LEFT JOIN act a ON a.exporter_id = o.exporter_id
  LEFT JOIN ref_first rf ON rf.exporter_id = o.exporter_id
  LEFT JOIN ref_full rbf ON rbf.exporter_id = o.exporter_id AND rbf.m = mo.m
  LEFT JOIN ref_mtd  rbm ON rbm.exporter_id = o.exporter_id AND rbm.m = mo.m
  LEFT JOIN txn_m tt ON tt.exporter_id = o.exporter_id AND tt.tm = mo.m
  LEFT JOIN txn_prev3 tp ON tp.exporter_id = o.exporter_id AND tp.m = mo.m
  WHERE NOT ((a.first_am IS NULL OR a.first_am > mo.m) AND o.exporter_id IN (SELECT unnest(ARRAY[{{BULK_ONBOARDED_IDS}}]::bigint[])))
),
agg AS (
  SELECT m,
    COUNT(*) FILTER (WHERE cohort = 1) b1, COUNT(*) FILTER (WHERE cohort = 1 AND is_ref) r1, COUNT(*) FILTER (WHERE cohort = 1 AND is_ref_m) m1,
    COUNT(*) FILTER (WHERE cohort = 1 AND (first_rm IS NULL OR first_rm >= m)) b1a,
    COUNT(*) FILTER (WHERE cohort = 1 AND (first_rm IS NULL OR first_rm >= m) AND is_ref) r1a,
    COUNT(*) FILTER (WHERE cohort = 1 AND (first_rm IS NULL OR first_rm >= m) AND is_ref_m) m1a,
    COUNT(*) FILTER (WHERE cohort = 1 AND first_rm < m) b1b, COUNT(*) FILTER (WHERE cohort = 1 AND first_rm < m AND is_ref) r1b,
    COUNT(*) FILTER (WHERE cohort = 1 AND first_rm < m AND is_ref_m) m1b,
    COUNT(*) FILTER (WHERE cohort = 1 AND txn_this) b11, COUNT(*) FILTER (WHERE cohort = 1 AND txn_this AND is_ref) r11,
    COUNT(*) FILTER (WHERE cohort = 1 AND txn_this AND is_ref_m) m11,
    COUNT(*) FILTER (WHERE cohort = 1 AND NOT txn_this AND txn_prev3) b12, COUNT(*) FILTER (WHERE cohort = 1 AND NOT txn_this AND txn_prev3 AND is_ref) r12,
    COUNT(*) FILTER (WHERE cohort = 1 AND NOT txn_this AND txn_prev3 AND is_ref_m) m12,
    COUNT(*) FILTER (WHERE cohort = 1 AND NOT txn_this AND NOT txn_prev3) b13, COUNT(*) FILTER (WHERE cohort = 1 AND NOT txn_this AND NOT txn_prev3 AND is_ref) r13,
    COUNT(*) FILTER (WHERE cohort = 1 AND NOT txn_this AND NOT txn_prev3 AND is_ref_m) m13,
    COUNT(*) FILTER (WHERE cohort = 2) b2, COUNT(*) FILTER (WHERE cohort = 2 AND is_ref) r2, COUNT(*) FILTER (WHERE cohort = 2 AND is_ref_m) m2,
    COUNT(*) FILTER (WHERE cohort = 3) b3, COUNT(*) FILTER (WHERE cohort = 3 AND is_ref) r3, COUNT(*) FILTER (WHERE cohort = 3 AND is_ref_m) m3,
    COUNT(*) FILTER (WHERE cohort = 4) b4, COUNT(*) FILTER (WHERE cohort = 4 AND is_ref) r4, COUNT(*) FILTER (WHERE cohort = 4 AND is_ref_m) m4
  FROM pop GROUP BY m
)
SELECT to_char(a.m, 'YYYY-MM') AS ym, x.id, x.base, x.rf, x.rm
FROM agg a CROSS JOIN LATERAL (VALUES
  ('1', a.b1, a.r1, a.m1), ('1a', a.b1a, a.r1a, a.m1a), ('1b', a.b1b, a.r1b, a.m1b),
  ('1.1', a.b11, a.r11, a.m11), ('1.2', a.b12, a.r12, a.m12), ('1.3', a.b13, a.r13, a.m13),
  ('2', a.b2, a.r2, a.m2), ('3', a.b3, a.r3, a.m3), ('4', a.b4, a.r4, a.m4)
) AS x(id, base, rf, rm)
ORDER BY a.m, x.id;
