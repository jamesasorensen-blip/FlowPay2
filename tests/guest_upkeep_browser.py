"""Synthetic-only browser checks for the Upkeep dashboard and planning record behavior."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[1]
assets=root.parent/'.bank-info-dev'/'.private-banking-assets'
source='https://synthetic-upkeep.test'

def check_upkeep(page,width):
    view=page.locator('#view-upkeep')
    page.evaluate("""()=>{state.moneyPlanning=guestMoneyPlanning.read({});switchPage('upkeep')}""")
    expect(view.locator('.fp-up-empty')).to_have_count(2)
    expect(view.locator('.fp-up-hero')).to_contain_text('$0.00')
    page.evaluate("""()=>{const a=(id,name,category)=>({id,name,category,make:'',model:'',condition:'Good',warranty:'',receipt:'',notes:'',purchased:'',warrantyEnds:'',supportEnds:'',price:0,replacement:0,usage:10,life:0,annualUses:0,annualCosts:0});const t=(id,assetId,name,offset,cost)=>({id,assetId,name,mode:'date',due:plusDays(day(),offset),at:0,interval:0,cost,reference:'',complete:false});state.moneyPlanning={...guestMoneyPlanning.read({}),assets:[a('up1','Synthetic laptop','Electronics'),a('up2','Synthetic bicycle','Custom'),a('up3','Synthetic phone','Phone')],tasks:[t('task1','up1','Cleaning',6,7500),t('task2','up2','Tune-up',15,4500)],reserves:[{id:'res1',kind:'upkeep',sourceId:'task1',name:'Synthetic upkeep reserve',amount:3000,date:day(),approved:false,expenseId:''}],services:[{id:'s1',assetId:'up1',name:'Diagnostic',provider:'Synthetic shop',location:'',date:plusDays(day(),-5),usage:10,items:'',parts:0,labor:3500,fees:0,warranty:'',experience:'',receipt:'',notes:'',status:'verified',taskId:''}],quotes:[{id:'q1',assetId:'up1',name:'Cleaning',provider:'Synthetic shop',date:day(),cost:7500,notes:'',status:'quote'}]};if(!guestMoneyPlanning.validate(state.moneyPlanning))throw Error('Invalid synthetic setup');switchPage('upkeep');}""")
    before=page.evaluate('JSON.stringify(state)')
    expect(view.locator('.fp-up-hero')).to_contain_text('$120.00')
    expect(view.locator('.fp-up-hero')).to_contain_text('$30.00')
    expect(view.locator('#fp-up-pane-overview .fp-up-asset')).to_have_count(3)
    expect(view.locator('#fp-up-pane-overview .fp-up-preview-row')).to_have_count(2)
    expect(view.locator('#fp-up-pane-overview .fp-up-preview-row').first).to_contain_text('Cleaning')
    assert view.locator('.fp-up-hero > div').first.evaluate("e=>getComputedStyle(e).backgroundColor") in ('rgba(0, 0, 0, 0)','transparent')
    for key in ['assets','maintenance','history','quotes','compare','overview']:
        view.locator('#fp-up-tab-'+key).click()
        expect(view.locator('#fp-up-pane-'+key)).to_be_visible()
        assert view.evaluate('e=>e.scrollWidth<=e.clientWidth+2'),(width,key)
    view.locator('#fp-up-pane-overview .fp-up-asset').first.click()
    expect(view.locator('.guest-plan-asset-detail')).to_contain_text('Synthetic laptop')
    expect(view.locator('.fp-up-filter')).to_contain_text('Synthetic laptop')
    view.locator('#fp-up-tab-maintenance').click()
    expect(view.locator('.fp-up-task-row')).to_have_count(1)
    view.locator('.fp-up-task-row summary').click()
    view.locator('.fp-up-task-row').get_by_role('button',name='Record service').click()
    expect(view.locator('#fp-up-pane-history')).to_be_visible()
    expect(view.locator('#fp-up-pane-history form').get_by_label('Comparable service name')).to_have_value('Cleaning')
    expect(view.locator('#fp-up-pane-history form').get_by_label('Complete scheduled task')).to_have_value('task1')
    view.locator('#fp-up-tab-quotes').click()
    expect(view.locator('#fp-up-pane-quotes')).to_contain_text('Synthetic shop')
    view.locator('.fp-up-filter button').click()
    view.locator('#fp-up-tab-maintenance').click()
    expect(view.locator('.fp-up-task-row')).to_have_count(2)
    view.locator('#fp-up-tab-compare').click()
    expect(view.locator('#fp-up-pane-compare fieldset')).to_have_count(3)
    view.locator('.fp-up-primary').click()
    expect(view.locator('#fp-up-pane-assets form').get_by_label('Asset name')).to_be_focused()
    assert page.evaluate('JSON.stringify(state)')==before
    view.locator('#fp-up-tab-overview').click()
    page.evaluate("document.documentElement.classList.add('dark')")
    assert view.evaluate('e=>e.scrollWidth<=e.clientWidth+2'),width
    page.evaluate("document.documentElement.classList.remove('dark')")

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
    page.locator('#fp-up-tab-overview').wait_for(state='attached')
    check_upkeep(page,width)
    assert not errors,errors
    ctx.close()
    print(f'{root.name}: {width}px synthetic Upkeep navigation, empty/modal, dates, record actions, theme, no state writes passed',flush=True)

if __name__=='__main__':
    with sync_playwright() as p:
        browser=p.chromium.launch(channel='chrome',args=['--disable-background-networking'])
        for width in (1280,390,320):verify(browser,width)
        browser.close()
