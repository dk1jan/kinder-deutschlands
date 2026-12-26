// Mailversand (F-070): echte SMTP-Verbindung mit STARTTLS und Anmeldung gegen einen kleinen Empfänger im Test.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';

const dir = mkdtempSync(join(tmpdir(), 'kd-smtp-'));
const got: { auth: string; tls: boolean; to: string; data: string }[] = [];
let server: net.Server;

function serve(first: net.Socket, ctx: tls.SecureContext) {
	const m = { auth: '', tls: false, to: '', data: '' };
	const attach = (s: net.Socket) => {
		let buf = '';
		let inData = false;
		const say = (t: string) => s.write(t + '\r\n');
		s.on('error', () => {});
		s.on('data', (d) => {
			buf += d.toString('utf8');
			for (;;) {
				if (inData) {
					const e = buf.indexOf('\r\n.\r\n');
					if (e < 0) return;
					m.data = buf.slice(0, e);
					buf = buf.slice(e + 5);
					inData = false;
					got.push({ ...m });
					say('250 ok');
					continue;
				}
				const n = buf.indexOf('\r\n');
				if (n < 0) return;
				const l = buf.slice(0, n);
				buf = buf.slice(n + 2);
				const c = l.toUpperCase();
				if (c.startsWith('EHLO')) say(m.tls ? '250-test\r\n250 AUTH PLAIN' : '250-test\r\n250 STARTTLS');
				else if (c === 'STARTTLS') {
					say('220 los');
					s.removeAllListeners('data');
					m.tls = true;
					attach(new tls.TLSSocket(s, { isServer: true, secureContext: ctx }));
					return;
				} else if (c.startsWith('AUTH PLAIN')) {
					m.auth = Buffer.from(l.slice(11), 'base64').toString();
					say(m.auth.endsWith('\0geheim') ? '235 ok' : '535 falsch');
				} else if (c.startsWith('RCPT TO')) {
					m.to = l;
					say('250 ok');
				} else if (c === 'DATA') {
					inData = true;
					say('354 los');
				} else if (c === 'QUIT') {
					say('221 tschuess');
					s.end();
				} else say('250 ok');
			}
		});
	};
	attach(first);
	first.write('220 test ESMTP\r\n');
}

describe('Mailversand über SMTP', () => {
	let M: typeof import('../src/lib/server/mailer');
	beforeAll(async () => {
		execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k'), '-out', join(dir, 'c'), '-days', '2', '-subj', '/CN=localhost'], { stdio: 'ignore' });
		const ctx = tls.createSecureContext({ key: readFileSync(join(dir, 'k')), cert: readFileSync(join(dir, 'c')) });
		server = net.createServer((s) => serve(s, ctx));
		await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
		delete process.env.MAIL_OUTBOX_DIR;
		Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String((server.address() as net.AddressInfo).port), SMTP_USER: 'noreply@example.org', SMTP_PASSWORD: 'geheim', SMTP_FROM: 'noreply@example.org', SMTP_INSECURE_TLS: 'true' });
		M = await import('../src/lib/server/mailer');
	});
	afterAll(() => {
		server.close();
		rmSync(dir, { recursive: true, force: true });
		for (const k of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM', 'SMTP_INSECURE_TLS']) delete process.env[k];
	});

	it('meldet sich verschlüsselt an und stellt die Mail zu', async () => {
		expect(await M.verifyMailServer()).toBeNull();
		await M.sendMail({ to: 'mitglied@example.org', subject: 'Bestätigung für Jörg', text: 'Hallo, das ist ein Test.' });
		expect(got).toHaveLength(1);
		expect(got[0].tls).toBe(true);
		expect(got[0].to).toContain('mitglied@example.org');
		expect(got[0].data).toContain('noreply@example.org');
		expect(got[0].data).toMatch(/Subject: =\?UTF-8\?/);
	});

	it('falsches Passwort: verständliche Meldung ohne Zugangsdaten', async () => {
		process.env.SMTP_PASSWORD = 'verkehrt';
		const e = await M.verifyMailServer();
		expect(e).toBeTruthy();
		expect(e).not.toContain('verkehrt');
	});
});
