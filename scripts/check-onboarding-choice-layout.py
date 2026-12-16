"""Focused local onboarding layout check; never connects to a Production URL.
Usage: AGENT_BROWSER=/path/to/agent-browser python3 scripts/check-onboarding-choice-layout.py http://127.0.0.1:4191
The isolated fixture must expose ?screen=<onboarding screen> using real components/styles.
"""
import json
import os
import subprocess
import sys
from urllib.parse import urlparse

base = sys.argv[1]
assert urlparse(base).hostname in ('localhost', '127.0.0.1')
browser = os.environ.get('AGENT_BROWSER', 'agent-browser')
def call(*args):
    return subprocess.check_output([browser, '--session', 'scenik-choice-review', *args], text=True).strip()

count = 0
screens = ['priorities', 'moods', 'themes', 'discover', 'extra_time', 'companions', 'detours', 'occasions', 'ready']
if len(sys.argv) > 2:
    assert sys.argv[2] in screens
    screens = [sys.argv[2]]
for screen in screens:
    call('open', base + '/?screen=' + screen)
    call('wait', '.onboarding-question-footer')
    for width, height in [(320, 568), (393, 852), (430, 932)]:
        call('set', 'viewport', str(width), str(height))
        for text_size in (16, 32):
            data = json.loads(call('eval', '''(() => {
              document.documentElement.style.fontSize = '%dpx';
              const shell = document.querySelector('.onboarding-question,.onboarding-reveal');
              shell.style.paddingTop='59px'; shell.style.paddingBottom='34px';
              const content=shell.querySelector('.onboarding-preview-content');
              content.scrollTop=content.scrollHeight;
              window.scrollTo(40,40); document.body.scrollLeft=40;
              const button=shell.querySelector('footer .onboarding-primary-action');
              const rows=[...shell.querySelectorAll('.onboarding-choice-row')];
              const bounds=rows.map(r=>{const b=r.getBoundingClientRect();return {left:b.left,width:b.width,height:b.height,top:b.top,bottom:b.bottom}});
              const rect=content.getBoundingClientRect();
              return {error:document.body.dataset.error||null, documentWidth:document.documentElement.scrollWidth,
                bodyWidth:document.body.scrollWidth,x:scrollX,y:scrollY,rootX:document.documentElement.scrollLeft,
                ctaBottom:button.getBoundingClientRect().bottom,ctaTop:button.getBoundingClientRect().top,
                contentHeight:content.clientHeight, contentBottom:rect.bottom, contentTop:rect.top,
                contentScrollHeight:content.scrollHeight,
                contentPaddingBottom:parseFloat(getComputedStyle(content).paddingBottom),
                scrollable:getComputedStyle(content).overflowY, rows:bounds,
                revealHeight:shell.querySelector('.profile-reveal')?.getBoundingClientRect().height};
            })()''' % text_size))
            assert not data['error'], data
            assert data['documentWidth'] <= width and data['bodyWidth'] <= width, data
            assert data['x'] == data['y'] == data['rootX'] == 0, data
            assert abs(data['ctaBottom'] - (height - 34)) < 1, data
            assert data['contentHeight'] > 0 and data['contentBottom'] <= data['ctaTop'], data
            assert data['scrollable'] == 'auto', data
            rows = data['rows']
            if rows:
                assert all(r['height'] >= 4*text_size - 1 for r in rows), data
                assert all(abs(r['left']-rows[0]['left']) < 1 and abs(r['width']-rows[0]['width']) < 1 for r in rows), data
                assert all(a['bottom'] <= b['top'] for a,b in zip(rows,rows[1:])), data
                assert rows[-1]['bottom'] <= data['contentBottom'] + 1, data
                if screen in ('moods','themes'): assert len(rows) == 8, data
                if screen == 'discover': assert len(rows) == 9, data
                if screen == 'companions' and height >= 852 and text_size == 16:
                    assert data['contentScrollHeight'] <= data['contentHeight'] + 1, data
                    assert abs(rows[-1]['bottom'] - (data['contentBottom'] - data['contentPaddingBottom'])) < 1, data
            if screen == 'ready' and height >= 852 and text_size == 16:
                assert data['revealHeight'] > 320, data
            count += 1
            print(f'PASS {screen} {width}x{height} text={text_size}', flush=True)
print(f'{count} onboarding layout/accessibility cases passed')
