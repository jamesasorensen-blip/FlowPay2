"""Synthetic-only banking dialog regression tests. Use the private browser fixture and local frontend."""
import json
from playwright.sync_api import sync_playwright, expect
from private_browser_persistence import (
    reset_fixture, route_front, make_worker_router, auth_stub, wait_ready,
    BROWSER_HOST, API_HOST,
)

def run():
    with sync_playwright() as p:
        browser=p.chromium.launch(channel="chrome",args=["--disable-background-networking"])
        for width in (1280,390):
            fixture=reset_fixture(legacy=True)
            requests=[];errors=[]
            ctx=browser.new_context(viewport={"width":width,"height":860},timezone_id="America/New_York")
            ctx.route("**/*",lambda r:r.abort())
            ctx.route("https://"+BROWSER_HOST+"/**",route_front)
            ctx.route("https://"+BROWSER_HOST+"/private-assets/supabase.js",lambda r:r.fulfill(status=200,content_type="text/javascript",body=auth_stub(fixture["token"])))
            worker=make_worker_router(requests,{})
            disconnected=[False]
            def api(route):
                path=route.request.url.split(API_HOST,1)[1].split("?")[0]
                def response(data):
                    route.fulfill(status=200,content_type="application/json",body=json.dumps(data),headers={"access-control-allow-origin":"https://"+BROWSER_HOST})
                if path=="/bank-accounts":
                    response({"accounts":[{"id":"account-synthetic","connection_id":"connection-synthetic","name":"Everyday Checking","mask":"4250","type":"depository","subtype":"checking","currency":"USD","available_balance":1800,"current_balance":1800,"balance_updated_at":"2027-01-01 15:30:00"}]})
                elif path=="/banking-usage":
                    response({"items":[{"id":"connection-synthetic","institution_name":"Wells Fargo","verified_institution":True,"last_synced_at":"2027-01-01 15:30:00","last_error_code":"ITEM_LOGIN_REQUIRED" if disconnected[0] else None}],"banking_enabled":True,"connection_management":False,"live_enabled":False,"live_configured":False,"limits":{"item":1,"global":1,"cooldown_seconds":60},"estimated_active_transactions_cents":0,"live_requests":0,"estimated_balance_cents":0})
                elif path=="/bank-transactions":
                    def tx(id,name,amount):
                        return {"id":id,"account_id":"account-synthetic","currency":"USD","amount":amount,"transaction_date":"2027-01-01","merchant_name":name,"description":name,"pending":0}
                    response({"transactions":[tx("cash","ATM Cash Deposit",-100),tx("mobile","Mobile Check Deposit",-75),tx("zelle","Zelle transfer",-25),tx("venmo","Venmo payment",17),tx("reversal","Payment reversal",-12),tx("shop","Book Store",25)]})
                else: worker(route)
            ctx.route("https://"+API_HOST+"/**",api)
            page=ctx.new_page()
            page.on("pageerror",lambda e:errors.append(str(e)))
            page.goto("https://"+BROWSER_HOST+"/private-banking",wait_until="domcontentloaded")
            wait_ready(page)
            page.evaluate("switchPage('dashboard')")
            expect(page.locator("#private-bank-info")).to_be_visible()
            page.locator("#private-bank-info").click()
            dialog=page.locator("#private-bank-dialog")
            expect(dialog).to_be_visible()
            expect(dialog.locator(".private-connection-status")).to_have_text("✓ Connected")
            expect(dialog.locator("#private-bank-summary")).to_contain_text("Everyday Checking ...4250 (Checking Account)")
            expect(dialog.locator("#private-bank-summary")).to_contain_text("01/01/2027, 10:30 AM")
            assert dialog.locator("img.private-wf-logo").evaluate("(img)=>img.complete&&img.naturalWidth>0")
            for filt,name in (("cash","ATM Cash Deposit"),("mobile","Mobile Check Deposit"),("zelle","Zelle transfer"),("venmo","Venmo payment"),("reversed","Payment reversal")):
                dialog.locator("#private-transaction-filter").select_option(filt)
                expect(dialog.locator(".private-transaction-row")).to_have_count(1)
                expect(dialog.locator(".private-transaction-row")).to_contain_text(name)
            dialog.locator("#private-transaction-filter").select_option("deposit")
            expect(dialog.locator(".private-transaction-row")).to_have_count(4)
            dialog.locator("#private-transaction-filter").select_option("withdrawal")
            expect(dialog.locator(".private-transaction-row")).to_have_count(2)
            dialog.locator("#private-transaction-search").fill("book")
            expect(dialog.locator(".private-transaction-row")).to_have_count(1)
            dialog.get_by_text("Review transaction",exact=True).click()
            expect(dialog.locator("select[name=target]")).to_be_visible()
            assert dialog.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
            page.keyboard.press("Escape")
            expect(dialog).not_to_be_visible()
            expect(page.locator("#private-bank-info")).to_be_focused()
            disconnected[0]=True
            page.reload(wait_until="domcontentloaded");wait_ready(page)
            page.evaluate("switchPage('dashboard')")
            page.locator("#private-bank-info").click()
            expect(dialog.locator(".private-connection-status")).to_have_text("✕ Disconnected")
            expect(dialog.get_by_role("button",name="Sync transactions")).to_have_count(0)
            assert not errors,errors
            page.locator("#private-bank-close").click()
            ctx.close()
            print("Banking Info browser checks passed:",width,flush=True)
        browser.close()
if __name__=="__main__":
    run()
