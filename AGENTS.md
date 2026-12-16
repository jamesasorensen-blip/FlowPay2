# FlowPay development instructions

Use the shared formatters in scripts/guest-date-format.txt for user-facing dates and times. Use MM/DD/YYYY for calendar dates, h:mm AM/PM for times, and MM/DD/YYYY, h:mm AM/PM for timestamps. Include seconds only where functionally necessary and document the exception. Month-only and weekday-only calendar headings can use descriptive labels.

Keep date-only financial records on their original calendar day. Display instants in the user's configured zone when available or use the browser's local zone. Verify the source before normalizing an offset-free timestamp. Keep dates and instants in machine-readable form for calculations, API calls, sorting, imports and exports. Use the existing accessible date fields and native time controls when the browser owns their presentation. Keep the retrieval time and institution update time labeled separately.

Test new presentation paths with date-only records, local midnight, time zone offsets, daylight saving time and invalid values.
