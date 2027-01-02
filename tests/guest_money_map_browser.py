"""Money Map UI regression with synthetic-only records and no real bank access."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[1]
assets=root.parent/'.bank-info-dev'/'.private-banking-assets'
source='https://synthetic-money-map.test'

def check_money_map(page,width):
    page.evaluate("""()=>{effectiveBalance=()=>state.balance;state.balance=1000;state.bills=[{id:'b1',name:'Synthetic rent',frequency:'monthly',dueDate:plusDays(day(),3),amount:400}];state.paidOccurrences=[];state.manualTransactions=[];state.paychecks=[];state.essentialSpending=0;state.moneyPlanning=guestMoneyPlanning.read({});switchPage('money-map')}""")
    view=page.locator('#view-money-map')
    view.locator('#fp-mm-tab-scenarios').click()
    view.get_by_role('button',name='Use workspace amounts').click()
    view.locator('#fp-mm-tab-overview').click()
    before=page.evaluate('JSON.stringify(state)')
    expect(view.locator('.fp-mm-value')).to_have_text('$600.00')
    expect(view.locator('.fp-mm-details')).to_contain_text('$1,000.00')
    expect(view.locator('.fp-mm-details')).to_contain_text('$400.00')
    expect(view.locator('.fp-mm-legend')).to_contain_text('40.0%')
    expect(view.locator('.fp-mm-legend')).to_contain_text('60.0%')
    expect(view.locator('[data-personal-spending]')).to_contain_text('01/10/2027 to 01/31/2027')
    expect(view.locator('#fp-mm-pane-overview')).to_be_visible()
    for key in ['allocations','scenarios','saved','goals','reserves','overview']:
        view.locator('#fp-mm-tab-'+key).click()
        expect(view.locator('#fp-mm-pane-'+key)).to_be_visible()
        expect(view.locator('#fp-mm-tab-'+key)).to_have_attribute('aria-selected','true')
        assert view.evaluate('e=>e.scrollWidth<=e.clientWidth+2'),(width,key)
    view.get_by_role('button',name='View breakdown').click()
    expect(view.locator('#fp-mm-pane-allocations .guest-plan-diagram')).to_be_visible()
    expect(view.locator('.fp-mm-allocation-group')).to_have_count(3)
    view.get_by_role('button',name='Monthly bills').click()
    expect(view.locator('.guest-plan-focus input')).to_be_focused()
    view.locator('.guest-plan-focus').get_by_role('button',name='Done').click()
    view.get_by_role('button',name='What-if',exact=True).click()
    expect(view.locator('#fp-mm-pane-scenarios')).to_be_visible()
    view.get_by_label('Purchase to compare ($)',exact=True).fill('700')
    expect(view.locator('.guest-plan-impact')).to_contain_text('-$100.00')
    view.get_by_label('Unexpected expense ($)',exact=True).fill('700')
    expect(view.locator('.fp-mm-primary')).to_contain_text('Planning shortfall')
    expect(view.locator('.fp-mm-primary')).to_have_class('fp-mm-primary fp-mm-shortfall')
    view.get_by_role('button',name='Use workspace amounts').click()
    expect(view.locator('.fp-mm-value')).to_have_text('$600.00')
    view.get_by_role('button',name='Available now',exact=True).click()
    expect(view.locator('.fp-mm-primary')).to_contain_text('Flexible now')
    view.get_by_role('button',name='Projected',exact=True).click()
    view.locator('#fp-mm-tab-goals').click()
    expect(view.locator('#fp-mm-pane-goals')).to_contain_text('No savings goals yet')
    view.get_by_role('button',name='Add goal',exact=True).click()
    expect(view.get_by_label('Goal name',exact=True)).to_be_focused()
    view.locator('#fp-mm-tab-overview').focus()
    view.locator('#fp-mm-tab-overview').press('ArrowRight')
    expect(view.locator('#fp-mm-pane-allocations')).to_be_visible()
    view.get_by_role('button',name='How it works').click()
    expect(view.locator('#fp-mm-help')).to_be_visible()
    view.get_by_role('button',name='How it works').click()
    expect(view.locator('#fp-mm-help')).to_be_hidden()
    view.locator('#fp-mm-tab-overview').click()
    page.evaluate("document.documentElement.classList.add('dark')")
    assert view.evaluate('e=>e.scrollWidth<=e.clientWidth+2'),width
    page.evaluate("document.documentElement.classList.remove('dark')")
    assert page.evaluate('JSON.stringify(state)')==before

def verify(browser,width):
    ctx=browser.new_context(viewport={'width':width,'height':900},timezone_id='America/New_York')
    errors=[]
    ctx.route('**/*',lambda r:r.abort())
    def frontend(route):
        body=(root/'guest-demo.html').read_text(encoding='utf8')
        body=body.replace('</head>','<style>'+(assets/'css/tailwind.css').read_text(encoding='utf8')+'</style></head>')
        route.fulfill(content_type='text/html',body=body)
    ctx.route(source+'/**',frontend)
    ctx.route('https://cdn.tailwindcss.com/**',lambda r:r.fulfill(content_type='application/javascript',body='window.tailwind={config:{}}'))
    ctx.route('https://cdn.jsdelivr.net/**',lambda r:r.fulfill(content_type='application/javascript',body=(assets/'chart.js').read_bytes()))
    ctx.route('https://cdnjs.cloudflare.com/**',lambda r:r.fulfill(content_type='text/css',body=''))
    page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
    page.clock.set_fixed_time('2027-01-10T12:00:00Z')
    page.goto(source,wait_until='domcontentloaded')
    page.locator('#fp-mm-tab-overview').wait_for(state='attached')
    check_money_map(page,width)
    assert not errors,errors
    ctx.close()
    print(f'{root.name}: {width}px synthetic Money Map modes, navigation, dates, allocations, scenario, goal editor and no writes passed',flush=True)

if __name__=='__main__':
    with sync_playwright() as p:
        browser=p.chromium.launch(channel='chrome',args=['--disable-background-networking'])
        for width in (1280,390,320):verify(browser,width)
        browser.close()
