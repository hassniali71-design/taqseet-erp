-- بند 98 — تعبية محل التجربة «المتحدة جروب» ببيانات وهمية تقيلة عشان نجرّب سرعة البحث قبل ما نروح ليوسف.
--
-- بيعمل إيه:
--   • 800 عميل وهمي (كودهم بيبدأ بـ T98-)، و1000 عقد تقسيط (رقمهم بيبدأ بـ T98-)، و12,000 قسط.
--   • ده حوالي 4 أضعاف حجم محل يوسف، فلو البحث سريع هنا يبقى أسرع عنده.
--   • مبيعملش تحصيلات ولا حركات خزينة ولا قيود — يعني مفيش إشعارات بتتبعت ومفيش فلوس بتتحرك.
--
-- الأمان:
--   • بيشتغل على محل واحد بس اسمه «المتحدة جروب». لو لقى صفر أو أكتر من محل، بيقف ومبيعملش حاجة.
--   • لو المحل اتعبّى قبل كده، بيقف.
--   • كله يا يتعمل كله يا ولا حاجة (أول سطر BEGIN وآخر سطر COMMIT).
--   • المسح بعدين بملف `seed-test-shop-98.UNDO.sql` — بيمسح اللي كوده T98- في المحل ده بس.
--
-- قبل التشغيل: اتأكد إن آخر سطر في الملف `COMMIT;`.

BEGIN;

DO $$
DECLARE
  v_tenant uuid;
  v_tenant_name text;
  v_count int;
  v_plan uuid;
  n_customers constant int := 800;
  n_contracts constant int := 1000;
  first_names constant text[] := array['محمد','أحمد','محمود','علي','حسن','حسين','إبراهيم','مصطفى','عمر','خالد',
    'يوسف','سيد','عبدالله','طارق','كريم','هاني','سامح','وليد','أيمن','فرحان'];
  family_names constant text[] := array['علي','عمر','فرحان','حسن','إبراهيم','عبدالرحمن','السيد','منصور','شحاتة','عطية',
    'رمضان','سليمان','جاد','عيسى','موسى','بدوي','الشافعي','زكي','فؤاد','نصار'];
BEGIN
  SELECT count(*) INTO v_count FROM tenants WHERE btrim(name) = 'المتحدة جروب';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'لازم يكون فيه محل واحد بس اسمه «المتحدة جروب» — لقيت % محل. مفيش حاجة اتعملت.', v_count;
  END IF;
  SELECT id, name INTO v_tenant, v_tenant_name FROM tenants WHERE btrim(name) = 'المتحدة جروب';

  IF EXISTS (SELECT 1 FROM customers WHERE tenant_id = v_tenant AND code LIKE 'T98-%') THEN
    RAISE EXCEPTION 'محل «%» متعبّي قبل كده. شغّل ملف المسح الأول لو عاوز تعبّيه تاني.', v_tenant_name;
  END IF;

  -- خطة تقسيط: أول خطة شغالة في المحل، ولو مفيش نعمل واحدة 12 شهر.
  SELECT id INTO v_plan FROM installment_plans
    WHERE tenant_id = v_tenant AND active ORDER BY created_at LIMIT 1;
  IF v_plan IS NULL THEN
    INSERT INTO installment_plans (tenant_id, duration_months, rate_pct)
      VALUES (v_tenant, 12, 0) RETURNING id INTO v_plan;
  END IF;

  -- العملاء: أسماء تلاتية متكررة (زي «محمد علي عمر») عشان البحث يطلّع نتايج كتير.
  INSERT INTO customers (tenant_id, code, name, phone, address, notes, ledger_book, created_at)
  SELECT
    v_tenant,
    'T98-' || lpad(g::text, 4, '0'),
    first_names[1 + (g % 20)] || ' ' || family_names[1 + ((g / 20) % 20)] || ' ' ||
      family_names[1 + (abs(hashtext('n' || g)) % 20)],
    '010' || lpad((10000000 + g * 37)::text, 8, '0'),
    'عنوان تجربة ' || g,
    'بيانات تجربة — بند 98',
    'دفتر ' || (1 + g % 12),
    now() - ((g % 600) || ' days')::interval
  FROM generate_series(1, n_customers) AS g;

  -- العقود: كل عقد لعميل، متوزعين على آخر 18 شهر. كل عاشر عقد خالص.
  INSERT INTO installment_contracts (
    tenant_id, contract_number, customer_id, customer_name, items, cash_subtotal, down_payment,
    principal, plan_id, plan_duration_months, plan_rate_pct, finance_amount, total_amount,
    installment_amount, status, created_at)
  SELECT
    v_tenant,
    'T98-' || lpad(g::text, 5, '0'),
    c.id,
    c.name,
    '[]'::jsonb,
    12 * (300 + (g % 20) * 50),
    0,
    12 * (300 + (g % 20) * 50),
    v_plan,
    12,
    0,
    0,
    12 * (300 + (g % 20) * 50),
    300 + (g % 20) * 50,
    CASE WHEN g % 10 = 0 THEN 'settled' ELSE 'active' END,
    now() - (((g * 37) % 540) || ' days')::interval
  FROM generate_series(1, n_contracts) AS g
  JOIN customers c
    ON c.tenant_id = v_tenant
   AND c.code = 'T98-' || lpad((1 + (g * 7) % n_customers)::text, 4, '0');

  -- الأقساط: 12 لكل عقد. اللي ميعاده عدّى: 70% مدفوع، 10% نصه، 20% متأخر.
  INSERT INTO installments (tenant_id, contract_id, seq, due_date, amount, paid_amount, status, created_at)
  SELECT
    v_tenant,
    k.id,
    s,
    k.created_at + (s || ' months')::interval,
    k.installment_amount,
    x.paid,
    CASE WHEN x.paid >= k.installment_amount THEN 'paid'
         WHEN x.paid > 0 THEN 'partially_paid'
         ELSE 'scheduled' END,
    k.created_at
  FROM installment_contracts k
  CROSS JOIN generate_series(1, 12) AS s
  CROSS JOIN LATERAL (
    SELECT CASE
      WHEN k.status = 'settled' THEN k.installment_amount
      WHEN k.created_at + (s || ' months')::interval >= now() THEN 0
      WHEN (abs(hashtext(k.contract_number)) + s) % 10 < 7 THEN k.installment_amount
      WHEN (abs(hashtext(k.contract_number)) + s) % 10 = 7 THEN round(k.installment_amount / 2, 2)
      ELSE 0
    END AS paid
  ) x
  WHERE k.tenant_id = v_tenant AND k.contract_number LIKE 'T98-%';

  RAISE NOTICE 'تم في محل «%»: % عميل، % عقد، % قسط',
    v_tenant_name,
    (SELECT count(*) FROM customers WHERE tenant_id = v_tenant AND code LIKE 'T98-%'),
    (SELECT count(*) FROM installment_contracts WHERE tenant_id = v_tenant AND contract_number LIKE 'T98-%'),
    (SELECT count(*) FROM installments i JOIN installment_contracts k ON k.id = i.contract_id
       WHERE k.tenant_id = v_tenant AND k.contract_number LIKE 'T98-%');
END $$;

COMMIT;
