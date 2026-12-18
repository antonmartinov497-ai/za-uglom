-- Run against an open SQLite save. A clean game returns ZERO rows.
-- Independent of the application, including its materialized totals.
-- This query checks continuity and amounts. SHA-256 is checked separately.
WITH
catalog(sku, stage, cost, retail, initial) AS (
  VALUES ('bread',1,26,45,18), ('milk',1,54,85,12), ('apple',1,15,30,20),
         ('cheese',1,112,175,7), ('juice',1,63,105,9), ('choco',1,48,90,5),
         ('coffee',2,170,280,0), ('croissant',2,45,80,0), ('grapes',2,95,155,0),
         ('honey',3,155,250,0), ('lemonade',3,45,85,0), ('cake',3,87,155,0)
),
bills AS (
  SELECT store, seq, sum(price * qty) AS total, count(*) AS lines
  FROM items GROUP BY store, seq
),
cash AS (
  SELECT o.store, o.seq, o.kind, o.day, o.delta, o.before, o.after, o.owner, o.parent,
         row_number() OVER w AS expected_seq,
         lag(o.after,1,0) OVER w AS last_cash,
         lag(o.hash,1,printf('%064d',0)) OVER w AS last_hash,
         lag(o.day+(o.kind='close'),1,1) OVER w AS expected_day,
         sum(CASE WHEN o.kind IN ('sale','purchase','auto','upgrade','withdraw') THEN o.delta ELSE 0 END)
           OVER w AS earned,
         CASE o.kind
           WHEN 'opening' THEN iif(o.store=1,5000,0)
           WHEN 'sale' THEN b.total
           WHEN 'purchase' THEN -b.total
           WHEN 'auto' THEN -b.total
           WHEN 'withdraw' THEN -o.owner
           WHEN 'upgrade' THEN CASE json_extract(o.details,'$.stage') WHEN 2 THEN -3500 WHEN 3 THEN -6500 END
           WHEN 'send' THEN -abs(o.delta)
           WHEN 'receive' THEN abs(o.delta)
           ELSE 0
         END AS expected_delta
  FROM operations o LEFT JOIN bills b USING(store,seq)
  WINDOW w AS (PARTITION BY o.store ORDER BY o.seq)
),
shelf AS (
  SELECT i.*, o.kind, c.cost, c.initial,
         lag(i.after,1,0) OVER (PARTITION BY i.store,i.sku ORDER BY i.seq) AS last_qty,
         CASE WHEN o.kind IN ('opening','purchase','auto','accept') THEN i.qty
              WHEN o.kind IN ('sale','ship') THEN -i.qty ELSE 0 END AS expected_delta
  FROM items i JOIN operations o USING(store,seq) LEFT JOIN catalog c USING(sku)
),
totals AS (
  SELECT store, count(*) AS entries, sum(delta) AS cash,
         sum(iif(kind='sale',delta,0)) AS revenue,
         sum(iif(kind IN ('purchase','auto'),-delta,0)) AS purchases,
         sum(iif(kind='upgrade',-delta,0)) AS investments,
         sum(owner) AS withdrawn, sum(kind='sale') AS checks,
         sum(kind='auto') AS automated, sum(kind='miss') AS missed,
         sum(kind='close')+1 AS day, sum(kind='upgrade')+1 AS stage,
         max(iif(kind IN ('close','reset'),seq,0)) AS last_change,
         max(iif(kind='reset',seq,0)) AS last_reset
  FROM operations GROUP BY store
),
rules AS (
  SELECT store, sku, o.details,
         row_number() OVER (PARTITION BY store,sku ORDER BY seq DESC) AS priority
  FROM operations o JOIN items USING(store,seq) WHERE o.kind='rule'
),
prices AS (
  SELECT store, sku, price, row_number() OVER (PARTITION BY store,sku ORDER BY seq DESC) AS priority
  FROM operations o JOIN items USING(store,seq) WHERE o.kind='price'
),
trends AS (
  SELECT t.store, j.value ->> 'sku' AS sku, j.value ->> 'to' AS trend,
         iif(o.kind='reset',0,j.value ->> 'sold') AS previous
  FROM totals t JOIN operations o ON t.store=o.store AND t.last_change=o.seq,
       json_each(o.details,'$.trends') j
),
inventory AS (
  SELECT i.store, i.sku, sum(i.delta) AS qty,
         sum(iif(o.kind='sale' AND i.seq>t.last_change,i.qty,0)) AS today
  FROM items i JOIN operations o USING(store,seq) JOIN totals t USING(store)
  GROUP BY i.store,i.sku
),
pairs AS (
  SELECT o.store, o.seq, o.kind, o.delta, o.details, p.store AS partner, p.seq AS counterpart,
         p.kind AS partner_kind, p.delta AS reverse_delta, p.details AS reverse_details
  FROM operations o LEFT JOIN operations p
    ON p.store=o.details->>'other' AND p.seq=o.details->>'otherSeq'
  WHERE o.kind IN ('send','receive','ship','accept')
)
SELECT store, seq, NULL AS sku, 'cash or chain' AS issue FROM cash
WHERE seq<>expected_seq OR (seq=1)<>(kind='opening') OR parent<>last_hash OR day<>expected_day
   OR before<>last_cash OR delta IS NOT expected_delta OR after<>before+delta OR after<0
   OR (kind='withdraw' AND (earned<0 OR owner<=0)) OR (kind<>'withdraw' AND owner<>0)
   OR (kind IN ('send','receive') AND delta=0)
UNION ALL
SELECT store, seq, sku, 'stock movement' FROM shelf
WHERE before<>last_qty OR delta<>expected_delta OR after<>before+delta OR after<0 OR cost IS NULL
   OR (kind IN ('purchase','auto','blocked','ship','accept','opening') AND price<>cost)
   OR (kind='opening' AND (store<>1 OR qty<>initial))
   OR (kind IN ('price','rule'))<>(qty=0)
UNION ALL
SELECT o.store, o.seq, i.sku, 'auto order' FROM operations o
LEFT JOIN items i USING(store,seq)
LEFT JOIN operations trigger_op ON o.store=trigger_op.store AND trigger_op.seq=o.details->>'trigger'
WHERE o.kind IN ('auto','blocked') AND (
   trigger_op.seq IS NULL OR trigger_op.seq>=o.seq OR trigger_op.kind NOT IN ('sale','rule','receive','ship')
   OR i.qty IS NULL OR (o.details->>'$.rule.enabled') IS NOT 1
   OR i.before>(o.details->>'$.rule.floor') OR i.before+i.qty IS NOT (o.details->>'$.rule.target')
   OR (i.price*i.qty>o.before)<>(o.kind='blocked'))
UNION ALL
SELECT s.id, s.seq, NULL, 'shop totals' FROM shops s
LEFT JOIN totals t ON t.store=s.id LEFT JOIN operations o ON o.store=s.id AND o.seq=s.seq
WHERE s.seq IS NOT t.entries OR s.head IS NOT o.hash OR s.cash<>t.cash OR s.revenue<>t.revenue
   OR s.purchases<>t.purchases OR s.investments<>t.investments OR s.withdrawn<>t.withdrawn
   OR s.checks<>t.checks OR s.automated<>t.automated OR s.missed<>t.missed OR s.day<>t.day
   OR s.learning_days<>(SELECT count(*) FROM operations WHERE store=s.id AND kind='close' AND seq>t.last_reset)
   OR s.slot<>(SELECT count(*) FROM operations WHERE store=s.id AND day=s.day AND kind IN ('sale','miss'))
UNION ALL
SELECT 1, NULL, NULL, 'stage or revision' FROM game
WHERE stage IS NOT (SELECT stage FROM totals WHERE store=1)
   OR (SELECT count(*) FROM shops)<>1+(stage=3) OR revision<>(SELECT count(*) FROM commands)
UNION ALL
SELECT s.id, NULL, c.sku, 'assortment' FROM shops s CROSS JOIN catalog c CROSS JOIN game g
LEFT JOIN stock r ON r.store=s.id AND r.sku=c.sku
WHERE (c.stage<=g.stage)<>(r.sku IS NOT NULL)
UNION ALL
SELECT r.store, NULL, r.sku, 'stock snapshot' FROM stock r
LEFT JOIN catalog c USING(sku) LEFT JOIN inventory i USING(store,sku)
LEFT JOIN prices p ON p.store=r.store AND p.sku=r.sku AND p.priority=1
LEFT JOIN rules a ON a.store=r.store AND a.sku=r.sku AND a.priority=1
LEFT JOIN trends t ON t.store=r.store AND t.sku=r.sku
WHERE c.sku IS NULL OR r.qty<>coalesce(i.qty,0) OR r.today<>coalesce(i.today,0)
   OR r.price<>coalesce(p.price,c.retail) OR r.trend<>coalesce(t.trend,100)
   OR r.previous<>coalesce(t.previous,0) OR r.enabled<>coalesce(a.details->>'$.rule.enabled',0)
   OR r.floor<>coalesce(a.details->>'$.rule.floor',3) OR r.target<>coalesce(a.details->>'$.rule.target',16)
UNION ALL
SELECT store, seq, NULL, 'transfer' FROM pairs
WHERE partner IS NULL OR partner=store OR delta<>-reverse_delta
   OR reverse_details->>'other' IS NOT store OR reverse_details->>'otherSeq' IS NOT seq
   OR details->>'pair' IS NOT reverse_details->>'pair'
   OR partner_kind IS NOT CASE kind WHEN 'send' THEN 'receive' WHEN 'receive' THEN 'send'
                                    WHEN 'ship' THEN 'accept' WHEN 'accept' THEN 'ship' END
UNION ALL
SELECT p.store, p.seq, a.sku, 'transfer line' FROM pairs p JOIN items a USING(store,seq)
LEFT JOIN items b ON b.store=p.partner AND b.seq=p.counterpart AND b.sku=a.sku
WHERE b.sku IS NULL OR a.delta<>-b.delta OR a.price<>b.price
ORDER BY store,seq;
