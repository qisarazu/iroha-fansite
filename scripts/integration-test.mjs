import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { PrismaClient } from '@prisma/client';
import { createClient } from '@supabase/supabase-js';

const root = process.cwd();
const projectId = 'iroha-fansite-integration';
const supabaseCli = path.join(root, 'node_modules/.bin/supabase');
const prismaCli = path.join(root, 'node_modules/.bin/prisma');
const apiPort = '55431';
const dbPort = '55432';
const appPort = 3001;
let tempDir;
let app;
let testProcess;
let interrupted = false;
let admin;
let prisma;
const users = [];
const fixtureIds = {
  song: randomUUID(),
  video: randomUUID(),
  stream: randomUUID(),
  streamAdmin: randomUUID(),
  activityAdmin: randomUUID(),
  activityAnon: randomUUID(),
  activityUser: randomUUID(),
  activityRls: randomUUID(),
  activityInsertControl: randomUUID(),
  activityInsertAnon: randomUUID(),
  activityInsertUser: randomUUID(),
  rlsPlaylist: randomUUID(),
  rlsPlaylistControl: randomUUID(),
  rlsPlaylistItem: randomUUID(),
  storagePrefix: `integration-${randomUUID()}`,
  actionTitle: `integration-action-${randomUUID()}`,
};
let createdBucket = false;
let bucketExisted = false;
let bucketReady = false;
let bucketSetupError = '';
let logs = '';

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    interrupted = true;
    process.exitCode = signal === 'SIGINT' ? 130 : 143;
    signalProcessGroup(testProcess, 'SIGTERM');
    signalProcessGroup(app, 'SIGTERM');
  });
}

function signalProcessGroup(child, signal) {
  if (!child?.pid) return;
  try {
    if (process.platform === 'win32') child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

function checkInterrupted() {
  if (interrupted) throw new Error('Integration test interrupted; cleaning up local test resources');
}

function assertContainer(name, containerPort, publishedPort) {
  const info = JSON.parse(execFileSync('docker', ['inspect', name], { encoding: 'utf8' }))[0];
  const bindings = info.NetworkSettings.Ports?.[`${containerPort}/tcp`];
  if (
    info.Config.Labels?.['com.supabase.cli.project'] !== projectId ||
    !info.State.Running ||
    !bindings?.some((item) => item.HostPort === publishedPort)
  ) {
    throw new Error(`Unexpected Docker container or port: ${name}`);
  }
}

function assertUrl(value, port, protocol, pathname) {
  const url = new URL(value);
  if (url.hostname !== '127.0.0.1' || url.port !== port || url.protocol !== protocol || url.pathname !== pathname) {
    throw new Error(`Refusing non-test endpoint on port ${port}`);
  }
}

async function assertPortFree(port) {
  await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}

function run(command, args, options = {}) {
  return execFileSync(command, args, { cwd: root, encoding: 'utf8', ...options });
}

async function createUser(role, env) {
  const email = `${role}-${randomUUID()}@example.test`;
  const password = `Local-${randomUUID()}!`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`Could not create local ${role} user: ${error?.message}`);
  users.push(data.user.id);
  const client = createClient(env.API_URL, env.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const result = await client.auth.signInWithPassword({ email, password });
  if (result.error || !result.data.session) throw new Error(`Could not sign in local ${role} user`);
  return result.data.session;
}

async function main() {
  assertContainer(`supabase_db_${projectId}`, '5432', dbPort);
  assertContainer(`supabase_kong_${projectId}`, '8000', apiPort);
  await assertPortFree(appPort);
  checkInterrupted();
  const raw = run(supabaseCli, ['status', '--workdir', 'integration', '-o', 'env'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const env = Object.fromEntries(
    raw
      .trim()
      .split('\n')
      .map((line) => {
        const index = line.indexOf('=');
        return [line.slice(0, index), JSON.parse(line.slice(index + 1))];
      }),
  );
  assertUrl(env.API_URL, apiPort, 'http:', '/');
  assertUrl(env.DB_URL, dbPort, 'postgresql:', '/postgres');
  if (!env.ANON_KEY || !env.SERVICE_ROLE_KEY) throw new Error('Missing local Supabase test keys');

  const dbEnv = { ...process.env, DATABASE_URL: env.DB_URL, DIRECT_URL: env.DB_URL };
  console.log('Applying migrations to the isolated integration database...');
  run(prismaCli, ['migrate', 'deploy'], { env: dbEnv, stdio: 'inherit' });
  prisma = new PrismaClient({ datasources: { db: { url: env.DB_URL } } });
  admin = createClient(env.API_URL, env.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const sessions = {};
  for (const role of ['admin', 'user', 'other']) {
    checkInterrupted();
    sessions[role] = await createUser(role, env);
  }
  checkInterrupted();
  const testAdminId = sessions.admin.user.id;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(testAdminId)) {
    throw new Error('Invalid local test administrator ID');
  }
  const policies = readFileSync(path.join(root, 'integration/supabase/policies.sql'), 'utf8').replaceAll(
    '__TEST_ADMIN_UUID__',
    testAdminId,
  );
  console.log('Applying production-snapshot policies to the isolated test database...');
  run(
    'docker',
    ['exec', '-i', `supabase_db_${projectId}`, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { input: policies, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  try {
    const bucket = await admin.storage.getBucket('activity-thumbnail');
    if (bucket.error && bucket.error.status !== 404 && String(bucket.error.statusCode) !== '404') {
      throw new Error(`Could not inspect local Storage bucket: ${bucket.error.message}`);
    }
    bucketExisted = !!bucket.data;
    if (!bucketExisted) {
      const result = await admin.storage.createBucket('activity-thumbnail', { public: true });
      if (result.error) throw new Error(`Could not create temporary local Storage bucket: ${result.error.message}`);
      createdBucket = true;
    }
    bucketReady = true;
  } catch (error) {
    // Report Storage setup separately; DB and deletion authorization tests can still run.
    bucketSetupError = error.message;
  }
  tempDir = mkdtempSync(path.join(tmpdir(), 'iroha-integration-'));
  // Copy only files needed to run the app; never copy developer environment files.
  for (const entry of [
    'src',
    'public',
    'assets',
    'prisma',
    'next.config.js',
    'next-env.d.ts',
    'tsconfig.json',
    'postcss.config.cjs',
    'package.json',
    'sentry.server.config.ts',
    'sentry.edge.config.ts',
  ]) {
    const source = path.join(root, entry);
    if (existsSync(source)) {
      cpSync(source, path.join(tempDir, entry), {
        recursive: true,
        filter: (file) => !path.basename(file).startsWith('.env'),
      });
    }
  }
  // Turbopack only resolves files within its project root.
  cpSync(path.join(root, 'node_modules'), path.join(tempDir, 'node_modules'), {
    recursive: true,
    mode: constants.COPYFILE_FICLONE,
  });
  const appEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    LANG: process.env.LANG,
    NODE_ENV: 'development',
    DATABASE_URL: env.DB_URL,
    DIRECT_URL: env.DB_URL,
    NEXT_PUBLIC_SUPABASE_URL: env.API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: env.ANON_KEY,
    ADMIN_UUID: sessions.admin.user.id,
    NEXT_PUBLIC_SENTRY_DSN: '',
    SENTRY_AUTH_TOKEN: '',
    SENTRY_ORG: '',
    SENTRY_PROJECT: '',
    NEXT_PUBLIC_GA_ID: '',
    YOUTUBE_API_KEY: '',
    NEXT_TELEMETRY_DISABLED: '1',
  };
  console.log('Starting isolated Next.js test server on port 3001...');
  app = spawn(
    process.execPath,
    [path.join(root, 'node_modules/next/dist/bin/next'), 'dev', '-p', String(appPort), '-H', '127.0.0.1'],
    {
      cwd: tempDir,
      env: appEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    },
  );
  app.stdout.on('data', (chunk) => {
    logs = (logs + chunk).slice(-10000);
  });
  app.stderr.on('data', (chunk) => {
    logs = (logs + chunk).slice(-10000);
  });
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    checkInterrupted();
    if (app.exitCode !== null || app.signalCode !== null)
      throw new Error(`Test server exited before it became ready.\n${logs}`);
    try {
      if (!logs.includes('Ready in')) {
        await delay(1000);
        continue;
      }
      const response = await fetch(`http://127.0.0.1:${appPort}/api/activities`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {}
    await delay(1000);
  }
  if (!ready) throw new Error(`Test server did not become ready.\n${logs}`);
  console.log('Running authentication and database integration tests...');
  const testEnv = {
    ...appEnv,
    TEST_SUPABASE_URL: env.API_URL,
    TEST_SUPABASE_ANON_KEY: env.ANON_KEY,
    TEST_SESSIONS: JSON.stringify(sessions),
    TEST_FIXTURE_IDS: JSON.stringify(fixtureIds),
    TEST_SERVICE_ROLE_KEY: env.SERVICE_ROLE_KEY,
    TEST_BUCKET_PREEXISTING: String(bucketExisted),
    TEST_BUCKET_SETUP_ERROR: bucketSetupError,
    TEST_APP_DIR: tempDir,
    TEST_APP_URL: `http://127.0.0.1:${appPort}`,
  };
  checkInterrupted();
  testProcess = spawn(
    process.execPath,
    [
      '--test',
      '--test-concurrency=1',
      'integration/tests/auth-db.test.mjs',
      'integration/tests/security.test.mjs',
      'integration/tests/policy-snapshot.test.mjs',
    ],
    {
      cwd: root,
      env: testEnv,
      stdio: 'inherit',
      detached: process.platform !== 'win32',
    },
  );
  const code = await new Promise((resolve, reject) => {
    testProcess.once('error', reject);
    testProcess.once('exit', (exitCode, signal) => resolve(signal ? 1 : exitCode));
  });
  if (code !== 0 && !interrupted) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  if (!interrupted) process.exitCode = 1;
} finally {
  if (app && app.exitCode === null && app.signalCode === null) {
    signalProcessGroup(app, 'SIGTERM');
    await Promise.race([new Promise((resolve) => app.once('exit', resolve)), delay(5000)]);
    if (app.exitCode === null && app.signalCode === null) signalProcessGroup(app, 'SIGKILL');
  }
  if (prisma) {
    let objectPaths = [];
    try {
      const actionActivities = await prisma.activity.findMany({
        where: { title: fixtureIds.actionTitle },
        select: { thumbnailURL: true },
      });
      objectPaths = actionActivities.flatMap(({ thumbnailURL }) => {
        try {
          const url = new URL(thumbnailURL);
          const prefix = '/storage/v1/object/public/activity-thumbnail/';
          const objectName = url.pathname.startsWith(prefix)
            ? decodeURIComponent(url.pathname.slice(prefix.length))
            : '';
          return url.origin === 'http://127.0.0.1:55431' && /^[A-Za-z0-9_-]{21}\.webp$/.test(objectName)
            ? [objectName]
            : [];
        } catch {
          return [];
        }
      });
    } catch (error) {
      console.error(`Could not locate Action test objects: ${error.message}`);
      process.exitCode = 1;
    }
    const names = ['reference.webp', 'anon.webp', 'user.webp', 'admin.webp', 'wrong-mime.png'].map(
      (name) => `${fixtureIds.storagePrefix}/${name}`,
    );
    if (admin && bucketReady) {
      try {
        const result = await admin.storage.from('activity-thumbnail').remove([...names, ...objectPaths]);
        if (result.error) throw result.error;
      } catch (error) {
        console.error(`Could not clean test Storage objects: ${error.message}`);
        process.exitCode = 1;
      }
    }
    for (const [label, cleanup] of [
      [
        'activities',
        () =>
          prisma.activity.deleteMany({
            where: {
              OR: [
                {
                  id: {
                    in: [
                      fixtureIds.activityAdmin,
                      fixtureIds.activityAnon,
                      fixtureIds.activityUser,
                      fixtureIds.activityRls,
                      fixtureIds.activityInsertControl,
                      fixtureIds.activityInsertAnon,
                      fixtureIds.activityInsertUser,
                    ],
                  },
                },
                { title: fixtureIds.actionTitle },
              ],
            },
          }),
      ],
      ['playlists', () => prisma.playlist.deleteMany({ where: { ownerId: { in: users } } })],
      [
        'streams',
        () => prisma.singingStream.deleteMany({ where: { id: { in: [fixtureIds.stream, fixtureIds.streamAdmin] } } }),
      ],
      ['songs', () => prisma.song.deleteMany({ where: { id: fixtureIds.song } })],
      ['videos', () => prisma.video.deleteMany({ where: { id: fixtureIds.video } })],
    ]) {
      try {
        await cleanup();
      } catch (error) {
        console.error(`Could not clean test ${label}: ${error.message}`);
        process.exitCode = 1;
      }
    }
    await prisma.$disconnect();
  }
  if (createdBucket && admin) {
    const result = await admin.storage.deleteBucket('activity-thumbnail');
    if (result.error) {
      console.error(`Could not remove temporary local Storage bucket: ${result.error.message}`);
      process.exitCode = 1;
    }
  }
  for (const id of users) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) {
      console.error(`Could not clean local test user: ${error.message}`);
      process.exitCode = 1;
    }
  }
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
}
