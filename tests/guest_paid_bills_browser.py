"""Isolated, fictional data-only test of the paid bills UX."""
from pathlib import Path
from playwright.sync_api import sync_playwright

def route_guest(route):
    if route.request.url == "http://localhost/guest":
        route.fulfill(path="guest-demo.html", content_type="text/html")
    elif route.request.url.startswith(("https://cdn.tailwindcss.com", "https://cdn.jsdelivr.net", "https://cdnjs.cloudflare.com")):
        route.continue_()
    else:
        route.abort()

def test_paid_flow(browser, width, motion):
    page=browser.new_page(viewport={"width": width, "height": 900}, reduced_motion=motion)
    errors=[]
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", route_guest)
    page.goto("http://localhost/guest", wait_until="load", timeout=60000)
    page.locator("#guest-banner-dismiss").click()
    page.evaluate("""()=>{state.balance=1500;state.bills=Array.from({length:12},(_,i)=>({id:'test-'+i,name:'Fictional bill '+i,category:'Utilities',dueDate:plusDays(monthKey(day())+'-01',i),frequency:'monthly',amount:25+i}));state.paidOccurrences=[];state.paychecks=[];selectedMonth=monthKey(day());$('bills-month-select').value=selectedMonth;guestStorage.setItem('budget',JSON.stringify(state));render()}""")
    row=page.locator('#bills-table-body tr[data-occurrence-key]').nth(3)
    key=row.get_attribute('data-occurrence-key')
    row.locator('[data-bill-action="toggle"]').scroll_into_view_if_needed()
    before=page.evaluate('scrollY')
    row.locator('[data-bill-action="toggle"]').click()
    target=page.locator('#bills-table-body tr[data-occurrence-key="'+key+'"]')
    assert target.locator('.guest-paid-message').inner_text()=='Bill Paid!'
    assert target.locator('.guest-paid-detail').count()==5
    assert page.evaluate('Math.abs(scrollY-'+str(before)+')')<30, 'payment forced scroll'
    assert page.locator('#guest-paid-bills-count').inner_text()=='0'
    assert page.evaluate('(key)=>state.paidOccurrences.includes(key)',key)
    if motion=="no-preference":
        page.wait_for_timeout(2100)
        assert target.locator('td').count()==7
        assert target.evaluate("(row)=>row.classList.contains('guest-paid-glow')")
    page.wait_for_timeout(1200 if motion=="no-preference" else 2300)
    assert target.count()==0
    assert page.locator('#guest-paid-bills-count').inner_text()=='1'
    assert page.evaluate('Math.abs(scrollY-'+str(before)+')')<200,'auto-scroll after flight'
    page.locator('#guest-paid-bills-btn').click()
    assert page.locator('#guest-paid-bills-dialog').is_visible()
    assert page.locator('#guest-paid-bills-list .guest-paid-card').count()==1
    assert page.locator('#guest-paid-bills-list .guest-paid-card').inner_text().find('Fictional bill 3')>=0
    page.locator('#guest-paid-bills-list [data-bill-action="toggle"]').click()
    assert page.locator('#guest-paid-bills-count').inner_text()=='0'
    assert page.locator('#guest-paid-bills-list').inner_text()=='No paid bills for this month.'
    assert target.count()==1
    assert not page.evaluate('(key)=>state.paidOccurrences.includes(key)',key)
    page.locator('#guest-paid-bills-close').click()
    page.reload(wait_until="load")
    assert page.locator('#guest-paid-bills-count').inner_text()=='0'
    assert page.locator('#bills-table-body tr[data-occurrence-key="'+key+'"]').count()==1
    assert not errors, errors
    print(f"PASS {width}px {motion}: payment animation, no forced scroll, undo, persisted state")
    page.close()

if __name__=="__main__":
    with sync_playwright() as p:
        browser=p.chromium.launch(headless=True)
        test_paid_flow(browser,1280,"no-preference")
        test_paid_flow(browser,390,"reduce")
        browser.close()
