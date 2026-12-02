/**
 * Zero-dependency parser for TV Time GDPR export CSV files:
 * - tracking-prod-records-v2.csv (series follows + watched episodes)
 * - tracking-prod-records.csv (movie follows, to-watch, and watched history)
 * - seen_episode_latest.csv (watched episodes including specials)
 * Reference utility by https://showcal.tv/
 */

/**
 * RFC-4180 CSV parser returning array of header-keyed objects.
 * Handles quoted commas (e.g. "Love, Death & Robots"), escaped quotes, and UTF-8 BOM.
 * @param {string} text
 * @returns {Record<string, string>[]}
 */
export function parseCsvObjects(text) {
  const clean = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const nonEmpty = rows.filter((r) => r.some((cell) => cell.trim() !== ''));
  if (nonEmpty.length < 2) return [];

  const headers = nonEmpty[0].map((h) => h.trim());
  return nonEmpty.slice(1).map((cells) => {
    const obj = {};
    for (let i = 0; i < headers.length; i += 1) {
      obj[headers[i]] = (cells[i] ?? '').trim();
    }
    return obj;
  });
}

/**
 * Parses Go-formatted `map[key:val ...]` strings found in TV Time v2 exports.
 * Example: "map[ep_id:7.428568e+06 ep_no:3 s_no:1 uuid:abc watch_date:1.78e+15]"
 */
export function parseGoMap(raw) {
  const s = String(raw ?? '').trim();
  const m = s.match(/^map\[(.*)\]$/);
  if (!m) return null;
  const out = {};
  for (const token of m[1].trim().split(/\s+/)) {
    const idx = token.indexOf(':');
    if (idx <= 0) continue;
    const k = token.slice(0, idx);
    const v = token.slice(idx + 1);
    const num = Number(v);
    out[k] = Number.isFinite(num) && /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(v) ? num : v;
  }
  return out;
}

const parseBool = (v) => String(v ?? '').toLowerCase() === 'true';
const parseIntOrNull = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number.parseInt(String(v), 10);
  return Number.isFinite(n) ? n : null;
};

/**
 * Parses `tracking-prod-records-v2.csv` into normalized shows and watched episodes.
 */
export function parseTrackingV2Csv(csvText) {
  const rows = parseCsvObjects(csvText);
  const shows = [];
  const watchedEpisodes = [];
  let stats = null;

  for (const row of rows) {
    const key = row.key || '';
    if (key === 'tracking-stats') {
      stats = {
        epWatchCount: parseIntOrNull(row.ep_watch_count) ?? 0,
        movieWatchCount: parseIntOrNull(row.movie_watch_count) ?? 0,
        seriesFollowCount: parseIntOrNull(row.series_follow_count) ?? 0,
        totalSeriesRuntimeSec: parseIntOrNull(row.total_series_runtime) ?? 0,
      };
      continue;
    }

    if (key.startsWith('user-series-')) {
      const name = row.series_name || '';
      if (!name) continue;
      const lastEp = parseGoMap(row.most_recent_ep_watched);
      shows.push({
        seriesName: name,
        tvdbSeriesId: parseIntOrNull(row.s_id),
        uuid: row.uuid || null,
        isFollowed: parseBool(row.is_followed),
        isForLater: parseBool(row.is_for_later),
        isArchived: parseBool(row.is_archived),
        epWatchCount: parseIntOrNull(row.ep_watch_count) ?? 0,
        lastWatchedEpisode: lastEp
          ? {
              season: typeof lastEp.s_no === 'number' ? Math.round(lastEp.s_no) : null,
              episode: typeof lastEp.ep_no === 'number' ? Math.round(lastEp.ep_no) : null,
              episodeId: typeof lastEp.ep_id === 'number' ? Math.round(lastEp.ep_id) : null,
            }
          : null,
        updatedAt: row.updated_at || null,
      });
      continue;
    }

    if (key.startsWith('watch-episode-')) {
      const season = parseIntOrNull(row.season_number ?? row.s_no);
      const episode = parseIntOrNull(row.episode_number ?? row.ep_no);
      if (!row.series_name || season === null || episode === null) continue;
      watchedEpisodes.push({
        seriesName: row.series_name,
        tvdbSeriesId: parseIntOrNull(row.s_id),
        episodeId: parseIntOrNull(row.ep_id),
        season,
        episode,
        isSpecial: season === 0 || parseBool(row.is_special),
        watchedAt: row.updated_at || row.created_at || null,
      });
    }
  }

  return { stats, shows, watchedEpisodes };
}

/**
 * Parses `tracking-prod-records.csv` and merges movie `follow`, `towatch`, and `watch` rows by UUID.
 */
export function parseMoviesCsv(csvText) {
  const rows = parseCsvObjects(csvText);
  const byId = new Map();

  for (const row of rows) {
    if (row.entity_type !== 'movie') continue;
    const id = row.uuid || row.movie_name;
    if (!id) continue;

    const entry = byId.get(id) ?? {
      uuid: row.uuid || null,
      movieName: row.movie_name || '',
      releaseDate: row.release_date ? row.release_date.slice(0, 10) : null,
      runtimeSec: parseIntOrNull(row.runtime),
      status: 'followed',
      watched: false,
      toWatch: false,
      rewatchCount: 0,
      updatedAt: row.updated_at || null,
    };

    if (!entry.movieName && row.movie_name) entry.movieName = row.movie_name;
    if (!entry.runtimeSec && row.runtime) entry.runtimeSec = parseIntOrNull(row.runtime);
    if (row.type === 'watch') {
      entry.watched = true;
      entry.status = 'watched';
      entry.rewatchCount = Math.max(entry.rewatchCount, parseIntOrNull(row.rewatch_count) ?? 0);
    } else if (row.type === 'towatch') {
      entry.toWatch = true;
      if (!entry.watched) entry.status = 'to_watch';
    }
    if (row.updated_at && (!entry.updatedAt || row.updated_at > entry.updatedAt)) {
      entry.updatedAt = row.updated_at;
    }

    byId.set(id, entry);
  }

  return { movies: [...byId.values()] };
}

/**
 * Parses `seen_episode_latest.csv` into normalized watched episode objects.
 */
export function parseSeenEpisodesCsv(csvText) {
  const rows = parseCsvObjects(csvText);
  const episodes = [];
  for (const row of rows) {
    const season = parseIntOrNull(row.episode_season_number);
    const episode = parseIntOrNull(row.episode_number);
    if (!row.tv_show_name || season === null || episode === null) continue;
    episodes.push({
      showName: row.tv_show_name,
      season,
      episode,
      isSpecial: season === 0,
      episodeId: parseIntOrNull(row.episode_id),
      watchedAt: row.updated_at || row.created_at || null,
    });
  }
  return { episodes };
}
