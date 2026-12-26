import { thumbnailUrl } from './images';

const timestamp = '2024-01-01T00:00:00.000Z';

const defaults = {
  id: 'stream-id',
  start: 10,
  end: 90,
  songId: 'song-id',
  videoId: 'video-id',
  createdAt: timestamp,
  updatedAt: timestamp,
  song: { id: 'song-id', title: 'テスト曲', artist: 'テスト歌手' },
  video: {
    id: 'video-id',
    videoId: 'youtube-video-id',
    title: 'テスト配信',
    thumbnailDefaultUrl: thumbnailUrl,
    thumbnailMediumUrl: thumbnailUrl,
    thumbnailHighUrl: thumbnailUrl,
    publishedAt: timestamp,
  },
};

type SingingStreamOverrides = Partial<Omit<typeof defaults, 'song' | 'video'>> & {
  song?: Partial<typeof defaults.song>;
  video?: Partial<typeof defaults.video>;
};

export function createSingingStream(overrides: SingingStreamOverrides = {}) {
  const songId = overrides.songId ?? overrides.song?.id ?? defaults.songId;
  const videoId = overrides.videoId ?? overrides.video?.id ?? defaults.videoId;
  return {
    ...defaults,
    ...overrides,
    songId,
    videoId,
    song: { ...defaults.song, id: songId, ...overrides.song },
    video: { ...defaults.video, id: videoId, ...overrides.video },
  };
}
