// Crunchyroll's app API (beta-api.crunchyroll.com): an anonymous token from
// the Android TV client's public credentials gives the whole catalog (browse,
// search, genres, simulcast seasons, series, seasons, episodes). Everything
// personal needs an account token, which the anonymous flow has none of.
//
// Playback is not implemented: every stream Crunchyroll serves is Widevine-DRM
// protected and needs a Premium account, and pivi's player has no DRM license
// support yet. Episodes link to crunchyroll.com instead, for the phone.
//
// The parse functions are exported so the fixture tests can check them against
// recorded responses (fixtures/), since this API is unofficial.
const BASE = 'https://beta-api.crunchyroll.com';
const SITE = 'https://www.crunchyroll.com';

// The Android TV app's public client pair (client_id:client_secret, base64),
// as shipped in every copy of the app and published by crunchy-labs/artifacts.
// Not a secret: the TV client has no user of its own.
const BASIC_AUTH = 'aXZxd2Jjd2Jwd3pqMHFncm5obGc6M19VemczeWNEMGUtTTd4bXdhdG5PblNjVnZodEluS2I=';
const DEVICE_TYPE = 'CR_ANDROID_TV';
const DEVICE_ID = 'pivi-' + Math.random().toString(36).slice(2, 12);

// The locales Crunchyroll translates titles and descriptions into.
export const API_LOCALES = [
	'en-US',
	'es-419',
	'es-ES',
	'pt-BR',
	'pt-PT',
	'fr-FR',
	'de-DE',
	'it-IT',
	'ru-RU',
	'ar-SA',
	'hi-IN',
	'id-ID',
	'ms-MY',
	'th-TH',
	'vi-VN',
	'tr-TR',
	'pl-PL'
] as const;

let locale: string = 'en-US';

/** The locale titles and descriptions come in, one of API_LOCALES. */
export function setApiLocale(value: string) {
	locale = value;
}

export class ApiError extends Error {
	constructor(
		message: string,
		readonly status?: number
	) {
		super(message);
	}
}

export function watchUrl(episodeId: string): string {
	return `${SITE}/watch/${encodeURIComponent(episodeId)}`;
}

export function seriesUrl(seriesId: string): string {
	return `${SITE}/series/${encodeURIComponent(seriesId)}`;
}

// --- types ----------------------------------------------------------------

type ImageSet = { width: number; height: number; source: string }[][];

export type Series = {
	id: string;
	title: string;
	description?: string;
	poster?: string;
	// 16:9 key art, for the dashboard and as a fallback.
	wide?: string;
	year?: number;
	rating?: string;
	seasonCount?: number;
	episodeCount?: number;
	genres?: string[];
	subbed?: boolean;
	dubbed?: boolean;
	simulcast?: boolean;
};

export type Season = {
	id: string;
	title: string;
	seasonNumber?: number;
	episodeCount?: number;
};

export type Episode = {
	id: string;
	title: string;
	description?: string;
	// What Crunchyroll numbers it as: "12", or "SP" for a special.
	number?: string;
	durationSeconds?: number;
	thumbnail?: string;
	premiumOnly?: boolean;
	airDate?: string;
};

export type Genre = { id: string; title: string };
export type SeasonTag = { id: string; title: string };
export type Page<T> = { items: T[]; total: number };

// --- parsing --------------------------------------------------------------

// The smallest variant at least `width` wide, so a TV card doesn't pull a
// 1560px poster, else the largest there is.
export function imageOf(image: ImageSet | undefined, width: number): string | undefined {
	const variants = [...(image?.[0] ?? [])].sort((a, b) => a.width - b.width);
	return (variants.find((v) => v.width >= width) ?? variants[variants.length - 1])?.source;
}

const POSTER_WIDTH = 480;
const WIDE_WIDTH = 640;

type SeriesMetadata = {
	series_launch_year?: number;
	maturity_ratings?: string[];
	season_count?: number;
	episode_count?: number;
	tenant_categories?: string[];
	is_subbed?: boolean;
	is_dubbed?: boolean;
	is_simulcast?: boolean;
};

export type SeriesRow = SeriesMetadata & {
	id: string;
	type?: string;
	title: string;
	description?: string;
	images?: { poster_tall?: ImageSet; poster_wide?: ImageSet };
	series_metadata?: SeriesMetadata;
};

function positive(value: number | undefined): number | undefined {
	return typeof value === 'number' && value > 0 ? value : undefined;
}

// Browse and search rows carry their details in `series_metadata`, the series
// endpoint at the top level.
export function parseSeries(row: SeriesRow): Series {
	const meta: SeriesMetadata = { ...row, ...row.series_metadata };
	return {
		id: row.id,
		title: row.title,
		description: row.description?.trim() || undefined,
		poster: imageOf(row.images?.poster_tall, POSTER_WIDTH),
		wide: imageOf(row.images?.poster_wide, WIDE_WIDTH),
		year: positive(meta.series_launch_year),
		rating: meta.maturity_ratings?.[0],
		seasonCount: positive(meta.season_count),
		episodeCount: positive(meta.episode_count),
		genres: meta.tenant_categories?.length ? meta.tenant_categories.slice(0, 4) : undefined,
		subbed: meta.is_subbed,
		dubbed: meta.is_dubbed,
		simulcast: meta.is_simulcast
	};
}

export type SeasonRow = {
	id: string;
	title: string;
	season_number?: number;
	season_sequence_number?: number;
	number_of_episodes?: number;
};

// In the order Crunchyroll means them to be watched.
export function parseSeasons(rows: SeasonRow[]): Season[] {
	return [...rows]
		.sort(
			(a, b) =>
				(a.season_sequence_number ?? a.season_number ?? 0) -
				(b.season_sequence_number ?? b.season_number ?? 0)
		)
		.map((row) => ({
			id: row.id,
			title: row.title,
			seasonNumber: row.season_number,
			episodeCount: positive(row.number_of_episodes)
		}));
}

export type EpisodeRow = {
	id: string;
	title: string;
	description?: string;
	episode?: string;
	episode_number?: number | null;
	sequence_number?: number;
	duration_ms?: number;
	is_premium_only?: boolean;
	episode_air_date?: string;
	images?: { thumbnail?: ImageSet };
	// Older responses nest the details here.
	episode_metadata?: Omit<EpisodeRow, 'id' | 'title' | 'images' | 'episode_metadata'> | null;
};

export function parseEpisode(row: EpisodeRow): Episode {
	const meta = { ...row.episode_metadata, ...row };
	const number = meta.episode || (meta.episode_number != null ? String(meta.episode_number) : '');
	return {
		id: row.id,
		title: row.title,
		description: row.description?.trim() || undefined,
		number: number || undefined,
		durationSeconds: meta.duration_ms ? Math.round(meta.duration_ms / 1000) : undefined,
		thumbnail: imageOf(row.images?.thumbnail, WIDE_WIDTH),
		premiumOnly: meta.is_premium_only,
		airDate: meta.episode_air_date
	};
}

export function parseEpisodes(rows: EpisodeRow[]): Episode[] {
	return [...rows]
		.sort((a, b) => (a.sequence_number ?? 0) - (b.sequence_number ?? 0))
		.map(parseEpisode);
}

// The anime season running on `date`, as Crunchyroll's seasonal tags name it.
export function currentSeasonTag(date = new Date()): string {
	const names = ['winter', 'spring', 'summer', 'fall'];
	return `${names[Math.floor(date.getUTCMonth() / 3)]}-${date.getUTCFullYear()}`;
}

// --- anonymous token ------------------------------------------------------

type TokenResponse = { access_token: string; expires_in: number };

let token: { value: string; expiresAt: number } | undefined;
let tokenRequest: Promise<string> | undefined;

async function fetchToken(): Promise<string> {
	const response = await fetch(`${BASE}/auth/v1/token`, {
		method: 'POST',
		headers: {
			authorization: `Basic ${BASIC_AUTH}`,
			'content-type': 'application/x-www-form-urlencoded'
		},
		body: new URLSearchParams({
			grant_type: 'client_id',
			device_id: DEVICE_ID,
			device_type: DEVICE_TYPE
		}),
		signal: AbortSignal.timeout(10_000)
	});
	if (!response.ok) throw new ApiError(`token: Crunchyroll answered ${response.status}`, response.status);
	const body = (await response.json()) as TokenResponse;
	token = { value: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 - 60_000 };
	return body.access_token;
}

// One token request at a time, however many calls need one.
function accessToken(): Promise<string> {
	if (token && Date.now() < token.expiresAt) return Promise.resolve(token.value);
	tokenRequest ??= fetchToken().finally(() => (tokenRequest = undefined));
	return tokenRequest;
}

// --- requests -------------------------------------------------------------

const RETRY_DELAY_MS = 800;

async function request(path: string, params: Record<string, string>): Promise<Response> {
	const query = new URLSearchParams({ locale, ...params });
	return fetch(`${BASE}${path}?${query}`, {
		headers: { authorization: `Bearer ${await accessToken()}` },
		signal: AbortSignal.timeout(15_000)
	});
}

// A rejected token (it can be revoked before it expires) gets a fresh one, and
// a server hiccup or a dropped connection one more try.
async function get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
	let response: Response;
	try {
		response = await request(path, params);
	} catch {
		await new Promise((done) => setTimeout(done, RETRY_DELAY_MS));
		response = await request(path, params);
	}
	if (response.status === 401) {
		token = undefined;
		response = await request(path, params);
	} else if (response.status >= 500) {
		await new Promise((done) => setTimeout(done, RETRY_DELAY_MS));
		response = await request(path, params);
	}
	if (response.status === 404) throw new ApiError('not found', 404);
	if (!response.ok) throw new ApiError(`Crunchyroll answered ${response.status}`, response.status);
	return (await response.json()) as T;
}

type List<T> = { total?: number; data?: T[] };

export type Sort = 'popularity' | 'newly_added' | 'alphabetical';

export async function browse(options: {
	sort: Sort;
	start?: number;
	count?: number;
	category?: string;
	seasonTag?: string;
}): Promise<Page<Series>> {
	const params: Record<string, string> = {
		sort_by: options.sort,
		n: String(options.count ?? 36),
		start: String(options.start ?? 0)
	};
	if (options.category) params.categories = options.category;
	if (options.seasonTag) params.seasonal_tag = options.seasonTag;
	const list = await get<List<SeriesRow>>('/content/v2/discover/browse', params);
	const rows = (list.data ?? []).filter((row) => !row.type || row.type === 'series');
	return { items: rows.map(parseSeries), total: list.total ?? rows.length };
}

export async function search(query: string, start = 0, count = 36): Promise<Page<Series>> {
	const result = await get<{ data?: { type: string; items?: SeriesRow[]; count?: number }[] }>(
		'/content/v2/discover/search',
		{ q: query, n: String(count), start: String(start), type: 'series' }
	);
	const bucket = result.data?.find((entry) => entry.type === 'series') ?? result.data?.[0];
	const items = (bucket?.items ?? []).map(parseSeries);
	return { items, total: bucket?.count ?? items.length };
}

export async function genres(): Promise<Genre[]> {
	const list = await get<List<{ id: string; localization?: { title?: string } }>>(
		'/content/v2/discover/categories'
	);
	return (list.data ?? []).map((row) => ({ id: row.id, title: row.localization?.title || row.id }));
}

export async function seasonTags(): Promise<SeasonTag[]> {
	const list = await get<List<{ id: string; localization?: { title?: string } }>>(
		'/content/v2/discover/seasonal_tags'
	);
	return (list.data ?? []).map((row) => ({ id: row.id, title: row.localization?.title || row.id }));
}

export async function series(id: string): Promise<Series> {
	const list = await get<List<SeriesRow>>(`/content/v2/cms/series/${encodeURIComponent(id)}`);
	const row = list.data?.[0];
	if (!row) throw new ApiError(`No series ${id}`, 404);
	return parseSeries(row);
}

export async function seasons(seriesId: string): Promise<Season[]> {
	const list = await get<List<SeasonRow>>(
		`/content/v2/cms/series/${encodeURIComponent(seriesId)}/seasons`
	);
	return parseSeasons(list.data ?? []);
}

export async function episodes(seasonId: string): Promise<Episode[]> {
	const list = await get<List<EpisodeRow>>(
		`/content/v2/cms/seasons/${encodeURIComponent(seasonId)}/episodes`
	);
	return parseEpisodes(list.data ?? []);
}
