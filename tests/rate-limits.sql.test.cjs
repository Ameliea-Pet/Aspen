/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { PGlite } = require("@electric-sql/pglite");

test("0048 enforces atomic actor quotas, recovers after expiry and protects counters", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const sql = readFileSync("supabase/migrations/0048_marketplace_rate_limits.sql", "utf8");
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid stable language sql as $$
      select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid
    $$;
    create table appointments(customer_id uuid, status text);
    create table provider_applications(id int);
    create table businesses(name text, description text, provider_type text, years_experience int, facebook_page text);
    create table business_services(id int);
    create table business_calendar_events(id int);
    grant usage on schema auth,public to anon,authenticated,service_role;
    grant all on all tables in schema public to authenticated;
  `);
  await db.exec(sql);
  await db.exec(sql);
  const rpc = "select public.consume_marketplace_limit('test', 2, 60) as retry";
  for (const role of ["anon", "authenticated"]) {
    await db.exec("reset role; set role " + role);
    await assert.rejects(db.query(rpc), /permission denied/);
    await assert.rejects(db.query("select * from marketplace_rate_windows"), /permission denied/);
  }
  await db.exec("reset role; set role service_role");
  const replies = await Promise.all(Array.from({length: 8}, () => db.query(rpc)));
  assert.equal(replies.filter(r => r.rows[0].retry === 0).length, 2);
  assert.ok(replies[7].rows[0].retry > 0);
  await db.exec("reset role; update marketplace_rate_windows set expires_at=now()-interval '1 second'; set role service_role");
  assert.equal((await db.query(rpc)).rows[0].retry, 0);
  await db.exec("reset role; set role authenticated");
  const actor = "11111111-1111-4111-8111-111111111111";
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
  const booking = "insert into appointments values(auth.uid(), 'Pending')";
  const tooMany = {code:"PT429"};
  await db.exec("insert into appointments select auth.uid(), 'Pending' from generate_series(1,5)");
  await assert.rejects(db.query(booking), tooMany);
  await db.exec("update appointments set status='Cancelled'");
  await db.exec("update appointments set status='Pending'; update appointments set status='Cancelled'; update appointments set status='Pending'");
  await assert.rejects(db.query("update appointments set status='Cancelled'"), tooMany);
  for (const [table, count] of [["provider_applications",3], ["business_services",30], ["business_calendar_events",60]]) {
    await db.query("insert into " + table + " select generate_series(1," + count + ")");
    await assert.rejects(db.query("insert into " + table + " values(999)"), tooMany);
  }
  await db.exec("insert into businesses(name) select 'abc' from generate_series(1,20); update businesses set name='def'");
  await assert.rejects(db.query("update businesses set name='ghi'"), tooMany);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor.replace(/^1/,"2")]);
  await db.query(booking);
  assert.equal((await db.query("select count(*)::int n from appointments")).rows[0].n, 6);
});
