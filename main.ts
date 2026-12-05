// Entry point of the Crunchyroll app: speaks the host protocol over
// stdin/stdout (see @pivi/sdk/protocol.ts). Browsing comes from Crunchyroll's
// app API (api.ts), which an anonymous token already covers. Nothing personal
// is kept: the app is anonymous and shows what Crunchyroll lists for everyone.
//
// Episodes are listed as information only: every stream Crunchyroll serves
// (free episodes included) is Widevine-DRM protected, which pivi's player
// cannot decrypt, so the app doesn't declare the playback feature at all.
import type { HomeCard } from '@pivi/sdk/dashboard';
import type { HostIcon } from '@pivi/sdk/icons';
import type { UiNode } from '@pivi/sdk/ui';
import { defineApp } from '@pivi/sdk/app';
import {
	browseSeries,
	episodes,
	searchSeries,
	seasons,
	series,
	type Episode,
	type Season,
	type Series
} from './api';

const SCREEN_ID = 'browse';
const SIDEBAR_WIDTH = '14rem';
const DASHBOARD_CARDS = 15;
const EMPTY_ERROR = "Couldn't load this right now.";

const SECTIONS: { id: string; label: string; icon: HostIcon }[] = [
	{ id: 'browse', label: 'Browse', icon: 'grid' },
	{ id: 'search', label: 'Search', icon: 'search' }
];

function log(level: 'warn' | 'error', message: string) {
	console.error(`[${level}] ${message}`);
}

// --- state ---------------------------------------------------------------

let section = 'browse';
let browse: Series[] | undefined;
let searchState: { query: string; results?: Series[] } | undefined;
// The open series page, `undefined` while none is open.
let openSeries: {
	id: string;
	series?: Series;
	seasonList?: Season[];
	// Episodes by season id, only kept for the open series.
	episodesBySeason: Map<string, Episode[]>;
} | undefined;
// Keys that last failed to load: 'browse', 'search' or 'series:<id>'.
const failed = new Set<string>();

// --- rendering -----------------------------------------------------------

function seriesCard(series: Series): UiNode {
	return {
		type: 'mediaCard',
		title: series.title,
		meta: 'Anime series',
		image: series.poster ?? '',
		shape: 'poster',
		onSelect: `series:${series.id}`
	};
}

function grid(cards: UiNode[], title?: string): UiNode {
	return { type: 'container', direction: 'row', wrap: true, title, children: cards };
}

function statusMessage(text: string, retry?: string): UiNode {
	return {
		type: 'container',
		direction: 'column',
		center: true,
		children: [
			{ type: 'text', value: text, variant: 'headline' },
			...(retry
				? [{ type: 'button', label: 'Try again', size: 'lg', onSelect: retry } as UiNode]
				: [])
		]
	};
}

function pending(key: string, retry: string): UiNode {
	return failed.has(key) ? statusMessage(EMPTY_ERROR, retry) : { type: 'spinner' };
}

function browseView(): UiNode {
	if (!browse) return pending('browse', 'nav:browse');
	if (browse.length === 0) return statusMessage('Nothing to browse right now.');
	return grid(browse.map(seriesCard), 'Popular on Crunchyroll');
}

function searchView(): UiNode {
	if (!searchState) return statusMessage('Type something to search.');
	const { query, results } = searchState;
	if (!results) return pending('search', 'retrySearch');
	if (results.length === 0) return statusMessage(`No results for "${query}".`);
	return grid(results.map(seriesCard), `Results for "${query}"`);
}

function backButton(label: string): UiNode {
	return {
		type: 'container',
		direction: 'row',
		children: [
			{ type: 'button', label, icon: 'arrow-left', variant: 'soft', size: 'md', onSelect: 'back' }
		]
	};
}

function durationLabel(seconds: number | undefined): string | undefined {
	if (!seconds) return undefined;
	const m = Math.round(seconds / 60);
	return `${m} min`;
}

// An episode as a card you can read, not play: Crunchyroll's streams are
// DRM protected, which pivi's player can't decrypt.
function episodeCard(episode: Episode): UiNode {
	const meta = episode.episodeNumber !== undefined ? `Episode ${episode.episodeNumber}` : undefined;
	const badge = [durationLabel(episode.durationSeconds), episode.premiumOnly ? 'Premium' : undefined]
		.filter(Boolean)
		.join(' · ');
	return {
		type: 'mediaCard',
		title: episode.title,
		meta: meta ?? '',
		image: episode.thumbnail ?? '',
		...(badge ? { badge } : {})
	};
}

// A series page: its name and description, then one shelf of episodes per
// season, in season order.
function seriesView(open: NonNullable<typeof openSeries>): UiNode {
	const shelves: UiNode[] = [];
	if (open.seasonList) {
		for (const season of open.seasonList) {
			const seasonEpisodes = open.episodesBySeason.get(season.id);
			if (seasonEpisodes?.length) {
				shelves.push({
					type: 'shelf',
					title: season.title,
					children: seasonEpisodes.map(episodeCard)
				});
			}
		}
	}
	const about: UiNode[] = [];
	if (open.series) {
		about.push({ type: 'text', value: open.series.title, variant: 'display' });
		if (open.series.description) {
			about.push({ type: 'text', value: open.series.description, variant: 'body', lines: 4 });
		}
	}
	const body: UiNode[] =
		!open.series && !open.seasonList
			? [pending(`series:${open.id}`, `series:${open.id}`)]
			: [
					...about,
					...(shelves.length
						? shelves
						: [{ type: 'text', value: 'No episodes yet.', variant: 'headline' } as UiNode])
				];
	return {
		type: 'container',
		direction: 'column',
		children: [
			backButton(section === 'search' ? 'Back to results' : 'Back to browse'),
			...body
		]
	};
}

function mainView(): UiNode {
	if (openSeries) return seriesView(openSeries);
	if (section === 'search') return searchView();
	return browseView();
}

function sidebar(): UiNode {
	return {
		type: 'container',
		direction: 'column',
		width: SIDEBAR_WIDTH,
		sticky: true,
		children: [
			{
				type: 'textInput',
				label: 'Search',
				placeholder: 'Search anime',
				search: true,
				onInput: 'typing',
				onSubmit: 'search'
			},
			...SECTIONS.map((entry): UiNode => ({
				type: 'button',
				label: entry.label,
				variant: 'nav',
				icon: entry.icon,
				selected: entry.id === section && !openSeries,
				onSelect: `nav:${entry.id}`
			}))
		]
	};
}

function publishScreen() {
	app.publishScreen({
		screenId: SCREEN_ID,
		root: {
			type: 'container',
			direction: 'row',
			alignStart: true,
			children: [sidebar(), { type: 'container', direction: 'column', grow: true, children: [mainView()] }]
		}
	});
}

function seriesToCard(series: Series): HomeCard {
	return {
		kind: 'suggestion',
		id: series.id,
		title: series.title,
		meta: 'Crunchyroll',
		image: series.poster ?? '',
		action: { type: 'screen', screenId: SCREEN_ID }
	};
}

function publishDashboard() {
	app.publishDashboard({ cards: (browse ?? []).slice(0, DASHBOARD_CARDS).map(seriesToCard) });
}

// --- loading -------------------------------------------------------------

async function load(key: string, run: () => Promise<void>) {
	failed.delete(key);
	try {
		await run();
	} catch (err) {
		failed.add(key);
		log('error', `${key} failed: ${err instanceof Error ? err.message : String(err)}`);
	}
	publishScreen();
}

function loadBrowse() {
	return load('browse', async () => {
		browse = await browseSeries();
		publishDashboard();
	});
}

async function loadDashboard() {
	if (!browse) await loadBrowse();
	else publishDashboard();
}

// The episodes of one season: kept per season id, only for the open series.
async function loadSeason(open: NonNullable<typeof openSeries>, season: Season) {
	try {
		open.episodesBySeason.set(season.id, await episodes(season.id));
	} catch (err) {
		log('warn', `episodes of ${season.id} failed: ${err instanceof Error ? err.message : String(err)}`);
	}
	if (openSeries === open) publishScreen();
}

async function onOpenSeries(id: string) {
	const current: NonNullable<typeof openSeries> = { id, episodesBySeason: new Map() };
	openSeries = current;
	failed.delete(`series:${id}`);
	publishScreen();
	try {
		const [detail, seasonList] = await Promise.all([
			series(id).catch(() => undefined),
			seasons(id)
		]);
		current.series = detail;
		current.seasonList = seasonList;
	} catch (err) {
		if (openSeries === current) failed.add(`series:${id}`);
		log('error', `series ${id} failed: ${err instanceof Error ? err.message : String(err)}`);
	}
	if (openSeries === current) {
		publishScreen();
		// The episodes are extra: a page without them beats no page at all.
		for (const season of current.seasonList ?? []) {
			void loadSeason(current, season);
		}
	}
}

// --- events --------------------------------------------------------------

let typingTimer: ReturnType<typeof setTimeout> | undefined;

function textOf(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

async function runSearch(query: string) {
	const current: NonNullable<typeof searchState> = { query };
	searchState = current;
	section = 'search';
	openSeries = undefined;
	failed.delete('search');
	publishScreen();
	try {
		current.results = await searchSeries(query);
	} catch (err) {
		if (searchState === current) failed.add('search');
		log('error', `search "${query}" failed: ${err instanceof Error ? err.message : String(err)}`);
	}
	if (searchState === current) publishScreen();
}

function onTyping(value: unknown) {
	const text = textOf(value);
	clearTimeout(typingTimer);
	// Results follow the typing after a short pause, so each keystroke
	// doesn't start its own search.
	if (text.length >= 2) typingTimer = setTimeout(() => void runSearch(text), 400);
}

function onSearch(value: unknown) {
	clearTimeout(typingTimer);
	const text = textOf(value);
	if (text) void runSearch(text);
}

function onNav(target: string) {
	section = target;
	openSeries = undefined;
	publishScreen();
	if (target === 'browse') void loadBrowse();
}

function onBack() {
	openSeries = undefined;
	publishScreen();
}

function routeUiEvent(eventId: string, value: unknown) {
	if (eventId === 'typing') return onTyping(value);
	if (eventId === 'search') return onSearch(value);
	if (eventId === 'retrySearch') return searchState && void runSearch(searchState.query);
	if (eventId === 'back') return onBack();
	const match = /^(nav|series):(.+)$/.exec(eventId);
	if (!match) return;
	const [, kind, arg] = match;
	if (kind === 'nav') onNav(arg);
	else void onOpenSeries(arg);
}

// --- protocol ------------------------------------------------------------

let activated = false;

const app = defineApp(() => ({
	onActivate() {
		activated = true;
		return loadBrowse();
	},

	// Only text depends on the locale (none of it is formatted yet), but the
	// next publish would pick it up anyway.
	onLocale() {
		if (activated) publishScreen();
	},

	// The popular list goes stale within days, reload it on refresh.
	onRefreshDashboard() {
		if (activated) void loadDashboard();
	},

	onUiEvent(event) {
		if (event.screenId === SCREEN_ID) routeUiEvent(event.eventId, event.value);
	}
}));
