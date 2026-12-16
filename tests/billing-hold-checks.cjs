/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");

module.exports = async function billingHoldChecks({
  db,
  as,
  businesses,
  uid,
  read,
}) {
  const b = businesses[1];
  const scalar = async (sql, params = []) =>
    Object.values((await db.query(sql, params)).rows[0])[0];
  await db.exec("reset role");
  // Include the schedule-normalization trigger that coexists with the billing guard.
  await db.exec(read("0033_tenant_calendar.sql"));
  await db.exec(read("0039_billing_hold_booking_guard.sql"));
  await db.exec(read("0039_billing_hold_booking_guard.sql"));
  await db.exec(read("0040_security_boundaries.sql"));
  await db.exec(read("0040_security_boundaries.sql"));
  assert.equal(await scalar("select has_column_privilege('authenticated','appointments','status','insert')"), false);
  assert.equal(await scalar("select has_column_privilege('authenticated','appointments','customer_id','update')"), false);
  assert.equal(await scalar("select has_column_privilege('authenticated','appointments','status','update')"), true);
  await as(uid(4));
  await db.query("select consume_photo_upload_quota('document_reserve')");
  await assert.rejects(db.query("select consume_photo_upload_quota('reserve')"), /Verified upload account required/);
  await as(uid(1));
  await db.query(
    "select enroll_tenant_subscription($1,'Basic',billing_today())",
    [b.id],
  );
  const sid = await scalar(
    "select id from business_services where business_id=$1 limit 1",
    [b.id],
  );
  await db.query(
    "update business_services set title='Consultation', description='Veterinary consultation', starting_price=500, status='active' where id=$1",
    [sid],
  );
  const invoice = await scalar(
    "select id from tenant_invoices where business_id=$1 and status='open'",
    [b.id],
  );
  const insert = (slug = b.slug, service = sid) =>
    db.query(
      `insert into appointments(customer_id,business_id,business_name,service_id,service_name,customer_name,customer_email,customer_phone,pet_name,pet_type,appointment_date,appointment_time)
    values($1,$2,'Business',$3,'Service','Customer','customer@example.test','09123456789','Pet','Dog',billing_today()+5,'10:00') returning id`,
      [uid(4), slug, service],
    );
  await as(uid(4));
  const appointment = (await insert()).rows[0].id;
  await db.exec("reset role");
  await db.exec(
    "create or replace function public.billing_today() returns date language sql stable set search_path='' as $$ select (now() at time zone 'Asia/Manila')::date + 1 $$",
  );
  for (const [id, role] of [
    [null, "anon"],
    [uid(4), "authenticated"],
  ]) {
    await as(id, role);
    assert.equal(
      await scalar("select count(*)::int from businesses where slug=$1", [
        b.slug,
      ]),
      0,
    );
    assert.equal(
      await scalar("select count(*)::int from business_services where id=$1", [
        sid,
      ]),
      0,
    );
  }
  await assert.rejects(insert(), /on hold/);
  await assert.rejects(insert("forged-slug"), /not available/);
  await assert.rejects(insert(businesses[0].slug), /published service/);
  await as(uid(3));
  assert.equal(
    await scalar("select count(*)::int from businesses where id=$1", [b.id]),
    1,
  );
  assert.equal(
    await scalar("select count(*)::int from tenant_invoices where id=$1", [
      invoice,
    ]),
    1,
  );
  assert.equal(
    await scalar("select can_manage_business_services($1)", [b.id]),
    false,
  );
  await assert.rejects(
    db.query(
      "update appointments set appointment_date=appointment_date+1 where id=$1",
      [appointment],
    ),
    /on hold/,
  );
  await as(uid(4));
  await db.query("select cancel_my_appointment($1)", [appointment]);
  assert.equal(
    await scalar("select status from appointments where id=$1", [appointment]),
    "Cancelled",
  );
  await db.exec("set role service_role");
  const receipt = uid(500);
  await db.query(
    "select record_invoice_receipt($1,$2,$3,$4,999,null,billing_today(),billing_today()-1,'cash','application/pdf')",
    [b.id, invoice, receipt, uid(3)],
  );
  await as(uid(3));
  assert.equal(await scalar("select billing_access($1)", [b.id]), false);
  await assert.rejects(
    db.query("select review_billing_payment($1,true,'')", [receipt]),
    /Administrator/,
  );
  await as(uid(1));
  await db.query(
    "select review_billing_payment($1,true,'Verified cash payment')",
    [receipt],
  );
  await as(uid(3));
  assert.equal(await scalar("select billing_access($1)", [b.id]), true);
  assert.equal(
    await scalar("select can_manage_business_services($1)", [b.id]),
    true,
  );
  await as(null, "anon");
  assert.equal(
    await scalar("select status from businesses where id=$1", [b.id]),
    "published",
  );
  assert.equal(
    await scalar("select status from business_services where id=$1", [sid]),
    "active",
  );
  await as(uid(4));
  await insert();
  assert.equal(
    await scalar("select status from appointments where id=$1", [appointment]),
    "Cancelled",
  );
  await db.exec("reset role");
  await db.exec(
    "create or replace function public.billing_today() returns date language sql stable set search_path='' as $$ select (now() at time zone 'Asia/Manila')::date $$",
  );
  console.log(
    "Billing hold checks passed: anonymous/customer RLS, direct URLs, forged bookings, rescheduling, cancellation, private billing, admin-only restoration and preserved publication/history.",
  );
};
