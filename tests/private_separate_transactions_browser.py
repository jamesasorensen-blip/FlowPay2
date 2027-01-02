"""Synthetic-only remembered separate bank transactions, desktop and mobile."""
import json
from datetime import datetime, timezone
from playwright.sync_api import sync_playwright, expect
from private_browser_persistence import reset_fixture, route_front, make_worker_router, auth_stub, wait_ready, BROWSER_HOST, API_HOST

def run():
    with sync_playwright() as p:
        browser=p.chromium.launch(channel="chrome",args=["--disable-background-networking"])
        for width,legacy in ((1280,True),(390,False)):
            fixture=reset_fixture(legacy=legacy)
            ctx=browser.new_context(viewport={"width":width,"height":860},timezone_id="America/New_York")
            ctx.route("**/*",lambda r:r.abort())
            ctx.route("https://"+BROWSER_HOST+"/**",route_front)
            ctx.route("https://"+BROWSER_HOST+"/private-assets/supabase.js",lambda r:r.fulfill(status=200,content_type="text/javascript",body=auth_stub(fixture["token"])))
            worker=make_worker_router([],{})
            def tx(id,name,amount):
                return {"id":id,"account_id":"account-synthetic","currency":"USD","amount":amount,"transaction_date":"2026-12-15","merchant_name":name,"description":name,"pending":0}
            bank=[tx("food1","Food Lion",48.75),tx("food2","Food Lion",25),tx("food3","Food Lion",15),tx("other","Book Store",12)]
            def api(route):
                path=route.request.url.split(API_HOST,1)[1].split("?")[0]
                def response(data):
                    route.fulfill(status=200,content_type="application/json",body=json.dumps(data),headers={"access-control-allow-origin":"https://"+BROWSER_HOST})
                if path=="/bank-accounts":
                    response({"accounts":[{"id":"account-synthetic","connection_id":"connection-synthetic","name":"Everyday Checking","mask":"0000","type":"depository","subtype":"checking","currency":"USD","available_balance":1800,"current_balance":1800,"balance_updated_at":"2026-12-15 15:30:00"}]})
                elif path=="/banking-usage":
                    response({"items":[{"id":"connection-synthetic","institution_name":"Synthetic Bank","verified_institution":True,"last_synced_at":"2026-12-15 15:30:00"}],"banking_enabled":True,"connection_management":False,"live_enabled":False,"live_configured":False,"limits":{"item":1,"global":1,"cooldown_seconds":60},"estimated_active_transactions_cents":0,"live_requests":0,"estimated_balance_cents":0})
                elif path=="/bank-transactions": response({"transactions":bank})
                else: worker(route)
            ctx.route("https://"+API_HOST+"/**",api)
            page=ctx.new_page()
            errors=[]
            page.on("pageerror",lambda e:errors.append(str(e)))
            page.clock.set_fixed_time(datetime(2026,12,16,16,tzinfo=timezone.utc))
            def open_dialog():
                page.goto("https://"+BROWSER_HOST+"/private-banking",wait_until="domcontentloaded")
                wait_ready(page)
                page.evaluate("switchPage('dashboard')")
                expect(page.locator("#private-bank-info")).to_be_visible()
                page.locator("#private-bank-info").click()
                return page.locator("#private-bank-dialog")
            dialog=open_dialog()
            filt=dialog.locator("#private-transaction-filter")
            filt.select_option("review")
            food=dialog.locator(".private-transaction-row").filter(has_text="Food Lion")
            expect(food).to_have_count(3)
            first=food.first
            first.get_by_text("Review transaction",exact=True).click()
            expect(first.locator("select[name=target]")).to_have_value("separate:")
            expect(first.locator("input[name=remember]")).to_be_checked()
            expect(first).to_contain_text("Matching posted transactions will be kept separate now and in the future")
            first.get_by_role("button",name="Confirm match").click()
            expect(food).to_have_count(0)
            expect(dialog.locator(".private-transaction-row")).to_have_count(1)
            filt.select_option("all")
            expect(food).to_have_count(3)
            expect(food.filter(has_text="Kept separate (remembered)")).to_have_count(2)
            assert page.evaluate("effectiveBalance()")==1800
            assert page.evaluate("window.flowpayGuestExpenseRows(state).filter(r=>String(r.transactionId||'').startsWith('b:food')).reduce((n,r)=>n+r.cents,0)")==8875
            assert page.evaluate("state.bills.find(b=>b.id==='bill-seed').amount")==60
            assert page.evaluate("privateConfirmSave()")
            bank.append(tx("food4","Food Lion",55))
            dialog=open_dialog()
            filt=dialog.locator("#private-transaction-filter")
            filt.select_option("review")
            expect(dialog.locator(".private-transaction-row")).to_have_count(1)
            expect(dialog.locator(".private-transaction-row").filter(has_text="Food Lion")).to_have_count(0)
            filt.select_option("all")
            expect(dialog.locator(".private-transaction-row").filter(has_text="Food Lion").filter(has_text="Kept separate (remembered)")).to_have_count(3)
            assert page.evaluate("privateConfirmSave()")
            panel=dialog.locator("#private-purchase-rules-panel")
            expect(panel.locator("summary")).to_have_text("Remembered transactions")
            panel.locator("summary").click()
            expect(panel).to_contain_text("Food Lion")
            panel.get_by_role("button",name="Stop remembering").click()
            filt.select_option("review")
            expect(dialog.locator(".private-transaction-row").filter(has_text="Food Lion")).to_have_count(3)
            assert page.evaluate("privateConfirmSave()")
            assert dialog.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
            assert not errors,errors
            ctx.close()
            print("Separate transaction browser checks passed:",width,"legacy" if legacy else "record-level",flush=True)
        browser.close()
if __name__=="__main__":
    run()
