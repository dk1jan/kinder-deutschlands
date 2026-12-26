// Zweite Sicherung außerhalb des Servers (F-071, D-100). Der Container „backup“ legt jede Nacht einen Satz Dateien im
// Volume „backups“ ab. Sobald der Satz vollständig ist (Marke last-backup-complete.json), lädt die App die neuesten
// Dateien verschlüsselt (rclone crypt) per SFTP zu einem zweiten Anbieter. Dort liegen nur unlesbare Dateien; sichtbar
// sind Name (Art und Zeitpunkt) und Größe. Aufgeräumt wird nach Anzahl, nie nach Alter: Bleiben neue Sicherungen aus,
// verschwinden die alten nicht. Zugang und Sicherungspasswort liegen verschlüsselt in der Tabelle settings.
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Sql } from './db';
import { decrypt, deriveKey, encrypt } from './crypto';

const env = process.env;
const key = () => deriveKey(env.APP_SECRET || '', 'offsite');

/** Welche Dateien mitgehen und wie viele Stände beim zweiten Anbieter bleiben (wie auf dem Server). */
export const KINDS = [
	{ prefix: 'daily-', ext: '.dump', keep: 14, label: 'Datenbank' },
	{ prefix: 'chat-', ext: '.dump', keep: 14, label: 'Chat-Datenbank' },
	{ prefix: 'media-', ext: '.tar.gz', keep: 3, label: 'Bilder' },
	{ prefix: 'chatmedien-', ext: '.tar.gz', keep: 3, label: 'Chat-Medien' }
] as const;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}$/;

function ofKind(names: string[], k: (typeof KINDS)[number]): string[] {
	return names.filter((n) => n.startsWith(k.prefix) && n.endsWith(k.ext) && STAMP.test(n.slice(k.prefix.length, -k.ext.length))).sort();
}

/** Je Art die neueste Datei. */
export function newestSet(names: string[]): string[] {
	return KINDS.map((k) => ofKind(names, k).at(-1)).filter((n): n is string => !!n);
}

/** Überzählige alte Stände – nur eigene Dateinamen, alles andere im Ordner bleibt unberührt. */
export function surplus(names: string[]): string[] {
	return KINDS.flatMap((k) => ofKind(names, k).slice(0, -k.keep));
}

interface Stored {
	host: string;
	port: number;
	user: string;
	path: string;
	password_enc: string;
	crypt_enc: string;
	host_key: string; // Zeilen im Format von known_hosts, beim Speichern abgeholt
	updated_at: string;
}
export interface OffsiteStatus {
	at: string;
	ok: boolean;
	detail: string;
	lastOk: string | null;
	/** Zeitpunkt der Sicherung auf dem Server, die zuletzt übertragen wurde */
	source: string | null;
}
export interface OffsiteInput {
	host: string;
	port: string;
	user: string;
	path: string;
	password: string; // leer = behalten
	cryptPassword: string; // leer = behalten
	newHostKey: boolean;
}
export class OffsiteError extends Error {}

async function stored(sql: Sql): Promise<Stored | null> {
	const [r] = await sql`select value from settings where key = 'offsite'`;
	return (r?.value as Stored) ?? null;
}
async function status(sql: Sql): Promise<OffsiteStatus | null> {
	const [r] = await sql`select value from settings where key = 'offsite_status'`;
	return (r?.value as OffsiteStatus) ?? null;
}

/** Fingerabdruck wie bei ssh („SHA256:…“), damit er mit den Angaben des Anbieters vergleichbar ist. */
export function fingerprints(hostKey: string): { type: string; fp: string }[] {
	return hostKey
		.split('\n')
		.map((l) => l.trim().split(/\s+/))
		.filter((p) => p.length >= 3 && !p[0].startsWith('#'))
		.map(([, type, b64]) => ({ type, fp: 'SHA256:' + createHash('sha256').update(Buffer.from(b64, 'base64')).digest('base64').replace(/=+$/, '') }));
}

/** Für die Anzeige: nie Passwörter, nur ob sie gesetzt sind. */
export async function offsiteView(sql: Sql) {
	const [s, st] = await Promise.all([stored(sql), status(sql)]);
	return {
		configured: !!s,
		host: s?.host ?? '',
		port: s?.port ?? 22,
		user: s?.user ?? '',
		path: s?.path ?? 'kinder-deutschlands',
		fingerprints: s ? fingerprints(s.host_key) : [],
		updatedAt: s?.updated_at ?? null,
		status: st,
		running
	};
}

const HOST = /^[a-zA-Z0-9]([a-zA-Z0-9.-]{0,251}[a-zA-Z0-9])?$/;

export async function saveOffsite(sql: Sql, i: OffsiteInput): Promise<void> {
	const prev = await stored(sql);
	const host = i.host.trim().toLowerCase();
	const port = Number(i.port);
	const user = i.user.trim();
	const path = i.path.trim().replace(/\/+$/, '');
	if (!HOST.test(host)) throw new OffsiteError('Bitte einen gültigen Servernamen eintragen (ohne sftp://).');
	if (!Number.isInteger(port) || port < 1 || port > 65535) throw new OffsiteError('Bitte einen gültigen Port eintragen (meist 22).');
	if (!/^[^\s:@]{1,100}$/.test(user)) throw new OffsiteError('Bitte den Benutzernamen eintragen.');
	if (!/^[A-Za-z0-9._/-]{1,200}$/.test(path) || path.split('/').includes('..')) throw new OffsiteError('Bitte einen Ordnernamen ohne Sonderzeichen eintragen.');
	if (!i.password && !prev) throw new OffsiteError('Bitte das Passwort des Speichers eintragen.');
	if (!i.cryptPassword && !prev) throw new OffsiteError('Bitte ein Sicherungspasswort festlegen.');
	if (i.cryptPassword && i.cryptPassword.length < 16) throw new OffsiteError('Das Sicherungspasswort braucht mindestens 16 Zeichen.');
	// Ein gespeichertes Passwort geht nie an einen anderen Server
	const same = !!prev && prev.host === host && prev.port === port;
	if (prev && !same && !i.password) throw new OffsiteError('Neuer Server: Bitte das Passwort des Speichers neu eintragen.');
	const host_key = same && !i.newHostKey ? prev.host_key : await scanHostKey(host, port);
	const v: Stored = {
		host, port, user, path, host_key,
		password_enc: i.password ? encrypt(i.password, key()) : prev!.password_enc,
		crypt_enc: i.cryptPassword ? encrypt(i.cryptPassword, key()) : prev!.crypt_enc,
		updated_at: new Date().toISOString()
	};
	await sql`insert into settings (key, value) values ('offsite', ${sql.json(v as never)}) on conflict (key) do update set value = excluded.value, updated_at = now()`;
	// Neues Ziel oder neues Passwort: nächste Übertragung nicht wegen „schon erledigt“ überspringen
	await sql`delete from settings where key = 'offsite_status'`;
}

/** Zugang entfernen. Die Dateien beim Anbieter bleiben liegen. */
export async function clearOffsite(sql: Sql): Promise<void> {
	await sql`delete from settings where key in ('offsite', 'offsite_status')`;
}

function run(cmd: string, args: string[], o: { env?: Record<string, string>; input?: string; timeout?: number } = {}): Promise<string> {
	return new Promise((res, rej) => {
		const p = execFile(cmd, args, { env: { PATH: env.PATH ?? '', HOME: tmpdir(), ...o.env }, timeout: o.timeout ?? 60_000, maxBuffer: 8_000_000 }, (e, out, err) => {
			if (!e) return res(out);
			const missing = (e as NodeJS.ErrnoException).code === 'ENOENT';
			rej(new OffsiteError(missing ? `Programm ${cmd} fehlt im Container.` : e.killed ? 'Zeit überschritten.' : explain(String(err))));
		});
		p.stdin?.on('error', () => {});
		p.stdin?.end(o.input ?? '');
	});
}

/** Verständliche Meldung statt der Rohausgabe von rclone. */
export function explain(raw: string): string {
	const t = raw.toLowerCase();
	if (t.includes('knownhosts') || t.includes('key mismatch')) return 'Der Schlüssel des Speicher-Servers hat sich geändert. Nur wenn der Anbieter das bestätigt: Haken bei „Server-Schlüssel neu einlesen“ setzen und speichern.';
	if (t.includes('unable to authenticate')) return 'Anmeldung abgelehnt. Benutzername und Passwort prüfen, SFTP muss beim Anbieter eingeschaltet sein.';
	if (t.includes('no such host') || t.includes('name resolution')) return 'Servername nicht gefunden.';
	if (t.includes('connection refused') || t.includes('timeout') || t.includes('no route')) return 'Server nicht erreichbar. Port und Freigabe beim Anbieter prüfen.';
	if (t.includes('no space') || t.includes('quota')) return 'Der Speicher beim Anbieter ist voll.';
	if (t.includes('permission denied')) return 'Keine Schreibrechte in diesem Ordner.';
	const last = raw.trim().split('\n').at(-1) ?? '';
	return `Fehler: ${last.replace(/^\S+ \S+ /, '').slice(0, 200) || 'unbekannt'}`;
}

async function scanHostKey(host: string, port: number): Promise<string> {
	const out = await run('ssh-keyscan', ['-T', '10', '-p', String(port), host], { timeout: 30_000 }).catch((e) => {
		if (String(e.message).includes('fehlt im Container')) throw e;
		return '';
	});
	const keys = out.split('\n').filter((l) => l.trim() && !l.startsWith('#')).join('\n');
	if (!keys) throw new OffsiteError('Server nicht erreichbar. Servername, Port und SFTP-Freigabe prüfen.');
	return keys + '\n';
}

type Rclone = (args: string[], o?: { input?: string; timeout?: number }) => Promise<string>;

/** Stellt die Verbindung nur über Umgebungsvariablen her – keine Konfigurationsdatei, keine Passwörter in der Prozessliste. */
async function withRemote<T>(s: Stored, fn: (rclone: Rclone) => Promise<T>): Promise<T> {
	const dir = await mkdtemp(join(tmpdir(), 'kd-offsite-'));
	try {
		const open = (enc: string) => {
			try {
				return decrypt(enc, key());
			} catch {
				throw new OffsiteError('Gespeicherte Passwörter sind nicht mehr lesbar (APP_SECRET wurde geändert). Bitte neu eintragen.');
			}
		};
		const obscure = async (plain: string) => (await run('rclone', ['obscure', '-'], { input: plain })).trim();
		const known = join(dir, 'known_hosts');
		await writeFile(known, s.host_key, { mode: 0o600 });
		const e = {
			RCLONE_CONFIG: join(dir, 'leer.conf'),
			RCLONE_CONFIG_ZIEL_TYPE: 'sftp',
			RCLONE_CONFIG_ZIEL_HOST: s.host,
			RCLONE_CONFIG_ZIEL_PORT: String(s.port),
			RCLONE_CONFIG_ZIEL_USER: s.user,
			RCLONE_CONFIG_ZIEL_PASS: await obscure(open(s.password_enc)),
			RCLONE_CONFIG_ZIEL_KNOWN_HOSTS_FILE: known,
			RCLONE_CONFIG_ZIEL_SHELL_TYPE: 'none',
			RCLONE_CONFIG_KRYPT_TYPE: 'crypt',
			RCLONE_CONFIG_KRYPT_REMOTE: `ziel:${s.path}`,
			RCLONE_CONFIG_KRYPT_PASSWORD: await obscure(open(s.crypt_enc)),
			RCLONE_CONFIG_KRYPT_FILENAME_ENCRYPTION: 'off',
			RCLONE_CONFIG_KRYPT_DIRECTORY_NAME_ENCRYPTION: 'false'
		};
		return await fn((args, o) => run('rclone', [...args, '--retries', '2', '--low-level-retries', '3', '--contimeout', '20s'], { env: e, ...o }));
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

/** Schreiben, Lesen und Löschen einmal echt ausprobieren. Gibt die Fehlermeldung zurück oder null. */
export async function verifyOffsite(sql: Sql): Promise<string | null> {
	const s = await stored(sql);
	if (!s) return 'Noch nicht eingerichtet.';
	const probe = randomBytes(24).toString('hex');
	const name = `krypt:kd-probe-${probe.slice(0, 8)}.txt`;
	try {
		await withRemote(s, async (rclone) => {
			await rclone(['mkdir', 'krypt:']);
			await rclone(['rcat', name], { input: probe });
			const back = await rclone(['cat', name]);
			await rclone(['deletefile', name]);
			if (back !== probe) throw new OffsiteError('Die Probedatei kam verändert zurück.');
		});
		return null;
	} catch (e) {
		return (e as Error).message;
	}
}

let running = false;

/** Überträgt den neuesten Satz und räumt alte Stände auf. Wirft nie, das Ergebnis steht im Status. */
export async function runOffsite(sql: Sql, source: string | null): Promise<OffsiteStatus | null> {
	const s = await stored(sql);
	if (!s || running) return null;
	running = true;
	const prev = await status(sql);
	let st: OffsiteStatus;
	try {
		const dir = env.BACKUP_DIR ?? '';
		const files = newestSet(dir ? await readdir(dir) : []);
		if (!files.some((f) => f.startsWith('daily-'))) throw new OffsiteError('Auf dem Server liegt noch keine Sicherung.');
		// Löschliste (nur Kennungen gelöschter Konten): Nach einer Wiederherstellung löscht die App diese Konten sofort wieder.
		const deletions = join(dir, 'deletions.log');
		const hasDeletions = await stat(deletions).then(() => true, () => false);
		let bytes = 0;
		await withRemote(s, async (rclone) => {
			await rclone(['mkdir', 'krypt:']);
			for (const f of files) {
				await rclone(['copyto', join(dir, f), `krypt:${f}`], { timeout: 6 * 3_600_000 });
				bytes += (await stat(join(dir, f))).size;
			}
			if (hasDeletions) await rclone(['copyto', deletions, 'krypt:deletions.log']);
			// Gegenprobe: Liegt alles mit der richtigen Größe dort? Erst danach alte Stände löschen.
			const list = JSON.parse(await rclone(['lsjson', 'krypt:', '--files-only'])) as { Name: string; Size: number }[];
			for (const f of files) {
				if (list.find((x) => x.Name === f)?.Size !== (await stat(join(dir, f))).size) throw new OffsiteError(`${f} ist beim Anbieter nicht vollständig.`);
			}
			for (const f of surplus(list.map((x) => x.Name))) await rclone(['deletefile', `krypt:${f}`]);
		});
		const now = new Date().toISOString();
		st = { at: now, ok: true, detail: `${files.length} Dateien, ${(bytes / 1_048_576).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`, lastOk: now, source };
	} catch (e) {
		st = { at: new Date().toISOString(), ok: false, detail: e instanceof OffsiteError ? e.message : 'Unerwarteter Fehler, siehe Server-Log.', lastOk: prev?.lastOk ?? null, source: prev?.source ?? null };
		console.error('[sicherung] Zweite Sicherung fehlgeschlagen:', (e as Error).message);
	} finally {
		running = false;
	}
	// Wurde der Zugang währenddessen entfernt oder geändert, gehört dieses Ergebnis nicht mehr dazu
	if ((await stored(sql))?.updated_at === s.updated_at)
		await sql`insert into settings (key, value) values ('offsite_status', ${sql.json(st as never)}) on conflict (key) do update set value = excluded.value, updated_at = now()`;
	return st;
}

/** Zeitpunkt der letzten vollständigen Sicherung auf dem Server. */
async function completeAt(): Promise<string | null> {
	try {
		const j = JSON.parse(await readFile(join(env.BACKUP_DIR ?? '', 'last-backup-complete.json'), 'utf8')) as { at: string; ok: boolean };
		return j.ok ? j.at : null;
	} catch {
		return null;
	}
}

/** Alle 10 Minuten: neuer Satz da → übertragen; nach einem Fehler frühestens nach einer Stunde wieder. */
export async function tickOffsite(sql: Sql, now = Date.now()): Promise<OffsiteStatus | null> {
	if (!(await stored(sql))) return null;
	const at = await completeAt();
	const st = await status(sql);
	if (!at || st?.source === at) return null;
	if (st && !st.ok && now - new Date(st.at).getTime() < 3_600_000) return null;
	return runOffsite(sql, at);
}

/** „Jetzt sichern“: läuft im Hintergrund weiter, der Stand erscheint in der Verwaltung. */
export async function startOffsite(sql: Sql): Promise<boolean> {
	if (running || !(await stored(sql))) return false;
	void completeAt()
		.then((at) => runOffsite(sql, at))
		.catch((e) => console.error('[sicherung]', (e as Error).message));
	return true;
}

/** Zeile für den Systemzustand. */
export async function offsiteCheck(sql: Sql): Promise<{ state: 'ok' | 'warn' | 'error'; detail: string }> {
	const v = await offsiteView(sql);
	if (!v.configured) return { state: 'warn', detail: 'Nicht eingerichtet – fällt der Server aus, sind Daten und Sicherung weg' };
	const fmt = (d: string) => new Date(d).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' });
	if (!v.status) return { state: 'warn', detail: 'Eingerichtet, noch nichts übertragen' };
	if (!v.status.ok) return { state: 'error', detail: `${v.status.detail}${v.status.lastOk ? ` Letzte gute Kopie: ${fmt(v.status.lastOk)}` : ''}` };
	const old = Date.now() - new Date(v.status.at).getTime() > 30 * 3_600_000;
	return { state: old ? 'warn' : 'ok', detail: `Letzte Kopie ${fmt(v.status.at)}, ${v.status.detail}${old ? ' – älter als 30 Stunden' : ''}` };
}

let timer: ReturnType<typeof setInterval> | null = null;
export function startOffsiteJobs(sql: Sql) {
	if (timer || env.SCHEDULER === 'off') return;
	timer = setInterval(() => void tickOffsite(sql).catch((e) => console.error('[sicherung]', (e as Error).message)), 600_000);
}
