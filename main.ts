// Entry point of the Crunchyroll app: speaks the host protocol over
// stdin/stdout (see @pivi/sdk/protocol.ts). The catalog comes from
// Crunchyroll's app API (api.ts) with an anonymous token, what the app
// remembers (recent searches, recently viewed series) from history.ts.
//
// Screens:
// - `browse`, the entry screen: a sidebar (search, Popular, New, Simulcasts,
//   Genres, Recently viewed) beside a grid, and a series page opened in place.
// - `card-0` … `card-11`: one per home card, each a series page, so a card on
//   the home screen opens its series directly. Fixed ids, since the host never
//   forgets a published screen and caps how many an app may have.
//
// Episodes can't play in pivi (Crunchyroll streams are Widevine-DRM protected,
// see api.ts), so selecting one opens it on crunchyroll.com on the phone.
import type { HomeCard } from '@pivi/sdk/dashboard';
import type { HostIcon } from '@pivi/sdk/icons';
import type { UiNode } from '@pivi/sdk/ui';
import { defineApp } from '@pivi/sdk/app';
import { pickLocale } from '@pivi/sdk/locale';
import {
	API_LOCALES,
	browse,
	currentSeasonTag,
	episodes,
	genres,
	search,
	seasons,
	seasonTags,
	series,
	seriesUrl,
	setApiLocale,
	watchUrl,
	type Episode,
	type Genre,
	type Page,
	type Season,
	type Series
} from './api';
import {
	clearSearches,
	clearViewed,
	loadHistory,
	recentlyViewed,
	recentSearches,
	rememberSearch,
	rememberViewed
} from './history';
import { messagesFor, type Messages } from './i18n';

const BROWSE_SCREEN = 'browse';
const SLOT_PREFIX = 'card-';
const DASHBOARD_CARDS = 12;
const DASHBOARD_RECENT = 4;
const PAGE_SIZE = 36;
// A screen list holds at most 1,000 entries (MAX_LIST_ITEMS), skeletons included.
const MAX_GRID_ITEMS = 960;
const SKELETONS = 6;
const SIDEBAR_WIDTH = '15rem';
const POSTER_WIDTH = '14rem';
const TYPING_DELAY_MS = 350;
const SUGGESTIONS = 8;
// The home screen asks for fresh cards every time it opens; the simulcast
// list doesn't change that fast.
const DASHBOARD_TTL_MS = 30 * 60_000;

type SectionId = 'popular' | 'new' | 'simulcast' | 'genres' | 'recent' | 'search';

const NAV: { id: SectionId; label: (t: Messages) => string; icon: HostIcon }[] = [
	{ id: 'popular', label: (t) => t.popular, icon: 'flame' },
	{ id: 'new', label: (t) => t.new, icon: 'sparkles' },
	{ id: 'simulcast', label: (t) => t.simulcast, icon: 'calendar' },
	{ id: 'genres', label: (t) => t.genres, icon: 'tag' },
	{ id: 'recent', label: (t) => t.recent, icon: 'history' },
	{ id: 'search', label: (t) => t.search, icon: 'search' }
];

function log(level: 'warn' | 'error', message: string) {
	console.error(`[${level}] ${message}`);
}

function errorText(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

// --- state ---------------------------------------------------------------

let t: Messages = messagesFor('en');
// Bumped when the locale changes: answers to requests from before are dropped.
let generation = 0;

/** A list of series that loads page by page. */
type Feed = {
	items: Series[];
	total: number;
	loaded: boolean;
	loading: boolean;
	failed: boolean;
	fetchedAt: number;
};

const feeds = new Map<string, Feed>();

let section: SectionId = 'popular';
let genreList: Genre[] | undefined;
let genresFailed = false;
let genre: string | undefined;
let query: string | undefined;
let suggestions: string[] = [];
let simulcastTitle: string | undefined;

/** A series page, on the browse screen or on a home card's screen. */
type SeriesPage = {
	id: string;
	// What the card that opened it knew, shown until the details arrive.
	seed?: Series;
	detail?: Series;
	seasons?: Season[];
	seasonId?: string;
	episodes: Map<string, Episode[]>;
	loadingSeasons: Set<string>;
	failedSeasons: Set<string>;
	loading: boolean;
	failed: boolean;
};

let openSeries: SeriesPage | undefined;
const slots: (SeriesPage | undefined)[] = [];

function newPage(id: string, seed?: Series): SeriesPage {
	return {
		id,
		seed,
		episodes: new Map(),
		loadingSeasons: new Set(),
		failedSeasons: new Set(),
		loading: false,
		failed: false
	};
}

// --- feeds ---------------------------------------------------------------

function fetcherFor(key: string): ((start: number) => Promise<Page<Series>>) | undefined {
	const count = PAGE_SIZE;
	if (key === 'popular') return (start) => browse({ sort: 'popularity', start, count });
	if (key === 'new') return (start) => browse({ sort: 'newly_added', start, count });
	if (key === 'simulcast') {
		return (start) =>
			browse({ sort: 'popularity', seasonTag: currentSeasonTag(), start, count });
	}
	if (key.startsWith('genre:')) {
		const category = key.slice('genre:'.length);
		return (start) => browse({ sort: 'popularity', category, start, count });
	}
	if (key.startsWith('search:')) {
		const text = key.slice('search:'.length);
		return (start) => search(text, start, count);
	}
	return undefined;
}

function hasMore(feed: Feed): boolean {
	return (
		feed.loaded &&
		!feed.failed &&
		feed.items.length < feed.total &&
		feed.items.length < MAX_GRID_ITEMS
	);
}

/**
 * Loads a feed's first page (or the next with `more`). A loaded feed is kept,
 * `force` replaces it with a fresh first page.
 */
async function loadFeed(key: string, options: { more?: boolean; force?: boolean } = {}) {
	const fetcher = fetcherFor(key);
	if (!fetcher) return;
	let feed = feeds.get(key);
	if (feed?.loading) return;
	if (feed?.loaded && !options.more && !options.force && !feed.failed) return;
	if (options.more && feed && !hasMore(feed)) return;
	if (!feed) {
		feed = { items: [], total: 0, loaded: false, loading: false, failed: false, fetchedAt: 0 };
		feeds.set(key, feed);
	}
	const current = feed;
	const gen = generation;
	current.loading = true;
	current.failed = false;
	publishBrowse();
	try {
		const page = await fetcher(options.more ? current.items.length : 0);
		if (gen !== generation) return;
		if (options.more) {
			const seen = new Set(current.items.map((item) => item.id));
			current.items.push(...page.items.filter((item) => !seen.has(item.id)));
			// A page of only repeats would otherwise ask for the same page forever.
			current.total = page.items.length ? page.total : current.items.length;
		} else {
			current.items = page.items;
			current.total = page.total;
		}
		current.loaded = true;
		current.fetchedAt = Date.now();
	} catch (err) {
		if (gen !== generation) return;
		current.failed = true;
		log('error', `${key} failed: ${errorText(err)}`);
	} finally {
		current.loading = false;
	}
	publishBrowse();
	if (key === 'simulcast' || key === 'popular') publishDashboard();
}

function sectionFeedKey(): string | undefined {
	if (section === 'genres') return genre ? `genre:${genre}` : undefined;
	if (section === 'search') return query ? `search:${query}` : undefined;
	if (section === 'recent') return undefined;
	return section;
}

async function loadGenres() {
	if (genreList || genresFailed) return;
	const gen = generation;
	try {
		const list = await genres();
		if (gen !== generation) return;
		genreList = list;
		genre ??= list[0]?.id;
	} catch (err) {
		if (gen !== generation) return;
		genresFailed = true;
		log('error', `genres failed: ${errorText(err)}`);
	}
	publishBrowse();
	if (genre) void loadFeed(`genre:${genre}`);
}

async function loadSimulcastTitle() {
	const gen = generation;
	try {
		const tag = currentSeasonTag();
		const title = (await seasonTags()).find((entry) => entry.id === tag)?.title;
		if (gen !== generation || !title) return;
		simulcastTitle = title;
		publishBrowse();
	} catch (err) {
		log('warn', `seasonal tags failed: ${errorText(err)}`);
	}
}

// "fall-2026" as "Fall 2026" until Crunchyroll's own name for it arrives.
function seasonLabel(): string {
	if (simulcastTitle) return simulcastTitle;
	const [name = '', year = ''] = currentSeasonTag().split('-');
	return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${year}`;
}

// --- series pages ----------------------------------------------------------

function pageScreens(page: SeriesPage): string[] {
	const ids: string[] = [];
	if (page === openSeries) ids.push(BROWSE_SCREEN);
	slots.forEach((slot, i) => {
		if (slot === page) ids.push(`${SLOT_PREFIX}${i}`);
	});
	return ids;
}

function publishPage(page: SeriesPage) {
	for (const id of pageScreens(page)) {
		if (id === BROWSE_SCREEN) publishBrowse();
		else publishSlot(Number(id.slice(SLOT_PREFIX.length)));
	}
}

function pageSeries(page: SeriesPage): Series | undefined {
	return page.detail ?? page.seed;
}

function remember(page: SeriesPage) {
	const known = pageSeries(page);
	if (!known) return;
	rememberViewed({
		id: known.id,
		title: known.title,
		poster: known.poster,
		wide: known.wide,
		year: known.year,
		seasonCount: known.seasonCount
	});
}

// The series, its seasons and the episodes of the first season. Idempotent:
// a home card's screen asks for it every few seconds while it shows skeletons.
async function loadPage(page: SeriesPage) {
	if (page.loading || page.seasons) return;
	const gen = generation;
	page.loading = true;
	page.failed = false;
	publishPage(page);
	try {
		const [detail, seasonList] = await Promise.all([
			series(page.id).catch((err) => {
				log('warn', `series ${page.id} failed: ${errorText(err)}`);
				return undefined;
			}),
			seasons(page.id)
		]);
		if (gen !== generation) return;
		// Crunchyroll answers an unknown series with an empty season list.
		if (!detail && seasonList.length === 0) throw new Error('not found');
		page.detail = detail;
		page.seasons = seasonList;
		// A running simulcast is watched at its newest season, anything else
		// from the start.
		const simulcast =
			detail?.simulcast ||
			page.seed?.simulcast ||
			feeds.get('simulcast')?.items.some((item) => item.id === page.id);
		page.seasonId ??= (simulcast ? seasonList[seasonList.length - 1] : seasonList[0])?.id;
		remember(page);
	} catch (err) {
		if (gen !== generation) return;
		page.failed = true;
		log('error', `seasons of ${page.id} failed: ${errorText(err)}`);
	} finally {
		page.loading = false;
	}
	publishPage(page);
	if (page.seasonId) void loadSeason(page, page.seasonId);
}

async function loadSeason(page: SeriesPage, seasonId: string) {
	if (page.episodes.has(seasonId) || page.loadingSeasons.has(seasonId)) return;
	const gen = generation;
	page.loadingSeasons.add(seasonId);
	page.failedSeasons.delete(seasonId);
	publishPage(page);
	try {
		const list = await episodes(seasonId);
		if (gen !== generation) return;
		page.episodes.set(seasonId, list);
	} catch (err) {
		if (gen !== generation) return;
		page.failedSeasons.add(seasonId);
		log('warn', `episodes of ${seasonId} failed: ${errorText(err)}`);
	} finally {
		page.loadingSeasons.delete(seasonId);
	}
	publishPage(page);
}

function selectSeason(page: SeriesPage, seasonId: string) {
	if (!page.seasons?.some((season) => season.id === seasonId)) return;
	page.seasonId = seasonId;
	publishPage(page);
	void loadSeason(page, seasonId);
}

function retryPage(page: SeriesPage) {
	if (!page.seasons) return void loadPage(page);
	if (page.seasonId) {
		page.failedSeasons.delete(page.seasonId);
		void loadSeason(page, page.seasonId);
	}
}

// --- rendering: pieces -----------------------------------------------------

function statusMessage(text: string, retry?: string): UiNode {
	return {
		type: 'container',
		direction: 'column',
		center: true,
		children: [
			{ type: 'text', value: text, variant: 'headline' },
			...(retry
				? [{ type: 'button', label: t.tryAgain, icon: 'refresh', size: 'lg', onSelect: retry } as UiNode]
				: [])
		]
	};
}

function skeletons(shape: 'video' | 'poster', count = SKELETONS): UiNode[] {
	return Array.from({ length: count }, (): UiNode => ({ type: 'skeleton', shape }));
}

function seriesMeta(item: Series): string {
	const parts: string[] = [];
	if (item.year) parts.push(String(item.year));
	if (item.seasonCount) parts.push(t.seasonCount(item.seasonCount));
	else if (item.episodeCount) parts.push(t.episodeCount(item.episodeCount));
	return parts.join(' · ') || t.anime;
}

function seriesCard(item: Series): UiNode {
	return {
		type: 'mediaCard',
		title: item.title,
		meta: seriesMeta(item),
		image: item.poster ?? item.wide ?? '',
		...(item.wide && item.poster ? { fallbackImage: item.wide } : {}),
		shape: 'poster',
		...(item.simulcast ? { badge: t.simulcast } : {}),
		onSelect: `series:${item.id}`
	};
}

function feedView(key: string, title: string, empty = t.nothingHere): UiNode {
	const feed = feeds.get(key);
	if (!feed || (!feed.loaded && !feed.failed)) {
		return { type: 'container', direction: 'row', wrap: true, title, children: skeletons('poster', 12) };
	}
	if (!feed.loaded) return statusMessage(t.loadFailed, 'retry');
	if (feed.items.length === 0) return statusMessage(empty);
	const more = hasMore(feed);
	const grid: UiNode = {
		type: 'container',
		direction: 'row',
		wrap: true,
		title,
		...(more ? { onReachEnd: 'more' } : {}),
		children: [...feed.items.map(seriesCard), ...(more ? skeletons('poster') : [])]
	};
	if (!feed.failed) return grid;
	// The next page failed: keep what's there and offer it again.
	return {
		type: 'container',
		direction: 'column',
		children: [grid, statusMessage(t.loadFailed, 'more')]
	};
}

function genresView(): UiNode {
	if (genresFailed) return statusMessage(t.loadFailed, 'retry');
	if (!genreList) return { type: 'spinner' };
	const picker: UiNode = {
		type: 'container',
		direction: 'row',
		wrap: true,
		children: genreList.map(
			(entry): UiNode => ({
				type: 'button',
				label: entry.title,
				variant: entry.id === genre ? 'solid' : 'soft',
				size: 'md',
				onSelect: `genre:${entry.id}`
			})
		)
	};
	const current = genreList.find((entry) => entry.id === genre);
	return {
		type: 'container',
		direction: 'column',
		children: [picker, ...(current ? [feedView(`genre:${current.id}`, current.title)] : [])]
	};
}

function recentView(): UiNode {
	const viewed = recentlyViewed();
	if (viewed.length === 0) return statusMessage(t.nothingViewed);
	return {
		type: 'container',
		direction: 'column',
		children: [
			{
				type: 'container',
				direction: 'row',
				wrap: true,
				title: t.recent,
				children: viewed.map((entry) =>
					seriesCard({ ...entry })
				)
			},
			{
				type: 'container',
				direction: 'row',
				children: [
					{ type: 'button', label: t.clear, icon: 'x', variant: 'soft', size: 'md', onSelect: 'clearViewed' }
				]
			}
		]
	};
}

function searchView(): UiNode {
	if (query) return feedView(`search:${query}`, t.resultsFor(query), t.noResults(query));
	const recent = recentSearches();
	if (recent.length === 0) return statusMessage(t.typeToSearch);
	return {
		type: 'container',
		direction: 'column',
		children: [
			{
				type: 'container',
				direction: 'row',
				wrap: true,
				title: t.recentSearches,
				children: recent.map(
					(text, i): UiNode => ({
						type: 'button',
						label: text,
						icon: 'history',
						variant: 'soft',
						size: 'md',
						onSelect: `recentSearch:${i}`
					})
				)
			},
			{
				type: 'container',
				direction: 'row',
				children: [
					{ type: 'button', label: t.clear, icon: 'x', variant: 'soft', size: 'md', onSelect: 'clearSearches' }
				]
			}
		]
	};
}

function sectionView(): UiNode {
	switch (section) {
		case 'popular':
			return feedView('popular', t.popularTitle);
		case 'new':
			return feedView('new', t.newTitle);
		case 'simulcast':
			return feedView('simulcast', t.simulcastTitle(seasonLabel()));
		case 'genres':
			return genresView();
		case 'recent':
			return recentView();
		case 'search':
			return searchView();
	}
}

// --- rendering: series page ------------------------------------------------

function durationLabel(seconds: number | undefined): string | undefined {
	if (!seconds) return undefined;
	return t.minutes(Math.max(1, Math.round(seconds / 60)));
}

// An episode opens on crunchyroll.com on the phone: pivi can't play it.
function episodeCard(episode: Episode): UiNode {
	const meta = [episode.number ? t.episode(episode.number) : undefined, durationLabel(episode.durationSeconds)]
		.filter(Boolean)
		.join(' · ');
	return {
		type: 'mediaCard',
		title: episode.title || (episode.number ? t.episode(episode.number) : ''),
		meta,
		image: episode.thumbnail ?? '',
		shape: 'video',
		...(episode.premiumOnly !== undefined
			? { badge: episode.premiumOnly ? t.premium : t.free }
			: {}),
		action: { type: 'openOnPhone', url: watchUrl(episode.id) }
	};
}

function audioLabel(item: Series): string | undefined {
	if (item.subbed && item.dubbed) return t.subDub;
	if (item.dubbed) return t.dub;
	if (item.subbed) return t.sub;
	return undefined;
}

function seriesHeader(page: SeriesPage): UiNode[] {
	const known = pageSeries(page);
	if (!known) return [];
	const facts = [
		known.year ? String(known.year) : undefined,
		known.rating,
		known.seasonCount ? t.seasonCount(known.seasonCount) : undefined,
		known.episodeCount ? t.episodeCount(known.episodeCount) : undefined,
		audioLabel(known)
	].filter(Boolean);
	const about: UiNode[] = [{ type: 'text', value: known.title, variant: 'display', lines: 2 }];
	if (facts.length) about.push({ type: 'text', value: facts.join(' · '), variant: 'subtitle' });
	if (known.genres?.length) about.push({ type: 'text', value: known.genres.join(', '), variant: 'body' });
	if (known.description) about.push({ type: 'text', value: known.description, variant: 'body', lines: 5 });
	about.push({ type: 'text', value: t.playbackNote, variant: 'body', lines: 2 });
	about.push({
		type: 'container',
		direction: 'row',
		children: [
			{
				type: 'button',
				label: t.openOnPhone,
				icon: 'smartphone',
				variant: 'soft',
				size: 'md',
				action: { type: 'openOnPhone', url: seriesUrl(known.id) }
			}
		]
	});
	return [
		{
			type: 'container',
			direction: 'row',
			alignStart: true,
			children: [
				...(known.poster
					? [{ type: 'image', src: known.poster, aspect: 'poster', width: POSTER_WIDTH } as UiNode]
					: []),
				{ type: 'container', direction: 'column', grow: true, children: about }
			]
		}
	];
}

function seasonPicker(page: SeriesPage): UiNode[] {
	if (!page.seasons || page.seasons.length < 2) return [];
	return [
		{
			type: 'container',
			direction: 'row',
			wrap: true,
			title: t.seasons,
			children: page.seasons.map(
				(season): UiNode => ({
					type: 'button',
					label: season.title,
					variant: season.id === page.seasonId ? 'solid' : 'soft',
					size: 'md',
					onSelect: `season:${season.id}`
				})
			)
		}
	];
}

function episodeList(page: SeriesPage): UiNode {
	// Skeletons until the seasons arrive. On a home card's screen they are
	// also what starts the loading: nothing else tells the app it opened.
	if (!page.seasons) {
		if (page.failed) return statusMessage(t.seriesFailed, 'retry');
		return {
			type: 'container',
			direction: 'row',
			wrap: true,
			title: t.episodes,
			onReachEnd: 'load',
			children: skeletons('video')
		};
	}
	const season = page.seasons.find((entry) => entry.id === page.seasonId);
	if (!season) return statusMessage(t.noEpisodes);
	const list = page.episodes.get(season.id);
	const title = page.seasons.length > 1 ? season.title : t.episodes;
	if (!list) {
		if (page.failedSeasons.has(season.id)) return statusMessage(t.loadFailed, 'retry');
		return { type: 'container', direction: 'row', wrap: true, title, children: skeletons('video') };
	}
	if (list.length === 0) return statusMessage(t.noEpisodes);
	return {
		type: 'container',
		direction: 'row',
		wrap: true,
		title,
		children: list.slice(0, MAX_GRID_ITEMS).map(episodeCard)
	};
}

function seriesView(page: SeriesPage, back?: string): UiNode {
	return {
		type: 'container',
		direction: 'column',
		children: [
			...(back
				? [
						{
							type: 'container',
							direction: 'row',
							children: [
								{ type: 'button', label: back, icon: 'arrow-left', variant: 'soft', size: 'md', onSelect: 'back' }
							]
						} as UiNode
					]
				: []),
			...seriesHeader(page),
			...seasonPicker(page),
			episodeList(page)
		]
	};
}

// --- rendering: screens ------------------------------------------------------

function sidebar(): UiNode {
	return {
		type: 'container',
		direction: 'column',
		width: SIDEBAR_WIDTH,
		sticky: true,
		children: [
			{
				type: 'textInput',
				label: t.search,
				placeholder: t.searchPlaceholder,
				search: true,
				onInput: 'typing',
				onSubmit: 'search',
				...(suggestions.length ? { suggestions } : {})
			},
			...NAV.map(
				(entry): UiNode => ({
					type: 'button',
					label: entry.label(t),
					variant: 'nav',
					icon: entry.icon,
					selected: entry.id === section && !openSeries,
					onSelect: `nav:${entry.id}`
				})
			)
		]
	};
}

function backLabel(): string {
	const entry = NAV.find((item) => item.id === section);
	return entry ? `${t.back}: ${entry.label(t)}` : t.back;
}

let activated = false;

function publishBrowse() {
	if (!activated) return;
	const main = openSeries ? seriesView(openSeries, backLabel()) : sectionView();
	app.publishScreen({
		screenId: BROWSE_SCREEN,
		root: {
			type: 'container',
			direction: 'row',
			alignStart: true,
			children: [sidebar(), { type: 'container', direction: 'column', grow: true, children: [main] }]
		}
	});
}

function publishSlot(index: number) {
	const page = slots[index];
	if (!activated || !page) return;
	app.publishScreen({ screenId: `${SLOT_PREFIX}${index}`, root: seriesView(page) });
}

// --- dashboard -----------------------------------------------------------------

type DashboardEntry = { series: Series; meta: string };

function dashboardEntries(): DashboardEntry[] {
	const entries: DashboardEntry[] = [];
	const seen = new Set<string>();
	const add = (item: Series, meta: string) => {
		if (seen.has(item.id) || entries.length >= DASHBOARD_CARDS) return;
		seen.add(item.id);
		entries.push({ series: item, meta });
	};
	for (const entry of recentlyViewed().slice(0, DASHBOARD_RECENT)) {
		add({ ...entry }, t.dashboardRecent);
	}
	for (const item of feeds.get('simulcast')?.items ?? []) add(item, t.dashboardSimulcast);
	for (const item of feeds.get('popular')?.items ?? []) add(item, t.dashboardMeta);
	return entries;
}

function publishDashboard() {
	if (!activated) return;
	const entries = dashboardEntries();
	if (entries.length === 0) return;
	const cards: HomeCard[] = entries.map((entry, i) => {
		const image = entry.series.wide ?? entry.series.poster ?? '';
		return {
			kind: 'suggestion',
			id: entry.series.id,
			title: entry.series.title,
			meta: entry.meta,
			image,
			...(entry.series.poster && image !== entry.series.poster
				? { fallbackImage: entry.series.poster }
				: {}),
			action: { type: 'screen', screenId: `${SLOT_PREFIX}${i}` }
		};
	});
	// Each card's screen keeps its page while it shows the same series.
	entries.forEach((entry, i) => {
		if (slots[i]?.id === entry.series.id) return;
		slots[i] = newPage(entry.series.id, entry.series);
		publishSlot(i);
	});
	app.publishDashboard({ cards });
}

function refreshDashboard() {
	const stale = (key: string) => Date.now() - (feeds.get(key)?.fetchedAt ?? 0) > DASHBOARD_TTL_MS;
	if (stale('simulcast')) void loadFeed('simulcast', { force: true });
	if (stale('popular')) void loadFeed('popular', { force: true });
	publishDashboard();
}

// --- events --------------------------------------------------------------------

let typingTimer: ReturnType<typeof setTimeout> | undefined;

function textOf(value: unknown): string {
	return typeof value === 'string' ? value.trim().slice(0, 200) : '';
}

function showSearch(text: string) {
	// Only the current search is kept, earlier ones would just pile up.
	for (const key of feeds.keys()) {
		if (key.startsWith('search:') && key !== `search:${text}`) feeds.delete(key);
	}
	query = text;
	section = 'search';
	openSeries = undefined;
	publishBrowse();
	void loadFeed(`search:${text}`).then(() => updateSuggestions(text));
}

// The keyboard's shortcuts: matching recent searches, then the titles found.
function updateSuggestions(text: string) {
	const lower = text.toLowerCase();
	const found = feeds.get(`search:${text}`)?.items.map((item) => item.title) ?? [];
	const next = [...recentSearches().filter((q) => q.toLowerCase().startsWith(lower)), ...found];
	const unique = [...new Set(next)].slice(0, SUGGESTIONS);
	if (unique.join('\n') === suggestions.join('\n')) return;
	suggestions = unique;
	publishBrowse();
}

function onTyping(value: unknown) {
	const text = textOf(value);
	clearTimeout(typingTimer);
	// Results follow the typing after a short pause, so each keystroke
	// doesn't start its own search.
	if (text.length >= 2) typingTimer = setTimeout(() => showSearch(text), TYPING_DELAY_MS);
}

function onSearch(value: unknown) {
	clearTimeout(typingTimer);
	const text = textOf(value);
	if (!text) return;
	rememberSearch(text);
	showSearch(text);
}

function onNav(target: string) {
	const entry = NAV.find((item) => item.id === target);
	if (!entry) return;
	section = entry.id;
	openSeries = undefined;
	if (section === 'search') query = undefined;
	publishBrowse();
	if (section === 'genres') void loadGenres();
	const key = sectionFeedKey();
	if (key) void loadFeed(key);
}

function findSeries(id: string): Series | undefined {
	for (const feed of feeds.values()) {
		const found = feed.items.find((item) => item.id === id);
		if (found) return found;
	}
	const viewed = recentlyViewed().find((entry) => entry.id === id);
	return viewed && { ...viewed };
}

function onOpenSeries(id: string) {
	// Opening a search result means the search found what it was for.
	if (section === 'search' && query) rememberSearch(query);
	openSeries = newPage(id, findSeries(id));
	publishBrowse();
	void loadPage(openSeries);
}

function onRetry() {
	if (openSeries) return retryPage(openSeries);
	if (section === 'genres' && (genresFailed || !genreList)) {
		genresFailed = false;
		return void loadGenres();
	}
	const key = sectionFeedKey();
	if (key) void loadFeed(key, { force: true });
}

function onMore() {
	const key = sectionFeedKey();
	const feed = key ? feeds.get(key) : undefined;
	if (!key || !feed) return;
	if (feed.failed) feed.failed = false;
	void loadFeed(key, { more: true });
}

function routeBrowseEvent(eventId: string, value: unknown) {
	switch (eventId) {
		case 'typing':
			return onTyping(value);
		case 'search':
			return onSearch(value);
		case 'back':
			openSeries = undefined;
			return publishBrowse();
		case 'retry':
			return onRetry();
		case 'more':
			return onMore();
		case 'load':
			return openSeries && void loadPage(openSeries);
		case 'clearSearches':
			clearSearches();
			suggestions = [];
			return publishBrowse();
		case 'clearViewed':
			clearViewed();
			publishBrowse();
			return publishDashboard();
	}
	const match = /^([a-zA-Z]+):(.+)$/.exec(eventId);
	if (!match) return;
	const [, kind, arg] = match as unknown as [string, string, string];
	switch (kind) {
		case 'nav':
			return onNav(arg);
		case 'series':
			return onOpenSeries(arg);
		case 'season':
			return openSeries && selectSeason(openSeries, arg);
		case 'genre':
			genre = arg;
			publishBrowse();
			return void loadFeed(`genre:${arg}`);
		case 'recentSearch': {
			const text = recentSearches()[Number(arg)];
			if (text) onSearch(text);
			return;
		}
	}
}

function routeSlotEvent(index: number, eventId: string) {
	const page = slots[index];
	if (!page) return;
	if (eventId === 'load') return void loadPage(page);
	if (eventId === 'retry') return retryPage(page);
	if (eventId.startsWith('season:')) return selectSeason(page, eventId.slice('season:'.length));
}

// --- locale ----------------------------------------------------------------------

function applyLocale(locale: string) {
	t = messagesFor(locale);
	setApiLocale(pickLocale(locale, API_LOCALES, 'en-US'));
}

// Titles and descriptions are in the old language everywhere: start over,
// keeping where the user is.
function reloadForLocale() {
	generation++;
	feeds.clear();
	genreList = undefined;
	genresFailed = false;
	simulcastTitle = undefined;
	suggestions = [];
	if (openSeries) openSeries = newPage(openSeries.id, openSeries.seed);
	slots.length = 0;
	publishBrowse();
	void loadFeed('popular');
	void loadFeed('simulcast');
	void loadSimulcastTitle();
	if (section === 'genres') void loadGenres();
	const key = sectionFeedKey();
	if (key) void loadFeed(key);
	if (openSeries) void loadPage(openSeries);
}

// --- protocol ----------------------------------------------------------------------

const app = defineApp((context) => ({
	async onActivate() {
		applyLocale(context.locale);
		await loadHistory();
		activated = true;
		publishBrowse();
		void loadSimulcastTitle();
		await Promise.all([loadFeed('popular'), loadFeed('simulcast')]);
	},

	onLocale() {
		applyLocale(context.locale);
		if (activated) reloadForLocale();
	},

	onRefreshDashboard() {
		if (activated) refreshDashboard();
	},

	onUiEvent(event) {
		if (!activated) return;
		if (event.screenId === BROWSE_SCREEN) return routeBrowseEvent(event.eventId, event.value);
		if (event.screenId.startsWith(SLOT_PREFIX)) {
			const index = Number(event.screenId.slice(SLOT_PREFIX.length));
			if (Number.isInteger(index)) routeSlotEvent(index, event.eventId);
		}
	}
}));
