// Schalter je Funktion (D-098): Zustand in settings „features“, 15 s zwischengespeichert, beim Speichern sofort neu.
import type { Sql } from './db';
import { audit } from './audit';
import { userCan } from './roles';
import { FEATURES, FEATURE_STATES, featureOfNotice, type FeatureState } from '$lib/features';

export type FeatureStates = Record<string, FeatureState>;
let cache: { at: number; v: FeatureStates } | null = null;

export async function featureStates(sql: Sql): Promise<FeatureStates> {
	if (cache && Date.now() - cache.at < 15_000) return cache.v;
	const [row] = await sql`select value from settings where key = 'features'`;
	const v = Object.fromEntries(
		FEATURES.map((f) => {
			const s = row?.value?.[f.key] as FeatureState;
			return [f.key, FEATURE_STATES.includes(s) ? s : f.start];
		})
	);
	cache = { at: Date.now(), v };
	return v;
}

/** Sichtbare Funktionen für alle bzw. für das Team (Zugang zur Verwaltung). */
export async function visibleFeatures(sql: Sql, team: boolean): Promise<string[]> {
	const s = await featureStates(sql);
	return FEATURES.filter((f) => s[f.key] === 'an' || (team && s[f.key] === 'team')).map((f) => f.key);
}

/** Sichtbare Funktionen einer Person ohne Anfrage-Kontext (Mitteilungen, Kalender-Link, Zeitplan). */
export async function featuresFor(sql: Sql, userId: string): Promise<string[]> {
	const s = await featureStates(sql);
	const team = Object.values(s).includes('team') && (await userCan(sql, userId, 'admin.access'));
	return visibleFeatures(sql, team);
}

/** Sichtbare Funktionen der aktuellen Anfrage. „Nur Team“ erst nach vollständiger Anmeldung (mit zweitem Faktor). */
export async function requestFeatures(sql: Sql, locals: App.Locals): Promise<string[]> {
	return locals.user && locals.session?.mfaVerified ? featuresFor(sql, locals.user.id) : visibleFeatures(sql, false);
}

/** Darf diese Person eine Mitteilung dieser Art bzw. zu diesem Ziel bekommen? */
export async function mayNotify(sql: Sql, userId: string, kind: string | null, link: string | null): Promise<boolean> {
	const f = featureOfNotice(kind, link);
	return !f || (await featuresFor(sql, userId)).includes(f.key);
}

/** Speichert die Schalter. Fehlende oder ungültige Angaben lassen den bisherigen Stand unverändert. */
export async function saveFeatures(sql: Sql, actorId: string, input: Record<string, unknown>): Promise<FeatureStates> {
	cache = null;
	const cur = await featureStates(sql);
	const v = Object.fromEntries(FEATURES.map((f) => [f.key, FEATURE_STATES.includes(input[f.key] as FeatureState) ? (input[f.key] as FeatureState) : cur[f.key]]));
	await sql`insert into settings (key, value, updated_at) values ('features', ${sql.json(v as never)}, now()) on conflict (key) do update set value = excluded.value, updated_at = now()`;
	cache = null;
	await audit(sql, { actorId, action: 'settings.features.updated', targetType: 'settings', targetId: 'features', meta: v });
	return v;
}
