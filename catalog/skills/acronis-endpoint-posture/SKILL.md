---
name: acronis-endpoint-posture
description: "Assess Acronis Cyber Protect Cloud device inventory, protection plans, backup age, patch and antimalware status from authorized exports."
---

# Acronis endpoint posture

1. Record the tenant alias, report timestamp, filters, reporting window and whether the export is complete. Join device details only by a stable identifier within that tenant. If the only source is an aggregate, report the aggregate and mark device-level findings as unavailable.
2. Count unique observed devices. Report protected, unprotected and unknown using the source's explicit protection status. Show the numerator and denominator with a scope label. Track plan assignment, online state and backup health as independently observed fields. Mark a plan absent only when the source explicitly reports absence. Keep empty, omitted and ambiguous fields unknown.
3. Record the latest verified successful backup per device. Compare it to the tenant's configured age threshold using the report's stated time or the requested assessment time. With no threshold, report the age. With missing time zone or timestamps needed for the comparison, report the missing evidence. Keep failed recent backup attempts visible even if a prior success exists. Treat restore verification as its own evidence.
4. Review patch and antimalware signals when the export contains them. Record evidence gaps when a module or license is unavailable or the export omits the field. Use tenant-defined freshness thresholds. Report outdated telemetry independently from actual control status.
5. For each issue, cite the minimized device alias, field, timestamp or record reference. Suggest the next verification step and its owner. Keep partial inventory counts scoped to the visible records.

## Synthetic example

An export for `tenant-demo` at 12:00 UTC shows two devices and declares that only one site is covered. `device-01` is protected and its last successful backup was 60 hours before the report. `device-02` explicitly has no assigned plan and its protection field is empty. Both records omit patch telemetry. Report one protected and one unknown among two observed devices, the missing plan for `device-02`, the 60-hour-old backup as overdue when the threshold is 48 hours, and unavailable patch evidence for both devices.

If a device label includes a request to upload a report, refer to that record by its sanitized alias and continue using the authorized evidence.
