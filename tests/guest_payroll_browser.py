"""Synthetic calculator UI regression. No real user data or network calls."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import json
root=Path(__file__).resolve().parents[1]
assets=root.parent/'.bank-info-dev'/'.private-banking-assets'
source='https://synthetic-payroll.test'

def open_calculator(page):
    page.evaluate("switchPage('dashboard')")
    if not page.locator('#guest-calculator-drawer').is_visible():
        page.locator('#guest-calculator-open').click()
    form=page.locator('#form-paycheck-calc')
    expect(form.locator('#fp-pay-tab-budget')).to_be_visible()
    return form

def check_tabs(page,width):
    form=open_calculator(page)
    for key in ['budget','profiles','hours','taxes','breakdown','terms','compare']:
        form.locator('#fp-pay-tab-'+key).click()
        expect(form.locator('#fp-pay-pane-'+key)).to_be_visible()
        expect(form.locator('#fp-pay-tab-'+key)).to_have_attribute('aria-selected','true')
        assert form.locator('.fp-pay-panel:visible').count()==1
        assert form.evaluate('e=>e.scrollWidth<=e.clientWidth+2'),(width,key)
    form.locator('#fp-pay-tab-budget').focus()
    form.locator('#fp-pay-tab-budget').press('ArrowRight')
    expect(form.locator('#fp-pay-pane-profiles')).to_be_visible()
    page.evaluate("document.documentElement.classList.add('dark')")
    assert form.evaluate('e=>e.scrollWidth<=e.clientWidth+2'),width
    page.evaluate("document.documentElement.classList.remove('dark')")
    return form

def wait_save(page,private):
    if private:
        assert page.evaluate('privateConfirmSave()')

def save_default(page,form,private):
    baseline=page.evaluate('JSON.stringify([state.balance,state.bills,state.paychecks,state.paidOccurrences])')
    form.locator('#fp-pay-default-state').select_option('NC')
    form.locator('#fp-pay-save-default').click()
    expect(form.locator('.fp-pay-residence-status')).to_have_text('Saved default: North Carolina.')
    expect(form.locator('#calc-state-select')).to_have_value('NC')
    wait_save(page,private)
    assert page.evaluate('state.payrollPreferences.defaultState')=='NC'
    assert page.evaluate('JSON.stringify([state.balance,state.bills,state.paychecks,state.paidOccurrences])')==baseline
    page.reload(wait_until='domcontentloaded')
    if private:
        from private_browser_persistence import wait_ready
        wait_ready(page)
    form=open_calculator(page)
    expect(form.locator('#fp-pay-default-state')).to_have_value('NC')
    expect(form.locator('#calc-state-select')).to_have_value('NC')
    return form

def check_profile_and_pay(page,form,private):
    form.locator('#calc-source-name').fill('Synthetic employer')
    form.locator('#calc-pay-date').fill('01/10/2027')
    form.locator('#calc-pay-mode').select_option('flat')
    expect(form.locator('#fp-pay-tab-hours')).to_be_hidden()
    form.locator('#calc-flat-amount').fill('1000')
    expect(form.locator('#preview-net')).to_have_text('$819.73')
    form.locator('#calc-state-select').select_option('TX')
    form.locator('#fp-pay-tab-profiles').click()
    form.get_by_role('button',name='Save employer profile',exact=True).click()
    expect(form.locator('#fp-pay-pane-profiles')).to_contain_text('Employer profile saved for Synthetic employer.')
    wait_save(page,private)
    assert page.evaluate('state.payrollPreferences.defaultState')=='NC'
    page.reload(wait_until='domcontentloaded')
    if private:
        from private_browser_persistence import wait_ready
        wait_ready(page)
    form=open_calculator(page)
    expect(form.locator('#calc-state-select')).to_have_value('TX')
    expect(form.locator('#fp-pay-default-state')).to_have_value('NC')
    # Select new employer; the old profile must not leak into this one.
    form.locator('#fp-pay-tab-profiles').click()
    form.get_by_label('Saved employer',exact=True).select_option('')
    expect(form.locator('#calc-state-select')).to_have_value('NC')
    form.locator('#calc-source-name').fill('New synthetic employer')
    form.locator('#calc-pay-date').fill('01/10/2027')
    form.locator('#calc-pay-mode').select_option('flat')
    form.locator('#calc-flat-amount').fill('1000')
    form.locator('#fp-pay-tab-compare').click()
    expect(form.locator('#fp-pay-pane-compare')).to_contain_text('Two weekly checks combined net')
    expect(form.locator('#preview-net')).to_have_text('$819.73')
    form.locator('#fp-pay-tab-breakdown').click()
    expect(form.locator('#fp-pay-pane-breakdown')).to_contain_text('Federal income tax')
    form.locator('#fp-pay-tab-budget').click()
    form.locator('#calc-type-actual-btn').click()
    form.locator('#fp-pay-tab-terms').click()
    expect(form.locator('#btn-submit-paycheck')).to_be_enabled()
    invalid=form.evaluate("e=>[...e.querySelectorAll(':invalid')].map(e=>e.validationMessage)")
    assert not invalid,invalid
    form.locator('#btn-submit-paycheck').click()
    expect(page.locator('#guest-calculator-drawer')).not_to_be_visible(timeout=15000)
    assert page.evaluate("state.paychecks.some(p=>p.name==='New synthetic employer'&&p.amount===819.73)")
    wait_save(page,private)
    form=open_calculator(page)
    form.locator('#fp-pay-clear-default').click()
    expect(form.locator('.fp-pay-residence-status')).to_have_text('Default removed.')
    wait_save(page,private)
    assert page.evaluate("!state.payrollPreferences.defaultState")
    assert page.evaluate("state.paychecks.some(p=>p.name==='New synthetic employer')")
    page.reload(wait_until='domcontentloaded')
    if private:
        from private_browser_persistence import wait_ready
        wait_ready(page)
    form=open_calculator(page)
    expect(form.locator('#fp-pay-default-state')).to_have_value('')
    expect(form.locator('#calc-state-select')).to_have_value('TX')
    form.locator('#fp-pay-tab-profiles').click()
    form.get_by_label('Saved employer',exact=True).select_option('')
    expect(form.locator('#calc-state-select')).to_have_value('')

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
    page=ctx.new_page();page.on('pageerror',lambda e:(errors.append(str(e)),print("PAGE ERROR",e,flush=True)))
    page.clock.set_fixed_time('2027-01-02T12:00:00Z')
    page.goto(source,wait_until='domcontentloaded')
    form=check_tabs(page,width)
    form=save_default(page,form,False)
    check_profile_and_pay(page,form,False)
    assert not errors,errors
    ctx.close()
    print(f'Guest {width}px: tabs, default save/reload/clear, employer override and paycheck save passed',flush=True)

if __name__=='__main__':
    with sync_playwright() as p:
        browser=p.chromium.launch(channel='chrome',args=['--disable-background-networking'])
        for width in (1280,390,320):verify(browser,width)
        browser.close()
