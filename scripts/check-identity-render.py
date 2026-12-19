#!/usr/bin/env python3
"""Rendered-page check: what a reader sees on /v2/domain for "Deutsche Telekom" with DE.

The data can carry the set-aside markers while the page renders none of them, which happened
on 18 December: the JSON had the note on every map-derived row and the served page showed
"Official Name: Telekom Shop" under DEUTSCHE TELEKOM AG. This reads the rendered text, not
the JSON that produced it.

  python3 scripts/check-identity-render.py
"""
import json, os, subprocess, sys, time, urllib.request
from websocket import create_connection

PORT = 8097
srv = subprocess.Popen(['node', os.path.join(os.path.dirname(__file__), 'serve-local.mjs')],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
chrome = subprocess.Popen(['google-chrome', '--headless=new', '--no-sandbox', '--disable-gpu',
                           '--hide-scrollbars', '--remote-debugging-port=9333',
                           '--user-data-dir=/tmp/cprof-identity', 'about:blank'],
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
ws = None
try:
    for _ in range(40):
        try:
            urllib.request.urlopen('http://127.0.0.1:9333/json/version', timeout=1); break
        except Exception: time.sleep(0.5)
    tgt = json.load(urllib.request.urlopen('http://127.0.0.1:9333/json/list', timeout=2))[0]
    ws = create_connection(tgt['webSocketDebuggerUrl'], timeout=120)
    i = [0]
    def cmd(method, **params):
        i[0] += 1
        ws.send(json.dumps({'id': i[0], 'method': method, 'params': params}))
        while True:
            m = json.loads(ws.recv())
            if m.get('id') == i[0]: return m.get('result', {})
    cmd('Page.enable'); cmd('Runtime.enable')
    cmd('Emulation.setDeviceMetricsOverride', width=1440, height=1600, deviceScaleFactor=1, mobile=False)
    cmd('Page.navigate', url='http://127.0.0.1:%d/v2/domain' % PORT)
    time.sleep(2.5)
    cmd('Runtime.evaluate', expression="document.getElementById('q').value='Deutsche Telekom';document.getElementById('country').value='DE';document.getElementById('f').requestSubmit();")
    text = ''
    for _ in range(40):
        time.sleep(0.7)
        r = cmd('Runtime.evaluate', expression="document.body.innerText", returnByValue=True)
        text = (r.get('result', {}) or {}).get('value') or ''
        if 'Official Name' in text and ('SET ASIDE' in text.upper()): break
    low = text.lower()
    problems = []
    # the row label "Map Record Set Aside" also contains the words, so counting matters:
    # each map-derived row carries its own marker line, and there must be several of them.
    marker = 'set aside this value belongs to the map record'
    marked = low.count(marker)
    if marked < 4:
        problems.append('only %d row(s) carry the inline set-aside marker (expected at least 4: website, phone, opening hours, address); the map-derived rows are not marked for a reader' % marked)
    if 'official name: deutsche telekom ag' not in low:
        problems.append('the rendered page does not show "Official Name: DEUTSCHE TELEKOM AG"')
    if marked < 4:
        pass
    if 'official name: telekom shop' in low:
        problems.append('the rendered page still shows "Official Name: Telekom Shop" under the registry entity')
    if problems:
        print('FAIL — rendered identity page:')
        for p in problems: print('  - ' + p)
        sys.exit(1)
    print('PASS — the rendered page shows the registry name and marks every set-aside row.')
finally:
    try:
        if ws: ws.close()
    except Exception: pass
    chrome.terminate(); srv.terminate()
