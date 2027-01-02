"""Private-banking Money Map regression using only local synthetic Worker and frontend."""
import os, subprocess, time, socket
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from guest_money_map_browser import check_money_map
os.environ['FLOWPAY_BROWSER_FRONTEND']='http://127.0.0.1:18800'
os.environ['FLOWPAY_BROWSER_FIXTURE']='http://127.0.0.1:18799'
from private_browser_persistence import reset_fixture,route_front,make_worker_router,auth_stub,wait_ready,BROWSER_HOST,API_HOST
root=Path(__file__).resolve().parents[1]
def wait(port,process):
    for _ in range(100):
        if process.poll() is not None: raise RuntimeError('Synthetic server stopped')
        try:
            with socket.create_connection(('127.0.0.1',port),timeout=.1): return
        except OSError: time.sleep(.1)
    raise RuntimeError('Synthetic server did not start')
for port in (18800,18799):
    with socket.socket() as probe:
        assert probe.connect_ex(('127.0.0.1',port))!=0,'port in use'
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
            page=ctx.new_page()
            page.on('pageerror',lambda e:errors.append(str(e)))
            # The fixture uses real-current token expiry. Use relative dates in the Money Map test.
            page.goto('https://'+BROWSER_HOST+'/private-banking',wait_until='domcontentloaded')
            wait_ready(page)
            page.clock.set_fixed_time('2027-01-10T12:00:00Z')
            check_money_map(page,width)
            assert not errors,errors
            assert not [r for r in requests if r['method'] in ('PUT','POST','DELETE') and r['path'].startswith('/user-data')],requests
            if width==1280:
                # Reload fixture data after the in-memory navigation checks, then save real synthetic records.
                page.reload(wait_until='domcontentloaded')
                wait_ready(page)
                page.evaluate("switchPage('money-map')")
                mm=page.locator('#view-money-map')
                baseline=page.evaluate("JSON.stringify([state.balance,state.bills,state.paychecks,state.paidOccurrences,state.manualTransactions])")
                safe=page.evaluate('safeBreakdown().safe')
                mm.locator('#fp-mm-tab-saved').click()
                mm.get_by_label('Scenario name',exact=True).fill('Synthetic redesign scenario')
                mm.get_by_role('button',name='Save scenario',exact=True).click()
                assert page.evaluate('privateConfirmSave()')
                mm.locator('#fp-mm-tab-goals').click()
                mm.get_by_role('button',name='Add goal',exact=True).click()
                mm.get_by_label('Goal name',exact=True).fill('Synthetic redesign goal')
                mm.get_by_label('Target ($)',exact=True).fill('150')
                mm.get_by_label('Monthly contribution ($)',exact=True).fill('10')
                mm.locator('#fp-mm-pane-goals form').get_by_role('button',name='Save',exact=True).click()
                assert page.evaluate('privateConfirmSave()')
                goal=mm.locator('.fp-mm-goal-row').filter(has_text='Synthetic redesign goal')
                goal.get_by_role('button',name='Propose reserve',exact=True).click()
                assert page.evaluate('privateConfirmSave()')
                assert page.evaluate('safeBreakdown().safe')==safe
                mm.locator('#fp-mm-tab-reserves').click()
                reserve=mm.locator('#fp-mm-pane-reserves article').filter(has_text='Synthetic redesign goal')
                reserve.get_by_role('button',name='Approve',exact=True).click()
                page.locator('.flowpay-confirmation[open] button[value=confirm]').click()
                assert page.evaluate('privateConfirmSave()')
                page.reload(wait_until='domcontentloaded');wait_ready(page)
                assert page.evaluate("state.moneyPlanning.scenarios.some(s=>s.name==='Synthetic redesign scenario')")
                assert page.evaluate("state.moneyPlanning.goals.some(g=>g.name==='Synthetic redesign goal'&&g.target===15000)")
                assert page.evaluate("state.moneyPlanning.reserves.some(r=>r.name==='Synthetic redesign goal'&&r.approved)")
                assert page.evaluate('safeBreakdown().safe')==safe-10
                assert page.evaluate("JSON.stringify([state.balance,state.bills,state.paychecks,state.paidOccurrences,state.manualTransactions])")==baseline
                assert not errors,errors
                print('Private synthetic scenario, goal, reserve approval, reload, original budget preserved',flush=True)
            ctx.close()
            print(f'Private banking authenticated synthetic Money Map navigation passed: {width}px, no navigation writes',flush=True)
        browser.close()
finally:
    for process in (front,fixture):
        process.terminate()
        process.wait(timeout=10)
