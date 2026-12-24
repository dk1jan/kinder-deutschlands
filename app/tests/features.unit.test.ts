import { describe, expect, it } from 'vitest';
import { FEATURES, featureOf, featureOfNotice, layerFeature } from '../src/lib/features';
import { LAYERS } from '../src/lib/server/layers';

// D-098: Schalter je Funktion
describe('Schalter je Funktion', () => {
	it('Startstellung: Live unterwegs und Partnerlinks aus, die übrigen zehn nur Team', () => {
		expect(FEATURES.length).toBe(12);
		expect(FEATURES.filter((f) => f.start === 'aus').map((f) => f.key)).toEqual(['live', 'partnerlinks']);
		expect(FEATURES.filter((f) => f.start === 'team').length).toBe(10);
	});

	it('ordnet Seiten und Schnittstellen zu, samt Unterseiten und Parametern', () => {
		const key = (p: string) => featureOf(p)?.key ?? null;
		expect(key('/veranstaltungen')).toBe('veranstaltungen');
		expect(key('/veranstaltungen/[id]/ics')).toBe('veranstaltungen');
		expect(key('/veranstaltungen/abc?am=2026-12-24')).toBe('veranstaltungen');
		expect(key('/hinweise#h-1')).toBe('hinweise');
		expect(key('/api/veranstaltungen/chat')).toBe('veranstaltungen');
		expect(key('/api/einladungen/chat')).toBe('einladungen');
		expect(key('/e/[token]')).toBe('einladungen');
		expect(key('/api/anruf')).toBe('anrufe');
		expect(key('/api/live')).toBe('live');
		expect(key('/live/[id]')).toBe('live');
	});

	it('Release 1 gehört zu keinem Schalter', () => {
		for (const p of ['/', '/karte', '/veranstaltungen/heute', '/community', '/community/neu', '/nachrichten', '/nachrichten/chat/x', '/nachrichten/treffen/neu', '/warnungen', '/kompass/geburt', '/profil/merkliste', '/einstellungen', '/api/karte/ebenen', '/admin/hinweise', '/admin/funktionen'])
			expect(featureOf(p), p).toBeNull();
	});

	it('Mitteilungen: erst nach Ziel, sonst nach Art', () => {
		expect(featureOfNotice('erinnerung', '/angebote/1')?.key).toBe('angebote');
		expect(featureOfNotice('ort', '/veranstaltungen/1')?.key).toBe('veranstaltungen');
		expect(featureOfNotice('einladung', null)?.key).toBe('einladungen');
		expect(featureOfNotice('antwort', '/community/b/1')).toBeNull();
		expect(featureOfNotice('einladung_beitrag', '/community/b/1')).toBeNull();
		expect(featureOfNotice('warnung', '/warnungen')).toBeNull();
		expect(featureOfNotice(null, null)).toBeNull();
	});

	it('jede Kartenebene hat einen Schalter', () => {
		for (const l of Object.keys(LAYERS)) expect(FEATURES.some((f) => f.key === layerFeature(l)), l).toBe(true);
	});
});
