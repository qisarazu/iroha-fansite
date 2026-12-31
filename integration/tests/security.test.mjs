import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { PrismaClient } from '@prisma/client';
import { createClient } from '@supabase/supabase-js';
import { nanoid } from 'nanoid';
import sharp from 'sharp';

import { findActionUploads } from '../../scripts/integration-storage.mjs';

const api = new URL(process.env.TEST_SUPABASE_URL);
const database = new URL(process.env.DATABASE_URL);
const app = new URL(process.env.TEST_APP_URL);
for (const [url, port] of [
  [api, '55431'],
  [database, '55432'],
  [app, '3001'],
]) {
  if (url.hostname !== '127.0.0.1' || url.port !== port)
    throw new Error('Security tests require isolated local endpoints');
}
for (const [name, port, hostPort] of [
  ['supabase_db_iroha-fansite-integration', '5432/tcp', '55432'],
  ['supabase_kong_iroha-fansite-integration', '8000/tcp', '55431'],
]) {
  const container = JSON.parse(execFileSync('docker', ['inspect', name], { encoding: 'utf8' }))[0];
  assert.equal(container.Config.Labels?.['com.supabase.cli.project'], 'iroha-fansite-integration');
  assert.ok(container.State.Running);
  assert.ok(container.NetworkSettings.Ports?.[port]?.some((binding) => binding.HostPort === hostPort));
}
const sessions = JSON.parse(process.env.TEST_SESSIONS);
const ids = JSON.parse(process.env.TEST_FIXTURE_IDS);
const anonKey = process.env.TEST_SUPABASE_ANON_KEY;
const prisma = new PrismaClient({ datasources: { db: { url: database.href } } });
const authOptions = { persistSession: false, autoRefreshToken: false };
const service = createClient(api.href, process.env.TEST_SERVICE_ROLE_KEY, { auth: authOptions });
const anon = createClient(api.href, anonKey, { auth: authOptions });
function client(session) {
  return createClient(api.href, anonKey, {
    auth: authOptions,
    global: { headers: { Authorization: `Bearer ${session.access_token}` } },
  });
}
const ordinary = client(sessions.user);
const other = client(sessions.other);
const admin = client(sessions.admin);
const activityIds = [ids.activityAdmin, ids.activityAnon, ids.activityUser, ids.activityRls];
const referencePath = `${ids.storagePrefix}/reference.webp`;
const fixtureImage = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="green"/></svg>',
);
const referenceImage = await sharp({
  create: { width: 2, height: 2, channels: 3, background: '#008000' },
})
  .webp()
  .toBuffer();
let actionIds;
let adminCreateWorked = false;
let adminDeleteWorked = false;

it('DB に登録されなかった画像もテスト管理者が所有するものだけ後片付けできる', async () => {
  const orphanPath = `${nanoid()}.webp`;
  const unrelatedPath = `${nanoid()}.webp`;
  const bucket = service.storage.from('activity-thumbnail');
  try {
    const orphan = await admin.storage.from('activity-thumbnail').upload(orphanPath, referenceImage, {
      contentType: 'image/webp',
    });
    assert.ifError(orphan.error);
    const unrelated = await bucket.upload(unrelatedPath, referenceImage, { contentType: 'image/webp' });
    assert.ifError(unrelated.error);
    assert.equal(await prisma.activity.count({ where: { thumbnailURL: { contains: orphanPath } } }), 0);

    const objects = await findActionUploads(prisma, sessions.admin.user.id);
    assert.ok(objects.includes(orphanPath));
    assert.ok(!objects.includes(unrelatedPath));
    const removed = await bucket.remove(objects.filter((name) => name === orphanPath));
    assert.ifError(removed.error);
    assert.ok((await bucket.download(orphanPath)).error);
    assert.ifError((await bucket.download(unrelatedPath)).error);
  } finally {
    const result = await bucket.remove([orphanPath, unrelatedPath]);
    assert.ifError(result.error);
  }
});

function sessionCookie(session) {
  const value = JSON.stringify([session.access_token, session.refresh_token, null, null, null]);
  return `sb-127-auth-token=${encodeURIComponent(value)}`;
}
async function callAction(id, args, session) {
  const headers = { 'next-action': id, origin: app.origin };
  if (session) headers.cookie = sessionCookie(session);
  let body;
  if (args instanceof FormData) body = args;
  else {
    headers['content-type'] = 'text/plain;charset=UTF-8';
    body = JSON.stringify(args);
  }
  return fetch(new URL('/adminv2/activity', app), { method: 'POST', headers, body, redirect: 'manual' });
}
function createForm() {
  // Next 16 encodes nested FormData fields with the React Flight prefix _<part>_.
  const body = new FormData();
  for (const [key, value] of Object.entries({
    status: 'ACTIVE',
    type: 'EVENT',
    title: ids.actionTitle,
    detailURL: 'https://example.test/',
    isShowTime: 'false',
    startAt: '2024-01-01',
    endAt: '',
    endNote: '',
  }))
    body.set(`_1_${key}`, value);
  body.set('_1_thumbnail', new Blob([fixtureImage], { type: 'image/svg+xml' }), 'fixture.svg');
  body.set('0', JSON.stringify([{ message: null }, '$K1']));
  return body;
}
async function verifySessions(...roles) {
  for (const role of roles) {
    const session = sessions[role];
    const result = await anon.auth.getUser(session.access_token);
    assert.ifError(result.error);
    assert.equal(result.data.user?.id, session.user.id, `Invalid ${role} test session`);
  }
}
async function restoreReference() {
  const result = await service.storage.from('activity-thumbnail').upload(referencePath, referenceImage, {
    contentType: 'image/webp',
    upsert: true,
  });
  assert.ifError(result.error);
}
async function actionObjectNames() {
  assert.equal(process.env.TEST_BUCKET_SETUP_ERROR, '', `Storage setup failed: ${process.env.TEST_BUCKET_SETUP_ERROR}`);
  const names = [];
  const directories = [''];
  const limit = 1000;
  while (directories.length) {
    const directory = directories.pop();
    for (let offset = 0; ; offset += limit) {
      const result = await service.storage.from('activity-thumbnail').list(directory, {
        limit,
        offset,
        sortBy: { column: 'name', order: 'asc' },
      });
      assert.ifError(result.error);
      for (const entry of result.data) {
        const objectPath = directory ? `${directory}/${entry.name}` : entry.name;
        if (entry.id === null) directories.push(objectPath);
        else names.push(objectPath);
      }
      assert.ok(names.length + directories.length <= 10000, 'Too many objects to safely compare the test bucket');
      if (result.data.length < limit) break;
    }
  }
  return names.sort();
}
function assertExpectedDenialOrEmpty(result) {
  if (result.error) {
    assert.ok(
      [401, 403].includes(result.status) || result.error.code === '42501',
      `Unexpected API error: ${result.error.message}`,
    );
  } else {
    assert.deepEqual(result.data, []);
  }
}
function assertMutationResponse(result) {
  if (result.error) {
    assert.ok(
      [401, 403].includes(result.status) || result.error.code === '42501',
      `Unexpected mutation error: ${result.error.message}`,
    );
  } else {
    assert.ok([200, 201, 204].includes(result.status), `Unexpected mutation status: ${result.status}`);
  }
}
function assertStorageDenied(error) {
  assert.ok(error, 'Storage operation unexpectedly succeeded');
  assert.ok(
    [401, 403].includes(Number(error.status)) || [401, 403].includes(Number(error.statusCode)),
    `Unexpected Storage error: ${error.message}`,
  );
}
async function verifyServiceUpdate(table, delegate, id, field, original, changed) {
  try {
    const updated = await service
      .from(table)
      .update({ [field]: changed })
      .eq('id', id);
    assert.ifError(updated.error);
    assert.equal(
      (await prisma[delegate].findUnique({ where: { id } }))?.[field],
      changed,
      `Service role must update ${table} fixture`,
    );
  } finally {
    await prisma[delegate].update({ where: { id }, data: { [field]: original } });
  }
}
function activityFixture(id) {
  return {
    id,
    title: 'integration-hidden-activity',
    status: 'HIDDEN',
    type: 'EVENT',
    thumbnailURL: '/test-fixtures/thumbnail.svg',
    detailURL: 'https://example.test/',
    isShowTime: false,
    startAt: new Date('2024-01-01T00:00:00Z'),
  };
}

after(async () => {
  await prisma.$disconnect();
});

it('テスト用画像を用意する前に activity-thumbnail バケットがある', () => {
  assert.equal(process.env.TEST_BUCKET_SETUP_ERROR, '', `Storage setup failed: ${process.env.TEST_BUCKET_SETUP_ERROR}`);
  assert.equal(
    process.env.TEST_BUCKET_PREEXISTING,
    'true',
    'Bucket is missing; a temporary bucket was created only for policy tests',
  );
});

describe('サーバーアクション', () => {
  before(async () => {
    await verifySessions('admin', 'user');
    await prisma.activity.createMany({
      data: activityIds.filter((id) => id !== ids.activityRls).map(activityFixture),
    });
    const response = await fetch(new URL('/adminv2/activity', app), {
      headers: { cookie: sessionCookie(sessions.admin) },
    });
    assert.equal(response.status, 200, 'Administrator must be able to load the action page');
    const manifest = JSON.parse(
      readFileSync(path.join(process.env.TEST_APP_DIR, '.next/dev/server/server-reference-manifest.json'), 'utf8'),
    );
    actionIds = Object.fromEntries(
      Object.entries(manifest.node)
        .filter(([, entry]) => entry.workers['app/adminv2/activity/page'])
        .map(([id, entry]) => [entry.exportedName, id]),
    );
    assert.ok(
      actionIds.createActivityAction && actionIds.deleteActivityAction,
      'Both action identifiers must be present',
    );
  });
  it('管理者が実際の Server Action から Activity を削除できる', async () => {
    const response = await callAction(actionIds.deleteActivityAction, [{ id: ids.activityAdmin }], sessions.admin);
    assert.equal(response.status, 200, 'Admin action should execute successfully');
    adminDeleteWorked = (await prisma.activity.findUnique({ where: { id: ids.activityAdmin } })) === null;
    assert.ok(adminDeleteWorked, 'Administrator positive control did not delete the fixture');
  });

  for (const [name, session, id] of [
    ['anonymous', undefined, ids.activityAnon],
    ['non-admin user', sessions.user, ids.activityUser],
  ]) {
    it(`${name === 'anonymous' ? '未ログインユーザー' : '一般ユーザー'}による Server Action からの Activity 削除を拒否する`, async () => {
      assert.ok(adminDeleteWorked, 'Cannot establish action authorization: the administrator delete control failed');
      const response = await callAction(actionIds.deleteActivityAction, [{ id }], session);
      assert.ok([200, 303, 401, 403, 500].includes(response.status), `Unexpected action status: ${response.status}`);
      assert.ok(await prisma.activity.findUnique({ where: { id } }), `${name} was able to delete the Activity`);
    });
  }

  it('管理者が実際の Server Action から Activity を作成できる', async () => {
    const response = await callAction(actionIds.createActivityAction, createForm(), sessions.admin);
    assert.equal(response.status, 200, 'Admin create action should execute');
    const records = await prisma.activity.findMany({ where: { title: ids.actionTitle } });
    assert.equal(
      records.length,
      1,
      'Admin action did not persist an Activity; check Storage policy and action response',
    );
    const imageUrl = new URL(records[0].thumbnailURL);
    const objectPrefix = '/storage/v1/object/public/activity-thumbnail/';
    assert.equal(imageUrl.origin, api.origin);
    assert.ok(imageUrl.pathname.startsWith(objectPrefix), 'Activity must reference the test bucket');
    const objectPath = decodeURIComponent(imageUrl.pathname.slice(objectPrefix.length));
    const image = await service.storage.from('activity-thumbnail').download(objectPath);
    assert.ifError(image.error);
    assert.ok((await image.data.arrayBuffer()).byteLength > 0, 'Created thumbnail must exist in Storage');
    adminCreateWorked = true;
  });

  for (const [name, session] of [
    ['anonymous', undefined],
    ['non-admin user', sessions.user],
  ]) {
    it(`${name === 'anonymous' ? '未ログインユーザー' : '一般ユーザー'}による Server Action からの Activity 作成を拒否する`, async () => {
      const beforeCount = await prisma.activity.count({ where: { title: ids.actionTitle } });
      const objectsBefore = await actionObjectNames();
      const response = await callAction(actionIds.createActivityAction, createForm(), session);
      assert.ok([200, 303, 401, 403, 500].includes(response.status), `Unexpected action status: ${response.status}`);
      const afterCount = await prisma.activity.count({ where: { title: ids.actionTitle } });
      assert.equal(afterCount, beforeCount, `${name} was able to create an Activity`);
      const objectsAfter = await actionObjectNames();
      assert.ok(
        JSON.stringify(objectsAfter) === JSON.stringify(objectsBefore),
        `${name} changed Storage objects through the action`,
      );
      assert.ok(adminCreateWorked, 'Cannot establish action authorization: the administrator positive control failed');
    });
  }
});

describe('PostgREST の RLS', () => {
  before(async () => {
    await verifySessions('user', 'other');
    await prisma.playlist.create({
      data: { id: ids.rlsPlaylist, ownerId: sessions.user.user.id, title: 'integration-private-playlist' },
    });
    await prisma.activity.create({ data: activityFixture(ids.activityRls) });
    await prisma.$executeRawUnsafe("NOTIFY pgrst, 'reload schema'");
    let ready = false;
    for (let i = 0; i < 20; i++) {
      const playlist = await service.from('Playlist').select('id').eq('id', ids.rlsPlaylist);
      const activity = await service.from('Activity').select('id').eq('id', ids.activityRls);
      if (
        !playlist.error &&
        playlist.data.some((item) => item.id === ids.rlsPlaylist) &&
        !activity.error &&
        activity.data.some((item) => item.id === ids.activityRls)
      ) {
        ready = true;
        break;
      }
      await delay(500);
    }
    assert.ok(ready, 'Service role must see both test records before testing RLS restrictions');
    for (const [table, delegate, id, original] of [
      ['Playlist', 'playlist', ids.rlsPlaylist, 'integration-private-playlist'],
      ['Activity', 'activity', ids.activityRls, 'integration-hidden-activity'],
    ]) {
      await verifyServiceUpdate(table, delegate, id, 'title', original, 'integration-control-updated');
    }
    await prisma.playlist.create({
      data: { id: ids.rlsPlaylistControl, ownerId: sessions.user.user.id, title: 'integration-control' },
    });
    const deleted = await service.from('Playlist').delete().eq('id', ids.rlsPlaylistControl);
    assert.ifError(deleted.error);
    assert.equal(
      await prisma.playlist.findUnique({ where: { id: ids.rlsPlaylistControl } }),
      null,
      'Service role must be able to delete a test playlist',
    );

    const control = await service
      .from('Activity')
      .insert({
        ...activityFixture(ids.activityInsertControl),
        updatedAt: new Date().toISOString(),
      })
      .select('id');
    assert.ifError(control.error);
    assert.equal(
      control.data?.[0]?.id,
      ids.activityInsertControl,
      'Service role must be able to create a valid fixture',
    );
    const removed = await service.from('Activity').delete().eq('id', ids.activityInsertControl);
    assert.ifError(removed.error);
    assert.equal(
      await prisma.activity.findUnique({ where: { id: ids.activityInsertControl } }),
      null,
      'Service role must be able to delete a test Activity',
    );
  });
  for (const [name, supabase] of [
    ['anonymous', anon],
    ['another user', other],
  ]) {
    it(`PostgREST 経由で${name === 'anonymous' ? '未ログインユーザー' : '別ユーザー'}に非公開プレイリストを見せない`, async () => {
      const result = await supabase.from('Playlist').select('id').eq('id', ids.rlsPlaylist);
      assertExpectedDenialOrEmpty(result);
    });
    it(`PostgREST 経由の${name === 'anonymous' ? '未ログインユーザー' : '別ユーザー'}による他人のプレイリスト削除を拒否する`, async () => {
      try {
        const result = await supabase.from('Playlist').delete().eq('id', ids.rlsPlaylist);
        assertMutationResponse(result);
        assert.ok(await prisma.playlist.findUnique({ where: { id: ids.rlsPlaylist } }));
      } finally {
        await prisma.playlist.upsert({
          where: { id: ids.rlsPlaylist },
          create: { id: ids.rlsPlaylist, ownerId: sessions.user.user.id, title: 'integration-private-playlist' },
          update: { title: 'integration-private-playlist' },
        });
      }
    });
    it(`PostgREST 経由の${name === 'anonymous' ? '未ログインユーザー' : '別ユーザー'}による他人のプレイリスト変更を拒否する`, async () => {
      try {
        const result = await supabase
          .from('Playlist')
          .update({ title: 'unauthorized-change' })
          .eq('id', ids.rlsPlaylist);
        assertMutationResponse(result);
        assert.equal(
          (await prisma.playlist.findUnique({ where: { id: ids.rlsPlaylist } }))?.title,
          'integration-private-playlist',
        );
      } finally {
        await prisma.playlist.update({
          where: { id: ids.rlsPlaylist },
          data: { title: 'integration-private-playlist' },
        });
      }
    });
  }

  it('PostgREST 経由で未ログインユーザーに非公開 Activity を見せない', async () => {
    const result = await anon.from('Activity').select('id').eq('id', ids.activityRls);
    assertExpectedDenialOrEmpty(result);
  });
  for (const [name, supabase, insertedId] of [
    ['anonymous', anon, ids.activityInsertAnon],
    ['non-admin user', ordinary, ids.activityInsertUser],
  ]) {
    it(`PostgREST 経由の${name === 'anonymous' ? '未ログインユーザー' : '一般ユーザー'}による Activity 登録を拒否する`, async () => {
      const result = await supabase.from('Activity').insert({
        ...activityFixture(insertedId),
        updatedAt: new Date().toISOString(),
      });
      assertMutationResponse(result);
      assert.equal(await prisma.activity.findUnique({ where: { id: insertedId } }), null);
    });
    it(`PostgREST 経由の${name === 'anonymous' ? '未ログインユーザー' : '一般ユーザー'}による Activity 削除を拒否する`, async () => {
      try {
        const result = await supabase.from('Activity').delete().eq('id', ids.activityRls);
        assertMutationResponse(result);
        assert.ok(await prisma.activity.findUnique({ where: { id: ids.activityRls } }));
      } finally {
        await prisma.activity.upsert({
          where: { id: ids.activityRls },
          create: activityFixture(ids.activityRls),
          update: { title: 'integration-hidden-activity' },
        });
      }
    });
    it(`PostgREST 経由の${name === 'anonymous' ? '未ログインユーザー' : '一般ユーザー'}による Activity 更新を拒否する`, async () => {
      try {
        const result = await supabase
          .from('Activity')
          .update({ title: 'unauthorized-change' })
          .eq('id', ids.activityRls);
        assertMutationResponse(result);
        assert.equal(
          (await prisma.activity.findUnique({ where: { id: ids.activityRls } }))?.title,
          'integration-hidden-activity',
        );
      } finally {
        await prisma.activity.update({
          where: { id: ids.activityRls },
          data: { title: 'integration-hidden-activity' },
        });
      }
    });
  }
});

describe('その他のアプリケーションテーブルの RLS', () => {
  before(async () => {
    await verifySessions('other');
    await prisma.song.create({ data: { id: ids.song, title: 'integration-song', artist: 'integration-artist' } });
    await prisma.video.create({
      data: {
        id: ids.video,
        videoId: 'integration-video',
        title: 'integration-video',
        duration: 60,
        thumbnailDefaultUrl: '/test-fixtures/thumbnail.svg',
        thumbnailMediumUrl: '/test-fixtures/thumbnail.svg',
        thumbnailHighUrl: '/test-fixtures/thumbnail.svg',
        publishedAt: new Date('2024-01-01T00:00:00Z'),
      },
    });
    await prisma.singingStream.create({
      data: { id: ids.stream, songId: ids.song, videoId: ids.video, start: 10, end: 30 },
    });
    await prisma.playlistItem.create({
      data: { id: ids.rlsPlaylistItem, playlistId: ids.rlsPlaylist, musicId: ids.stream, position: 1 },
    });
    for (const [table, delegate, id, field, original, changed] of [
      ['Song', 'song', ids.song, 'title', 'integration-song', 'integration-control-updated'],
      ['Video', 'video', ids.video, 'title', 'integration-video', 'integration-control-updated'],
      ['SingingStream', 'singingStream', ids.stream, 'start', 10, 11],
      ['PlaylistItem', 'playlistItem', ids.rlsPlaylistItem, 'position', 1, 2],
    ]) {
      const result = await service.from(table).select('id').eq('id', id);
      assert.ifError(result.error);
      assert.equal(result.data?.[0]?.id, id, `Service role must be able to read ${table} fixture`);
      await verifyServiceUpdate(table, delegate, id, field, original, changed);
    }
  });
  for (const [actor, supabase] of [
    ['anonymous', anon],
    ['another user', other],
  ]) {
    for (const [table, id] of [
      ['Song', ids.song],
      ['Video', ids.video],
      ['SingingStream', ids.stream],
    ]) {
      it(`PostgREST 経由で${actor === 'anonymous' ? '未ログインユーザー' : '別ユーザー'}が公開 ${table} を読める`, async () => {
        const result = await supabase.from(table).select('id').eq('id', id);
        assert.ifError(result.error);
        assert.equal(result.data?.[0]?.id, id);
      });
    }
    it(`${actor === 'anonymous' ? '未ログインユーザー' : '別ユーザー'}に非公開プレイリスト項目を見せない`, async () => {
      const result = await supabase.from('PlaylistItem').select('id').eq('id', ids.rlsPlaylistItem);
      assertExpectedDenialOrEmpty(result);
    });
    for (const [table, delegate, id, field, original, changed] of [
      ['Song', 'song', ids.song, 'title', 'integration-song', 'unauthorized-change'],
      ['Video', 'video', ids.video, 'title', 'integration-video', 'unauthorized-change'],
      ['SingingStream', 'singingStream', ids.stream, 'start', 10, 11],
      ['PlaylistItem', 'playlistItem', ids.rlsPlaylistItem, 'position', 1, 2],
    ]) {
      it(`PostgREST 経由の${actor === 'anonymous' ? '未ログインユーザー' : '別ユーザー'}による ${table} 更新を拒否する`, async () => {
        try {
          const result = await supabase
            .from(table)
            .update({ [field]: changed })
            .eq('id', id);
          assertMutationResponse(result);
          assert.equal((await prisma[delegate].findUnique({ where: { id } }))?.[field], original);
        } finally {
          await prisma[delegate].update({ where: { id }, data: { [field]: original } });
        }
      });
    }
  }
});

describe('Storage ポリシー', () => {
  before(async () => {
    await verifySessions('admin', 'user');
    assert.equal(
      process.env.TEST_BUCKET_SETUP_ERROR,
      '',
      `Storage setup failed: ${process.env.TEST_BUCKET_SETUP_ERROR}`,
    );
    await restoreReference();
  });
  it('Activity の公開サムネイルを未ログインユーザーに配信する', async () => {
    const url = new URL(`/storage/v1/object/public/activity-thumbnail/${referencePath}`, api);
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), referenceImage);
  });
  for (const [name, supabase] of [
    ['anonymous', anon],
    ['non-admin user', ordinary],
  ]) {
    it(`${name === 'anonymous' ? '未ログインユーザー' : '一般ユーザー'}によるサムネイルのアップロードを拒否する`, async () => {
      const file = `${ids.storagePrefix}/${name === 'anonymous' ? 'anon.webp' : 'user.webp'}`;
      const result = await supabase.storage
        .from('activity-thumbnail')
        .upload(file, referenceImage, { contentType: 'image/webp' });
      assertStorageDenied(result.error);
      const saved = await service.storage.from('activity-thumbnail').download(file);
      assert.ok(
        saved.error && String(saved.error.statusCode ?? saved.error.status) === '404',
        'Denied upload must not create an object',
      );
    });
    it(`管理者専用 SELECT ポリシーで${name === 'anonymous' ? '未ログインユーザー' : '一般ユーザー'}の一覧を空にする`, async () => {
      const result = await supabase.storage.from('activity-thumbnail').list(ids.storagePrefix);
      assert.ifError(result.error);
      assert.deepEqual(result.data, []);
    });
    it(`${name === 'anonymous' ? '未ログインユーザー' : '一般ユーザー'}による既存サムネイルの削除を拒否する`, async () => {
      try {
        const result = await supabase.storage.from('activity-thumbnail').remove([referencePath]);
        if (result.error) assertStorageDenied(result.error);
        const downloaded = await service.storage.from('activity-thumbnail').download(referencePath);
        assert.ifError(downloaded.error);
        assert.deepEqual(
          Buffer.from(await downloaded.data.arrayBuffer()),
          referenceImage,
          `${name} deleted or changed the thumbnail`,
        );
      } finally {
        await restoreReference();
      }
    });
    it(`${name === 'anonymous' ? '未ログインユーザー' : '一般ユーザー'}による既存サムネイルの上書きを拒否する`, async () => {
      try {
        const result = await supabase.storage
          .from('activity-thumbnail')
          .upload(referencePath, Buffer.from('unauthorized'), { contentType: 'image/webp', upsert: true });
        if (result.error) assertStorageDenied(result.error);
        const downloaded = await service.storage.from('activity-thumbnail').download(referencePath);
        assert.ifError(downloaded.error);
        assert.deepEqual(
          Buffer.from(await downloaded.data.arrayBuffer()),
          referenceImage,
          `${name} overwrote the thumbnail`,
        );
      } finally {
        await restoreReference();
      }
    });
  }
  it('管理者が Activity サムネイルをアップロード・一覧・上書き・削除できる', async () => {
    const file = `${ids.storagePrefix}/admin.webp`;
    const uploaded = await admin.storage
      .from('activity-thumbnail')
      .upload(file, referenceImage, { contentType: 'image/webp' });
    assert.ifError(uploaded.error);
    const stored = await service.storage.from('activity-thumbnail').download(file);
    assert.ifError(stored.error);
    assert.deepEqual(Buffer.from(await stored.data.arrayBuffer()), referenceImage);
    const listed = await admin.storage.from('activity-thumbnail').list(ids.storagePrefix);
    assert.ifError(listed.error);
    assert.ok(
      listed.data.some((entry) => entry.name === 'admin.webp'),
      'Uploaded object must appear in the list',
    );
    const replacementImage = await sharp({
      create: { width: 2, height: 2, channels: 3, background: '#0000ff' },
    })
      .webp()
      .toBuffer();
    const overwritten = await admin.storage.from('activity-thumbnail').upload(file, replacementImage, {
      contentType: 'image/webp',
      upsert: true,
    });
    assert.ifError(overwritten.error);
    const updated = await service.storage.from('activity-thumbnail').download(file);
    assert.ifError(updated.error);
    assert.deepEqual(Buffer.from(await updated.data.arrayBuffer()), replacementImage);
    const removed = await admin.storage.from('activity-thumbnail').remove([file]);
    assert.ifError(removed.error);
    const check = await service.storage.from('activity-thumbnail').download(file);
    assert.ok(check.error && String(check.error.statusCode ?? check.error.status) === '404', 'Object must be removed');
  });
  it('Activity バケットで WebP 以外の MIME タイプを拒否する', async () => {
    const file = `${ids.storagePrefix}/wrong-mime.png`;
    const uploaded = await admin.storage.from('activity-thumbnail').upload(file, referenceImage, {
      contentType: 'image/png',
    });
    assert.ok(uploaded.error, 'Bucket should reject image/png');
    const saved = await service.storage.from('activity-thumbnail').download(file);
    assert.ok(saved.error, 'Rejected MIME type must not create an object');
  });
});
