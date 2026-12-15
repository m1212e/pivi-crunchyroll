// What the app remembers per profile, in the storage volume: the last searches
// and the series opened last. Both are conveniences, so a missing or read-only
// volume just means starting empty every time.
import { readJson, storagePath, writeJson } from '@pivi/sdk/storage';

const SEARCHES_FILE = 'recent-searches.json';
const VIEWED_FILE = 'recently-viewed.json';
const SEARCH_LIMIT = 8;
const VIEWED_LIMIT = 24;

/** Just enough of a series to draw its card without asking Crunchyroll. */
export type ViewedSeries = {
	id: string;
	title: string;
	poster?: string;
	wide?: string;
	year?: number;
	seasonCount?: number;
};

let searches: string[] = [];
let viewed: ViewedSeries[] = [];

function isViewed(value: unknown): value is ViewedSeries {
	if (!value || typeof value !== 'object') return false;
	const entry = value as Record<string, unknown>;
	return (
		typeof entry.id === 'string' &&
		typeof entry.title === 'string' &&
		(entry.poster === undefined || typeof entry.poster === 'string') &&
		(entry.wide === undefined || typeof entry.wide === 'string') &&
		(entry.year === undefined || typeof entry.year === 'number') &&
		(entry.seasonCount === undefined || typeof entry.seasonCount === 'number')
	);
}

async function read(file: string): Promise<unknown> {
	try {
		return await readJson(storagePath(file));
	} catch {
		return undefined;
	}
}

async function write(file: string, value: unknown) {
	try {
		await writeJson(storagePath(file), value);
	} catch {
		// No storage permission or a read-only volume: kept for this run only.
	}
}

export async function loadHistory() {
	const [savedSearches, savedViewed] = await Promise.all([read(SEARCHES_FILE), read(VIEWED_FILE)]);
	searches = Array.isArray(savedSearches)
		? savedSearches.filter((q): q is string => typeof q === 'string').slice(0, SEARCH_LIMIT)
		: [];
	viewed = Array.isArray(savedViewed) ? savedViewed.filter(isViewed).slice(0, VIEWED_LIMIT) : [];
}

export function recentSearches(): readonly string[] {
	return searches;
}

export function rememberSearch(query: string) {
	const key = query.toLowerCase();
	searches = [query, ...searches.filter((q) => q.toLowerCase() !== key)].slice(0, SEARCH_LIMIT);
	void write(SEARCHES_FILE, searches);
}

export function clearSearches() {
	searches = [];
	void write(SEARCHES_FILE, searches);
}

export function recentlyViewed(): readonly ViewedSeries[] {
	return viewed;
}

export function rememberViewed(entry: ViewedSeries) {
	viewed = [entry, ...viewed.filter((v) => v.id !== entry.id)].slice(0, VIEWED_LIMIT);
	void write(VIEWED_FILE, viewed);
}

export function clearViewed() {
	viewed = [];
	void write(VIEWED_FILE, viewed);
}
