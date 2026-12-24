// D-098: Schalter je Funktion gegen echte Datenbank – Sichtbarkeit, Speichern, stille Mitteilungen. Künstliche Testdaten.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { execFileSync } from 'node:child_process';

process.env.APP_SECRET ||= 'test-secret-test-secret-test-secret-123456';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d('Schalter je Funktion (Datenbank)', async () => {
	const F = await import('../src/lib/server/features');
	const { notify } = await import('../src/lib/server/community/posts');
	const { merkliste } = await import('../src/lib/server/angebote/saved');
	const { tagFor, saveAffiliate } = await import('../src/lib/server/affiliate');
	const sql = postgres(url ?? '', { max: 2, onnotice: () => {} });
	const u: Record<string, string> = {};
	const inbox = async (who: string) => (await sql`select text from notifications where user_id = ${u[who]} order by created_at, text`).map((r) => r.text as string);

	beforeAll(async () => {
		await sql.unsafe('drop schema public cascade; create schema public;');
		execFileSync('node', ['scripts/migrate.mjs'], { env: { ...process.env, DATABASE_URL: url, BACKUP_DIR: '/tmp/kd-test-bk' }, encoding: 'utf8' });
		const { ensureProfile } = await import('../src/lib/server/profiles');
		for (const n of ['chef', 'anna']) {
			const [x] = await sql`insert into users (email, password_hash, email_verified_at) values (${n + '@example.org'}, 'x', now()) returning id`;
			u[n] = x.id;
			await ensureProfile(sql, x.id);
		}
		await sql`insert into role_assignments (user_id, role_key, scope_type) values (${u.chef}, 'superadmin', 'global')`;
	});
	afterAll(async () => {
		await sql.end();
	});

	it('Startstellung: Mitglieder und Gäste sehen nichts Zusätzliches, das Team zehn Bereiche', async () => {
		expect(await F.visibleFeatures(sql, false)).toEqual([]);
		expect(await F.featuresFor(sql, u.anna)).toEqual([]);
		const team = await F.featuresFor(sql, u.chef);
		expect(team.length).toBe(10);
		expect(team).not.toContain('live');
		expect(team).not.toContain('partnerlinks');
	});

	it('ohne zweiten Faktor zählt niemand zum Team', async () => {
		const locals = (mfa: boolean) => ({ user: { id: u.chef }, session: { mfaVerified: mfa } }) as unknown as App.Locals;
		expect(await F.requestFeatures(sql, locals(false))).toEqual([]);
		expect((await F.requestFeatures(sql, locals(true))).length).toBe(10);
	});

	it('Mitteilungen ausgeschalteter Bereiche bleiben still, andere kommen an', async () => {
		for (const w of ['anna', 'chef']) {
			await notify(sql, u[w], 'markt', 'Markt', '/marktplatz/1', { noPush: true });
			await notify(sql, u[w], 'einladung', 'Einladung', null, { noPush: true });
			await notify(sql, u[w], 'antwort', 'Antwort', '/community/b/1', { noPush: true });
			await notify(sql, u[w], 'verwaltung', 'Partner', '/partnerlinks', { noPush: true });
		}
		expect(await inbox('anna')).toEqual(['Antwort']);
		expect((await inbox('chef')).sort()).toEqual(['Antwort', 'Einladung', 'Markt']);
	});

	it('Speichern wirkt sofort, ungültige Angaben ändern nichts, Protokoll wird geschrieben', async () => {
		await F.saveFeatures(sql, u.chef, { marktplatz: 'an', hilfe: 'aus', live: 'quatsch' });
		expect(await F.visibleFeatures(sql, false)).toEqual(['marktplatz']);
		expect(await F.featuresFor(sql, u.chef)).not.toContain('hilfe');
		const s = await F.featureStates(sql);
		expect(s.live).toBe('aus');
		expect(s.radar).toBe('team');
		await notify(sql, u.anna, 'markt', 'Markt jetzt an', '/marktplatz/1', { noPush: true });
		expect(await inbox('anna')).toContain('Markt jetzt an');
		const [a] = await sql`select actor_id from audit_log where action = 'settings.features.updated'`;
		expect(a.actor_id).toBe(u.chef);
	});

	it('Merkliste: Gemerktes bleibt gespeichert und erscheint nach dem Einschalten wieder', async () => {
		const [n] = await sql`insert into notices (kind, title, body, source_kind, status) values ('frist', 'Frist', 'Text', 'redaktion', 'aktiv') returning id`;
		await sql`insert into saved_items (user_id, kind, item_id) values (${u.anna}, 'notice', ${n.id})`;
		expect(await merkliste(sql, u.anna)).toEqual([]);
		expect((await sql`select 1 from saved_items where user_id = ${u.anna}`).length).toBe(1);
		await F.saveFeatures(sql, u.chef, { hinweise: 'an' });
		expect((await merkliste(sql, u.anna)).map((i) => i.title)).toEqual(['Frist']);
	});

	it('Partnerkennung nur, wenn der Bereich für alle an ist', async () => {
		await saveAffiliate(sql, u.chef, { enabled: true, tag: 'kd-21', termsChecked: true, note: null });
		expect(await tagFor(sql, { protectedGroup: false })).toBeNull();
		await F.saveFeatures(sql, u.chef, { partnerlinks: 'team' });
		expect(await tagFor(sql, { protectedGroup: false })).toBeNull();
		await F.saveFeatures(sql, u.chef, { partnerlinks: 'an' });
		expect(await tagFor(sql, { protectedGroup: false })).toBe('kd-21');
		expect(await tagFor(sql, { protectedGroup: true })).toBeNull();
	});
});
