import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { appManifestSchema } from '@pivi/sdk/manifest';

// The manifest ships as an image label and the host refuses an image whose label
// doesn't validate, so a typo here is an uninstallable app.
describe('the Crunchyroll app manifest', () => {
	const manifest = appManifestSchema.parse(
		JSON.parse(readFileSync(new URL('./manifest.json', import.meta.url), 'utf8'))
	);

	it('validates against the schema the host uses', () => {
		expect(manifest.id).toBe('crunchyroll');
	});

	it('declares what the app actually does', () => {
		// No `playback` yet: every Crunchyroll stream is Widevine-DRM protected,
		// which pivi's player has no license support for.
		expect(manifest.features).toEqual(['dashboard', 'screen']);
		expect(manifest.permissions).toEqual(['network', 'storage']);
		expect(manifest.entryScreenId).toBe('browse');
	});
});
