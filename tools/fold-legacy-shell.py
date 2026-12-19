#!/usr/bin/env python3
"""Fold the legacy root pages (/, /sources, /cli) into the v2 shell.

The three root pages still carried the old read/watches/sources header, so the site had
two shells: a rail on /v2/* and an old top bar on the pages a visitor lands on first.
This puts the same rail on them without touching their content or behaviour.

How it does that without the two stylesheets fighting:
  public/styles.css  ->  public/styles.legacy.css   every selector scoped under .legacy
and the legacy <main>..</main><footer>..</footer> is wrapped in <div class="legacy">,
inside the v2 .shell/.main. The page keeps its own look; the rail and the page furniture
come from the v2 stylesheet.

Idempotent: a page that already has class="shell" is left alone.

    python3 tools/fold-legacy-shell.py
"""
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUB = os.path.join(ROOT, 'public')

# ---------- 1. scope the legacy stylesheet ----------

def split_blocks(css):
    """Yield (prelude, body, is_at_rule) for each top-level block, plus raw text."""
    i = 0
    n = len(css)
    while i < n:
        while i < n and css[i] in ' \t\r\n':
            i += 1
        if i >= n:
            break
        if css.startswith('/*', i):
            j = css.find('*/', i + 2)
            j = n if j < 0 else j + 2
            yield ('comment', css[i:j], False)
            i = j
            continue
        brace = css.find('{', i)
        if brace < 0:
            yield ('raw', css[i:], False)
            break
        prelude = css[i:brace].strip()
        depth = 0
        j = brace
        while j < n:
            if css[j] == '{':
                depth += 1
            elif css[j] == '}':
                depth -= 1
                if depth == 0:
                    break
            j += 1
        body = css[brace + 1:j]
        yield ('block', (prelude, body), prelude.startswith('@'))
        i = j + 1


def scope_selector(sel):
    sel = sel.strip()
    if not sel:
        return sel
    # :root and html/body carry the page's own variables and background; the v2 shell
    # owns the page now, so those stay global and are not scoped.
    if sel in (':root', 'html', 'body', '*'):
        return sel
    if sel.startswith('html ') or sel.startswith('body '):
        return sel
    if sel.startswith('@'):
        return sel
    if sel.startswith('.legacy'):
        return sel
    return '.legacy ' + sel


def scope_css(css, nested=False):
    out = []
    for kind, payload, is_at in split_blocks(css):
        if kind == 'comment' or kind == 'raw':
            out.append(payload)
            continue
        prelude, body = payload
        if prelude.startswith('@media') or prelude.startswith('@supports'):
            out.append(prelude + ' {' + scope_css(body, nested=True) + '}')
        elif prelude.startswith('@'):
            # @font-face, @keyframes: left exactly as they are
            out.append(prelude + ' {' + body + '}')
        else:
            sels = ','.join(scope_selector(s) for s in prelude.split(','))
            out.append(sels + ' {' + body + '}')
    return '\n'.join(out)


css = open(os.path.join(PUB, 'styles.css'), encoding='utf-8').read()
scoped = ('/* generated from styles.css by tools/fold-legacy-shell.py — do not edit by hand;\n'
          '   every selector is scoped under .legacy so the v2 shell and the legacy page\n'
          '   content can share one document without overwriting each other. */\n'
          + scope_css(css))
open(os.path.join(PUB, 'styles.legacy.css'), 'w', encoding='utf-8').write(scoped)

# ---------- 2. the v2 rail ----------

RAIL = '''<div class="shell">
  <aside class="rail">
    <div class="brand">
      <span class="glyph">◈</span>
      <span>
        <span class="name">FARKO</span><br />
        <span class="tag">public-source intelligence</span>
      </span>
    </div>
    <nav class="nav">
      <span class="group">OVERVIEW</span>
      <a href="/v2/overview">Intelligence Overview</a>
      <a href="/v2/search">Unified Search</a>
      <span class="group">IDENTIFIERS</span>
      <a href="/v2/username">Username</a>
      <a href="/v2/name">Name</a>
      <a href="/v2/email">Email</a>
      <a href="/v2/phone">Phone</a>
      <a href="/"%(report_current)s>Domain &amp; report</a>
      <span class="group">INFRASTRUCTURE</span>
      <a href="/">Corporate</a>
      <span class="group">INTELLIGENCE</span>
      <a href="/v2/graph">Investigation Graph</a>
      <span class="group">OPERATIONS</span>
      <a href="/v2/monitor">Monitoring</a>
      <a href="/sources"%(sources_current)s>Data Sources</a>
      <a href="/cli"%(cli_current)s>Command Line</a>
      <a href="/v2/settings">Settings</a>

    </nav>
  </aside>

  <div class="main">
'''

TOP = '''    <div class="topbar">
      <div>
        <div class="crumb">%(crumb)s</div>
        <h1>%(title)s</h1>
      </div>
      <div class="env">free sources · no paid keys</div>
    </div>

'''

PAGES = {
    'index.html': {'crumb': 'Identifiers', 'title': 'Domain &amp; report', 'current': 'report'},
    'sources.html': {'crumb': 'Operations', 'title': 'Data Sources', 'current': 'sources'},
    'cli.html': {'crumb': 'Operations', 'title': 'Command Line', 'current': 'cli'},
}


def fold(name, meta):
    path = os.path.join(PUB, name)
    html = open(path, encoding='utf-8').read()
    if 'class="shell"' in html:
        return 'already folded'
    head, _, rest = html.partition('<body>')
    body, _, tail = rest.rpartition('</body>')
    if not body:
        return 'no body'
    # the legacy page furniture the rail replaces
    body = re.sub(r'<header class="top">.*?</header>\s*', '', body, flags=re.S)
    body = re.sub(r'<nav class="nav">.*?</nav>\s*', '', body, flags=re.S)
    # stylesheets: the v2 system, then the scoped legacy sheet
    head = re.sub(r'<link rel="stylesheet" href="/styles\.css[^"]*"\s*/?>',
                  '<link rel="stylesheet" href="/v2/styles.css?v=4" />\n'
                  '<link rel="stylesheet" href="/styles.legacy.css?v=1" />', head)
    if 'styles.legacy.css' not in head:
        head = head.replace('</head>', '<link rel="stylesheet" href="/styles.legacy.css?v=1" />\n</head>')
    flags = {
        'report_current': ' aria-current="page"' if meta['current'] == 'report' else '',
        'sources_current': ' aria-current="page"' if meta['current'] == 'sources' else '',
        'cli_current': ' aria-current="page"' if meta['current'] == 'cli' else '',
    }
    out = head + '<body>\n' + RAIL % flags + TOP % meta + '<div class="legacy">\n' + body.strip() + '\n</div>\n  </div>\n</div>\n</body>' + tail
    open(path, 'w', encoding='utf-8').write(out)
    return 'folded'


for name, meta in PAGES.items():
    print(name, fold(name, meta))
