#!/usr/bin/env python3
"""Schalter je Funktion im echten Browser (D-098): Startstellung, kurzes Menü, Kartenstart, Umschalten in der Verwaltung.
Läuft NACH dem Rauchtest (nutzt dessen Datenbank; der gespeicherte Schalterstand wird am Ende wiederhergestellt):
    TEST_DATABASE_URL=postgres://… python3 scripts/funktionen-check.py [Ordner für Bildschirmfotos]"""
import hashlib, json, os, secrets, subprocess, sys, time, urllib.request
import psycopg2
from playwright.sync_api import sync_playwright

DB = os.environ['TEST_DATABASE_URL']
SHOTS = sys.argv[1] if len(sys.argv) > 1 else None
APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = 'http://127.0.0.1:3996'
AXE = open(os.path.join(APP, 'node_modules/axe-core/axe.min.js')).read()
env = dict(os.environ, DATABASE_URL=DB, APP_URL=BASE, ORIGIN=BASE, APP_SECRET='smoke-test-secret-'.ljust(48, 'x'), PORT='3996', SCHEDULER='off',
           BACKUP_DIR='/tmp/kd-smoke-backups', TILES_DIR='/tmp/kd-smoke-tiles', TURN_ENABLED='false', NO_PROXY='127.0.0.1,localhost', no_proxy='127.0.0.1,localhost')
fails = 0

def check(ok, msg):
    global fails
    print(('OK    ' if ok else 'FEHL  ') + msg)
    if not ok: fails += 1

def shot(pg, name):
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True); pg.screenshot(path=os.path.join(SHOTS, name))

def axe(pg, name):
    pg.evaluate(AXE)
    v = pg.evaluate("axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }).then((r) => r.violations.map((x) => x.id + ': ' + x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')))")
    check(v == [], f'Barrierefreiheit {name} {v or ""}')

c = psycopg2.connect(DB); c.autocommit = True; q = c.cursor()
q.execute("select value from settings where key = 'features'")
before = q.fetchone()
q.execute("delete from settings where key = 'features'")
srv = subprocess.Popen(['node', 'build'], cwd=APP, env=env, stdout=open('/tmp/kd-funktionen-srv.log', 'w'), stderr=subprocess.STDOUT)
try:
    for _ in range(150):
        try: urllib.request.urlopen(BASE + '/healthz', timeout=2); break
        except Exception: time.sleep(0.2)
    def sess(email):
        t = secrets.token_urlsafe(32)
        q.execute("insert into sessions (id_hash, user_id, mfa_verified, expires_at) select %s, id, true, now() + interval '1 day' from users where email = %s", (hashlib.sha256(t.encode()).hexdigest(), email))
        return t
    q.execute("select u.email from users u join role_assignments r on r.user_id = u.id and r.role_key = 'superadmin' limit 1")
    admin = q.fetchone()[0]
    with sync_playwright() as p:
        b = p.chromium.launch()
        errors = []
        def person(email=None, w=390, h=844):
            ctx = b.new_context(viewport={'width': w, 'height': h}, is_mobile=w < 800, has_touch=w < 800, bypass_csp=True)
            if email: ctx.add_cookies([{'name': 'kd_session', 'value': sess(email), 'url': BASE}])
            pg = ctx.new_page(); pg.on('pageerror', lambda e: errors.append(f'{pg.url}: {e}'))
            return pg
        # ---------- Gast am Handy, Startstellung ----------
        g = person()
        g.goto(BASE + '/', wait_until='networkidle')
        check(g.locator('a[href*="marktplatz"], a[href="/veranstaltungen"], a[href*="partnerlinks"]').count() == 0, 'Startseite ohne Verweise auf gesperrte Bereiche')
        axe(g, 'Startseite'); shot(g, '1-start.png')
        g.click('.tabs a[href="/mehr"]'); g.wait_for_timeout(400)
        want = ['/veranstaltungen/heute', '/nachrichten/treffen/neu', '/warnungen', '/kompass']
        links = g.locator('dialog.sheet a').evaluate_all("(a) => a.map((x) => decodeURIComponent(x.getAttribute('href')))")
        check(all(any(l.endswith(x) for l in links) for x in want) and not any('marktplatz' in l or l == '/veranstaltungen' for l in links), f'Menü zeigt die vier offenen Bereiche')
        axe(g, 'Menü'); shot(g, '2-menue.png')
        g.goto(BASE + '/marktplatz', wait_until='networkidle')
        check(g.url == BASE + '/mehr?bald=1' and 'Kommt später' in g.inner_text('main'), 'Direkter Link führt zum Hinweis „Kommt später“')
        g.goto(BASE + '/veranstaltungen/heute', wait_until='networkidle')
        check(g.locator('#t-h').count() == 0 and g.locator('#o-h').count() == 1, '„Was machen wir heute?“ zeigt Orte, keine gesperrten Termine')
        # ---------- Kartenstart ----------
        g.goto(BASE + '/karte'); ask = g.locator('.ask'); ask.wait_for(timeout=10000)
        check('Wo soll es losgehen?' in ask.inner_text(), 'Kartenstart fragt „Wo soll es losgehen?“')
        check(g.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Karte passt am Handy in die Breite')
        check(g.locator('.livefab').count() == 0, 'Kein Live-Knopf')
        axe(g, 'Karte'); shot(g, '3-karte.png')
        g.click('.ask .secondary')
        g.wait_for_timeout(300)
        el = g.evaluate('document.activeElement.outerHTML.slice(0, 160)')
        check('type="search"' in el and ask.count() == 0, f'„Ort eingeben“ führt in die Suche {"" if "search" in el else el}')
        # ---------- Mitglied ----------
        m = person('dora@example.org')
        m.goto(BASE + '/profil', wait_until='networkidle')
        check(m.locator('.tiles a[href^="/marktplatz"], .tiles a[href="/radar"], .tiles a[href="/einladungen"], .tiles a[href="/profil/merkliste"]').count() == 0 and m.locator('.tiles a').count() >= 8, 'Mein Konto nur mit offenen Bereichen')
        m.goto(BASE + '/profil/benachrichtigungen', wait_until='networkidle')
        check(m.locator('input[type=checkbox][name=push_market]').count() == 0 and m.locator('input[type=checkbox][name=push_chat]').count() == 1, 'Benachrichtigungen nur für offene Bereiche')
        r = m.goto(BASE + '/admin/funktionen')
        check(r.status == 403, f'Mitglied kommt nicht an die Schalter ({r.status})')
        # ---------- Verwaltung schaltet um ----------
        a = person(admin, 1280, 900)
        a.goto(BASE + '/admin/funktionen', wait_until='networkidle')
        check(a.locator('input[value=team]:checked').count() == 10 and a.locator('input[value=aus]:checked').count() == 2, 'Startstellung: zehn „Nur Team“, zwei „Aus“')
        check(a.locator('input[value=an]:checked').count() == 0, 'Nichts versehentlich für alle an')
        a.check('input[name=marktplatz][value=an]', force=True); a.click('.save .btn'); a.wait_for_load_state('networkidle')
        check('1 von 12 für alle an' in a.inner_text('main'), 'Marktplatz gespeichert')
        shot(a, '4-schalter.png')
        g.goto(BASE + '/', wait_until='networkidle')
        check(g.locator('a[href*="marktplatz"]').count() > 0, 'Marktplatz erscheint sofort für alle')
        for pfad in ('/marktplatz', '/hilfe', '/hinweise'):
            a.goto(BASE + pfad, wait_until='networkidle')
            for w in (390, 1280):
                a.set_viewport_size({'width': w, 'height': 900})
                gap = a.evaluate("document.querySelector('.lead').getBoundingClientRect().top - document.querySelector('.head').getBoundingClientRect().bottom")
                check(gap >= 8, f'{pfad} ({w} px): Abstand unter dem Knopf {gap:.0f} px')
        check(errors == [], f'Keine Skriptfehler {errors[:3] or ""}')
        b.close()
finally:
    srv.terminate()
    q.execute("delete from settings where key = 'features'")
    if before: q.execute("insert into settings (key, value) values ('features', %s)", (json.dumps(before[0]),))
print(f'\n{fails} Fehler.' if fails else '\nFunktionen: alle Prüfungen bestanden.')
sys.exit(1 if fails else 0)
