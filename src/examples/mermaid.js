/** The {diagram} example: what a fresh instance opens with (core/doc-instance.js). */
export const EXAMPLE = `---
title: How an order ships
---
#!markdown
# How an order ships

An **example** diagram document: prose and diagrams side by side. Each
\`#!mermaid\` line starts a diagram, \`#!markdown\` goes back to text. Scroll or
pinch to zoom a diagram; click a box to jump to its line.

#!mermaid
flowchart LR
  order([Order placed]) --> pay{Paid?}
  pay -- yes --> pick[Pick items]
  pay -- no --> remind[Send reminder] --> pay
  pick --> pack[Pack box]
  pack --> ship@{ shape: cyl, label: "Ship" }
  ship --> done((Delivered))

  subgraph warehouse [Warehouse]
    pick
    pack
  end

  classDef hot fill:#ffd8a8,stroke:#e8590c,color:#222
  class pay hot

#!markdown
## Who talks to whom

#!mermaid
sequenceDiagram
  actor C as Customer
  participant S as Shop
  participant W as Warehouse
  C->>S: Place order
  S->>W: Reserve stock
  W-->>S: Reserved
  S-->>C: Confirmation
  Note over S,W: Picking starts within the hour

#!markdown
## The week

#!mermaid
gantt
  dateFormat YYYY-MM-DD
  title Shipping week
  section Warehouse
    Pick and pack   :a1, 2026-12-07, 2d
    Hand to carrier :after a1, 1d
  section Carrier
    In transit      :2026-12-10, 3d
`;
