/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");

module.exports = async function refactorChecks({ db, as, businesses, uid, read }) {
  const scalar = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0])[0];
  await db.exec("reset role");
  // Reproduce the optional shared database contract with local admin prerequisites.
  await db.exec("insert into auth.users values ('"+uid(8400)+"',now()),('"+uid(8401)+"',null)");
  await db.query("insert into profiles(id,role) values($1,'super_admin'),($2,'super_admin')",[uid(8400),uid(8401)]);
  await as(uid(8400));
  assert.equal(await scalar("select is_admin()"),false);
  await db.exec("reset role");
  await db.exec(`
    create table customer_account_controls(id uuid primary key);
    create function customer_access_allowed() returns boolean language sql as 'select true';
    create function is_verified_admin() returns boolean language sql as 'select false';
    create function is_super_admin() returns boolean language sql as 'select false';
  `);
  await db.exec(require("node:fs").readFileSync("supabase/operations/0046_shared_security_compatibility.sql","utf8"));
  await db.exec(read("0048_marketplace_rate_limits.sql"));
  await db.exec(read("0049_refactor_integrity.sql"));
  await db.exec(read("0049_refactor_integrity.sql"));
  await as(uid(8400));
  assert.equal(await scalar("select is_admin()"),true);
  await as(uid(8401));
  assert.equal(await scalar("select is_admin()"),false);
  await as(uid(2));
  const bid = businesses[0].id;
  const save = (items) => db.query("select replace_provider_amenities($1,$2)", [bid, JSON.stringify(items)]);
  const parking = { id: "parking", label: "Parking" };
  await save([parking]);
  await assert.rejects(save([parking, parking]));
  assert.equal(await scalar("select label from business_amenities where business_id=$1",[bid]), "Parking");
  await Promise.all([save([parking]), save([{id:"water", label:"Water"}])]);
  assert.equal(await scalar("select count(*)::int from business_amenities where business_id=$1",[bid]),1);
  await save([]);
  const name = await scalar("select name from businesses where id=$1",[bid]);
  const profile = {businessName:"Updated", providerType:"Clinic",businessDescription:"An updated description",
    locationDetails:{province:"Province",cityMunicipality:"City",barangay:"Area",streetAddress:"Street",
      landmark:"",additionalDetails:"",coordinates:[500,300]}};
  await assert.rejects(db.query("select save_provider_profile($1)",[JSON.stringify(profile)]));
  assert.equal(await scalar("select name from businesses where id=$1",[bid]),name);
  profile.businessName=name;
  profile.locationDetails.coordinates=null;
  assert.equal(await scalar("select save_provider_profile($1)",[JSON.stringify(profile)]),bid);
  await as(uid(3));
  await assert.rejects(save([parking]));
  await as(uid(2));
  await db.exec("select acknowledge_notifications(array['customer:visit-pending']);select acknowledge_notifications(array['customer:visit-pending'])");
  assert.equal(await scalar("select exists(select 1 from notification_acknowledgements where event_key='customer:visit-confirmed')"), false);
  assert.equal(await scalar("select count(*)::int from notification_acknowledgements"),1);
  await as(uid(3));
  assert.equal(await scalar("select count(*)::int from notification_acknowledgements"),0);
  await as(uid(2));
  const sid=uid(8300), asset=uid(8301), key="services/"+sid+"/service_photo/"+asset+"-photo.jpg";
  await db.query("insert into business_services(id,business_id,category,title) values($1,$2,'Care','Check')",[sid,bid]);
  await db.exec("reset role");
  await db.query("insert into media_assets(id,owner_id,service_id,category,visibility,object_key,original_filename,content_type,byte_size,status) values($1,$2,$3,'service_photo','public',$4,'sample.jpg','image/jpeg',100,'active')",[asset,uid(2),sid,key]);
  await as(uid(3));
  const remove = (assets) => db.query("select remove_provider_service_media($1,$2,$3)",[sid,bid,assets]);
  await assert.rejects(remove(null));
  await as(uid(2));
  await assert.rejects(remove([asset,uid(8302)]));
  assert.equal(await scalar("select count(*)::int from media_assets where id=$1",[asset]),1);
  await remove(null);
  await db.exec("reset role");
  assert.equal(await scalar("select count(*)::int from service_photo_cleanup where object_key=$1",[key]),1);
  await as(uid(4));
  const app=uid(8303);
  await db.query("insert into provider_applications(id,applicant_id,provider_type,business_name,business_description,identity_documents,selected_plan) values($1,$2,'Clinic','Check','Test',$3,'Free')",[app,uid(4),JSON.stringify([{label:"ID",path:"photo.jpg"}])]);
  await assert.rejects(db.query("insert into provider_applications(applicant_id,provider_type,business_name,business_description,selected_plan) values($1,'Clinic','Duplicate','Test','Free')",[uid(4)]));
  await as(uid(1));
  await assert.rejects(db.query("update provider_applications set status='approved' where id=$1",[app]),/documents still uploading/);
  await db.exec("reset role");
  await db.query("insert into media_assets(id,owner_id,provider_application_id,category,visibility,object_key,original_filename,content_type,byte_size,status) values($1,$2,$3,'identity_document','private',$4,'photo.jpg','image/jpeg',100,'active')",
    [uid(8304),uid(4),app,"applications/"+app+"/identity_document/"+uid(8304)+"-photo.jpg"]);
  await as(uid(4));
  await db.query("update provider_applications set identity_documents=$2 where id=$1",[app,JSON.stringify([{object_key:"applications/"+app+"/identity_document/"+uid(8304)+"-photo.jpg"}])]);
  assert.equal(await scalar("select upload_manifest->0->>'path' from provider_applications where id=$1",[app]),"photo.jpg");
  await as(uid(1));
  await db.query("select approve_application_with_terms($1,null)",[app]);
  assert.equal(await scalar("select status from provider_applications where id=$1",[app]),"approved");
  await db.exec("reset role");
  console.log("Profile, amenities, queued cleanup, notification isolation and upload readiness passed.");
};
