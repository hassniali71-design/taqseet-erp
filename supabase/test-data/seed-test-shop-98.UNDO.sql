-- بند 98 — مسح بيانات التجربة من محل «المتحدة جروب» (عكس `seed-test-shop-98.sql`).
--
-- بيمسح بس: العقود اللي رقمها بيبدأ بـ T98- (وأقساطها معاها)، والعملاء اللي كودهم بيبدأ بـ T98-،
-- في محل واحد بس اسمه «المتحدة جروب». أي حاجة تانية في المحل ده أو في أي محل تاني متتلمسش.
-- بيقف ومبيمسحش حاجة لو:
--   • لقى صفر أو أكتر من محل اسمه «المتحدة جروب».
--   • فيه تحصيل أو أي حاجة اتعملت على عقود التجربة دي (يعني حد اشتغل عليها بجد).
--   • فيه فاتورة أو عقد تاني مربوط بعميل من عملاء التجربة.
-- خطة التقسيط لو الملف الأول عملها بتفضل (مش بتضر).
--
-- قبل التشغيل: اتأكد إن آخر سطر في الملف `COMMIT;`.

BEGIN;

DO $$
DECLARE
  v_tenant uuid;
  v_tenant_name text;
  v_count int;
  v_contracts int;
  v_customers int;
BEGIN
  SELECT count(*) INTO v_count FROM tenants WHERE btrim(name) = 'المتحدة جروب';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'لازم يكون فيه محل واحد بس اسمه «المتحدة جروب» — لقيت % محل. مفيش حاجة اتمسحت.', v_count;
  END IF;
  SELECT id, name INTO v_tenant, v_tenant_name FROM tenants WHERE btrim(name) = 'المتحدة جروب';

  IF EXISTS (
    SELECT 1 FROM installment_payments p
    JOIN installment_contracts k ON k.id = p.contract_id
    WHERE k.tenant_id = v_tenant AND k.contract_number LIKE 'T98-%'
  ) THEN
    RAISE EXCEPTION 'فيه تحصيلات على عقود التجربة — مش همسح. كلّم Claude الأول.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM installment_contracts k
    JOIN customers c ON c.id = k.customer_id
    WHERE c.tenant_id = v_tenant AND c.code LIKE 'T98-%' AND k.contract_number NOT LIKE 'T98-%'
  ) OR EXISTS (
    SELECT 1 FROM sales s
    JOIN customers c ON c.id = s.customer_id
    WHERE c.tenant_id = v_tenant AND c.code LIKE 'T98-%'
  ) THEN
    RAISE EXCEPTION 'فيه فاتورة أو عقد حقيقي مربوط بعميل تجربة — مش همسح. كلّم Claude الأول.';
  END IF;

  DELETE FROM installments
    WHERE tenant_id = v_tenant
      AND contract_id IN (SELECT id FROM installment_contracts
                          WHERE tenant_id = v_tenant AND contract_number LIKE 'T98-%');
  DELETE FROM installment_contracts WHERE tenant_id = v_tenant AND contract_number LIKE 'T98-%';
  GET DIAGNOSTICS v_contracts = ROW_COUNT;
  DELETE FROM customers WHERE tenant_id = v_tenant AND code LIKE 'T98-%';
  GET DIAGNOSTICS v_customers = ROW_COUNT;

  RAISE NOTICE 'اتمسح من محل «%»: % عقد (بأقساطهم) و% عميل', v_tenant_name, v_contracts, v_customers;
END $$;

COMMIT;
