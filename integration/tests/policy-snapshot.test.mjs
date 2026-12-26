import assert from 'node:assert/strict';
import { after, it } from 'node:test';
import { PrismaClient } from '@prisma/client';

const database = new URL(process.env.DATABASE_URL);
if (database.hostname !== '127.0.0.1' || database.port !== '55432') throw new Error('Isolated database required');
const prisma = new PrismaClient({ datasources: { db: { url: database.href } } });
const adminId = JSON.parse(process.env.TEST_SESSIONS).admin.user.id;
after(async () => prisma.$disconnect());

it('本番で確認したテーブルの RLS・権限・ポリシーと一致する', async () => {
  const tables = await prisma.$queryRaw`
    SELECT c.relname AS name, c.relrowsecurity AS rls,
      (SELECT bool_and(has_table_privilege('anon', c.oid, privilege))
       FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) privilege) AS anon_grants,
      (SELECT bool_and(has_table_privilege('authenticated', c.oid, privilege))
       FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) privilege) AS user_grants
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') ORDER BY c.relname`;
  assert.deepEqual(
    tables.map((t) => t.name),
    ['Activity', 'Playlist', 'PlaylistItem', 'SingingStream', 'Song', 'Video', '_prisma_migrations'],
  );
  for (const table of tables) assert.ok(table.rls && table.anon_grants && table.user_grants, table.name);
  const policies = await prisma.$queryRaw`
    SELECT tablename, cmd, roles::text AS roles, qual, with_check
    FROM pg_catalog.pg_policies WHERE schemaname = 'public' ORDER BY tablename, policyname`;
  assert.deepEqual(
    policies.map((p) => [p.tablename, p.cmd, p.roles, p.qual, p.with_check]),
    [
      ['SingingStream', 'SELECT', '{public}', 'true', null],
      ['Song', 'SELECT', '{public}', 'true', null],
      ['Video', 'SELECT', '{public}', 'true', null],
    ],
  );
});

it('本番のバケット設定とテスト用管理者 SELECT ポリシーを確認する', async () => {
  const storageTables = await prisma.$queryRaw`
    SELECT c.relname AS name, c.relrowsecurity AS rls,
      (SELECT bool_and(has_table_privilege('anon', c.oid, privilege))
       FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) privilege) AS anon_grants,
      (SELECT bool_and(has_table_privilege('authenticated', c.oid, privilege))
       FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) privilege) AS user_grants
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'storage' AND c.relname IN ('objects', 'buckets') ORDER BY c.relname`;
  assert.deepEqual(
    storageTables.map((t) => t.name),
    ['buckets', 'objects'],
  );
  for (const table of storageTables) assert.ok(table.rls && table.anon_grants && table.user_grants, table.name);
  const buckets = await prisma.$queryRaw`
    SELECT id, public, file_size_limit, allowed_mime_types FROM storage.buckets
    WHERE id IN ('activity-thumbnail', 'information-thumbnail') ORDER BY id`;
  assert.deepEqual(buckets, [
    { id: 'activity-thumbnail', public: true, file_size_limit: null, allowed_mime_types: ['image/webp'] },
    { id: 'information-thumbnail', public: true, file_size_limit: null, allowed_mime_types: ['image/*'] },
  ]);
  const policies = await prisma.$queryRaw`
    SELECT tablename, cmd, roles::text AS roles, qual, with_check
    FROM pg_catalog.pg_policies WHERE schemaname = 'storage' ORDER BY policyname`;
  assert.deepEqual(
    policies.map((p) => [p.tablename, p.cmd, p.roles]),
    [
      ['objects', 'INSERT', '{public}'],
      ['objects', 'UPDATE', '{public}'],
      ['objects', 'DELETE', '{public}'],
      ['objects', 'SELECT', '{authenticated}'],
    ],
  );
  for (const policy of policies) {
    const condition = policy.cmd === 'INSERT' ? policy.with_check : policy.qual;
    assert.ok(
      condition.includes('activity-thumbnail') && condition.includes(adminId) && condition.includes('auth.uid()'),
    );
    assert.equal(policy.cmd === 'INSERT' ? policy.qual : policy.with_check, null);
  }
});
