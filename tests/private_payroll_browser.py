"""Isolated synthetic private banking calculator UI/persistence regression."""
from pathlib import Path
import os, socket, subprocess, time
from playwright.sync_api import sync_playwright
from guest_payroll_browser import check_tabs, save_default, check_profile_and_pay
os.environ['FLOWPAY_BROWSER_FRONTEND']='http://127.0.0.1:18800'
os.environ['FLOWPAY_BROWSER_FIXTURE']='http://127.0.0.1:18799'
from private_browser_persistence import reset_fixture, route_front, make_worker_router, auth_stub, wait_ready, BROWSER_HOST, API_HOST, fixture_state
root=Path(__file__).resolve().parents[1]
def wait(port,process):
    for _ in range(100):
        assert process.poll() is None
        try:
            with socket.create_connection(('127.0.0.1',port),timeout=.1):return
        except OSError:time.sleep(.1)
    raise RuntimeError('Synthetic server did not start')
for port in (18800,18799):
    with socket.socket() as probe:assert probe.connect_ex(('127.0.0.1',port))!=0,'port in use'
env={**os.environ,'PORT':'18800','FLOWPAY_FULL_GUEST_STAGING':'true',
     'FLOWPAY_BANKING_ORIGIN':'https://'+BROWSER_HOST,'FLOWPAY_BANKING_API':'https://'+API_HOST,
     'FLOWPAY_BANKING_SUPABASE_URL':'https://example.supabase.co','FLOWPAY_BANKING_SUPABASE_KEY':'sb_publishable_synthetic'}
fixture=subprocess.Popen(['node','cloudflare/tests/browser-fixture-server.mjs'],cwd=root,env={**os.environ,'PORT':'18799'})
front=subprocess.Popen(['node','server.js'],cwd=root,env=env)
try:
    wait(18799,fixture);wait(18800,front)
    with sync_playwright() as p:
        browser=p.chromium.launch(channel='chrome',args=['--disable-background-networking'])
        for width in (1280,390,320):
            token=reset_fixture(legacy=False)['token']
            requests=[];errors=[]
            ctx=browser.new_context(viewport={'width':width,'height':900},timezone_id='America/New_York')
            ctx.route('**/*',lambda r:r.abort())
            ctx.route('https://'+BROWSER_HOST+'/**',route_front)
            ctx.route('https://'+BROWSER_HOST+'/private-assets/supabase.js',lambda r:r.fulfill(status=200,content_type='text/javascript',body=auth_stub(token)))
            ctx.route('https://'+API_HOST+'/**',make_worker_router(requests,{}))
            page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
            page.goto('https://'+BROWSER_HOST+'/private-banking',wait_until='domcontentloaded')
            wait_ready(page)
            form=check_tabs(page,width)
            form=save_default(page,form,True)
            check_profile_and_pay(page,form,True)
            assert not errors,errors
            ctx.close()
            print(f'Private {width}px: tabs, default save/reload/clear, employer override and paycheck save passed',flush=True)
        browser.close()
finally:
    for process in (front,fixture):
        process.terminate();process.wait(timeout=10)
