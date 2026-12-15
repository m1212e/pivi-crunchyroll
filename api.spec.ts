import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
	browse,
	currentSeasonTag,
	episodes,
	imageOf,
	parseEpisodes,
	parseSeasons,
	parseSeries,
	search,
	type EpisodeRow,
	type SeasonRow,
	type SeriesRow
} from './api';

// Responses recorded from the live API (trimmed), so a change to this
// unofficial API shows up here rather than as blank cards on the TV.
function fixture<T>(name: string): T {
	return JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8')) as T;
}

type List<T> = { total: number; data: T[] };

describe('parsing', () => {
	it('reads a browse row, details from series_metadata', () => {
		const [row] = fixture<List<SeriesRow>>('browse').data;
		const series = parseSeries(row!);
		expect(series.title).toBeTruthy();
		expect(series.year).toBeGreaterThan(1950);
		expect(series.seasonCount).toBeGreaterThan(0);
		expect(series.poster).toMatch(/^https:\/\/www\.crunchyroll\.com\/imgsrv\//);
		// A TV card needs nothing near the 1560px original.
		expect(series.poster).toContain('/480x720/');
	});

	it('reads the series endpoint, details at the top level', () => {
		const [row] = fixture<List<SeriesRow>>('series').data;
		const series = parseSeries(row!);
		expect(series).toMatchObject({ id: 'GRDV0019R', title: 'JUJUTSU KAISEN', year: 2020 });
		expect(series.rating).toBe('TV-14');
		expect(series.subbed).toBe(true);
	});

	it('orders seasons by their sequence', () => {
		const seasons = parseSeasons(fixture<List<SeasonRow>>('seasons').data);
		expect(seasons.length).toBeGreaterThan(1);
		expect(seasons[0]!.title).toBe('JUJUTSU KAISEN');
		const shuffled = parseSeasons([...fixture<List<SeasonRow>>('seasons').data].reverse());
		expect(shuffled.map((s) => s.id)).toEqual(seasons.map((s) => s.id));
	});

	it('reads episode durations, numbers and premium flags from the flat rows', () => {
		const [first] = parseEpisodes(fixture<List<EpisodeRow>>('episodes').data);
		expect(first).toMatchObject({ id: 'G69XGG44R', title: 'Ryomen Sukuna', number: '1' });
		expect(first!.durationSeconds).toBeGreaterThan(20 * 60);
		expect(first!.premiumOnly).toBe(true);
		expect(first!.thumbnail).toContain('/640x360/');
	});

	it('still reads the older nested episode_metadata shape', () => {
		const [episode] = parseEpisodes([
			{
				id: 'x',
				title: 'Old',
				episode_metadata: { duration_ms: 60_000, is_premium_only: false, episode_number: 3 }
			}
		]);
		expect(episode).toMatchObject({ durationSeconds: 60, premiumOnly: false, number: '3' });
	});

	it('picks the smallest image wide enough, else the largest', () => {
		const set = [
			[
				{ width: 1200, height: 1, source: 'big' },
				{ width: 120, height: 1, source: 'small' },
				{ width: 480, height: 1, source: 'mid' }
			]
		];
		expect(imageOf(set, 300)).toBe('mid');
		expect(imageOf(set, 2000)).toBe('big');
		expect(imageOf(undefined, 300)).toBeUndefined();
	});

	it('names the anime season of a date', () => {
		expect(currentSeasonTag(new Date('2026-12-15T00:00:00Z'))).toBe('fall-2026');
		expect(currentSeasonTag(new Date('2027-01-02T00:00:00Z'))).toBe('winter-2027');
		expect(currentSeasonTag(new Date('2026-04-01T00:00:00Z'))).toBe('spring-2026');
		expect(currentSeasonTag(new Date('2026-09-30T00:00:00Z'))).toBe('summer-2026');
	});
});

describe('requests', () => {
	const realFetch = globalThis.fetch;
	afterEach(() => {
		globalThis.fetch = realFetch;
	});

	function json(body: unknown, status = 200) {
		return new Response(JSON.stringify(body), {
			status,
			headers: { 'content-type': 'application/json' }
		});
	}

	// A fake Crunchyroll: tokens from /auth, the rest from `answer`.
	function fake(answer: (url: URL, call: number) => Response) {
		const urls: URL[] = [];
		let calls = 0;
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
			if (url.pathname === '/auth/v1/token') {
				return json({ access_token: `token-${Math.random()}`, expires_in: 300 });
			}
			urls.push(url);
			return answer(url, calls++);
		}) as typeof fetch;
		return urls;
	}

	it('asks for the popular order and pages with start', async () => {
		const urls = fake(() => json(fixture('browse')));
		const page = await browse({ sort: 'popularity', start: 36, count: 36 });
		expect(page.items.length).toBe(2);
		expect(page.total).toBeGreaterThan(1000);
		expect(urls[0]!.searchParams.get('sort_by')).toBe('popularity');
		expect(urls[0]!.searchParams.get('start')).toBe('36');
	});

	it('reads search results and their count', async () => {
		fake(() => json(fixture('search')));
		const page = await search('frieren');
		expect(page.items[0]!.title).toContain('Frieren');
		expect(page.total).toBeGreaterThanOrEqual(page.items.length);
	});

	it('gets a fresh token once when one is refused', async () => {
		const urls = fake((_, call) => (call === 0 ? json({}, 401) : json(fixture('episodes'))));
		const list = await episodes('G6Q9GGV46');
		expect(list.length).toBe(3);
		expect(urls.length).toBe(2);
	});

	it('tries a server error once more, then gives up', async () => {
		const urls = fake(() => json({}, 503));
		await expect(episodes('G6Q9GGV46')).rejects.toThrow('503');
		expect(urls.length).toBe(2);
	});
});
