"""Synthetic-only forecast regression; no real user records, bank APIs or network access."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root=Path(__file__).resolve().parents[1]
assets=root.parent/'.bank-info-dev'/'.private-banking-assets'
source='https://synthetic-forecast.test'

def check_forecast(page,width):
    page.evaluate("""()=>{
      effectiveBalance=()=>state.balance;
      state.balance=1000;state.paidOccurrences=[];state.manualTransactions=[];state.travelPlans=[];
      state.bills=[{id:'b1',name:'Synthetic rent',frequency:'monthly',dueDate:plusDays(day(),3),amount:1200}];
      state.paychecks=[{id:'p1',date:plusDays(day(),1),status:'actual',amount:100},{id:'p2',date:plusDays(day(),2),status:'potential',amount:200}];
      switchPage('projection');
    }""")
    # Filter controls use the existing projection period.
    page.locator('#fp-chart-controls button').filter(has_text='7 days').click()
    card=page.locator('#fp3-forecast-info')
    expect(card.locator('.fp3-title')).to_have_text('Financial Forecast')
    expect(card.locator('.fp3-period')).to_have_text('Next 7 days')
    expect(card.locator('#fp3-ending-balance')).to_have_text(page.evaluate('money(-100)'))
    expect(card.locator('.fp3-status-danger')).to_contain_text('01/13/2027')
    expect(card.locator('.fp3-reason')).to_contain_text('Synthetic rent')
    expect(card.locator('.fp3-scenario-row')).to_contain_text('$100.00')
    before=page.evaluate('JSON.stringify(state)')
    card.locator('.fp3-compare').click()
    expect(card.locator('.fp3-compare')).to_have_attribute('aria-pressed','true')
    assert page.evaluate('chart.data.datasets.length')==2
    assert page.evaluate('chart.data.datasets[1].data.at(-1)')==100
    assert page.evaluate('chart.data.datasets[0].data.at(-1)')==-100
    card.locator('summary').click()
    assert card.locator('details').evaluate('el=>el.open')
    page.locator('#fp-chart-controls button').filter(has_text='30 days').click()
    expect(card.locator('.fp3-period')).to_have_text('Next 30 days')
    assert card.locator('details').evaluate('el=>el.open')
    assert card.locator('.fp3-table tbody tr').count()==31
    page.locator('#fp-chart-controls button').filter(has_text='7 days').click()
    assert page.evaluate('JSON.stringify(state)')==before
    page.evaluate("document.documentElement.classList.add('dark')")
    assert card.evaluate('el=>el.scrollWidth<=el.clientWidth+1'),width
    assert card.locator('.fp3-hero').evaluate('el=>el.scrollWidth<=el.clientWidth+1'),width
    page.evaluate('state.balance=2000;renderChart()')
    expect(card.locator('.fp3-status-good')).to_contain_text('Projected expenses covered')
    expect(card.locator('#fp3-ending-balance')).to_have_text('$900.00')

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
    page=ctx.new_page()
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.clock.set_fixed_time('2027-01-10T12:00:00Z')
    page.goto(source,wait_until='domcontentloaded')
    page.locator('#fp3-forecast-info').wait_for(state='attached')
    check_forecast(page,width)
    assert not errors,errors
    ctx.close()
    print(f'{root.name}: {width}px forecast, deficit, scenario, details and safe-state passed',flush=True)

if __name__=='__main__':
    with sync_playwright() as p:
        browser=p.chromium.launch(channel='chrome',args=['--disable-background-networking'])
        for width in (1280,390,320):
            verify(browser,width)
        browser.close()

