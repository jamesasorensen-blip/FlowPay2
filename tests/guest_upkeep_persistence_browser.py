"""Synthetic staging upgrade test: existing budget survives, planning saves, approved reserve accounting."""
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from guest_upkeep_browser import assets,root,source
import json
with sync_playwright() as p:
    browser=p.chromium.launch(channel='chrome',args=['--disable-background-networking'])
    ctx=browser.new_context(viewport={'width':1280,'height':900},timezone_id='America/New_York')
    ctx.route('**/*',lambda r:r.abort())
    def frontend(route):
        body=(root/'guest-demo.html').read_text(encoding='utf8')
        body=body.replace('</head>','<style>'+(assets/'css/tailwind.css').read_text(encoding='utf8')+'</style></head>')
        route.fulfill(content_type='text/html',body=body)
    ctx.route(source+'/**',frontend)
    ctx.route('https://cdn.tailwindcss.com/**',lambda r:r.fulfill(content_type='application/javascript',body='window.tailwind={config:{}}'))
    ctx.route('https://cdn.jsdelivr.net/**',lambda r:r.fulfill(content_type='application/javascript',body=(assets/'chart.js').read_bytes()))
    ctx.route('https://cdnjs.cloudflare.com/**',lambda r:r.fulfill(content_type='text/css',body=''))
    old={'balance':1000,'bills':[{'id':'legacy-rent','name':'Existing rent','frequency':'monthly','dueDate':'2027-01-18','amount':100}],'paychecks':[{'id':'legacy-pay','name':'Existing income','date':'2027-01-20','status':'potential','amount':125}],'paidOccurrences':[],'manualTransactions':[],'includedNextMonthBillIds':[]}
    ctx.add_init_script("if(location.origin==="+json.dumps(source)+"&&!localStorage.getItem('flowpay_guest_v2:budget'))localStorage.setItem('flowpay_guest_v2:budget',"+json.dumps(json.dumps(old))+");")
    page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('dialog',lambda d:d.accept())
    page.clock.set_fixed_time('2027-01-10T12:00:00Z')
    page.goto(source,wait_until='domcontentloaded')
    page.locator('#fp-up-tab-overview').wait_for(state='attached')
    # Real local storage in an isolated synthetic origin; all network blocked.
    before=page.evaluate('JSON.stringify([state.balance,state.bills,state.paychecks,state.paidOccurrences,state.manualTransactions])')
    assert page.evaluate('state.balance')==1000
    safe_before=page.evaluate('safeBreakdown().safe')
    page.evaluate("switchPage('upkeep')")
    view=page.locator('#view-upkeep')
    view.locator('.fp-up-primary').click()
    asset_form=view.locator('#fp-up-pane-assets form')
    asset_form.get_by_label('Asset name').fill('Synthetic owned laptop')
    asset_form.get_by_role('button',name='Save',exact=True).click()
    expect(view.locator('#fp-up-pane-assets .fp-up-asset')).to_have_count(1)
    assert page.evaluate("JSON.parse(localStorage.getItem('flowpay_guest_v2:budget')).moneyPlanning.assets[0].name")=='Synthetic owned laptop'
    view.locator('#fp-up-tab-maintenance').click()
    view.locator('#fp-up-pane-maintenance summary').filter(has_text='Schedule maintenance').click()
    form=view.locator('#fp-up-pane-maintenance form')
    form.locator('select').first.select_option(label='Synthetic owned laptop')
    form.get_by_label('Service or replacement').fill('Synthetic service')
    form.get_by_label('Due date or season start').fill('2027-01-18')
    form.get_by_label('Estimated cost ($)').fill('40')
    form.get_by_role('button',name='Save',exact=True).click()
    expect(view.locator('.fp-up-task-row')).to_have_count(1)
    assert page.evaluate('safeBreakdown().safe')==safe_before
    view.locator('.fp-up-task-row summary').click()
    view.locator('.fp-up-task-row').get_by_role('button',name='Propose reserve').click()
    mm=page.locator('#view-money-map')
    expect(mm).to_be_visible()
    expect(mm.locator('#fp-mm-pane-reserves')).to_be_visible()
    expect(mm.get_by_role('button',name='Approve',exact=True)).to_be_visible()
    assert page.evaluate('safeBreakdown().safe')==safe_before
    mm.get_by_role('button',name='Approve',exact=True).click()
    expect(mm.get_by_role('button',name='Release',exact=True)).to_be_visible()
    assert page.evaluate('safeBreakdown().safe')==safe_before-40
    assert page.evaluate('safeBreakdown().reserveTotal')==40
    assert page.evaluate('JSON.stringify([state.balance,state.bills,state.paychecks,state.paidOccurrences,state.manualTransactions])')==before
    page.reload(wait_until='domcontentloaded')
    assert page.evaluate('JSON.stringify([state.balance,state.bills,state.paychecks,state.paidOccurrences,state.manualTransactions])')==before
    assert page.evaluate('state.moneyPlanning.assets[0].name')=='Synthetic owned laptop'
    assert page.evaluate('state.moneyPlanning.tasks[0].name')=='Synthetic service'
    assert page.evaluate('state.moneyPlanning.reserves[0].approved')
    assert page.evaluate('safeBreakdown().safe')==safe_before-40
    page.evaluate("guestRecovery.validate(guestRecovery.capture(localStorage))")
    page.evaluate("switchPage('money-map')")
    mm.locator('#fp-mm-tab-saved').click()
    mm.get_by_label('Scenario name',exact=True).fill('Synthetic baseline')
    mm.get_by_role('button',name='Save scenario',exact=True).click()
    expect(mm.locator('#fp-mm-pane-saved')).to_contain_text('Synthetic baseline')
    mm.locator('#fp-mm-tab-goals').click()
    mm.get_by_role('button',name='Add goal',exact=True).click()
    mm.get_by_label('Goal name',exact=True).fill('Synthetic goal')
    mm.get_by_label('Target ($)',exact=True).fill('150')
    mm.locator('#fp-mm-pane-goals form').get_by_role('button',name='Save',exact=True).click()
    expect(mm.locator('#fp-mm-pane-goals')).to_contain_text('Synthetic goal')
    page.reload(wait_until='domcontentloaded')
    assert page.evaluate('state.moneyPlanning.scenarios[0].name')=='Synthetic baseline'
    assert page.evaluate('state.moneyPlanning.goals[0].target')==15000
    assert page.evaluate('JSON.stringify([state.balance,state.bills,state.paychecks,state.paidOccurrences,state.manualTransactions])')==before
    page.evaluate("switchPage('upkeep')")
    expect(view.locator('.fp-up-hero')).to_contain_text('$40.00')
    view.locator('#fp-up-tab-maintenance').click()
    view.locator('.fp-up-task-row summary').click()
    view.locator('.fp-up-task-row').get_by_role('button',name='Record service').click()
    form=view.locator('#fp-up-pane-history form')
    form.get_by_label('Business or mechanic').fill('Synthetic provider')
    form.get_by_label('Labor ($)').fill('40')
    form.get_by_role('button',name='Save',exact=True).click()
    assert page.evaluate('state.moneyPlanning.tasks[0].complete')
    assert page.evaluate('safeBreakdown().safe')==safe_before
    assert page.evaluate('JSON.stringify([state.balance,state.bills,state.paychecks,state.paidOccurrences,state.manualTransactions])')==before
    assert not errors,errors
    print('Guest upgrade: legacy budget preserved through new asset, schedule, reserve approval, reload, backup validation, service completion and reserve release',flush=True)
    ctx.close();browser.close()
