# End-to-end test of the tables_pwa app against a local Nextcloud (see setup-nextcloud.sh):
# log in through Nextcloud's form, open a table, reload offline from the service worker
# (rows read-only), reconnect, edit a row and check the edit on the server.
#   pip install playwright && python test/e2e/nextcloud_app.py
import json, os, sys, base64, urllib.request
from playwright.sync_api import sync_playwright
NC = os.environ.get('NC_URL', 'http://localhost:8090')
USER = os.environ.get('NC_USER', 'alice')
PASS = os.environ.get('NC_PASS', 'Alice-Pass-123')
APP = NC + '/index.php/apps/tables_pwa/'
OUT = os.environ.get('OUT_DIR', '/tmp/')
CHROME = os.environ.get('CHROME')  # optional browser executable
errs = []
def api(path, method='GET', body=None):
    req = urllib.request.Request(NC + path, method=method, data=json.dumps(body).encode() if body else None,
        headers={'Authorization': 'Basic ' + base64.b64encode(f'{USER}:{PASS}'.encode()).decode(), 'Content-Type': 'application/json', 'Accept': 'application/json'})
    return json.loads(urllib.request.urlopen(req).read())

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 780}, device_scale_factor=2, locale='zh-TW')
    page = ctx.new_page()
    page.on('console', lambda m: errs.append(f'{m.type}: {m.text}') if m.type in ('error', 'warning') or 'Content Security' in m.text else None)
    page.on('pageerror', lambda e: errs.append(f'pageerror: {e}'))
    page.on('requestfailed', lambda r: errs.append(f'FAILED {r.url} {r.failure}'))
    page.goto(APP)
    # Nextcloud redirects to its login form
    page.wait_for_selector('input[name=user]', timeout=30000)
    page.fill('input[name=user]', USER)
    page.fill('input[name=password]', PASS)
    page.click('button[type=submit]')
    page.wait_for_url('**/apps/tables_pwa/**', timeout=60000)
    page.click('.header-btn[aria-label=選單]')
    page.wait_for_selector('.nav-item:not(.child) .emoji', timeout=30000)
    page.wait_for_selector('.nav-item .meta span', timeout=30000)  # a row count: the list is loaded
    labels = page.eval_on_selector_all('.nav-item .label', 'els => els.map(e => e.textContent)')
    print('nav:', labels)
    page.screenshot(path=OUT + 'nc-01-nav.png')
    first_table = page.locator('.nav-section .nav-item:not(.child):has(.meta span)').first  # a table with rows
    first_table.click()
    page.wait_for_selector('.grid-row:not(.head) .cell.first span:not(.placeholder)', timeout=30000)
    print('status:', page.inner_text('.statusline').replace('\n', ' | '))
    page.screenshot(path=OUT + 'nc-02-table.png')
    for _ in range(40):
        if page.evaluate('() => navigator.serviceWorker.controller !== null'): break
        page.wait_for_timeout(500)
    print('sw scope:', page.evaluate('() => navigator.serviceWorker.getRegistration().then(r => r && r.scope)'))

    # offline: reload from the SW cache; rows open read-only
    ctx.set_offline(True)
    page.reload()
    page.wait_for_selector('.statusline:has-text("離線中")', timeout=15000)
    try:
        page.wait_for_selector('.grid-row:not(.head) .cell.first span:not(.placeholder)', timeout=10000)
    except Exception:
        page.screenshot(path=OUT + 'nc-offline-fail.png'); print('offline body:', page.inner_text('body')[:300].replace('\n',' | ')); print(errs[-6:]); raise
    page.click('.grid-row:not(.head) >> nth=0')
    page.wait_for_selector('.modal .notice:has-text("目前離線")')
    offline_readonly = page.locator('.modal footer button:has-text("儲存")').count() == 0
    print('offline read-only:', offline_readonly)
    page.screenshot(path=OUT + 'nc-03-offline-readonly.png')
    page.click('.modal footer button:has-text("關閉")')

    # online again: edit goes straight to the server
    ctx.set_offline(False)
    page.wait_for_selector('.statusline:not(:has-text("離線中"))', timeout=15000)
    page.click('.grid-row:not(.head) >> nth=0')
    page.wait_for_selector('.modal footer button:has-text("儲存")')
    heading = page.inner_text('.modal header h2')
    inp = page.locator('.modal input[type=text]').first
    old = inp.input_value()
    inp.fill(old + '（線上修改）')
    page.click('.modal footer button:has-text("儲存")')
    page.wait_for_selector('.modal', state='detached', timeout=20000)
    rid = int(heading.split('#')[1])
    row = api(f'/index.php/apps/tables/api/1/rows/{rid}')
    print('server row after edit:', [d['value'] for d in row['data']][:2], 'lastEditBy', row['lastEditBy'])
    b.close()
print('console problems:', errs[:12])
assert offline_readonly, 'rows must be read-only offline'
assert '（線上修改）' in row['data'][0]['value'], 'edit did not reach the server'
assert not [e for e in errs if 'Content Security' in e], 'CSP violations'
print('OK')
