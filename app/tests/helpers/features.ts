import type postgres from 'postgres';
import { FEATURES } from '../../src/lib/features';

/** Alle Funktionen für alle einschalten (D-098). Direkt nach den Migrationen aufrufen, vor dem ersten Zugriff. */
export async function allFeaturesOn(sql: postgres.Sql) {
	const v = Object.fromEntries(FEATURES.map((f) => [f.key, 'an']));
	await sql`insert into settings (key, value) values ('features', ${sql.json(v)}) on conflict (key) do update set value = excluded.value`;
}
