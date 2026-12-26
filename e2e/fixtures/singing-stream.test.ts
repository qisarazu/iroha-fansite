import { expect, test } from '@playwright/test';

import { createSingingStream } from './singing-stream';

test('関連 ID の指定が曲と動画の情報にも反映される', () => {
  const stream = createSingingStream({ songId: 'song-first', videoId: 'video-first' });
  expect(stream.song.id).toBe('song-first');
  expect(stream.video.id).toBe('video-first');
});

test('曲と動画の ID を指定すると歌枠の関連 ID にも反映される', () => {
  const stream = createSingingStream({ song: { id: 'song-second' }, video: { id: 'video-second' } });
  expect(stream.songId).toBe('song-second');
  expect(stream.videoId).toBe('video-second');
});
