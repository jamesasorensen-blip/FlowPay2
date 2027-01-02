"""Desktop/mobile browser persistence matrix for the synthetic private workspace.

Start the local frontend and synthetic Worker fixture first:
  npm run build:guest
  node cloudflare/tests/browser-fixture-server.mjs
  FLOWPAY_FULL_GUEST_STAGING=true ... node server.js

Then run: python tests/private_browser_persistence.py
All records, identities and API traffic are synthetic and local.
"""
import json
import os
from datetime import date, datetime, timezone
from time import perf_counter
import urllib.error
import urllib.request
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

FRONTEND = os.environ.get("FLOWPAY_BROWSER_FRONTEND", "http://127.0.0.1:8800")
FIXTURE = os.environ.get("FLOWPAY_BROWSER_FIXTURE", "http://127.0.0.1:8799")
BROWSER_HOST = "guest-staging.test"
API_HOST = "worker.example"
FINANCIAL = os.environ.get("TEST_FINANCIAL_ONLY") == "1"


for base in (FRONTEND, FIXTURE):
    origin = urlsplit(base)
    if origin.scheme != "http" or origin.hostname != "127.0.0.1" or origin.username or origin.password:
        raise ValueError("Browser fixture URLs must use local loopback")


def request_local(port_host, path, method="GET", body=None, headers=None, host=None):
    headers = dict(headers or {})
    if host:
        headers["Host"] = host
    request = urllib.request.Request(port_host + path, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(request) as response:
            return response.status, dict(response.headers), response.read()
    except urllib.error.HTTPError as error:
        return error.code, dict(error.headers), error.read()


def reset_fixture(legacy=False):
    size = "&size=4500" if os.environ.get("FLOWPAY_BROWSER_SCALE") == "4500" else ""
    status, _, body = request_local(FIXTURE, "/__reset?legacy=" + ("1" if legacy else "0") + size, "POST", b"{}")
    assert status == 200, body.decode()
    return json.loads(body)


def fixture_state():
    status, _, body = request_local(FIXTURE, "/__state")
    assert status == 200, body.decode()
    return json.loads(body)


def auth_stub(token):
    return """
      window.supabase = {createClient(){
        const session={access_token:%s,refresh_token:'synthetic',token_type:'bearer'};
        const ok=value=>Promise.resolve({data:value,error:null});
        return {auth:{
          onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),
          getSession:()=>ok({session}),
          signInWithPassword:()=>ok({session}),
          signOut:()=>ok({}),
          mfa:{
            getAuthenticatorAssuranceLevel:()=>ok({currentLevel:'aal2',
              currentAuthenticationMethods:[{method:'password'},{method:'totp'}]}),
            listFactors:()=>ok({totp:[{id:'synthetic-factor'}]}),
            challengeAndVerify:()=>ok({})
          }
        }};
      }};
    """ % json.dumps(token)


def route_front(route):
    path = urlsplit(route.request.url)
    target = path.path + (("?" + path.query) if path.query else "")
    status, headers, body = request_local(FRONTEND, target, route.request.method,
                                          route.request.post_data_buffer, route.request.headers, BROWSER_HOST)
    headers = {key: value for key, value in headers.items()
               if key.lower() not in {"content-length", "transfer-encoding", "content-encoding", "connection"}}
    route.fulfill(status=status, headers=headers, body=body)


def make_worker_router(requests, faults):
    def route_worker(route):
        request = route.request
        url = urlsplit(request.url)
        target = url.path + (("?" + url.query) if url.query else "")
        headers = {key: value for key, value in request.headers.items()
                   if key.lower() not in {"content-length", "host", "content-encoding"}}
        entry = {"method": request.method, "path": target,
                 "bytes": len(request.post_data_buffer or b"")}
        requests.append(entry)
        if request.method == "PUT" and target == "/user-data" and "expired" in faults:
            headers["authorization"] = "Bearer " + faults.pop("expired")
        if request.method == "PUT" and target == "/user-data" and faults.pop("fail", False):
            route.abort()
            return
        status, response_headers, body = request_local(FIXTURE, target, request.method,
                                                       request.post_data_buffer, headers)
        entry["responseBytes"] = len(body)
        response_headers = {key: value for key, value in response_headers.items()
                            if key.lower() not in {"content-length", "transfer-encoding", "content-encoding", "connection"}}
        route.fulfill(status=status, headers=response_headers, body=body)
    return route_worker


def wait_ready(page):
    page.locator('html[data-banking-authorized="true"]').wait_for(state="attached", timeout=10000)
    assert page.locator("#guest-save-status").inner_text() in ("All changes saved", "Private workspace")


def add_manual(page, name):
    page.evaluate("switchPage('guest-activity')")
    page.locator("#guest-tx-name").fill(name)
    page.locator("#guest-tx-amount").fill("12.34")
    page.locator("#guest-transaction-form button[type=submit]").click()


def manual_rows():
    records = fixture_state()["records"]
    return json.loads(records["flowpay_guest_v2:budget"])["manualTransactions"]


def planning_roundtrip(page, width, legacy):
    def show(key):
        page.evaluate("key => switchPage(key)", key)
        return page.locator("#view-" + key)

    def saved():
        assert page.evaluate("privateConfirmSave()")

    def reload():
        saved()
        page.reload(wait_until="domcontentloaded")
        wait_ready(page)
        return page.evaluate("state.moneyPlanning")

    def click(host, label):
        host.get_by_role("button", name=label, exact=True).click()

    def confirm():
        page.locator(".flowpay-confirmation[open] button[value=confirm]").click()
        saved()

    def capture(view, key):
        folder = os.environ.get("FLOWPAY_PLANNING_SHOTS")
        if folder and not legacy:
            page.evaluate("document.fonts.ready.then(() => true)")
            # Keep the fixed dock out of full-section captures. Retain it in viewport shots.
            page.evaluate("window.scrollTo(0,0)")
            page.screenshot(path=os.path.join(folder, f"{key}-{width}-viewport.png"), animations="disabled")
            view.screenshot(path=os.path.join(folder, f"{key}-{width}.png"), animations="disabled",
                            style="#fp-dock {visibility:hidden}")

    def form(view, title, fields):
        summary = view.locator("summary").and_(view.get_by_text(title, exact=True))
        summary.click()
        editor = summary.locator("..").locator("form")
        for label, value in fields.items():
            field = editor.get_by_label(label, exact=True)
            if label == "Asset":
                editor.locator("select").first.select_option(label=value)
            else:
                field.fill(value)
        if title == "Add or edit asset":
            editor.locator('input[type=file]').set_input_files("icon-192.png")
            expect(editor.get_by_text("Photo ready to save.", exact=True)).to_be_visible()
        click(editor, "Save")
        saved()
        summary.click()

    money = show("money-map")
    expect(page.get_by_text("Load fictional assets", exact=True)).to_have_count(0)
    expect(page.get_by_text("Try fictional scenario", exact=True)).to_have_count(0)
    assert page.evaluate("""() => {
        try { guestMoneyPlanning.sampleAssets(day(),plusDays); return false; }
        catch { return !guestMoneyPlanning.samplesAllowed(); }
    }""")
    period = page.evaluate("guestFormatDate(day()) + ' to ' + guestFormatDate(plusDays(plusMonths(day().slice(0,7)+'-01',1),-1))")
    label = money.locator("[data-personal-spending]")
    expect(label).to_contain_text(period)
    assert money.get_by_label("Planning period").locator("option:checked").text_content() == "Today to month-end"
    page.evaluate("""() => {
        const root=document.getElementById('view-money-map');
        const choice=[...root.querySelectorAll('select')].find(s=>s.querySelector('option[value="custom"]'));
        choice.value='custom';choice.dispatchEvent(new Event('change'));
    }""")
    def set_date(field, value):
        money.get_by_label(field, exact=True).evaluate("""(node,raw)=>{
            node.value=raw;
            node.dispatchEvent(new Event('input',{bubbles:true}));
            node.dispatchEvent(new Event('change'));
        }""", value)
    set_date("From", "2026-03-08")
    set_date("Through", "2026-11-01")
    expect(label).to_contain_text("03/08/2026 to 11/01/2026")
    set_date("Through", "")
    expect(label).to_have_count(0)
    money.get_by_label("Planning period").evaluate("(s)=>{s.value='month';s.dispatchEvent(new Event('change'))}")
    expect(label).to_contain_text(period)
    expect(money.locator(".fp-mm-details strong").first).to_have_text("$1,800.00")
    # Change the in-memory manual amount only. The fixture has $1,800 cached.
    page.evaluate("state.balance = 2050")
    show("money-map")
    assert page.evaluate("[state.balance, effectiveBalance()]") == [2050, 2050 if FINANCIAL and not legacy else 1800]
    expect(money.locator(".fp-mm-details strong").first).to_have_text("$2,050.00" if FINANCIAL and not legacy else "$1,800.00")
    page.evaluate("state.bankBalanceMode = 'manual'")
    show("money-map")
    expect(money.locator(".fp-mm-details strong").first).to_have_text("$2,050.00")
    page.reload(wait_until="domcontentloaded")
    wait_ready(page)
    show("money-map")
    capture(money, "money-map")
    money.locator("#fp-mm-tab-saved").click()
    money.get_by_label("Scenario name").fill("Baseline")
    click(money, "Save scenario")
    if legacy and os.environ.get("FLOWPAY_BROWSER_SCALE") == "4500":
        # The full legacy payload exceeds 500 KiB. Verify rejection before resetting the fixture.
        assert not page.evaluate("privateConfirmSave()")
        expect(page.locator("#guest-save-status")).to_contain_text("Workspace storage limit reached")
        expect(money.locator("p[role=status]").first).to_contain_text("Unable to confirm")
        assert page.evaluate("state.moneyPlanning.scenarios[0].name") == "Baseline"
        page.reload(wait_until="domcontentloaded")
        wait_ready(page)
        assert page.evaluate("state.moneyPlanning.scenarios") == []
        print("Oversized legacy save rejected", width, flush=True)
        return
    saved()
    money.locator("#fp-mm-tab-goals").click()
    form(money, "Add or edit goal", {"Goal name":"Bike", "Target ($)":"600", "Monthly contribution ($)":"100"})
    goal = money.locator("article").filter(has_text="Bike")
    money.locator("#fp-mm-tab-goals").click()
    click(goal, "Propose reserve")
    saved()
    assert page.evaluate("safeBreakdown().safe") == 1525
    money.locator("#fp-mm-tab-reserves").click()
    click(money, "Approve")
    confirm()
    data = reload()
    assert data["scenarios"][0]["name"] == "Baseline" and data["reserves"][0]["approved"]
    assert data["goals"][-1]["target"] == 60000
    assert page.evaluate("safeBreakdown().safe") == 1425
    show("money-map")
    money.locator("#fp-mm-tab-goals").click()
    click(goal.first, "Edit")
    money.get_by_label("Target ($)", exact=True).fill("700")
    click(money.locator("form").filter(has=page.get_by_label("Goal name")), "Save")
    data = reload()
    assert data["goals"][-1]["target"] == 70000 and not data["reserves"][0]["approved"]
    assert page.evaluate("safeBreakdown().safe") == 1525
    show("money-map")
    money.locator("#fp-mm-tab-goals").click()
    click(goal.first, "Remove")
    confirm()
    data = reload()
    assert len(data["goals"]) == 1 and not data["reserves"]

    upkeep = show("upkeep")
    expect(upkeep).to_contain_text("12/31/2026")
    form(upkeep, "Add or edit asset", {"Asset name":"Car", "Purchase price ($)":"1000", "Purchase date":"2026-03-08"})
    asset = reload()["assets"][-1]
    assert asset["price"] == 100000 and asset["photo"].startswith("data:image/jpeg;base64,")
    show("upkeep")
    capture(upkeep, "upkeep")
    car = upkeep.locator(".guest-plan-asset-card").filter(has_text="Car")
    car.click()
    expect(upkeep).to_contain_text("03/08/2026")
    detail = upkeep.locator(".guest-plan-asset-detail article").first
    click(detail, "Edit")
    upkeep.get_by_label("Purchase price ($)", exact=True).fill("1200")
    click(upkeep.locator("form").filter(has=page.get_by_label("Asset name")), "Save")
    assert reload()["assets"][-1]["price"] == 120000
    show("upkeep")
    car.click()
    form(upkeep, "Schedule maintenance", {"Asset":"Car", "Service or replacement":"Oil", "Due date or season start":"2026-12-30"})
    upkeep.get_by_text("Service and provider history", exact=True).click()
    form(upkeep, "Record service", {"Asset":"Car", "Comparable service name":"Oil", "Business or mechanic":"Garage",
                                    "Service date":"2026-11-01", "Parts ($)":"19.95"})
    upkeep.get_by_text("Quotes and comparable prices", exact=True).click()
    form(upkeep, "Add manual quote", {"Asset":"Car", "Same service name as the historical record":"Oil",
                                      "Provider":"Garage", "Quote date":"2026-12-15", "Total ($)":"25"})
    data = reload()
    assert data["tasks"][-1]["due"] == "2026-12-30"
    assert data["services"][0]["parts"] == 1995 and data["quotes"][0]["cost"] == 2500
    assert page.evaluate("safeBreakdown().safe") == 1525
    show("upkeep")
    car.click()
    click(detail, "Remove")
    confirm()
    data = reload()
    assert len(data["assets"]) == len(data["tasks"]) == 1 and not data["services"] and not data["quotes"]
    print("Planning round trip passed", width, "legacy" if legacy else "records", flush=True)



def run():
    requests = []
    errors = []
    observations = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome", args=["--disable-background-networking"])
        for width, height in [(1440, 1000), (390, 844)]:
            fixture = reset_fixture(legacy=True)
            faults = {}
            context = browser.new_context(viewport={"width": width, "height": height},
                                          timezone_id="UTC")
            context.route("**/*", lambda route: route.abort())
            context.route("https://" + BROWSER_HOST + "/**", route_front)
            context.route("https://" + API_HOST + "/**", make_worker_router(requests, faults))
            context.route("https://" + BROWSER_HOST + "/private-assets/supabase.js",
                          lambda route: route.fulfill(status=200, content_type="text/javascript",
                                                      body=auth_stub(fixture["token"])))
            page = context.new_page()
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.clock.set_fixed_time(datetime(2026, 12, 16, 16, tzinfo=timezone.utc))
            assert request_local(FIXTURE, "/__maintenance?enabled=1", "POST", b"{}")[0] == 204
            page.goto("https://" + BROWSER_HOST + "/private-banking", wait_until="domcontentloaded")
            expect(page.locator("#private-status")).to_contain_text("under maintenance")
            expect(page.locator('html[data-banking-authorized="true"]')).to_have_count(0)
            assert request_local(FIXTURE, "/__maintenance?enabled=0", "POST", b"{}")[0] == 204
            page.reload(wait_until="domcontentloaded")
            wait_ready(page)
            page.evaluate("switchPage('dashboard')")
            expect(page.locator("#display-balance")).to_have_text("$1,800.00")
            expect(page.locator("#safe-to-spend-amount")).to_have_text("$1,525.00")
            page.evaluate("switchPage('calendar')")
            expect(page.locator(".fc-hero")).to_contain_text("$2,240.00")
            if not FINANCIAL:
                planning_roundtrip(page, width, True)
            if os.environ.get("FLOWPAY_BROWSER_SCALE") != "4500":
                assert request_local(FIXTURE, "/__maintenance?enabled=1", "POST", b"{}")[0] == 204
                add_manual(page, "Maintenance retry")
                expect(page.locator("#guest-save-status")).to_contain_text("under maintenance")
                assert request_local(FIXTURE, "/__maintenance?enabled=0", "POST", b"{}")[0] == 204
                assert page.evaluate("window.privateConfirmSave()")
            reset_fixture()
            page.reload(wait_until="domcontentloaded")
            wait_ready(page)
            if FINANCIAL:
                expect(page.locator("html")).to_have_attribute("data-financial-only", "")
                expect(page.locator("#flowpay-balance-source")).to_contain_text("Bank updates paused")
                expect(page.locator("#private-accounts")).to_contain_text("03/08/2026, 6:30 AM")
                expect(page.locator("#private-accounts")).to_contain_text("$9,999.00")
                expect(page.locator("#private-connect")).to_be_hidden()
                expect(page.locator("#flowpay-balance-source")).not_to_contain_text("?")
                items = page.locator("#private-items")
                items.evaluate("el => {for(let p=el;p;p=p.parentElement) if(p.tagName==='DETAILS') p.open=true}")
                expect(items).to_be_visible()
                empty = items.locator("article").filter(has_text="Connection unavailable")
                history = items.locator("article").filter(has_text="Access revoked")
                expect(empty).to_contain_text("No accounts were imported")
                expect(history).to_contain_text("financial history is preserved")
                expect(history).not_to_contain_text("No accounts")
                expect(items.locator("button")).to_have_count(0)
                expect(items.locator(".bank-suspended span[aria-hidden=true]")).to_have_count(2)
                assert items.evaluate("el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth")
                items.evaluate("el => el.closest('details').open=false")
            planning_roundtrip(page, width, False)
            fixture = reset_fixture()
            started = perf_counter()
            page.goto("https://" + BROWSER_HOST + "/private-banking", wait_until="domcontentloaded")
            wait_ready(page)
            assert page.evaluate("typeof state === 'object' && state.balance === 1800")
            ready_ms = round((perf_counter() - started) * 1000)
            workspace_bytes = next(entry["responseBytes"] for entry in reversed(requests)
                                   if entry["method"] == "GET" and entry["path"] == "/user-data")
            page.evaluate("switchPage('dashboard')")
            expect(page.locator("#display-balance")).to_have_text("$1,800.00")
            expect(page.locator("#safe-to-spend-amount")).to_have_text("$1,525.00")
            page.evaluate("switchPage('calendar')")
            expect(page.locator(".fc-hero")).to_contain_text("$2,240.00")
            page.evaluate("switchPage('credit-debt')")
            logo = page.locator('#view-credit-debt img[src^="data:image/png"]')
            expect(logo.first).to_be_visible()
            assert logo.first.evaluate("(img) => img.complete && img.naturalWidth === 1")
            page.evaluate("switchPage('dashboard')")
            page.locator("#open-buffer-btn").click()
            page.locator("#buffer-input").fill("125.25")
            page.locator("#form-buffer button[type=submit]").click()
            expect(page.locator("#guest-save-status")).to_have_text("All changes saved")
            expect(page.locator("#safe-to-spend-amount")).to_have_text("$1,474.75")
            saved_budget = json.loads(fixture_state()["records"]["flowpay_guest_v2:budget"])
            assert saved_budget["emergencyBuffer"] == 125.25
            page.locator("#guest-pay-open").click()
            page.locator("#guest-pay-name").fill("Synthetic overtime")
            page.locator("#guest-pay-amount").fill("135.79")
            page.locator("#guest-pay-date").fill(page.evaluate("plusDays(day(),7)"))
            page.locator("#guest-pay-form").get_by_role("button", name="Save paycheck").click()
            expect(page.locator("#guest-pay-modal")).not_to_be_visible()
            budget = json.loads(fixture_state()["records"]["flowpay_guest_v2:budget"])
            assert [row["amount"] for row in budget["paychecks"] if row["name"] == "Synthetic overtime"] == [135.79]
            page.evaluate("switchPage('dashboard')")
            page.locator("#open-add-bill-btn").click()
            page.locator("#bill-name").fill("Synthetic utility")
            page.locator("#bill-amount").fill("42.67")
            page.locator("#bill-frequency").select_option("monthly")
            due = date.fromisoformat(page.evaluate("plusDays(day(),8)"))
            page.locator("#bill-due-date").fill(due.strftime("%m/%d/%Y"))
            page.locator("#form-bill button[type=submit]").click()
            expect(page.locator("#modal-bill")).not_to_be_visible()
            expect(page.locator("#guest-save-status")).to_have_text("All changes saved")
            budget = json.loads(fixture_state()["records"]["flowpay_guest_v2:budget"])
            assert [(row["amount"], row["frequency"]) for row in budget["bills"]
                    if row["name"] == "Synthetic utility"] == [(42.67, "monthly")]
            page.evaluate("switchPage('financial-insights')")
            insights = page.locator("#view-financial-insights")
            expect(insights.locator("[data-stats]")).to_contain_text("Personal expenses")
            # The scale fixture adds 15 posted December expenses of $5.00 through $5.14.
            extra_cents = sum(range(500, 515)) if os.environ.get("FLOWPAY_BROWSER_SCALE") == "4500" else 0
            expect(insights.locator("[data-stats]")).to_contain_text(f"${(1700 + extra_cents) / 100:.2f}")
            insights.locator('[data-destination="transactions"]').click()
            editor = insights.locator("[data-editor]")
            insights.locator("[data-search]").fill("Coffee")
            insights.locator(".finance-transaction").first.click()
            editor.get_by_role("button",name="Add participant").click()
            editor.get_by_label("Participant",exact=True).fill("Synthetic Alex")
            editor.get_by_label("Share",exact=True).fill("50")
            expect(editor).to_contain_text("Synthetic Alex $2.25")
            insights.locator("[data-preview]").click()
            with page.expect_response(lambda response: response.url.endswith("/finance-records") and
                                      response.request.method == "POST") as allocation:
                insights.locator("[data-changes] button").first.click()
            assert allocation.value.status == 200
            if insights.locator("[data-back]").is_visible():
                insights.locator("[data-back]").click()
            insights.locator("[data-search]").fill("Fictional reimbursement")
            insights.locator(".finance-transaction").first.click()
            insights.locator('[data-types] [data-tone="reimbursement"]').click()
            editor.get_by_role("button",name="Link payment").click()
            editor.get_by_label("Expense and participant").select_option(value=editor.get_by_role("option", name="Synthetic Alex", exact=False).get_attribute("value"))
            insights.locator("[data-preview]").click()
            expect(insights.locator("[data-changes]")).to_contain_text("Reimbursements and contributions")
            with page.expect_response(lambda response: response.url.endswith("/finance-records") and
                                      response.request.method == "POST") as reimbursement:
                insights.locator("[data-changes] button").first.click()
            assert reimbursement.value.status == 200
            if insights.locator("[data-back]").is_visible():
                insights.locator("[data-back]").click()
            insights.locator('[data-destination="rules"]').click()
            insights.locator("[data-new-rule]").click()
            insights.locator("[data-party]").fill("Corner Store")
            for _ in range(3):
                insights.locator("[data-next-step]").click()
            insights.locator("[data-rule]").click()
            with page.expect_response(lambda response: response.url.endswith("/finance-records") and
                                      response.request.method == "POST") as rule:
                insights.locator("[data-changes] button").first.click()
            assert rule.value.status == 200
            assert page.evaluate("state.finance.rules.at(-1).party") == "Corner Store"
            expect(insights.locator("[data-rule-cards]")).to_contain_text("Corner Store")
            insights.locator('[data-destination="transactions"]').click()
            insights.locator("[data-search]").fill("Corner Store")
            insights.locator(".finance-transaction").first.click()
            insights.locator('[data-types] [data-tone="transfer"]').click(timeout=5000)
            insights.locator("[data-preview]").click()
            with page.expect_response(lambda response: response.url.endswith("/finance-records") and
                                      response.request.method == "POST") as correction:
                insights.locator("[data-changes] button").first.click()
            assert correction.value.status == 200
            assert len(correction.value.request.post_data_buffer or b"") < 2000
            page.evaluate("switchPage('dashboard')")
            page.locator("#guest-tax-center-open").click()
            page.get_by_role("button",name="2026 tax planning").click()
            tax = page.locator('dialog[aria-labelledby="guest-tax-planning-title"]')
            tax.get_by_label("Federal paid ($)").first.fill("123.45")
            tax.get_by_label("State paid ($)").first.fill("42.10")
            tax.get_by_role("button",name="Save payment totals").click()
            expect(tax.locator("[data-save-status]")).to_contain_text("saved",ignore_case=True)
            saved_tax = fixture_state()["records"]["flowpay_guest_v2:tax-estimated-payments-2026"]
            assert json.loads(saved_tax)[0] == {"federal":12345,"state":4210}
            page.keyboard.press("Escape")
            page.keyboard.press("Escape")
            page.evaluate("switchPage('returns-refunds')")
            page.locator("#view-returns-refunds [data-add]").click()
            page.locator("#return-editor-name").fill("Synthetic backpack")
            page.locator("#return-editor-price").fill("53.21")
            page.locator("dialog[open]").last.get_by_role("button",name="Save",exact=True).click()
            expect(page.locator("#return-editor-name")).not_to_be_visible()
            saved_returns = json.loads(fixture_state()["records"]["flowpay_guest_v2:returns-v1"])
            assert [(purchase["name"],purchase["price"]) for purchase in saved_returns["purchases"]] == [("Synthetic backpack",5321)]
            page.evaluate("switchPage('money-map')")
            planning = page.locator("#view-money-map")
            planning.locator("#fp-mm-tab-goals").click()
            planning.get_by_text("Add or edit goal",exact=True).click()
            goal = planning.locator("form").filter(has=page.get_by_label("Goal name",exact=True))
            goal.get_by_label("Goal name").fill("Synthetic appliance reserve")
            goal.get_by_label("Target ($)",exact=True).fill("300.00")
            goal.get_by_label("Already saved ($)").fill("25.00")
            goal.get_by_label("Monthly contribution ($)").fill("50.00")
            faults["fail"] = True
            goal.get_by_role("button",name="Save",exact=True).click()
            expect(planning.locator("p[role=status]").first).to_contain_text("Unable to confirm")
            get_budget = lambda: json.loads(fixture_state()["records"]["flowpay_guest_v2:budget"])
            assert len(get_budget()["moneyPlanning"]["goals"]) == 1
            assert page.evaluate("privateConfirmSave()")
            assert get_budget()["moneyPlanning"]["goals"][-1]["target"] == 30000
            page.evaluate("switchPage('upkeep')")
            upkeep = page.locator("#view-upkeep")
            upkeep.get_by_text("Add or edit asset",exact=True).click()
            asset = upkeep.locator("form").filter(has=page.get_by_label("Asset name",exact=True))
            asset.get_by_label("Asset name",exact=True).fill("Synthetic air filter")
            asset.get_by_label("Purchase price ($)",exact=True).fill("39.95")
            asset.get_by_role("button",name="Save",exact=True).click()
            expect(upkeep.locator("p[role=status]").first).to_have_text("Asset saved.")
            assert get_budget()["moneyPlanning"]["assets"][-1]["price"] == 3995
            page.evaluate("switchPage('credit-debt')")
            page.locator("#view-credit-debt").get_by_role("button",name="Record payment",exact=True).click()
            debt_editor = page.get_by_role("dialog",name="Record debt payment")
            debt_editor.locator('input[name="reference"]').fill("synthetic-payment")
            debt_editor.locator('input[name="principal"]').fill("1.23")
            debt_editor.locator('input[name="interest"]').fill("0.17")
            debt_editor.get_by_role("button",name="Save",exact=True).click()
            page.locator(".flowpay-confirmation[open] button[value=confirm]").click()
            expect(debt_editor).not_to_be_visible()
            debt = json.loads(fixture_state()["records"]["flowpay_guest_v2:credit-debt-v1"])["accounts"][0]
            assert debt["balance"] == 197
            assert [(row["principal"],row["interest"]) for row in debt["events"]] == [(123,17)]
            legacy_status = page.evaluate("""async token => {
              const response=await fetch('https://worker.example/user-data',{
                method:'PUT',headers:{'X-FlowPay-Client':'records-3',Authorization:'Bearer '+token,'Content-Type':'application/json'},
                body:JSON.stringify({revision:3,data:{records:{}},financeProtocol:1})
              });
              return response.status;
            }""", fixture["token"])
            assert legacy_status == 409
            first = len(requests)
            faults["fail"] = True
            add_manual(page, "Synthetic lunch")
            expect(page.locator("#guest-save-status")).to_have_attribute("data-save-tone", "error")
            assert not any(row["name"] == "Synthetic lunch" for row in manual_rows())
            assert page.evaluate("privateConfirmSave()")
            expect(page.locator("#guest-save-status")).to_have_text("All changes saved")
            assert sum(row["name"] == "Synthetic lunch" for row in manual_rows()) == 1
            page.evaluate("switchPage('calendar')")
            # Manual funds reflect the $1.40 debt payment and $12.34 lunch once.
            expect(page.locator(".fc-hero")).to_contain_text("$2,319.38" if FINANCIAL else "$2,333.12")
            page.reload(wait_until="domcontentloaded")
            wait_ready(page)
            assert page.evaluate("state.manualTransactions.some(row => row.name === 'Synthetic lunch')")
            assert page.evaluate("state.finance.rules.some(rule => rule.party === 'Corner Store')")
            assert page.evaluate("state.finance.entries.some(([id,row]) => id === 's:statement-seed' && row.type === 'transfer')")
            page.evaluate("switchPage('financial-insights')")
            insights.locator('[data-destination="history"]').click()
            insights.locator("[data-undo]").click()
            with page.expect_response(lambda response: response.url.endswith("/finance-records") and
                                      response.request.method == "POST") as undo:
                insights.locator("[data-changes] button").first.click()
            assert undo.value.status == 200
            page.reload(wait_until="domcontentloaded")
            wait_ready(page)
            page.evaluate("switchPage('dashboard')")
            expect(page.locator("#display-balance")).to_have_text("$1,786.26" if FINANCIAL else "$1,800.00")
            expect(page.locator("#safe-to-spend-amount")).to_have_text("$1,461.01" if FINANCIAL else "$1,474.75")
            assert page.evaluate("""state.finance.entries.some(([id,row]) =>
                id==='m:manual-repayment' && row.links.some(link=>link.amount===125 && link.key==='m:manual-seed'))""")
            assert not page.evaluate("state.finance.entries.some(([id]) => id === 's:statement-seed')")
            page.evaluate("switchPage('returns-refunds')")
            page.locator("#view-returns-refunds [data-add]").click()
            draft = page.locator("#return-editor-name")
            draft.fill("Independent return draft")
            competing = context.new_page()
            competing.clock.set_fixed_time(datetime(2026, 12, 16, 16, tzinfo=timezone.utc))
            competing.goto("https://" + BROWSER_HOST + "/private-banking", wait_until="domcontentloaded")
            wait_ready(competing)
            competing.evaluate("switchPage('dashboard')")
            competing.locator("#open-buffer-btn").click()
            competing.locator("#buffer-input").fill("126.25")
            competing.locator("#form-buffer button[type=submit]").click()
            expect(competing.locator("#guest-save-status")).to_have_text("All changes saved")
            expect(competing.locator("#safe-to-spend-amount")).to_have_text("$1,460.01" if FINANCIAL else "$1,473.75")
            competing.close()
            expect(draft).to_have_value("Independent return draft")
            page.keyboard.press("Escape")
            add_manual(page, "Stale draft")
            expect(page.locator("#guest-save-status")).to_have_attribute("data-save-tone", "error")
            assert not any(row["name"] == "Stale draft" for row in manual_rows())
            assert json.loads(fixture_state()["records"]["flowpay_guest_v2:budget"])["emergencyBuffer"] == 126.25
            writes = [entry["bytes"] for entry in requests[first:] if entry["method"] == "PUT"]
            assert len(writes) == 4 and writes[0] == writes[1] and max(writes) < 2000, writes
            assert page.evaluate("state.paychecks.filter(row => row.name === 'Synthetic overtime').length") == 1
            assert page.evaluate("state.bills.some(row => row.name === 'Synthetic utility')")
            if not page.locator('#private-logout').is_visible():
                page.locator('#btn-settings').click()
            page.locator("#private-logout").click()
            dialog = page.locator(".flowpay-confirmation[open]")
            expect(dialog).to_contain_text("Changes are still unsaved")
            dialog.get_by_role("button", name="Cancel").click()
            expect(page.locator("html")).to_have_attribute("data-banking-authorized", "true")
            faults["expired"] = fixture["expiredToken"]
            with page.expect_response(lambda response: response.url.endswith("/user-data") and
                                      response.request.method == "PUT") as expired:
                assert not page.evaluate("privateConfirmSave()")
            assert expired.value.status == 401
            expect(page.locator('html[data-banking-authorized=true]')).to_have_count(0)
            expect(page.locator("#private-content")).not_to_be_visible()
            assert not any(row["name"] == "Stale draft" for row in manual_rows())
            page.locator("#private-login input[name=email]").fill("owner@example.test")
            page.locator("#private-login input[name=password]").fill("synthetic-password")
            page.locator("#private-login button").click()
            wait_ready(page)
            expect(page.locator("#guest-save-status")).to_have_text("All changes saved")
            assert any(row["name"] == "Stale draft" for row in manual_rows())
            assert page.evaluate("state.manualTransactions.some(row => row.name === 'Stale draft')")
            assert page.evaluate("state.manualTransactions.some(row => row.name === 'Synthetic lunch')")
            settings_close = page.locator("#modal-settings .close-modal-btn")
            if settings_close.is_visible():
                settings_close.click()
            page.evaluate("switchPage('returns-refunds')")
            purchase = page.locator("#view-returns-refunds [data-guest-action-card]").filter(has_text="Synthetic backpack")
            purchase.get_by_role("button", name="Start return").click()
            return_editor = page.locator("dialog[open]").last
            return_editor.locator("#return-editor-quantity").fill("1")
            return_editor.get_by_role("button", name="Save", exact=True).click()
            expect(return_editor).not_to_be_visible()
            purchase = page.locator("#view-returns-refunds [data-guest-action-card]").filter(has_text="Synthetic backpack")
            purchase.get_by_role("button", name="Log received refund").click()
            receipt_editor = page.locator("dialog[open]").last
            receipt_editor.locator("#return-editor-amount").fill("53.21")
            receipt_editor.get_by_role("button", name="Save", exact=True).click()
            expect(receipt_editor).not_to_be_visible()
            purchase = page.locator("#view-returns-refunds [data-guest-action-card]").filter(has_text="Synthetic backpack")
            purchase.get_by_role("button", name="Record refund in budget").click()
            refund = page.locator("#guest-record-refund")
            refund.locator("[data-refund-confirm]").click()
            expect(page.locator("#view-returns-refunds [data-message]")).to_contain_text("Refund recorded")
            saved_budget = json.loads(fixture_state()["records"]["flowpay_guest_v2:budget"])
            assert saved_budget["balance"] == 1827.13
            assert any(row["id"].startswith("return-refund:")
                       and row["amount"] == 53.21 for row in saved_budget["manualTransactions"])
            assert page.evaluate("state.balance") == 1827.13, page.evaluate("state.balance")
            assert page.evaluate("""guestMatchingDeposit(state,'Refund for Synthetic backpack',53.21,'2026-12-16') === undefined""")
            page.evaluate("switchPage('dashboard')")
            expect(page.locator("#display-balance")).to_have_text("$1,827.13" if FINANCIAL else "$1,800.00")
            expect(page.locator("#flowpay-balance-source")).to_contain_text("Bank updates paused" if FINANCIAL else "available balance")
            if FINANCIAL:
                page.locator("#open-balance-btn").click()
                page.locator("#balance-input").fill("2010.25")
                page.locator("#form-balance button[type=submit]").click()
                expect(page.locator("#guest-save-status")).to_have_text("All changes saved")
                page.reload(wait_until="domcontentloaded")
                wait_ready(page)
                page.evaluate("switchPage('dashboard')")
                expect(page.locator("#display-balance")).to_have_text("$2,010.25")
                expect(page.locator("#flowpay-balance-source")).to_contain_text("Manual estimate")
                assert page.evaluate("state.manualBalanceObservations.at(-1).amount") == 2010.25
                for action in ["state.bills.push({...state.bills[0],id:'fixture-edit',name:'Trial',amount:11})",
                               "state.bills.find(b=>b.id==='fixture-edit').amount=13",
                               "state.bills=state.bills.filter(b=>b.id!=='fixture-edit')"]:
                    page.evaluate("()=>{" + action + ";change()}")
                    expect(page.locator("#guest-save-status")).to_have_text("All changes saved")
                    page.reload(wait_until="domcontentloaded")
                    wait_ready(page)
                    expected = [] if "filter" in action else [13 if "find" in action else 11]
                    assert page.evaluate("state.bills.filter(b=>b.id==='fixture-edit').map(b=>b.amount)") == expected
                isolation = json.loads(request_local(FIXTURE, "/__isolation")[2])
                assert isolation == {"external":0,"mode":"hold","job":{"generation":1,"attempts":30,
                                    "processed_generation":0,"lease_until":0}}, isolation
            observations.append({"expiredTokenRejected": True, "signOutCancelled": True, "width": width, "recurringBillSaved": True, "manualSaveBytes": writes[:2], "paycheckSaved": True,
                                 "staleRejected": True, "readyMs": ready_ms, "workspaceBytes": workspace_bytes})
            context.close()
        browser.close()
    print(json.dumps(observations))
    assert not errors, errors
    endpoints = [entry["path"].split("?")[0] for entry in requests]
    if FINANCIAL:
        assert set(endpoints) <= {"/banking-session","/me","/user-data","/bank-accounts",
                                  "/bank-transactions","/banking-usage","/consent","/finance-records","/finance-history"}
    assert "/workspace-attachment" not in endpoints
    for endpoint in ["/banking-session", "/me", "/user-data"]:
        assert endpoint in endpoints, endpoints
    print(json.dumps({"viewportCount": 2, "apiRequests": len(requests),
                      "persistenceEndpoints": sorted(set(endpoints))}))


if __name__ == "__main__":
    run()
