// Schalter je Funktion (D-098): an (alle), team (nur Personen mit Zugang zur Verwaltung), aus (niemand).
// Gemeinsam für Server und Browser. Der Server sperrt Seiten und Schnittstellen in hooks.server.ts,
// Mitteilungen in notify()/pushNotice(); der Browser blendet nur aus.
export type FeatureState = 'an' | 'team' | 'aus';
export const FEATURE_STATES: FeatureState[] = ['an', 'team', 'aus'];

export interface Feature {
	key: string;
	label: string;
	text: string;
	/** Ausbaustufe, nur zur Gliederung in der Verwaltung */
	step: 2 | 3;
	/** Seiten und Schnittstellen (samt allem darunter), die dazugehören */
	paths: string[];
	/** Arten von Mitteilungen ohne Link, die dazugehören */
	kinds?: string[];
	/** Startstellung, solange in der Verwaltung nichts gespeichert ist */
	start: FeatureState;
}

export const FEATURES: Feature[] = [
	{ key: 'veranstaltungen', label: 'Veranstaltungen', text: 'Liste, Kalender, Termine auf der Karte', step: 2, paths: ['/veranstaltungen', '/api/veranstaltungen'], kinds: ['termin'], start: 'team' },
	{ key: 'hinweise', label: 'Hinweise & Fristen', text: 'Absagen, Sperrungen, Leistungen', step: 2, paths: ['/hinweise'], start: 'team' },
	{ key: 'radar', label: 'Familienradar', text: 'Neues für die eigene Region', step: 2, paths: ['/radar'], kinds: ['radar'], start: 'team' },
	{ key: 'marktplatz', label: 'Marktplatz', text: 'Verkaufen, verschenken, tauschen', step: 2, paths: ['/marktplatz'], kinds: ['markt'], start: 'team' },
	{ key: 'hilfe', label: 'Familien helfen Familien', text: 'Hilfe suchen oder anbieten', step: 2, paths: ['/hilfe'], kinds: ['hilfe'], start: 'team' },
	{ key: 'einrichtungen', label: 'Einrichtungen', text: 'Verifizierte Partner', step: 3, paths: ['/einrichtungen'], kinds: ['einrichtung'], start: 'team' },
	{ key: 'angebote', label: 'Freie Plätze & Kurse', text: 'Angebote von Einrichtungen', step: 3, paths: ['/angebote'], start: 'team' },
	{ key: 'routen', label: 'Kinderwagenrouten', text: 'Spazierwege mit Untergrund', step: 3, paths: ['/routen'], kinds: ['route'], start: 'team' },
	{ key: 'einladungen', label: 'Einladungen', text: 'Kindergeburtstag mit Zusagen, auch der Link für Gäste', step: 3, paths: ['/einladungen', '/api/einladungen', '/e'], kinds: ['einladung'], start: 'team' },
	{ key: 'anrufe', label: 'Anrufe', text: 'Audio, Video und Gruppenanrufe', step: 3, paths: ['/api/anruf'], start: 'team' },
	{ key: 'live', label: 'Live unterwegs', text: 'Ungefährer Standort auf der Karte', step: 3, paths: ['/live', '/api/live'], start: 'aus' },
	{ key: 'partnerlinks', label: 'Partnerlinks', text: 'Hinweisseite und Kennung', step: 3, paths: ['/partnerlinks'], start: 'aus' }
];

/** Zu welcher schaltbaren Funktion gehört ein Pfad? null = gehört zu Release 1 und ist immer an. */
export function featureOf(path: string): Feature | null {
	const p = path.split(/[?#]/)[0];
	// „Was machen wir heute?“ gehört zu Release 1 und bleibt an
	if (p === '/veranstaltungen/heute') return null;
	return FEATURES.find((f) => f.paths.some((x) => p === x || p.startsWith(x + '/'))) ?? null;
}

/** Funktion einer Mitteilung: zuerst nach dem Ziel, sonst nach der Art. */
export function featureOfNotice(kind: string | null, link: string | null): Feature | null {
	return (link ? featureOf(link) : null) ?? FEATURES.find((f) => kind !== null && f.kinds?.includes(kind)) ?? null;
}

/** Kartenebene → Funktion (die Ebene „termine“ zeigt Veranstaltungen, alle anderen heißen gleich). */
export const layerFeature = (layer: string) => (layer === 'termine' ? 'veranstaltungen' : layer);

/** Gemerkte Einträge → Funktion */
export const SAVED_FEATURE = { event: 'veranstaltungen', offer: 'angebote', notice: 'hinweise', listing: 'marktplatz' } as const;
