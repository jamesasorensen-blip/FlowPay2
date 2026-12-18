"""Run after npm run build:guest with Python Playwright and Chromium.
Set FLOWPAY_ASSETS to a cache containing tw, fa.css and fa.woff2 for offline runs.
Only the isolated guest page and public styles/fonts may load.
"""
import os
import shutil
from pathlib import Path
from playwright.sync_api import sync_playwright

OUTPUT = Path(os.environ.get("CALENDAR_SHOTS", "/tmp/flowpay-calendar"))
OUTPUT.mkdir(parents=True, exist_ok=True)
ASSETS = {
    "https://cdn.tailwindcss.com/": ("tw", "text/javascript"),
    "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css": ("fa.css", "text/css"),
    "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/webfonts/fa-solid-900.woff2": ("fa.woff2", "font/woff2"),
}


def offline_guest(route):
    url = route.request.url
    if url == "http://localhost/guest":
        return route.fulfill(path="guest-demo.html", content_type="text/html")
    if url in ASSETS:
        if "FLOWPAY_ASSETS" not in os.environ:
            return route.continue_()
        name, mime = ASSETS[url]
        return route.fulfill(path=Path(os.environ["FLOWPAY_ASSETS"]) / name, content_type=mime)
    route.abort()


def swipe(page, dx, dy):
    page.evaluate("""([dx,dy])=>{
      const target=document.querySelector('#fc-body');
      for(const [type,x,y] of [['touchstart',0,0],['touchend',dx,dy]]){
        const point=new Touch({identifier:1,target,clientX:x,clientY:y});
        target.dispatchEvent(new TouchEvent(type,{touches:x||y?[]:[point],changedTouches:[point]}));
      }
    }""", [dx, dy])


def check(page):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", offline_guest)
    page.clock.set_fixed_time("2026-12-15T12:00:00Z")
    page.goto("http://localhost/guest")
    page.locator("#guest-banner-dismiss").click()
    page.evaluate("""()=>{
      state.balance=1824;
      state.bills=[{id:'b1',name:'Apartment insurance premium',dueDate:day(),frequency:'weekly',amount:124.35}];
      state.paychecks=['actual','potential','received'].map((status,i)=>({
        name:['Northstar Design • Payroll','Freelance editing','Weekend shift'][i],
        amount:[1470,200,85][i],status,date:plusDays(day(),i)}));
      switchPage('calendar');
    }""")
    cells = page.locator("#financial-calendar-grid button")
    info = page.locator("#fp3-calendar-info")
    month = page.locator("#calendar-month-select")
    assert page.locator('[data-mode="Month"][aria-pressed=true]').count() == 1
    assert "Apartment insurance premium" in info.inner_text()
    assert "Northstar Design • Payroll" in info.inner_text()
    assert page.locator("#fc-summary b:visible").all_text_contents() == [
        "$2,920.95", "$1,470.00", "$373.05"]
    for width in (320, 360, 390, 430, 768, 1536):
        page.set_viewport_size({"width": width, "height": 1100})
        for mode in ("Month", "Week", "Agenda"):
            page.locator(f'[data-mode="{mode}"]').click()
            page.evaluate("window.scrollTo(0,0)")
            page.wait_for_timeout(260)
            assert page.evaluate("document.body.scrollWidth <= innerWidth"), (width, mode)
            assert page.locator(".fc-money").evaluate_all("""nodes=>nodes.every(n=>
                !n.offsetWidth || (getComputedStyle(n).whiteSpace==='nowrap' &&
                n.getBoundingClientRect().right<=innerWidth))""")
            if mode == "Month":
                assert cells.count() == 31
                if width < 1000:
                    assert cells.evaluate_all(r"""nodes=>nodes.every(n=>
                        n.offsetHeight===48 && n.offsetWidth>=40 && /^\d+$/.test(n.textContent))""")
                else:
                    assert cells.locator(".guest-calendar-closing").count() > 0
            elif mode == "Week":
                assert info.locator("section").count() == 7
            else:
                headings = info.locator("h3").all_text_contents()
                assert [s.split()[0] for s in headings] == [f"12/{day}/2026" for day in (15,16,17,22,29)]
                assert "Received" in info.inner_text()
            page.screenshot(path=OUTPUT / f"{width}-{mode}.png")
            page.evaluate("document.querySelector('#fp3-calendar-info').lastElementChild.scrollIntoView({block:'end'})")
            page.evaluate("window.scrollTo({top:document.body.scrollHeight,behavior:'instant'})")
            page.wait_for_timeout(100)
            assert info.evaluate("""n=>{const dock=document.querySelector('#fp-dock');
              return !dock?.offsetHeight || n.getBoundingClientRect().bottom<=dock.getBoundingClientRect().top+1}"""), width
    page.locator('[data-mode="Month"]').click()
    page.locator("#fc-past").click()
    assert cells.first.is_hidden()
    page.locator("#fc-collapse").click()
    assert page.locator("#fc-month").is_hidden()
    page.locator("#fc-today").click()
    assert cells.first.is_visible()
    page.set_viewport_size({"width": 390, "height": 850})
    page.emulate_media(reduced_motion="reduce")
    page.locator('[data-mode="Month"]').click()
    page.locator('[data-calendar-date="2026-12-16"]').click()
    assert page.locator("#modal-expanded-date").is_hidden()
    assert "Potential · excluded" in info.inner_text()
    assert "$3,169.65" in info.inner_text()
    assert not info.evaluate("n=>n.getAnimations().length")
    swipe(page, 60, 130)
    assert month.input_value() == "2026-12"
    swipe(page, -100, 5)
    assert month.input_value() == "2027-01"
    page.locator("#fc-prev").click()
    assert "Today" in info.inner_text()
    page.locator("#fc-summary button").click()
    page.locator("#fc-chart input").press("Home")
    assert "$3,169.65" in page.locator("#fc-chart output").inner_text()
    page.evaluate("window.scrollTo({top:0,behavior:'instant'})")
    page.screenshot(path=OUTPUT / "trend.png")
    page.locator("#fc-summary button").click()
    page.locator('[data-calendar-date="2026-12-31"]').click()
    page.locator('[data-mode="Week"]').click()
    assert "01/02/2027" in info.inner_text()
    swipe(page, -100, 0)
    assert "01/03/2027" in info.inner_text()
    page.locator("#fc-today").click()
    assert "Today" in info.inner_text()
    page.evaluate("state.balance=-2000;document.documentElement.classList.add('dark');renderCalendar()")
    page.evaluate("window.scrollTo({top:0,behavior:'instant'})")
    page.screenshot(path=OUTPUT / "warning.png")
    assert "Projected low" in page.locator("#fc-summary").inner_text()
    page.reload()
    page.evaluate("switchPage('calendar')")
    assert page.locator('[data-mode="Week"][aria-pressed=true]').count() == 1
    assert not errors, errors


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=shutil.which("chromium"))
    check(browser.new_page(has_touch=True, timezone_id="UTC"))
    browser.close()
