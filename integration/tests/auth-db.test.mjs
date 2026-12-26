import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

import { PrismaClient } from '@prisma/client';
import { createClient } from '@supabase/supabase-js';

const apiUrl = new URL(process.env.TEST_SUPABASE_URL);
const dbUrl = new URL(process.env.DATABASE_URL);
const appUrl = new URL(process.env.TEST_APP_URL);
for (const [url, port] of [
  [apiUrl, '55431'],
  [dbUrl, '55432'],
  [appUrl, '3001'],
]) {
  if (url.hostname !== '127.0.0.1' || url.port !== port)
    throw new Error('Integration tests require local test endpoints');
}
for (const [name, containerPort, hostPort] of [
  ['supabase_db_iroha-fansite-integration', '5432/tcp', '55432'],
  ['supabase_kong_iroha-fansite-integration', '8000/tcp', '55431'],
]) {
  const container = JSON.parse(execFileSync('docker', ['inspect', name], { encoding: 'utf8' }))[0];
  assert.equal(container.Config.Labels?.['com.supabase.cli.project'], 'iroha-fansite-integration');
  assert.ok(container.State.Running);
  assert.ok(container.NetworkSettings.Ports?.[containerPort]?.some((binding) => binding.HostPort === hostPort));
}
const sessions = JSON.parse(process.env.TEST_SESSIONS);
const prisma = new PrismaClient({ datasources: { db: { url: dbUrl.href } } });
const auth = createClient(apiUrl.href, process.env.TEST_SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const ids = JSON.parse(process.env.TEST_FIXTURE_IDS);
const keyword = `integration-${randomUUID()}`;
let playlistId;

function cookie(session) {
  // auth-helpers uses the first hostname segment as its storage key.
  const value = JSON.stringify([session.access_token, session.refresh_token, null, null, null]);
  return `sb-127-auth-token=${encodeURIComponent(value)}`;
}

function request(pathname, { session, method = 'GET', body } = {}) {
  const headers = {};
  if (session) headers.cookie = cookie(session);
  if (body !== undefined) headers['content-type'] = 'application/json';
  return fetch(new URL(pathname, appUrl), {
    method,
    headers,
    redirect: 'manual',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe('ローカル Supabase の認証とデータベース結合テスト', () => {
  before(async () => {
    await prisma.song.create({ data: { id: ids.song, title: keyword, artist: 'Integration Artist' } });
    await prisma.video.create({
      data: {
        id: ids.video,
        videoId: 'integration-video',
        title: 'Integration Video',
        duration: 120,
        thumbnailDefaultUrl: '/test-fixtures/thumbnail.svg',
        thumbnailMediumUrl: '/test-fixtures/thumbnail.svg',
        thumbnailHighUrl: '/test-fixtures/thumbnail.svg',
        publishedAt: new Date('2024-01-01T00:00:00Z'),
      },
    });
    await prisma.singingStream.create({
      data: { id: ids.stream, songId: ids.song, videoId: ids.video, start: 10, end: 30 },
    });
  });
  after(async () => {
    try {
      await prisma.playlistItem.deleteMany({ where: { musicId: { in: [ids.stream, ids.streamAdmin] } } });
      await prisma.singingStream.deleteMany({ where: { id: { in: [ids.stream, ids.streamAdmin] } } });
      await prisma.song.deleteMany({ where: { id: ids.song } });
      await prisma.video.deleteMany({ where: { id: ids.video } });
    } finally {
      await prisma.$disconnect();
    }
  });

  it('ローカルユーザーを認証し、誤ったパスワードを拒否する', async () => {
    for (const session of Object.values(sessions)) {
      const { data, error } = await auth.auth.getUser(session.access_token);
      assert.ifError(error);
      assert.equal(data.user.id, session.user.id);
    }
    const { error } = await auth.auth.signInWithPassword({
      email: sessions.user.user.email,
      password: 'not-the-password',
    });
    assert.ok(error);
  });

  it('ローカル管理者だけが Activity 管理ページを開ける', async () => {
    for (const session of [undefined, sessions.user]) {
      const response = await request('/adminv2/activity', { session });
      assert.equal(response.status, 307);
      assert.equal(response.headers.get('location'), '/');
    }
    const response = await request('/adminv2/activity', { session: sessions.admin });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Activity/);
  });

  it('未ログインのアクセスを拒否し、プレイリストを書き込まない', async () => {
    const beforeCount = await prisma.playlist.count();
    const read = await request('/api/playlists');
    const write = await request('/api/playlists', { method: 'POST', body: { title: keyword } });
    assert.equal(read.status, 401);
    assert.equal(write.status, 401);
    assert.equal(await prisma.playlist.count(), beforeCount);
  });

  it('認証済みユーザーのプレイリストを保存する', async () => {
    const response = await request('/api/playlists', {
      method: 'POST',
      session: sessions.user,
      body: { title: keyword, description: 'integration' },
    });
    assert.equal(response.status, 200);
    const { data } = await response.json();
    playlistId = data.id;
    assert.ok(playlistId);
    const record = await prisma.playlist.findUnique({ where: { id: playlistId } });
    assert.equal(record?.ownerId, sessions.user.user.id);
    assert.equal(record?.title, keyword);
    const list = await request('/api/playlists', { session: sessions.user });
    assert.equal(list.status, 200);
    assert.ok((await list.json()).data.some((playlist) => playlist.id === playlistId));
  });

  it('別ユーザーによるプレイリストの閲覧・編集・削除を拒否する', async () => {
    assert.ok(playlistId);
    const endpoint = `/api/playlists/${encodeURIComponent(playlistId)}`;
    const read = await request(endpoint, { session: sessions.other });
    const edit = await request(endpoint, { session: sessions.other, method: 'PUT', body: { title: 'unexpected' } });
    const remove = await request(endpoint, { session: sessions.other, method: 'DELETE' });
    assert.equal(read.status, 404);
    assert.equal(edit.status, 404);
    assert.equal(remove.status, 404);
    assert.equal((await prisma.playlist.findUnique({ where: { id: playlistId } }))?.title, keyword);
  });

  it('所有者ではないユーザーによるプレイリスト項目の削除を拒否する', async () => {
    assert.ok(playlistId);
    const otherPlaylist = await prisma.playlist.create({
      data: { title: 'other-user-list', ownerId: sessions.other.user.id },
    });
    const ownItem = await prisma.playlistItem.create({ data: { playlistId, musicId: ids.stream, position: 1 } });
    const otherItem = await prisma.playlistItem.create({
      data: { playlistId: otherPlaylist.id, musicId: ids.stream, position: 1 },
    });
    const wrongPath = `/api/playlists/${encodeURIComponent(playlistId)}/items/${encodeURIComponent(otherItem.id)}`;
    const denied = await request(wrongPath, { session: sessions.user, method: 'DELETE' });
    assert.equal(denied.status, 404);
    assert.ok(await prisma.playlistItem.findUnique({ where: { id: otherItem.id } }));
    assert.equal((await prisma.playlistItem.findUnique({ where: { id: ownItem.id } }))?.position, 1);

    const ownPath = `/api/playlists/${encodeURIComponent(otherPlaylist.id)}/items/${encodeURIComponent(otherItem.id)}`;
    const allowed = await request(ownPath, { session: sessions.other, method: 'DELETE' });
    assert.equal(allowed.status, 200);
    assert.equal(await prisma.playlistItem.findUnique({ where: { id: otherItem.id } }), null);
  });

  it('プレイリストの所有者による削除を許可する', async () => {
    assert.ok(playlistId);
    const response = await request(`/api/playlists/${encodeURIComponent(playlistId)}`, {
      session: sessions.user,
      method: 'DELETE',
    });
    assert.equal(response.status, 200);
    assert.equal(await prisma.playlist.findUnique({ where: { id: playlistId } }), null);
  });

  it('ローカル管理者だけが歌枠を登録でき、検索結果に表示される', async () => {
    const body = { id: ids.streamAdmin, songId: ids.song, videoId: ids.video, start: 10, end: 30 };
    for (const session of [undefined, sessions.user]) {
      const response = await request('/api/singing-streams', { method: 'POST', session, body });
      assert.equal(response.status, 401);
      assert.equal(await prisma.singingStream.findUnique({ where: { id: ids.streamAdmin } }), null);
    }
    const created = await request('/api/singing-streams', { method: 'POST', session: sessions.admin, body });
    assert.equal(created.status, 200);
    assert.equal((await created.json()).data.id, ids.streamAdmin);
    const found = await request(`/api/singing-streams?keyword=${encodeURIComponent(keyword)}`);
    assert.equal(found.status, 200);
    assert.ok(
      (await found.json()).data.some((stream) => stream.id === ids.streamAdmin && stream.song.title === keyword),
    );
  });
});
