// The app's own text, in English and German. Titles and descriptions come from
// Crunchyroll in the user's language already (api.ts, setApiLocale).
import { pickLocale } from '@pivi/sdk/locale';

const en = {
	popular: 'Popular',
	new: 'New',
	simulcast: 'Simulcasts',
	genres: 'Genres',
	search: 'Search',
	recent: 'Recently viewed',
	searchPlaceholder: 'Search anime',
	popularTitle: 'Popular on Crunchyroll',
	newTitle: 'Newly added',
	simulcastTitle: (season: string) => `${season} simulcasts`,
	resultsFor: (query: string) => `Results for “${query}”`,
	noResults: (query: string) => `Nothing found for “${query}”.`,
	typeToSearch: 'Type to search the Crunchyroll catalog.',
	recentSearches: 'Recent searches',
	clear: 'Clear',
	nothingHere: 'Nothing here right now.',
	nothingViewed: 'Series you open show up here.',
	loadFailed: "Couldn't reach Crunchyroll.",
	seriesFailed: "Couldn't load this series.",
	tryAgain: 'Try again',
	back: 'Back',
	seasons: 'Seasons',
	episodes: 'Episodes',
	noEpisodes: 'No episodes yet.',
	openOnPhone: 'Open on phone',
	episode: (n: string) => `Episode ${n}`,
	minutes: (n: number) => `${n} min`,
	seasonCount: (n: number) => (n === 1 ? '1 season' : `${n} seasons`),
	episodeCount: (n: number) => (n === 1 ? '1 episode' : `${n} episodes`),
	premium: 'Premium',
	free: 'Free',
	subDub: 'Sub | Dub',
	sub: 'Subtitled',
	dub: 'Dubbed',
	anime: 'Anime series',
	playbackNote:
		'Crunchyroll streams are DRM protected, so pivi cannot play them yet. Select an episode to open it on your phone.',
	dashboardMeta: 'Crunchyroll',
	dashboardRecent: 'Crunchyroll · Recently viewed',
	dashboardSimulcast: 'Crunchyroll · Simulcast'
};

type Messages = typeof en;

const de: Messages = {
	popular: 'Beliebt',
	new: 'Neu',
	simulcast: 'Simulcasts',
	genres: 'Genres',
	search: 'Suche',
	recent: 'Zuletzt angesehen',
	searchPlaceholder: 'Anime suchen',
	popularTitle: 'Beliebt auf Crunchyroll',
	newTitle: 'Neu hinzugefügt',
	simulcastTitle: (season: string) => `Simulcasts ${season}`,
	resultsFor: (query: string) => `Ergebnisse für „${query}“`,
	noResults: (query: string) => `Nichts gefunden für „${query}“.`,
	typeToSearch: 'Tippe, um den Crunchyroll-Katalog zu durchsuchen.',
	recentSearches: 'Letzte Suchen',
	clear: 'Leeren',
	nothingHere: 'Hier gibt es gerade nichts.',
	nothingViewed: 'Serien, die du öffnest, erscheinen hier.',
	loadFailed: 'Crunchyroll ist nicht erreichbar.',
	seriesFailed: 'Diese Serie konnte nicht geladen werden.',
	tryAgain: 'Erneut versuchen',
	back: 'Zurück',
	seasons: 'Staffeln',
	episodes: 'Folgen',
	noEpisodes: 'Noch keine Folgen.',
	openOnPhone: 'Auf dem Handy öffnen',
	episode: (n: string) => `Folge ${n}`,
	minutes: (n: number) => `${n} Min.`,
	seasonCount: (n: number) => (n === 1 ? '1 Staffel' : `${n} Staffeln`),
	episodeCount: (n: number) => (n === 1 ? '1 Folge' : `${n} Folgen`),
	premium: 'Premium',
	free: 'Gratis',
	subDub: 'OmU | Synchro',
	sub: 'OmU',
	dub: 'Synchro',
	anime: 'Anime-Serie',
	playbackNote:
		'Crunchyroll-Streams sind DRM-geschützt, deshalb kann pivi sie noch nicht abspielen. Wähle eine Folge, um sie auf dem Handy zu öffnen.',
	dashboardMeta: 'Crunchyroll',
	dashboardRecent: 'Crunchyroll · Zuletzt angesehen',
	dashboardSimulcast: 'Crunchyroll · Simulcast'
};

const messages = { en, de };

export function messagesFor(locale: string): Messages {
	return messages[pickLocale(locale, ['en', 'de'] as const, 'en')];
}

export type { Messages };
