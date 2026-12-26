// F-071: zweite Sicherung – echter Durchlauf gegen einen lokalen SFTP-Server (rclone serve sftp), verschlüsselt und zurückgeholt.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { explain, fingerprints, newestSet, surplus } from '../src/lib/server/offsite';

const has = (c: string) => {
	try {
		execFileSync('sh', ['-c', `command -v ${c}`], { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
};
const PORT = 20229;
const day = (n: number) => `2026-01-${String(n).padStart(2, '0')}T03-00-00`;

describe('Zweite Sicherung: Auswahl und Aufräumen', () => {
	it('nimmt je Art die neueste Datei und ignoriert Fremdes', () => {
		expect(newestSet([`daily-${day(1)}.dump`, `daily-${day(2)}.dump`, `media-${day(1)}.tar.gz`, `chatmedien-${day(1)}.tar.gz`, 'vor-migration.dump', 'last-backup.json', 'daily-x.dump'])).toEqual([`daily-${day(2)}.dump`, `media-${day(1)}.tar.gz`, `chatmedien-${day(1)}.tar.gz`]);
	});
	it('räumt nach Anzahl auf, nie die letzten Stände', () => {
		const d = Array.from({ length: 16 }, (_, i) => `daily-${day(i + 1)}.dump`);
		expect(surplus([...d, 'urlaub.jpg', `media-${day(1)}.tar.gz`])).toEqual([d[0], d[1]]);
		expect(surplus(d.slice(0, 14))).toEqual([]);
	});
	it('erklärt Fehler verständlich', () => {
		expect(explain('ssh: handshake failed: ssh: unable to authenticate')).toContain('Anmeldung abgelehnt');
		expect(explain('ssh: handshake failed: knownhosts: key mismatch')).toContain('geändert');
		expect(fingerprints('[h]:22 ssh-ed25519 AAAA\n# x\n')[0].fp).toMatch(/^SHA256:/);
	});
});

const ready = !!process.env.TEST_DATABASE_URL && has('rclone') && has('ssh-keyscan');
describe.skipIf(!ready)('Zweite Sicherung: echter Durchlauf', () => {
	let sql: postgres.Sql;
	let O: typeof import('../src/lib/server/offsite');
	let srv: ChildProcess;
	const store = mkdtempSync(join(tmpdir(), 'kd-speicher-'));
	const backups = mkdtempSync(join(tmpdir(), 'kd-backups-'));
	const input = { host: '127.0.0.1', port: String(PORT), user: 'kd', path: 'kinder/sicherung', password: 'speicher-passwort', cryptPassword: 'ein langes Sicherungspasswort', newHostKey: false };
	const start = async () => {
		srv = spawn('rclone', ['serve', 'sftp', store, '--addr', `127.0.0.1:${PORT}`, '--user', 'kd', '--pass', 'speicher-passwort', '--dir-cache-time', '0s'], { stdio: 'ignore', env: { ...process.env, HOME: mkdtempSync(join(tmpdir(), 'kd-home-')) } });
		for (let i = 0; i < 50; i++) {
			try {
				if (execFileSync('ssh-keyscan', ['-T', '2', '-p', String(PORT), '127.0.0.1'], { stdio: ['ignore', 'pipe', 'ignore'] }).length) return;
			} catch {
				/* noch nicht da */
			}
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error('SFTP-Server startet nicht');
	};
	const satz = (n: number, inhalt = `Inhalt ${n}`) => {
		writeFileSync(join(backups, `daily-${day(n)}.dump`), `PGDMP ${inhalt}`);
		writeFileSync(join(backups, 'last-backup-complete.json'), JSON.stringify({ at: `2026-01-${String(n).padStart(2, '0')}T03:00:00+01:00`, ok: true }));
	};

	beforeAll(async () => {
		process.env.APP_SECRET = 'offsite-test-'.padEnd(48, 'x');
		process.env.BACKUP_DIR = backups;
		O = await import('../src/lib/server/offsite');
		sql = postgres(process.env.TEST_DATABASE_URL!, { max: 2, onnotice: () => {} });
		await sql.unsafe('drop schema public cascade; create schema public;');
		execFileSync('node', ['scripts/migrate.mjs'], { env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL, BACKUP_DIR: '/tmp/kd-test-bk' }, encoding: 'utf8' });
		await start();
	}, 60_000);
	afterAll(async () => {
		srv?.kill();
		await sql?.end();
		rmSync(store, { recursive: true, force: true });
		rmSync(backups, { recursive: true, force: true });
	});

	it('Eingaben werden geprüft, Passwörter nie im Klartext gespeichert oder angezeigt', async () => {
		await expect(O.saveOffsite(sql, { ...input, cryptPassword: 'kurz' })).rejects.toThrow('16 Zeichen');
		await expect(O.saveOffsite(sql, { ...input, path: '../weg' })).rejects.toThrow('Ordner');
		await expect(O.saveOffsite(sql, { ...input, host: '-oProxyCommand=x' })).rejects.toThrow('Servernamen');
		await expect(O.saveOffsite(sql, { ...input, port: '1' })).rejects.toThrow('nicht erreichbar');
		await O.saveOffsite(sql, input);
		const [r] = await sql`select value::text as v from settings where key = 'offsite'`;
		const v = JSON.stringify(await O.offsiteView(sql));
		for (const t of [r.v as string, v]) for (const p of [input.password, input.cryptPassword]) expect(t).not.toContain(p);
		// Das gespeicherte Passwort geht nicht an einen anderen Server
		await expect(O.saveOffsite(sql, { ...input, host: 'localhost', password: '' })).rejects.toThrow('neu eintragen');
		expect(await O.verifyOffsite(sql)).toBeNull();
	});

	it('überträgt verschlüsselt, nur einmal je Sicherung, und die Kopie lässt sich zurückholen', async () => {
		expect(await O.tickOffsite(sql)).toBeNull(); // noch keine vollständige Sicherung
		satz(1);
		writeFileSync(join(backups, 'deletions.log'), 'geloescht');
		writeFileSync(join(backups, `media-${day(1)}.tar.gz`), 'Bilder');
		const st = await O.tickOffsite(sql);
		expect(st).toMatchObject({ ok: true });
		const dir = join(store, 'kinder/sicherung');
		const remote = readdirSync(dir).filter((f) => f.startsWith('daily-'));
		expect(remote.length).toBe(1);
		expect(readFileSync(join(dir, remote[0])).includes('PGDMP')).toBe(false);
		expect(readdirSync(dir).some((f) => f.startsWith('deletions.log'))).toBe(true); // gelöschte Konten bleiben nach einer Wiederherstellung gelöscht
		expect(await O.tickOffsite(sql)).toBeNull();
		expect((await O.offsiteCheck(sql)).state).toBe('ok');
		// Zurückholen wie wiederherstellen.sh: gleiche rclone-Angaben, nur mit dem Sicherungspasswort
		const obs = execFileSync('rclone', ['obscure', '-'], { input: input.cryptPassword }).toString().trim();
		const back = execFileSync('rclone', ['cat', `krypt:daily-${day(1)}.dump`], { env: { ...process.env, RCLONE_CONFIG_KRYPT_TYPE: 'crypt', RCLONE_CONFIG_KRYPT_REMOTE: dir, RCLONE_CONFIG_KRYPT_PASSWORD: obs, RCLONE_CONFIG_KRYPT_FILENAME_ENCRYPTION: 'off', RCLONE_CONFIG_KRYPT_DIRECTORY_NAME_ENCRYPTION: 'false' }, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
		expect(back).toBe('PGDMP Inhalt 1');
	});

	it('behält 14 Stände und lässt fremde Dateien in Ruhe', async () => {
		const dir = join(store, 'kinder/sicherung');
		const [f] = readdirSync(dir).filter((x) => x.startsWith('daily-'));
		for (let n = 2; n <= 15; n++) writeFileSync(join(dir, f.replace(day(1), day(n))), readFileSync(join(dir, f)));
		writeFileSync(join(dir, 'fremd.txt'), 'bleibt');
		satz(16);
		expect(await O.tickOffsite(sql)).toMatchObject({ ok: true });
		const names = readdirSync(dir);
		expect(names.filter((x) => x.startsWith('daily-')).length).toBe(14);
		expect(names.some((x) => x.includes(day(1)) && x.startsWith('daily-'))).toBe(false);
		expect(names).toContain('fremd.txt');
	});

	it('Ausfall: Fehler steht im Status, letzte gute Kopie bleibt bekannt, nächster Versuch nach einer Stunde; fremder Server-Schlüssel wird abgelehnt', async () => {
		srv.kill();
		await new Promise((r) => setTimeout(r, 300));
		satz(17);
		const st = await O.tickOffsite(sql);
		expect(st?.ok).toBe(false);
		expect(st?.lastOk).not.toBeNull();
		expect((await O.offsiteCheck(sql)).state).toBe('error');
		expect(await O.tickOffsite(sql)).toBeNull();
		await start(); // neuer Server mit neuem Schlüssel an derselben Adresse
		const again = await O.tickOffsite(sql, Date.now() + 3_700_000);
		expect(again?.ok).toBe(false);
		expect(again?.detail).toContain('Schlüssel des Speicher-Servers hat sich geändert');
		await O.saveOffsite(sql, { ...input, password: '', cryptPassword: '', newHostKey: true });
		expect(await O.tickOffsite(sql)).toMatchObject({ ok: true });
	}, 120_000);
});
