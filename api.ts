// Crunchyroll's app API (beta-api.crunchyroll.com): an anonymous token from
// the Android TV client's public credentials gives the whole catalog (browse,
// search, series, seasons, episodes). Everything personal needs an account
// token, which the anonymous flow has none of: this app browses the catalog.
//
// Playback is deliberately not implemented: every stream Crunchyroll serves
// (free episodes included) is Widevine-DRM protected, which pivi's player
// cannot decrypt. Episode cards say so instead of linking a stream.
const BASE = 'https://beta-api.crunchyroll.com';

// The Android TV app's public client pair (client_id:client_secret, base64),
// as shipped in every copy of the app and published by crunchy-labs/artifacts.
// Not a secret: the TV client has no user of its own.
const BASIC_AUTH = 'aXZxd2Jjd2Jwd3pqMHFncm5obGc6M19VemczeWNEMGUtTTd4bXdhdG5PblNjVnZodEluS2I=';
const DEVICE_TYPE = 'CR_ANDROID_TV';
const DEVICE_ID = 'pivi-' + Math.random().toString(36).slice(2, 12);
const LOCALE = 'en-US';

export class ApiError extends Error {}

type ImageSet = { width: number; height: number; source: string }[][];

export type Series = {
	id: string;
	title: string;
	description?: string;
	poster?: string;
};

export type Season = {
	id: string;
	title: string;
	seriesId: string;
	seasonNumber?: number;
};

export type Episode = {
	id: string;
	title: string;
	description?: string;
	episodeNumber?: number;
	durationSeconds?: number;
	thumbnail?: string;
	premiumOnly?: boolean;
};

type SeriesRow = {
	id: string;
	title: string;
	description?: string;
	images?: { poster_tall?: ImageSet };
};

function largest(image?: ImageSet): string | undefined {
	const variants = image?.[0] ?? [];
	return variants[variants.length - 1]?.source;
}

function toSeries(row: SeriesRow): Series {
	return {
		id: row.id,
		title: row.title,
		description: row.description,
		poster: largest(row.images?.poster_tall)
	};
}

// --- anonymous token ------------------------------------------------------

type TokenResponse = { access_token: string; expires_in: number };

let token: string | undefined;
let expiresAt = 0;
let tokenRequest: Promise<string> | undefined;

async function fetchToken(): Promise<string> {
	const response = await fetch(`${BASE}/auth/v1/token`, {
		method: 'POST',
		headers: {
			authorization: `Basic ${BASIC_AUTH}`,
			'content-type': 'application/x-www-form-urlencoded'
		},
		body: new URLSearchParams({ grant_type: 'client_id', device_id: DEVICE_ID, device_type: DEVICE_TYPE }),
		signal: AbortSignal.timeout(10_000)
	});
	if (!response.ok) throw new ApiError(`Crunchyroll answered ${response.status}`);
	const body = (await response.json()) as TokenResponse;
	expiresAt = Date.now() + body.expires_in * 1000 - 60_000;
	return body.access_token;
}

function accessToken(): Promise<string> {
	if (token && Date.now() < expiresAt) return Promise.resolve(token);
	tokenRequest ??= fetchToken().finally(() => (tokenRequest = undefined));
	tokenRequest.then((value) => (token = value)).catch(() => {});
	return tokenRequest;
}

// --- requests -------------------------------------------------------------

async function get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
	const query = new URLSearchParams({ locale: LOCALE, ...params });
	const response = await fetch(`${BASE}${path}?${query}`, {
		headers: { authorization: `Bearer ${await accessToken()}` },
		signal: AbortSignal.timeout(15_000)
	});
	if (!response.ok) throw new ApiError(`Crunchyroll answered ${response.status}`);
	return (await response.json()) as T;
}

type List<T> = { total: number; data: T[] };

export async function browseSeries(limit = 40): Promise<Series[]> {
	const list = await get<List<SeriesRow>>('/content/v2/discover/browse', { n: String(limit) });
	return (list.data ?? []).map(toSeries);
}

export async function searchSeries(query: string, limit = 40): Promise<Series[]> {
	const result = await get<{ data: { type: string; items: SeriesRow[] }[] }>(
		'/content/v2/discover/search',
		{ q: query, n: String(limit), type: 'series' }
	);
	return (result.data?.[0]?.items ?? []).map(toSeries);
}

export async function series(id: string): Promise<Series> {
	const list = await get<List<SeriesRow>>(`/content/v2/cms/series/${id}`);
	const row = list.data?.[0];
	if (!row) throw new ApiError(`No series ${id}`);
	return toSeries(row);
}

export async function seasons(seriesId: string): Promise<Season[]> {
	const list = await get<List<{ id: string; title: string; series_id: string; season_number?: number }>>(
		`/content/v2/cms/series/${seriesId}/seasons`
	);
	return (list.data ?? []).map((season) => ({
		id: season.id,
		title: season.title,
		seriesId: season.series_id ?? seriesId,
		seasonNumber: season.season_number
	}));
}

type EpisodeRow = {
	id: string;
	title: string;
	description?: string;
	episode_number?: number;
	episode_metadata?: { duration_ms?: number; is_premium_only?: boolean };
	images?: { thumbnail?: ImageSet };
};

export async function episodes(seasonId: string): Promise<Episode[]> {
	const list = await get<List<EpisodeRow>>(`/content/v2/cms/seasons/${seasonId}/episodes`);
	return (list.data ?? []).map((row) => ({
		id: row.id,
		title: row.title,
		description: row.description,
		episodeNumber: row.episode_number,
		durationSeconds: row.episode_metadata?.duration_ms
			? Math.round(row.episode_metadata.duration_ms / 1000)
			: undefined,
		thumbnail: largest(row.images?.thumbnail),
		premiumOnly: row.episode_metadata?.is_premium_only
	}));
}
