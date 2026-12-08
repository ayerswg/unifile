/** The {spreadsheet} example: what a fresh instance opens with (core/doc-instance.js). */
export const EXAMPLE = `---
name: Budget
header: 1
freeze: rows 1, cols 1
width: 110
---
# An example sheet. Edit it in the grid; this text follows every change.

A1:E1 Item, Category, Qty, Price, Total {bold, bg: #e7f0ff}
A2:D2 Notebook, Office, 4, 3.50
E2:E7 =C*D
A3:D3 Printer ink, Office, 2, 24.00
A4:D4 Coffee beans, Kitchen, 3, 11.25
A5:D5 Train tickets, Travel, 2, 38.00
A6:D6 Desk lamp, Office, 1, 45.00
A7:D7 Tea, Kitchen, 5, 4.20
A9:E9 Total, , =SUM(C2:C7), , =SUM(E2:E7) {bold, border: top}

A {width: 150}
D2:E9 {format: $#,##0.00}
E2:E7 {rule: > 50, color: #c92a2a}
E2:E7 {bar: #4c8bf5}
A3 {comment: Two cartridges — black and colour}

---
name: Summary
header: 1
---

A1:B1 Category, Spent {bold}
A2:B2 Office, =SUMIF(Budget!B2:B7, A2, Budget!E2:E7)
A3:B3 Kitchen, =SUMIF(Budget!B2:B7, A3, Budget!E2:E7)
A4:B4 Travel, =SUMIF(Budget!B2:B7, A4, Budget!E2:E7)

B2:B4 {format: $#,##0.00}
A1:B4 {chart: pie, title: Spending by category, at: D2}
`;
