/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const load = require('./load-source.cjs');

function database(tables = {}) {
  return { from(table) {
    let rows = [...(tables[table] ?? [])];
    const builder = {
      select() { return this; }, order() { return this; }, range(start, end) { rows = rows.slice(start, end + 1); return this; }, limit(n) { rows = rows.slice(0, n); return this; },
      eq(key, value) { rows = rows.filter((row) => row[key] === value); return this; }, gte() { return this; },
      in(key, values) { rows = rows.filter((row) => values.includes(row[key])); return this; },
      async maybeSingle() { return { data: rows[0] ?? null, error: null }; },
      async single() { return { data: rows[0] ?? null, error: null }; },
      then(resolve) { return Promise.resolve({ data: rows, count: rows.length, error: null }).then(resolve); },
    };
    return builder;
  } };
}

const bid = '12345678-1234-4234-8234-123456789012';
const serviceId = '32345678-1234-4234-8234-123456789012';
const photoId = '22345678-1234-4234-8234-123456789012';
const photo = { id: photoId, name: 'cover.png', url: `/api/business-photos/${photoId}`, isCover: true };
const png = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'photo.png', { type: 'image/png' });

function request(action = 'add', file = png, extra = {}) {
  const form = new FormData(); form.set('businessId', bid); form.set('action', action);
  if (!['add','add_cover'].includes(action)) form.set('photoId', photoId);
  if (file) form.set('file', file);
  return new Request('https://ameliea.test/api/business-photos', { method: 'POST', body: form, headers: { origin: 'https://ameliea.test', ...extra } });
}

function routeFixture({ authorized = true, photos = [], rpcError = null, validationError = null, recentUploadCount = 0 } = {}) {
  const writes = []; const deletes = []; const calls = [];
  class ValidationError extends Error {}
  const supabase = database({
    businesses: [{ id: bid, cover_photo_path: null }],
    media_assets: Array.from({ length: recentUploadCount }, () => ({ owner_id: 'owner' })),
  });
  supabase.rpc = async (name, input) => {
    if (name === 'consume_photo_upload_quota') return { error: recentUploadCount >= 30 ? { message: 'Upload rate limit reached; retry later' } : null };
    calls.push({ name, input });
    return { data: null, error: rpcError };
  };
  const route = load('src/app/api/business-photos/route.ts', {
    '@/server/rate-limit': { limitRequest: async () => null },
    'next/cache': { revalidateTag() {}, revalidatePath() {} },
    '@/lib/r2/client': { putR2Photo: async (...args) => writes.push(args), deleteR2Object: async (key) => deletes.push(key) },
    '@/features/business-photos/validate': {
      BusinessPhotoValidationError: ValidationError,
    },
    '@/features/business-photos/optimize': {
      optimizeBusinessImage: async (_bytes, filename, contentType) => {
        if (validationError) throw new ValidationError(validationError);
        return { bytes: _bytes, contentType, extension: contentType === 'image/png' ? '.png' : contentType === 'image/jpeg' ? '.jpg' : '.webp', filename };
      },
    },
    '@/features/business-photos/server': {
      ownedPhotoBusiness: async () => authorized ? { supabase, business: { id: bid, slug: 'actual-business', cover_photo_path: null }, ownerId: 'owner' } : null,
      businessPhotos: async () => photos,
    },
  });
  return { ...route, writes, deletes, calls };
}

function serviceRequest(file = png, extra = {}) {
  const form = new FormData(); form.set('serviceId', serviceId); if (file) form.set('file', file);
  return new Request('https://ameliea.test/api/service-photos', { method: 'POST', body: form, headers: { origin: 'https://ameliea.test', ...extra } });
}

function serviceRouteFixture({ authorized = true, storageError = null, metadataError = null, countError = null, actualValidation = false } = {}) {
  const writes = []; const deletes = []; let inserted;
  const supabase = { rpc: async () => ({ error: countError }), from(table) {
    if (table === 'business_services') return {
      select() { return this; }, eq() { return this; }, async maybeSingle() {
        return { data: authorized ? { id: serviceId, businesses: { slug: 'actual-business' } } : null, error: null };
      },
    };
    return {
      select(_columns, options) { this.countMode = Boolean(options?.head); return this; }, eq() { return this; }, gte() { return this; },
      insert(row) { inserted = row; return this; }, async single() { return { data: metadataError ? null : inserted, error: metadataError }; },
      then(resolve) { return Promise.resolve({ data: null, count: 0, error: countError }).then(resolve); },
    };
  } };
  const route = load('src/app/api/service-photos/route.ts', {
    '@/server/rate-limit': { limitRequest: async () => null },
    '@/features/business-photos/optimize': actualValidation ? load('src/features/business-photos/optimize.ts') : { optimizeBusinessImage: async (bytes, filename, contentType) => ({ bytes, contentType, extension: contentType === 'image/png' ? '.png' : contentType === 'image/jpeg' ? '.jpg' : '.webp', filename }) },
    'next/cache': { revalidateTag() {}, revalidatePath() {} },
    '@/lib/r2/client': { putR2Photo: async (...args) => { if (storageError) throw storageError; writes.push(args); }, deleteR2Object: async (key) => deletes.push(key), getR2PublicUrl: () => undefined, createR2DownloadUrl: async () => 'https://r2.test/photo' },
    '@/features/business-photos/validate': actualValidation ? load('src/features/business-photos/validate.ts') : { BusinessPhotoValidationError: class ValidationError extends Error {}, validateBusinessImageUpload: async (_bytes, filename, contentType) => ({ contentType, extension: contentType === 'image/png' ? '.png' : contentType === 'image/jpeg' ? '.jpg' : '.webp', filename }) },
    '@/server/auth/session': { getCurrentProfile: async () => authorized ? { user: { id: 'owner', email_confirmed_at: 'yes' }, profile: { role: 'provider' } } : null },
    '@/lib/supabase/server-client': { createSupabaseServerClient: async () => supabase },
  });
  return { ...route, writes, deletes, get inserted() { return inserted; } };
}

test('photo validation rejects unsupported, empty and oversized files', () => {
  const { validateBusinessPhoto, MAX_PHOTO_BYTES } = load('src/features/business-photos/types.ts');
  assert.equal(validateBusinessPhoto({ type: 'image/webp', size: MAX_PHOTO_BYTES }), null);
  for (const file of [{ type: 'image/svg+xml', size: 10 }, { type: 'image/png', size: 0 }, { type: 'image/jpeg', size: MAX_PHOTO_BYTES + 1 }]) assert.ok(validateBusinessPhoto(file));
});

test('unverified users, customers and other providers cannot manage a business', async () => {
  for (const current of [null, { user: { id: 'owner' }, profile: { role: 'provider' } }, { user: { id: 'owner', email_confirmed_at: 'yes' }, profile: { role: 'customer' } }, { user: { id: 'other', email_confirmed_at: 'yes' }, profile: { role: 'provider' } }]) {
    const { ownedPhotoBusiness } = load('src/features/business-photos/server.ts', {
      '@/server/auth/session': { getCurrentProfile: async () => current },
      '@/lib/supabase/server-client': { createSupabaseServerClient: async () => database({ businesses: [{ id: bid, owner_id: 'owner' }] }) },
    });
    assert.equal(await ownedPhotoBusiness(bid), null);
  }
});

test('verified business owner is authorized', async () => {
  const { ownedPhotoBusiness } = load('src/features/business-photos/server.ts', {
    '@/server/auth/session': { getCurrentProfile: async () => ({ user: { id: 'owner', email_confirmed_at: 'yes' }, profile: { role: 'provider' } }) },
    '@/lib/supabase/server-client': { createSupabaseServerClient: async () => database({ businesses: [{ id: bid, owner_id: 'owner' }] }) },
  });
  assert.equal((await ownedPhotoBusiness(bid)).business.id, bid);
});

test('cross-origin and unauthorized mutations never reach storage', async () => {
  const route = routeFixture({ authorized: false });
  assert.equal((await route.POST(request('add', png, { origin: 'https://evil.test' }))).status, 403);
  assert.equal((await route.POST(request())).status, 403);
  assert.equal(route.writes.length, 0); assert.equal(route.calls.length, 0);
});

test('spoofed MIME and oversized requests never reach storage', async () => {
  const route = routeFixture();
  const spoof = new File(['<script>bad</script>'], 'fake.png', { type: 'image/png' });
  assert.equal((await route.POST(request('add', spoof))).status, 400);
  assert.equal((await route.POST(request('add', png, { 'content-length': '9999999' }))).status, 413);
  assert.equal(route.writes.length, 0);
});

test('upload rate limits prevent abusive business uploads before R2 storage', async () => {
  const route = routeFixture({ recentUploadCount: 30 });
  assert.equal((await route.POST(request())).status, 429);
  assert.equal(route.writes.length, 0);
  assert.equal(route.calls.length, 0);
});

test('unknown replacement cannot write storage or metadata', async () => {
  const route = routeFixture();
  assert.equal((await route.POST(request('replace'))).status, 404);
  assert.equal(route.writes.length, 0);
});

test('full gallery blocks additions while allowing replacement', async () => {
  const route = routeFixture({ photos: Array.from({ length: 12 }, () => photo) });
  assert.equal((await route.POST(request())).status, 400);
  assert.equal((await route.POST(request('replace'))).status, 200);
  assert.equal(route.writes.length, 1);
  assert.equal(route.calls[0].input.p_photo_id, photoId);
});

test('validated uploads preserve the source bytes, type, and server-generated business key', async () => {
  const route = routeFixture();
  assert.equal((await route.POST(request())).status, 200);
  assert.match(route.writes[0][0], new RegExp(`^businesses/${bid}/business_gallery/[a-f0-9-]+-photo\\.png$`));
  assert.equal(route.writes[0][2], 'image/png');
  assert.deepEqual([...route.writes[0][1]], [...new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])]);
  assert.equal(route.calls[0].name, 'manage_business_photo');
  assert.equal(route.calls[0].input.p_business_id, bid);
  assert.equal(route.calls[0].input.p_content_type, 'image/png');
  assert.equal(route.calls[0].input.p_filename, 'photo.png');
  assert.equal(route.calls[0].input.p_byte_size, 8);
});

test('server-side image validation failures never write R2 or photo metadata', async () => {
  const route = routeFixture({ validationError: 'Invalid image' });
  assert.equal((await route.POST(request())).status, 400);
  assert.equal(route.writes.length, 0);
  assert.equal(route.calls.length, 0);
});

test('service photos use the same server-side original-format validation path', async () => {
  const route = serviceRouteFixture();
  const response = await route.POST(serviceRequest());
  assert.equal(response.status, 200);
  assert.match(route.writes[0][0], new RegExp(`^services/${serviceId}/service_photo/[a-f0-9-]+-photo\\.png$`));
  assert.equal(route.writes[0][2], 'image/png');
  assert.equal(route.inserted.content_type, 'image/png');
  assert.equal(route.inserted.original_filename, 'photo.png');
  assert.equal(route.inserted.byte_size, 8);
});

test('service photo uploads reject spoofed files and unauthorized providers before storage', async () => {
  const spoof = new File(['<script>bad</script>'], 'fake.png', { type: 'image/png' });
  const invalid = serviceRouteFixture();
  assert.equal((await invalid.POST(serviceRequest(spoof))).status, 400);
  assert.equal(invalid.writes.length, 0);
  const denied = serviceRouteFixture({ authorized: false });
  assert.equal((await denied.POST(serviceRequest())).status, 403);
  assert.equal(denied.writes.length, 0);
});

test('compatibility photo API keeps image bytes out of Server Actions and preserves originals', async () => {
  const sharp = require('sharp');
  const bytes = await sharp(require('node:crypto').randomBytes(1000 * 800 * 3), { raw: { width: 1000, height: 800, channels: 3 } }).png().toBuffer();
  assert.ok(bytes.length > 1024 * 1024 && bytes.length < 4 * 1024 * 1024);
  const file = new File([bytes], 'service.png', { type: 'image/png' });
  const { serviceSaveInput } = load('src/features/tenant-dashboard/service-save-input.ts');
  const draft = { title: 'Grooming', category: 'Grooming', description: 'Full grooming', price: '500', duration: '60 min', status: 'Draft', photos: ['blob:preview', `https://r2.test/photo?${'x'.repeat(600)}`], photoFiles: [file], photoFilePreviews: ['blob:preview'], photoAssetIds: ['asset'] };
  const input = serviceSaveInput(draft, serviceId);
  const { encodeReply } = require('next/dist/compiled/react-server-dom-webpack/client.node');
  const before = await encodeReply([bid, { ...draft, id: serviceId }]);
  const after = await encodeReply([bid, input]);
  assert.ok((await new Response(before).arrayBuffer()).byteLength > 1024 * 1024);
  assert.ok((await new Response(after).arrayBuffer()).byteLength < 1024);
  assert.deepEqual(Object.keys(input).sort(), ['id','title','category','description','price','duration','status','photos'].sort());
  assert.deepEqual(input.photos, []);
  assert.ok(Buffer.byteLength(JSON.stringify(input)) < 1024);
  const route = serviceRouteFixture({ actualValidation: true });
  const response = await route.POST(serviceRequest(file));
  assert.equal(response.status, 200);
  const { asset } = await response.json();
  assert.deepEqual(await sharp(route.writes[0][1]).raw().toBuffer(), await sharp(bytes).raw().toBuffer());
  assert.equal(route.inserted.byte_size, route.writes[0][1].byteLength);
  assert.equal(route.inserted.service_id, serviceId);
  assert.equal(asset.url, `/api/business-photos/${asset.id}`);
  const { getMyServices } = load('src/features/tenancy/api/queries.ts', {
    '@/lib/supabase/server-client': { createSupabaseServerClient: async () => database({
      business_services: [{ id: serviceId, business_id: bid, title: draft.title, category: draft.category, description: draft.description, status: 'draft', starting_price: 500, business_service_photos: [] }],
      media_assets: [route.inserted],
    }) },
    '@/server/auth/guard': { requireRole: async () => ({ user: { id: 'owner' } }) },
    '@/server/auth/session': {},
    '@/lib/r2/client': { getR2PublicUrl: () => undefined, createR2DownloadUrl: async () => 'https://r2.test/refreshed-photo' },
  });
  const services = await getMyServices(bid);
  assert.deepEqual(services[0].photos, [asset.url]);
  assert.deepEqual(services[0].photoAssetIds, [asset.id]);
});

test('service upload client explains non-JSON request-size and connection failures', async (t) => {
  const { uploadMediaFile } = load('src/features/media/client.ts', { './api/actions': {} });
  const input = { serviceId, category: 'service_photo', visibility: 'public' };
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response('Payload too large', { status: 413 }));
  await assert.rejects(uploadMediaFile(png, input), /too large/);
  fetchMock.mock.mockImplementation(async () => { throw new TypeError('fetch failed'); });
  await assert.rejects(uploadMediaFile(png, input), /could not reach the server/);
});

test('service upload failures identify storage versus metadata and clean up unlinked files', async () => {
  for (const [options, code] of [
    [{ storageError: Object.assign(new Error('private provider details'), { name: 'AccessDenied' }) }, 'service_photo_storage_failed'],
    [{ metadataError: { code: '42501', message: 'private database details' } }, 'service_photo_metadata_failed'],
    [{ countError: { code: '42501' } }, 'service_photo_upload_limits_failed'],
  ]) {
    const route = serviceRouteFixture(options);
    const response = await route.POST(serviceRequest());
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.code, code);
    assert.ok(body.requestId);
    assert.doesNotMatch(body.error, /private/);
    if (options.metadataError) assert.deepEqual(route.deletes, [route.writes[0][0]]);
    if (options.countError) assert.equal(route.writes.length, 0);
  }
});

test('image validation decodes a real image without changing its bytes or format', async () => {
  const sharp = require('sharp');
  const source = await sharp({ create: { width: 3000, height: 1200, channels: 3, background: '#3c6355' } })
    .jpeg({ quality: 95 }).withMetadata({ exif: { IFD0: { Copyright: 'private' } } }).toBuffer();
  const { validateBusinessImageUpload } = load('src/features/business-photos/validate.ts');
  const output = await validateBusinessImageUpload(new Uint8Array(source), 'Paw Spot.JPG', 'image/jpeg');
  assert.equal(output.contentType, 'image/jpeg');
  assert.equal(output.extension, '.jpg');
  assert.equal(output.filename, 'Paw Spot.jpg');
  await assert.rejects(validateBusinessImageUpload(new Uint8Array([0xff, 0xd8, 0xff]), 'bad.jpg', 'image/jpeg'), /corrupted/);
});

test('cover selection does not upload or delete existing photos', async () => {
  const route = routeFixture({ photos: [photo] });
  assert.equal((await route.POST(request('cover', null))).status, 200);
  assert.equal(route.writes.length, 0); assert.equal(route.deletes.length, 0);
  assert.equal(route.calls[0].input.p_action, 'cover');
});

test('failed metadata transaction cleans new object but uncertain commit retains it', async () => {
  const rejected = routeFixture({ rpcError: { code: 'P0001' } });
  assert.equal((await rejected.POST(request())).status, 503);
  assert.equal(rejected.deletes.length, 1);
  const uncertain = routeFixture({ rpcError: { code: '' } });
  assert.equal((await uncertain.POST(request())).status, 503);
  assert.equal(uncertain.deletes.length, 0);
});

test('public cards exclude unpublished businesses and private, deleted or unrelated photos', async () => {
  const tables = {
    businesses: [
      { id: bid, slug: 'real-business', name: 'Registered business', status: 'published', provider_type: 'Clinic', cover_photo_path: 'cover-key', business_locations: [{ street_address: 'Actual street', city_municipality: 'Actual city' }], business_services: [{ category: 'Grooming', status: 'active', starting_price: 250 }, { category: 'Hidden draft', status: 'draft', starting_price: 1 }] },
      { id: 'unapproved', status: 'pending' }, { id: 'rejected', status: 'rejected' }, { id: 'archived', status: 'archived' },
    ],
    media_assets: [
      { id: 'gallery', business_id: bid, object_key: 'gallery-key', category: 'business_gallery', status: 'active', visibility: 'public' },
      { id: 'cover', business_id: bid, object_key: 'cover-key', category: 'business_gallery', status: 'active', visibility: 'public' },
      { id: 'private', business_id: bid, category: 'business_gallery', status: 'active', visibility: 'private' },
      { id: 'deleted', business_id: bid, category: 'business_gallery', status: 'deleted', visibility: 'public' },
      { id: 'foreign', business_id: 'other', category: 'business_gallery', status: 'active', visibility: 'public' },
    ],
  };
  const { getPublishedBusinessCards } = load('src/features/tenancy/api/queries.ts', {
    '@/lib/supabase/server-client': { createSupabasePublicClient: async () => database(tables) },
    '@/lib/r2/client': {}, '@/server/auth/guard': {}, '@/server/auth/session': {},
  });
  const cards = await getPublishedBusinessCards();
  assert.equal(cards.length, 1); assert.equal(cards[0].slug, 'real-business');
  assert.equal(cards[0].rating, ''); assert.equal(cards[0].services, 'Grooming');
  assert.equal(cards[0].priceStarts, '₱250');
  assert.deepEqual(cards[0].images.map((photo) => photo.src), ['/api/business-photos/cover', '/api/business-photos/gallery']);
});

test('empty public database returns no mock businesses; query failures propagate', async () => {
  const mocks = { '@/lib/r2/client': {}, '@/server/auth/guard': {}, '@/server/auth/session': {} };
  const empty = load('src/features/tenancy/api/queries.ts', { ...mocks, '@/lib/supabase/server-client': { createSupabasePublicClient: async () => database() } });
  assert.deepEqual(await empty.getPublishedBusinessCards(), []);
  const failure = database(); failure.from = () => ({ select() { return this; }, eq() { return this; }, order() { return this; }, async range() { return { data: null, error: { code: 'failure' } }; } });
  const failed = load('src/features/tenancy/api/queries.ts', { ...mocks, '@/lib/supabase/server-client': { createSupabasePublicClient: async () => failure } });
  await assert.rejects(failed.getPublishedBusinessCards(), /Unable to load businesses/);
});

test('image endpoint refuses private documents and missing photos', async () => {
  let signed = false;
  const { GET } = load('src/app/api/business-photos/[id]/route.ts', {
    '@/lib/supabase/server-client': { createSupabasePublicClient: async () => database({ media_assets: [{ id: photoId, category: 'identity_document', status: 'active', visibility: 'private' }] }) },
    '@/lib/r2/client': { createR2DownloadUrl: async () => { signed = true; return 'https://r2.test'; } },
  });
  assert.equal((await GET(new Request('https://ameliea.test'), { params: Promise.resolve({ id: photoId }) })).status, 404);
  assert.equal(signed, false);
});

test('image endpoint resolves WebP objects uploaded before the metadata-key migration', async () => {
  const heads = [];
  const { GET } = load('src/app/api/business-photos/[id]/route.ts', {
    '@/lib/supabase/server-client': { createSupabasePublicClient: async () => database({
      media_assets: [{ id: photoId, object_key: 'businesses/example/business_gallery/legacy-photo', content_type: 'image/webp', category: 'business_gallery', status: 'active', visibility: 'public' }],
    }) },
    '@/lib/r2/client': {
      headR2Object: async (key) => { heads.push(key); if (key.endsWith('.webp')) return {}; throw new Error('Not found'); },
      createR2DownloadUrl: async (key) => `https://r2.test/${key}`,
    },
  });
  const response = await GET(new Request('https://ameliea.test'), { params: Promise.resolve({ id: photoId }) });
  assert.equal(response.status, 307);
  assert.equal(response.headers.get('location'), 'https://r2.test/businesses/example/business_gallery/legacy-photo.webp');
  assert.deepEqual(heads, ['businesses/example/business_gallery/legacy-photo', 'businesses/example/business_gallery/legacy-photo.webp']);
});

test('business hours save by weekday name rather than array position', async () => {
  let rows;
  const { saveBusinessHours } = load('src/features/tenancy/api/actions.ts', {
    '@/server/rate-limit': { checkLimit: async (policy, actor) => {
      assert.equal(policy, 'profile');
      assert.equal(actor, 'owner');
      return null;
    } },
    'next/cache': { revalidateTag() {}, revalidatePath() {} }, '@/lib/r2/client': {},
    '@/server/auth/session': { isEmailVerified: (user) => Boolean(user.email_confirmed_at), getCurrentProfile: async () => ({ user: { id: 'owner', email_confirmed_at: 'confirmed' }, profile: { role: 'provider' } }) },
    '@/lib/supabase/server-client': { createSupabaseServerClient: async () => ({ from: () => ({ upsert: async (value) => { rows = value; return { error: null }; } }) }) },
  });
  const hours = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map((day) => ({ day, open: true, openTime: '08:00', closeTime: '17:00' }));
  assert.equal((await saveBusinessHours(bid, { hours })).ok, true);
  assert.deepEqual(rows.map((row) => row.day_of_week), [1,2,3,4,5,6,0]);
  assert.equal((await saveBusinessHours(bid, { hours: Array(7).fill(hours[0]) })).ok, false);
});


test('dedicated cover upload, replacement at capacity, and removal use authorized metadata actions', async () => {
  const add = routeFixture();
  assert.equal((await add.POST(request('add_cover'))).status, 200);
  assert.equal(add.calls[0].input.p_action, 'add_cover');
  const replace = routeFixture({ photos: Array.from({length:12}, () => photo) });
  assert.equal((await replace.POST(request('replace_cover'))).status, 200);
  assert.equal(replace.calls[0].input.p_action, 'replace_cover');
  const remove = routeFixture({photos:[photo]});
  assert.equal((await remove.POST(request('remove_cover',null))).status, 200);
  assert.equal(remove.calls[0].input.p_action, 'remove_cover');
  assert.equal(remove.writes.length, 0);
});

test('stale cover edits and unauthorized cover actions cannot upload bytes', async () => {
  const stale = routeFixture({photos:[{...photo,isCover:false}]});
  for (const action of ['replace_cover','remove_cover']) assert.equal((await stale.POST(request(action))).status,409);
  assert.equal(stale.writes.length,0);
  const existing = routeFixture({photos:[photo]});
  assert.equal((await existing.POST(request('add_cover'))).status,409);
  assert.equal(existing.writes.length,0);
  const denied = routeFixture({authorized:false});
  for (const action of ['add_cover','replace_cover','remove_cover']) assert.equal((await denied.POST(request(action))).status,403);
  assert.equal(denied.writes.length,0);
});

test('explicitly cleared cover does not use a remaining gallery image on cards', async () => {
  const { getPublishedBusinessCards } = load('src/features/tenancy/api/queries.ts', {
    '@/lib/supabase/server-client': { createSupabasePublicClient: async () => database({
      businesses:[{id:bid,slug:'real',name:'Real business',status:'published',provider_type:'Clinic',cover_photo_path:null,business_services:[]}],
      media_assets:[{id:photoId,business_id:bid,object_key:'remaining',status:'active',visibility:'public',category:'business_gallery'}],
    }) }, '@/lib/r2/client': {}, '@/server/auth/guard': {}, '@/server/auth/session': {},
  });
  assert.deepEqual((await getPublishedBusinessCards())[0].images,[]);
});

test('only anonymously visible raster assets get reusable redirects', async () => {
  const ownerDb = database({ media_assets: [{ id: photoId, object_key: "service.png", content_type: "image/png", category: "service_photo", status: "active", visibility: "public" }] });
  let published = false;
  let signedPolicy;
  const route = load("src/app/api/business-photos/[id]/route.ts", {
    "@/lib/supabase/server-client": {
      createSupabasePublicClient: async () => published ? ownerDb : database(),
      createSupabaseServerClient: async () => ownerDb,
    },
    "@/lib/r2/client": { createR2DownloadUrl: async (_key, _ttl, policy) => { signedPolicy = policy; return "https://r2.test/photo"; } },
  });
  const get = (headers) => route.GET(new Request("https://ameliea.test", { headers }), { params: Promise.resolve({ id: photoId }) });
  assert.equal((await get()).status, 404);
  assert.equal((await get({ cookie: "session=owner" })).headers.get("cache-control"), "private, no-store");
  assert.equal(signedPolicy, "private, no-store");
  published = true;
  assert.match((await get()).headers.get("cache-control"), /max-age=240/);
  published = false;
  assert.equal((await get()).status, 404);
});

test('location options deduplicate requests, evict old entries and recover after invalid data', async (t) => {
  const { loadLocationOptions, useLocationOptions } = load("src/features/business-profile/store/location-options.ts");
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json(calls === 1 ? [{ name: 3 }] : [{ name: "Cebu", code: "07" }]);
  });
  const url = "/api/locations?level=provinces";
  await assert.rejects(loadLocationOptions(url));
  assert.equal(useLocationOptions.getState().entries[url], undefined);
  await Promise.all([loadLocationOptions(url), loadLocationOptions(url)]);
  await loadLocationOptions(url);
  assert.equal(calls, 2);
  for (let i = 0; i < 24; i++) await loadLocationOptions(url + i);
  assert.equal(Object.keys(useLocationOptions.getState().entries).length, 24);
  assert.equal(useLocationOptions.getState().entries[url], undefined);
});

test('draft hydration accepts incomplete forms and rejects corrupted or sensitive cached fields', () => {
  const { persistedDraftSchema, initialListingDraft } = load("src/features/business-profile/store/onboarding.store.ts");
  const draft = { ...initialListingDraft, businessName: "Paw", role: "admin" };
  const restored = persistedDraftSchema.parse(draft);
  assert.equal(restored.businessName, "Paw");
  for (const key of ["role", "billing", "identity", "uploadedFiles"]) assert.equal(key in restored, false);
  assert.equal(persistedDraftSchema.safeParse({ ...draft, selectedServices: "wrong type" }).success, false);
});

test('Chrome reuses the published photo across page navigation', { skip: !process.env.PHOTO_BROWSER_TOOLS }, async () => {
  const { chromium } = require(path.join(process.env.PHOTO_BROWSER_TOOLS, "playwright"));
  const http = require("node:http");
  const pngBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WC0p2IAAAAASUVORK5CYII=", "base64");
  const asset = { id: photoId, object_key: "photo.png", content_type: "image/png", category: "business_cover", status: "active", visibility: "public" };
  let origin, lookups = 0, downloads = 0;
  const { GET } = load("src/app/api/business-photos/[id]/route.ts", {
    "@/lib/supabase/server-client": { createSupabasePublicClient: async () => database({ media_assets: [asset] }) },
    "@/lib/r2/client": { createR2DownloadUrl: async () => origin + "/object?signature=" + lookups },
  });
  const server = http.createServer(async (req, res) => {
    if (req.url.startsWith("/image/")) {
      lookups++;
      const result = await GET(new Request(origin + req.url), { params: Promise.resolve({ id: photoId }) });
      res.writeHead(307, { location: result.headers.get("location"), "cache-control": req.url.endsWith("baseline") ? "private, no-store" : result.headers.get("cache-control") });
      res.end();
    } else if (req.url.startsWith("/object?")) {
      downloads++;
      await new Promise((resolve) => setTimeout(resolve, 75));
      res.writeHead(200, { "content-type": "image/png", "cache-control": "private, max-age=240" });
      res.end(pngBytes);
    } else {
      res.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" });
      res.end('<img src="/image/' + (req.url.includes("baseline") ? "baseline" : "current") + '">');
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHAT_BROWSER_EXECUTABLE || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
    for (const mode of ["baseline", "current"]) {
      const page = await browser.newPage();
      await page.goto(origin + "/profile-" + mode);
      const before = [lookups, downloads];
      const start = performance.now();
      await page.goto(origin + "/directory-" + mode);
      assert.ok(await page.locator("img").evaluate((img) => img.complete && img.naturalWidth === 1));
      const repeat = [lookups - before[0], downloads - before[1]];
      console.log(mode, "repeat visit ms", Math.round(performance.now() - start), "metadata/byte requests", repeat);
      assert.deepEqual(repeat, mode === "baseline" ? [1, 1] : [0, 0]);
      const previous = downloads;
      await page.reload();
      assert.ok(await page.locator("img").evaluate((img) => img.naturalWidth === 1));
      console.log(mode, "normal reload byte requests", downloads - previous);
      assert.equal(downloads - previous, mode === "baseline" ? 1 : 0);
      await page.close();
    }
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('auth boundary preserves guest and same-user progress, clears on logout and account switches', (t) => {
  const storage = new Map();
  const favorites = load('src/features/favorites/store/favorites.store.ts').useFavoritesStore;
  const previousWindow = global.window;
  global.window = { sessionStorage: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  } };
  t.after(() => {
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
  });
  let notify, draft = 'guest progress';
  const { ListingDraftAuthBoundary } = load('src/features/business-profile/components/listing-draft-auth-boundary.tsx', {
    react: { useEffect: (effect) => effect() },
    '@/features/favorites/store/favorites.store': { useFavoritesStore: favorites },
    '@/lib/supabase/browser-client': { getSupabaseBrowserClient: () => ({ auth: {
      onAuthStateChange(callback) { notify = callback; return { data: { subscription: { unsubscribe() {} } } }; },
    } }) },
    '../store/onboarding.store': {
      LISTING_DRAFT_OWNER_STORAGE_KEY: 'owner',
      clearListingDraft() { draft = ''; storage.delete('owner'); },
    },
  });
  ListingDraftAuthBoundary();
  notify('INITIAL_SESSION', null);
  notify('SIGNED_IN', { user: { id: 'first' } });
  favorites.getState().toggleFavorite('clinic');
  notify('TOKEN_REFRESHED', { user: { id: 'first' } });
  assert.equal(draft, 'guest progress');
  assert.deepEqual(favorites.getState().favoriteSlugs, ['clinic']);
  storage.delete('owner'); // A completed registration removes its draft marker.
  notify('SIGNED_IN', { user: { id: 'second' } });
  assert.equal(draft, '');
  assert.deepEqual(favorites.getState().favoriteSlugs, []);
  assert.equal(storage.get('owner'), 'second');
  favorites.getState().toggleFavorite('salon');
  draft = 'second account';
  notify('SIGNED_OUT', null);
  assert.equal(draft, '');
  assert.deepEqual(favorites.getState().favoriteSlugs, []);
  assert.equal(storage.has('owner'), false);
});
