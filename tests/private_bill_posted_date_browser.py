"""Synthetic-only posting-month repair and variable recurring payment recognition."""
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
            requests=[]
            worker=make_worker_router(requests,{})
            def tx(id,date,amount,pending=0):
                return {"id":id,"account_id":"account-synthetic","currency":"USD","amount":amount,"transaction_date":date,"merchant_name":"Internet","description":"Internet autopay","pending":pending}
            december=tx("december","2026-12-31",48.75)
            november=tx("november","2026-11-30",42)
            bank=[december,november]
            def api(route):
                path=route.request.url.split(API_HOST,1)[1].split("?")[0]
                def response(data):
                    route.fulfill(status=200,content_type="application/json",body=json.dumps(data),headers={"access-control-allow-origin":"https://"+BROWSER_HOST})
                if path=="/bank-accounts":
                    response({"accounts":[{"id":"account-synthetic","connection_id":"connection-synthetic","name":"Everyday Checking","mask":"0000","type":"depository","subtype":"checking","currency":"USD","available_balance":1800,"current_balance":1800,"balance_updated_at":"2026-12-31 15:30:00"}]})
                elif path=="/banking-usage":
                    response({"items":[{"id":"connection-synthetic","institution_name":"Synthetic Bank","verified_institution":True,"last_synced_at":"2026-12-31 15:30:00"}],"banking_enabled":True,"connection_management":False,"live_enabled":False,"live_configured":False,"limits":{"item":1,"global":1,"cooldown_seconds":60},"estimated_active_transactions_cents":0,"live_requests":0,"estimated_balance_cents":0})
                elif path=="/bank-transactions": response({"transactions":bank})
                else: worker(route)
            ctx.route("https://"+API_HOST+"/**",api)
            page=ctx.new_page(); errors=[]
            page.on("pageerror",lambda e:errors.append(str(e)))
            page.clock.set_fixed_time(datetime(2027,1,2,16,tzinfo=timezone.utc))
            def open_dialog():
                page.goto("https://"+BROWSER_HOST+"/private-banking",wait_until="domcontentloaded")
                wait_ready(page);page.evaluate("switchPage('dashboard')")
                expect(page.locator("#private-bank-info")).to_be_visible()
                page.locator("#private-bank-info").click()
                return page.locator("#private-bank-dialog")
            def row(dialog,date):
                return dialog.locator(".private-transaction-row").filter(has_text=date+" · Posted")
            def save(): assert page.evaluate("privateConfirmSave()")
            def bill_amount(amount):
                assert page.evaluate("state.bills.find(b=>b.id==='bill-seed').amount")==amount
            def occurrence(date,paid,amount):
                result=page.evaluate("""d=>{const o=billsBetween(d,d).find(x=>x.bill.id==='bill-seed');return o?{paid:isPaid(o),amount:o.bill.amount,remaining:guestBillRemaining(o)}:null}""",date)
                assert result=={"paid":paid,"amount":amount,"remaining":0 if paid else round(amount*100)},result
            dialog=open_dialog()
            filt=dialog.locator("#private-transaction-filter")
            filt.select_option("review")
            dec=row(dialog,"12/31/2026")
            expect(dec).to_have_count(1)
            dec.get_by_text("Review transaction",exact=True).click()
            select=dec.locator("select[name=target]")
            expect(select.locator('option[value="bill:bill-seed|2027-01-20"]')).to_have_count(0)
            expect(select.locator('option[value="bill:bill-seed|2026-12-20"]')).to_have_count(1)
            if legacy:
                select.select_option("bill:bill-seed|2026-12-20")
                dec.get_by_role("button",name="Confirm match").click()
            else:
                # Reproduce the bug exactly in the isolated synthetic old-format workspace.
                page.evaluate("""t=>{const bill=state.bills.find(b=>b.id==='bill-seed');bill.amount=t.amount;
                  bill.bankAmountSource={baseCents:6000,amountCents:4875,bankId:t.id,occurrenceKey:'bill-seed|2027-01-20',postedDate:t.transaction_date};
                  state.bankDecisions=[{bankId:t.id,kind:'bill',complete:true,target:'bill-seed|2027-01-20',signature:privateBankingModel.signature(t),amount:t.amount,cash:'included',at:'2027-01-02T12:00:00Z'}];change()}""",december)
                save();dialog=open_dialog();filt=dialog.locator("#private-transaction-filter")
            filt.select_option("recurring")
            expect(row(dialog,"12/31/2026")).to_contain_text("Applies to bill due 12/20/2026")
            occurrence("2026-12-20",True,48.75);occurrence("2027-01-20",False,48.75)
            bill_amount(48.75);save()
            filt.select_option("review")
            nov=row(dialog,"11/30/2026")
            nov.get_by_text("Review transaction",exact=True).click()
            nov.locator("select[name=target]").select_option("bill:bill-seed|2026-11-30")
            expect(nov).to_contain_text("historical bill payment")
            nov.get_by_role("button",name="Confirm match").click()
            occurrence("2026-11-30",True,42)
            bill_amount(48.75)
            assert page.evaluate("state.bills.find(b=>b.id==='bill-seed').dueDate")=="2026-12-20"
            save()
            bank.append(tx("january","2027-01-01",73.25))
            dialog=open_dialog();filt=dialog.locator("#private-transaction-filter");filt.select_option("recurring")
            expect(row(dialog,"01/01/2027")).to_contain_text("Auto-matched")
            expect(row(dialog,"01/01/2027")).to_contain_text("Applies to bill due 01/20/2027")
            occurrence("2026-12-20",True,48.75);occurrence("2027-01-20",True,73.25)
            occurrence("2027-02-20",False,73.25)
            bill_amount(73.25);assert page.evaluate("effectiveBalance()")==1800;save()
            # Undoing a much older historical payment leaves the latest estimate untouched.
            row(dialog,"11/30/2026").get_by_role("button",name="Undo match").click()
            bill_amount(73.25);occurrence("2027-01-20",True,73.25)
            assert page.evaluate("billsBetween('2026-11-30','2026-11-30').length")==0
            save()
            # A pending payment cannot change the estimate; the posted version will.
            page.clock.set_fixed_time(datetime(2027,2,2,16,tzinfo=timezone.utc))
            feb=tx("february","2027-02-01",64.40,1);bank.append(feb)
            dialog=open_dialog();bill_amount(73.25)
            occurrence("2027-02-20",False,73.25)
            feb["pending"]=0
            dialog=open_dialog();filt=dialog.locator("#private-transaction-filter");filt.select_option("recurring")
            expect(row(dialog,"02/01/2027")).to_contain_text("Auto-matched")
            bill_amount(64.4);occurrence("2027-02-20",True,64.4);occurrence("2027-03-20",False,64.4);save()
            row(dialog,"02/01/2027").get_by_role("button",name="Stop automatic matching").click();save()
            page.clock.set_fixed_time(datetime(2027,3,2,16,tzinfo=timezone.utc))
            bank.append(tx("march","2027-03-01",90))
            dialog=open_dialog();filt=dialog.locator("#private-transaction-filter");filt.select_option("review")
            expect(row(dialog,"03/01/2027")).to_have_count(1)
            bill_amount(64.4);occurrence("2027-03-20",False,64.4)
            assert dialog.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
            assert not any(r["path"].startswith(("/sync","/live-balance")) for r in requests)
            assert not errors,errors
            ctx.close()
            print("Posted-date recurring checks passed:",width,"legacy" if legacy else "record-level",flush=True)
        browser.close()
if __name__=="__main__":
    run()
