/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-source.cjs");

test("login and verification destinations must resolve to local paths", () => {
  const { safeReturnPath } = load("src/features/auth/return-path.ts");
  assert.equal(safeReturnPath("/bookings?confirmed=1"), "/bookings?confirmed=1");
  for (const value of [null, "", "https://example.test", "//example.test", "/a/..//other", "/\\other"]) {
    assert.equal(safeReturnPath(value, "/tenant-dashboard"), "/tenant-dashboard");
  }
});

test("document writes use private storage and legacy reads fall back only on a missing object", async (t) => {
  const settings = {
    R2_ENDPOINT: "https://fixture.r2.cloudflarestorage.com", R2_BUCKET_NAME: "listings",
    R2_BILLING_BUCKET_NAME: "private-documents", R2_ACCESS_KEY_ID: "fixture", R2_SECRET_ACCESS_KEY: "fixture",
  };
  for (const [key, value] of Object.entries(settings)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const calls = [];
  let storageStatus = 0;
  class Command { constructor(input) { this.input = input; } }
  class Storage {
    async send(command) {
      calls.push(command.input);
      if (storageStatus) throw Object.assign(new Error("Storage error"), { $metadata: { httpStatusCode: storageStatus } });
      return {};
    }
  }
  const storage = load("src/lib/r2/client.ts", {
    "@aws-sdk/client-s3": { S3Client: Storage, PutObjectCommand: Command, GetObjectCommand: Command, HeadObjectCommand: Command },
    "@aws-sdk/s3-request-presigner": { getSignedUrl: async (_client, command) => command.input.Bucket },
  });
  const key = "applications/app/identity_document/id-document.pdf";
  await storage.putValidatedPhoto(key, new Uint8Array(1), "application/pdf", "digest");
  assert.equal(calls[0].Bucket, "private-documents");
  assert.equal(calls[0].ContentDisposition, "attachment");
  assert.equal(await storage.createR2DownloadUrl(key), "private-documents");
  storageStatus = 403;
  await assert.rejects(storage.createR2DownloadUrl(key), /Storage error/);
  storageStatus = 404;
  assert.equal(await storage.createR2DownloadUrl(key), "listings");
});

test("document completion promotes only validated staging bytes to a record-bound key", async (t) => {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
  t.after(() => {
    if (secret === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = secret;
  });
  const id = "10000000-0000-4000-8000-000000000001";
  const application = "20000000-0000-4000-8000-000000000002";
  const prefix = `applications/${application}/identity_document/${id}-`;
  const body = "%PDF-1.4\n";
  let bytes = Buffer.from(body + "xref\n0 1\nstartxref\n" + body.length + "\n%%EOF");
  const row = { id, owner_id: "owner", provider_application_id: application, category: "identity_document",
    object_key: prefix + "document.pdf", visibility: "private", content_type: "application/pdf",
    original_filename: "document.pdf", status: "pending", byte_size: bytes.length };
  const writes = [];
  const chain = {
    select() { return this; }, eq() { return this; }, update() { return this; },
    async maybeSingle() { return { data: row }; }, async single() { return { data: { ...row, status: "active" } }; },
  };
  const { completeMediaUpload } = load("src/features/media/api/actions.ts", {
    "@/lib/supabase/config": { getRequiredSupabaseConfig: () => ({ url: "https://test.invalid" }) },
    "@supabase/supabase-js": { createClient: () => ({ from: () => chain }) },
    "@/features/tenancy/api/catalog-invalidation": {}, "next/cache": {},
    "@/lib/supabase/server-client": { createSupabaseServerClient: async () => ({ from: () => chain, rpc: async () => ({}) }) },
    "@/server/auth/session": { getCurrentProfile: async () => ({ user: { id: "owner", email_confirmed_at: "confirmed" }, profile: { role: "customer" } }) },
    "@/lib/r2/client": {
      readStagedPhoto: async (key, limit) => {
        assert.equal(key, `pending/media/owner/${id}`); assert.equal(limit, row.byte_size); return bytes;
      },
      putValidatedPhoto: async (key) => writes.push(key),
      deleteStagedPhoto: async () => {}, createR2DownloadUrl: async () => "signed",
    },
  });
  assert.equal((await completeMediaUpload(id)).ok, true);
  bytes = Buffer.from("incomplete"); row.byte_size = bytes.length;
  assert.equal((await completeMediaUpload(id)).ok, false);
  row.object_key = "unrelated/document.pdf";
  assert.equal((await completeMediaUpload(id)).ok, false);
  assert.deepEqual(writes, [prefix + "document.pdf"]);
});
