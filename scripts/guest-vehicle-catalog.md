# Guest vehicle MPG catalog

The bundled snapshot comes from the EPA and U.S. Department of Energy
[FuelEconomy.gov vehicle download](https://www.fueleconomy.gov/feg/download.shtml),
retrieved December 7, 2026. The catalog retains primary liquid gasoline and
diesel MPG ratings, EPA vehicle class, and configuration details. It excludes
electric-only MPGe. EPA vehicle classes do not always distinguish body styles.
FlowPay asks the user to choose among matching EPA configurations and supports
manual MPG and tank capacity.

To refresh the snapshot, download the all-model-years
[vehicles CSV ZIP](https://www.fueleconomy.gov/feg/epadata/vehicles.csv.zip) and
run `python scripts/build-guest-vehicle-catalog.py path/to/vehicles.csv.zip`.
The app decompresses the snapshot in the browser when needed. Vehicle details
stay in the browser.
