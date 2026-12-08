# Full Guest paycheck withholding

The Future Paycheck Calculator uses the pay date's calendar year. The initial
engine supports 2026. Earlier or later dates must use a known net amount in the
existing manual paycheck entry. Existing saved paycheck records are read as
stored and are never re-estimated.

## Method and data sources

- [2026 IRS Publication 15-T](https://www.irs.gov/publications/p15t),
  Section 1 Worksheet 1A and the standard and Step 2(c) annual schedules for
  Form W-4 (2020 or later). Weekly, biweekly, semimonthly and monthly use 52,
  26, 24 and 12 periods. W-4 Steps 3 and 4 use the amounts from the form.
- [2026 IRS Publication 15](https://www.irs.gov/publications/p15),
  Sections 7 and 9. Regular and supplemental wages use separate withholding
  options, including the excess-over-$1-million rule. Employee Social Security,
  Medicare and Additional Medicare each use their applicable wage bases.
- [2026 NC-30](https://www.ncdor.gov/income-tax-withholding-tables-and-instructions-employers/open),
  Section 12 and annualized wage method (printed pages 19–20). The ordinary
  withholding estimate uses the published 4.09% rate and whole-dollar rounding.
  North Carolina's allowance and exemption inputs are independent of W-4.
- [2026 state payroll reference](https://mn.gov/mmb/assets/20260916a_tcm1059-768126.pdf#page=3).
  Alaska, Florida, Nevada, New Hampshire, South Dakota, Tennessee, Texas,
  Washington and Wyoming have no state income tax on wages. Other states and
  D.C. require a user-supplied withholding amount. Local taxes and state payroll
  premiums can be entered as other payroll deductions.
- [U.S. Department of Labor FLSA overtime guidance](https://www.dol.gov/agencies/whd/fact-sheets/23-flsa-overtime-pay).
  The federal weighted method uses all hours at straight time, shift
  differentials and included workweek bonuses, then calculates the additional
  half-time premium after 40 hours separately each week. Use employer-paid
  overtime hours for state, contractual and other special rules. For partial
  workweeks split across checks, enter the employer's allocated hours/pay.

The model stores computed dollar amounts as cents. Rounded component deductions
reconcile to estimated net pay. The saved net continues to feed the existing
expected and potential income paths. The tax breakdown is an estimate attached
to the saved paycheck and does not post a deposit or a travel expense.

## Verification examples

| Scenario | Federal | NC | Employee FICA | Net |
|---|---:|---:|---:|---:|
| Old simplified calculator, $1,000 gross | $120.00 | $39.90 | $76.50 | $763.60 |
| 2026 weekly, $1,000 gross | $78.08 | $31.00 | $76.50 | $814.42 |
| 2026 weekly, $400 gross | $9.04 | $6.00 | $30.60 | $354.36 |
| 2026 weekly, $1,600 gross | $182.19 | $55.00 | $122.40 | $1,240.41 |
| 2026 biweekly, $2,000 gross | $156.15 | $62.00 | $153.00 | $1,628.85 |

These use federal Single, NC standard, zero allowances and no adjustments,
deductions or carry-in taxable wages. The two unequal weekly checks net
$1,594.77. Their withholding is $34.08 higher than the combined biweekly
check. That difference does not establish annual income tax liability.

## Tax-year updates

Add a final published year's data to the year rules in
`scripts/guest-payroll-model.txt` and add fixtures for all filing statuses,
Step 2(c), Social Security thresholds, and applicable state rules. Verify the
pay-date boundary against the final publications before enabling a new year.
The IRS 2027 publication was still a draft at this release.

The estimator covers ordinary U.S. employee wages under the modern W-4.
It does not model legacy W-4 allowances, nonresident-alien adjustments,
multi-state allocation, local tax tables, taxable noncash fringe credits,
or specialized overtime and payroll regimes.
