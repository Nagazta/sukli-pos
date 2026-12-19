# Sukli POS (working name)

A proposed offline-first point-of-sale product for small businesses using phones and tablets.

## Phase 1 — Product home page

This repository starts with a responsive product landing page and interactive concept screens. The sample numbers and product catalog are fictional, and the downloadable CSV is illustrative. No transactions, product management, stock changes, or payment processing are implemented yet.

Open `index.html` in a browser, or run `python3 -m http.server 8000 --directory .` from this folder and visit http://localhost:8000.

## Planned product scope

- Device-local storage and offline daily operation.
- Dashboard: daily sales totals, order counts, and summaries.
- Item catalog: create, read, update, and delete/archive items.
- Inventory: stock levels, adjustments, and low-stock indicators.
- Ordering/checkout: cart, order completion, recorded payments, and stock updates.
- Sales history: transaction details and CSV export.

## Before implementation

Confirm product name, mobile platform(s), currency, whether multi-device use is required, the local database and backup/restore approach, and the handling of refunds, tax, and discounts. Local-only data must have a backup strategy because uninstalling an app or losing a device can destroy its records.
