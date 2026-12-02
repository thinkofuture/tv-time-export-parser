import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  parseGoMap,
  parseTrackingV2Csv,
  parseMoviesCsv,
  parseSeenEpisodesCsv,
} from './parser.mjs';

test('parseGoMap decodes scientific-notation TV Time Go map fields', () => {
  const decoded = parseGoMap('map[ep_id:7.428568e+06 ep_no:3 s_no:1 uuid:test-uuid watch_date:1.78e+15]');
  assert.equal(decoded.ep_id, 7428568);
  assert.equal(decoded.ep_no, 3);
  assert.equal(decoded.s_no, 1);
  assert.equal(decoded.uuid, 'test-uuid');
});

test('parseTrackingV2Csv extracts stats, series flags, and watched episodes', () => {
  const csv = fs.readFileSync(new URL('./samples/tracking-prod-records-v2-sample.csv', import.meta.url), 'utf8');
  const res = parseTrackingV2Csv(csv);

  assert.equal(res.stats.seriesFollowCount, 3);
  assert.equal(res.shows.length, 3);
  assert.equal(res.shows[0].seriesName, 'The Witcher');
  assert.equal(res.shows[0].isForLater, true);
  assert.deepEqual(res.shows[0].lastWatchedEpisode, { season: 1, episode: 3, episodeId: 7428568 });
  assert.equal(res.shows[1].isArchived, true);
  assert.equal(res.watchedEpisodes.length, 1);
  assert.equal(res.watchedEpisodes[0].season, 2);
  assert.equal(res.watchedEpisodes[0].episode, 8);
});

test('parseMoviesCsv merges follow, towatch, and watch rows per movie UUID', () => {
  const csv = fs.readFileSync(new URL('./samples/tracking-prod-records-sample.csv', import.meta.url), 'utf8');
  const res = parseMoviesCsv(csv);

  assert.equal(res.movies.length, 3);
  const byName = Object.fromEntries(res.movies.map((m) => [m.movieName, m]));
  assert.equal(byName['Titanic'].status, 'watched');
  assert.equal(byName['기생충'].status, 'watched');
  assert.equal(byName['Marty Supreme'].status, 'to_watch');
  assert.equal(byName['Marty Supreme'].toWatch, true);
});

test('parseSeenEpisodesCsv handles quoted commas and season 0 specials', () => {
  const csv = fs.readFileSync(new URL('./samples/seen-episode-latest-sample.csv', import.meta.url), 'utf8');
  const res = parseSeenEpisodesCsv(csv);

  assert.equal(res.episodes.length, 3);
  assert.equal(res.episodes[0].showName, 'Love, Death & Robots');
  assert.equal(res.episodes[1].showName, 'Solo Leveling');
  assert.equal(res.episodes[2].isSpecial, true);
  assert.equal(res.episodes[2].season, 0);
});
