import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { requireAction } from '$lib/server/guard';
import { db } from '$lib/server/db';
import { audit } from '$lib/server/audit';
import { backupStatus } from '$lib/server/system';
import { clearOffsite, OffsiteError, offsiteView, saveOffsite, startOffsite, verifyOffsite } from '$lib/server/offsite';

export const load: PageServerLoad = async (event) => {
	await requireAction(event, 'settings.manage');
	return { o: await offsiteView(db()), local: await backupStatus() };
};

export const actions: Actions = {
	speichern: async (event) => {
		const user = await requireAction(event, 'settings.manage');
		const f = await event.request.formData();
		const s = (k: string) => String(f.get(k) ?? '');
		const sql = db();
		if (s('crypt') !== s('crypt2')) return fail(400, { error: 'Die beiden Sicherungspasswörter stimmen nicht überein.' });
		if (s('crypt') && f.get('stored') !== 'on') return fail(400, { error: 'Bitte bestätige, dass du das Sicherungspasswort außerhalb des Servers aufbewahrst.' });
		try {
			await saveOffsite(sql, { host: s('host'), port: s('port'), user: s('user'), path: s('path'), password: s('password'), cryptPassword: s('crypt'), newHostKey: f.get('new_key') === 'on' });
		} catch (e) {
			if (e instanceof OffsiteError) return fail(400, { error: e.message });
			throw e;
		}
		await audit(sql, { actorId: user.id, action: 'settings.offsite.updated', targetType: 'settings', targetId: 'offsite', meta: { passwordChanged: !!s('password'), cryptChanged: !!s('crypt') } });
		const problem = await verifyOffsite(sql);
		if (problem) return { warn: `Gespeichert, aber die Probe klappt noch nicht: ${problem}` };
		return { ok: 'Gespeichert. Probedatei verschlüsselt geschrieben, gelesen und gelöscht. Die nächste Sicherung geht automatisch mit.' };
	},
	jetzt: async (event) => {
		const user = await requireAction(event, 'settings.manage');
		const sql = db();
		if (!(await startOffsite(sql))) return fail(409, { error: 'Es läuft schon eine Übertragung, oder es ist noch nichts eingerichtet.' });
		await audit(sql, { actorId: user.id, action: 'backup.offsite.started' });
		return { ok: 'Übertragung gestartet. Lade die Seite in ein paar Minuten neu, dann steht hier das Ergebnis.' };
	},
	entfernen: async (event) => {
		const user = await requireAction(event, 'settings.manage');
		const sql = db();
		await clearOffsite(sql);
		await audit(sql, { actorId: user.id, action: 'settings.offsite.cleared', targetType: 'settings', targetId: 'offsite' });
		return { ok: 'Zugang entfernt. Die Dateien beim Anbieter bleiben liegen.' };
	}
};
